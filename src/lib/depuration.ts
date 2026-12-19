/**
 * «Depuración del repertorio», in the background: it belongs to the app, not to a screen, so it goes on while the
 * player trains or moves between tabs. It runs «Variantes no consideradas» (the opening explorer, through the server;
 * its answers are cached there, so only new positions wait for Lichess) and «Orden indistinto» (Stockfish on this
 * device, only for candidates never checked), side by side, then keeps the result in the repertoire for everyone
 * with access. One at a time.
 */
import { analyseCoverage, COVERAGE, coverageFollowUps, DEP_RULES, doorFrom, lineChances, lineFp, lineTheory, needsDepuration, planCoverage, STAT_MAX_CP, type Depuration, type LineStat } from '../../shared/coverage';
import { posKey, traceLine } from '../../shared/repertoire';
import { judgeReplies, ORDER, orderCandidates, replyOk, type OrderCand, type OrderCheck, type OrderSettings } from '../../shared/order';
import type { CoverageSettings, Repertoire } from '../../shared/types';
import { api, ApiError } from './api';
import { covLinesOf, fetchAnswers, fetchMasters, fetchPositions, loadElsewhere } from './coverage';
import { Chess } from 'chess.js';
import type { CovAnswer } from '../../shared/coverage';
import { Engine } from './engine';
import { tr } from '../../shared/tr';

export interface DepJob {
  worldId: string;
  worldName: string;
  state: 'run' | 'saving' | 'done' | 'error';
  /** «Variantes no consideradas»: positions answered of those to ask; `waiting`: Lichess asked to wait */
  cov: { done: number; total: number; waiting: boolean; queued?: boolean; finished: boolean; /** following replies back to the repertoire */ follow?: { done: number; total: number } };
  /** «Orden indistinto»: candidates checked of those to check; `replies`: the rival's answers asked first (explorer) */
  ord: { done: number; total: number; finished: boolean; replies?: { done: number; total: number } };
  /** the score of each line's last position (Stockfish), for «Más fuerte» */
  ev: { done: number; total: number };
  /** the player's own moves against the masters' games (theory, curated choices, novelties) */
  th: { done: number; total: number };
  error?: string;
  /** `lichess_token`: the device must connect with Lichess again */
  code?: string;
  result?: Depuration;
}

let job: DepJob | null = null;
const listeners = new Set<(j: DepJob | null) => void>();
const copy = (x: DepJob): DepJob => ({ ...x, cov: { ...x.cov, ...(x.cov.follow ? { follow: { ...x.cov.follow } } : {}) }, ord: { ...x.ord, ...(x.ord.replies ? { replies: { ...x.ord.replies } } : {}) }, ev: { ...x.ev }, th: { ...x.th } });
const emit = () => { const j = job ? copy(job) : null; listeners.forEach((f) => f(j)); };

export const depJob = {
  get: (): DepJob | null => (job ? copy(job) : null),
  subscribe(f: (j: DepJob | null) => void) { listeners.add(f); return () => { listeners.delete(f); }; },
  /** A finished job (done or failed) leaves the screen. */
  clear() { if (job && job.state !== 'run' && job.state !== 'saving') { job = null; emit(); } },
  running: () => !!job && (job.state === 'run' || job.state === 'saving'),
};

/** The share of the work done (0..1). */
export function depProgress(j: DepJob): number {
  const total = j.cov.total + (j.cov.follow?.total ?? 0) + j.ord.total + j.ev.total + j.th.total;
  return total ? Math.min(1, (j.cov.done + (j.cov.follow?.done ?? 0) + j.ord.done + j.ev.done + j.th.done) / total) : 0;
}

/** Stockfish's verdict on one candidate: both moves from the position, at the deepest depth both reached. */
export async function checkOne(engine: Engine, c: OrderCand): Promise<Omit<OrderCheck, 'reply'>> {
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
  /** the last «Depuración» (the scores of the lines that did not change are kept) */
  prev: Depuration | null;
}

