/**
 * Finales: what an account has proved. Shared by the browser app and the server (kept per account, not per repertoire).
 * Two devices are merged, never overwritten: the best of each square, map and round stays.
 */
import { ENDING_CASES, ENDING_GROUPS, ENDING_MAPS, mapBase, type EndingMap } from './endingsData';
import { inCheck, rookMoves, type RookPos } from './rookEnding';

/** 1: proved without a slip; 2: with some */
export type Proof = 1 | 2;
export interface MapProgress {
  /** squares proved since the fog last came down (square 0–63 → how) */
  p: Record<string, Proof>;
  /** times the fog was put back: the newer round of a map wins over the older one */
  n: number;
  /** the map was cleared at least once; the fewest squares it took */
  best?: number;
  /** zones lit, one bit each (see `zonesOf`): they stay lit when the fog is put back */
  z?: number;
}
export interface EndingsDoc {
  v: 1;
  maps: Record<string, MapProgress>;
  cases: Record<string, Proof>;
  /** best Relámpago round: right answers and seconds */
  flash?: [number, number];
  /** Desafío: the most positions saved in a round, by group («all»: the final one) */
  trial?: Record<string, number>;
}

export const FLASH_SIZE = 8;
/** Desafío: positions in a chapter's round, and moves to hold with Black */
export const TRIAL_SIZE = 5;
export const TRIAL_HOLD = 20;
const TRIALS = [...ENDING_GROUPS.map((g) => g.id), 'all'];
/** The final one has a position from every chapter. */
export const trialSize = (id: string) => (id === 'all' ? ENDING_GROUPS.length : TRIAL_SIZE);
export const emptyEndings = (): EndingsDoc => ({ v: 1, maps: {}, cases: {} });

export const kingSteps = (a: number, b: number) => Math.max(Math.abs((a & 7) - (b & 7)), Math.abs((a >> 3) - (b >> 3)));

/* ---------- the zones ---------- */
/**
 * The zones of a map: neighbouring squares (also by a corner) with the same result. Proving one square of a zone
 * lights it all. A square alone is not a zone: nothing is asked of it. `at`: each square's zone, or -1.
 */
export interface Zones { at: number[]; wins: boolean[] }
const known = new Map<string, Zones>();
export function zonesOf(sq: string): Zones {
  const had = known.get(sq);
  if (had) return had;
  const at: number[] = Array(64).fill(-1), done = new Set<number>(), wins: boolean[] = [];
  for (let s = 0; s < 64; s++) {
    if (sq[s] === '.' || done.has(s)) continue;
    const z = [s];
    done.add(s);
    for (let i = 0; i < z.length; i++) for (let x = 0; x < 64; x++) if (!done.has(x) && sq[x] === sq[s] && kingSteps(x, z[i]) === 1) { done.add(x); z.push(x); }
    if (z.length < 2) continue;
    for (const x of z) at[x] = wins.length;
    wins.push(sq[s] === 'w');
  }
  const out = { at, wins };
  known.set(sq, out);
  return out;
}
type Sq = { sq: string };
const maskOf = (sq: string, p: Record<string, Proof>) => { const { at } = zonesOf(sq); let m = 0; for (const q of Object.keys(p)) if (at[Number(q)] >= 0) m |= 1 << at[Number(q)]; return m; };
/** The zones lit in a map, one bit each. */
export const litMask = (map: Sq, mp?: MapProgress) => (mp?.z ?? 0) | maskOf(map.sq, mp?.p ?? {});
export const litZones = (map: Sq, mp?: MapProgress) => { const m = litMask(map, mp); return zonesOf(map.sq).wins.map((_, i) => ((m >> i) & 1) === 1); };
/** The whole map lit: cleared of fog, and a square proved in every zone. */
export const isLit = (map: Sq, mp?: MapProgress) => !!mp?.best && litZones(map, mp).every(Boolean);
export const groupLit = (group: string, doc: EndingsDoc) => ENDING_MAPS.every((m) => m.group !== group || isLit(m, doc.maps[m.id]));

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
    const z = (whole(x.z, 0, (1 << zonesOf(m.sq).wins.length) - 1) ? x.z : 0) | maskOf(m.sq, p);
    if (z) d.z = z;
    if (Object.keys(p).length || d.n || d.best || d.z) out.maps[m.id] = d;
  }
  const cases = r.cases && typeof r.cases === 'object' ? (r.cases as Record<string, unknown>) : {};
  for (const c of ENDING_CASES) { const z = cases[c.id]; if (isProof(z)) out.cases[c.id] = z; }
  if (Array.isArray(r.flash) && whole(r.flash[0], 0, FLASH_SIZE) && whole(r.flash[1], 0, 36000)) out.flash = [r.flash[0], r.flash[1]];
  const trial = r.trial && typeof r.trial === 'object' ? (r.trial as Record<string, unknown>) : {}, done: Record<string, number> = {};
  for (const id of TRIALS) { const n = trial[id]; if (whole(n, 0, trialSize(id))) done[id] = n; }
  if (Object.keys(done).length) out.trial = done;
  return out;
}

