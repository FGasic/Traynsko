/**
 * Cristalización: from a working PGN (the merged tree of `shared/pgnTree.ts`) to a repertoire in Traynsko's form —
 * one move of the player's in each position, lines that end with the player's move, as far as the file's analysis
 * goes — and, of all the lines the file holds, one for each branch: a branch is what the rival's replies that count
 * tell apart (a reply that is played, at a position where the others are not). Of the lines of a branch the one
 * proposed is the most instructive (a model game, the file's verdict, a comment, a !), else the most likely; the
 * others are «similar variants» the player can swap in. The rival's replies that do not count (a mistake the file
 * marks, a reply the databases barely see) set their lines aside, not proposed. It organises what the file holds
 * and proposes; the player decides; it never proposes moves of its own.
 *
 * Everything here is pure. The decisions (`Decisions`) are plain data, kept on the device while the player works.
 */
import { tr } from './tr';
import { COVERAGE, dbGames, moveRecord, moveRecords, refOf, replyCounts, type CovAnswer, type CovDb, type MoveRecord } from './coverage';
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
  /** branches (one line each) proposed at most, by default (a full repertoire against one defence has 20 to 30) */
  target: 15,
  /** the line proposed for a branch is one of those at least this part as likely as the likeliest of them */
  repChance: 0.25,
  /** a reply the databases know, below this part of the games (from the start), makes no branch of its own */
  minMass: 0.01,
  /** a rival's reply that is played (in Lichess this many games at least) after which the player scores this much, and
   *  this much more than in the position as a whole (a reply worse than the others, not a good position) */
  errorGames: 30,
  errorScore: 0.6,
  errorGap: 0.08,
  /** a human plan: this part of the Lichess games (and this many) for a reply that does not count among masters */
  humanShare: 0.1,
  humanGames: 50,
  /** the player's side's typical mistake: a move this popular in Lichess (and this many games) scoring this much less */
  failShare: 0.2,
  failGames: 50,
  failGap: 0.07,
  /** a line's end that works in practice: this many Lichess games, scoring this much */
  practiceGames: 20,
  practiceScore: 0.6,
  /** a very theoretical line: masters still have `COVERAGE.refNode` games this deep (half-moves) */
  theoryPly: 24,
  /** a line only a model game goes on with ends this many half-moves after it leaves the analysis */
  modelTail: 20,
};

export interface Decisions {
  /** the player's colour in this file */
  color: Color;
  /** games (chapters of the file) left out */
  skip: number[];
  /** the move kept where the file has several of the player's (position key → UCI) */
  own: Record<string, string>;
  /** moves taken out by hand (`Move.mid`), and all that follows them */
  drop: Record<string, true>;
  /** lines the player put in or took out of the proposal (by `LineInfo.key`) */
  pick: Record<string, boolean>;
  /** lines wanted */
  target: number;
}

/** Decisions kept on the device by an older version (or damaged), made usable: what is not understood goes. */
export function cleanDecisions(raw: any): Decisions | null {
  if (!raw || (raw.color !== 'w' && raw.color !== 'b')) return null;
  const obj = (v: unknown) => (v && typeof v === 'object' ? v as Record<string, unknown> : {});
  const drop: Record<string, true> = {};
  for (const [k, v] of Object.entries(obj(raw.drop))) if (v === true || v === 'hand') drop[k] = true;
  const pick: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(obj(raw.pick))) if (typeof v === 'boolean') pick[k] = v;
  const own: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj(raw.own))) if (typeof v === 'string') own[k] = v;
  const target = Number.isInteger(raw.target) && raw.target >= 1 && raw.target <= 200 ? raw.target : CRYSTAL.target;
  return { color: raw.color, skip: Array.isArray(raw.skip) ? raw.skip.filter((x: unknown) => Number.isInteger(x)) : [], own, drop, pick, target };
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

