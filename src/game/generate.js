// Procedural generation: run map, board shapes and starting armies.
import { mulberry32, pickFrom } from '../core/rng.js';
import { key, threatenedPieces, legalMoves, ctxOf, linkPortalPair, canHit, cellsOf, walkable } from './rules.js';
import { BOSSES } from '../data/bosses.js';
import { LONG_RANGE } from '../data/pieces.js';
import { applyMutations } from '../data/mutations.js';
import { pickModifier, miniBossFloors, armyForFloor, ARMY_STEPS, isMiniModifier, RARE_TYPES, MINI_BOSSES, FINAL_BOSSES } from './difficulty.js';
import { t, localize } from '../i18n/index.js';
import { mechOf } from './mechanics.js';

export function generateMap(seed, prefs) {
  const rng = mulberry32(seed);
  const floors = 5 + Math.floor(rng() * 11);
  // Mini-jefes de control: un solo nodo, sin hermanos, en los tercios medio y tardío (ver difficulty.js).
  const miniBoss = new Set(miniBossFloors(floors, rng));
  const layouts = Array.from({ length: floors }, (_, f) => (f === 0 || f === floors - 1 || miniBoss.has(f) ? 1 : 2 + Math.floor(rng() * 2)));
  const nodes = [], connections = [];
  const usedMinis = []; // un minijuego no se repite dentro de la run
  let prev = []; // mecánicas del piso anterior: no se repiten al bajar
  // Ritmo: nada de descanso tras la primera pelea, nunca minijuegos en dos pisos seguidos ni un piso
  // que obligue a jugar uno (como mucho uno por piso), y antes de cada jefe se ofrece un descanso.
  const bossNext = (f) => f + 1 === floors - 1 || miniBoss.has(f + 1);
  layouts.forEach((nc, f) => {
    const isBoss = f === floors - 1, isFirst = f === 0, isMiniBoss = miniBoss.has(f);
    const here = [];
    const noMini = () => nc === 1 || prev.some(isMiniModifier) || here.some(isMiniModifier);
    for (let c = 0; c < nc; c++) {
      const nodeSeed = Math.floor(rng() * 1e6);
      const skip = [...prev, ...here, ...(f === 1 ? ['rest', 'bag'] : [])];
      let modifier = isFirst ? 'none' : (isBoss || isMiniBoss) ? 'boss'
        : pickModifier(rng, { floor: f, floors, skip, usedMinis, prefs, noMini: noMini() }) ?? 'rest';
      if (c === nc - 1 && nc > 1 && bossNext(f) && !here.includes('rest') && !prev.includes('rest')) modifier = 'rest';
      if (isMiniModifier(modifier)) usedMinis.push(modifier);
      here.push(modifier);
      nodes.push({ id: `f${f}c${c}`, floor: f, column: c, totalCols: nc, modifier, seed: nodeSeed, isBoss, isMiniBoss, isFirst });
    }
    prev = here;
  });
  // Garantía de ritmo: en runs de 8 pisos o más caen al menos dos minijuegos distintos. Si el
  // sorteo no los trajo, un nodo común del camino se convierte en uno que falte.
  if (floors >= 8) {
    const count = () => nodes.filter((n) => isMiniModifier(n.modifier)).length;
    // Primero lejos de otro minijuego; si no alcanza, vale el piso de al lado. Nunca dos en un piso
    // ni en uno de un solo nodo: siempre queda una partida como alternativa.
    const miniNear = (f, span) => nodes.some((o) => Math.abs(o.floor - f) <= span && isMiniModifier(o.modifier));
    const spare = nodes.filter((n) => n.floor >= 2 && n.totalCols > 1 && !n.isBoss && !n.isMiniBoss && n.modifier !== 'rest');
    spare.sort((a, b) => (Number(['bag', 'elite'].includes(a.modifier)) - Number(['bag', 'elite'].includes(b.modifier))));
    for (const span of [1, 0]) for (const n of spare) {
      if (count() >= 2) break;
      if (isMiniModifier(n.modifier) || miniNear(n.floor, span)) continue;
      const id = pickModifier(rng, { floor: n.floor, floors, usedMinis, mini: true, prefs });
      if (!id) break;
      n.modifier = id;
      usedMinis.push(id);
    }
  }
  const nodeAt = (f, c) => nodes.find((n) => n.floor === f && n.column === c);
  for (let f = 0; f < floors - 1; f++) {
    const cc = layouts[f], nc = layouts[f + 1];
    for (let c = 0; c < cc; c++) {
      const ti = Math.round((cc > 1 ? c / (cc - 1) : 0.5) * (nc - 1));
      const targets = new Set([ti]);
      if (nc > 1) {
        if (rng() < 0.5) targets.add(Math.max(0, ti - 1));
        if (rng() < 0.5) targets.add(Math.min(nc - 1, ti + 1));
      }
      for (const t of targets) connections.push({ from: nodeAt(f, c).id, to: nodeAt(f + 1, t).id });
    }
    for (let c = 0; c < nc; c++) {
      const to = nodeAt(f + 1, c);
      if (!connections.some((cn) => cn.to === to.id)) {
        const si = Math.round((nc > 1 ? c / (nc - 1) : 0.5) * (cc - 1));
        connections.push({ from: nodeAt(f, si).id, to: to.id });
      }
    }
  }
  return { nodes, floors, connections, layouts };
}

