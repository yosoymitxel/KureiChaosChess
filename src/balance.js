// Informe de balance del dueño (balance.html): lee balance_report con la cuenta abierta en el juego.
import { html, render, useState, useEffect } from './ui/lib.js';
import { rpc, cloudUser } from './game/cloud.js';
import { MODIFIERS } from './data/modifiers.js';
import { MUTATIONS } from './data/mutations.js';
import { BOSSES } from './data/bosses.js';
import { CARDS } from './game/cards.js';

const pct = (a, b) => (b ? Math.round((100 * a) / b) + ' %' : '–');
const num = (n) => n ?? '–';
const FEW = 20; // con menos partidas el porcentaje baila: la fila sale atenuada
const BANDS = { facil: 'Bajo', normal: 'Medio', dificil: 'Alto' }, DIFFS = { facil: 'Fácil', normal: 'Normal', dificil: 'Difícil' };
const EXP = { nuevo: 'Menos de 3 victorias', medio: 'De 3 a 19', veterano: '20 o más' };
const name = (id) => MODIFIERS[id]?.name || MUTATIONS[id]?.name || CARDS[id]?.name || id;

const VIEWS = [
  ['mod', 'Mecánica', name], ['size', 'Tablero', (s) => s.replace('x', '×')], ['band', 'Tramo de la torre', (s) => BANDS[s] || s],
  ['boss', 'Jefe', (s) => BOSSES[s]?.name || s], ['diff', 'Dificultad elegida', (s) => DIFFS[s] || s], ['exp', 'Experiencia', (s) => EXP[s] || s],
  ['shape', 'Forma', (s) => s], ['v', 'Versión del balance', (s) => s],
];

function Table({ head, rows }) {
  if (!rows.length) return html`<p class="empty">Todavía no hay datos de esto.</p>`;
  return html`<div class="scroll" tabindex="0"><table>
    <thead><tr>${head.map((h) => html`<th scope="col">${h}</th>`)}</tr></thead>
    <tbody>${rows.map(([n, first, ...cells]) => html`<tr class=${n < FEW ? 'few' : ''}><th scope="row">${first}</th>${cells.map((c) => html`<td>${c}</td>`)}</tr>`)}</tbody>
  </table></div>`;
}

function Report({ data }) {
  const [view, setView] = useState('mod');
  const total = data.tables.find((r) => r.dim === 'total');
  if (!total) return html`<p class="empty">Aún no llegó ninguna partida en este período.</p>`;
  const [, title, label] = VIEWS.find(([id]) => id === view);
  const open = (r) => Math.max(0, r.starts - r.ends);
  const held = (dim) => data.held.filter((h) => h.dim === dim).map((h) => [h.n, name(h.id), h.n, pct(h.wins, h.n)]);
  return html`
    <dl class="totals">
      ${[['Partidas', total.ends], ['Ganadas', pct(total.wins, total.played)], ['Sin terminar', pct(open(total) + total.dropped, total.starts)], ['Turnos por partida', num(total.turns)], ['Turnos trabados', total.low == null ? '–' : total.low + ' %']]
        .map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}
    </dl>
    <p class="note">Turno trabado: el jugador tenía tres piezas o menos para mover. Las filas atenuadas tienen menos de ${FEW} partidas.</p>
    <section class="panel">
      <label>Partidas por <select value=${view} onChange=${(e) => setView(e.currentTarget.value)}>${VIEWS.map(([id, t]) => html`<option value=${id}>${t.toLowerCase()}</option>`)}</select></label>
      <${Table} head=${[title, 'Partidas', 'Gana', 'Sin terminar', 'Turnos', 'Trabados', 'Piezas que mueven', 'Jugadas', 'Pensando']}
        rows=${data.tables.filter((r) => r.dim === view).map((r) => [r.ends, label(r.val), r.ends, pct(r.wins, r.played), pct(open(r) + r.dropped, r.starts), num(r.turns), r.low == null ? '–' : r.low + ' %', num(r.can), num(r.moves), r.secs == null ? '–' : Math.round(r.secs / 6) / 10 + ' min'])} />
    </section>
    <section class="panel"><h2>Mutaciones en la partida</h2><${Table} head=${['Mutación', 'Partidas', 'Gana']} rows=${held('muts')} /></section>
    <section class="panel"><h2>Cartas jugadas</h2><${Table} head=${['Carta', 'Partidas', 'Gana']} rows=${held('cards')} /></section>
    <section class="panel"><h2>Premios elegidos</h2><${Table} head=${['Premio', 'Ofrecido', 'Elegido']} rows=${data.picks.map((p) => [p.offered, name(p.id), p.offered, pct(p.taken, p.offered)])} /></section>
    <section class="panel"><h2>Minijuegos</h2><${Table} head=${['Minijuego', 'Nivel', 'Partidas', 'Gana']} rows=${data.minis.map((m) => [m.n, name(m.id), DIFFS[m.diff] || m.diff, m.n, pct(m.wins, m.n)])} /></section>`;
}

const ERRORS = {
  auth: 'Entra con tu cuenta en el juego (Ajustes → Perfil) y vuelve a abrir esta página en el mismo navegador.',
  42501: 'Esta cuenta no tiene permiso para ver el informe.',
};
function App() {
  const [days, setDays] = useState(30), [data, setData] = useState(null), [error, setError] = useState(null);
  useEffect(() => {
    let stale = false;
    setData(null); setError(null);
    rpc('balance_report', { days }, { signed: true }).then((d) => !stale && setData(d), (e) => !stale && setError(ERRORS[e.code] || ERRORS[e.message] || (e.status === 401 ? ERRORS.auth : 'No se pudo cargar el informe. Revisa la conexión y vuelve a probar.')));
    return () => { stale = true; };
  }, [days]);
  return html`<header><h1>Balance</h1><a class="btn sm" href="./">Volver al juego</a></header>
    ${cloudUser() && html`<div class="segmented sm" role="group" aria-label="Período">${[[7, '7 días'], [30, '30 días'], [180, '6 meses']].map(([d, l]) => html`<button class=${days === d ? 'on' : ''} aria-pressed=${days === d} onClick=${() => setDays(d)}>${l}</button>`)}</div>`}
    ${error ? html`<p class="empty" role="alert">${error}</p>` : data ? html`<${Report} data=${data} />` : html`<p class="empty" aria-live="polite">Cargando…</p>`}`;
}
render(html`<${App} />`, document.getElementById('balance'));
