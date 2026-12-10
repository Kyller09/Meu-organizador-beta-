// ==========================================================
// views/rotina.js — tela Rotina
// Responsabilidade: calendário do mês, tarefas do dia com marcação de "feito",
// gráfico de cumprimento, formulário de tarefa e lista de todas as tarefas
// (editar, pausar, excluir com "Desfazer"). Regras em routines.js.
// ==========================================================

import {
  REPEAT_OPTIONS,
  WEEKDAYS,
  addRoutine,
  updateRoutine,
  getRoutine,
  setRoutineActive,
  deleteRoutine,
  restoreRoutine,
  listRoutines,
  getDay,
  getMonthOverview,
  weekdayOf,
  setDone,
  describeRepeat,
} from '../routines.js';
import { hojeISO, diasEntre, formatarDataLonga, capitalizar, somarMeses, nomeDoMes } from '../utils.js';
import {
  el,
  limpar,
  preencherSelect,
  mostrarErroForm,
  limparErroForm,
  mostrarToast,
  tratarErro,
  avisarMudanca,
} from '../ui.js';

const $ = (id) => document.getElementById(id);

let diaVisto = hojeISO(); // dia mostrado ("AAAA-MM-DD")
let editandoId = null; // tarefa em edição (null = cadastrando)
let sequencia = 0;
let ultimaVisao = null; // último mês calculado (para trocar o tipo de gráfico sem recarregar)

export function iniciarRotina() {
  preencherSelect($('rotina-repeticao'), REPEAT_OPTIONS, 'daily');

  // Uma caixinha por dia da semana (0 = domingo ... 6 = sábado)
  $('rotina-dias').append(
    ...WEEKDAYS.map((nome, numero) =>
      el(
        'label',
        { class: 'dia-opcao' },
        el('input', { type: 'checkbox', value: numero }),
        el('span', { text: nome })
      )
    )
  );

  $('rotina-data').value = hojeISO();
  atualizarCamposRepeticao();

  $('rotina-repeticao').addEventListener('change', atualizarCamposRepeticao);
  $('rotina-mes-anterior').addEventListener('click', () => mudarMes(-1));
  $('rotina-mes-proximo').addEventListener('click', () => mudarMes(1));
  $('rotina-hoje').addEventListener('click', () => {
    diaVisto = hojeISO();
    renderRotina().catch(tratarErro);
  });
  $('form-rotina').addEventListener('submit', salvar);
  $('rotina-cancelar').addEventListener('click', limparFormulario);
  $('tela-rotina').addEventListener('click', aoClicar);
}

/** Mostra só os campos que fazem sentido para a repetição escolhida. */
function atualizarCamposRepeticao() {
  const repeticao = $('rotina-repeticao').value;
  $('rotina-campo-dias').hidden = repeticao !== 'weekly';
  $('rotina-campo-data').hidden = repeticao !== 'once';
}

/** Vai para o mês anterior/seguinte (o dia escolhido acompanha, sem passar do fim do mês). */
function mudarMes(delta) {
  diaVisto = somarMeses(diaVisto, delta);
  renderRotina().catch(tratarErro);
}

function diasMarcados() {
  return [...$('rotina-dias').querySelectorAll('input:checked')].map((i) => Number(i.value));
}

function limparFormulario() {
  editandoId = null;
  $('rotina-titulo').value = '';
  $('rotina-repeticao').value = 'daily';
  $('rotina-dias').querySelectorAll('input').forEach((i) => {
    i.checked = false;
  });
  $('rotina-data').value = hojeISO();
  $('rotina-hora').value = '';
  atualizarCamposRepeticao();
  $('rotina-form-titulo').textContent = 'Nova tarefa';
  $('rotina-salvar').textContent = 'Adicionar tarefa';
  $('rotina-cancelar').hidden = true;
  limparErroForm($('rotina-erro'));
}

/** Cancela uma edição em andamento (usado depois de restaurar um backup). */
export function cancelarEdicaoRotina() {
  if (editandoId !== null) limparFormulario();
}

