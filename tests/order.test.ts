// «Orden indistinto»: reordering a line, contradictions that are only another order, the candidates, the rules,
// Netero and Entrenar going on in the player's order, and the server's settings.
import { Chess } from 'chess.js';
import { planImport, problems, reorder, sameOrder, START_FEN, traceLine, type Entry } from '../shared/repertoire';
import { accepted, DEFAULT_ORDER, judgeReplies, ORDER, orderCandidates, orderRules, quietSwap, replyOk, Swap, swapped, type OrderSettings } from '../shared/order';
/** the rival answers broadly the same in both orders (as the explorer would say for a real transposition) */
const SAME = { a: 0.42, b: 0.4, same: true };
import { NeteroRun, ANIM_MS, type Plan } from '../src/lib/netero';
import { lineKey } from '../shared/picks';
import { Session } from '../src/lib/session';
import { BOTS } from '../src/lib/bots';
import type { Line, Repertoire } from '../shared/types';
import { createApp } from '../server/core';
import { memoryKV } from '../server/kv';
import { hashSecret } from '../server/crypto';

let ok = 0, bad = 0;
const check = (cond: boolean, msg: string) => { if (cond) ok++; else { bad++; console.log('FAIL', msg); } };
const uciOf = (sans: string) => { const c = new Chess(); return sans.split(' ').filter(Boolean).map((s) => { const m = c.move(s); return m.from + m.to + (m.promotion ?? ''); }); };
const L = (id: string, sans: string): Line => ({ id, event: '', white: id, black: '', uci: uciOf(sans).join(' ') });
const keyAfter = (sans: string) => { const c = new Chess(); sans.split(' ').filter(Boolean).forEach((s) => c.move(s)); const [pl, t, cs] = c.fen().split(' '); return `${pl} ${t} ${cs} -`; };

/* ---------- reordering a line ---------- */
const QGD = uciOf('d4 Nf6 c4 e6 Nf3 d5 Nc3 Be7 Bg5');
let r = reorder(START_FEN, QGD, 4, 'b1c3');
check(!!r && r.d === 1 && r.slice.join(' ') === 'b1c3 d7d5 g1f3', 'reorder: 3.Nc3 d5 4.Nf3 instead of 3.Nf3 d5 4.Nc3');
r = reorder(START_FEN, QGD, 4, 'c1g5');
check(!!r && r.d === 2 && r.slice.join(' ') === 'c1g5 d7d5 g1f3 f8e7 b1c3', 'reorder: two moves early (3.Bg5 d5 4.Nf3 Be7 5.Nc3)');
check(reorder(START_FEN, QGD, 4, 'c1g5', 1) === null, 'reorder: limited to the window asked');
const QGA = uciOf('d4 d5 c4 dxc4 e3 Nf6 Bxc4');
check(reorder(START_FEN, QGA, 2, 'e2e3') === null, 'reorder: not when the opponent\'s move stops being legal (2.e3 dxc4?)');
const ITAL = uciOf('e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d4');
check(reorder(START_FEN, ITAL, 6, 'd2d4')?.d === 1, 'reorder: the same position by structure (4.d4 Nf6 5.c3); what the opponent could answer instead is for Stockfish to judge');
check(reorder(START_FEN, uciOf('e4 e5 Nf3 Nc6 d4 exd4 Nxd4'), 4, 'f3d4') === null, 'reorder: not when the early move is not legal yet (3.Nxd4?)');
check(reorder(START_FEN, QGD, 4, 'g1f3') === null, 'reorder: the same move is not another order');
check(reorder(START_FEN, QGD, 4, 'h2h3') === null, 'reorder: only moves of the line');

