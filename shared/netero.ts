/**
 * Modo Netero: shared by the browser app (which plays the session) and the server (which keeps records,
 * best times per line, the queue of lines to review and the Top 3 of each scope).
 *
 * Principle: the retry is training, the first pass is the exam. Only the first appearance of each node
 * (a position where the player moves, with its expected move) counts towards the score.
 */
import { cyrb53, lineFingerprint } from './atlas';
import { lineKey } from './picks';
import type { Line } from './types';

export const NETERO = {
  /** Average thinking time per node that still scores 100 (provisional: calibrate with real sessions). */
  t100Ms: 2000,
  /** Versions kept per scope: the current record and a few previous ones. */
  keepVersions: 6,
  /** Lines remembered for review (most recent first). */
  queueMax: 200,
  /** Best times kept per person and repertoire. */
  bestMax: 6000,
  /** Autopilot (v1.1): a line skips its known start only if that covers at least this many of the player's moves. */
  autoMinMoves: 5,
  /** A node right at the first try plays itself in its next k − 1 appearances and is asked at the k-th, k drawn in this range once per pass. */
  pauseMin: 5,
  pauseMax: 9,
  /** A mandatory repetition starts this many of the player's moves before the first failed one. */
  repeatContext: 2,
  /** Progreso: attempts remembered per line (the most recent ones). */
  attemptsMax: 10,
  /** Progreso: lines that keep attempts per person and repertoire (the ones touched longest ago leave first). */
  attemptLinesMax: 1500,
  /** Progreso: sessions kept in the history per person and repertoire (the oldest leave first). */
  sessionsMax: 400,
};

/** `daily` is the retired daily Netero (older apps may still send it: practice). `campaign`: the memory phase of a Campaign.
 *  `review`: lines chosen in the Atlas (one card, or the ones to review): practice. */
export type NeteroMode = 'full' | 'daily' | 'errors' | 'campaign' | 'review' | 'forja';
export type NeteroDevice = 'movil' | 'pc';
export type ScopeKind = 'world' | 'rep';

/** What a full Netero covers: the whole repertoire, or one chapter. */
export interface NeteroScope { kind: ScopeKind; id: string; name: string }

export interface NeteroRecord {
  /** fingerprint of the scope's lines when the record was set: a change of content starts a new version */
  fp: string;
  scope: NeteroScope;
  nota: number;
  precision: number;
  ritmo: number;
  nodes: number;
  firstTry: number;
  thinkMs: number;
  totalMs: number;
  fails: number;
  lines: number;
  date: string;
  device: NeteroDevice;
}

/** One place in a Top 3 (a person's best nota in a scope). */
export interface TopEntry { id: string; name: string; nota: number; device: NeteroDevice; date: string }
export const topKey = (kind: ScopeKind, fp: string) => `${kind}:${fp}`;

/** Everything Netero keeps for one person in one repertoire, and the repertoire's Top 3 lists. */
export interface NeteroState {
  records: NeteroRecord[];
  /** best average time per move on a line's first pass (ms), by line key */
  best: Record<string, number>;
  /** line keys with recent fails, most recent first: the Campaign takes them first */
  queue: string[];
  /** by `topKey(kind, fp)`: the best three people (who show in rankings), and how many have a nota there */
  tops: Record<string, { top: TopEntry[]; n: number }>;
}

/** A finished session, as the app sends it. */
export interface NeteroSummary {
  mode: NeteroMode;
  scope: NeteroScope | null;
  fp: string | null;
  /** every line of the scope was active: the session may set a record */
  eligible: boolean;
  nodes: number;
  firstTry: number;
  thinkMs: number;
  totalMs: number;
  fails: number;
  lines: number;
  device: NeteroDevice;
  /** the player's local date (YYYY-MM-DD) */
  day: string;
  /** average ms per move on each line's first pass */
  lineMs: { k: string; ms: number }[];
  /** lines with any fail in this session */
  failed: string[];
  /** lines completed without errors on their first pass */
  clean: string[];
  /** Progreso: where each failed line first went wrong (ply of the first wrong move; 0 is the line's first move). Older apps send none. */
  failedAt: { k: string; p: number }[];
}

export interface Score { precision: number; ritmo: number; nota: number }

