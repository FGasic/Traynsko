/**
 * Trayner's stubbornness in rook and pawn against rook: among the moves that keep the result (all of them when it is
 * already lost), the one after which a person is most likely to go wrong, looking several moves ahead.
 *
 * What a person would play comes from a small network (shared/tenacityNet.ts) fitted to Maia-3 at a rating of about
 * 2200 on positions of this ending: it only has to tell the moves that come to hand from the ones that do not.
 * The result of every move is the tables'. A longer loss is not the aim: a line that can be lost in one careless move
 * is worth more than twenty easy moves.
 *
 * But he never throws the game away. The tables only say whether White wins, so in a lost position every move «keeps
 * the result», a rook left hanging too, and so does White hanging his in a drawn one. Hence: a person who can take a
 * rook, or the last pawn, or promote, and keep the result does it, always (the network is not asked); while there is a
 * move that does not allow that, the others are not looked at; and a game that is still alive when the look-ahead ends
 * is worth something more than one that is over.
 *
 * Everything here works on plain numbers (squares 0–63, -1 for a piece gone) and allocates nothing while it looks
 * ahead, because it has to be quick on a phone. tests/finales.test.ts checks it against the referee.
 */
import type { Referee, RookMove, RookPos, RookTables } from './rookEnding';
import { inCheck, posKey, rookMoves } from './rookEnding';
import { NET, type SideNet } from './tenacityNet';

const DX = [1, -1, 0, 0], DY = [0, 0, 1, -1];
/** the squares a rook runs over from each square, in its four directions, each run ended by -1 */
const RAYS: Int8Array[] = [];
const KINGS: Int8Array[] = [];
/** king steps between two squares */
const FAR = new Uint8Array(4096);
for (let s = 0; s < 64; s++) {
  const x = s & 7, y = s >> 3, run: number[] = [], near: number[] = [];
  for (let d = 0; d < 4; d++) { for (let a = x + DX[d], b = y + DY[d]; a >= 0 && a < 8 && b >= 0 && b < 8; a += DX[d], b += DY[d]) run.push(b * 8 + a); run.push(-1); }
  for (let b = y - 1; b <= y + 1; b++) for (let a = x - 1; a <= x + 1; a++) if ((a !== x || b !== y) && a >= 0 && a < 8 && b >= 0 && b < 8) near.push(b * 8 + a);
  RAYS.push(Int8Array.from(run)); KINGS.push(Int8Array.from(near));
  for (let q = 0; q < 64; q++) FAR[s * 64 + q] = Math.max(Math.abs(x - (q & 7)), Math.abs(y - (q >> 3)));
}

/* ---------- the network ---------- */
interface Weights { H: number; W: Float32Array; b: Float32Array; v: Float32Array; L: Float32Array }
const bytes = (s: string) => { const t = atob(s), a = new Int8Array(t.length); for (let i = 0; i < t.length; i++) a[i] = (t.charCodeAt(i) << 24) >> 24; return a; };
const weights = (n: SideNet): Weights => {
  const f = (s: string, k: number) => Float32Array.from(bytes(s), (x) => x * k);
  return { H: n.v.length, W: f(n.W, n.kW), b: Float32Array.from(n.b), v: Float32Array.from(n.v), L: f(n.L, n.kL) };
};
/** where each input starts in a table of weights: the five pieces, the move (its piece and where it goes), the flags */
const IN = { K: 0, k: 64, R: 128, r: 192, p: 256, move: 320, flag: 512 };

/** a list of moves: piece (0 king, 1 rook, 2 pawn), square, what it takes (0 nothing, 1 the rook, 2 the pawn), whether
 *  it promotes, whether it keeps the result, and how likely a person is to play it */
class List {
  n = 0;
  pc = new Int8Array(40); to = new Int8Array(40); x = new Int8Array(40); pr = new Int8Array(40); ok = new Int8Array(40);
  p = new Float64Array(40); at = new Float64Array(40);
  add(pc: number, to: number, x: number, pr: number) { const i = this.n++; this.pc[i] = pc; this.to[i] = to; this.x[i] = x; this.pr[i] = pr; }
}

