/**
 * Cristalización: from a working PGN (the merged tree of `shared/pgnTree.ts`) to a repertoire in Traynsko's form:
 * one move of the player's in each position, lines that end with the player's move and where the theory ends, the
 * replies nobody plays taken out, no more than the repertoire's limit. It organises what the player decided and asks
 * where a decision is missing; it never proposes moves of its own.
 *
 * Everything here is pure. The decisions (`Decisions`) are plain data, kept on the device while the player works.
 * What the file marks (a comment, a !, a model game) is never taken out or cut without asking (`guard`).
 */
import { COVERAGE, dbGames, moveGames, refOf, replyCounts, type CovAnswer, type CovDb } from './coverage';
import type { Line } from './types';
import { START_FEN } from './repertoire';
import { faulted, nodeLabel, nodesOf, praised, type SNode, type Study, type StudyGame, type StudyRoot } from './pgnTree';

export type Color = 'w' | 'b';

export const CRYSTAL = {
  /** most positions asked to Lichess in one run (another run goes on from there; the answers are cached) */
  askMax: 1200,
  /** positions asked per round (a round goes one move deeper) */
  askRound: 60,
  /** chapters are split while the biggest has more lines than this */
  chapterLines: 8,
  /** a branch with fewer lines than this makes no chapter of its own (it goes to «Otras líneas») */
  chapterMin: 3,
};

export interface Decisions {
  /** the player's colour in this file */
  color: Color;
  /** games (chapters of the file) left out */
  skip: number[];
  /** the move kept where the file has several of the player's (position key → UCI) */
  own: Record<string, string>;
  /** moves taken out (`Move.mid`), and all that follows them: by hand, or a frequency proposal accepted */
  drop: Record<string, 'hand' | 'freq'>;
  /** lines ended right after these moves of the player's (`Move.mid`) */
  cut: Record<string, true>;
  /** proposals the player turned down (`Move.mid`): they are not accepted again by default */
  kept: Record<string, true>;
}

/* ---------------- the position graph ---------------- */

/**
 * A move from a position, whatever way the file reaches the position: the file's moves merged by position, so that
 * another move order leads to the same continuations (a study often writes a line once and lets the other orders
 * «transpose»).
 */
export interface Move {
  /** `from|uci`: the move's identity in the decisions */
  mid: string;
  from: string;
  fromFen: string;
  to: string;
  toFen: string;
  uci: string;
  san: string;
  side: Color;
  no: number;
  nags: number[];
  /** its own comment (the first one found) */
  note: string | null;
  /** games of the file where it is the main move */
  main: number;
  games: number[];
  seen: number;
}

export interface Graph {
  roots: StudyRoot[];
  /** moves from each position, in the order the file first plays them */
  out: Map<string, Move[]>;
  /** model games of the file (their moves are «partida modelo») */
  models: Set<number>;
}

const graphs = new WeakMap<Study, Graph>();

/** The study as positions and moves (worked out once per study). */
export function graphOf(study: Study): Graph {
  const known = graphs.get(study);
  if (known) return known;
  const out = new Map<string, Move[]>();
  const add = (from: string, fromFen: string, n: SNode) => {
    let list = out.get(from);
    if (!list) { list = []; out.set(from, list); }
    const mid = `${from}|${n.uci}`;
    const m = list.find((x) => x.mid === mid);
    if (!m) {
      list.push({ mid, from, fromFen, to: n.key, toFen: n.fen, uci: n.uci, san: n.san, side: n.side, no: n.no, nags: [...n.nags], note: n.note, main: n.main, games: [...n.games], seen: n.seen });
      return;
    }
    for (const x of n.nags) if (!m.nags.includes(x)) m.nags.push(x);
    if (!m.note && n.note) m.note = n.note;
    m.main += n.main;
    for (const g of n.games) if (!m.games.includes(g)) m.games.push(g);
    m.seen = Math.min(m.seen, n.seen);
  };
  for (const r of study.roots) for (const k of r.kids) add(r.key, r.fen, k);
  for (const n of nodesOf(study)) for (const k of n.kids) add(n.key, n.fen, k);
  for (const list of out.values()) list.sort((a, b) => a.seen - b.seen);
  const g: Graph = { roots: study.roots, out, models: new Set(study.games.filter((x) => x.model).map((x) => x.index)) };
  graphs.set(study, g);
  return g;
}

