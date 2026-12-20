// Cristalización: the annotated PGN reader (shared/pgnTree.ts) and the decisions on its tree (shared/crystal.ts).
import { Chess } from 'chess.js';
import { NAG, commentText, readStudy, studyLines, nodesOf, type SNode } from '../shared/pgnTree';
import {
  CRYSTAL, analyseLines, branchChapters, branchName, chaptersOf, chosenOf, cleanDecisions, crystalLines, fileNamer, graphOf, guessColor, initDecisions, lineUci,
  ownChoices, proposeBranches, refreshChoices, setDrop, toAsk, toLines, type LineInfo,
} from '../shared/crystal';
import { posKey } from '../shared/repertoire';
import type { CovAnswer } from '../shared/coverage';

let ok = 0, failed = 0;
const check = (cond: unknown, what: string) => { if (cond) ok++; else { failed++; console.log('FAIL', what); } };

// a study as ChessBase or Lichess write it: byte-order mark, Windows line ends, board commands, symbols and $n
const PGN = '\uFEFF' + [
  '[Event "?"]', '[White "Contra e5"]', '[Black "(Principal)"]', '[Result "*"]', '',
  '{[%evp 0,10,12]} {Intro del capítulo} 1. d4 Nf6 2. c4 g6 3. Nc3 Bg7 4. e4 d6 5. Nf3 O-O 6. Be2 e5 {[%cal Ge5d4]} 7. 0-0 Nc6',
  '8. d5 Ne7 (8... Nb8 $6 9. Be3 {Plan sencillo [%csl Gd5]}) 9. Ne1 $1 (9. b4!? Nh5) 9... Nd7 10. Nd3 f5 *', '',
  '[Event "?"]', '[White "Contra c5"]', '[Black "?"]', '[Result "*"]', '',
  '1. d4 Nf6 2. c4 g6 3. Nc3 Bg7 4. e4 d6 5. Nf3 O-O 6. Be2 c5 7. d5 e6 8. O-O exd5 9. cxd5 Re8 10. Nd2 (10. h3?! a6) 10... Na6 *', '',
  '[Event "?"]', '[White "Orden"]', '[Black "?"]', '[Result "*"]', '',
  '1. d4 Nf6 2. c4 g6 3. Nc3 Bg7 4. Nf3 O-O 5. e4 d6 6. h3 e5 7. d5 ; pocas partidas', '*', '',
  '[Event "Olimpiada"]', '[White "Kasparov, G"]', '[Black "Topalov, V"]', '[Result "1-0"]', '',
  '1. d4 Nf6 2. c4 g6 3. Nc3 Bg7 4. e4 d6 5. Nf3 O-O 6. Be2 e5 7. O-O Nc6 8. d5 Ne7 9. Ne1 Nd7 10. Be3 f5 11. f3 1-0', '',
  '[Event "?"]', '[White "Rota"]', '[Black "?"]', '[Result "*"]', '',
  '1. d4 Nf6 2. Qxh7 *', '',
].join('\r\n');

