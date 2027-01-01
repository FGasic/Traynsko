// «Analizar con Trayner»: what the post mortem reads in a table, which pieces can go back, the whole job with scripted
// engines, what goes to the back of a card, the server that keeps it, and the link to Lichess.
import { Chess } from 'chess.js';
import { addFinding, cleanFinding, FINDINGS, findingId, findingsOf, type Finding, type NewFinding } from '../shared/findings';
import {
  after, attacksOf, bestOf, changesOf, decisionsOf, emptyHanded, inOrder, label, positionAt, PostMortem, putBack, readings, sanOf, sansOf, trails, usualHits, verdict, win,
  type Cell, type PmGame, type Row, type Searcher,
} from '../src/lib/postmortem';
import { lichessAnalysis } from '../src/lib/pgnOut';
import { lineFingerprint } from '../shared/atlas';
import { createApp } from '../server/core';
import { memoryKV } from '../server/kv';
import { hashSecret } from '../server/crypto';

let ok = 0, bad = 0;
const check = (cond: boolean, msg: string) => { if (cond) ok++; else { bad++; console.log('FAIL', msg); } };
const near = (a: number, b: number, eps = 0.05) => Math.abs(a - b) <= eps;

// a Benko up to 11...Nbd7 (the line) and three moves more
const SANS = 'd4 Nf6 c4 c5 d5 b5 cxb5 a6 bxa6 g6 Nc3 Bxa6 e4 Bxf1 Kxf1 d6 g3 Bg7 Kg2 O-O Nf3 Nbd7 a4 Qb6 Re1 Rfb8 Nb5 Ng4'.split(' ');
const GAME: PmGame = { sans: SANS, clocks: SANS.map((_, i) => 600_000 - i * 1000), linePlies: 22, userColor: 'b', botElo: 2250, timeControl: '600+5' };

