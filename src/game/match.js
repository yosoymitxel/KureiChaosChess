// Match state: turns, moves, captures, boss HP, collapse, end of game.
// Mutates its own state and returns plain "result" objects that the view animates.
import { crownable, crown } from './crown.js';
import { legalMoves, landing, buildOccupancy, hasAnyLegalMove, threatenedPieces, key, cellsOf, walkable, portalAt, canHit, ctxOf } from './rules.js';
import { countMutations } from '../data/mutations.js';
import { PIECE_VALUE, MINOR_TYPES } from '../data/pieces.js';
import { RIVALS } from './difficulty.js';
import { reserveIds } from './generate.js';
import { mechOf } from './mechanics.js';
import { bossPower } from './boss-powers.js';

// Turns per player without a capture before the game is decided on piece count.
export const QUIET_LIMIT = 20;
export const METEOR_EVERY = 4;

export class Match {
  // `objective(match)` (minijuegos de src/data/scenarios.js) reemplaza el fin de partida por rey
  // caído: devuelve { victory, note } cuando la partida termina, o null.
  // `bonus(match)`: jugadas extra sin captura del turno que empieza (El guardaespaldas).
  // `tick(match)` (minijuegos) corre al cambiar de turno: hace aparecer piezas o hunde casillas y
  // devuelve { spawned, sunk, fallen } para que el tablero lo anime.
  constructor({ board, pieces, players, modifier, mutations, bonuses, rival, rivals, objective, bonus, tick }) {
    Object.assign(this, { board, pieces, players, modifier, rival, rivals, objective, bonus, tick });
    this.current = 0;
    this.movesThisTurn = 0;
    this.turn = 0;
    this.eliminated = {};
    this.over = null;
    this.quietTurns = 0; // turns without any hit; ends stalled games
    const fury = Math.min(3, countMutations(mutations || []).fury || 0) + (bonuses?.furyNow ? 1 : 0);
    this.bonusMoves = { light: fury };
    this.turnBonus = bonus?.(this) || 0;
  }

  get player() { return this.players[this.current]; }
  get rule() { return mechOf(this.modifier); }
  movesFor(color) { return (this.modifier === 'rush' ? 2 : 1) + (this.bonusMoves[color] || 0) + (color === this.player.color ? this.turnBonus || 0 : 0); }
  // The extra moves (Paso doble, Furia) cannot capture: a free second capture ended matches too
  // fast (tools/balance.mjs; Furia won 94% of bot games).
  quietOnly() {
    const extra = (this.turnBonus || 0) + (this.bonusMoves[this.player.color] || 0);
    return extra > 0 && this.movesThisTurn >= this.movesFor(this.player.color) - extra;
  }
  legal(piece) {
    if (piece.witch || piece.gargoyle) return []; // nadie la manda: se mueve sola (witchStep/gargoyleStep)
    let all = [...legalMoves(piece, this.pieces, this.board), ...this.special(piece), ...(this.rule?.moves?.(this, piece) || [])];
    // Si una carta ya llevaba al rey a la casilla del enroque, gana el enroque (se marca en azul).
    const castles = all.filter((m) => m.castle);
    if (castles.length) all = all.filter((m) => m.castle || m.hits.length || !castles.some((c) => c.row === m.row && c.col === m.col));
    if (this.rule?.filter) all = this.rule.filter(this, piece, all);
    return piece.color === this.player.color && this.quietOnly() ? all.filter((m) => !m.hits.length) : all;
  }