/* ---------- contradictions that are only another order ---------- */
const a = L('a', 'd4 Nf6 c4 e6 Nf3 d5 Nc3 Be7 Bg5'), b = L('b', 'd4 Nf6 c4 e6 Nc3 d5 Nf3 Be7');
const e = (l: Line, color: 'w' | 'b' = 'w'): Entry => ({ id: l.id, line: l, color });
check(problems([e(a), e(b)]).length === 0, 'contradiction: two orders of the same moves are both right');
check(sameOrder({ start: START_FEN, moves: a.uci.split(' '), p: 4 }, { start: START_FEN, moves: b.uci.split(' '), p: 4 }), 'sameOrder: both ways');
const nimzo = L('n', 'd4 Nf6 c4 e6 Nc3 Bb4 e3');
const pr = problems([e(a), e(nimzo)]);
check(pr.length === 1 && pr[0].kind === 'contradiction', 'contradiction: 3.Nc3 with another plan (…Bb4) still is one');
const three = problems([e(a), e(b), e(nimzo)]);
check(three.length === 1 && three[0].ids[0] === 'n', 'contradiction: every line with another move must agree');
check(problems([e(L('x', 'd4 Nf6 c4 e6 Nc3 Bb4'), 'b'), e(L('y', 'c4 e6 d4 Nf6 Nc3 d5'), 'b')]).some((p) => p.kind === 'contradiction'), 'contradiction: a real one across a transposition is still found');
const plan = planImport([{ id: 'r:a', line: a, color: 'w' }], [b, nimzo], 'w', 50);
check(plan.items[0].state === 'new' && plan.items[0].on, 'import: the other order goes in');
check(plan.items[1].state === 'conflict', 'import: a real contradiction is still asked');

