// Finales: the referee against chess.js and known theory, each map's sentence square by square, the real games, the
// progress (cleaning, merging, lessons, fog, Relámpago), Trayner's look-ahead and the account on the server.
import { readFileSync, readdirSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { Chess } from 'chess.js';
import {
  inCheck, legalPos, referee, rookFen, rookMoves, sqName, sqOf, unpackShared, unpackSquare, type RookPos, type RookTables,
} from '../shared/rookEnding';
import { ENDING_CASES, ENDING_GROUPS, ENDING_MAPS, caseGoal, casePos, hardness, mapBase, tablesFor } from '../shared/endingsData';
import {
  betterFlash, cleanEndings, emptyEndings, flashRound, fogOf, groupLit, isKnown, isLit, lessonsOf, litLessons, litMask, mergeEndings, oldZones, trialOpen, trialRound, trialSize, FLASH_SIZE, TRIAL_HOLD, TRIAL_SIZE,
  type EndingsDoc, type Proof,
} from '../shared/endings';
import { isEasy, tenacity } from '../shared/tenacity';
import { createApp } from '../server/core';
import { memoryKV } from '../server/kv';
import { hashSecret } from '../server/crypto';

let ok = 0, bad = 0;
const check = (cond: boolean, msg: string) => { if (cond) ok++; else { bad++; console.log('FAIL', msg); } };
let seed = 20261230;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const R = (n: number) => Math.floor(rnd() * n);

const T: RookTables = {};
for (const f of readdirSync('assets/finales')) {
  const raw = new Uint8Array(inflateSync(readFileSync(`assets/finales/${f}`)));
  Object.assign(T, f === 'rr.bin' ? unpackShared(raw) : unpackSquare(Number(f.replace('.bin', '')), raw));
}
const PAWNS = Object.keys(T).filter((k) => /^b\d/.test(k)).map((k) => Number(k.slice(1)));
const ref = referee(T);
const P = (s: string, t: 0 | 1): RookPos => { const o = { K: -1, k: -1, R: -1, r: -1, p: -1, t } as RookPos & Record<string, number>; for (const x of s.split(' ')) o[x[0]] = sqOf(x.slice(1)); return o; };

(async () => {
  /* ---------- rules: the same moves, in the same words, as chess.js ---------- */
  let n = 0, differ = 0;
  while (n < 1500) {
    const pos: RookPos = { K: R(64), k: R(64), R: R(64), r: R(64), p: PAWNS[R(PAWNS.length)], t: R(2) as 0 | 1 };
    if (rnd() < 0.25) { const c = pos.p + 7 + R(3); if (c < 64) pos.r = c; }
    if (!legalPos(pos)) continue;
    n++;
    const a = rookMoves(pos).map((m) => ref.san(pos, m).replace(/[+#]/, '')).sort().join(' ');
    const b = new Chess(rookFen(pos)).moves().filter((m) => !/=[RBN]/.test(m)).map((m) => m.replace(/[+#]/, '')).sort().join(' ');
    if (a !== b) { if (!differ++) console.log(rookFen(pos), '\n ', a, '\n ', b); }
  }
  check(differ === 0, `the moves of ${n} positions match chess.js (${differ} do not)`);
  const mate = P('Ka6 kb8 Rh7 pb6 rf3', 0), h8 = rookMoves(mate).find((m) => ref.san(mate, m).startsWith('Rh8'))!;
  check(ref.san(mate, h8) === 'Rh8+' && ref.after(h8), 'a check is written as one');

  /* ---------- the tables ---------- */
  check(ref.wins(P('Kd8 kf7 Re1 pd7 ra2', 0)) && ref.wins(P('Kd8 kf7 Re1 pd7 ra2', 1)), 'Lucena wins, whoever moves');
  check(!ref.wins(P('Ke5 kd8 Ra7 pd5 rb6', 0)), 'Philidor holds');
  check(!ref.wins(P('Kb4 kd7 Re4 rd1 pb7', 0)), 'promoting into a skewer does not win');
  const skewer = rookMoves(P('Kb4 kd7 Re4 rd1 pb7', 0)).find((m) => m.pr)!;
  check(!ref.after(skewer), 'and that promotion is told apart');
  check(ref.wins(P('Ka6 kb8 Rd7 rc8 pb7', 0)), 'promoting with a capture wins');
  // a position's value is that of its best move
  n = 0; let broken = 0;
  while (n < 6000) {
    const pos: RookPos = { K: R(64), k: R(64), R: R(64), r: R(64), p: PAWNS[R(PAWNS.length)], t: R(2) as 0 | 1 };
    if (!legalPos(pos)) continue;
    n++;
    const a = rookMoves(pos), v = ref.wins(pos);
    if ((a.length ? (pos.t ? a.every(ref.after) : a.some(ref.after)) : pos.t === 1 && inCheck(pos)) !== v) broken++;
  }
  check(broken === 0, `${n} positions agree with their moves (${broken} do not)`);
  // Trayner never lets the result go, however little he looks ahead, and makes it harder than the plain reply
  const mind = tenacity(T, ref);
  let slips = 0, none = 0, moved = 0;
  for (let i = 0; i < 1200; i++) {
    const pos: RookPos = { K: R(64), k: R(64), R: R(64), r: R(64), p: PAWNS[R(PAWNS.length)], t: R(2) as 0 | 1 };
    if (!legalPos(pos) || !rookMoves(pos).length) continue;
    const m = mind.best(pos, {}, 1e9, 1 + (i % 2)), plain = ref.reply(pos, {}, rnd)!;
    moved++;
    if (!m) none++; else if (ref.after(m) !== ref.wins(pos) || ref.after(plain) !== ref.wins(pos)) slips++;
  }
  check(slips === 0 && none === 0 && moved > 500, `Trayner keeps the result in ${moved} positions (${slips} slips, ${none} without a move)`);
  const luc = P('Kd8 kf7 Re1 pd7 rc2', 1), first = mind.best(luc, {}, 1e9, 3)!, again3 = Object.fromEntries([[`${[first.N.K, first.N.k, first.N.R, first.N.r, first.N.p, first.N.t].join()}`, 2]]);
  check(mind.last.depth === 3 && mind.best(luc, again3, 1e9, 3)!.to === first.to, 'defending, he takes the third repetition');
  const press = P('Kd3 kc6 Re1 rd8 pd4', 0), m1 = mind.best(press, {}, 1e9, 2)!, k1 = [m1.N.K, m1.N.k, m1.N.R, m1.N.r, m1.N.p, m1.N.t].join(), m2 = mind.best(press, { [k1]: 2 }, 1e9, 2)!;
  check(!ref.wins(press) && (m2.from !== m1.from || m2.to !== m1.to), 'pressing, he avoids it');
  const quick = performance.now(); mind.best(press, {}, 60);
  check(performance.now() - quick < 900, 'and he answers in time');
  // he never throws the game away: no rook left to be taken, nor the last pawn, nor a mate, while there is anything else
  const ends = (N: RookPos, v: boolean, all = true) => rookMoves(N).some((m) => ((all ? m.x || m.pr : m.x === 'r' || m.x === 'R') && ref.after(m) === v) || (!m.x && !m.pr && inCheck(m.N) && !rookMoves(m.N).length));
  let gifts = 0, tried = 0, fast = 0;
  for (let i = 0; tried < 500; i++) {
    const pos: RookPos = { K: R(64), k: R(64), R: R(64), r: R(64), p: PAWNS[R(PAWNS.length)], t: R(2) as 0 | 1 };
    if (!legalPos(pos) || ref.wins(pos) !== (pos.t === 1)) continue;
    const v = ref.wins(pos), can = rookMoves(pos).filter((m) => ref.after(m) === v && !m.x && !m.pr && !ends(m.N, v));
    if (!can.length) continue;
    tried++;
    // positions already seen do not make him prefer it either
    const seen = i % 2 ? Object.fromEntries(can.slice(0, 6).map((m) => [[m.N.K, m.N.k, m.N.R, m.N.r, m.N.p, m.N.t].join(), 1 + (i % 3 ? 1 : 0)])) : {};
    const m = mind.best(pos, seen, 1e9, 2)!;
    if (m.x || m.pr || ends(m.N, v)) gifts++;
    // lost in two moves when he could hold for longer: only for a real trap
    if (v && mind.soon(m.N, 2) && mind.slip(m.N) < 0.02 && can.some((x) => !mind.soon(x.N, 3))) fast++;
  }
  check(gifts === 0, `Trayner gives nothing away in ${tried} positions (${gifts})`);
  check(fast < 6, `nor loses sooner than he has to, without a trap (${fast})`);
  // when nobody gets the rest wrong, the game can stop there
  let easy = 0, wrong = 0, seenEasy = 0;
  for (let i = 0; seenEasy < 120; i++) {
    const pos: RookPos = { K: R(64), k: R(64), R: R(64), r: R(64), p: PAWNS[R(PAWNS.length)], t: 1 };
    if (!legalPos(pos) || !ref.wins(pos)) continue;
    const m = mind.best(pos, {}, 1e9, 1);
    if (!m || m.x) continue;
    seenEasy++;
    if (isEasy(mind, pos, m)) { easy++; if (!mind.soon(m.N, 2) || mind.risk(m.N) >= 0.02) wrong++; }
  }
  check(wrong === 0 && easy > 0 && easy < seenEasy, `what is easy (${easy} of ${seenEasy})`);
  // Desafío goes on after a slip: then Trayner takes what he is given
  const given = mind.best(P('Kd6 kh8 Rd1 rd8 pd5', 0), {}, 1e9, 2)!;
  check(ref.wins(P('Kd6 kh8 Rd1 rd8 pd5', 0)) && !!given && ref.after(given), 'winning, he keeps the win');
  const free = mind.best(P('Ke4 kg7 Rh7 ra8 pa5', 1), {}, 1e9, 2)!;
  check(free.x === 'R' || free.x === 'p', 'and a piece left hanging is taken');

  /* ---------- the maps: what the sentence says is what happens, on every square ---------- */
  const F = (q: number) => q & 7, K = (q: number) => (q >> 3) + 1, inn = (...s: string[]) => (q: number) => s.includes(sqName(q));
  const RULES: Record<string, (q: number) => boolean> = {   // does Black hold?
    corto: (q) => K(q) >= 5 && F(q) <= 4,
    largo6: (q) => F(q) >= 5,
    largo7: (q) => F(q) === 7,
    una: (q) => (F(q) >= 1 && F(q) <= 3 && K(q) >= 5) || inn('f5', 'f6')(q),
    b4: (q) => (F(q) <= 2 && K(q) >= 5) || inn('e5', 'e6')(q),
    dos: (q) => F(q) >= 1 && F(q) <= 4 && K(q) >= 5,
    fila: (q) => K(q) >= 6 && F(q) <= 5,
    vancura: (q) => K(q) === 6,
    contra: (q) => !(F(q) <= 2 && K(q) >= 4),
    quinta: (q) => F(q) <= 4 && K(q) >= 3 && K(q) <= 7,
    delantea: (q) => F(q) >= 1 && F(q) <= 3 && K(q) >= 5,
    philidor: (q) => K(q) === 8 && F(q) >= 1 && F(q) <= 4,
    abajocorto: (q) => (F(q) === 3 && K(q) <= 4) || F(q) === 6,
    abajolargo: (q) => (F(q) === 3 || F(q) === 0) && K(q) <= 4,
    lucena: () => false,
    septima: inn('a6', 'b7', 'c7', 'g7', 'h7'),
    esquina: (q) => F(q) >= 1 && F(q) <= 3 && K(q) >= 6,
    ambos: (q) => (K(q) === 8 && F(q) >= 1 && F(q) <= 5 && F(q) !== 3) || inn('b6')(q),
    delado: inn('b8', 'c8', 'b6'),
    karstedt: inn('a8', 'b8', 'a6'),
  };
  let squares = 0;
  for (const m of ENDING_MAPS) {
    const t = ref.truth(mapBase(m), m.put);
    check([...Array(64)].map((_, q) => (t.has(q) ? (t.get(q) ? 'w' : 'h') : '.')).join('') === m.sq, `${m.id}: the map is the tables'`);
    const wrong = [...t].filter(([q, w]) => RULES[m.id](q) === w).map(([q]) => sqName(q));
    check(wrong.length === 0, `${m.id}: its sentence holds on every square (${wrong.join(' ')})`);
    squares += t.size;
    check(ENDING_GROUPS.some((g) => g.id === m.group) && ENDING_CASES.filter((c) => c.map === m.id).length === 3, `${m.id}: in a group, with three real games`);
  }
  check(ENDING_MAPS.length === 20 && squares > 700, `20 maps, ${squares} squares`);
  // the two Philidors from below: what their Academia advises is what keeps the result
  const keeps = (s: string, t: 0 | 1, want: string[], only = false) => {
    const p = P(s, t), w = ref.wins(p), good = rookMoves(p).filter((m) => ref.after(m) === w).map((m) => ref.san(p, m).replace('+', ''));
    return w === (t === 0) && want.some((m) => good.includes(m)) && (!only || good.length === 1);
  };
  const ranks = [1, 2, 3, 4], false_: string[] = [], say = (c: boolean, m: string) => { if (!c) false_.push(m); };
  for (const r of ranks) {
    for (const f of 'abce') say(keeps(`Kd6 kb7 Rh8 r${f}${r} pd5`, 0, ['Kd7']), `short ${f}${r}`);
    for (const f of 'bcefg') say(keeps(`Kd6 kf7 Rh8 r${f}${r} pd5`, 0, ['Kd7']), `long ${f}${r}`);
    for (const k of ['d7', 'e7']) say(keeps(`K${k} kb7 Rh8 rd${r} pd5`, 1, ['Rxd5']), `short, behind, K${k}`);
    say(keeps(`Ke6 kb7 Rh8 rd${r} pd5`, 1, ['Kc7']), 'short, behind, Ke6');
    for (const k of ['e6', 'd7', 'e7']) say(keeps(`K${k} kb7 Rh8 rg${r} pd5`, 1, ['Rg6', 'Rg7']), `short, aside, K${k}`);
    say(keeps(`Kd6 kf7 Rd8 rd${r} pd5`, 1, [`Ra${r}`], true), 'long, behind, Rd8');
    for (const f of 'bc') say(keeps(`Kd6 kf7 R${f}8 ra${r} pd5`, 1, [`Rd${r}`]), `long, aside, R${f}8`);
    for (const R of [2, 3, 4, 5, 6].filter((x) => x !== r)) for (const f of 'ad') say(keeps(`Kd6 kf7 Rh${R} r${f}${r} pd5`, 1, ['Ke8']), `long, ${f}${r}, Rh${R}`);
  }
  for (const r of [1, 2, 3, 4, 5, 7]) say(keeps(`Kd6 kb7 Rh8 rf${r} pd5`, 0, ['Ke6']), `short f${r}`);
  say(keeps('Kd6 kf7 Rh8 ra5 pd5', 0, ['Rh7']), 'long a5');
  check(!false_.length, `what the two Philidors from below advise (${false_.join(', ')})`);
  check(ENDING_GROUPS.every((g, i) => !i || g.high || g.fail <= ENDING_GROUPS[i - 1].fail) && ENDING_GROUPS.findIndex((g) => g.high) === ENDING_GROUPS.length - 1, 'the groups go from the one failed most to the one failed least, and the high level is the last');
  check([1, 2, 3].every((n) => ENDING_MAPS.some((m) => hardness(m) === n)) && ENDING_MAPS.every((m) => m.hard > 30 && m.hard <= 100), 'every map says how hard it is');

  /* ---------- the lessons and the collection ---------- */
  let foggy = 0;
  for (const m of ENDING_MAPS) {
    const { fog, wins } = lessonsOf(m), of = (w: boolean) => [...fog].filter((q) => (m.sq[q] === 'w') === w);
    check(m.les.length === 64 && [...m.les].every((c, q) => (c === '.') === (m.sq[q] === '.') && '.01'.includes(c)), `${m.id}: a mark for every square`);
    check(wins.length >= 1 && wins.length <= 2 && wins.every((w) => of(w).length > 1), `${m.id}: one to win and one to hold at most (${of(true).length}, ${of(false).length})`);
    foggy += fog.size;
    // one square of each, and nothing else, lights it
    const p: Record<string, Proof> = {};
    check(fogOf(m, undefined).size === fog.size && !isLit(m, undefined), `${m.id}: the fog covers them`);
    wins.forEach((w, i) => { check(!isLit(m, { p, n: 0 }) && !litLessons(m, { p, n: 0 })[i], `${m.id}: ${w ? 'to win' : 'to hold'}`); p[of(w)[0]] = i % 2 ? 1 : 2; });
    check(isLit(m, { p, n: 0 }) && fogOf(m, { p, n: 0 }).size === 0, `${m.id}: lit with one of each`);
    const plain = [...m.les].indexOf('0');
    if (plain >= 0) check(litMask(m, { p: { [plain]: 1 }, n: 0 }) === 0, `${m.id}: a plain square lights nothing`);
  }
  check(ENDING_GROUPS.every((g) => ENDING_MAPS.filter((m) => m.group === g.id).length >= 3), 'every chapter has three maps or more');
  check(foggy < squares * 0.3, `the fog covers ${foggy} of ${squares} squares`);

  /* ---------- the real games: the result was there, and the move played let it go ---------- */
  for (const c of ENDING_CASES) {
    const pos = casePos(c), v = ref.wins(pos), ms = rookMoves(pos), played = ms.find((m) => sqName(m.from) + sqName(m.to) === c.played);
    check(v === (c.turn === 0) && !!played && ref.after(played) !== v && ms.some((m) => ref.after(m) === v), `${c.id}: ${c.w} – ${c.b}, ${c.year}`);
    check(tablesFor(c.set.p).every((p) => T['b' + p]) && (caseGoal(c) === 8 || Number(c.set.p[1]) < caseGoal(c)), `${c.id}: tables and goal`);
  }
  check(new Set(ENDING_CASES.map((c) => c.id)).size === ENDING_CASES.length, 'every real game has its own id');

  /* ---------- progress ---------- */
  const raw = { v: 1, maps: { una: { p: { [sqOf('f5')]: 1, [sqOf('d4')]: 1, 99: 1, 3: 7 }, n: 0, best: 4 }, inventado: { p: {}, n: 1 } }, cases: { una1: 2, nada: 1 }, flash: [7, 31], otra: 'x' };
  const d = cleanEndings(raw)!;
  check(Object.keys(d.maps).join() === 'una' && Object.keys(d.maps.una.p).join() === String(sqOf('f5')) && d.maps.una.best === 4 && Object.keys(d.cases).join() === 'una1' && d.flash!.join() === '7,31' && !('otra' in d), 'only what exists is kept');
  check(cleanEndings(null) === null && cleanEndings({ v: 2 }) === null && cleanEndings({ v: 1, flash: [99, 1] })!.flash === undefined, 'anything else is refused');
  const other = cleanEndings({ v: 1, maps: { una: { p: { [sqOf('f5')]: 2, [sqOf('h2')]: 1 }, n: 0, best: 3 }, dos: { p: {}, n: 2 } }, cases: { una1: 1 }, flash: [7, 25] })!;
  const both = mergeEndings(d, other);
  check(both.maps.una.p[sqOf('f5')] === 1 && both.maps.una.p[sqOf('h2')] === 1 && both.maps.una.best === 3 && both.maps.dos.n === 2 && both.cases.una1 === 1 && both.flash!.join() === '7,25', 'two devices: the best of each');
  check(JSON.stringify(mergeEndings(both, both)) === JSON.stringify(both), 'merging again changes nothing');
  const fogged = mergeEndings(d, cleanEndings({ v: 1, maps: { una: { p: {}, n: 1, best: 4 } } })!);
  check(Object.keys(fogged.maps.una.p).length === 0 && fogged.maps.una.n === 1 && fogged.maps.una.best === 4, 'the fog put back stays back, and the best is kept');
  // the lessons stay lit when the fog comes back, on this device or on another
  const S7 = ENDING_MAPS.find((m) => m.id === 'largo7')!, l7 = lessonsOf(S7), every: Record<string, Proof> = Object.fromEntries(l7.wins.map((w) => [[...l7.fog].find((q) => (S7.sq[q] === 'w') === w)!, 1 as const]));
  const lit = cleanEndings({ v: 1, maps: { largo7: { p: every, n: 0 } } })!;
  check(isLit(S7, lit.maps.largo7) && lit.maps.largo7.r === l7.wins.reduce((r, w) => r | (w ? 1 : 2), 0), 'what is lit is written down');
  const again = mergeEndings(lit, { v: 1, maps: { largo7: { p: {}, n: 1 } }, cases: {} });
  check(Object.keys(again.maps.largo7.p).length === 0 && isLit(S7, again.maps.largo7) && fogOf(S7, again.maps.largo7).size > 0, 'the fog put back does not put a lit map out');
  // progress from before the lessons: what was lit is still lit, and a map cleared then keeps its rule and its games
  for (const m of ENDING_MAPS) {
    const z = oldZones(m.sq), all = 2 ** (Math.max(...z) + 1) - 1, old = cleanEndings({ v: 1, maps: { [m.id]: { p: {}, n: 0, best: 4, z: all } } })!.maps[m.id];
    check(isLit(m, old) && isKnown(m, old) && isLit(m, { p: {}, n: 3, r: old.r }) && old.r! > 0, `${m.id}: lit by zones, lit now`);
    const first = cleanEndings({ v: 1, maps: { [m.id]: { p: {}, n: 1, l: 15 } } }), one = cleanEndings({ v: 1, maps: { [m.id]: { p: {}, n: 0, l: 3 } } })!.maps[m.id];
    // (two maps came after those lessons: nothing to read)
    check(m.id.startsWith('abajo') ? !one : !!first && isLit(m, one) === (lessonsOf(m).wins.length < 2 || one.r === 3), `${m.id}: what the first lessons lit`);
  }
  check(!isLit(S7, cleanEndings({ v: 1, maps: { largo7: { p: {}, n: 0, best: 4 } } })!.maps.largo7) && isKnown(S7, { p: {}, n: 0, best: 4 }), 'cleared before, but not lit: its rule stays known');
  check(cleanEndings({ v: 1, maps: { largo7: { p: {}, n: 0, z: 9999, l: 99, r: 9 }, dos: { p: {}, n: 0, l: 'x' } } })!.maps.largo7 === undefined, 'lessons that do not exist are dropped');
  const t1 = cleanEndings({ v: 1, maps: {}, cases: {}, trial: { lado: 3, corte: 9, all: 6, nada: 1 } })!, t2 = cleanEndings({ v: 1, maps: {}, cases: {}, trial: { lado: 5, torre: 0 } })!;
  check(JSON.stringify(t1.trial) === '{"lado":3,"all":6}' && JSON.stringify(mergeEndings(t1, t2).trial) === '{"lado":5,"torre":0,"all":6}', 'Desafío: the best of each, and only what exists');
  const whole: EndingsDoc = { v: 1, cases: {}, maps: Object.fromEntries(ENDING_MAPS.filter((m) => m.group === 'lado').map((m) => [m.id, { p: {}, n: 0, r: 3 }])) };
  check(groupLit('lado', whole) && !groupLit('corte', whole), 'a chapter is lit with all its maps');
  const full: EndingsDoc = { ...whole, maps: Object.fromEntries(ENDING_MAPS.map((m) => [m.id, { p: {}, n: 0, r: 3 }])) };
  check(trialOpen('lado', whole) && !trialOpen('corte', whole) && !trialOpen('all', whole) && trialOpen('all', full), 'a chapter lit opens its Desafío, and all of them the final one');
  check(trialOpen('corte', { ...whole, trial: { corte: 0 } }) && trialOpen('all', { ...whole, trial: { all: 2 } }) && !trialOpen('torre', { ...whole, trial: { corte: 0 } }), 'once played it stays open, though maps be added');
  const gone = cleanEndings({ v: 1, maps: { abajo: { p: {}, n: 0, r: 3 }, caballo: { p: {}, n: 0 }, philidor: { p: {}, n: 0, r: 3 } }, cases: { abajo1: 1, philidor3: 1 } })!;
  check(Object.keys(gone.maps).join() === 'philidor' && Object.keys(gone.cases).join() === 'philidor3', 'maps and games no longer here are dropped, the rest stays');

  check(betterFlash([6, 10], [7, 60])![0] === 7 && betterFlash([7, 20], [7, 30])![1] === 20 && betterFlash(undefined, [1, 9])![0] === 1, 'Relámpago: more right answers, then less time');

  for (let i = 0; i < 40; i++) {
    const round = flashRound(['una', 'vancura'], rnd);
    if (round.length !== FLASH_SIZE || new Set(round.map((x) => x.map + x.q)).size !== FLASH_SIZE || round.some((x) => ENDING_MAPS.find((m) => m.id === x.map)!.sq[x.q] !== (x.wins ? 'w' : 'h'))) { check(false, 'a round of Relámpago'); break; }
  }
  check(flashRound(['lucena'], rnd).length === FLASH_SIZE && flashRound([], rnd).length === 0, 'a round over a single map, or none');

  /* ---------- Desafío ---------- */
  let odd = 0;
  for (let i = 0; i < 60; i++) for (const id of [...ENDING_GROUPS.map((g) => g.id), 'all']) {
    const round = trialRound(id, rnd), of = (x: string) => ENDING_MAPS.find((m) => m.id === x)!;
    const right = round.length === trialSize(id) && new Set(round.map((x) => x.map + x.q)).size === round.length && round.every((x) => of(x.map).sq[x.q] === (x.wins ? 'w' : 'h') && lessonsOf(of(x.map)).fog.has(x.q));
    const from = id === 'all' ? new Set(round.map((x) => of(x.map).group)).size === ENDING_GROUPS.length : round.every((x) => of(x.map).group === id) && new Set(round.map((x) => x.map)).size === Math.min(TRIAL_SIZE, ENDING_MAPS.filter((m) => m.group === id).length);
    // no position that is over at once, and both sides in every round
    const alive = round.every((x) => { const m = of(x.map), p = { ...mapBase(m), [m.put]: x.q }; return p.t === 1 || !rookMoves(p).some((y) => y.x === 'r' || (!y.pr && inCheck(y.N) && !rookMoves(y.N).length)); });
    if (!right || !from || !alive || !round.some((x) => x.wins) || !round.some((x) => !x.wins)) odd++;
  }
  check(odd === 0, `the rounds of Desafío (${odd} wrong)`);
  // every one can be passed: White gets the pawn home, Black holds, against Trayner and with the draws of a real game
  let stuck = 0, played = 0, longest = 0;
  for (const m of ENDING_MAPS) for (const want of ['w', 'h']) {
    const pool = [...m.sq].flatMap((c, q) => (c === want ? [q] : []));
    for (let k = 0; k < 2 && pool.length; k++) {
      let p: RookPos = { ...mapBase(m), [m.put]: pool[R(pool.length)] }, n = 0, over = false;
      const side = want === 'w' ? 0 : 1, seen: Record<string, number> = {};
      while (!over && n < 1200) {   // (he wins without looking ahead: some take long)
        const moves = rookMoves(p);
        if (!moves.length) { over = true; break; }
        // the player: a move that keeps the result, and for White one that gets closer (the pawn, a rook taken, not seen before)
        const good = moves.filter((x) => ref.after(x) === (side === 0));
        const mv = p.t === side ? good.find((x) => x.pr || x.x) ?? good.find((x) => x.pc === 'p') ?? good.sort((x, y) => (seen[JSON.stringify(x.N)] ?? 0) - (seen[JSON.stringify(y.N)] ?? 0) || rnd() - 0.5)[0] : mind.best(p, seen, 1e9, 2)!;
        if (!mv) { stuck++; break; }
        p = mv.N; n++;
        seen[JSON.stringify(p)] = (seen[JSON.stringify(p)] ?? 0) + 1;
        if (mv.pr || p.p < 0 || p.R < 0 || p.r < 0 || (side === 1 && n >= 2 * TRIAL_HOLD)) over = true;
      }
      played++; longest = Math.max(longest, n);
      if (!over) stuck++;
    }
  }
  check(stuck === 0, `Desafío can be played to the end (${stuck} of ${played} not; the longest, ${longest} half-moves)`);

  /* ---------- the account ---------- */
  const kv = memoryKV();
  const app = createApp(async () => kv, hashSecret('maestro-dev', 1 << 12), { autoApprove: true, lichess: { identify: async (code: string) => ({ id: code.toLowerCase(), username: code, token: 't' }), revoke: async () => {} } as any });
  const call = (method: string, path: string, user?: string, body?: unknown) => app({ method, path: '/api/' + path, query: new URLSearchParams(), user, body, ip: '10.0.0.1' } as any);
  const tok = (await call('POST', 'auth/lichess', undefined, { code: 'Ana', verifier: 'v'.repeat(64), redirectUri: 'http://localhost/' })).body as any;
  check((await call('GET', 'endings')).status === 401, 'without an account there is nothing');
  check(((await call('GET', 'endings', tok.token)).body as any).endings === null, 'a new account: nothing yet');
  await call('PUT', 'endings', tok.token, { endings: d });
  const r = (await call('PUT', 'endings', tok.token, { endings: other })).body as any;
  check(JSON.stringify(r.endings) === JSON.stringify(both), 'the server puts two devices together');
  check(JSON.stringify(((await call('GET', 'endings', tok.token)).body as any).endings) === JSON.stringify(both), 'and keeps it');
  check((await call('PUT', 'endings', tok.token, { endings: 'x' })).status === 400, 'a malformed body is refused');
  check(JSON.stringify(cleanEndings(emptyEndings())) === JSON.stringify(emptyEndings()), 'empty stays empty');
  await call('DELETE', 'me', tok.token);
  check((await kv.get('tr:end:ana')) === null, 'deleting the account deletes it');

  console.log(`finales: ${ok} ok, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})();
