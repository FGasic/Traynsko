/**
 * «Variantes no consideradas»: the opponent's replies a repertoire does not cover, measured against Lichess's
 * opening explorer (master games and Lichess players), within the repertoire's own context.
 *
 *  - The **door**: analysis starts where all the lines of the repertoire (of one colour) stop sharing moves, so
 *    nothing before it counts (a Grünfeld repertoire is not asked about 1.e4). The owner may move it by hand.
 *  - Only positions inside the lines, with the opponent to move: past the end of a line the chosen theory ends.
 *  - A reply is covered if the repertoire plays it, or reaches a position the repertoire has (a transposition).
 *    Replies that come back to the repertoire («Transpone»: a move of the player's own lands in one of its positions;
 *    or, following the player's most played move and **every** reply of the opponent's that counts, up to three
 *    moves of the player's, each comes back), or whose position is in another repertoire of the player's of the
 *    same colour, are shown apart (grey). The replies on the way that don't come back are the gaps, where they are.
 *  - The **reference** of a position (`refOf`), the same as the line builder's guide: masters from 30 games, else
 *    Lichess from 30; under that, the one with more games from 8, marked «pocas partidas».
 *  - Relevant: at least 10 % of the games of the position (and a few games). The **reach** (how likely the
 *    position is, from the door, given the opponent's choices) orders the list, and decides which positions are
 *    left out when a repertoire has more than an analysis takes (the least likely); it never hides anything
 *    analysed: if the repertoire includes a position, its owner already decided it matters.
 *  - **Brecha**: the reply is the most played in the position, or more played than one the repertoire covers.
 *    **Grieta**: relevant, without that inversion.
 *
 * Pure: the browser fetches the explorer's answers (through the server) and hands them in.
 */
import { Chess } from 'chess.js';
import { moveLabel, posKey, START_FEN, traceLine, type TraceStep } from './repertoire';
import type { Line } from './types';

export type CovDb = 'masters' | 'lichess';

export const COVERAGE = {
  /** a reply is relevant from this part of the games of its position */
  relevant: 0.1,
  /** the lines' chances and theory: a position counts in a database from this many games (masters first) */
  minNode: { masters: 10, lichess: 50 } as Record<CovDb, number>,
  /** a reply counts in a database from this many games */
  minMove: { masters: 3, lichess: 10 } as Record<CovDb, number>,
  /** the reference of a position (`refOf`): masters from this many games, else Lichess from this many */
  refNode: 30,
  /** under `refNode` in both, the database with more games still judges the position from this many («pocas partidas») */
  thinNode: 8,
  /** …and a reply counts there from this many games */
  thinMove: 3,
  /** most positions asked about in one analysis (the most likely first) */
  maxNodes: 800,
  /** most positions a plan keeps (a safety bound for huge repertoires; the closest to the door) */
  planNodes: 6000,
  /** following a reply out of the repertoire: up to this many moves of the player's to come back to it */
  followOwn: 3,
  /** most positions off the repertoire asked about to follow them (the most likely replies first) */
  followNodes: 800,
  /** …a round at most, so the most likely replies are followed to the end before the rest start */
  followRound: 150,
  /** an analysis is redone after this long (the databases change) */
  resultDays: 30,
  /** most replies one repertoire may keep ignored */
  ignoredMax: 300,
};

/** One database's answer for a position (the server's `ExplorerData`, structurally). */
export interface CovDbAnswer { white: number; draws: number; black: number; moves: { uci: string; san: string; white: number; draws: number; black: number }[] }
export interface CovAnswer { masters: CovDbAnswer | null; lichess: CovDbAnswer | null }

/** A line to analyse, with its chapter. */
export interface CovLine { id: string; repId: string; repName: string; color: 'w' | 'b'; line: Pick<Line, 'fen' | 'uci'> }

type Step = TraceStep;
interface Traced { l: CovLine; li: number; start: string; steps: Step[]; endKey: string; endFen: string }

/** The position before each move of a line, and the one at its end (null if a move is illegal). `li`: its index. */
function trace(l: CovLine, li: number): Traced | null {
  const t = traceLine(l.line);
  return t ? { l, li, ...t } : null;
}
const keyAt = (t: Traced, i: number) => (i < t.steps.length ? t.steps[i].key : t.endKey);
const fenAt = (t: Traced, i: number) => (i < t.steps.length ? t.steps[i].fen : t.endFen);

/** Where analysis starts for one colour of the repertoire. */
export interface DoorInfo {
  color: 'w' | 'b';
  /** the door's position (null: none can be deduced — a single line — and none was chosen) */
  key: string | null;
  fen: string | null;
  /** moves from the start to the door («1.d4», «1...Nf6», …), and their UCI */
  labels: string[];
  path: string[];
  start: string;
  /** chosen by the owner (else deduced: the trunk all the lines share) */
  manual: boolean;
  /** a door was chosen, but no line goes through it any more: the deduced one is used */
  lost: boolean;
  /** lines analysed from the door */
  lines: number;
}

/** A position inside the lines, from the door on, with the opponent to move. */
export interface CovNode {
  key: string;
  fen: string;
  color: 'w' | 'b';
  /** moves from the start of a line (the shortest way found) */
  start: string;
  path: string[];
  labels: string[];
  /** how many of those labels come before the door */
  doorAt: number;
  /** the replies the repertoire covers here (uci → SAN and label) */
  covered: Map<string, { san: string; label: string }>;
  /** chapters whose lines go through it */
  repIds: Set<string>;
  /** plies from the start (the least among the lines) */
  depth: number;
}

export interface CoveragePlan {
  doors: DoorInfo[];
  /** positions to ask the explorer about, the closest to the door first (`coverageQueue` says which go next) */
  nodes: CovNode[];
  /** more positions than a plan keeps (the farthest are left out) */
  truncated: boolean;
  /** every position of the repertoire, per colour (transpositions land in any of them) */
  positions: Record<'w' | 'b', Set<string>>;
  /** each line with its door index, and where each position of the opponent's appears in them (internal) */
  runs: { t: Traced; from: number }[];
  occ: Map<string, { r: number; i: number }[]>;
  nodeOf: Map<string, CovNode>;
}

