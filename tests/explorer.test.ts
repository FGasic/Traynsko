// The line builder's guide: the Lichess token from the sign-in, its revocation, and the explorer through the server.
import { createApp } from '../server/core';
import { memoryKV } from '../server/kv';
import { hashSecret } from '../server/crypto';
import { LichessError, lichessClient, type ExplorerData } from '../server/lichess';
import { guideMoves, fmtEval } from '../src/lib/explorer';

const kv = memoryKV();
const calls: string[] = [];
const revoked: string[] = [];
let mode: 'ok' | 'busy' | 'token' | 'half' = 'ok';
const answer = (db: string): ExplorerData => ({
  white: 60, draws: 30, black: 10,
  moves: db === 'masters'
    ? [{ uci: 'e2e4', san: 'e4', white: 30, draws: 15, black: 5 }, { uci: 'd2d4', san: 'd4', white: 25, draws: 12, black: 3 }, { uci: 'g1f3', san: 'Nf3', white: 5, draws: 3, black: 2 }]
    : [{ uci: 'e2e4', san: 'e4', white: 500, draws: 100, black: 400 }, { uci: 'd2d4', san: 'd4', white: 300, draws: 100, black: 300 }],
  opening: null,
});
const fakeLichess = {
  identify: async (code: string) => ({ id: code.toLowerCase(), username: code, token: 'lip_' + code.toLowerCase(), expiresAt: '2027-12-09T00:00:00.000Z' }),
  user: async (name: string) => ({ id: name.toLowerCase(), username: name }),
  revoke: async (t: string) => { revoked.push(t); },
  explore: async (db: 'masters' | 'lichess', fen: string, token: string) => {
    calls.push(`${db} ${token} ${fen}`);
    if (mode === 'busy') throw new LichessError('busy', 429);
    if (mode === 'token' || token === 'lip_bad') throw new LichessError('token', 401);
    if (mode === 'half' && db === 'lichess') throw new LichessError('down', 503);
    return answer(db);
  },
};
const app = createApp(async () => kv, hashSecret('Maestra-123', 1 << 12), { lichess: fakeLichess, autoApprove: true });
let ok = 0, bad = 0;
const check = (cond: boolean, msg: string) => { if (cond) ok++; else { bad++; console.log('FAIL', msg); } };
const call = (method: string, path: string, body: any = {}, user?: string, ip = '1.1.1.1') => {
  const u = new URL('http://x' + path);
  return app({ method, path: u.pathname, query: u.searchParams, user, body, ip });
};
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

