/**
 * Progreso: how well each line is remembered, shared by the browser app and its tests.
 *
 * A line has a single clock: the days since its last clean attempt (the latest of what Netero and the games
 * recorded, and the day of its emblem). Two thresholds read it: after `coldDays` the line is «fría» and stops
 * counting as dominated; after `reviewDays` its card asks to be reviewed (it keeps its colour and its place in the
 * collection, but loses its hologram). The Dominio is the weight of the lines still dominated.
 *
 * The charts (fase 3): the Netero trend (a nota per session of a whole scope, with its precision and rhythm), the
 * Level of the Campaign, and the calendar of days with activity.
 */
import { daysBetween, lastClean, topKey, validDay, type Attempt, type NeteroDevice, type ScopeKind, type SessionEntry } from './netero';
import { addDays, truceDays, type CampaignEntry, type CampaignResult, type CampaignState, type Streak } from './campaign';

export const PROGRESS = {
  /** a line is «dominada» up to this many days after its last clean attempt (provisional: calibrate with real use) */
  coldDays: 30,
  /** after this many days (3 months) a card asks to be reviewed */
  reviewDays: 90,
  /** a chart needs at least this many points */
  chartMin: 3,
  /** weeks the calendar shows */
  calendarWeeks: 12,
  /** sessions shown at the end of a session to compare it with (this one included) */
  compareMax: 10,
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

/**
 * A won line's clock: the later of its last clean attempt and the day of its emblem (which also covers what was won
 * before Progreso). Null without an emblem for the line as it is now (never won, or changed since).
 */
export function lineClock(medalLast: string | null | undefined, attempts: Attempt[] | undefined): string | null {
  if (!medalLast) return null;
  return clockDay(lastClean(attempts), dayOf(medalLast));
}

/** The lines due for review (gone cold or to review), the longest without a clean attempt first. */
export function dueKeys(lines: { key: string; clock: string | null }[], today: string): string[] {
  const seen = new Set<string>();
  return lines
    .map((l, i) => ({ ...l, i, st: lineState(l.clock, today) }))
    .filter((l) => (l.st === 'cold' || l.st === 'review') && !seen.has(l.key) && (seen.add(l.key), true))
    .sort((a, b) => (a.clock! < b.clock! ? -1 : a.clock! > b.clock! ? 1 : a.i - b.i))
    .map((l) => l.key);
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

/* ---------------- Tendencia: Netero ---------------- */

/** The whole scope a trend is about. */
export interface TrendScope { kind: ScopeKind; id: string }

/** One session of a whole scope, as the chart draws it. P and R are 0..1; the nota is 0..100. */
export interface TrendPoint {
  day: string;
  at: string;
  nota: number;
  precision: number;
  ritmo: number;
  device: NeteroDevice;
  fp: string;
  /** mean thinking time per move (ms); null in sessions saved before it was kept */
  meanMs: number | null;
  /** it beat every earlier session of this exact content (the record at that moment) */
  record: boolean;
  /** its time per move beat every earlier session of this exact content that had one */
  fastest: boolean;
  /** the content of the scope changed since the previous point: the chart marks it with a vertical line */
  change: boolean;
}

/** The scopes that have sessions that count, in the order they first appear. */
export function trendScopes(sessions: SessionEntry[]): TrendScope[] {
  const seen = new Set<string>();
  const out: TrendScope[] = [];
  for (const s of sessions) {
    if (!s.scope || !s.fp) continue;
    const k = `${s.scope.kind}:${s.scope.id}`;
    if (!seen.has(k)) { seen.add(k); out.push({ kind: s.scope.kind, id: s.scope.id }); }
  }
  return out;
}

/**
 * The sessions of a scope that count for its trend: the ones that could set a record (the whole scope, every line
 * active), oldest first, from one device or both. A record is marked as the server decides it: a strictly higher nota
 * than any earlier session of the same content, whatever the device, so the marks do not move with the filter.
 */
export function trendPoints(sessions: SessionEntry[], scope: TrendScope, device: NeteroDevice | 'all' = 'all'): TrendPoint[] {
  const best = new Map<string, number>();
  const quick = new Map<string, number>();
  const all: TrendPoint[] = [];
  for (const s of sessions) {
    if (!s.scope || !s.fp || !validDay(s.day)) continue;
    const key = topKey(s.scope.kind, s.fp);
    const top = best.get(key);
    const record = top === undefined || s.nota > top;
    if (record) best.set(key, s.nota);
    const meanMs = typeof s.meanMs === 'number' && isFinite(s.meanMs) && s.meanMs >= 0 ? s.meanMs : null;
    const q = quick.get(key);
    const fastest = meanMs !== null && (q === undefined || meanMs < q);
    if (fastest) quick.set(key, meanMs!);
    if (s.scope.kind !== scope.kind || s.scope.id !== scope.id) continue;
    all.push({ day: s.day, at: s.at, nota: s.nota, precision: s.precision, ritmo: s.ritmo, meanMs, device: s.device, fp: s.fp, record, fastest, change: false });
  }
  const shown = device === 'all' ? all : all.filter((p) => p.device === device);
  return shown.map((p, i) => ({ ...p, change: i > 0 && shown[i - 1].fp !== p.fp }));
}

/** The points that have a time per move, with the content changes marked again among them (the time chart). */
export function timedPoints(pts: TrendPoint[]): TrendPoint[] {
  const t = pts.filter((p) => p.meanMs !== null);
  return t.map((p, i) => ({ ...p, change: i > 0 && t[i - 1].fp !== p.fp }));
}

/**
 * The sessions to compare one with: the same scope, the same content and the same device (times are not comparable
 * between a phone and a computer), oldest first, the latest `max` (the session itself is the last one once saved).
 */
export function comparable(sessions: SessionEntry[], e: Pick<SessionEntry, 'scope' | 'fp' | 'device'>, max: number = PROGRESS.compareMax): SessionEntry[] {
  if (!e.scope || !e.fp) return [];
  return sessions.filter((s) => s.scope && s.fp === e.fp && s.scope.kind === e.scope!.kind && s.scope.id === e.scope!.id && s.device === e.device).slice(-max);
}

/** How many sessions a chart still needs (0: it can be drawn). */
export const chartMissing = (n: number) => Math.max(0, PROGRESS.chartMin - n);

/* ---------------- Tendencia: the Level of the Campaign ---------------- */

/** The rival's Level over the games kept: the Level before the first one, then after each game. */
export interface LevelPoint { day: string; level: number; result: CampaignResult | null }
export interface LevelTrend {
  points: LevelPoint[];
  start: number;
  max: number;
  /** the history is capped: older games are gone, so the first point is not where the Campaign began */
  truncated: boolean;
  /** the last ten games, oldest first */
  last: CampaignEntry[];
}

export function levelTrend(c: CampaignState | null, historyMax: number): LevelTrend | null {
  if (!c || !c.history.length) return null;
  const h = c.history;
  const points: LevelPoint[] = [{ day: h[0].day, level: h[0].level, result: null }, ...h.map((e) => ({ day: e.day, level: e.after, result: e.result }))];
  return { points, start: c.start, max: c.max, truncated: h.length >= historyMax, last: h.slice(-10) };
}

/* ---------------- Hábito: the calendar ---------------- */

/** What a day was: a Campaign that added to the streak, a day a truce saved, or other Netero practice. */
export type HabitKind = 'streak' | 'truce' | 'practice';

/**
 * Each day with activity and what it was. A day that added to the streak wins over a truce (it cannot be both) and over
 * practice; a truce wins over practice. `streakDays` and `history` both tell the days that counted (the streak's list
 * only exists from Progreso on; the history is per repertoire and capped).
 */
export function habitDays(input: { streak: Streak | null; history: CampaignEntry[] | undefined; sessions: SessionEntry[] | undefined; today: string }): Map<string, HabitKind> {
  const out = new Map<string, HabitKind>();
  const put = (d: string | undefined, k: HabitKind) => { if (validDay(d) && !out.has(d) ) out.set(d, k); };
  const st = input.streak;
  for (const d of st?.days ?? []) put(d, 'streak');
  for (const e of input.history ?? []) if (e.counted) put(e.day, 'streak');
  // the streak's last day always counts, even if its list does not hold it (a streak from before Progreso)
  if (st?.last && st.cur > 0) put(st.last, 'streak');
  for (const d of st?.covered ?? []) put(d, 'truce');
  // truces about to be spent (days missed since the last Campaign) show too, as the streak will read them today
  if (st) for (const d of truceDays(st, input.today)) put(d, 'truce');
  for (const s of input.sessions ?? []) put(s.day, 'practice');
  return out;
}

/** The calendar's days, week after week (Monday first), `weeks` weeks ending with the one that holds `today`. */
export function calendarDays(today: string, weeks: number = PROGRESS.calendarWeeks): string[] {
  if (!validDay(today)) return [];
  const [y, m, d] = today.split('-').map(Number);
  const dow = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7; // Monday = 0
  const first = addDays(today, -dow - (weeks - 1) * 7);
  return Array.from({ length: weeks * 7 }, (_, i) => addDays(first, i));
}

/** The streak's days the calendar can count in a window (for a caption). */
export function habitCounts(days: Map<string, HabitKind>, window: string[], today: string) {
  const c = { streak: 0, truce: 0, practice: 0 };
  for (const d of window) { const k = d <= today ? days.get(d) : undefined; if (k) c[k]++; }
  return c;
}
