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
import { moveLabel, posKey, reorder, START_FEN } from './repertoire';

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
  type Entry = { key: string; fen: string; color: 'w' | 'b'; labels: string[]; e: string; eLabel: string; lines: number; ms: Map<string, { n: number; d: number; label: string }> };
  const entries = new Map<string, Entry>();
  const played = new Map<string, Set<string>>();
  for (const [li, { color, line }] of lines.entries()) {
    const first = from ? from[li] : 0;
    if (first === null || first === undefined) continue;
    const start = line.fen || START_FEN;
    const moves = line.uci.trim().split(/\s+/).filter(Boolean);
    let c: Chess;
    try { c = new Chess(start); } catch { continue; }
    const steps: { key: string; fen: string; turn: 'w' | 'b'; label: string }[] = [];
    try {
      for (const u of moves) {
        const key = posKey(c), fen = c.fen(), turn = c.turn(), no = c.moveNumber();
        const m = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
        steps.push({ key, fen, turn, label: moveLabel(no, turn, m.san) });
      }
    } catch { continue; }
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
        const r = reorder(start, moves, i, moves[j], d);
        if (!r || r.d !== d) continue;
        const x = en.ms.get(moves[j]) ?? { n: 0, d, label: steps[j].label };
        x.n++;
        x.d = Math.max(x.d, d);
        en.ms.set(moves[j], x);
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
