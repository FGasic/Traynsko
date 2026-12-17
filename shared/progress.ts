/**
 * Progreso: how well each line is remembered, shared by the browser app and its tests.
 *
 * A line has a single clock: the days since its last clean attempt (the latest of what Netero and the games
 * recorded, and the day of its emblem). Two thresholds read it: after `coldDays` the line is «fría» and stops
 * counting as dominated; after `reviewDays` its card asks to be reviewed (it keeps its colour and its place in the
 * collection, but loses its hologram). The Dominio is the weight of the lines still dominated.
 */
import { daysBetween, validDay } from './netero';

export const PROGRESS = {
  /** a line is «dominada» up to this many days after its last clean attempt (provisional: calibrate with real use) */
  coldDays: 30,
  /** after this many days (3 months) a card asks to be reviewed */
  reviewDays: 90,
};

export type LineState = 'dominated' | 'cold' | 'review';

/** The day (YYYY-MM-DD) of an ISO date. */
export const dayOf = (iso: string) => iso.slice(0, 10);

/** The latest of some days (missing or invalid ones are ignored): the line's clock. */
export function clockDay(...days: (string | null | undefined)[]): string | null {
  let best: string | null = null;
  for (const d of days) if (validDay(d) && (best === null || d > best)) best = d;
  return best;
}

/** Whole days since the clock (never negative: a device a day ahead counts as today). */
export const daysSince = (last: string, today: string) => Math.max(0, daysBetween(last, today));

/** A line's state by its clock. Null: no clock, because the line was never won. */
export function lineState(last: string | null, today: string): LineState | null {
  if (!last || !validDay(last) || !validDay(today)) return null;
  const d = daysSince(last, today);
  return d <= PROGRESS.coldDays ? 'dominated' : d <= PROGRESS.reviewDays ? 'cold' : 'review';
}

/** A line as the Dominio sees it: its state (null: not won) and its weight in the repertoire (0..1, null without a chance). */
export interface Rated { state: LineState | null; share: number | null }

export interface Dominio {
  /** the part of the repertoire that is dominated (0..1) */
  value: number;
  /** the part gone cold (0..1) */
  cold: number;
  /** by weight in the repertoire; false when no line has a weight (never depurated): every line weighs the same */
  weighted: boolean;
  /** lines by state; `rest` are the ones never won (or changed since) */
  counts: { dominated: number; cold: number; review: number; rest: number; total: number };
}

/**
 * The Dominio: the weight of the dominated lines over the weight of all of them, so that it reads as «you master what
 * covers 62 % of the games you will face». A line without a weight (out of the analysis) carries none, unless no
 * line has one, and then they all weigh the same.
 */
export function dominio(lines: Rated[]): Dominio {
  const weighted = lines.some((l) => typeof l.share === 'number' && isFinite(l.share) && l.share > 0);
  const w = (l: Rated) => (weighted ? (typeof l.share === 'number' && isFinite(l.share) && l.share > 0 ? l.share : 0) : 1);
  const total = lines.reduce((n, l) => n + w(l), 0);
  const counts = { dominated: 0, cold: 0, review: 0, rest: 0, total: lines.length };
  let dom = 0, cold = 0;
  for (const l of lines) {
    if (l.state === 'dominated') { counts.dominated++; dom += w(l); }
    else if (l.state === 'cold') { counts.cold++; cold += w(l); }
    else if (l.state === 'review') counts.review++;
    else counts.rest++;
  }
  return { value: total > 0 ? dom / total : 0, cold: total > 0 ? cold / total : 0, weighted, counts };
}