/** Nota = 100 × P × R, with P = nodes right at the first try / nodes, R = min(1, t₁₀₀ / mean time per node). */
export function neteroScore(nodes: number, firstTry: number, thinkMs: number, t100 = NETERO.t100Ms): Score {
  if (nodes <= 0) return { precision: 0, ritmo: 0, nota: 0 };
  const precision = Math.max(0, Math.min(1, firstTry / nodes));
  const mean = Math.max(0, thinkMs) / nodes;
  const ritmo = mean <= 0 ? 1 : Math.min(1, t100 / mean);
  return { precision, ritmo, nota: 100 * precision * ritmo };
}

/** Shown as a whole number; compared unrounded. */
export const notaText = (n: number) => String(Math.round(n));

/** Every line of the repertoire (or of one chapter), once each (the same moves in two chapters count once). */
export function scopeLines<R extends { id: string; color: 'w' | 'b'; lines: Line[] }>(reps: R[], scope: { kind: ScopeKind; id: string } | null): { key: string; rep: R; line: Line }[] {
  const seen = new Set<string>();
  const out: { key: string; rep: R; line: Line }[] = [];
  for (const rep of reps) {
    if (scope?.kind === 'rep' && rep.id !== scope.id) continue;
    for (const line of rep.lines) {
      const key = lineKey(line);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ key, rep, line });
    }
  }
  return out;
}

/**
 * Identity of a scope's content: the fingerprints of its lines (side + start + moves), in any order.
 * Renaming keeps it; adding, removing or changing a line gives a new one.
 */
export function scopeFingerprint(lines: { color: 'w' | 'b'; line: Pick<Line, 'fen' | 'uci'> }[]): string {
  const fps = [...new Set(lines.map((x) => lineFingerprint(x.color, x.line)))].sort().join(',');
  return cyrb53(fps, 3) + cyrb53(fps, 5);
}

/* ---------------- days ---------------- */

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
export function validDay(s: unknown): s is string {
  if (typeof s !== 'string') return false;
  const m = DAY.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}