/**
 * Lines → doors and the positions to ask about. `doors` holds the owner's chosen door per colour (a position
 * key), if any.
 */
const plans: { sig: string; plan: CoveragePlan }[] = [];
/** What a set of lines and doors gives: equal inputs give the same (read-only) plan. */
function linesSig(lines: CovLine[], doors: Partial<Record<'w' | 'b', string | null>>): string {
  return `${doors.w ?? ''}#${doors.b ?? ''}\n${lines.map((l) => `${l.id}|${l.repId}|${l.repName}|${l.color}|${l.line.fen ?? ''}|${l.line.uci}`).join('\n')}`;
}

export function planCoverage(lines: CovLine[], doors: Partial<Record<'w' | 'b', string | null>> = {}): CoveragePlan {
  const sig = linesSig(lines, doors);
  const hit = plans.find((p) => p.sig === sig);
  if (hit) return hit.plan;
  const plan = makePlan(lines, doors);
  plans.unshift({ sig, plan });
  plans.length = Math.min(plans.length, 4);
  return plan;
}

function makePlan(lines: CovLine[], doors: Partial<Record<'w' | 'b', string | null>>): CoveragePlan {
  const traced = lines.map(trace).filter((t): t is Traced => !!t && t.steps.length > 0);
  const positions: Record<'w' | 'b', Set<string>> = { w: new Set(), b: new Set() };
  for (const t of traced) {
    const set = positions[t.l.color];
    for (const s of t.steps) set.add(s.key);
    set.add(t.endKey);
  }
  const outDoors: DoorInfo[] = [];
  const runs: { t: Traced; from: number }[] = [];
  for (const color of ['w', 'b'] as const) {
    const group = traced.filter((t) => t.l.color === color);
    if (!group.length) continue;
    // the deduced door: the end of the trunk every line shares (same start, same first moves)
    let auto: { from: number; ref: Traced } | null = null;
    if (group.length > 1 && group.every((t) => t.start === group[0].start)) {
      let n = group[0].steps.length;
      for (const t of group) {
        let i = 0;
        while (i < n && i < t.steps.length && t.steps[i].uci === group[0].steps[i].uci) i++;
        n = i;
      }
      auto = { from: n, ref: group[0] };
    }
    const chosen = doors[color] ?? null;
    let manualRuns: { t: Traced; from: number }[] = [];
    if (chosen) {
      for (const t of group) {
        for (let i = 0; i <= t.steps.length; i++) if (keyAt(t, i) === chosen) { manualRuns.push({ t, from: i }); break; }
      }
    }
    const manual = manualRuns.length > 0;
    const colorRuns = manual ? manualRuns : auto ? group.map((t) => ({ t, from: auto!.from })) : [];
    runs.push(...colorRuns);
    const ref = manual ? manualRuns.reduce((a, b) => (b.from < a.from ? b : a)) : auto ? { t: auto.ref, from: auto.from } : null;
    outDoors.push({
      color,
      key: ref ? keyAt(ref.t, ref.from) : null,
      fen: ref ? fenAt(ref.t, ref.from) : null,
      labels: ref ? ref.t.steps.slice(0, ref.from).map((s) => s.label) : [],
      path: ref ? ref.t.steps.slice(0, ref.from).map((s) => s.uci) : [],
      start: ref ? ref.t.start : START_FEN,
      manual,
      lost: !!chosen && !manual,
      lines: colorRuns.length,
    });
  }
  // the opponent's positions from the door on
  const nodeOf = new Map<string, CovNode>();
  const occ = new Map<string, { r: number; i: number }[]>();
  for (const [r, { t, from }] of runs.entries()) {
    const color = t.l.color;
    for (let i = from; i < t.steps.length; i++) {
      const s = t.steps[i];
      if (s.turn === color) continue;
      const o = occ.get(s.key);
      if (!o) occ.set(s.key, [{ r, i }]); else if (o[o.length - 1].r !== r) o.push({ r, i });
      let n = nodeOf.get(s.key);
      if (!n || i < n.depth) {
        const prev = n;
        n = {
          key: s.key, fen: s.fen, color, start: t.start,
          path: t.steps.slice(0, i).map((x) => x.uci), labels: t.steps.slice(0, i).map((x) => x.label), doorAt: from,
          covered: prev?.covered ?? new Map(), repIds: prev?.repIds ?? new Set(), depth: i,
        };
        nodeOf.set(s.key, n);
      }
      if (!n.covered.has(s.uci)) n.covered.set(s.uci, { san: s.san, label: s.label });
      n.repIds.add(t.l.repId);
    }
  }
  const all = [...nodeOf.values()].sort((a, b) => a.depth - b.depth || (a.key < b.key ? -1 : 1));
  return { doors: outDoors, nodes: all.slice(0, COVERAGE.planNodes), truncated: all.length > COVERAGE.planNodes, positions, runs, occ, nodeOf };
}

/**
 * Where each line starts to count for the repertoire's analyses (index of the door's position in the line), aligned
 * with `lines`: the door's index for lines through it; 0 when a colour has no door (a single line); null for a
 * line that does not reach a door chosen by hand (it is left out).
 */
export function doorFrom(lines: CovLine[], doors: Partial<Record<'w' | 'b', string | null>> = {}): (number | null)[] {
  const plan = planCoverage(lines, doors);
  const at = new Map(plan.runs.map((r) => [r.t.li, r.from]));
  const hasDoor = new Set(plan.doors.filter((d) => d.key).map((d) => d.color));
  return lines.map((l, i) => at.get(i) ?? (hasDoor.has(l.color) ? null : 0));
}

