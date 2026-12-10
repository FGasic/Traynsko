/**
 * «Variantes no consideradas» in the browser: asks the server (and through it Lichess's opening explorer) about the
 * repertoire's positions in batches, the closest to the door first, skipping those past a position the databases
 * barely know; then judges them (shared/coverage). The result stays on this device for a while.
 */
import {
  analyseCoverage, coverageSignature, nodeAlive, planCoverage,
  type CovAnswer, type CoveragePlan, type CovLine,
} from '../../shared/coverage';
import { posKey } from '../../shared/repertoire';
import { Chess } from 'chess.js';
import type { Repertoire } from '../../shared/types';
import { api, ApiError } from './api';

export { planCoverage, analyseCoverage, coverageSignature };

/** positions per request (the server takes up to 40) */
const BATCH = 30;
/** answers already fetched in this session, by position */
const seen = new Map<string, CovAnswer>();

/** The lines of a repertoire, as the analysis takes them (empty chapters are left out). */
export function covLinesOf(reps: Repertoire[]): CovLine[] {
  return reps.flatMap((r) => r.lines.map((l) => ({ id: l.id, repId: r.id, repName: r.name, color: r.color, line: { fen: l.fen, uci: l.uci } })));
}

export interface CovProgress {
  /** positions answered, and how many there are to ask (it shrinks as positions nobody plays are found) */
  done: number;
  total: number;
  /** Lichess asked to wait: the next batch goes in a minute */
  waiting: boolean;
  /** another «Depuración» is asking Lichess: this one waits its turn (a few seconds) */
  queued?: boolean;
}

const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => { clearTimeout(t); reject(new DOMException('aborted', 'AbortError')); }, { once: true });
});

/** The explorer's answers for every position worth asking about. Throws ApiError (e.g. `lichess_token`). */
export async function fetchAnswers(plan: CoveragePlan, token: string | null, onProgress: (p: CovProgress) => void, signal: AbortSignal, session?: string): Promise<Map<string, CovAnswer>> {
  const answers = new Map<string, CovAnswer>();
  for (const n of plan.nodes) { const a = seen.get(n.key); if (a) answers.set(n.key, a); }
  let empty = 0;
  for (;;) {
    if (signal.aborted) throw new DOMException('aborted', 'AbortError');
    const alive = plan.nodes.filter((n) => nodeAlive(plan, n.key, answers));
    const todo = alive.filter((n) => !answers.has(n.key));
    onProgress({ done: alive.length - todo.length, total: alive.length, waiting: false });
    if (!todo.length) return answers;
    const batch = todo.slice(0, BATCH);
    const r = await api.explorerBatch(batch.map((n) => n.fen), token, false, session);
    if (signal.aborted) throw new DOMException('aborted', 'AbortError');
    if (r.quota) throw new ApiError(429, 'lichess_quota', 'Llegaste al límite diario de posiciones nuevas consultadas a Lichess. Mañana la depuración sigue desde aquí: lo ya consultado queda guardado.');
    let got = 0;
    r.answers.forEach((a, i) => {
      if (!a) return;
      const ans: CovAnswer = { masters: a.masters, lichess: a.lichess };
      answers.set(batch[i].key, ans);
      seen.set(batch[i].key, ans);
      got++;
    });
    if (got) { empty = 0; continue; }
    if (r.queued) {
      onProgress({ done: alive.length - todo.length, total: alive.length, waiting: false, queued: true });
      await sleep(4_000, signal);
      continue;
    }
    if (!r.busy && ++empty >= 5) throw new ApiError(502, 'explorer_failed', 'El explorador de Lichess no respondió.');
    onProgress({ done: alive.length - todo.length, total: alive.length, waiting: r.busy });
    await sleep(r.busy ? 60_000 : 3_000, signal);
  }
}

/**
 * The explorer's answer for each of these positions (both bases, or only the masters' with `mastersOnly`), through
 * the same server batches, turn and daily quota as `fetchAnswers`.
 */