/* ---------------- the player's colour ---------------- */

/** The side whose moves branch least: in a repertoire, the player's (one move per position). */
export function guessColor(study: Study): Color {
  const multi = { w: 0, b: 0 }, all = { w: 0, b: 0 };
  for (const list of graphOf(study).out.values()) {
    if (!list.length) continue;
    all[list[0].side]++;
    if (list.length > 1) multi[list[0].side]++;
  }
  return multi.w / Math.max(1, all.w) <= multi.b / Math.max(1, all.b) ? 'w' : 'b';
}

/* ---------------- what the file marks ---------------- */

/** Why a move or what follows it is marked in the file (null: nothing). */
export type Mark = 'comentario' | '!' | 'partida modelo';

const ownMark = (m: Move, models: Set<number>): Mark | null =>
  m.note ? 'comentario' : praised(m.nags) ? '!' : m.games.length && m.games.every((g) => models.has(g)) ? 'partida modelo' : null;

/** For each move, the first mark found in it or in what can follow it (computed once per study). */
export function marksOf(study: Study): Map<string, Mark | null> {
  const g = graphOf(study);
  const out = new Map<string, Mark | null>();
  const below = new Map<string, Mark | null>();   // by position
  const going = new Set<string>();
  const at = (key: string): Mark | null => {
    if (below.has(key)) return below.get(key)!;
    if (going.has(key)) return null;               // a repetition in the file
    going.add(key);
    let mark: Mark | null = null;
    for (const m of g.out.get(key) ?? []) {
      const sub = at(m.to);                         // every position below gets its mark, even past a marked move
      const x = ownMark(m, g.models) ?? sub;
      out.set(m.mid, x);
      mark ??= x;
    }
    going.delete(key);
    below.set(key, mark);
    return mark;
  };
  for (const r of g.roots) at(r.key);
  return out;
}

/* ---------------- the player's moves ---------------- */

export interface OwnOption {
  uci: string;
  san: string;
  label: string;
  /** games of the file where it is the main move */
  main: number;
  praised: boolean;
  faulted: boolean;
  /** it has a comment of its own */
  note: boolean;
  seen: number;
}

/** A position where the file has more than one move of the player's. */
export interface OwnChoice {
  key: string;
  fen: string;
  root: StudyRoot;
  /** the moves to it (the shortest way, the file's first) */
  path: Move[];
  options: OwnOption[];
  /** what is kept unless the player says otherwise */
  pick: string;
}

const aliveIn = (dec: Pick<Decisions, 'skip'>) => {
  const skip = new Set(dec.skip);
  return (m: Move) => m.games.some((g) => !skip.has(g));
};

/** The move kept by default: not one the file calls a mistake; the file's main move; a praised one; the first. */
export function defaultPick(opts: OwnOption[]): string {
  const ok = opts.filter((o) => !o.faulted);
  const pool = ok.length ? ok : opts;
  return [...pool].sort((a, b) => b.main - a.main || Number(b.praised) - Number(a.praised) || a.seen - b.seen)[0].uci;
}

/** The moves kept from a position, as decided (`proposals`: the frequency proposals accepted and the cuts left aside). */
function kept(g: Graph, key: string, dec: Decisions, alive: (m: Move) => boolean, proposalsOnly = false): Move[] {
  let out = (g.out.get(key) ?? []).filter((m) => alive(m) && !(dec.drop[m.mid] === 'hand' || (!proposalsOnly && dec.drop[m.mid] === 'freq')));
  if (out.length > 1 && out[0].side === dec.color) {
    const pick = dec.own[key];
    const one = pick ? out.find((m) => m.uci === pick) : undefined;
    out = [one ?? [...out].sort((a, b) => b.main - a.main || a.seen - b.seen)[0]];
  }
  return out;
}