/** A short fingerprint of a line of a colour (to tell which lines changed since the last «Depuración»). */
export function lineFp(color: 'w' | 'b', line: Pick<Line, 'fen' | 'uci'>): string {
  const text = `${color}|${(line.fen ?? '').split(' ').slice(0, 4).join(' ')}|${line.uci.trim()}`;
  let h1 = 0x811c9dc5, h2 = 5381;
  for (let i = 0; i < text.length; i++) {
    h1 = Math.imul(h1 ^ text.charCodeAt(i), 16777619) >>> 0;
    h2 = (Math.imul(h2, 33) + text.charCodeAt(i)) >>> 0;
  }
  return h1.toString(36) + h2.toString(36);
}

/**
 * The rules a depuración follows (how the order candidates are found, what it adds per line). A depuración from
 * older rules is incomplete: one more is allowed, and worth it. 2: only quiet changes of order (`quietSwap`).
 * 3: changes of order of one move, checked against the rival's replies too; a reply nobody played counts as half a
 * game (no line's chance is 0). 4: «Variantes no consideradas» judged with the guide's reference (`refOf`, with
 * «pocas partidas»), transpositions only with a move of the player's own, and the most likely positions first.
 * 5: a reply out of the repertoire is followed with the databases' moves (`follow`): if it comes back, it is not a
 * gap (5.cxd5 Nxd5 6.e4 Nxc3 7.bxc3 in a Grünfeld with the Exchange); the replies on the way that don't are.
 */
export const DEP_RULES = 5;

/** What the last «Depuración» is about, kept on the server for everyone with access. */
export interface Depuration {
  v: 1;
  /** `DEP_RULES` when it was made (missing: 1) */
  rules?: number;
  /** content version, when, and who */
  ver: number;
  at: string;
  by: string;
  /** fingerprints of the lines it analysed, and the doors it used (the chosen ones, by colour) */
  lines: string[];
  doors: DoorInfo[];
  doorKeys: Partial<Record<'w' | 'b', string>>;
  /** «Variantes no consideradas» (null: Lichess could not be asked) */
  coverage: { gaps: Gap[]; analysed: number; withoutData: number; truncated: boolean } | null;
  /** per line (by fingerprint): how likely it is and how its last position is worth, for sorting the Biblioteca */
  stats?: Record<string, LineStat>;
}

/**
 * A line's data for the Biblioteca: `p`, how likely the opponent plays it from the door (the product of the shares
 * of the opponent's moves in it; null without data); `e`, Stockfish's score of its last position from the player's
 * side, in centipawns (null if it could not be worked out).
 */
export interface LineStat {
  p: number | null;
  e: number | null;
  /** each of the player's moves against the masters' games: `m` the main move, `a` another the masters play (the
   *  repertoire's own choice), `n` none of them played it (a novelty there), `-` too few games to tell */
  t?: string;
  /** master games that reach the line's last position the masters know */
  g?: number | null;
}

/** The marks of `LineStat.t`. */
export const THEORY_MARK = /^[man-]{0,300}$/;

/**
 * How a line's own moves stand against the masters' games (`masters`: their answer for each position, by key):
 * see `LineStat.t`; and the master games that reach its last known position.
 */
export function lineTheory(color: 'w' | 'b', line: Pick<Line, 'fen' | 'uci'>, masters: Map<string, CovDbAnswer | null | undefined>): { t: string; g: number | null } {
  const tr = traceLine(line);
  if (!tr) return { t: '', g: null };
  let t = '', g: number | null = null;
  for (const s of tr.steps) {
    if (s.turn !== color) continue;
    const d = masters.get(s.key);
    if (!d || total(d) < COVERAGE.minNode.masters) { t += '-'; continue; }
    const top = Math.max(0, ...d.moves.map(gamesOf));
    const m = d.moves.find((x) => x.uci === s.uci);
    const n = m ? gamesOf(m) : 0;
    t += !n ? 'n' : n >= top ? 'm' : 'a';
    if (n) g = n;
  }
  return { t, g };
}

/**
 * Each line's weight in its repertoire, aligned with `ps` (their chances, of one colour): its chance against the sum of
 * all of them, so that the lines add up to 100 %. Null without a chance.
 */
export function lineShares(ps: (number | null | undefined)[]): (number | null)[] {
  const sum = ps.reduce<number>((n, p) => n + (typeof p === 'number' && isFinite(p) && p > 0 ? p : 0), 0);
  return ps.map((p) => (typeof p === 'number' && isFinite(p) && sum > 0 ? Math.max(0, p) / sum : null));
}

/** The most a stored score may be (a mate is ±100000 minus the moves to it). */
export const STAT_MAX_CP = 100000;

/**
 * How likely each line is, aligned with `lines`: from its door to its end, the product of the share of each of the
 * opponent's moves in its position (masters, or Lichess games where masters have too few; positions without data
 * count as certain, a move no one played as half a game, so that no line is 0 and they can still be compared). Null
 * for a line out of the analysis or without any data.
 */
export function lineChances(plan: CoveragePlan, lines: CovLine[], answers: Map<string, CovAnswer>): (number | null)[] {
  const out: (number | null)[] = lines.map(() => null);
  // the opponent's moves the repertoire takes up at each of the opponent's positions (per colour)
  const takes = new Map<string, Set<string>>();
  for (const { t, from } of plan.runs) {
    for (let i = from; i < t.steps.length; i++) {
      const s = t.steps[i];
      if (s.turn === t.l.color) continue;
      const k = `${t.l.color}|${s.key}`;
      let set = takes.get(k);
      if (!set) takes.set(k, (set = new Set()));
      set.add(s.uci);
    }
  }
  for (const { t, from } of plan.runs) {
    let p = 1, known = false;
    for (let i = from; i < t.steps.length; i++) {
      const s = t.steps[i];
      if (s.turn === t.l.color) continue;
      const a = answers.get(s.key);
      const base = baseOf(a);
      // without games to go by, the lines leaving the position share its weight evenly
      if (!base) { p /= takes.get(`${t.l.color}|${s.key}`)?.size || 1; continue; }
      const d = a![base]!;
      const m = d.moves.find((x) => x.uci === s.uci);
      p *= m ? (m.white + m.draws + m.black) / total(d) : 0.5 / (total(d) + 0.5);
      known = true;
    }
    if (known) out[t.li] = Number(p.toPrecision(6));
  }
  return out;
}

