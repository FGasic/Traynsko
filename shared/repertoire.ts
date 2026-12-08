/**
 * Repertoires people build themselves: limits, and the checks shared by the browser (import preview,
 * edits) and the server (which never trusts the browser alone).
 *
 * A line is a list of moves from a start position. Two problems make a repertoire untrainable:
 *  - a contradiction: in the same position (transpositions included), with the player to move,
 *    two lines play different moves, so Entrenar and Netero would call one of them wrong;
 *  - a contained line: identical to another, or its beginning, so it adds nothing.
 */
import { Chess } from 'chess.js';
import type { Line } from './types';

export const OWN = {
  /** lines in a repertoire someone builds (the master's own repertoires have no such limit) */
  lines: 50,
  /** repertoires an account may own, unless the master raises it for that account */
  repertoires: 7,
  /** the most the master can allow one account */
  maxRepertoires: 50,
  /** chapters in a repertoire someone builds */
  chapters: 10,
  /** people a repertoire is shared with (members and pending invitations) */
  members: 100,
  /** invitations one account may send in a day */
  invitesPerDay: 50,
  /** keys keep opening their repertoire (with an approved account) for this long after the change */
  keysDays: 14,
  name: 60,
  message: 140,
  /** a deleted repertoire can be restored by the master for this long */
  keepDeletedDays: 30,
};

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const START4 = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -';

export interface Ply {
  /** the position before the move: placement, side to move, castling and a usable en-passant square */
  key: string;
  turn: 'w' | 'b';
  uci: string;
  san: string;
  /** "5.e3" / "8...Qa5" */
  label: string;
}

/** Position identity for transpositions: the en-passant square only counts when a capture there is possible. */
export function posKey(c: Chess): string {
  const [place, turn, castle, ep] = c.fen().split(' ');
  const usable = ep !== '-' && c.moves({ verbose: true }).some((m) => m.flags.includes('e'));
  return `${place} ${turn} ${castle} ${usable ? ep : '-'}`;
}

export const moveLabel = (moveNo: number, turn: 'w' | 'b', san: string) => `${moveNo}${turn === 'w' ? '.' : '...'}${san}`;

/** The positions a line goes through and the move played from each, or null if a move is illegal. */
export function walk(line: Pick<Line, 'fen' | 'uci'>): Ply[] | null {
  let c: Chess;
  try { c = new Chess(line.fen || START_FEN); } catch { return null; }
  const out: Ply[] = [];
  for (const u of line.uci.trim().split(/\s+/).filter(Boolean)) {
    const key = posKey(c);
    const turn = c.turn();
    const no = c.moveNumber();
    try {
      const m = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
      out.push({ key, turn, uci: u, san: m.san, label: moveLabel(no, turn, m.san) });
    } catch { return null; }
  }
  return out;
}

/** Start position (empty for the usual one) and moves, as one comparable text. */
export function lineText(line: Pick<Line, 'fen' | 'uci'>): string {
  const fen4 = (line.fen ?? '').trim().split(/\s+/).slice(0, 4).join(' ');
  const start = !fen4 || fen4 === START4 ? '' : fen4;
  return `${start}|${line.uci.trim().split(/\s+/).filter(Boolean).join(' ')}`;
}

/** True when `inner` is the same line as `outer` or its beginning. */
export function containedIn(inner: Pick<Line, 'fen' | 'uci'>, outer: Pick<Line, 'fen' | 'uci'>): boolean {
  const a = lineText(inner), b = lineText(outer);
  return a === b || b.startsWith(a + ' ');
}

/** A line's name for messages: its title, and its subtitle when it has one («Benko · Aceptada · 5.e3»). */
export const lineTitleOf = (l: Pick<Line, 'white' | 'black' | 'event'>) => {
  const w = l.white.trim();
  const t = w && w !== '?' ? w : l.event.trim() || 'Sin nombre';
  const b = (l.black ?? '').trim();
  return b && b !== '?' ? `${t} · ${b}` : t;
};

export interface Entry { id: string; line: Line; color: 'w' | 'b' }
export interface Problem {
  kind: 'illegal' | 'no_own' | 'contained' | 'contradiction';
  /** the entries involved (the first one is the line at fault) */
  ids: string[];
  message: string;
}

