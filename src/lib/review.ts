/**
 * «Analizar con Trayner»: the review of a game, on the device. Every move after the line gets its score and, when it
 * earns one, its sign, as annotators write them; and the player learns what the moves they considered were worth.
 *
 * - The judge is Stockfish, to a depth where a fifth of a pawn can be told apart (`TRUTH`). Nothing is said before.
 * - A fault is measured against the best move, and both are searched side by side when it is in doubt.
 * - How many people would find a move comes from Maia, at the rival's level: only to tell what was not evident.
 * - What a piece does after the best move against most of the natural answers is the plan: if there is none, nothing is said.
 * - What has been worked out once is a fact (lib/facts.ts): every search looks there first.
 *
 * What is above `Review` is pure. The review can follow a game while it is played (on the player's time), be put to
 * sleep and woken up. What the player sees of it is in the README.
 */
import { Chess, type Color, type PieceSymbol, type Square } from 'chess.js';
import { cyrb53 } from '../../shared/atlas';
import { isFault, SLIGHT, type SavedReview, type Sign } from '../../shared/review';
import type { GameRecord } from '../../shared/types';
import type { Deep, PvLine } from './engine';
import { CLOSE, Facts, factOf, pairOf, placeOf, WIDE, type Fact } from './facts';
import { maiaElo, type PolicyMove } from './maia';
import { START_FEN } from './pgn';
import { Pool, type Ask, type Asked, type Searcher } from './pool';

/* ---------------- the board, without one ---------------- */

const uciOf = (m: { from: string; to: string; promotion?: string }) => m.from + m.to + (m.promotion ?? '');
const move = (c: Chess, u: string) => c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
export const sanOf = (fen: string, u: string): string | null => { try { return move(new Chess(fen), u).san; } catch { return null; } };
export const after = (fen: string, u: string): string => { const c = new Chess(fen); move(c, u); return c.fen(); };
/** A line from a position, as far as it is legal: [uci, san]. */
export function sansOf(fen: string, pv: string[], max = 6): [string, string][] {
  const c = new Chess(fen), out: [string, string][] = [];
  for (const u of pv.slice(0, max)) { try { out.push([u, move(c, u).san]); } catch { break; } }
  return out;
}
/** «14.Ne4» or «14...Rb8»: a move with its number, as the app writes them. */
export const label = (fen: string, san: string) => { const f = fen.split(' '); return `${f[5]}${f[1] === 'w' ? '.' : '...'}${san}`; };
/** The position after that many half-moves of a game, as far as it can be compared (no clocks). */
export function positionAt(g: Pick<ReviewGame, 'sans' | 'startFen'>, ply: number): string {
  const c = new Chess(g.startFen ?? START_FEN);
  for (const san of g.sans.slice(0, ply)) { try { c.move(san); } catch { break; } }
  return c.fen().split(' ').slice(0, 4).join(' ');
}

/* ---------------- faults ---------------- */

/** A score for the side that moves: centipawns, and the result Stockfish expects with best play (wins, draws, losses). */
export interface Score { cp: number; wdl: [number, number, number] }
export type Fault = '?!' | '?' | '??';
/** Centipawns: up to `SLIGHT` a move is good; up to here, dubious. */
export const BAD = 60;
/** … and up to here it is as good as the best. */
export const SAME = 5;
/** … and a move that seems to give up more than `CLOSE` and less than this is searched side by side with the best one. */
const CLEAR = 100;
/** From here on, one side is winning. */
const WON = 150;
/** What the result is worth to who moves, 0 to 1. */
const worth = (s: Score) => s.wdl[0] + s.wdl[1] / 2;

/**
 * What a move did wrong, against the best one. Dubious: it gives up more than a fifth of a pawn. Bad: more than three
 * fifths. Losing: it changes the result (a game that was not lost, or a win that is gone). Where one side is already
 * winning, a few tenths mean nothing unless they give something back (a pawn and a half does, whatever the score), and
 * where the game is decided nothing is said.
 */
export function faultOf(best: Score, played: Score): Fault | null {
  const loss = best.cp - played.cp, drop = worth(best) - worth(played);
  if (loss <= SLIGHT || best.cp <= -400 || played.cp >= 400) return null;
  if (loss > BAD && drop >= 0.35) return '??';
  if (loss > BAD && (drop >= 0.03 || loss >= 300)) return '?';
  return loss >= 150 || drop >= (best.cp <= -WON || played.cp >= WON ? 0.03 : 0.01) ? '?!' : null;
}

/* ---------------- sacrifices ---------------- */

const VALUE: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
/** What the side to move wins by taking on a square, each side with its cheapest piece and only while it pays. */
function takes(c: Chess, sq: Square): number {
  const m = c.moves({ verbose: true }).filter((x) => x.to === sq && x.captured).sort((a, b) => VALUE[a.piece] - VALUE[b.piece])[0];
  if (!m) return 0;
  c.move(m);
  const back = takes(c, sq);
  c.undo();
  return Math.max(0, VALUE[m.captured!] + (m.promotion ? VALUE[m.promotion] - 1 : 0) - back);
}
/** The material a move leaves to be taken, beyond what it takes itself: two points or more is a sacrifice. */
export function offered(fen: string, u: string): number {
  const c = new Chess(fen), m = move(c, u);
  const most = c.board().flat().reduce((a, p) => (p && p.color === m.color && p.type !== 'k' ? Math.max(a, takes(c, p.square)) : a), 0);
  return most - (m.captured ? VALUE[m.captured] : 0);
}

/* ---------------- the plan: what repeats, whatever they answer ---------------- */

/** A piece of mine that goes the same way whatever they answer: the squares it goes through, and against how many of how many. */
export interface Route { piece: PieceSymbol; path: Square[]; c: number; n: number }