/** Whether the repertoire is depurated: never, up to date, or with lines (or a door) changed since. */
/** A «Depuración» with everything a new one would add: Lichess's answers and every line's chance and score. */
export const depurationComplete = (dep: Pick<Depuration, 'coverage' | 'stats' | 'lines' | 'rules'>) =>
  (dep.rules ?? 1) >= DEP_RULES && !!dep.coverage && !!dep.stats && dep.lines.every((f) => !!dep.stats![f] && dep.stats![f].t !== undefined);

/**
 * `incomplete`: the last one is up to date but lacks something a new one adds (Lichess could not be asked, or it is
 * from before the lines' chance and score): one more «Depuración» is worth it.
 */
export function depurationState(dep: Depuration | null, lines: CovLine[], doors: Partial<Record<'w' | 'b', string | null>>): { state: 'none' | 'ok' | 'pending'; changed: number; doorChanged: boolean; incomplete: boolean } {
  if (!dep) return { state: 'none', changed: 0, doorChanged: false, incomplete: false };
  const now = new Set(lines.map((l) => lineFp(l.color, l.line)));
  const then = new Set(dep.lines);
  let changed = 0;
  for (const f of now) if (!then.has(f)) changed++;
  for (const f of then) if (!now.has(f)) changed++;
  const doorChanged = (doors.w ?? '') !== (dep.doorKeys?.w ?? '') || (doors.b ?? '') !== (dep.doorKeys?.b ?? '');
  const incomplete = !depurationComplete(dep);
  return { state: changed || doorChanged || incomplete ? 'pending' : 'ok', changed, doorChanged, incomplete };
}

/** Whether a «Depuración» would change anything: never done, lines or doors changed, or the last one incomplete. */
export const needsDepuration = (dep: Depuration | null, lines: CovLine[], doors: Partial<Record<'w' | 'b', string | null>>) =>
  depurationState(dep, lines, doors).state !== 'ok';

const total = (d: CovDbAnswer | null | undefined) => (d ? d.white + d.draws + d.black : 0);
const gamesOf = (m: { white: number; draws: number; black: number }) => m.white + m.draws + m.black;

/** The database a position is judged with: masters when they have enough games, else Lichess (null: neither). */
export function baseOf(a: CovAnswer | null | undefined): CovDb | null {
  if (!a) return null;
  if (total(a.masters) >= COVERAGE.minNode.masters) return 'masters';
  if (total(a.lichess) >= COVERAGE.minNode.lichess) return 'lichess';
  return null;
}

/**
 * The reference a position is judged with in «Variantes no consideradas» and in the line builder's guide: masters
 * from `refNode` games, else Lichess from `refNode`; under that in both, the one with more games from `thinNode`
 * (`thin`: «pocas partidas»). Null: neither has enough.
 */
export function refOf(a: CovAnswer | null | undefined): { db: CovDb; thin: boolean } | null {
  if (!a) return null;
  const m = total(a.masters), l = total(a.lichess);
  if (m >= COVERAGE.refNode) return { db: 'masters', thin: false };
  if (l >= COVERAGE.refNode) return { db: 'lichess', thin: false };
  const db: CovDb = m >= l ? 'masters' : 'lichess';
  return Math.max(m, l) >= COVERAGE.thinNode ? { db, thin: true } : null;
}

/**
 * Whether a reply with `games` of `tot` games in database `db` counts («relevant»): a tenth of the games and a few
 * of them. `thin`: the position is judged with few games (`refOf`).
 */
export function replyCounts(db: CovDb, games: number, tot: number, thin = false): boolean {
  if (thin) return tot >= COVERAGE.thinNode && games >= COVERAGE.thinMove && games / tot >= COVERAGE.relevant;
  return tot >= COVERAGE.refNode && games >= COVERAGE.minMove[db] && games / tot >= COVERAGE.relevant;
}

/** A move's record in a database: its games, and how they ended. */
export interface MoveRecord { san: string; games: number; white: number; draws: number; black: number }

/** Each move's games in an answer, by standard UCI, worked out once per answer. */
const movesCache = new WeakMap<CovDbAnswer, Map<string, MoveRecord>>();
function movesIn(fen: string, d: CovDbAnswer | null | undefined): Map<string, MoveRecord> {
  if (!d) return new Map();
  let m = movesCache.get(d);
  if (!m) { m = movesOf(new Chess(fen), d); movesCache.set(d, m); }
  return m;
}

/** A database's games in a position (0 without an answer). */
export const dbGames = (d: CovDbAnswer | null | undefined) => total(d);

/** One move's games (standard UCI: castling as the king's move) in a database's answer for the position `fen`. */
export const moveGames = (fen: string, d: CovDbAnswer | null | undefined, uci: string) => movesIn(fen, d).get(uci)?.games ?? 0;

/** One move's record (null: not in the answer), and every move's, by standard UCI. */
export const moveRecord = (fen: string, d: CovDbAnswer | null | undefined, uci: string): MoveRecord | null => movesIn(fen, d).get(uci) ?? null;
export const moveRecords = (fen: string, d: CovDbAnswer | null | undefined): Map<string, MoveRecord> => movesIn(fen, d);

/**
 * How likely a position can still turn out to be, from the door: on the best way the lines take to it, the product
 * of the shares of the opponent's moves already known (an unknown one counts as certain, so this is an upper bound).
 * Null: every way passes an earlier position of the opponent's that the databases barely know (not worth asking).
 */
