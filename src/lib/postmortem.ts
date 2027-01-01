/**
 * «Analizar con Trayner»: the post mortem of a game, on the device. Not the whole game: the one decision after the
 * line that teaches most, looked at the way players do it, each idea against each natural answer.
 *
 * - The rival's natural answers, and what most players would do against them, come from Maia at the rival's level;
 *   what each move is worth comes from Stockfish, as winning chances (points out of 100), not centipawns.
 * - A move serves (gives up less than 3 points), yields (3 to 9) or fails (10 or more).
 * - The table of my moves against those answers reads in three ways: a typical move (it serves against every answer
 *   but one at most), a trap (a natural move that fails) or a chance (a natural answer that is itself a mistake).
 * - What decides it: each piece that has moved goes back, as if it had not been played, and the table is asked again.
 *
 * What is above `PostMortem` is pure; the job feeds it with both engines, in the background, and can be put to sleep
 * and woken up. Method and numbers: claude/analisis-post-partida-exploracion.md.
 */
import { Chess, type Color, type PieceSymbol, type Square } from 'chess.js';
import type { GameRecord } from '../../shared/types';
import type { LineSearch } from './engine';
import { maiaElo, type PolicyMove } from './maia';
import { START_FEN } from './pgn';

/* ---------------- verdicts ---------------- */

export const SERVES = 3, FAILS = 10;
/** Winning chances, 0 to 100, from centipawns. */
export const win = (cp: number) => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * Math.max(-1500, Math.min(1500, cp)))) - 1);
export type Verdict = 'ok' | 'half' | 'no';
export const verdict = (loss: number): Verdict => (loss < SERVES ? 'ok' : loss < FAILS ? 'half' : 'no');
const RANK = { ok: 0, half: 1, no: 2 };
/** Verdicts from good to bad: a row of them is read at a glance. */
export const inOrder = <T extends Verdict>(a: T[]): T[] => [...a].sort((x, y) => RANK[x] - RANK[y]);

/* ---------------- the board, without one ---------------- */

const uciOf = (m: { from: string; to: string; promotion?: string }) => m.from + m.to + (m.promotion ?? '');
const move = (c: Chess, u: string) => c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
export const sanOf = (fen: string, u: string): string | null => { try { return move(new Chess(fen), u).san; } catch { return null; } };
export const after = (fen: string, u: string): string => { const c = new Chess(fen); move(c, u); return c.fen(); };
const legalIn = (fen: string) => new Set(new Chess(fen).moves({ verbose: true }).map(uciOf));
/** A line from a position, as far as it is legal: [uci, san]. */
export function sansOf(fen: string, pv: string[], max = 6): [string, string][] {
  const c = new Chess(fen), out: [string, string][] = [];
  for (const u of pv.slice(0, max)) { try { out.push([u, move(c, u).san]); } catch { break; } }
  return out;
}
/** «14.Ne4» or «14...Rb8»: a move with its number, as the app writes them. */
export const label = (fen: string, san: string) => { const f = fen.split(' '); return `${f[5]}${f[1] === 'w' ? '.' : '...'}${san}`; };
const turned = (fen: string, c: Color) => { const f = fen.split(' '); f[1] = c; f[3] = '-'; return f.join(' '); };

/* ---------------- the game: what was decided after the line ---------------- */

export type PmGame = Pick<GameRecord, 'sans' | 'clocks' | 'linePlies' | 'userColor' | 'botElo' | 'timeControl' | 'startFen'>;
/** An answer of the rival after the line, and what the player did about it. */
export interface Decision {
  /** the position before the answer, and the ones that led to it (the last 8, that one included) */
  prev: string; hist: string[];
  /** the moves of the game until then */
  played: string[];
  reply: string; mine: string;
  /** time spent on it, when the clocks tell */
  ms: number | null;
}
/** The position after that many half-moves of a game, as far as it can be compared (no clocks). */
export function positionAt(g: Pick<PmGame, 'sans' | 'startFen'>, ply: number): string {
  const c = new Chess(g.startFen ?? START_FEN);
  for (const san of g.sans.slice(0, ply)) { try { c.move(san); } catch { break; } }
  return c.fen().split(' ').slice(0, 4).join(' ');
}
/** How many decisions are looked at: further on, it is no longer about the line. */
export const DECISIONS = 6;

export function decisionsOf(g: PmGame, max = DECISIONS): Decision[] {
  const c = new Chess(g.startFen ?? START_FEN), fens = [c.fen()], ucis: string[] = [], out: Decision[] = [];
  const [base, inc] = g.timeControl.split('+').map((x) => Number(x) * 1000);
  for (let i = 0; i < g.sans.length && out.length < max; i++) {
    const turn = c.turn();
    try { ucis.push(uciOf(c.move(g.sans[i]))); } catch { break; }
    fens.push(c.fen());
    if (turn !== g.userColor || i - 1 < g.linePlies) continue;   // the rival's answer came from the line, not from them
    const spent = (i >= 2 ? g.clocks[i - 2] : base) + inc - g.clocks[i];
    out.push({ prev: fens[i - 1], hist: fens.slice(Math.max(0, i - 8), i), played: ucis.slice(0, i - 1), reply: ucis[i - 1], mine: ucis[i], ms: spent >= 0 && Number.isFinite(spent) ? spent : null });
  }
  return out;
}

/* ---------------- the table ---------------- */