export interface Tenacity {
  /**
   * Trayner's move, or null without moves. `ms`: how long he may look ahead; `seen`: how many times each position has
   * been on the board (by `posKey`); `depth`: at most this many moves of the player.
   */
  best(P: RookPos, seen?: Record<string, number>, ms?: number, depth?: number): RookMove | null;
  /** how likely a 2200 is to let the result go with his next move, and with each move how likely he is to play it (for checks) */
  slip(P: RookPos): number;
  /** how likely he is to let it go within his next three moves, whatever Trayner plays: near 0, what is left is easy */
  risk(P: RookPos): number;
  /** White to move in a won position: can he force a rook, a promotion or mate within `n` moves (1 to 3)? */
  soon(P: RookPos, n: number): boolean;
  /** the last search: moves of the player looked ahead, positions, milliseconds */
  last: { depth: number; nodes: number; ms: number };
}

/** how much of the chance of a slip further on counts now */
const LATER = 0.95;
/** what a game still alive at the end of the look-ahead is worth, as a chance of a slip */
const ALIVE = 0.1;
/** a person's moves less likely than this are not followed */
const RARE = 0.06;
/** Trayner's moves followed at each step, the most awkward ones at first sight */
const WIDTH = 5;
const DEEP = 7;
/** a defence that loses by force within this many moves is worth less than one that holds out, by this much a move */
const SOON = 3, HASTE = 0.2;
/** always looked ahead, however slow the phone (moves of the player), unless it takes longer than this (ms) */
const LEAST = 3, ENOUGH = 2500;

