/**
 * Finales: what an account has proved. Shared by the browser app and the server (kept per account, not per repertoire).
 * Two devices are merged, never overwritten: the best of each square, map and round stays.
 */
import { ENDING_CASES, ENDING_MAPS } from './endingsData';

/** 1: proved without a slip; 2: with some */
export type Proof = 1 | 2;
export interface MapProgress {
  /** squares proved since the fog last came down (square 0–63 → how) */
  p: Record<string, Proof>;
  /** times the fog was put back: the newer round of a map wins over the older one */
  n: number;
  /** the map was cleared at least once; the fewest squares it took */
  best?: number;
}
export interface EndingsDoc {
  v: 1;
  maps: Record<string, MapProgress>;
  cases: Record<string, Proof>;
  /** best Relámpago round: right answers and seconds */
  flash?: [number, number];
}

export const FLASH_SIZE = 8;
export const emptyEndings = (): EndingsDoc => ({ v: 1, maps: {}, cases: {} });

const isProof = (x: unknown): x is Proof => x === 1 || x === 2;
const whole = (x: unknown, lo: number, hi: number): x is number => typeof x === 'number' && Number.isInteger(x) && x >= lo && x <= hi;

/** Validate untrusted input (a request body, or a copy on the device): what is not known is dropped. */
export function cleanEndings(raw: unknown): EndingsDoc | null {
  if (!raw || typeof raw !== 'object' || (raw as { v?: unknown }).v !== 1) return null;
  const r = raw as Record<string, unknown>, out = emptyEndings();
  const maps = r.maps && typeof r.maps === 'object' ? (r.maps as Record<string, unknown>) : {};
  for (const m of ENDING_MAPS) {
    const x = maps[m.id] as Record<string, unknown> | undefined;
    if (!x || typeof x !== 'object') continue;
    const p: Record<string, Proof> = {};
    const src = x.p && typeof x.p === 'object' ? (x.p as Record<string, unknown>) : {};
    for (let q = 0; q < 64; q++) { const z = src[q]; if (m.sq[q] !== '.' && isProof(z)) p[q] = z; }
    const d: MapProgress = { p, n: whole(x.n, 0, 1e6) ? x.n : 0 };
    if (whole(x.best, 1, 64)) d.best = x.best;
    if (Object.keys(p).length || d.n || d.best) out.maps[m.id] = d;
  }
  const cases = r.cases && typeof r.cases === 'object' ? (r.cases as Record<string, unknown>) : {};
  for (const c of ENDING_CASES) { const z = cases[c.id]; if (isProof(z)) out.cases[c.id] = z; }
  if (Array.isArray(r.flash) && whole(r.flash[0], 0, FLASH_SIZE) && whole(r.flash[1], 0, 36000)) out.flash = [r.flash[0], r.flash[1]];
  return out;
}

export const betterFlash = (a: [number, number] | undefined, b: [number, number] | undefined) =>
  !a ? b : !b ? a : b[0] > a[0] || (b[0] === a[0] && b[1] < a[1]) ? b : a;

export function mergeEndings(a: EndingsDoc, b: EndingsDoc): EndingsDoc {
  const best = (x?: Proof, y?: Proof) => Math.min(x ?? 3, y ?? 3) as Proof;
  const out = emptyEndings();
  for (const id of new Set([...Object.keys(a.maps), ...Object.keys(b.maps)])) {
    const x = a.maps[id], y = b.maps[id];
    if (!x || !y) { out.maps[id] = x ?? y; continue; }
    const p: Record<string, Proof> = {};
    if (x.n === y.n) for (const q of new Set([...Object.keys(x.p), ...Object.keys(y.p)])) p[q] = best(x.p[q], y.p[q]);
    else Object.assign(p, x.n > y.n ? x.p : y.p);
    const b_ = Math.min(x.best ?? 99, y.best ?? 99);
    out.maps[id] = { p, n: Math.max(x.n, y.n), ...(b_ < 99 ? { best: b_ } : {}) };
  }
  for (const id of new Set([...Object.keys(a.cases), ...Object.keys(b.cases)])) out.cases[id] = best(a.cases[id], b.cases[id]);
  const f = betterFlash(a.flash, b.flash);
  if (f) out.flash = f;
  return out;
}

/* ---------- the fog ---------- */
export const kingSteps = (a: number, b: number) => Math.max(Math.abs((a & 7) - (b & 7)), Math.abs((a >> 3) - (b >> 3)));
/** A square on the frontier: the result changes two steps away or closer. */
export function onFrontier(sq: string, q: number): boolean {
  for (let x = 0; x < 64; x++) if (sq[x] !== '.' && sq[x] !== sq[q] && kingSteps(x, q) <= 2) return true;
  return false;
}
/** The squares of a map clear of fog. */
export function cleared(map: { sq: string; clear?: [number, number] }, p: Record<string, Proof> | undefined): Set<number> {
  const out = new Set<number>(), [far, edge] = map.clear ?? [2, 3];
  for (const k of Object.keys(p ?? {})) {
    const q = Number(k);
    if (map.sq[q] === '.') continue;
    const d = onFrontier(map.sq, q) ? edge : far;
    for (let x = 0; x < 64; x++) if (map.sq[x] !== '.' && kingSteps(x, q) <= d) out.add(x);
  }
  return out;
}
export const mapSize = (sq: string) => [...sq].filter((c) => c !== '.').length;

/* ---------- Relámpago ---------- */
export interface FlashItem { map: string; q: number; wins: boolean }
/** A round over the maps already cleared: half and half, mostly next to the frontier, no square twice. */
export function flashRound(ids: string[], rnd: () => number = Math.random, size = FLASH_SIZE): FlashItem[] {
  const maps = ENDING_MAPS.filter((m) => ids.includes(m.id)), out: FlashItem[] = [], used = new Set<string>();
  if (!maps.length) return out;
  const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
  for (let i = 0; out.length < size && i < 600; i++) {
    const m = pick(maps), want = rnd() < 0.5 ? 'w' : 'h';
    let pool = [...Array(64).keys()].filter((q) => m.sq[q] === want && !used.has(m.id + q));
    if (rnd() < 0.8) { const e = pool.filter((q) => onFrontier(m.sq, q)); if (e.length) pool = e; }
    if (!pool.length) continue;
    const q = pick(pool);
    used.add(m.id + q);
    out.push({ map: m.id, q, wins: want === 'w' });
  }
  return out;
}