/**
 * Everything that makes a set of lines untrainable. Entries of both colours may be mixed
 * (chapters of one repertoire): a move only counts as the player's own when it is their colour's turn.
 */
export function problems(entries: Entry[]): Problem[] {
  const out: Problem[] = [];
  const walked: { e: Entry; plies: Ply[] }[] = [];
  for (const e of entries) {
    const plies = walk(e.line);
    if (!plies) { out.push({ kind: 'illegal', ids: [e.id], message: `«${lineTitleOf(e.line)}» tiene una jugada no válida.` }); continue; }
    if (!plies.some((p) => p.turn === e.color)) { out.push({ kind: 'no_own', ids: [e.id], message: `«${lineTitleOf(e.line)}» no tiene ninguna jugada de tu color.` }); continue; }
    walked.push({ e, plies });
  }
  // contained: sort by text; a line is contained in another exactly when the next one starts with it
  const sorted = walked.map((w) => ({ w, t: lineText(w.e.line) })).sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i], b = sorted[i + 1];
    if (b.t === a.t || b.t.startsWith(a.t + ' ')) {
      out.push({ kind: 'contained', ids: [a.w.e.id, b.w.e.id], message: b.t === a.t ? `«${lineTitleOf(a.w.e.line)}» está repetida.` : `«${lineTitleOf(a.w.e.line)}» ya está contenida en «${lineTitleOf(b.w.e.line)}».` });
    }
  }
  // contradictions: one move of yours per position
  const own = new Map<string, { id: string; uci: string; san: string; label: string; line: Line }>();
  for (const { e, plies } of walked) {
    for (const p of plies) {
      if (p.turn !== e.color) continue;
      const prev = own.get(p.key);
      if (!prev) { own.set(p.key, { id: e.id, uci: p.uci, san: p.san, label: p.label, line: e.line }); continue; }
      if (prev.uci !== p.uci) {
        out.push({
          kind: 'contradiction', ids: [e.id, prev.id],
          message: `«${lineTitleOf(e.line)}» juega ${p.label} donde «${lineTitleOf(prev.line)}» juega ${prev.label}.`,
        });
        break;   // one contradiction per line is enough to explain it
      }
    }
  }
  return out;
}

/* ---------------- import preview ---------------- */

export type ImportState = 'new' | 'extends' | 'exists' | 'conflict' | 'no_own' | 'illegal';

export interface ImportItem {
  line: Line;
  state: ImportState;
  /** chosen to be added */
  on: boolean;
  /** saved lines it replaces (they are its beginning) */
  replaces: string[];
  /** why it can't go in as it is, in the player's words */
  note?: string;
  /** the move this line plays where it contradicts, and the lines (saved ids / import indices) it contradicts */
  conflict?: { label: string; otherLabel: string; saved: string[]; incoming: number[] };
}

export interface ImportPlan {
  items: ImportItem[];
  /** saved lines that would be deleted to make room for a chosen contradicting line */
  drop: string[];
  /** lines in the repertoire after saving */
  total: number;
  /** lines added (new and extensions) */
  adding: number;
}

/**
 * What saving would do. `saved` are the repertoire's lines now (every chapter, with its colour); `incoming`
 * the lines found in the PGN, played with `color`. `choice` holds the player's decisions: indices they
 * switched on or off, and contradicting lines they picked over the saved or imported ones.
 */