/** The quiet trips of my pieces in a line: from where each one was to every square it reaches. */
function trips(fen: string, pv: string[], plies: number): Map<string, { piece: PieceSymbol; path: Square[] }> {
  const me = fen.split(' ')[1] as Color, c = new Chess(fen), at = new Map<Square, Square[]>(), out = new Map<string, { piece: PieceSymbol; path: Square[] }>();
  for (const u of pv.slice(0, plies)) {
    let m;
    try { m = move(c, u); } catch { break; }
    if (m.color !== me) { at.delete(m.to); continue; }
    const path = [...(at.get(m.from) ?? [m.from]), m.to];
    at.delete(m.from);
    at.set(m.to, path);
    if (!m.captured && !(m.piece === 'k' && /[kq]/.test(m.flags))) out.set(path[0] + m.to, { piece: m.piece, path });
  }
  return out;
}

/**
 * Where my pieces go after the best move. For each of the rival's answers, the lines of the engine's last depths, which
 * all begin with that move and that answer. A route is clear when the same piece reaches the same square, without
 * taking anything, in four of every five depths (one line alone proves little) and against three of every four
 * answers; a pawn, against all of them. Two at most: the longest first, and pieces before pawns. Never the best move
 * itself, which is already on the board.
 */
export function routesOf(fen: string, answers: string[][][], plies = 13): Route[] {
  const n = answers.length, seen = new Map<string, { piece: PieceSymbol; paths: string[]; c: number }>();
  if (n < 3) return [];
  for (const lines of answers) {
    const here = new Map<string, { piece: PieceSymbol; paths: string[] }>();
    for (const pv of lines) for (const [k, t] of trips(fen, pv, plies)) here.set(k, { piece: t.piece, paths: [...(here.get(k)?.paths ?? []), t.path.join(' ')] });
    for (const [k, t] of here) {
      if (t.paths.length < lines.length * 0.8) continue;
      const s = seen.get(k) ?? { piece: t.piece, paths: [], c: 0 };
      seen.set(k, { ...s, paths: [...s.paths, ...t.paths], c: s.c + 1 });
    }
  }
  const best = answers[0][0][0].slice(0, 4), out: Route[] = [];
  for (const [k, s] of seen) {
    const count = new Map<string, number>();
    for (const p of s.paths) count.set(p, (count.get(p) ?? 0) + 1);
    const path = [...count].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0][0].split(' ') as Square[];
    if (s.c >= Math.max(3, s.piece === 'p' ? n : Math.ceil(n * 0.75)) && k !== best) out.push({ piece: s.piece, path, c: s.c, n });
  }
  out.sort((a, b) => b.path.length - a.path.length || Number(a.piece === 'p') - Number(b.piece === 'p') || b.c - a.c);
  const from = new Set<string>();
  return out.filter((r) => !from.has(r.path[0]) && from.add(r.path[0])).slice(0, 2);
}

/* ---------------- the game ---------------- */

export type ReviewGame = Pick<GameRecord, 'sans' | 'clocks' | 'linePlies' | 'userColor' | 'botElo' | 'timeControl' | 'startFen'>;
/** A game, however it is opened: its moves and its clocks (in whole seconds: the log keeps them rounded). */
export const gameKey = (g: Pick<ReviewGame, 'sans' | 'clocks'>): string => cyrb53([...g.sans, ...g.clocks.map((c) => Math.floor(Math.max(0, Math.round(c)) / 1000))].join(' '), 7);

/** A move of the game after the line, and what is known about it. */
export interface Ply {
  /** its place among the game's half-moves */
  i: number;
  fen: string; u: string; san: string; mover: Color; mine: boolean;
  /** time spent on it, when the clocks tell */
  ms: number | null;
  /** once it is settled: its score and the best move's, from White's side; what it gives up; and its sign ('': none) */
  ev?: number; loss?: number; sign?: Sign | '';
  /** what Stockfish expects from it on */
  pv?: string[];
  best?: { u: string; san: string; ev: number; pv: string[] };
  /** the depth of the verdict, and whether another device would have gone deeper */
  d?: number; light?: boolean;
}
/** A move the player says they considered. `sign` is there when its search is over, and `loss`: how far it is from the best. */
export interface Said { u: string; san: string; ev: number | null; d: number; pv: string[]; sign?: Sign | ''; loss?: number }
/** Where to ask what else they looked at. */
export interface Moment { i: number; why: 'think' | 'first' | 'worst' }

export interface Deps {
  /** engines of its own: sharing the bot's would leave this analysis in its memory, and it would play better */
  engine(): Searcher;
  /** how many of them at once */
  engines: number;
  /** a device to go easy on (a phone, or a slow one): see `LIGHT` */
  light?: boolean;
  /** less than `TRUTH`, for the automated checks only */
  depth?: number;
  /** what the engine knows already, on this device */
  facts?: Facts;
  /** Maia: what a player of `elo` (its own scale) would play, the game so far with the position last */
  policy(fens: string[], elo: number): Promise<PolicyMove[]>;
}

/**
 * The depth of every verdict, and the most nodes it may take. Measured on 72 moves of simulated games against the full
 * Stockfish with 8 million nodes a move: at 24 the sign is the same in 62 (at 18, in 56), it is never more than a step
 * away, and no serious fault is missed. What is left is around the fifth of a pawn, where the full one, with half the
 * nodes, does not agree with itself in 8 either.
 */
export const TRUTH = { depth: 24, nodes: 10_000_000 };
/**
 * On a device to go easy on, how deep every position of the game is looked at; what is in doubt still goes to `TRUTH`.
 * Measured on the 541 moves of eight simulated games: for 44% of the nodes, the sign is the same as with everything at
 * `TRUTH` in 494, and in the other 47 the full Stockfish sides with that one in 23 and with this one in 19. Four of the
 * 51 serious faults are left without a sign.
 * A device where a whole game would take longer than `PATIENCE` (seconds) is one of them: a position takes some
 * `EACH` nodes, with what it gives to confirm.
 */
