// The repertoire as a tree of positions (Biblioteca: el visor de líneas).
import { buildTree, contradicts } from '../shared/tree';
import { posKey } from '../shared/repertoire';
import { Chess } from 'chess.js';
import type { Line, Repertoire } from '../shared/types';

let ok = 0, failed = 0;
/** the keys of the positions along `path` from `fen` (null if a move is illegal) */
function walkPath(fen: string, path: string[]): { keys: string[] } | null {
  try {
    const c = new Chess(fen);
    const keys = [posKey(c)];
    for (const u of path) { c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); keys.push(posKey(c)); }
    return { keys };
  } catch { return null; }
}
function check(c: boolean, name: string) { if (c) ok++; else { failed++; console.log('FAIL', name); } }

const L = (id: string, uci: string, white = id): Line => ({ id, event: '', white, black: '', uci });
const sic: Repertoire = { id: 's', name: 'Siciliana', color: 'b', lineCount: 4, lines: [
  L('najdorf', 'e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6'),
  L('alapin', 'e2e4 c7c5 c2c3 d7d5'),
  L('nc3', 'e2e4 c7c5 b1c3 b8c6'),
  L('najdorf6be3', 'e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6 c1e3 e7e5'),
] };
const fr: Repertoire = { id: 'f', name: 'Francesa', color: 'b', lineCount: 1, lines: [L('adv', 'e2e4 e7e6 d2d4 d7d5 e4e5 c7c5')] };
const wh: Repertoire = { id: 'w', name: 'Blancas', color: 'w', lineCount: 1, lines: [L('w1', 'e2e4 c7c5 g1f3')] };

const t = buildTree([sic, fr, wh], 'b');
const start = posKey(new Chess());
const root = t.nodes.get(start)!;
check(t.root === start && t.color === 'b', 'the root is the initial position');
check(root.moves.length === 1 && root.moves[0].san === 'e4' && !root.moves[0].own && root.moves[0].refs.length === 5, 'one opponent move from the start, through every black line (the white chapter is another tree)');
const afterE4 = t.nodes.get(walkPath(new Chess().fen(), ['e2e4'])!.keys[1])!;
check(afterE4.moves.map((m) => m.san).join() === 'c5,e6' && afterE4.moves.every((m) => m.own), 'two of my moves after 1.e4: the most played first');
check(contradicts(afterE4), 'two of my moves in one position: a contradiction');
const afterC5 = t.nodes.get(walkPath(new Chess().fen(), ['e2e4', 'c7c5'])!.keys[2])!;
check(afterC5.moves.map((m) => m.san).join() === 'Nf3,c3,Nc3' && !contradicts(afterC5), 'the opponent replies (2 lines with Nf3 first), no contradiction');
check(afterC5.moves[0].refs.map((r) => r.line.id).join() === 'najdorf,najdorf6be3' && afterC5.moves[0].refs[0].ply === 2, 'each move knows its lines and the ply');
check(afterC5.moves[0].label === '2.Nf3', 'labels with the move number');
const najEnd = t.nodes.get(walkPath(new Chess().fen(), 'e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6'.split(' '))!.keys[10])!;
check(najEnd.ends.map((r) => r.line.id).join() === 'najdorf' && najEnd.moves.map((m) => m.san).join() === 'Be3', 'a line that ends where another goes on');
check([...t.nodes.values()].filter(contradicts).map((n) => n.key).join() === afterE4.key && !contradicts(undefined), 'one contradiction in the tree');
const tw = buildTree([sic, fr, wh], 'w');
check(tw.nodes.get(start)!.moves[0].own && tw.nodes.get(start)!.moves[0].refs.length === 1, 'the white tree: my move at the start');

// transpositions are joined
const tr: Repertoire = { id: 't', name: 'T', color: 'w', lineCount: 2, lines: [L('a', 'd2d4 g8f6 c2c4 e7e6'), L('b', 'c2c4 e7e6 d2d4 g8f6 b1c3')] };
const tt = buildTree([tr], 'w');
const same = walkPath(new Chess().fen(), 'd2d4 g8f6 c2c4 e7e6'.split(' '))!.keys[4];
check(tt.nodes.get(same)!.ends.length === 1 && tt.nodes.get(same)!.moves[0].san === 'Nc3', 'transposition: one position for both orders');
check(tt.nodes.get(start)!.moves.length === 2 && contradicts(tt.nodes.get(start)), 'two first moves of mine: a contradiction at the start');

// illegal lines and FEN starts
const bad: Repertoire = { id: 'x', name: 'X', color: 'b', lineCount: 1, lines: [L('bad', 'e2e4 e2e4')] };
check(buildTree([bad], 'b').nodes.size === 0, 'an illegal line is left out');
const fen = 'rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
const fenRep: Repertoire = { id: 'z', name: 'Z', color: 'b', lineCount: 1, lines: [{ ...L('f1', 'g1f3 d7d6'), fen }] };
const tf = buildTree([fenRep], 'b');
check(tf.root === posKey(new Chess(fen)) && tf.nodes.get(tf.root)!.moves[0].san === 'Nf3', 'a line from a FEN: the tree starts there');
check(buildTree([], 'w').nodes.size === 0, 'no lines: empty');

console.log(`tree: ${ok} ok, ${failed} failed`);
if (failed) process.exit(1);
