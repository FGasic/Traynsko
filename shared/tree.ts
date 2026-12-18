/**
 * The repertoire as a tree of positions (the Biblioteca's viewer and its «Árbol»): for each position, the moves the
 * repertoire plays from it and the lines that play them, with transpositions joined (positions by key, without
 * move counters, as in the «Depuración»). One tree per colour: a position where White moves is the player's move in
 * a White chapter and the opponent's in a Black one.
 */
import type { Line, Repertoire } from './types';
import { START_FEN, posKey, traceLine } from './repertoire';
import { Chess } from 'chess.js';

/** A line passing through a move: its chapter, the line, and the index of the move in it. */
export interface LineRef { rep: Repertoire; line: Line; ply: number }

export interface TreeMove {
  uci: string;
  san: string;
  /** «14.Qxd5», «14...Qb6» (as first written from this position) */
  label: string;
  /** the player's move (the chapter's colour moves here), or the opponent's */
  own: boolean;
  /** the lines that play it here, in the repertoire's order */
  refs: LineRef[];
}

export interface TreeNode {
  key: string;
  fen: string;
  turn: 'w' | 'b';
  /** moves from here, the most played first (ties: the repertoire's order) */
  moves: TreeMove[];
  /** lines that end in this position */
  ends: LineRef[];
}

export interface RepTree {
  color: 'w' | 'b';
  nodes: Map<string, TreeNode>;
  /** where the tree starts: the starting position of the first line (the initial position for most repertoires) */
  root: string;
}

/** The tree of the chapters of one colour. Illegal lines are left out. */
export function buildTree(reps: Repertoire[], color: 'w' | 'b'): RepTree {
  const nodes = new Map<string, TreeNode>();
  const order = new Map<string, number>(); // first time a move was seen, to keep the repertoire's order on ties
  let root: string | null = null;
  const nodeAt = (key: string, fen: string, turn: 'w' | 'b') => {
    let n = nodes.get(key);
    if (!n) nodes.set(key, (n = { key, fen, turn, moves: [], ends: [] }));
    return n;
  };
  let seen = 0;
  for (const rep of reps) {
    if (rep.color !== color) continue;
    for (const line of rep.lines) {
      const t = traceLine(line);
      if (!t) continue;
      if (root === null) root = t.steps[0]?.key ?? posKey(new Chess(line.fen || START_FEN));
      t.steps.forEach((s, ply) => {
        const n = nodeAt(s.key, s.fen, s.turn);
        let m = n.moves.find((x) => x.uci === s.uci);
        if (!m) { n.moves.push((m = { uci: s.uci, san: s.san, label: s.label, own: s.turn === color, refs: [] })); order.set(`${s.key}|${s.uci}`, seen++); }
        m.refs.push({ rep, line, ply });
      });
      const endTurn = new Chess(t.endFen).turn();
      nodeAt(t.endKey, t.endFen, endTurn).ends.push({ rep, line, ply: t.steps.length });
    }
  }
  for (const n of nodes.values()) n.moves.sort((a, b) => b.refs.length - a.refs.length || order.get(`${n.key}|${a.uci}`)! - order.get(`${n.key}|${b.uci}`)!);
  return { color, nodes, root: root ?? posKey(new Chess(START_FEN)) };
}

/** A position where the player has more than one move: a contradiction. */
export const contradicts = (n: TreeNode | undefined) => !!n && n.moves.filter((m) => m.own).length > 1;

/** The contradictions of a tree, in the order their positions first appear. */
export function contradictions(tree: RepTree): TreeNode[] {
  return [...tree.nodes.values()].filter(contradicts);
}

/** How many different lines pass through (or end in) a position. */
export function linesThrough(n: TreeNode | undefined): number {
  if (!n) return 0;
  const ids = new Set<string>();
  for (const m of n.moves) for (const r of m.refs) ids.add(`${r.rep.id}:${r.line.id}`);
  for (const r of n.ends) ids.add(`${r.rep.id}:${r.line.id}`);
  return ids.size;
}

/** Play `path` (uci moves) from `fen`: the positions passed and where it ends (null if a move is illegal). */
export function walkPath(fen: string, path: string[]): { keys: string[]; fen: string; labels: string[] } | null {
  try {
    const c = new Chess(fen);
    const keys = [posKey(c)], labels: string[] = [];
    for (const u of path) {
      const no = c.moveNumber(), turn = c.turn();
      const m = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
      labels.push(turn === 'w' ? `${no}.${m.san}` : `${no}...${m.san}`);
      keys.push(posKey(c));
    }
    return { keys, fen: c.fen(), labels };
  } catch { return null; }
}
