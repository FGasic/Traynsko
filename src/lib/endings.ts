// Finales on this device: the referee's tables (fetched once per pawn square) and the progress, kept here and in the account.
import { referee, unpackShared, unpackSquare, type Referee, type RookTables } from '../../shared/rookEnding';
import { cleanEndings, emptyEndings, mergeEndings, type EndingsDoc } from '../../shared/endings';
import { api } from './api';
import { prefs } from './prefs';

declare const __FINALES__: string;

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