/** A move against one answer: its score, the points it gives up and what follows it. */
export interface Cell { u: string; cp: number; l: number; pv: string[] }
/** One natural answer of the rival: how likely, the position after it, what people play there and what each move is worth. */
export interface Row { u: string; san: string; p: number; fen: string; top: number; pol: PolicyMove[]; ev: Map<string, Cell> }

const put = (r: Row, lines: { uci: string; cp: number; pv: string[] }[]) => {
  for (const x of lines) r.ev.set(x.uci, { u: x.uci, cp: x.cp, l: 0, pv: x.pv });
  r.top = Math.max(...[...r.ev.values()].map((x) => x.cp));
  for (const x of r.ev.values()) x.l = Math.max(0, win(r.top) - win(x.cp));
};
const polOf = (r: Row, u: string) => r.pol.find((x) => x.uci === u)?.p ?? 0;
export const lossOf = (r: Row, u: string) => r.ev.get(u)?.l;
/** The move to recommend: among the equally good (half a point), the most natural. */
export function bestOf(r: Row): Cell {
  const a = [...r.ev.values()].sort((x, y) => x.l - y.l);
  return a.filter((x) => x.l <= 0.5).sort((x, y) => polOf(r, y.u) - polOf(r, x.u))[0] ?? a[0];
}
/** What people give up here on average, among the moves with a score. */
function usual(r: Row): number | null {
  let s = 0, t = 0;
  for (const m of r.pol) { const l = lossOf(r, m.uci); if (l !== undefined) { s += m.p; t += m.p * l; } }
  return s ? t / s : null;
}
/** How often people of that level find a move that serves, over the whole table («2,8 de 5»). */
export function usualHits(rows: Row[]): number {
  return rows.reduce((a, r) => {
    let s = 0, t = 0;
    for (const m of r.pol) { const l = lossOf(r, m.uci); if (l !== undefined) { s += m.p; if (l < SERVES) t += m.p; } }
    return a + (s ? t / s : 0);
  }, 0);
}
/** A move that is a capture in most of the table has nothing to say where there is nothing to take. */
export function emptyHanded(rows: Row[], u: string): Set<number> {
  const takes = rows.map((r) => { const s = sanOf(r.fen, u); return s === null ? null : s.includes('x'); });
  return new Set(takes.filter(Boolean).length > rows.length / 2 ? takes.flatMap((t, i) => (t === false ? [i] : [])) : []);
}

/* ---------------- what it teaches ---------------- */

export type Kind = 'typical' | 'trap' | 'chance';
export interface Reading {
  kind: Kind;
  /** the move: the one that serves against almost all, the one that fails, or the one that punishes */
  u: string;
  /** the answer it is about (trap and chance) */
  at: number;
  /** what knowing it is worth, in points each time the position comes */
  v: number;
  /** points lost (trap) or won (chance); how often that level plays the move there */
  l: number; p: number;
}
/**
 * Worth a stop, in points each time. The quick look is only a sieve: its short searches make every lesson look smaller,
 * so it lets through what seems worth 0,8 (it sees 9 of 10 of those worth 1,5 to a long search). What passes is looked
 * at longer and has to be worth more (measured on 124 positions: claude/analisis-post-partida-exploracion.md).
 */
const MAYBE = 0.8, ENOUGH = 1.2;
/** Before saying there is nothing, up to three more decisions are looked at longer: whatever seemed worth this, generously. */
const HINT = 0.2;

/**
 * Everything the table teaches, the most valuable first. `own`: the player's real move, which counts as a trap even if
 * few would play it, because they did. `slack`: points forgiven to each verdict, to find what a closer look could prove.
 */
export function readings(rows: Row[], own?: { at: number; u: string }, slack = 0): Reading[] {
  const Q = rows.reduce((a, r) => a + r.p, 0) || 1, n = rows.length, out: Reading[] = [], serves = SERVES + slack, fails = 7 - slack;
  if (n >= 4) {
    const e = rows.map(usual);
    let best: (Reading & { mean: number }) | null = null;
    for (const u of new Set(rows.flatMap((r) => [...r.ev.keys()]))) {
      const ls = rows.map((r) => lossOf(r, u));
      if (ls.filter((l) => l !== undefined && l < serves).length < n - 1) continue;
      if (rows.reduce((a, r) => a + r.p * polOf(r, u), 0) / Q < 0.05) continue;   // no one would think of it
      const v = rows.reduce((a, r, i) => a + (ls[i] !== undefined && ls[i]! < serves && e[i] !== null ? r.p / Q * Math.max(0, e[i]! - ls[i]!) : 0), 0);
      const mean = ls.reduce<number>((a, l) => a + Math.min(30, l ?? 30), 0) / n;
      if (!best || v > best.v || (v === best.v && mean < best.mean)) best = { kind: 'typical', u, at: -1, v, l: 0, p: 0, mean };
    }
    if (best) out.push({ kind: 'typical', u: best.u, at: -1, v: best.v, l: 0, p: 0 });
  }
  const floor = Math.min(...rows.map((r) => win(r.top)));
  rows.forEach((r, at) => {
    for (const m of r.pol) {
      const l = lossOf(r, m.uci);
      if (l !== undefined && l >= fails && m.p >= 0.15) out.push({ kind: 'trap', u: m.uci, at, v: r.p / Q * m.p * l, l, p: m.p });
    }
    const gift = win(r.top) - floor;
    if (gift < 8 - slack || r.p < 0.05 || usualHits([r]) > 0.75) return;   // what almost everyone sees teaches nothing
    const b = bestOf(r);
    out.push({ kind: 'chance', u: b.u, at, v: r.p / Q * r.pol.reduce((a, m) => a + m.p * Math.min(gift, lossOf(r, m.uci) ?? gift), 0), l: gift, p: polOf(r, b.u) });
  });
  const mine = own && lossOf(rows[own.at], own.u);
  if (own && mine !== undefined && mine >= fails) {
    const r = rows[own.at], p = polOf(r, own.u), v = Math.max(r.p / Q, 0.25) * Math.max(p, 0.5) * mine;
    const had = out.find((x) => x.kind === 'trap' && x.at === own.at && x.u === own.u);
    if (had) had.v = Math.max(had.v, v); else out.push({ kind: 'trap', u: own.u, at: own.at, v, l: mine, p });
  }
  return out.sort((a, b) => b.v - a.v);
}

