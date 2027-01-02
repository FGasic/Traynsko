// «Analizar con Trayner»: signs, sacrifices and routes; the engines shared out; the whole review with scripted engines
// (while the game is played, when it ends, asleep, failed, kept and recalled); what goes to the back of a card, the
// server that keeps it all, the PGN with its signs and the link to Lichess.
import { Chess } from 'chess.js';
import { addFinding, cleanFinding, FINDINGS, findingId, findingsOf, type Finding, type NewFinding } from '../shared/findings';
import { cleanReview, isFault, keptMark } from '../shared/review';
import { lineFingerprint } from '../shared/atlas';
import type { Deep, PvLine } from '../src/lib/engine';
import { CLOSE, Facts, factOf, join, placeOf, type Fact, type Shelf } from '../src/lib/facts';
import { Pool, type Searcher } from '../src/lib/pool';
import { after, faultOf, gameKey, label, LIGHT, offered, positionAt, Review, routesOf, sanOf, sansOf, TRUTH, type ReviewGame, type Score } from '../src/lib/review';
import { gameToPgn, lichessAnalysis } from '../src/lib/pgnOut';
import { createApp } from '../server/core';
import { memoryKV } from '../server/kv';
import { hashSecret } from '../server/crypto';

let ok = 0, bad = 0;
const check = (cond: boolean, msg: string) => { if (cond) ok++; else { bad++; console.log('FAIL', msg); } };
const tick = (ms = 0) => new Promise<void>((r) => setTimeout(r, ms));

// a Benko up to 11...Nbd7 (the line) and three moves more
const SANS = 'd4 Nf6 c4 c5 d5 b5 cxb5 a6 bxa6 g6 Nc3 Bxa6 e4 Bxf1 Kxf1 d6 g3 Bg7 Kg2 O-O Nf3 Nbd7 a4 Qb6 Re1 Rfb8 Nb5 Ng4'.split(' ');
const GAME: ReviewGame = { sans: SANS, clocks: SANS.map((_, i) => 600_000 - i * 1000), linePlies: 22, userColor: 'b', botElo: 2250, timeControl: '600+5' };
const FENS = (() => { const c = new Chess(), out = [c.fen()]; for (const s of SANS) { c.move(s); out.push(c.fen()); } return out; })();
const uci = (m: { from: string; to: string; promotion?: string }) => m.from + m.to + (m.promotion ?? '');

/** Stockfish's own curve, near enough: a pawn up is a win half of the time. */
const wdlOf = (cp: number): [number, number, number] => { const w = (x: number) => 1 / (1 + Math.exp(5 * (1 - x / 100))); return [w(cp), 1 - w(cp) - w(-cp), w(-cp)]; };
const S = (cp: number): Score => ({ cp, wdl: wdlOf(cp) });

/* ---------- a scripted engine: every position is worth what its book says, from White's side ---------- */
const key = (fen: string) => fen.split(' ').slice(0, 4).join(' ');
interface Book {
  /** the score after a move, by the position it leads to; the best move of a position, and what the rest are worth there */
  val?: Record<string, number>; best?: Record<string, string>; rest?: Record<string, number>;
  /** whole lines, for the plan */
  lines?: Record<string, string[][]>;
}
function scripted(book: Book, log: { asked: string[]; now: number; most: number; alive: number; halted: number }, pace = 0): () => Searcher {
  const val = (fen: string) => book.val?.[key(fen)] ?? 30;
  return () => {
    log.alive++;
    let stop = false;
    return {
      async deepen(fen, o, onDepth): Promise<Deep> {
        stop = false;
        log.asked.push(`${key(fen)}|${o.depth}|${o.multipv ?? 1}|${o.moves?.join(',') ?? ''}`);
        log.most = Math.max(log.most, ++log.now);
        const c = new Chess(fen), side = c.turn() === 'w' ? 1 : -1, all = c.moves({ verbose: true }).map(uci), top = book.best?.[key(fen)] ?? all[0];
        const cp = (u: string) => { if (new Chess(after(fen, u)).isCheckmate()) return 99_900; const own = book.val?.[key(after(fen, u))]; return own !== undefined ? side * own : u === top ? side * val(fen) : book.rest?.[key(fen)] !== undefined ? side * book.rest[key(fen)] : side * val(fen) - 10; };
        const given = book.lines?.[key(fen)];
        const us = given ? given.map((l) => l[0]) : [...(o.moves ?? all)].sort((a, b) => cp(b) - cp(a));
        const at = (depth: number, done: boolean): Deep => ({ depth, nodes: depth * 1000, ms: depth, done, lines: us.slice(0, o.multipv ?? 1).map((u, k): PvLine => ({ uci: u, cp: cp(u), depth, pv: given ? given[k] : [u], wdl: wdlOf(cp(u)) })) });
        for (const d of [8, 16, LIGHT].filter((x) => x < o.depth)) { await tick(pace); if (stop) { log.now--; log.halted++; return at(d, false); } onDepth?.(at(d, false)); }
        await tick(pace);
        log.now--;
        if (stop) { log.halted++; return at(16, false); }
        return at(o.depth, true);
      },
      halt() { stop = true; }, destroy() { log.alive--; stop = true; },
    };
  };
}
const newLog = () => ({ asked: [] as string[], now: 0, most: 0, alive: 0, halted: 0 });
/** Maia's: the moves it is told about, and the rest of the percentages among the others. */
const people = (book: Record<string, Record<string, number>> = {}) => async (fens: string[]) => {
  const fen = fens[fens.length - 1], us = new Chess(fen).moves({ verbose: true }).map(uci), b = book[key(fen)] ?? {}, left = 1 - Object.values(b).reduce((a, x) => a + x, 0), n = us.filter((u) => b[u] === undefined).length;
  return us.map((u) => ({ uci: u, p: b[u] ?? left / n })).sort((x, y) => y.p - x.p);
};
const until = (job: Review, done: () => boolean) => new Promise<void>((res, rej) => { if (done()) { res(); return; } const t = setTimeout(() => rej(new Error(`too long: ${job.settled} of ${job.total}`)), 20_000); const un = job.subscribe(() => { if (done()) { clearTimeout(t); un(); res(); } }); });