/**
 * The positions as decided, the nearest first: the way each one is reached first (its «home»). Another way to it
 * transposes: its line ends there. Nothing is reached past a cut (unless `proposalsOnly`).
 */
function homes(g: Graph, dec: Decisions, alive: (m: Move) => boolean, proposalsOnly = false): Map<string, Move | null> {
  const home = new Map<string, Move | null>();
  let level: string[] = [];
  for (const r of g.roots) if (!home.has(r.key)) { home.set(r.key, null); level.push(r.key); }
  while (level.length) {
    const next: string[] = [];
    for (const key of level) {
      for (const m of kept(g, key, dec, alive, proposalsOnly)) {
        if (home.has(m.to)) continue;
        home.set(m.to, m);
        if (proposalsOnly || !dec.cut[m.mid]) next.push(m.to);
      }
    }
    level = next;
  }
  return home;
}

const homePath = (home: Map<string, Move | null>, key: string): Move[] => {
  const out: Move[] = [];
  for (let m = home.get(key); m; m = home.get(m.from)) out.push(m);
  return out.reverse();
};

/** Every position where the file has several moves of the player's (transpositions joined), nearest first. */
export function ownChoices(study: Study, dec: Pick<Decisions, 'color' | 'skip'>): OwnChoice[] {
  const g = graphOf(study);
  const alive = aliveIn(dec);
  // the way to each position: every move of the file (choices not made yet)
  const reach = new Map<string, Move | null>();
  const rootOf = new Map<string, StudyRoot>();
  let level: string[] = [];
  for (const r of g.roots) if (!reach.has(r.key)) { reach.set(r.key, null); rootOf.set(r.key, r); level.push(r.key); }
  while (level.length) {
    const next: string[] = [];
    for (const key of level) for (const m of (g.out.get(key) ?? []).filter(alive)) {
      if (reach.has(m.to)) continue;
      reach.set(m.to, m); rootOf.set(m.to, rootOf.get(key)!); next.push(m.to);
    }
    level = next;
  }
  const out: OwnChoice[] = [];
  for (const [key, list] of g.out) {
    if (!reach.has(key)) continue;
    const mine = list.filter((m) => m.side === dec.color && alive(m));
    if (mine.length < 2) continue;
    const options = mine.map((m) => ({ uci: m.uci, san: m.san, label: nodeLabel(m), main: m.main, praised: praised(m.nags), faulted: faulted(m.nags), note: !!m.note, seen: m.seen }));
    out.push({ key, fen: mine[0].fromFen, root: rootOf.get(key)!, path: homePath(reach, key), options, pick: defaultPick(options) });
  }
  return out.sort((a, b) => a.path.length - b.path.length || (a.path.at(-1)?.seen ?? -1) - (b.path.at(-1)?.seen ?? -1));
}

/** The decisions a file starts with: its colour guessed, every game in, the default move in each choice. */
export function initDecisions(study: Study, color: Color = guessColor(study)): Decisions {
  const dec: Decisions = { color, skip: [], own: {}, drop: {}, cut: {}, kept: {} };
  for (const c of ownChoices(study, dec)) dec.own[c.key] = c.pick;
  return dec;
}

/** After a change of colour or of the games in: the choices that are no longer asked go, the new ones take their default. */
export function refreshChoices(study: Study, dec: Decisions): Decisions {
  const own: Record<string, string> = {};
  for (const c of ownChoices(study, dec)) own[c.key] = c.options.some((o) => o.uci === dec.own[c.key]) ? dec.own[c.key] : c.pick;
  return { ...dec, own };
}

/* ---------------- the lines as decided ---------------- */

/** A line of the cristalised repertoire: its moves, from its root, ending with the player's move. */
export interface CLine { root: StudyRoot; moves: Move[] }

