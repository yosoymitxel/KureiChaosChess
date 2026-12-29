// Vigila el reparto: en pisos de torres reales nadie empieza trabado, los tableros grandes llevan
// más piezas de largo alcance y solo hay dos bandos. La medición completa, con partidas, en tools/mobility.mjs.
import assert from 'node:assert/strict';
import { generateMap, generateBoard, placePieces, mobility, farQuota } from '../src/game/generate.js';
import { isMiniModifier } from '../src/game/difficulty.js';
import { LONG_RANGE } from '../src/data/pieces.js';

const TOWERS = 30, RETYPED = ['ppawn', 'horse', 'pqueen', 'randarmy', 'giant'];
const by = {};
let boards = 0, stuck = 0;
for (let s = 0; s < TOWERS; s++) {
  const map = generateMap(s * 4801 + 7);
  for (const n of map.nodes) {
    if (isMiniModifier(n.modifier) || n.modifier === 'rest' || n.modifier === 'bag') continue;
    const board = generateBoard(n.seed, n.floor, map.floors, n.modifier);
    const pieces = placePieces(board, { modifier: n.modifier, isBoss: n.isBoss, isMiniBoss: n.isMiniBoss, elite: n.modifier === 'elite', seed: n.seed, mutations: [], bonuses: {}, floor: n.floor, totalFloors: map.floors });
    const where = `${n.modifier} ${board.rows}×${board.cols} ${board.shape} semilla ${n.seed} piso ${n.floor}/${map.floors}`;
    assert.deepEqual([...new Set(pieces.map((p) => p.color))].sort(), ['dark', 'light'], `${where}: bandos de más`);
    assert.equal(new Set(pieces.filter((p) => !p.boss).map((p) => p.row + ',' + p.col)).size, pieces.filter((p) => !p.boss).length, `${where}: dos piezas en una casilla`);
    assert.ok(pieces.every((p) => p.boss || !board.holes.has(p.row + ',' + p.col)), `${where}: pieza sobre un hueco`);
    const m = mobility(pieces, board);
    boards++;
    // Suelo duro para todas; «trabada» es la que queda corta sin llegar a ese suelo.
    assert.ok(m.can >= m.n * 0.45 && m.moves >= 12, `${where}: arranca trabada (${m.can} de ${m.n} piezas, ${m.moves} jugadas)`);
    if (m.can < m.n * 0.6 || m.moves < 20) stuck++;
    if (RETYPED.includes(n.modifier)) continue;
    const g = (by[farQuota(board)] ||= []);
    g.push(pieces.filter((p) => p.color === 'light' && LONG_RANGE.includes(p.type)).length);
  }
}
assert.ok(stuck / boards <= 0.04, `${stuck} de ${boards} mesas arrancan cortas de jugadas`);
const avg = Object.entries(by).map(([q, a]) => [+q, a.reduce((x, y) => x + y, 0) / a.length]);
for (const [q, a] of avg) assert.ok(a >= q - 1, `cupo ${q}: ${a.toFixed(1)} piezas de largo alcance de media`);
console.log(`movilidad ok: ${boards} mesas, ${stuck} cortas de jugadas; largo alcance ${avg.map(([q, a]) => `${q}→${a.toFixed(1)}`).join(', ')}`);
