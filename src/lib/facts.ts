/**
 * What the engine already knows. A position that has been looked at to the depth of the verdicts is a fact: nobody works
 * it out again, in this game or in another one that goes through it, today or after closing the app.
 *
 * It is kept on the device (IndexedDB) and in memory; without the first, in memory alone. What this file says of a
 * position is always for the side that moves there, like everything an engine says.
 */
import type { Deep, PvLine } from './engine';

export interface Fact {
  /** the depth of its best move */
  d: number;
  /** that search got to the end: this is what the position is worth. `cut`: it ended sooner, with enough for a verdict */
  end: boolean;
  cut?: boolean;
  /** … and the moves that come after the best one are known as well, up to `WIDE` or as many as there are */
  wide: boolean;
  /** the best moves, the best one first */
  lines: PvLine[];
}
/** How many moves of a position are worth knowing. */
export const WIDE = 3;
/** Centipawns: two searches of the same thing differ by that much without meaning anything. */
export const CLOSE = 12;

/** A position, without the clocks: the same one in two games is one. */
export const placeOf = (fen: string) => fen.split(' ').slice(0, 4).join(' ');
/** Two moves of a position, searched side by side. */
export const pairOf = (fen: string, a: string, b: string) => `${placeOf(fen)} ${[a, b].sort().join(' ')}`;

export const factOf = (d: Deep, o: { end: boolean; cut?: boolean; wide: boolean }): Fact => ({ d: d.depth, end: o.end, ...(o.cut ? { cut: true } : {}), wide: o.wide, lines: d.lines });

/** how far it got: on its way, enough for a verdict, or as far as it goes */
const rank = (f: Fact) => (!f.end ? 0 : f.cut ? 1 : 2);

/**
 * What was known of a position, and a new look at it. One position has one score: the first search that gets to the end
 * stands, and another one only changes it if it finds a better move. What comes after the best one goes behind it, and
 * never above it.
 */
export function join(had: Fact | undefined, now: Fact): Fact {
  if (!had) return now;
  const a = rank(had), b = rank(now);
  if (a < b) return now;
  if (a === b && a < 2) return now.d > had.d ? now : had;
  const top = now.lines[0], better = b === 2 && !!top && top.uci !== had.lines[0].uci && top.cp > had.lines[0].cp + CLOSE, best = better ? top : had.lines[0];
  if (had.wide && !better) return had;
  const rest = [...now.lines, ...had.lines].filter((l, k, all) => l.uci !== best.uci && all.findIndex((x) => x.uci === l.uci) === k)
    .map((l) => (l.cp > best.cp ? { ...l, cp: best.cp } : l)).sort((x, y) => y.cp - x.cp);
  return { ...had, d: better ? now.d : had.d, wide: had.wide || (b === 2 && now.wide), lines: [best, ...rest].slice(0, WIDE) };
}

/** Where facts outlive the page. */
export interface Shelf { read(key: string): Promise<Fact | undefined>; write(key: string, f: Fact): void }

export class Facts {
  private mem = new Map<string, Fact>();
  constructor(private shelf: Shelf | null = null) {}
  /** What is known without waiting. */
  peek(key: string): Fact | undefined { return this.mem.get(key); }
  async find(key: string): Promise<Fact | undefined> {
    const had = this.mem.get(key);
    if (had || !this.shelf) return had;
    const kept = await this.shelf.read(key).catch(() => undefined);
    // something may have come while the device was looking for it
    if (kept) this.mem.set(key, join(kept, this.mem.get(key) ?? kept));
    return this.mem.get(key);
  }
  /** One more look at it: what is known from now on. */
  add(key: string, now: Fact): Fact {
    const had = this.mem.get(key), all = join(had, now);
    if (all === had) return all;
    this.mem.set(key, all);
    if (now.end) this.shelf?.write(key, all);   // a look on its way leaves nothing that lasts
    return all;
  }
}

/* ---------------- on the device ---------------- */

/** Another engine would say other things: it gets a shelf of its own. */
const NAME = 'traynsko-sf19', STORE = 'facts';
/** Some two hundred games: the oldest ones make room. */
const MOST = 12_000;
/** moves kept of each line: the screen shows eight */
const LONG = 10;
type Kept = { k: string; t: number; d: number; c?: 1; w?: 1; l: [uci: string, cp: number, win: number, draw: number, loss: number, pv: string][] };

const pack = (k: string, f: Fact): Kept => ({
  k, t: Date.now(), d: f.d, ...(f.cut ? { c: 1 } : {}), ...(f.wide ? { w: 1 } : {}),
  l: (f.wide ? f.lines : f.lines.slice(0, 1)).map((x) => [x.uci, x.cp, ...x.wdl, x.pv.slice(0, LONG).join(' ')]),
});
const unpack = (x: Kept): Fact => ({
  d: x.d, end: true, ...(x.c ? { cut: true } : {}), wide: !!x.w,
  lines: x.l.map(([uci, cp, w, d, l, pv]) => ({ uci, cp, depth: x.d, wdl: [w, d, l], pv: pv.split(' ') })),
});

const asked = <T>(r: IDBRequest<T>) => new Promise<T>((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

/** The shelf of this device, or none where the browser does not give one. Reads and writes go in batches. */
export function deviceShelf(): Shelf | null {
  if (typeof indexedDB === 'undefined') return null;
  const wanted = new Map<string, ((f?: Fact) => void)[]>(), fresh = new Map<string, Fact>();
  let timer: ReturnType<typeof setTimeout> | undefined, opened: Promise<IDBDatabase> | undefined;

  const open = () => (opened ??= (async () => {
    const r = indexedDB.open(NAME, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore(STORE, { keyPath: 'k' }).createIndex('t', 't'); };
    const db = await asked(r);
    db.onversionchange = () => { db.close(); opened = undefined; };
    db.onclose = () => { opened = undefined; };
    return db;
  })());
  const box = async (mode: IDBTransactionMode) => (await open()).transaction(STORE, mode).objectStore(STORE);

  async function fetch() {
    const all = [...wanted];
    wanted.clear();
    try {
      const store = await box('readonly');
      await Promise.all(all.map(async ([k, to]) => { const x = (await asked(store.get(k))) as Kept | undefined; to.forEach((go) => go(x && unpack(x))); }));
    } catch { all.forEach(([, to]) => to.forEach((go) => go())); }   // it can be worked out again
  }
  async function flush() {
    clearTimeout(timer); timer = undefined;
    if (!fresh.size) return;
    const all = [...fresh].map(([k, f]) => pack(k, f));
    fresh.clear();
    try {
      const store = await box('readwrite');
      for (const x of all) store.put(x);
      const extra = (await asked(store.count())) - MOST;
      if (extra > 0) {
        const old = store.index('t').openCursor();
        let n = extra + MOST / 10;
        old.onsuccess = () => { const c = old.result; if (c && n-- > 0) { c.delete(); c.continue(); } };
      }
    } catch { /* no room, or no permission: memory is enough */ }
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });

  return {
    read: (k) => new Promise((res) => {
      if (fresh.has(k)) { res(fresh.get(k)); return; }
      if (!wanted.size) queueMicrotask(fetch);
      wanted.set(k, [...(wanted.get(k) ?? []), res]);
    }),
    write: (k, f) => { fresh.set(k, f); timer ??= setTimeout(flush, 1000); },
  };
}