export const lineUci = (l: CLine) => l.moves.map((m) => m.uci).join(' ');

/**
 * The lines as decided: one move of the player's in each position, what was taken out left out, each line ended where
 * it was cut, where the file ends or where it transposes to a position reached before, and then back to the
 * player's last move. Repeated lines and lines inside a longer one go.
 */
export function crystalLines(study: Study, dec: Decisions): CLine[] {
  const g = graphOf(study);
  const alive = aliveIn(dec);
  const home = homes(g, dec, alive);
  const raw: CLine[] = [];
  for (const root of g.roots) {
    if (home.get(root.key) !== null) continue;
    const path: Move[] = [];
    const end = () => {
      let n = path.length;
      while (n > 0 && path[n - 1].side !== dec.color) n--;
      if (n > 0) raw.push({ root, moves: path.slice(0, n) });
    };
    const go = (key: string) => {
      const next = kept(g, key, dec, alive);
      if (!next.length) { end(); return; }
      for (const m of next) {
        path.push(m);
        if (dec.cut[m.mid] || home.get(m.to) !== m) end();
        else go(m.to);
        path.pop();
      }
    };
    go(root.key);
  }
  // one of each, and none that is the start of another (a move's identity is its place: each position is gone through once)
  const inside = new Set<string>();
  for (const l of raw) for (let i = 0; i < l.moves.length - 1; i++) inside.add(l.moves[i].mid);
  const seen = new Set<string>();
  return raw.filter((l) => {
    const last = l.moves[l.moves.length - 1].mid;
    if (inside.has(last) || seen.has(last)) return false;
    seen.add(last);
    return true;
  });
}

/* ---------------- what Lichess says: proposals ---------------- */

export interface Proposal {
  /** prune: take out a reply of the rival's that is barely played; cut: end the lines after a move of the player's, where the theory thins out */
  kind: 'prune' | 'cut';
  move: Move;
  root: StudyRoot;
  /** the moves to it */
  path: Move[];
  /** prune: the reply's games and its share of the position's, in the database that judges the position */
  games?: number;
  share?: number;
  db?: CovDb;
  /** the position is judged with few games («pocas partidas») */
  thin?: boolean;
  /** cut: the games of the position after the player's move, in both databases */
  left?: { masters: number; lichess: number };
  /** lines it takes out or shortens */
  lines: number;
  /** what the file marks in it: it is not accepted without the player's say */
  guard: Mark | null;
  /** inside a guarded proposal still waiting for the player (its \`mid\`): it only matters if that one is turned down */
  inside: string | null;
}

/**
 * What the databases suggest, with the player's moves and what was taken out by hand already applied: replies of
 * the rival's that do not count (`replyCounts`, the rules of «Variantes no consideradas») and moves of the player's
 * after which both databases have fewer than `COVERAGE.thinNode` games (the theory ends there). Below a proposal
 * accepted, nothing more is proposed.
 */