export function nodeBound(plan: CoveragePlan, key: string, answers: Map<string, CovAnswer>): number | null {
  const list = plan.occ.get(key);
  if (!list) return 1;
  let best: number | null = null;
  for (const { r, i } of list) {
    const { t, from } = plan.runs[r];
    let p = 1;
    for (let j = from; j < i && p > 0; j++) {
      const s = t.steps[j];
      if (s.turn === t.l.color) continue;
      const a = answers.get(s.key);
      if (!a) continue;
      const ref = refOf(a);
      if (!ref) { p = -1; break; }
      const d = a[ref.db]!;
      const g = movesIn(s.fen, d).get(s.uci)?.games ?? 0;
      p *= g ? g / total(d) : 0.5 / (total(d) + 0.5);
    }
    if (p >= 0 && (best === null || p > best)) best = p;
  }
  return best;
}

/**
 * Whether a position is still worth asking about: some line reaches it without passing an earlier position of the
 * opponent's (from the door) that the databases barely know. Positions not answered yet don't rule anything out.
 */
export const nodeAlive = (plan: CoveragePlan, key: string, answers: Map<string, CovAnswer>): boolean => nodeBound(plan, key, answers) !== null;

/**
 * `nodeBound` for every position at once, in one walk of the lines (a position missing is not worth asking about).
 */
function nodeBounds(plan: CoveragePlan, answers: Map<string, CovAnswer>): Map<string, number> {
  const out = new Map<string, number>();
  for (const { t, from } of plan.runs) {
    let p = 1;
    for (let i = from; i < t.steps.length; i++) {
      const s = t.steps[i];
      if (s.turn === t.l.color) continue;
      if ((out.get(s.key) ?? -1) < p) out.set(s.key, p);
      const a = answers.get(s.key);
      if (!a) continue;
      const ref = refOf(a);
      if (!ref) break;   // past a position the databases barely know, this way is not followed
      const d = a[ref.db]!;
      const g = movesIn(s.fen, d).get(s.uci)?.games ?? 0;
      p *= g ? g / total(d) : 0.5 / (total(d) + 0.5);
    }
  }
  return out;
}

/**
 * Where an analysis stands: the positions worth asking about, those already answered, and the ones still to ask,
 * the most likely first (by `nodeBound`; the closest to the door on a tie, so a position always comes before the
 * ones past it). An analysis asks `COVERAGE.maxNodes` at most: what it leaves out are the least likely.
 */
export function coverageQueue(plan: CoveragePlan, answers: Map<string, CovAnswer>): { alive: number; answered: number; next: CovNode[] } {
  const bounds = nodeBounds(plan, answers);
  const next: { n: CovNode; b: number }[] = [];
  let alive = 0, answered = 0;
  for (const n of plan.nodes) {
    const b = bounds.get(n.key);
    if (b === undefined) continue;
    alive++;
    if (answers.has(n.key)) answered++;
    else next.push({ n, b });
  }
  next.sort((x, y) => y.b - x.b || x.n.depth - y.n.depth || (x.n.key < y.n.key ? -1 : 1));
  return { alive, answered, next: next.map((x) => x.n) };
}

/** A reply the repertoire does not cover. */
export interface Gap {
  /** `position|uci`: what «Ignorar» keeps */
  id: string;
  level: 'brecha' | 'grieta' | 'transpone' | 'elsewhere';
  /** for `elsewhere`: the other repertoire's name */
  where?: string;
  color: 'w' | 'b';
  /** the position (opponent to move) and how to reach it from the start */
  key: string;
  fen: string;
  start: string;
  path: string[];
  labels: string[];
  /** how many of those labels come before the door */
  doorAt: number;
  uci: string;
  san: string;
  label: string;
  /** the database its level comes from, and its share and games there */
  base: CovDb;
  share: number;
  games: number;
  masters: { share: number; games: number } | null;
  lichess: { share: number; games: number } | null;
  /** what the repertoire plays here instead, with its share in `base` */
  covered: { uci: string; san: string; label: string; share: number | null }[];
  /** how likely this reply is from the door: the opponent's choices on the way × its share */
  reach: number;
  repIds: string[];
  /** the position is judged with few games («pocas partidas», `refOf`) */
  thin?: true;
  /** «Transpone»: the way back to the repertoire, by the most played moves («5...Nxd5 6.e4 Nxc3 7.bxc3») */
  via?: string;
  /** «Transpone» except these replies of the opponent's on the way, listed as gaps of their own («6.Bd2») */
  open?: string[];
}

export interface CoverageResult {
  doors: DoorInfo[];
  /** brechas, then grietas (each by reach), then the grey ones */
  gaps: Gap[];
  /** positions answered and judged, and those the databases barely know */
  analysed: number;
  withoutData: number;
  truncated: boolean;
}

const LEVEL_ORDER: Record<Gap['level'], number> = { brecha: 0, grieta: 1, transpone: 2, elsewhere: 3 };

/** A database move's standard UCI in a position (the explorer writes castling as king takes rook: e1h1). */
type Legal = { from: string; to: string; promotion?: string; san: string }[];
function stdUci(c: Chess, m: { uci: string; san: string }, legal: Legal = c.moves({ verbose: true })): string | null {
  const bySan = legal.find((x) => x.san === m.san);
  if (bySan) return bySan.from + bySan.to + (bySan.promotion ?? '');
  const castle: Record<string, string> = { e1h1: 'e1g1', e1a1: 'e1c1', e8h8: 'e8g8', e8a8: 'e8c8' };
  const u = castle[m.uci] && c.get(m.uci.slice(0, 2) as any)?.type === 'k' ? castle[m.uci] : m.uci;
  const byUci = legal.find((x) => x.from + x.to + (x.promotion ?? '') === u);
  return byUci ? u : null;
}