  // Ajedrez de siempre: captura al paso y enroque. Van aquí y no en las reglas porque piden
  // historia: el último doble paso de peón y qué rey o torre ya se movió.
  special(piece) {
    const out = [], occ = buildOccupancy(this.pieces);
    const open = (r, c) => walkable(this.board, r, c) && !occ.get(key(r, c));
    const ep = this.ep, dir = piece.color === 'light' ? -1 : 1;
    if (piece.type === 'pawn' && !piece.moves && ep && ep.pawn.color !== piece.color && this.pieces.includes(ep.pawn)
      && ep.row === piece.row + dir && Math.abs(ep.col - piece.col) === 1 && open(ep.row, ep.col))
      out.push({ row: ep.row, col: ep.col, hits: [ep.pawn], ep: true });
    if (piece.type === 'king' && piece.royal && !piece.boss && !piece.moved && !this.inCheck(piece.color)) {
      for (const rook of this.pieces) {
        if (rook.color !== piece.color || rook.type !== 'rook' || rook.moved || rook.row !== piece.row) continue;
        const s = Math.sign(rook.col - piece.col);
        if (Math.abs(rook.col - piece.col) < 3) continue;
        let clear = true;
        for (let c = piece.col + s; c !== rook.col; c += s) if (!open(piece.row, c)) clear = false;
        // El rey no enroca a través de una casilla atacada.
        if (!clear || [1, 2].some((k) => this.attacked(piece, piece.row, piece.col + k * s))) continue;
        out.push({ row: piece.row, col: piece.col + 2 * s, hits: [], castle: { rook, col: piece.col + s } });
      }
    }
    return out;
  }
  attacked(king, row, col) {
    const virtual = this.pieces.filter((p) => p !== king).concat([{ ...king, row, col }]);
    return threatenedPieces(virtual, king.color, this.board, { royal: true }).size > 0;
  }
  pieceAt(r, c) { return buildOccupancy(this.pieces).get(key(r, c)) || null; }
  threats(color = this.player.color) { return threatenedPieces(this.pieces, color, this.board); }
  inCheck(color) { return !this.eliminated[color] && threatenedPieces(this.pieces, color, this.board, { royal: true }).size > 0; }
  canMove(color = this.player.color) {
    if (color === this.player.color && this.quietOnly()) return this.pieces.some((p) => p.color === color && this.legal(p).length);
    return hasAnyLegalMove(this.pieces, color, this.board);
  }