export const LIGHT = 18;
const PATIENCE = 300, EACH = 3_500_000;
/** What goes first: what the player waits for, what settles a fault of theirs, and then the game in order, which is how the first one is found. */
const PRIO = { said: 0, look: 1, plan: 20, close: 30, game: 100, rival: 1100, extra: 2000, held: 9000 };

interface Eval extends Score { u: string; pv: string[]; d: number; /** it would have gone deeper on another device */ light?: boolean }
/** A game that is decided by far needs no more depth: nothing is said there, and the time goes where it matters. */
const decided = (d: Deep) => d.depth >= 16 && d.lines.length > 0 && Math.abs(d.lines[0].cp) >= 700;
/** … and neither does the choice between two moves that win, or that lose. */
const bothDecided = (d: Deep) => d.depth >= 16 && d.lines.length === 2 && (d.lines[1].cp >= 600 || d.lines[0].cp <= -700);
const evalOf = (l: PvLine): Eval => ({ cp: l.cp, wdl: l.wdl, u: l.uci, pv: l.pv, d: l.depth });
const valueOf = (f: Fact): Eval => ({ ...evalOf(f.lines[0]), ...(f.cut && Math.abs(f.lines[0].cp) < 700 ? { light: true } : {}) });
const white = (cp: number, mover: Color) => (mover === 'w' ? cp : -cp);
const flip = (e: Eval, u: string): Eval => ({ ...e, cp: -e.cp, wdl: [e.wdl[2], e.wdl[1], e.wdl[0]], u, pv: [u, ...e.pv] });
/** from here on, a score is a mate */
const MATE = 90_000;
const SLEEP = Symbol('sleep');

export class Review {
  /** the moves after the line, in order; each one is settled on its own */
  readonly plies: Ply[] = [];
  /** it has to be able to say so when no engine works here */
  failed = false;
  /** what the player considered, by half-move */
  readonly said = new Map<number, Said[]>();
  /** the clear routes after the best move at the first fault: undefined while they are not known, null when there is no fault */
  plan?: Route[] | null;
  /** how many players of the rival's level would make the first fault, and how many would find the best move (0 to 1) */
  odds?: [played: number, best: number];
  /** whatever the screen wants to find again if it is closed and reopened */
  memo: unknown = null;
  /** the last position of the game, and every one before it */
  private fens: string[];
  private ucis: string[] = [];
  private c: Chess;
  private over = false;
  private subs = new Set<() => void>();
  private pool: Pool | null = null;
  private epoch = 0;
  /** scores by position: known, and being worked out */
  private known = new Map<number, Eval>();
  private coming = new Map<number, Promise<Eval>>();
  private asked = new Map<number, Asked>();
  /** the ones somebody is waiting for, before they have been asked */
  private hurry = new Map<number, number>();
  private busy = new Set<number>();
  private facts: Facts;
  /** verdicts that came with a review made on a lighter device, until they are given again on this one */
  private redo = new Set<number>();
  /** nodes and milliseconds so far, to know how fast this device is; and whether it is too slow for everything */
  private pace = { nodes: 0, ms: 0 };
  slow = false;
  /** how many engines it was told to use, and whether none may work for now */
  private crew = 0;
  private quiet = false;
  /** what each verdict rests on, and the scores its searches gave, from White's side */
  private verdicts = new Map<number, { best: Eval; played: Eval }>();
  private raw = new Map<number, { best: number; played: number }>();
  /** the plan is being drawn, and for which fault it is */
  private planning = false;
  private planFor = '';
  /** good moves looked at for a sign of praise, and how many are being looked at */
  private praised = new Set<number>();
  private praising = 0;
  private asking: Promise<unknown> = Promise.resolve();
  /** how deep the verdicts go, and what only tells good moves apart */
  readonly truth: { depth: number; nodes: number };
  private brief: { depth: number; nodes: number };

  constructor(private g: ReviewGame, private deps: Deps, saved?: SavedReview | null) {
    this.truth = { ...TRUTH, depth: deps.depth ?? TRUTH.depth };
    this.brief = { ...TRUTH, depth: Math.min(20, this.truth.depth) };
    this.facts = deps.facts ?? new Facts();
    this.c = new Chess(g.startFen ?? START_FEN);
    this.fens = [this.c.fen()];
    this.follow(g);
    if (saved && saved.from === g.linePlies && saved.ev.length === this.plies.length) this.recall(saved);
  }

  subscribe(fn: () => void): () => void { this.subs.add(fn); return () => { this.subs.delete(fn); }; }
  private emit() { for (const fn of [...this.subs]) fn(); }

  /* ---- the game ---- */

  /** Whether that game is this one, or this one with more moves. */
  sameAs(g: ReviewGame): boolean {
    const a = this.g;
    return a.startFen === g.startFen && a.linePlies === g.linePlies && a.userColor === g.userColor && a.botElo === g.botElo && g.sans.length >= a.sans.length && a.sans.every((s, i) => s === g.sans[i]);
  }
  /** That very game, to the last move. */
  isOf(g: ReviewGame): boolean { return g.sans.length === this.g.sans.length && this.sameAs(g); }
  /** The game as it is now: the moves that are new join the review. */
  follow(g: ReviewGame) {
    this.g = g;
    for (let i = this.ucis.length; i < g.sans.length; i++) {
      const fen = this.c.fen();
      let m;
      try { m = this.c.move(g.sans[i]); } catch { break; }
      this.ucis.push(uciOf(m));
      this.fens.push(this.c.fen());
      if (i >= g.linePlies) this.plies.push({ i, fen, u: uciOf(m), san: m.san, mover: m.color, mine: m.color === g.userColor, ms: this.spent(i) });
    }
  }
  private spent(i: number): number | null {
    const { clocks, timeControl } = this.g, [base, inc] = timeControl.split('+').map((x) => Number(x) * 1000);
    const ms = (i >= 2 ? clocks[i - 2] : base) + inc - clocks[i];
    return Number.isFinite(ms) && ms >= 0 ? ms : null;
  }
  ply(i: number): Ply | undefined { return this.plies[i - this.g.linePlies]; }