/* ---------------- what decides it: a piece goes back ---------------- */

interface Trail { type: PieceSymbol; color: Color; path: Square[]; castled: boolean; promoted: boolean }
/** Where each piece on the board has been, from the start of the game. */
export function trails(start: string, ucis: string[]): Trail[] {
  const c = new Chess(start), at = new Map<string, Trail>();
  for (const row of c.board()) for (const p of row) if (p) at.set(p.square, { type: p.type, color: p.color, path: [p.square], castled: false, promoted: false });
  const go = (from: string, to: string) => { const t = at.get(from)!; at.delete(from); at.set(to, t); t.path.push(to as Square); return t; };
  for (const u of ucis) {
    const m = move(c, u);
    if (m.captured) at.delete(m.flags.includes('e') ? m.to[0] + m.from[1] : m.to);
    const t = go(m.from, m.to);
    if (m.promotion) t.promoted = true;
    if (m.flags.includes('k')) go('h' + m.to[1], 'f' + m.to[1]).castled = true;
    if (m.flags.includes('q')) go('a' + m.to[1], 'd' + m.to[1]).castled = true;
  }
  return [...at.values()];
}

/** The position with one piece put back; null when it cannot stand. */
export function putBack(fen: string, from: Square, to: Square): string | null {
  const c = new Chess(fen), p = c.get(from);
  if (!p || p.type === 'k' || c.get(to)) return null;
  const rights = fen.split(' ')[2];
  c.remove(from); c.put(p, to);
  const has = (s: Square, type: PieceSymbol, color: Color) => { const q = c.get(s); return !!q && q.type === type && q.color === color; };
  const f = c.fen().split(' ');
  // castling stays only for who still has the king and that rook at home
  f[2] = [...rights].filter((x) => { const w = x === x.toUpperCase(), r = w ? '1' : '8', col: Color = w ? 'w' : 'b'; return /[kq]/i.test(x) && has(`e${r}` as Square, 'k', col) && has(`${x.toLowerCase() === 'k' ? 'h' : 'a'}${r}` as Square, 'r', col); }).join('') || '-';
  f[3] = '-';
  const back = f.join(' ');
  try {
    if (new Chess(turned(back, f[1] === 'w' ? 'b' : 'w')).inCheck() || new Chess(back).isGameOver()) return null;
    return back;
  } catch { return null; }
}

export interface Change { piece: PieceSymbol; color: Color; now: Square; was: Square; fen: string }
/** Every «as if it had not been played» of one piece: back to the square before, and to its first one. */
export function changesOf(start: string, ucis: string[]): Change[] {
  const c = new Chess(start);
  for (const u of ucis) move(c, u);
  const fen = c.fen(), out: Change[] = [];
  for (const t of trails(start, ucis)) {
    const now = t.path[t.path.length - 1];
    if (t.path.length < 2 || t.type === 'k' || t.promoted) continue;
    // a rook that castled cannot go back to its corner with the king gone: only what it moved afterwards
    const from = t.castled ? t.path.findIndex((s) => /^[fd][18]$/.test(s)) : 0;
    if (from === t.path.length - 1) continue;
    for (const was of new Set([t.path[t.path.length - 2], ...(t.castled ? [] : [t.path[0]])])) {
      const back = was === now ? null : putBack(fen, now, was);
      if (back) out.push({ piece: t.type, color: t.color, now, was, fen: back });
    }
  }
  return out;
}
/** Squares a piece attacks or guards. */
export function attacksOf(fen: string, s: Square): Set<Square> {
  const c = new Chess(fen), p = c.get(s), out = new Set<Square>();
  if (p) for (const f of 'abcdefgh') for (let r = 1; r <= 8; r++) { const q = `${f}${r}` as Square; if (q !== s && c.attackers(q, p.color).includes(s)) out.add(q); }
  return out;
}

/** A piece that went back, and what became of the finding. */
export interface Undone {
  piece: PieceSymbol; mine: boolean; now: Square; was: Square;
  /** it decides: without it, the finding is no longer true */
  flip: boolean;
  /** typical: against how many of how many it serves then, each verdict, and what would be typical instead */
  c?: number; n?: number; marks?: Verdict[]; alt?: { san: string; c: number } | null;
  /** trap and chance: what the move gives up then, and what would be played instead */
  l?: number; best?: string | null;
}

/* ---------------- the job ---------------- */

export interface Searcher { lines(fen: string, o: { nodes: number; multipv: number; moves?: string[] }): Promise<LineSearch>; newGame(): void; destroy(): void }
export interface Deps {
  /** a Stockfish of its own: sharing the bot's would leave this analysis in its memory, and it would play better */
  engine(): Searcher;
  /** Maia: what a player of `elo` (its own scale) would play, the game so far with the position last */
  policy(fens: string[], elo: number): Promise<PolicyMove[]>;
}

