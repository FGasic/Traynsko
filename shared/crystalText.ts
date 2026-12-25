/**
 * «Texto Cristalizador»: what to keep of a tournament's PGN, written in words (by the player, or by the analysis that
 * made the PGN) and read by rules, without any model: the same text always gives the same lines. It names sections by
 * priority, a defence and its rival each; in each, the positions to keep, «a fondo» or «breve», and what is out.
 *
 * `parseText` turns the words into named moves; `applyText` looks them up in the PGN, seen as one graph of positions
 * (two folders that reach the same position are one). A move the PGN does not have is never made up: named moves come
 * from the text, every other one from the file, and what could not be found or understood is said, sentence by sentence.
 */
import { Chess, type Square } from 'chess.js';
import { faulted, praised, type SNode } from './pgnTree';
import { loose } from './order';
import { START_FEN, posKey } from './repertoire';
import { TOURNEY, named, type Alt, type Color, type Folder } from './tourney';

export const TEXT = {
  /** «a fondo»: up to this move; «breve»: between these two. The text's own rules change them */
  deep: 15, brief: [10, 12] as [number, number],
  /** the rival's other moves in a position, after the last one named */
  alts: 2,
  /** a structure («b3, g3 y c4 contra …g6») is looked for in this many half-moves of each folder */
  structure: 24,
  /** the longest text read */
  max: 20_000,
};

/* ---------------- the words ---------------- */

interface Run { no: number; side: Color; moves: string[] }
interface Loose { own: boolean; move: string; at: number }
export type Depth = 'deep' | 'brief';

type Clause =
  | { t: 'context'; runs: Run[]; block: string }
  | { t: 'target'; runs: Run[]; depth: Depth; plain: boolean; exempt: boolean }
  | { t: 'structure'; rival: string[]; own: string[]; depth: Depth }
  | { t: 'out'; runs: Run[] }
  | { t: 'always'; move: string }
  | { t: 'start'; run: Run }
  | { t: 'said' };

export interface Said { text: string; section: number; clauses: Clause[] }
export interface TextSection { name: string; priority: number }
export interface CrystalText {
  color: Color | null;
  spanish: boolean;
  deep: number; brief: [number, number]; alts: number;
  sections: TextSection[];
  said: Said[];
}