  /** While the game is played: as many engines as may work on the player's time (none on the bot's). */
  during(engines: number) { if (!this.over) this.start(engines); }
  /** The game is over, or comes from the log: everything, with all of them. */
  finish() { this.over = true; this.start(this.deps.engines); }
  /** The phone is in a pocket: nobody works until it comes out. */
  hush(on: boolean) { this.quiet = on; this.pool?.limit(on ? 0 : this.crew); }
  /** Free the engines; what is known stays. */
  sleep() {
    this.epoch++;
    this.pool?.destroy();
    this.pool = null;
    this.coming.clear(); this.asked.clear(); this.hurry.clear(); this.busy.clear();
    this.planning = false;
    this.asking = Promise.resolve();
  }
  /** After a failure: once more. */
  retry() { if (this.failed) { this.failed = false; this.sleep(); this.emit(); this.finish(); } }

  /* ---- what the screen asks ---- */

  get total() { return this.plies.length; }
  get settled() { return this.plies.filter((p) => p.sign !== undefined && !this.redo.has(p.i)).length; }
  get done() { return this.over && this.settled === this.total && this.plan !== undefined && !this.planning && !this.praising; }
  /** How deep the game's positions are looked at on this device. */
  get depth() { return this.deps.light || this.slow ? Math.min(LIGHT, this.truth.depth) : this.truth.depth; }
  /** The player's first fault: undefined while it is not known, null when there is none. */
  get first(): Ply | null | undefined {
    for (const p of this.plies) if (p.mine) { if (p.sign === undefined) return undefined; if (isFault(p.sign)) return p; }
    return this.over ? null : undefined;
  }
  /** Where to ask what else they looked at, in the order of the game: the longest think, the first fault and the worst one. */
  moments(): Moment[] {
    const mine = this.plies.filter((p) => p.mine), [think, ...rest] = [...mine].sort((a, b) => (b.ms ?? 0) - (a.ms ?? 0)), usual = rest[rest.length >> 1]?.ms ?? 0;
    const first = this.first;
    const worst = mine.filter((p) => isFault(p.sign) && p.loss! > BAD).sort((a, b) => b.loss! - a.loss!)[0];
    const out = new Map<number, Moment>();
    if (first) out.set(first.i, { i: first.i, why: 'first' });
    if (worst && !out.has(worst.i)) out.set(worst.i, { i: worst.i, why: 'worst' });
    if (think && (think.ms ?? 0) >= 20_000 && think.ms! >= usual * 1.5 && !out.has(think.i)) out.set(think.i, { i: think.i, why: 'think' });
    return [...out.values()].sort((a, b) => a.i - b.i);
  }

  /** A move the player considered at one of theirs: its score comes at once, and gets better. */
  consider(i: number, u: string) {
    const p = this.ply(i), san = p && sanOf(p.fen, u);
    if (!p || !san) return;
    const list = this.said.get(i) ?? [];
    if (list.some((s) => s.u === u)) return;
    const s: Said = { u, san, ev: null, d: 0, pv: [] };
    this.said.set(i, u === p.u ? [s, ...list] : [...list, s]);
    this.emit();
    this.weigh(p, s);
  }
  unsay(i: number, u: string) { this.said.set(i, (this.said.get(i) ?? []).filter((s) => s.u !== u)); this.emit(); }

  /**
   * One move, one number: if the verdict on the game's move already scored this one, that is its score; and one that is
   * as good as the best is worth what the best is.
   */
  private same(p: Ply, s: Said): boolean {
    if (p.sign === undefined) return false;
    const side = p.mover === 'w' ? 1 : -1;
    if (s.u === p.u) Object.assign(s, { ev: p.ev, d: p.d, sign: p.sign, pv: p.pv ?? [] });
    else if (s.u === p.best!.u) Object.assign(s, { ev: p.best!.ev, d: p.d, sign: '', pv: p.best!.pv });
    else { if (s.loss !== undefined && Math.abs(s.ev!) < MATE) s.ev = p.best!.ev - side * s.loss; return false; }
    return true;
  }
  private async weigh(p: Ply, s: Said) {
    const live = this.here();
    try {
      if (this.same(p, s)) { this.emit(); return; }
      if (s.u === p.u) {
        // the game's own move: its verdict, which comes sooner now, and until then what the search after it says
        this.at(p.i, PRIO.said);
        this.at(p.i + 1, PRIO.said).then((e) => { if (s.sign === undefined) { Object.assign(s, { ev: white(-e.cp, p.mover), d: e.d }); this.emit(); } }, () => {});
        this.settle(p);
        await this.verdictOf(p);
        live();
        this.same(p, s);
        this.emit();
        return;
      }
      // what a move is worth is what the position after it is, as with the ones of the game
      const top = this.at(p.i, PRIO.said);
      const e = await this.value(after(p.fen, s.u), { prio: PRIO.said, onDepth: (d) => { if (d.depth >= 8 && d.lines[0]) { Object.assign(s, { ev: white(-d.lines[0].cp, p.mover), d: d.depth, pv: [s.u, ...d.lines[0].pv] }); this.emit(); } } });
      const [best, played] = await this.duel(p.fen, await top, flip(e, s.u), PRIO.said);
      live();
      if (!this.same(p, s)) { Object.assign(s, { ev: white(played.cp, p.mover), d: played.d, pv: played.pv, sign: faultOf(best, played) ?? '', loss: Math.max(0, best.cp - played.cp) }); }
      // better than what was taken for the best: it is the best one, and everything else there is measured against it
      const was = this.verdicts.get(p.i), had = this.raw.get(p.i);
      if (had && best.u === s.u && s.u !== p.best!.u && best.cp > white(had.best, p.mover) + (was ? CLOSE : SLIGHT)) {
        this.facts.add(placeOf(p.fen), { d: best.d, end: true, ...(best.light ? { cut: true } : {}), wide: false, lines: [{ uci: best.u, cp: best.cp, depth: best.d, pv: best.pv, wdl: best.wdl }] });
        if (was) await this.judge(p, best, was.played);
        this.revise(p.i, best);
      }
      this.same(p, s);
      this.emit();
    } catch (e) { this.oops(e); }
  }