/** Each move's games in one database, by standard UCI. */
function movesOf(c: Chess, d: CovDbAnswer | null): Map<string, MoveRecord> {
  const out = new Map<string, MoveRecord>();
  if (!d?.moves.length) return out;
  const legal = c.moves({ verbose: true });   // once for every move of the answer
  for (const m of d.moves) {
    const u = stdUci(c, m, legal);
    if (!u) continue;
    const prev = out.get(u);
    out.set(u, { san: prev?.san ?? m.san, games: (prev?.games ?? 0) + gamesOf(m), white: (prev?.white ?? 0) + m.white, draws: (prev?.draws ?? 0) + m.draws, black: (prev?.black ?? 0) + m.black });
  }
  return out;
}

/**
 * «Transpone»: after the opponent's reply (`d`, the player to move), a move of the player's own that lands in a
 * position of the repertoire («4...d5»), or null. Only the player's own move: a way back that needs the opponent's
 * cooperation is not one (they may not give it).
 */
/** The squares of one side's pieces in a position key («.» elsewhere): a move of the other side leaves them be, or takes one. */
function sideSig(key: string, side: 'w' | 'b'): string {
  let out = '';
  for (const ch of key.slice(0, key.indexOf(' '))) {
    if (ch === '/') continue;
    if (ch >= '1' && ch <= '8') out += '.'.repeat(Number(ch));
    else out += (ch === ch.toUpperCase()) === (side === 'w') ? ch : '.';
  }
  return out;
}
/**
 * For each set of the repertoire's positions: those with the opponent to move, by the opponent's pieces (and the
 * player's pieces in each).
 */
const sigIndex = new WeakMap<Set<string>, Map<string, string[]>>();
function opponentSigs(known: Set<string>, player: 'w' | 'b'): Map<string, string[]> {
  let m = sigIndex.get(known);
  if (!m) {
    m = new Map();
    const rival = player === 'w' ? 'b' : 'w';
    for (const k of known) {
      if (k.split(' ')[1] !== rival) continue;
      const r = sideSig(k, rival);
      const list = m.get(r);
      if (list) list.push(sideSig(k, player)); else m.set(r, [sideSig(k, player)]);
    }
    sigIndex.set(known, m);
  }
  return m;
}

function ownReturn(d: Chess, known: Set<string>): string | null {
  const no = d.moveNumber(), turn = d.turn();
  // a move of the player's leaves the opponent's pieces as they are (or takes one) and changes at most four squares
  // of the player's (castling): without a position of the repertoire like that, no move can land in one
  const sigs = opponentSigs(known, turn);
  const rival = turn === 'w' ? 'b' : 'w';
  const key = posKey(d);
  const theirs = sideSig(key, rival), mine = sideSig(key, turn);
  const near = (list: string[] | undefined) => !!list && list.some((x) => {
    let diff = 0;
    for (let i = 0; i < 64 && diff <= 4; i++) if (x[i] !== mine[i]) diff++;
    return diff <= 4;
  });
  let possible = near(sigs.get(theirs));
  for (let i = 0; i < 64 && !possible; i++) if (theirs[i] !== '.') possible = near(sigs.get(theirs.slice(0, i) + '.' + theirs.slice(i + 1)));
  if (!possible) return null;
  for (const m of d.moves({ verbose: true })) {
    d.move({ from: m.from, to: m.to, promotion: m.promotion });
    const k = posKey(d);
    d.undo();
    if (known.has(k)) return moveLabel(no, turn, m.san);
  }
  return null;
}

/** A position's moves in both databases, judged with its reference (`refOf`). */
interface PosStats {
  ref: { db: CovDb; thin: boolean };
  stats: Record<CovDb, Map<string, { san: string; games: number }>>;
  tot: Record<CovDb, number>;
  /** the most games of a move in the reference */
  top: number;
  /** whether a move counts: in the reference, or in the other database when it has games enough to tell */
  counts: (u: string) => boolean;
  /** a move's share and games in one database (null when it barely has games) */
  shareIn: (db: CovDb, u: string) => { share: number; games: number } | null;
  /** a move's games in the reference */
  games: (u: string) => number;
}
function posStats(fen: string, a: CovAnswer | undefined): PosStats | null {
  const ref = refOf(a);
  if (!ref) return null;
  const base = ref.db, other: CovDb = base === 'masters' ? 'lichess' : 'masters';
  const stats: Record<CovDb, Map<string, { san: string; games: number }>> = { masters: movesIn(fen, a!.masters), lichess: movesIn(fen, a!.lichess) };
  const tot: Record<CovDb, number> = { masters: total(a!.masters), lichess: total(a!.lichess) };
  const games = (u: string) => stats[base].get(u)?.games ?? 0;
  return {
    ref, stats, tot, games,
    top: Math.max(0, ...[...stats[base].values()].map((m) => m.games)),
    counts: (u) => replyCounts(base, games(u), tot[base], ref.thin) || replyCounts(other, stats[other].get(u)?.games ?? 0, tot[other]),
    shareIn: (db, u) => {
      const g = stats[db].get(u)?.games ?? 0;
      return tot[db] >= COVERAGE.thinNode ? { share: g / tot[db], games: g } : null;
    },
  };
}

/** What following a reply out of the repertoire found. */
interface Followed {
  /** positions whose answers are still needed to tell */
  need: { key: string; fen: string }[];
  /** every way came back to the repertoire */
  ok: boolean;
  /** some came back, and these replies of the opponent's on the way did not: the real gaps */
  holes: Gap[];
  /** the way back by the most played moves (labels) */
  via: string[];
}
const NOT_BACK: Followed = { need: [], ok: false, holes: [], via: [] };

interface FollowCtx { n: CovNode; known: Set<string>; answers: Map<string, CovAnswer> }

/**
 * After a reply out of the repertoire (`c`, the player to move): does it come back? A move of the player's own that
 * lands in a position of the repertoire («Transpone con 4...d5»); else the player's most played move there and, for
 * each reply of the opponent's that counts, the same again, up to `own` moves of the player's. The opponent's replies
 * that never come back are the real gaps («holes»), deeper than the first reply. Missing answers are asked for.
 */