/* ---------- reading ---------- */
check(commentText('[%cal Ge1b1,Ge1d1] [%clk 0:01:00]') === '' && commentText('[#]') === '' && commentText(' Plan [%csl Gd5] sencillo ') === 'Plan sencillo', 'comments: board commands and diagram marks are not words');
const s = readStudy(PGN);
check(s.games.length === 5 && s.roots.length === 1, 'five games, one start');
check(s.errors.length === 1 && s.errors[0].name === 'Rota' && /Qxh7/.test(s.errors[0].reason), 'an illegal move: reported, with its game');
check(s.games[3].model && !s.games[0].model && !s.games[1].model, 'a real game (players, result) is a model game; a chapter is not');
check(s.games[0].name === 'Contra e5' && s.games[0].sub === '(Principal)' && s.games[1].sub === '', 'game names from White and Black');
const all = [...nodesOf(s)];
const at = (sans: string): SNode => {
  let kids = s.roots[0].kids, n: SNode | undefined;
  for (const san of sans.split(' ')) { n = kids.find((k) => k.san.replace(/[+#]$/, '') === san); if (!n) throw new Error(`no ${san} in ${sans}`); kids = n.kids; }
  return n!;
};
const main = 'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2';
/** a move's identity in the decisions: the position before it and its UCI */
const mid = (sans: string) => { const n = at(sans); return `${n.parent ? n.parent.key : s.roots[0].key}|${n.uci}`; };
check(at('d4').games.length === 5 && at('d4').main === 5, 'merged: the first move is in every game, the main move of each');
check(at(`${main} e5 O-O`).games.length === 2, 'castling written 0-0 and O-O is the same move');
check(at(`${main} e5`).note === null, 'only board commands after a move: no comment');
check(at('d4').note === null, "a game's opening comment protects nothing");
check(at(`${main} e5 O-O Nc6 d5 Nb8 Be3`).note === 'Plan sencillo', 'a comment after a move is its own');
check(at(`${main} e5 O-O Nc6 d5 Nb8`).nags.includes(NAG.dubious), '$6 is ?!');
check(at(`${main} e5 O-O Nc6 d5 Ne7 Ne1`).nags.includes(NAG.good) && at(`${main} e5 O-O Nc6 d5 Ne7 b4`).nags.includes(NAG.interesting), '$1 is !, a written !? is !?');
check(at(`${main} c5 d5 e6 O-O exd5 cxd5 Re8 h3`).nags.includes(NAG.dubious), 'a written ?! is ?!');
check(at('d4 Nf6 c4 g6 Nc3 Bg7 Nf3 O-O e4 d6 h3 e5 d5').note === 'pocas partidas', 'a ; comment is a comment');
check(studyLines(s) === 7, 'ends of the merged tree');
check(at('d4 Nf6').id === 'd2d4 g8f6' && at('d4 Nf6').ply === 2 && at('d4 Nf6').no === 1 && at('d4 Nf6').side === 'b', 'node ids, ply, move number and side');
{
  const c = new Chess(); c.move('d4'); c.move('Nf6');
  check(at('d4 Nf6').key === posKey(c) && at('d4 Nf6').fen === c.fen(), 'each node knows its position');
}
// a game from a position (SetUp/FEN) gets a root of its own
const end = readStudy('[White "Final"]\n[SetUp "1"]\n[FEN "1r6/6k1/6p1/7p/7P/6P1/6K1/R7 w - - 0 50"]\n\n50. Ra7+ Kf6 51. Ra6+ *');
check(end.roots.length === 1 && end.roots[0].kids[0].id.startsWith('1r6/6k1/') && end.roots[0].kids[0].no === 50, 'a game from a FEN: its own root, ids and move numbers from it');

/* ---------- the player's colour and moves ---------- */
// a repertoire branches on the rival's moves: the side that branches least is the player's
check(guessColor(readStudy('1. e4 e5 (1... c5 2. Nf3 d6 (2... Nc6 3. d4) 3. d4) (1... e6 2. d4 d5 (2... b6 3. Nc3)) 2. Nf3 Nc6 (2... d6 3. d4) 3. Bb5 *')) === 'w', 'the side that branches least is the player\'s (White)');
check(guessColor(readStudy('1. e4 c5 2. Nf3 (2. c3 Nf6) (2. Nc3 Nc6) d6 3. d4 (3. Bb5+ Bd7) cxd4 *')) === 'b', '…and Black');
const dec0 = initDecisions(s, 'w');
const choices = ownChoices(s, dec0);
const choiceAt = (sans: string) => choices.find((c) => c.key === at(sans).key);
check(choices.length === 5, `five positions with several moves of the player (${choices.length})`);
check(choiceAt('d4 Nf6 c4 g6 Nc3 Bg7')?.pick === at('d4 Nf6 c4 g6 Nc3 Bg7 e4').uci, 'a move order: 4.e4 (main in more games) over 4.Nf3');
check(choiceAt(`${main} e5 O-O Nc6 d5 Ne7`)?.pick === at(`${main} e5 O-O Nc6 d5 Ne7 Ne1`).uci, 'default: the main move (9.Ne1), not the alternative 9.b4!?');
check(choiceAt(`${main} c5 d5 e6 O-O exd5 cxd5 Re8`)?.pick === at(`${main} c5 d5 e6 O-O exd5 cxd5 Re8 Nd2`).uci, 'default: never the move the file calls dubious');
{
  const t = choiceAt('d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O');
  check(!!t && t.options.length === 2 && t.pick === at(main).uci, 'a transposition (4.Nf3 O-O 5.e4 d6): 6.Be2 (main in more games) over 6.h3');
}
check(choiceAt(`${main} e5 O-O Nc6 d5 Ne7 Ne1 Nd7`)?.pick === at(`${main} e5 O-O Nc6 d5 Ne7 Ne1 Nd7 Nd3`).uci, 'a tie in main moves: the first seen');
check(choiceAt(`${main} e5 O-O Nc6 d5 Ne7`)!.path.map((m) => m.san).join(' ') === `${main} e5 O-O Nc6 d5 Ne7`.replace('O-O Nc6', 'O-O Nc6'), 'a choice shows the way to its position');
check(dec0.own[choices[0].key] === choices[0].pick, 'the decisions start with the defaults');
check(ownChoices(s, { color: 'w', skip: [2] }).length === 3, 'a game left out: its alternatives are not asked');
{
  const r = refreshChoices(s, { ...dec0, skip: [2], own: { ...dec0.own, [choices[0].key]: 'zzzz' } });
  check(Object.keys(r.own).length === 3 && Object.values(r.own).every((u) => u !== 'zzzz'), 'refresh: choices no longer asked go, unknown picks take the default');
}

/* ---------- the lines as decided ---------- */
const L = (dec = dec0) => crystalLines(s, dec).map(lineUci);
const uci = (sans: string) => { const c = new Chess(); return sans.split(' ').map((x) => { const m = c.move(x); return m.from + m.to; }).join(' '); };
{
  const ls = crystalLines(s, dec0);
  check(ls.length === 3, `three lines with the defaults (${ls.length})`);
  check(ls.every((l) => l.moves.at(-1)!.side === 'w'), "every line ends with the player's move");
  check(L().includes(uci(`${main} e5 O-O Nc6 d5 Ne7 Ne1 Nd7 Nd3`)), 'the main line, without its last reply (10...f5)');
  check(L().includes(uci(`${main} c5 d5 e6 O-O exd5 cxd5 Re8 Nd2`)), 'the c5 line, to 10.Nd2 (not 10.h3?!)');
  check(!L().some((u) => u.includes(at(`${main} e5 O-O Nc6 d5 Ne7 b4`).uci + ' ')), 'the alternative not chosen is out');
  check(!L().some((u) => u.startsWith(uci('d4 Nf6 c4 g6 Nc3 Bg7 Nf3'))), 'the other move order (4.Nf3) is out with 4.e4 chosen');
}
{
  // another move order chosen: it reaches the same positions, so the file's lines go on from there
  const k = at('d4 Nf6 c4 g6 Nc3 Bg7').key;
  const o = { ...dec0, own: { ...dec0.own, [k]: at('d4 Nf6 c4 g6 Nc3 Bg7 Nf3').uci } };
  const ls = L(o);
  check(ls.length === 3 && ls.includes(uci('d4 Nf6 c4 g6 Nc3 Bg7 Nf3 O-O e4 d6 Be2 e5 O-O Nc6 d5 Ne7 Ne1 Nd7 Nd3')), 'another move order: the main lines through it (transposition)');
  check(ls.every((u) => u.startsWith(uci('d4 Nf6 c4 g6 Nc3 Bg7 Nf3'))), '…and none through the order not chosen');
  // both orders reach the same position: it is gone through once, the other way ends there
  const both = readStudy('1. d4 Nf6 2. g3 g6 3. Bg2 Bg7 4. Nf3 O-O (4... d6 5. O-O) 5. O-O d6 6. c4 * \n\n[White "B"]\n\n1. d4 g6 2. g3 Bg7 3. Bg2 Nf6 4. Nf3 O-O 5. O-O d6 6. c4 *');
  const lb = crystalLines(both, initDecisions(both, 'w')).map(lineUci);
  check(lb.length === 3 && lb.includes(uci('d4 g6 g3 Bg7 Bg2')) && lb.filter((u) => u.endsWith('c2c4')).length === 1, `a transposition is gone through once; the other order ends where it joins, on the player's move (${lb.length})`);
  const h = setDrop(dec0, mid(`${main} e5 O-O Nc6 d5 Nb8`), true);
  check(L(h).length === 2 && !L(h).some((u) => u.includes(at(`${main} e5 O-O Nc6 d5 Nb8`).uci)), 'a move taken out by hand: its line goes');
  check(L(setDrop(h, mid(`${main} e5 O-O Nc6 d5 Nb8`), false)).length === 3, '…and put back');
  check(crystalLines(s, { ...dec0, skip: [0, 1, 2, 3, 4] }).length === 0, 'every game left out: no lines');
  check(L({ ...dec0, skip: [0, 2, 3] }).length === 1, 'games left out: only the lines of the others');
}

/* ---------- decisions kept on the device ---------- */
check(cleanDecisions(null) === null && cleanDecisions({ color: 'x' }) === null, 'damaged decisions: none');
{
  const old = cleanDecisions({ color: 'w', skip: [1, 'a'], own: { k: 'e2e4', j: 3 }, drop: { a: 'hand', b: 'freq', c: true }, cut: { z: true }, kept: { y: true } })!;
  check(old.skip.join() === '1' && Object.keys(old.own).join() === 'k' && Object.keys(old.drop).join() === 'a,c' && !Object.keys(old.pick).length && old.target === CRYSTAL.target,
    'an older version\'s decisions: what was taken out by hand stays; the old proposals, cuts and the rest go');
  check(cleanDecisions({ ...old, target: 30, pick: { x: true, y: 'no' } })!.target === 30 && Object.keys(cleanDecisions({ ...old, pick: { x: true, y: 'no' } })!.pick).join() === 'x', 'target and picks kept');
}

/* ---------- what the databases say ---------- */
const play = (sans: string) => { const c = new Chess(); for (const x of sans.split(' ')) c.move(x); return c; };
/** a database's answer: moves as [uci, games, White's score], and games of other moves */
const db = (moves: [string, number, number][], other = 0, otherScore = 0.5): NonNullable<CovAnswer['masters']> => {
  const ms = moves.map(([u, g, sc]) => ({ uci: u, san: '', white: Math.round(g * sc), draws: 0, black: g - Math.round(g * sc) }));
  const w = ms.reduce((a, m) => a + m.white, 0) + Math.round(other * otherScore);
  const tot = moves.reduce((a, [, g]) => a + g, 0) + other;
  return { white: w, draws: 0, black: tot - w, moves: ms };
};
const answers = new Map<string, CovAnswer>();
const put = (sans: string | null, masters: CovAnswer['masters'], lichess: CovAnswer['lichess'] = null, into = answers) => {
  const c = sans ? play(sans) : new Chess();
  const san = (u: string) => new Chess(c.fen()).move({ from: u.slice(0, 2), to: u.slice(2, 4) }).san;
  for (const d of [masters, lichess]) d?.moves.forEach((m) => { m.san = san(m.uci); });
  into.set(posKey(c), { masters, lichess });
};
const u = (sans: string) => at(sans).uci;
const P0 = main, P1 = `${main} e5 O-O Nc6 d5`, P2 = `${main} e5 O-O Nc6 d5 Ne7 Ne1`, P3 = `${main} e5 O-O Nc6 d5 Ne7`;
const endC = `${main} c5 d5 e6 O-O exd5 cxd5 Re8 Nd2`;
// 6...c5: 6 % of the masters (does not count there), a quarter of Lichess (a human plan)
put(P0, db([[u(`${P0} e5`), 900, 0.55], [u(`${P0} c5`), 60, 0.5]]), db([[u(`${P0} e5`), 9000, 0.55], [u(`${P0} c5`), 3000, 0.5]]));
// 8...Nb8?!: 4 % of the masters, and played in Lichess
put(P1, db([[u(`${P1} Ne7`), 900, 0.5], [u(`${P1} Nb8`), 40, 0.6]]), db([[u(`${P1} Ne7`), 5000, 0.52], [u(`${P1} Nb8`), 400, 0.7]]));
// 9.Ne1: most play 9.Nd2 in Lichess, and score 10 points less
put(P3, null, db([[u(`${P3} Ne1`), 300, 0.6], ['f3d2', 1000, 0.5]]));
// 9...Nd7: scores 66 %, but so does the position (61 %): not an error
put(P2, null, db([[u(`${P2} Nd7`), 2000, 0.66]], 2000, 0.56));
// the end of the c5 line: White scores 65 % in Lichess
put(endC, null, db([], 100, 0.65));
const infos = analyseLines(s, dec0, answers);
const info = (sans: string) => infos.find((x) => x.key === mid(sans))!;
const A = info(`${P2} Nd7 Nd3`), B = info(`${P1} Nb8 Be3`), C = info(endC);
const kinds = (x: LineInfo) => x.reasons.map((r) => r.kind).join(',');
check(infos.length === 3 && !!A && !!B && !!C, 'every line as decided, by its last move');
check(A.main && !B.main && !C.main && B.split?.mid === mid(`${P1} Nb8`) && C.split?.mid === mid(`${P0} c5`), 'a line is main while every reply on it counts; else where it stops counting');
check(Math.abs(A.chance - (900 / 960) * (900 / 940) * 1 * 0.5) < 1e-9, `a line's chance: the replies' shares (the file's where the bases do not know) (${A.chance})`);
{
  const t = A.reasons.find((r) => r.kind === 'tactic'), f = A.reasons.find((r) => r.kind === 'fail');
  check(!!t && /9\.Ne1!/.test(t.text) && A.line.moves[t.at].san === 'Ne1', 'a tactic: the ! of a move of the player\'s');
  check(!!f && /9\.Nd2|Nd2/.test(f.text) && /10 puntos/.test(f.text) && A.line.moves[f.at].san === 'Ne1', `where the player's side goes wrong: the popular 9.Nd2, 10 points worse (${f?.text})`);
  check(!A.reasons.some((r) => r.kind === 'error'), 'a reply that scores like the rest of its position is no error');
}
{
  const b = new Map(answers);
  put(P2, null, db([[u(`${P2} Nd7`), 2000, 0.66]], 2000, 0.48), b);
  const e = analyseLines(s, dec0, b).find((x) => x.key === A.key)!.reasons.find((r) => r.kind === 'error');
  check(!!e && /9\.\.\.Nd7 se juega: 2000 partidas/.test(e.text) && /66%/.test(e.text), `a reply played and clearly worse than the rest of its position: a rival's error (${e?.text})`);
}
check(B.reasons.some((r) => r.kind === 'error' && /8\.\.\.Nb8\?/.test(r.text) && B.line.moves[r.at].san === 'Nb8'), "a reply the file marks as bad and that is played: a rival's error");
check(B.reasons.some((r) => r.kind === 'promised' && /Plan sencillo/.test(r.text) && r.at === B.line.moves.length - 1), 'a line ending in a comment: a Tierra Prometida');
check(!B.reasons.some((r) => r.kind === 'human'), 'a reply rare in Lichess too is no human plan');
check(C.reasons.some((r) => r.kind === 'human' && /25% en Lichess, 6% en Maestros/.test(r.text)), `a reply the masters barely play and Lichess does: a human plan (${kinds(C)})`);
check(C.reasons.some((r) => r.kind === 'promised' && /65%/.test(r.text)), 'a line that scores well in practice: a Tierra Prometida');
check(C.reasons[0].kind === 'promised', 'reasons by kind: a Tierra Prometida first');
{
  // the file's verdict for the player, at the end
  const v = readStudy('1. e4 e5 2. Nf3 Nc6 3. Bb5 $16 *');
  const r = analyseLines(v, initDecisions(v, 'w'), new Map())[0].reasons;
  check(r.length === 1 && r[0].kind === 'promised' && /±/.test(r[0].text), 'a line the file judges ± for the player: a Tierra Prometida');
  check(analyseLines(v, initDecisions(v, 'b'), new Map()).every((x) => !x.reasons.some((y) => y.kind === 'promised')), '…not if the player is the other side');
}
{
  // a model game: its line, shortened to CRYSTAL.modelTail after it leaves the rest of the file
  const k = at(`${P2} Nd7`).key;
  const d = { ...dec0, own: { ...dec0.own, [k]: u(`${P2} Nd7 Be3`) } };
  const m = analyseLines(s, d, answers).find((x) => x.line.moves.some((y) => y.san === 'Be3' && y.no === 10))!;
  check(!!m && m.line.moves.at(-1)!.san === 'f3' && m.reasons.some((r) => r.kind === 'promised' && /Kasparov, G – Topalov, V/.test(r.text)), 'a line only a model game plays: a Tierra Prometida');
  const keep = CRYSTAL.modelTail;
  CRYSTAL.modelTail = 2;
  const short = analyseLines(s, d, answers).find((x) => x.line.moves.some((y) => y.san === 'Be3' && y.no === 10))!;
  CRYSTAL.modelTail = keep;
  check(short.line.moves.at(-1)!.san === 'Be3', `a model game's tail cut short, on the player's move (${short.line.moves.map((x) => x.san).join(' ')})`);
}
{
  const keep = CRYSTAL.theoryPly;
  CRYSTAL.theoryPly = 10;
  const t = analyseLines(s, dec0, answers).find((x) => x.key === A.key)!.reasons.find((r) => r.kind === 'theory');
  CRYSTAL.theoryPly = keep;
  check(!!t && /jugada 8/.test(t.text), `masters still playing it deep: very theoretical (${t?.text})`);
}

/* ---------- the proposal: one line for each branch ---------- */
{
  // with the databases: 6...c5 and 8...Nb8 do not count, so only one branch, and the lines of those replies are set aside
  const p = proposeBranches(infos, 25);
  check(p.branches.length === 1 && p.branches[0].path.length === 0 && p.chosen.join() === A.key, 'one reply that counts at each position: one branch, its line');
  check(p.aside.slice().sort().join() === [B.key, C.key].sort().join(), 'the lines of the replies that do not count are set aside');
  check(chosenOf(infos, p, { [C.key]: true }).map((x) => x.key).join() === [A.key, C.key].join() && chosenOf(infos, p, { [A.key]: false }).length === 0, 'a line set aside put in; the proposed one taken out');
}
{
  // without them: the file's mistakes (8...Nb8 $6) do not count; 6...c5 does, so two branches by the first reply
  const bare = analyseLines(s, dec0, new Map());
  const a0 = bare.find((x) => x.key === A.key)!, b0 = bare.find((x) => x.key === B.key)!, c0 = bare.find((x) => x.key === C.key)!;
  check(b0.off.size === 1 && [...b0.off][0] === mid(`${P1} Nb8`) && !a0.off.size && !c0.off.size, 'no databases: a reply the file marks as bad does not count');
  const p = proposeBranches(bare, 25);
  check(p.branches.length === 2 && p.branches.map((x) => branchName(x)).join('|') === '6...e5|6...c5', `two branches by the rival's reply (${p.branches.map((x) => branchName(x)).join('|')})`);
  check(p.chosen.join() === [A.key, C.key].join() && p.aside.join() === B.key, 'one line for each; the one through the bad reply set aside');
  const one = proposeBranches(bare, 1);
  check(one.branches.length === 1 && one.branches[0].lines.length === 3 && one.chosen.length === 1 && one.chosen[0] === A.key, `target 1: one branch with all its lines (${one.branches[0].lines.length}), the likeliest of them proposed`);
  // the most instructive line of a branch, not the likeliest: the commented one
  const two = bare.map((x) => (x.key === c0.key ? { ...x, reasons: [], chance: 0.4 } : x.key === a0.key ? { ...x, reasons: [], chance: 0.5 } : x));
  const withNote = two.map((x) => (x.key === c0.key ? { ...x, reasons: [{ kind: 'promised' as const, text: 'Partida modelo', score: 3, at: x.line.moves.length - 1 }] } : x));
  check(proposeBranches(withNote, 1).chosen[0] === c0.key && proposeBranches(two, 1).chosen[0] === a0.key, 'a branch: the most instructive line, else the likeliest');
  const far = withNote.map((x) => (x.key === c0.key ? { ...x, chance: 0.01 } : x));
  check(proposeBranches(far, 1).chosen[0] === a0.key, 'an instructive line far less likely than the rest does not stand for the branch');
  // chapters: by the first reply that tells branches apart
  const ch = branchChapters(p, bare, new Set(p.chosen), 10);
  check(ch.map((c) => c.name).join('|') === 'Si juega 6...e5|Si juega 6...c5' && ch.every((c) => c.lines.length === 1), `chapters named after the rival's reply (every chapter small: they stay chapters) (${ch.map((c) => c.name).join('|')})`);
  check(branchChapters(p, bare, new Set(p.chosen), 1).length === 1 && branchChapters(p, bare, new Set(p.chosen), 1)[0].lines.length === 2, 'room for one chapter: all in it');
  const picked = branchChapters(p, bare, new Set([...p.chosen, B.key]), 10);
  check(picked.at(-1)!.name === 'Otras líneas' && picked.at(-1)!.lines.length === 1, 'a line taken from those set aside: «Otras líneas»');
  check(branchChapters(p, bare, new Set(), 10).length === 0, 'nothing kept: no chapter');
}

{
  // asking: the start first, a move deeper each round, nothing below what the bases barely know or a reply that does not count
  const g = graphOf(s);
  const a = new Map<string, CovAnswer>();
  const root = s.roots[0].key;
  const q1 = toAsk(s, dec0, a);
  check(q1.length === 1 && q1[0].key === root, 'first round: the starting position');
  put(null, db([[u('d4'), 1000, 0.5]]), null, a);
  const q2 = toAsk(s, dec0, a);
  check(q2.length === 1 && q2[0].key === posKey(play('d4')), 'next round: a move deeper');
  a.set(posKey(play('d4')), { masters: null, lichess: null });
  check(toAsk(s, dec0, a).length === 0, 'a position the bases do not know: nothing asked below it');
  // everything known, each move of the file played as much
  const full = new Map<string, CovAnswer>();
  for (const key of [root, ...all.map((n) => n.key)]) {
    const out = (g.out.get(key) ?? []);
    const fen = out[0]?.fromFen;
    if (!fen) { full.set(key, { masters: null, lichess: null }); continue; }
    const ms = out.map((m) => ({ uci: m.uci, san: m.san, white: 50, draws: 0, black: 50 }));
    full.set(key, { masters: { white: 50 * ms.length, draws: 0, black: 50 * ms.length, moves: ms }, lichess: null });
  }
  for (const [k, v] of answers) if (v.masters) full.set(k, v);
  check(toAsk(s, dec0, full).length === 0, 'everything answered: nothing to ask');
  const some = new Map(full);
  some.delete(posKey(play(`${P0} c5 d5`))); some.delete(posKey(play(P2)));
  const left = toAsk(s, dec0, some, 500).map((x) => x.key);
  check(left.length === 1 && left[0] === posKey(play(P2)), 'below a reply that does not count (6...c5): nothing asked; elsewhere, yes');
}

/* ---------- chapters and naming ---------- */
{
  const ls = crystalLines(s, dec0);
  check(chaptersOf(ls, 10).length === 1 && chaptersOf(ls, 10)[0].name === 'Principal', 'few lines: one chapter');
  const keep = { ...CRYSTAL };
  CRYSTAL.chapterLines = 1; CRYSTAL.chapterMin = 1;
  const ch = chaptersOf(ls, 10);
  check(ch.length >= 2 && ch.reduce((a, c) => a + c.lines.length, 0) === ls.length, 'split where they branch: every line in one chapter');
  check(ch.some((c) => c.name === '6...c5') && ch.some((c) => c.name.startsWith('6...e5 · ')), `chapters named after the move that starts them (${ch.map((c) => c.name).join(' | ')})`);
  CRYSTAL.chapterMin = 2;
  const pooled = chaptersOf(ls, 10);
  check(pooled.at(-1)!.name === 'Otras líneas', 'branches too small for a chapter: «Otras líneas»');
  check(chaptersOf(ls, 1).length === 1, 'no room: one chapter');
  CRYSTAL.chapterMin = 1;
  const named = chaptersOf(ls, 10, 'Principal', fileNamer(s));
  check(named.some((c) => c.name === 'Contra c5') && named.filter((c) => c.name.startsWith('Contra e5')).length === 2 && new Set(named.map((c) => c.name)).size === named.length, `chapters named after the file's chapters, told apart by their moves (${named.map((c) => c.name).join(' | ')})`);
  Object.assign(CRYSTAL, keep);
  let i = 0;
  const out = toLines([{ name: 'Contra 6...e5', lines: ls }], () => `id${i++}`);
  check(out[0].lines.length === 3 && out[0].lines.every((l) => l.white === 'Contra 6...e5' && l.event === 'Cristalización' && !l.fen), 'lines named after their chapter, from the start');
  check(out[0].lines.some((l) => l.black.includes('8...Nb8')), 'the subtitle has the moves where the line branches off');
}

console.log(`crystal: ${ok} ok, ${failed} failed`);
if (failed) process.exit(1);
