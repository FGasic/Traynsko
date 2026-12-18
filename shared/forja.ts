/**
 * Forja: how hard a line is for the player. It reads the attempts Progreso keeps (one per line and Netero session,
 * plus clean games), so it needs no data of its own.
 *
 * Walking the attempts in order: a failure adds an ember (at most 3) and sets the clean days back to 0; a clean
 * attempt on a day not counted yet adds a clean day; after 3 clean days the line is forged and cools to 0.
 * Progreso measures forgetting (days since the last clean attempt); the Forja measures difficulty. They are two
 * axes of the same line, and neither replaces the other.
 */
import type { Attempt, AttemptLog } from './netero';

export const FORJA = {
  /** embers at most */
  maxHeat: 3,
  /** clean days (each on a different day) that forge a hot line */
  cleanDays: 3,
  /** a Forja session in Netero takes at most this many lines, the hottest first */
  session: 10,
};

export interface Heat {
  /** 0 (cold) to 3 embers */
  heat: number;
  /** clean days counted since the last failure (toward forging) */
  cleanDays: number;
  /** it was hot and the clean days forged it, and it has not failed since */
  forged: boolean;
  /** where it fails most (the ply of its failures, the latest on a tie); null without failures */
  burnsAt: number | null;
  /** the day of its latest failure, if any */
  lastFail: string | null;
}

export const COLD: Heat = { heat: 0, cleanDays: 0, forged: false, burnsAt: null, lastFail: null };

/** A line's heat, from its attempts (oldest first, as Progreso keeps them). */
export function heatOf(attempts: Attempt[] | undefined): Heat {
  if (!attempts || !attempts.length) return COLD;
  let heat = 0, clean = 0, forged = false;
  let lastCleanDay: string | null = null, lastFail: string | null = null;
  const plies = new Map<number, { n: number; at: number }>();
  attempts.forEach((a, i) => {
    if (a.ok === 0) {
      heat = Math.min(FORJA.maxHeat, heat + 1);
      clean = 0; lastCleanDay = null; forged = false; lastFail = a.d;
      if (typeof a.p === 'number') {
        const e = plies.get(a.p) ?? { n: 0, at: -1 };
        plies.set(a.p, { n: e.n + 1, at: i });
      }
      return;
    }
    if (heat === 0 || a.d === lastCleanDay) return;
    clean++; lastCleanDay = a.d;
    if (clean >= FORJA.cleanDays) { heat = 0; clean = 0; forged = true; }
  });
  let burnsAt: number | null = null, best = { n: 0, at: -1 };
  for (const [p, e] of plies) if (e.n > best.n || (e.n === best.n && e.at > best.at)) { burnsAt = p; best = e; }
  return { heat, cleanDays: clean, forged, burnsAt, lastFail };
}

/** Its latest attempt came out clean today: today's clean day is already counted, the next one is tomorrow. */
export function temperedToday(attempts: Attempt[] | undefined, today: string): boolean {
  const a = attempts?.[attempts.length - 1];
  return !!a && a.ok === 1 && a.d === today;
}

/** The hot lines, the hottest first (then the latest failure first): the Campaign takes them before anything else. */
export function hotKeys(log: AttemptLog | null | undefined): string[] {
  if (!log) return [];
  return Object.entries(log)
    .map(([k, a]) => ({ k, h: heatOf(a) }))
    .filter((x) => x.h.heat > 0)
    .sort((a, b) => b.h.heat - a.h.heat || (a.h.lastFail! < b.h.lastFail! ? 1 : a.h.lastFail! > b.h.lastFail! ? -1 : 0))
    .map((x) => x.k);
}

/** What one session did to the lines it touched: heated, cooled a step toward forging, or forged. */
export interface ForjaChange { heated: string[]; cooled: string[]; forged: string[] }

export function forjaChange(before: AttemptLog, after: AttemptLog, keys: string[]): ForjaChange {
  const out: ForjaChange = { heated: [], cooled: [], forged: [] };
  for (const k of new Set(keys)) {
    const a = heatOf(before[k]), b = heatOf(after[k]);
    if (b.heat > a.heat || (b.heat > 0 && b.lastFail !== a.lastFail)) out.heated.push(k);
    else if (b.forged && !a.forged) out.forged.push(k);
    else if (a.heat > 0 && b.heat > 0 && b.cleanDays > a.cleanDays) out.cooled.push(k);
  }
  return out;
}
