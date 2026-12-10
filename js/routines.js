// ==========================================================
// routines.js — rotina (tarefas que se repetem)
// Responsabilidade: criar/editar/excluir tarefas e marcar "feito" por
// dia. Não desenha nada (isso é js/views/rotina.js).
//
// Estruturas:
//   Routine (a tarefa):
//     id, title, repeat ('daily' | 'weekly' | 'once'),
//     weekdays (lista de 0 a 6; 0 = domingo; só para 'weekly'),
//     date ("AAAA-MM-DD"; só para 'once'), time ("HH:MM" ou ""),
//     active (false = pausada), startDate, createdAt
//   RoutineCheck (um "feito"):
//     key ("<id da tarefa>|<data>"), routineId, date, doneAt
//
// COMO UMA TAREFA "VALE" EM UM DIA (appliesOn)
//   - pausada: não vale em dia nenhum;
//   - antes de startDate (o dia em que foi criada): não vale. Assim uma
//     tarefa nova não aparece como "não feita" nos dias do passado;
//   - 'daily': vale todo dia; 'weekly': vale nos dias escolhidos;
//     'once': vale só na data escolhida.
//
// O "feito" vale só para aquele dia. No dia seguinte a tarefa volta
// desmarcada, e o histórico dos dias anteriores é mantido.
// ==========================================================

import {
  STORES,
  awaitRequest,
  withTransaction,
  addRecord,
  getRecord,
  getAllRecords,
  getRecordsByIndex,
  updateRecord,
} from './database.js';
import { hojeISO, isValidISODate, parseISO, diasNoMes, montarISO } from './utils.js';

export const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

export const REPEAT_OPTIONS = [
  { value: 'daily', label: 'Todo dia' },
  { value: 'weekly', label: 'Dias da semana' },
  { value: 'once', label: 'Só uma vez' },
];

export const MAX_TITLE = 80;

const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

// ---------------------------------------------------------
// Funções puras (não mexem no banco; fáceis de testar)
// ---------------------------------------------------------

/** Dia da semana de uma data "AAAA-MM-DD": 0 = domingo ... 6 = sábado. */
export function weekdayOf(iso) {
  const { ano, mes, dia } = parseISO(iso);
  // UTC de propósito: o fuso do aparelho não pode "empurrar" o dia
  return new Date(Date.UTC(ano, mes - 1, dia)).getUTCDay();
}

/** Confere os campos de uma tarefa e devolve uma versão limpa. */
export function validateRoutineFields({ title, repeat, weekdays, date, time }) {
  const titulo = String(title ?? '').trim();
  if (!titulo) throw new Error('Informe o nome da tarefa.');
  if (titulo.length > MAX_TITLE) throw new Error(`O nome pode ter no máximo ${MAX_TITLE} caracteres.`);

  if (!REPEAT_OPTIONS.some((o) => o.value === repeat)) throw new Error('Repetição inválida.');

  const hora = time ?? '';
  if (hora !== '' && !HORA.test(String(hora))) throw new Error('Informe um horário válido.');

  let dias = [];
  let data = null;

  if (repeat === 'weekly') {
    const lista = Array.isArray(weekdays) ? weekdays : [];
    if (!lista.every((n) => Number.isInteger(n) && n >= 0 && n <= 6)) {
      throw new Error('Dia da semana inválido.');
    }
    dias = [...new Set(lista)].sort((a, b) => a - b);
    if (dias.length === 0) throw new Error('Escolha pelo menos um dia da semana.');
  }

  if (repeat === 'once') {
    if (!isValidISODate(date)) throw new Error('Informe a data da tarefa.');
    data = date;
  }

  return { title: titulo, repeat, weekdays: dias, date: data, time: hora };
}

/** Confere o registro completo de uma tarefa (usado ao importar backup). */
export function validateRoutineRecord(r) {
  const limpo = validateRoutineFields(r);
  if (typeof r.active !== 'boolean') throw new Error('situação (ativa/pausada) inválida');
  if (!isValidISODate(r.startDate)) throw new Error('data de início inválida');
  return { ...limpo, active: r.active, startDate: r.startDate };
}

/** Confere uma marcação de "feito" (usado ao importar backup). */
export function validateCheckRecord(c) {
  if (!c || typeof c !== 'object') throw new Error('registro inválido');
  if (!Number.isInteger(c.routineId) || c.routineId < 1) throw new Error('tarefa inválida');
  if (!isValidISODate(c.date)) throw new Error('data inválida');
  if (c.key !== `${c.routineId}|${c.date}`) throw new Error('chave inconsistente');
  return {
    key: c.key,
    routineId: c.routineId,
    date: c.date,
    doneAt: typeof c.doneAt === 'string' && c.doneAt ? c.doneAt : new Date().toISOString(),
  };
}

