/**
 * A working PGN read whole: every game (a study's chapter) merged into one tree of moves, with what the file says
 * about each move: its symbols (!, ?, $n), whether it has a comment of its own, and whether it is a game's main
 * move. ChessBase exports and Lichess studies alike: comments `{…}` and `;`, symbols or `$n`, and the board
 * commands of both (`[%cal …]`, `[%csl …]`, `[%evp …]`, `[%clk …]`, `[#]`), which are not comments.
 *
 * The Cristalización (`shared/crystal.ts`) works on this tree.
 */
import { Chess } from 'chess.js';
import { START_FEN, posKey } from './repertoire';
import { tr } from './tr';

/** The move symbols as NAGs: 1 !, 2 ?, 3 !!, 4 ??, 5 !?, 6 ?! */
export const NAG = { good: 1, mistake: 2, brilliant: 3, blunder: 4, interesting: 5, dubious: 6 } as const;
const SYMBOL: Record<string, number> = { '!': 1, '?': 2, '!!': 3, '??': 4, '!?': 5, '?!': 6 };
/** a move the file praises (! or !!) */
export const praised = (nags: number[]) => nags.includes(NAG.good) || nags.includes(NAG.brilliant);
/** a move the file calls a mistake (?, ?? or ?!) */
export const faulted = (nags: number[]) => nags.includes(NAG.mistake) || nags.includes(NAG.blunder) || nags.includes(NAG.dubious);

export interface StudyGame {
  index: number;
  /** White, else Event («Contra e5») */
  name: string;
  /** Black, when it says something («7...exd4») */
  sub: string;
  /** the ends of its variations (its lines, before merging) */
  lines: number;
  /** a real game (both players named, a result): a model game, not a chapter of analysis */
  model: boolean;
}

export interface SNode {
  /** the moves from its root (`fen|` first when the root is not the starting position), space-separated: stable */
  id: string;
  uci: string;
  san: string;
  /** who played it */
  side: 'w' | 'b';
  /** the full-move number it was played at */
  no: number;
  /** the position after it */
  key: string;
  /** the position after it, as FEN (to go on from it without replaying the line) */
  fen: string;
  /** half-moves from the root */
  ply: number;
  kids: SNode[];
  parent: SNode | null;
  /** its symbols, from every game it is in */
  nags: number[];
  /** a comment of its own: after it, or at the start of a variation that begins with it */
  note: string | null;
  /** in how many games it is the main continuation */
  main: number;
  /** the games it is in */
  games: number[];
  /** the order it was first read in */
  seen: number;
}

export interface StudyRoot { fen: string; key: string; kids: SNode[] }