  /** What is known of a position, without waiting. */
  knows(fen: string): Fact | undefined { return this.facts.peek(placeOf(fen)); }
  /** The best moves of any position: what is known of it comes at once, and the rest as it is found. */
  look(fen: string, on: (f: Fact) => void): () => void {
    const c = new Chess(fen), all = c.moves({ verbose: true }).map(uciOf), key = placeOf(fen), want = Math.min(WIDE, all.length);
    if (c.isGameOver()) return () => {};
    const live = this.here(), spots = this.fens.flatMap((x, i) => (i >= this.g.linePlies && placeOf(x) === key ? [i] : []));
    let a: Asked | null = null, off = false;
    // the game's own search of this position waits for this one, which answers it too
    const hold = (on: boolean) => { for (const i of spots) this.asked.get(i)?.prio(on ? PRIO.held : this.hurry.get(i) ?? PRIO.game + i - this.g.linePlies); };
    (async () => {
      const had = await this.facts.find(key), final = !!had?.end && !had.cut;
      live();
      if (off) return;
      if (had) on(had);
      if (final && (had!.wide || want < 2)) { this.learnt(key, spots); return; }
      // the best one is known for good: only the ones that come after it are left
      const rest = final ? { moves: all.filter((u) => u !== had!.lines[0].uci), multipv: want - 1 } : { multipv: want };
      const say = (d: Deep, end: boolean) => {
        if (!d.lines.length || (!end && d.depth < 8)) return;
        const now = factOf(d, { end, wide: end }), kept = this.facts.add(key, now);
        on(!end && kept.cut && now.d > kept.d ? now : kept);
      };
      hold(true);
      a = this.engines().ask({ fen, ...this.truth, ...rest, prio: PRIO.look, onDepth: (d) => say(d, false) });
      const d = await a.done;
      if (!d) return;
      live();
      say(d, true);
      this.learnt(key, spots);
    })().catch((e) => this.oops(e));
    return () => { off = true; if (a) { a.cancel(); hold(false); } };
  }
  /** A look at a position of the game has got to the end: nobody else has to search it, and if it went deeper or found a better move the verdicts that rest on it are given again. */
  private learnt(key: string, spots: number[]) {
    const f = this.facts.peek(key)!, e = valueOf(f);
    for (const i of spots) {
      this.asked.get(i)?.give({ depth: f.d, lines: f.lines, nodes: 0, ms: 0, done: true });
      const was = this.known.get(i), led = this.ply(i - 1), next = this.ply(i), said = led?.ev !== undefined ? -white(led.ev, led.mover) : next?.best && white(next.best.ev, next.mover);
      // a game that came with its review says what the position was worth, and not by which move
      if (was ? was.light || (was.u !== e.u && e.cp > was.cp) : said !== undefined && !this.coming.has(i) && e.cp > said + SLIGHT) this.revise(i, e);
    }
  }
  /** A position is worth more than it was taken for, or by another move: the verdicts that rest on it are given again. */
  private revise(i: number, e: Eval) {
    const p = this.ply(i);
    this.known.set(i, e);
    for (const x of [this.ply(i - 1), p]) if (x && x.sign !== undefined) this.settle(x, true);
    if (p) for (const s of this.said.get(i) ?? []) if (s.sign !== undefined && s.u !== p.u && s.u !== e.u) { s.sign = s.loss = undefined; this.weigh(p, s); }
  }

  /* ---- with the engines ---- */

  private engines(): Pool { return (this.pool ??= new Pool(this.deps.engine, this.deps.engines)); }
  private here() { const me = this.epoch; return () => { if (me !== this.epoch) throw SLEEP; }; }
  private oops(e: unknown) {
    if (e === SLEEP) return;
    console.error('[Traynsko] review:', e);
    this.failed = true;
    this.emit();
  }

  private start(n: number) {
    if (this.failed) return;
    if (!n && !this.pool) return;
    this.crew = n;
    this.engines().limit(this.quiet ? 0 : n);
    if (!n) return;
    for (const p of this.plies) this.settle(p);
    for (const [i, list] of this.said) for (const s of list) if (s.sign === undefined) { const p = this.ply(i); if (p) this.weigh(p, s); }
    this.close();
  }