const dayNum = (s: string) => { const m = DAY.exec(s)!; return Math.round(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 864e5); };
/** Whole days from `a` to `b`. */
export const daysBetween = (a: string, b: string) => dayNum(b) - dayNum(a);
/** The local date of a moment, as YYYY-MM-DD. */
export function localDay(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/* ---------------- records ---------------- */

const sameScope = (a: NeteroScope, b: NeteroScope) => a.kind === b.kind && (a.id === b.id || (a.kind === 'rep' && a.name === b.name));

/** The record for this exact content, and the latest one of a previous version of the same scope. */
export function recordFor(records: NeteroRecord[], scope: NeteroScope, fp: string): { current: NeteroRecord | null; previous: NeteroRecord | null } {
  const current = records.find((r) => r.fp === fp && r.scope.kind === scope.kind) ?? null;
  const previous = records
    .filter((r) => r.fp !== fp && sameScope(r.scope, scope))
    .sort((a, b) => b.date.localeCompare(a.date))[0] ?? null;
  return { current, previous };
}

/**
 * Store a session's result. A record is replaced only by a strictly higher nota (unrounded); a new content
 * fingerprint starts a new version. Old versions beyond `keepVersions` per scope are dropped.
 */
export function applyRecord(records: NeteroRecord[], rec: NeteroRecord): { records: NeteroRecord[]; isRecord: boolean; prev: NeteroRecord | null } {
  const i = records.findIndex((r) => r.fp === rec.fp && r.scope.kind === rec.scope.kind);
  const prev = i >= 0 ? records[i] : null;
  if (prev && rec.nota <= prev.nota) return { records, isRecord: false, prev };
  const next = records.filter((_, j) => j !== i);
  next.push(rec);
  // keep a few versions per scope (most recent first)
  const kept: NeteroRecord[] = [];
  const sorted = [...next].sort((a, b) => b.date.localeCompare(a.date));
  for (const r of sorted) {
    if (kept.filter((k) => sameScope(k.scope, r.scope)).length < NETERO.keepVersions) kept.push(r);
  }
  return { records: kept, isRecord: true, prev };
}

/** New queue of lines to review: this session's failed lines first; lines done cleanly leave it. */
export function nextQueue(queue: string[], failed: string[], clean: string[]): string[] {
  const out = new Set<string>(failed);
  const drop = new Set(clean);
  for (const k of queue) if (!drop.has(k)) out.add(k);
  return [...out].slice(0, NETERO.queueMax);
}

/* ---------------- Progreso: attempts per line, and the history of sessions ---------------- */

/**
 * A line's first attempt in a session (Netero), or a game that played it from the first move without errors.
 * Only the first attempt of each session counts: the retries are training.
 */
export interface Attempt {
  /** the player's local date (a game: the server's date) */
  d: string;
  /** 1: the line came out clean from the first move; 0: it failed */
  ok: 0 | 1;
  /** a failure: the ply of the first wrong move (0 is the line's first move) */
  p?: number;
}

/** Attempts by line key, oldest first. */
export type AttemptLog = Record<string, Attempt[]>;

/** One finished Netero session, for the progress charts. */
export interface SessionEntry {
  day: string;
  at: string;
  mode: NeteroMode;
  /** only when the session covered a whole scope as it is now on the server (the ones the charts use) */
  scope?: { kind: ScopeKind; id: string };
  fp?: string;
  device: NeteroDevice;
  nota: number;
  precision: number;
  ritmo: number;
  fails: number;
  lines: number;
  totalMs: number;
  /** mean thinking time per move on first passes (ms): the real pace, which R stops showing below t₁₀₀. Absent in older entries. */
  meanMs?: number;
}

/** What Progreso keeps for one person in one repertoire, apart from the records. */
export interface NeteroLog { v: 1; lines: AttemptLog; sessions: SessionEntry[] }
export const emptyLog = (): NeteroLog => ({ v: 1, lines: {}, sessions: [] });

/** Add attempts (in order) to the log, keeping the last `attemptsMax` per line and `attemptLinesMax` lines. */
export function addAttempts(log: AttemptLog, add: { k: string; a: Attempt }[]): AttemptLog {
  const out: AttemptLog = { ...log };
  for (const { k, a } of add) out[k] = [...(out[k] ?? []), a].slice(-NETERO.attemptsMax);
  const ks = Object.keys(out);
  if (ks.length > NETERO.attemptLinesMax) {
    const touched = (k: string) => out[k][out[k].length - 1].d;
    ks.sort((x, y) => touched(x).localeCompare(touched(y)));
    for (const k of ks.slice(0, ks.length - NETERO.attemptLinesMax)) delete out[k];
  }
  return out;
}

/** The attempts of a finished session: its clean lines, and its failed ones (with where they failed). */
export function sessionAttempts(s: Pick<NeteroSummary, 'day' | 'clean' | 'failed' | 'failedAt'>): { k: string; a: Attempt }[] {
  const clean = new Set(s.clean);
  const at = new Map(s.failedAt.map((f) => [f.k, f.p]));
  const out: { k: string; a: Attempt }[] = s.clean.map((k) => ({ k, a: { d: s.day, ok: 1 as const } }));
  for (const k of s.failed) {
    if (clean.has(k)) continue;
    const p = at.get(k);
    out.push({ k, a: { d: s.day, ok: 0 as const, ...(p !== undefined ? { p } : {}) } });
  }
  return out;
}

/** The day of a line's latest clean attempt (null: none remembered). */
export function lastClean(attempts: Attempt[] | undefined): string | null {
  if (!attempts) return null;
  for (let i = attempts.length - 1; i >= 0; i--) if (attempts[i].ok === 1) return attempts[i].d;
  return null;
}

/** Append a session to the history, keeping the last `sessionsMax`. */
export const addSession = (sessions: SessionEntry[], e: SessionEntry): SessionEntry[] => [...sessions, e].slice(-NETERO.sessionsMax);

/** Best average per line: lower is better. */
export function nextBest(best: Record<string, number>, lineMs: { k: string; ms: number }[]): Record<string, number> {
  const out = { ...best };
  for (const { k, ms } of lineMs) if (!(k in out) || ms < out[k]) out[k] = ms;
  const keys = Object.keys(out);
  if (keys.length > NETERO.bestMax) for (const k of keys.slice(0, keys.length - NETERO.bestMax)) delete out[k];
  return out;
}

/** A person's entry in a scope's table: kept only if it beats their previous best. */
export function updateTop(table: Record<string, Omit<TopEntry, 'id'>>, id: string, e: Omit<TopEntry, 'id'>): { table: Record<string, Omit<TopEntry, 'id'>>; changed: boolean } {
  const prev = table[id];
  if (prev && prev.nota >= e.nota) return { table, changed: false };
  return { table: { ...table, [id]: e }, changed: true };
}

/** The visible Top 3 of a table: people who hide from rankings are left out (and not counted). */
export function topOf(table: Record<string, Omit<TopEntry, 'id'>>, hidden: Set<string>): { top: TopEntry[]; n: number } {
  const all = Object.entries(table).filter(([id]) => !hidden.has(id)).map(([id, e]) => ({ id, ...e }));
  all.sort((a, b) => b.nota - a.nota || a.date.localeCompare(b.date));
  return { top: all.slice(0, 3), n: all.length };
}

/* ---------------- untrusted input ---------------- */

const KEY = /^[0-9a-z]{6,16}$/;
const FP = /^[0-9a-z]{16,32}$/;
const ID = /^[0-9A-Za-z_-]{1,40}$/;
const MODES = new Set<NeteroMode>(['full', 'daily', 'errors', 'campaign', 'review', 'forja']);
const int = (v: unknown, min: number, max: number) => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? Math.round(v) : null);
const keys = (v: unknown, max: number) => (Array.isArray(v) && v.length <= max && v.every((k) => typeof k === 'string' && KEY.test(k)) ? [...new Set(v as string[])] : null);

