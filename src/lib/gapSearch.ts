/**
 * The search of «Variantes no consideradas»: by the omitted move (Ae2, Be2, 13.Tc1: Spanish or English letters),
 * by the opening's name along the way (Botvinnik, Cambio, D85) or by a sequence of moves from the start
 * (d4 Cf6 c4 g6 Cc3 d5 h4: every gap past that position). Pure.
 */
import { Chess } from 'chess.js';
import type { Gap } from '../../shared/coverage';
import { moveLabel, posKey } from '../../shared/repertoire';
import { fold, moveCandidates, sanMatches } from './picks';
import { tr } from '../../shared/tr';

interface MoveTerm { text: string; no?: number; side?: 'w' | 'b'; sans: string[] }

export type GapQuery =
  /** the position after these moves from the start: every gap whose way passes through it */
  | { kind: 'seq'; raw: string; key: string; labels: string[] }
  /** the omitted move is any of `moves`, and every word is in the names along the way */
  | { kind: 'terms'; raw: string; moves: MoveTerm[]; words: string[] };

/** Words that only say what kind of name it is, and a few Spanish names in the database's English. */
const SKIP = new Set(['variante', 'variacion', 'variation', 'defensa', 'defense', 'apertura', 'opening', 'sistema', 'system', 'linea', 'line', 'de', 'del', 'la', 'el', 'los', 'las', 'y', 'con', 'en']);
const SPANISH: Record<string, string> = { cambio: 'exchange', rusa: 'russian', ruso: 'russian', gambito: 'gambit', ataque: 'attack', caballos: 'knights', tres: 'three', india: 'indian', indio: 'indian', siciliana: 'sicilian', francesa: 'french', eslava: 'slav', inglesa: 'english', escocesa: 'scotch', italiana: 'italian', espanola: 'ruy lopez', holandesa: 'dutch', moderna: 'modern', clasica: 'classical', clasico: 'classical', acelerado: 'accelerated', acelerada: 'accelerated', hungaro: 'hungarian', hungara: 'hungarian' };

const NUMBERED = /^(?:(\d{1,3})(\.\.\.|…|\.))?(.+)$/;

/** The moves typed, played from the start (null if any is not a legal move there). */
function playFromStart(tokens: string[]): { key: string; labels: string[] } | null {
  const c = new Chess();
  const labels: string[] = [];
  for (const tok of tokens) {
    const body = /^[oO0]-[oO0]/.test(tok) ? tok : tok.match(NUMBERED)?.[3] ?? tok;
    const cands = moveCandidates(body);
    if (!cands) return null;
    const no = c.moveNumber(), turn = c.turn();
    let san: string | null = null;
    for (const s of cands) {
      try { san = c.move(s).san; break; } catch { /* the next reading */ }
    }
    if (!san) return null;
    labels.push(moveLabel(no, turn, san));
  }
  return { key: posKey(c), labels };
}

export function parseGapQuery(q: string): GapQuery | null {
  const raw = q.trim();
  if (!raw) return null;
  // "12. Be3" and "12... Be6" are one token
  const tokens = raw.replace(/(\d+)\s*(\.{1,3}|…)\s+(?=\S)/g, '$1$2').split(/[\s,]+/).filter(Boolean);
  if (tokens.length >= 2) {
    const seq = playFromStart(tokens);
    if (seq) return { kind: 'seq', raw, ...seq };
  }
  const moves: MoveTerm[] = [];
  const words: string[] = [];
  for (const tok of tokens) {
    const m: (string | undefined)[] | null = /^[oO0]-[oO0]/.test(tok) ? [tok, undefined, undefined, tok] : tok.match(NUMBERED);
    const sans = m ? moveCandidates(m[3] ?? '') : null;
    if (sans) { moves.push({ text: tok, no: m![1] ? Number(m![1]) : undefined, side: m![2] ? (m![2] === '.' ? 'w' : 'b') : undefined, sans }); continue; }
    const w = fold(tok).replace(/['’]/g, '');
    if (!w || SKIP.has(w)) continue;
    words.push(SPANISH[w] ?? w);
  }
  if (!moves.length && !words.length) return null;
  return { kind: 'terms', raw, moves, words };
}

/** The positions along a gap's way: the start, after each move, and after the omitted reply. */
export function gapKeys(g: Pick<Gap, 'start' | 'path' | 'uci'>): string[] {
  const keys: string[] = [];
  try {
    const c = new Chess(g.start);
    keys.push(posKey(c));
    for (const u of [...g.path, g.uci]) {
      c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
      keys.push(posKey(c));
    }
  } catch { /* a way that no longer replays keeps what it had */ }
  return keys;
}

/** What a gap is searched by: its positions, and the names along the way (openings by position, its chapters). */
export interface GapIndex { keys: Set<string>; text: string }

export function indexGap(g: Gap, names: Record<string, string> | null, chapters: string[] = []): GapIndex {
  const keys = gapKeys(g);
  const parts = chapters.slice();
  if (names) for (const k of keys) { const n = names[k]; if (n) parts.push(n.replace('|', ' ')); }
  return { keys: new Set(keys), text: fold(parts.join(' · ')) };
}

/** «13.Be2» → its number and side. */
function labelInfo(label: string): { no: number; side: 'w' | 'b' } | null {
  const m = label.match(/^(\d+)(\.\.\.|\.)/);
  return m ? { no: Number(m[1]), side: m[2] === '.' ? 'w' : 'b' } : null;
}

export function matchGap(g: Gap, ix: GapIndex, q: GapQuery): boolean {
  if (q.kind === 'seq') return ix.keys.has(q.key);
  if (q.moves.length) {
    const info = labelInfo(g.label);
    const hit = q.moves.some((t) => t.sans.some((s) => sanMatches(s, g.san))
      && (t.no === undefined || info?.no === t.no) && (!t.side || info?.side === t.side));
    if (!hit) return false;
  }
  return q.words.every((w) => ix.text.includes(w));
}

/** What the search was taken as, for the line under the box. */
export function describeQuery(q: GapQuery): string {
  if (q.kind === 'seq') return tr('Tras {0}', q.labels.map((l, i) => (i > 0 && l.includes('...') ? l.slice(l.indexOf('...') + 3) : l)).join(' '));
  const parts: string[] = [];
  if (q.moves.length) parts.push(tr('jugada {0}', q.moves.map((m) => m.text).join(tr(' o '))));
  if (q.words.length) parts.push(tr('nombre «{0}»', q.words.join(' ')));
  const s = parts.join(', ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}