  // Apply a move. Returns null if illegal.
  move(piece, to) {
    if (this.over || piece.color !== this.player.color) return null;
    let m = this.legal(piece).find((x) => x.row === to.row && x.col === to.col);
    if (!m) return null;
    const turned = this.rule?.redirect?.(this, piece, m);
    if (turned) { m = turned; to = { row: m.row, col: m.col }; }
    const occ = buildOccupancy(this.pieces);
    const hits = m.ep || m.power ? m.hits : landing(piece, to.row, to.col, { board: this.board, occ, pieces: this.pieces });
    const from = { row: piece.row, col: piece.col };
    const victims = hits.map((v) => {
      v.hp = (v.hp ?? 1) - 1;
      return { piece: v, killed: v.hp <= 0 };
    });
    const bounced = victims.some((v) => !v.killed);
    for (const v of victims) {
      if (!v.killed) continue;
      this.pieces.splice(this.pieces.indexOf(v.piece), 1);
      if (v.piece.royal) this.eliminated[v.piece.color] = true;
    }
    const res = { piece, from, to, victims, bounced, promoted: false, drunk: !!m.drunk };
    if (!bounced) {
      piece.row = to.row; piece.col = to.col;
      piece.moved = true;
      if (m.castle) {
        const rook = m.castle.rook;
        res.castle = { rook, from: { row: rook.row, col: rook.col }, to: { row: rook.row, col: m.castle.col } };
        rook.col = m.castle.col; rook.moved = true;
      }
      if (m.ep) res.enPassant = true;
      // Disfrazada: un paso de rey no la delata; cualquier otro movimiento sí.
      if (piece.disguise && !piece.unmasked && Math.max(Math.abs(to.row - from.row), Math.abs(to.col - from.col)) > 1) piece.unmasked = res.unmasked = true;
      // Plaga zombi: la pieza menor derribada se levanta en la casilla que dejó el atacante, para su
      // bando. Un zombi que cae ya no vuelve.
      if (this.modifier === 'zombie') {
        const risen = victims.find((v) => v.killed && MINOR_TYPES.includes(v.piece.type) && !v.piece.zombie && !v.piece.royal);
        if (risen) {
          const z = { ...risen.piece, id: risen.piece.id + '-z', color: piece.color, row: from.row, col: from.col, hp: 1, zombie: true, moved: true, startRow: -1, extraMoveTypes: undefined, mutationExtras: undefined, canCrown: false };
          this.pieces.push(z);
          res.zombie = z;
        }
      }
      if (this.modifier === 'contagion') res.infected = this.infect(piece, victims);
      res.woke = this.wake(piece.color);
      res.absorbed = this.absorb(piece, victims);
      this.terrainAfterMove(piece, from, res);
      if (this.pieces.includes(piece)) this.rule?.after?.(this, piece, from, res);
    }
    if (!bounced && this.pieces.includes(piece) && crownable(piece)) {
      // Por defecto se corona en la última fila; con Coronación (mecánica o mutación), desde la antepenúltima.
      const zone = this.modifier === 'promote' || piece.canCrown ? 3 : 1;
      const depth = piece.color === 'light' ? piece.row : this.board.rows - 1 - piece.row;
      if (depth < zone) { crown(piece); res.promoted = true; }
    }
    // El doble paso de un peón deja su casilla de paso abierta a la captura en la jugada siguiente.
    this.ep = !bounced && piece.type === 'pawn' && Math.abs(to.row - from.row) === 2 ? { row: (from.row + to.row) / 2, col: from.col, pawn: piece } : null;
    if (this.quietOnly()) res.dash = true;
    this.movesThisTurn++;
    this.lastMoved = piece;
    if (victims.length) this.quietTurns = 0;
    return res;
  }

  // Bruja: si alguna pieza de `color` puede tocar a una bruja dormida rival, la bruja despierta.
  wake(color) {
    const sleeping = this.pieces.filter((p) => p.witch && !p.awake && p.color !== color);
    if (!sleeping.length) return [];
    const ctx = ctxOf(this.pieces, this.board), mine = this.pieces.filter((p) => p.color === color);
    const woke = sleeping.filter((w) => mine.some((p) => canHit(p, w, ctx)));
    // Despierta con un blanco: la pieza que la apuntó.
    for (const w of woke) Object.assign(w, { awake: true, pounce: true, target: mine.find((p) => canHit(p, w, ctx)).id });
    return woke;
  }

