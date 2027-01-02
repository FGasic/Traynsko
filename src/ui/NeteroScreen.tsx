import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { OrderAltFn } from '../../shared/order';
import type { Api } from 'chessground/api';
import type { Key } from 'chessground/types';
import type { Move, Square } from 'chess.js';
import { Board, cgColor, destsOf } from './Board';
import { Icon } from './parts';
import { RecordFacts, TopThree } from './Atlas';
import { SessionCompare } from './Progreso';
import type { AwardResult } from './TrainScreen';
import type { Line, RepMeta, Repertoire } from '../../shared/types';
import { lineFingerprint } from '../../shared/atlas';
import { addAttempts, localDay, notaText, recordFor, sessionAttempts, topKey, type NeteroLog, type NeteroMode, type NeteroRecord, type NeteroScope, type NeteroState, type NeteroSummary } from '../../shared/netero';
import { FORJA, forjaChange, heatOf, temperedToday } from '../../shared/forja';
import { Embers } from './LineManager';
import { lineTitleOf } from '../../shared/repertoire';
import type { ForkFn } from '../../shared/tourney';
import { CAMPAIGN, type CampaignFinish, type CampaignOutcome, type CampaignView } from '../../shared/campaign';
import { lineKey } from '../../shared/picks';
import { CampaignCard, CampaignGame, CampaignResultSheet, type GameEnd } from './Campaign';
import type { NewGame } from '../lib/api';
import type { ReviewGame } from '../lib/review';
import { liveCampaign, type CampaignLocal } from '../lib/campaign';
import type { Maia } from '../lib/maia';
import type { SaveResult } from './TrainScreen';
import { randomRival, rememberRival } from '../lib/rivals';
import {
  AUTOPILOT_MS, NeteroRun, deviceKind, fmtDuration, fmtSec, planCampaign, planErrors, planForja, planFromKeys, planFull, planReview,
  type FailEntry, type LineEnd, type Plan,
} from '../lib/netero';
import type { NeteroResult } from '../lib/api';
import { prefs, type Settings } from '../lib/prefs';
import { sound } from '../lib/sound';
import { useBoardFit } from '../lib/fit';
import { START_FEN } from '../lib/pgn';
import { fmtDate, pct } from './format';
import { tr, tx, tl, getLang } from '../lib/i18n';

interface Props {
  /** the Netero tab is on screen (leaving it pauses the session) */
  active: boolean;
  worldId: string;
  worldName: string;
  settings: Settings;
  reps: Repertoire[];
  /** lines left out of training (Biblioteca) */
  off: Set<string>;
  linesLoaded: boolean;
  playerName: string;
  account: boolean;
  /** the Lichess id of the account (to mark its place in a Top 3) */
  userId: string | null;
  signingIn: boolean;
  /** records, best times, review queue and Top 3 lists (null: no account, or not loaded yet) */
  netero: NeteroState | null;
  neteroError: string | null;
  onRetryLoad(): void;
  medalFps: Set<string>;
  onAwardMedal(rep: RepMeta, line: Line, via: 'game' | 'netero'): Promise<AwardResult>;
  /** Saves a finished session (account only). Throws with a message when it fails. */
  onSave(s: NeteroSummary): Promise<NeteroResult>;
  onUpdateSettings(p: Partial<Settings>): void;
  onLogin(): void;
  goTo(tab: string): void;
  /** the Campaign: its state on the server (null: no account, or not loaded yet) */
  campaign: CampaignView | null;
  campaignError: string | null;
  onRetryCampaign(): void;
  /** Sends the day's game result; resolves with the server's answer. */
  onFinishCampaign(f: CampaignFinish): Promise<CampaignOutcome>;
  onSaveGame(g: GameEnd['game']): Promise<SaveResult>;
  /** a saved game in the viewer, over this screen */
  onOpenGame(id: string): void;
  /** «Analizar con Trayner» for the Campaign's game, over this screen; its review may follow the game while it is played, and go on when it is over (null: it is left behind) */
  onAnalyse(g: NewGame): void;
  onPlaying(g: ReviewGame, mine: boolean): void;
  onGameOver(g: NewGame | null): void;
  /** the network behind Trayner, shared with Entrenar */
  maia: () => Maia;
  /** «Orden indistinto»: which of the player's later moves may come first (null: only the line's order) */
  orderAlt: OrderAltFn | null;
  /** «Preparación de torneo»: the moves of the repertoire's other lines are not fails */
  fork: ForkFn | null;
  /** «Repasar» from the Atlas: these lines, once (`id` tells one request from the next) */
  review: { id: number; keys: string[] } | null;
  onReviewTaken(): void;
  /** Progreso: the lines due for review (gone cold or to review), the oldest first; the Campaign makes room for them */
  due: string[];
  /** Forja: the hot lines, the hottest first (the Campaign takes them first) */
  hot: string[];
  /** Progreso's attempts before this session (account only): the report says what the session did to each line's heat */
  progress: NeteroLog | null;
}

/** The rival's reply of the line, and the first move of a line. */
const AUTO_MS = 320;
const AUTO_FIRST_MS = 480;
/** The pause between lines, long enough to read the banner. */
const BETWEEN_MS = { clean: 1100, repeat: 1700, finish: 700 };

const MODE_NAME: Record<NeteroMode, string> = { full: tl('Netero completo'), daily: tl('Netero diario'), errors: tl('Repetir errores'), campaign: tl('Campaña · memoria'), review: tl('Repaso'), forja: tl('Forja') };


type Report = {
  plan: Plan;
  summary: NeteroSummary;
  score: { nota: number; precision: number; ritmo: number; meanMs: number };
  fails: FailEntry[];
  state: 'saving' | 'saved' | 'error' | 'guest';
  result?: NeteroResult;
  message?: string;
  /** Forja: the lines this session heated, cooled a step or forged (their titles) */
  forja?: { heated: string[]; cooled: string[]; forged: string[] };
};

type Banner = { text: string; kind: 'good' | 'bad' | 'info' };