const sanKey = (san: string) => san.replace(/[+#]+$/, '');

export interface StudyError { index: number; name: string; reason: string }

export interface Study {
  games: StudyGame[];
  /** one per starting position (nearly always one) */
  roots: StudyRoot[];
  errors: StudyError[];
  /** moves in the merged tree */
  nodes: number;
}

/* ---------------- reading the text ---------------- */

type Tok = { t: 'open' } | { t: 'close' } | { t: 'comment'; text: string } | { t: 'nag'; n: number } | { t: 'move'; san: string };

/** A comment's words, without the board commands and diagram marks («» when nothing is left). */
export function commentText(raw: string): string {
  return raw.replace(/\[%[^\]]*\]/g, ' ').replace(/\[#\]/g, ' ').replace(/\s+/g, ' ').trim();
}

function tokens(movetext: string): Tok[] {
  const out: Tok[] = [];
  const s = movetext;
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === '{') {
      const end = s.indexOf('}', i + 1);
      const text = s.slice(i + 1, end < 0 ? s.length : end);
      out.push({ t: 'comment', text });
      i = end < 0 ? s.length : end + 1;
      continue;
    }
    if (ch === ';') {
      const end = s.indexOf('\n', i + 1);
      out.push({ t: 'comment', text: s.slice(i + 1, end < 0 ? s.length : end) });
      i = end < 0 ? s.length : end + 1;
      continue;
    }
    if (ch === '(') { out.push({ t: 'open' }); i++; continue; }
    if (ch === ')') { out.push({ t: 'close' }); i++; continue; }
    if (/\s/.test(ch)) { i++; continue; }
    let j = i;
    while (j < s.length && !/[\s(){};]/.test(s[j])) j++;
    word(s.slice(i, j), out);
    i = j;
  }
  return out;
}

function word(w: string, out: Tok[]) {
  if (w.startsWith('$')) { const n = Number(w.slice(1)); if (Number.isInteger(n)) out.push({ t: 'nag', n }); return; }
  if (/^(1-0|0-1|1\/2-1\/2|½-½|\*)$/.test(w)) return;
  let m = w.replace(/^\d+\.+/, '');              // «12.», «12...», «12.Nf3»
  if (!m) return;
  const suffix = /([!?]{1,2})$/.exec(m);
  if (suffix) m = m.slice(0, -suffix[1].length);
  // evaluation signs written apart (±, +-, =, ∞…) are not moves
  if (!/^[a-hKQRBNPO0-]/.test(m) || /^(\+-|-\+|=|\+=|=\+|±|∓|∞|-)$/.test(m)) {
    if (suffix && SYMBOL[suffix[1]] && out.length) out.push({ t: 'nag', n: SYMBOL[suffix[1]] });
    return;
  }
  m = m.replace(/^0-0-0/, 'O-O-O').replace(/^0-0/, 'O-O');
  out.push({ t: 'move', san: m });
  if (suffix && SYMBOL[suffix[1]]) out.push({ t: 'nag', n: SYMBOL[suffix[1]] });
}

/** One game as a tree of SAN moves (the first child of each node is the main continuation). */
interface GNode { san: string; kids: GNode[]; nags: number[]; note: string | null }

function gameTree(toks: Tok[]): GNode {
  const root: GNode = { san: '', kids: [], nags: [], note: null };
  let cur = root;                 // the last move played in the current variation
  let before: GNode | null = null; // where it was played from
  let pending: string | null = null; // a comment at the start of a variation: it goes to the variation's first move
  let started = false;            // the current variation has a move
  const stack: { cur: GNode; before: GNode | null; started: boolean }[] = [];
  for (const k of toks) {
    if (k.t === 'open') {
      stack.push({ cur, before, started });
      cur = before ?? cur; before = null; started = false; pending = null;
      continue;
    }
    if (k.t === 'close') {
      const st = stack.pop();
      if (st) ({ cur, before, started } = st);
      pending = null;
      continue;
    }
    if (k.t === 'comment') {
      const text = commentText(k.text);
      if (!text) continue;
      if (started) cur.note = cur.note ? `${cur.note} ${text}` : text;
      else if (stack.length) pending = pending ? `${pending} ${text}` : text;   // a game's opening comment protects nothing
      continue;
    }
    if (k.t === 'nag') { if (started && !cur.nags.includes(k.n)) cur.nags.push(k.n); continue; }
    const node: GNode = { san: k.san, kids: [], nags: [], note: pending };
    pending = null;
    cur.kids.push(node);
    before = cur;
    cur = node;
    started = true;
  }
  return root;
}

export function headers(game: string): Record<string, string> {
  const h: Record<string, string> = {};
  const re = /^\s*\[(\w+)\s+"((?:[^"\\]|\\.)*)"\s*\]\s*$/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(game))) h[m[1]] = m[2].replace(/\\(.)/g, '$1');
  return h;
}