async function salvar(evento) {
  evento.preventDefault();
  const botao = $('rotina-salvar');
  const erro = $('rotina-erro');
  if (botao.disabled) return;
  botao.disabled = true;
  limparErroForm(erro);

  try {
    const dados = {
      title: $('rotina-titulo').value,
      repeat: $('rotina-repeticao').value,
      weekdays: diasMarcados(),
      date: $('rotina-data').value,
      time: $('rotina-hora').value,
    };

    if (editandoId !== null) {
      await updateRoutine(editandoId, dados);
      mostrarToast('Tarefa atualizada.');
    } else {
      await addRoutine(dados);
      mostrarToast('Tarefa adicionada.');
    }

    // Tarefa "só uma vez": vai para o dia dela, senão ficaria invisível na lista do dia
    if (dados.repeat === 'once') diaVisto = dados.date;
    limparFormulario();
    avisarMudanca();
  } catch (e) {
    mostrarErroForm(erro, e.message);
  } finally {
    botao.disabled = false;
  }
}

async function iniciarEdicao(id) {
  const r = await getRoutine(id);
  if (!r) throw new Error('Tarefa não encontrada.');

  editandoId = id;
  $('rotina-titulo').value = r.title;
  $('rotina-repeticao').value = r.repeat;
  $('rotina-dias').querySelectorAll('input').forEach((i) => {
    i.checked = r.weekdays.includes(Number(i.value));
  });
  $('rotina-data').value = r.date ?? hojeISO();
  $('rotina-hora').value = r.time;
  atualizarCamposRepeticao();
  $('rotina-form-titulo').textContent = 'Editar tarefa';
  $('rotina-salvar').textContent = 'Salvar alterações';
  $('rotina-cancelar').hidden = false;
  limparErroForm($('rotina-erro'));

  $('form-rotina').scrollIntoView({ behavior: 'smooth', block: 'center' });
  $('rotina-titulo').focus();
}

async function excluir(id) {
  const copia = await deleteRoutine(id);
  if (editandoId === id) limparFormulario();
  avisarMudanca();
  mostrarToast('Tarefa excluída.', {
    acaoRotulo: 'Desfazer',
    duracao: 7000,
    aoAcionar: async () => {
      await restoreRoutine(copia);
      avisarMudanca();
    },
  });
}

async function aoClicar(evento) {
  const botao = evento.target.closest('button[data-acao]');
  if (!botao) return;
  const id = Number(botao.dataset.id);

  try {
    switch (botao.dataset.acao) {
      case 'grafico-tipo':
        tipoGrafico = botao.dataset.tipo;
        try {
          localStorage.setItem('rotina-grafico', botao.dataset.tipo);
        } catch {
          /* sem localStorage: a escolha vale só até recarregar */
        }
        if (ultimaVisao) desenharGrafico(ultimaVisao);
        break;
      case 'escolher-dia':
        diaVisto = botao.dataset.data;
        await renderRotina();
        break;
      case 'alternar':
        // O estado desejado vem do que está na tela: tocar duas vezes rápido
        // envia o mesmo pedido, sem "inverter" de novo.
        await setDone(id, diaVisto, botao.getAttribute('aria-checked') !== 'true');
        avisarMudanca();
        break;
      case 'editar-rotina':
        await iniciarEdicao(id);
        break;
      case 'pausar-rotina':
        await setRoutineActive(id, botao.dataset.ativa !== 'true');
        avisarMudanca();
        break;
      case 'excluir-rotina':
        await excluir(id);
        break;
    }
  } catch (e) {
    tratarErro(e);
  }
}

// ---------------------------------------------------------
// Desenho da tela
// ---------------------------------------------------------

function rotuloDoDia(iso, hoje) {
  const diferenca = diasEntre(hoje, iso);
  const nome = capitalizar(formatarDataLonga(iso));
  if (diferenca === 0) return `Hoje · ${nome}`;
  if (diferenca === -1) return `Ontem · ${nome}`;
  if (diferenca === 1) return `Amanhã · ${nome}`;
  return nome;
}

