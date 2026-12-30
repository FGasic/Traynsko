/**
 * Rook and pawn against rook: rules, referee and Trayner's replies, over exact tables.
 *
 * The side with the pawn is always White and the pawn is on files a–d (any other position is mirrored into that).
 * Squares are 0–63 (rank × 8 + file, a1 = 0); a missing piece is -1.
 *
 * Tables: one bit per position, 1 = the side with the pawn wins. Only positions with Black to move are stored (they
 * pack to a third of the size); with White to move the value comes from looking one move ahead. The fifty-move rule
 * is not counted.
 */
export type PieceKey = 'K' | 'k' | 'R' | 'r' | 'p';
export interface RookPos { K: number; k: number; R: number; r: number; p: number; /** 0: White to move, 1: Black */ t: 0 | 1 }
export interface RookMove {
  pc: PieceKey; from: number; to: number;
  /** what it takes */
  x: '' | 'r' | 'R' | 'p';
  /** the pawn promotes (always to a queen) */
  pr: boolean;
  /** the position after it (after a promotion `p` is the queen's square) */
  N: RookPos;
}

/** Tables by pawn square: `b` rook and pawn v rook, `x` pawn v rook (White to move), `y` rook and pawn v king (Black to
 *  move), `z`/`u` pawn v king (Black / White to move); `rr` rook v rook (Black to move). */
export type RookTables = Record<string, Uint8Array>;

const DIRS: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DIRS8: [number, number][] = [...DIRS, [1, 1], [1, -1], [-1, 1], [-1, -1]];
const step = (s: number, [a, b]: [number, number]) => { const x = (s & 7) + a, y = (s >> 3) + b; return x < 0 || x > 7 || y < 0 || y > 7 ? -1 : y * 8 + x; };
const KING = [...Array(64)].map((_, s) => DIRS8.map((d) => step(s, d)).filter((q) => q >= 0));
const near = (a: number, b: number) => KING[a].includes(b);
const has = (P: RookPos, s: number) => s === P.K || s === P.k || s === P.R || s === P.r || s === P.p;
function slide(P: RookPos, s: number): number[] {
  const out: number[] = [];
  for (const d of DIRS) { let q = step(s, d); while (q >= 0) { out.push(q); if (has(P, q)) break; q = step(q, d); } }
  return out;
}
const pawnHits = (p: number, s: number) => p >= 0 && p < 56 && s >> 3 === (p >> 3) + 1 && Math.abs((s & 7) - (p & 7)) === 1;
const hitByWhite = (P: RookPos, s: number) => near(P.K, s) || pawnHits(P.p, s) || (P.R >= 0 && P.R !== s && slide(P, P.R).includes(s));
const hitByBlack = (P: RookPos, s: number) => near(P.k, s) || (P.r >= 0 && P.r !== s && slide(P, P.r).includes(s));

export const inCheck = (P: RookPos) => (P.t ? hitByWhite(P, P.k) : hitByBlack(P, P.K));
/** No two pieces on a square, kings apart, and the side that just moved is not in check. */
export function legalPos(P: RookPos): boolean {
  const on = [P.K, P.k, P.R, P.r, P.p].filter((q) => q >= 0);
  return new Set(on).size === on.length && !near(P.K, P.k) && !(P.t ? hitByBlack(P, P.K) : hitByWhite(P, P.k));
}

export function rookMoves(P: RookPos): RookMove[] {
  const out: RookMove[] = [];
  const add = (pc: PieceKey, to: number, pr = false) => {
    const N: RookPos = { ...P, t: P.t ? 0 : 1, [pc]: to };
    let x: RookMove['x'] = '';
    if (P.t === 0 && to === P.r) { N.r = -1; x = 'r'; }
    if (P.t === 1 && to === P.R) { N.R = -1; x = 'R'; }
    if (P.t === 1 && to === P.p) { N.p = -1; x = 'p'; }
    if (!(P.t ? hitByWhite(N, N.k) : hitByBlack(N, N.K))) out.push({ pc, from: P[pc], to, x, pr, N });
  };
  if (P.t === 0) {
    for (const q of KING[P.K]) if (q !== P.R && q !== P.p && q !== P.k) add('K', q);
    if (P.R >= 0) for (const q of slide(P, P.R)) if (q !== P.K && q !== P.p && q !== P.k) add('R', q);
    if (P.p >= 0 && P.p < 56) {
      const f = P.p + 8, pr = f > 55;
      if (!has(P, f)) { add('p', f, pr); if (P.p >> 3 === 1 && !has(P, f + 8)) add('p', f + 8); }
      if (P.r >= 0 && pawnHits(P.p, P.r)) add('p', P.r, pr);
    }
  } else {
    for (const q of KING[P.k]) if (q !== P.r && q !== P.K) add('k', q);
    if (P.r >= 0) for (const q of slide(P, P.r)) if (q !== P.k && q !== P.K) add('r', q);
  }
  return out;
}