// Run de aprendizaje: cuatro pisos en línea y cada uno enseña una sola cosa.
const LESSONS = [
  ['none', t('lesson.none', 'Toca una pieza tuya para ver adónde va y una rival para ver su alcance en rojo. Ganas al capturar su rey.')],
  ['ice', t('lesson.ice', 'Las casillas especiales se explican al tocarlas. Sobre el hielo las piezas resbalan hasta chocar.')],
  ['mates', t('lesson.mates', 'Entre partida y partida salen minijuegos. Si ganas, quedan abiertos para jugarlos sueltos desde el menú.')],
  ['boss', t('lesson.boss', 'Arriba de la torre espera un jefe: ocupa varias casillas y aguanta varios golpes. Las cartas de tu mano ayudan.')],
];
// La lección se traduce al mostrarla: la run pudo crearse en otro idioma.
export function lessonText(node) {
  return node.lesson && (LESSONS.find(([m]) => m === node.modifier)?.[1] ?? node.lesson);
}
export function tutorialMap(seed) {
  const rng = mulberry32(seed);
  const last = LESSONS.length - 1;
  const nodes = LESSONS.map(([modifier, lesson], f) => ({ id: `f${f}c0`, floor: f, column: 0, totalCols: 1, modifier, seed: Math.floor(rng() * 1e6), isBoss: f === last, isMiniBoss: false, isFirst: f === 0, lesson }));
  const connections = nodes.slice(1).map((n, i) => ({ from: nodes[i].id, to: n.id }));
  return { nodes, floors: nodes.length, connections, layouts: nodes.map(() => 1) };
}


const SHAPES = ['diamond', 'hourglass', 'cross', 'fortress', 'random', 'stripes', 'scatter', 'lake', 'canyon', 'islands', 'ring', 'bridges', 'checker'];

// `opts` (partida local): `size` fija filas y columnas; `shape` fija la forma ('classic': sin huecos).
export function generateBoard(seed, floor, totalFloors, modifier, opts = {}) {
  const rng = mulberry32(seed);
  const t = totalFloors > 1 ? floor / (totalFloors - 1) : 0;
  // Los primeros pisos son un 8×8 de los de siempre para aprender piezas y mutaciones;
  // de ahí el tablero crece hasta 12.
  const small = t < 0.2;
  const base = 8 + Math.round(t * 4);
  // El Contagio pide 10 filas: cuatro líneas por bando y dos de tierra de nadie.
  const size = opts.size || mechOf(modifier)?.size;
  const rows = Math.max(modifier === 'contagion' ? 10 : 0, size || (small ? 8 : Math.max(9, Math.min(12, base + (rng() < 0.5 ? 1 : 0)))));
  const cols = size || (small ? 8 : Math.max(9, Math.min(12, base + (rng() < 0.5 ? 1 : 0))));
  const safe = rows <= 9 ? 2 : rows <= 10 ? 3 : 4;
  // Contra un jefe el centro queda abierto: un lago o un cañón en medio lo dejaban fuera de alcance.
  const shape = opts.shape || pickFrom(rng, modifier === 'boss' ? SHAPES.filter((x) => !['lake', 'canyon', 'islands', 'bridges', 'ring'].includes(x)) : SHAPES);
  const holes = new Set();
  const addSym = (r, c) => {
    for (const [rr, cc] of [[r, c], [rows - 1 - r, c], [r, cols - 1 - c], [rows - 1 - r, cols - 1 - c]])
      if (rr >= safe && rr < rows - safe && cc >= 0 && cc < cols) holes.add(key(rr, cc));
  };
  const cR = (rows - 1) / 2, cC = (cols - 1) / 2, maxDist = cR + cC;
  for (let r = safe; r < rows - safe; r++) {
    for (let c = 0; c < Math.ceil(cols / 2); c++) {
      const dr = Math.abs(r - cR), dc = Math.abs(c - cC), dist = dr + dc;
      const edgeR = Math.min(r, rows - 1 - r), edgeC = Math.min(c, cols - 1 - c);
      let out = false;
      switch (shape) {
        case 'diamond': out = dist > maxDist * 0.75 && rng() < 0.85; break;
        case 'hourglass': out = Math.abs(dr - dc) > Math.min(rows, cols) * 0.34; break;
        case 'cross': out = dr > rows * 0.35 && dc > cols * 0.35; break;
        case 'fortress': out = dr > rows * 0.4 && dc > cols * 0.4; break;
        case 'random': out = dist > maxDist * 0.5 && rng() < 0.6; break;
        case 'stripes': out = dc > cols * 0.3 && (r + c) % 3 === 0 && rng() < 0.7; break;
        case 'scatter': out = dist > maxDist * 0.4 && rng() < 0.5; break;
        case 'lake': out = (dist < maxDist * 0.35 && rng() < 0.8) || (dist > maxDist * 0.65 && rng() < 0.5); break;
        case 'canyon': out = Math.abs(c - cC) < 1.6 && edgeR > 1 && rng() < 0.7; break;
        case 'islands': out = (edgeR > 1 && edgeC > 1 && rng() < 0.22) || (dist > maxDist * 0.7 && rng() < 0.6); break;
        case 'ring': out = dr <= rows * 0.16 && dc <= cols * 0.16; break; // a pit in the middle to walk around
        case 'bridges': out = dr < 0.8 && c % 3 !== 1; break; // a river across the middle with bridges
        case 'checker': out = (r + c) % 4 === 0 && edgeC > 0; break;
      }
      if (out) addSym(r, c);
    }
  }
  const maxHoles = Math.floor(rows * cols * (small ? 0.12 : 0.35));
  if (holes.size > maxHoles) {
    const arr = [...holes];
    for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; }
    holes.clear();
    arr.slice(0, maxHoles).forEach((k) => holes.add(k));
  }
  const board = { rows, cols, holes, shape, protectRows: safe, terrain: new Map(), portals: new Map() };
  if (modifier === 'ice' || modifier === 'portal') addTerrain(board, rng, modifier);
  return board;
}

