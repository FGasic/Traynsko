// Finales on this device: the referee's tables (fetched once per pawn square) and the progress, kept here and in the account.
import { referee, rookMoves, unpackShared, unpackSquare, type Referee, type RookMove, type RookPos, type RookTables } from '../../shared/rookEnding';
import { isEasy, tenacity, type Tenacity } from '../../shared/tenacity';
import { cleanEndings, emptyEndings, mergeEndings, type EndingsDoc } from '../../shared/endings';
import { api } from './api';
import { prefs } from './prefs';

declare const __FINALES__: string;
declare const __TRAYNER_WORKER__: string;

const tables: RookTables = {};
const asked = new Map<string, Promise<void>>();
let ref: Referee | null = null;

async function inflate(res: Response): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') throw new Error('old browser');
  return new Uint8Array(await new Response(res.body!.pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
}
function table(name: string): Promise<void> {
  let p = asked.get(name);
  if (!p) {
    p = fetch(`${__FINALES__}/${name}.bin`).then(async (res) => {
      if (!res.ok) throw new Error(`table ${name}: ${res.status}`);
      const raw = await inflate(res);
      Object.assign(tables, name === 'rr' ? unpackShared(raw) : unpackSquare(Number(name), raw));
    });
    p.catch(() => asked.delete(name));   // the next try asks again
    asked.set(name, p);
  }
  return p;
}
/** The referee, once the tables of these pawn squares are in. */
export async function loadReferee(pawns: number[]): Promise<Referee> {
  await Promise.all([table('rr'), ...pawns.map((p) => table(String(p)))]);
  return (ref ??= referee(tables));
}

/* ---------- Trayner ---------- */
/** how long he may look ahead, and how long the worker is waited for */
const THINK = 700, PATIENCE = 4000;
interface Answer { from: number; to: number; easy: boolean }
let worker: Worker | null = null, broken = false, asks = 0;
let mind: Tenacity | null = null;
const given = new Set<string>();
const waiting = new Map<number, (m: Answer | null) => void>();

function thinker(): Worker | null {
  if (worker || broken) return worker;
  try {
    worker = new Worker(__TRAYNER_WORKER__);
    worker.onmessage = (e: MessageEvent<Answer & { id: number; error?: string }>) => { waiting.get(e.data.id)?.(e.data.error ? null : e.data); };
    worker.onerror = () => { broken = true; worker = null; for (const f of [...waiting.values()]) f(null); };
  } catch { broken = true; }
  return worker;
}
/** Get him ready before his first move. */
export function wakeTrayner() {
  const w = thinker(), fresh = Object.fromEntries(Object.entries(tables).filter(([k]) => !given.has(k)));
  if (!w || !Object.keys(fresh).length) return;
  w.postMessage({ tables: fresh });
  for (const k of Object.keys(fresh)) given.add(k);
}
/**
 * Trayner's move: of those that keep the result, the one that makes a 2200 most likely to let it go (shared/tenacity.ts).
 * He thinks in a worker; without one, here and for less long. `easy`: what is left after it, nobody gets wrong.
 */
export async function traynerMove(P: RookPos, seen: Record<string, number>): Promise<{ m: RookMove | null; easy: boolean }> {
  wakeTrayner();
  const id = ++asks, w = worker;
  const m = w && await new Promise<Answer | null>((done) => {
    const late = setTimeout(() => done(null), PATIENCE);
    waiting.set(id, (x) => { clearTimeout(late); done(x); });
    w.postMessage({ id, P, seen, ms: THINK });
  });
  waiting.delete(id);
  const all = rookMoves(P), found = m && all.find((x) => x.from === m.from && x.to === m.to);
  if (found) return { m: found, easy: m!.easy };
  mind ??= tenacity(tables, ref ??= referee(tables));
  const own = all.length ? mind.best(P, seen, 40, 3) : null;
  return { m: own, easy: !!own && isEasy(mind, P, own) };
}

/* ---------- progress ---------- */
/** `who`: the account's id, or null (only this device). */
export const localEndings = (who: string | null): EndingsDoc => cleanEndings(prefs.endings(who)) ?? emptyEndings();
export const keepEndings = (who: string | null, d: EndingsDoc) => prefs.saveEndings(who, d);

/** The account's copy and this device's, put together. */
export async function syncEndings(who: string): Promise<EndingsDoc> {
  const server = (await api.endings()) ?? emptyEndings();
  const both = mergeEndings(localEndings(who), server);
  keepEndings(who, both);
  if (JSON.stringify(both) !== JSON.stringify(mergeEndings(server, server))) await api.saveEndings(both);
  return both;
}