/** A tarefa vale neste dia? (veja a explicação no topo do arquivo) */
export function appliesOn(rotina, iso) {
  if (!rotina.active) return false;
  if (iso < rotina.startDate) return false;
  if (rotina.repeat === 'daily') return true;
  if (rotina.repeat === 'weekly') return rotina.weekdays.includes(weekdayOf(iso));
  if (rotina.repeat === 'once') return rotina.date === iso;
  return false;
}

/** Texto da repetição: "Todo dia", "Seg, Qua, Sex" ou "Só em 06/12/2026". */
export function describeRepeat(rotina) {
  if (rotina.repeat === 'daily') return 'Todo dia';
  if (rotina.repeat === 'weekly') {
    return rotina.weekdays.length === 7 ? 'Todo dia' : rotina.weekdays.map((n) => WEEKDAYS[n]).join(', ');
  }
  const { ano, mes, dia } = parseISO(rotina.date);
  return `Só em ${String(dia).padStart(2, '0')}/${String(mes).padStart(2, '0')}/${ano}`;
}

/** Ordem de exibição: com horário primeiro (cedo -> tarde), depois sem horário; empate por nome. */
function compararTarefas(a, b) {
  if (a.time !== b.time) {
    if (a.time === '') return 1;
    if (b.time === '') return -1;
    return a.time < b.time ? -1 : 1;
  }
  return a.title.localeCompare(b.title, 'pt-BR');
}

// ---------------------------------------------------------
// Operações no banco
// ---------------------------------------------------------

/**
 * Cria uma tarefa. `hoje` define desde quando ela vale (tarefas "só uma
 * vez" valem na própria data). Devolve o id.
 */
export async function addRoutine(dados, hoje = hojeISO()) {
  const limpo = validateRoutineFields(dados);
  return addRecord(STORES.ROUTINES, {
    ...limpo,
    active: true,
    startDate: limpo.repeat === 'once' ? limpo.date : hoje,
    createdAt: new Date().toISOString(),
  });
}

export function getRoutine(id) {
  return getRecord(STORES.ROUTINES, id);
}

/** Edita uma tarefa (só precisa mandar o que muda). As marcações antigas ficam. */
export async function updateRoutine(id, mudancas, hoje = hojeISO()) {
  const atual = await getRecord(STORES.ROUTINES, id);
  if (!atual) throw new Error('Tarefa não encontrada.');

  const novos = validateRoutineFields({ ...atual, ...mudancas });

  let startDate = atual.startDate;
  if (novos.repeat === 'once') startDate = novos.date;
  else if (atual.repeat === 'once') startDate = hoje;

  const atualizada = { ...atual, ...novos, startDate };
  await updateRecord(STORES.ROUTINES, atualizada);
  return atualizada;
}

/** Pausa (false) ou reativa (true) uma tarefa sem apagar nada. */
export async function setRoutineActive(id, ativa) {
  const atual = await getRecord(STORES.ROUTINES, id);
  if (!atual) throw new Error('Tarefa não encontrada.');
  const atualizada = { ...atual, active: Boolean(ativa) };
  await updateRecord(STORES.ROUTINES, atualizada);
  return atualizada;
}

/**
 * Exclui a tarefa e todas as suas marcações (numa transação).
 * Devolve { routine, checks } para a tela oferecer "Desfazer".
 */
export async function deleteRoutine(id) {
  return withTransaction([STORES.ROUTINES, STORES.ROUTINE_CHECKS], 'readwrite', async (stores) => {
    const routine = await awaitRequest(stores[STORES.ROUTINES].get(id));
    if (!routine) throw new Error('Tarefa não encontrada.');

    const checks = await awaitRequest(stores[STORES.ROUTINE_CHECKS].index('routineId').getAll(id));
    for (const c of checks) await awaitRequest(stores[STORES.ROUTINE_CHECKS].delete(c.key));
    await awaitRequest(stores[STORES.ROUTINES].delete(id));
    return { routine, checks };
  });
}

/** Recoloca uma tarefa excluída, com as marcações e o mesmo id ("Desfazer"). */
export async function restoreRoutine({ routine, checks }) {
  await withTransaction([STORES.ROUTINES, STORES.ROUTINE_CHECKS], 'readwrite', async (stores) => {
    await awaitRequest(stores[STORES.ROUTINES].put(routine));
    for (const c of checks) await awaitRequest(stores[STORES.ROUTINE_CHECKS].put(c));
  });
}

/** Todas as tarefas (inclusive pausadas), por nome. */
export async function listRoutines() {
  const todas = await getAllRecords(STORES.ROUTINES);
  return todas.sort((a, b) => a.title.localeCompare(b.title, 'pt-BR'));
}