/**
 * Nodes: for each answer, a wide search of `k` moves, and `each` for every other move worth a score. `firm`: what the
 * player will be told rests on it, so a slow device shortens it less.
 */
interface Budget { wide: number; k: number; each: number; firm?: boolean }
interface Look { best: number; mine: number; firm?: boolean }
const SWEEP: Budget = { wide: 40_000, k: 5, each: 10_000 };
const CHECK: Budget = { wide: 150_000, k: 5, each: 35_000, firm: true };
const DEEP: Budget = { wide: 300_000, k: 6, each: 70_000, firm: true };
/** … and for a piece put back: the best move there, and the one in question; then again for those that decide */
const BACK: Look = { best: 40_000, mine: 20_000 }, SURE: Look = { best: 120_000, mine: 60_000, firm: true };
/** … a move tried by hand on the board */
const TRY: Look = { best: 250_000, mine: 120_000, firm: true };
/** … a verdict on the edge, and what would be typical with the piece back */
const EDGE: Look = { best: 400_000, mine: 200_000, firm: true }, ELSE: Budget = { wide: 80_000, k: 5, each: 20_000 };
/** Changes tried at most, the ones nearest to the matter first. */
const TRIES = 12;
/** What slower devices search, by their nodes per millisecond: in steps, so that the same game gives the same result. */
const pacing = (pace: number, firm = false) => { const x = !pace || pace >= 220 ? 1 : pace >= 140 ? 0.7 : pace >= 90 ? 0.5 : 0.35; return firm ? Math.sqrt(x) : x; };

/** The decision on the table. */
export interface Study {
  k: number;
  d: Decision;
  /** the natural answers, the likeliest first; `mine`: the one really played */
  rows: Row[]; mine: number;
  /** how many rows have their long search, and whether the whole table has */
  deep: boolean[]; done: boolean;
  /** what it teaches: undefined while it is not known, null when nothing worth a card */
  reading?: Reading | null;
  /** the pieces that may go back, those that decide first (undefined: still trying them) */
  undone?: Undone[];
  /** typical: the move that usually follows */
  next?: { u: string; san: string } | null;
  /** the square it is about, the deciding piece that looks at it, and where mine goes to dispute it */
  key?: { sq: Square; by: Square; hop: Square } | null;
  /** nothing left to find out about it */
  full?: boolean;
}

const STOP = Symbol('stop');

export class PostMortem {
  readonly decisions: Decision[];
  /** `looking`: for the stop; `ready`: there is one; `nothing`: no decision is worth it; `failed`: it can't run here */
  phase: 'looking' | 'ready' | 'nothing' | 'failed' = 'looking';
  study: Study | null = null;
  /** what the quick look saw in each decision */
  seen: (Row[] | null)[];
  /** whatever the screen wants to find again if it is closed and reopened */
  memo: unknown = null;
  /** how long the stop took, and the nodes per millisecond (for the checks) */
  stats = { foundMs: 0, pace: 0, searches: 0 };
  private elo: number;
  private start: string;
  private me: Color;
  private subs = new Set<() => void>();
  private sf: Searcher | null = null;
  private epoch = 0;
  private opened = false;
  private refuted = new Set<number>();
  private studies = new Map<number, Study>();
  private wanted = new Map<number, Set<string>>();
  private pols = new Map<string, Promise<PolicyMove[]>>();
  private asking: Promise<unknown> = Promise.resolve();

  constructor(g: PmGame, private deps: Deps) {
    this.decisions = decisionsOf(g);
    this.seen = this.decisions.map(() => null);
    this.elo = maiaElo(g.botElo);
    this.me = g.userColor;
    this.start = g.startFen ?? START_FEN;
    if (!this.decisions.length) this.phase = 'nothing';
  }

  subscribe(fn: () => void): () => void { this.subs.add(fn); return () => { this.subs.delete(fn); }; }
  private emit() { for (const fn of [...this.subs]) fn(); }

  /** Look for the stop, without going further until the screen opens. */
  warm() { if (!this.sf && this.phase === 'looking') this.work(); }
  /** The screen is open: everything about the stop, then what is left of the quick look. */
  open() { this.opened = true; if (this.phase !== 'failed') this.work(); }
  /** After a failure (the network behind Trayner did not load, say): on from what is known. */
  retry() { if (this.phase !== 'failed') return; this.sf?.destroy(); this.sf = null; this.phase = this.study ? 'ready' : 'looking'; this.emit(); this.open(); }
  /** Another decision, chosen by the player. */
  pick(k: number) { if (this.study?.k !== k) { this.study = this.studies.get(k) ?? null; this.phase = this.study ? 'ready' : 'looking'; this.chosen = k; } this.emit(); this.open(); }
  private chosen: number | null = null;
  /** Free the engine; what is known stays, and `open` carries on. */
  sleep() { this.epoch++; this.opened = false; this.sf?.destroy(); this.sf = null; }