export const sqName = (s: number) => 'abcdefgh'[s & 7] + ((s >> 3) + 1);
export const sqOf = (q: string) => q.charCodeAt(0) - 97 + 8 * (Number(q[1]) - 1);
export const posKey = (P: RookPos) => [P.K, P.k, P.R, P.r, P.p, P.t].join();
/** The position as a FEN (White has the pawn). `queen`: the pawn has just promoted there. */
export function rookFen(P: RookPos, queen = false): string {
  const at: Record<number, string> = {};
  if (P.K >= 0) at[P.K] = 'K';
  if (P.k >= 0) at[P.k] = 'k';
  if (P.R >= 0) at[P.R] = 'R';
  if (P.r >= 0) at[P.r] = 'r';
  if (P.p >= 0) at[P.p] = queen ? 'Q' : 'P';
  const rows: string[] = [];
  for (let y = 7; y >= 0; y--) {
    let row = '', gap = 0;
    for (let x = 0; x < 8; x++) { const c = at[y * 8 + x]; if (c) { row += (gap || '') + c; gap = 0; } else gap++; }
    rows.push(row + (gap || ''));
  }
  return `${rows.join('/')} ${P.t ? 'b' : 'w'} - - 0 1`;
}

export interface Referee {
  /** does the side with the pawn win? */
  wins(P: RookPos): boolean;
  /** … after this move */
  after(m: RookMove): boolean;
  /** Trayner's move: among those that keep the result, the one that leaves the fewest ways out. `calm`: any of them
   *  that gives nothing away. `seen`: positions already on the board (by `posKey`), so it does not go round in circles. */
  reply(P: RookPos, seen?: Record<string, number>, calm?: boolean, rnd?: () => number): RookMove | null;
  /** The value of every square where `put` can stand; squares where a piece is lost at once are left out. */
  truth(base: RookPos, put: PieceKey): Map<number, boolean>;
  san(P: RookPos, m: RookMove): string;
}