async function askPositions(positions: { key: string; fen: string }[], mastersOnly: boolean, token: string | null, onProgress: (p: CovProgress) => void, signal: AbortSignal, session?: string): Promise<Map<string, CovAnswer>> {
  const out = new Map<string, CovAnswer>();
  for (const p of positions) { const a = seen.get(p.key); if (a && (a.masters || !mastersOnly)) out.set(p.key, a); }
  let empty = 0;
  for (;;) {
    if (signal.aborted) throw new DOMException('aborted', 'AbortError');
    const todo = positions.filter((p) => !out.has(p.key));
    onProgress({ done: positions.length - todo.length, total: positions.length, waiting: false });
    if (!todo.length) return out;
    const batch = todo.slice(0, BATCH);
    const r = await api.explorerBatch(batch.map((p) => p.fen), token, mastersOnly, session);
    if (signal.aborted) throw new DOMException('aborted', 'AbortError');
    if (r.quota) throw new ApiError(429, 'lichess_quota', 'Llegaste al límite diario de posiciones nuevas consultadas a Lichess. Mañana la depuración sigue desde aquí: lo ya consultado queda guardado.');
    let got = 0;
    r.answers.forEach((a, i) => {
      if (!a) return;
      const ans: CovAnswer = { masters: a.masters, lichess: a.lichess ?? null };
      out.set(batch[i].key, ans);
      if (!mastersOnly) seen.set(batch[i].key, ans);
      got++;
    });
    if (got) { empty = 0; continue; }
    if (r.queued) { onProgress({ done: positions.length - todo.length, total: positions.length, waiting: false, queued: true }); await sleep(4_000, signal); continue; }
    if (!r.busy && ++empty >= 5) throw new ApiError(502, 'explorer_failed', 'El explorador de Lichess no respondió.');
    onProgress({ done: positions.length - todo.length, total: positions.length, waiting: r.busy });
    await sleep(r.busy ? 60_000 : 3_000, signal);
  }
}

/** The masters' answer for each of these positions (the player's own moves, against theory). */
export async function fetchMasters(positions: { key: string; fen: string }[], token: string | null, onProgress: (p: CovProgress) => void, signal: AbortSignal, session?: string): Promise<Map<string, CovAnswer['masters']>> {
  const all = await askPositions(positions, true, token, onProgress, signal, session);
  return new Map([...all].map(([k, a]) => [k, a.masters]));
}

/** Both bases' answers for these positions (the rival's replies of «Orden indistinto»). */
export const fetchPositions = (positions: { key: string; fen: string }[], token: string | null, onProgress: (p: CovProgress) => void, signal: AbortSignal, session?: string) =>
  askPositions(positions, false, token, onProgress, signal, session);

/** Positions of the player's other repertoires of each colour → that repertoire's name (and a signature of them). */
export async function loadElsewhere(colors: ('w' | 'b')[], except: string): Promise<{ map: Map<string, string>; sig: string }> {
  const map = new Map<string, string>();
  const parts: string[] = [];
  for (const color of colors) {
    const reps = await api.mine.positions(color, except);
    for (const r of reps) {
      parts.push(coverageSignature(r.lines.map((l, i) => ({ id: String(i), repId: r.id, repName: r.name, color, line: l })), {}));
      for (const l of r.lines) {
        // every position of the line, its end included
        try {
          const c = new Chess(l.fen || undefined);
          const add = () => { const k = posKey(c); if (!map.has(k)) map.set(k, r.name); };
          for (const u of l.uci.split(' ').filter(Boolean)) { add(); c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); }
          add();
        } catch { /* an illegal line adds what it had */ }
      }
    }
  }
  return { map, sig: parts.sort().join(',') };
}

/** «4.Nf3 Bg7 5.Qb3 dxc4» from labels (the last `max`, with «…» before when cut). */
export function pathText(labels: string[], max = 10): string {
  const from = Math.max(0, labels.length - max);
  const out: string[] = [];
  for (let i = from; i < labels.length; i++) {
    const l = labels[i];
    const black = l.includes('...');
    out.push(black && i > from ? l.slice(l.indexOf('...') + 3) : l);
  }
  return (from > 0 ? '… ' : '') + out.join(' ');
}