  /** A move the player wants to know about, against every answer. */
  ask(u: string) {
    const s = this.study;
    if (!s) return;
    const w = this.wanted.get(s.k) ?? new Set<string>();
    w.add(u);
    this.wanted.set(s.k, w);
    this.fill(s).catch((e) => this.oops(e));
  }
  /** Any move from any position, tried by hand on the board: what it gives up, and how it goes on. Null: the screen has moved on. */
  async probe(fen: string, u: string): Promise<{ l: number; pv: string[] } | null> {
    const me = this.epoch, live = () => { if (me !== this.epoch) throw STOP; };
    try {
      const a = await this.go(fen, TRY.best, 2, undefined, TRY.firm);
      live();
      let m = a.find((x) => x.uci === u);
      if (!m) { m = (await this.go(fen, TRY.mine, 1, [u], TRY.firm))[0]; live(); }
      return m ? { l: Math.max(0, win(Math.max(m.cp, ...a.map((x) => x.cp))) - win(m.cp)), pv: m.pv } : null;
    } catch (e) { if (e !== STOP) console.error('[Traynsko] post mortem:', e); return null; }
  }
  /** Scored against the answer `i`, with its long search. */
  knows(i: number, u: string) { const s = this.study; return !!s && s.deep[i] && s.rows[i].ev.has(u); }

  /* ---- with the engines ---- */

  private async work() {
    const me = ++this.epoch;
    const live = () => { if (me !== this.epoch) throw STOP; };
    try {
      if (!this.study) await this.find(live);
      live();
      const s = this.study;
      if (this.opened && s) { await this.deepen(s, live); live(); await this.explain(s, live); }
      if (this.opened) for (let k = 0; k < this.decisions.length; k++) { await this.look(k, live); this.emit(); }
    } catch (e) { this.oops(e); }
  }
  private oops(e: unknown) {
    if (e === STOP) return;
    console.error('[Traynsko] post mortem:', e);
    this.phase = 'failed';
    this.emit();
  }

  private async go(fen: string, nodes: number, multipv: number, moves?: string[], firm?: boolean) {
    const sf = (this.sf ??= this.deps.engine());
    const r = await sf.lines(fen, { nodes: Math.max(3000, nodes * pacing(this.stats.pace, firm)), multipv, moves });
    // the first searches are slower while the engine warms up: they would pass for a slower device
    if (++this.stats.searches > 3 && r.ms > 40) this.stats.pace = this.stats.pace ? this.stats.pace * 0.8 + 0.2 * (r.nodes / r.ms) : r.nodes / r.ms;
    return r.lines;
  }
  /** What people of that level play, asked once. One question at a time: a slow device would give up on a long queue. */
  private policy(fens: string[]): Promise<PolicyMove[]> {
    const last = fens.slice(-8), key = last.join('|');
    let had = this.pols.get(key);
    if (!had) {
      const ask = () => this.deps.policy(last, this.elo);
      had = this.asking.then(ask);
      this.asking = had.catch(() => {});
      this.pols.set(key, had);
      had.catch(() => this.pols.delete(key));
    }
    return had;
  }

  /** The rival's natural answers; the one really played always counts. */
  private async natural(fens: string[], o: { must?: string; max?: number; min?: number; not?: string } = {}) {
    const { must, max = 5, min = 0.03, not } = o, prev = fens[fens.length - 1];
    const on = (u: string) => !new Chess(after(prev, u)).isGameOver();
    const all = (await this.policy(fens)).filter((m) => m.uci !== not);
    const l = all.filter((m) => m.p >= min).slice(0, max + 2).filter((m) => on(m.uci)).slice(0, max);
    if (must && !l.some((m) => m.uci === must)) { if (l.length >= max) l.pop(); l.push({ uci: must, p: all.find((m) => m.uci === must)?.p ?? 0 }); }
    return l;
  }

  /** The table for a position with the rival to move. */
  private async table(fens: string[], b: Budget, live: () => void, o: { must?: string; mine?: string; not?: string } = {}): Promise<Row[]> {
    const prev = fens[fens.length - 1], rows: Row[] = [];
    // both engines at once: Maia is asked about every answer while Stockfish goes through them
    const answers = (await this.natural(fens, o)).map((m) => { const fen = after(prev, m.uci), pol = this.policy([...fens, fen]); pol.catch(() => {}); return { m, fen, pol }; });
    live();
    for (const { m, fen, pol } of answers) {
      const r: Row = { u: m.uci, san: sanOf(prev, m.uci)!, p: m.p, fen, top: -Infinity, pol: [], ev: new Map() };
      await this.score(r, b, live, m.uci === o.must && o.mine ? [o.mine] : [], pol);
      rows.push(r);
    }
    await this.cross(rows, b, live);
    return rows;
  }
  /** One answer: a wide search, and then what people would play (and `also`) if it was not among the best. */
  private async score(r: Row, b: Budget, live: () => void, also: Iterable<string> = [], pol?: Promise<PolicyMove[]>) {
    const wide = await this.go(r.fen, b.wide, b.k, undefined, b.firm);
    if (pol) r.pol = await pol;
    live();
    r.ev = new Map();
    put(r, wide);
    const legal = legalIn(r.fen);
    const miss = [...new Set([...r.pol.filter((m) => m.p >= 0.05).slice(0, 6).map((m) => m.uci), ...also])].filter((u) => legal.has(u) && !r.ev.has(u));
    if (miss.length) { const x = await this.go(r.fen, b.each * miss.length, miss.length, miss, b.firm); live(); put(r, x); }
  }
  /** What is good or natural against two answers at least gets its score against all of them. */
  private async cross(rows: Row[], b: Budget, live: () => void) {
    const seen = new Map<string, number>();
    for (const r of rows) for (const x of r.ev.values()) if (x.l < SERVES || polOf(r, x.u) >= 0.08) seen.set(x.u, (seen.get(x.u) ?? 0) + 1);
    const want = [...seen].filter(([, n]) => n >= Math.min(2, rows.length)).map(([u]) => u);
    for (const r of rows) {
      const legal = legalIn(r.fen), miss = want.filter((u) => legal.has(u) && !r.ev.has(u));
      if (miss.length) { const x = await this.go(r.fen, b.each * miss.length, miss.length, miss, b.firm); live(); put(r, x); }
    }
  }

