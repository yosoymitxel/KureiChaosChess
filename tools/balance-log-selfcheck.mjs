// Datos de balance: sin permiso no sale nada, y lo que sale son solo claves y tipos que acepta la base
// (un campo nuevo sin sumar a la migración haría que log_balance descartara todo en silencio).
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const store = { 'zugzwang.settings.v2': '{}' }, sent = [];
globalThis.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } };
globalThis.location = { hostname: 'juego.test', hash: '', pathname: '/', search: '' };
globalThis.fetch = async (url, o) => { sent.push({ url, body: JSON.parse(o.body), headers: o.headers }); throw new Error('sin red'); };
const share = (v) => { store['zugzwang.settings.v2'] = JSON.stringify({ share: v }); };

const { trackMatch, logBalance, askBalance, answerBalance } = await import('../src/game/balance-log.js');
const { generateMap, generateBoard, placePieces } = await import('../src/game/generate.js');
const { Match, freezeMatch, thawMatch } = await import('../src/game/match.js');

const map = generateMap(7), node = map.nodes.at(-1), run = { map, mutations: ['fury'], tutorial: false }, settings = { difficulty: 'normal' };
const board = generateBoard(node.seed, node.floor, map.floors, node.modifier);
const pieces = placePieces(board, { modifier: node.modifier, isBoss: true, seed: node.seed, mutations: [], bonuses: {}, floor: node.floor, totalFloors: map.floors });
const players = [{ color: 'light', kind: 'human', name: 'Tú' }, { color: 'dark', kind: 'bot', name: 'Bot' }];
const match = new Match({ board, pieces, players, modifier: node.modifier, mutations: [] });
const play = (track) => { track.turn(); track.moved(); track.card('mount'); };

const track = trackMatch({ node, run, match, settings }); play(track);
assert.equal(sent.length, 0, 'salió algo antes de tener permiso');
assert.ok(askBalance(), 'hay algo pendiente: toca preguntar');
answerBalance(false); share(false); track.end('win');
assert.equal(sent.length, 0, 'salió algo tras decir que no');

share(true);
const again = trackMatch({ node, run, match, settings }); play(again); again.turn(); // el mismo turno no cuenta dos veces
const saved = thawMatch(freezeMatch(match, pieces)), back = new Match({ board: saved.board, pieces: saved.pieces, players, modifier: node.modifier, mutations: [] });
saved.apply(back);
const resumed = trackMatch({ node, run, match: back, settings, resumed: true });
resumed.end('loss'); resumed.end('restart');
logBalance('mini', { mod: 'golf', won: true, run: true, diff: 'normal', floor: 3 });
logBalance('pick', { pool: 'mutation', offered: ['fury'], id: 'fury', floor: 3 });
assert.deepEqual(sent.map((s) => s.body.e.kind), ['start', 'end', 'mini', 'pick'], 'una fila por hecho, también al retomar');
assert.equal(sent[1].body.e.turns, 1);
assert.ok(sent.every((s) => !s.headers.Authorization), 'los datos de balance no llevan la sesión');

const dir = new URL('../supabase/migrations/', import.meta.url);
const sql = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().map((f) => readFileSync(new URL(f, dir), 'utf8')).join('\n');
const kinds = JSON.parse(sql.match(/kinds constant jsonb := '([^']*)'/g).at(-1).match(/'([^']*)'/)[1]);
for (const { body: { e } } of sent) for (const [k, v] of Object.entries(e)) {
  if (k === 'kind' || v === undefined) continue;
  assert.equal(kinds[k], Array.isArray(v) ? 'array' : typeof v, `${e.kind}.${k}: la base lo descartaría`);
  for (const x of [v].flat()) if (typeof x === 'string') assert.match(x, /^[A-Za-z0-9_-]{1,24}$/, `${e.kind}.${k}: ${x}`);
}
console.log(`datos de balance ok: ${sent.length} eventos con permiso, 0 sin él`);