  // La bruja despierta no la mueve su bando: es un ente aparte que, tras el turno de su bando, caza a la
  // pieza que la despertó (si cae, a la rival más cercana). Contra el rival novato solo actúa una ronda
  // de cada dos. Devuelve lo que pasó con la forma de un `mech` para que el tablero lo anime.
  witchStep(mover) {
    const out = { fx: [], kills: [], moved: [], spawned: [], art: [] };
    const R = this.rivals?.[mover] || this.rival || RIVALS.oficial;
    const lazy = (R.blunder || 0) >= 0.1 && Math.floor(this.turn / this.players.length) % 2;
    for (const w of this.pieces.filter((p) => p.witch)) {
      const color = w.color;
      const foes = this.pieces.filter((p) => p.color !== color && !p.chicken);
      const ctx = ctxOf(this.pieces, this.board);
      // Quien la apunta (aunque acabe de aparecer) recibe un golpe en el acto, sea el turno que sea.
      const aimer = foes.find((p) => canHit(p, w, ctx));
      let m = null;
      if (aimer) {
        Object.assign(w, { awake: true, target: aimer.id });
        m = { row: aimer.row, col: aimer.col, hits: [aimer] };
      } else if (w.awake && w.color === color && !w.ally && color === mover && !lazy) {
        // La del Aquelarre, ya despierta, persigue a su presa (si cae, a la rival más cercana).
        const dist = (p, r = w.row, c = w.col) => Math.max(Math.abs(p.row - r), Math.abs(p.col - c));
        let target = foes.find((p) => p.id === w.target);
        if (!target) { target = foes.reduce((x, y) => (!x || dist(y) < dist(x) ? y : x), null); w.target = target?.id; }
        if (!target) continue;
        const moves = legalMoves(w, this.pieces, this.board);
        m = moves.find((x) => x.hits.includes(target)) || moves.filter((x) => !x.hits.length).reduce((x, y) => (!x || dist(target, y.row, y.col) < dist(target, x.row, x.col) ? y : x), null);
      }
      if (!m) continue;
      out.moved.push({ piece: w, from: { row: w.row, col: w.col }, to: { row: m.row, col: m.col }, how: 'hop' });
      for (const v of m.hits) {
        v.hp = (v.hp ?? 1) - 1;
        if (v.hp > 0) continue;
        this.pieces.splice(this.pieces.indexOf(v), 1); out.kills.push(v);
        if (v.royal && !this.pieces.some((q) => q.royal && q.color === v.color)) this.eliminated[v.color] = true;
      }
      if (m.hits.some((v) => this.pieces.includes(v))) out.moved.at(-1).to = { row: w.row, col: w.col };
      else { w.row = m.row; w.col = m.col; }
    }
    return out.moved.length ? out : null;
  }

  // Gárgola: estatua de piedra que no persigue. Si la pieza que se acaba de mover (`lastMoved`)
  // apunta a una gárgola enemiga, la gárgola despierta y salta a través de todo el tablero
  // directamente sobre ella, aplastándola. Máximo 1 captura por turno.
  gargoyleStep(mover) {
    const out = { fx: [], kills: [], moved: [], spawned: [], art: [] };
    const last = this.lastMoved;
    if (!last) return null;
    for (const g of this.pieces.filter((p) => p.gargoyle)) {
      if (last.color === g.color) continue;
      const ctx = ctxOf(this.pieces, this.board);
      if (canHit(last, g, ctx)) {
        Object.assign(g, { awake: true, target: last.id });
        const m = { row: last.row, col: last.col, hits: [last] };
        out.moved.push({ piece: g, from: { row: g.row, col: g.col }, to: { row: m.row, col: m.col }, how: 'hop' });
        for (const v of m.hits) {
          v.hp = (v.hp ?? 1) - 1;
          if (v.hp > 0) continue;
          this.pieces.splice(this.pieces.indexOf(v), 1);
          out.kills.push(v);
          if (v.royal && !this.pieces.some((q) => q.royal && q.color === v.color)) this.eliminated[v.color] = true;
        }
        if (m.hits.some((v) => this.pieces.includes(v))) out.moved.at(-1).to = { row: g.row, col: g.col };
        else { g.row = m.row; g.col = m.col; }
        break;
      }
    }
    return out.moved.length ? out : null;
  }

  // Contagio: las piezas menores pegadas a cada víctima (2 o 3 en total) cambian al bando que capturó.
  infect(piece, victims) {
    const out = [];
    for (const v of victims) {
      if (!v.killed) continue;
      const near = this.pieces.filter((p) => p.color === v.piece.color && !p.royal && !p.boss && MINOR_TYPES.includes(p.type)
        && Math.max(Math.abs(p.row - v.piece.row), Math.abs(p.col - v.piece.col)) === 1);
      for (const p of near.sort(() => Math.random() - 0.5).slice(0, 2 + (Math.random() < 0.5 ? 1 : 0) - out.length)) {
        Object.assign(p, { color: piece.color, infected: true, escort: undefined, trait: undefined });
        out.push(p);
      }
    }
    return out;
  }