  /** The quick look at one decision. */
  private async look(k: number, live: () => void) {
    if (this.seen[k]) return;
    const d = this.decisions[k];
    const rows = await this.table(d.hist, SWEEP, live, { must: d.reply, mine: d.mine });
    live();
    this.seen[k] = rows;
  }
  private read(k: number, rows: Row[], slack = 0) { const d = this.decisions[k]; return readings(rows, { at: rows.findIndex((r) => r.u === d.reply), u: d.mine }, slack); }

  /**
   * The stop: of all the decisions, the one worth most times how likely it is to be there again. The later ones are
   * skipped when they could no longer win; the one chosen is looked at again, longer, before it is shown.
   */
  private async find(live: () => void) {
    const t0 = performance.now();
    const settle = async (k: number) => { const d = this.decisions[k]; const rows = await this.table(d.hist, CHECK, live, { must: d.reply, mine: d.mine }); live(); this.seen[k] = rows; return rows; };
    const set = (k: number, rows: Row[]) => {
      rows.sort((a, b) => b.p - a.p);
      const d = this.decisions[k];
      this.study = { k, d, rows, mine: rows.findIndex((r) => r.u === d.reply), deep: rows.map(() => false), done: false };
      this.studies.set(k, this.study);
      this.phase = 'ready';
      this.stats.foundMs = Math.round(performance.now() - t0);
      this.emit();
    };
    if (this.chosen !== null) { const k = this.chosen; set(k, await settle(k)); return; }
    for (const d of this.decisions) this.policy(d.hist).catch(() => {});
    while (this.refuted.size < 4) {
      let reach = 1, best: { k: number; w: number } | null = null;
      for (let k = 0; k < this.decisions.length; k++) {
        if (best && best.w > 12 * reach) break;
        await this.look(k, live);
        this.emit();
        const rows = this.seen[k]!, v = this.refuted.has(k) ? 0 : this.read(k, rows, 1)[0]?.v ?? 0;
        if (v >= MAYBE && v * reach > (best?.w ?? 0)) best = { k, w: v * reach };
        const Q = rows.reduce((a, r) => a + r.p, 0) || 1;
        reach *= (rows.find((r) => r.u === this.decisions[k].reply)?.p || 0.02) / Q;
      }
      if (!best) break;
      const rows = await settle(best.k);
      if ((this.read(best.k, rows)[0]?.v ?? 0) >= ENOUGH) { set(best.k, rows); return; }
      this.refuted.add(best.k);
    }
    const left = this.seen.map((rows, k) => ({ k, v: rows && !this.refuted.has(k) ? this.read(k, rows, 2)[0]?.v ?? 0 : 0 }));
    for (const { k } of left.filter((x) => x.v >= HINT).sort((a, b) => b.v - a.v).slice(0, 3)) {
      const rows = await settle(k);
      if ((this.read(k, rows)[0]?.v ?? 0) >= ENOUGH) { set(k, rows); return; }
      this.refuted.add(k);
    }
    this.phase = 'nothing';
    this.emit();
  }

  /** The long search of the table, the answer really played first: it is the first the player sees. */
  private async deepen(s: Study, live: () => void) {
    if (!s.done) {
      for (const i of [s.mine, ...s.rows.keys()]) {
        if (s.deep[i]) continue;
        await this.score(s.rows[i], DEEP, live, [s.d.mine, ...(this.wanted.get(s.k) ?? [])]);
        s.deep[i] = true;
        await this.owed(s, i, live);   // asked while that search was running
        this.emit();
      }
      await this.cross(s.rows, DEEP, live);
      s.done = true;
    }
    if (s.reading !== undefined) return;
    // what it says hangs on a few verdicts: those on the edge get another look, whichever side they fell on
    const own = { at: s.mine, u: s.d.mine }, sure = new Set<Cell>();
    for (let turn = 0; turn < 3; turn++) {
      const r = readings(s.rows, own, 1.5)[0];
      if (!r || r.v < ENOUGH) break;
      const edge = r.kind === 'typical' ? SERVES : 7, doubt = (r.at < 0 ? s.rows : [s.rows[r.at]]).filter((row) => { const c = row.ev.get(r.u); return c && !sure.has(c) && Math.abs(c.l - edge) <= 2; });
      if (!doubt.length) break;
      for (const row of doubt) { await this.again(row, r.u, live); sure.add(row.ev.get(r.u)!); }
    }
    const r = this.read(s.k, s.rows)[0];
    s.reading = r && r.v >= ENOUGH ? r : null;
    this.emit();
  }
  /** One verdict again, longer: the best move and this one. */
  private async again(row: Row, u: string, live: () => void) {
    const top = await this.go(row.fen, EDGE.best, 2, undefined, EDGE.firm);
    live();
    put(row, top);
    if (top.some((x) => x.uci === u)) return;
    const x = await this.go(row.fen, EDGE.mine, 1, [u], EDGE.firm);
    live();
    put(row, x);
  }
  /** The moves the player asked about, where they still have no score. */
  private async fill(s: Study) {
    const me = this.epoch, live = () => { if (me !== this.epoch) throw STOP; };
    for (const i of [s.mine, ...s.rows.keys()]) if (s.deep[i] && (await this.owed(s, i, live))) this.emit();   // the long search of the others will include them
  }
  private async owed(s: Study, i: number, live: () => void): Promise<boolean> {
    const r = s.rows[i], legal = legalIn(r.fen), miss = [...(this.wanted.get(s.k) ?? [])].filter((u) => legal.has(u) && !r.ev.has(u));
    if (!miss.length) return false;
    const x = await this.go(r.fen, DEEP.each * miss.length, miss.length, miss, DEEP.firm);
    live();
    put(r, x);
    return true;
  }