export function proposals(study: Study, dec: Decisions, answers: Map<string, CovAnswer>, marks = marksOf(study)): Proposal[] {
  const g = graphOf(study);
  const alive = aliveIn(dec);
  const home = homes(g, dec, alive, true);
  const out: Proposal[] = [];
  const path: Move[] = [];
  let inside: string | null = null;
  const waits = (guard: Mark | null, taken: boolean, mid: string) => !!guard && !taken && !dec.kept[mid];
  /** lines below a position, as now decided; `count`: only count them (below a proposal accepted) */
  const go = (key: string, count: boolean): number => {
    const next = kept(g, key, dec, alive, true);
    if (!next.length) return 1;
    let lines = 0;
    for (const m of next) {
      path.push(m);
      const below = () => (home.get(m.to) === m ? go(m.to, count) : 1);
      if (count) { lines += below(); path.pop(); continue; }
      if (m.side !== dec.color) {
        const a = answers.get(m.from);
        const ref = refOf(a);
        if (ref && a) {
          const d = a[ref.db];
          const tot = dbGames(d), games = moveGames(m.fromFen, d, m.uci);
          if (!replyCounts(ref.db, games, tot, ref.thin)) {
            const taken = dec.drop[m.mid] === 'freq';
            const guard = marks.get(m.mid) ?? null;
            const p: Proposal = { kind: 'prune', move: m, root: rootOf(g, path), path: [...path], games, share: tot ? games / tot : 0, db: ref.db, thin: ref.thin, lines: 0, guard, inside };
            out.push(p);
            const was = inside;
            if (waits(guard, taken, m.mid)) inside ??= m.mid;
            const n = home.get(m.to) === m ? go(m.to, taken) : 1;
            inside = was;
            p.lines = n;
            if (!taken) lines += n;
            path.pop();
            continue;
          }
        }
        lines += below();
        path.pop();
        continue;
      }
      // a move of the player's: is there theory after it?
      const a = answers.get(m.to);
      const rest = home.get(m.to) === m ? kept(g, m.to, dec, alive, true) : [];
      if (a && rest.length) {
        const ms = dbGames(a.masters), ls = dbGames(a.lichess);
        if (ms < COVERAGE.thinNode && ls < COVERAGE.thinNode) {
          const taken = !!dec.cut[m.mid];
          const guard = rest.map((r) => marks.get(r.mid) ?? null).find(Boolean) ?? null;
          const p: Proposal = { kind: 'cut', move: m, root: rootOf(g, path), path: [...path], left: { masters: ms, lichess: ls }, lines: 0, guard, inside };
          out.push(p);
          const was = inside;
          if (waits(guard, taken, m.mid)) inside ??= m.mid;
          const n = go(m.to, taken);
          inside = was;
          p.lines = n;
          lines += taken ? 1 : n;
          path.pop();
          continue;
        }
      }
      lines += dec.cut[m.mid] ? 1 : below();
      path.pop();
    }
    // every reply taken out: the line ends here
    return lines || 1;
  };
  for (const r of g.roots) if (home.get(r.key) === null) go(r.key, false);
  return out;
}

const rootOf = (g: Graph, path: Move[]) => g.roots.find((r) => r.key === path[0]?.from) ?? g.roots[0];

/** The proposals not guarded and not turned down, accepted (the rest stays as the player left it). */
export function acceptDefaults(dec: Decisions, props: Proposal[]): Decisions {
  const drop = { ...dec.drop }, cut = { ...dec.cut };
  for (const p of props) {
    if (p.guard || dec.kept[p.move.mid]) continue;
    if (p.kind === 'prune' && !drop[p.move.mid]) drop[p.move.mid] = 'freq';
    if (p.kind === 'cut') cut[p.move.mid] = true;
  }
  return { ...dec, drop, cut };
}

/** Accept or turn down one proposal. */
export function setProposal(dec: Decisions, p: Proposal, on: boolean): Decisions {
  const drop = { ...dec.drop }, cut = { ...dec.cut }, keptIds = { ...dec.kept };
  const id = p.move.mid;
  if (on) { delete keptIds[id]; if (p.kind === 'prune') drop[id] = 'freq'; else cut[id] = true; }
  else { keptIds[id] = true; if (p.kind === 'prune') { if (drop[id] === 'freq') delete drop[id]; } else delete cut[id]; }
  return { ...dec, drop, cut, kept: keptIds };
}

/** Take a move (and all that follows it) out by hand, or put it back. */
export function setDrop(dec: Decisions, mid: string, on: boolean): Decisions {
  const drop = { ...dec.drop };
  if (on) drop[mid] = 'hand'; else delete drop[mid];
  return { ...dec, drop };
}

/**
 * The positions to ask the databases about next: after each move of the player's (and at a root where the rival
 * moves first) as decided, the nearest first, not below a position not answered yet (each round goes a move deeper,
 * and what it takes out is not asked).
 */
