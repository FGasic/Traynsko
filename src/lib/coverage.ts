/**
 * «Variantes no consideradas» in the browser: asks the server (and through it Lichess's opening explorer) about the
 * repertoire's positions in batches, the closest to the door first, skipping those past a position the databases
 * barely know; then judges them (shared/coverage). The result stays on this device for a while.
 */
import {
  analyseCoverage, COVERAGE, coverageSignature, nodeAlive, planCoverage,
  type CovAnswer, type CoveragePlan, type CoverageResult, type CovLine,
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
}

const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => { clearTimeout(t); reject(new DOMException('aborted', 'AbortError')); }, { once: true });
});

/** The explorer's answers for every position worth asking about. Throws ApiError (e.g. `lichess_token`). */
export async function fetchAnswers(plan: CoveragePlan, token: string | null, onProgress: (p: CovProgress) => void, signal: AbortSignal): Promise<Map<string, CovAnswer>> {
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
    const r = await api.explorerBatch(batch.map((n) => n.fen), token);
    if (signal.aborted) throw new DOMException('aborted', 'AbortError');
    let got = 0;
    r.answers.forEach((a, i) => {
      if (!a) return;
      const ans: CovAnswer = { masters: a.masters, lichess: a.lichess };
      answers.set(batch[i].key, ans);
      seen.set(batch[i].key, ans);
      got++;
    });
    if (got) { empty = 0; continue; }
    if (!r.busy && ++empty >= 5) throw new ApiError(502, 'explorer_failed', 'El explorador de Lichess no respondió.');
    onProgress({ done: alive.length - todo.length, total: alive.length, waiting: r.busy });
    await sleep(r.busy ? 60_000 : 3_000, signal);
  }
}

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

/* ---------- the result, kept on this device ---------- */

interface Stored { sig: string; at: string; result: CoverageResult }
const KEY = (worldId: string) => `tr-cov:${worldId}`;

/** The last analysis of a repertoire, if it is about the same lines and doors and not too old. */
export function storedResult(worldId: string, sig: string): { result: CoverageResult; at: string } | null {
  try {
    const raw = localStorage.getItem(KEY(worldId));
    if (!raw) return null;
    const s = JSON.parse(raw) as Stored;
    if (s.sig !== sig || !s.result || !Array.isArray(s.result.gaps)) return null;
    if (Date.now() - Date.parse(s.at) > COVERAGE.resultDays * 864e5) return null;
    return { result: s.result, at: s.at };
  } catch { return null; }
}
export function storeResult(worldId: string, sig: string, result: CoverageResult): string {
  const at = new Date().toISOString();
  try { localStorage.setItem(KEY(worldId), JSON.stringify({ sig, at, result } satisfies Stored)); } catch { /* full or unavailable: kept in memory only */ }
  return at;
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