export function NeteroScreen(p: Props) {
  const pRef = useRef(p);
  pRef.current = p;
  const cg = useRef<Api | null>(null);
  const run = useRef<NeteroRun | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const best = useRef<Record<string, number>>({});
  const [, setVer] = useState(0);
  const bump = () => setVer((v) => v + 1);
  const [flash, setFlash] = useState(0);
  const [banner, setBannerState] = useState<Banner | null>(null);
  const bannerTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [promo, setPromo] = useState<{ orig: Key; dest: Key } | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [confirmQuit, setConfirmQuit] = useState(false);
  const [saved, setSaved] = useState(() => prefs.netero(p.worldId));
  const [hintMove, setHintState] = useState<string | null>(null);
  const hintRef = useRef<string | null>(null);
  const setHintMove = (v: string | null) => { hintRef.current = v; setHintState(v); };
  const wake = useRef<any>(null);
  const trainRef = useRef<HTMLDivElement>(null);
  const movesRef = useRef<HTMLElement>(null);
  useBoardFit(trainRef);

  const r = run.current;

  /* ---------- what can be played ---------- */
  const worldScope: NeteroScope = { kind: 'world', id: p.worldId, name: p.worldName };
  const scopes = useMemo(() => {
    const list: { scope: NeteroScope; plan: Plan }[] = [{ scope: worldScope, plan: planFull(p.reps, p.off, worldScope) }];
    if (p.reps.length > 1) for (const rep of p.reps) {
      const scope: NeteroScope = { kind: 'rep', id: rep.id, name: rep.name };
      list.push({ scope, plan: planFull(p.reps, p.off, scope) });
    }
    return list;
  }, [p.reps, p.off, p.worldId, p.worldName, getLang()]);
  const records = p.netero?.records ?? [];
  const today = localDay();
  // the Campaign kept on this device: today's (or yesterday's, if it is still being played)
  const [camp, setCampState] = useState<CampaignLocal | null>(() => liveCampaign(prefs.campaign(p.worldId), p.worldId, localDay()));
  const campRef = useRef(camp);
  campRef.current = camp;
  const setCamp = (c: CampaignLocal | null) => { campRef.current = c; prefs.saveCampaign(pRef.current.worldId, c); setCampState(c); };
  /** the Campaign's game on its way to the player's log: its id there, or undefined if it could not be saved */
  const gameSaving = useRef<Promise<string | undefined> | null>(null);
  const [showGame, setShowGame] = useState(false);
  const [memoryDone, setMemoryDone] = useState<{ nota: number; fails: number; list: FailEntry[] } | null>(null);
  const [campSave, setCampSave] = useState<{ saving: boolean; error: string | null; open: boolean }>({ saving: false, error: null, open: false });

  // a session saved on this device: it can be resumed while its lines are still in the repertoire
  const resumable = useMemo(() => {
    if (!saved || !p.linesLoaded || run.current || saved.mode === 'campaign') return null;
    return NeteroRun.restore(saved, p.reps);
  }, [saved, p.linesLoaded, p.reps, r, getLang()]);

  /* ---------- board ---------- */
  function sync() {
    const api = cg.current, x = run.current;
    if (!api || !x) return;
    if (!x.userTurn) api.cancelMove();
    api.set({
      fen: x.chess.fen(),
      orientation: cgColor(x.color),
      turnColor: cgColor(x.chess.turn()),
      lastMove: x.lastMove as Key[] | undefined,
      check: x.chess.inCheck() ? cgColor(x.chess.turn()) : false,
      movable: { free: false, color: x.status === 'play' && !x.paused ? cgColor(x.color) : undefined, dests: x.userTurn ? destsOf(x.chess) : new Map(), showDests: true },
      premovable: { enabled: false },
      highlight: { lastMove: true, check: true, custom: new Map() },
    });
    paintHint();
  }

  function paintHint() {
    const api = cg.current, x = run.current, h = hintRef.current;
    if (!api) return;
    const valid = !!h && !!x && x.userTurn && x.expected === h;
    if (h && !valid) { hintRef.current = null; setHintState(null); }
    api.setAutoShapes(valid ? [{ orig: h!.slice(0, 2) as Key, dest: h!.slice(2, 4) as Key, brush: 'green' }] : []);
  }

  function showBanner(b: Banner | null, ms = 1600) {
    clearTimeout(bannerTimer.current);
    setBannerState(b);
    if (b) bannerTimer.current = setTimeout(() => setBannerState(null), ms);
  }

  /* ---------- keeping it on the device ---------- */
  function persist() {
    const x = run.current;
    if (!x || x.status === 'done' || x.status === 'ready') return;
    prefs.saveNetero(pRef.current.worldId, x.snapshot());
  }
  function forget() {
    prefs.saveNetero(pRef.current.worldId, null);
    setSaved(null);
  }

  /* ---------- the driver: the rival's moves and the pause between lines ---------- */
  function drive() {
    clearTimeout(timer.current);
    timer.current = undefined;
    const x = run.current;
    if (!x || x.paused) return;
    if (x.status === 'play' && x.autoDue) {
      timer.current = setTimeout(() => {
        const res = x.autoMove();
        if (!res) return;
        const api = cg.current;
        if (api) api.move(res.move.from as Key, res.move.to as Key);
        moveSound(res.move);
        after(res.end);
      }, x.ply === 0 ? AUTO_FIRST_MS : x.inAutopilot ? AUTOPILOT_MS : AUTO_MS);
    } else if (x.status === 'between' && x.lastEnd) {
      const e = x.lastEnd;
      timer.current = setTimeout(() => {
        const step = x.next();
        if (step === 'finish') finish();
        else if (step) { sync(); persist(); drive(); bump(); }
      }, e.next === 'finish' ? BETWEEN_MS.finish : e.clean ? BETWEEN_MS.clean : BETWEEN_MS.repeat);
    }
  }

  function moveSound(m: Move) {
    if (m.san.includes('+') || m.san.includes('#')) sound.check();
    else if (m.flags.includes('k') || m.flags.includes('q')) sound.castle();
    else if (m.captured) sound.capture();
    else sound.move();
  }

  /** After any move: the board, the line's end if it came, the device copy and the next step. */
  function after(end?: LineEnd) {
    setHintMove(null);
    sync();
    if (end) lineEnded(end);
    persist();
    drive();
    bump();
  }

  function lineEnded(e: LineEnd) {
    const x = run.current!;
    const item = x.item;
    if (!e.clean) { sound.wrong(); showBanner({ text: tr('Con errores: repítela desde poco antes del fallo, sin fallos.'), kind: 'bad' }, BETWEEN_MS.repeat + 300); return; }
    sound.phase();
    let text = e.pass > 1 ? tr('Repetición limpia.') : tr('Línea perfecta.');
    if (e.avgMs !== null && !e.full) {
      // asked from the middle (the autopilot played its start): not comparable with the best time
      text += tr(' {0}/jug', fmtSec(e.avgMs));
      showBanner({ text, kind: 'good' }, BETWEEN_MS.clean + 500);
    } else if (e.avgMs !== null) {
      const prev = best.current[e.key];
      text += tr(' {0}/jug', fmtSec(e.avgMs));
      if (prev !== undefined) {
        const d = e.avgMs - prev;
        text += tr(' ({0}{1} s)', d <= 0 ? '−' : '+', fmtSec(Math.abs(d)).replace(' s', ''));
      }
      if (prev === undefined || e.avgMs < prev) best.current[e.key] = e.avgMs;
      showBanner({ text, kind: prev === undefined ? 'good' : e.avgMs <= prev ? 'good' : 'bad' }, BETWEEN_MS.clean + 500);
    } else {
      showBanner({ text, kind: 'good' }, BETWEEN_MS.clean + 300);
    }
    // the first clean pass of a line earns its emblem, if the player didn't have it yet
    if (e.pass === 1 && pRef.current.account && !pRef.current.medalFps.has(lineFingerprint(item.rep.color, item.line))) {
      pRef.current.onAwardMedal(item.rep, item.line, 'netero').catch(() => { /* the line is still done; the Atlas shows what was saved */ });
    }
  }

  /* ---------- sessions ---------- */
  function start(plan: Plan) {
    clearTimeout(timer.current);
    if (!plan.lines.length) return;
    forget();
    setReport(null);
    setConfirmQuit(false);
    setHintMove(null);
    showBanner(null);
    best.current = { ...(pRef.current.netero?.best ?? {}) };
    run.current = new NeteroRun(plan, pRef.current.worldId);
    sync();
    bump();
  }

  /** «Comenzar»: the clock starts. */
  function begin() {
    const x = run.current;
    if (!x || x.status !== 'ready') return;
    x.begin();
    persist();
    sync();
    drive();
    bump();
    try { (navigator as any).wakeLock?.request('screen').then((w: any) => { wake.current = w; }).catch(() => {}); } catch { /* not available */ }
  }

  function resumeSaved() {
    if (!resumable) return;
    best.current = { ...(pRef.current.netero?.best ?? {}) };
    run.current = resumable;
    setReport(null);
    sync();
    bump();
  }

  function pause() {
    const x = run.current;
    if (!x || x.paused || x.status === 'done' || x.status === 'ready') return;
    clearTimeout(timer.current);
    timer.current = undefined;
    x.pause();
    cg.current?.cancelMove();
    setPromo(null);
    persist();
    sync();
    bump();
  }

  function resume() {
    const x = run.current;
    if (!x || !x.paused) return;
    x.resume();
    sync();
    drive();
    bump();
  }

  /** Leave a session: in the Campaign's memory phase, the day's Campaign goes too (it can be started again). */
  function quit() {
    if (run.current?.plan.mode === 'campaign' && campRef.current?.phase === 'memory') setCamp(null);
    closeRun();
  }

  function closeRun() {
    clearTimeout(timer.current);
    run.current = null;
    cg.current = null;   // the board goes away with the session
    forget();
    setConfirmQuit(false);
    setReport(null);
    setPromo(null);
    showBanner(null);
    releaseWake();
    bump();
  }

  function releaseWake() {
    try { wake.current?.release?.(); } catch { /* ignore */ }
    wake.current = null;
  }

  function finish() {
    const x = run.current;
    if (!x) return;
    forget();
    releaseWake();
    sound.end();
    sync();
    const summary = x.summary(deviceKind(), localDay());
    const live = x.live;
    if (x.plan.mode === 'campaign') { memoryPhaseDone(x, summary); return; }
    const rep: Report = {
      plan: x.plan, summary,
      score: { nota: live.nota, precision: live.precision, ritmo: live.ritmo, meanMs: live.nodes ? live.thinkMs / live.nodes : 0 },
      fails: x.failList,
      state: pRef.current.account ? 'saving' : 'guest',
      forja: forjaOf(x, summary),
    };
    setReport(rep);
    bump();
    if (pRef.current.account) save(rep);
  }

  /* ---------- the Campaign ---------- */
  function startCampaign(startLevel?: number) {
    const v = pRef.current.campaign;
    if (!v) return;
    // the hot lines first (Forja), then the review queue (what the Forja has not seen yet, or without the log)
    const first = [...new Set([...pRef.current.hot, ...(pRef.current.netero?.queue ?? [])])];
    const plan = planCampaign(pRef.current.reps, pRef.current.off, first, CAMPAIGN.lines, Math.random, pRef.current.due);
    if (!plan.lines.length) return;
    setCamp({
      v: 1, worldId: pRef.current.worldId, day: localDay(), phase: 'memory', lines: plan.lines.map((x) => x.key),
      nota: null, fails: 0, gameLine: null, rival: '', level: v.campaign?.level ?? startLevel ?? CAMPAIGN.startDefault,
      ...(v.campaign ? {} : { start: startLevel ?? CAMPAIGN.startDefault }),
    });
    start(plan);
  }

  function continueCampaign() {
    const c = campRef.current;
    if (!c) return;
    if (c.phase === 'memory') {
      const snap = prefs.netero(pRef.current.worldId);
      const back = snap && snap.mode === 'campaign' ? NeteroRun.restore(snap, pRef.current.reps) : null;
      if (back) { best.current = { ...(pRef.current.netero?.best ?? {}) }; run.current = back; setReport(null); sync(); bump(); return; }
      const plan = planFromKeys(pRef.current.reps, c.lines, 'campaign');
      if (plan.lines.length) start(plan); else setCamp(null);
      return;
    }
    if (c.phase === 'game') { setShowGame(true); return; }
    if (c.phase === 'saving') { setShowGame(true); sendFinish(); }
  }

  /** The memory phase is over: the game's line and rival are drawn, and the result goes to the server in the background. */
  /** What the session did to the heat of its lines, by title (needs the attempts read before it: account only). */
  function forjaOf(x: NeteroRun, summary: NeteroSummary): Report['forja'] {
    const before = pRef.current.progress?.lines;
    if (!pRef.current.account || !before) return undefined;
    const add = sessionAttempts(summary);
    const ch = forjaChange(before, addAttempts(before, add), add.map((a) => a.k));
    const title = new Map(x.plan.lines.map((l) => [l.key, lineTitleOf(l.line)]));
    const t = (ks: string[]) => ks.map((k) => title.get(k) ?? '').filter(Boolean);
    return { heated: t(ch.heated), cooled: t(ch.cooled), forged: t(ch.forged) };
  }

  function memoryPhaseDone(x: NeteroRun, summary: NeteroSummary) {
    const live = x.live;
    const keys = x.plan.lines.map((l) => l.key);
    const recent = prefs.recentRivals();
    const rival = randomRival(recent);
    prefs.saveRecentRivals(rememberRival(recent, rival));
    const c = campRef.current;
    setCamp({
      ...(c ?? { v: 1, worldId: pRef.current.worldId, day: localDay(), lines: keys, level: CAMPAIGN.startDefault }),
      phase: 'game', nota: live.nota, fails: x.fails, gameLine: keys[Math.floor(Math.random() * keys.length)], rival, game: undefined,
    } as CampaignLocal);
    setMemoryDone({ nota: live.nota, fails: x.fails, list: x.failList });
    if (pRef.current.account) pRef.current.onSave(summary).catch(() => { /* best times and the review queue: not essential */ });
    bump();
  }

  function playCampaignGame() {
    setMemoryDone(null);
    closeRun();
    setShowGame(true);
  }

  function gameEnded(e: GameEnd) {
    const c = campRef.current;
    if (!c) return;
    setCamp({ ...c, phase: 'saving', finish: { result: e.result, moves: e.moves, resigned: e.resigned }, game: undefined, played: e.game });
    saveGame(e.game, c);
    sendFinish();
    pRef.current.onGameOver(e.game);
  }

  function saveGame(g: NewGame, c: CampaignLocal) {
    gameSaving.current = pRef.current.onSaveGame(g).then((r) => {
      const now = campRef.current;
      if (r.gameId && now?.finish && now.day === c.day && now.worldId === c.worldId) setCamp({ ...now, gameId: r.gameId });
      return r.gameId;
    }, () => undefined /* the Campaign's result still goes */);
  }
  /** analysing the game: if its first save did not get through, it is tried again */
  async function keepGame() {
    await gameSaving.current;
    const c = campRef.current;
    if (c?.played && !c.gameId) saveGame(c.played, c);
  }

  async function sendFinish() {
    const c = campRef.current;
    if (!c?.finish) return;
    setCampSave({ saving: true, error: null, open: true });
    try {
      const outcome = await pRef.current.onFinishCampaign({ day: c.day, ...c.finish, rival: c.rival, nota: c.nota, ...(c.start ? { start: c.start } : {}) });
      setCamp({ ...campRef.current!, phase: 'done', outcome });
      setCampSave({ saving: false, error: null, open: true });
    } catch (e: any) {
      if (e?.code === 'campaign_done') { setCamp({ ...campRef.current!, phase: 'done' }); setCampSave({ saving: false, error: null, open: true }); }
      else setCampSave({ saving: false, error: e?.message ?? tr('No se pudo guardar la Campaña.'), open: true });
    }
  }

  /** «Ver partida»: the game itself, over the result; the log if it is not known which one it is */
  async function openCampaignGame() {
    const id = campRef.current?.gameId ?? await gameSaving.current;
    if (id) { pRef.current.onOpenGame(id); return; }
    closeCampaignResult();
    pRef.current.goTo('games');
  }

  function closeCampaignResult() {
    pRef.current.onGameOver(null);
    setCampSave({ saving: false, error: null, open: false });
    setShowGame(false);
  }

  async function save(rep: Report) {
    setReport({ ...rep, state: 'saving', message: undefined });
    try {
      const result = await pRef.current.onSave(rep.summary);
      setReport((cur) => (cur && cur.summary === rep.summary ? { ...cur, state: 'saved', result } : cur));
    } catch (e: any) {
      setReport((cur) => (cur && cur.summary === rep.summary ? { ...cur, state: 'error', message: e?.message ?? tr('No se pudo guardar la sesión.') } : cur));
    }
  }

  /* ---------- the player's moves ---------- */
  function commit(uci: string) {
    const x = run.current;
    if (!x) return;
    x.orderAlt = pRef.current.orderAlt;
    x.fork = pRef.current.fork;
    const res = x.userMove(uci);
    if (res.kind === 'wrong') {
      sound.wrong();
      setFlash((f) => f + 1);
      const api = cg.current;
      if (api) {
        api.set({ highlight: { lastMove: true, check: true, custom: new Map([[uci.slice(2, 4) as Key, 'wrong']]) } });
        setTimeout(() => sync(), 260);
      }
      persist();
      bump();
      return;
    }
    if (res.kind === 'fork') {
      showBanner({ text: tr('Esa es otra de tus líneas. En esta juegas {0}.', res.expected), kind: 'good' }, 2800);
      setTimeout(() => sync(), 260);
      persist();
      return;
    }
    if (res.kind === 'ignored') { sync(); return; }
    moveSound(res.move);
    if (res.alt && !res.end) showBanner({ text: tr('✓ Orden indistinto. {0}', res.alt.text), kind: 'good' }, 2800);
    after(res.end);
  }

  function onUserMove(orig: Key, dest: Key) {
    const x = run.current;
    if (!x) return;
    const piece = x.chess.get(orig as Square);
    if (piece?.type === 'p' && (dest[1] === '8' || dest[1] === '1')) { setPromo({ orig, dest }); return; }
    commit(orig + dest);
  }

  function choosePromo(role: 'q' | 'r' | 'b' | 'n' | null) {
    const pr = promo;
    setPromo(null);
    if (!pr || !role) { sync(); return; }
    commit(pr.orig + pr.dest + role);
  }

  function showHint() {
    const mv = run.current?.hint();
    if (!mv) return;
    setHintMove(mv);
    paintHint();
  }

  /* ---------- «Repasar» from the Atlas ---------- */
  // what stands in the way: a session under way (or saved on this device), or the Campaign's game
  const [askReview, setAskReview] = useState<{ keys: string[]; why: 'session' | 'game' } | null>(null);
  const reviewTaken = useRef(0);
  function startReview(keys: string[]) {
    setAskReview(null);
    const plan = planReview(pRef.current.reps, keys);
    if (plan.lines.length) start(plan);
  }
  /** Leave what was under way (nothing is saved) and review. */
  function reviewAnyway(keys: string[]) {
    const x = run.current;
    if (x && x.status !== 'ready' && x.status !== 'done') quit();
    else forget();
    startReview(keys);
  }
  useEffect(() => {
    const rq = p.review;
    if (!rq || !p.active || !p.linesLoaded || reviewTaken.current === rq.id) return;
    reviewTaken.current = rq.id;
    p.onReviewTaken();
    const x = run.current;
    const inGame = !!campRef.current && campRef.current.phase !== 'memory' && !!campRef.current.gameLine && showGame;
    if (inGame) setAskReview({ keys: rq.keys, why: 'game' });
    else if ((x && x.status !== 'ready' && x.status !== 'done') || (!x && resumable)) setAskReview({ keys: rq.keys, why: 'session' });
    else startReview(rq.keys);
  }, [p.review?.id, p.active, p.linesLoaded]);
  const reviewSheet = askReview && (
    <div class="sheet-backdrop">
      <div class="sheet nt-report" role="dialog" aria-label={tr('Repasar')}>
        {askReview.why === 'game'
          ? <p class="save-msg">{tr('Estás jugando la partida de la Campaña. Termínala y vuelve a pulsar «Repasar» en el Atlas.')}</p>
          : <p class="save-msg">{tr('Tienes una sesión de Netero a medias. Si repasas ahora, se pierde sin guardarse.')}</p>}
        <div class="sheet-foot">
          {askReview.why === 'game'
            ? <button type="button" class="btn primary" onClick={() => setAskReview(null)}>{tr('Entendido')}</button>
            : <>
              <button type="button" class="btn ghost" onClick={() => setAskReview(null)}>{tr('Seguir con la sesión')}</button>
              <button type="button" class="btn primary" onClick={() => reviewAnyway(askReview.keys)}><Icon name="netero" size={18} />{tr('Dejarla y repasar')}</button>
            </>}
        </div>
      </div>
    </div>
  );

  /* ---------- automatic pause: another tab, another app, another window ---------- */
  useEffect(() => { if (!p.active) pause(); }, [p.active]);
  useEffect(() => {
    const hide = () => { if (document.visibilityState === 'hidden') pause(); };
    const blur = () => pause();
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('blur', blur);
    window.addEventListener('pagehide', blur);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('blur', blur);
      window.removeEventListener('pagehide', blur);
      clearTimeout(timer.current);
      clearTimeout(bannerTimer.current);
      releaseWake();
    };
  }, []);
  // read-only hook for automated checks
  useEffect(() => {
    (window as any).__neteroState = () => {
      const x = run.current;
      return x ? { status: x.status, paused: x.paused, idx: x.idx, total: x.total, pass: x.pass, fails: x.fails, expected: x.userTurn ? x.expected : null, fen: x.chess.fen(), nodes: x.live.nodes, nota: x.live.nota, elapsed: x.elapsedMs, ply: x.ply, auto: x.inAutopilot, autoUntil: x.autoUntil, start: x.lineStartIdx } : null;
    };
  }, []);

  useEffect(() => {
    const el = movesRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    el.scrollLeft = el.scrollWidth;
    el.classList.toggle('overflowing', el.scrollWidth > el.clientWidth + 1);
  });

  /* ---------- render ---------- */
  if (!p.linesLoaded) {
    return <div class="netero-lobby"><div class="page-inner"><div class="loading"><div class="spinner" />{tr('Preparando tu repertorio…')}</div></div></div>;
  }

  if (showGame && camp?.gameLine && camp.phase !== 'memory') {
    const item = gameItem(p.reps, camp.gameLine);
    if (!item) {
      return (
        <div class="netero-lobby"><div class="page-inner">
          <div class="empty">
            <h2>{tr('La línea de la partida ya no está')}</h2>
            <p>{tr('El repertorio cambió desde que empezaste esta Campaña. Puedes empezarla de nuevo.')}</p>
            <button type="button" class="btn primary" onClick={() => { setCamp(null); setShowGame(false); }}>{tr('Volver')}</button>
          </div>
        </div></div>
      );
    }
    return (
      <>
        <CampaignGame
          key={`${camp.day}:${camp.gameLine}`}
          active={p.active}
          settings={p.settings}
          rep={item.rep}
          line={item.line}
          rival={camp.rival}
          level={camp.level}
          playerName={p.playerName}
          maia={p.maia}
          restore={camp.game}
          onSnapshot={(g) => { const c = campRef.current; if (c && c.phase === 'game') setCamp({ ...c, game: g }); }}
          onPlaying={p.onPlaying}
          onEnd={gameEnded}
        />
        {reviewSheet}
        {campSave.open && camp.finish && (
          <CampaignResultSheet
            local={camp}
            view={p.campaign}
            today={today}
            saving={campSave.saving}
            error={campSave.error}
            onRetry={sendFinish}
            onClose={closeCampaignResult}
            onGame={openCampaignGame}
            onAnalyse={p.onAnalyse}
            keep={keepGame}
            onAtlas={() => { closeCampaignResult(); p.goTo('atlas'); }}
          />
        )}
      </>
    );
  }

  if (!r) {
    return (
      <>
      {reviewSheet}
      <Lobby
        {...p}
        scopes={scopes}
        records={records}
        resumable={resumable}
        camp={camp}
        today={today}
        onStartCampaign={startCampaign}
        onContinueCampaign={continueCampaign}
        onResume={resumeSaved}
        onDiscard={forget}
        onStart={start}
      />
      </>
    );
  }

  const live = r.live;
  const scope = r.plan.scope;
  const rec = scope && r.plan.fp ? recordFor(records, scope, r.plan.fp).current : null;
  const ready = r.status === 'ready';
  const hintable = r.canHint && !hintMove;
  const meanMs = live.nodes ? live.thinkMs / live.nodes : 0;
  const recCell = r.plan.mode !== 'full' ? '—' : !r.plan.eligible ? tr('Práctica') : rec ? notaText(rec.nota) : '—';
  const auto = r.inAutopilot && !r.paused;
  const statusText = ready ? tr('Pulsa «Comenzar» cuando quieras.')
    : r.paused ? tr('En pausa.')
    : auto ? tr('Autopiloto: la línea avanza sola hasta la primera jugada que toca.')
    : r.status === 'between' ? (r.lastEnd?.clean ? (r.lastEnd.next === 'finish' ? tr('Sesión completada.') : tr('Siguiente línea…')) : tr('Repetición obligatoria…'))
    : r.status === 'done' ? tr('Sesión completada.')
    : r.userTurn ? (r.pass > 1 ? tr('Repetición: sin errores para avanzar.') : tr('Tu turno.'))
    : tr('La línea responde…');
  const shortStatus = ready ? tr('Lista') : r.paused ? tr('Pausa') : auto ? tr('Autopiloto') : r.status === 'between' ? '…' : r.userTurn ? (r.pass > 1 ? tr('Repite') : tr('Tu jugada')) : tr('Responde…');
  const rows = buildRows(r);

  return (
    <div class={`train netero ${ready ? 'is-ready' : ''}`} ref={trainRef}>
      <div class="board-col">
        <div class="player top">
          <div class="player-id">
            <span class="player-name nt-progress">{tr('Línea {0} / {1}', Math.min(r.idx + 1, r.total), r.total)}</span>
            {r.pass > 1 && <span class="nt-pass" title={tr('Repeticiones obligatorias de esta línea')}>{tr('Rep. {0}', r.pass - 1)}</span>}
            {auto && <span class="nt-auto" title={tr('Lo ya acertado en la sesión avanza solo')}>{tr('Autopiloto')}</span>}
          </div>
          <SessionClock run={r} />
        </div>
        <div class="board-area">
          <Board
            theme={p.settings.boardTheme}
            coords={p.settings.coords}
            flash={flash}
            active={p.active}
            onReady={(api) => { cg.current = api; sync(); }}
            config={{ movable: { free: false, events: { after: onUserMove } }, premovable: { enabled: false, events: {} } }}
          />
          {ready && (
            <div class="ready-layer">
              <div class="ready-card">
                <button type="button" class="btn primary start-btn" onClick={begin}><Icon name="play" size={18} />{tr('Comenzar')}</button>
                <span class="ready-sub">{tr(MODE_NAME[r.plan.mode])}{scope ? ` · ${scope.kind === 'world' ? tr('repertorio completo') : scope.name}` : ''} · {r.total === 1 ? tr('1 línea') : tr('{0} líneas', r.total)}</span>
                {r.plan.mode === 'full' && !r.plan.eligible && <span class="ready-sub nt-practice">{tr('Práctica: {0} de {1} líneas activas, sin récord', r.plan.activeInScope, r.plan.inScope)}</span>}
                {r.plan.mode === 'full' && r.plan.eligible && p.account && (
                  <span class="ready-sub nt-goal">{rec ? tr('Objetivo: superar {0}, tu récord{1}', notaText(rec.nota), rec.nodes > 0 ? tr(' ({0}/jug)', fmtSec(rec.thinkMs / rec.nodes)) : '') : tr('Objetivo: marcar tu primer récord')}</span>
                )}
              </div>
            </div>
          )}
          {r.paused && r.status !== 'done' && (
            <div class="nt-pause" role="dialog" aria-label={tr('Sesión en pausa')}>
              <div class="empty-card nt-pause-card">
                <span class="eyebrow">{tr(MODE_NAME[r.plan.mode])}</span>
                <h2>{tr('En pausa')}</h2>
                <p>{tr('Línea {0} de {1} · {2} · {3}', Math.min(r.idx + 1, r.total), r.total, fmtDuration(r.elapsedMs), r.fails)} {r.fails === 1 ? tr('fail') : tr('fails')}</p>
                <div class="empty-actions">
                  <button type="button" class="btn primary" onClick={resume}><Icon name="play" size={18} />{tr('Continuar')}</button>
                  <button type="button" class="btn ghost" onClick={() => setConfirmQuit(true)}>{tr('Abandonar')}</button>
                </div>
              </div>
            </div>
          )}
          {promo && (
            <div class="promo" role="dialog" aria-label={tr('Elige la pieza de coronación')}>
              <div class="promo-card">
                <span class="promo-title">{tr('Coronar como')}</span>
                <div class="cg-wrap promo-row">
                  {(['q', 'r', 'b', 'n'] as const).map((role) => (
                    <button type="button" class="promo-piece" aria-label={{ q: tr('Dama'), r: tr('Torre'), b: tr('Alfil'), n: tr('Caballo') }[role]} onClick={() => choosePromo(role)}>
                      <piece class={`${{ q: 'queen', r: 'rook', b: 'bishop', n: 'knight' }[role]} ${cgColor(r.color)}`} />
                    </button>
                  ))}
                </div>
                <button type="button" class="btn ghost small" onClick={() => choosePromo(null)}>{tr('Cancelar')}</button>
              </div>
            </div>
          )}
          {banner && <div class={`banner nt-banner ${banner.kind}`} role="status">{banner.text}</div>}
          {memoryDone && (
            <MemoryDoneSheet
              done={memoryDone}
              rival={camp?.rival ?? ''}
              level={camp?.level ?? CAMPAIGN.startDefault}
              onPlay={playCampaignGame}
              onLater={() => { setMemoryDone(null); closeRun(); }}
            />
          )}
          {report && (
            <ReportSheet
              report={report}
              account={p.account}
              signingIn={p.signingIn}
              onRetry={() => save(report)}
              onLogin={p.onLogin}
              onAgain={() => start(planErrors(p.reps, report.summary.failed))}
              onLobby={quit}
              onAtlas={() => { quit(); p.goTo('atlas'); }}
            />
          )}
          {reviewSheet}
        </div>
        <div class="player bottom">
          <div class="player-id"><span class="player-name">{p.playerName || tr('Tú')}</span></div>
          <div class={`clock nt-fails ${r.fails ? 'has-fails' : ''}`} aria-label={tr('Fails')}>{r.fails} <small>{r.fails === 1 ? tr('fail') : tr('fails')}</small></div>
        </div>
      </div>

      <aside class={`side-col netero-side ${confirmQuit ? 'confirming' : ''}`}>
        <section class={`status-card ${hintable ? 'has-hint' : ''}`}>
          <div class="status-head">
            <span class={`pill ${r.pass > 1 ? 'loss' : 'brass'}`}>
              <span class="lbl-long">{r.pass > 1 ? tr('Repetición {0}', r.pass - 1) : tr(MODE_NAME[r.plan.mode])}</span>
              <span class="lbl-short">{r.pass > 1 ? tr('Rep. {0}', r.pass - 1) : tr('Netero')}</span>
            </span>
            {scope && <span class="rep-name" title={scope.name}>{scope.kind === 'world' ? tr('Repertorio completo') : scope.name}</span>}
          </div>
          <p class="status-text"><span class="lbl-long">{statusText}</span><span class="lbl-short">{shortStatus}</span></p>
          {hintable && <button type="button" class="btn ghost small" onClick={showHint}><Icon name="eye" size={16} /><span class="lbl-long">{tr('Ver la jugada')}</span><span class="lbl-short">{tr('Ver')}</span></button>}
        </section>

        <section class="nt-stats" aria-label={tr('Marcador')}>
          <div class="nt-stat main"><b>{live.nodes ? notaText(live.nota) : '—'}</b><span>{tr('Nota en curso')}</span></div>
          <div class="nt-stat"><b>{recCell}</b><span>{tr('Récord')}</span></div>
          <div class="nt-stat"><b>{live.nodes ? `${Math.round(live.precision * 100)}%` : '—'}</b><span>{tr('Precisión')}</span></div>
          <div class="nt-stat"><b>{live.nodes ? fmtSec(meanMs) : '—'}</b><span>{tr('Ritmo / jug.')}</span></div>
        </section>

        <section class="moves" aria-label={tr('Jugadas')} ref={movesRef}>
          {rows.length === 0 && <p class="moves-empty">{tr('Las jugadas aparecerán aquí.')}</p>}
          {rows.map((row) => (
            <div class="move-row">
              <span class="mno">{row.no}.</span>
              <span class="mv line">{row.w ?? (row.w === null ? '…' : '')}</span>
              <span class="mv line">{row.b ?? ''}</span>
            </div>
          ))}
        </section>

        <section class="actions">
          {!confirmQuit && !ready && r.status !== 'done' && (
            <>
              <button type="button" class="btn ghost" onClick={pause} disabled={r.paused}><Icon name="pause" size={18} />{tr('Pausa')}</button>
              <button type="button" class="btn ghost" onClick={() => setConfirmQuit(true)}><Icon name="flag" size={18} /><span class="lbl-long">{tr('Abandonar')}</span><span class="lbl-short">{tr('Salir')}</span></button>
            </>
          )}
          {!confirmQuit && ready && <button type="button" class="btn ghost" onClick={quit}><Icon name="back" size={18} />{tr('Volver')}</button>}
          {confirmQuit && (
            <div class="confirm">
              <span><span class="lbl-long">{tr('¿Abandonar? No se guarda nada.')}</span><span class="lbl-short">{tr('¿Abandonar?')}</span></span>
              <button type="button" class="btn danger small" onClick={quit}>{tr('Sí, abandonar')}</button>
              <button type="button" class="btn ghost small" onClick={() => setConfirmQuit(false)}>{tr('Seguir')}</button>
            </div>
          )}
        </section>
      </aside>
    </div>
  );
}