(async () => {
  /* ---------- the sign-in hands the scope-less token to the device ---------- */
  let r = await call('POST', '/api/auth/lichess', { code: 'Ana', verifier: 'v'.repeat(64), redirectUri: 'https://traynsko.vercel.app/' });
  const me = r.body as any;
  check(r.status === 200 && me.lichess?.token === 'lip_ana' && me.lichess.until === '2027-12-09T00:00:00.000Z', 'login: the Lichess token goes back to the device');
  check(!JSON.stringify(await kv.get('tr:u:ana')).includes('lip_ana'), 'login: the server keeps nothing of it');

  /* ---------- the explorer, with the player's token, cached for everyone ---------- */
  r = await call('POST', '/api/explorer', { fen: START, token: 'lip_ana' }, me.token);
  let b = r.body as any;
  check(r.status === 200 && b.masters?.moves.length === 3 && b.lichess?.moves.length === 2, 'explorer: both databases');
  check(calls.length === 2 && calls.every((c) => c.includes('lip_ana') && c.endsWith('w KQkq - 0 1')), 'explorer: with the player\'s own token');
  const bob = (await call('POST', '/api/auth/lichess', { code: 'Bob', verifier: 'v'.repeat(64), redirectUri: 'https://traynsko.vercel.app/' })).body as any;
  r = await call('POST', '/api/explorer', { fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 5 9', token: 'lip_bob' }, bob.token);
  check(r.status === 200 && calls.length === 2, 'explorer: the same position (other move counters) comes from the cache');
  r = await call('POST', '/api/explorer', { fen: START }, bob.token);
  check(r.status === 200, 'explorer: a cached position needs no token');
  r = await call('POST', '/api/explorer', { fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1' }, bob.token);
  check(r.status === 401 && (r.body as any).error === 'lichess_token', 'explorer: a new position without a token asks to connect');
  r = await call('POST', '/api/explorer', { fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1', token: 'lip_bad' }, bob.token);
  check(r.status === 401 && (r.body as any).error === 'lichess_token', 'explorer: a token Lichess refuses asks to connect again');
  r = await call('POST', '/api/explorer', { fen: START, token: 'lip_ana' });
  check(r.status === 401, 'explorer: only for Traynsko accounts');
  r = await call('POST', '/api/explorer', { fen: 'esto no es una posición', token: 'lip_ana' }, me.token);
  check(r.status === 400, 'explorer: a position must be valid');
  r = await call('POST', '/api/explorer', { fen: START, token: 'lip_ana; DROP' }, me.token);
  check(r.status === 200, 'explorer: a cached answer does not even look at the token');
  mode = 'busy';
  r = await call('POST', '/api/explorer', { fen: 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1', token: 'lip_ana' }, me.token);
  check(r.status === 429 && (r.body as any).error === 'explorer_busy', 'explorer: Lichess asks to wait');
  check(!(await kv.get('tr:ex:masters:rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq -')), 'explorer: a failure is not cached');
  mode = 'half';
  r = await call('POST', '/api/explorer', { fen: 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1', token: 'lip_ana' }, me.token);
  b = r.body as any;
  check(r.status === 200 && b.masters && b.lichess === null, 'explorer: one database is enough');
  mode = 'ok';
  r = await call('POST', '/api/explorer', { fen: 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1', token: 'lip_ana' }, me.token);
  check(r.status === 200 && (r.body as any).lichess, 'explorer: the missing one is asked for next time');

  /* ---------- logging out ends the token ---------- */
  r = await call('POST', '/api/auth/lichess/revoke', { token: 'lip_ana' });
  check(r.status === 200 && revoked.includes('lip_ana'), 'logout: the token is revoked');
  r = await call('POST', '/api/auth/lichess/revoke', { token: '<script>' });
  check(r.status === 200 && revoked.length === 1, 'logout: nonsense is ignored');

  /* ---------- the real client: what it asks Lichess ---------- */
  const seen: { url: string; auth?: string; method?: string }[] = [];
  const fetchFake = (async (url: string, init?: any) => {
    seen.push({ url, auth: init?.headers?.Authorization, method: init?.method });
    if (url.endsWith('/api/token') && init?.method === 'POST') return new Response(JSON.stringify({ access_token: 'lio_x', expires_in: 31536000 }), { status: 200 });
    if (url.endsWith('/api/account')) return new Response(JSON.stringify({ id: 'Ana', username: 'Ana' }), { status: 200 });
    if (url.includes('/masters?')) return new Response(JSON.stringify({ white: 1, draws: 1, black: 1, moves: [{ uci: 'e1h1', san: 'O-O', white: 1, draws: 1, black: 1 }, { uci: 'x', san: '?', white: 0, draws: 0, black: 0 }], opening: { eco: 'C65', name: 'Ruy Lopez' } }), { status: 200 });
    if (url.includes('/lichess?')) return new Response('{}', { status: 429 });
    return new Response('', { status: 200 });
  }) as unknown as typeof fetch;
  const lc = lichessClient('https://lichess.test', fetchFake, 'https://explorer.test');
  const who = await lc.identify('code', 'v'.repeat(64), 'https://traynsko.vercel.app/');
  check(who.token === 'lio_x' && !!who.expiresAt && !seen.some((s) => s.method === 'DELETE'), 'client: the login token is kept, not revoked');
  const ex = await lc.explore!('masters', START, 'lio_x');
  check(seen.some((s) => s.url.startsWith('https://explorer.test/masters?') && s.auth === 'Bearer lio_x'), 'client: explorer with the bearer token');
  check(ex.moves.length === 1 && ex.opening?.name === 'Ruy Lopez', 'client: answer trimmed and checked');
  let status = 0;
  try { await lc.explore!('lichess', START, 'lio_x'); } catch (e) { status = e instanceof LichessError ? e.status : -1; }
  check(status === 429, 'client: the HTTP status travels with the error');

  /* ---------- the guide's rows ---------- */
  const ans = { masters: answer('masters'), lichess: answer('lichess') };
  const names = { 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -': "B00|King's Pawn Game" };
  const g = guideMoves(START, ans, names, ['c2c4']);
  check(g.source === 'masters' && g.moves.map((m) => m.san).join() === 'e4,d4,Nf3,c4', 'guide: database moves, then the repertoire\'s');
  check(g.moves[0].name === "King's Pawn Game" && Math.abs(g.moves[0].share! - 0.5) < 1e-9 && g.moves[0].label === '1.e4', 'guide: name, share, label');
  check(g.moves[0].results!.games === 1000 && Math.abs(g.moves[0].results!.w - 0.5) < 1e-9, 'guide: results from Lichess players when they have games');
  check(g.moves[3].share === 0 && g.moves[3].results === null, 'guide: a repertoire move nobody plays');
  const few = guideMoves(START, { masters: { ...answer('masters'), white: 3, draws: 2, black: 1 }, lichess: answer('lichess') }, {}, []);
  check(few.source === 'lichess' && few.moves.length === 2, 'guide: few master games → Lichess');
  check(guideMoves(START, null, {}, []).moves.length === 0, 'guide: nothing to show without data');
  check(g.gap(g.moves[0]) && g.gap(g.moves[2]) && !g.gap(g.moves[3]), 'guide: «sin cubrir» as the depuración counts (a tenth of the games and a few of them)');
  {
    // nine games in all: the depuración judges them («pocas partidas»), and so does the guide: 3 games count, 1 does not
    const mv = (uci: string, san: string, n: number) => ({ uci, san, white: 0, draws: n, black: 0 });
    const nine = { masters: { white: 0, draws: 9, black: 0, moves: [mv('e2e4', 'e4', 3), mv('d2d4', 'd4', 1), mv('g1f3', 'Nf3', 1), mv('c2c4', 'c4', 1), mv('b2b3', 'b3', 1), mv('g2g3', 'g3', 1), mv('f2f4', 'f4', 1)] }, lichess: { white: 0, draws: 5, black: 0, moves: [mv('e2e4', 'e4', 5)] } };
    const t = guideMoves(START, nine, {}, []);
    check(t.source === 'masters' && t.gap(t.moves[0]) && !t.moves.slice(1).some(t.gap), 'guide: with few games, the one with more decides; a single game is not «sin cubrir»');
    const mid = guideMoves(START, { masters: { white: 0, draws: 20, black: 0, moves: [mv('d2d4', 'd4', 20)] }, lichess: answer('lichess') }, {}, []);
    check(mid.source === 'lichess', 'guide: under 30 master games, Lichess (the same reference as the depuración)');
  }
  check(fmtEval({ cp: 37 }) === '+0.4' && fmtEval({ cp: -120 }) === '−1.2' && fmtEval({ cp: 5 }) === '=' && fmtEval({ cp: 0, mate: -2 }) === '#−2', 'guide: eval format');

  console.log(`explorer: ${ok} ok, ${bad} failed`);
  if (bad) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
