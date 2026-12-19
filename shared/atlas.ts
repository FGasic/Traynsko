/** Accounts and medals: shared by the browser app and the server. */
import type { Line } from './types';
import { tl } from './tr';

/** OAuth client id shown to the player on Lichess's consent screen (Lichess needs no registration). */
export const LICHESS_CLIENT_ID = 'traynsko';

/** Games saved with an account use this player key prefix; guest names can never produce it. */
export const ACCOUNT_PREFIX = 'lichess:';
export const accountKey = (lichessId: string) => ACCOUNT_PREFIX + lichessId;

export interface UserInfo { id: string; name: string }

export interface Medal {
  fp: string;          // line fingerprint: colour + start position + moves (never the name)
  worldId: string;
  repId: string;
  repName: string;
  color: 'w' | 'b';
  event: string;
  white: string;
  black: string;
  plies: number;
  first: string;       // ISO date of the first perfect run
  last: string;        // ISO date of the latest perfect run
  count: number;       // perfect runs from move 1
  /** of those, the ones played in a game (Entrenar: the line, then the game against the bot): the card's colour.
   *  Netero alone unlocks it in greys. Missing on medals from before this was kept: worked out once from the saved games. */
  games?: number;
  /** ISO date of the first perfect run in a game */
  firstGame?: string;
}

const START4 = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -';

/** 53-bit string hash (cyrb53); two seeds give a 106-bit fingerprint. */
export function cyrb53(s: string, seed: number): string {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36).padStart(11, '0');
}

/**
 * Identity of a line for medals: the side you play, the start position and the moves.
 * Renaming a line keeps its medal; changing a move makes it a different line.
 */
export function lineFingerprint(color: 'w' | 'b', line: Pick<Line, 'fen' | 'uci'>): string {
  const fen4 = (line.fen ?? '').trim().split(/\s+/).slice(0, 4).join(' ');
  const start = !fen4 || fen4 === START4 ? '' : fen4;
  const moves = line.uci.trim().split(/\s+/).join(' ');
  const key = `${color}|${start}|${moves}`;
  return cyrb53(key, 1) + cyrb53(key, 7);
}

/**
 * The Atlas's legendary cards (in place of rarity), each with a metal border: silver for the 3 lines the opponent plays most, then, among the rest,
 * gold for the 3 strongest — the opponent's strongest: the worst final score for the player, the most critical,
 * where attention is most needed — then, among what is left, bronze for the 3 longest. Ties go by frequency, then strength, then length (more moves weigh more), then the order given. A line
 * without a chance can't be silver, nor one without a score gold; and with no chances at all (the repertoire was
 * never depurated) there are no medals: bronze alone would move once silver and gold are known.
 */
export type Metal = 'plata' | 'oro' | 'bronce';
export const METALS: Metal[] = ['plata', 'oro', 'bronce'];
export const METAL: Record<Metal, { label: string; what: string }> = {
  plata: { label: tl('Plata'), what: tl('las 3 que más te jugarán') },
  oro: { label: tl('Oro'), what: tl('las 3 más fuertes del rival') },
  bronce: { label: tl('Bronce'), what: tl('las 3 más largas') },
};
/** How many lines get each medal. */
export const PER_METAL = 3;

/** Each line's medal (aligned; null for none): `p` its chance, `e` its final score (centipawns, the player's side: the lower, the stronger for the opponent), `plies` its length. */
export function metals(xs: { p?: number | null; e?: number | null; plies: number }[], per = PER_METAL): (Metal | null)[] {
  const num = (v: number | null | undefined) => (typeof v === 'number' && isFinite(v) ? v : -Infinity);
  // strength: the opponent's, so the player's score turned round
  const val = { p: (i: number) => num(xs[i].p), e: (i: number) => num(typeof xs[i].e === 'number' ? -(xs[i].e as number) : null), n: (i: number) => xs[i].plies };
  type K = keyof typeof val;
  const by = (...ks: K[]) => (a: number, b: number) => {
    for (const k of ks) {
      const x = val[k](a), y = val[k](b);
      if (x !== y) return y > x ? 1 : -1;
    }
    return a - b;
  };
  const out: (Metal | null)[] = xs.map(() => null);
  if (!xs.some((_, i) => val.p(i) > -Infinity)) return out;
  const award = (metal: Metal, order: (a: number, b: number) => number, ok: (i: number) => boolean) => {
    xs.map((_, i) => i).filter((i) => out[i] === null && ok(i)).sort(order).slice(0, per).forEach((i) => (out[i] = metal));
  };
  award('plata', by('p', 'e', 'n'), (i) => val.p(i) > -Infinity);
  award('oro', by('e', 'p', 'n'), (i) => val.e(i) > -Infinity);
  award('bronce', by('n', 'p', 'e'), () => true);
  return out;
}

/**
 * The Atlas's own numbering, like a Pokédex: the lines of a chapter as a tree of moves, read branch by branch, the
 * branches the opponent plays most first (the sum of their lines' chances; unknown chances count 0, and then the
 * order of the file decides). Lines of one family sit next to each other. Also, for each line, the ply where it
 * leaves the others (0 for a line alone).
 */
export function dexOrder(lines: { fen?: string; uci: string }[], chances: (number | null | undefined)[] = []): { order: number[]; diverge: number[] } {
  type Node = { kids: Map<string, Node>; lines: number[]; weight: number; first: number };
  const root: Node = { kids: new Map(), lines: [], weight: 0, first: 0 };
  const moves = lines.map((l) => [`@${l.fen ?? ''}`, ...l.uci.trim().split(/\s+/).filter(Boolean)]);
  moves.forEach((ms, i) => {
    const w = typeof chances[i] === 'number' && isFinite(chances[i] as number) ? (chances[i] as number) : 0;
    let n = root;
    n.weight += w;
    for (const m of ms) {
      let k = n.kids.get(m);
      if (!k) n.kids.set(m, (k = { kids: new Map(), lines: [], weight: 0, first: i }));
      k.weight += w;
      n = k;
    }
    n.lines.push(i);
  });
  const order: number[] = [];
  const walk = (n: Node) => {
    order.push(...n.lines);
    [...n.kids.values()].sort((a, b) => b.weight - a.weight || a.first - b.first).forEach(walk);
  };
  walk(root);
  // where each line leaves its neighbours in move order (the moves it shares with the closest one, +1 for the start)
  const diverge = moves.map((ms, i) => {
    let best = 0;
    moves.forEach((o, j) => {
      if (j === i) return;
      let k = 0;
      while (k < ms.length && k < o.length && ms[k] === o[k]) k++;
      best = Math.max(best, k);
    });
    return Math.max(0, best - 1);
  });
  return { order, diverge };
}