/* ---------- pieces ---------- */

function SessionClock({ run }: { run: NeteroRun }) {
  const [, set] = useState(0);
  useEffect(() => { const t = setInterval(() => set((x) => x + 1), 200); return () => clearInterval(t); }, []);
  const on = run.status === 'play' || run.status === 'between';
  return <div class={`clock nt-clock ${on && !run.paused ? 'active' : ''} ${run.status === 'ready' ? 'idle' : ''}`} aria-label={tr('Tiempo de la sesión')}>{fmtDuration(run.elapsedMs)}</div>;
}

interface Row { no: number; w?: string | null; b?: string }
/** The moves of the current pass, numbered from the line's start position. */
function buildRows(x: NeteroRun): Row[] {
  const fen = x.item.line.fen ?? START_FEN;
  let no = Number(fen.split(' ')[5]) || 1;
  let turn = fen.split(' ')[1] === 'b' ? 'b' : 'w';
  const rows: Row[] = [];
  let cur: Row | null = null;
  for (const san of x.chess.history()) {
    if (turn === 'w') { cur = { no, w: san }; rows.push(cur); }
    else { if (!cur) { cur = { no, w: null }; rows.push(cur); } cur.b = san; no++; cur = null; }
    turn = turn === 'w' ? 'b' : 'w';
  }
  return rows;
}