// Terrain lives in the middle rows, mirrored so neither side gets the better half.
export function addTerrain(board, rng, kind) {
  const { rows, cols, holes, protectRows: safe, terrain } = board;
  const mid = [];
  for (let r = safe; r < rows - safe; r++) for (let c = 0; c < cols; c++) if (!holes.has(key(r, c))) mid.push([r, c]);
  const mirror = ([r, c]) => [rows - 1 - r, cols - 1 - c];
  if (kind === 'ice') {
    for (const cell of mid) {
      if (rng() > 0.2) continue;
      for (const [r, c] of [cell, mirror(cell)]) if (!holes.has(key(r, c))) terrain.set(key(r, c), 'ice');
    }
  } else {
    // Two portal pairs, each linking a tile with its mirror across the board.
    for (let i = 0; i < 2 && mid.length; i++) {
      const a = mid.splice(Math.floor(rng() * mid.length), 1)[0], b = mirror(a);
      if (key(...a) === key(...b) || terrain.has(key(...a)) || holes.has(key(...b))) continue;
      linkPortalPair(board, a, b);
    }
  }
}


const BACK_RANK = {
  1: ['king'], 2: ['king', 'rook'], 3: ['rook', 'king', 'rook'], 4: ['rook', 'king', 'knight', 'rook'],
  5: ['rook', 'knight', 'king', 'knight', 'rook'], 6: ['rook', 'knight', 'bishop', 'king', 'bishop', 'knight'],
  7: ['rook', 'knight', 'bishop', 'king', 'bishop', 'knight', 'rook'],
  8: ['rook', 'knight', 'bishop', 'queen', 'king', 'bishop', 'knight', 'rook'],
  9: ['rook', 'knight', 'bishop', 'queen', 'king', 'queen', 'bishop', 'knight', 'rook'],
};
const SECOND_RANK = {
  1: ['guard'], 2: ['guard', 'guard'], 3: ['guard', 'cannon', 'guard'], 4: ['guard', 'camel', 'camel', 'guard'],
  5: ['guard', 'camel', 'cannon', 'camel', 'guard'], 6: ['guard', 'advisor', 'camel', 'camel', 'advisor', 'guard'],
  7: ['guard', 'advisor', 'camel', 'cannon', 'camel', 'advisor', 'guard'],
  8: ['guard', 'advisor', 'camel', 'cannon', 'cannon', 'camel', 'advisor', 'guard'],
  9: ['guard', 'advisor', 'advisor', 'camel', 'cannon', 'camel', 'advisor', 'advisor', 'guard'],
};
const pawnRank = (n) => Array.from({ length: n }, (_, i) => (n >= 4 && (i === 0 || i === n - 1) ? 'elephant' : 'pawn'));
const centered = (cols, n) => (n >= cols.length ? cols.slice() : cols.slice(Math.floor((cols.length - n) / 2), Math.floor((cols.length - n) / 2) + n));

// Aperturas: sobre la formación clásica, una doctrina intercambia piezas de valor parecido.
// Cae la misma en los dos bandos, así que la variedad no rompe la justicia de la partida.
const FORMATIONS = {
  clasica: {},
  caballeria: { bishop: 'knight' },
  exotica: { knight: 'camel' },
  asedio: { rook: 'cannon' },
  fortaleza: { camel: 'guard' },
};
const FORMATION_POOL = ['clasica', 'caballeria', 'exotica', 'asedio', 'fortaleza'];

// Formas de despliegue: pirámide, inversa (frente ancho), flancos con muro y dos líneas simples.
// La forma y el número de líneas (2 a 4) se sortean una vez por partida y valen para los dos bandos.
const DEPLOYS = {
  piramide: (back, layers) => [back, back - 2, back - 4, back - 6].slice(0, layers),
  inversa: (back, layers) => [Math.max(3, back - 4), back, back - 2, back - 4].slice(0, layers),
  flancos: (back, layers) => [back - 2, back, back - 2, back - 4].slice(0, layers),
  simple: (back) => [back, back - 2],
};
const DEPLOY_POOL = ['piramide', 'inversa', 'flancos', 'simple', 'simple'];
const spread = (cols, n) => {
  if (n >= cols.length) return cols.slice();
  const out = [];
  for (let lo = 0, hi = cols.length - 1; out.length < n;) out.push(out.length % 2 === 0 ? cols[lo++] : cols[hi--]);
  return out.sort((a, b) => a - b);
};

