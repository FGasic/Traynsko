// The Finales engine for tests/qa_finales.py: given where the pieces stand, a move that keeps the result (or lets it go).
import { posKey, referee, rookMoves, sqName, sqOf, unpackShared, unpackSquare, type RookMove, type RookPos, type RookTables } from '../../shared/rookEnding';

const T: RookTables = {};
const inflate = async (u: string) => new Uint8Array(await new Response((await fetch(u)).body!.pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
let ref: ReturnType<typeof referee> | null = null;
const dir = async () => { const js = await (await fetch(document.querySelector<HTMLScriptElement>('script[src^="/app."]')!.src)).text(); return /\/finales\/[a-f0-9]{12}/.exec(js)![0]; };
dir().then(async (d) => {
  Object.assign(T, unpackShared(await inflate(`${d}/rr.bin`)));
  await Promise.all([25, 26, 27, 32, 33, 34, 35, 40, 41, 42, 43, 48, 49, 50, 51].map(async (p) => Object.assign(T, unpackSquare(p, await inflate(`${d}/${p}.bin`)))));
  ref = referee(T);
});
/** how many times each position of this game has been on the board */
let been = new Map<string, number>();
const times = (P: RookPos) => been.get(posKey(P)) ?? 0;
export const fresh = () => { been = new Map(); };
/** `bad`: a move that lets the result go; `round`: go round in circles, instead of taking care not to */
export function pick(at: Record<string, string>, side: 0 | 1, bad: boolean, round = false): [string, string] | null {
  if (!ref || at.Q || !at.K || !at.k) return null;
  const s = (k: string) => (at[k] ? sqOf(at[k]) : -1), P: RookPos = { K: s('K'), k: s('k'), R: s('R'), r: s('r'), p: s('p'), t: side };
  try {
    const a = rookMoves(P).map((m) => ({ m, ok: ref!.after(m) === (side === 0) }));
    let c = a.filter((x) => (bad ? !x.ok : x.ok));
    if (!c.length) c = a;
    if (round) c = c.filter(({ m }) => !m.pr && !m.x && m.pc !== 'p');
    if (!c.length) return null;
    // Trayner takes the third repetition when he can: not where he could go back to a position seen before
    const risk = (N: RookPos) => 4 * times(N) + Math.max(0, ...rookMoves(N).map((n) => [0, 6, 60][Math.min(2, times(n.N))]));
    const cost = ({ m }: { m: RookMove }) => (round ? -times(m.N) : m.pr || m.x ? -100 : risk(m.N) - (side === 0 && m.pc === 'p' ? 20 : 0)) + Math.random() * .9;
    const x = c.map((y) => ({ ...y, k: cost(y) })).sort((a, b) => a.k - b.k)[0];
    if (!bad) for (const N of [P, x.m.N]) been.set(posKey(N), times(N) + 1);
    return [sqName(x.m.from), sqName(x.m.to)];
  } catch { return null; }
}
