// Finales: the referee against chess.js and known theory, each map's sentence square by square, the real games, the
// progress (cleaning, merging, fog, Relámpago) and the account on the server.
import { readFileSync, readdirSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { Chess } from 'chess.js';
import {
  inCheck, legalPos, referee, rookFen, rookMoves, sqName, sqOf, unpackShared, unpackSquare, type RookPos, type RookTables,
} from '../shared/rookEnding';
import { ENDING_CASES, ENDING_GROUPS, ENDING_MAPS, caseGoal, casePos, mapBase, tablesFor } from '../shared/endingsData';
import { betterFlash, cleanEndings, cleared, emptyEndings, flashRound, mapSize, mergeEndings, onFrontier, FLASH_SIZE } from '../shared/endings';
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
  // Trayner never lets the result go
  let slips = 0;
  for (let i = 0; i < 400; i++) {
    const pos: RookPos = { K: R(64), k: R(64), R: R(64), r: R(64), p: PAWNS[R(PAWNS.length)], t: R(2) as 0 | 1 };
    if (!legalPos(pos) || !rookMoves(pos).length) continue;
    for (const calm of [false, true]) { const m = ref.reply(pos, {}, calm, rnd)!; if (ref.after(m) !== ref.wins(pos)) slips++; }
  }
  check(slips === 0, 'Trayner keeps the result at every level');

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
    caballo: (q) => K(q) === 8 || F(q) === 0,
    alfil: (q) => F(q) === 1 && K(q) < 6,
    lucena: () => false,
    septima: inn('a6', 'b7', 'c7', 'g7', 'h7'),
    esquina: (q) => F(q) >= 1 && F(q) <= 3 && K(q) >= 6,
  };
  let squares = 0;
  for (const m of ENDING_MAPS) {
    const t = ref.truth(mapBase(m), m.put);
    check([...Array(64)].map((_, q) => (t.has(q) ? (t.get(q) ? 'w' : 'h') : '.')).join('') === m.sq, `${m.id}: the map is the tables'`);
    const wrong = [...t].filter(([q, w]) => RULES[m.id](q) === w).map(([q]) => sqName(q));
    check(wrong.length === 0, `${m.id}: its sentence holds on every square (${wrong.join(' ')})`);
    squares += t.size;
    // the fewest squares that clear it
    const S = [...t.keys()], cov = S.map((q) => { const c = cleared(m, { [q]: 1 }); return S.reduce((z, x, i) => (c.has(x) ? z | (1n << BigInt(i)) : z), 0n); });
    const full = (1n << BigInt(S.length)) - 1n;
    const can = (i: number, z: bigint, left: number): boolean => { if (z === full) return true; for (let j = i; left && j < cov.length; j++) if ((z | cov[j]) !== z && can(j + 1, z | cov[j], left - 1)) return true; return false; };
    let par = 1; while (!can(0, 0n, par)) par++;
    check(par === m.par, `${m.id}: par ${m.par} (${par})`);
    check(ENDING_GROUPS.some((g) => g.id === m.group) && ENDING_CASES.filter((c) => c.map === m.id).length === 3, `${m.id}: in a group, with three real games`);
  }
  check(ENDING_MAPS.length === 17 && squares === ENDING_MAPS.reduce((s, m) => s + mapSize(m.sq), 0) && squares > 700, `17 maps, ${squares} squares`);
  check(ENDING_GROUPS.every((g, i) => !i || g.fail <= ENDING_GROUPS[i - 1].fail), 'the groups go from the one failed most to the one failed least');

  /* ---------- the real games: the result was there, and the move played let it go ---------- */
  for (const c of ENDING_CASES) {
    const pos = casePos(c), v = ref.wins(pos), ms = rookMoves(pos), played = ms.find((m) => sqName(m.from) + sqName(m.to) === c.played);
    check(v === (c.turn === 0) && !!played && ref.after(played) !== v && ms.some((m) => ref.after(m) === v), `${c.id}: ${c.w} – ${c.b}, ${c.year}`);
    check(tablesFor(c.set.p).every((p) => T['b' + p]) && (caseGoal(c) === 8 || Number(c.set.p[1]) < caseGoal(c)), `${c.id}: tables and goal`);
  }
  check(new Set(ENDING_CASES.map((c) => c.id)).size === ENDING_CASES.length, 'every real game has its own id');

  /* ---------- progress ---------- */
  const una = ENDING_MAPS.find((m) => m.id === 'una')!;
  check(onFrontier(una.sq, sqOf('f5')) && !onFrontier(una.sq, sqOf('h2')), 'the frontier: where the result changes nearby');
  check(cleared(una, { [sqOf('f5')]: 1 }).size > cleared(una, { [sqOf('h2')]: 1 }).size, 'a frontier square clears more');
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
  check(betterFlash([6, 10], [7, 60])![0] === 7 && betterFlash([7, 20], [7, 30])![1] === 20 && betterFlash(undefined, [1, 9])![0] === 1, 'Relámpago: more right answers, then less time');

  for (let i = 0; i < 40; i++) {
    const round = flashRound(['una', 'vancura'], rnd);
    if (round.length !== FLASH_SIZE || new Set(round.map((x) => x.map + x.q)).size !== FLASH_SIZE || round.some((x) => ENDING_MAPS.find((m) => m.id === x.map)!.sq[x.q] !== (x.wins ? 'w' : 'h'))) { check(false, 'a round of Relámpago'); break; }
  }
  check(flashRound(['lucena'], rnd).length === FLASH_SIZE && flashRound([], rnd).length === 0, 'a round over a single map, or none');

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