export function planImport(saved: Entry[], incoming: Line[], color: 'w' | 'b', limit: number, choice: { on?: Set<number>; off?: Set<number>; prefer?: number[] } = {}): ImportPlan {
  const walkedIn = incoming.map((l) => walk(l));
  const items: ImportItem[] = incoming.map((line, i) => ({ line, state: 'new', on: false, replaces: [] }));
  // fixed states: illegal, no move of yours, already there (in the repertoire or in a longer imported line)
  const texts = incoming.map((l) => lineText(l));
  incoming.forEach((line, i) => {
    const plies = walkedIn[i];
    const it = items[i];
    if (!plies) { it.state = 'illegal'; it.note = 'Tiene una jugada no válida.'; return; }
    if (!plies.some((p) => p.turn === color)) { it.state = 'no_own'; it.note = 'No tiene ninguna jugada de tu color.'; return; }
    const inSaved = saved.find((s) => containedIn(line, s.line));
    if (inSaved) { it.state = 'exists'; it.note = lineText(inSaved.line) === texts[i] ? `Ya está: «${lineTitleOf(inSaved.line)}».` : `Ya está dentro de «${lineTitleOf(inSaved.line)}».`; return; }
    const longer = incoming.findIndex((o, j) => j !== i && (texts[j] === texts[i] ? j < i : texts[j].startsWith(texts[i] + ' ')));
    if (longer >= 0) { it.state = 'exists'; it.note = texts[longer] === texts[i] ? 'Repetida en el PGN.' : `Ya está dentro de «${lineTitleOf(incoming[longer])}».`; return; }
    it.replaces = saved.filter((s) => s.color === color && containedIn(s.line, line)).map((s) => s.id);
    if (it.replaces.length) it.state = 'extends';
  });

  const own = (plies: Ply[], c: 'w' | 'b') => plies.filter((p) => p.turn === c);
  const savedPlies = new Map(saved.map((s) => [s.id, walk(s.line) ?? []]));
  const clash = (a: Ply[], ca: 'w' | 'b', b: Ply[], cb: 'w' | 'b') => {
    const m = new Map(own(b, cb).map((p) => [p.key, p]));
    for (const p of own(a, ca)) { const q = m.get(p.key); if (q && q.uci !== p.uci) return { mine: p, other: q }; }
    return null;
  };

  const drop = new Set<string>();      // saved lines given up for a contradicting line the player picked
  const replaced = new Set<string>();  // saved lines that a chosen extension replaces
  const chosen: number[] = [];
  const total = () => saved.filter((s) => !drop.has(s.id) && !replaced.has(s.id)).length + chosen.length;
  const choose = (i: number) => { chosen.push(i); items[i].replaces.forEach((id) => replaced.add(id)); };
  const candidates = items.map((_, i) => i).filter((i) => items[i].state === 'new' || items[i].state === 'extends');
  const hits = (i: number) => {
    const p = walkedIn[i]!;
    const savedHit = saved
      .filter((s) => !drop.has(s.id) && !items[i].replaces.includes(s.id))
      .map((s) => ({ s, c: clash(p, color, savedPlies.get(s.id)!, s.color) }))
      .filter((x) => x.c);
    const inHit = chosen.map((j) => ({ j, c: clash(p, color, walkedIn[j]!, color) })).filter((x) => x.c);
    return { savedHit, inHit };
  };

  // 1. lines the player picked over contradicting ones: the latest pick wins, and saved lines in its way are dropped
  const picks = [...new Set((choice.prefer ?? []).filter((i) => candidates.includes(i)))].reverse();
  for (const i of picks) {
    const { savedHit, inHit } = hits(i);
    if (inHit.length) continue;
    savedHit.forEach((x) => drop.add(x.s.id));
    choose(i);
  }
  // 2. the rest in order: contradictions stay out; the others go in while there is room (or if switched on by hand)
  for (const i of candidates) {
    if (chosen.includes(i)) continue;
    const it = items[i];
    const { savedHit, inHit } = hits(i);
    if (savedHit.length || inHit.length) {
      const first = savedHit[0]?.c ?? inHit[0].c!;
      const otherName = savedHit.length ? lineTitleOf(savedHit[0].s.line) : lineTitleOf(incoming[inHit[0].j]);
      it.state = 'conflict';
      it.conflict = { label: first.mine.label, otherLabel: first.other.label, saved: savedHit.map((x) => x.s.id), incoming: inHit.map((x) => x.j) };
      it.note = `Aquí juegas ${first.mine.label}; en «${otherName}» juegas ${first.other.label}.`;
      continue;
    }
    if (choice.off?.has(i)) continue;
    const net = 1 - it.replaces.filter((id) => !replaced.has(id) && !drop.has(id)).length;
    if (net > 0 && total() + net > limit && !choice.on?.has(i)) continue;
    choose(i);
  }
  for (const i of chosen) items[i].on = true;
  return { items, drop: [...drop], total: total(), adding: chosen.length };
}
