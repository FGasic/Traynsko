// «Variantes no consideradas»: the door, coverage with transpositions, Brecha / Grieta, reach, pruning,
// and the server's batch explorer, settings and the lines of other repertoires.
import { Chess } from 'chess.js';
import { createApp, SHARED } from '../server/core';
import { memoryKV } from '../server/kv';
import { hashSecret } from '../server/crypto';
import { LichessError, type ExplorerData } from '../server/lichess';
import { analyseCoverage, baseOf, coverageFollowUps, coverageQueue, DEP_RULES, countGaps, coverageSignature, depurationState, doorFrom, lineChances, lineFp, lineShares, lineTheory, nodeAlive, planCoverage, refOf, replyCounts, type CovAnswer, type CovLine } from '../shared/coverage';
import { posKey } from '../shared/repertoire';
import { dexOrder, metals } from '../shared/atlas';
import { gapsToPgn } from '../src/lib/pgnOut';
import { describeQuery, indexGap, matchGap, parseGapQuery } from '../src/lib/gapSearch';

let ok = 0, bad = 0;
const check = (cond: boolean, msg: string) => { if (cond) ok++; else { bad++; console.log('FAIL', msg); } };

const uciOf = (sans: string, fen?: string) => { const c = new Chess(fen); return sans.split(' ').filter(Boolean).map((s) => { const m = c.move(s); return m.from + m.to + (m.promotion ?? ''); }).join(' '); };
const keyAfter = (sans: string) => { const c = new Chess(); sans.split(' ').filter(Boolean).forEach((s) => c.move(s)); return posKey(c); };
const fenAfter = (sans: string) => { const c = new Chess(); sans.split(' ').filter(Boolean).forEach((s) => c.move(s)); return c.fen(); };
const L = (id: string, sans: string, color: 'w' | 'b' = 'b', repId = 'r1'): CovLine => ({ id, repId, repName: 'Grünfeld', color, line: { uci: uciOf(sans) } });
/** an explorer answer from SAN → games (all draws: only the totals matter here) */
const db = (fen: string, moves: Record<string, number>): CovAnswer['masters'] => {
  const c = new Chess(fen);
  const ms = Object.entries(moves).map(([san, g]) => { const m = new Chess(fen).move(san); return { uci: m.from + m.to + (m.promotion ?? ''), san: m.san, white: 0, draws: g, black: 0 }; });
  void c;
  const t = ms.reduce((s, m) => s + m.draws, 0);
  return { white: 0, draws: t, black: 0, moves: ms };
};

const TRUNK = 'd4 Nf6 c4 g6 Nc3 d5';
const RUSO = `${TRUNK} Nf3 Bg7 Qb3 dxc4 Qxc4 Be6 Qb5+ Bd7 Qxb7 Nc6`;
const CAMBIO = `${TRUNK} cxd5 Nxd5 e4 Nxc3 bxc3 Bg7`;
const AF4 = `${TRUNK} Bf4 Bg7 e3 c5`;
const lines = [L('ruso', RUSO), L('cambio', CAMBIO), L('af4', AF4)];

/* ---------- the door ---------- */
let plan = planCoverage(lines);
check(plan.doors.length === 1 && plan.doors[0].key === keyAfter(TRUNK) && !plan.doors[0].manual, 'door: the end of the trunk all lines share');
check(plan.doors[0].labels.join(' ') === '1.d4 1...Nf6 2.c4 2...g6 3.Nc3 3...d5', 'door: its moves');
check(!plan.nodes.some((n) => n.key === keyAfter('') || n.key === keyAfter('d4 Nf6')), 'door: nothing before it is asked (no 1.e4, no 2.Nf3)');
check(plan.nodes[0].key === keyAfter(TRUNK) && plan.nodes[0].covered.size === 3, 'nodes: the door position first, with the three replies covered');
check(plan.nodes.every((n) => n.fen.split(' ')[1] === 'w'), 'nodes: only positions where the opponent moves');
check(plan.nodes.length === 8, 'nodes: one per opponent position inside the lines');
check(!plan.nodes.some((n) => n.key === keyAfter(RUSO)), 'nodes: nothing past the end of a line');

const single = planCoverage([L('ruso', RUSO)]);
check(single.doors[0].key === null && single.nodes.length === 0, 'door: a single line has no trunk to deduce');
const manual = planCoverage([L('ruso', RUSO)], { b: keyAfter(`${TRUNK} Nf3 Bg7`) });
check(manual.doors[0].manual && manual.doors[0].key === keyAfter(`${TRUNK} Nf3 Bg7`) && manual.nodes[0].key === keyAfter(`${TRUNK} Nf3 Bg7`), 'door: chosen by hand');
const lost = planCoverage(lines, { b: keyAfter('e4 e5') });
check(lost.doors[0].lost && !lost.doors[0].manual && lost.doors[0].key === keyAfter(TRUNK), 'door: a chosen door no line reaches falls back to the trunk');
const deeper = planCoverage(lines, { b: keyAfter(`${TRUNK} cxd5 Nxd5`) });
check(deeper.doors[0].lines === 1 && deeper.nodes.every((n) => n.depth >= 8), 'door: a deeper door leaves out the lines that do not reach it');
check(doorFrom(lines).every((f) => f === 6), 'doorFrom: each line from the end of the trunk');
check(doorFrom([L('ruso', RUSO)]).join() === '0', 'doorFrom: a single line, from the start');
check(doorFrom(lines.map((l) => ({ ...l, line: { ...l.line } }))).every((f) => f === 6), 'doorFrom: the same with a copy of the lines (the plan is cached)');
check(planCoverage(lines.map((l) => ({ ...l }))) === planCoverage(lines), 'planCoverage: equal lines give the cached plan');
check(doorFrom(lines, { b: keyAfter(`${TRUNK} cxd5 Nxd5`) }).map(String).join() === 'null,8,null', 'doorFrom: lines that miss a chosen door are left out');
const both = planCoverage([...lines, L('w1', 'e4 e5 Nf3 Nc6 Bb5', 'w', 'r2'), L('w2', 'e4 c5 Nf3 d6 d4', 'w', 'r2')]);
check(both.doors.length === 2 && both.doors.find((d) => d.color === 'w')!.key === keyAfter('e4'), 'door: one per colour');

/* ---------- the example: 8.Qb3 against 8.Qxb7 ---------- */
const A = new Map<string, CovAnswer>();
const put = (sans: string, masters: Record<string, number>, lichess: Record<string, number> = {}) =>
  A.set(keyAfter(sans), { masters: db(fenAfter(sans), masters), lichess: Object.keys(lichess).length ? db(fenAfter(sans), lichess) : { white: 0, draws: 0, black: 0, moves: [] } });
put(TRUNK, { cxd5: 400, Nf3: 300, Bf4: 150, Bg5: 100, e3: 50 });
put(`${TRUNK} Nf3 Bg7`, { Qb3: 200, Bf4: 300, cxd5: 200, Bg5: 50 });
put(`${TRUNK} Nf3 Bg7 Qb3 dxc4`, { Qxc4: 200 });
put(`${TRUNK} Nf3 Bg7 Qb3 dxc4 Qxc4 Be6`, { 'Qb5+': 30 });
put(`${TRUNK} Nf3 Bg7 Qb3 dxc4 Qxc4 Be6 Qb5+ Bd7`, { Qb3: 20, Qxb7: 8, Qa4: 2 });
put(`${TRUNK} cxd5 Nxd5`, { e4: 300, Nf3: 40, g3: 30 });
put(`${TRUNK} cxd5 Nxd5 e4 Nxc3`, { bxc3: 300 });
put(`${TRUNK} Bf4 Bg7`, { e3: 140, Rc1: 10 });
const res = analyseCoverage(plan, A);

