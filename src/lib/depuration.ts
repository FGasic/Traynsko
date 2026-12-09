/**
 * «Depuración del repertorio», in the background: it belongs to the app, not to a screen, so it goes on while the
 * player trains or moves between tabs. It runs «Variantes no consideradas» (the opening explorer, through the server;
 * its answers are cached there, so only new positions wait for Lichess) and «Orden indistinto» (Stockfish on this
 * device, only for candidates never checked), side by side, then keeps the result in the repertoire for everyone
 * with access. One at a time.
 */
import { analyseCoverage, doorFrom, lineFp, planCoverage, type Depuration } from '../../shared/coverage';
import { ORDER, orderCandidates, type OrderCand, type OrderCheck, type OrderSettings } from '../../shared/order';
import type { CoverageSettings, Repertoire } from '../../shared/types';
import { api, ApiError } from './api';
import { covLinesOf, fetchAnswers, loadElsewhere } from './coverage';
import { Engine } from './engine';

export interface DepJob {
  worldId: string;
  worldName: string;
  state: 'run' | 'saving' | 'done' | 'error';
  /** «Variantes no consideradas»: positions answered of those to ask; `waiting`: Lichess asked to wait */
  cov: { done: number; total: number; waiting: boolean; finished: boolean };
  /** «Orden indistinto»: candidates checked by Stockfish of those to check */
  ord: { done: number; total: number; finished: boolean };
  error?: string;
  /** `lichess_token`: the device must connect with Lichess again */
  code?: string;
  result?: Depuration;
}

let job: DepJob | null = null;
const listeners = new Set<(j: DepJob | null) => void>();
const emit = () => { const j = job ? { ...job, cov: { ...job.cov }, ord: { ...job.ord } } : null; listeners.forEach((f) => f(j)); };

export const depJob = {
  get: (): DepJob | null => (job ? { ...job, cov: { ...job.cov }, ord: { ...job.ord } } : null),
  subscribe(f: (j: DepJob | null) => void) { listeners.add(f); return () => { listeners.delete(f); }; },
  /** A finished job (done or failed) leaves the screen. */
  clear() { if (job && job.state !== 'run' && job.state !== 'saving') { job = null; emit(); } },
  running: () => !!job && (job.state === 'run' || job.state === 'saving'),
};

/** The share of the work done (0..1). */
export function depProgress(j: DepJob): number {
  const total = j.cov.total + j.ord.total;
  return total ? Math.min(1, (j.cov.done + j.ord.done) / total) : 0;
}

/** Stockfish's verdict on one candidate: both moves from the position, at the deepest depth both reached. */
export async function checkOne(engine: Engine, c: OrderCand): Promise<OrderCheck> {
  const a = await engine.analyse(c.fen, ORDER.evalMs, [c.e, c.m]);
  const de = a.byDepth.get(c.e), dm = a.byDepth.get(c.m);
  let depth = 0;
  if (de && dm) for (const d of de.keys()) if (dm.has(d) && d > depth) depth = d;
  if (!depth) return { ok: false, diff: 0, depth: 0 };
  const ce = de!.get(depth)!, cm = dm!.get(depth)!;
  // a mate on either side is never «worth the same» unless both are the same mate
  const mate = (x: number) => Math.abs(x) > 90000;
  const diff = mate(ce) || mate(cm) ? (ce === cm ? 0 : 10000) : Math.abs(ce - cm);
  return { ok: diff <= ORDER.maxDiffCp && depth >= ORDER.minDepth, diff, depth };
}

export interface DepInput {
  worldId: string;
  worldName: string;
  /** the repertoire's session (owner or master) */
  worldToken: string;
  /** the player's Lichess token (for the explorer); without it «Variantes no consideradas» cannot run */
  lichessToken: string | null;
  reps: Repertoire[];
  coverage: CoverageSettings;
  order: OrderSettings;
  /** signed in with Lichess (to compare with the player's other repertoires) */
  account: boolean;
}

/** Starts a «Depuración» (false: another one is running). */
export function startDepuration(inp: DepInput): boolean {
  if (depJob.running()) return false;
  job = {
    worldId: inp.worldId, worldName: inp.worldName, state: 'run',
    cov: { done: 0, total: 0, waiting: false, finished: false }, ord: { done: 0, total: 0, finished: false },
  };
  emit();
  run(inp).catch((e) => {
    if (!job) return;
    job.state = 'error';
    job.error = e instanceof Error ? e.message : String(e);
    if (e instanceof ApiError) job.code = e.code;
    emit();
  });
  return true;
}

async function run(inp: DepInput) {
  const j = job!;
  const lines = covLinesOf(inp.reps.filter((r) => r.lines.length > 0));
  const doors = inp.coverage.doors;
  const plan = planCoverage(lines, doors);
  const cands = orderCandidates(lines, doorFrom(lines, doors)).filter((c) => !c.inRep && !inp.order.checked[c.id]);
  j.cov.total = plan.nodes.length;
  j.ord.total = cands.length;
  emit();
  const signal = new AbortController().signal;

  // «Variantes no consideradas»: the network (and Lichess's waits)
  const coverage = (async () => {
    if (plan.nodes.length && !inp.lichessToken) throw new ApiError(401, 'lichess_token', 'Conecta con Lichess para depurar el repertorio.');
    const colors = [...new Set(lines.map((l) => l.color))];
    const elsewhere = inp.account ? await loadElsewhere(colors, inp.worldId).catch(() => ({ map: new Map<string, string>(), sig: '' })) : { map: new Map<string, string>(), sig: '' };
    const answers = plan.nodes.length
      ? await fetchAnswers(plan, inp.lichessToken, (p) => { j.cov.done = p.done; j.cov.total = p.total; j.cov.waiting = p.waiting; emit(); }, signal)
      : new Map();
    j.cov.finished = true;
    emit();
    return analyseCoverage(plan, answers, elsewhere.map);
  })();

  // «Orden indistinto»: Stockfish on this device, a few checks at a time kept in the repertoire
  const order = (async () => {
    if (!cands.length) { j.ord.finished = true; emit(); return; }
    const engine = new Engine();
    try {
      await engine.ready;
      let batch: { id: string; ok: boolean; diff: number; depth: number }[] = [];
      for (const [i, c] of cands.entries()) {
        try { batch.push({ id: c.id, ...(await checkOne(engine, c)) }); } catch { /* left for the next one */ }
        j.ord.done = i + 1;
        emit();
        if (batch.length >= 5 || i === cands.length - 1) {
          if (batch.length) await api.order(inp.worldToken, { checked: batch }).catch(() => {});
          batch = [];
        }
      }
    } finally {
      engine.destroy();
      j.ord.finished = true;
      emit();
    }
  })();

  // both finish (the checks of Stockfish are kept even when Lichess could not be asked)
  const [covDone] = await Promise.allSettled([coverage, order]);
  if (covDone.status === 'rejected') throw covDone.reason;
  const cov = covDone.value;
  j.state = 'saving';
  emit();
  const doorKeys: Partial<Record<'w' | 'b', string>> = {};
  if (doors.w) doorKeys.w = doors.w;
  if (doors.b) doorKeys.b = doors.b;
  j.result = await api.saveDepuration(inp.worldToken, {
    v: 1, ver: inp.coverage.ver,
    lines: lines.map((l) => lineFp(l.color, l.line)),
    doors: plan.doors, doorKeys,
    coverage: { gaps: cov.gaps.slice(0, 400), analysed: cov.analysed, withoutData: cov.withoutData, truncated: cov.truncated },
  });
  j.state = 'done';
  emit();
}