function itemDoDia(tarefa, futuro) {
  return el(
    'li',
    { class: 'item' },
    el(
      'button',
      {
        type: 'button',
        class: 'tarefa',
        role: 'checkbox',
        'aria-checked': tarefa.done ? 'true' : 'false',
        disabled: futuro,
        dataset: { acao: 'alternar', id: tarefa.id },
      },
      el('span', { class: 'tarefa__caixa', 'aria-hidden': 'true', text: '✓' }),
      el(
        'span',
        { class: 'item__corpo' },
        el('span', { class: 'item__titulo', text: tarefa.title }),
        tarefa.time && el('span', { class: 'item__meta evento-hora', text: tarefa.time })
      )
    )
  );
}

function itemDaLista(r) {
  return el(
    'li',
    { class: r.active ? 'item' : 'item item--pausado' },
    el(
      'div',
      { class: 'item__corpo' },
      el('p', { class: 'item__titulo', text: r.title }),
      el(
        'div',
        { class: 'item__meta' },
        el('span', { class: 'chip', text: describeRepeat(r) }),
        r.time && el('span', { class: 'evento-hora', text: r.time }),
        !r.active && el('span', { class: 'chip chip--alerta', text: 'Pausada' })
      )
    ),
    el(
      'div',
      { class: 'item__lado' },
      el(
        'div',
        { class: 'item__acoes' },
        el('button', { type: 'button', class: 'btn-mini', dataset: { acao: 'editar-rotina', id: r.id }, text: 'Editar' }),
        el('button', {
          type: 'button',
          class: 'btn-mini',
          dataset: { acao: 'pausar-rotina', id: r.id, ativa: r.active ? 'true' : 'false' },
          text: r.active ? 'Pausar' : 'Ativar',
        })
      ),
      el('button', { type: 'button', class: 'btn-mini btn-mini--perigo', dataset: { acao: 'excluir-rotina', id: r.id }, text: 'Excluir' })
    )
  );
}

export async function renderRotina() {
  const minha = ++sequencia;
  const hoje = hojeISO();
  const mes = diaVisto.slice(0, 7);
  const [dia, todas, visao] = await Promise.all([getDay(diaVisto), listRoutines(), getMonthOverview(mes, hoje)]);
  if (minha !== sequencia) return;

  const futuro = diaVisto > hoje;

  $('rotina-dia-rotulo').textContent = rotuloDoDia(diaVisto, hoje);
  $('rotina-hoje').hidden = diaVisto === hoje;

  desenharCalendario(visao, hoje);
  desenharGrafico(visao);

  // Progresso
  const pct = dia.total === 0 ? 0 : Math.round((dia.doneCount * 100) / dia.total);
  $('rotina-progresso-valor').textContent = `${dia.doneCount} de ${dia.total}`;
  $('rotina-progresso-barra').style.width = `${pct}%`;
  $('rotina-progresso-nota').textContent =
    dia.total === 0
      ? 'Nenhuma tarefa neste dia'
      : futuro
        ? 'Dia futuro: só dá para visualizar'
        : dia.doneCount === dia.total
          ? 'Tudo feito!'
          : `${pct}% concluído`;

  // Tarefas do dia
  const listaDia = $('lista-rotina-dia');
  limpar(listaDia);
  if (dia.tasks.length === 0) {
    listaDia.append(el('li', { class: 'lista__vazio', text: 'Nenhuma tarefa para este dia.' }));
  } else {
    listaDia.append(...dia.tasks.map((t) => itemDoDia(t, futuro)));
  }

  // Todas as tarefas
  const listaTodas = $('lista-rotina-todas');
  limpar(listaTodas);
  if (todas.length === 0) {
    listaTodas.append(el('li', { class: 'lista__vazio', text: 'Você ainda não criou nenhuma tarefa.' }));
  } else {
    listaTodas.append(...todas.map(itemDaLista));
  }
}

const STATUS_TEXTO = {
  none: 'sem tarefas',
  future: 'ainda não chegou',
  open: 'em andamento',
  done: 'tudo feito',
  partial: 'parcial',
  missed: 'nenhuma feita',
};

