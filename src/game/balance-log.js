// Datos de balance: un resumen anónimo por partida para ver qué mesas, cartas y rivales están mal medidos.
// No lleva usuario, aparato ni hora, y no sale nada hasta que el jugador acepta (settings.share: null = sin
// contestar). Lo valida y guarda log_balance en Supabase (supabase/migrations); se mira en balance.html.
import { rpc } from './cloud.js';
import { loadSettings } from './run.js';
import { loadStats } from './achievements.js';
import { floorTier } from './difficulty.js';
import { LONG_RANGE } from '../data/pieces.js';

// Sube al cambiar el reparto o la dificultad: permite comparar antes y después.
export const BALANCE_VERSION = 2;
export const LOW_MOBILITY = 3; // con tres piezas o menos para elegir, el turno cuenta como «trabado»
const MAX_THINK = 120; // un turno con el móvil en la mesa no son diez minutos pensando

// Ni pruebas automáticas ni el servidor local ensucian los datos.
const live = () => !navigator.webdriver && !['localhost', '127.0.0.1', ''].includes(location.hostname);
let pending = []; // lo jugado antes de contestar el aviso; vive en memoria y se pierde si dice que no

const send = (e) => rpc('log_balance', { e }, { keepalive: true }).catch(() => {}); // sin red se pierde y ya
export function logBalance(kind, data) {
  const share = loadSettings().share;
  if (share === false || !live()) return;
  const e = { kind, v: BALANCE_VERSION, ...data };
  if (share) send(e);
  else pending = [...pending.slice(-19), e];
}
export const askBalance = () => loadSettings().share == null && pending.length > 0;
export function answerBalance(yes) { if (yes) pending.forEach(send); pending = []; }

const experience = () => { const w = loadStats().wins || 0; return w < 3 ? 'nuevo' : w < 20 ? 'medio' : 'veterano'; };
const table = (node, run, match, settings) => ({
  floor: node.floor, floors: run.map.floors, band: floorTier(node.floor, run.map.floors), size: match.board.rows + 'x' + match.board.cols,
  shape: match.board.shape, mod: node.modifier, diff: run.tutorial ? 'facil' : settings.difficulty, tut: !!run.tutorial, exp: experience(),
  boss: match.pieces.find((p) => p.boss)?.boss,
});

// Lleva la cuenta de una partida de la run. `match.tally` viaja con la partida guardada (freezeMatch).
export function trackMatch({ node, run, match, settings, resumed }) {
  const mine = () => match.pieces.filter((p) => p.color === 'light');
  const look = () => { const n = mine().map((p) => match.legal(p).length); return { can: n.filter(Boolean).length, moves: n.reduce((a, b) => a + b, 0) }; };
  const info = table(node, run, match, settings);
  if (!resumed) {
    const at = look(), army = mine();
    match.tally = { turns: 0, can: 0, moves: 0, low: 0, secs: 0, cards: [], start: { army: army.length, can0: at.can, moves0: at.moves, far: army.filter((p) => LONG_RANGE.includes(p.type)).length } };
    logBalance('start', info);
  }
  const s = match.tally;
  let since = 0, closed = !s; // una partida guardada antes de esta versión no trae cuenta: no se registra
  return {
    turn() { if (closed) return; since = Date.now(); if (s.last === match.turn) return; s.last = match.turn; const at = look(); s.turns++; s.can += at.can; s.moves += at.moves; if (at.can <= LOW_MOBILITY) s.low++; },
    moved() { if (closed || !since) return; s.secs += Math.min(MAX_THINK, (Date.now() - since) / 1000); since = 0; },
    card(id) { if (!closed) s.cards.push(id); },
    end(res) {
      if (closed) return;
      closed = true;
      const avg = (x) => +(x / Math.max(1, s.turns)).toFixed(1);
      logBalance('end', { ...info, ...s.start, res, turns: s.turns, secs: Math.round(s.secs), can: avg(s.can), moves: avg(s.moves), low: s.low, left: mine().length, foes: match.pieces.length - mine().length, muts: run.mutations || [], cards: s.cards.slice(0, 30) });
    },
  };
}
