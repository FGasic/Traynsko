/**
 * «Orden indistinto»: a move of the player's played one or two of their moves early, when the line reaches exactly
 * the same position anyway and the evaluation does not change. Not a mistake: training marks it ✓, shows the
 * repertoire's order and goes on in the player's (the postponed move is asked next).
 *
 * A candidate (position, the repertoire's move E, the early move M) must hold in every line of the repertoire that
 * plays E in that position. It is accepted when the repertoire itself has that other order (a line playing M there
 * and then the same moves: always), or when it is quiet (see `quietSwap`) and Stockfish found that both moves are
 * worth the same (checked during a depuración, kept in the repertoire) and nobody switched it off.
 */
import { Chess } from 'chess.js';
import { posKey, reorder, traceLine } from './repertoire';

export const ORDER = {
  /** the early move comes at most this many of the player's moves later in the line */
  window: 2,
  /** the most the evaluation may change (centipawns, from the player's side) */
  maxDiffCp: 20,
  /** an evaluation shallower than this is not reliable: not accepted */
  minDepth: 18,
  /** Stockfish's time per candidate on the device that checks them */
  evalMs: 2000,
  /** most checks kept per repertoire */
  maxChecked: 600,
  /** most candidates switched off per repertoire */
  maxOff: 300,
};

/** One check by Stockfish: worth the same (difference in centipawns, depth reached). */
export interface OrderCheck { ok: boolean; diff: number; depth: number }

/** A repertoire's settings: accept the checked ones, those switched off, and the checks done. */
export interface OrderSettings { on: boolean; off: string[]; checked: Record<string, OrderCheck> }
export const DEFAULT_ORDER: OrderSettings = { on: true, off: [], checked: {} };

export interface OrderCand {
  /** `position|E|M` */
  id: string;
  key: string;
  /** the position (the player to move), and how to reach it */
  fen: string;
  color: 'w' | 'b';
  labels: string[];
  /** the repertoire's move here, and the one that may come first */
  e: string;
  m: string;
  eLabel: string;
  mLabel: string;
  /** how many of the player's moves early (the most among the lines) */
  d: number;
  /** the repertoire has this other order too (a line playing M here and then the same moves) */
  inRep: boolean;
}

/**
 * Every candidate of a set of lines (each with its colour). `from` (aligned with `lines`) leaves out the player's moves
 * before that index — before the repertoire's door the order of the moves is what defines the opening (1.d4 or 1.c4
 * is not «indistinto» in a Grünfeld) — and `null` leaves the whole line out.
 */
export function orderCandidates(lines: { color: 'w' | 'b'; line: { fen?: string; uci: string } }[], from?: (number | null)[]): OrderCand[] {
  const sig = `${from ? from.map((f) => (f === null || f === undefined ? '-' : f)).join(',') : '*'}\n${lines.map((l) => `${l.color}|${l.line.fen ?? ''}|${l.line.uci}`).join('\n')}`;
  const hit = found.find((f) => f.sig === sig);
  if (hit) return hit.cands;
  const cands = findCandidates(lines, from);
  found.unshift({ sig, cands });
  found.length = Math.min(found.length, 4);
  return cands;
}
// the last results (read-only): the app, the Biblioteca and the «Depuración» ask for the same lines
const found: { sig: string; cands: OrderCand[] }[] = [];

/** The plies `orig` (the player's move first, then rival, own, …) with the player's last move brought first. */
export function swapped(orig: string[]): string[] {
  const own = orig.filter((_, i) => i % 2 === 0);
  const rival = orig.filter((_, i) => i % 2 === 1);
  const ownNew = [own[own.length - 1], ...own.slice(0, -1)];
  return orig.map((_, i) => (i % 2 === 0 ? ownNew[i / 2] : rival[(i - 1) / 2]));
}

/** What a change of order is: not one (illegal, or another position), one that changes the play, or a quiet one. */
export enum Swap { No = 0, Loud = 1, Quiet = 2 }

const swaps = new Map<string, Swap>();
/**
 * From `fen`, `orig` against `swapped(orig)`: legal and the same position at the end, and whether it is quiet.
 * Cached by position and plies: the lines share their trunk.
 */