const MOVE = String.raw`(?:O-O-O|O-O|0-0-0|0-0|[KQRBNDTAC]?[a-h]?[1-8]?x?[a-h][1-8](?:=?[QRBNDTAC])?)[+#]?[!?]*`;
const TOKEN = new RegExp(String.raw`(\d{1,2})\s*(\.{3}|…|\.)\s*(${MOVE})(?![A-Za-z0-9])|(\.{3}|…)?\s*(?<![A-Za-z0-9ñáéíóú.])(${MOVE})(?![A-Za-z0-9ñáéíóú])`, 'g');
const strip = (m: string) => m.replace(/[+#!?]/g, '').replace(/^0-0-0$/, 'O-O-O').replace(/^0-0$/, 'O-O');

/** The numbered sequences of a sentence («3.d4 Cxd5 4.Cf3 Af5», «9.d5») and the moves without a number («...Cxd5»). */
function movesOf(s: string): { runs: Run[]; loose: Loose[] } {
  const runs: Run[] = [], loose: Loose[] = [];
  let cur: Run | null = null, end = -1;
  for (const m of s.matchAll(TOKEN)) {
    const at = m.index!, glued = cur !== null && !s.slice(end, at).trim();
    if (m[1]) {
      const no = Number(m[1]), side: Color = m[2] === '.' ? 'w' : 'b';
      const ply = cur ? plyOf(cur) + cur.moves.length : -1;
      if (glued && cur && plyOf({ no, side }) === ply) cur.moves.push(strip(m[3]));
      else runs.push(cur = { no, side, moves: [strip(m[3])] });
    } else if (glued && cur && !m[4]) cur.moves.push(strip(m[5]));
    else { loose.push({ own: !!m[4], move: strip(m[5]), at }); cur = null; }
    end = at + m[0].length;
  }
  return { runs, loose };
}
const plyOf = (r: { no: number; side: Color }) => (r.no - 1) * 2 + (r.side === 'b' ? 1 : 0);

const NUMBER: Record<string, number> = { una: 1, un: 1, one: 1, dos: 2, two: 2, tres: 3, three: 3, cuatro: 4, four: 4, ninguna: 0, no: 0 };
const DEEP = /\b(a fondo|en profundidad|in depth|deep(?:ly)?)\b/i, BRIEF = /\b(breve(?:mente)?|brief(?:ly)?|short)\b/i;
const OUT = /^\s*(fuera|sin|descarta|quita|excluye|elimina|out|drop|without|remove|discard)\b/i;
/** The general rules this works by anyway: said once more in the text, there is nothing to change. */
const BUILT_IN = [
  /una sola (respuesta|jugada)|one (reply|move) (per|in each)/i, /solo (lo que|las jugadas que)|only (what|the moves)/i, /l[ií]nea principal|main line/i,
  /misma posici[oó]n|same position/i, /comentario|comment/i, /no inventes|(do not|don't) (invent|make up)/i, /recorta|trim|prioridad|priority/i, /excepci[oó]n|exception/i,
];

/** Sentences: a point ends one when a capital follows and it is not a move's number. */
const sentences = (s: string) => s.split(/(?<=[a-h][1-8][+#!?]*|[^\d.\s])\.\s+(?=[A-ZÁÉÍÓÚÑ¿¡])|;\s+/).map((x) => x.trim()).filter(Boolean);

/** The text read: its rules, its sections by priority and what each sentence asks for. */
export function parseText(text: string): CrystalText {
  const src = text.slice(0, TEXT.max).replace(/\r\n?/g, '\n');
  const spanish = /(^|[^A-Za-z])[DTAC]x?[a-h][1-8]/.test(src) || /\b(prioridad|breve|fuera|negras|blancas)\b/i.test(src);
  const out: CrystalText = { color: null, spanish, deep: TEXT.deep, brief: TEXT.brief, alts: TEXT.alts, sections: [], said: [] };
  const col = /\b(negras|black)\b|\b(blancas|white)\b/i.exec(src);
  if (col) out.color = col[1] ? 'b' : 'w';
  let where = 'head' as 'head' | 'rules' | 'section';
  const open = (name: string, priority: number) => { out.sections.push({ name: name.trim().replace(/[.:\s]+$/, ''), priority }); where = 'section'; };

  for (const raw of src.split('\n')) {
    const line = raw.replace(/\*\*|__/g, '').trim();
    if (!line) continue;
    const head = /^\W*(?:prioridad|priority)\s*(\d+)\s*[.:)\-–—]*\s*(.*)$/i.exec(line);
    if (head) { open(head[2] || `${out.sections.length + 1}`, Number(head[1])); continue; }
    if (/^\W*(reglas|rules|normas)\b/i.test(line)) { where = 'rules'; continue; }
    const title = /^#+\s+(.*)$/.exec(line);
    if (title && !movesOf(title[1]).runs.length && where !== 'head') { open(title[1], out.sections.length + 1); continue; }
    if (where !== 'section' && where !== 'rules' && !movesOf(line).runs.length) continue;   // the introduction
    if (where === 'rules') { rule(line, out); continue; }
    if (!out.sections.length) open('', 1);
    out.said.push({ text: line.replace(/^[-•*–]\s*/, ''), section: out.sections.length - 1, clauses: clausesOf(line) });
  }
  return out;
}

function rule(line: string, out: CrystalText) {
  let known = BUILT_IN.some((r) => r.test(line));
  for (const [re, set] of [
    [/(?:a fondo|in depth|deep)["”»'’]?\s*[=:]\D*(\d+)/i, (m: RegExpExecArray) => { out.deep = clamp(Number(m[1]), 4, 40); }],
    [/(?:breve|brief|short)["”»'’]?\s*[=:]\D*(\d+)(?:\s*(?:[-–]|a|to|y|o)\s*(\d+))?/i, (m: RegExpExecArray) => { const a = clamp(Number(m[1]), 3, 40); out.brief = [a, Math.max(a, clamp(Number(m[2] ?? m[1]), 3, 40))]; }],
    [/(\d+|\b[a-z]+)\s+(?:alternativas?|alternatives?)/i, (m: RegExpExecArray) => { const n = /^\d+$/.test(m[1]) ? Number(m[1]) : NUMBER[m[1].toLowerCase()]; if (n !== undefined) out.alts = clamp(n, 0, 5); }],
  ] as [RegExp, (m: RegExpExecArray) => void][]) {
    const m = re.exec(line);
    if (m) { set(m); known = true; }
  }
  if (!known) out.said.push({ text: line, section: -1, clauses: [] });
}
const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n));

function clausesOf(line: string): Clause[] {
  const bullet = /^[-•*–]\s/.test(line), out: Clause[] = [];
  let body = line.replace(/^[-•*–]\s*/, '');
  // «(sin ...a6 en la jugada 5)»: what is out, said in passing
  body = body.replace(/\(([^()]*)\)/g, (_, inside: string) => { if (OUT.test(inside)) out.push(...outOf(inside)); return ' '; });
  const lineDepth: Depth | null = DEEP.test(body) ? 'deep' : BRIEF.test(body) ? 'brief' : null;
  const exempt = /excepci[oó]n|exception|segunda opci[oó]n|second option/i.test(body);
  for (const s of sentences(body)) {
    if (OUT.test(s)) { out.push(...outOf(s)); continue; }
    const { runs, loose } = movesOf(s);
    if (/(empie(?:za|ce|zan)|comien(?:za|ce|zan)|abre|starts?|begins?|opens?)\s+(?:siempre\s+)?(con|with|by)/i.test(s) && runs[0]?.no === 1 && runs[0].side === 'w') { out.push({ t: 'start', run: runs[0] }); continue; }
    const always = /\b(siempre|always)\b/i.exec(s);
    if (always) for (const l of loose) if (l.at > always.index) out.push({ t: 'always', move: l.move });
    if (runs.length) {
      if (!bullet && !lineDepth) out.push({ t: 'context', runs, block: /^\s*([^\d:.,]{3,40}?)\s*[,:]?\s*(?=\d)/.exec(s)?.[1].trim() ?? '' });
      else out.push({ t: 'target', runs, depth: DEEP.test(s) ? 'deep' : BRIEF.test(s) ? 'brief' : lineDepth ?? 'deep', plain: !lineDepth, exempt });
    } else if (loose.length >= 3 && !always) {
      const vs = /\b(contra|against|vs)\b/i.exec(s);
      out.push({ t: 'structure', depth: lineDepth ?? 'deep', rival: loose.filter((l) => !(l.own || (vs && l.at > vs.index))).map((l) => l.move), own: loose.filter((l) => l.own || (vs && l.at > vs.index)).map((l) => l.move) });
    }
  }
  return out;
}

function outOf(s: string): Clause[] {
  const at = /(?:\.{3}|…)\s*(\S+?)\s+(?:en la (?:jugada\s+)?|at move |on move )(\d{1,2})/i.exec(s);
  if (at) return [{ t: 'out', runs: [{ no: Number(at[2]), side: 'b', moves: [strip(at[1])] }] }];
  const { runs } = movesOf(s);
  if (runs.length) return [{ t: 'out', runs }];
  // «todas las demás»: only what the text names is kept anyway
  return /dem[aá]s|resto|rest|other/i.test(s) ? [{ t: 'said' }] : [];
}

/* ---------------- moves on the board ---------------- */

const ES: Record<string, string> = { K: 'R', Q: 'D', R: 'T', B: 'A', N: 'C' };
const shown = (san: string, es: boolean) => { const b = san.replace(/[+#=]/g, ''); return es ? b.replace(/[KQRBN]/g, (c) => ES[c]) : b; };
/** The text's «Cxd5», «Cd5» or «Cbd5» is the move `san`. */
function same(named: string, san: string, es: boolean): boolean {
  const a = named.replace(/=/g, ''), b = shown(san, es);
  if (a === b) return true;
  const x = a.replace('x', ''), y = b.replace('x', '');
  return x === y || (/^[A-Z][a-h][1-8]$/.test(x) && y[0] === x[0] && y.endsWith(x.slice(1)));
}

interface Step { uci: string; san: string; side: Color; no: number; key: string; fen: string }

function stepsFrom(fen: string, named: string[], es: boolean): Step[] {
  const c = new Chess(fen), out: Step[] = [];
  for (const t of named) {
    const all = c.moves({ verbose: true }), m = all.find((x) => shown(x.san, es) === t) ?? all.find((x) => same(t, x.san, es));
    if (!m) break;
    const side = c.turn(), no = c.moveNumber();
    c.move(m);
    out.push({ uci: m.from + m.to + (m.promotion ?? ''), san: m.san, side, no, key: posKey(c), fen: c.fen() });
  }
  return out;
}

/* ---------------- the PGN as positions ---------------- */

/** A move out of a position, over all the folders. */
interface Go { step: Step; ends: number; main: boolean; bad: boolean; good: boolean; bright: boolean; nags: number[]; note: string | null; folder: number }

class Graph {
  private at = new Map<string, { n: SNode; ends: number; main: boolean; first: boolean; folder: number }[]>();
  readonly startKey = posKey(new Chess(START_FEN));
  constructor(folders: Folder[]) {
    folders.forEach((f, folder) => {
      if (f.fen !== START_FEN) return;
      const ends = new Map<SNode, number>(), order: SNode[] = [];
      for (const st = [...f.root]; st.length;) { const n = st.pop()!; order.push(n); st.push(...n.kids); }
      for (let i = order.length - 1; i >= 0; i--) ends.set(order[i], order[i].kids.reduce((s, k) => s + ends.get(k)!, 0) || 1);
      const add = (from: string, kids: SNode[], main: boolean) => kids.forEach((n, i) => {
        const list = this.at.get(from);
        const e = { n, ends: ends.get(n)!, main: main && i === 0, first: i === 0, folder };
        if (list) list.push(e); else this.at.set(from, [e]);
      });
      add(this.startKey, f.root, true);
      const mains = new Set(f.main);
      for (const n of order) if (n.kids.length) add(n.key, n.kids, mains.has(n));
    });
  }
  has(key: string) { return this.at.has(key); }
  /**
   * The moves of a position, the best guide first: a folder's main line; then, of the variation that got here by these
   * very moves (`path`), its first move; then the first moves of the others, the most worked on before.
   */
  moves(key: string, path = ''): Go[] {
    const by = new Map<string, Go & { first: number; direct: boolean }>();
    for (const e of this.at.get(key) ?? []) {
      const { n } = e, direct = e.first && !!path && n.id === `${path} ${n.uci}`, note = n.note;
      const g = by.get(n.uci);
      if (!g) { by.set(n.uci, { step: n, ends: e.ends, main: e.main, first: e.first ? e.ends : 0, direct, bad: faulted(n.nags), good: praised(n.nags), bright: n.nags.includes(5), nags: [...n.nags], note, folder: e.folder }); continue; }
      if ((e.main && !g.main) || (e.main === g.main && e.ends > g.ends)) g.folder = e.folder;
      g.main ||= e.main; g.direct ||= direct; g.first += e.first ? e.ends : 0; g.ends = Math.max(g.ends, e.ends);
      g.good ||= praised(n.nags); g.bad ||= faulted(n.nags); g.bright ||= n.nags.includes(5);
      for (const x of n.nags) if (!g.nags.includes(x)) g.nags.push(x);
      if (note && (!g.note || note.length > g.note.length)) g.note = note;
    }
    return [...by.values()].map((g) => ({ ...g, bad: g.bad && !g.good }))
      .sort((a, b) => Number(b.main) - Number(a.main) || Number(a.bad) - Number(b.bad) || Number(b.direct) - Number(a.direct) || b.first - a.first || b.ends - a.ends);
  }
}

/* ---------------- what the text asks for ---------------- */

export interface TextLine {
  id: string;
  section: number;
  /** its part of the section («Rossolimo») */
  block: string;
  /** the rival's moves that tell it from the section's other lines («3.d4 4.Cf3 9.Cc3») */
  name: string;
  /** the folder it follows, by its title */
  from: string;
  /** a move no folder has there, into a position that one does: the line goes from one folder to another */
  joint?: string;
  depth: Depth;
  path: SNode[];
  cut: number;
  alts: Alt[];
  /** the alternatives the text asks for (at most so many in each position) */
  on: string[];
}
export interface Report { text: string; section: number; state: 'ok' | 'part' | 'unknown'; why?: { kind: 'missing' | 'illegal' | 'clash' | 'words' | 'structure' | 'order'; at?: string } }
export interface Applied { lines: TextLine[]; report: Report[]; /** titles of the folders none of the lines goes through */ unused: string[]; trimmed: number }

interface Target { section: number; block: string; from: number; order?: SNode[]; folder?: string; steps: Step[]; depth: Depth; plain: boolean; exempt: boolean; said: number }

/**
 * The lines the text asks for. `limit`: the most lines wanted; what is over goes out from the last priority up, the
 * alternatives before the lines (`trimmed`).
 */
export function applyText(t: CrystalText, folders: Folder[], color: Color, limit: number): Applied {
  const g = new Graph(folders), es = t.spanish;
  const report: Report[] = t.said.map((s) => ({ text: s.text, section: s.section, state: s.clauses.length ? 'ok' : 'unknown', ...(s.clauses.length ? {} : { why: { kind: 'words' as const } }) }));
  const wrong = (i: number, state: Report['state'], why: NonNullable<Report['why']>) => { if (report[i].state === 'ok') { report[i].state = state; report[i].why = why; } };
  const label = (s: { no: number; side: Color; san: string }) => `${s.no}${s.side === 'w' ? '.' : '...'}${shown(s.san, es)}`;

  const targets: Target[] = [];
  const outs = t.sections.map(() => [] as Run[]);
  const always = t.sections.map(() => [] as string[]);
  const starts = t.sections.map(() => null as string[] | null);
  const structures: { section: number; rival: string[]; own: string[]; depth: Depth; said: number }[] = [];

  /** a run played from the first of these paths that reaches it (cut short where the run begins) */
  const play = (run: Run, bases: Step[][], said: number): Step[] | null => {
    const from = plyOf(run);
    let best: { base: Step[]; got: Step[] } | null = null;
    for (const b of from === 0 ? [[]] : bases) {
      if (b.length < from) continue;
      const base = b.slice(0, from), got = stepsFrom(base.length ? base[base.length - 1].fen : START_FEN, run.moves, es);
      if (!best || got.length > best.got.length) best = { base, got };
      if (got.length === run.moves.length) break;
    }
    if (!best || best.got.length < run.moves.length) {
      const i = from + (best?.got.length ?? 0);
      wrong(said, 'part', { kind: 'illegal', at: `${Math.floor(i / 2) + 1}${i % 2 ? '...' : '.'}${run.moves[best?.got.length ?? 0]}` });
      if (!best?.got.length) return null;
    }
    return [...best!.base, ...best!.got];
  };

  let section = -1, context: Step[] = [], block = '', past: Step[][] = [];
  t.said.forEach((s, said) => {
    if (s.section !== section) { section = s.section; context = []; block = ''; past = []; }
    if (section < 0) return;
    for (const c of s.clauses) {
      if (c.t === 'out') outs[section].push(...c.runs);
      else if (c.t === 'always') always[section].push(c.move);
      else if (c.t === 'start') starts[section] = c.run.moves;
      else if (c.t === 'structure') structures.push({ section, rival: c.rival, own: c.own, depth: c.depth, said });
      else if (c.t === 'context') {
        for (const r of c.runs) { const p = play(r, [context, ...past], said); if (p) context = p; }
        block = c.block; past = [];
      } else if (c.t === 'target') {
        const own: Step[][] = [];
        for (const r of c.runs) { const p = play(r, [...own.slice().reverse(), context, ...past], said); if (p) own.push(p); }
        // the ends of the branches named: «8.c4 Cb6, con 9.Cc3 y 9.d5» are two
        const ends = own.filter((p, i) => !own.some((q, j) => j !== i && q.length > p.length && q[p.length - 1].uci === p[p.length - 1].uci && q.slice(0, p.length).every((x, k) => x.uci === p[k].uci)));
        for (const steps of ends) targets.push({ section, block, from: block ? context.length : 0, steps, depth: c.depth, plain: c.plain, exempt: c.exempt, said });
        past.unshift(...own.slice().reverse());
      }
    }
  });
  // a section that only says where it is: that position itself
  t.sections.forEach((_, i) => {
    if (targets.some((x) => x.section === i) || structures.some((x) => x.section === i)) return;
    t.said.forEach((s, said) => { if (s.section === i) for (const c of s.clauses) if (c.t === 'context') { const p = play(c.runs[0], [], said); if (p) targets.push({ section: i, block: c.block, from: 0, steps: p, depth: 'deep', plain: true, exempt: false, said }); } });
  });

  /* the player's move in each position of a section: the text's first */
  const choice = t.sections.map(() => new Map<string, string>());
  const settle = (x: Target) => {
    let key = g.startKey;
    for (const s of x.steps) {
      if (s.side === color) {
        const had = choice[x.section].get(key);
        if (had && had !== s.uci) wrong(x.said, 'part', { kind: 'clash', at: label(s) });
        else choice[x.section].set(key, s.uci);
      }
      key = s.key;
    }
  };
  for (const x of targets) if (!x.exempt) settle(x);

  for (const st of structures) {
    let found = false;
    for (const f of folders) {
      if (f.fen !== START_FEN) continue;
      const rival = new Set(st.rival), own = new Set(st.own);
      let n = 0;
      for (; n < Math.min(f.main.length, TEXT.structure) && rival.size + own.size; n++) {
        const s = f.main[n], set = s.side === color ? own : rival;
        for (const m of set) if (same(m, s.san, es)) set.delete(m);
      }
      if (rival.size + own.size) continue;
      found = true;
      // its order of moves is looked for once the section's other lines have said what the player answers
      targets.push({ section: st.section, block: '', from: 0, order: f.main.slice(0, n), folder: [f.name, f.sub].filter(Boolean).join(' · '), steps: [], depth: st.depth, plain: false, exempt: false, said: st.said });
    }
    if (!found) wrong(st.said, 'unknown', { kind: 'structure' });
  }

  const isOut = (sec: number, path: Step[]) => outs[sec].some((r) => { const a = plyOf(r); return path.length >= a + r.moves.length && r.moves.every((m, i) => same(m, path[a + i].san, es)); });

  /** the biggest analysis the file has after a position */
  const worth = (key: string) => Math.max(0, ...g.moves(key).map((m) => m.ends));
  const joins = new Map<string, Go | null>();
  /** the line on from a position: the text's choice, else the file's main move; at the end of the file's moves, a move into a position it has */
  const next = (x: Target, path: Step[]): Go | null => {
    const at = path[path.length - 1], turn: Color = at.side === 'w' ? 'b' : 'w';
    const all = g.moves(at.key, path.map((n) => n.uci).join(' ')).filter((m) => !isOut(x.section, [...path, m.step]));
    if (turn === color) {
      const want = choice[x.section].get(at.key), named = all.find((m) => m.step.uci === want);
      if (named) return named;
      const pref = all.find((m) => always[x.section].some((a) => same(a, m.step.san, es)));
      if (pref) return pref;
    }
    // the main line as it is, though it goes through a mistake; elsewhere, no mistakes
    const ok = all.find((m) => m.main || !m.bad);
    if (ok || all.length) return ok ?? null;
    const known = joins.get(at.key);
    if (known !== undefined) return known;
    const c = new Chess(at.fen);
    let join: Go | null = null;
    for (const m of c.moves({ verbose: true })) {
      const no = c.moveNumber();
      c.move(m);
      const key = posKey(c), on = g.moves(key);
      if (on.length) { const ends = Math.max(...on.map((o) => o.ends)); if (!join || ends > join.ends) join = { step: { uci: m.from + m.to + (m.promotion ?? ''), san: m.san, side: turn, no, key, fen: c.fen() }, ends, main: false, bad: false, good: false, bright: false, nags: [], note: null, folder: on[0].folder }; }
      c.undo();
    }
    joins.set(at.key, join);
    return join;
  };
  const node = (s: Step, go: Go | null | undefined, before: Step | null): SNode => ({ id: s.uci, uci: s.uci, san: s.san, side: s.side, no: before ? before.no + (before.side === 'b' ? 1 : 0) : 1, key: s.key, fen: s.fen, ply: 0, kids: [], parent: null, nags: go?.nags ?? [], note: go?.note ?? null, main: 0, games: go ? [go.folder] : [], seen: 0 });
  const grow = (x: Target, from: SNode[], until: number): SNode[] => {
    const path = [...from];
    while (path[path.length - 1].no <= until) { const go = next(x, path); if (!go) break; path.push(node(go.step, go, path[path.length - 1])); }
    return path;
  };

  /** after the player's move the rival has nothing to take and is not in check (a piece of his attacked is his to save) */
  const quiet = (n: SNode): boolean => {
    const c = new Chess(n.fen);
    return !c.isCheck() && !(n.san.includes('x') && c.attackers(n.uci.slice(2, 4) as Square, c.turn()).length) && loose(c, color, false) === 0;
  };
  /** where a line stops: the player's last move that leaves nothing hanging between these numbers; past what is named, the first such move */
  const stop = (path: SNode[], named: number, from: number, to: number): number => {
    const own = path.flatMap((n, k) => (n.side === color && k + 1 >= named ? [k + 1] : []));
    if (!own.length) return 0;
    const no = (c: number) => path[c - 1].no, inside = own.filter((c) => no(c) >= from && no(c) <= to);
    const calm = [...inside].reverse().find((c) => quiet(path[c - 1]));
    if (calm) return calm;
    const after = own.filter((c) => no(c) > (inside.length ? to : 0) && no(c) <= Math.max(to, no(own[0])) + 2 && no(c) >= Math.min(from, no(own[own.length - 1])));
    return after.find((c) => quiet(path[c - 1])) ?? inside[inside.length - 1] ?? after[0] ?? own[own.length - 1];
  };

  const lines: TextLine[] = [], kept: Target[] = [], reached = new Set<string>(), seen = new Set<string>(), usedUci = new Set<string>();
  const byPriority = targets.map((x, i) => ({ x, i })).sort((a, b) => t.sections[a.x.section].priority - t.sections[b.x.section].priority || a.i - b.i);
  for (const { x, i } of byPriority) {
    // a structure that a line already there reaches by another order is that line
    if (x.order) {
      if (seen.has(x.order[x.order.length - 1].key)) continue;
      const steps = opening(x.order, starts[x.section], choice[x.section], (key) => g.moves(key).filter((m) => !m.bad).map((m) => m.step.uci), (key) => g.has(key), color, es);
      if (!steps) { wrong(x.said, 'part', { kind: 'order', at: x.folder }); continue; }
      x.steps = steps;
    }
    let key = g.startKey;
    const start: SNode[] = [];
    let lost = -1;
    x.steps.forEach((s, k) => {
      const go = g.moves(key, start.map((n) => n.uci).join(' ')).find((m) => m.step.uci === s.uci);
      start.push(node(s, go, start[k - 1] ?? null));
      if (g.has(s.key)) lost = -1; else if (!go && lost < 0) lost = k;
      key = s.key;
    });
    // a named move the file does not have, and none of its positions comes after it
    if (lost >= 0 && !next(x, start)) { wrong(x.said, 'part', { kind: 'missing', at: label(x.steps[lost]) }); 
      const end = lost ? x.steps[lost - 1].key : g.startKey;
      // what comes before it is a line of its own only when no other goes through there
      if (lost < 8 || seen.has(end) || targets.some((y) => y !== x && y.section === x.section && y.steps.some((q) => q.key === end))) continue;
      start.length = lost; x.steps = x.steps.slice(0, lost);
    } else lost = -1;
    const [from, to] = x.depth === 'deep' ? [t.deep - 3, t.deep] : t.brief;
    const full = lost >= 0 ? start : grow(x, start, Math.max(to, start[start.length - 1].no) + 3);
    const cut = lost >= 0 ? start.length - (start[start.length - 1].side === color ? 0 : 1) : stop(full, start.length, from, to);
    if (!cut) continue;
    const path = full, uci = path.slice(0, cut).map((n) => n.uci).join(' ');
    if (usedUci.has(uci)) continue;
    usedUci.add(uci);
    const fresh = path.slice(0, cut).map((n) => n.key);
    const alts: Alt[] = [], on: string[] = [], short = path[cut - 1].no < from;
    for (let k = start.length; k < cut; k++) {
      if (path[k].side === color) continue;
      const here = g.moves(path[k - 1].key).filter((m) => m.step.uci !== path[k].uci && !m.bad && (m.good || m.bright || short || Math.max(m.ends, worth(m.step.key)) >= TOURNEY.altEnds) && !isOut(x.section, [...path.slice(0, k), m.step]))
        .sort((a, b) => b.ends + (b.good ? 20 : 0) - a.ends - (a.good ? 20 : 0));
      let n = 0;
      for (const m of here) {
        const p = grow(x, [...path.slice(0, k), node(m.step, m, path[k - 1])], Math.max(to, path[k].no + TOURNEY.altMoves) + 3);
        const c = stop(p, k + 2 * TOURNEY.altMoves, Math.min(from, t.brief[0]), Math.max(to, path[k].no + TOURNEY.altMoves));
        if (c <= k || p.slice(k, c).some((q) => seen.has(q.key) || fresh.includes(q.key))) continue;
        const id = `t${i}:${k}:${m.step.uci}`;
        alts.push({ id, own: false, label: label(p[k]), path: p, cut: c, ends: m.ends, praised: m.good });
        for (const q of p.slice(k, c)) fresh.push(q.key);
        // in the last moves it is already the game: offered, not taken
        if (x.depth === 'deep' && !x.plain && path[k].no <= to - TOURNEY.altMoves && n++ < t.alts) on.push(id);
      }
    }
    fresh.forEach((k) => seen.add(k));
    // what this line plays by itself holds for the ones after it: one move of the player's in each position
    if (!x.exempt) for (const q of [{ path, cut }, ...alts.filter((a) => on.includes(a.id))]) { let k0 = g.startKey; for (const n of q.path.slice(0, q.cut)) { if (n.side === color && !choice[x.section].has(k0)) choice[x.section].set(k0, n.uci); k0 = n.key; } }
    for (const q of [{ path, cut }, ...alts]) for (const n of q.path.slice(0, q.cut)) reached.add(n.key);
    const joint = path.findIndex((n, k) => k < cut && !n.games.length);
    const f = folders[[...path.slice(0, cut)].reverse().find((n) => n.games.length)?.games[0] ?? 0];
    lines.push({ id: `t${i}`, section: x.section, block: x.block, name: '', from: [f?.name, f?.sub].filter(Boolean).join(' · '), depth: x.depth, path, cut, alts, on, ...(joint >= 0 ? { joint: label(path[joint]) } : {}) });
    kept.push(x);
  }

  // each line's name: the moves at which its section's lines part
  const forks = t.sections.map(() => new Map<string, Set<string>>());
  const each = (x: Target, f: (s: Step, moves: Set<string>, k: number) => void) => { let key = g.startKey; x.steps.forEach((s, k) => { const m = forks[x.section]; if (!m.has(key)) m.set(key, new Set()); f(s, m.get(key)!, k); key = s.key; }); };
  for (const x of kept) each(x, (s, moves) => moves.add(s.uci));
  kept.forEach((x, i) => {
    const names: string[] = [];
    each(x, (s, moves, k) => { if (k >= x.from && moves.size > 1) names.push(label(s)); });
    const last = x.steps[x.steps.length - 1];
    lines[i].name = names.join(' ') || label(last.side === color && x.steps.length > 1 ? x.steps[x.steps.length - 2] : last);
  });


  /* too many: out from the last priority up, the alternatives first */
  let total = lines.reduce((n, l) => n + 1 + l.on.length, 0), trimmed = 0;
  for (const what of ['alts', 'lines'] as const) for (let k = lines.length - 1; k >= 0 && total > limit; k--) {
    if (what === 'alts') while (lines[k].on.length && total > limit) { lines[k].on.pop(); total--; trimmed++; }
    else { lines.splice(k, 1); total--; trimmed++; }
  }
  // a folder is used when a line goes through what makes it that variation: the last of the rival's moves its title names
  const unused = folders.filter((f) => {
    if (f.fen !== START_FEN) return false;
    const at = named(f.main, [f.name, f.sub, f.event], color);
    return !reached.has(f.main[(at.rival || at.shape || Math.min(16, f.main.length)) - 1].key);
  });
  return { lines, report, unused: unused.map((f) => [f.name, f.sub].filter(Boolean).join(' · ') || `${f.index + 1}`), trimmed };
}

/**
 * The same moves in an order that begins as the section says («lo que empieza con 1.Cf3 o transpone desde ahí») and in
 * which the player's moves are the ones already chosen, or the file's where it has the position. Null: there is none.
 */
function opening(path: SNode[], first: string[] | null, choice: Map<string, string>, file: (key: string) => string[], has: (key: string) => boolean, color: Color, es: boolean): Step[] | null {
  const end = path[path.length - 1].key;
  const sides: Record<Color, SNode[]> = { w: path.filter((n) => n.side === 'w'), b: path.filter((n) => n.side === 'b') };
  if (first) for (let i = first.length - 1, at = 0; i >= 0; i--) {
    const side: Color = i % 2 ? 'b' : 'w', k = sides[side].findIndex((n) => same(first[i], n.san, es));
    if (k < 0) return null;
    const [m] = sides[side].splice(k, 1); sides[side].splice(at, 0, m);
  }
  const c = new Chess(), out: Step[] = [];
  let tries = 0;
  const go = (w: SNode[], b: SNode[]): boolean => {
    if (!w.length && !b.length) return posKey(c) === end;
    if (++tries > 4000) return false;
    const side = c.turn(), mine = side === 'w' ? w : b, key = posKey(c), want = choice.get(key), known = side === color ? (want ? [want] : file(key)) : [];
    const can = out.length < (first?.length ?? 0) ? mine.slice(0, 1) : known.length ? mine.filter((n) => known.includes(n.uci)) : mine;
    // through the file's own positions rather than not
    const to = (m: SNode) => { try { c.move({ from: m.uci.slice(0, 2), to: m.uci.slice(2, 4), promotion: m.uci[4] }); } catch { return 2; } const k = posKey(c); c.undo(); return has(k) ? 0 : 1; };
    for (const m of can.length > 1 ? can.map((n) => ({ n, w: to(n) })).sort((x, y) => x.w - y.w).map((x) => x.n) : can) {
      const no = c.moveNumber();
      let done;
      try { done = c.move({ from: m.uci.slice(0, 2), to: m.uci.slice(2, 4), promotion: m.uci[4] }); } catch { continue; }
      out.push({ uci: m.uci, san: done.san, side, no, key: posKey(c), fen: c.fen() });
      const rest = mine.filter((n) => n !== m);
      if (side === 'w' ? go(rest, b) : go(w, rest)) return true;
      out.pop(); c.undo();
    }
    return false;
  };
  return go(sides.w, sides.b) ? out : null;
}

/** The lines as rows of the tournament's sheet, by section in the order of their priority. */
export function rowsOf(t: CrystalText, a: Applied): { name: string; folders: Folder[] }[] {
  return t.sections.map((s, i) => ({ s, i })).sort((x, y) => x.s.priority - y.s.priority || x.i - y.i).map(({ s, i }) => ({
    name: s.name,
    folders: a.lines.filter((l) => l.section === i).map((l) => ({
      index: a.lines.indexOf(l), name: [l.block, l.name].filter(Boolean).join(' '), sub: l.from, event: s.name, fen: START_FEN, root: [], main: l.path, cut: l.cut, alts: l.alts,
    })),
  })).filter((x) => x.folders.length);
}