  // Devourer-type bosses learn the movement of every piece they crush (up to 4 patterns).
  absorb(piece, victims) {
    if (!piece.absorb) return [];
    const learned = [];
    for (const v of victims) {
      if (!v.killed) continue;
      for (const t of [...(v.piece.moves || [v.piece.type]), ...(v.piece.extraMoveTypes || [])]) {
        if (piece.moves.length >= 4 || piece.moves.includes(t) || t === 'pawn' || t === 'pawnBack') continue;
        piece.moves.push(t); learned.push(t);
      }
    }
    return learned;
  }

  // Ice: a 1×1 piece keeps sliding one tile in its direction. Portal: it reappears at the twin portal.
  terrainAfterMove(piece, from, res) {
    const t = this.board.terrain;
    if (!t || piece.h > 1 || piece.w > 1) return;
    const occupied = (r, c) => this.pieces.some((p) => p !== piece && cellsOf(p).some(([a, b]) => a === r && b === c));
    if (t.get(key(piece.row, piece.col)) === 'ice') {
      const r = piece.row + Math.sign(piece.row - from.row), c = piece.col + Math.sign(piece.col - from.col);
      if (walkable(this.board, r, c) && !occupied(r, c)) { piece.row = r; piece.col = c; res.slide = { row: r, col: c }; }
    }
    const portal = portalAt(this.board, piece.row, piece.col);
    if (portal) {
      const [r, c] = portal.to.split(',').map(Number);
      if (!occupied(r, c)) { res.portal = { from: { row: piece.row, col: piece.col }, to: { row: r, col: c } }; piece.row = r; piece.col = c; }
    }
    // Suelo que se hunde (El laboratorio): la casilla que dejan tus piezas cae.
    if (this.board.sinking === piece.color) { this.board.holes.add(key(from.row, from.col)); res.sunk = [from.row, from.col]; }
    // Mina oculta (Campo minado): estalla, se lleva la pieza y deja un hueco.
    const k = key(piece.row, piece.col);
    if (this.board.mines?.has(k)) {
      this.board.mines.delete(k);
      this.board.holes.add(k);
      this.pieces.splice(this.pieces.indexOf(piece), 1);
      if (piece.royal) this.eliminated[piece.color] = true;
      res.mine = { row: piece.row, col: piece.col };
    }
  }

  // Called after the view finished animating a move (or when a player must pass).
  // Returns { ended, collapse?, over? }.
  afterMove({ pass = false } = {}) {
    if (this.checkOver()) return { ended: true, over: this.over };
    if (!pass && this.movesThisTurn < this.movesFor(this.player.color) && this.canMove()) return { ended: false };
    this.movesThisTurn = 0;
    this.turnBonus = 0;
    this.cardUsed = false;
    this.turn++;
    this.quietTurns++;
    const collapse = this.modifier === 'chaos' && this.turn % 3 === 0 ? this.collapse() : null;
    const meteor = this.modifier === 'meteor' ? this.meteor() : null;
    const mover = this.player.color;
    let next = this.current;
    do next = (next + 1) % this.players.length; while (this.eliminated[this.players[next].color] && next !== this.current);
    this.current = next;
    this.turnBonus = this.bonus?.(this) || 0;
    const tick = this.tick?.(this) || null;
    const mech = this.rule?.turn?.(this) || bossPower(this, mover);
    const witch = this.witchStep(mover);
    const gargoyle = this.gargoyleStep(mover);
    if (this.checkOver()) return { ended: true, collapse, meteor, tick, mech, witch, gargoyle, over: this.over };
    return { ended: true, collapse, meteor, tick, mech, witch, gargoyle };
  }