/** Stockfish's time for the last position of each line. */
const EVAL_MS = 1000;

/** Starts a «Depuración» (false: another one is running). */
export function startDepuration(inp: DepInput): boolean {
  if (depJob.running()) return false;
  job = {
    worldId: inp.worldId, worldName: inp.worldName, state: 'run',
    cov: { done: 0, total: 0, waiting: false, finished: false }, ord: { done: 0, total: 0, finished: false }, ev: { done: 0, total: 0 }, th: { done: 0, total: 0 },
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
  // «Orden indistinto»: the candidates never checked, or checked before the rival's replies counted
  const cands = orderCandidates(lines, doorFrom(lines, doors)).filter((c) => !c.inRep && !inp.order.checked[c.id]?.reply);
  // the rival to move after the repertoire's move and after the early one: how they answer in each
  const after = (fen: string, u: string) => { const c = new Chess(fen); c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); return { key: posKey(c), fen: c.fen() }; };
  const sides = new Map(cands.map((c) => [c.id, { a: after(c.fen, c.e), b: after(c.fen, c.m) }]));
  const replyPositions = new Map<string, { key: string; fen: string }>();
  for (const x of sides.values()) { replyPositions.set(x.a.key, x.a); replyPositions.set(x.b.key, x.b); }
  // «Más fuerte»: the last position of each line (once per position), except those scored in the last depuration
  const fps = lines.map((l) => lineFp(l.color, l.line));
  const scores = new Map<number, number | null>();
  const toScore = new Map<string, { fen: string; color: 'w' | 'b'; lines: number[] }>();
  for (const [i, l] of lines.entries()) {
    const old = inp.prev?.stats?.[fps[i]];
    if (old && old.e !== null) { scores.set(i, old.e); continue; }
    const t = traceLine(l.line);
    if (!t) { scores.set(i, null); continue; }
    const k = `${l.color}|${t.endKey}`;
    const x = toScore.get(k) ?? { fen: t.endFen, color: l.color, lines: [] };
    x.lines.push(i);
    toScore.set(k, x);
  }
  // the player's own moves: one position each (masters' base only), for theory and novelties in the Atlas
  const own = new Map<string, { key: string; fen: string }>();
  for (const l of lines) for (const st of traceLine(l.line)?.steps ?? []) if (st.turn === l.color && !own.has(st.key)) own.set(st.key, { key: st.key, fen: st.fen });
  j.cov.total = plan.nodes.length;
  j.ord.total = cands.length;
  j.ev.total = toScore.size;
  j.th.total = own.size;
  emit();
  const signal = new AbortController().signal;
  if ((plan.nodes.length || cands.length) && !inp.lichessToken) throw new ApiError(401, 'lichess_token', tr('Conecta con Lichess para depurar el repertorio.'));
  const waitFor = (p: { waiting: boolean; queued?: boolean }) => { j.cov.waiting = p.waiting; j.cov.queued = !!p.queued; emit(); };

  // the rival's replies of the candidates first (few positions, most of them cached): Stockfish needs them
  const replies: Promise<Map<string, CovAnswer>> = replyPositions.size
    ? fetchPositions([...replyPositions.values()], inp.lichessToken, (p) => { j.ord.replies = { done: p.done, total: p.total }; waitFor(p); }, signal, inp.worldToken)
        .finally(() => { delete j.ord.replies; emit(); })
    : Promise.resolve(new Map());

  // «Variantes no consideradas»: the network (and Lichess's waits)
  const coverage = (async () => {
    await replies.catch(() => undefined);
    const colors = [...new Set(lines.map((l) => l.color))];
    const elsewhere = inp.account ? await loadElsewhere(colors, inp.worldId).catch(() => ({ map: new Map<string, string>(), sig: '' })) : { map: new Map<string, string>(), sig: '' };
    const answers = plan.nodes.length
      ? await fetchAnswers(plan, inp.lichessToken, (p) => { j.cov.done = p.done; j.cov.total = p.total; j.cov.waiting = p.waiting; j.cov.queued = !!p.queued; emit(); }, signal, inp.worldToken)
      : new Map();
    // replies out of the repertoire that may come back to it: follow them with the databases' moves, a level a round,
    // the most likely first (each round, at most `followRound` positions; in all, `followNodes`)
    let asked = 0;
    for (let round = 0; round < 20 && asked < COVERAGE.followNodes; round++) {
      const need = coverageFollowUps(plan, answers, elsewhere.map).filter((x) => !answers.has(x.key)).slice(0, Math.min(COVERAGE.followRound, COVERAGE.followNodes - asked));
      if (!need.length) break;
      const before = asked;
      j.cov.follow = { done: before, total: before + need.length };
      emit();
      const got = await fetchPositions(need, inp.lichessToken, (p) => { j.cov.follow = { done: before + p.done, total: before + p.total }; waitFor(p); }, signal, inp.worldToken);
      // a position without an answer is not asked again: it stays without data
      for (const x of need) answers.set(x.key, got.get(x.key) ?? { masters: null, lichess: null });
      asked += need.length;
    }
    const masters = own.size
      ? await fetchMasters([...own.values()], inp.lichessToken, (p) => { j.th.done = p.done; j.th.total = p.total; j.cov.waiting = p.waiting; j.cov.queued = !!p.queued; emit(); }, signal, inp.worldToken)
      : new Map();
    j.cov.finished = true;
    emit();
    return { res: analyseCoverage(plan, answers, elsewhere.map), answers, masters };
  })();

  // «Orden indistinto»: Stockfish on this device, a few checks at a time kept in the repertoire
  const order = (async () => {
    if (!cands.length && !toScore.size) { j.ord.finished = true; emit(); return; }
    const engine = new Engine();
    try {
      await engine.ready;
      for (const x of toScore.values()) {
        let e: number | null = null;
        try {
          const a = await engine.analyse(x.fen, EVAL_MS);
          if (a.cands.length) {
            const cp = Math.max(...a.cands.map((c) => c.cp));
            const mine = x.fen.split(' ')[1] === x.color ? cp : -cp;
            e = Math.max(-STAT_MAX_CP, Math.min(STAT_MAX_CP, Math.round(mine)));
          }
        } catch { /* no score this time */ }
        for (const i of x.lines) scores.set(i, e);
        j.ev.done++;
        emit();
      }
      // without the rival's replies nothing is checked: they stay for the next one
      const answers = cands.length ? await replies.catch(() => null) : null;
      let batch: ({ id: string } & OrderCheck)[] = [];
      for (const [i, c] of cands.entries()) {
        if (answers) {
          const x = sides.get(c.id)!;
          const reply = judgeReplies(answers.get(x.a.key), answers.get(x.b.key), c.replies);
          try {
            // a rival who answers otherwise is enough: no need for Stockfish
            batch.push({ id: c.id, ...(replyOk(reply) ? await checkOne(engine, c) : { ok: false, diff: 0, depth: 0 }), reply });
          } catch { /* left for the next one */ }
        }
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
  const cov = covDone.value.res;
  const chances = lineChances(plan, lines, covDone.value.answers);
  const stats: Record<string, LineStat> = {};
  for (const [i, fp] of fps.entries()) stats[fp] = { p: chances[i], e: scores.get(i) ?? null, ...lineTheory(lines[i].color, lines[i].line, covDone.value.masters) };
  j.state = 'saving';
  emit();
  const doorKeys: Partial<Record<'w' | 'b', string>> = {};
  if (doors.w) doorKeys.w = doors.w;
  if (doors.b) doorKeys.b = doors.b;
  j.result = await api.saveDepuration(inp.worldToken, {
    v: 1, rules: DEP_RULES, ver: inp.coverage.ver,
    lines: fps,
    doors: plan.doors, doorKeys,
    coverage: { gaps: cov.gaps.slice(0, 400), analysed: cov.analysed, withoutData: cov.withoutData, truncated: cov.truncated },
    stats,
  });
  j.state = 'done';
  emit();
}

/* ---------- «Depurar los que no estén al día», from the Sala ---------- */

/** The master's round of the repertoires: each one checked, and depurated if it is not up to date, one after another. */
export interface DepBatch {
  state: 'run' | 'done' | 'stopped';
  total: number;
  /** repertoires already looked at */
  seen: number;
  /** the one being looked at or depurated */
  current: string | null;
  depurated: string[];
  upToDate: number;
  /** without lines to depurate */
  empty: number;
  failed: { name: string; error: string }[];
  /** why the round stopped before the end (the Lichess connection, the daily quota, or the master) */
  stop?: string;
}

let batch: DepBatch | null = null;
const batchListeners = new Set<(b: DepBatch | null) => void>();
const batchCopy = (b: DepBatch): DepBatch => ({ ...b, depurated: [...b.depurated], failed: [...b.failed] });
const emitBatch = () => { const b = batch ? batchCopy(batch) : null; batchListeners.forEach((f) => f(b)); };

export const depBatch = {
  get: (): DepBatch | null => (batch ? batchCopy(batch) : null),
  subscribe(f: (b: DepBatch | null) => void) { batchListeners.add(f); return () => { batchListeners.delete(f); }; },
  running: () => batch?.state === 'run',
  /** No new depuration starts; the one running finishes. */
  stop() { if (batch?.state === 'run') { batch.state = 'stopped'; batch.stop = tr('Detenida por el maestro: la depuración en curso termina.'); emitBatch(); } },
};

/** The current job's end (done or failed). */
function jobEnd(): Promise<DepJob | null> {
  return new Promise((done) => {
    const off = depJob.subscribe((j) => { if (!j || (j.state !== 'run' && j.state !== 'saving')) { off(); done(j); } });
  });
}

/**
 * Goes through the repertoires as the master (each one entered with the Sala's key) and depurates those that are not
 * up to date, one at a time on this device, with this device's Lichess token. A depuration already running finishes
 * first. Without the Lichess connection or past the daily quota the round stops; any other failure is noted and it
 * goes on with the next.
 */
export async function depurateAll(worlds: { id: string; name: string }[], adminToken: string, lichessToken: string): Promise<void> {
  if (batch?.state === 'run') return;
  const b: DepBatch = { state: 'run', total: worlds.length, seen: 0, current: null, depurated: [], upToDate: 0, empty: 0, failed: [] };
  batch = b;
  emitBatch();
  for (const w of worlds) {
    if (b.state !== 'run') break;
    b.current = w.name;
    emitBatch();
    try {
      const { token } = await api.admin.enter(adminToken, w.id);
      const [c, prev] = await Promise.all([api.content(token), api.depuration(token)]);
      const reps = c.reps.filter((r) => r.lines.length > 0);
      if (!reps.length || !c.coverage || !c.order) b.empty++;
      else if (!needsDepuration(prev, covLinesOf(reps), c.coverage.doors)) b.upToDate++;
      else {
        if (depJob.running()) await jobEnd();
        const end = jobEnd();
        if (!startDepuration({ worldId: w.id, worldName: w.name, worldToken: token, lichessToken, reps, coverage: c.coverage, order: c.order, account: false, prev })) {
          throw new Error(tr('Ya hay una depuración en marcha.'));
        }
        const j = await end;
        if (j?.state === 'done') b.depurated.push(w.name);
        else {
          b.failed.push({ name: w.name, error: j?.error ?? tr('Se interrumpió.') });
          if (j?.code === 'lichess_token' || j?.code === 'lichess_quota') { b.state = 'stopped'; b.stop = j.error; }
        }
      }
    } catch (e) {
      b.failed.push({ name: w.name, error: e instanceof Error ? e.message : String(e) });
    }
    b.seen++;
    emitBatch();
  }
  if (b.state === 'run') b.state = 'done';
  b.current = null;
  emitBatch();
}