export function tenacity(T: RookTables, ref: Referee): Tenacity {
  const nets = [weights(NET.w), weights(NET.b)], H = nets[0].H;
  const quick = Array.from({ length: 2 * SOON + 1 }, () => new List());
  const lists = Array.from({ length: 2 * DEEP + 4 }, () => new List());
  const base = new Float32Array(H);
  const last = { depth: 0, nodes: 0, ms: 0 };

  /** does a rook on `a` see `b`, with the others in the way? (a piece of -1 is not there) */
  function sees(a: number, b: number, K: number, k: number, R: number, r: number, p: number): boolean {
    if (a === b) return false;
    let d: number;
    if ((a & 7) === (b & 7)) d = b > a ? 8 : -8; else if (a >> 3 === b >> 3) d = b > a ? 1 : -1; else return false;
    for (let s = a + d; s !== b; s += d) if (s === K || s === k || s === R || s === r || s === p) return false;
    return true;
  }
  const pawnOn = (p: number, s: number) => p >= 0 && p < 56 && s >> 3 === (p >> 3) + 1 && ((s & 7) - (p & 7) === 1 || (p & 7) - (s & 7) === 1);

  function movesW(L: List, K: number, k: number, R: number, r: number, p: number) {
    L.n = 0;
    const near = KINGS[K];
    for (let i = 0; i < near.length; i++) {
      const q = near[i];
      if (q === R || q === p || FAR[q * 64 + k] < 2) continue;
      if (q === r) L.add(0, q, 1, 0); else if (r < 0 || !sees(r, q, -1, k, R, r, p)) L.add(0, q, 0, 0);
    }
    if (R >= 0) {
      const run = RAYS[R];
      for (let i = 0, open = true; i < run.length; i++) {
        const q = run[i];
        if (q < 0) { open = true; continue; }
        if (!open) continue;
        if (q === K || q === k || q === p) { open = false; continue; }
        if (q === r) { open = false; L.add(1, q, 1, 0); continue; }
        if (r < 0 || !sees(r, K, K, k, q, r, p)) L.add(1, q, 0, 0);
      }
    }
    if (p >= 0 && p < 56) {
      const f = p + 8, pr = f > 55 ? 1 : 0;
      if (f !== K && f !== k && f !== R && f !== r && (r < 0 || !sees(r, K, K, k, R, r, f))) L.add(2, f, 0, pr);
      if (r >= 0 && pawnOn(p, r)) L.add(2, r, 1, pr);
    }
  }
  function movesB(L: List, K: number, k: number, R: number, r: number, p: number) {
    L.n = 0;
    const near = KINGS[k];
    for (let i = 0; i < near.length; i++) {
      const q = near[i];
      if (q === r || FAR[q * 64 + K] < 2) continue;
      if (q !== p && pawnOn(p, q)) continue;
      if (q !== R && R >= 0 && sees(R, q, K, -1, R, r, q === p ? -1 : p)) continue;
      L.add(0, q, q === R ? 1 : q === p ? 2 : 0, 0);
    }
    if (r >= 0) {
      const run = RAYS[r], struck = pawnOn(p, k);
      for (let i = 0, open = true; i < run.length; i++) {
        const q = run[i];
        if (q < 0) { open = true; continue; }
        if (!open) continue;
        if (q === k || q === K) { open = false; continue; }
        const x = q === R ? 1 : q === p ? 2 : 0;
        if (x) open = false;
        if (struck && x !== 2) continue;
        if (x !== 1 && R >= 0 && sees(R, k, K, k, R, q, x === 2 ? -1 : p)) continue;
        L.add(1, q, x, 0);
      }
    }
  }

  const bit = (a: Uint8Array | undefined, i: number, name: string) => { if (!a) throw new Error(`missing table ${name}`); return (a[i >> 3] >> (7 - (i & 7))) & 1; };
  const B: (Uint8Array | undefined)[] = [], X: (Uint8Array | undefined)[] = [], Y: (Uint8Array | undefined)[] = [];
  function tables() { for (let s = 0; s < 64; s++) { B[s] = T['b' + s]; X[s] = T['x' + s]; Y[s] = T['y' + s]; } }
  tables();
  // White to move: the value comes from looking one move ahead, so it is kept (one entry per slot, the newest)
  const SLOTS = 1 << 17, keys = new Int32Array(SLOTS).fill(-1), vals = new Uint8Array(SLOTS), probe = new List();
  function winsW(K: number, k: number, R: number, r: number, p: number): number {
    const key = ((((((p - 24) & 31) * 64 + K) * 64 + k) * 64 + R) * 64 + r) | 0, at = (Math.imul(key, 0x9e3779b1) >>> 15) & (SLOTS - 1);
    if (keys[at] === key) return vals[at];
    movesW(probe, K, k, R, r, p);
    let w = 0;
    for (let i = 0; i < probe.n && !w; i++) w = valueW(probe, i, K, k, R, r, p);
    keys[at] = key; vals[at] = w;
    return w;
  }
  const slow = (t: 0 | 1, K: number, k: number, R: number, r: number, p: number, pc: number, to: number): number => {
    const P: RookPos = { K, k, R, r, p, t }, name = pc === 2 ? 'p' : pc === 1 ? (t ? 'r' : 'R') : t ? 'k' : 'K';
    return ref.after(rookMoves(P).find((m) => m.pc === name && m.to === to)!) ? 1 : 0;
  };
  /** does White win after this move of his? */
  function valueW(L: List, i: number, K: number, k: number, R: number, r: number, p: number): number {
    const pc = L.pc[i], to = L.to[i];
    if (L.pr[i] || R < 0) return slow(0, K, k, R, r, p, pc, to);
    if (pc === 0) K = to; else if (pc === 1) R = to; else p = to;
    if (L.x[i]) return bit(Y[p], (K * 64 + k) * 64 + R, 'y' + p);
    return bit(B[p], ((K * 64 + k) * 64 + R) * 64 + r, 'b' + p);
  }
  /** … and after this one of Black's? */
  function valueB(L: List, i: number, K: number, k: number, R: number, r: number, p: number): number {
    const pc = L.pc[i], to = L.to[i], x = L.x[i];
    if (x === 2) return slow(1, K, k, R, r, p, pc, to);
    if (pc === 0) k = to; else r = to;
    if (x === 1) return bit(X[p], (K * 64 + k) * 64 + r, 'x' + p);
    return winsW(K, k, R, r, p);
  }

  /** Fill in how likely a person is to play each move of the list (its `ok` already known). */
  function people(L: List, t: 0 | 1, K: number, k: number, R: number, r: number, p: number) {
    const { W, b, v, L: line } = nets[t];
    const o1 = (IN.K + K) * H, o2 = (IN.k + k) * H, o3 = (IN.R + R) * H, o4 = (IN.r + r) * H, o5 = (IN.p + p) * H;
    for (let h = 0; h < H; h++) base[h] = b[h] + W[o1 + h] + W[o2 + h] + W[o3 + h] + W[o4 + h] + W[o5 + h];
    let max = -1e9;
    for (let i = 0; i < L.n; i++) {
      const pc = L.pc[i], to = L.to[i], x = L.x[i], pr = L.pr[i];
      // the position after the move
      let K2 = K, k2 = k, R2 = R, r2 = r, p2 = p;
      if (t === 0) { if (pc === 0) K2 = to; else if (pc === 1) R2 = to; else p2 = to; if (x === 1) r2 = -1; }
      else { if (pc === 0) k2 = to; else r2 = to; if (x === 1) R2 = -1; else if (x === 2) p2 = -1; }
      let f = 0;
      if (L.ok[i]) f |= 1;
      if (!pr && (t === 0 ? pawnOn(p2, k2) || (R2 >= 0 && sees(R2, k2, K2, k2, R2, r2, p2)) : r2 >= 0 && sees(r2, K2, K2, k2, R2, r2, p2))) f |= 2;
      if (x === 1) f |= 4;
      if (x === 2) f |= 8;
      if (pr) f |= 16;
      const own = t === 0 ? K2 : k2, foe = t === 0 ? k2 : K2, mine = t === 0 ? R2 : r2, his = t === 0 ? r2 : R2;
      if (mine >= 0 && x !== 1 && FAR[own * 64 + mine] > 1 && (FAR[foe * 64 + mine] === 1 || (his >= 0 && sees(his, mine, K2, k2, R2, r2, p2)))) f |= 32;
      if (t === 0 && !pr && FAR[K2 * 64 + p2] > 1 && !(R2 >= 0 && sees(R2, p2, K2, k2, R2, r2, p2)) && (FAR[k2 * 64 + p2] === 1 || (r2 >= 0 && sees(r2, p2, K2, k2, R2, r2, p2)))) f |= 64;
      f |= pc === 0 ? 128 : pc === 1 ? 256 : 512;
      if (pc === 0) { const d = FAR[(t === 0 ? K : k) * 64 + p] - FAR[to * 64 + p]; if (d > 0) f |= 1024; else if (d < 0) f |= 2048; }
      if (pc === 1) {
        if ((to & 7) === (p & 7) && to < p) f |= 4096;
        if (!x && sees(to, p, K2, k2, R2, r2, p2)) f |= 8192;
        if (FAR[(t === 0 ? R : r) * 64 + to] === 1) f |= 16384;
      }
      const row = IN.move + (pc === 2 ? 128 : pc === 1 ? 64 : 0) + to, om = row * H;
      let s = line[row];
      for (let j = 0; j < 15; j++) if (f & (1 << j)) s += line[IN.flag + j];
      for (let h = 0; h < H; h++) {
        let a = base[h] + W[om + h];
        for (let g = f, j = 0; g; g >>= 1, j++) if (g & 1) a += W[(IN.flag + j) * H + h];
        if (a > 0) s += a * v[h];
      }
      L.p[i] = s;
      if (s > max) max = s;
    }
    let sum = 0;
    for (let i = 0; i < L.n; i++) sum += L.p[i] = Math.exp(L.p[i] - max);
    for (let i = 0; i < L.n; i++) L.p[i] /= sum;
  }

  // what a position is worth to Trayner, by depth (one entry per slot, the newest)
  const MEMO = 1 << 16, mKey = new Float64Array(MEMO).fill(-1), mVal = new Float32Array(MEMO);
  let until = Infinity, stopped = false, alive = ALIVE;

  /** The player is to move: how likely is he to let the result go within `d` of his moves? */
  function player(t: 0 | 1, win: number, K: number, k: number, R: number, r: number, p: number, d: number): number {
    const key = ((((((p * 64 + K) * 64 + k) * 64 + R) * 64 + r) * 8 + d) * 2 + t), at = (Math.imul(key % 4294967296, 0x9e3779b1) >>> 16) & (MEMO - 1);
    if (mKey[at] === key) return mVal[at];
    if ((++last.nodes & 63) === 0 && performance.now() > until) stopped = true;
    if (stopped) return 0;
    const L = lists[2 * d];
    if (t === 0) movesW(L, K, k, R, r, p); else movesB(L, K, k, R, r, p);
    if (!L.n) return 0;
    for (let i = 0; i < L.n; i++) {
      L.ok[i] = (t === 0 ? valueW(L, i, K, k, R, r, p) : valueB(L, i, K, k, R, r, p)) === win ? 1 : 0;
      if (L.ok[i] && (L.x[i] || L.pr[i])) { mKey[at] = key; mVal[at] = 0; return 0; }   // he takes it, and that is that
    }
    people(L, t, K, k, R, r, p);
    let slips = 0;
    for (let i = 0; i < L.n; i++) if (!L.ok[i]) slips += L.p[i];
    if (d === 1) slips += (1 - slips) * alive;
    if (d > 1) {
      let rest = 0, mass = 0;
      for (;;) {   // the likeliest first
        let c = -1;
        for (let i = 0; i < L.n; i++) if (L.ok[i] === 1 && (c < 0 || L.p[i] > L.p[c])) c = i;
        if (c < 0 || (L.p[c] < RARE && mass > 0)) break;
        L.ok[c] = 2;
        const w = L.p[c], pc = L.pc[c], to = L.to[c], x = L.x[c];
        mass += w;
        if (x || L.pr[c]) continue;
        rest += w * (t === 0 ? trayner(1, win, pc === 0 ? to : K, k, pc === 1 ? to : R, r, pc === 2 ? to : p, d - 1) : trayner(0, win, K, pc === 0 ? to : k, R, pc === 1 ? to : r, p, d - 1));
        if (stopped) return 0;
      }
      if (mass > 0) slips += (1 - slips) * LATER * (rest / mass);
    }
    mKey[at] = key; mVal[at] = slips;
    return slips;
  }
  /** Trayner is to move (`t`): the best he can hope for within `d` more moves of the player. */
  function trayner(t: 0 | 1, win: number, K: number, k: number, R: number, r: number, p: number, d: number): number {
    const L = lists[2 * d + 1];
    if (t === 0) movesW(L, K, k, R, r, p); else movesB(L, K, k, R, r, p);
    let any = 0;
    for (let i = 0; i < L.n; i++) any |= L.ok[i] = (t === 0 ? valueW(L, i, K, k, R, r, p) : valueB(L, i, K, k, R, r, p)) === win ? 1 : 0;
    let best = 0;
    const after = (i: number, d: number) => {
      const pc = L.pc[i], to = L.to[i];
      return t === 0 ? player(1, win, pc === 0 ? to : K, k, pc === 1 ? to : R, r, pc === 2 ? to : p, d) : player(0, win, K, pc === 0 ? to : k, R, pc === 1 ? to : r, p, d);
    };
    for (let i = 0; i < L.n; i++) {
      L.at[i] = (any && !L.ok[i]) || L.x[i] || L.pr[i] ? -1 : after(i, 1);
      if (stopped) return 0;
      if (L.at[i] > best) best = L.at[i];
    }
    if (d === 1) return best;
    best = 0;
    for (let n = 0; n < WIDTH; n++) {
      let c = -1;
      for (let i = 0; i < L.n; i++) if (L.at[i] >= 0 && (c < 0 || L.at[i] > L.at[c])) c = i;
      if (c < 0) break;
      L.at[c] = -1;
      const v = after(c, d);
      if (stopped) return 0;
      if (v > best) best = v;
    }
    return best;
  }

  /**
   * White to move in a won position: can he force a rook, a promotion or mate within `n` moves? Exact, whatever Black
   * does: what a strong player sees at once.
   */
  function soon(K: number, k: number, R: number, r: number, p: number, n: number): boolean {
    const L = quick[2 * n];
    movesW(L, K, k, R, r, p);
    for (let i = 0; i < L.n; i++) if ((L.x[i] || L.pr[i]) && valueW(L, i, K, k, R, r, p)) return true;
    if (n < 2) return false;
    if ((++last.nodes & 63) === 0 && performance.now() > until) stopped = true;
    for (let i = 0; i < L.n && !stopped; i++) {
      if (L.x[i] || L.pr[i] || !valueW(L, i, K, k, R, r, p)) continue;
      const pc = L.pc[i], to = L.to[i], K2 = pc === 0 ? to : K, R2 = pc === 1 ? to : R, p2 = pc === 2 ? to : p, M = quick[2 * n - 1];
      movesB(M, K2, k, R2, r, p2);
      let all = true;
      for (let j = 0; j < M.n && all; j++) if (!M.x[j]) all = soon(K2, M.pc[j] === 0 ? M.to[j] : k, R2, M.pc[j] === 1 ? M.to[j] : r, p2, n - 1);
      if (all) return !stopped;
    }
    return false;
  }

  /** Can the player end it at once: take a rook or the pawn, promote or mate, keeping the result? */
  const over = (P: RookPos, v: boolean) => rookMoves(P).some((m) => ((m.x || m.pr) && ref.after(m) === v) || (!m.pr && !m.x && inCheck(m.N) && !rookMoves(m.N).length));
  const gift = (P: RookPos, v: boolean) => rookMoves(P).some((m) => ((m.x === 'r' || m.x === 'R') && ref.after(m) === v) || (!m.pr && !m.x && inCheck(m.N) && !rookMoves(m.N).length));
  /** White, with a draw in hand: a check that wins his rook, or mates him? */
  const falls = (P: RookPos) => rookMoves(P).some((m) => inCheck(m.N) && rookMoves(m.N).every((w) => over(w.N, false)));

  function best(P: RookPos, seen: Record<string, number> = {}, ms = 400, depth = 5): RookMove | null {
    const t0 = performance.now(), v = ref.wins(P), all = rookMoves(P);
    let c = all.filter((m) => ref.after(m) === v);
    if (!c.length) c = all;
    last.depth = last.nodes = 0;
    const done = (m: RookMove | null) => { last.ms = performance.now() - t0; return m; };
    if (c.length < 2) return done(c[0] ?? null);
    // the player let it go and the game goes on (Desafío): now it is Trayner who has something to win, or to save
    if (v === (P.t === 0)) {
      const take = c.find((m) => m.x) ?? c.find((m) => m.pr);
      if (take) return done(take);
      if (P.t === 1 || P.r < 0 || P.R < 0 || P.p < 0) return done(ref.reply(P, seen));
      tables();
      stopped = false; until = t0 + ms;
      const wins = (N: RookPos, n: number) => rookMoves(N).every((b) => b.x || (ref.after(b) && soon(b.N.K, b.N.k, b.N.R, b.N.r, b.N.p, n)));
      for (let n = 1; n < SOON; n++) { const m = c.find((x) => wins(x.N, n)); if (m) return done(m); }
      return done(ref.reply(P, seen));
    }
    if (P.r < 0 || P.R < 0 || P.p < 0) return done(ref.reply(P, seen));
    // first of all, not to throw it away: 4, the game goes on; 3, a draw by repetition when he is the one pressing;
    // 2, a check wins his rook; 1, the pawn goes or promotes; 0, the rook goes, or mate
    const lost = P.t === 1, win = v ? 1 : 0, times = (m: RookMove) => seen[posKey(m.N)] ?? 0;
    const kind = c.map((m) => (m.pr ? 1 : gift(m.N, v) ? 0 : m.x || over(m.N, v) ? 1 : !lost && falls(m.N) ? 2 : !lost && times(m) >= 2 ? 3 : 4)), top = Math.max(...kind);
    c = c.filter((_, i) => kind[i] === top);
    if (c.length < 2) return done(c[0]);
    if (top < 2) return done(ref.reply(P, seen, undefined, c));
    tables();
    mKey.fill(-1);
    alive = ALIVE;
    // his own side: a draw by repetition is what he wants when he is lost, and what he avoids when he is the one pressing
    stopped = false; until = t0 + ENOUGH / 2;
    const haste = (N: RookPos) => { for (let n = 2; n <= SOON; n++) if (soon(N.K, N.k, N.R, N.r, N.p, n)) return HASTE * (SOON + 1 - n); return 0; };
    const extra = c.map((m) => { const n = times(m); return lost ? (n >= 2 ? 2 : 0.02 * n - haste(m.N)) : -0.12 * n; });
    let score = extra;
    for (let d = 1; d <= Math.min(depth, DEEP); d++) {
      stopped = false;
      until = t0 + (d <= LEAST ? Math.max(ms, ENOUGH) : ms);
      const now = c.map((m, i) => player(m.N.t, win, m.N.K, m.N.k, m.N.R, m.N.r, m.N.p, d) + extra[i]);
      if (stopped) break;
      score = now;
      last.depth = d;
      if (d >= LEAST && performance.now() - t0 > ms * 0.25) break;   // one more would take some seven times as long
    }
    let k = 0;
    for (let i = 1; i < c.length; i++) if (score[i] > score[k]) k = i;
    return done(c[k]);
  }

  /** the chance alone, without what a game still alive is worth */
  const chance = (P: RookPos, d: number) => {
    if (P.r < 0 || P.R < 0 || P.p < 0) return 0;
    tables();
    mKey.fill(-1);
    until = Infinity; stopped = false; alive = 0;
    return player(P.t, ref.wins(P) ? 1 : 0, P.K, P.k, P.R, P.r, P.p, d);
  };
  const slip = (P: RookPos) => chance(P, 1), risk = (P: RookPos) => chance(P, 3);
  return { best, slip, risk, soon: (P, n) => { tables(); stopped = false; until = Infinity; return soon(P.K, P.k, P.R, P.r, P.p, n); }, last };
}

/** After Trayner's move, is there nothing left that people get wrong? White wins something by force within two moves,
 *  or Black holds, and in both cases a slip is all but out of the question. */
export function isEasy(mind: Tenacity, P: RookPos, m: RookMove): boolean {
  const { N } = m;
  if (m.pr || N.r < 0 || N.R < 0 || N.p < 0) return false;
  return (N.t === 1 || mind.soon(N, 2)) && mind.risk(N) < 0.02;
}