  // Meteorito: un turno avisa dónde caerá (`doom`, una cruz de cinco casillas) y el siguiente cae:
  // las casillas se hunden y lo que haya encima se pierde, rey incluido. Cada METEOR_EVERY turnos.
  meteor() {
    if (this.doom) {
      const cells = this.doom, lost = this.pieces.filter((p) => !p.boss && cellsOf(p).some(([r, c]) => cells.some(([a, b]) => a === r && b === c)));
      this.doom = null;
      for (const [r, c] of cells) this.board.holes.add(key(r, c));
      for (const p of lost) this.pieces.splice(this.pieces.indexOf(p), 1);
      for (const p of lost) if (p.royal && !this.pieces.some((q) => q.royal && q.color === p.color)) this.eliminated[p.color] = true;
      return { cells, lost };
    }
    if (this.turn % METEOR_EVERY !== METEOR_EVERY - 1) return null;
    const { rows, cols, holes } = this.board, cand = [];
    for (let r = 1; r < rows - 1; r++) for (let c = 1; c < cols - 1; c++) if (!holes.has(key(r, c))) cand.push([r, c]);
    if (!cand.length) return null;
    const [r, c] = cand[Math.floor(Math.random() * cand.length)];
    this.doom = [[r, c], [r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]].filter(([a, b]) => a >= 0 && b >= 0 && a < rows && b < cols && !holes.has(key(a, b)));
    return { warn: this.doom };
  }

  // Two edge tiles (mirrored when possible) fall into the void.
  collapse() {
    const { rows, cols, holes } = this.board;
    const occ = buildOccupancy(this.pieces);
    const cand = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      if (Math.min(r, rows - 1 - r) > 1 && Math.min(c, cols - 1 - c) > 1) continue;
      if (!holes.has(key(r, c)) && !occ.has(key(r, c))) cand.push([r, c]);
    }
    if (!cand.length) return null;
    const [r, c] = cand.splice(Math.floor(Math.random() * cand.length), 1)[0];
    const cells = [[r, c]];
    const mirror = cand.findIndex(([a, b]) => a === rows - 1 - r && b === cols - 1 - c);
    if (mirror >= 0) cells.push(cand[mirror]);
    else if (cand.length) cells.push(cand[Math.floor(Math.random() * cand.length)]);
    for (const [a, b] of cells) holes.add(key(a, b));
    return cells;
  }

  checkOver() {
    if (this.over) return true;
    if (this.objective) return !!(this.over = this.objective(this));
    if (this.rule?.over) return !!(this.over = this.rule.over(this));
    const alive = this.players.filter((p) => !this.eliminated[p.color]);
    const royals = this.pieces.filter((p) => p.royal && !this.eliminated[p.color]);
    const stalled = this.quietTurns >= QUIET_LIMIT * this.players.length;
    if (alive.length <= 1 || royals.length <= 1 || stalled || !alive.some((p) => this.canMove(p.color))) {
      this.over = this.result(alive, royals);
      return true;
    }
    return false;
  }

  result(alive, royals) {
    const humans = this.players.filter((p) => p.kind === 'human').map((p) => p.color);
    const win = (color) => ({ victory: humans.includes(color), winner: color, winnerName: this.players.find((p) => p.color === color)?.name });
    if (!alive.length) return { tie: true };
    if (alive.length === 1) return win(alive[0].color);
    if (royals.length === 1) return win(royals[0].color);
    if (!royals.length) return { tie: true };
    const count = (c) => this.pieces.filter((p) => p.color === c).length;
    const best = Math.max(...alive.map((p) => count(p.color)));
    const top = alive.filter((p) => count(p.color) === best);
    return top.length > 1 ? { tie: true } : win(top[0].color);
  }
}

// La pieza enemiga más barata que podría comer en la casilla si mi pieza queda ahí. Se mira la
// posición ya movida: la pieza que se va no tapa la línea, el hueco que deja una captura tampoco,
// y los peones ven en diagonal aunque la casilla esté vacía. El perfil "maestro" no cuelga piezas.
function cheapestAttacker(match, mover, row, col, hits) {
  const moved = { ...mover, row, col };
  const virtual = match.pieces.filter((p) => p !== mover && !hits.includes(p)).concat([moved]);
  const enemies = virtual.filter((p) => p.color !== mover.color);
  enemies.sort((a, b) => (PIECE_VALUE[a.type] || 20) - (PIECE_VALUE[b.type] || 20));
  // Por golpe y no por casilla: un jefe ocupa varias y se le pega en cualquiera.
  const ctx = ctxOf(virtual, match.board);
  for (const e of enemies) if (canHit(e, moved, ctx)) return PIECE_VALUE[e.type] || 20;
  return null;
}