export function referee(T: RookTables): Referee {
  const bit = (name: string, i: number): boolean => {
    const a = T[name];
    if (!a) throw new Error(`missing table ${name}`);
    return ((a[i >> 3] >> (7 - (i & 7))) & 1) === 1;
  };
  const ix = (...s: number[]) => s.reduce((a, b) => a * 64 + b, 0);

  /*
   * Just promoted to a queen (her square is in `p`): there is no table for it, so a short search looks for what can
   * still go wrong: the queen taken at once, a check that skewers her, or stalemate. Checked against the tables of the
   * position before promoting (tests/finales.test.ts).
   */
  const queenRays = (P: RookPos): number[] => {
    const out: number[] = [];
    for (const d of DIRS8) { let q = step(P.p, d); while (q >= 0) { out.push(q); if (has(P, q)) break; q = step(q, d); } }
    return out;
  };
  /** Black to move, White has a queen: does White still win? `depth`: checks to follow. */
  function queenBeats(P: RookPos, depth: number): boolean {
    const a = rookMoves(P).filter((m) => m.x === 'p' || !queenRays(m.N).includes(m.N.k));
    if (!a.length) return inCheck(P) || queenRays(P).includes(P.k);
    return a.every(({ x, N }) => {
      if (x === 'p') return wins(N);
      if (depth <= 0 || !inCheck(N)) return true;
      if (rookMoves(N).some((w) => w.pc !== 'p' && queenBeats(w.N, depth - 1))) return true;
      return queenRays(N).some((q) => {
        if (q === N.K || q === N.R || q === N.k) return false;
        const W: RookPos = { ...N, p: q, r: q === N.r ? -1 : N.r, t: 1 };
        return !hitByBlack(W, W.K) && queenBeats(W, depth - 1);
      });
    });
  }
  const queenWins = (m: RookMove) => queenBeats(m.N, 2);

  function wins(P: RookPos): boolean {
    const { K, k, R, r, p, t } = P;
    if (p < 0 && R < 0) return false;
    if (t === 1) {
      if (p < 0 && r >= 0) return bit('rr', ix(K, k, R, r));
      if (p < 0) { const a = rookMoves(P); return a.length ? !a.some((m) => m.x === 'R') : inCheck(P); }
      if (R >= 0 && r >= 0) return bit('b' + p, ix(K, k, R, r));
      if (R >= 0) return bit('y' + p, ix(K, k, R));
      if (r < 0) return bit('z' + p, ix(K, k));
      const a = rookMoves(P);                                                      // pawn v rook, Black to move
      return a.length ? a.every((m) => wins(m.N)) : inCheck(P);
    }
    if (r < 0) return R >= 0 || bit('u' + p, ix(K, k));
    if (R < 0) return bit('x' + p, ix(K, k, r));                                  // pawn v rook
    return rookMoves(P).some((m) => (m.pr ? queenWins(m) : wins(m.N)));
  }

  const after = (m: RookMove) => {
    if (!m.pr) return wins(m.N);
    // queen v rook is not looked up: promoting cannot win what the table calls a draw
    return queenWins(m) && (m.N.R >= 0 || m.x === 'r' || wins({ ...m.N, t: 0, p: m.from }));
  };

  function reply(P: RookPos, seen: Record<string, number> = {}, calm = false, rnd: () => number = Math.random): RookMove | null {
    const v = wins(P), all = rookMoves(P).map((m) => ({ m, w: after(m) }));
    let c = all.filter((x) => x.w === v);
    if (!c.length) c = all;
    let best: RookMove | null = null, low = 1e9;
    const quiet: RookMove[] = [];
    for (const { m, w } of c) {
      let s: number, gift = false;
      if (m.pr) s = v ? -5 : 3;
      else if (m.N.p < 0 || m.N.R < 0 || m.N.r < 0) s = P.t === 0 ? (m.x === 'r' && w ? -5 : 1) : w ? 0.9 : -5;
      else {
        const a = rookMoves(m.N).map((n) => ({ n, w: after(n) })), ok = a.filter((n) => n.w === v);
        s = a.length ? ok.length / a.length : -5;
        if (ok.length === 1) s -= 0.12;
        gift = ok.some(({ n }) => n.x !== '' || n.pr);                             // hands over material, or the promotion
        if (gift) s += 0.6;
        s += 0.3 * (seen[posKey(m.N)] ?? 0);
      }
      s += rnd() * 0.02;
      if (s < low) { low = s; best = m; }
      if (!gift && s < 0.95 && s > -4) quiet.push(m);
    }
    if (calm && low > -4 && quiet.length) return quiet[Math.floor(rnd() * quiet.length)];
    return best;
  }

  function truth(base: RookPos, put: PieceKey): Map<number, boolean> {
    const out = new Map<number, boolean>();
    for (let q = 0; q < 64; q++) {
      const P = { ...base, [put]: q };
      if (!legalPos(P)) continue;
      // a rook taken at once, or a pawn or rook Black takes for a draw, says nothing about the ending
      if ((put !== 'k' || P.t === 1) && rookMoves(P).some((m) => (P.t ? m.x !== '' && !after(m) : m.x === 'r'))) continue;
      out.set(q, wins(P));
    }
    return out;
  }

  function san(P: RookPos, m: RookMove): string {
    const L = m.pc === 'p' ? (m.x ? 'abcdefgh'[m.from & 7] : '') : m.pc.toUpperCase();
    let s = L + (m.x ? 'x' : '') + sqName(m.to);
    if (m.pr) return s + '=Q';
    if (inCheck(m.N)) s += rookMoves(m.N).length ? '+' : '#';
    return s;
  }
  return { wins, after, reply, truth, san };
}

/** The packed files (after inflating): every table of a pawn square one after another, and the ones all squares share. */
const B5 = 64 ** 4 / 8, B4 = 64 ** 3 / 8, B3 = 64 ** 2 / 8;
export function unpackSquare(p: number, raw: Uint8Array): RookTables {
  if (raw.length !== B5 + B4) throw new Error(`table ${p}: ${raw.length} bytes`);
  return { ['b' + p]: raw.subarray(0, B5), ['x' + p]: raw.subarray(B5) };
}
/** Pawn squares reachable by a capture (files a–e, from the fourth rank): what is left once a rook is gone. */
const SMALL = [3, 4, 5, 6].flatMap((y) => [0, 1, 2, 3, 4].map((x) => y * 8 + x));
export function unpackShared(raw: Uint8Array): RookTables {
  if (raw.length !== B5 + SMALL.length * (B4 + 2 * B3)) throw new Error(`shared table: ${raw.length} bytes`);
  const out: RookTables = { rr: raw.subarray(0, B5) };
  let at = B5;
  for (const p of SMALL) {
    out['y' + p] = raw.subarray(at, at += B4);
    out['z' + p] = raw.subarray(at, at += B3);
    out['u' + p] = raw.subarray(at, at += B3);
  }
  return out;
}
