// Movilidad: cuántas piezas y jugadas tiene el jugador al repartir y en sus primeros turnos, en
// pisos de torres reales (mapa, mecánica y jefe tal como salen). `node tools/mobility.mjs [torres] [--json]`
import { generateMap, generateBoard, placePieces } from '../src/game/generate.js';
import { Match, botChooseMove } from '../src/game/match.js';
import { isMiniModifier, rivalForFloor } from '../src/game/difficulty.js';

const towers = +(process.argv[2] || 60), from = +(process.argv.find((a) => a.startsWith('--from='))?.slice(7) ?? 0), TURNS = 8, FAR = ['rook', 'bishop', 'queen', 'cannon'];
const rows = [];
for (let s = from; s < from + towers; s++) {
  const map = generateMap(s * 7919 + 13);
  for (const n of map.nodes) {
    if (isMiniModifier(n.modifier) || n.modifier === 'rest' || n.modifier === 'bag') continue;
    const board = generateBoard(n.seed, n.floor, map.floors, n.modifier);
    const pieces = placePieces(board, { modifier: n.modifier, isBoss: n.isBoss, isMiniBoss: n.isMiniBoss, elite: n.modifier === 'elite', seed: n.seed, mutations: [], bonuses: {}, floor: n.floor, totalFloors: map.floors });
    const players = [{ color: 'light', kind: 'human', name: 'A' }, { color: 'dark', kind: 'bot', name: 'B' }];
    const rival = rivalForFloor(n.floor, map.floors, { up: n.isMiniBoss ? 1 : 0 });
    const m = new Match({ board, pieces, players, modifier: n.modifier, mutations: [], rival });
    const look = () => { const mine = m.pieces.filter((p) => p.color === 'light'), k = mine.map((p) => m.legal(p).length); return { n: mine.length, can: k.filter(Boolean).length, moves: k.reduce((a, b) => a + b, 0) }; };
    const army = m.pieces.filter((p) => p.color === 'light');
    const r = { tower: s, floor: n.floor, floors: map.floors, seed: n.seed, mod: n.modifier, boss: n.isBoss || n.isMiniBoss, size: board.rows * board.cols, rows: board.rows, cols: board.cols, shape: board.shape, holes: board.holes.size, far: army.filter((p) => FAR.includes(p.type)).length, start: look(), turns: [] };
    for (let k = 0; !m.over && k < 3000; k++) {
      if (m.player.color === 'light' && m.movesThisTurn === 0) r.turns.push(look());
      const mv = botChooseMove(m);
      if (mv) m.move(mv.piece, mv.target);
      m.afterMove({ pass: !mv });
    }
    r.len = r.turns.length; r.win = !!m.over?.victory; r.tie = !!m.over?.tie; r.first = r.turns.slice(0, TURNS);
    rows.push(r);
  }
}
if (process.argv.includes('--json')) { console.log(JSON.stringify(rows)); process.exit(); }
const avg = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1), pc = (a, n) => [...a].sort((x, y) => x - y)[Math.floor(a.length * n)] ?? 0;
const group = (title, by) => {
  const g = {};
  for (const r of rows) (g[by(r)] ||= []).push(r);
  console.log(`\n${title.padEnd(12)}mesas piezas alcance mueven(p10) %mueven jugadas(p10) t1-8:mueven(p10) t1-8:jugadas(p10) largo gana`);
  for (const k of Object.keys(g).sort((a, b) => (+a || 0) - (+b || 0) || (a < b ? -1 : 1))) {
    const a = g[k], f = a.flatMap((r) => r.first), c = (x) => a.map(x);
    console.log([k.padEnd(12) + String(a.length).padStart(5), avg(c((r) => r.start.n)).toFixed(1).padStart(6), avg(c((r) => r.far)).toFixed(1).padStart(7),
      `${avg(c((r) => r.start.can)).toFixed(1)}(${pc(c((r) => r.start.can), 0.1)})`.padStart(11), (100 * avg(c((r) => r.start.can / r.start.n))).toFixed(0).padStart(7),
      `${avg(c((r) => r.start.moves)).toFixed(0)}(${pc(c((r) => r.start.moves), 0.1)})`.padStart(12), `${avg(f.map((x) => x.can)).toFixed(1)}(${pc(f.map((x) => x.can), 0.1)})`.padStart(16),
      `${avg(f.map((x) => x.moves)).toFixed(0)}(${pc(f.map((x) => x.moves), 0.1)})`.padStart(16), avg(c((r) => r.len)).toFixed(0).padStart(6), (100 * avg(c((r) => +r.win))).toFixed(0).padStart(4)].join(' '));
  }
};
group('tablero', (r) => { const s = Math.max(r.rows, r.cols); return `${s}x${s}`.replace('x', '×'); });
group('tramo', (r) => ['1 bajo', '2 medio', '3 alto'][Math.min(2, Math.floor((3 * r.floor) / (r.floors - 1)))]);
group('mecánica', (r) => r.mod);
group('forma', (r) => r.shape);
