/**
 * «Orden indistinto»: a move of the player's played one or two of their moves early, when the line reaches exactly
 * the same position anyway and the evaluation does not change. Not a mistake: training marks it ✓, shows the
 * repertoire's order and goes on in the player's (the postponed move is asked next).
 *
 * A candidate (position, the repertoire's move E, the early move M) must hold in every line of the repertoire that
 * plays E in that position. It is accepted when the repertoire itself plays M there too (two lines in either order:
 * always), or when Stockfish found that both moves are worth the same (checked on the owner's or the master's device,
 * kept in the repertoire) and the owner has not switched it off.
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
  /** the repertoire also plays M here (another line, in the other order) */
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

const swaps = new Map<string, boolean>();
/**
 * From `fen`, the plies `orig` (the player's move first, then rival, own, …) with the player's last move brought
 * first: legal, and the same position at the end. Cached by position and plies: the lines share their trunk.
 */
function swapOk(key: string, fen: string, orig: string[]): boolean {
  // a move in between that leaves, lands on or captures on the early move's squares makes it another position
  const m = orig[orig.length - 1], sq = [m.slice(0, 2), m.slice(2, 4)];
  for (let i = 0; i < orig.length - 1; i++) if (sq.includes(orig[i].slice(0, 2)) || sq.includes(orig[i].slice(2, 4))) return false;
  const id = `${key}|${orig.join(' ')}`;
  const hit = swaps.get(id);
  if (hit !== undefined) return hit;
  const own = orig.filter((_, i) => i % 2 === 0);
  const rival = orig.filter((_, i) => i % 2 === 1);
  const ownNew = [own[own.length - 1], ...own.slice(0, -1)];
  const slice = orig.map((_, i) => (i % 2 === 0 ? ownNew[i / 2] : rival[(i - 1) / 2]));
  let ok = false;
  try {
    const a = new Chess(fen), b = new Chess(fen);
    for (const u of orig) a.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
    for (const u of slice) b.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
    ok = posKey(a) === posKey(b);
  } catch { ok = false; }
  if (swaps.size >= 20000) swaps.clear();
  swaps.set(id, ok);
  return ok;
}

/** Does a line's share of the work of `orderCandidates` ahead of time (its trace and its checks are cached). */
export function primeOrder(color: 'w' | 'b', line: { fen?: string; uci: string }, first: number | null): void {
  if (first === null) return;
  const t = traceLine(line);
  if (!t) return;
  const moves = t.steps.map((x) => x.uci);
  for (const [i, s] of t.steps.entries()) {
    if (s.turn !== color || i < first) continue;
    for (let d = 1; d <= ORDER.window && i + 2 * d < moves.length; d++) if (moves[i + 2 * d] !== moves[i]) swapOk(s.key, s.fen, moves.slice(i, i + 2 * d + 1));
  }
}

function findCandidates(lines: { color: 'w' | 'b'; line: { fen?: string; uci: string } }[], from?: (number | null)[]): OrderCand[] {
  type Entry = { key: string; fen: string; color: 'w' | 'b'; labels: string[]; e: string; eLabel: string; lines: number; ms: Map<string, { n: number; d: number; label: string }> };
  const entries = new Map<string, Entry>();
  const played = new Map<string, Set<string>>();
  for (const [li, { color, line }] of lines.entries()) {
    const first = from ? from[li] : 0;
    if (first === null || first === undefined) continue;
    const t = traceLine(line);
    if (!t) continue;
    const steps = t.steps;
    const moves = steps.map((x) => x.uci);
    for (const [i, s] of steps.entries()) {
      if (s.turn !== color || i < first) continue;
      const e = moves[i];
      let p = played.get(s.key);
      if (!p) played.set(s.key, (p = new Set()));
      p.add(e);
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
        if (closer || !swapOk(s.key, s.fen, moves.slice(i, j + 1))) continue;
        const x = en.ms.get(m) ?? { n: 0, d, label: steps[j].label };
        x.n++;
        x.d = Math.max(x.d, d);
        en.ms.set(m, x);
      }
    }
  }
  const out: OrderCand[] = [];
  for (const en of entries.values()) {
    for (const [m, x] of en.ms) {
      if (x.n < en.lines) continue;   // not in every line that plays E here
      out.push({
        id: `${en.key}|${en.e}|${m}`, key: en.key, fen: en.fen, color: en.color, labels: en.labels,
        e: en.e, m, eLabel: en.eLabel, mLabel: x.label, d: x.d, inRep: !!played.get(en.key)?.has(m),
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
