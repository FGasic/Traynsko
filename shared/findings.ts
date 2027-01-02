/**
 * The back of a card: what came out of reviewing a game («Analizar con Trayner»), kept with the line it came from. In
 * front, what they know by heart; behind, where they went wrong and what the best move was. Shared by the app, which
 * finds it and draws it, and the server, which keeps it per account and repertoire.
 *
 * A finding belongs to the card (the line's fingerprint), like its emblem: if the line changes, it is another card.
 * Found again (same position, same move) in another game, it is the same finding, and it counts how many times.
 */
import { cyrb53 } from './atlas';
import type { Sign } from './review';

/**
 * `fault`: the player's first fault in a game. The others are from the first version of the review (1 January 2027)
 * and are only shown: a move that served against almost every answer, a natural one that failed, and the shot for a
 * natural mistake.
 */
export type FindingKind = 'fault' | 'typical' | 'trap' | 'chance';

export interface Finding {
  id: string;
  kind: FindingKind;
  card: string;
  /** the position: where the player went wrong (`fault`), or with the rival to move */
  base: string;
  /** the move it is about */
  u: string; san: string;
  /** the answer it is about (trap and chance) */
  at?: string;
  /** fault and trap: what goes instead */
  right?: string;
  /** fault: how it is written, the sign of the move played, both scores (played and best: centipawns, White's side) and their depth */
  rsan?: string; sign?: Sign; ev?: [number, number]; d?: number;
  /** fault: where pieces went in the lines after the best move («d7e5c4»), when it was clear */
  way?: string[];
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
  /** the last games it was found in: one that is opened again does not count twice */
  games?: string[];
}
/** What the app sends, with the game it comes from: the server sets the rest. */
export type NewFinding = Omit<Finding, 'id' | 'n' | 'first' | 'last' | 'games'> & { game?: string };

export const FINDINGS = { perCard: 12, total: 400, games: 12 };

const KINDS = new Set<FindingKind>(['fault', 'typical', 'trap', 'chance']);
const FAULTS = new Set<Sign>(['?!', '?', '??', 'x']);
const CARD = /^[0-9a-z]{16,32}$/;
const FEN = /^[1-8pnbrqkPNBRQK/]{15,71} [wb] (?:-|[KQkq]{1,4}) (?:-|[a-h][36]) \d{1,3} \d{1,3}$/;
const UCI = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const SQ = /^[a-h][1-8]$/;
const GAME = /^[0-9a-z]{6,16}$/;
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
  const f: NewFinding = { kind, card: r.card, base: r.base, u: r.u, san: r.san, v, elo: Math.round(elo), ...(by.length ? { by } : {}), ...(is(SQ, r.key) ? { key: r.key } : {}), ...(is(GAME, r.game) ? { game: r.game } : {}) };
  if (kind === 'fault') {
    const ev = Array.isArray(r.ev) && r.ev.length === 2 && r.ev.every((x) => Number.isInteger(x) && Math.abs(x as number) <= 100_000) ? (r.ev as [number, number]) : null;
    if (!is(UCI, r.right) || !is(SAN, r.rsan) || !FAULTS.has(r.sign as Sign) || !ev || !Number.isInteger(r.d) || (r.d as number) < 10 || (r.d as number) > 60) return null;
    const way = Array.isArray(r.way) ? r.way.filter((x): x is string => is(/^(?:[a-h][1-8]){2,7}$/, x)).slice(0, 2) : [];
    return { ...f, right: r.right, rsan: r.rsan, sign: r.sign as Sign, ev: [ev[0], ev[1]], d: r.d as number, ...(way.length ? { way } : {}) };
  }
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

/** A finding that comes back: the newest analysis stays, with its first day, and it counts once more if the game is another one. */
export function addFinding(had: Finding | null, { game, ...f }: NewFinding, day: string): Finding {
  const games = had?.games ?? [], again = !!had && !!game && games.includes(game), all = game && !again ? [...games, game].slice(-FINDINGS.games) : games;
  return { ...f, id: findingId(f), n: (had?.n ?? 0) + (again ? 0 : 1), first: had?.first ?? day, last: again ? had!.last : day, ...(all.length ? { games: all } : {}) };
}

/** A card's findings, the ones that come back most first, then the ones worth most. */
export function findingsOf(list: Finding[] | null | undefined, card: string): Finding[] {
  return (list ?? []).filter((f) => f.card === card).sort((a, b) => b.n - a.n || b.v - a.v);
}