function swapOf(key: string, fen: string, orig: string[]): Swap {
  // a move in between that leaves, lands on or captures on the early move's squares makes it another position
  const m = orig[orig.length - 1], sq = [m.slice(0, 2), m.slice(2, 4)];
  for (let i = 0; i < orig.length - 1; i++) if (sq.includes(orig[i].slice(0, 2)) || sq.includes(orig[i].slice(2, 4))) return Swap.No;
  const id = `${key}|${orig.join(' ')}`;
  const hit = swaps.get(id);
  if (hit !== undefined) return hit;
  const r = quietSwap(fen, orig, swapped(orig));
  if (swaps.size >= 20000) swaps.clear();
  swaps.set(id, r);
  return r;
}
const swapOk = (key: string, fen: string, orig: string[]) => swapOf(key, fen, orig) !== Swap.No;

/** Piece values, to tell a piece that can be won (a king never captures a defended piece). */
const VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };

/** How many of `side`'s pieces the other side can win now: attacked and undefended, or attacked by a cheaper piece. */
function loose(c: Chess, side: 'w' | 'b'): number {
  const other = side === 'w' ? 'b' : 'w';
  let n = 0;
  for (const row of c.board()) for (const x of row) {
    if (!x || x.color !== side || x.type === 'k') continue;
    const by = c.attackers(x.square, other);
    if (!by.length) continue;
    const cheapest = Math.min(...by.map((s) => VALUE[c.get(s)?.type ?? 'k']));
    if (cheapest < VALUE[x.type] || !c.isAttacked(x.square, side)) n++;
  }
  return n;
}

const MATERIAL = (c: Chess) => {
  let n = 0;
  for (const row of c.board()) for (const x of row) if (x && x.type !== 'k') n += (x.color === 'w' ? 1 : -1) * VALUE[x.type];
  return n;
};

/**
 * Whether the player's order can stand for the repertoire's: legal and the same position at the end (else `No`), and
 * quiet: at every step on the way, the same material, the same checks and as many pieces of each side left to be won
 * as in the line. Otherwise the rival's moves stop being answers — a pawn attacks their bishop and they play on as if
 * nothing happened, or they retreat a piece nobody attacked — and the order is `Loud`: it is not the same plan.
 */
export function quietSwap(fen: string, orig: string[], slice: string[]): Swap {
  const play = (c: Chess, u: string) => c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
  // first the cheap part: legal, and the same position at the end
  try {
    const a = new Chess(fen), b = new Chess(fen);
    for (const u of orig) play(a, u);
    for (const u of slice) play(b, u);
    if (posKey(a) !== posKey(b)) return Swap.No;
  } catch { return Swap.No; }
  // then the way there, step by step
  const a = new Chess(fen), b = new Chess(fen);
  const me = a.turn(), rival = me === 'w' ? 'b' : 'w';
  for (let i = 0; i < orig.length - 1; i++) {
    play(a, orig[i]);
    play(b, slice[i]);
    if (MATERIAL(a) !== MATERIAL(b) || a.inCheck() !== b.inCheck() || loose(a, rival) !== loose(b, rival) || loose(a, me) !== loose(b, me)) return Swap.Loud;
  }
  return Swap.Quiet;
}

/** Does a line's share of the work of `orderCandidates` ahead of time (its trace and its checks are cached). */
export function primeOrder(color: 'w' | 'b', line: { fen?: string; uci: string }, first: number | null): void {
  if (first === null) return;
  const t = traceLine(line);
  if (!t) return;
  const moves = t.steps.map((x) => x.uci);
  for (const [i, s] of t.steps.entries()) {
    if (s.turn !== color || i < first) continue;
    for (let d = 1; d <= ORDER.window && i + 2 * d < moves.length; d++) if (moves[i + 2 * d] !== moves[i]) swapOf(s.key, s.fen, moves.slice(i, i + 2 * d + 1));
  }
}