  /** What decides it; then, while the player looks for it, what follows and the square it is about. */
  private async explain(s: Study, live: () => void) {
    const r = s.reading;
    if (!r || s.full) return;
    if (!s.undone) {
      s.undone = r.kind === 'typical' ? await this.undoTypical(s, r, live) : await this.undoShot(s, r, live);
      this.emit();
    }
    if (r.kind === 'typical') {
      if (s.next === undefined) { s.next = await this.follow(s, r, live); s.key = this.keyOf(s, r, s.undone); }
      for (const x of s.undone.filter((y) => y.flip).slice(0, 3)) if (x.alt === undefined) { x.alt = await this.instead(s, r, x, live); this.emit(); }
    }
    s.full = true;
    this.emit();
  }

  /** What one move gives up in a position, with a short search for the best one. `not`: a move that does not count. */
  private async lossIn(fen: string, u: string, b: Look, live: () => void, not?: string) {
    const a = (await this.go(fen, b.best, not ? 4 : 3, undefined, b.firm)).filter((x) => x.uci !== not);
    live();
    let m = a.find((x) => x.uci === u);
    if (!m) { m = (await this.go(fen, b.mine, 1, [u], b.firm))[0]; live(); }
    const top = Math.max(...a.map((x) => x.cp), m?.cp ?? -Infinity), best = a.reduce((x, y) => (y.cp > x.cp ? y : x), a[0] ?? m!);
    return { l: m ? Math.max(0, win(top) - win(m.cp)) : 30, top, best: best.uci };
  }

  /** With a piece back, a typical capture only counts where there is something to take. */
  private fits(s: Study, M: string) {
    const takes = (fen: string) => (sanOf(fen, M) ?? '').includes('x'), capture = s.rows.filter((x) => takes(x.fen)).length > s.rows.length / 2;
    return (fen: string) => !capture || takes(fen);
  }

  private async undoTypical(s: Study, r: Reading, live: () => void): Promise<Undone[]> {
    const M = r.u, fits = this.fits(s, M), base = s.rows.filter((x) => fits(x.fen)), mass = (a: { p: number }[]) => a.reduce((t, x) => t + x.p, 0) || 1;
    const mean0 = base.reduce((a, x) => a + x.p / mass(base) * Math.min(30, lossOf(x, M) ?? 30), 0), top0 = s.rows.reduce((a, x) => a + x.p / mass(s.rows) * x.top, 0);
    const trial = async (x: Change, b: Look) => {
      const rows: { p: number; l: number; top: number }[] = [];
      for (const m of await this.natural([x.fen], { not: x.was + x.now })) {   // playing it now is not an answer
        live();
        const fen = after(x.fen, m.uci);
        if (!fits(fen)) continue;
        const v = legalIn(fen).has(M) ? await this.lossIn(fen, M, b, live) : { l: 30, top: (await this.go(fen, b.mine, 1, undefined, b.firm))[0]?.cp ?? 0 };
        rows.push({ p: m.p, l: v.l, top: v.top });
      }
      if (rows.length < 3) return null;
      const w = mass(rows), c = rows.filter((y) => y.l < SERVES).length;
      const d = rows.reduce((a, y) => a + y.p / w * Math.min(30, y.l), 0) - mean0, shift = rows.reduce((a, y) => a + y.p / w * y.top, 0) - top0;
      return { c, n: rows.length, d, shift, marks: inOrder(rows.map((y) => verdict(y.l))), flip: c <= rows.length / 2 && d >= 2 && Math.abs(shift) <= 150 };
    };
    // first what looks at the squares of the move, then what moved last
    const near = (x: Change) => { const a = attacksOf(s.d.prev, x.now); return Number(a.has(M.slice(2, 4) as Square)) + Number(a.has(M.slice(0, 2) as Square)) + s.d.played.map((u) => u.slice(2, 4)).lastIndexOf(x.now) / 1000; };
    const all = changesOf(this.start, s.d.played).filter((x) => x.color !== this.me).map((x) => ({ x, v: near(x) })).sort((a, b) => b.v - a.v).slice(0, TRIES);
    const one = new Map<string, { d: number; y: Undone }>();
    for (const { x } of all) {
      const had = one.get(x.now);
      if (had?.y.flip) continue;
      live();
      let t = await trial(x, BACK);
      if (t?.flip) t = await trial(x, SURE);   // one that decides is asked twice
      if (!t || Math.abs(t.shift) > 150) continue;   // without it the game is another: nothing to learn from that
      if (!had || t.flip || t.d > had.d) one.set(x.now, { d: t.d, y: { piece: x.piece, mine: false, now: x.now, was: x.was, flip: t.flip, c: t.c, n: t.n, marks: t.marks } });
    }
    return [...one.values()].sort((a, b) => Number(b.y.flip) - Number(a.y.flip) || b.d - a.d).map((z) => z.y);
  }
  /** What would be typical with that piece back. */
  private async instead(s: Study, r: Reading, x: Undone, live: () => void): Promise<Undone['alt']> {
    const fen = putBack(s.d.prev, x.now, x.was), fits = this.fits(s, r.u);
    if (!fen) return null;
    const rows = (await this.table([fen], ELSE, live, { not: x.was + x.now })).filter((z) => fits(z.fen)), n = rows.length;
    const alt = [...new Set(rows.flatMap((z) => [...z.ev.keys()]))].filter((u) => u !== r.u)
      .map((u) => ({ u, c: rows.filter((z) => (lossOf(z, u) ?? 99) < SERVES).length, nat: rows.reduce((a, z) => a + z.p * polOf(z, u), 0) }))
      .filter((z) => z.c >= Math.max(3, n - 1)).sort((a, b) => b.c - a.c || b.nat - a.nat)[0];
    return alt && n === x.n ? { san: rows.map((z) => sanOf(z.fen, alt.u)).find(Boolean)!, c: alt.c } : null;
  }