export const betterFlash = (a: [number, number] | undefined, b: [number, number] | undefined) =>
  !a ? b : !b ? a : b[0] > a[0] || (b[0] === a[0] && b[1] < a[1]) ? b : a;

export function mergeEndings(a: EndingsDoc, b: EndingsDoc): EndingsDoc {
  const best = (x?: Proof, y?: Proof) => Math.min(x ?? 3, y ?? 3) as Proof;
  const out = emptyEndings();
  for (const id of new Set([...Object.keys(a.maps), ...Object.keys(b.maps)])) {
    const x = a.maps[id], y = b.maps[id], m = ENDING_MAPS.find((e) => e.id === id);
    if (!m) continue;
    // the zones first: the older round's squares may go, what they lit stays
    const z = litMask(m, x) | litMask(m, y), lit = z ? { z } : {};
    if (!x || !y) { const d = x ?? y; out.maps[id] = { p: d.p, n: d.n, ...(d.best ? { best: d.best } : {}), ...lit }; continue; }
    const p: Record<string, Proof> = {};
    if (x.n === y.n) for (const q of new Set([...Object.keys(x.p), ...Object.keys(y.p)])) p[q] = best(x.p[q], y.p[q]);
    else Object.assign(p, x.n > y.n ? x.p : y.p);
    const b_ = Math.min(x.best ?? 99, y.best ?? 99);
    out.maps[id] = { p, n: Math.max(x.n, y.n), ...(b_ < 99 ? { best: b_ } : {}), ...lit };
  }
  for (const id of new Set([...Object.keys(a.cases), ...Object.keys(b.cases)])) out.cases[id] = best(a.cases[id], b.cases[id]);
  const f = betterFlash(a.flash, b.flash);
  if (f) out.flash = f;
  const trial: Record<string, number> = {};
  for (const id of TRIALS) { const n = Math.max(a.trial?.[id] ?? -1, b.trial?.[id] ?? -1); if (n >= 0) trial[id] = n; }
  if (Object.keys(trial).length) out.trial = trial;
  return out;
}

/* ---------- the fog ---------- */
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

/* ---------- Desafío ---------- */
export interface TrialItem { map: string; q: number; wins: boolean }
/** White mates or takes the rook at once: nothing to play. */
const atOnce = (P: RookPos) => P.t === 0 && rookMoves(P).some((m) => m.x === 'r' || (!m.pr && inCheck(m.N) && !rookMoves(m.N).length));
/**
 * A round of Desafío: positions of a chapter's maps (every map before any comes back), or one from each chapter
 * («all»). To hold and to win in turns where the map has both, mostly next to the frontier, none twice.
 */
export function trialRound(id: string, rnd: () => number = Math.random): TrialItem[] {
  const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
  const mix = <T,>(a: T[]) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
  const of = (g: string) => ENDING_MAPS.filter((m) => m.group === g);
  let maps: EndingMap[] = [];
  if (id === 'all') maps = mix(ENDING_GROUPS.map((g) => pick(of(g.id))));
  else while (of(id).length && maps.length < TRIAL_SIZE) maps = [...maps, ...mix(of(id))].slice(0, TRIAL_SIZE);
  const out: TrialItem[] = [], used = new Set<string>();
  let want = rnd() < 0.5 ? 'w' : 'h';
  for (const m of maps) {
    if (!m.sq.includes(want)) want = want === 'w' ? 'h' : 'w';
    let pool = [...Array(64).keys()].filter((q) => m.sq[q] === want && !used.has(m.id + q) && !atOnce({ ...mapBase(m), [m.put]: q }));
    const edge = pool.filter((q) => onFrontier(m.sq, q));
    if (edge.length && rnd() < 0.8) pool = edge;
    const q = pick(pool);
    used.add(m.id + q);
    out.push({ map: m.id, q, wins: want === 'w' });
    want = want === 'w' ? 'h' : 'w';
  }
  return out;
}
