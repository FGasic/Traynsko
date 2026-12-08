// Local development server: static files from dist/ + the same API as Vercel, backed by memory.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { createApp } from '../server/core';
import { memoryKV } from '../server/kv';
import { hashSecret } from '../server/crypto';
import { Chess } from 'chess.js';
import type { ExplorerData } from '../server/lichess';

/** A made-up explorer for local checks (lichess.org is not reachable from every dev machine): steady, plausible numbers. */
function fakeExplore(db: 'masters' | 'lichess', fen: string): ExplorerData {
  const c = new Chess(fen);
  const legal = c.moves({ verbose: true });
  let h = 0;
  for (const ch of fen + db) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const ranked = legal.map((m) => ({ m, k: ((h ^ (m.from.charCodeAt(1) * 7919 + m.to.charCodeAt(0) * 104729)) >>> 0) % 1000 })).sort((x, y) => x.k - y.k).slice(0, 7);
  const ply = c.history().length + Number(fen.split(' ')[5] ?? 1) * 2;
  const base = Math.max(0, Math.round((db === 'masters' ? 40000 : 900000) / 2 ** Math.max(0, ply - 2)));
  const moves = ranked.map(({ m }, i) => {
    const n = Math.round(base / 2 ** i);
    const w = Math.round(n * (0.33 + ((h >> i) % 10) / 100)), d = Math.round(n * (db === 'masters' ? 0.4 : 0.1));
    return { uci: m.from + m.to + (m.promotion ?? ''), san: m.san, white: w, draws: d, black: Math.max(0, n - w - d) };
  }).filter((m) => m.white + m.draws + m.black > 0);
  const sum = (k: 'white' | 'draws' | 'black') => moves.reduce((s, m) => s + m[k], 0);
  return { white: sum('white'), draws: sum('draws'), black: sum('black'), moves, opening: null };
}

const port = Number(process.env.PORT ?? 8790);
const master = process.env.TRAYNSKO_MASTER_HASH ?? hashSecret(process.env.DEV_MASTER ?? 'maestro-dev', 1 << 12);
const kv = memoryKV();
// DEV_FAKE_LICHESS=1 skips lichess.org: the "code" returned to the app is taken as the username.
const fakeLichess = process.env.DEV_FAKE_LICHESS === '1'
  ? {
      identify: async (code: string) => ({ id: code.toLowerCase(), username: code, token: `lip_fake_${code.toLowerCase()}`, expiresAt: new Date(Date.now() + 365 * 864e5).toISOString() }),
      revoke: async () => {},
      // DEV_FAKE_EXPLORER=busy answers 429, =token answers 401
      explore: async (db: 'masters' | 'lichess', fen: string, token: string) => {
        const mode = process.env.DEV_FAKE_EXPLORER;
        if (mode === 'busy') throw Object.assign(new (await import('../server/lichess')).LichessError('busy', 429));
        if (mode === 'token' || !token.startsWith('lip_fake_')) throw new (await import('../server/lichess')).LichessError('token', 401);
        return fakeExplore(db, fen);
      },
      // every username exists, except those starting with «nadie»
      user: async (name: string) => (name.toLowerCase().startsWith('nadie') ? null : { id: name.toLowerCase(), username: name }),
    }
  : undefined;
// DEV_AUTO_APPROVE=1: new accounts start approved (for the browser checks that sign in with fake Lichess).
const app = createApp(async () => kv, master, { lichess: fakeLichess, autoApprove: process.env.DEV_AUTO_APPROVE === '1' });
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.wasm': 'application/wasm', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${port}`);
  if (url.pathname.startsWith('/api/')) {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    let body: any = {};
    try { body = raw ? JSON.parse(raw) : {}; } catch { body = {}; }
    const out = await app({ method: req.method ?? 'GET', path: url.pathname, query: url.searchParams, auth: req.headers.authorization, user: req.headers['x-traynsko-user'] as string | undefined, player: req.headers['x-traynsko-player'] as string | undefined, body, ip: String(req.headers['x-test-ip'] ?? '127.0.0.1') });
    res.writeHead(out.status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(out.body));
    return;
  }
  const rel = normalize(url.pathname === '/' ? '/index.html' : url.pathname).replace(/^(\.\.[/\\])+/, '');
  try {
    const data = await readFile(join('dist', rel));
    res.writeHead(200, { 'Content-Type': TYPES[extname(rel)] ?? 'application/octet-stream' });
    res.end(data);
  } catch {
    const data = await readFile(join('dist', 'index.html'));
    res.writeHead(200, { 'Content-Type': TYPES['.html'] });
    res.end(data);
  }
}).listen(port, () => console.log(`Traynsko dev en http://localhost:${port}`));
