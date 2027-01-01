import { parseInfo, type Candidate } from './bots';

const MULTIPV = 5;

/** A search: its candidates, and every move's score at each depth it was reported. */
export interface Analysis { cands: Candidate[]; byDepth: Map<string, Map<number, number>>; depth: number }

/** A move of a search, with what follows it. Scores as in `parseInfo`: for the side to move, mates mapped. */
export interface PvLine {
  uci: string; cp: number; depth: number; pv: string[];
  /** Stockfish's own estimate of the result with best play, for the side to move: wins, draws, losses (0..1) */
  wdl: [number, number, number];
}
/** What a search has at some depth: its moves, the best first. `done`: it got where it was asked to, and was not stopped. */
export interface Deep { depth: number; lines: PvLine[]; nodes: number; ms: number; done: boolean }

/** WASM build first; the asm.js build is a slower fallback for browsers or hosts that refuse WebAssembly. */
export const ENGINE_FILES = ['stockfish-19-lite-single.js', 'stockfish-19-asm.js'];

/** Stockfish running in a Web Worker on the device. */
export class Engine {
  private worker: Worker | null = null;
  private listeners = new Set<(line: string) => void>();
  ready: Promise<void>;
  failed = false;
  flavor = '';
  private busy: Promise<unknown> = Promise.resolve();

  constructor(files = ENGINE_FILES) {
    this.ready = this.boot(files);
    this.ready.catch(() => { this.failed = true; });
  }

  private async boot(files: string[]) {
    let lastErr: unknown;
    for (const file of files) {
      try {
        await this.start(file, file.includes('asm') ? 45000 : 30000);
        this.flavor = file;
        return;
      } catch (e) {
        lastErr = e;
        this.worker?.terminate();
        this.worker = null;
      }
    }
    throw lastErr ?? new Error('engine unavailable');
  }

