// The Finales engine for tests/qa_finales.py: given where the pieces stand, a move that keeps the result (or lets it go).
import { referee, rookMoves, sqName, sqOf, unpackShared, unpackSquare, type RookPos, type RookTables } from '../../shared/rookEnding';

const T: RookTables = {};
const inflate = async (u: string) => new Uint8Array(await new Response((await fetch(u)).body!.pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
let ref: ReturnType<typeof referee> | null = null;
const dir = async () => { const js = await (await fetch(document.querySelector<HTMLScriptElement>('script[src^="/app."]')!.src)).text(); return /\/finales\/[a-f0-9]{12}/.exec(js)![0]; };
dir().then(async (d) => {
  Object.assign(T, unpackShared(await inflate(`${d}/rr.bin`)));
  await Promise.all([25, 26, 27, 32, 33, 34, 35, 40, 41, 42, 43, 48, 49, 50, 51].map(async (p) => Object.assign(T, unpackSquare(p, await inflate(`${d}/${p}.bin`)))));
  ref = referee(T);
});
export function pick(at: Record<string, string>, side: 0 | 1, bad: boolean): [string, string] | null {
  if (!ref || at.Q || !at.K || !at.k) return null;
  const s = (k: string) => (at[k] ? sqOf(at[k]) : -1), P: RookPos = { K: s('K'), k: s('k'), R: s('R'), r: s('r'), p: s('p'), t: side };
  try {
    const a = rookMoves(P).map((m) => ({ m, ok: ref!.after(m) === (side === 0) }));
    let c = a.filter((x) => (bad ? !x.ok : x.ok));
    if (!c.length) c = a;
    if (!c.length) return null;
    const x = c.find(({ m }) => m.pr || m.x) ?? (side === 0 ? c.find(({ m }) => m.pc === 'p') : undefined) ?? c[Math.floor(Math.random() * c.length)];
    return [sqName(x.m.from), sqName(x.m.to)];
  } catch { return null; }
}