/** The games of a PGN text (byte-order mark and Windows line ends allowed). */
export function studyGames(text: string): string[] {
  const src = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const games: string[] = [];
  let cur: string[] = [];
  let seenMoves = false;
  for (const raw of src.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('[') && !line.startsWith('[%') && /^\[\w+\s+"/.test(line) && seenMoves) {
      games.push(cur.join('\n'));
      cur = [];
      seenMoves = false;
    }
    if (line && !/^\[\w+\s+"/.test(line)) seenMoves = true;
    cur.push(raw);
  }
  if (cur.some((l) => l.trim())) games.push(cur.join('\n'));
  return games.filter((g) => /\S/.test(g));
}

const clean = (v: string | undefined) => (v ?? '').trim().replace(/^\?$/, '');

/* ---------------- the merged tree ---------------- */

/**
 * Every game of the text merged into one tree of moves, a step at a time: it yields how far it got (games read, of
 * how many) every few hundred new moves, so a long study can be read without freezing the page (`readStudyAsync`).
 * `maxNodes` bounds the work on an absurd file.
 */
export function* studyReader(text: string, maxNodes = 200_000): Generator<{ done: number; total: number }, Study> {
  const study: Study = { games: [], roots: [], errors: [], nodes: 0 };
  const raws = studyGames(text);
  let order = 0, sinceYield = 0;
  for (let index = 0; index < raws.length; index++) {
    yield { done: index, total: raws.length };
    const raw = raws[index];
    const h = headers(raw);
    const white = clean(h.White), black = clean(h.Black), event = clean(h.Event);
    const name = white || event || `Partida ${index + 1}`;
    const movetext = raw.split('\n').filter((l) => !/^\s*\[\w+\s+"/.test(l)).join('\n');
    const fen = h.SetUp === '1' && h.FEN ? h.FEN.trim() : START_FEN;
    const result = clean(h.Result);
    const game: StudyGame = {
      index, name, sub: black, lines: 0,
      model: !!white && !!black && !/[()]/.test(black) && /^(1-0|0-1|1\/2-1\/2)$/.test(result),
    };
    study.games.push(game);
    let chess: Chess;
    try { chess = new Chess(fen); } catch { study.errors.push({ index, name, reason: 'FEN inicial no válido' }); continue; }
    const tree = gameTree(tokens(movetext));
    if (!tree.kids.length) { study.errors.push({ index, name, reason: tr('La partida no tiene jugadas') }); continue; }
    const key0 = posKey(chess);
    let root = study.roots.find((r) => r.key === key0);
    if (!root) { root = { fen, key: key0, kids: [] }; study.roots.push(root); }
    const prefix = fen === START_FEN ? '' : `${fen}|`;
    // depth first, with a stack (lines of a hundred moves and more). A move already in the tree is found by its SAN,
    // without chess.js (a study's chapters repeat the same moves again and again); only a new move is played, from
    // its parent's FEN.
    type Frame = { g: GNode; kids: SNode[]; parent: SNode | null; from: string; path: string; ply: number };
    const stack: Frame[] = [{ g: tree, kids: root.kids, parent: null, from: chess.fen(), path: '', ply: 0 }];
    while (stack.length) {
      const f = stack.pop()!;
      if (!f.g.kids.length) { game.lines++; continue; }
      const next: Frame[] = [];
      for (let i = 0; i < f.g.kids.length; i++) {
        if (study.nodes >= maxNodes) break;
        const k = f.g.kids[i];
        const want = sanKey(k.san);
        let n = f.kids.find((x) => sanKey(x.san) === want);
        if (!n) {
          chess.load(f.from);
          const no = chess.moveNumber(), side = chess.turn();
          let mv;
          try { mv = chess.move(k.san, { strict: false }); } catch {
            study.errors.push({ index, name, reason: tr('Jugada no válida: {0}{1}{2}', no, side === 'w' ? '.' : '...', k.san) });
            continue;
          }
          const uci = mv.from + mv.to + (mv.promotion ?? '');
          n = f.kids.find((x) => x.uci === uci);
          if (!n) {
            const id = f.path ? `${f.path} ${uci}` : `${prefix}${uci}`;
            n = { id, uci, san: mv.san, side, no, key: posKey(chess), fen: chess.fen(), ply: f.ply + 1, kids: [], parent: f.parent, nags: [], note: null, main: 0, games: [], seen: order++ };
            f.kids.push(n);
            study.nodes++;
            sinceYield++;
          }
        }
        for (const x of k.nags) if (!n.nags.includes(x)) n.nags.push(x);
        if (k.note && !n.note) n.note = k.note;
        if (i === 0) n.main++;
        if (!n.games.includes(index)) n.games.push(index);
        next.push({ g: k, kids: n.kids, parent: n, from: n.fen, path: n.id, ply: f.ply + 1 });
      }
      for (let i = next.length - 1; i >= 0; i--) stack.push(next[i]);
      if (sinceYield >= 400) { sinceYield = 0; yield { done: index, total: raws.length }; }
    }
  }
  return study;
}

/** Every game of the text merged into one tree of moves (at once). */
export function readStudy(text: string, maxNodes = 200_000): Study {
  const it = studyReader(text, maxNodes);
  for (;;) { const r = it.next(); if (r.done) return r.value; }
}

/** The same, giving the page a breath every few milliseconds. */
export async function readStudyAsync(text: string, onProgress?: (p: { done: number; total: number }) => void, signal?: AbortSignal): Promise<Study> {
  const it = studyReader(text);
  let t = Date.now();
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
    if (Date.now() - t > 40) {
      onProgress?.(r.value);
      await new Promise((res) => setTimeout(res, 0));
      if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
      t = Date.now();
    }
  }
}

/** Every move of the tree, parents before children. */
export function* nodesOf(study: Study): Generator<SNode> {
  const stack: SNode[] = [];
  for (const r of study.roots) for (let i = r.kids.length - 1; i >= 0; i--) stack.push(r.kids[i]);
  while (stack.length) {
    const n = stack.pop()!;
    yield n;
    for (let i = n.kids.length - 1; i >= 0; i--) stack.push(n.kids[i]);
  }
}

/** The ends of the merged tree (its lines before any decision). */
export function studyLines(study: Study): number {
  let n = 0;
  for (const x of nodesOf(study)) if (!x.kids.length) n++;
  return n;
}

/** «12...Nf6» */
export const nodeLabel = (n: Pick<SNode, 'no' | 'side' | 'san'>) => `${n.no}${n.side === 'w' ? '.' : '...'}${n.san}`;

/** The moves to a node, as labels («1.d4 Nf6 2.g3 …» is built by the caller). */
export function pathOf(n: SNode): SNode[] {
  const out: SNode[] = [];
  for (let x: SNode | null = n; x; x = x.parent) out.push(x);
  return out.reverse();
}