function follow(ctx: FollowCtx, c: Chess, path: string[], labels: string[], own: number, reach: number): Followed {
  const back = ownReturn(c, ctx.known);
  if (back) return { need: [], ok: true, holes: [], via: [back] };
  if (own <= 1) return NOT_BACK;
  const pk = posKey(c), fen = c.fen();
  const a = ctx.answers.get(pk);
  if (!a) return { ...NOT_BACK, need: [{ key: pk, fen }] };
  const mine = posStats(fen, a);
  if (!mine) return NOT_BACK;
  let best: { u: string; san: string; games: number } | null = null;
  for (const [u, m] of mine.stats[mine.ref.db]) if (!best || m.games > best.games) best = { u, san: m.san, games: m.games };
  if (!best?.games) return NOT_BACK;
  const q = new Chess(fen);
  const myLabel = moveLabel(q.moveNumber(), q.turn(), best.san);
  try { q.move({ from: best.u.slice(0, 2), to: best.u.slice(2, 4), promotion: best.u[4] }); } catch { return NOT_BACK; }
  const qk = posKey(q), qfen = q.fen();
  if (ctx.known.has(qk)) return { need: [], ok: true, holes: [], via: [myLabel] };
  const aq = ctx.answers.get(qk);
  if (!aq) return { ...NOT_BACK, need: [{ key: qk, fen: qfen }] };
  const theirs = posStats(qfen, aq);
  if (!theirs) return NOT_BACK;
  const replies = [...new Set([...theirs.stats.masters.keys(), ...theirs.stats.lichess.keys()])].filter(theirs.counts)
    .sort((x, y) => theirs.games(y) - theirs.games(x));
  if (!replies.length) return NOT_BACK;
  const no = q.moveNumber(), turn = q.turn();
  const qPath = [...path, best.u], qLabels = [...labels, myLabel];
  const out: Followed = { need: [], ok: true, holes: [], via: [] };
  const backs: { u: string; san: string; label: string }[] = [];
  const open: { u: string; san: string; label: string }[] = [];
  for (const u of replies) {
    const d = new Chess(qfen);
    let san: string;
    try { san = d.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san; } catch { continue; }
    const label = moveLabel(no, turn, san);
    const sub: Followed = ctx.known.has(posKey(d)) ? { need: [], ok: true, holes: [], via: [] }
      : follow(ctx, d, [...qPath, u], [...qLabels, label], own - 1, reach * (theirs.tot[theirs.ref.db] ? theirs.games(u) / theirs.tot[theirs.ref.db] : 0));
    out.need.push(...sub.need);
    if (sub.need.length) { out.ok = false; continue; }
    if (sub.ok || sub.holes.length) {
      // back to the repertoire (perhaps with gaps of its own, further on)
      backs.push({ u, san, label });
      out.holes.push(...sub.holes);
      if (!sub.ok) out.ok = false;
      if (!out.via.length) out.via = [myLabel, label, ...sub.via];
    } else {
      out.ok = false;
      open.push({ u, san, label });
    }
  }
  if (out.need.length) return { ...out, ok: false, holes: [] };
  // nothing came back: the first reply itself is the gap, not what follows it
  if (!backs.length) return NOT_BACK;
  for (const r of open) {
    const g = theirs.games(r.u);
    const inversion = backs.some((b) => theirs.games(b.u) < g);
    const base = theirs.ref.db, tot = theirs.tot[base];
    out.holes.push({
      id: `${qk}|${r.u}`, level: g > 0 && (g >= theirs.top || inversion) ? 'brecha' : 'grieta', ...(theirs.ref.thin ? { thin: true as const } : {}),
      color: ctx.n.color, key: qk, fen: qfen, start: ctx.n.start, path: qPath, labels: qLabels, doorAt: ctx.n.doorAt,
      uci: r.u, san: r.san, label: r.label, base, share: tot ? g / tot : 0, games: g,
      masters: theirs.shareIn('masters', r.u), lichess: theirs.shareIn('lichess', r.u),
      covered: backs.map((b) => ({ uci: b.u, san: b.san, label: b.label, share: theirs.shareIn(base, b.u)?.share ?? null })),
      reach: reach * (tot ? g / tot : 0), repIds: [...ctx.n.repIds],
    });
  }
  return out;
}

/** Labels as one text: «5...Nxd5 6.e4 Nxc3 7.bxc3» (Black's number only where it starts). */
function movesText(labels: string[]): string {
  return labels.map((l, i) => {
    const m = l.match(/^(\d+)\.\.\.(.+)$/);
    return m && i > 0 && labels[i - 1].startsWith(`${m[1]}.`) && !labels[i - 1].startsWith(`${m[1]}...`) ? m[2] : l;
  }).join(' ');
}

/**
 * Judge every answered position: which replies the repertoire does not cover, and how much each matters; and the
 * positions off the repertoire still needed to follow the replies that may come back to it (the most likely first).
 */
