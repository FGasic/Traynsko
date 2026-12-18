/**
 * Who Trayner "is" in each game: a grandmaster drawn at random, as on Lichess when you are paired with a
 * stranger, and shown from the start of the game. The latest rivals are kept aside so the same name doesn't
 * come back soon. Shown with the bot's avatar and exported to PGN as "<name> (bot <elo>)": a homage, never the
 * player himself. The names come from scripts/build_rivals.py (every GM, no minors).
 */
import { RIVALS } from './rivalsData';

export { RIVALS };

/** How many recent rivals are kept aside (a quarter of the list: repeats stay rare but possible). */
export const RECENT_MAX = 500;

/** A rival not among the recent ones (any rival, if every name is recent). `rnd` in [0, 1). */
export function randomRival(recent: readonly string[], rnd: () => number = Math.random, names: readonly string[] = RIVALS): string {
  const skip = new Set(recent);
  const free = skip.size ? names.filter((n) => !skip.has(n)) : names;
  const from = free.length ? free : names;
  return from[Math.floor(rnd() * from.length)];
}

/** The recent list after playing `name`: newest first, at most RECENT_MAX. */
export const rememberRival = (recent: readonly string[], name: string) =>
  [name, ...recent.filter((n) => n !== name)].slice(0, RECENT_MAX);

/** Shorter forms of a rival's name for a strip with little room, from the most complete:
 *  «GM C. Henriquez Villagra» → «GM Henriquez Villagra» → «Henriquez Villagra» → «GM Henriquez» → «Henriquez».
 *  The first surname alone only when the name had initials (then every word left is a surname; in «GM Ding Liren»
 *  or «GM Aditya Mittal» the first word may be a given name). Nothing for a name with nothing to drop. */
export function shorterNames(name: string): string[] {
  const parts = name.trim().split(/\s+/);
  const title = parts.length > 1 && /^(GM|IM|FM|CM|WGM|WIM|WFM|WCM)$/.test(parts[0]) ? parts[0] : '';
  const rest = title ? parts.slice(1) : parts;
  const bare = rest.filter((w) => !/^(\p{Lu}\.)+$/u.test(w));
  const out: string[] = [];
  if (bare.length && bare.length < rest.length) out.push([title, ...bare].filter(Boolean).join(' '));
  if (title && bare.length) out.push(bare.join(' '));
  if (bare.length > 1 && bare.length < rest.length) { if (title) out.push(`${title} ${bare[0]}`); out.push(bare[0]); }
  return out.filter((x, i, all) => x !== name && all.indexOf(x) === i);
}