(async () => {
  /* ---------- verdicts ---------- */
  check(win(0) === 50 && win(300) > 74 && win(300) < 76 && near(win(100) + win(-100), 100), 'winning chances: even at 0, symmetric');
  check(win(100_000) === win(1500) && win(-100_000) > 0, 'a mate counts as a won position, no more');
  check(verdict(2.99) === 'ok' && verdict(3) === 'half' && verdict(9.99) === 'half' && verdict(10) === 'no', 'verdicts at their edges');
  check(inOrder(['no', 'ok', 'half', 'ok']).join() === 'ok,ok,half,no', 'verdicts in order');

  /* ---------- the decisions of a game ---------- */
  const ds = decisionsOf(GAME);
  check(ds.length === 3 && ds.map((d) => `${d.reply} ${d.mine}`).join() === 'a2a4 d8b6,h1e1 f8b8,c3b5 f6g4', 'the three decisions after the line');
  check(ds[0].hist.length === 8 && ds[0].hist[7] === ds[0].prev && ds[0].played.length === 22 && ds[2].played.length === 26, 'their history: the last eight positions, and every move before');
  check(ds[2].ms === 2000 + 5000, 'the time spent: from one clock to the next, with the increment');
  check(decisionsOf({ ...GAME, linePlies: 28 }).length === 0 && decisionsOf({ ...GAME, linePlies: 27 }).length === 0, 'the line to the end: nothing to decide; an answer that belongs to the line does not count');
  check(decisionsOf(GAME, 2).length === 2, 'no more than asked');
  const odd = decisionsOf({ ...GAME, sans: [...SANS.slice(0, 24), 'Zz9'], clocks: SANS.map(() => 0) });
  check(odd.length === 1 && odd[0].ms !== null, 'a game that stops making sense: up to there');
  check(positionAt(GAME, 22) === ds[0].prev.split(' ').slice(0, 4).join(' ') && positionAt(GAME, 999) !== positionAt(GAME, 22), 'the position where the line ends');
  check(label(ds[0].prev, 'a4') === '12.a4' && label(after(ds[0].prev, 'a2a4'), 'Qb6') === '12...Qb6', 'moves with their number');
  check(sansOf(ds[0].prev, ['a2a4', 'd8b6', 'a1a8'], 6).length === 2 && sanOf(ds[0].prev, 'a1a8') === null, 'a line is followed as far as it is legal');

  /* ---------- a table, and what it teaches ---------- */
  const cell = (u: string, l: number): [string, Cell] => [u, { u, cp: 0, l, pv: [u] }];
  const row = (p: number, ev: Record<string, number>, pol: Record<string, number>, top = 0, fen = ds[2].prev): Row => ({ u: 'a1a2', san: 'x', p, fen, top, pol: Object.entries(pol).map(([uci, q]) => ({ uci, p: q })), ev: new Map(Object.entries(ev).map(([u, l]) => cell(u, l))) });
  const five = [0.3, 0.2, 0.2, 0.1, 0.1].map((p, i) => row(p, { m: i === 3 ? 12 : 0, n: 12, k: 0.3 }, { n: 0.5, m: 0.2, k: 0.01 }));
  let r = readings(five);
  check(r[0].kind === 'typical' && r[0].u === 'm' && r[0].v > 5, 'a typical move: against all the answers but one');
  check(r.some((x) => x.kind === 'trap' && x.u === 'n'), 'and the natural move that fails is a trap');
  check(!readings(five).some((x) => x.kind === 'typical' && x.u === 'k'), 'a move no one would think of is not typical');
  check(!readings(five.slice(0, 3)).some((x) => x.kind === 'typical'), 'three answers are not enough to call anything typical');
  const edge = [0.3, 0.2, 0.2, 0.1, 0.1].map((p, i) => row(p, { m: i === 3 ? 12 : i === 1 ? 3.6 : 0, n: 12 }, { n: 0.5, m: 0.2 }));
  check(readings(edge)[0].kind === 'trap' && readings(edge, undefined, 1)[0].kind === 'typical', 'a verdict on the edge: only with some slack');
  r = readings([row(0.5, { a: 0, b: 1 }, { a: 0.6, b: 0.3 }, 0), row(0.3, { s: 0, t: 11 }, { t: 0.7, s: 0.2 }, 200)]);
  check(r.some((x) => x.kind === 'chance' && x.at === 1 && x.u === 's' && near(x.l, win(200) - 50)), 'a chance: a natural answer that gives something away, and the move that takes it');
  check(!readings([row(0.5, { a: 0 }, { a: 1 }, 0), row(0.3, { s: 0, t: 30 }, { s: 0.9, t: 0.1 }, 400)]).some((x) => x.kind === 'chance'), 'a chance almost everyone sees teaches nothing');
  const rare = [row(0.1, { z: 30, a: 0 }, { a: 0.9, z: 0.01 }), row(0.8, { a: 0 }, { a: 0.9 })];
  check(readings(rare).length === 0 && readings(rare, { at: 0, u: 'z' })[0]?.u === 'z' && readings(rare, { at: 0, u: 'z' })[0].v > 2, 'the player\'s own mistake counts, even one that few would make');
  check(bestOf(row(1, { a: 0, b: 0.4, c: 5 }, { b: 0.5, a: 0.1 })).u === 'b' && bestOf(row(1, { a: 0, b: 0.9 }, { b: 0.5, a: 0.1 })).u === 'a', 'among equally good moves, the most natural');
  check(near(usualHits([row(1, { a: 0, b: 12 }, { a: 0.5, b: 0.5 }), row(1, { a: 0 }, { a: 0.5 })]), 1.5), 'how many people get right on average');
  const takes = [after(ds[2].prev, 'e4e5'), after(ds[2].prev, 'e4e5'), ds[2].prev].map((fen) => ({ ...row(1, { d6e5: 0 }, {}), fen: fen === ds[2].prev ? after(fen, 'h2h3') : fen }));
  check([...emptyHanded(takes, 'd6e5')].length === 0 && emptyHanded(takes, 'f6e4').size === 0, 'a capture that is illegal where there is nothing to take is not «empty-handed», it is not there');

  /* ---------- a piece goes back ---------- */
  const START = new Chess().fen(), moves = (() => { const c = new Chess(); return SANS.slice(0, 26).map((s) => { const m = c.move(s); return m.from + m.to; }); })();
  const ts = trails(START, moves), at = (s: string) => ts.find((t) => t.path[t.path.length - 1] === s);
  check(at('c3')!.path.join() === 'b1,c3' && at('g2')!.path.join() === 'e1,f1,g2' && at('e1')!.path.join() === 'h1,e1', 'where each piece has been');
  check(at('b8')!.castled && at('b8')!.path.join() === 'h8,f8,b8' && at('a8')!.path.length === 1, 'the rook that castled');
  check(!ts.some((t) => t.path[t.path.length - 1] === 'b5') && ts.filter((t) => t.type === 'p').length === 13, 'captured pieces are gone');
  const ch = changesOf(START, moves), has = (now: string, was: string) => ch.some((x) => x.now === now && x.was === was);
  check(has('c3', 'b1') && has('d5', 'd4') && has('d5', 'd2') && has('b8', 'f8') && !has('b8', 'h8'), 'each piece goes back one square and to its first one; a castled rook, only what it moved after');
  check(!ch.some((x) => x.now === 'g2') && !ch.some((x) => x.piece === 'k'), 'never a king');
  check(ch.every((x) => { const c = new Chess(x.fen); return c.get(x.was)?.type === x.piece && !c.get(x.now) && c.turn() === 'w'; }), 'the position is the same but for that piece');
  check(putBack('4k3/8/8/8/8/8/4R3/4K3 b - - 0 1', 'e2', 'd2') !== null && putBack('3k4/8/8/8/8/8/4R3/r3K3 w - - 0 1', 'e2', 'd1') === null && putBack('3k4/8/8/8/8/8/4R3/r3K3 w - - 0 1', 'e2', 'f2') !== null, 'a piece goes back where it does not give check, even with the king in check');
  check(putBack('4k3/8/8/8/8/8/3R4/4K3 w - - 0 1', 'd2', 'e2') === null, 'not where it would already be giving check out of turn');
  check(putBack('r3k2r/8/8/8/8/8/8/R3K1NR w KQkq - 0 1', 'g1', 'f3')!.split(' ')[2] === 'KQkq' && putBack('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', 'h1', 'h4')!.split(' ')[2] === 'Qkq', 'castling stays for whoever still has the king and the rook at home');
  check(attacksOf(ds[2].prev, 'c3').has('b5') && !attacksOf(ds[2].prev, 'c3').has('c4'), 'what a piece looks at');

  /* ---------- the whole job, with scripted engines: ...Ne8 is typical while there is a knight to dispute b5 to ---------- */
  const cpOf = (fen: string, u: string): number => {
    const c = new Chess(fen), knight = [c.get('c3'), c.get('b5')].some((p) => p?.type === 'n' && p.color === 'w');
    if (c.turn() === 'w' || c.get('b8')?.type !== 'r' || c.get('b6')?.type !== 'q') return 0;   // before that moment, everything is fine
    if (c.get('e5')) return u === 'd6e5' ? 0 : u === 'f6e8' ? -60 : -200;
    if (u === 'f6e8') return knight ? 0 : -150;
    return !knight && u === 'b6a6' ? 0 : u === 'f6g4' ? -90 : -130;
  };
  const log = { searches: 0, alive: 0 };
  const engine = (score = cpOf): Searcher => {
    log.alive++;
    return {
      async lines(fen, o) {
        log.searches++;
        const legal = new Chess(fen).moves({ verbose: true }).map((m) => m.from + m.to + (m.promotion ?? '')), us = o.moves ?? legal;
        const all = us.map((uci) => ({ uci, cp: score(fen, uci), depth: 10, pv: uci === 'f6e8' ? ['f6e8', 'a1a2', 'e8c7'] : [uci] })).sort((a, b) => b.cp - a.cp);
        return { lines: all.slice(0, o.multipv), nodes: o.nodes, ms: 0 };
      },
      newGame() {}, destroy() { log.alive--; },
    };
  };
  const policy = async (fens: string[]) => {
    const fen = fens[fens.length - 1], c = new Chess(fen), us = c.moves({ verbose: true }).map((m) => m.from + m.to);
    const w: Record<string, number> = c.turn() === 'w' ? { c3b5: 30, a1a3: 20, d1c2: 18, e4e5: 9, h2h3: 8 } : { f6g4: 40, f6e8: 15, d6e5: 20, b6b4: 10, b6a6: 5 };
    const ps = us.map((uci) => ({ uci, p: w[uci] ?? 0.05 })), t = ps.reduce((a, x) => a + x.p, 0);
    return ps.map((x) => ({ uci: x.uci, p: x.p / t })).sort((a, b) => b.p - a.p);
  };
  const until = (job: PostMortem, done: () => boolean) => new Promise<void>((res, rej) => { if (done()) { res(); return; } const t = setTimeout(() => rej(new Error('too long: ' + job.phase)), 60_000); const un = job.subscribe(() => { if (done()) { clearTimeout(t); un(); res(); } }); });
  let job = new PostMortem(GAME, { engine, policy });
  check(job.phase === 'looking' && job.study === null, 'a job waits to be told');
  job.warm();
  await until(job, () => job.phase !== 'looking');
  check(job.phase === 'ready' && job.study!.k === 2 && job.study!.rows.length === 5 && !job.study!.done, 'the quick look finds the decision that teaches most');
  check(job.study!.rows.map((x) => x.u).join() === 'c3b5,a1a3,d1c2,e4e5,h2h3' && job.study!.mine === 0, 'its natural answers, the likeliest first, and the one really played');
  check(log.alive === 1, 'one engine of its own');
  job.sleep();
  check(log.alive === 0, 'put to sleep, it frees the engine');
  const s = job.study!;
  job.open();
  job.ask('h7h5');
  await until(job, () => !!s.full);
  check(s.done && s.deep.every(Boolean) && s.reading!.kind === 'typical' && s.reading!.u === 'f6e8', 'woken up, it carries on: the typical move');
  check([0, 1, 2, 3, 4].every((i) => job.knows(i, 'h7h5') && job.knows(i, 'f6g4')), 'what the player asks about, and what they played, is known against every answer');
  const flips = s.undone!.filter((x) => x.flip);
  check(flips.length === 1 && flips[0].now === 'c3' && flips[0].was === 'b1' && flips[0].piece === 'n' && !flips[0].mine && flips[0].c === 0, 'the piece that decides it');
  check(s.undone!.length > 1 && s.undone![0].flip && s.undone!.every((x) => x.flip || x.c! >= x.n! - 1), 'the others change nothing');
  check(flips[0].alt?.san === 'Qa6' && flips[0].alt.c === flips[0].n! - 1, 'what would be typical without it');
  check(s.next?.u === 'e8c7' && s.key?.sq === 'b5' && s.key.by === 'c3' && s.key.hop === 'c7', 'what follows, and the square it is all about');
  await until(job, () => job.seen.every(Boolean));
  const free = await job.probe(s.rows[0].fen, 'g7h8'), fine = await job.probe(s.rows[0].fen, 'f6e8');
  check(near(free!.l, win(0) - win(-130)) && free!.pv.join() === 'g7h8' && fine!.l === 0 && fine!.pv.length === 3, 'any move tried on the board: what it gives up, and how it goes on');
  job.pick(0);
  await until(job, () => job.study?.k === 0 && job.study.reading !== undefined);
  check(job.study!.reading === null, 'another decision, chosen by the player: nothing there, and it says so');
  job.pick(2);
  check(job.study === s && job.phase === 'ready', 'back to the first one: all of it is still there');
  job.sleep();
  job = new PostMortem(GAME, { engine: () => engine(() => 0), policy });
  job.warm();
  await until(job, () => job.phase !== 'looking');
  check(job.phase === 'nothing' && job.seen.every(Boolean), 'nothing worth a card: it says so, after looking at everything');
  job.sleep();
  const quiet = console.error; console.error = () => {};
  job = new PostMortem(GAME, { engine, policy: async () => { throw new Error('maia unavailable'); } });
  job.warm();
  await until(job, () => job.phase !== 'looking');
  console.error = quiet;
  check(job.phase === 'failed', 'without the network there is no post mortem');
  job.sleep();
  check(new PostMortem({ ...GAME, linePlies: 28 }, { engine, policy }).phase === 'nothing' && log.alive === 0, 'no decisions: nothing, and no engine is started');

  /* ---------- the back of the card ---------- */
  const card = lineFingerprint('b', { uci: moves.slice(0, 22).join(' ') });
  const F: NewFinding = { kind: 'typical', card, base: ds[2].prev, u: 'f6e8', san: 'Ne8', marks: 'ooooh', ask: [['e4e5', 'd6e5']], next: ['e8c7', 'Nc7'], by: ['c3', 'd5'], key: 'b5', v: 2.14, elo: 2250 };
  const T: NewFinding = { kind: 'trap', card, base: ds[2].prev, at: 'h2h3', u: 'f6g4', san: 'Ng4', right: 'f6e8', l: 31.66, by: [], v: 3, elo: 2250 };
  check(cleanFinding(F)!.v === 2.1 && cleanFinding(F)!.marks === 'ooooh' && cleanFinding(F)!.ask!.length === 1 && cleanFinding(F)!.next![1] === 'Nc7', 'a typical move, as the app sends it');
  check(cleanFinding(T)!.l === 31.7 && cleanFinding(T)!.right === 'f6e8' && cleanFinding(T)!.by === undefined, 'a trap');
  const wrong: [string, unknown][] = [['nothing', null], ['kind', { ...F, kind: 'plan' }], ['card', { ...F, card: '<b>' }], ['base', { ...F, base: 'hola' }], ['u', { ...F, u: 'e9e4' }], ['san', { ...F, san: 'Ne8<script>' }], ['marks', { ...F, marks: 'oooooooooo' }], ['v', { ...F, v: 'x' }], ['elo', { ...F, elo: 1 }], ['at', { ...T, at: undefined }], ['right', { ...T, right: 'x' }], ['l', { ...T, l: 400 }]];
  for (const [name, x] of wrong) check(cleanFinding(x) === null, 'refused: ' + name);
  const loose = cleanFinding({ ...F, by: ['c3', 'z9', 3], key: 'b9', ask: [['e4e5', 'd6e5'], ['x', 'y'], 3], next: ['e8c7', 'no'], extra: 'x' })!;
  check(loose.by!.join() === 'c3' && !loose.key && loose.ask!.length === 1 && !loose.next && !('extra' in loose), 'what does not fit is left out');
  check(findingId(F) === findingId({ ...F, base: F.base.replace(/ \d+ \d+$/, ' 9 40'), elo: 1900, v: 9 } as NewFinding) && findingId(F) !== findingId(T), 'the same position and move: the same finding, whatever the clock of moves');
  const one = addFinding(null, F, '2027-01-01'), two = addFinding(one, { ...F, v: 4 }, '2027-02-01');
  check(one.n === 1 && two.n === 2 && two.first === '2027-01-01' && two.last === '2027-02-01' && two.v === 4 && two.id === one.id, 'found again: it counts, and the newest analysis stays');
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
  check(res.status === 200 && res.body.finding.id === findingId(F) && res.body.finding.n === 1, 'server: kept with its own id and count');
  res = await call('POST', '/api/findings', { finding: F }, t1, u1);
  check(res.body.finding.n === 2 && (await call('GET', '/api/findings', {}, t1, u1)).body.findings.length === 1, 'server: found again, counted');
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
  await call('POST', '/api/findings', { finding: F }, t2, u2);
  await call('DELETE', '/api/me', {}, undefined, u1);
  check(Object.keys(await kv.hgetall(`tr:fnd:${world.id}:ana`)).length === 0 && Object.keys(await kv.hgetall(`tr:fnd:${world.id}:beto`)).length === 1, 'server: gone with the account, and only with it');

  /* ---------- Lichess ---------- */
  const url = lichessAnalysis(GAME, 22);
  check(url.startsWith('https://lichess.org/analysis/pgn/1._d4_Nf6_2._c4_c5_') && url.endsWith('_14._Nb5_Ng4?color=black#22'), 'Lichess: the moves, the player\'s side, where the line ends');
  check(lichessAnalysis({ sans: ['Qh5+', 'Kf8'], userColor: 'w' }, 9).includes('1._Qh5%2B_Kf8?color=white#2'), 'Lichess: checks are escaped, and the move is one of the game');
  const mid = lichessAnalysis({ sans: ['Nf6', 'c4'], startFen: after(new Chess().fen(), 'd2d4'), userColor: 'b' }, 1);
  check(mid.includes('1..._Nf6_2._c4') && mid.includes('FEN') && mid.endsWith('#2'), 'Lichess: a game that does not start at move 1');

  console.log(`post mortem: ${ok} ok, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})();