  /** A search of its own, which leaves no fact behind: its best line. */
  private async one(a: Ask): Promise<Eval> {
    const live = this.here(), d = await this.engines().ask(a).done;
    live();
    if (!d?.lines.length) throw SLEEP;
    return evalOf(d.lines[0]);
  }
  /** What a position is worth, once and for all: it is known already, or it is searched to the end. `i`: its place in the game. */
  private async value(fen: string, o: { prio: number; i?: number; onDepth?(d: Deep): void }): Promise<Eval> {
    const live = this.here(), c = new Chess(fen), key = placeOf(fen);
    if (c.isGameOver()) return { cp: c.isCheckmate() ? -100_000 : 0, wdl: c.isCheckmate() ? [0, 0, 1] : [0, 1, 0], u: '', pv: [], d: this.truth.depth };
    const had = await this.facts.find(key);
    live();
    if (had?.end && !(had.cut && Math.abs(had.lines[0].cp) < 700 && this.depth > had.d)) return valueOf(had);
    const a = this.engines().ask({ fen, ...this.truth, prio: Math.min(o.prio, this.hurry.get(o.i ?? -1) ?? Infinity), enough: (d) => decided(d) || this.easy(d), onDepth: o.onDepth });
    if (o.i !== undefined) this.asked.set(o.i, a);
    const d = await a.done;
    live();
    if (!d?.lines.length) throw SLEEP;
    this.pace = { nodes: this.pace.nodes + d.nodes, ms: this.pace.ms + d.ms };
    // less deep than it could have been, and not for lack of nodes: somebody may want more of it
    return valueOf(this.facts.add(key, factOf(d, { end: true, cut: d.depth < this.truth.depth && d.nodes < this.truth.nodes * 0.9, wide: c.moves().length === 1 })));
  }
  /** Enough for a position of the game, on a device to go easy on. Whether it is one shows after a few seconds of work. */
  private easy(d: Deep): boolean {
    if (d.depth < LIGHT || d.depth >= this.truth.depth) return false;
    if (!this.deps.light && !this.slow) this.slow = !!this.crawls(d);
    return this.depth < this.truth.depth;
  }
  /** Whether a whole game takes too long here, going by the work done so far; undefined when that is too little to tell. */
  crawls(d?: Deep): boolean | undefined {
    const nodes = this.pace.nodes + (d?.nodes ?? 0), ms = this.pace.ms + (d?.ms ?? 0);
    return ms > 3000 ? (Math.max(50, this.total) * EACH) / ((nodes / ms) * 1000 * this.deps.engines) > PATIENCE : undefined;
  }
  /** The score of the position before the half-move `i` (or after the last one), once. */
  private at(i: number, prio = PRIO.game + i - this.g.linePlies): Promise<Eval> {
    const had = this.known.get(i);
    if (had) return Promise.resolve(had);
    let p = this.coming.get(i);
    if (p) { if (prio < PRIO.game) { this.hurry.set(i, prio); this.asked.get(i)?.prio(prio); } return p; }
    p = this.find(i, prio);
    this.coming.set(i, p);
    const me = this.epoch;
    p.then((e) => { if (me === this.epoch) { this.known.set(i, e); this.coming.delete(i); this.asked.delete(i); } }, () => {});
    return p;
  }
  private async find(i: number, prio: number): Promise<Eval> {
    const fen = this.fens[i], live = this.here();
    // the only move there is needs no search of its own
    if (this.ucis[i] && new Chess(fen).moves().length === 1) {
      const e = flip(await this.at(i + 1, prio), this.ucis[i]);
      live();
      return evalOf(this.facts.add(placeOf(fen), { d: e.d, end: true, wide: true, lines: [{ uci: e.u, cp: e.cp, depth: e.d, pv: e.pv, wdl: e.wdl }] }).lines[0]);
    }
    return this.value(fen, { prio, i, onDepth: (d) => this.preview(i, d) });
  }
  /** While the player waits for the verdict on their own move, what the search after it says so far. */
  private preview(i: number, d: Deep) {
    const p = this.ply(i - 1), s = p && this.said.get(p.i)?.find((x) => x.u === p.u && x.sign === undefined);
    if (!p || !s || d.depth < 8 || !d.lines[0]) return;
    Object.assign(s, { ev: white(-d.lines[0].cp, p.mover), d: d.depth, pv: [p.u, ...d.lines[0].pv] });
    this.emit();
  }
  /**
   * The best move and another one: as they are when they are as good as each other, or when one is clearly worse, and
   * searched side by side when it is in doubt. Should the other come out on top, it is the best one.
   */
  private async duel(fen: string, best: Eval, other: Eval, prio: number): Promise<[Eval, Eval]> {
    if (other.u === best.u) return [other, other];
    // two mates, for or against: how long they take is not a fault
    if (Math.min(best.cp, other.cp) > MATE || Math.max(best.cp, other.cp) < -MATE) return [best, other];
    const gives = best.cp - other.cp;
    if (Math.abs(gives) <= CLOSE || gives > CLEAR) return gives < 0 ? [other, other] : [best, other];
    const live = this.here(), key = pairOf(fen, best.u, other.u);
    let f = await this.facts.find(key);
    live();
    if (!f?.end) {
      const d = await this.engines().ask({ fen, ...this.truth, multipv: 2, moves: [best.u, other.u], prio, enough: bothDecided }).done;
      live();
      if (!d) throw SLEEP;
      f = this.facts.add(key, factOf(d, { end: true, wide: true }));
    }
    const a = f.lines.find((l) => l.uci === best.u), b = f.lines.find((l) => l.uci === other.u);
    if (!a || !b) throw SLEEP;
    return b.cp > a.cp ? [evalOf(b), evalOf(b)] : [evalOf(a), evalOf(b)];
  }

