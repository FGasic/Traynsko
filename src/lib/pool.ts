/**
 * A few engines at once, for work that can be shared out: each takes one position. What the player is waiting for goes
 * first, and takes an engine from what can wait (which starts again later, with the engine's memory of it).
 */
import type { Deep } from './engine';

export interface Searcher {
  deepen(fen: string, o: { depth: number; nodes?: number; multipv?: number; moves?: string[] }, onDepth?: (d: Deep) => void): Promise<Deep>;
  halt(): void;
  destroy(): void;
}
export interface Ask {
  fen: string; depth: number; nodes?: number; multipv?: number; moves?: string[];
  /** the lowest goes first; below `URGENT`, without waiting for an engine to be free */
  prio: number;
  onDepth?(d: Deep): void;
  /** true when what it has is enough: it ends there, as done */
  enough?(d: Deep): boolean;
}
/** `done` is null when it was cancelled; it rejects when no engine works here, or none is left. `give`: the answer came from elsewhere. */
export interface Asked { done: Promise<Deep | null>; cancel(): void; give(d: Deep): void; prio(p: number): void }

/** The player is waiting for it. Anything else waits its turn: what an engine leaves halfway has to be started again. */
export const URGENT = 10;

interface Job extends Ask { seq: number; on: Searcher | null; over: boolean; resolve(d: Deep | null): void; reject(e: unknown): void }

export class Pool {
  private engines: Searcher[] = [];
  private free: Searcher[] = [];
  private jobs: Job[] = [];
  private seq = 0;
  private dead = false;
  private broken: unknown = null;
  private asked: number;

  constructor(private make: () => Searcher, private max: number) { this.asked = max; }

  /** How many may work from now on: none, and what is under way stops until there are some again. */
  limit(n: number) { this.asked = n; this.deal(); }

  ask(a: Ask): Asked {
    let job!: Job;
    const done = new Promise<Deep | null>((resolve, reject) => { job = { ...a, seq: ++this.seq, on: null, over: false, resolve, reject }; });
    if (this.broken) { job.over = true; job.reject(this.broken); } else { this.jobs.push(job); this.deal(); }
    const close = (d: Deep | null) => { if (job.over) return; this.end(job); job.resolve(d); job.on?.halt(); this.deal(); };
    return {
      done, cancel: () => close(null), give: close,
      prio: (p) => { if (!job.over && job.prio !== p) { job.prio = p; this.deal(); } },
    };
  }

  destroy() {
    this.dead = true;
    for (const j of this.jobs) { j.over = true; j.resolve(null); }
    this.jobs = [];
    for (const e of this.engines) e.destroy();
    this.engines = []; this.free = [];
  }

  private end(j: Job) { j.over = true; this.jobs = this.jobs.filter((x) => x !== j); }
  private static before = (a: Job, b: Job) => a.prio - b.prio || a.seq - b.seq;

  /** Gives engines to what is urgent, to what is at work already and then to the first in line. The last ones at work give theirs up when they must. */
  private deal() {
    if (this.dead) return;
    const n = Math.min(this.asked, this.max), line = [...this.jobs].sort(Pool.before), rest = line.filter((j) => j.prio >= URGENT);
    const first = new Set([...line.filter((j) => j.prio < URGENT), ...rest.filter((j) => j.on), ...rest.filter((j) => !j.on)].slice(0, n));
    for (const j of line) if (j.on && !first.has(j)) j.on.halt();   // it comes back to the line when it has stopped
    for (const j of first) {
      if (j.on) continue;
      let e = this.free.pop();
      if (!e && this.engines.length < n) { e = this.make(); this.engines.push(e); }
      if (!e) break;   // one is stopping: it will deal again
      this.work(j, e);
    }
  }

  private work(j: Job, e: Searcher) {
    j.on = e;
    e.deepen(j.fen, j, (d) => {
      if (j.over) return;
      j.onDepth?.(d);
      if (j.enough?.(d)) { this.end(j); j.resolve({ ...d, done: true }); e.halt(); }
    }).then((d) => {
      j.on = null;
      if (this.dead) return;
      this.free.push(e);
      if (!j.over && d.done) { this.end(j); j.resolve(d); }
      this.deal();
    }, (err) => {
      // an engine that does not start, or dies: its work goes to the others, and without any there is nothing to do
      j.on = null;
      if (this.dead) return;
      e.destroy();
      this.engines = this.engines.filter((x) => x !== e);
      this.max--;
      if (this.engines.length) { this.deal(); return; }
      this.broken = err;
      for (const x of [...this.jobs]) { this.end(x); x.reject(err); }
    });
  }
}