(async () => {
  /* ---------- what a move did wrong ---------- */
  check(faultOf(S(30), S(10)) === null && faultOf(S(30), S(9)) === '?!', 'a fifth of a pawn: from there on, dubious');
  check(faultOf(S(30), S(-30)) === '?!' && faultOf(S(30), S(-60)) === '?', 'three fifths: from there on, bad');
  check(faultOf(S(0), S(-150)) === '??' && faultOf(S(200), S(20)) === '??' && faultOf(S(200), S(130)) === '?', 'it loses the game, or a win: losing');
  check(faultOf(S(-420), S(-900)) === null && faultOf(S(900), S(410)) === null, 'in a game that is already decided nothing is said');
  check(faultOf(S(390), S(60)) === '??' && faultOf(S(-300), S(-700)) === '?', 'but a win that is let go is, and so is giving up the last resistance');
  check(faultOf(S(-168), S(-194)) === null && faultOf(S(194), S(168)) === null && faultOf(S(200), S(150)) === '?!' && faultOf(S(379), S(171)) === '?!', 'where one side is winning, a few tenths are nothing unless they give something back');
  check(faultOf({ cp: 60, wdl: [0, 1, 0] }, { cp: 30, wdl: [0, 1, 0] }) === null, 'tenths that change nothing in a dead draw are not a fault');
  check(isFault('?!') && isFault('x') && !isFault('!') && !isFault('') && !isFault(undefined), 'which signs are faults');

  /* ---------- sacrifices ---------- */
  const gift = 'r1bq1rk1/pppn1ppp/4p3/3pP3/1b1P4/2NB1N2/PPP2PPP/R1BQK2R w KQ - 0 8';
  check(offered(gift, 'd3h7') === 2, 'a bishop for a pawn is a sacrifice');
  check(offered(gift, 'e1g1') < 2 && offered(gift, 'd3b5') < 2, 'castling or a protected bishop is not');
  check(offered('4k3/8/8/3p4/4Q3/8/8/4K3 w - - 0 1', 'e1e2') >= 8, 'a queen left to be taken is offered, whatever the move');
  check(offered('3rk3/8/8/3p4/4P3/8/8/3RK3 w - - 0 1', 'e4d5') <= 0, 'an even trade offers nothing');

  /* ---------- where the pieces go ---------- */
  const at27 = FENS[27];   // ...Ne8 and then ...Nc7, whatever they do
  const plan = [['f6e8', 'a1a2', 'e8c7', 'h2h3', 'c7b5'], ['f6e8', 'd1c2', 'e8c7', 'h2h3', 'd7e5'], ['f6e8', 'h2h3', 'e8c7', 'a4a5', 'd7e5'], ['f6e8', 'a1a3', 'd7e5', 'f3e5', 'd6e5']];
  const ways = (answers: string[][]) => routesOf(at27, answers.map((l) => [l])), names = (answers: string[][]) => ways(answers).map((x) => `${x.path.join('')} ${x.c}/${x.n}`).join();
  check(names(plan) === 'f6e8c7 3/4,d7e5 3/4' && ways(plan)[0].piece === 'n', 'a knight that goes the same way against three answers of four has a route, and the longest goes first');
  check(names(plan.slice(0, 2)) === '', 'two answers prove nothing');
  check(!names(plan).includes('b5'), 'a capture is not a route');
  const queen = [['f6e8', 'a1a2', 'b6a6'], ['f6e8', 'd1c2', 'b6a6'], ['f6e8', 'h2h3', 'b6a6'], ['f6e8', 'a4a5', 'b6a5']];
  check(names(queen) === 'b6a6 3/4', 'a single step counts too, in three of four');
  check(names([queen[0], queen[1], ['f6e8', 'h2h3', 'd7e5'], queen[3]]) === '', 'and not in half of them');
  check(names([['f6e8', 'a1a2', 'h7h5', 'd1c2', 'b6a6'], ['f6e8', 'd1c2', 'h7h5', 'a1a2', 'b6a6'], ['f6e8', 'h2h3', 'h7h5', 'a1a2', 'b6a6']]) === 'b6a6 3/3,h7h5 3/3', 'pieces before pawns');
  check(names([['f6e8', 'a1a2', 'h7h5'], ['f6e8', 'd1c2', 'h7h5'], ['f6e8', 'h2h3', 'h7h5'], ['f6e8', 'a4a5', 'b6a5']]) === '', 'a pawn move that is not in all of them says little');
  check(names(plan.map((l) => l.slice(0, 2))) === '' && names(plan.map((l) => ['f6e8', l[1], 'e8c7', 'h2h3', 'c7e8'])) === 'f6e8c7 4/4', 'the best move alone is not a route, nor is coming back to where it left the piece');
  // the last depths of each answer: what comes and goes is not a route
  const firm = (k: number) => queen.slice(0, 3).map((l) => [...Array(5)].map((_, d) => (d < k ? l : [l[0], l[1], 'd7e5'])));
  check(routesOf(at27, firm(4)).length === 1 && routesOf(at27, firm(3)).length === 0, 'it has to be there in four of the last five depths');

  /* ---------- words and positions ---------- */
  check(label(FENS[22], 'a4') === '12.a4' && label(FENS[23], 'Qb6') === '12...Qb6', 'moves with their number');
  check(sansOf(FENS[22], ['a2a4', 'd8b6', 'a1a8'], 6).length === 2 && sanOf(FENS[22], 'a1a8') === null, 'a line is followed as far as it is legal');
  check(positionAt(GAME, 22) === key(FENS[22]) && positionAt(GAME, 999) === key(FENS[28]), 'the position where the line ends');

  /* ---------- engines shared out ---------- */
  {
    const log = newLog(), pool = new Pool(scripted({}, log, 2), 2), ask = (i: number, prio: number, depth = 20) => pool.ask({ fen: FENS[i], depth, prio });
    const order: number[] = [], all = [ask(0, 50), ask(1, 40), ask(2, 30), ask(3, 20)];
    all.forEach((a, i) => a.done.then(() => order.push(i)));
    check(log.alive === 2 && log.now === 2, 'two engines, and no more');
    const first = ask(4, 0);
    await first.done;
    check(log.halted >= 1, 'what the player waits for takes an engine from what can wait');
    const quiet = log.halted;
    ask(20, 15);
    check(log.halted === quiet && log.now === 2, 'what is not urgent waits for one to be free: nothing is left halfway for it');
    await Promise.all(all.map((a) => a.done));
    check(order.length === 4 && order.indexOf(3) < order.indexOf(0) && log.most === 2, 'the rest is done in order of need, and what was stopped starts again');
    const soon = await pool.ask({ fen: FENS[0], depth: 20, prio: 0, enough: (d) => d.depth >= 8 }).done;
    check(soon!.done && soon!.depth === 8, 'what is enough ends there, and counts as done');
    const gone = ask(5, 1), stays = ask(6, 2);
    gone.cancel();
    check((await gone.done) === null && (await stays.done)!.done, 'cancelled: nothing comes back, and the next one goes on');
    pool.limit(0);
    const waiting = ask(7, 1);
    let came = false; waiting.done.then(() => { came = true; });
    await tick(20);
    check(!came && log.now === 0, 'on the rival\'s time nobody works');
    pool.limit(1);
    check((await waiting.done)!.depth === 20, 'and then it does');
    const low = ask(8, 90), high = ask(9, 80); low.prio(1);
    const who = await Promise.race([low.done.then(() => 'low'), high.done.then(() => 'high')]);
    check(who === 'low', 'what becomes urgent goes first');
    const cut = ask(10, 1);
    pool.destroy();
    check((await cut.done) === null && log.alive === 0, 'put away: everything that was waiting is told');
    const broken = new Pool(() => ({ deepen: async () => { throw new Error('no wasm'); }, halt() {}, destroy() {} }), 2);
    const both = [broken.ask({ fen: FENS[0], depth: 10, prio: 0 }), broken.ask({ fen: FENS[1], depth: 10, prio: 1 }), broken.ask({ fen: FENS[2], depth: 10, prio: 2 })].map((a) => a.done.then(() => false, (e) => e.message === 'no wasm'));
    check((await Promise.all(both)).every(Boolean) && (await broken.ask({ fen: FENS[0], depth: 10, prio: 0 }).done.then(() => false, () => true)), 'engines that do not start say so, to everything that was waiting and to what comes later');
    let made = 0;
    const half = new Pool(() => (made++ ? { deepen: async () => { throw new Error('no memory'); }, halt() {}, destroy() {} } : scripted({}, newLog())()), 3);
    check((await Promise.all([0, 1, 2, 3].map((i) => half.ask({ fen: FENS[i], depth: 10, prio: i }).done))).every((d) => d?.done) && made === 3, 'one that works does the work of those that do not');
    half.destroy();
  }

  /* ---------- a whole review: 14...Ng4 gives up two thirds of a pawn, and ...Ne8-c7 was the way ---------- */
  const ne8 = after(FENS[27], 'f6e8');
  const BOOK: Book = {
    val: { [key(FENS[28])]: 97, [key(after(FENS[27], 'b6a6'))]: 40 }, best: { [key(FENS[27])]: 'f6e8', [key(FENS[23])]: 'd8b6', [key(FENS[25])]: 'f8b8', [key(FENS[22])]: 'a2a4', [key(FENS[24])]: 'h1e1', [key(FENS[26])]: 'c3b5' },
    lines: Object.fromEntries([['a1a2', 'e8c7'], ['d1c2', 'e8c7'], ['h2h3', 'e8c7'], ['a1a3', 'd7e5']].map(([u, v]) => [key(after(ne8, u)), [[v]]])),
  };
  let log = newLog();
  const make = (book: Book, pol = people(), g: ReviewGame = GAME, engines = 2, saved?: any, pace = 0) => new Review(g, { engine: scripted(book, (log = newLog()), pace), engines, policy: pol }, saved);
  let job = make(BOOK, people({ [key(FENS[27])]: { f6g4: 0.42, f6e8: 0.11 }, [key(ne8)]: { a1a2: 0.3, d1c2: 0.3, h2h3: 0.2, a1a3: 0.1 } }));
  check(job.total === 6 && job.settled === 0 && log.alive === 0 && job.first === undefined && !job.done, 'a review waits to be told');
  check(job.plies.map((p) => `${p.san}${p.mine ? '*' : ''}`).join(' ') === 'a4 Qb6* Re1 Rfb8* Nb5 Ng4*', 'the moves after the line, and whose they are');
  check(job.ply(27)!.ms === 2000 + 5000 && job.ply(22)!.i === 22 && job.ply(3) === undefined, 'the time spent on each: from one clock to the next, with the increment');
  job.finish();
  await until(job, () => job.done);
  const signs = () => job.plies.map((p) => p.sign || '·').join(' ');
  check(signs() === '· · · · · ?', `one fault, and the rest are good: ${signs()}`);
  const ng4 = job.ply(27)!;
  check(ng4.ev === 97 && ng4.loss === 67 && ng4.best!.san === 'Ne8' && ng4.best!.ev === 30 && ng4.d === TRUTH.depth, 'its score and the best move\'s, from White\'s side, at the depth of the verdicts');
  check(log.asked.some((a) => a.startsWith(key(FENS[27])) && a.endsWith('|2|f6e8,f6g4')), 'a fault is confirmed with both moves side by side');
  check(!log.asked.some((a) => a.startsWith(key(FENS[23])) && a.includes('|2|')), 'a good move needs no second look');
  check(log.asked.filter((a) => a.startsWith(`${key(FENS[26])}|${TRUTH.depth}|1|`)).length === 1, 'each position is searched once, for the two moves it joins');
  check(job.first === ng4 && job.plan!.map((x) => x.path.join('')).join() === 'f6e8c7', 'the first fault, and the route that was there');
  check(job.odds!.join() === '0.42,0.11', 'and how many of that level would play each');
  check(['a1a2', 'd1c2', 'h2h3', 'a1a3'].every((u) => log.asked.some((a) => a.startsWith(key(after(ne8, u)) + '|'))), 'looked for against the answers people would give, each on its own');
  check(job.moments().map((m) => `${m.i}${m.why}`).join() === '27first', 'where to ask: the first fault; no move took long enough to ask about it');
  check(log.most <= 2, 'never more engines than it was given');

  /* ---------- what else they considered ---------- */
  job.consider(27, 'f6g4'); job.consider(27, 'f6e8'); job.consider(27, 'b6a6'); job.consider(27, 'b6a6'); job.consider(27, 'a1a8');
  const said = () => job.said.get(27)!;
  check(said().map((s) => s.san).join() === 'Ng4,Ne8,Qa6' && said()[0].ev === 97 && said()[0].sign === '?' && said()[1].ev === 30 && said()[1].sign === '', 'the move played and the best one are known at once; one that is illegal, or said twice, is not added');
  check(said()[2].ev === null, 'a new one waits for its score');
  await until(job, () => said()[2].ev !== null);
  check(said()[2].ev === 40 && said()[2].d === 8 && said()[2].sign === undefined, 'which comes at once, and gets better');
  await until(job, () => said()[2].sign !== undefined);
  check(said()[2].sign === '' && said()[2].d === TRUTH.depth, 'until it is as deep as the rest: ten hundredths less is good');
  job.unsay(27, 'f6e8');
  check(said().length === 2, 'and it can be taken back');

  // asked about before its turn: the game's move gets its own verdict, sooner, and nothing is searched twice
  {
    const j = make(BOOK, people({ [key(FENS[23])]: { d8b6: 0.2, d8a5: 0.5 } }), GAME, 1, undefined, 1);
    j.finish(); j.consider(27, 'f6g4');
    await until(j, () => j.said.get(27)![0].ev !== null);
    check(j.said.get(27)![0].ev === 97 && j.said.get(27)![0].sign === undefined, 'while it waits, what the search after it says so far');
    await until(j, () => j.said.get(27)![0].sign !== undefined);
    check(j.said.get(27)![0].sign === '?' && j.settled < 4 && !log.asked.some((a) => a.endsWith('|f6g4')), 'its verdict comes before the others, and it is the same one');
    await until(j, () => j.done);
    j.sleep();
    const k = make({ best: BOOK.best, rest: { [key(FENS[23])]: 140 } }, people({ [key(FENS[23])]: { d8b6: 0.2, d8a5: 0.5 } }));
    k.finish(); k.consider(23, 'd8b6');
    await until(k, () => k.done);
    check(k.ply(23)!.sign === '!' && k.said.get(23)![0].sign === '!', 'and its sign of praise, when it has one');
    k.sleep();
  }
  // one truth: what is as good as the best is worth the same, and what is clearly better is the best
  {
    const h5 = key(after(FENS[27], 'h7h5')), e5 = key(after(FENS[27], 'd7e5')), book = { best: { ...BOOK.best, [key(FENS[26])]: 'h2h3' }, val: { ...BOOK.val, [key(ne8)]: 30 } as Record<string, number> }, j = make(book);
    j.finish();
    await until(j, () => j.done);
    // the first search missed them: it thought that ...Ne8 was the best
    Object.assign(book.val, { [h5]: 22, [e5]: -30, [key(FENS[27])]: -30 });
    j.consider(27, 'h7h5');
    await until(j, () => j.said.get(27)![0].sign !== undefined);
    check(j.said.get(27)![0].ev === 30 && j.ply(27)!.best!.san === 'Ne8', 'a few hundredths better than the best: as good as it');
    j.consider(27, 'd7e5');
    await until(j, () => j.said.get(27)![1].sign !== undefined);
    check(j.ply(27)!.best!.san === 'Ne5' && j.ply(27)!.best!.ev === -30 && j.ply(27)!.loss === 127 && j.ply(27)!.sign === '?' && j.said.get(27)![1].ev === -30, `clearly better: it is the best one from now on (${j.ply(27)!.best!.san} ${j.ply(27)!.sign})`);
    await until(j, () => j.ply(26)!.sign !== '' && !!j.said.get(27)![0].sign);
    check(j.ply(26)!.loss === 60 && j.ply(26)!.sign === '?!' && j.said.get(27)![0].sign === '?!' && j.said.get(27)![0].ev === 22, `and the rest follows: the rival's move allowed it, and what else they said is not as good any more (${j.ply(26)!.loss} ${j.ply(26)!.sign}, ${j.said.get(27)![0].sign} ${j.said.get(27)![0].ev})`);
    const k = new Review(GAME, { engine: scripted(BOOK, (log = newLog())), engines: 1, policy: people(), facts: (j as any).facts });
    check(k.knows(FENS[27])!.lines[0].uci === 'd7e5', 'and the engine knows from now on');
    j.sleep();
  }
  // one position, one score: where two searches of it do not agree, what is beside a move is what the best answer to it is worth
  {
    const askew = (by: number) => { const e = scripted(BOOK, (log = newLog())); return () => { const x = e(); return { ...x, deepen: (fen, o, on) => x.deepen(fen, o, on).then((d) => (o.moves?.length === 2 ? { ...d, lines: d.lines.map((l) => ({ ...l, cp: l.cp + by })) } : d)) } as Searcher; }; };
    const j = new Review(GAME, { engine: askew(18), engines: 2, policy: people() });
    j.finish();
    await until(j, () => j.done);
    const at = (i: number) => j.ply(i)!;
    check(at(27).best!.ev === 12 && at(26).ev === 12 && at(27).ev === 79 && at(27).loss === 67 && at(25).ev === 30, `the fault and the row before it say the same (${at(26).ev} ${at(27).best!.ev} ${at(27).ev})`);
    const kept = j.save()!, back = new Review(GAME, { engine: askew(18), engines: 2, policy: people() }, cleanReview(JSON.parse(JSON.stringify(kept)), SANS.length));
    check(JSON.stringify(back.save()) === JSON.stringify(kept), 'and so it is kept, and opened');
    // one kept before this was so: they are brought together when it is opened
    const old = { ...kept, ev: kept.ev.map((x, k) => (k === 4 ? 30 : x)) }, opened = new Review(GAME, { engine: askew(18), engines: 2, policy: people() }, old);
    check(opened.ply(26)!.ev === 12 && opened.ply(27)!.loss === 67, 'even the ones from before');
    const far = new Review(GAME, { engine: askew(-90), engines: 2, policy: people() });
    far.finish();
    await until(far, () => far.done);
    check(far.ply(26)!.ev === 30 && far.ply(27)!.best!.ev === 120 && far.ply(27)!.loss === 67, 'when they are too far apart, each one says what it found');
    j.sleep(); far.sleep();
  }

  /* ---------- kept with the game, and opened again ---------- */
  const saved = job.save()!, clean = cleanReview(JSON.parse(JSON.stringify(saved)), SANS.length)!;
  check(JSON.stringify(clean) === JSON.stringify(saved) && JSON.stringify(saved).length < 330, `what is kept is small, and the server takes it as it is (${JSON.stringify(saved).length} bytes)`);
  job.sleep();
  check(log.alive === 0, 'put to sleep, it frees its engines');
  const back = make(BOOK, people(), GAME, 2, clean);
  check(back.done && log.asked.length === 0 && back.plies.map((p) => p.sign || '·').join(' ') === signs() && back.ply(27)!.best!.san === 'Ne8' && back.ply(27)!.loss === 67, 'opened from the log: everything is there, and nothing is searched again');
  check(back.odds!.join() === '0.42,0.11' && back.first!.pv![0] === 'f6g4' && back.first!.best!.pv[0] === 'f6e8' && back.first!.i === 27 && back.plan![0].path.join('') === 'f6e8c7' && back.said.get(27)!.map((s) => s.san).join() === 'Qa6', 'with its first fault, its route and what they considered');
  back.consider(27, 'f6g4');
  check(back.said.get(27)!.map((s) => s.san).join() === 'Ng4,Qa6' && back.said.get(27)![0].ev === 97, 'the move played always goes first');
  check(JSON.stringify(back.save()) === JSON.stringify(saved), 'and it would be kept the same');
  check(make(BOOK, people(), { ...GAME, linePlies: 20 }, 2, clean).done === false, 'the review of another line is not this game\'s');
  // the moments include good moves too (the longest think): there is a best one to show, and to measure others against, there as well
  check(Object.keys(saved.best).join() === '27' && back.plies.filter((p) => p.mine).map((p) => p.best!.san).join() === 'Qb6,Rfb8,Ne8', 'where the best move was the one played, none is kept, and none is missing when it is opened');
  back.consider(23, 'd8b6'); back.consider(23, 'd8a5');
  await until(back, () => back.said.get(23)![1].sign !== undefined || back.failed);
  check(!back.failed && back.said.get(23)!.map((s) => `${s.san}${s.sign}`).join() === 'Qb6,Qa5', 'and more moves can be considered there');
  check([...SANS.keys()].map((i) => keptMark(saved, i, i % 2 === 1) ?? '·').slice(20).join(' ') === '· · · ok · ok · ?', 'in the log: a tick on the good ones of the player, nothing on the rival\'s nor on the line');
  check(keptMark({ ...saved, sg: {}, best: { 23: ['d8a5', 18], 25: ['d7e5', -22] } }, 23, true) === 'ok' && keptMark({ ...saved, sg: {}, best: { 25: ['d7e5', -22] } }, 25, true) === null, 'a tick up to twenty hundredths from the best, as in the review itself');
  check(back.isOf(GAME) && !back.isOf({ ...GAME, sans: SANS.slice(0, 27) }) && !back.isOf({ ...GAME, sans: [...SANS, 'h3'] }), 'nor is one that began like it');

  /* ---------- a chance that was not taken ---------- */
  job = make({ ...BOOK, val: { [key(FENS[25])]: -95, [key(FENS[26])]: 25, [key(FENS[27])]: 25, [key(FENS[28])]: 25 }, best: { ...BOOK.best, [key(FENS[24])]: 'h2h3', [key(FENS[25])]: 'd7e5' } });
  job.finish();
  await until(job, () => job.done);
  check(job.ply(24)!.sign === '??' || job.ply(24)!.sign === '?', `the rival fails: ${job.ply(24)!.sign}`);
  check(job.ply(25)!.sign === 'x' && job.first!.i === 25, `and it is not taken: a chance missed (${job.ply(25)!.sign})`);
  job.sleep();
  job = make({ ...BOOK, val: { [key(FENS[25])]: -95, [key(FENS[26])]: 150, [key(FENS[27])]: 150, [key(FENS[28])]: 150 }, best: { ...BOOK.best, [key(FENS[24])]: 'h2h3', [key(FENS[25])]: 'd7e5' } });
  job.finish();
  await until(job, () => job.done);
  check(job.ply(25)!.sign === '??', 'one that ends up worse than before it is a fault of its own');
  job.sleep();
  job = make({ ...BOOK, val: { [key(FENS[24])]: 540, [key(FENS[25])]: 380, [key(FENS[26])]: 535, [key(FENS[27])]: 535, [key(FENS[28])]: 535 }, best: { ...BOOK.best, [key(FENS[24])]: 'h2h3', [key(FENS[25])]: 'd7e5' } });
  job.finish();
  await until(job, () => job.done);
  check(job.ply(25)!.sign === '?!', `in a game that was lost either way there was no chance to miss (${job.ply(25)!.sign})`);
  job.sleep();

  /* ---------- good moves that few would find ---------- */
  const only: Book = { best: BOOK.best, rest: { [key(FENS[23])]: 140 } };
  job = make(only, people({ [key(FENS[23])]: { d8b6: 0.2, d8a5: 0.5 } }));
  job.finish();
  await until(job, () => job.done);
  check(job.ply(23)!.sign === '!' && job.first === null && job.plan === null, 'the only good move, and not the one most would play');
  check(job.moments().length === 0, 'without faults or long thinks there is nothing to ask');
  job.sleep();
  // closed while Maia was being asked, and opened again before it answered: nothing is lost, and what nobody waits for is not asked
  {
    const crowd = people({ [key(FENS[23])]: { d8b6: 0.2, d8a5: 0.5 } }), held: (() => void)[] = [];
    let asked = 0;
    const j = make(only, (fens) => { asked++; return new Promise((r) => { held.push(() => r(crowd(fens))); }); });
    j.finish();
    await until(j, () => j.settled === j.total && held.length > 0);
    j.sleep(); j.finish();
    for (let i = 0; i < 60 && !j.done; i++) { held.splice(0).forEach((go) => go()); await tick(); }
    check(j.done && j.ply(23)!.sign === '!', `closed and opened again at once: its sign of praise is still there (${j.done} «${j.ply(23)!.sign}»)`);
    check(asked <= 5, `and Maia is asked once more at most (${asked})`);
    j.sleep();
  }
  job = make(only, people({ [key(FENS[23])]: { d8b6: 0.8 } }));
  job.finish();
  await until(job, () => job.done);
  check(job.ply(23)!.sign === '', 'the only good move, and evident: good');
  job.sleep();
  const GIFT: ReviewGame = { sans: ['Bxh7+', 'Kxh7', 'Ng5+'], clocks: [600_000, 600_000, 500_000], linePlies: 0, userColor: 'w', botElo: 2250, timeControl: '600+0', startFen: gift };
  const g1 = after(gift, 'd3h7'), g2 = after(g1, 'g8h7');
  job = make({ val: { [key(g1)]: 180, [key(g2)]: 180 }, best: { [key(gift)]: 'd3h7', [key(g1)]: 'g8h7', [key(g2)]: 'f3g5' }, rest: { [key(gift)]: 40 } }, people({ [key(gift)]: { d3h7: 0.3 } }), GIFT);
  // the position itself is worth what its best move is
  job.finish();
  await until(job, () => job.done);
  check(job.ply(0)!.sign === '!!', `a sacrifice that is the best move: brilliant (${job.ply(0)!.sign})`);
  check(job.moments().map((m) => `${m.i}${m.why}`).join() === '2think', 'their longest think is asked about, even when it went well');
  job.sleep();
  // 13...Rfb8 few would play, and the natural answer to it fails
  job = make({ ...BOOK, val: {}, rest: { [key(FENS[26])]: -80 } }, people({ [key(FENS[25])]: { f8b8: 0.1, a8b8: 0.6 }, [key(FENS[26])]: { h2h3: 0.6, c3b5: 0.1 } }));
  job.finish();
  await until(job, () => job.done);
  check(job.ply(25)!.sign === '!?', `a good move few would play, with a trap in it (${job.ply(25)!.sign})`);
  job.sleep();
  job = make({ ...only, val: Object.fromEntries(FENS.slice(22).map((f) => [key(f), 220])), rest: { [key(FENS[23])]: 380 } }, people({ [key(FENS[23])]: { d8b6: 0.2, d8a5: 0.5 } }));
  job.finish();
  await until(job, () => job.done);
  check(job.ply(23)!.sign === '', 'the only move in a game that is being lost anyway is not praised');
  job.sleep();
  const warn = console.warn; console.warn = () => {};
  job = make(BOOK, async () => { throw new Error('maia unavailable'); });
  job.finish();
  await until(job, () => job.done);
  console.warn = warn;
  check(signs() === '· · · · · ?' && !job.failed && job.odds === undefined, 'without Maia there is no praise, and everything else stands');
  job.sleep();

  /* ---------- while the game is being played ---------- */
  const upTo = (n: number): ReviewGame => ({ ...GAME, sans: SANS.slice(0, n), clocks: GAME.clocks.slice(0, n) });
  job = make(BOOK, people(), upTo(23), 2, undefined, 1);
  job.during(1);
  await until(job, () => job.settled === 1);
  check(log.most === 1 && !job.done && job.first === undefined, 'on the player\'s time, one engine; nothing is settled for good');
  check(job.sameAs(upTo(24)) && !job.sameAs({ ...upTo(24), userColor: 'w' }) && !job.sameAs(upTo(22)), 'the same game with more moves is the same game');
  job.follow(upTo(24));
  job.during(0);
  const before = log.asked.length;
  await tick(15);
  check(job.total === 2 && log.asked.length === before && log.now === 0, 'on the rival\'s, none');
  job.follow(upTo(25)); job.during(1);
  await until(job, () => job.settled === 3);
  const was = log.asked.length;
  job.follow(GAME); job.finish();
  await until(job, () => job.done);
  check(signs() === '· · · · · ?' && log.asked.slice(was).every((a) => !a.startsWith(key(FENS[23]) + '|24|1|')), 'when it ends, what was settled stays and the rest follows');
  job.sleep();

  /* ---------- asleep halfway, and a failure ---------- */
  job = make(BOOK, people(), GAME, 2, undefined, 3);
  job.finish();
  await until(job, () => job.settled >= 1);
  job.sleep();
  const stop = job.settled;
  await tick(20);
  check(job.settled === stop && log.alive === 0 && !job.failed, 'closed halfway: it stops there');
  job.finish();
  await until(job, () => job.done);
  check(signs() === '· · · · · ?', 'opened again: it carries on');
  job.sleep();
  let broken = true;
  const good = scripted(BOOK, log), error = console.error;
  job = new Review(GAME, { engines: 2, policy: people(), engine: () => (broken ? { deepen: async () => { throw new Error('no engine'); }, halt() {}, destroy() {} } : good()) });
  console.error = () => {};
  job.finish();
  await until(job, () => job.failed);
  console.error = error;
  check(job.failed && !job.done, 'no engine: it says so');
  broken = false;
  job.retry();
  await until(job, () => job.done);
  check(!job.failed && signs() === '· · · · · ?', 'and once there is one, it can be done');
  job.sleep();
  // looking at any position
  job = make(BOOK);
  const seen: number[] = [];
  await new Promise<void>((res) => { job.look(FENS[27], (f) => { seen.push(f.d); if (f.wide) { check(f.lines.length === 3 && f.lines[0].uci === 'f6e8', 'three lines of any position, the best first'); res(); } }); });
  check(seen.join() === `8,16,${LIGHT},${TRUTH.depth}`, 'as they get deeper');
  job.look(FENS[3], () => check(false, 'a look that was cancelled says nothing'))();
  await tick(5);
  // what it knows, it does not work out again
  const look = (j: Review, fen: string) => new Promise<Fact[]>((res) => { const got: Fact[] = []; j.look(fen, (f) => { got.push(f); if (f.end && f.wide) res(got); }); });
  const n0 = log.asked.length, twice = await look(job, FENS[27]);
  check(twice.length === 1 && twice[0].d === TRUTH.depth && log.asked.length === n0, 'seen again, it is there at once and no engine works');
  check(job.knows(FENS[27])!.lines.length === 3 && job.knows(FENS[27].replace(/ \d+ \d+$/, ' 40 90'))!.end && job.knows(FENS[5]) === undefined, 'a position is the same one in another game, whatever its clocks');
  job.sleep();
  {
    // in the game: what the verdicts found is the first line, and only the other two are searched
    const facts = new Facts(), j = new Review(GAME, { engine: scripted(BOOK, (log = newLog())), engines: 2, policy: people(), facts });
    j.finish();
    await until(j, () => j.done);
    const was = log.asked.length, got = await look(j, FENS[27]), asked = log.asked.slice(was);
    check(got[0].d === TRUTH.depth && got[0].end && got[0].lines.length === 1 && got[0].lines[0].uci === 'f6e8', 'a position of the game shows at once what its verdict rests on');
    check(asked.length === 1 && asked[0].includes('|24|2|') && !asked[0].includes('f6e8') && got[got.length - 1].lines.length === 3, 'and only what comes after it is searched');
    check(got.every((f) => f.lines[0].uci === 'f6e8' && f.lines[0].cp === got[0].lines[0].cp && f.lines.every((l) => l.cp <= f.lines[0].cp)), 'the best one keeps its place and its score all the while');
    // another day, the same device: a game that was left halfway takes up where it was
    j.sleep();
    const k = new Review(GAME, { engine: scripted(BOOK, (log = newLog())), engines: 2, policy: people(), facts });
    k.finish();
    await until(k, () => k.settled === k.total);
    check(!log.asked.some((a) => a.includes(`|${TRUTH.depth}|`)) && k.plies.map((p) => p.sign || '·').join(' ') === '· · · · · ?' && k.ply(27)!.ev === 97, 'reviewed again on this device, no position is searched twice, nor two moves side by side');
    k.sleep();
  }
  {
    // they look at a position before its turn: its search is the one of the game as well
    const j = new Review(GAME, { engine: scripted(BOOK, (log = newLog()), 1), engines: 1, policy: people() });
    j.finish();
    await look(j, FENS[28]);
    await until(j, () => j.done);
    check(log.asked.filter((a) => a.startsWith(key(FENS[28]))).map((a) => a.split('|')[2]).join() === '3' && j.ply(27)!.ev === 97 && j.ply(27)!.sign === '?', 'a position they stopped at is not searched again for the verdicts');
    j.sleep();
  }
  {
    // a longer look finds a better move than the verdict had: it is given again, and so is what rests on it
    const j = new Review(GAME, { engine: scripted(BOOK, (log = newLog())), engines: 2, policy: people(), facts: new Facts() });
    j.finish();
    await until(j, () => j.done);
    check(j.ply(25)!.sign === '' && j.first!.i === 27, 'first, ...Rfb8 was as good as any');
    BOOK.val![key(after(FENS[25], 'd7e5'))] = -45;
    const got = await look(j, FENS[25]);
    check(got[got.length - 1].lines[0].uci === 'd7e5' && got[got.length - 1].lines[0].cp === 45, 'then ...Ne5 turns out to be better');
    await until(j, () => j.first!.i === 25 && j.done);
    check(j.ply(25)!.best!.san === 'Ne5' && j.ply(25)!.loss === 75 && isFault(j.ply(25)!.sign) && j.first!.i === 25 && j.plan !== undefined, `its verdict follows, and the first fault is that one (${j.ply(25)!.sign} ${j.ply(25)!.loss})`);
    check(j.save()!.best[25]?.[0] === 'd7e5', 'and so it is kept');
    j.sleep();
    // the same in a game that came with its review, which only says what each position was worth
    const k = new Review(GAME, { engine: scripted(BOOK, (log = newLog())), engines: 2, policy: people(), facts: new Facts() }, saved), signs = () => k.plies.map((p) => `${p.sign} ${p.ev}`).join();
    k.finish();
    const before = signs();
    await look(k, FENS[24]);
    await tick(20);
    check(k.done && signs() === before && log.asked.length === 1, 'in a saved review, a look that says the same changes nothing');
    await look(k, FENS[25]);
    await until(k, () => k.first!.i === 25 && k.done);
    check(k.ply(25)!.best!.san === 'Ne5' && k.ply(25)!.loss === 75 && k.ply(24)!.ev === j.ply(24)!.ev && k.ply(27)!.sign === '?', 'and one that finds a better move, what rests on it');
    k.sleep();
    delete BOOK.val![key(after(FENS[25], 'd7e5'))];
  }
  {
    // on a phone: the game is looked at less deep, and what is in doubt as deep as anywhere
    const E5 = key(after(FENS[25], 'd7e5')), shy: Book = { ...BOOK, val: { ...BOOK.val, [E5]: 10 }, best: { ...BOOK.best, [key(FENS[25])]: 'd7e5' } }, facts = new Facts();
    const phone = new Review(GAME, { engine: scripted(shy, (log = newLog())), engines: 2, policy: people(), light: true, facts });
    phone.finish();
    await until(phone, () => phone.done);
    const own = (i: number) => phone.ply(i)!;
    check(phone.depth === LIGHT && own(23).d === LIGHT && own(23).light === true && own(23).sign === '', 'a good move is checked to the depth of a phone');
    check(own(27).sign === '?' && own(27).d === TRUTH.depth && !own(27).light && log.asked.some((a) => a.startsWith(key(FENS[27])) && a.includes('|24|2|')), 'a fault, to the depth of the verdicts');
    const light = phone.save()!;
    check(light.l === 1 && cleanReview(JSON.parse(JSON.stringify(light)), SANS.length)!.l === 1 && !('l' in saved), 'and the review says how it was made');
    // they stop at a position: there the engine goes all the way, and the verdicts that rest on it with it
    const n = log.asked.length, got = await look(phone, FENS[24]);
    check(got[0].d === LIGHT && got[got.length - 1].d === TRUTH.depth && log.asked.slice(n).filter((a) => a.startsWith(key(FENS[24]))).length === 1, 'where they stop to look, it goes on from there to the end');
    phone.sleep();
    const same = new Review(GAME, { engine: scripted(shy, (log = newLog())), engines: 2, policy: people(), light: true, facts: new Facts() }, light);
    same.finish();
    check(same.done && log.asked.length === 0, 'opened again on a phone, there is nothing left to do');
    same.sleep();
    const desk = new Review(GAME, { engine: scripted(shy, (log = newLog())), engines: 2, policy: people() }, light);
    check(desk.first!.i === phone.first!.i && desk.plies.every((p) => p.sign !== undefined) && desk.settled === 0 && !desk.done, 'on a computer its signs are there at once');
    desk.finish();
    await until(desk, () => desk.done);
    check(desk.plies.every((p) => p.d === TRUTH.depth && !p.light) && desk.settled === desk.total && !('l' in desk.save()!), 'while it finishes the work');
    desk.sleep();
    // a computer that is too slow finds out by itself
    const crawl = scripted(shy, (log = newLog())), old = new Review(GAME, { engine: () => { const e = crawl(); return { ...e, deepen: (fen, o, on) => e.deepen(fen, o, (d) => on?.({ ...d, nodes: 400_000, ms: 4000 })) }; }, engines: 2, policy: people() });
    old.finish();
    await until(old, () => old.done);
    check(old.slow && old.depth === LIGHT && old.ply(23)!.d === LIGHT && old.ply(27)!.d === TRUTH.depth, 'where a whole game would take too long, it goes easy by itself');
    old.sleep();
    // in a pocket, nobody works
    const away = new Review(GAME, { engine: scripted(shy, (log = newLog()), 1), engines: 2, policy: people() });
    away.finish(); away.hush(true);
    await tick(20);
    const quiet = [log.now, away.settled];
    away.hush(false);
    await until(away, () => away.done);
    check(quiet.join() === '0,0' && away.done, 'hushed, it stops, and then it goes on');
    away.sleep();
  }

  /* ---------- facts ---------- */
  {
    const line = (uci: string, cp: number, depth = 24): PvLine => ({ uci, cp, depth, pv: [uci], wdl: wdlOf(cp) });
    const fact = (lines: PvLine[], o: { end?: boolean; cut?: boolean; wide?: boolean } = {}) => factOf({ depth: lines[0].depth, lines, nodes: 0, ms: 0, done: true }, { end: o.end ?? true, cut: o.cut, wide: o.wide ?? false });
    const one = fact([line('e2e4', 30)]), says = (f: Fact) => `${f.d}${f.end ? '' : '…'}${f.wide ? '*' : ''} ${f.lines.map((l) => `${l.uci}=${l.cp}`).join(' ')}`;
    check(join(undefined, one) === one, 'the first look is what there is');
    check(says(join(fact([line('e2e4', 30, 12)], { end: false }), fact([line('d2d4', 20, 15)], { end: false }))) === '15… d2d4=20' && says(join(fact([line('d2d4', 20, 15)], { end: false }), fact([line('e2e4', 30, 12)], { end: false }))) === '15… d2d4=20', 'on the way, the deepest counts: what starts again does not go back');
    check(says(join(one, fact([line('d2d4', 28), line('c2c4', 20)], { wide: true }))) === '24* e2e4=30 d2d4=28 c2c4=20', 'the ones that come after the best go behind it');
    check(says(join(one, fact([line('d2d4', 30 + CLOSE), line('c2c4', 20)], { wide: true }))) === '24* e2e4=30 d2d4=30 c2c4=20', 'a few hundredths above it are as good as it');
    check(says(join(one, fact([line('d2d4', 31 + CLOSE), line('c2c4', 20)], { wide: true }))) === `24* d2d4=${31 + CLOSE} e2e4=30 c2c4=20`, 'clearly better: it is the best one from now on');
    check(says(join(one, fact([line('d2d4', 90, 10), line('c2c4', 20, 10)], { end: false }))) === '24 e2e4=30 d2d4=30 c2c4=20', 'halfway through, nothing goes above what is known');
    check(says(join(one, fact([line('e2e4', 45), line('d2d4', 40), line('c2c4', 2)], { wide: true }))) === '24* e2e4=30 d2d4=30 c2c4=2', 'the same move with another score: the first one stands');
    check(says(join(fact([line('e2e4', 720, 16)], { cut: true }), fact([line('e2e4', 745), line('d2d4', 700)], { wide: true }))) === '24* e2e4=745 d2d4=700', 'what ended early gives way to a whole search');
    const whole = fact([line('e2e4', 30), line('d2d4', 28), line('c2c4', 20)], { wide: true });
    check(says(join(whole, fact([line('g1f3', 70)]))) === '24* g1f3=70 e2e4=30 d2d4=28' && join(whole, fact([line('g1f3', 35)])) === whole, 'a move nobody had looked at goes first when it is clearly better, and nothing else changes what is known in full');
    const kept = new Map<string, Fact>(), shelf: Shelf = { read: async (k) => kept.get(k), write: (k, f) => { kept.set(k, f); } }, a = new Facts(shelf);
    a.add('x', fact([line('e2e4', 30, 12)], { end: false }));
    check(kept.size === 0 && a.peek('x')!.d === 12, 'what is not finished is not put away');
    a.add('x', one);
    const b = new Facts(shelf);
    check(b.peek('x') === undefined && says((await b.find('x'))!) === '24 e2e4=30' && b.peek('x') !== undefined, 'another day, it is on the shelf');
    check((await new Facts({ read: () => Promise.reject(new Error('no room')), write() {} }).find('x')) === undefined, 'a shelf that fails is an empty one');
    check(placeOf(FENS[27]) === key(FENS[27]), 'a position, without its clocks');
  }
  const mate = make({}, async (fens) => new Chess(fens[fens.length - 1]).moves({ verbose: true }).map((m) => ({ uci: uci(m), p: m.san === 'Qh4#' ? 0.9 : 0.001 })), { ...GAME, sans: ['f3', 'e5', 'g4', 'Qh4#'], clocks: [1, 1, 1, 1], linePlies: 2, userColor: 'b' });
  mate.finish();
  await until(mate, () => mate.done);
  check(mate.ply(3)!.ev === -100_000 && mate.ply(3)!.sign === '', 'a mate on the board is the end of it');
  mate.sleep();
  const lost = make({ ...BOOK, val: Object.fromEntries([...FENS.slice(22), ne8].map((f) => [key(f), 900])) });
  lost.finish();
  await until(lost, () => lost.done);
  check(lost.plies.every((x) => x.d === 16 && x.sign === '') && lost.first === null, 'a game that is already decided: no time is spent there, and nothing is said');
  lost.ply(27)!.loss = 52; lost.ply(27)!.best = { u: 'f6e8', san: 'Ne8', ev: 848, pv: [] };
  check(JSON.stringify(lost.save()!.best) === '{"27":["f6e8",848]}' && make(BOOK, people(), GAME, 2, lost.save()).ply(27)!.loss === 52, 'what it gave up there is kept: it is no fault, and no good move either');
  lost.sleep();
  const none = make(BOOK, people(), { ...GAME, linePlies: 28 });
  none.finish();
  check(none.total === 0 && none.done && none.first === null && log.alive <= 1, 'a game that never left the line: nothing to review');
  none.sleep();

  /* ---------- what the server takes ---------- */
  const SAVED = { v: 1, d: 24, from: 22, ev: [30, 30, 30, 30, 30, 97], sg: { 27: '?' }, best: { 27: ['f6e8', 30] }, said: { 27: [['f6g4', 97, '?'], ['b6a6', 40, '']] }, plan: [['n', 'f6e8c7', 3, 4]], pv: ['f6g4 a1a2', 'f6e8 h2h3 e8c7'], odds: [42, 11] };
  check(JSON.stringify(cleanReview(SAVED, 28)) === JSON.stringify(SAVED), 'a review, as the app sends it');
  const wrongReview: [string, unknown][] = [['nothing', null], ['a depth', { ...SAVED, d: 3 }], ['where it starts', { ...SAVED, from: 28 }], ['too few scores', { ...SAVED, ev: [1, 2] }], ['a score', { ...SAVED, ev: [30, 30, 30, 30, 30, 'x'] }], ['a huge score', { ...SAVED, ev: [30, 30, 30, 30, 30, 1e9] }]];
  for (const [name, x] of wrongReview) check(cleanReview(x, 28) === null, 'refused: ' + name);
  const loose = cleanReview({ ...SAVED, sg: { 27: '?', 3: '?', 99: '!', 25: 'hola', x: '?' }, best: { 27: ['f6e8', 30], 25: ['zz', 3], 26: 3 }, said: { 27: [['f6g4', 97, '<b>'], ['no', 1, '']], 3: [] }, plan: [['n', 'f6e8c7', 3, 4], ['z', 'f6', 1, 1]], pv: ['f6g4', '<b>'], odds: [42, 'x'], extra: 'x' }, 28)!;
  check(JSON.stringify(loose.sg) === '{"27":"?"}' && Object.keys(loose.best).join() === '27' && JSON.stringify(loose.said) === '{"27":[["f6g4",97,""]]}' && loose.plan!.length === 1 && !('pv' in loose) && !('odds' in loose) && !('extra' in loose), 'what does not fit is left out');

  /* ---------- the back of the card ---------- */
  const card = lineFingerprint('b', { uci: 'd2d4 g8f6 c2c4 c7c5' });
  const F: NewFinding = { kind: 'fault', card, base: FENS[27], u: 'f6g4', san: 'Ng4', sign: '?', right: 'f6e8', rsan: 'Ne8', ev: [97, 30], d: 24, way: ['f6e8c7'], v: 0.67, elo: 2250 };
  const T: NewFinding = { kind: 'trap', card, base: FENS[26], at: 'h2h3', u: 'f6g4', san: 'Ng4', right: 'f6e8', l: 31.66, by: [], v: 3, elo: 2250 };   // from the first version: still shown
  const c1 = cleanFinding(F)!;
  check(c1.sign === '?' && c1.rsan === 'Ne8' && c1.ev!.join() === '97,30' && c1.d === 24 && c1.way!.join() === 'f6e8c7' && c1.v === 0.7, 'a first fault, as the app sends it');
  check(cleanFinding(T)!.l === 31.7 && cleanFinding(T)!.right === 'f6e8', 'what the first version kept is still understood');
  const wrong: [string, unknown][] = [['nothing', null], ['kind', { ...F, kind: 'plan' }], ['card', { ...F, card: '<b>' }], ['base', { ...F, base: 'hola' }], ['u', { ...F, u: 'e9e4' }], ['san', { ...F, san: 'Ne8<script>' }], ['rsan', { ...F, rsan: '<b>' }], ['right', { ...F, right: undefined }], ['sign', { ...F, sign: '!' }], ['ev', { ...F, ev: [97] }], ['ev', { ...F, ev: [97, 1e9] }], ['d', { ...F, d: 2 }], ['v', { ...F, v: 'x' }], ['elo', { ...F, elo: 1 }]];
  for (const [name, x] of wrong) check(cleanFinding(x) === null, 'refused: ' + name);
  check(cleanFinding({ ...F, way: ['f6', 'f6e8c7', 'hola'], extra: 'x' })!.way!.join() === 'f6e8c7' && !('extra' in cleanFinding({ ...F, extra: 'x' })!), 'a route that is not one is left out');
  check(findingId(F) === findingId({ ...F, base: F.base.replace(/ \d+ \d+$/, ' 9 40'), elo: 1900, v: 9 } as NewFinding) && findingId(F) !== findingId(T), 'the same position and move: the same finding, whatever the clock of moves');
  const one = addFinding(null, F, '2027-01-01'), two = addFinding(one, { ...F, v: 4 }, '2027-02-01');
  check(one.n === 1 && two.n === 2 && two.first === '2027-01-01' && two.last === '2027-02-01' && two.v === 4 && two.id === one.id, 'found again: it counts, and the newest analysis stays');
  const fresh = addFinding(null, { ...F, game: gameKey(GAME) }, '2027-01-01'), reopened = addFinding(fresh, { ...F, v: 4, game: gameKey({ ...GAME, clocks: GAME.clocks.map((c) => c + 0.3) }) }, '2027-02-01'), another = addFinding(reopened, { ...F, game: gameKey({ ...GAME, clocks: GAME.clocks.map((c) => c - 3000) }) }, '2027-03-01');
  check(reopened.n === 1 && reopened.v === 4 && reopened.last === '2027-01-01' && another.n === 2 && another.last === '2027-03-01' && another.games!.length === 2 && !('game' in another), 'the same game opened again does not count twice; another one does, even with the same moves');
  check([...Array(20).keys()].reduce<Finding | null>((f, i) => addFinding(f, { ...F, game: `partida${i}` }, '2027-01-01'), null)!.games!.length === FINDINGS.games && !('game' in cleanFinding({ ...F, game: '<b>' })!), 'and only the last games are kept');
  const list: Finding[] = [{ ...one, id: 'a', v: 1 }, { ...one, id: 'b', v: 5 }, { ...one, id: 'c', n: 3, v: 0 }, { ...one, id: 'd', card: 'otra' }];
  check(findingsOf(list, card).map((x) => x.id).join('') === 'cba' && findingsOf(null, card).length === 0, 'a card shows first what comes back most, then what is worth most');

  /* ---------- the server ---------- */
  const kv = memoryKV(), app = createApp(async () => kv, hashSecret('m', 1 << 12), { autoApprove: true, lichess: { identify: async (code: string) => ({ id: code.toLowerCase(), username: code, token: 't', expiresAt: null }), revoke: async () => {}, explore: async () => { throw new Error('x'); }, user: async () => null } as any });
  let ip = 1;
  const call = (method: string, path: string, body: any = {}, auth?: string, user?: string) => app({ method, path, query: new URLSearchParams(), auth: auth ? 'Bearer ' + auth : undefined, user, body, ip: `10.0.0.${ip++ % 250}` }) as Promise<{ status: number; body: any }>;
  const master = (await call('POST', '/api/admin/login', { password: 'm' })).body.token;
  const world = (await call('POST', '/api/admin/worlds', { name: 'Benko', password: 'benko-pm', emblem: 'pawn', hue: 200, subtitle: '', listed: true }, master)).body.world;
  const user = async (name: string) => { const u = (await call('POST', '/api/auth/lichess', { code: name, verifier: 'v'.repeat(64), redirectUri: 'http://localhost/' })).body.token; return [(await call('POST', '/api/enter', { password: 'benko-pm' }, undefined, u)).body.entries[0].token, u] as [string, string]; };
  const [t1, u1] = await user('Ana'), [t2, u2] = await user('Beto');
  let res = await call('GET', '/api/findings', {}, t1, u1);
  check(res.status === 200 && res.body.findings.length === 0, 'server: no findings at first');
  res = await call('POST', '/api/findings', { finding: { ...F, id: 'mine', n: 99 } }, t1, u1);
  check(res.status === 200 && res.body.finding.id === findingId(F) && res.body.finding.n === 1 && res.body.finding.rsan === 'Ne8', 'server: kept with its own id and count');
  res = await call('POST', '/api/findings', { finding: F }, t1, u1);
  check(res.body.finding.n === 2 && (await call('GET', '/api/findings', {}, t1, u1)).body.findings.length === 1, 'server: found again, counted');
  for (let i = 0; i < 2; i++) res = await call('POST', '/api/findings', { finding: { ...F, game: gameKey(GAME) } }, t2, u2);
  check(res.body.finding.n === 1 && res.body.finding.games.join() === gameKey(GAME), 'server: twice from the same game, counted once');
  await call('DELETE', '/api/findings/' + findingId(F), {}, t2, u2);
  check((await call('GET', '/api/findings', {}, t2, u2)).body.findings.length === 0, 'server: each account has its own');
  check((await call('GET', '/api/findings', {}, t1)).status === 401 && (await call('POST', '/api/findings', { finding: { kind: 'x' } }, t1, u1)).status === 400, 'server: an account is needed; nonsense is refused');
  await call('POST', '/api/findings', { finding: T }, t1, u1);
  const other = (i: number, c = card) => ({ ...T, card: c, u: 'h8' + 'abcdefgh'[i % 8] + (1 + Math.floor(i / 8)) });
  for (let i = 0; i < FINDINGS.perCard - 2; i++) res = await call('POST', '/api/findings', { finding: other(i) }, t1, u1);
  const n = (await call('GET', '/api/findings', {}, t1, u1)).body.findings.length;
  check(res.status === 200 && n === FINDINGS.perCard, 'server: a card has room for so many');
  res = await call('POST', '/api/findings', { finding: other(40) }, t1, u1);
  check(res.status === 409 && res.body.error === 'full' && (await call('POST', '/api/findings', { finding: other(40, '0otracarta000000') }, t1, u1)).status === 200, 'server: and no more, but another card has its own room');
  await call('DELETE', '/api/findings/' + findingId(other(40, '0otracarta000000') as NewFinding), {}, t1, u1);
  check((await call('POST', '/api/findings', { finding: F }, t1, u1)).body.finding.n === 3, 'server: what it has is still counted');
  await call('DELETE', '/api/findings/' + findingId(F), {}, t1, u1);
  check((await call('GET', '/api/findings', {}, t1, u1)).body.findings.length === n - 1, 'server: deleted');

  const played = { repId: 'r1', repName: 'Negras', lineId: 'l1', lineEvent: 'Benko', lineWhite: 'Benko', lineBlack: '?', userColor: 'b', botId: 'trayner', botName: 'Trayner', botElo: 2250, result: '1-0', termination: 'Abandono', timeControl: '600+5', sans: SANS, clocks: GAME.clocks, linePlies: 22, lineErrors: 0 };
  const gid = (await call('POST', '/api/games', { player: 'Ana', game: played }, t1, u1)).body.game.id, put = (b: unknown, t: string, u?: string, id = gid) => call('PUT', `/api/games/${id}/review`, { review: b }, t, u);
  check((await put(SAVED, t1, u1)).status === 200 && JSON.stringify((await call('GET', '/api/games/' + gid, {}, t1, u1)).body.game.review) === JSON.stringify(SAVED), 'server: a review stays with its game');
  res = await call('GET', '/api/games', {}, t1, u1);
  check(res.body.games.length === 1 && !('review' in res.body.games[0]) && !('sans' in res.body.games[0]), 'server: and does not weigh in the list');
  check((await put(SAVED, t2, u2)).status === 403 && (await put(SAVED, t1)).status === 401, 'server: nobody else can write it');
  check((await put({ ...SAVED, ev: [1] }, t1, u1)).status === 400 && (await put(SAVED, t1, u1, 'nohay')).status === 404, 'server: nonsense and games that are gone are refused');
  const sneaky = (await call('POST', '/api/games', { player: 'Ana', game: { ...played, review: SAVED } }, t1, u1)).body.game.id;
  check(!('review' in (await call('GET', '/api/games/' + sneaky, {}, t1, u1)).body.game), 'server: a game does not bring one of its own');
  await call('POST', '/api/findings', { finding: F }, t2, u2);
  await call('DELETE', '/api/me', {}, undefined, u1);
  check(Object.keys(await kv.hgetall(`tr:fnd:${world.id}:ana`)).length === 0 && Object.keys(await kv.hgetall(`tr:fnd:${world.id}:beto`)).length === 1, 'server: gone with the account, and only with it');

  /* ---------- the PGN, with its signs ---------- */
  const rec: any = { ...played, id: 'x', worldId: 'w', worldName: 'Mundo', playerName: 'Ana', date: '2027-01-01T12:00:00Z' };
  const plain = gameToPgn(rec).replace(/\s+/g, ' '), full = gameToPgn({ ...rec, review: { ...SAVED, ev: [30, -25, 30, 99_700, -99_900, 97] } }).replace(/\s+/g, ' ');
  check(!/%eval|\$\d/.test(plain) && plain.includes('14. Nb5 {[%clk'), 'PGN: as always when it was not reviewed');
  check(/Ng4 \$2 \{\[%eval 0\.97\] \[%clk [\d:]+\]\} \(14\.\.\. Ne8 \$1 \{\[%eval 0\.30\]\}\)/.test(full), 'PGN: the sign, the score and the best move beside it');
  check(full.includes('[%eval -0.25]') && full.includes('[%eval #3]') && full.includes('[%eval #-1]') && !/a6 \{\[%eval/.test(full), 'PGN: scores as Lichess reads them, mates too, and none in the line');
  const again = new Chess(); let reads = true; try { again.loadPgn(gameToPgn({ ...rec, review: SAVED })); } catch { reads = false; }
  check(reads && again.history().length === SANS.length, 'PGN: any program can read it');

  /* ---------- Lichess ---------- */
  const url = lichessAnalysis(GAME, 22);
  check(url.startsWith('https://lichess.org/analysis/pgn/1._d4_Nf6_2._c4_c5_') && url.endsWith('_14._Nb5_Ng4?color=black#22'), 'Lichess: the moves, the player\'s side, where the line ends');
  check(lichessAnalysis({ sans: ['Qh5+', 'Kf8'], userColor: 'w' }, 9).includes('1._Qh5%2B_Kf8?color=white#2'), 'Lichess: checks are escaped, and the move is one of the game');
  const mid = lichessAnalysis({ sans: ['Nf6', 'c4'], startFen: after(new Chess().fen(), 'd2d4'), userColor: 'b' }, 1);
  check(mid.includes('1..._Nf6_2._c4') && mid.includes('FEN') && mid.endsWith('#2'), 'Lichess: a game that does not start at move 1');

  console.log(`review: ${ok} ok, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})();