/* ---------- candidates ---------- */
const one = orderCandidates([{ color: 'w', line: a }]);
const id = (sans: string, E: string, Mv: string) => `${keyAfter(sans)}|${E}|${Mv}`;
const c1 = one.find((c) => c.id === id('d4 Nf6 c4 e6', 'g1f3', 'b1c3'));
check(!!c1 && c1.d === 1 && !c1.inRep && c1.eLabel === '3.Nf3' && c1.mLabel === '4.Nc3', 'candidates: 3.Nc3 for 3.Nf3, with its labels');
check(one.some((c) => c.id === id('', 'd2d4', 'c2c4')), 'candidates: from the first move too (1.c4 Nf6 2.d4), for Stockfish and the owner to judge');
const both = orderCandidates([{ color: 'w', line: a }, { color: 'w', line: b }]);
check(both.find((c) => c.id === id('d4 Nf6 c4 e6', 'g1f3', 'b1c3'))?.inRep === true, 'candidates: in the repertoire when another line plays it');
const branchy = orderCandidates([{ color: 'w', line: a }, { color: 'w', line: L('c', 'd4 Nf6 c4 e6 Nf3 b6 g3') }]);
check(!branchy.some((c) => c.id === id('d4 Nf6 c4 e6', 'g1f3', 'b1c3')), 'candidates: only if it holds in every line that plays 3.Nf3 there');
check(!orderCandidates([{ color: 'b', line: a }]).some((c) => c.color === 'w'), 'candidates: only the player\'s moves');
// before the door the order defines the opening: from it on only (here the door is after 2...e6, ply 4)
const fromDoor = orderCandidates([{ color: 'w', line: a }], [4]);
check(!fromDoor.some((c) => c.id === id('', 'd2d4', 'c2c4')) && fromDoor.some((c) => c.id === id('d4 Nf6 c4 e6', 'g1f3', 'b1c3')), 'candidates: not before the door (1.c4 for 1.d4), yes after it');
check(orderCandidates([{ color: 'w', line: a }], [null]).length === 0, 'candidates: a line left out by the door gives none');
check(orderCandidates([{ color: 'w', line: a }]).length === one.length, 'candidates: cached apart from those with a door (no mix-up after [null])');
check(orderCandidates([{ color: 'w', line: { ...a } }]) === orderCandidates([{ color: 'w', line: a }]), 'candidates: equal lines give the cached result');
// the quick filter and the cache agree with `reorder`, position by position, on a longer line with captures and castling
{
  const long = L('long', 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d4 exd4 cxd4 Bb4+ Bd2 Bxd2+ Nbxd2 d5 exd5 Nxd5 Qb3 Na5 Qa4+ c6 Bxd5 Qxd5 O-O O-O');
  const mv = long.uci.split(' ');
  const got = new Set(orderCandidates([{ color: 'w', line: long }]).map((c) => `${c.e}|${c.m}|${c.d}`));
  const want = new Set<string>();
  let loud = 0;
  const pos = new Chess();
  for (let i = 0; i < mv.length; i += 2) {
    for (let d = 1; d <= ORDER.window; d++) {
      const r = i + 2 * d < mv.length ? reorder(START_FEN, mv, i, mv[i + 2 * d], d) : null;
      if (!r || r.d !== d) continue;
      if (quietSwap(pos.fen(), mv.slice(i, i + 2 * d + 1), r.slice) === Swap.Quiet) want.add(`${mv[i]}|${mv[i + 2 * d]}|${d}`); else loud++;
    }
    pos.move({ from: mv[i].slice(0, 2), to: mv[i].slice(2, 4) });
    if (mv[i + 1]) pos.move({ from: mv[i + 1].slice(0, 2), to: mv[i + 1].slice(2, 4) });
  }
  check(got.size > 0 && loud > 0 && got.size === want.size && [...want].every((x) => got.has(x)), 'candidates: the same as reorder move by move, the quiet ones');
}
check(traceLine({ uci: 'e2e4 e7e5 e4e5' }) === null && traceLine({ uci: 'e2e4' })!.steps[0].san === 'e4', 'traceLine: null with an illegal move, the moves otherwise');

/* ---------- only quiet orders: the rival's moves must still be answers ---------- */
{
  // 4.h3 first attacks the bishop on g4: the line's 4...e6 would leave it hanging (it was «accepted» before)
  const pin = L('pin', 'd4 d5 Nf3 Nf6 e3 Bg4 c4 e6 h3 Bh5');
  const pm = pin.uci.split(' ');
  const at = new Chess(); 'd4 d5 Nf3 Nf6 e3 Bg4'.split(' ').forEach((x) => at.move(x));
  check(quietSwap(at.fen(), pm.slice(6, 9), swapped(pm.slice(6, 9))) === Swap.Loud, 'quiet: 4.h3 e6 5.c4 leaves the bishop to be won on the way');
  const cs = orderCandidates([{ color: 'w', line: pin }]);
  check(!cs.some((c) => c.e === 'c2c4' && c.m === 'h2h3'), 'quiet: 4.h3 is not a candidate for 4.c4');
  const allOk: OrderSettings = { on: true, off: [], checked: Object.fromEntries(cs.map((c) => [c.id, { ok: true, diff: 0, depth: 30, reply: SAME }])) };
  allOk.checked[`${keyAfter('d4 d5 Nf3 Nf6 e3 Bg4')}|c2c4|h2h3`] = { ok: true, diff: 5, depth: 24, reply: SAME };
  check(orderRules([{ color: 'w', line: pin }], allOk)(START_FEN, pm, 6, 'h2h3') === null, 'quiet: not taken even with an old «ok» from Stockfish');
  // a capture brought forward changes the material on the way
  const cap = L('cap', 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Bxc6 dxc6');
  check(!orderCandidates([{ color: 'w', line: cap }]).some((c) => c.m === 'a4c6'), 'quiet: not a capture brought forward');
  // the knights' order is quiet
  const at2 = new Chess(); 'd4 Nf6 c4 e6'.split(' ').forEach((x) => at2.move(x));
  check(quietSwap(at2.fen(), uciOf('d4 Nf6 c4 e6 Nf3 d5 Nc3').slice(4, 7), uciOf('d4 Nf6 c4 e6 Nc3 d5 Nf3').slice(4, 7)) === Swap.Quiet, 'quiet: 3.Nc3 d5 4.Nf3');
  check(quietSwap(START_FEN, uciOf('e4 d5 exd5'), swapped(uciOf('e4 d5 exd5'))) === Swap.No, 'quiet: not when a move is not legal yet');
  // the Grünfeld that let 11...cxd4 come before 11...a6: White castles instead of taking back, so it is not the same plan
  const gru = L('gru', 'd4 Nf6 c4 g6 Nc3 d5 cxd5 Nxd5 e4 Nxc3 bxc3 Bg7 Be3 c5 Qd2 Qa5 Rc1 Nc6 Nf3 O-O Be2 a6 O-O cxd4 cxd4 Qxd2');
  const gc = orderCandidates([{ color: 'b', line: gru }]);
  check(!gc.some((c) => c.m === 'c5d4'), 'quiet: …cxd4 is never brought forward (the material changes on the way)');
  const gid = `${keyAfter('d4 Nf6 c4 g6 Nc3 d5 cxd5 Nxd5 e4 Nxc3 bxc3 Bg7 Be3 c5 Qd2 Qa5 Rc1 Nc6 Nf3 O-O Be2')}|a7a6|c5d4`;
  check(orderRules([{ color: 'b', line: gru }], { on: true, off: [], checked: { [gid]: { ok: true, diff: 10, depth: 22, reply: SAME } } })(START_FEN, gru.uci.split(' '), 21, 'c5d4') === null, 'quiet: in training, …cxd4 for …a6 is a mistake (even with an old «ok»)');
  // «in the repertoire» means its own other order: a line with 3.Nc3 and another plan does not count
  const other = orderCandidates([{ color: 'w', line: a }, { color: 'w', line: nimzo }]).find((c) => c.id === id('d4 Nf6 c4 e6', 'g1f3', 'b1c3'));
  check(!!other && other.inRep === false, 'inRep: 3.Nc3 Bb4 is another plan, not the other order');
}

/* ---------- one move early, and the rival answering the same ---------- */
{
  check(ORDER.window === 1, 'window: only the very next move of the player');
  const two = orderCandidates([{ color: 'w', line: L('two', 'd4 Nf6 c4 e6 Nf3 d5 Bg5 Be7 Nc3') }]);
  check(two.every((c) => c.d === 1), 'window: never two moves early (3.Bg5 d5 4.Nf3 Be7 5.Nc3 is not a candidate any more)');
  const k1 = orderCandidates([{ color: 'w', line: a }]).find((c) => c.e === 'g1f3' && c.m === 'b1c3');
  check(!!k1 && k1.replies.join() === 'd7d5', 'replies: the rival\'s move in between, from the line');
  const db = (total: number, moves: [string, number][]) => ({ white: total, draws: 0, black: 0, moves: moves.map(([uci, n]) => ({ uci, san: uci, white: n, draws: 0, black: 0 })) });
  const ans = (m: ReturnType<typeof db> | null, l: ReturnType<typeof db> | null = null) => ({ masters: m, lichess: l });
  // after 3.Nf3 the masters answer 3...d5 41 %; after 3.Nc3, 3...Bb4 (the Nimzo) is the main answer: not the same
  const nf3 = ans(db(1000, [['d7d5', 410], ['b7b6', 350], ['f8b4', 120]]));
  const nc3 = ans(db(1000, [['f8b4', 550], ['d7d5', 320], ['c7c5', 60]]));
  const nimzo = judgeReplies(nf3, nc3, ['d7d5']);
  check(nimzo.a === 0.41 && nimzo.b === 0.32 && nimzo.same === false && !replyOk(nimzo), 'replies: 3.Nc3 for 3.Nf3 changes the rival\'s main answer (Nimzo): not indistinct');
  const alike = judgeReplies(ans(db(800, [['d7d5', 500], ['c7c5', 200]])), ans(db(600, [['d7d5', 360], ['c7c5', 150]])), ['d7d5']);
  check(alike.same && replyOk(alike), 'replies: the same main answer, about as often (63 % and 60 %): indistinct');
  const drop = judgeReplies(ans(db(800, [['d7d5', 500], ['c7c5', 200]])), ans(db(800, [['d7d5', 300], ['c7c5', 250]])), ['d7d5']);
  check(drop.same && !replyOk(drop), 'replies: the same main answer, but much less often (63 % → 38 %): not indistinct');
  check(judgeReplies(ans(db(5, [['d7d5', 5]])), nc3, ['d7d5']).a === null, 'replies: too few games to tell: no data');
  check(!replyOk(judgeReplies(ans(db(5, [['d7d5', 5]])), nc3, ['d7d5'])), 'replies: without data it is not accepted');
  const online = judgeReplies(ans(db(4, [['d7d5', 4]]), db(900, [['d7d5', 600]])), ans(db(500, [['d7d5', 400]]), db(1000, [['d7d5', 640]])), ['d7d5']);
  check(online.a === 0.667 && online.b === 0.64 && replyOk(online), 'replies: both positions in the same base (Lichess, when the masters have too few games in either)');
  // an «ok» from Stockfish alone (before the rival counted) is no longer enough
  const k1ok = { on: true, off: [], checked: { [k1!.id]: { ok: true, diff: 3, depth: 25 } } };
  check(!accepted(k1!, k1ok), 'accepted: not with a check from before the rival\'s replies');
  check(!accepted(k1!, { ...k1ok, checked: { [k1!.id]: { ok: true, diff: 3, depth: 25, reply: nimzo } } }), 'accepted: not when the rival answers otherwise');
  check(accepted(k1!, { ...k1ok, checked: { [k1!.id]: { ok: true, diff: 3, depth: 25, reply: alike } } }), 'accepted: Stockfish and the rival agree');
}

/* ---------- acceptance ---------- */
const S = (o: Partial<OrderSettings>): OrderSettings => ({ ...DEFAULT_ORDER, ...o });
check(!accepted(c1!, S({})), 'accepted: not before Stockfish checks it');
check(accepted(c1!, S({ checked: { [c1!.id]: { ok: true, diff: 5, depth: 20, reply: SAME } } })), 'accepted: checked');
check(!accepted(c1!, S({ checked: { [c1!.id]: { ok: false, diff: 40, depth: 20 } } })), 'accepted: not when the evaluation changes');
check(!accepted(c1!, S({ off: [c1!.id], checked: { [c1!.id]: { ok: true, diff: 5, depth: 20, reply: SAME } } })), 'accepted: not when switched off');
check(!accepted(c1!, S({ on: false, checked: { [c1!.id]: { ok: true, diff: 5, depth: 20, reply: SAME } } })), 'accepted: not with the setting off');
const inRep = both.find((x) => x.id === c1!.id)!;
check(accepted(inRep, S({ on: false })), 'accepted: always when the repertoire plays both orders');

const checkedAllAt = (lines: Line[]) => S({ checked: Object.fromEntries(orderCandidates(lines.map((l) => ({ color: 'w' as const, line: l }))).map((c) => [c.id, { ok: true, diff: 0, depth: 20, reply: SAME }])) });
const checkedAll = (lines: Line[]) => S({ checked: Object.fromEntries(orderCandidates(lines.map((l) => ({ color: 'w' as const, line: l }))).map((c) => [c.id, { ok: true, diff: 0, depth: 20, reply: SAME }])) });
const rules = orderRules([{ color: 'w', line: a }], checkedAll([a]));
const alt = rules(START_FEN, a.uci.split(' '), 4, 'b1c3');
check(!!alt && alt.text === 'En tu repertorio: 3.Nf3 y después 4.Nc3.' && alt.slice[0] === 'b1c3', 'rules: the early move and the repertoire\'s order');
check(rules(START_FEN, a.uci.split(' '), 4, 'c1f4') === null, 'rules: any other move is still wrong');
check(orderRules([{ color: 'w', line: a }], S({}))(START_FEN, a.uci.split(' '), 4, 'b1c3') === null, 'rules: nothing unchecked');
check(orderRules([{ color: 'w', line: a }], checkedAllAt([a]), [4])(START_FEN, a.uci.split(' '), 0, 'c2c4') === null, 'rules: 1.c4 for 1.d4 is a mistake again');
check(orderRules([{ color: 'w', line: a }], checkedAllAt([a]))(START_FEN, a.uci.split(' '), 0, 'c2c4') !== null, 'rules: without a door, from the first move');

/* ---------- Netero goes on in the player's order ---------- */
const rep: Repertoire = { id: 'r1', name: 'QGD', color: 'w', lineCount: 1, lines: [a] };
const mkRun = (s: OrderSettings) => {
  const p: Plan = { mode: 'errors', scope: null, fp: null, eligible: false, lines: [{ key: lineKey(a), rep, line: a }], inScope: 1, activeInScope: 1 };
  const clock = { t: 0 };
  const run = new NeteroRun(p, 'w1', () => clock.t);
  run.orderAlt = orderRules([{ color: 'w', line: a }], s);
  run.begin();
  return { run, clock };
};
const step = (run: NeteroRun, clock: { t: number }, moves: string[]) => {
  const out: any[] = [];
  for (const u of moves) {
    while (run.autoDue) { clock.t += 300; run.autoMove(); }
    clock.t += ANIM_MS + 1000;
    out.push(run.userMove(u));
  }
  while (run.autoDue) { clock.t += 300; run.autoMove(); }
  return out;
};
{
  const { run, clock } = mkRun(checkedAll([a]));
  const res = step(run, clock, ['d2d4', 'c2c4', 'b1c3']);
  check(res[2].kind === 'ok' && res[2].alt?.cand.mLabel === '4.Nc3', 'netero: 3.Nc3 is right, marked «orden indistinto»');
  check(run.expected === 'g1f3' && run.fails === 0, 'netero: after 3...d5 it asks the postponed 4.Nf3');
  const res2 = step(run, clock, ['g1f3', 'c1e3']);
  check(res2[0].kind === 'ok' && res2[1].kind === 'wrong', 'netero: then the line goes on as before');
  step(run, clock, ['c1g5']);
  check(run.status === 'between' && run.lastEnd?.clean === false, 'netero: a fail later is a fail');
  check(run.live.nodes === 5 && run.live.firstTry === 4, 'netero: the same nodes as in the line\'s order, each counted once');
}
{
  const { run, clock } = mkRun(checkedAll([a]));
  const res = step(run, clock, ['d2d4', 'c2c4', 'b1c3', 'c1f4', 'g1f3', 'c1g5']);
  check(res[3].kind === 'wrong' && res[4].kind === 'ok' && run.status === 'between', 'netero: a wrong postponed move is a fail, then it is played');
  check(run.failList.length === 1 && run.failList[0].expectedSan === 'Nf3' && run.failList[0].node.endsWith('|g1f3'), 'netero: the fail is the postponed move\'s');
  check(run.live.nodes === 5 && run.live.firstTry === 4, 'netero: the postponed move is not right at the first try');
}
{
  const { run, clock } = mkRun(S({}));
  const res = step(run, clock, ['d2d4', 'c2c4', 'b1c3']);
  check(res[2].kind === 'wrong', 'netero: without the check it is a mistake, as before');
}
{
  const { run, clock } = mkRun(checkedAll([a]));
  step(run, clock, ['d2d4', 'c2c4', 'b1c3']);
  const snap = JSON.parse(JSON.stringify(run.snapshot()));
  check(snap.swap && snap.swap.at === 4, 'netero: the change of order is saved with the session');
  const back = NeteroRun.restore(snap, [rep], () => clock.t);
  check(!!back && back.chess.fen() === run.chess.fen() && back.expected === 'g1f3', 'netero: and comes back after closing the app');
}

/* ---------- Entrenar too ---------- */
(async () => {
  const alts: string[] = [];
  const ev = { change() {}, move() {}, wrong() {}, phase() {}, end() {}, engineError() {}, draw() {}, alt(x: any) { alts.push(x.text); } };
  const cfg = { line: a, userColor: 'w' as const, bot: BOTS[0], elo: 2000, baseMs: 600_000, incMs: 5000, botMoveMs: 1000, startMove: 1, orderAlt: orderRules([{ color: 'w', line: a }], checkedAll([a])) };
  const se = new Session(cfg, null, ev);
  se.start();
  const wait = () => new Promise((res) => setTimeout(res, 380));
  check(se.userMove('d2d4') === 'ok', 'entrenar: 1.d4'); await wait();
  check(se.userMove('c2c4') === 'ok', 'entrenar: 2.c4'); await wait();
  check(se.userMove('b1c3') === 'ok' && alts.length === 1 && se.mistakes === 0, 'entrenar: 3.Nc3 is right, with the message');
  await wait();
  check(se.expected === 'g1f3' && se.chess.history().slice(-1)[0] === 'd5', 'entrenar: the opponent answers and 4.Nf3 is asked');
  check(se.userMove('c2c3') === 'wrong' && se.mistakes === 1, 'entrenar: anything else is a mistake');
  check(se.userMove('g1f3') === 'ok', 'entrenar: the postponed move'); await wait();
  check(se.chess.history().join(' ') === 'd4 Nf6 c4 e6 Nc3 d5 Nf3 Be7', 'entrenar: the same position as the line');
  se.destroy();

  /* ---------- server ---------- */
  const kv = memoryKV();
  const app = createApp(async () => kv, hashSecret('Maestra-123', 1 << 12), { lichess: { identify: async (code: string) => ({ id: code.toLowerCase(), username: code }), user: async (n: string) => ({ id: n.toLowerCase(), username: n }) }, autoApprove: true });
  const call = (method: string, path: string, body: any = {}, auth?: string, user?: string) => {
    const u = new URL('http://x' + path);
    return app({ method, path: u.pathname, query: u.searchParams, auth: auth ? 'Bearer ' + auth : undefined, user, body, ip: '7.7.7.7' });
  };
  const login = async (code: string) => ((await call('POST', '/api/auth/lichess', { code, verifier: 'v'.repeat(64), redirectUri: 'https://traynsko.vercel.app/' })).body as any);
  const ana = await login('Ana');
  const w = ((await call('POST', '/api/mine', { name: 'QGD', color: 'w' }, undefined, ana.token)).body as any).world;
  let res = await call('PUT', `/api/mine/${w.id}/reps/new`, { ver: 0, lines: [a, b] }, undefined, ana.token);
  check(res.status === 200, 'server: two orders of the same moves are saved (no contradiction)');
  res = await call('PUT', `/api/mine/${w.id}/reps/${(res.body as any).rep.id}`, { ver: 1, lines: [a, b, nimzo] }, undefined, ana.token);
  check(res.status === 400 && (res.body as any).error === 'invalid_lines', 'server: a real contradiction is still refused');
  const ent = (await call('POST', '/api/enter', { world: w.id }, undefined, ana.token)).body as any;
  let content = (await call('GET', '/api/content', {}, ent.token, ana.token)).body as any;
  check(content.order && content.order.on === true && content.order.off.length === 0, 'server: the rules come with the content');
  res = await call('POST', '/api/order', { checked: [{ id: c1!.id, ok: true, diff: 4, depth: 21 }] }, ent.token, ana.token);
  check(res.status === 200 && (res.body as any).order.checked[c1!.id].ok && (res.body as any).order.checked[c1!.id].reply === undefined, 'server: a check is kept');
  res = await call('POST', '/api/order', { checked: [{ id: c1!.id, ok: true, diff: 4, depth: 21, reply: { a: 0.4123, b: null, same: false } }] }, ent.token, ana.token);
  check(res.status === 200 && JSON.stringify((res.body as any).order.checked[c1!.id].reply) === '{"a":0.412,"b":null,"same":false}', 'server: the rival\'s replies are kept with it');
  res = await call('POST', '/api/order', { checked: [{ id: c1!.id, ok: true, diff: 4, depth: 21, reply: { a: 2, b: 0.3, same: true } }] }, ent.token, ana.token);
  check(res.status === 400, 'server: a share is between 0 and 1');
  res = await call('POST', '/api/order', { checked: [{ id: c1!.id, ok: true, diff: 4, depth: 21, reply: SAME }] }, ent.token, ana.token);
  res = await call('POST', '/api/order', { off: c1!.id }, ent.token, ana.token);
  check((res.body as any).order.off.includes(c1!.id), 'server: one switched off');
  res = await call('POST', '/api/order', { restore: c1!.id, on: false }, ent.token, ana.token);
  check(!(res.body as any).order.off.length && (res.body as any).order.on === false, 'server: back on, and the setting off');
  res = await call('POST', '/api/order', { off: 'nada' }, ent.token, ana.token);
  check(res.status === 400, 'server: only real moves');
  res = await call('POST', '/api/order', { checked: [{ id: c1!.id, ok: 'sí', diff: 4, depth: 21 }] }, ent.token, ana.token);
  check(res.status === 400, 'server: checks must be well formed');
  const bob = await login('Bob');
  await call('POST', `/api/mine/${w.id}/members`, { users: ['Bob'] }, undefined, ana.token);
  const bEnt = (await call('POST', '/api/enter', { world: w.id }, undefined, bob.token)).body as any;
  content = (await call('GET', '/api/content', {}, bEnt.token, bob.token)).body as any;
  check(content.order && content.order.on === false && !!content.order.checked[c1!.id], 'server: members train with the same rules');
  res = await call('POST', '/api/order', { on: true }, bEnt.token, bob.token);
  check(res.status === 200 && (res.body as any).order.on === true, 'server: a collaborator changes them');
  const adm = ((await call('POST', '/api/admin/login', { password: 'Maestra-123' })).body as any).token;
  await call('POST', `/api/admin/worlds/${w.id}/access`, { member: 'lichess:bob', access: 'viewer' }, adm);
  res = await call('POST', '/api/order', { on: false }, bEnt.token, bob.token);
  check(res.status === 403, 'server: a viewer cannot change them');
  res = await call('POST', '/api/order', { checked: [{ id: c1!.id, ok: true, diff: 4, depth: 21 }] }, bEnt.token, bob.token);
  check(res.status === 200, 'server: a viewer\'s depuración sends its checks');

  console.log(`order: ${ok} ok, ${bad} failed`);
  if (bad) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