let nextId = 1;
// Tras cargar una partida guardada: las piezas nuevas no deben repetir id con las restauradas.
export const reserveIds = (pieces) => { for (const p of pieces) nextId = Math.max(nextId, (parseInt(String(p.id).slice(1), 10) || 0) + 1); };
export function makePiece(type, color, row, col, extra = {}) {
  const p = { id: 'p' + nextId++, type, color, row, col, royal: type === 'king', ...extra };
  if (type === 'pawn' && p.startRow == null) p.startRow = row;
  return p;
}

// Las reglas de élite llegan de a una: la reina última desde el primer piso de élite,
// las escoltas solo en la segunda mitad de la torre.
export const ELITE_RULES = localize('eliteRules', {
  last: { id: 'last', icon: 'flag', name: 'Reina última', desc: 'Su reina (o una torre) no cae hasta que sea la última pieza de su bando.' },
  escort: { id: 'escort', icon: 'lock', name: 'Escolta', desc: 'Hasta dos torres o cañones no caen mientras viva la guardia atada a ellos con la cuerda.' },
});
export function eliteVariants(floor, floors) {
  const v = [ELITE_RULES.last];
  if (floors > 1 && floor / (floors - 1) >= 0.5) v.push(ELITE_RULES.escort);
  return v;
}

function protectElites(pieces, variants) {
  const dark = pieces.filter((p) => p.color === 'dark' && !p.royal);
  const last = dark.find((p) => p.type === 'queen') || dark.find((p) => p.type === 'rook');
  if (last) last.trait = 'last';
  if (!variants.some((v) => v.id === 'escort')) return;
  const escorts = dark.filter((p) => p.type === 'guard' || p.type === 'advisor');
  const dist = (a, b) => Math.abs(a.row - b.row) + Math.abs(a.col - b.col);
  for (const p of dark.filter((p) => p !== last && (p.type === 'rook' || p.type === 'cannon')).slice(0, 2)) {
    const g = escorts.filter((e) => !pieces.some((o) => o.escort === e.id)).sort((a, b) => dist(a, p) - dist(b, p))[0];
    if (g) p.escort = g.id;
  }
}

// La rareza no espera al final de la torre: cada bando lleva al menos una pieza de las de casa
// (camello, cañón o elefante) desde el primer piso. El cambio es espejo en los dos bandos.
function ensureRare(pieces, color, cols) {
  const mine = pieces.filter((p) => p.color === color);
  if (mine.some((p) => RARE_TYPES.includes(p.type))) return;
  const cC = (cols - 1) / 2;
  const cand = mine.filter((p) => p.type === 'guard' || p.type === 'advisor')
    .sort((a, b) => Math.abs(a.col - cC) - Math.abs(b.col - cC))[0];
  if (cand) cand.type = 'camel';
}

// Piezas que, con una jugada tranquila, ya golpearían a un rey o jefe rival: un camello en la
// segunda fila de un 8×8 encerraba al rey de casa en dos jugadas, antes de que pudiera salir.
const strikesSoon = (e, royal, pieces, board) => legalMoves(e, pieces, board).some((m) => {
  if (m.hits.length) return false;
  const q = { ...e, row: m.row, col: m.col };
  return canHit(q, royal, ctxOf(pieces.map((x) => (x === e ? q : x)), board));
});
function quickThreats(pieces, board) {
  let n = 0;
  for (const royal of pieces.filter((p) => p.royal))
    for (const e of pieces) if (e.color !== royal.color && !e.royal && strikesSoon(e, royal, pieces, board)) n++;
  return n;
}

// No match starts with a piece hanging (corner rooks on open files used to face each other on
// move 1) nor with a royal two moves from falling. Re-roll the deployment (new seed, same board)
// until neither happens; a boss's wide reach can make that impossible, so keep the least bad try.
export function placePieces(board, opts) {
  // Con `limit` ya superado por las piezas colgadas no hace falta mirar el resto, que es lo lento.
  const danger = (pieces, limit = Infinity) => {
    const hanging = (threatenedPieces(pieces, 'light', board).size + threatenedPieces(pieces, 'dark', board).size) * 10;
    return hanging >= limit ? hanging : hanging + quickThreats(pieces, board);
  };
  const tries = [];
  for (let k = 0; k < 30 && tries[0]?.risk !== 0; k++) {
    const o = { ...opts, seed: opts.seed + k * 101 };
    tries.push({ o, risk: danger(placeOnce(board, o), tries[2]?.risk) });
    tries.sort((a, b) => a.risk - b.risk);
  }
  // El ajuste de movilidad es lo caro: solo se hace sobre los tres mejores sorteos.
  let best = null, least = Infinity;
  for (const { o } of tries.slice(0, 3)) {
    const pieces = placeOnce(board, { ...o, tune: true }), risk = danger(pieces);
    if (risk < least) { best = pieces; least = risk; }
    if (least <= tries[0].risk) break;
  }
  openHoles(board, best);
  return best;
}