function desenharCalendario(visao, hoje) {
  const grade = $('rotina-calendario');
  limpar(grade);
  grade.dataset.mes = visao.anoMes;
  $('rotina-mes-rotulo').textContent = capitalizar(nomeDoMes(visao.anoMes));

  // Espaços vazios até o dia da semana do dia 1
  const vazios = weekdayOf(`${visao.anoMes}-01`);
  for (let i = 0; i < vazios; i += 1) {
    grade.append(el('span', { class: 'dia-cel dia-cel--vazio', 'aria-hidden': 'true' }));
  }

  for (const d of visao.days) {
    const classes = ['dia-cel', `dia-cel--${d.status}`];
    if (d.date === hoje) classes.push('dia-cel--hoje');
    if (d.date === diaVisto) classes.push('dia-cel--selecionado');
    const mostrarFracao = d.total > 0 && d.date <= hoje;
    grade.append(
      el(
        'button',
        {
          type: 'button',
          class: classes.join(' '),
          'aria-label': `${d.day}: ${STATUS_TEXTO[d.status]}${mostrarFracao ? `, ${d.doneCount} de ${d.total}` : ''}`,
          'aria-pressed': d.date === diaVisto ? 'true' : 'false',
          dataset: { acao: 'escolher-dia', data: d.date },
        },
        el('span', { text: String(d.day) }),
        mostrarFracao && el('span', { class: 'dia-cel__fracao', text: `${d.doneCount}/${d.total}` })
      )
    );
  }
}

// ---------------------------------------------------------
// Gráficos do mês: pizza, barras e linha (o usuário escolhe)
// ---------------------------------------------------------

const SVG_NS = 'http://www.w3.org/2000/svg';
const TIPOS_GRAFICO = ['pizza', 'barras', 'linha'];

let tipoGrafico = null; // escolha da sessão (vale mesmo sem localStorage)

function lerTipoGrafico() {
  if (tipoGrafico) return tipoGrafico;
  try {
    const t = localStorage.getItem('rotina-grafico');
    return TIPOS_GRAFICO.includes(t) ? t : 'pizza';
  } catch {
    return 'pizza';
  }
}

/** Cria um elemento SVG (sem innerHTML). */
function svg(tag, atributos = {}, ...filhos) {
  const no = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(atributos)) no.setAttribute(k, String(v));
  for (const f of filhos) no.append(f);
  return no;
}

function svgTexto(x, y, texto, anchor = 'middle') {
  const t = svg('text', { x, y, 'text-anchor': anchor });
  t.textContent = texto;
  return t;
}

function desenharGrafico(visao) {
  ultimaVisao = visao;
  const tipo = lerTipoGrafico();
  document.querySelectorAll('#rotina-grafico .seg').forEach((b) => {
    b.setAttribute('aria-pressed', b.dataset.tipo === tipo ? 'true' : 'false');
  });

  const area = $('rotina-grafico-area');
  limpar(area);
  const { counted, pctDone, pctNotDone } = visao.stats;

  if (counted === 0) {
    area.append(el('p', { class: 'lista__vazio', text: 'Ainda sem dias para comparar neste mês.' }));
    $('rotina-grafico-nota').textContent =
      'Os dias entram na conta depois que passam (hoje só conta se já estiver tudo feito).';
    return;
  }

  if (tipo === 'pizza') graficoPizza(area, visao.stats);
  else if (tipo === 'barras') graficoBarras(area, visao);
  else graficoLinha(area, visao);

  const notas = {
    pizza: `${pctDone}% cumpridos · ${pctNotDone}% não cumpridos (parciais + nenhuma feita), em ${counted} ${counted === 1 ? 'dia' : 'dias'}.`,
    barras: 'Cada barra é um dia: a altura é o % das tarefas feitas naquele dia.',
    linha: 'Mostra como o % de dias cumpridos do mês foi evoluindo dia após dia.',
  };
  $('rotina-grafico-nota').textContent = notas[tipo];
}