/* ---------- the Atlas: medals — silver the most played, gold the strongest of the rest, bronze the longest of what is left ---------- */
{
  const L = (p: number | null, e: number | null, plies: number) => ({ p, e, plies });
  const xs = [L(0.30, -10, 20), L(0.25, 40, 18), L(0.20, -5, 22), L(0.15, -90, 16), L(0.10, -60, 24), L(0.05, -80, 18), L(0.04, 10, 30), L(0.03, 0, 28), L(0.02, -20, 26), L(0.01, -30, 12)];
  check(metals(xs).map((m) => m ?? '-').join() === 'plata,plata,plata,oro,oro,oro,bronce,bronce,bronce,-', 'medals: 3 silver by frequency, 3 gold by the opponent\'s strength (the worst score for the player) among the rest, 3 bronze by length among what is left');
  // equal frequency: the stronger for the opponent (lower score) first, then the longer
  check(metals([L(0.2, 0, 10), L(0.2, -50, 10), L(0.2, 0, 14), L(0.2, 0, 12)], 1).join() === ',plata,oro,bronce', 'medals: ties in frequency go to strength');
  check(metals([L(0.2, 0, 10), L(0.2, 0, 14), L(0.2, 0, 12)], 1)[1] === 'plata', 'medals: then to length (more moves weigh more)');
  // equal strength: the more frequent, then the longer
  check(metals([L(0.5, 0, 10), L(0.1, -40, 10), L(0.2, -40, 10), L(0.2, -40, 16)], 1).join() === 'plata,,bronce,oro', 'medals: ties in strength go to frequency, then length');
  // equal length: the more frequent, then the stronger for the opponent
  check(metals([L(0.5, 0, 10), L(0.4, -90, 10), L(0.1, 0, 20), L(0.2, 5, 20), L(0.2, -5, 20)], 1).join() === 'plata,oro,,,bronce', 'medals: ties in length go to frequency, then strength');
  check(metals([L(null, -10, 20), L(null, -20, 22)]).every((m) => m === null), 'medals: none before the repertoire is depurated');
  check(metals([L(0.5, null, 10), L(null, null, 12), L(0.1, null, 9), L(0.2, -30, 8), L(0.3, null, 30)]).join() === 'plata,bronce,bronce,plata,plata', 'medals: no silver without a chance, no gold without a score');
}
{
  /* «Variantes no consideradas» as a PGN database: one game per gap, to the uncovered move, the repertoire's as a variation */
  const g: any = { id: 'x', level: 'brecha', color: 'b', key: '', fen: '', start: '', path: ['d2d4', 'g8f6', 'c2c4', 'g7g6', 'b1c3', 'd7d5'], labels: [], doorAt: 0, uci: 'c4d5', san: 'cxd5', label: '4.cxd5', base: 'masters', share: 0.4, games: 1200, masters: { share: 0.4, games: 1200 }, lichess: { share: 0.35, games: 50000 }, covered: [{ uci: 'g1f3', san: 'Nf3', label: '4.Cf3', share: 0.3 }], reach: 0.4, repIds: [] };
  const pgn = gapsToPgn([g, { ...g, level: 'grieta', uci: 'a1a8' }, { ...g, level: 'grieta', uci: 'g1f3', label: '4.Cf3', covered: [] }], 'Grünfeld "Traynsko"');
  const games = pgn.split(/\n\n(?=\[Event)/);
  check(games.length === 2 && /Brecha 1: 4\.cxd5/.test(games[0]) && /Grieta 3: 4\.Cf3/.test(games[1]), 'pgn: one game per gap; a move that no longer replays is left out');
  check(/4\. cxd5\s+\{Brecha: maestros 40 % \(1200 partidas\) · Lichess 35 %/.test(games[0]) && /\(4\. Nf3 \{En el repertorio\}\) \*/.test(games[0]), 'pgn: the uncovered move, the databases in a comment, the repertoire\'s move as a variation');
  const c = new Chess();
  c.loadPgn(games[0]);
  check(c.history().join(' ') === 'd4 Nf6 c4 g6 Nc3 d5 cxd5' && !games[0].includes('\\"'), 'pgn: readable by other programs (no escaped quotes in the tags)');
}

/* ---------- the Atlas's numbers: the tree of moves, the most played branches first ---------- */
{
  const A = { uci: uciOf(`${TRUNK} cxd5 Nxd5 e4`) }, B = { uci: uciOf(`${TRUNK} Nf3 Bg7`) }, C = { uci: uciOf(`${TRUNK} cxd5 Nxd5 Bd2`) };
  check(dexOrder([A, B, C], [0.1, 0.5, 0.2]).order.join() === '1,2,0', 'dex: the likeliest branch first, then inside each branch');
  check(dexOrder([A, B, C]).order.join() === '0,2,1', 'dex: without chances, families together in the order of the file');
  check(dexOrder([A, B, C]).diverge.join() === '8,6,8', 'dex: the ply where each line leaves the others');
  check(dexOrder([A]).diverge[0] === 0, 'dex: a line alone leaves nothing');
}

/* ---------- the player's own moves against the masters (the Atlas's notation) ---------- */
{
  const M = new Map<string, CovAnswer['masters']>();
  const m = (sans: string, moves: Record<string, number>) => M.set(keyAfter(sans), db(fenAfter(sans), moves));
  m('d4', { Nf6: 100, d5: 80 });
  m('d4 Nf6 c4', { e6: 60, g6: 50 });
  m('d4 Nf6 c4 g6 Nc3', { d5: 40 });
  m('d4 Nf6 c4 g6 Nc3 d5 Nf3', { c6: 30 });
  const r = lineTheory('b', { uci: uciOf('d4 Nf6 c4 g6 Nc3 d5 Nf3 Bg7 Qb3 dxc4') }, M);
  check(r.t === 'mamn-' && r.g === 40, `theory: main, curated, main, novelty, unknown; games to the last known position (${r.t} ${r.g})`);
}

/* ---------- each line's chance from the door (for «Más probable») ---------- */
const ch = lineChances(plan, lines, A);
const near = (a: number | null, b: number) => a !== null && Math.abs(a - b) < 1e-4;
check(near(ch[0], 0.3 * (200 / 750) * 1 * 1 * (8 / 30)), 'chances: the Russian, 4.Nf3 × 5.Qb3 × … × 8.Qxb7');
check(near(ch[1], 0.4 * (300 / 370)) && near(ch[2], 0.15 * (140 / 150)), 'chances: the Exchange and 4.Bf4');
check(ch[1]! > ch[2]! && ch[2]! > ch[0]!, 'chances: the Exchange is the likeliest');
check(lineChances(plan, lines, new Map()).every((x) => x === null), 'chances: none without data');
{
  // a reply nobody played counts as half a game: the line is unlikely, never impossible, and still comparable
  const A2 = new Map(A);
  const k = keyAfter(`${TRUNK} Nf3 Bg7 Qb3 dxc4 Qxc4 Be6 Qb5+ Bd7`);   // 8.Qxb7: as if no master had played it
  const prev = A2.get(k);
  if (prev?.masters) A2.set(k, { ...prev, masters: { ...prev.masters, moves: prev.masters.moves.filter((x) => x.san !== 'Qxb7') } });
  const ch2 = lineChances(plan, lines, A2);
  check(ch2.some((x, i) => x !== ch[i]) && ch2.every((x) => x === null || x > 0), 'chances: none is 0 (a move nobody played is half a game)');
  // weights in the repertoire: they add up to 100 %, in the same order as the chances
  const sh = lineShares(ch);
  check(Math.abs(sh.reduce<number>((n, x) => n + (x ?? 0), 0) - 1) < 1e-9 && sh[1]! > sh[2]! && sh[2]! > sh[0]!, 'shares: the lines add up to 100 %, in order');
  const s3 = lineShares([0.2, null, 0.6]);
  check(Math.abs(s3[0]! - 0.25) < 1e-9 && s3[1] === null && Math.abs(s3[2]! - 0.75) < 1e-9 && lineShares([null, null]).every((x) => x === null), 'shares: lines without a chance have no weight');
}
check(lineChances(planCoverage(lines, { b: keyAfter(`${TRUNK} cxd5 Nxd5`) }), lines, A).map((x) => x === null).join() === 'true,false,true', 'chances: none for lines out of the analysis');
{
  // where the explorer has too few games, the lines leaving the position share its weight evenly (never more than it has)
  const more = [...lines, L('g1', `${TRUNK} Bg5 Ne4 Bh4 c5`), L('g2', `${TRUNK} Bg5 Ne4 cxd5 Nxg5`)];
  const c = lineChances(planCoverage(more), more, A);
  check(near(c[3], 0.1 / 2) && near(c[4], 0.1 / 2) && near(c[1], ch[1]!), 'chances: two lines out of a position without games, half of its weight each');
}
const byLabel = (l: string) => res.gaps.find((g) => g.label === l);
const qb3 = byLabel('8.Qb3');
check(!!qb3 && qb3.level === 'brecha', 'example: 8.Qb3 is a Brecha (the most played, and more than 8.Qxb7)');
check(!!qb3 && qb3.base === 'masters' && Math.abs(qb3.share - 20 / 30) < 1e-9 && qb3.covered[0].label === '8.Qxb7', 'example: its share and what is covered instead');
check(!!qb3 && qb3.labels.slice(qb3.doorAt).join(' ') === '4.Nf3 4...Bg7 5.Qb3 5...dxc4 6.Qxc4 6...Be6 7.Qb5+ 7...Bd7', 'example: the way from the door');
check(!byLabel('8.Qa4'), 'relevance: a reply under 10 % is not shown');
const bg5 = byLabel('4.Bg5');
check(!!bg5 && bg5.level === 'grieta', 'level: relevant, but less played than every covered reply → Grieta');
check(!byLabel('4.e3'), 'relevance: 5 % is not enough');
check(byLabel('5.Bf4')?.level === 'brecha', 'level: more played than the covered 5.Qb3 → Brecha');
check(res.gaps.findIndex((g) => g.level === 'grieta') > res.gaps.findIndex((g) => g.level === 'brecha'), 'order: brechas before grietas');
const brechas = res.gaps.filter((g) => g.level === 'brecha');
check(brechas.every((g, i) => i === 0 || brechas[i - 1].reach >= g.reach), 'order: by reach within a level');
check(Math.abs(byLabel('5.Bf4')!.reach - 0.3 * (300 / 750)) < 1e-9, 'reach: the opponent\'s choices on the way × the share');
check(Math.abs(qb3!.reach - 0.3 * (200 / 750) * 1 * 1 * (20 / 30)) < 1e-9, 'reach: deep in a line');
const counts = countGaps(res.gaps, new Set([qb3!.id]));
check(counts.brechas === brechas.length - 1, 'count: ignored replies do not count');

/* ---------- transpositions ---------- */
const A2 = new Map(A);
A2.set(keyAfter(TRUNK), { masters: db(fenAfter(TRUNK), { cxd5: 400, Nf3: 300, Bf4: 150, Qb3: 120 }), lichess: null });
const t2 = analyseCoverage(plan, A2);
// 4.Qb3 Bg7 5.Nf3 would come back to the Russian System, but only if the opponent plays 5.Nf3: it counts
check(['brecha', 'grieta'].includes(t2.gaps.find((g) => g.label === '4.Qb3')?.level ?? ''), 'transposition: a way back that needs the opponent\'s help is not one (4.Qb3 counts)');
{
  // Franco's case: 3.Nf3 Bg7 4.Nc3 is the Grünfeld after 4...d5 (3.Nc3 d5 4.Nf3 Bg7): covered with a move of his own
  const gl = [L('main', 'd4 Nf6 c4 g6 Nc3 d5 Nf3 Bg7 Qb3 dxc4'), L('g3', 'd4 Nf6 c4 g6 Nf3 Bg7 g3 c5')];
  const gp = planCoverage(gl);
  const ga = new Map<string, CovAnswer>([[keyAfter('d4 Nf6 c4 g6 Nf3 Bg7'), { masters: db(fenAfter('d4 Nf6 c4 g6 Nf3 Bg7'), { Nc3: 510, g3: 460, e3: 30 }), lichess: null }]]);
  const nc3 = analyseCoverage(gp, ga).gaps.find((g) => g.label === '4.Nc3');
  check(nc3?.level === 'transpone' && nc3.via === '4...d5', `transposition: 4.Nc3 is the Grünfeld after 4...d5, shown with that move (${nc3?.level} ${nc3?.via})`);
  check(countGaps(analyseCoverage(gp, ga).gaps, new Set()).brechas === 0, 'transposition: it is not a brecha');
}

{
  // Franco's case: 4.Nf3 Bg7 5.cxd5 comes back to the Exchange (4.cxd5 Nxd5 5.e4 Nxc3 6.bxc3 Bg7 7.Nf3) after
  // 5...Nxd5 6.e4 Nxc3 7.bxc3: with the databases' moves on the way, it is followed back instead of listed
  const R = 'd4 Nf6 c4 g6 Nc3 d5 Nf3 Bg7';
  const fl = [L('qb3', `${R} Qb3 dxc4 Qxc4 O-O`), L('bg5', `${R} Bg5 Ne4 cxd5 Nxg5`), L('ex', 'd4 Nf6 c4 g6 Nc3 d5 cxd5 Nxd5 e4 Nxc3 bxc3 Bg7 Nf3 c5 Rb1 O-O')];
  const fp = planCoverage(fl);
  const P0 = `${R} cxd5`, Q1 = `${P0} Nxd5`, P1 = `${Q1} e4`, Q2 = `${P1} Nxc3`;
  const fa = new Map<string, CovAnswer>([[keyAfter(R), { masters: db(fenAfter(R), { cxd5: 1300, Qb3: 1450, Bg5: 1000 }), lichess: null }]]);
  const step = () => coverageFollowUps(fp, fa).map((x) => x.key);
  check(analyseCoverage(fp, fa).gaps.find((g) => g.label === '5.cxd5')?.level === 'brecha' && step()[0] === keyAfter(P0), 'follow: without the moves after 5.cxd5 it is a brecha, and those are asked for');
  fa.set(keyAfter(P0), { masters: db(fenAfter(P0), { Nxd5: 1280, Qxd5: 20 }), lichess: null });
  check(step()[0] === keyAfter(Q1), 'follow: then the opponent\'s replies after 5...Nxd5');
  fa.set(keyAfter(Q1), { masters: db(fenAfter(Q1), { e4: 1100, Bd2: 80, Qb3: 60 }), lichess: null });
  check(step()[0] === keyAfter(P1), 'follow: 6.e4 counts (6.Bd2 and 6.Qb3 do not): the moves after it');
  fa.set(keyAfter(P1), { masters: db(fenAfter(P1), { Nxc3: 1090 }), lichess: null });
  fa.set(keyAfter(Q2), { masters: db(fenAfter(Q2), { bxc3: 1090 }), lichess: null });
  const fr = analyseCoverage(fp, fa);
  const cx = fr.gaps.find((g) => g.label === '5.cxd5');
  check(cx?.level === 'transpone' && cx.via === '5...Nxd5 6.e4 Nxc3 7.bxc3' && !cx.open && coverageFollowUps(fp, fa).length === 0, `follow: 5.cxd5 comes back to the Exchange (${cx?.level} ${cx?.via})`);
  check(countGaps(fr.gaps, new Set()).brechas === 0, 'follow: and is not a brecha');
  // with 6.Bd2 played enough, that is the gap (where it is), and 5.cxd5 comes back except for it
  fa.set(keyAfter(Q1), { masters: db(fenAfter(Q1), { e4: 900, Bd2: 200, Qb3: 60 }), lichess: null });
  fa.set(keyAfter(`${Q1} Bd2`), { masters: db(fenAfter(`${Q1} Bd2`), { 'O-O': 150, c5: 50 }), lichess: null });
  check(coverageFollowUps(fp, fa)[0]?.key === keyAfter(`${Q1} Bd2 O-O`), 'follow: 6.Bd2 is followed too (6...O-O, the most played)');
  fa.set(keyAfter(`${Q1} Bd2 O-O`), { masters: db(fenAfter(`${Q1} Bd2 O-O`), { e4: 120, e3: 30 }), lichess: null });
  const fr2 = analyseCoverage(fp, fa);
  const cx2 = fr2.gaps.find((g) => g.label === '5.cxd5');
  const bd2 = fr2.gaps.find((g) => g.label === '6.Bd2');
  check(cx2?.level === 'transpone' && cx2.open?.[0] === '6.Bd2', `follow: 5.cxd5 comes back except 6.Bd2 (${cx2?.level} ${cx2?.open})`);
  check(bd2?.level === 'grieta' && bd2.key === keyAfter(Q1) && bd2.covered[0]?.label === '6.e4' && Math.abs(bd2.share - 200 / 1160) < 1e-9, `follow: 6.Bd2 is a grieta after 5...Nxd5, with 6.e4 covered by the way back (${bd2?.level})`);
  check(bd2!.path.length === bd2!.labels.length && bd2!.labels.slice(-2).join(' ') === '5.cxd5 5...Nxd5', 'follow: the gap\'s way goes through 5.cxd5 Nxd5');
}

/* ---------- the reference (the guide's): masters from 30 games, else Lichess from 30, else «pocas partidas» ---------- */
{
  const f = fenAfter(TRUNK);
  check(refOf({ masters: db(f, { cxd5: 30 }), lichess: db(f, { cxd5: 9000 }) })?.db === 'masters', 'reference: masters from 30 games');
  check(refOf({ masters: db(f, { cxd5: 20 }), lichess: db(f, { cxd5: 300 }) })?.db === 'lichess' && !refOf({ masters: db(f, { cxd5: 20 }), lichess: db(f, { cxd5: 300 }) })!.thin, 'reference: Lichess when masters have under 30 (as the guide)');
  const thin = refOf({ masters: db(f, { cxd5: 9 }), lichess: db(f, { cxd5: 5 }) });
  check(thin?.db === 'masters' && thin.thin, 'reference: under 30 in both, the one with more games, marked thin');
  check(refOf({ masters: db(f, { cxd5: 5 }), lichess: db(f, { cxd5: 2 }) }) === null && refOf(null) === null, 'reference: none under 8 games');
  check(replyCounts('masters', 3, 30) && !replyCounts('masters', 2, 15, false) && replyCounts('masters', 3, 9, true) && !replyCounts('masters', 1, 9, true), 'relevance: a tenth and a few games (3 when the position has few)');

  // 12...Qa6 in the 5.h4 line: nine games, 13.Be2 three of them (the main move) → a brecha, «pocas partidas»
  const H4 = 'd4 Nf6 c4 g6 Nc3 d5 Nf3 Bg7 h4 dxc4 e4 c5 d5 b5 h5 Nxh5 Nxb5 Qa5+ Nc3 Nd7 Bd2 Rb8 Rb1 Qa6';
  const hl = [L('h4', `${H4} b3 Nb6`), L('ex', `${TRUNK} cxd5 Nxd5 e4 Nxc3 bxc3 Bg7`)];
  const hp = planCoverage(hl);
  const ha = new Map<string, CovAnswer>([[keyAfter(H4), { masters: db(fenAfter(H4), { Be2: 3, Qc2: 1, b3: 1, Qc1: 1, Qa4: 1, g4: 1, Qe2: 1 }), lichess: null }]]);
  const hr = analyseCoverage(hp, ha);
  const be2 = hr.gaps.find((g) => g.label === '13.Be2');
  check(be2?.level === 'brecha' && be2.thin === true && hr.withoutData === 0, `few games: 13.Be2 (3 of 9) is a brecha, marked thin (${be2?.level})`);
  check(!hr.gaps.some((g) => g.label === '13.Qc2' || g.label === '13.Qa4'), 'few games: a reply of a single game is not');

  // 10...b6 in the Exchange: 20 master games (11.Rc1 two), 300 on Lichess (11.Rc1 the most played) → a brecha by Lichess
  const EX = 'd4 Nf6 c4 g6 Nc3 d5 cxd5 Nxd5 e4 Nxc3 bxc3 Bg7 Bc4 c5 Ne2 O-O O-O Nc6 Be3 b6';
  const el = [L('dx', `${EX} dxc5 Qc7`), L('qd2', `${EX} Qd2 Qc7`), L('ru', `${TRUNK} Nf3 Bg7 Qb3 dxc4`)];
  const ep = planCoverage(el);
  const ea = new Map<string, CovAnswer>([[keyAfter(EX), { masters: db(fenAfter(EX), { dxc5: 10, Qd2: 8, Rc1: 2 }), lichess: db(fenAfter(EX), { Rc1: 108, dxc5: 69, Qd2: 63, Bb5: 36, h4: 15, Rb1: 3 }) }]]);
  const er = analyseCoverage(ep, ea);
  const rc1 = er.gaps.find((g) => g.label === '11.Rc1');
  check(rc1?.level === 'brecha' && rc1.base === 'lichess' && !rc1.thin, `reference: 11.Rc1 is a brecha with Lichess's 300 games, not a grieta by masters' 20 (${rc1?.level} ${rc1?.base})`);
  check(er.gaps.find((g) => g.label === '11.Bb5')?.level === 'grieta' && !er.gaps.some((g) => g.label === '11.h4'), 'reference: 11.Bb5 (12 %) a grieta, 11.h4 (5 %) nothing');
}

/* ---------- the search of «Variantes no consideradas» ---------- */
{
  const H4 = 'd4 Nf6 c4 g6 Nc3 d5 Nf3 Bg7 h4 dxc4 e4 c5 d5 b5 h5 Nxh5 Nxb5 Qa5+ Nc3 Nd7 Bd2 Rb8 Rb1 Qa6';
  const hl = [L('h4', `${H4} b3 Nb6`), L('ex', `${TRUNK} cxd5 Nxd5 e4 Nxc3 bxc3 Bg7`)];
  const hp = planCoverage(hl);
  const ha = new Map<string, CovAnswer>([
    [keyAfter(H4), { masters: db(fenAfter(H4), { Be2: 30, Qc2: 10, b3: 10 }), lichess: null }],
    [keyAfter(`${TRUNK} cxd5 Nxd5 e4 Nxc3`), { masters: db(fenAfter(`${TRUNK} cxd5 Nxd5 e4 Nxc3`), { bxc3: 300 }), lichess: null }],
    [keyAfter(TRUNK), { masters: db(fenAfter(TRUNK), { cxd5: 400, Nf3: 300, Bf4: 100 }), lichess: null }],
  ]);
  const gs = analyseCoverage(hp, ha).gaps;
  const names: Record<string, string> = { [keyAfter('d4 Nf6 c4 g6 Nc3 d5 Nf3')]: 'D90|Grünfeld Defense: Three Knights Variation', [keyAfter(`${TRUNK} Bf4`)]: 'D82|Grünfeld Defense: Brinckmann Attack' };
  const find = (q: string) => { const pq = parseGapQuery(q)!; return gs.filter((g) => matchGap(g, indexGap(g, names), pq)).map((g) => g.label).sort().join(); };
  check(find('Ae2') === '13.Be2' && find('Be2') === '13.Be2' && find('13.Ae2') === '13.Be2' && find('12.Ae2') === '', `search: the omitted move in Spanish or English, with its number (${find('Ae2')})`);
  check(find('Ae2 Af4') === '13.Be2,4.Bf4', 'search: several moves, any of them');
  check(parseGapQuery('d4 Cf6 C4 g6 Cc3 d5 h4')?.kind === 'seq' && find('d4 Cf6 C4 g6 Cc3 d5 Cf3') === '13.Be2,13.Qc2' && find('d4 Cf6 c4 g6 Cc3 d5 cxd5') === '', 'search: a sequence from the start (C4 read as c4) finds the gaps past its position');
  check(describeQuery(parseGapQuery('d4 Cf6 c4 g6 Cc3 d5 h4')!) === 'Tras 1.d4 Nf6 2.c4 g6 3.Nc3 d5 4.h4', 'search: the sequence as understood');
  check(find('Three Knights') === '13.Be2,13.Qc2' && find('variante brinckmann') === '4.Bf4' && find('grünfeld') === '13.Be2,13.Qc2,4.Bf4' && find('D82') === '4.Bf4', 'search: by the opening names along the way (accents, ECO and filler words)');
  check(find('Ae2 brinckmann') === '' && find('Af4 brinckmann') === '4.Bf4', 'search: a move and a name, both');
  check(parseGapQuery('   ') === null && parseGapQuery('variante de la') === null, 'search: nothing to search');
}

/* ---------- the most likely positions first, up to the analysis's limit ---------- */
{
  const qa = new Map<string, CovAnswer>([[keyAfter(TRUNK), { masters: db(fenAfter(TRUNK), { cxd5: 900, Nf3: 50, Bf4: 50 }), lichess: null }]]);
  const q = coverageQueue(plan, qa);
  const pos = (sans: string) => q.next.findIndex((n) => n.key === keyAfter(sans));
  check(q.answered === 1 && q.alive === plan.nodes.length, 'queue: the door answered, every position still alive');
  check(pos(`${TRUNK} cxd5 Nxd5`) === 0 && pos(`${TRUNK} cxd5 Nxd5 e4 Nxc3`) < pos(`${TRUNK} Bf4 Bg7`), 'queue: deep in the likely branch before the unlikely one');
  check(pos(`${TRUNK} cxd5 Nxd5`) < pos(`${TRUNK} cxd5 Nxd5 e4 Nxc3`), 'queue: a position before the ones past it');
  check(analyseCoverage(plan, qa).truncated && coverageQueue(plan, A).next.length === 0 && !analyseCoverage(plan, A).truncated, 'queue: positions left unasked mark the analysis as partial; all asked, it is complete');
}
// a reply that lands straight in a position of the repertoire is covered: with 4.Bf4 Bg7 5.Nf3 in it, 4.Nf3 Bg7 5.Bf4 is
const plan2 = planCoverage([...lines, L('af4b', `${TRUNK} Bf4 Bg7 Nf3 c5`)]);
check(!analyseCoverage(plan2, A).gaps.some((g) => g.label === '5.Bf4'), 'transposition: a reply into a known position is covered');
const elsewhere = new Map([[keyAfter(`${TRUNK} Bg5`), 'Anti-Grünfeld']]);
const el = analyseCoverage(plan, A, elsewhere).gaps.find((g) => g.label === '4.Bg5');
check(el?.level === 'elsewhere' && el.where === 'Anti-Grünfeld', 'elsewhere: covered in another repertoire of the same colour');

/* ---------- databases and pruning ---------- */
check(baseOf({ masters: db(fenAfter(TRUNK), { cxd5: 5 }), lichess: db(fenAfter(TRUNK), { cxd5: 60 }) }) === 'lichess', 'base: Lichess when masters have too few games');
check(baseOf({ masters: db(fenAfter(TRUNK), { cxd5: 5 }), lichess: db(fenAfter(TRUNK), { cxd5: 20 }) }) === null, 'base: none when both have too few');
const sparse = new Map(A);
sparse.set(keyAfter(`${TRUNK} Nf3 Bg7 Qb3 dxc4`), { masters: db(fenAfter(`${TRUNK} Nf3 Bg7 Qb3 dxc4`), { Qxc4: 4 }), lichess: null });
check(!nodeAlive(plan, keyAfter(`${TRUNK} Nf3 Bg7 Qb3 dxc4 Qxc4 Be6 Qb5+ Bd7`), sparse), 'pruning: past a position the databases barely know');
check(nodeAlive(plan, keyAfter(`${TRUNK} cxd5 Nxd5 e4 Nxc3`), sparse), 'pruning: other lines are not affected');
check(nodeAlive(plan, keyAfter(`${TRUNK} Nf3 Bg7 Qb3 dxc4 Qxc4 Be6 Qb5+ Bd7`), new Map()), 'pruning: nothing answered yet rules nothing out');
const sp = analyseCoverage(plan, sparse);
check(sp.withoutData === 1, 'pruning: the barely known position is counted');

/* ---------- castling as the explorer writes it ---------- */
const castleLines = [L('c1', 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6', 'b'), L('c2', 'e4 e5 Nf3 Nc6 Bc4 Bc5 d3 d6', 'b')];
const cp = planCoverage(castleLines);
const cf = fenAfter('e4 e5 Nf3 Nc6 Bc4 Bc5');
const cA = new Map<string, CovAnswer>([[keyAfter('e4 e5 Nf3 Nc6 Bc4 Bc5'), {
  masters: { white: 0, draws: 100, black: 0, moves: [{ uci: 'e1h1', san: 'O-O', white: 0, draws: 50, black: 0 }, { uci: 'c2c3', san: 'c3', white: 0, draws: 30, black: 0 }, { uci: 'd2d3', san: 'd3', white: 0, draws: 20, black: 0 }] },
  lichess: null,
}]]);
void cf;
const cg = analyseCoverage(cp, cA).gaps;
check(cg.length === 1 && cg[0].uci === 'e1g1' && cg[0].label === '4.O-O' && cg[0].level === 'brecha', 'castling: e1h1 from the explorer is O-O (e1g1)');

/* ---------- signature ---------- */
check(coverageSignature(lines, {}) === coverageSignature([...lines].reverse(), {}), 'signature: the order of lines does not matter');
check(coverageSignature(lines, {}) !== coverageSignature(lines, { b: keyAfter(TRUNK) }), 'signature: a chosen door changes it');

/* ---------- the server ---------- */
const kv = memoryKV();
const calls: string[] = [];
let mode: 'ok' | 'busy' | 'token' = 'ok';
const answer = (dbName: string): ExplorerData => ({ white: 1, draws: 1, black: 1, moves: [{ uci: 'e2e4', san: 'e4', white: 1, draws: 1, black: 1 }], opening: null, ...(dbName ? {} : {}) });
const fakeLichess = {
  identify: async (code: string) => ({ id: code.toLowerCase(), username: code, token: 'lip_' + code.toLowerCase() }),
  user: async (name: string) => ({ id: name.toLowerCase(), username: name }),
  explore: async (dbName: 'masters' | 'lichess', fen: string, token: string) => {
    calls.push(`${dbName} ${token} ${fen}`);
    if (mode === 'busy' && calls.length > 2) throw new LichessError('busy', 429);
    if (mode === 'token') throw new LichessError('token', 401);
    return answer(dbName);
  },
};
const app = createApp(async () => kv, hashSecret('Maestra-123', 1 << 12), { lichess: fakeLichess, autoApprove: true });
const call = (method: string, path: string, body: any = {}, auth?: string, user?: string) => {
  const u = new URL('http://x' + path);
  return app({ method, path: u.pathname, query: u.searchParams, auth: auth ? 'Bearer ' + auth : undefined, user, body, ip: '1.1.1.1' });
};
const login = async (code: string) => ((await call('POST', '/api/auth/lichess', { code, verifier: 'v'.repeat(64), redirectUri: 'https://traynsko.vercel.app/' })).body as any);

(async () => {
  const ana = await login('Ana');
  const F = [fenAfter(TRUNK), fenAfter(`${TRUNK} Nf3 Bg7`), fenAfter(`${TRUNK} cxd5 Nxd5`)];

  /* batch explorer */
  let r = await call('POST', '/api/explorer/batch', { fens: F, token: 'lip_ana' }, undefined, ana.token);
  let b = r.body as any;
  check(r.status === 200 && b.answers.length === 3 && b.answers.every((x: any) => x?.masters && x?.lichess) && !b.busy, 'batch: every position, both databases');
  check(calls.length === 6 && calls.every((c) => c.includes('lip_ana')), 'batch: one request per database and position, with the player\'s token');
  r = await call('POST', '/api/explorer/batch', { fens: F }, undefined, ana.token);
  check(r.status === 200 && calls.length === 6, 'batch: cached positions need no token and no request');
  r = await call('POST', '/api/explorer/batch', { fens: [fenAfter('e4')] }, undefined, ana.token);
  check(r.status === 401 && (r.body as any).error === 'lichess_token', 'batch: a new position without a token asks to connect');
  mode = 'busy'; calls.length = 0;
  r = await call('POST', '/api/explorer/batch', { fens: [fenAfter('e4'), fenAfter('d4'), fenAfter('c4')], token: 'lip_ana' }, undefined, ana.token);
  b = r.body as any;
  check(r.status === 200 && b.busy && b.answers[0] && b.answers[1] === null && b.answers[2] === null, 'batch: Lichess asks to wait → the rest comes back for later');
  mode = 'token';
  r = await call('POST', '/api/explorer/batch', { fens: [fenAfter('Nf3')], token: 'lip_ana' }, undefined, ana.token);
  check(r.status === 401 && (r.body as any).error === 'lichess_token', 'batch: a token Lichess refuses asks to connect again');
  mode = 'ok';
  r = await call('POST', '/api/explorer/batch', { fens: Array(41).fill(F[0]), token: 'lip_ana' }, undefined, ana.token);
  check(r.status === 400, 'batch: at most 40 positions');
  r = await call('POST', '/api/explorer/batch', { fens: ['nada'], token: 'lip_ana' }, undefined, ana.token);
  check(r.status === 400, 'batch: positions must be valid');
  r = await call('POST', '/api/explorer/batch', { fens: F, token: 'lip_ana' });
  check(r.status === 401, 'batch: only for Traynsko accounts');
  calls.length = 0;
  r = await call('POST', '/api/explorer/batch', { fens: [fenAfter('d4 d5'), fenAfter('d4 Nf6')], token: 'lip_ana', dbs: 'masters' }, undefined, ana.token);
  b = r.body as any;
  check(r.status === 200 && b.answers.every((x: any) => x?.masters && x.lichess === null) && calls.length === 2 && calls.every((c) => c.startsWith('masters')), 'batch: only the masters\' base when asked (one request per position)');

  /* what everyone shares: one depuration asks Lichess at a time, and a daily quota per account */
  await kv.setnx('tr:lx:lease', 'otra', 15000);
  calls.length = 0;
  r = await call('POST', '/api/explorer/batch', { fens: [F[0], fenAfter('g3')], token: 'lip_ana' }, undefined, ana.token);
  b = r.body as any;
  check(r.status === 200 && b.queued && b.answers[0] && b.answers[1] === null && calls.length === 0, 'shared: while another depuration asks Lichess, cached answers only and its turn later');
  await kv.del('tr:lx:lease');
  const already = ((await kv.get<number>(`tr:lxq:ana:${new Date().toISOString().slice(0, 10)}`)) ?? 0);
  check(already === 6, 'shared: the positions Lichess answered today are counted (the three first, two of the masters only, then e4)');
  SHARED.perDay = already + 1;
  r = await call('POST', '/api/explorer/batch', { fens: [fenAfter('g3'), fenAfter('b3'), fenAfter('f4')], token: 'lip_ana' }, undefined, ana.token);
  b = r.body as any;
  check(b.quota === true && b.answers.filter(Boolean).length === 1 && calls.length === 2, 'shared: the daily quota stops new positions (cached ones stay free)');
  r = await call('POST', '/api/explorer/batch', { fens: [fenAfter('b3')], token: 'lip_ana' }, undefined, ana.token);
  check((r.body as any).quota === true && calls.length === 2, 'shared: over the quota, nothing more is asked today');
  r = await call('POST', '/api/explorer/batch', { fens: [fenAfter('g3')], token: 'lip_ana' }, undefined, ana.token);
  check((r.body as any).answers[0] && !(r.body as any).quota, 'shared: what is cached is still answered over the quota');
  SHARED.perDay = 2000;
  check(await kv.get('tr:lx:lease') === null, 'shared: the turn is given back after each request');

  /* the owner's settings */
  const w = ((await call('POST', '/api/mine', { name: 'Grünfeld', color: 'b' }, undefined, ana.token)).body as any).world;
  const put1 = await call('PUT', `/api/mine/${w.id}/reps/new`, { ver: 0, lines: lines.map((l, i) => ({ id: 'l' + i, event: '', white: l.id, black: '', uci: l.line.uci })) }, undefined, ana.token);
  check(put1.status === 200, 'setup: a repertoire with three lines');
  const enter = (await call('POST', '/api/enter', { world: w.id }, undefined, ana.token)).body as any;
  let content = (await call('GET', '/api/content', {}, enter.token, ana.token)).body as any;
  check(content.coverage && content.coverage.ignored.length === 0 && content.coverage.ver === 1, 'settings: the owner sees them with the content');
  const doorKey = keyAfter(`${TRUNK} Nf3 Bg7`);
  r = await call('POST', '/api/coverage', { door: { color: 'b', key: doorKey } }, enter.token, ana.token);
  check(r.status === 200 && (r.body as any).coverage.doors.b === doorKey, 'settings: a door chosen by hand');
  r = await call('POST', '/api/coverage', { door: { color: 'b', key: 'no es una posición' } }, enter.token, ana.token);
  check(r.status === 400, 'settings: the door must be a position');
  const gapId = `${keyAfter(`${TRUNK} Nf3 Bg7 Qb3 dxc4 Qxc4 Be6 Qb5+ Bd7`)}|b5b3`;
  r = await call('POST', '/api/coverage', { ignore: gapId }, enter.token, ana.token);
  check(r.status === 200 && (r.body as any).coverage.ignored.includes(gapId), 'settings: ignore a reply');
  r = await call('POST', '/api/coverage', { ignore: 'x|y' }, enter.token, ana.token);
  check(r.status === 400, 'settings: only real replies');
  /* the «Depuración»: kept for everyone, and the brechas in «Mis repertorios» */
  const plan1 = planCoverage(lines, {});
  const res1 = analyseCoverage(plan1, A);
  const depDoc = (ver: number, gaps = res1.gaps) => ({ v: 1, ver, lines: lines.map((l) => lineFp(l.color, l.line)), doors: plan1.doors, doorKeys: {}, coverage: { gaps, analysed: res1.analysed, withoutData: 0, truncated: false } });
  r = await call('GET', '/api/depuration', {}, enter.token, ana.token);
  check(r.status === 200 && (r.body as any).depuration === null, 'depuration: none yet');
  {
    const fp0 = lineFp(lines[0].color, lines[0].line);
    let x = await call('POST', '/api/depuration', { depuration: { ...depDoc(1), stats: { [fp0]: { p: 0.02, e: 35 } } } }, enter.token, ana.token);
    check(x.status === 200 && (x.body as any).depuration.stats[fp0].e === 35, 'depuration: each line\'s chance and score are kept');
    x = await call('POST', '/api/depuration', { depuration: { ...depDoc(1), stats: { nope: { p: 0.5, e: 0 } } } }, enter.token, ana.token);
    check(x.status === 400, 'depuration: data only for its own lines');
    x = await call('POST', '/api/depuration', { depuration: { ...depDoc(1), stats: { [fp0]: { p: 2, e: 0 } } } }, enter.token, ana.token);
    check(x.status === 400, 'depuration: a chance above 1 is refused');
    x = await call('POST', '/api/depuration', { depuration: { ...depDoc(1), stats: { [fp0]: { p: null, e: 1.5 } } } }, enter.token, ana.token);
    check(x.status === 400, 'depuration: a score must be whole centipawns');
    x = await call('POST', '/api/depuration', { depuration: { ...depDoc(1), stats: { [fp0]: { p: null, e: 0, t: 'mx' } } } }, enter.token, ana.token);
    check(x.status === 400, 'depuration: theory marks are m, a, n or -');
  }
  r = await call('POST', '/api/depuration', { depuration: depDoc(1) }, enter.token, ana.token);
  // 8.Qb3 is ignored just above: it does not count
  const brechas1 = res1.gaps.filter((g) => g.level === 'brecha' && g.id !== gapId).length;
  check(r.status === 200 && (r.body as any).depuration.by === 'Ana' && (r.body as any).depuration.coverage.gaps.length === res1.gaps.length, 'depuration: kept, with who did it');
  let mine = (await call('GET', '/api/mine', {}, undefined, ana.token)).body as any;
  check(mine.worlds[0].gaps === brechas1 && brechas1 > 0, 'depuration: the brechas show in «Mis repertorios»');
  check(res1.gaps.some((g) => g.id === gapId && g.level === 'brecha'), 'depuration: 8.Qb3 is a brecha');
  const qb3Id = res1.gaps.find((g) => g.level === 'brecha' && g.id !== gapId)!.id;
  r = await call('POST', '/api/coverage', { ignore: qb3Id }, enter.token, ana.token);
  mine = (await call('GET', '/api/mine', {}, undefined, ana.token)).body as any;
  check(mine.worlds[0].gaps === brechas1 - 1, 'depuration: an ignored brecha no longer counts');
  r = await call('POST', '/api/depuration', { depuration: { ...depDoc(1), ver: 5 } }, enter.token, ana.token);
  check(r.status === 400, 'depuration: not of a version that does not exist');
  r = await call('POST', '/api/depuration', { depuration: depDoc(1, [{ ...res1.gaps[0], level: 'otra' } as any]) }, enter.token, ana.token);
  check(r.status === 400, 'depuration: replies must be well formed');
  r = await call('POST', '/api/coverage', { restore: qb3Id }, enter.token, ana.token);
  r = await call('POST', '/api/coverage', { restore: gapId, door: { color: 'b', key: null } }, enter.token, ana.token);
  check(r.status === 200 && !(r.body as any).coverage.ignored.length && !(r.body as any).coverage.doors.b, 'settings: restore and back to the deduced door');
  // the lines change: the old count no longer shows
  await call('PUT', `/api/mine/${w.id}/reps/${content.reps[0].id}`, { ver: 1, lines: lines.slice(0, 2).map((l, i) => ({ id: 'l' + i, event: '', white: l.id, black: '', uci: l.line.uci })) }, undefined, ana.token);
  mine = (await call('GET', '/api/mine', {}, undefined, ana.token)).body as any;
  check(mine.worlds[0].gaps === undefined, 'depuration: a count of older lines is not shown');
  const dep1 = (await call('GET', '/api/depuration', {}, enter.token, ana.token)).body as any;
  const st = depurationState(dep1.depuration, lines.slice(0, 2), {});
  check(st.state === 'pending' && st.changed === 1, 'depuration: one line changed since (pending)');
  const withStats = { ...dep1.depuration, rules: DEP_RULES, stats: Object.fromEntries(dep1.depuration.lines.map((f: string) => [f, { p: 0.1, e: 0, t: '' }])) };
  check(depurationState(withStats, lines, {}).state === 'ok' && depurationState(null, lines, {}).state === 'none', 'depuration: up to date, or never');
  check(depurationState({ ...withStats, rules: undefined }, lines, {}).incomplete, 'depuration: one made with older rules is worth one more');
  check(depurationState(dep1.depuration, lines, { b: doorKey }).doorChanged, 'depuration: a door chosen since is pending too');

  /* whoever has it: a collaborator by default (changes them and depurates); a viewer only depurates */
  const bob = await login('Bob');
  await call('POST', `/api/mine/${w.id}/members`, { users: ['Bob'] }, undefined, ana.token);
  const bEnter = (await call('POST', '/api/enter', { world: w.id }, undefined, bob.token)).body as any;
  content = (await call('GET', '/api/content', {}, bEnter.token, bob.token)).body as any;
  check(content.coverage && content.coverage.canEdit === true && content.coverage.canDepurate === true, 'members: collaborators by default, like the owner');
  r = await call('GET', '/api/depuration', {}, bEnter.token, bob.token);
  check(r.status === 200 && (r.body as any).depuration?.coverage, 'members: they see the last depuration');
  r = await call('POST', '/api/coverage', { ignore: gapId }, bEnter.token, bob.token);
  check(r.status === 200, 'collaborator: changes them');
  await call('POST', '/api/coverage', { restore: gapId }, bEnter.token, bob.token);
  r = await call('POST', '/api/depuration', { depuration: depDoc(1) }, bEnter.token, bob.token);
  check(r.status === 200 && (r.body as any).depuration.by === 'Bob', 'collaborator: depurates, named');
  const adm0 = ((await call('POST', '/api/admin/login', { password: 'Maestra-123' })).body as any).token;
  await call('POST', `/api/admin/worlds/${w.id}/access`, { member: 'lichess:bob', access: 'viewer' }, adm0);
  content = (await call('GET', '/api/content', {}, bEnter.token, bob.token)).body as any;
  check(content.coverage.canEdit === false && content.coverage.canDepurate === true, 'viewer: sees them, read-only, and may depurate');
  r = await call('POST', '/api/coverage', { ignore: gapId }, bEnter.token, bob.token);
  check(r.status === 403, 'viewer: cannot change them');
  r = await call('POST', '/api/depuration', { depuration: depDoc(1) }, bEnter.token, bob.token);
  check(r.status === 200, 'viewer: depurates (only when something changed)');

  /* the master, in any repertoire */
  const adm = ((await call('POST', '/api/admin/login', { password: 'Maestra-123' })).body as any).token;
  const mEnter = (await call('POST', '/api/admin/enter', { world: w.id }, adm)).body as any;
  content = (await call('GET', '/api/content', {}, mEnter.token)).body as any;
  check(!!content.coverage && content.coverage.canEdit, 'master: sees and changes them');
  r = await call('POST', '/api/coverage', { ignore: gapId }, mEnter.token);
  check(r.status === 200, 'master: can change them');
  r = await call('POST', '/api/depuration', { depuration: depDoc(1) }, mEnter.token);
  check(r.status === 200 && (r.body as any).depuration.by === 'Maestro', 'master: can depurate');

  /* the master (the Sala's key, or a repertoire entered with it) has no daily quota: it is for everyone else */
  SHARED.perDay = 0;
  calls.length = 0;
  r = await call('POST', '/api/explorer/batch', { fens: [fenAfter('a3')], token: 'lip_ana' }, enter.token, ana.token);
  check((r.body as any).quota === true && calls.length === 0, 'quota: a member\'s depuration keeps it');
  r = await call('POST', '/api/explorer/batch', { fens: [fenAfter('a3'), fenAfter('h3')], token: 'lip_ana' }, mEnter.token, ana.token);
  b = r.body as any;
  check(!b.quota && b.answers.every(Boolean) && calls.length === 4, 'quota: none for a repertoire entered from the Sala');
  r = await call('POST', '/api/explorer/batch', { fens: [fenAfter('h4')], token: 'lip_ana' }, adm, ana.token);
  check(!(r.body as any).quota && calls.length === 6, 'quota: none with the Sala\'s own key');
  SHARED.perDay = 2000;

  /* the master is the master key, never a Lichess account: a member stays a member */
  r = await call('PATCH', '/api/admin/config', { masterAccount: 'Bob' }, adm);
  check(r.status === 200 && (r.body as any).masterAccount === undefined, 'master: no Lichess account can be named as the master');
  content = (await call('GET', '/api/content', {}, bEnter.token, bob.token)).body as any;
  check(content.coverage.canEdit === false, 'master: a viewer stays a viewer, whoever they are');
  r = await call('POST', '/api/admin/login', { password: 'Maestra-123' }, undefined, bob.token);
  check(r.status === 200 && (r.body as any).linked === undefined && ((await call('GET', '/api/content', {}, bEnter.token, bob.token)).body as any).coverage.canEdit === false, 'master: opening the Sala links no account');
  r = await call('GET', '/api/admin/usage', {}, adm);
  b = r.body as any;
  check(r.status === 200 && b.lichess >= 3 && b.depurations >= 1 && b.top[0]?.name === 'Ana' && b.perDay === 2000, 'usage: this month in the Sala');
  check(b.requests >= 2 * 3 && b.calls >= 1 && b.ms >= 0 && b.bytes > 0, 'usage: what it cost (requests to Lichess, server calls and time, bytes kept)');
  r = await call('GET', '/api/admin/usage', {}, enter.token, ana.token);
  check(r.status !== 200, 'usage: only for the master');

  /* other repertoires of the same colour */
  const w2 = ((await call('POST', '/api/mine', { name: 'Anti-Grünfeld', color: 'b' }, undefined, bob.token)).body as any).world;
  await call('PUT', `/api/mine/${w2.id}/reps/new`, { ver: 0, lines: [{ id: 'x', event: '', white: 'Ag5', black: '', uci: uciOf(`${TRUNK} Bg5 Ne4`) }] }, undefined, bob.token);
  const w3 = ((await call('POST', '/api/mine', { name: 'Con blancas', color: 'w' }, undefined, bob.token)).body as any).world;
  await call('PUT', `/api/mine/${w3.id}/reps/new`, { ver: 0, lines: [{ id: 'y', event: '', white: 'e4', black: '', uci: uciOf('e4 e5 Nf3') }] }, undefined, bob.token);
  r = await call('GET', `/api/mine/positions?color=b&except=${w2.id}`, {}, undefined, bob.token);
  b = r.body as any;
  check(r.status === 200 && b.repertoires.length === 1 && b.repertoires[0].name === 'Grünfeld', 'elsewhere: shared repertoires of the colour, not the open one');
  r = await call('GET', `/api/mine/positions?color=b&except=${w.id}`, {}, undefined, bob.token);
  b = r.body as any;
  check(b.repertoires.length === 1 && b.repertoires[0].name === 'Anti-Grünfeld' && b.repertoires[0].lines[0].uci === uciOf(`${TRUNK} Bg5 Ne4`), 'elsewhere: own repertoires of the colour');
  r = await call('GET', `/api/mine/positions?color=w`, {}, undefined, bob.token);
  check((r.body as any).repertoires.map((x: any) => x.name).join() === 'Con blancas', 'elsewhere: by colour');

  /* a «Depuración» only when something changed (or the last one was incomplete) */
  {
    const full = { ...depDoc(1), rules: DEP_RULES, stats: Object.fromEntries(lines.map((l) => [lineFp(l.color, l.line), { p: 0.1, e: 0, t: 'ma-', g: 12 }])) };
    r = await call('POST', '/api/depuration', { depuration: full }, enter.token, ana.token);
    check(r.status === 200, 'up to date: a complete one is kept');
    r = await call('POST', '/api/depuration', { depuration: full }, enter.token, ana.token);
    check(r.status === 409 && (r.body as any).error === 'up_to_date', 'up to date: the same lines again are refused');
    r = await call('POST', '/api/depuration', { depuration: { ...full, doorKeys: { b: keyAfter(`${TRUNK} Nf3 Bg7`) } } }, enter.token, ana.token);
    check(r.status === 200, 'up to date: another door is a change');
    const one = lines.slice(0, 2).map((l) => lineFp(l.color, l.line));
    r = await call('POST', '/api/depuration', { depuration: { ...full, doorKeys: { b: keyAfter(`${TRUNK} Nf3 Bg7`) }, lines: one, stats: Object.fromEntries(one.map((f) => [f, { p: 0.1, e: 0 }])) } }, enter.token, ana.token);
    check(r.status === 200, 'up to date: other lines are a change');
    const st = depurationState({ ...full, at: '', by: '', stats: {} } as any, lines, {});
    check(st.state === 'pending' && st.incomplete && !st.changed, 'up to date: one without the lines\' data still asks for a depuration');
  }

  console.log(`coverage: ${ok} ok, ${bad} failed`);
  if (bad) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