  /** The verdict on a move; `again`: there is one, which stands until the new one comes. */
  private async settle(p: Ply, again = this.redo.has(p.i)) {
    if ((p.sign !== undefined && !again) || this.busy.has(p.i)) return;
    this.busy.add(p.i);
    const live = this.here(), me = this.epoch;
    try {
      const [a, b] = await Promise.all([this.at(p.i), this.at(p.i + 1)]);
      live();
      // what follows a move is a look at it one move deeper: only a fault in doubt needs another one
      const own = flip(b, p.u), asked = this.said.get(p.i)?.some((s) => s.u === p.u);
      const [best, played] = a.u === p.u || own.cp >= a.cp ? [own, own] : p.mine || faultOf(a, own) ? await this.duel(p.fen, a, own, asked ? PRIO.said : p.mine ? PRIO.close : PRIO.rival) : [a, own];
      live();
      await this.judge(p, best, played);
      live();
      this.close();
    } catch (e) { this.oops(e); } finally { if (me === this.epoch) this.busy.delete(p.i); }
  }
  private async judge(p: Ply, best: Eval, played: Eval) {
    const live = this.here(), loss = Math.max(0, best.cp - played.cp), fault = faultOf(best, played), ev = white(played.cp, p.mover);
    // a sign of praise stays on a move that is still good
    let sign: Sign | '' = fault ?? (p.sign && !isFault(p.sign) && loss <= SLIGHT ? p.sign : '');
    if (fault && loss > BAD && best.cp > -WON) {
      // the rival had just failed, and this gives back what it was worth: a chance that was not taken (in a game that is
      // lost either way there was none)
      const q = this.ply(p.i - 1);
      if (q) {
        const before = await this.at(q.i, this.said.get(p.i)?.some((s) => s.u === p.u) ? PRIO.said : undefined), then = flip(await this.at(p.i), q.u);
        live();
        if (before.u !== q.u && faultOf(before, then) && before.cp - then.cp > BAD && -played.cp <= before.cp + SLIGHT) sign = 'x';
      }
    }
    this.verdicts.set(p.i, { best, played });
    this.raw.set(p.i, { best: white(best.cp, p.mover), played: ev });
    this.redo.delete(p.i);
    Object.assign(p, { ev, loss, sign, pv: played.pv, d: Math.min(best.d, played.d), light: !!(best.light || played.light), best: { u: best.u, san: sanOf(p.fen, best.u) ?? p.san, ev: white(best.cp, p.mover), pv: best.pv } });
    this.level();
    this.emit();
  }
  /**
   * One position, one score. Two searches of the same position never agree to the last tenth: where a verdict says what
   * the best move of its position is worth, that is what the position is worth, and the move that led to it shows it too.
   * So what a move gives up is always the difference between two scores that are in sight. What was weighed side by side
   * keeps its distance; only a move that gives up far more than that takes up what does not fit.
   */
  private level() {
    let told: number | undefined;   // what the verdict on the next move says this position is worth
    for (const p of [...this.plies].reverse()) {
      const r = this.raw.get(p.i);
      if (!r) { told = undefined; continue; }
      const side = p.mover === 'w' ? 1 : -1, gives = side * (r.best - r.played), by = told !== undefined && Math.abs(told - r.played) <= BAD && Math.abs(r.played) < MATE ? told - r.played : 0;
      const stays = Math.abs(r.best) > MATE || (gives > CLEAR && gives - side * by > BAD), top = stays ? r.best : r.best + by;
      p.ev = r.played + by;
      p.loss = Math.max(0, side * (top - p.ev));
      if (p.best) p.best.ev = top;
      for (const s of this.said.get(p.i) ?? []) this.same(p, s);
      told = gives > CLOSE && (p.mine || isFault(p.sign)) ? top : undefined;
    }
  }
  private verdictOf(p: Ply): Promise<void> {
    if (p.sign !== undefined) return Promise.resolve();
    this.settle(p);
    return new Promise((res) => { const un = this.subscribe(() => { if (p.sign !== undefined || this.failed) { un(); res(); } }); });
  }

  /** What comes after the verdicts, when the game is over: the signs of praise, and the plan at the first fault. */
  private close() {
    if (!this.over) return;
    for (const p of this.plies) if (p.mine && p.sign === '' && !this.praised.has(p.i)) { this.praised.add(p.i); this.praise(p); }
    const first = this.first, key = first ? `${first.i} ${first.best!.u}` : '-';
    if (first === undefined || this.planning || (this.plan !== undefined && this.planFor === key)) return;
    this.planFor = key;
    if (!first) { this.plan = null; this.emit(); return; }
    this.plan = undefined;
    this.planning = true;
    this.drawPlan(first);
  }
  private async drawPlan(p: Ply) {
    const live = this.here();
    try {
      const best = p.best!.u, fen = after(p.fen, best);
      let answers: string[] = [];
      try {
        const all = await this.policy(this.upTo(p.i)), of = (u: string) => all.find((m) => m.uci === u)?.p ?? 0;
        live();
        this.odds = [of(p.u), of(best)];
        // the answers people would give, up to five
        if (!new Chess(fen).isGameOver()) answers = (await this.policy([...this.upTo(p.i), fen])).slice(0, 5).filter((m) => m.p >= 0.03).map((m) => m.uci);
        live();
      } catch (e) { if (e === SLEEP) throw e; /* without Maia, nobody knows */ }
      const lines = await Promise.all(answers.filter((u) => !new Chess(after(fen, u)).isGameOver()).map(async (u) => {
        const looks = new Map<number, string[]>();   // by depth: the last five
        const e = await this.one({ fen: after(fen, u), ...this.brief, prio: PRIO.plan, onDepth: (d) => { if (d.lines[0]) looks.set(d.depth, d.lines[0].pv); } });
        looks.set(e.d, e.pv);
        return { cp: e.cp, looks: [...looks].sort((a, b) => b[0] - a[0]).slice(0, 5).map(([, pv]) => [best, u, ...pv]) };
      }));
      // what a mistake allows is no plan
      const hold = Math.min(...lines.map((l) => l.cp));
      this.plan = routesOf(p.fen, lines.filter((l) => l.cp <= hold + 150).map((l) => l.looks));
      this.planning = false;
      this.emit();
      this.close();   // the first fault may be another one by now
    } catch (e) { this.oops(e); }
  }

  /* ---- the signs of praise ---- */

