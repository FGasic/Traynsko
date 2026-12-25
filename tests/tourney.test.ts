// Preparación de torneo (shared/tourney.ts): where each folder's line is cut, its other ways, chapters by opening, and
// training with several defences together (a move of another line is not a mistake).
import { readFileSync } from 'fs';
import { cutsOf, defenceOf, forkRule, guessSide, lineOf, namedPly, prepare, readFolders, type Folder } from '../shared/tourney';
import { nodeLabel } from '../shared/pgnTree';
import { planImport, problems, START_FEN, walk } from '../shared/repertoire';
import { NeteroRun, type Plan } from '../src/lib/netero';
import { lineKey } from '../shared/picks';
import type { Repertoire } from '../shared/types';

let ok = 0, failed = 0;
const check = (cond: unknown, what: string) => { if (cond) ok++; else { failed++; console.log('FAIL', what); } };

(async () => {
  const text = readFileSync('tests/fixtures/tourney.pgn', 'utf8');
  const read = await readFolders(text);
  check(read.folders.length === 5 && !read.errors.length, 'a folder for each game');
  check(guessSide(read.folders) === 'b', 'the colour is the one that makes the last move');
  const fs = prepare(read.folders, 'b');
  const end = (f: Folder) => nodeLabel(f.main[f.cut - 1]);
  const [benko, grun, scand, bd3, bg5] = fs;

  // titles
  check(nodeLabel(grun.main[namedPly(grun.main, grun.name, grun.sub, grun.event) - 1]) === '8...Qa5', 'the last move the title names, in Spanish letters');
  check(namedPly(benko.main, 'Sin jugadas', '13...h1') === 0, 'a title without moves of the line names none');
  const castle = (await readFolders('1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. O-O Nf6 5. d3 d6 *')).folders[0];
  check(namedPly(castle.main, '4.000') === 0 && namedPly(castle.main, '4.00 Cf6') === 8, 'castling written with zeros, and the move after it without a number');
  check(namedPly(castle.main, '3.Ab5') === 0 && namedPly(castle.main, '3.Ac4') === 5, 'a numbered move is the one played there');

  // cuts
  check(end(benko) === '11...d5', `at least move 10, and on while a capture is pending (${end(benko)})`);
  check(end(grun) === '11...O-O', `not left in check nor in the middle of a trade (${end(grun)})`);
  check(end(scand) === '10...Nc6', `a title too short to say: move 10 (${end(scand)})`);
  check(end(bd3) === '14...f5', `the title's variation, and nothing hanging (${end(bd3)})`);
  check(end(bg5).startsWith('13...'), `two folders of one trunk each get to their own move (${end(bg5)})`);
  check(fs.every((f) => f.main[f.cut - 1].side === 'b' && cutsOf(f.main, 'b').includes(f.cut)), 'every line ends with the player\'s move');
  const bad = prepare((await readFolders('1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. Ng5 $4 Qxg5 *')).folders, 'b')[0];
  check(end(bad) === '3...Bc5', 'the line stops before a rival\'s move the file calls a mistake');

  // other ways
  const labels = (f: Folder) => f.alts.map((a) => a.label);
  check(labels(benko).includes('10.a4') && !labels(benko).includes('10.b6'), 'the rival\'s other ways that the file praises, not its mistakes');
  check(!labels(benko).includes('10.Bd3'), 'nor one that comes back to a line already there');
  check(!labels(benko).includes('6.dxe6') && !labels(benko).includes('8.Nxf6+'), 'not those before the move that names the folder, nor a single unremarked move');
  check(labels(grun).includes('9.Rb1'), 'a variation analysed further');
  check(bd3.alts.some((a) => a.own && a.label === '13...Be7'), 'another move of the player\'s that the file prefers');

  // chapters and lines
  const names = { [grun.main[5].key]: 'D85|Grünfeld Defense: Exchange Variation', [benko.main[9].key]: 'A57|Benko Gambit Accepted' };
  check(defenceOf(grun.main, names, false) === 'Grünfeld Defense' && defenceOf(grun.main, names, true) === 'Defensa Grünfeld', 'a chapter for each opening');
  check(defenceOf(benko.main, names, false) === 'Benko Gambit' && defenceOf(scand.main, names, true) === null, 'its accepted and declined lines together; none without a name');
  const lines = fs.map((f, i) => lineOf({ folder: f, path: f.main, cut: f.cut }, `l${i}`));
  check(lines[1].white === 'Grünfeld' && lines[1].black === '7.Ae3 8...Da5' && !lines[1].fen && !!walk(lines[1]), 'a folder\'s line keeps its name');
  const free = planImport([], lines, 'b', 70, {}, true), strict = planImport([], lines, 'b', 70);
  check(free.adding === 5 && strict.adding < 5, `several defences together: ${free.adding} lines, against ${strict.adding} in any other repertoire`);
  const entries = lines.map((line) => ({ id: line.id, line, color: 'b' as const }));
  check(problems(entries, true).length === 0 && problems(entries).some((p) => p.kind === 'contradiction'), 'the server\'s check allows it only there');
  check(problems([...entries, { ...entries[0], id: 'x' }], true).some((p) => p.kind === 'contained'), 'a repeated line is still refused');

  // training
  const fork = forkRule(entries);
  const after = (...sans: string[]) => { const w = fs.find((f) => sans.every((s, i) => f.main[i]?.san === s))!; return w.main[sans.length - 1].fen; };
  check(fork(after('e4'), 'd7d5') && fork(after('e4'), 'c7c5') && !fork(after('e4'), 'e7e5'), 'after 1.e4, both defences and no other move');
  check(!fork(START_FEN, 'e2e4'), 'the rival\'s moves are not forks');
  const rep: Repertoire = { id: 'r', name: 'T', color: 'b', lineCount: 5, lines };
  const plan: Plan = { mode: 'full', scope: null, fp: null, eligible: false, inScope: 1, activeInScope: 1, lines: [{ key: lineKey(lines[2]), rep, line: lines[2] }] };
  let now = 0;
  const run = new NeteroRun(plan, 'w', () => now, () => 0.5);
  run.fork = fork;
  (run as any).start?.();
  if (run.status === 'ready') (run as any).begin?.();
  while (run.autoDue) run.autoMove();
  check(run.userTurn, 'the line waits for the player');
  now += 9000;
  const f1 = run.userMove('c7c5');
  check(f1.kind === 'fork' && f1.expected === 'd5' && run.fails === 0 && run.attempts === 0, 'the Sicilian in the Scandinavian line: not a fail');
  now += 1000;
  const f2 = run.userMove('d7d5');
  check(f2.kind === 'ok' && [...run.nodes.values()][0].ok && [...run.nodes.values()][0].ms <= 1000, 'the right move afterwards counts as right at the first try, without the time before');
  while (run.autoDue) run.autoMove();
  check(run.userMove('a7a6').kind === 'wrong' && run.fails === 1, 'any other move is still a fail');

  console.log(`tourney: ${ok} ok, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