/**
 * As tarefas que valem em um dia, cada uma com `done` (true/false),
 * mais os totais. É o que a tela Rotina e o Início mostram.
 */
export async function getDay(iso) {
  if (!isValidISODate(iso)) throw new Error('Data inválida.');

  const [rotinas, marcacoes] = await Promise.all([
    getAllRecords(STORES.ROUTINES),
    getRecordsByIndex(STORES.ROUTINE_CHECKS, 'date', IDBKeyRange.only(iso)),
  ]);
  const feitas = new Set(marcacoes.map((m) => m.routineId));

  const tasks = rotinas
    .filter((r) => appliesOn(r, iso))
    .sort(compararTarefas)
    .map((r) => ({ ...r, done: feitas.has(r.id) }));

  return { date: iso, tasks, total: tasks.length, doneCount: tasks.filter((t) => t.done).length };
}

// ---------------------------------------------------------
// Calendário e estatísticas do mês
// ---------------------------------------------------------

/**
 * Situação de um dia, para colorir o calendário:
 *   'none' sem tarefas | 'future' dia ainda não chegou | 'open' hoje, falta fazer
 *   'done' todas feitas | 'partial' algumas feitas (passado) | 'missed' nenhuma (passado)
 */
export function classifyDay(total, doneCount, date, hoje) {
  if (total === 0) return 'none';
  if (date > hoje) return 'future';
  if (doneCount === total) return 'done';
  if (date === hoje) return 'open';
  return doneCount === 0 ? 'missed' : 'partial';
}

/**
 * Calcula o mês inteiro (função pura). Devolve os dias e as estatísticas:
 * done/partial/missed, counted (dias que entram na conta), pctDone e pctNotDone.
 * Hoje só entra na conta se já estiver tudo feito; dias sem tarefa e futuros ficam de fora.
 */
export function computeMonth(rotinas, marcacoes, anoMes, hoje) {
  const [ano, mes] = anoMes.split('-').map(Number);
  const feitasPorDia = new Map();
  for (const m of marcacoes) {
    if (!feitasPorDia.has(m.date)) feitasPorDia.set(m.date, new Set());
    feitasPorDia.get(m.date).add(m.routineId);
  }
  const days = [];
  for (let dia = 1; dia <= diasNoMes(ano, mes); dia += 1) {
    const date = montarISO(ano, mes, dia);
    const doDia = rotinas.filter((r) => appliesOn(r, date));
    const feitas = feitasPorDia.get(date);
    const doneCount = doDia.filter((r) => feitas?.has(r.id)).length;
    days.push({ date, day: dia, total: doDia.length, doneCount, status: classifyDay(doDia.length, doneCount, date, hoje) });
  }
  const contar = (status) => days.filter((d) => d.status === status).length;
  const done = contar('done');
  const partial = contar('partial');
  const missed = contar('missed');
  const counted = done + partial + missed;
  const pctDone = counted === 0 ? 0 : Math.round((done * 100) / counted);
  return { anoMes, days, stats: { done, partial, missed, counted, pctDone, pctNotDone: counted === 0 ? 0 : 100 - pctDone } };
}

/** Carrega do banco e calcula o mês ("AAAA-MM"). */
export async function getMonthOverview(anoMes, hoje = hojeISO()) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(anoMes)) throw new Error('Mês inválido.');
  const [rotinas, marcacoes] = await Promise.all([
    getAllRecords(STORES.ROUTINES),
    getRecordsByIndex(STORES.ROUTINE_CHECKS, 'date', IDBKeyRange.bound(`${anoMes}-01`, `${anoMes}-31`)),
  ]);
  return computeMonth(rotinas, marcacoes, anoMes, hoje);
}

/**
 * Marca (done = true) ou desmarca (false) a tarefa em um dia.
 * Recusa dias que ainda não chegaram e dias em que a tarefa não vale.
 */
export async function setDone(routineId, date, done, hoje = hojeISO()) {
  if (!isValidISODate(date)) throw new Error('Data inválida.');
  if (date > hoje) throw new Error('Não dá para marcar um dia que ainda não chegou.');

  return withTransaction([STORES.ROUTINES, STORES.ROUTINE_CHECKS], 'readwrite', async (stores) => {
    const rotina = await awaitRequest(stores[STORES.ROUTINES].get(routineId));
    if (!rotina) throw new Error('Tarefa não encontrada.');
    if (!appliesOn(rotina, date)) throw new Error('Esta tarefa não vale neste dia.');

    const key = `${routineId}|${date}`;
    if (done) {
      await awaitRequest(
        stores[STORES.ROUTINE_CHECKS].put({ key, routineId, date, doneAt: new Date().toISOString() })
      );
    } else {
      await awaitRequest(stores[STORES.ROUTINE_CHECKS].delete(key));
    }
    return done;
  });
}