// Movilidad mínima al repartir (tools/mobility.mjs la mide y tools/mobility-selfcheck.mjs la vigila):
// piezas de largo alcance por bando según el tablero, y qué parte del ejército puede jugar ya.
// El ejército medía lo mismo en un 12×12 que en un 8×8: sobraba tablero y faltaba con qué cruzarlo.
export const farQuota = (board) => Math.max(5, Math.min(9, Math.round((board.rows + board.cols) / 2) - 3));
export const minMobile = (board) => (board.cols > 8 ? 0.7 : 0.6);
export const MIN_MOVES = 20;

// Lo que puede hacer marfil con ese reparto. `hits`: capturas en la jugada 1 (no debe haber).
export function mobility(pieces, board, color = 'light') {
  const ctx = ctxOf(pieces, board), mine = pieces.filter((p) => p.color === color);
  const moves = mine.map((p) => legalMoves(p, pieces, board, ctx));
  return { n: mine.length, can: moves.filter((m) => m.length).length, moves: moves.reduce((a, m) => a + m.length, 0), hits: moves.flat().filter((m) => m.hits.length).length, stuck: mine.filter((p, i) => !moves[i].length) };
}
const flows = (m, board) => m.can >= m.n * minMobile(board) && m.moves >= MIN_MOVES;

// Los dos bandos nacen en espejo: cada cambio se hace en marfil y en su pieza gemela, y de a pares
// (izquierda y derecha) cuando la pieza tiene compañera, para que la formación siga simétrica.
function armyEditor(pieces, board) {
  const { rows, cols } = board, camp = [];
  for (let r = rows - 1; r >= rows - Math.max(2, board.protectRows); r--) for (let c = 0; c < cols; c++) camp.push([r, c]);
  const at = (r, c) => pieces.find((p) => p.row === r && p.col === c);
  const foe = (p) => at(rows - 1 - p.row, p.col);
  const free = ([r, c]) => walkable(board, r, c) && !at(r, c);
  const pair = (p) => { const q = at(p.row, cols - 1 - p.col); return q && q !== p && q.type === p.type && !q.royal ? [p, q] : [p]; };
  const pairCells = ([r, c], n) => (n === 1 ? [[r, c]] : [[r, c], [r, cols - 1 - c]]);
  const reach = (type, r, c, ignore = []) => legalMoves({ id: 'x', type, color: 'light', row: r, col: c, startRow: r }, pieces.filter((p) => !ignore.includes(p) && !(p.row === r && p.col === c)), board);
  // Prueba un cambio; si deja algo a tiro o no mejora lo que pide `ok`, lo deshace.
  const attempt = (change, ok) => {
    const before = pieces.map((p) => ({ ...p })), list = [...pieces];
    change();
    const m = mobility(pieces, board);
    if (!m.hits && ok(m) && !quickThreats(pieces, board)) return true;
    pieces.splice(0, pieces.length, ...list);
    list.forEach((p, i) => Object.assign(p, before[i]));
    return false;
  };
  const move = (p, r, c) => { for (const [q, row] of [[foe(p), rows - 1 - r], [p, r]]) if (q) Object.assign(q, { row, col: c }, q.type === 'pawn' ? { startRow: row } : {}); };
  const retypeBoth = (p, type) => { const q = foe(p); p.type = type; if (q) q.type = type; };
  const add = (type, r, c) => pieces.push(makePiece(type, 'dark', rows - 1 - r, c), makePiece(type, 'light', r, c));
  const drop = (p) => { for (const q of [foe(p), p]) if (q) pieces.splice(pieces.indexOf(q), 1); };
  return { camp, free, pair, pairCells, reach, attempt, move, retypeBoth, add, drop };
}

// Piezas de largo alcance hasta el cupo del tablero: primero en los flancos vacíos, si el ejército
// es corto; si no, asciende a consejeros, guardias y peones de atrás. Gana el sitio con más salida.
function addRange(pieces, board) {
  const quota = farQuota(board), ed = armyEditor(pieces, board);
  const mine = () => pieces.filter((p) => p.color === 'light');
  const TYPES = ['bishop', 'rook', 'cannon'];
  for (let guard = 0; guard < 6; guard++) {
    const army = mine(), far = army.filter((p) => LONG_RANGE.includes(p.type));
    if (far.length >= quota) return;
    const room = army.length < board.cols * 1.8, single = quota - far.length === 1, options = [];
    const push = (cells, ignore, change) => {
      for (const type of TYPES) {
        const n = ed.reach(type, ...cells[0], ignore).length;
        // Ni cinco torres ni cinco alfiles: pesa menos el tipo que ya abunda.
        if (n > 1) options.push({ score: n - 3 * army.filter((p) => p.type === type).length, go: () => change(type) });
      }
    };
    if (room) for (const cell of ed.camp) {
      const cells = ed.pairCells(cell, 2);
      if (cell[0] >= board.rows - 2 && cell[1] < (board.cols - 1) / 2 && cells.every(ed.free)) push(cells, [], (type) => cells.forEach(([r, c]) => ed.add(type, r, c)));
    }
    if (!options.length || !room) for (const p of army.filter((x) => ['advisor', 'guard', 'pawn'].includes(x.type) && x.row >= board.rows - 2)) {
      const both = ed.pair(p);
      push([[p.row, p.col]], both, (type) => (single ? [p] : both).forEach((q) => ed.retypeBoth(q, type)));
    }
    options.sort((a, b) => b.score - a.score);
    if (!options.slice(0, 12).some((o) => ed.attempt(o.go, () => true))) return;
  }
}

