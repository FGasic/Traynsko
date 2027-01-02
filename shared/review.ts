/**
 * The review of a game («Analizar con Trayner») as it is kept with it, so that it opens annotated anywhere. The app
 * makes it (src/lib/review.ts); the server only checks its shape.
 */

/** As annotators write them; `x`: the rival failed and it was not taken. */
export type Sign = '!!' | '!' | '!?' | '?!' | '?' | '??' | 'x';
const SIGNS = new Set<Sign>(['!!', '!', '!?', '?!', '?', '??', 'x']);
export const isFault = (s: Sign | '' | undefined): boolean => s === '?!' || s === '?' || s === '??' || s === 'x';
/** Centipawns: up to here from the best one, a move is good. */
export const SLIGHT = 20;

export interface SavedReview {
  v: 1;
  /** the depth of its verdicts (less only where the game was already decided) */
  d: number;
  /** it was made on a device to go easy on: only what was in doubt went as deep as it gets. Another one may finish the work */
  l?: 1;
  /** the first half-move it looks at, and the score after each one from there: centipawns, from White's side */
  from: number;
  ev: number[];
  /**
   * Half-move → its sign; → the best move there and its score, on the player's moves whenever they played another one
   * and on the rival's when it gave something up; → the moves the player considered, with theirs.
   */
  sg: Record<string, Sign>;
  best: Record<string, [uci: string, ev: number]>;
  said?: Record<string, [uci: string, ev: number, sign: Sign | ''][]>;
  /** the clear routes after the best move at the player's first fault: piece, squares («d7e5c4»), against how many of the natural answers, of how many */
  plan?: [piece: string, path: string, c: number, n: number][];
  /** what follows that fault, and what follows the best move there («e7g5 h4g5 …») */
  pv?: [played: string, best: string];
  /** of every hundred players of the rival's level, how many make that fault and how many find the best move */
  odds?: [played: number, best: number];
}

/** The mark of a half-move in a review that was kept: its sign or, on a good move of the player, a tick. */
export const keptMark = (r: SavedReview, i: number, mine: boolean): Sign | 'ok' | null =>
  r.sg[i] ?? (mine && i >= r.from && (!r.best[i] || Math.abs(r.best[i][1] - r.ev[i - r.from]) <= SLIGHT) ? 'ok' : null);

const UCI = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const LINE = /^[a-h][1-8][a-h][1-8][qrbn]?(?: [a-h][1-8][a-h][1-8][qrbn]?){0,11}$/;
const score = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && Math.abs(v) <= 100_000;

/** Validate untrusted input for a game of `plies` half-moves. Null when it is not a review of it. */
export function cleanReview(raw: unknown, plies: number): SavedReview | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>, d = r.d, from = r.from;
  if (typeof d !== 'number' || !Number.isInteger(d) || d < 10 || d > 60) return null;
  if (typeof from !== 'number' || !Number.isInteger(from) || from < 0 || from >= plies) return null;
  if (!Array.isArray(r.ev) || r.ev.length !== plies - from || !r.ev.every(score)) return null;
  /** the entries of a record whose key is a half-move it looks at */
  const at = <T>(v: unknown, ok: (x: unknown) => T | null): Record<string, T> => {
    const out: Record<string, T> = {};
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      for (const [k, x] of Object.entries(v)) {
        const y = /^\d{1,3}$/.test(k) && Number(k) >= from && Number(k) < plies ? ok(x) : null;
        if (y !== null) out[k] = y;
      }
    }
    return out;
  };
  const move = (x: unknown): x is [string, number, ...unknown[]] => Array.isArray(x) && typeof x[0] === 'string' && UCI.test(x[0]) && score(x[1]);
  const said = at(r.said, (x) => (Array.isArray(x) ? x.slice(0, 8).flatMap((y): [string, number, Sign | ''][] => (move(y) ? [[y[0], y[1], SIGNS.has(y[2] as Sign) ? (y[2] as Sign) : '']] : [])) : null));
  const plan = Array.isArray(r.plan)
    ? r.plan.slice(0, 2).filter((x): x is [string, string, number, number] => Array.isArray(x) && /^[pnbrqk]$/.test(String(x[0])) && /^(?:[a-h][1-8]){2,7}$/.test(String(x[1])) && [x[2], x[3]].every((n) => Number.isInteger(n) && n > 0 && n < 10))
    : [];
  return {
    v: 1, d, ...(r.l === 1 ? { l: 1 as const } : {}), from, ev: r.ev as number[],
    sg: at(r.sg, (x) => (SIGNS.has(x as Sign) ? (x as Sign) : null)),
    best: at(r.best, (x): [string, number] | null => (move(x) ? [x[0], x[1]] : null)),
    ...(Object.keys(said).length ? { said } : {}),
    ...(plan.length ? { plan: plan.map((x) => [x[0], x[1], x[2], x[3]]) } : {}),
    ...(Array.isArray(r.pv) && r.pv.length === 2 && r.pv.every((x) => typeof x === 'string' && LINE.test(x)) ? { pv: [r.pv[0], r.pv[1]] as [string, string] } : {}),
    ...(Array.isArray(r.odds) && r.odds.length === 2 && r.odds.every((x) => Number.isInteger(x) && x >= 0 && x <= 100) ? { odds: [r.odds[0], r.odds[1]] as [number, number] } : {}),
  };
}