function graficoPizza(area, { done, partial, missed, counted, pctDone, pctNotDone }) {
  const a = (done * 100) / counted;
  const b = a + (partial * 100) / counted;
  const pizza = el('div', {
    class: 'pizza',
    role: 'img',
    'aria-label': `${pctDone}% dos dias cumpridos e ${pctNotDone}% não cumpridos`,
  });
  pizza.style.background = `conic-gradient(var(--verde) 0 ${a}%, var(--amarelo) ${a}% ${b}%, var(--vermelho) ${b}% 100%)`;

  const linha = (cor, nome, dias) =>
    el(
      'li',
      {},
      el('span', { class: `ponto ponto--${cor}` }),
      el(
        'span',
        { class: 'legenda__texto' },
        nome,
        el('small', { text: `${dias} ${dias === 1 ? 'dia' : 'dias'} · ${Math.round((dias * 100) / counted)}%` })
      )
    );
  area.append(
    el(
      'div',
      { class: 'grafico-rosca' },
      pizza,
      el('ul', { class: 'legenda' }, linha('verde', 'Cumpridos', done), linha('amarelo', 'Parciais', partial), linha('vermelho', 'Nenhuma feita', missed))
    )
  );
}

const L = 320; // largura do desenho SVG
const A = 150; // altura
const ESQ = 26; // margem esquerda (rótulos do eixo)
const TOPO = 8;
const BASE = A - 20; // linha do 0%

const yDe = (pct) => BASE - (pct / 100) * (BASE - TOPO);

function eixoY() {
  const itens = [];
  for (const pct of [0, 50, 100]) {
    itens.push(svg('line', { class: 'eixo', x1: ESQ, x2: L, y1: yDe(pct), y2: yDe(pct) }), svgTexto(ESQ - 4, yDe(pct) + 3, `${pct}%`, 'end'));
  }
  return itens;
}

function graficoBarras(area, visao) {
  const n = visao.days.length;
  const largura = (L - ESQ) / n;
  const grafico = svg('svg', { class: 'grafico-svg', viewBox: `0 0 ${L} ${A}`, role: 'img', 'aria-label': 'Gráfico de barras: percentual de tarefas feitas em cada dia do mês' }, ...eixoY());
  for (const d of visao.days) {
    const x = ESQ + (d.day - 1) * largura;
    if (d.day === 1 || (d.day % 5 === 0 && n - d.day > 2) || d.day === n) grafico.append(svgTexto(x + largura / 2, A - 6, String(d.day)));
    if (d.total === 0 || d.status === 'future') continue;
    const pct = (d.doneCount * 100) / d.total;
    const altura = Math.max(pct === 0 ? 2 : 3, BASE - yDe(pct));
    grafico.append(svg('rect', { class: `svg-${d.status}`, x: x + 1, y: BASE - altura, width: Math.max(1, largura - 2), height: altura, rx: 1.5 }));
  }
  area.append(grafico);
}

function graficoLinha(area, visao) {
  const n = visao.days.length;
  const passo = (L - ESQ - 10) / Math.max(1, n - 1);
  const xDe = (dia) => ESQ + 5 + (dia - 1) * passo;

  // % de dias cumpridos acumulado: só nos dias que entram na conta
  let feitos = 0;
  let contados = 0;
  const pontos = [];
  for (const d of visao.days) {
    if (!['done', 'partial', 'missed'].includes(d.status)) continue;
    contados += 1;
    if (d.status === 'done') feitos += 1;
    pontos.push({ x: xDe(d.day), y: yDe((feitos * 100) / contados), dia: d.day, pct: Math.round((feitos * 100) / contados) });
  }

  const grafico = svg('svg', { class: 'grafico-svg', viewBox: `0 0 ${L} ${A}`, role: 'img', 'aria-label': 'Gráfico de linha: evolução do percentual de dias cumpridos no mês' }, ...eixoY());
  for (const dia of [1, 5, 10, 15, 20, 25, n]) {
    if (dia <= n) grafico.append(svgTexto(xDe(dia), A - 6, String(dia)));
  }
  if (pontos.length > 1) {
    grafico.append(svg('polyline', { class: 'svg-linha', points: pontos.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ') }));
  }
  for (const p of pontos) grafico.append(svg('circle', { class: 'svg-ponto', cx: p.x.toFixed(1), cy: p.y.toFixed(1), r: pontos.length > 16 ? 2 : 3 }));
  const ultimo = pontos[pontos.length - 1];
  grafico.append(svgTexto(Math.min(ultimo.x, L - 14), Math.max(ultimo.y - 7, 10), `${ultimo.pct}%`));
  area.append(grafico);
}