export function toAsk(study: Study, dec: Decisions, answers: Map<string, CovAnswer>, max: number = CRYSTAL.askRound): { key: string; fen: string }[] {
  const g = graphOf(study);
  const alive = aliveIn(dec);
  const out: { key: string; fen: string }[] = [];
  const done = new Set<string>();
  type P = { key: string; fen: string; ask: boolean };
  let level: P[] = g.roots.map((r) => ({ key: r.key, fen: r.fen, ask: (g.out.get(r.key) ?? [])[0]?.side !== dec.color && !!g.out.get(r.key)?.length }));
  while (level.length && out.length < max) {
    const next: P[] = [];
    for (const p of level) {
      if (done.has(p.key)) continue;
      done.add(p.key);
      if (p.ask && !answers.has(p.key)) { out.push({ key: p.key, fen: p.fen }); continue; }
      for (const m of kept(g, p.key, dec, alive)) {
        if (dec.cut[m.mid] || done.has(m.to)) continue;
        next.push({ key: m.to, fen: m.toFen, ask: m.side === dec.color && kept(g, m.to, dec, alive).length > 0 });
      }
    }
    level = next;
  }
  return out.slice(0, max);
}

/* ---------------- sealing ---------------- */

/** How likely a line is to come up: the shares of the rival's replies on it, where the databases know them (else 1). */
export function lineChance(l: CLine, answers: Map<string, CovAnswer>, color: Color): number {
  let p = 1;
  for (const m of l.moves) {
    if (m.side === color) continue;
    const a = answers.get(m.from);
    const ref = refOf(a);
    if (!ref || !a) continue;
    const d = a[ref.db], tot = dbGames(d);
    if (tot) p *= moveGames(m.fromFen, d, m.uci) / tot;
  }
  return p;
}

/**
 * What the file marks on each line of its own (a comment, a !), from where it branches off the others: such a line
 * goes first when they do not all fit. A mark before that is the others' too, so it tells nothing about this one.
 */
export function lineMarks(lines: CLine[]): Map<CLine, Mark | null> {
  const per = new Map<string, Set<string>>();
  for (const l of lines) for (const m of l.moves) { if (!per.has(m.from)) per.set(m.from, new Set()); per.get(m.from)!.add(m.uci); }
  const out = new Map<CLine, Mark | null>();
  for (const l of lines) {
    let from = 0;
    l.moves.forEach((m, i) => { if (per.get(m.from)!.size > 1) from = i; });
    const own = l.moves.slice(from);
    out.set(l, own.some((m) => m.note) ? 'comentario' : own.some((m) => praised(m.nags)) ? '!' : null);
  }
  return out;
}

export interface CChapter { name: string; lines: CLine[] }

/**
 * Chapters: the lines split where they branch, the biggest group first, while it has more than
 * `CRYSTAL.chapterLines` lines and there is room (`max`). Each chapter is named after the move that starts it (with
 * the one before it, when it comes from a split of a split): «1...g6», «1...Nf6 · 6...e5». Branches with fewer than
 * `CRYSTAL.chapterMin` lines make no chapter of their own: they go to one chapter «Otras líneas», at the end.
 */