  private start(url: string, timeoutMs: number) {
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('engine timeout')), timeoutMs);
      let w: Worker;
      try { w = new Worker(url); } catch (e) { clearTimeout(timer); reject(e); return; }
      this.worker = w;
      w.onmessage = (ev) => {
        const line = typeof ev.data === 'string' ? ev.data : '';
        if (line === 'readyok') { clearTimeout(timer); resolve(); }
        this.listeners.forEach((fn) => fn(line));
      };
      w.onerror = (ev) => { ev.preventDefault?.(); clearTimeout(timer); reject(new Error('engine error')); };
      w.postMessage('uci');
      w.postMessage(`setoption name MultiPV value ${MULTIPV}`);
      w.postMessage('setoption name Hash value 32');
      w.postMessage('isready');
    });
  }

  private send(cmd: string) { this.worker?.postMessage(cmd); }

  newGame() { this.ready.then(() => this.send('ucinewgame')).catch(() => {}); }

  /** Search a position for `ms` milliseconds and return the MultiPV candidates. */
  async search(fen: string, ms: number): Promise<Candidate[]> {
    return (await this.analyse(fen, ms)).cands;
  }

  /**
   * Like `search`, and also the score of each move at every depth (to tell what is seen early from what
   * only a deep search finds). With `moves`, only those root moves are searched, all of them reported.
   */
  analyse(fen: string, ms: number, moves?: string[]): Promise<Analysis> {
    const only = moves?.length ? [...new Set(moves)] : null;
    const run = async () => {
      await this.ready;
      return new Promise<Analysis>((resolve) => {
        const latest = new Map<number, Candidate & { multipv: number }>();
        const byDepth = new Map<string, Map<number, number>>();
        const onLine = (line: string) => {
          const info = parseInfo(line);
          if (info) {
            const prev = latest.get(info.multipv);
            if (!prev || info.depth >= prev.depth) latest.set(info.multipv, info);
            if (!byDepth.has(info.uci)) byDepth.set(info.uci, new Map());
            byDepth.get(info.uci)!.set(info.depth, info.cp);
          } else if (line.startsWith('bestmove')) {
            this.listeners.delete(onLine);
            if (only) this.send(`setoption name MultiPV value ${MULTIPV}`);
            const best = line.split(' ')[1];
            const cands = [...latest.values()];
            // keep lines from the deepest finished iterations
            const maxDepth = Math.max(0, ...cands.map((c) => c.depth));
            let use = cands.filter((c) => c.depth >= maxDepth - 1);
            if (!use.some((c) => c.uci === best) && best && best !== '(none)') use = [{ uci: best, cp: cands[0]?.cp ?? 0, depth: maxDepth, multipv: 1 }, ...use];
            resolve({ cands: use, byDepth, depth: maxDepth });
          }
        };
        this.listeners.add(onLine);
        if (only) this.send(`setoption name MultiPV value ${Math.min(only.length, 20)}`);
        this.send(`position fen ${fen}`);
        this.send(`go movetime ${Math.max(100, Math.round(ms))}${only ? ' searchmoves ' + only.join(' ') : ''}`);
      });
    };
    const p = this.busy.then(run, run);
    this.busy = p.catch(() => {});
    return p;
  }

  /**
   * A search to a depth that tells what it has at each one; `halt` ends it, and what it had comes back. With `moves`,
   * only those. `nodes`: the most it may take, for the few positions where a depth never comes. For the review of a
   * game, which has engines of its own.
   */
  deepen(fen: string, o: { depth: number; nodes?: number; multipv?: number; moves?: string[] }, onDepth?: (d: Deep) => void): Promise<Deep> {
    const run = async () => {
      await this.ready;
      return new Promise<Deep>((resolve, reject) => {
        const w = this.worker, died = () => { this.listeners.delete(onLine); this.failed = true; reject(new Error('engine died')); };
        w?.addEventListener('error', died, { once: true });
        const want = o.multipv ?? 1, at = new Map<number, PvLine>();   // one entry per place: its latest line
        let nodes = 0, ms = 0;
        this.halted = false;
        const now = (done: boolean): Deep => {
          const lines = [...at.entries()].sort((a, b) => a[0] - b[0]).map(([, l]) => l);
          return { depth: lines[0]?.depth ?? 0, lines, nodes, ms, done };
        };
        const onLine = (line: string) => {
          const info = parseInfo(line);
          if (info) {
            nodes = Number(/ nodes (\d+)/.exec(line)?.[1] ?? nodes);
            ms = Number(/ time (\d+)/.exec(line)?.[1] ?? ms);
            const r = / wdl (\d+) (\d+) (\d+)/.exec(line);
            at.set(info.multipv, { uci: info.uci, cp: info.cp, depth: info.depth, pv: line.split(' pv ')[1].trim().split(/\s+/), wdl: r ? [Number(r[1]) / 1000, Number(r[2]) / 1000, Number(r[3]) / 1000] : [0, 1, 0] });
            if (info.multipv === want || info.multipv === at.size) onDepth?.(now(false));
          } else if (line.startsWith('bestmove')) {
            this.listeners.delete(onLine);
            w?.removeEventListener('error', died);
            resolve(now(!this.halted));
          }
        };
        this.listeners.add(onLine);
        this.send('setoption name UCI_ShowWDL value true');
        this.send(`setoption name MultiPV value ${want}`);
        this.send(`position fen ${fen}`);
        this.send(`go depth ${o.depth}${o.nodes ? ' nodes ' + Math.round(o.nodes) : ''}${o.moves?.length ? ' searchmoves ' + o.moves.join(' ') : ''}`);
      });
    };
    const p = this.busy.then(run, run);
    this.busy = p.catch(() => {});
    return p;
  }
  private halted = false;
  /** Ends a `deepen` under way: it comes back with what it had. */
  halt() { this.halted = true; this.send('stop'); }

  stop() { this.send('stop'); }

  destroy() {
    try { this.send('quit'); } catch { /* ignore */ }
    this.worker?.terminate();
    this.worker = null;
  }
}
