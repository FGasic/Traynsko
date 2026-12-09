/** Accounts and medals: shared by the browser app and the server. */
import type { Line } from './types';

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
 * A card's rarity in the Atlas: how often the opponent goes into its line (its chance from the repertoire's door,
 * worked out by the «Depuración»), compared with the other lines of the same repertoire — long lines are all
 * unlikely in absolute terms, so the tiers go by rank, like a pack of cards: the likeliest half are common, then
 * a quarter rare, then epic, and the last 8 % legendary. The rarer, the harder to come across, and the more it is
 * worth having.
 */
export type Rarity = 'comun' | 'rara' | 'epica' | 'legendaria';
export const RARITY: Record<Rarity, { label: string; upTo: number }> = {
  comun: { label: 'Común', upTo: 0.5 },
  rara: { label: 'Rara', upTo: 0.75 },
  epica: { label: 'Épica', upTo: 0.92 },
  legendaria: { label: 'Legendaria', upTo: 1 },
};
export const RARITIES: Rarity[] = ['comun', 'rara', 'epica', 'legendaria'];

/** The rarity of each chance (aligned; null without one: not depurated yet, or out of the analysis). */
export function rarities(ps: (number | null | undefined)[]): (Rarity | null)[] {
  const known = ps.filter((p): p is number => typeof p === 'number' && isFinite(p)).sort((a, b) => b - a);
  return ps.map((p) => {
    if (typeof p !== 'number' || !isFinite(p)) return null;
    // the place of the first line as likely as this one (equal chances, equal rarity)
    const q = known.indexOf(p) / known.length;
    return RARITIES.find((r) => q < RARITY[r].upTo) ?? 'legendaria';
  });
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
