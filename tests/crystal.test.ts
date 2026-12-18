// Cristalización: the annotated PGN reader (shared/pgnTree.ts) and the decisions on its tree (shared/crystal.ts).
import { Chess } from 'chess.js';
import { NAG, commentText, readStudy, studyLines, nodesOf, type SNode } from '../shared/pgnTree';
import { CRYSTAL, acceptDefaults, fileNamer, marksOf, chaptersOf, crystalLines, guessColor, initDecisions, lineChance, lineMarks, lineUci, ownChoices, proposals, refreshChoices, setProposal, toAsk, toLines } from '../shared/crystal';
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

{
  const mk = marksOf(s);
  check(mk.get(mid(`${main} e5 O-O Nc6 d5 Nb8`)) === 'comentario' && mk.get(mid(`${main} e5 O-O Nc6 d5 Nb8 Be3`)) === 'comentario', 'marks: a commented move, and the moves before it');
  check(mk.get(mid(`${main} e5 O-O Nc6 d5 Ne7 Ne1 Nd7 Be3`)) === 'partida modelo' && mk.get(mid(`${main} c5`)) === null, 'marks: a move only a model game plays; nothing below 6...c5');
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
  const lm = lineMarks(ls);
  check(lm.get(ls.find((l) => lineUci(l).endsWith(at(`${main} e5 O-O Nc6 d5 Nb8 Be3`).uci))!) === 'comentario', 'a line with a comment of its own is marked');
  check(lm.get(ls.find((l) => lineUci(l).endsWith(at(`${main} c5 d5 e6 O-O exd5 cxd5 Re8 Nd2`).uci))!) === null, 'a line without one is not');
  check(lm.get(ls.find((l) => lineUci(l).endsWith(at(`${main} e5 O-O Nc6 d5 Ne7 Ne1 Nd7 Nd3`).uci))!) === '!', 'a ! after it branches off (9.Ne1!) marks it');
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
  const h = { ...dec0, drop: { [mid(`${main} e5 O-O Nc6 d5 Nb8`)]: 'hand' as const } };
  check(L(h).length === 2 && !L(h).some((u) => u.includes(at(`${main} e5 O-O Nc6 d5 Nb8`).uci)), 'a move taken out by hand: its line goes');
  const c = { ...dec0, cut: { [mid(`${main} e5 O-O Nc6 d5`)]: true as const } };
  check(L(c).includes(uci(`${main} e5 O-O Nc6 d5`)) && L(c).length === 2, 'a cut: the lines below end there, as one');
  check(crystalLines(s, { ...dec0, skip: [0, 1, 2, 3, 4] }).length === 0, 'every game left out: no lines');
  check(L({ ...dec0, skip: [0, 2, 3] }).length === 1, 'games left out: only the lines of the others');
}

