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
  /** what is lit, one bit each: 1, a win; 2, a draw. It stays lit when the fog is put back */
  r?: number;
  /** from December 2026: the map was cleared of fog (`best`), and what was lit by zones (`z`) and by lessons (`l`);
   *  read once, into `r` */
  best?: number;
  z?: number;
  l?: number;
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
/** … and its clock for each position, only the player's: milliseconds, and those added after every move */
export const TRIAL_CLOCK: [number, number] = [120_000, 2_000];
const TRIALS = [...ENDING_GROUPS.map((g) => g.id), 'all'];
/** The final one has a position from every chapter. */
export const trialSize = (id: string) => (id === 'all' ? ENDING_GROUPS.length : TRIAL_SIZE);
export const emptyEndings = (): EndingsDoc => ({ v: 1, maps: {}, cases: {} });

export const kingSteps = (a: number, b: number) => Math.max(Math.abs((a & 7) - (b & 7)), Math.abs((a >> 3) - (b >> 3)));

/* ---------- the lessons ---------- */
/**
 * A map asks for two things at most: to win a square and to hold another, among those where people do go wrong (the
 * «1» of `les`). The fog covers only them; the rest is plain from the start. `wins`: what it asks for.
 */
type Sq = { sq: string; les: string };
const WIN = 1, HOLD = 2;
export interface Lessons { fog: Set<number>; wins: boolean[] }
const known = new Map<string, Lessons>();
export function lessonsOf(map: Sq): Lessons {
  const had = known.get(map.sq + map.les);
  if (had) return had;
  const fog = new Set([...Array(64).keys()].filter((q) => map.les[q] === '1')), has = (r: string) => [...fog].some((q) => map.sq[q] === r);
  const out = { fog, wins: [true, false].filter((w) => has(w ? 'w' : 'h')) };
  known.set(map.sq + map.les, out);
  return out;
}
const bitOf = (win: boolean) => (win ? WIN : HOLD);
const proved = (map: Sq, p: Record<string, Proof> | undefined) => { const { fog } = lessonsOf(map); let m = 0; for (const q of Object.keys(p ?? {})) if (fog.has(Number(q))) m |= bitOf(map.sq[Number(q)] === 'w'); return m; };
/**
 * Before the lessons, a map was split in zones (neighbouring squares with the same result, two or more) and `z` said
 * which ones were lit.
 */
export function oldZones(sq: string): number[] {
  const at: number[] = Array(64).fill(-1), done = new Set<number>();
  let n = 0;
  for (let s = 0; s < 64; s++) {
    if (sq[s] === '.' || done.has(s)) continue;
    const z = [s];
    done.add(s);
    for (let i = 0; i < z.length; i++) for (let x = 0; x < 64; x++) if (!done.has(x) && sq[x] === sq[s] && kingSteps(x, z[i]) === 1) { done.add(x); z.push(x); }
    if (z.length < 2) continue;
    for (const x of z) at[x] = n;
    n++;
  }
  return at;
}
/** The first lessons (PR #47), up to four in a map: the result of each one, in the order of the bits of `l`. */
const FIRST: Record<string, string> = {
  corto: 'hww', largo6: 'hww', largo7: 'hww', una: 'hhww', b4: 'hhw', dos: 'hww', fila: 'hww',
  vancura: 'hww', contra: 'hw', quinta: 'hww', delantea: 'hww', philidor: 'hww',
  lucena: 'ww', septima: 'hw', esquina: 'hww', ambos: 'hhw', delado: 'hww', karstedt: 'hww',
};
const before = (m: Sq & { id: string }, z: number, l: number) => {
  let r = 0;
  if (z) oldZones(m.sq).forEach((i, q) => { if (i >= 0 && (z >> i) & 1) r |= bitOf(m.sq[q] === 'w'); });
  [...(FIRST[m.id] ?? '')].forEach((w, i) => { if ((l >> i) & 1) r |= bitOf(w === 'w'); });
  return r;
};
/** What is lit in a map (1, a win; 2, a draw). */
export const litMask = (map: Sq, mp?: MapProgress) => (mp?.r ?? 0) | proved(map, mp?.p);
export const litLessons = (map: Sq, mp?: MapProgress) => { const m = litMask(map, mp); return lessonsOf(map).wins.map((w) => (m & bitOf(w)) > 0); };
/** The whole map lit: won and held, whatever it asks for. */
export const isLit = (map: Sq, mp?: MapProgress) => litLessons(map, mp).every(Boolean);
export const groupLit = (group: string, doc: EndingsDoc) => ENDING_MAPS.every((m) => m.group !== group || isLit(m, doc.maps[m.id]));
/** A chapter's Desafío opens with the whole chapter lit, and the final one with them all. Once played it stays open: a map added later does not close it. */
export const trialOpen = (id: string, doc: EndingsDoc) => doc.trial?.[id] !== undefined || ENDING_GROUPS.every((g) => (id !== 'all' && g.id !== id) || groupLit(g.id, doc));
/** Its rule is known: lit, or cleared of fog when that was enough. */
export const isKnown = (map: Sq, mp?: MapProgress) => !!mp?.best || isLit(map, mp);
/** The squares under the fog in this round: those of what is still to prove. */
export function fogOf(map: Sq, mp?: MapProgress): Set<number> {
  const m = mp?.n ? proved(map, mp.p) : litMask(map, mp);
  return new Set([...lessonsOf(map).fog].filter((q) => !(m & bitOf(map.sq[q] === 'w'))));
}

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
    const z = whole(x.z, 1, 2 ** (Math.max(...oldZones(m.sq)) + 1) - 1) ? x.z : 0, l = whole(x.l, 1, 2 ** (FIRST[m.id] ?? '').length - 1) ? x.l : 0;
    const got = litMask(m, { ...d, r: (whole(x.r, 1, WIN | HOLD) ? x.r : 0) | before(m, z, l) });
    if (got) d.r = got;
    if (Object.keys(p).length || d.n || d.best || d.r) out.maps[m.id] = d;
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
    // what is lit first: the older round's squares may go, what they lit stays
    const r = litMask(m, x) | litMask(m, y), lit = r ? { r } : {};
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

/* ---------- Relámpago ---------- */
export interface FlashItem { map: string; q: number; wins: boolean }
/** A round over the maps already known: half and half, mostly squares where people go wrong, none twice. */
export function flashRound(ids: string[], rnd: () => number = Math.random, size = FLASH_SIZE): FlashItem[] {
  const maps = ENDING_MAPS.filter((m) => ids.includes(m.id)), out: FlashItem[] = [], used = new Set<string>();
  if (!maps.length) return out;
  const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
  for (let i = 0; out.length < size && i < 600; i++) {
    const m = pick(maps), want = rnd() < 0.5 ? 'w' : 'h';
    let pool = [...Array(64).keys()].filter((q) => m.sq[q] === want && !used.has(m.id + q));
    if (rnd() < 0.85) { const e = pool.filter((q) => lessonsOf(m).fog.has(q)); if (e.length) pool = e; }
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
 * («all»). To hold and to win in turns where the map has both, always squares where people go wrong, none twice.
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
    const from = () => [...Array(64).keys()].filter((q) => m.sq[q] === want && lessonsOf(m).fog.has(q) && !used.has(m.id + q) && !atOnce({ ...mapBase(m), [m.put]: q }));
    let pool = from();
    if (!pool.length) { want = want === 'w' ? 'h' : 'w'; pool = from(); }
    const q = pick(pool);
    used.add(m.id + q);
    out.push({ map: m.id, q, wins: want === 'w' });
    want = want === 'w' ? 'h' : 'w';
  }
  return out;
}
