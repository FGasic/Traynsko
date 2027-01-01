/**
 * The back of a card: what the player understood in a post mortem («Analizar con Trayner»), kept with the line it
 * came from. In front, what they know by heart; behind, what they understand. Shared by the app, which finds it and
 * draws it, and the server, which keeps it per account and repertoire.
 *
 * A finding belongs to the card (the line's fingerprint), like its emblem: if the line changes, it is another card.
 * Found again (same position, same move), it is the same finding, and it counts how many times.
 */
import { cyrb53 } from './atlas';

/** A move that serves against almost every answer, a natural one that fails, or the shot for a natural mistake. */
export type FindingKind = 'typical' | 'trap' | 'chance';

export interface Finding {
  id: string;
  kind: FindingKind;
  card: string;
  /** the position, with the rival to move */
  base: string;
  /** the move it is about */
  u: string; san: string;
  /** the answer it is about (trap and chance) */
  at?: string;
  /** trap: what goes instead */
  right?: string;
  /** trap: points it gives up; chance: points it wins */
  l?: number;
  /** typical: the verdict against each answer, good ones first: o serves, h yields, n fails, - nothing to take */
  marks?: string;
  /** typical: the answers that ask for another move, and which one */
  ask?: [string, string][];
  /** typical: the move that usually follows, and how it is written */
  next?: [string, string];
  /** where the pieces that decide it stand, and the square it is about */
  by?: string[];
  key?: string;
  /** what knowing it is worth, in points each time, and the level of the rival */
  v: number;
  elo: number;
  /** times found, and the days of the first and the last one */
  n: number;
  first: string;
  last: string;
}
/** What the app sends: the server sets the rest. */
export type NewFinding = Omit<Finding, 'id' | 'n' | 'first' | 'last'>;

export const FINDINGS = { perCard: 12, total: 400 };

const KINDS = new Set<FindingKind>(['typical', 'trap', 'chance']);
const CARD = /^[0-9a-z]{16,32}$/;
const FEN = /^[1-8pnbrqkPNBRQK/]{15,71} [wb] (?:-|[KQkq]{1,4}) (?:-|[a-h][36]) \d{1,3} \d{1,3}$/;
const UCI = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const SQ = /^[a-h][1-8]$/;
const SAN = /^(?:O-O(?:-O)?|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?)[+#]?$/;
const is = (re: RegExp, v: unknown): v is string => typeof v === 'string' && re.test(v);
const num = (v: unknown, min: number, max: number) => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? Math.round(v * 10) / 10 : null);

/** The same card, position, answer and move: the same finding. */
export const findingId = (f: Pick<Finding, 'card' | 'base' | 'kind' | 'at' | 'u'>) => cyrb53([f.card, f.base.split(' ').slice(0, 4).join(' '), f.kind, f.at ?? '', f.u].join('|'), 5);

/** Validate untrusted input. Null when it is not a finding. */
export function cleanFinding(raw: unknown): NewFinding | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const kind = r.kind as FindingKind, v = num(r.v, 0, 100), elo = num(r.elo, 800, 3600);
  if (!KINDS.has(kind) || !is(CARD, r.card) || !is(FEN, r.base) || !is(UCI, r.u) || !is(SAN, r.san) || v === null || elo === null) return null;
  const by = Array.isArray(r.by) ? r.by.filter((x): x is string => is(SQ, x)).slice(0, 3) : [];
  const f: NewFinding = { kind, card: r.card, base: r.base, u: r.u, san: r.san, v, elo: Math.round(elo), ...(by.length ? { by } : {}), ...(is(SQ, r.key) ? { key: r.key } : {}) };
  if (kind === 'typical') {
    if (!is(/^[ohn-]{1,7}$/, r.marks)) return null;
    f.marks = r.marks;
    const ask = Array.isArray(r.ask) ? r.ask.filter((x): x is [string, string] => Array.isArray(x) && x.length === 2 && is(UCI, x[0]) && is(UCI, x[1])).slice(0, 7) : [];
    if (ask.length) f.ask = ask;
    if (Array.isArray(r.next) && is(UCI, r.next[0]) && is(SAN, r.next[1])) f.next = [r.next[0], r.next[1]];
    return f;
  }
  const l = num(r.l, 0, 100);
  if (!is(UCI, r.at) || l === null) return null;
  f.at = r.at; f.l = l;
  if (kind === 'trap') { if (!is(UCI, r.right)) return null; f.right = r.right; }
  return f;
}

/** A finding that comes back: the newest analysis stays, with its first day, and it counts once more. */
export function addFinding(had: Finding | null, f: NewFinding, day: string): Finding {
  return { ...f, id: findingId(f), n: (had?.n ?? 0) + 1, first: had?.first ?? day, last: day };
}

/** A card's findings, the ones that come back most first, then the ones worth most. */
export function findingsOf(list: Finding[] | null | undefined, card: string): Finding[] {
  return (list ?? []).filter((f) => f.card === card).sort((a, b) => b.n - a.n || b.v - a.v);
}