function Lobby(props: Props & {
  scopes: { scope: NeteroScope; plan: Plan }[];
  records: NeteroRecord[];
  resumable: NeteroRun | null;
  camp: CampaignLocal | null;
  today: string;
  onStartCampaign(start?: number): void;
  onContinueCampaign(): void;
  onResume(): void;
  onDiscard(): void;
  onStart(plan: Plan): void;
}) {
  const { scopes, records, resumable } = props;
  const [askDiscard, setAskDiscard] = useState(false);
  const activeLines = scopes[0].plan.lines.length;
  const locked = !!resumable;
  const me = props.userId ?? undefined;
  return (
    <div class="netero-lobby">
      <div class="page-inner">
        <header class="page-head">
          <div>
            <span class="eyebrow">{tr('Solo la apertura')}</span>
            <h1>{tr('Modo Netero')}</h1>
            <p class="lede">{tr('Juega cada línea. Lo que ya acertaste en la sesión avanza solo (autopiloto) y vuelve a preguntarse cada pocas líneas. Si fallas, la repites desde poco antes del fallo hasta hacerla sin errores. La primera pasada es el examen: solo ella puntúa.')}</p>
          </div>
        </header>

        <CampaignCard
          account={props.account}
          signingIn={props.signingIn}
          onLogin={props.onLogin}
          view={props.campaign}
          error={props.campaignError}
          onRetry={props.onRetryCampaign}
          local={props.camp}
          today={props.today}
          hasLines={activeLines > 0}
          onStart={props.onStartCampaign}
          onContinue={props.onContinueCampaign}
        />

        {resumable && (
          <section class="panel nt-resume" aria-label={tr('Sesión en curso')}>
            <div class="nt-resume-text">
              <span class="eyebrow">{tr('Sesión en curso')}</span>
              <strong>{tr(MODE_NAME[resumable.plan.mode])}{resumable.plan.scope ? ` · ${resumable.plan.scope.kind === 'world' ? tr('repertorio completo') : resumable.plan.scope.name}` : ''}</strong>
              <span>{tr('Línea {0} de {1} · {2} · {3}', Math.min(resumable.idx + 1, resumable.total), resumable.total, fmtDuration(resumable.elapsedMs), resumable.fails)} {resumable.fails === 1 ? tr('fail') : tr('fails')}</span>
            </div>
            {!askDiscard ? (
              <div class="row-actions">
                <button type="button" class="btn primary" onClick={props.onResume}><Icon name="play" size={18} />{tr('Continuar')}</button>
                <button type="button" class="btn ghost" onClick={() => setAskDiscard(true)}>{tr('Abandonar')}</button>
              </div>
            ) : (
              <div class="confirm">
                <span>{tr('¿Abandonar? No se guarda nada.')}</span>
                <button type="button" class="btn danger small" onClick={() => { setAskDiscard(false); props.onDiscard(); }}>{tr('Sí, abandonar')}</button>
                <button type="button" class="btn ghost small" onClick={() => setAskDiscard(false)}>{tr('Seguir')}</button>
              </div>
            )}
          </section>
        )}

        {!props.account && (
          <div class="notice nt-guest">
            <span>{tr('Sin cuenta, Netero funciona pero no guarda récords, mejores marcas ni racha.')}</span>
            <button type="button" class="btn ghost small" onClick={props.onLogin} disabled={props.signingIn}><Icon name="login" size={16} />{props.signingIn ? tr('Conectando…') : tr('Entrar con Lichess')}</button>
          </div>
        )}
        {props.account && props.neteroError && <p class="notice bad">{props.neteroError} <button type="button" class="btn ghost small" onClick={props.onRetryLoad}>{tr('Reintentar')}</button></p>}

        {activeLines === 0 ? (
          <div class="empty">
            <h2>{props.reps.length ? tr('Elige qué entrenar') : tr('Aún no hay líneas aquí')}</h2>
            <p>{props.reps.length ? tr('Todas las líneas de este repertorio están fuera del entrenamiento. Activa al menos una en la Biblioteca.') : tr('Cuando haya líneas en este repertorio, podrás entrenarlas aquí.')}</p>
            {props.reps.length > 0 && <button type="button" class="btn primary" onClick={() => props.goTo('library')}>{tr('Ir a la Biblioteca')}</button>}
          </div>
        ) : (
          <>
            {props.account && props.progress && (
              <ForjaCard reps={props.reps} off={props.off} hot={props.hot} log={props.progress.lines} today={props.today} locked={locked} onStart={props.onStart} />
            )}
            <section class="panel nt-card">
              <div class="panel-head">
                <h2 class="section-title">{tr('Netero completo')}</h2>
                <span class="hint-text">{tr('Un récord por alcance')}</span>
              </div>
              <ul class="nt-scopes">
                {scopes.map(({ scope, plan }) => {
                  const { current, previous } = plan.fp ? recordFor(records, scope, plan.fp) : { current: null, previous: null };
                  const top = plan.fp ? props.netero?.tops[topKey(scope.kind, plan.fp)] : undefined;
                  const playable = plan.lines.length;
                  return (
                    <li class="nt-scope">
                      <div class="nt-scope-id">
                        <b>{scope.kind === 'world' ? tr('Repertorio completo') : scope.name}</b>
                        <small>
                          {plan.eligible ? `${plan.inScope} ${plan.inScope === 1 ? tr('línea') : tr('líneas')}` : tr('Práctica: {0} de {1} líneas activas', plan.activeInScope, plan.inScope)}
                        </small>
                      </div>
                      <div class="nt-scope-rec">
                        {current ? <><span class="nt-rec-nota">{notaText(current.nota)}</span><RecordFacts rec={current} /></>
                          : props.account && <span class="nt-rec-none">{tr('Sin récord')}</span>}
                        {!current && previous && <span class="nt-rec-prev">{tr('Versión anterior: {0} ({1})', notaText(previous.nota), fmtDate(previous.date))}</span>}
                      </div>
                      <button type="button" class="btn primary small" disabled={!playable || locked} onClick={() => props.onStart(planFull(props.reps, props.off, scope))}>
                        <Icon name="play" size={16} />{tr('Empezar')}
                      </button>
                      <TopThree entry={top} me={me} />
                    </li>
                  );
                })}
              </ul>
              {scopes[0].plan.eligible ? null : <p class="help">{tr('Con líneas desactivadas en la Biblioteca la sesión cuenta como práctica: muestra la nota, pero no genera récord.')}</p>}
            </section>
            {locked && <p class="help">{tr('Continúa o abandona la sesión en curso para empezar otra.')}</p>}
          </>
        )}
      </div>
    </div>
  );
}