// Pieza que nace sin salida: se corre (con su pareja) a la casilla libre del campo propio donde más
// juega; si no hay ninguna, el peón o consejero encerrado se retira.
export function airArmy(pieces, board) {
  const ed = armyEditor(pieces, board), stuckFirst = (p) => (LONG_RANGE.includes(p.type) ? 0 : p.type === 'pawn' ? 2 : 1);
  for (let guard = 0; guard < 8; guard++) {
    const now = mobility(pieces, board);
    if (flows(now, board)) return;
    const better = (m) => m.can / m.n > now.can / now.n && m.moves >= now.moves;
    const stuck = now.stuck.filter((p) => !p.royal).sort((a, b) => stuckFirst(a) - stuckFirst(b));
    const relocate = (p) => {
      const both = ed.pair(p);
      return ed.camp.map((cell) => ed.pairCells(cell, both.length)).filter((cells) => cells.every(ed.free) && new Set(cells.map(String)).size === cells.length)
        .map((cells) => ({ cells, n: ed.reach(p.type, ...cells[0], both).length })).filter((o) => o.n > 0)
        .sort((a, b) => b.n - a.n).slice(0, 4)
        .some(({ cells }) => ed.attempt(() => both.forEach((q, i) => ed.move(q, ...cells[i])), better));
    };
    const retire = (p) => now.n > 12 && ['pawn', 'advisor'].includes(p.type) && ed.attempt(() => ed.pair(p).forEach(ed.drop), better);
    if (!stuck.some(relocate) && !stuck.some(retire)) return;
  }
}

// Huecos pegados al frente: si el reparto sigue sin poder moverse, se rellenan de a cuatro (en
// espejo) los que más encierran, siempre que no abran una línea de tiro.
function openHoles(board, pieces) {
  const { rows, cols, holes } = board, hits = (m) => m.hits;
  let now = mobility(pieces, board);
  const quiet = quickThreats(pieces, board);
  for (let guard = 0; guard < 4 && !flows(now, board) && holes.size; guard++) {
    let best = null;
    for (const k of [...holes]) {
      const [r, c] = k.split(',').map(Number);
      if (r < rows / 2 || c > (cols - 1) / 2) continue;
      const group = [...new Set([key(r, c), key(rows - 1 - r, c), key(r, cols - 1 - c), key(rows - 1 - r, cols - 1 - c)])].filter((x) => holes.has(x));
      group.forEach((x) => holes.delete(x));
      const m = mobility(pieces, board);
      if (hits(m) <= hits(now) && m.moves > (best?.m ?? now).moves && quickThreats(pieces, board) <= quiet) best = { group, m };
      group.forEach((x) => holes.add(x));
    }
    if (!best) return;
    best.group.forEach((x) => holes.delete(x));
    now = best.m;
  }
}