/** Validate a session sent by the app. Returns null when unusable. */
export function cleanSummary(raw: unknown): NeteroSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (!MODES.has(r.mode as NeteroMode)) return null;
  const mode = r.mode as NeteroMode;
  let scope: NeteroScope | null = null;
  if (mode === 'full') {
    const s = r.scope as Record<string, unknown> | null;
    if (!s || (s.kind !== 'world' && s.kind !== 'rep') || typeof s.id !== 'string' || !ID.test(s.id) || typeof s.name !== 'string') return null;
    scope = { kind: s.kind, id: s.id, name: s.name.trim().slice(0, 120) };
  }
  const fp = typeof r.fp === 'string' && FP.test(r.fp) ? r.fp : null;
  const nodes = int(r.nodes, 1, 100_000);
  const firstTry = int(r.firstTry, 0, 100_000);
  const thinkMs = int(r.thinkMs, 0, 1e9);
  const totalMs = int(r.totalMs, 0, 1e9);
  const fails = int(r.fails, 0, 1e6);
  const lines = int(r.lines, 1, 10_000);
  if (nodes === null || firstTry === null || thinkMs === null || totalMs === null || fails === null || lines === null || firstTry > nodes) return null;
  if (!validDay(r.day)) return null;
  const failed = keys(r.failed, 10_000);
  const clean = keys(r.clean, 10_000);
  if (!failed || !clean) return null;
  // where each failed line went wrong: optional (older apps send none), and anything malformed is left out
  const failedAt: { k: string; p: number }[] = [];
  if (Array.isArray(r.failedAt) && r.failedAt.length <= 10_000) {
    const failedSet = new Set(failed);
    for (const x of r.failedAt as unknown[]) {
      const o = x as Record<string, unknown>;
      const p = int(o?.p, 0, 1000);
      if (o && typeof o.k === 'string' && failedSet.has(o.k) && p !== null) failedAt.push({ k: o.k, p });
    }
  }
  if (!Array.isArray(r.lineMs) || r.lineMs.length > 10_000) return null;
  const lineMs: { k: string; ms: number }[] = [];
  for (const x of r.lineMs as unknown[]) {
    const o = x as Record<string, unknown>;
    const ms = int(o?.ms, 0, 1e8);
    if (!o || typeof o.k !== 'string' || !KEY.test(o.k) || ms === null) return null;
    lineMs.push({ k: o.k, ms });
  }
  return {
    mode, scope, fp, eligible: mode === 'full' && r.eligible === true && !!fp,
    nodes, firstTry, thinkMs, totalMs, fails, lines,
    device: r.device === 'movil' ? 'movil' : 'pc',
    day: r.day as string, lineMs, failed, clean, failedAt,
  };
}