/**
 * La Forja in Netero: the lines on fire (active ones, the hottest first) and a session to temper them. Only the
 * ones not tempered yet today go in, because only one clean day a day counts (three forge a line); when all of them
 * came out clean today, the card says so and still lets them be played (practice).
 */
function ForjaCard({ reps, off, hot, log, today, locked, onStart }: {
  reps: Repertoire[]; off: Set<string>; hot: string[]; log: NeteroLog['lines']; today: string; locked: boolean; onStart(plan: Plan): void;
}) {
  const all = useMemo(() => planForja(reps, off, hot, Infinity).lines, [reps, off, hot, getLang()]);
  if (!all.length) return null;
  const pending = all.filter((x) => !temperedToday(log[x.key], today));
  const plan = planForja(reps, off, (pending.length ? pending : all).map((x) => x.key));
  const shown = all.slice(0, 3);
  const n = plan.lines.length;
  return (
    <section class="panel nt-card nt-forja-card" aria-label={tr('Forja')}>
      <div class="panel-head">
        <h2 class="section-title">{tr('Forja')}</h2>
        <span class="hint-text">{all.length} {all.length === 1 ? tr('línea al rojo') : tr('líneas al rojo')}</span>
      </div>
      <ul class="nt-forja-lines">
        {shown.map((x) => (
          <li>
            <span class="nt-forja-name"><b>{lineTitleOf(x.line)}</b><small>{x.rep.name}</small></span>
            {temperedToday(log[x.key], today) && <span class="nt-forja-today" title={tr('Hoy salió limpia: su siguiente día limpio cuenta mañana')}>{tr('hoy ✓')}</span>}
            <Embers h={heatOf(log[x.key])} line={x.line} />
          </li>
        ))}
        {all.length > shown.length && <li class="nt-forja-more">{tr('y {0} más', all.length - shown.length)}</li>}
      </ul>
      <div class="nt-forja-foot">
        <p class="help">{pending.length
          ? tr('Cada día limpio enfría una línea; {0} la forjan.', FORJA.cleanDays)
          : all.length === 1 ? tr('Hoy ya salió limpia: el siguiente día limpio cuenta mañana.') : tr('Hoy ya salieron limpias: el siguiente día limpio cuenta mañana.')}</p>
        <button type="button" class={`btn ${pending.length ? 'primary' : 'ghost'} small`} disabled={locked} onClick={() => onStart(plan)}>
          <Icon name="flame" size={16} />{pending.length ? (n > 1 ? tr('Templar {0}', n) : tr('Templar')) : tr('Repasar igualmente')}
        </button>
      </div>
    </section>
  );
}