function placeOnce(board, { modifier, isBoss, isMiniBoss, elite, seed, mutations, bonuses, floor, totalFloors, tune }) {
  const rng = mulberry32(seed + 7);
  const guide = floor == null ? ARMY_STEPS[2] : armyForFloor(floor, totalFloors || 1);
  // La variedad nunca debe anular una mutación del jugador: fuera las doctrinas que le quitan su pieza.
  const clash = (mut, formation) => (mutations?.includes(mut) ? formation : null);
  const blocked = new Set([clash('bishopOrth', 'caballeria'), clash('knightBishop', 'exotica'), clash('towerDiag', 'asedio')].filter(Boolean));
  const pool = FORMATION_POOL.filter((f) => !blocked.has(f));
  const swaps = FORMATIONS[pickFrom(rng, pool.length ? pool : ['clasica'])];
  // Contagio: cuatro líneas de defensa, para que infectar al peón de al lado no deje el rey a tiro.
  const contagion = modifier === 'contagion';
  const deploy = pickFrom(rng, contagion ? DEPLOY_POOL.filter((d) => d !== 'simple') : DEPLOY_POOL);
  const layers = contagion ? 4 : pickFrom(rng, guide.layers);
  const { rows, cols } = board;
  const pieces = [];
  const valid = (r, c) => r >= 0 && r < rows && c >= 0 && c < cols && !board.holes.has(key(r, c));
  const occupied = (r, c) => pieces.some((p) => p.row === r && p.col === c);

  function side(color, backRow, dir) {
    const backCols = [...Array(cols).keys()].filter((c) => valid(backRow, c));
    if (backCols.length < 2) return;
    let back = Math.min(backCols.length, 9);
    if ((backCols.length - back) % 2) back -= 1;
    back = Math.max(back, 3);
    DEPLOYS[deploy](back, layers).forEach((n, l) => {
      const r = backRow + dir * l;
      const free = [...Array(cols).keys()].filter((c) => valid(r, c));
      const take = Math.min(n, free.length);
      const sel = deploy === 'flancos' && l === 0 ? spread(free, take) : centered(free, take);
      const types = (l === 0 ? BACK_RANK[sel.length] || BACK_RANK[8] : l === 1 ? SECOND_RANK[sel.length] : pawnRank(sel.length)).map((t) => swaps[t] || t);
      sel.forEach((c, i) => pieces.push(makePiece(types[i] || 'pawn', color, r, c)));
    });
    // La segunda capa es más estrecha: sin esto, las torres de las esquinas miran una columna
    // abierta y la partida empieza cambiando torre por torre.
    for (const p of pieces.filter((x) => x.color === color && x.row === backRow && x.type === 'rook')) {
      const r = backRow + dir;
      if (valid(r, p.col) && !occupied(r, p.col)) pieces.push(makePiece('pawn', color, r, p.col));
    }
    // El cañón no se queda delante del rey (hace de pantalla al cañón rival): un paso al costado, si se puede.
    const king = pieces.find((x) => x.color === color && x.type === 'king');
    const front = king && pieces.find((x) => x.color === color && x.type === 'cannon' && x.col === king.col && x.row === king.row + dir);
    if (front) {
      const side = pieces.find((x) => x.color === color && x.row === front.row && Math.abs(x.col - front.col) === 1 && x.type !== 'cannon');
      if (side) [side.type, front.type] = [front.type, side.type];
    }
  }
  side('dark', 0, 1);
  side('light', rows - 1, -1);
  ensureRare(pieces, 'dark', cols);
  ensureRare(pieces, 'light', cols);
  // Elefante y camello saltan a casillas fijas: con huecos pueden quedar encerrados a un par de
  // saltos de casa. Se mira en el tablero vacío si llegan a las tres filas del fondo rival; si no,
  // pasan a ser la primera pieza que sí llegue. El tablero es espejo, así que cambia en los dos bandos.
  const reachesFoe = (p, t) => {
    const seen = new Set([key(p.row, p.col)]), todo = [[p.row, p.col]];
    while (todo.length) {
      const [r, c] = todo.pop();
      if (p.color === 'light' ? r <= 2 : r >= rows - 3) return true;
      const q = { ...p, type: t, row: r, col: c };
      for (const m of legalMoves(q, [q], board)) if (!seen.has(key(m.row, m.col))) { seen.add(key(m.row, m.col)); todo.push([m.row, m.col]); }
    }
    return false;
  };
  for (const p of pieces) {
    if (p.type !== 'elephant' && p.type !== 'camel') continue;
    if (!reachesFoe(p, p.type)) p.type = ['knight', 'bishop', 'guard', 'pawn'].find((t) => reachesFoe(p, t)) || p.type;
  }

  if (tune) { addRange(pieces, board); airArmy(pieces, board); }

  if (isBoss || isMiniBoss) {
    // El rey oscuro deja su sitio al jefe multi-casilla: menores custodian, mayores cierran.
    placeBoss(pieces, board, pickFrom(rng, isMiniBoss ? MINI_BOSSES : FINAL_BOSSES));
    // El jefe ya es la amenaza: con el ejército entero delante no se llegaba a tocarlo. Se van dos de cada cinco peones.
    const pawns = pieces.filter((p) => p.color === 'dark' && p.type === 'pawn').sort(() => rng() - 0.5);
    for (const p of pawns.slice(0, Math.max(0, Math.min(Math.round(pawns.length * 0.4), pawns.length - 3)))) pieces.splice(pieces.indexOf(p), 1);
    // Los oficiales que sobreviven aprenden movimientos prestados: el minijefe enseña la mecánica
    // con dos de ellos, el jefe final la reparte entre todos.
    const extras = ['knight', 'bishop', 'rook', 'queen', 'king', 'camel', 'elephant'];
    const candidates = pieces.filter((p) => p.color === 'dark' && !p.boss && (p.row < board.protectRows || p.type === 'guard' || p.type === 'advisor'));
    const targets = isMiniBoss ? [...candidates].sort(() => rng() - 0.5).slice(0, 2) : candidates;
    // Un préstamo que ya ataca en la jugada 1 se vuelve a sortear; si ninguno sirve, la pieza se queda sin él.
    const ctx = ctxOf(pieces, board);
    for (const p of targets) {
      for (let k = 0; k < 6; k++) {
        const set = new Set(), n = rng() < 0.35 ? 2 : 1;
        while (set.size < n) { const t = pickFrom(rng, extras); if (t !== p.type) set.add(t); }
        p.extraMoveTypes = [...set];
        const king = pieces.find((x) => x.royal && x.color === 'light');
        if (!legalMoves(p, pieces, board, ctx).some((m) => m.hits.some((v) => v.color === 'light')) && !(king && strikesSoon(p, king, pieces, board))) { p.lent = true; break; }
        delete p.extraMoveTypes;
      }
    }
  }

  // Aquelarre: cada rival esconde una bruja dormida en la tierra de nadie, fuera del alcance de los demás.
  if (modifier === 'coven') {
    const ctx = ctxOf(pieces, board);
    for (const color of [...new Set(pieces.map((p) => p.color))].filter((c) => c !== 'light')) {
      const seen = new Set(pieces.filter((p) => p.color !== color).flatMap((f) => legalMoves(f, pieces, board, ctx).map((m) => key(m.row, m.col))));
      const safe = [];
      // Ni a tiro ni pegada a otro bando: que se vea sola en la tierra de nadie.
      const near = (r, c) => pieces.some((p) => p.color !== color && Math.max(Math.abs(p.row - r), Math.abs(p.col - c)) <= 1);
      for (let r = 2; r < rows - 2; r++) for (let c = 0; c < cols; c++) if (valid(r, c) && !occupied(r, c) && !seen.has(key(r, c)) && !near(r, c)) safe.push([r, c]);
      if (safe.length) { const [r, c] = pickFrom(rng, safe); pieces.push(makePiece('queen', color, r, c, { witch: true, name: t('piece.witch', 'Bruja'), moves: ['rook2', 'bishop2', 'knight'] })); }
    }
  }

  mechOf(modifier)?.setup?.(pieces, board, rng);
  if (tune && mechOf(modifier)?.air) airArmy(pieces, board);
  if (elite) {
    protectElites(pieces, eliteVariants(floor ?? 0, totalFloors || 1));
    // Con más piezas de largo alcance, las reglas de élite pesaban más (el bot ganaba 1 de 100 en vez de 6): el rival cede dos.
    if (tune) for (const p of pieces.filter((x) => x.color === 'dark' && !x.trait && !x.escort && ['rook', 'bishop', 'cannon'].includes(x.type)).slice(0, 2)) p.type = 'guard';
  }
  applyMutations(pieces, mutations, 'light');

  if (bonuses?.promoteOne) { const p = pieces.find((p) => p.type === 'pawn' && p.color === 'light'); if (p) p.type = 'queen'; }
  for (const [flag, type, row] of [['extraRook', 'rook', rows - 1], ['extraPawn', 'pawn', rows - 2]]) {
    if (!bonuses?.[flag]) continue;
    const c = [...Array(cols).keys()].find((c) => valid(row, c) && !occupied(row, c));
    if (c != null) pieces.push(makePiece(type, 'light', row, c));
  }
  return pieces;
}