export function chaptersOf(lines: CLine[], max: number, base = 'Principal', namer?: (lines: CLine[]) => string | null): CChapter[] {
  if (!lines.length || max < 1) return [];
  type G = { lines: CLine[]; from: number; names: string[]; done: boolean };
  let groups: G[] = [];
  const pool: CLine[] = [];
  for (const r of new Set(lines.map((l) => l.root))) groups.push({ lines: lines.filter((l) => l.root === r), from: 0, names: [], done: false });
  const count = () => groups.length + (pool.length ? 1 : 0);
  /** where the group's lines first differ, and the lines by the move each plays there */
  const splitOf = (g: G): { at: number; parts: [Move, CLine[]][] } | null => {
    let at = g.from;
    for (;;) {
      const first = g.lines[0].moves[at];
      if (!first) return null;
      if (g.lines.some((l) => l.moves[at] !== first)) break;
      at++;
    }
    const parts = new Map<Move, CLine[]>();
    for (const l of g.lines) { const k = l.moves[at]; if (!k) return null; parts.set(k, [...(parts.get(k) ?? []), l]); }
    return { at, parts: [...parts.entries()].sort((x, y) => x[0].seen - y[0].seen) };
  };
  while (count() < max) {
    const g = groups.filter((x) => !x.done && x.lines.length > CRYSTAL.chapterLines).sort((a, b) => b.lines.length - a.lines.length)[0];
    if (!g) break;
    const sp = splitOf(g);
    if (!sp) { g.done = true; continue; }
    const big = sp.parts.filter(([, ls]) => ls.length >= CRYSTAL.chapterMin);
    const small = sp.parts.filter(([, ls]) => ls.length < CRYSTAL.chapterMin).flatMap(([, ls]) => ls);
    const after = groups.length - 1 + big.length + (pool.length || small.length ? 1 : 0);
    if (after > max) { g.done = true; continue; }
    pool.push(...small);
    const parts: G[] = big.length === 1
      ? [{ lines: big[0][1], from: sp.at + 1, names: g.names, done: false }]
      : big.map(([m, ls]) => ({ lines: ls, from: sp.at + 1, names: [...g.names, nodeLabel(m)], done: false }));
    groups = groups.flatMap((x) => (x === g ? parts : [x]));
  }
  const byMoves = (g: G) => (g.names.length ? g.names.slice(-2).join(' · ') : base);
  const out = groups.map((g) => ({ name: namer?.(g.lines) ?? byMoves(g), lines: g.lines, g }));
  // two chapters with the same name from the file: the moves tell them apart
  for (const c of out) if (out.filter((x) => x.name === c.name).length > 1 && c.g.names.length) c.name = `${c.name} · ${byMoves(c.g)}`;
  const res = out.map((c) => ({ name: c.name.slice(0, 80), lines: c.lines }));
  if (pool.length) res.push({ name: 'Otras líneas', lines: pool });
  return res;
}

/**
 * A chapter's name from the file: the game (a chapter of the study) where most of its lines end, the most specific
 * one (fewest lines) on a tie; null when none has half of them (the moves name it then).
 */
export function fileNamer(study: Study): (lines: CLine[]) => string | null {
  return (lines) => {
    const count = new Map<number, number>();
    for (const l of lines) for (const g of l.moves[l.moves.length - 1].games) count.set(g, (count.get(g) ?? 0) + 1);
    let best: StudyGame | null = null, n = 0;
    for (const [i, c] of count) {
      const game = study.games[i];
      if (!game || game.model) continue;
      if (c > n || (c === n && best && game.lines < best.lines)) { best = game; n = c; }
    }
    if (!best || n * 2 < lines.length) return null;
    return best.sub ? `${best.name} · ${best.sub}` : best.name;
  };
}

/** A cristalised line as a repertoire line: named after its chapter, with the moves where it branches off. */
export function toLines(chapters: CChapter[], idOf: () => string): { name: string; lines: Line[] }[] {
  // where the lines branch: the positions with more than one move kept
  const below = new Map<string, Set<string>>();
  for (const c of chapters) for (const l of c.lines) for (const m of l.moves) {
    if (!below.has(m.from)) below.set(m.from, new Set());
    below.get(m.from)!.add(m.uci);
  }
  return chapters.map((c) => ({
    name: c.name,
    lines: c.lines.map((l) => {
      // the moves where it branches off, but not those its chapter is named after
      const devs = l.moves.filter((m) => (below.get(m.from)?.size ?? 0) > 1).map(nodeLabel).filter((x) => !c.name.split(' · ').includes(x));
      const fen = l.root.fen;
      return {
        id: idOf(),
        event: 'Cristalización',
        white: c.name,
        black: devs.slice(-3).join(' · '),
        ...(fen !== START_FEN ? { fen } : {}),
        uci: lineUci(l),
      };
    }),
  }));
}