/** The memory phase of the Campaign is over: its nota and fails, then the game. */
function MemoryDoneSheet({ done, rival, level, onPlay, onLater }: {
  done: { nota: number; fails: number; list: FailEntry[] }; rival: string; level: number; onPlay(): void; onLater(): void;
}) {
  return (
    <div class="sheet-backdrop">
      <div class="sheet nt-report" role="dialog" aria-label={tr('Memoria completada')}>
        <div class="sheet-result nt-result">
          <span class="eyebrow">{tr('Campaña · memoria completada')}</span>
          <span class="nt-nota">{notaText(done.nota)}</span>
          <span class="result-sub">{done.fails} {done.fails === 1 ? tr('fail') : tr('fails')} {tr('· ahora, la partida')}</span>
        </div>
        {done.list.length > 0 && (
          <div class="nt-fails-list">
            <span class="eyebrow">{tr('Jugadas falladas')}</span>
            <ul>
              {done.list.map((f) => (
                <li>
                  <MiniBoard fen={f.fen} color={f.color} good={f.expected} bad={f.played} />
                  <div class="nt-fail-text">
                    <span class="nt-fail-move">{tx('Correcta: {0}', <b>{f.expectedSan}</b>)}</span>
                    <span class="nt-fail-played">{tr('Jugaste: {0}', f.playedSan)}{f.count > 1 ? ` · ×${f.count}` : ''}</span>
                    <small>{f.title}</small>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div class="save-ask camp-next-game">
          <p class="save-msg">{tx('Una de las 3 líneas sigue contra {0} ({1}), {2}+{3}, desde donde termina la teoría.', <b>{rival}</b>, level, CAMPAIGN.baseMin, CAMPAIGN.incSec)}</p>
        </div>
        <div class="sheet-foot">
          <button type="button" class="btn ghost" onClick={onLater}>{tr('Más tarde')}</button>
          <button type="button" class="btn primary" onClick={onPlay}><Icon name="play" size={18} />{tr('Jugar la partida')}</button>
        </div>
      </div>
    </div>
  );
}

/** The line of the Campaign's game, by its key. */
function gameItem(reps: Repertoire[], key: string): { rep: Repertoire; line: Line } | null {
  for (const rep of reps) for (const line of rep.lines) if (lineKey(line) === key) return { rep, line };
  return null;
}

/** Forja at the end of a session: the lines it heated, cooled a step toward forging, or forged. */
function ForjaNote({ f }: { f: NonNullable<Report['forja']> }) {
  if (!f.heated.length && !f.cooled.length && !f.forged.length) return null;
  const names = (xs: string[]) => (xs.length <= 3 ? xs.join(', ') : tr('{0} y {1} más', xs.slice(0, 3).join(', '), xs.length - 3));
  return (
    <div class="nt-forja" aria-label={tr('Forja')}>
      <span class="eyebrow"><Icon name="flame" size={14} />{tr('Forja')}</span>
      {f.forged.length > 0 && <p class="forged"><b>{f.forged.length === 1 ? tr('Línea forjada') : tr('{0} líneas forjadas', f.forged.length)}:</b> {names(f.forged)}</p>}
      {f.heated.length > 0 && <p class="heated"><b>{tr('Se calentó:')}</b> {names(f.heated)}</p>}
      {f.cooled.length > 0 && <p><b>{tr('Se enfrió un día:')}</b> {names(f.cooled)}</p>}
    </div>
  );
}

function ReportSheet({ report, account, signingIn, onRetry, onLogin, onAgain, onLobby, onAtlas }: {
  report: Report; account: boolean; signingIn: boolean;
  onRetry(): void; onLogin(): void; onAgain(): void; onLobby(): void; onAtlas(): void;
}) {
  const { plan, summary, score, fails, state, result } = report;
  const scope = plan.scope;
  const isRecord = !!result?.isRecord;
  const record = result?.record ?? null;
  const prev = result?.prev ?? null;
  let sub = '';
  if (plan.mode === 'full' && !plan.eligible) sub = tr('Práctica · sin récord');
  else if (state === 'saved' && plan.mode === 'full' && result?.recordable) {
    // the record as a goal: by how much it was beaten, or what was missing
    const gap = record ? Math.round(record.nota) - Math.round(score.nota) : 0;
    sub = isRecord ? (prev ? tr('Nuevo récord · {0} {1}', Math.round(score.nota) - Math.round(prev.nota) > 0 ? tr('+{0} sobre', Math.round(score.nota) - Math.round(prev.nota)) : tr('antes'), notaText(prev.nota)) : tr('Primer récord'))
      : record ? (gap > 0 ? tr('Te faltaron {0} para tu récord ({1})', gap, notaText(record.nota)) : tr('Igualaste tu récord ({0}): hay que superarlo', notaText(record.nota))) : '';
  } else if (state === 'saved' && plan.mode === 'full' && !result?.recordable) sub = tr('El repertorio cambió durante la sesión: sin récord');
  return (
    <div class="sheet-backdrop">
      <div class="sheet nt-report" role="dialog" aria-label={tr('Resultado Netero')}>
        <div class={`sheet-result nt-result ${isRecord ? 'record' : ''}`}>
          <span class="eyebrow">{tr(MODE_NAME[plan.mode])}{scope ? ` · ${scope.kind === 'world' ? tr('repertorio completo') : scope.name}` : ''}</span>
          <span class="nt-nota">{notaText(score.nota)}</span>
          {sub && <span class={`result-sub ${isRecord ? 'nt-new' : ''}`}>{sub}</span>}
        </div>
        <dl class="nt-facts">
          <div><dt>{tr('Precisión')}</dt><dd>{pct(score.precision)}</dd></div>
          <div><dt>{tr('Ritmo')}</dt><dd>{fmtSec(score.meanMs)}<small>{tr('/jug')}</small></dd></div>
          <div><dt>{tr('Tiempo')}</dt><dd>{fmtDuration(summary.totalMs)}</dd></div>
          <div><dt>{tr('Fails')}</dt><dd>{summary.fails}</dd></div>
          <div><dt>{tr('Líneas')}</dt><dd>{summary.lines}</dd></div>
        </dl>
        <p class="nt-formula">{tr('{0} de {1} jugadas a la primera · ritmo {2} → nota {3}', summary.firstTry, summary.nodes, pct(score.ritmo), notaText(score.nota))}</p>
        {state === 'saved' && result?.recordable && <SessionCompare nota={score.nota} meanMs={score.meanMs} totalMs={summary.totalMs} device={summary.device} result={result} />}
        {report.forja && <ForjaNote f={report.forja} />}

        {state === 'saving' && <div class="save-ask"><p class="save-msg"><span class="spinner small" />{tr('Guardando…')}</p></div>}
        {state === 'error' && (
          <div class="save-ask">
            <p class="save-msg bad">{report.message}</p>
            <button type="button" class="btn ghost small" onClick={onRetry}><Icon name="refresh" size={16} />{tr('Reintentar')}</button>
          </div>
        )}
        {state === 'guest' && (
          <div class="save-ask">
            <p class="save-msg">{tr('Sin cuenta no se guardan récords.')}</p>
            <button type="button" class="btn ghost small" onClick={onLogin} disabled={signingIn}><Icon name="login" size={16} />{tr('Entrar con Lichess')}</button>
          </div>
        )}
        {state === 'saved' && <div class="save-ask"><p class="save-msg good"><Icon name="check" size={16} />{tr('Sesión guardada.')}</p></div>}

        {fails.length > 0 && (
          <div class="nt-fails-list">
            <span class="eyebrow">{tr('Jugadas falladas')}</span>
            <ul>
              {fails.map((f) => (
                <li>
                  <MiniBoard fen={f.fen} color={f.color} good={f.expected} bad={f.played} />
                  <div class="nt-fail-text">
                    <span class="nt-fail-move">{tx('Correcta: {0}', <b>{f.expectedSan}</b>)}</span>
                    <span class="nt-fail-played">{tr('Jugaste: {0}', f.playedSan)}{f.count > 1 ? ` · ×${f.count}` : ''}</span>
                    <small>{f.title}</small>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div class="sheet-foot">
          <button type="button" class="btn ghost" onClick={onLobby}><Icon name="back" size={18} />{tr('Netero')}</button>
          {account && <button type="button" class="btn ghost" onClick={onAtlas}><Icon name="medal" size={18} />{tr('Atlas')}</button>}
          {summary.failed.length > 0 && <button type="button" class="btn primary" onClick={onAgain}><Icon name="refresh" size={18} />{tr('Repetir solo errores')}</button>}
        </div>
      </div>
    </div>
  );
}

const ROLE: Record<string, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

/**
 * A small still board: the position of a failed move, with the right move in green and the one played in red
 * (or, with `mark`, one move outlined: an opponent's reply in «Variantes no consideradas»).
 */
export function MiniBoard({ fen, color, good, bad, mark: marked }: { fen: string; color: 'w' | 'b'; good?: string; bad?: string; mark?: string }) {
  const pieces: { sq: string; role: string; white: boolean }[] = [];
  fen.split(' ')[0].split('/').forEach((row, r) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) { f += Number(ch); continue; }
      pieces.push({ sq: 'abcdefgh'[f] + (8 - r), role: ROLE[ch.toLowerCase()], white: ch === ch.toUpperCase() });
      f++;
    }
  });
  const pos = (sq: string) => {
    const f = sq.charCodeAt(0) - 97, rk = Number(sq[1]) - 1;
    const x = color === 'w' ? f : 7 - f, y = color === 'w' ? 7 - rk : rk;
    return { transform: `translate(${x * 100}%, ${y * 100}%)` };
  };
  const mark = (sq: string, cls: string) => <i class={`mb-mark ${cls}`} style={pos(sq)} />;
  return (
    <div class="mini-board cg-wrap" aria-hidden="true">
      {good && <>{mark(good.slice(0, 2), 'good')}{mark(good.slice(2, 4), 'good')}</>}{bad && mark(bad.slice(2, 4), 'bad')}
      {marked && <>{mark(marked.slice(0, 2), 'gap')}{mark(marked.slice(2, 4), 'gap')}</>}
      {pieces.map((pc) => <piece class={`${pc.role} ${pc.white ? 'white' : 'black'}`} style={pos(pc.sq)} />)}
    </div>
  );
}