// Greedy bot: captures by value, centralisation, pressure on the enemy royal. The rival profile
// (difficulty.js) dials what it sees, what it protects and how often it blunders.
// Partida a medias, guardable en localStorage (salir al mapa o al menú y volver a entrar).
const STATE = ['current', 'movesThisTurn', 'turn', 'eliminated', 'quietTurns', 'bonusMoves', 'turnBonus', 'cardUsed', 'doom', 'mech', 'bossPlan', 'bossTurns', 'tally'];
const toJSON = (v) => JSON.stringify(v, (_, x) => (x instanceof Set ? { $set: [...x] } : x instanceof Map ? { $map: [...x] } : x));
const fromJSON = (s) => JSON.parse(s, (_, x) => (x?.$set ? new Set(x.$set) : x?.$map ? new Map(x.$map) : x));
export function freezeMatch(match, dealt) {
  const state = Object.fromEntries(STATE.map((k) => [k, match[k]]));
  if (match.ep) state.ep = { ...match.ep, pawn: match.ep.pawn.id };
  return toJSON({ board: match.board, pieces: match.pieces, dealt, state });
}
// Devuelve { board, pieces, dealt, apply(match) }; las piezas repartidas que siguen en pie son las mismas del tablero.
export function thawMatch(saved) {
  const { board, pieces, dealt, state } = fromJSON(saved);
  const byId = new Map(pieces.map((p) => [p.id, p]));
  reserveIds([...pieces, ...dealt]);
  return {
    board, pieces,
    dealt: dealt.map((p) => byId.get(p.id) || p),
    apply(match) {
      Object.assign(match, state);
      if (state.ep) match.ep = { ...state.ep, pawn: byId.get(state.ep.pawn) };
    },
  };
}