export function placeBoss(pieces, board, bossId) {
  const def = BOSSES[bossId];
  const [h, w] = def.size;
  const col = Math.max(0, Math.floor((board.cols - w) / 2));
  const cells = [];
  for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) cells.push(key(i, col + j));
  // Clear the footprint (a 3×3 may reach past the safe rows) and the old king: the boss is the new royal piece.
  cells.forEach((k) => board.holes.delete(k));
  const king = pieces.findIndex((p) => p.color === 'dark' && p.type === 'king');
  if (king >= 0) pieces.splice(king, 1);
  const boss = makePiece('boss-' + def.id, 'dark', 0, col, {
    boss: def.id, h, w, hp: def.hp, maxHp: def.hp, moves: [...def.moves], royal: true, name: def.name, absorb: !!def.absorb,
  });
  // Lo que estaba en su sitio, o pegado a él, se aparta a la casilla libre más cercana de su campo
  // en vez de desaparecer: el 3×3 del Gólem dejaba al jefe con cuatro piezas menos. Las de delante
  // se apartan hasta que el jefe tenga dos salidas: dos de cada tres empezaban encerrados.
  const taken = (r, c) => pieces.some((p) => cellsOf(p).some(([a, b]) => a === r && b === c));
  const ring = (r, c) => r <= h && c >= col - 1 && c <= col + w;
  const aside = (p) => {
    const spots = [];
    for (let r = 0; r < Math.max(board.protectRows ?? 2, h + 2); r++)
      for (let c = 0; c < board.cols; c++) if (!board.holes.has(key(r, c)) && !taken(r, c) && !ring(r, c)) spots.push([r, c]);
    const [r, c] = spots.sort((a, b) => Math.abs(a[0] - p.row) + Math.abs(a[1] - p.col) - Math.abs(b[0] - p.row) - Math.abs(b[1] - p.col))[0] || [];
    if (r == null) pieces.splice(pieces.indexOf(p), 1);
    else Object.assign(p, { row: r, col: c }, p.type === 'pawn' ? { startRow: r } : {});
  };
  pieces.filter((p) => p.color === 'dark' && cells.includes(key(p.row, p.col))).forEach(aside);
  pieces.push(boss);
  const near = (p) => p.color === 'dark' && p !== boss && p.row <= h && p.col >= col - 1 && p.col <= col + w;
  for (let k = 0; k < 6 && legalMoves(boss, pieces, board).length < 2; k++) {
    const blocker = pieces.filter(near).sort((a, b) => b.row - a.row || Math.abs(a.col - col) - Math.abs(b.col - col))[0];
    if (!blocker) break;
    aside(blocker);
  }
  return boss;
}