/* ---------- what the databases say ---------- */
const play = (sans: string) => { const c = new Chess(); for (const x of sans.split(' ')) c.move(x); return c; };
const ans = (moves: [string, number][], other = 0): CovAnswer['masters'] => {
  const ms = moves.map(([u, g]) => ({ uci: u, san: '', white: Math.round(g / 3), draws: Math.round(g / 3), black: g - 2 * Math.round(g / 3) }));
  const tot = moves.reduce((a, [, g]) => a + g, 0) + other;
  return { white: Math.round(tot / 3), draws: Math.round(tot / 3), black: tot - 2 * Math.round(tot / 3), moves: ms };
};
const answers = new Map<string, CovAnswer>();
const put = (sans: string, masters: CovAnswer['masters'], lichess: CovAnswer['lichess'] = null) => {
  const c = play(sans);
  const san = (u: string) => { const x = new Chess(c.fen()); const m = x.move({ from: u.slice(0, 2), to: u.slice(2, 4) }); return m.san; };
  for (const d of [masters, lichess]) d?.moves.forEach((m) => { m.san = san(m.uci); });
  answers.set(posKey(c), { masters, lichess });
};
put(main, ans([[at(`${main} e5`).uci, 900], [at(`${main} c5`).uci, 60]]));                         // 6...c5: 6 %
put(`${main} e5 O-O Nc6 d5`, ans([[at(`${main} e5 O-O Nc6 d5 Ne7`).uci, 900], [at(`${main} e5 O-O Nc6 d5 Nb8`).uci, 40]])); // 8...Nb8: 4 %
put(`${main} c5 d5 e6 O-O exd5 cxd5`, ans([], 3), ans([], 5));                                     // after 9.cxd5: thin
{
  const ps = proposals(s, dec0, answers);
  const prune = ps.filter((p) => p.kind === 'prune'), cut = ps.filter((p) => p.kind === 'cut');
  check(prune.length === 2 && cut.length === 1, `two replies barely played, one place where the theory ends (${prune.length}/${cut.length})`);
  const c5 = prune.find((p) => p.move.mid === mid(`${main} c5`))!, nb8 = prune.find((p) => p.move.mid === mid(`${main} e5 O-O Nc6 d5 Nb8`))!;
  check(!!c5 && c5.db === 'masters' && Math.abs(c5.share! - 60 / 960) < 1e-9 && c5.games === 60 && c5.lines === 1 && c5.guard === null, '6...c5: 6 % of the masters, one line, nothing marked');
  check(c5.path.map((m) => m.san).join(' ') === `${main} c5`, 'a proposal shows the way to it');
  check(!!nb8 && nb8.guard === 'comentario', '8...Nb8: its line has a comment, so it is guarded');
  check(ps.every((p) => p.inside === null), 'nothing inside a guarded proposal here');
  check(cut[0].move.mid === mid(`${main} c5 d5 e6 O-O exd5 cxd5`) && cut[0].left!.masters === 3 && cut[0].left!.lichess === 5 && cut[0].guard === null, 'after 9.cxd5 both bases are thin: cut there');
  const d1 = acceptDefaults(dec0, ps);
  check(d1.drop[c5.move.mid] === 'freq' && !d1.drop[nb8.move.mid] && d1.cut[cut[0].move.mid], 'defaults: the unguarded ones accepted, the guarded one not');
  check(L(d1).length === 2, 'accepted: 6...c5 out');
  check(proposals(s, d1, answers).length === 2, 'accepted proposals are still listed (to be turned down), but nothing below them');
  const d2 = setProposal(d1, nb8, true);
  check(L(d2).length === 1 && d2.drop[nb8.move.mid] === 'freq', 'a guarded proposal accepted by hand');
  const d3 = setProposal(d2, c5, false);
  check(L(d3).length === 2 && d3.kept[c5.move.mid] && L(d3).includes(uci(`${main} c5 d5 e6 O-O exd5 cxd5`)), 'turned down: back (and its cut still there)');
  check(!acceptDefaults(d3, proposals(s, d3, answers)).drop[c5.move.mid], '…and not accepted again by default');
  const ch = lineChance(crystalLines(s, d1).find((l) => lineUci(l) === uci(`${main} e5 O-O Nc6 d5 Ne7 Ne1 Nd7 Nd3`))!, answers, 'w');
  check(Math.abs(ch - (900 / 960) * (900 / 940)) < 1e-9, "a line's chance: the shares of the replies the bases know");
}
{
  // a proposal inside a guarded one still waiting: it only matters if that one is turned down
  const mk = new Map(marksOf(s));
  mk.set(mid(`${main} c5`), 'comentario');                       // as if 6...c5 had a comment
  const ps = proposals(s, dec0, answers, mk);
  const c5 = ps.find((p) => p.move.mid === mid(`${main} c5`))!;
  const cx = ps.find((p) => p.kind === 'cut')!;
  check(c5.guard === 'comentario' && c5.inside === null && cx.inside === c5.move.mid, 'the cut inside a guarded 6...c5 still waiting: marked as inside it');
  check(acceptDefaults(dec0, ps).cut[cx.move.mid] && !acceptDefaults(dec0, ps).drop[c5.move.mid], 'defaults: the guarded one waits, what is inside it is accepted');
  const kept = setProposal(dec0, c5, false);
  check(proposals(s, kept, answers, mk).every((p) => p.inside === null), 'the guarded one turned down: what is inside it is asked');
}
{
  // asking: a move deeper each round, and nothing below what is taken out
  const a = new Map<string, CovAnswer>();
  const q1 = toAsk(s, dec0, a);
  check(q1.length === 1 && q1[0].key === posKey(play('d4')), 'first round: the position after 1.d4');
  a.set(q1[0].key, { masters: null, lichess: null });
  const q2 = toAsk(s, dec0, a);
  check(q2.length === 1 && q2[0].key === posKey(play('d4 Nf6 c4')), 'next round: a move deeper');
  const full = new Map(answers);
  for (const n of all) if (!full.has(n.key)) full.set(n.key, { masters: null, lichess: null });
  check(toAsk(s, dec0, full).length === 0, 'everything answered: nothing to ask');
  const d1 = acceptDefaults(dec0, proposals(s, dec0, answers));
  const some = new Map(full);
  some.delete(posKey(play(`${main} c5 d5`))); some.delete(posKey(play(`${main} e5 O-O Nc6 d5 Ne7 Ne1`)));
  const left = toAsk(s, d1, some, 500).map((x) => x.key);
  check(left.length === 1 && left[0] === posKey(play(`${main} e5 O-O Nc6 d5 Ne7 Ne1`)), 'below a reply taken out: nothing asked; elsewhere, yes');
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
