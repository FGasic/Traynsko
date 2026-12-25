/**
 * «Preparación de torneo»: a PGN with one folder (a game with its variations) for each thing the rivals play, turned
 * into short lines to practise before a round. The question is not whether the theory is covered but whether the
 * position the rival goes for is on the board: each folder gives one line, cut as soon as it has that shape
 * (`proposeCut`), and the game is played from there. The rival's other ways, before the cut only, are offered apart.
 *
 * Several defences live together in such a repertoire: nothing here is a contradiction. `defenceOf` groups the lines
 * by opening (the chapters), and `forkRule` tells training that a move of another line is not a mistake.
 */
import { Chess, type Square } from 'chess.js';
import { faulted, headers, praised, readStudyAsync, studyGames, nodeLabel, type SNode, type StudyError } from './pgnTree';
import { NOTES, START_FEN, posKey, traceLine } from './repertoire';
import { loose } from './order';
import type { Line } from './types';

export const TOURNEY = {
  /** a line is not cut before the player's move of this number, unless the file ends first */
  minMove: 10,
  /** after the shape is there, the most of the player's moves added until nothing hangs */
  settle: 4,
  /** a move named in the title without its number is looked for this many half-moves further */
  window: 12,
  /** a variation of the rival's is an analysis of its own from this many ends (fewer: only if the file praises it) */
  altEnds: 3,
  /** the other ways of a folder shown at once (the rest, folded) */
  altShown: 2,
  /** the player's moves after an alternative leaves the folder's line, at least */
  altMoves: 2,
};

export type Color = 'w' | 'b';

/** Another way in a folder: a rival's move, or another move of the player's that the file praises. */
export interface Alt { id: string; own: boolean; label: string; path: SNode[]; cut: number; ends: number; praised: boolean }

export interface Folder {
  index: number;
  name: string;
  sub: string;
  event: string;
  fen: string;
  /** the game's first moves, with all that follows */
  root: SNode[];
  /** the game's main line, whole */
  main: SNode[];
  /** half-moves of it that make the line (the player's move is the last one) */
  cut: number;
  alts: Alt[];
}

/* ---------------- moves named in a title ---------------- */