  /** One question at a time: a slow device would give up on a long queue. What was asked before a sleep is dropped. */
  private policy(fens: string[]): Promise<PolicyMove[]> {
    const live = this.here(), p = this.asking.then(() => { live(); return this.deps.policy(fens.slice(-8), maiaElo(this.g.botElo)); });
    this.asking = p.catch(() => {});
    return p;
  }
  /** the game up to the position before the half-move `i` */
  private upTo(i: number) { return this.fens.slice(Math.max(0, i - 7), i + 1); }
  /**
   * A good move that most players of that level would not find: brilliant when it gives material, great when any other
   * is a mistake, and interesting when few would think of it and the natural answer fails.
   */
  private async praise(p: Ply) {
    const live = this.here(), me = this.epoch;
    this.praising++;
    try {
      const c = new Chess(p.fen), rest = c.moves({ verbose: true }).map(uciOf).filter((u) => u !== p.u);
      if (!rest.length) return;
      const share = (await this.policy(this.upTo(p.i))).find((m) => m.uci === p.u)?.p ?? 0;
      live();
      // nothing to praise in a game that is being lost anyway
      if (share > 0.5 || (p.mover === 'w' ? 1 : -1) * p.ev! < -150) return;
      const { played } = this.verdicts.get(p.i)!;
      if (p.loss! <= 10) {
        const other = await this.one({ fen: p.fen, ...this.brief, moves: rest, prio: PRIO.extra, enough: decided }), fault = faultOf(played, other);
        if (fault && worth(played) >= 0.3 && offered(p.fen, p.u) >= 2) { this.sign(p, '!!'); return; }
        if (fault === '?' || fault === '??') { this.sign(p, '!'); return; }
      }
      const q = this.ply(p.i + 1);
      if (share > 0.15 || !q) return;
      const natural = (await this.policy(this.upTo(p.i + 1)))[0];
      live();
      if (!natural || natural.p < 0.25) return;
      const fault = faultOf(await this.at(p.i + 1), await this.one({ fen: q.fen, ...this.brief, moves: [natural.uci], prio: PRIO.extra, enough: decided }));
      if (fault === '?' || fault === '??') this.sign(p, '!?');
    } catch (e) {
      // without Maia there is no praise, and everything else stands
      if (e !== SLEEP) console.warn('[Traynsko] review, praise:', e);
      // put to sleep halfway: again when it wakes up, or now if it already has
      else if (me !== this.epoch) { this.praised.delete(p.i); if (this.pool) this.close(); }
    } finally { this.praising--; if (!this.praising) this.emit(); }
  }
  private sign(p: Ply, s: Sign) { p.sign = s; for (const x of this.said.get(p.i) ?? []) this.same(p, x); this.emit(); }

  /* ---- kept with the game ---- */

  save(): SavedReview | null {
    if (!this.done) return null;
    const by = <T>(of: (p: Ply) => T | null) => Object.fromEntries(this.plies.flatMap((p) => { const x = of(p); return x === null ? [] : [[String(p.i), x]]; })) as Record<string, T>;
    // the move played is in the game already
    const said = Object.fromEntries([...this.said].flatMap(([i, l]) => { const x = l.filter((s) => s.sign !== undefined && s.u !== this.ply(i)!.u); return x.length ? [[String(i), x.map((s) => [s.u, s.ev!, s.sign!])]] : []; })) as SavedReview['said'];
    return {
      v: 1, d: Math.max(...this.plies.map((p) => p.d!)), ...(this.plies.some((p) => p.light) ? { l: 1 as const } : {}), from: this.g.linePlies, ev: this.plies.map((p) => p.ev!),
      sg: by((p) => p.sign || null), best: by((p) => ((p.mine ? p.best!.u !== p.u : p.loss! > SLIGHT) ? [p.best!.u, p.best!.ev] as [string, number] : null)),
      ...(Object.keys(said!).length ? { said } : {}),
      ...(this.plan?.length ? { plan: this.plan.map((r) => [r.piece, r.path.join(''), r.c, r.n]) } : {}),
      ...(this.first?.pv?.length && this.first.best?.pv.length ? { pv: [this.first.pv.slice(0, 9).join(' '), this.first.best.pv.slice(0, 9).join(' ')] } : {}),
      ...(this.odds ? { odds: [Math.round(this.odds[0] * 100), Math.round(this.odds[1] * 100)] } : {}),
    };
  }
  private recall(s: SavedReview) {
    this.over = true;
    this.plies.forEach((p, k) => {
      // none on a move of the player: they played it themselves
      const ev = s.ev[k], b = s.best[p.i] ?? (p.mine ? [p.u, ev] : undefined), side = p.mover === 'w' ? 1 : -1;
      Object.assign(p, { ev, sign: s.sg[p.i] ?? '', d: s.d, light: !!s.l, loss: b ? Math.max(0, side * (b[1] - ev)) : 0, ...(b ? { best: { u: b[0], san: sanOf(p.fen, b[0]) ?? '?', ev: b[1], pv: [b[0]] } } : {}) });
      this.raw.set(p.i, { best: b ? b[1] : ev, played: ev });
      this.praised.add(p.i);
      if (s.l && this.depth === this.truth.depth) this.redo.add(p.i);   // this device can do better
    });
    for (const [i, l] of Object.entries(s.said ?? {})) { const p = this.ply(Number(i)); if (p) this.said.set(p.i, l.flatMap(([u, ev, sign]) => { const san = sanOf(p.fen, u); return san ? [{ u, san, ev, d: s.d, pv: [u], sign, loss: Math.max(0, (p.mover === 'w' ? 1 : -1) * ((p.best?.ev ?? ev) - ev)) }] : []; })); }
    this.level();   // the ones kept before this was so
    const first = this.first;
    if (first && s.pv) { first.pv = s.pv[0].split(' '); first.best!.pv = s.pv[1].split(' '); }
    if (s.odds) this.odds = [s.odds[0] / 100, s.odds[1] / 100];
    this.planFor = first ? `${first.i} ${first.best!.u}` : '-';
    this.plan = first ? (s.plan ?? []).map(([piece, path, c, n]) => ({ piece: piece as PieceSymbol, path: path.match(/../g) as Square[], c, n })) : null;
  }
}