export function botChooseMove(match) {
  const marked = [...(match.doom || []), ...(match.bossPlan?.cells || [])];
  const doomed = marked.length && ((r, c) => marked.some(([a, b]) => a === r && b === c));
  const { pieces, board } = match;
  const R = match.rivals?.[match.player.color] || match.rival || RIVALS.oficial;
  const color = match.player.color;
  const mine = pieces.filter((p) => p.color === color && !p.witch && !p.gargoyle); // la bruja y la gárgola van por su cuenta (witchStep/gargoyleStep)
  const royal = pieces.find((p) => p.royal && p.color !== color);
  const options = [];
  const memo = ((match.botMemo ||= {})[match.player.color] ||= { back: new Map(), last: null, streak: 0 });
  // Lo que vale perder la pieza: el jefe pierde una vida por golpe, no la partida de una vez,
  // pero cada golpe pesa más cuantas menos le quedan (con la última vale lo que un rey).
  const worth = (p) => (p.boss ? 60 + 400 / (p.hp || 1) : p.royal ? 400 : PIECE_VALUE[p.type] || 20);
  // Golpear a un jefe con vidas de sobra quita una, no gana: vale como una pieza grande.
  const kills = (v) => v.royal && (v.hp || 1) <= 1;
  // Cubrir al rey o al jefe: ¿la jugada lo deja a tiro? Mover el escudo, la pantalla de un cañón o
  // al propio rey a una casilla atacada cuesta; tapar, capturar al atacante o apartarse, no.
  const myRoyal = mine.find((p) => p.royal);
  const guard = myRoyal ? Math.max(R.guard ?? 0.6, myRoyal.boss ? 1 : 0) : 0;
  const exposes = (p, m) => {
    const moved = { ...p, row: m.row, col: m.col };
    const virtual = pieces.filter((x) => x !== p && !m.hits.includes(x)).concat([moved]);
    const target = p === myRoyal ? moved : myRoyal;
    const ctx = ctxOf(virtual, board);
    return virtual.some((e) => e.color !== color && canHit(e, target, ctx));
  };
  // Solo hace falta mirarlo si el rey ya está a tiro, si se mueve él o si la pieza sale de una de
  // sus líneas (fila, columna o diagonal): sin esto el bot tardaba medio segundo por jugada en móvil.
  const lines = myRoyal ? cellsOf(myRoyal) : [];
  const onLine = (p) => lines.some(([r, c]) => r === p.row || c === p.col || Math.abs(r - p.row) === Math.abs(c - p.col));
  const underFire = guard > 0 && exposes(myRoyal, { row: myRoyal.row, col: myRoyal.col, hits: [] });
  for (const p of mine) {
    // Una pieza amenazada busca salir: sin esto el jefe se quedaba quieto mientras lo golpeaban.
    const care = p.royal || p.boss ? Math.max(R.care, 0.6) : R.care;
    const threat = care ? cheapestAttacker(match, p, p.row, p.col, []) : null;
    if (p.royal && !p.boss && mine.length > 2 && threat == null) continue;
    for (const m of match.legal(p)) {
      let score = Math.random() * R.noise;
      for (const v of m.hits) score += kills(v) ? 1000 : v.boss ? 60 * R.capture : (PIECE_VALUE[v.type] || 20) * R.capture;
      score += Math.max(board.rows, board.cols) - (Math.abs(m.row - (board.rows - 1) / 2) + Math.abs(m.col - (board.cols - 1) / 2));
      if (royal && R.pressure) score += R.pressure * Math.max(0, 10 - (Math.abs(m.row - royal.row) + Math.abs(m.col - royal.col)));
      if (p.boss) score += m.hits.length * 15; // al jefe le gusta aplastar
      // Meteorito avisado: salir de la cruz y no meterse en ella (el rey, sobre todo).
      if (doomed) { if (doomed(m.row, m.col)) score -= worth(p); else if (doomed(p.row, p.col)) score += worth(p); }
      if (threat != null) score += care * Math.max(0, worth(p) - threat);
      if (guard && !m.hits.some(kills) && (underFire || p === myRoyal || onLine(p)) && exposes(p, m)) score -= guard * worth(myRoyal);
      // Peón que quiere coronar (La cacería): cuanto más cerca del fondo, mejor.
      if (R.advance && p.type === 'pawn') score += R.advance * (p.color === 'light' ? board.rows - 1 - m.row : m.row);
      if (match.rule?.bot) score += match.rule.bot(match, p, m);
      // Sin esto el bot deshacía su jugada anterior (ida y vuelta) casi una de cada cinco veces.
      if (!m.hits.length) {
        if (memo.back.get(p.id) === m.row + ',' + m.col) score -= 30;
        if (memo.last === p.id && memo.streak > 2) score -= 4 * memo.streak;
      }
      if (care) {
        const attacker = cheapestAttacker(match, p, m.row, m.col, m.hits);
        if (attacker != null) score -= care * Math.max(0, worth(p) - attacker);
      }
      options.push({ piece: p, target: { row: m.row, col: m.col }, score });
    }
  }
  if (!options.length) return null;
  const pick = R.blunder && Math.random() < R.blunder ? options[Math.floor(Math.random() * options.length)]
    : options.reduce((best, o) => (o.score > best.score ? o : best));
  memo.back.set(pick.piece.id, pick.piece.row + ',' + pick.piece.col);
  memo.streak = memo.last === pick.piece.id ? memo.streak + 1 : 1;
  memo.last = pick.piece.id;
  return pick;
}