function findCandidates(lines: { color: 'w' | 'b'; line: { fen?: string; uci: string } }[], from?: (number | null)[]): OrderCand[] {
  type Entry = { key: string; fen: string; color: 'w' | 'b'; labels: string[]; e: string; eLabel: string; lines: number; ms: Map<string, { n: number; d: number; label: string; quiet: boolean; inRep: boolean }> };
  const entries = new Map<string, Entry>();
  // what the repertoire plays from each position, a few plies ahead: is the player's order one of its lines too?
  const ahead = new Set<string>();
  const traced = lines.map(({ line }) => traceLine(line));
  for (const t of traced) {
    if (!t) continue;
    const moves = t.steps.map((x) => x.uci);
    for (const [i, s] of t.steps.entries()) for (let d = 1; d <= ORDER.window && i + 2 * d < moves.length; d++) ahead.add(`${s.key}|${moves.slice(i, i + 2 * d + 1).join(' ')}`);
  }
  for (const [li, { color }] of lines.entries()) {
    const first = from ? from[li] : 0;
    if (first === null || first === undefined) continue;
    const t = traced[li];
    if (!t) continue;
    const steps = t.steps;
    const moves = steps.map((x) => x.uci);
    for (const [i, s] of steps.entries()) {
      if (s.turn !== color || i < first) continue;
      const e = moves[i];
      const id = `${s.key}|${e}`;
      let en = entries.get(id);
      if (!en) entries.set(id, (en = { key: s.key, fen: s.fen, color, labels: steps.slice(0, i).map((x) => x.label), e, eLabel: s.label, lines: 0, ms: new Map() }));
      en.lines++;
      for (let d = 1; d <= ORDER.window; d++) {
        const j = i + 2 * d;
        if (j >= moves.length) break;
        const m = moves[j];
        if (m === e) continue;
        // as `reorder`: the same move closer in the window wins (then it is that one's distance, not this one)
        let closer = false;
        for (let k = 1; k < d && !closer; k++) if (moves[i + 2 * k] === m && swapOk(s.key, s.fen, moves.slice(i, i + 2 * k + 1))) closer = true;
        if (closer) continue;
        const orig = moves.slice(i, j + 1);
        const kind = swapOf(s.key, s.fen, orig);
        if (kind === Swap.No) continue;
        const x = en.ms.get(m) ?? { n: 0, d, label: steps[j].label, quiet: true, inRep: true };
        x.n++;
        x.d = Math.max(x.d, d);
        x.quiet &&= kind === Swap.Quiet;
        x.inRep &&= ahead.has(`${s.key}|${swapped(orig).join(' ')}`);
        en.ms.set(m, x);
      }
    }
  }
  const out: OrderCand[] = [];
  for (const en of entries.values()) {
    for (const [m, x] of en.ms) {
      if (x.n < en.lines) continue;   // not in every line that plays E here
      if (!x.inRep && !x.quiet) continue;   // the rival's moves would stop being answers: another plan
      out.push({
        id: `${en.key}|${en.e}|${m}`, key: en.key, fen: en.fen, color: en.color, labels: en.labels,
        e: en.e, m, eLabel: en.eLabel, mLabel: x.label, d: x.d, inRep: x.inRep,
      });
    }
  }
  return out.sort((a, b) => a.labels.length - b.labels.length || (a.id < b.id ? -1 : 1));
}

/** A candidate is accepted in training. */
export function accepted(c: OrderCand, s: OrderSettings): boolean {
  if (c.inRep) return true;
  return s.on && !s.off.includes(c.id) && !!s.checked[c.id]?.ok;
}

/** What training gets when the player plays a move early that is accepted. */
export interface OrderAlt {
  /** the plies from the move on, in the player's order */
  slice: string[];
  d: number;
  cand: OrderCand;
  /** «En tu repertorio: 6.e3 y después 7.Nf3.» */
  text: string;
}
export type OrderAltFn = (start: string, moves: string[], p: number, uci: string) => OrderAlt | null;

/** The rules training follows for a repertoire (its lines and settings). */
export function orderRules(lines: { color: 'w' | 'b'; line: { fen?: string; uci: string } }[], settings: OrderSettings, from?: (number | null)[]): OrderAltFn {
  const cands = new Map(orderCandidates(lines, from).filter((c) => accepted(c, settings)).map((c) => [c.id, c]));
  return (start, moves, p, uci) => {
    if (!cands.size || p < 0 || p >= moves.length) return null;
    let c: Chess;
    try { c = new Chess(start); for (let i = 0; i < p; i++) c.move({ from: moves[i].slice(0, 2), to: moves[i].slice(2, 4), promotion: moves[i][4] }); } catch { return null; }
    const cand = cands.get(`${posKey(c)}|${moves[p]}|${uci}`);
    if (!cand) return null;
    const r = reorder(start, moves, p, uci);
    if (!r) return null;
    return { ...r, cand, text: `En tu repertorio: ${cand.eLabel} y después ${cand.mLabel}.` };
  };
}

/** A check or a switch as the server accepts it: `position|uci|uci`. */
export const ORDER_ID = /^[1-8pnbrqkPNBRQK/]{15,71} [wb] (-|[KQkq]{1,4}) (-|[a-h][36])\|[a-h][1-8][a-h][1-8][qrbn]?\|[a-h][1-8][a-h][1-8][qrbn]?$/;