const ES: Record<string, string> = { K: 'R', Q: 'D', R: 'T', B: 'A', N: 'C' };
const bare = (san: string) => san.replace(/[+#x=!?]/g, '');
/** A move as a title may write it, with English or Spanish letters. */
const spellings = (san: string) => { const b = bare(san); return [b, b.replace(/[KQRBN]/g, (c) => ES[c])]; };

/** `named` («Tfc8», «Axf», «000») is the move `san`; `loosely`: the title may stop short («10.Axf»). */
function says(named: string, san: string, loosely: boolean): boolean {
  const t = bare(named).replace(/^0-?0-?0$/, 'O-O-O').replace(/^0-?0$/, 'O-O');
  return spellings(san).some((s) => s === t || (loosely && t.length >= 2 && s.startsWith(t))
    // the title leaves out which of two pieces («Cd7» for «Cbd7»)
    || (/^[A-Z][a-h][1-8]$/.test(t) && s[0] === t[0] && s.endsWith(t.slice(1))));
}

const NAMED = /(\d{1,3})\s*(\.{3}|…|\.)\s*(O-O-O|O-O|0-0-0|0-0|000|00|[A-Za-z][A-Za-z0-9]*(?:[1-8a-h]))|\b(O-O-O|O-O|[KQRBNRDTAC][a-h1-8]?x?[a-h][1-8]|[a-h](?:x[a-h])?[1-8])\b/g;

/**
 * The last half-move of `main` that the title names («7.Cd5 … 15.000», «Asalto (Ch4 y Ac2)»): how many half-moves
 * until it, or 0. Numbered moves are looked for at their number, the others shortly after the one before.
 */
export function namedPly(main: SNode[], ...titles: string[]): number { return named(main, titles).shape; }

/** The same, and the last of the rival's moves named with its number («9.Ad2»): what makes the folder that variation. */
export function named(main: SNode[], titles: string[], color?: Color): { shape: number; rival: number } {
  let at = 0, rival = 0;
  for (const title of titles) {
    for (const m of title.matchAll(NAMED)) {
      if (m[1]) {
        const no = Number(m[1]), side = m[2] === '.' ? 'w' : 'b';
        const i = main.findIndex((n) => n.no === no && n.side === side);
        if (i >= 0 && i + 1 > at && says(m[3], main[i].san, true)) { at = i + 1; if (side !== color) rival = at; }
      } else {
        const end = Math.min(main.length, at + TOURNEY.window);
        for (let i = at; i < end; i++) if (says(m[4], main[i].san, false)) { at = i + 1; break; }
      }
    }
  }
  return { shape: at, rival };
}

/* ---------------- where to cut ---------------- */

/** Nothing is pending after this half-move: no check, no recapture and no piece of either side to be won (pawns apart). */
export function settled(n: SNode): boolean {
  const c = new Chess(n.fen);
  if (n.san.includes('x') && c.attackers(n.uci.slice(2, 4) as Square, c.turn()).length) return false;
  return !c.isCheck() && loose(c, 'w', false) === 0 && loose(c, 'b', false) === 0;
}

/**
 * How many half-moves of `path` make the line: up to the player's reply to half-move `shape` (where the variation
 * already has its shape), not before move `minMove`, and a little further while something hangs. It stops short
 * of a rival's move the file calls a mistake: what a good rival would not play is left to the game.
 */
export function proposeCut(path: SNode[], color: Color, shape: number, minMove = TOURNEY.minMove): number {
  const own: number[] = [];
  for (let i = 0; i < path.length; i++) {
    if (i >= shape && path[i].side !== color && faulted(path[i].nags)) break;
    if (path[i].side === color) own.push(i + 1);
  }
  if (!own.length) return 0;
  let k = own.findIndex((p) => p >= shape && path[p - 1].no >= minMove);
  if (k < 0) return own[own.length - 1];
  for (let extra = 0; extra < TOURNEY.settle && k + 1 < own.length && !settled(path[own[k] - 1]); extra++) k++;
  return own[k];
}

/** The player's moves of a path, as cuts (half-moves): what − and + go through. */
export const cutsOf = (path: SNode[], color: Color): number[] => path.flatMap((n, i) => (n.side === color ? [i + 1] : []));

/* ---------------- the folders ---------------- */

const mainFrom = (n: SNode, kids = n.kids): SNode[] => {
  const out: SNode[] = [];
  // after leaving the main line: the file's first move that it does not call a mistake
  for (let at = kids; at.length;) { const next = at.find((x) => !faulted(x.nags)); if (!next) break; out.push(next); at = next.kids; }
  return out;
};
const endsOf = (n: SNode): number => { let e = 0; const st = [n]; while (st.length) { const x = st.pop()!; if (!x.kids.length) e++; else st.push(...x.kids); } return e; };

export interface Folders { folders: Folder[]; errors: StudyError[]; raw: number }

/** The games of the text read one by one (each is a folder), without freezing the page. */
export async function readFolders(text: string, onProgress?: (done: number, total: number) => void): Promise<Folders> {
  const out: Folders = { folders: [], errors: [], raw: 0 };
  const games = studyGames(text);
  let t = Date.now();
  for (let index = 0; index < games.length; index++) {
    const s = await readStudyAsync(games[index]);
    const h = headers(games[index]);
    out.errors.push(...s.errors.map((e) => ({ ...e, index, name: h.White && h.White !== '?' ? e.name : `${index + 1}` })));
    const root = s.roots[0];
    if (root?.kids.length) {
      const main: SNode[] = [];
      for (let at = root.kids; at.length; at = at[0].kids) main.push(at[0]);
      const ok = (v?: string) => (v ?? '').trim().replace(/^\?$/, '');
      out.raw += s.games[0].lines;
      out.folders.push({ index, name: ok(h.White) || ok(h.Event), sub: ok(h.Black), event: ok(h.Event), fen: root.fen, root: root.kids, main, cut: 0, alts: [] });
    }
    if (Date.now() - t > 40) { onProgress?.(index + 1, games.length); await new Promise((r) => setTimeout(r, 0)); t = Date.now(); }
  }
  return out;
}

/** The colour the folders are for: who makes the last move of most lines. */
export function guessSide(folders: Folder[]): Color {
  const b = folders.filter((f) => f.main[f.main.length - 1].side === 'b').length;
  return b * 2 >= folders.length ? 'b' : 'w';
}

const shared = (a: SNode[], b: SNode[]) => { let n = 0; while (n < a.length && n < b.length && a[n].uci === b[n].uci) n++; return n; };

/** Each folder with its line cut and its other ways, for the colour played. */
export function prepare(folders: Folder[], color: Color): Folder[] {
  const titles = folders.map((f) => named(f.main, [f.name, f.sub, f.event], color));
  const cuts = folders.map((f, i) => proposeCut(f.main, color, titles[i].shape));
  // two folders of the same trunk: each goes on until its own move
  folders.forEach((f, i) => folders.forEach((g, j) => {
    if (i === j || f.fen !== g.fen) return;
    const n = shared(f.main, g.main);
    if (n < f.main.length && cuts[i] <= n) cuts[i] = Math.max(cuts[i], proposeCut(f.main, color, n + 1));
  }));
  // every position some folder's line goes through: a variation that comes back to one is already there
  const seen = new Set(folders.flatMap((f, i) => f.main.slice(0, cuts[i]).map((n) => n.key)));
  return folders.map((f, i) => ({ ...f, cut: cuts[i], alts: altsOf(f, titles[i].rival, cuts[i], color, seen) }));
}

/** The other ways between the move that names the folder (before it, the rival is playing something else) and the cut. */
function altsOf(f: Folder, from: number, cut: number, color: Color, seen: Set<string>): Alt[] {
  const out: Alt[] = [];
  for (let i = Math.max(1, from); i < cut; i++) {
    const main = f.main[i];
    for (const n of f.main[i - 1].kids) {
      if (n === main || faulted(n.nags)) continue;
      const own = n.side === color, good = praised(n.nags) || n.nags.includes(5), ends = endsOf(n);
      // the player's own alternatives only when the file prefers them to the main one
      if (own ? !praised(n.nags) || praised(main.nags) : !good && ends < TOURNEY.altEnds) continue;
      const path = [...f.main.slice(0, i), n, ...mainFrom(n)];
      const c = proposeCut(path, color, own ? i + 3 : i + 2 * TOURNEY.altMoves);
      if (c <= i || path.slice(i, c).some((x) => seen.has(x.key))) continue;
      out.push({ id: `${f.index}:${n.id}`, own, label: nodeLabel(n), path, cut: c, ends, praised: praised(n.nags) });
    }
  }
  // the most worked on first; a praised one counts as well worked
  const weight = (a: Alt) => a.ends + (a.praised ? 20 : 0);
  return out.sort((a, b) => weight(b) - weight(a));
}

/* ---------------- lines and chapters ---------------- */

/** One line to save: a folder's, or one of its other ways. */
export interface Pick { folder: Folder; path: SNode[]; cut: number; label?: string }

/** engine output and games' results are not ideas to keep */
const NOISE = /^\s*(stockfish|sf\s*\+|sf\d|lc0|leela|komodo|houdini|new engine|1-0|0-1|½-½|1\/2-1\/2)|\{?\[%eval/i;

/** What the file says after each half-move of the line (its comments), to read in the viewer. */
export function notesOf(path: SNode[]): Line['notes'] {
  const out: Record<string, string> = {};
  path.forEach((n, i) => { if (n.note && !NOISE.test(n.note)) out[i + 1] = n.note.slice(0, NOTES.length); });
  return Object.keys(out).length ? out : undefined;
}

export function lineOf(p: Pick, id: string): Line {
  const { folder: f } = p, notes = notesOf(p.path.slice(0, p.cut));
  return {
    id, event: f.event, white: f.name || nodeLabel(p.path[p.cut - 1]), black: [f.sub, p.label].filter(Boolean).join(' · '),
    ...(f.fen === START_FEN ? {} : { fen: f.fen }), uci: p.path.slice(0, p.cut).map((n) => n.uci).join(' '),
    ...(notes ? { notes } : {}),
  };
}

const FAMILY_ES: Record<string, string> = {
  'Alekhine Defense': 'Defensa Alekhine', 'Benko Gambit': 'Gambito Volga (Benko)', 'Benoni Defense': 'Defensa Benoni', 'Bogo-Indian Defense': 'Defensa Bogoindia',
  'Caro-Kann Defense': 'Defensa Caro-Kann', 'Catalan Opening': 'Apertura Catalana', 'Dutch Defense': 'Defensa Holandesa', 'English Opening': 'Apertura Inglesa',
  'French Defense': 'Defensa Francesa', 'Grünfeld Defense': 'Defensa Grünfeld', 'Italian Game': 'Apertura Italiana', "King's Gambit": 'Gambito de Rey',
  "King's Indian Defense": 'Defensa India de Rey', "King's Indian Attack": 'Ataque Indio de Rey', 'London System': 'Sistema Londres', 'Modern Defense': 'Defensa Moderna',
  'Nimzo-Indian Defense': 'Defensa Nimzoindia', 'Nimzo-Larsen Attack': 'Ataque Nimzo-Larsen', 'Old Indian Defense': 'Defensa India Antigua', "Petrov's Defense": 'Defensa Petrov',
  'Philidor Defense': 'Defensa Philidor', 'Pirc Defense': 'Defensa Pirc', "Queen's Gambit Accepted": 'Gambito de Dama Aceptado', "Queen's Gambit Declined": 'Gambito de Dama Rehusado',
  "Queen's Indian Defense": 'Defensa India de Dama', "Queen's Pawn Game": 'Peón de Dama', 'Réti Opening': 'Apertura Réti', 'Ruy Lopez': 'Apertura Española',
  'Scandinavian Defense': 'Defensa Escandinava', 'Scotch Game': 'Apertura Escocesa', 'Semi-Slav Defense': 'Defensa Semieslava', 'Sicilian Defense': 'Defensa Siciliana',
  'Slav Defense': 'Defensa Eslava', 'Tarrasch Defense': 'Defensa Tarrasch', 'Trompowsky Attack': 'Ataque Trompowsky', 'Vienna Game': 'Apertura Vienesa',
};

/**
 * The opening a line belongs to, as a chapter's name: that of the last named position it goes through («Sicilian
 * Defense: Lasker-Pelikan…» → its family). `names`: opening names by position («B33|…», `src/lib/explorer.ts`).
 */
export function defenceOf(path: SNode[], names: Record<string, string>, spanish: boolean): string | null {
  let full = '';
  for (const n of path) { const e = names[n.key] ?? names[n.fen.split(' ').slice(0, 4).join(' ')]; if (e) full = e.slice(e.indexOf('|') + 1); }
  if (!full) return null;
  const fam = full.split(':')[0].replace(/^(Benko Gambit|King's Gambit)\b.*$/, '$1').trim();
  return (spanish && FAMILY_ES[fam]) || fam;
}

/* ---------------- training with several defences ---------------- */

/** In this position, the player's move `uci` is not the line's but another line of the repertoire plays it. */
export type ForkFn = (fen: string, uci: string) => boolean;

/** The rule of a tournament repertoire: the moves of the player's in each position, over all its lines. */
export function forkRule(lines: { color: Color; line: { fen?: string; uci: string } }[]): ForkFn {
  let own: Map<string, Set<string>> | null = null;
  return (fen, uci) => {
    if (!own) {
      own = new Map();
      for (const { color, line } of lines) for (const s of traceLine(line)?.steps ?? []) {
        if (s.turn !== color) continue;
        const at = own.get(s.key);
        if (at) at.add(s.uci); else own.set(s.key, new Set([s.uci]));
      }
    }
    return !!own.get(posKey(new Chess(fen)))?.has(uci);
  };
}