function judgeCoverage(plan: CoveragePlan, answers: Map<string, CovAnswer>, elsewhere: Map<string, string>): { result: CoverageResult; need: { key: string; fen: string }[] } {
  // reach of each position from the door: the product of the shares of the opponent's moves on the way
  const reach = new Map<string, number>();
  for (const { t, from } of plan.runs) {
    const color = t.l.color;
    let r = 1;
    for (let i = from; i < t.steps.length; i++) {
      const s = t.steps[i];
      if (s.turn === color) continue;
      reach.set(s.key, Math.max(reach.get(s.key) ?? 0, r));
      const a = answers.get(s.key);
      const ref = refOf(a);
      if (!ref) continue;
      const d = a![ref.db]!;
      const g = movesIn(s.fen, d).get(s.uci)?.games ?? 0;
      r *= g ? g / total(d) : 0.5 / (total(d) + 0.5);
    }
  }

  const gaps: Gap[] = [];
  const holes = new Map<string, Gap>();
  const need = new Map<string, { key: string; fen: string; reach: number }>();
  let analysed = 0, withoutData = 0;
  for (const n of plan.nodes) {
    const a = answers.get(n.key);
    if (!a) continue;
    const ps = posStats(n.fen, a);
    if (!ps) { withoutData++; continue; }
    analysed++;
    const base = ps.ref.db, tot = ps.tot[base];
    const c = new Chess(n.fen);
    const known = plan.positions[n.color];
    const covered = [...n.covered.entries()].map(([u, x]) => ({ uci: u, san: x.san, label: x.label, share: ps.shareIn(base, u)?.share ?? null }));
    const candidates = new Set([...ps.stats.masters.keys(), ...ps.stats.lichess.keys()]);
    for (const u of candidates) {
      if (n.covered.has(u) || !ps.counts(u)) continue;
      const g = ps.games(u);
      const d = new Chess(n.fen);
      let san: string;
      try { san = d.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san; } catch { continue; }
      const k = posKey(d);
      if (known.has(k)) continue;   // a transposition into the repertoire: covered
      const label = moveLabel(c.moveNumber(), c.turn(), san);
      const r = (reach.get(n.key) ?? 0) * (tot ? g / tot : 0);
      let level: Gap['level'];
      const where = elsewhere.get(k);
      let via: string | null = null, open: string[] = [];
      if (where) level = 'elsewhere';
      else {
        const f = follow({ n, known, answers }, d, [...n.path, u], [...n.labels, label], COVERAGE.followOwn, r);
        for (const x of f.need) { const prev = need.get(x.key); if (!prev || prev.reach < r) need.set(x.key, { ...x, reach: r }); }
        if (!f.need.length && (f.ok || f.holes.length)) {
          level = 'transpone';
          via = movesText(f.via);
          open = [...new Set(f.holes.map((h) => h.label))];
          for (const h of f.holes) { const prev = holes.get(h.id); if (!prev || prev.reach < h.reach) holes.set(h.id, h); }
        } else {
          const inversion = [...n.covered.keys()].some((cu) => ps.games(cu) < g);
          level = g > 0 && (g >= ps.top || inversion) ? 'brecha' : 'grieta';
        }
      }
      gaps.push({
        id: `${n.key}|${u}`, level, ...(where ? { where } : {}), ...(via ? { via } : {}), ...(open.length ? { open } : {}), ...(ps.ref.thin ? { thin: true as const } : {}), color: n.color,
        key: n.key, fen: n.fen, start: n.start, path: n.path, labels: n.labels, doorAt: n.doorAt,
        uci: u, san, label,
        base, share: tot ? g / tot : 0, games: g,
        masters: ps.shareIn('masters', u), lichess: ps.shareIn('lichess', u),
        covered, reach: r, repIds: [...n.repIds],
      });
    }
  }
  // the gaps found past a reply that comes back (unless the repertoire's own positions already have them)
  const ids = new Set(gaps.map((g) => g.id));
  for (const h of holes.values()) if (!ids.has(h.id)) gaps.push(h);
  gaps.sort((x, y) => LEVEL_ORDER[x.level] - LEVEL_ORDER[y.level] || y.reach - x.reach || y.share - x.share || (x.id < y.id ? -1 : 1));
  // left out: positions past the plan's bound, or not asked (the least likely, past `maxNodes`)
  return {
    result: { doors: plan.doors, gaps, analysed, withoutData, truncated: plan.truncated || coverageQueue(plan, answers).next.length > 0 },
    need: [...need.values()].sort((x, y) => y.reach - x.reach).map(({ key, fen }) => ({ key, fen })),
  };
}

/** Judge every answered position (see `judgeCoverage`). `elsewhere`: positions of the player's other repertoires of the same colour (key → name). */
export function analyseCoverage(plan: CoveragePlan, answers: Map<string, CovAnswer>, elsewhere: Map<string, string> = new Map()): CoverageResult {
  return judgeCoverage(plan, answers, elsewhere).result;
}

/** The positions off the repertoire still needed to follow its replies back to it, the most likely first. */
export function coverageFollowUps(plan: CoveragePlan, answers: Map<string, CovAnswer>, elsewhere: Map<string, string> = new Map()): { key: string; fen: string }[] {
  return judgeCoverage(plan, answers, elsewhere).need;
}

/** Brechas and grietas not ignored (what the badge and the summary count). */
export function countGaps(gaps: Gap[], ignored: Set<string>): { brechas: number; grietas: number } {
  let brechas = 0, grietas = 0;
  for (const g of gaps) {
    if (ignored.has(g.id)) continue;
    if (g.level === 'brecha') brechas++;
    else if (g.level === 'grieta') grietas++;
  }
  return { brechas, grietas };
}

/** A short signature of what an analysis depends on (lines, doors, other repertoires). */
export function coverageSignature(lines: CovLine[], doors: Partial<Record<'w' | 'b', string | null>>, elsewhereSig = ''): string {
  const text = lines.map((l) => `${l.color}|${l.repId}|${l.line.fen ?? ''}|${l.line.uci}`).sort().join('\n') + `\n${doors.w ?? ''}\n${doors.b ?? ''}\n${elsewhereSig}`;
  let h1 = 0x811c9dc5, h2 = 0;
  for (let i = 0; i < text.length; i++) {
    h1 = Math.imul(h1 ^ text.charCodeAt(i), 16777619) >>> 0;
    h2 = (h2 * 31 + text.charCodeAt(i)) >>> 0;
  }
  return h1.toString(36) + h2.toString(36) + text.length.toString(36);
}

/** A gap id or door as the server accepts it: a position key (and a move). */
export const POS_KEY = /^[1-8pnbrqkPNBRQK/]{15,71} [wb] (-|[KQkq]{1,4}) (-|[a-h][36])$/;
export const GAP_ID = /^[1-8pnbrqkPNBRQK/]{15,71} [wb] (-|[KQkq]{1,4}) (-|[a-h][36])\|[a-h][1-8][a-h][1-8][qrbn]?$/;