/** The moves kept from a position, as decided. */
function kept(g: Graph, key: string, dec: Decisions, alive: (m: Move) => boolean): Move[] {
  let out = (g.out.get(key) ?? []).filter((m) => alive(m) && !dec.drop[m.mid]);
  if (out.length > 1 && out[0].side === dec.color) {
    const pick = dec.own[key];
    const one = pick ? out.find((m) => m.uci === pick) : undefined;
    out = [one ?? [...out].sort((a, b) => b.main - a.main || a.seen - b.seen)[0]];
  }
  return out;
}

/**
 * The positions as decided, the nearest first: the way each one is reached first (its «home»). Another way to it
 * transposes: its line ends there.
 */
function homes(g: Graph, dec: Decisions, alive: (m: Move) => boolean): Map<string, Move | null> {
  const home = new Map<string, Move | null>();
  let level: string[] = [];
  for (const r of g.roots) if (!home.has(r.key)) { home.set(r.key, null); level.push(r.key); }
  while (level.length) {
    const next: string[] = [];
    for (const key of level) {
      for (const m of kept(g, key, dec, alive)) {
        if (home.has(m.to)) continue;
        home.set(m.to, m);
        next.push(m.to);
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
  const dec: Decisions = { color, skip: [], own: {}, drop: {}, pick: {}, target: CRYSTAL.target };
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
export interface CLine {
  root: StudyRoot;
  moves: Move[];
  /** what tells it from the others of its chapter (the rival's replies that make its branch) */
  title?: string;
}

export const lineUci = (l: CLine) => l.moves.map((m) => m.uci).join(' ');

/**
 * The lines as decided: one move of the player's in each position, what was taken out left out, each line ended where
 * the file ends or where it transposes to a position reached before, and then back to the player's last move.
 * Repeated lines and lines inside a longer one go.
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
        if (home.get(m.to) !== m) end();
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

/** Take a move (and all that follows it) out by hand, or put it back. */
export function setDrop(dec: Decisions, mid: string, on: boolean): Decisions {
  const drop = { ...dec.drop };
  if (on) drop[mid] = true; else delete drop[mid];
  return { ...dec, drop };
}

/* ---------------- what masters and Lichess say ---------------- */

/** The player's score in a record (wins and half the draws). */
export const scoreOf = (r: Pick<MoveRecord, 'white' | 'draws' | 'black'>, color: Color) => {
  const n = r.white + r.draws + r.black;
  return n ? ((color === 'w' ? r.white : r.black) + r.draws / 2) / n : 0;
};

/** Whether a rival's reply counts in its position (the rules of «Variantes no consideradas»); null: not known. */
function counts(m: Move, answers: Map<string, CovAnswer>): { counts: boolean; share: number; db: CovDb } | null {
  const a = answers.get(m.from);
  const ref = refOf(a);
  if (!ref || !a) return null;
  const d = a[ref.db], tot = dbGames(d), rec = moveRecord(m.fromFen, d, m.uci);
  const games = rec?.games ?? 0;
  return { counts: replyCounts(ref.db, games, tot, ref.thin), share: tot ? games / tot : 0, db: ref.db };
}

/**
 * The positions to ask the databases about next: along the lines as decided, the nearest first, every position on
 * the way of the replies that count (the player's positions too: they show where the player's side goes wrong), not
 * below a position not answered yet nor one the databases barely know (each round goes a move deeper).
 */
export function toAsk(study: Study, dec: Decisions, answers: Map<string, CovAnswer>, max: number = CRYSTAL.askRound): { key: string; fen: string }[] {
  const g = graphOf(study);
  const alive = aliveIn(dec);
  const out: { key: string; fen: string }[] = [];
  const done = new Set<string>();
  let level: { key: string; fen: string }[] = g.roots.map((r) => ({ key: r.key, fen: r.fen }));
  while (level.length && out.length < max) {
    const next: typeof level = [];
    for (const p of level) {
      if (done.has(p.key)) continue;
      done.add(p.key);
      const a = answers.get(p.key);
      if (!a) { out.push(p); continue; }
      if (!refOf(a)) continue;                       // the databases barely know it: nothing to learn below
      for (const m of kept(g, p.key, dec, alive)) {
        if (done.has(m.to)) continue;
        if (m.side !== dec.color && counts(m, answers)?.counts === false) continue;
        next.push({ key: m.to, fen: m.toFen });
      }
    }
    level = next;
  }
  return out.slice(0, max);
}

/* ---------------- the lines, with their reasons ---------------- */

export type ReasonKind = 'promised' | 'error' | 'fail' | 'tactic' | 'human' | 'theory';

/** Why a line is worth having, in the player's words; `at`: the move it is about (its index in the line). */
export interface Reason { kind: ReasonKind; text: string; score: number; at: number }

const RANK: Record<ReasonKind, number> = { promised: 0, error: 1, fail: 2, tactic: 3, human: 4, theory: 5 };

export interface LineInfo {
  line: CLine;
  /** the line's identity in the decisions: its last move */
  key: string;
  /** how likely it is to come up: the share of each rival's reply on it (the file's main moves where the databases do not know) */
  chance: number;
  /** every rival's reply on it counts (where the databases know) */
  main: boolean;
  /** the first rival's reply on it that does not count */
  split: Move | null;
  /** each rival's reply's share on it (its chance is their product) */
  shares: Map<string, number>;
  /** the rival's replies on it that do not count (the databases say so, or, where they do not know, the file calls them bad) */
  off: Set<string>;
  /** the rival's replies on it whose share is the databases' (not the file's) */
  known: Set<string>;
  reasons: Reason[];
}

const pctText = (x: number) => `${Math.round(x * 100)}%`;
const OUR_EVAL: Record<Color, number[]> = { w: [14, 16, 18], b: [15, 17, 19] };
const EVAL_TEXT: Record<number, string> = { 14: '⩲', 15: '⩱', 16: '±', 17: '∓', 18: '+-', 19: '-+' };

/** The file's share of a rival's reply among the replies it gives there (when the databases do not know). */
function fileShare(g: Graph, m: Move, alive: (m: Move) => boolean): number {
  const sib = (g.out.get(m.from) ?? []).filter(alive);
  const tot = sib.reduce((a, x) => a + x.main + 1, 0);
  return tot ? (m.main + 1) / tot : 1;
}

/**
 * Every line as decided, with what makes it worth having. A line only a model game goes on with ends
 * `CRYSTAL.modelTail` half-moves after it leaves the rest of the file.
 */
export function analyseLines(study: Study, dec: Decisions, answers: Map<string, CovAnswer>): LineInfo[] {
  const g = graphOf(study);
  const alive = aliveIn(dec);
  const color = dec.color;
  const modelOnly = (m: Move) => m.games.length > 0 && m.games.every((x) => g.models.has(x));
  const seen = new Set<string>();
  const out: LineInfo[] = [];
  for (const raw of crystalLines(study, dec)) {
    // a model game's tail, shortened
    let moves = raw.moves;
    const from = moves.findIndex(modelOnly);
    if (from >= 0 && moves.length - from > CRYSTAL.modelTail) {
      let n = from + CRYSTAL.modelTail;
      while (n > 0 && moves[n - 1].side !== color) n--;
      moves = moves.slice(0, n);
    }
    if (!moves.length) continue;
    const key = moves[moves.length - 1].mid;
    if (seen.has(key)) continue;
    seen.add(key);
    const line: CLine = { root: raw.root, moves };
    const reasons: Reason[] = [];
    let chance = 1, main = true, split: Move | null = null;
    const shares = new Map<string, number>();
    const off = new Set<string>(), known = new Set<string>();
    let deepTheory = 0;
    moves.forEach((m, i) => {
      const a = answers.get(m.from);
      // masters still know it, this deep
      if (a && dbGames(a.masters) >= COVERAGE.refNode && i >= CRYSTAL.theoryPly) deepTheory = m.no;
      if (m.side === color) {
        if (praised(m.nags)) reasons.push({ kind: 'tactic', text: tr('Táctica: {0}', `${nodeLabel(m)}${m.nags.includes(3) ? '!!' : '!'}`), score: m.nags.includes(3) ? 2 : 1, at: i });
        // the player's side's typical mistake here: a popular move that scores less than the file's
        const recs = moveRecords(m.fromFen, a?.lichess);
        const tot = dbGames(a?.lichess);
        const mine = recs.get(m.uci);
        let top: [string, MoveRecord] | null = null;
        for (const e of recs) if (!top || e[1].games > top[1].games) top = e;
        if (top && mine && top[0] !== m.uci && tot && top[1].games >= CRYSTAL.failGames && top[1].games / tot >= CRYSTAL.failShare) {
          const gap = scoreOf(mine, color) - scoreOf(top[1], color);
          if (gap >= CRYSTAL.failGap) reasons.push({ kind: 'fail', text: tr('Aquí el {0} juega {1} y puntúa {2} puntos menos que {3}', pctText(top[1].games / tot), top[1].san, Math.round(gap * 100), nodeLabel(m)), score: gap * (top[1].games / tot) * 10, at: i });
        }
        return;
      }
      // a rival's reply
      const c = counts(m, answers);
      const sh = c ? c.share : fileShare(g, m, alive);
      shares.set(m.mid, sh);
      chance *= sh;
      if (c) known.add(m.mid);
      if (c ? !c.counts : faulted(m.nags)) off.add(m.mid);
      if (c && !c.counts) { main = false; split ??= m; }
      const rec = a ? moveRecord(m.fromFen, a.lichess, m.uci) : null;
      if (rec) {
        const sc = scoreOf(rec, color), base = a?.lichess ? scoreOf(a.lichess, color) : 0.5;
        if ((faulted(m.nags) && rec.games >= 10) || (rec.games >= CRYSTAL.errorGames && sc >= CRYSTAL.errorScore && sc - base >= CRYSTAL.errorGap)) {
          reasons.push({ kind: 'error', text: tr('{0} se juega: {1} partidas en Lichess y puntúas {2}', `${nodeLabel(m)}${faulted(m.nags) ? '?' : ''}`, rec.games, pctText(sc)), score: Math.log10(rec.games) * (sc - base + 0.5), at: i });
        }
        const lt = dbGames(a?.lichess);
        if (c && !c.counts && c.db === 'masters' && lt && rec.games >= CRYSTAL.humanGames && rec.games / lt >= CRYSTAL.humanShare) {
          reasons.push({ kind: 'human', text: tr('Plan humano: {0} ({1} en Lichess, {2} en Maestros)', nodeLabel(m), pctText(rec.games / lt), pctText(c.share)), score: rec.games / lt, at: i });
        }
      } else if (faulted(m.nags)) {
        reasons.push({ kind: 'error', text: tr('{0}? (error según el archivo)', nodeLabel(m)), score: 0.5, at: i });
      }
    });
    // where it ends: a model game, the file's verdict, how it goes in practice, a comment
    const last = moves[moves.length - 1], end = moves.length - 1;
    const model = study.games.find((x) => last.games.includes(x.index) && x.model);
    if (model && modelOnly(last)) reasons.push({ kind: 'promised', text: tr('Partida modelo: {0}', `${model.name}${model.sub ? ` – ${model.sub}` : ''}`), score: 3, at: end });
    const verdict = moves.slice(-3).flatMap((m) => m.nags).find((n) => OUR_EVAL[color].includes(n));
    if (verdict) reasons.push({ kind: 'promised', text: tr('El archivo la valora {0}', EVAL_TEXT[verdict]), score: 2 + (verdict >= 18 ? 0.5 : 0), at: end });
    const endA = answers.get(last.to);
    if (endA?.lichess && dbGames(endA.lichess) >= CRYSTAL.practiceGames) {
      const sc = scoreOf(endA.lichess, color);
      if (sc >= CRYSTAL.practiceScore) reasons.push({ kind: 'promised', text: tr('En la práctica puntúas {0} ({1} partidas en Lichess)', pctText(sc), dbGames(endA.lichess)), score: 1 + sc, at: end });
    }
    if (last.note) reasons.push({ kind: 'promised', text: tr('Comentada en el archivo: «{0}»', last.note.length > 80 ? last.note.slice(0, 79) + '…' : last.note), score: 1, at: end });
    if (deepTheory) reasons.push({ kind: 'theory', text: tr('Muy teórica: los maestros la juegan hasta la jugada {0}', deepTheory), score: deepTheory / 10, at: end });
    reasons.sort((a, b) => RANK[a.kind] - RANK[b.kind] || b.score - a.score);
    out.push({ line, key, chance, main, split, shares, off, known, reasons });
  }
  return out;
}

/* ---------------- the branches ---------------- */

/**
 * A branch: the lines the rival's replies that count do not tell apart. `path` is those replies (the file's moves,
 * where the lines part), `lines` the lines of the branch with the one proposed first, and `rep` its key.
 */
export interface Branch {
  path: Move[];
  lines: LineInfo[];
  /** how likely the rival is to come to it from the start (the file's shares where the databases do not know) */
  mass: number;
  rep: string;
}

export interface Proposal {
  /** the lines proposed: one for each branch, in the file's order */
  chosen: string[];
  /** the branches, in the file's order */
  branches: Branch[];
  /** the lines of the rival's replies that do not count, in the file's order: set aside, not proposed */
  aside: string[];
}

/** What a line teaches from its index `from`: 3 a model game, 2 the file's verdict or a !!, 1 a comment, a ! or how it works in practice, 0 none. */
const teaching = (x: LineInfo, from: number) => Math.floor(Math.max(0, ...x.reasons.filter((r) => (r.kind === 'promised' || r.kind === 'tactic') && r.at >= from).map((r) => r.score)));

/**
 * One line for each branch, at most `target` branches. The lines are grouped by the rival's replies that count: a
 * reply counts where the databases say so (and is played from `CRYSTAL.minMass` of the games from the start), and,
 * where they do not know, unless the file calls it a mistake. The branches are made best first: the group most
 * likely to come up is split at its next position with two replies that count, as long as the target allows. A
 * reply that does not count, at a position where one does, takes its lines out of the group: they are set aside.
 * Of a branch the line proposed is the most instructive (`teaching`) of the likely ones (`CRYSTAL.repChance`), and of
 * equal ones the most likely.
 */
export function proposeBranches(infos: LineInfo[], target: number): Proposal {
  const order = new Map(infos.map((x, i) => [x.key, i]));
  const aside = new Set<LineInfo>();
  interface G { lines: LineInfo[]; at: number; path: Move[]; fork: [Move, LineInfo[]][] | null }
  // lines through each move, and through each position (the file's weight of a reply where the databases do not know)
  const through = new Map<string, number>(), atPos = new Map<string, number>();
  for (const x of infos) for (const m of x.line.moves) { through.set(m.mid, (through.get(m.mid) ?? 0) + 1); atPos.set(m.from, (atPos.get(m.from) ?? 0) + 1); }
  /** a rival's reply's share: the databases', else its part of the file's lines through the position */
  const shareOf = (x: LineInfo, m: Move) => (x.known.has(m.mid) ? x.shares.get(m.mid) ?? 1 : (through.get(m.mid) ?? 1) / (atPos.get(m.from) ?? 1));
  /** how likely the rival is to come to a group's position (the index `at` of its lines) from the start */
  const massTo = (g: G, at: number) => g.lines[0].line.moves.slice(0, at).reduce((m, mv) => (g.lines[0].shares.has(mv.mid) ? m * shareOf(g.lines[0], mv) : m), 1);
  /** where a group's lines first differ (null: they never do, or one ends there), as the lines by the move they play */
  const forkOf = (g: G): { at: number; parts: [Move, LineInfo[]][] } | null => {
    let at = g.at;
    for (;;) {
      const first = g.lines[0].line.moves[at];
      if (!first) return null;
      if (g.lines.some((x) => x.line.moves[at] !== first)) break;
      at++;
    }
    const parts = new Map<Move, LineInfo[]>();
    for (const x of g.lines) {
      const m = x.line.moves[at];
      if (!m) return null;
      parts.set(m, [...(parts.get(m) ?? []), x]);
    }
    return { at, parts: [...parts.entries()] };
  };
  /** whether the replies of a part count there */
  const counts = (g: G, at: number, [m, ls]: [Move, LineInfo[]]) => {
    const x = ls[0];
    if (x.off.has(m.mid)) return false;
    return !x.known.has(m.mid) || massTo(g, at) * (x.shares.get(m.mid) ?? 1) >= CRYSTAL.minMass;
  };
  /** goes on to the next position where two replies count; a reply that does not, where only one does, sets its lines aside */
  const settle = (g: G): G => {
    for (;;) {
      const f = forkOf(g);
      if (!f) { g.fork = null; return g; }
      g.at = f.at;
      const good = f.parts.filter((p) => counts(g, f.at, p));
      if (good.length >= 2) { g.fork = good; return g; }
      if (good.length === 0) { g.fork = null; return g; }
      for (const p of f.parts) if (p !== good[0]) p[1].forEach((x) => aside.add(x));
      g.lines = good[0][1];
      g.at = f.at + 1;
    }
  };
  const start: G[] = [];
  for (const root of new Set(infos.map((x) => x.line.root))) start.push(settle({ lines: infos.filter((x) => x.line.root === root), at: 0, path: [], fork: null }));
  const leaves: G[] = [];
  let open = start;
  while (open.length) {
    open.sort((a, b) => massTo(b, b.at) - massTo(a, a.at));
    const g = open.shift()!;
    if (!g.fork) { leaves.push(g); continue; }
    const total = open.length + leaves.length + 1;
    if (total - 1 + g.fork.length > target) { leaves.push({ ...g, fork: null }); continue; }
    const f = forkOf(g)!;
    for (const p of f.parts) if (!g.fork.includes(p)) p[1].forEach((x) => aside.add(x));
    for (const [m, ls] of g.fork) open.push(settle({ lines: ls, at: f.at + 1, path: [...g.path, m], fork: null }));
  }
  leaves.sort((a, b) => Math.min(...a.lines.map((x) => order.get(x.key)!)) - Math.min(...b.lines.map((x) => order.get(x.key)!)));
  const branches = leaves.map((g): Branch => {
    const from = g.path.length ? g.lines[0].line.moves.indexOf(g.path[g.path.length - 1]) : 0;
    // not through a reply that does not count (unless all are), then the most instructive, then the most likely, then the file's order
    const clean = g.lines.filter((x) => !x.line.moves.some((m) => x.off.has(m.mid)));
    const any = clean.length ? clean : g.lines;
    const top = Math.max(...any.map((x) => x.chance));
    const pool = any.filter((x) => x.chance >= top * CRYSTAL.repChance);
    const ranked = [...pool].sort((a, b) => teaching(b, from) - teaching(a, from) || b.chance - a.chance || order.get(a.key)! - order.get(b.key)!);
    const rep = ranked[0];
    const rest = g.lines.filter((x) => x !== rep).sort((a, b) => b.chance - a.chance || order.get(a.key)! - order.get(b.key)!);
    return { path: g.path, lines: [rep, ...rest], mass: massTo(g, g.at), rep: rep.key };
  });
  const keep = new Set(branches.flatMap((b) => b.lines));
  return {
    chosen: branches.map((b) => b.rep),
    branches,
    aside: infos.filter((x) => aside.has(x) && !keep.has(x)).map((x) => x.key),
  };
}

/** A branch's name: the rival's replies that make it («5...Be7 · 9...a5»). */
export const branchName = (b: Pick<Branch, 'path'>) => b.path.map(nodeLabel).join(' · ');

/** The lines kept: the proposal, with what the player put in or took out. */
export function chosenOf(infos: LineInfo[], proposed: Pick<Proposal, 'chosen'>, pick: Record<string, boolean>): LineInfo[] {
  const on = new Set(proposed.chosen);
  for (const [k, v] of Object.entries(pick)) if (v) on.add(k); else on.delete(k);
  return infos.filter((x) => on.has(x.key));
}

/* ---------------- sealing ---------------- */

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
    // every branch too small for a chapter: the group stays one chapter (not scattered into «Otras líneas»)
    if (!big.length) { g.done = true; continue; }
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

/**
 * Chapters of the branches kept: the lines go by the first reply of the rival's that tells branches apart («Si juega
 * 5...Be7»); a chapter with fewer than `CRYSTAL.chapterMin` lines goes to «Otras líneas» at the end, and so do the
 * smallest while there are more than `max` chapters, and the lines the player took from the set-aside ones. Each line
 * is titled by the replies that make its branch (after the chapter's own).
 */
export function branchChapters(proposal: Proposal, infos: LineInfo[], keep: Set<string>, max: number, base = 'Principal'): CChapter[] {
  if (max < 1) return [];
  const groups = new Map<string, { move: Move | null; lines: CLine[]; whole: CLine[] }>();
  const inBranch = new Set<string>();
  for (const b of proposal.branches) {
    const first = b.path[0] ?? null;
    for (const x of b.lines) {
      inBranch.add(x.key);
      if (!keep.has(x.key)) continue;
      const k = first?.mid ?? '';
      if (!groups.has(k)) groups.set(k, { move: first, lines: [], whole: [] });
      const g = groups.get(k)!;
      g.lines.push({ ...x.line, title: b.path.slice(1).map(nodeLabel).join(' · ') });
      g.whole.push({ ...x.line, title: branchName(b) });
    }
  }
  const extra = infos.filter((x) => keep.has(x.key) && !inBranch.has(x.key)).map((x) => x.line);
  let list = [...groups.values()];
  // room for one chapter only: everything in it
  if (max === 1) return [{ name: base.slice(0, 80), lines: [...list.flatMap((g) => g.whole), ...extra] }].filter((c) => c.lines.length);
  // (when every chapter is small, they stay chapters)
  const anyBig = list.some((g) => g.lines.length >= CRYSTAL.chapterMin);
  const small = (g: (typeof list)[number]) => anyBig && g.move !== null && g.lines.length < CRYSTAL.chapterMin;
  let pool: CLine[] = [...list.filter(small).flatMap((g) => g.whole), ...extra];
  list = list.filter((g) => !small(g));
  // too many chapters: the smallest go to the last one
  while (list.length + (pool.length ? 1 : 0) > max && list.length > 0) {
    const i = list.reduce((m, g, j) => (g.lines.length < list[m].lines.length ? j : m), 0);
    pool = [...pool, ...list[i].whole];
    list = list.filter((_, j) => j !== i);
  }
  const res: CChapter[] = list.map((g) => ({ name: (g.move ? `Si juega ${nodeLabel(g.move)}` : base).slice(0, 80), lines: g.lines }));
  if (pool.length) res.push({ name: 'Otras líneas', lines: pool });
  return res;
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
      const devs = l.title ? [l.title] : l.moves.filter((m) => (below.get(m.from)?.size ?? 0) > 1).map(nodeLabel).filter((x) => !c.name.split(' · ').includes(x));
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