  private async undoShot(s: Study, r: Reading, live: () => void): Promise<Undone[]> {
    const row = s.rows[r.at], M = r.u, trap = r.kind === 'trap', one = new Map<string, Undone>();
    for (const x of changesOf(this.start, [...s.d.played, row.u])) {
      if (x.now === row.u.slice(2, 4) || x.now === M.slice(0, 2) || one.get(x.now)?.flip || !legalIn(x.fen).has(M)) continue;
      live();
      const mine = x.color === this.me, not = mine ? x.was + x.now : undefined;   // playing it now is not an answer
      const ask = async (b: Look) => { const v = await this.lossIn(x.fen, M, b, live, not); return { ...v, shift: v.top - row.top, flip: (trap ? v.l < SERVES : v.l >= 5) && Math.abs(v.top) < 400 && Math.abs(v.top - row.top) <= 250 }; };
      let t = await ask(BACK);
      if (t.flip) t = await ask(SURE);
      if (!t.flip && Math.abs(t.shift) > 250) continue;
      const y: Undone = { piece: x.piece, mine, now: x.now, was: x.was, flip: t.flip, l: t.l, best: t.best === M ? null : sanOf(x.fen, t.best) };
      const had = one.get(x.now);
      if (!had || (y.flip && !had.flip) || (y.flip === had.flip && (trap ? y.l! < had.l! : y.l! > had.l!))) one.set(x.now, y);
    }
    return [...one.values()].sort((a, b) => Number(b.flip) - Number(a.flip) || (trap ? a.l! - b.l! : b.l! - a.l!));
  }

  /** What usually follows the typical move: the one the engine's lines repeat, if it also serves against natural play. */
  private async follow(s: Study, r: Reading, live: () => void): Promise<{ u: string; san: string } | null> {
    const served = s.rows.filter((x) => (lossOf(x, r.u) ?? 99) < SERVES), count = new Map<string, { c: number; san: string }>();
    for (const x of served) {
      const line = sansOf(x.fen, x.ev.get(r.u)!.pv, 7), had = new Set<string>();
      line.forEach(([u, san], i) => { if (i < 2 || i % 2 || had.has(u)) return; had.add(u); const o = count.get(u) ?? { c: 0, san }; o.c++; count.set(u, o); });
    }
    const top = [...count].sort((a, b) => b[1].c - a[1].c)[0];
    if (!top || top[1].c < Math.max(3, served.length * 0.6)) return null;
    let n = 0, c = 0;
    for (const x of served) {
      const fen = after(x.fen, r.u);
      for (const m of await this.natural([...s.d.hist.slice(-6), x.fen, fen], { max: 2, min: 0.08 })) {
        live();
        const f = after(fen, m.uci);
        n++;
        if (legalIn(f).has(top[0]) && (await this.lossIn(f, top[0], BACK, live)).l < SERVES) c++;
      }
    }
    return n >= 3 && c >= n / 2 ? { u: top[0], san: top[1].san } : null;
  }

  /** A square where a deciding piece naturally wants to go, and that mine will watch. */
  private keyOf(s: Study, r: Reading, undone: Undone[]): Study['key'] {
    const dest = r.u.slice(2, 4) as Square, hop = s.next?.u.startsWith(dest) ? (s.next.u.slice(2, 4) as Square) : dest;
    const ok = s.rows.find((x) => (lossOf(x, r.u) ?? 99) < SERVES);
    if (!ok) return null;
    const c = new Chess(turned(after(ok.fen, r.u), this.me));
    if (hop !== dest) { const p = c.get(dest); if (!p) return null; c.remove(dest); c.remove(hop); c.put(p, hop); }
    const mine = attacksOf(c.fen(), hop), votes = new Map<Square, Square[]>();
    for (const x of undone) if (x.flip) for (const q of attacksOf(s.d.prev, x.now)) if (mine.has(q)) votes.set(q, [...(votes.get(q) ?? []), x.now]);
    for (const [sq, by] of [...votes].sort((a, b) => b[1].length - a[1].length)) {
      const from = by.find((b) => s.rows.some((x) => x.u.slice(0, 4) === b + sq));
      if (from) return { sq, by: from, hop };
    }
    return null;
  }
}
