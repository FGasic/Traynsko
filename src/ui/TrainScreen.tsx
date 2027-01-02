import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { OrderAltFn } from '../../shared/order';
import type { ForkFn } from '../../shared/tourney';
import type { Api } from 'chessground/api';
import type { Key } from 'chessground/types';
import type { Square } from 'chess.js';
import { Board, cgColor, destsOf } from './Board';
import { AnalyseActions, BotAvatar, GearIcon, Icon, Segmented } from './parts';
import { BOTS, type Bot } from '../lib/bots';
import { randomRival, rememberRival, shorterNames } from '../lib/rivals';
import { Session, type PlayedMove } from '../lib/session';
import type { Engine } from '../lib/engine';
import type { Maia } from '../lib/maia';
import type { Line, RepMeta, Repertoire } from '../../shared/types';
import { prefs, TIME_PRESETS, type Settings } from '../lib/prefs';
import type { NewGame } from '../lib/api';
import { fmtClock } from '../lib/clock';
import { sound } from '../lib/sound';
import { useBoardFit } from '../lib/fit';
import { lineFingerprint } from '../../shared/atlas';
import { lineKey } from '../../shared/picks';
import { nextInOrder, type OrderItem } from '../lib/picks';
import { lichessAnalysis } from '../lib/pgnOut';
import type { ReviewGame } from '../lib/review';
import { MedalBadge } from './Atlas';
import { tr, tx, getLang } from '../lib/i18n';

/** `gameId`: the saved game's, to open it right away. */
export interface SaveResult { ok: boolean; message: string; gameId?: string }
export interface AwardResult { isNew: boolean; count: number }

/** What happened to the medal of the line just played. */
type MedalState =
  | { kind: 'none' }
  | { kind: 'partial'; startMove: number }   // perfect, but started after move 1
  | { kind: 'guest' }                         // perfect from move 1, no account
  | { kind: 'pending' }
  | { kind: 'earned'; isNew: boolean; count: number }
  | { kind: 'error'; message: string };

interface Props {
  active: boolean;
  settings: Settings;
  reps: Repertoire[];
  /** lines the player left out of training (Biblioteca) */
  off: Set<string>;
  /** every line as the Biblioteca lists them, for training in order */
  order: OrderItem[];
  /** in order: the last line started or skipped in this repertoire */
  orderAt: string | undefined;
  onOrderAt(at: string): void;
  linesLoaded: boolean;
  engine: () => Engine;
  /** the network behind the human-style bot (loaded on first use) */
  maia: () => Maia;
  playerName: string;
  isMaster: boolean;
  account: boolean;
  medalFps: Set<string>;
  onAwardMedal(rep: RepMeta, line: Line, via: 'game' | 'netero'): Promise<AwardResult>;
  onSaveGame(g: NewGame): Promise<SaveResult>;
  /** a saved game in the viewer, over this screen */
  onOpenGame(id: string): void;
  /** «Analizar con Trayner», over this screen */
  onAnalyse(g: NewGame): void;
  /** a game goes on, and its review may follow it (`mine`: the player is thinking); and when it is over; null: on to the next one */
  onPlaying(g: ReviewGame, mine: boolean): void;
  onGameOver(g: NewGame | null): void;
  onUpdateSettings(p: Partial<Settings>): void;
  onOpenMaster(): void;
  goTo(tab: string): void;
  /** A game is running, or finished and not yet saved or discarded: leaving would lose it. */
  onBusy(busy: boolean): void;
  /** «Orden indistinto»: which of the player's later moves may come first (null: only the line's order) */
  orderAlt: OrderAltFn | null;
  /** «Preparación de torneo»: the moves of the repertoire's other lines are not mistakes */
  fork: ForkFn | null;
  /** «Preparación de torneo»: the game starts where the line ends (undefined: any other repertoire) */
  fromPosition?: boolean;
  onFromPosition(v: boolean): void;
  /** today's Campaign is still to be played (a discreet reminder before starting) */
  campaignPending?: boolean;
}

interface Meta {
  rep: RepMeta; line: Line; bot: Bot; startMove: number; startKey: string;
  /** in order: where this line stands among those in training */
  ord?: { at: string; pos: number; total: number; wrapped: boolean };
}



function pick<T>(arr: T[]): T { return arr[Math.floor(Math.random() * arr.length)]; }
/** A grandmaster for Trayner to be in this game, not one of the latest on this device. */
function nextRival(): string {
  const recent = prefs.recentRivals();
  const name = randomRival(recent);
  prefs.saveRecentRivals(rememberRival(recent, name));
  return name;
}

export function TrainScreen(p: Props) {
  const { settings } = p;
  const pRef = useRef(p);
  pRef.current = p;
  const cg = useRef<Api | null>(null);
  const sess = useRef<Session | null>(null);
  const meta = useRef<Meta | null>(null);
  const [, setVer] = useState(0);
  const bump = () => setVer((v) => v + 1);
  const [flash, setFlash] = useState(0);
  const [promo, setPromo] = useState<{ orig: Key; dest: Key } | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [save, setSave] = useState<{ state: 'idle' | 'saving' | 'saved' | 'discarded'; res?: SaveResult }>({ state: 'idle' });
  const [confirmResign, setConfirmResign] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [engineErr, setEngineErr] = useState(false);
  const [optsOpen, setOptsOpen] = useState(false);
  const [medal, setMedal] = useState<MedalState>({ kind: 'none' });
  const medalDone = useRef(false);
  // The hint lives in a ref as well: board callbacks are created once and must always see the current value.
  const [hintMove, setHintState] = useState<string | null>(null);
  const hintRef = useRef<string | null>(null);
  const setHintMove = (v: string | null) => { hintRef.current = v; setHintState(v); };
  const wake = useRef<any>(null);
  const movesRef = useRef<HTMLElement>(null);
  const trainRef = useRef<HTMLDivElement>(null);
  useBoardFit(trainRef);

  const pool = useMemo(() => {
    const out: { rep: RepMeta; line: Line }[] = [];
    for (const rep of p.reps) for (const line of rep.lines) if (!p.off.has(lineKey(line))) out.push({ rep, line });
    return out;
  }, [p.reps, p.off, getLang()]);
  const totalLines = useMemo(() => p.reps.reduce((n, r) => n + r.lines.length, 0), [p.reps, getLang()]);

  const s = sess.current;
  const userColor = s?.cfg.userColor ?? meta.current?.rep.color ?? 'w';

  /* ---------- board sync ---------- */
  function sync() {
    const api = cg.current;
    const se = sess.current;
    if (!api) return;
    if (!se) {
      api.cancelMove();
      api.set({ fen: 'start', lastMove: undefined, check: false, movable: { color: undefined, dests: new Map() }, premovable: { enabled: false } });
      api.setAutoShapes([]);
      return;
    }
    const live = se.started && se.phase !== 'over';
    // Outside a live game nothing may stay selected: a leftover selection showed as a stray yellow square.
    if (!live) api.cancelMove();
    const c = se.chess;
    const last = se.played[se.played.length - 1];
    api.set({
      fen: c.fen(),
      orientation: cgColor(se.cfg.userColor),
      turnColor: cgColor(c.turn()),
      lastMove: last ? ([last.uci.slice(0, 2), last.uci.slice(2, 4)] as Key[]) : undefined,
      check: c.inCheck() ? cgColor(c.turn()) : false,
      movable: { free: false, color: live ? cgColor(se.cfg.userColor) : undefined, dests: se.userTurn ? destsOf(c) : new Map(), showDests: true },
      premovable: { enabled: live && se.phase === 'bot' },
      highlight: { lastMove: true, check: true, custom: new Map() },
    });
    paintHint();
  }

  /** The hint arrow is derived from the position: it is drawn only while it is still the move to play, never otherwise. */
  function paintHint() {
    const api = cg.current, se = sess.current, h = hintRef.current;
    if (!api) return;
    const valid = !!h && !!se && se.phase === 'line' && se.expected === h && se.chess.turn() === se.cfg.userColor;
    if (h && !valid) { hintRef.current = null; setHintState(null); }
    api.setAutoShapes(valid ? [{ orig: h!.slice(0, 2) as Key, dest: h!.slice(2, 4) as Key, brush: 'green' }] : []);
  }

  /* ---------- session lifecycle ---------- */
  /**
   * Set up a line without starting it: the board shows its position and waits for «Comenzar partida».
   * `keep` rebuilds the same line (and bot) with new options, e.g. from the gear before starting.
   * In order, the line is the one after `after` (by default, the last one started or skipped here);
   * `keep` holds the line only while it is still that one.
   */
  function prepare(keep = false, after?: string) {
    const prev = meta.current;
    sess.current?.destroy();
    sess.current = null;
    pRef.current.onGameOver(null);
    setSheetOpen(false);
    setSave({ state: 'idle' });
    setConfirmResign(false);
    setPromo(null);
    setHintMove(null);
    setBanner(null);
    setMedal({ kind: 'none' });
    medalDone.current = false;
    releaseWake();
    cg.current?.cancelMove();
    if (!pool.length) { meta.current = null; sync(); bump(); return; }
    const ordered = settings.lineOrder === 'ordered' ? nextInOrder(p.order, p.off, after ?? p.orderAt) : null;
    const same = (x: { rep: RepMeta; line: Line }) => !!prev && x.rep.id === prev.rep.id && x.line.id === prev.line.id;
    const kept = keep && prev ? (ordered ? (same(ordered.item) ? ordered.item : undefined) : pool.find(same)) : undefined;
    const fresh = pool.filter((x) => x.line.id !== settings.lastLineId);
    const { rep, line } = kept ?? ordered?.item ?? pick(fresh.length ? fresh : pool);
    const enabledBots = BOTS.filter((b) => settings.enabledBots.includes(b.id));
    const chosen = kept && enabledBots.some((b) => b.id === prev!.bot.id) ? prev!.bot : pick(enabledBots.length ? enabledBots : BOTS);
    // the human-style bot takes the name of a grandmaster drawn for this game (kept when only the options change)
    const bot = chosen.human && chosen !== prev?.bot ? { ...chosen, name: nextRival() } : chosen;
    const startKey = `${settings.startMode}:${settings.startMove}:${settings.randomMax}`;
    const startMove = kept && prev!.startKey === startKey ? prev!.startMove
      : settings.startMode === 'start' ? 1
      : settings.startMode === 'fixed' ? Math.max(1, settings.startMove)
      : 1 + Math.floor(Math.random() * Math.max(1, settings.randomMax));
    const userColor = settings.colorMode === 'opposite' ? (rep.color === 'w' ? 'b' : 'w') : rep.color;
    const ord = ordered ? { at: ordered.item.at, pos: ordered.pos, total: ordered.total, wrapped: ordered.wrapped } : undefined;
    meta.current = { rep, line, bot, startMove, startKey, ord };
    let engine: Engine | null = null;
    try { engine = p.engine(); } catch { engine = null; }
    let maia: Maia | null = null;
    if (bot.human) { try { maia = p.maia(); maia.load().catch(() => {}); } catch { maia = null; } }
    const se = new Session(
      {
        line, userColor, bot, elo: settings.elo, baseMs: settings.baseMin * 60_000, incMs: settings.incSec * 1000, botMoveMs: settings.botMoveSec * 1000, startMove,
        // only with the repertoire's colour: the other side's moves are repeated as they come
        orderAlt: userColor === rep.color ? p.orderAlt : null,
        fork: userColor === rep.color ? p.fork : null,
        preplayLine: !!p.fromPosition,
      },
      engine,
      {
        change: bump,
        move(m, by) {
          const api = cg.current;
          if (api && by !== 'user') api.move(m.from as Key, m.to as Key);
          if (m.san.includes('+') || m.san.includes('#')) sound.check();
          else if (m.flags.includes('k') || m.flags.includes('q')) sound.castle();
          else if (m.captured) sound.capture();
          else sound.move();
          setHintMove(null);
          sync();
          const now = sess.current;
          if (now?.phase === 'bot') pRef.current.onPlaying(gameOf(now), by !== 'user');
          if (by === 'bot') setTimeout(() => cg.current?.playPremove(), 30);
        },
        wrong() { /* handled in commit */ },
        alt(a) {
          setBanner(tr('✓ Orden indistinto. {0}', a.text));
          setTimeout(() => setBanner((b) => (b?.startsWith('✓ Orden indistinto') ? null : b)), 3200);
        },
        fork(san) {
          setTimeout(() => sync(), 260);
          const text = tr('Esa es otra de tus líneas. En esta juegas {0}.', san);
          setBanner(text);
          setTimeout(() => setBanner((b) => (b === text ? null : b)), 3200);
        },
        phase() {
          sound.phase();
          const b = meta.current?.bot;
          if (pRef.current.fromPosition) return;   // the line was on the board already
          const perfect = lineDone();
          const head = perfect === 'new' ? tr('Línea perfecta: emblema nuevo.') : perfect === 'again' ? tr('Línea perfecta: emblema revalidado.') : tr('Línea completada.');
          setBanner(tr('{0} Ahora juegas contra {1}.', head, b ? b.name : tr('el bot')));
          setTimeout(() => setBanner(null), perfect ? 4200 : 3200);
        },
        end() {
          if (sess.current && sess.current.lineIdx >= sess.current.lineMoves.length) lineDone();
          sync();   // the final position: nothing selectable, no leftover selection
          sound.end();
          const over = sess.current;
          setTimeout(() => { setSheetOpen(true); const g = sess.current === over ? record() : null; if (g) pRef.current.onGameOver(g); }, 450);
          releaseWake();
        },
        engineError() { setEngineErr(true); },
        draw(kind) {
          const name = meta.current?.bot.name ?? tr('El bot');
          setBanner(kind === 'declined' ? tr('{0} rechaza las tablas.', name) : tr('{0} te ofrece tablas.', name));
          setTimeout(() => setBanner(null), 3000);
        },
      },
      maia,
    );
    sess.current = se;
    if (!kept) p.onUpdateSettings({ lastLineId: line.id });
    sync();
    bump();
  }

  /** «Comenzar partida»: the clock and the line start now. */
  function begin() {
    const se = sess.current;
    if (!se || se.started) return;
    setOptsOpen(false);
    // in order, a line counts as done once started: the next one follows it, even after closing the app
    const ord = meta.current?.ord;
    if (ord) p.onOrderAt(ord.at);
    se.start();
    sync();
    bump();
    try {
      (navigator as any).wakeLock?.request('screen').then((w: any) => { wake.current = w; }).catch(() => {});
    } catch { /* not available */ }
  }

  /** «Otra línea» during a line, «Siguiente línea» after a game: an explicit request, so it starts at once. */
  function nextLine() {
    prepare(false);
    const ord = meta.current?.ord;
    begin();
    if (ord?.wrapped && ord.total > 1) {
      setBanner(tr('Vuelta completa: de nuevo la primera línea.'));
      setTimeout(() => setBanner(null), 3200);
    }
  }

  /** «Otra línea» before starting: in order, the line waiting is skipped and the next one takes its place. */
  function skipLine() {
    const ord = meta.current?.ord;
    if (ord) p.onOrderAt(ord.at);
    prepare(false, ord?.at);
  }

  function releaseWake() {
    try { wake.current?.release?.(); } catch { /* ignore */ }
    wake.current = null;
  }

  // A new line waits on the board until the player starts it. While it waits, option changes rebuild it;
  // a game already started is never touched (changes apply to the next line).
  useEffect(() => {
    if (!p.linesLoaded) return;
    const se = sess.current;
    if (!se || !se.started) prepare(!!se);
  }, [p.linesLoaded, pool, settings.baseMin, settings.incSec, settings.startMode, settings.startMove, settings.randomMax, settings.elo, settings.botMoveSec, settings.enabledBots.join(','), settings.colorMode, settings.lineOrder, p.order, p.orderAt, p.fromPosition]);

  useEffect(() => () => { sess.current?.destroy(); releaseWake(); }, []);
  // read-only hook for automated board checks
  useEffect(() => {
    (window as any).__traynskoFen = () => sess.current?.chess.fen() ?? null;
    (window as any).__traynskoLine = () => meta.current?.line.uci ?? null;
    (window as any).__traynskoBot = () => ({ id: meta.current?.bot.id ?? null, last: sess.current?.lastBot ?? null });
  }, []);

  // clock tick
  useEffect(() => {
    const t = setInterval(() => sess.current?.tick(), 100);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const el = movesRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    el.scrollLeft = el.scrollWidth;
    el.classList.toggle('overflowing', el.scrollWidth > el.clientWidth + 1);
  });

  /* ---------- medals ---------- */
  /** Called once when the repertoire line is finished. Returns whether a medal is being won or renewed. */
  function lineDone(): 'new' | 'again' | null {
    const se = sess.current, m = meta.current;
    if (!se || !m || medalDone.current) return null;
    if (se.cfg.preplayLine) return null;   // the line was not played
    medalDone.current = true;
    if (se.cfg.userColor !== m.rep.color) return null;   // the other side of the line earns no emblem
    if (se.mistakes > 0 || se.hints > 0) return null;
    if (se.preplied > 0) { setMedal({ kind: 'partial', startMove: se.cfg.startMove }); return null; }
    if (!pRef.current.account) { setMedal({ kind: 'guest' }); return null; }
    const known = pRef.current.medalFps.has(lineFingerprint(m.rep.color, m.line));
    award();
    return known ? 'again' : 'new';
  }

  async function award() {
    const m = meta.current;
    if (!m) return;
    const owner = sess.current;
    setMedal({ kind: 'pending' });
    try {
      const r = await pRef.current.onAwardMedal(m.rep, m.line, 'game');
      if (sess.current === owner) setMedal({ kind: 'earned', ...r });
    } catch (e: any) {
      if (sess.current === owner) setMedal({ kind: 'error', message: e?.message ?? tr('No se pudo registrar el emblema.') });
    }
  }

  /* ---------- moves ---------- */
  function commit(uci: string) {
    const se = sess.current;
    if (!se) return;
    const res = se.userMove(uci);
    if (res === 'wrong') {
      sound.wrong();
      setFlash((f) => f + 1);
      const api = cg.current;
      if (api) {
        api.set({ highlight: { lastMove: true, check: true, custom: new Map([[uci.slice(2, 4) as Key, 'wrong']]) } });
        setTimeout(() => { sync(); }, 260);
      }
      return;
    }
    if (res === 'illegal') sync();
  }

  function onUserMove(orig: Key, dest: Key) {
    const se = sess.current;
    if (!se) return;
    const piece = se.chess.get(orig as Square);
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
    const se = sess.current;
    const mv = se?.hint();
    if (!mv || !cg.current) return;
    setHintMove(mv);
    paintHint();
  }

  /** The game so far, for its review. */
  function gameOf(se: Session) {
    return {
      userColor: se.cfg.userColor, botElo: se.cfg.elo, timeControl: `${Math.round(se.cfg.baseMs / 1000)}+${Math.round(se.cfg.incMs / 1000)}`,
      ...(se.cfg.line.fen ? { startFen: se.cfg.line.fen } : {}), sans: se.played.map((x) => x.san), clocks: se.played.map((x) => Math.round(x.clock)), linePlies: se.linePlies,
    };
  }
  /** The game just finished, as the log keeps it. */
  function record(): NewGame | null {
    const se = sess.current, m = meta.current;
    if (!se || !m || !se.result) return null;
    return {
      repId: m.rep.id,
      repName: m.rep.name,
      lineId: m.line.id,
      lineEvent: m.line.event,
      lineWhite: m.line.white,
      lineBlack: m.line.black,
      botId: m.bot.id,
      botName: m.bot.name,
      result: se.result,
      termination: se.termination ?? '',
      lineErrors: se.mistakes,
      ...gameOf(se),
    };
  }

  async function doSave() {
    const g = record(), owner = sess.current;
    if (!g) return;
    setSave({ state: 'saving' });
    const res = await p.onSaveGame(g);
    if (sess.current === owner) setSave({ state: res.ok ? 'saved' : 'idle', res });
  }
  /** Analysing a game keeps it: it takes about 2 KB. */
  function keepIt() { if (save.state === 'idle' || save.state === 'discarded') doSave(); }

  /* ---------- render helpers ---------- */
  const m = meta.current;
  const phase = s?.phase ?? 'line';
  const ready = !!s && !s.started;
  const revealed = !!m && (phase === 'over' || phase === 'bot');
  const oppColor = userColor === 'w' ? 'b' : 'w';
  const opposite = !!m && userColor !== m.rep.color;
  const elo = s?.cfg.elo ?? settings.elo;
  const timeControl = s ? `${Math.round(s.cfg.baseMs / 60_000)}+${Math.round(s.cfg.incMs / 1000)}` : `${settings.baseMin}+${settings.incSec}`;
  const busy = !!s && s.started && (s.phase !== 'over' || save.state === 'idle');
  useEffect(() => { p.onBusy(busy); }, [busy]);

  const rows = useMemo(() => buildRows(s?.played ?? [], s?.startFen, s?.linePlies ?? 0), [s?.played.length, s, s?.linePlies, getLang()]);

  const outcomeText = s?.outcome === 'win' ? tr('Ganaste') : s?.outcome === 'loss' ? tr('Perdiste') : s?.outcome === 'draw' ? tr('Tablas') : '';
  const userMoves = s ? s.played.filter((x) => x.by === 'user').length : 0;

  if (!p.linesLoaded) {
    return <div class="train" ref={trainRef}><div class="board-col"><div class="board-placeholder"><div class="spinner" />{tr('Preparando tu repertorio…')}</div></div></div>;
  }

  const hintable = phase === 'line' && !!s && s.started && s.attempts >= 3 && !hintMove;

  return (
    <div class={`train ${ready ? 'is-ready' : ''}`} ref={trainRef}>
      <div class="board-col">
        <PlayerStrip
          top
          name={m && (revealed || m.bot.human) ? m.bot.name : tr('Rival')}
          elo={elo}
          side={oppColor}
          session={s}
          thinking={!!s?.thinking}
        />
        <div class="board-area">
          <Board
            theme={settings.boardTheme}
            coords={settings.coords}
            flash={flash}
            active={p.active}
            onReady={(api) => { cg.current = api; sync(); }}
            config={{ movable: { free: false, events: { after: onUserMove } }, premovable: { enabled: false, events: {} } }}
          />
          {ready && (
            <div class="ready-layer">
              <div class="ready-card">
                <button type="button" class="btn primary start-btn" onClick={begin}><Icon name="play" size={18} />{tr('Comenzar partida')}</button>
                <span class="ready-sub">{tr('Juegas con')} {userColor === 'w' ? tr('blancas') : tr('negras')}{opposite ? tr(' · color contrario') : ''}</span>
                {m?.ord ? (
                  <button type="button" class="ready-pick" onClick={() => p.goTo('library')} title={tr('Orden y selección de líneas en la Biblioteca')}>
                    {m.ord.total === 1 ? tr('1 línea elegida') : tr('En orden · línea {0} de {1}', m.ord.pos, m.ord.total)}
                  </button>
                ) : pool.length < totalLines && (
                  <button type="button" class="ready-pick" onClick={() => p.goTo('library')} title={tr('Elegir las líneas en la Biblioteca')}>
                    {pool.length === 1 ? tr('1 línea elegida') : tr('{0} de {1} líneas', pool.length, totalLines)}
                  </button>
                )}
                {p.fromPosition !== undefined && (
                  <Segmented id="tn-start" value={p.fromPosition ? 'position' : 'line'} options={[{ value: 'line', label: tr('Con la línea') }, { value: 'position', label: tr('Desde la posición') }]} onChange={(v) => p.onFromPosition(v === 'position')} />
                )}
                {p.campaignPending && (
                  <button type="button" class="ready-pick camp-pick" onClick={() => p.goTo('netero')} title={tr('La Campaña de hoy está en la pestaña Netero')}>
                    {tr('Campaña de hoy pendiente')}
                  </button>
                )}
              </div>
              <button type="button" class="gear-btn" aria-label={tr('Opciones de la partida')} title={tr('Opciones de la partida')} aria-haspopup="dialog" aria-expanded={optsOpen} onClick={() => setOptsOpen(true)}>
                <GearIcon size={20} />
              </button>
            </div>
          )}
          {promo && (
            <div class="promo" role="dialog" aria-label={tr('Elige la pieza de coronación')}>
              <div class="promo-card">
                <span class="promo-title">{tr('Coronar como')}</span>
                <div class="cg-wrap promo-row">
                  {(['q', 'r', 'b', 'n'] as const).map((r) => (
                    <button type="button" class="promo-piece" aria-label={{ q: tr('Dama'), r: tr('Torre'), b: tr('Alfil'), n: tr('Caballo') }[r]} onClick={() => choosePromo(r)}>
                      <piece class={`${{ q: 'queen', r: 'rook', b: 'bishop', n: 'knight' }[r]} ${cgColor(userColor)}`} />
                    </button>
                  ))}
                </div>
                <button type="button" class="btn ghost small" onClick={() => choosePromo(null)}>{tr('Cancelar')}</button>
              </div>
            </div>
          )}
          {!s && pool.length === 0 && (
            <div class="board-empty">
              <div class="empty-card">
                <span class="eyebrow">{p.reps.length ? tr('Nada seleccionado') : tr('Repertorio en preparación')}</span>
                <h2>{p.reps.length ? tr('Elige qué entrenar') : tr('Aún no hay líneas aquí')}</h2>
                <p>{p.reps.length
                  ? tr('Todas las líneas de este repertorio están fuera del entrenamiento. Activa al menos una en la Biblioteca.')
                  : p.isMaster ? tr('Sube el primer PGN de este repertorio desde la Sala del maestro.') : tr('Tu entrenador todavía no ha subido líneas a este repertorio. Vuelve a intentarlo más tarde.')}</p>
                <div class="empty-actions">
                  {p.reps.length > 0 && <button type="button" class="btn primary" onClick={() => p.goTo('library')}>{tr('Ir a la Biblioteca')}</button>}
                  {!p.reps.length && p.isMaster && <button type="button" class="btn primary" onClick={p.onOpenMaster}>{tr('Abrir la Sala del maestro')}</button>}
                </div>
              </div>
            </div>
          )}
          {banner && <div class="banner" role="status">{banner}</div>}
          {sheetOpen && s?.phase === 'over' && m && (
            <EndSheet
              outcomeText={outcomeText}
              outcome={s.outcome!}
              termination={s.termination ?? ''}
              result={s.result!}
              line={m.line}
              rep={m.rep}
              bot={m.bot}
              elo={elo}
              mistakes={s.mistakes}
              hints={s.hints}
              userMoves={userMoves}
              linePlies={s.linePlies}
              medal={medal}
              color={userColor}
              onRetryMedal={award}
              onOpenAtlas={() => { setSheetOpen(false); p.goTo('atlas'); }}
              save={save}
              onSave={doSave}
              onDiscard={() => setSave({ state: 'discarded' })}
              onNext={nextLine}
              onClose={() => setSheetOpen(false)}
              onOpenGame={p.onOpenGame}
              lichess={lichessAnalysis({ sans: s.played.map((x) => x.san), startFen: m.line.fen, userColor: s.cfg.userColor }, s.linePlies)}
              onLichess={keepIt}
              onAnalyse={s.played.length >= s.linePlies + 2 ? () => { const g = record(); if (g) { keepIt(); p.onAnalyse(g); } } : undefined}
            />
          )}
        </div>
        <PlayerStrip
          name={p.playerName}
          side={userColor}
          session={s}
          thinking={false}
        />
      </div>

      <aside class={`side-col ${confirmResign && phase === 'bot' ? 'confirming' : ''} ${phase === 'bot' && s?.drawOffer === 'bot' ? 'offering' : ''}`}>
        <section class={`status-card phase-${ready ? 'ready' : phase} ${hintable ? 'has-hint' : ''}`}>
          <div class="status-head">
            {phase === 'line' && <span class="pill brass"><span class="lbl-long">{tr('I · Tu línea')}</span><span class="lbl-short">{tr('Línea')}</span></span>}
            {phase === 'bot' && <span class="pill blue"><span class="lbl-long">{tr('II · Partida')}</span><span class="lbl-short">{tr('Partida')}</span></span>}
            {phase === 'over' && <span class={`pill ${s?.outcome}`}>{outcomeText}<span class="lbl-long"> · {s?.result?.replace('1/2-1/2', '½–½')}</span></span>}
            {m && <span class="rep-name" title={m.rep.name}>{m.rep.name}</span>}
            {m && <span class="tc" title={tr('Ritmo de juego')} aria-label={tr('Ritmo {0}', timeControl)}><Icon name="clock" size={14} />{timeControl}</span>}
          </div>
          {phase === 'line' && s && ready && (
            <p class="status-text"><span class="lbl-long">{tr('Pulsa «Comenzar partida» cuando quieras.')}</span><span class="lbl-short">{tr('Lista')}</span></p>
          )}
          {phase === 'line' && s && !ready && (
            <p class="status-text">
              {s.userTurn
                ? <><span class="lbl-long">{tr('Tu turno: juega la jugada')} {opposite ? tr('de la línea') : tr('de tu repertorio')}.</span><span class="lbl-short">{tr('Tu jugada')}</span></>
                : <><span class="lbl-long">{opposite ? tr('Tu repertorio responde…') : tr('El rival responde con la línea…')}</span><span class="lbl-short">{tr('Responde…')}</span></>}
              {s.mistakes > 0 && <span class="err-count"> · {s.mistakes}<span class="lbl-long"> {s.mistakes === 1 ? tr('error') : tr('errores')}</span><span class="lbl-short"> ✗</span></span>}
            </p>
          )}
          {phase === 'bot' && s && s.drawOffer !== 'bot' && (
            <p class="status-text">
              {s.drawOffer === 'user'
                ? <><span class="lbl-long">{tr('Tablas ofrecidas: responderá con su jugada.')}</span><span class="lbl-short">{tr('Tablas ofrecidas…')}</span></>
                : s.thinking ? <><span class="lbl-long">{tr('El bot está pensando…')}</span><span class="lbl-short">{tr('Pensando…')}</span></> : tr('Tu turno.')}
              {engineErr && <span class="err-count"> {tr('El motor no pudo cargarse en este dispositivo.')}</span>}
            </p>
          )}
          {phase === 'bot' && s?.drawOffer === 'bot' && (
            <div class="draw-offer" role="group" aria-label={tr('Oferta de tablas')}>
              <span class="status-text"><span class="lbl-long">{tr('{0} te ofrece tablas.', m?.bot.name ?? '')}</span><span class="lbl-short">{tr('¿Tablas?')}</span></span>
              <button type="button" class="btn primary small" onClick={() => sess.current?.acceptDraw()}>{tr('Aceptar')}</button>
              <button type="button" class="btn ghost small" onClick={() => sess.current?.declineDraw()}>{tr('Seguir')}</button>
            </div>
          )}
          {phase === 'over' && !sheetOpen && (
            <button type="button" class="btn primary block" onClick={() => setSheetOpen(true)}><span class="lbl-long">{tr('Ver resumen y guardar')}</span><span class="lbl-short">{tr('Resumen')}</span></button>
          )}
          {hintable && (
            <button type="button" class="btn ghost small" onClick={showHint}><Icon name="eye" size={16} /><span class="lbl-long">{tr('Ver la jugada')}</span><span class="lbl-short">{tr('Ver jugada')}</span></button>
          )}
        </section>

        <section class="moves" aria-label={tr('Jugadas')} ref={movesRef}>
          {rows.length === 0 && <p class="moves-empty">{tr('Las jugadas aparecerán aquí.')}</p>}
          {rows.map((r) => (
            <div class="move-row">
              <span class="mno">{r.no}.</span>
              <span class={`mv ${r.wc}`}>{r.w?.san ?? (r.w === null ? '…' : '')}</span>
              <span class={`mv ${r.bc}`}>{r.b?.san ?? ''}</span>
            </div>
          ))}
        </section>
        <div class="legend">{tx('{0}Línea de repertorio{1}Partida libre', <span class="lg lg-line" />, <span class="lg lg-free" />)}</div>

        <section class="actions">
          {phase === 'line' && (
            <button type="button" class="btn ghost" onClick={() => (ready ? skipLine() : nextLine())} disabled={pool.length === 0}><Icon name="skip" size={18} />{tr('Otra línea')}</button>
          )}
          {phase === 'bot' && !confirmResign && (
            <>
              <button type="button" class="btn ghost" onClick={() => sess.current?.offerDraw()} disabled={!s?.canOfferDraw} title={tr('Ofrecer tablas')} aria-label={tr('Ofrecer tablas')}><span class="half" aria-hidden="true">½</span><span class="lbl-long">{tr('Tablas')}</span></button>
              <button type="button" class="btn ghost" title={tr('Abandonar')} aria-label={tr('Abandonar')} onClick={() => setConfirmResign(true)}><Icon name="flag" size={18} /><span class="lbl-long">{tr('Abandonar')}</span></button>
            </>
          )}
          {phase === 'bot' && confirmResign && (
            <div class="confirm">
              <span><span class="lbl-long">{tr('¿Abandonar la partida?')}</span><span class="lbl-short">{tr('¿Abandonar?')}</span></span>
              <button type="button" class="btn danger small" onClick={() => { setConfirmResign(false); sess.current?.resign(); }}>{tr('Sí, abandonar')}</button>
              <button type="button" class="btn ghost small" onClick={() => setConfirmResign(false)}>{tr('Seguir')}</button>
            </div>
          )}
          {phase === 'over' && (
            <button type="button" class="btn primary" onClick={nextLine}><Icon name="next" size={18} /><span class="lbl-long">{tr('Siguiente línea')}</span><span class="lbl-short">{tr('Siguiente')}</span></button>
          )}
        </section>
      </aside>

      {optsOpen && ready && m && (
        <GameOptions
          settings={settings}
          repColor={m.rep.color}
          onUpdate={p.onUpdateSettings}
          onStart={begin}
          onClose={() => setOptsOpen(false)}
          onMore={() => { setOptsOpen(false); p.goTo('settings'); }}
        />
      )}
    </div>
  );
}

/* ---------- pieces ---------- */

/** One line of text that shrinks (never below 14px) until it fits its box. */
/** A one-line name that fits its room: the full form while it fits at a good size (it may shrink a little),
 *  then a shorter form (`alts`), and only past the smallest size an ellipsis. The text is set here, not by
 *  Preact (the span has no children), so measuring never fights a render; the full name stays in `title`. */
function FitText({ text, cls, alts = [] }: { text: string; cls: string; alts?: string[] }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const cands = [text, ...alts];
    const MIN = 14;
    const fit = () => {
      const tryOne = (t: string, floor: number) => {
        el.textContent = t; el.style.fontSize = '';
        let size = parseFloat(getComputedStyle(el).fontSize) || 16;
        const low = Math.max(MIN, Math.floor(size * floor));
        while (el.scrollWidth > el.clientWidth + 0.5 && size > low) { size -= 1; el.style.fontSize = `${size}px`; }
        return el.scrollWidth <= el.clientWidth + 0.5;
      };
      // a form that fits at three quarters of the full size or more; else any that fits; else the shortest, cut
      if (cands.some((t) => tryOne(t, 0.75))) return;
      if (cands.some((t) => tryOne(t, 0))) return;
    };
    fit();
    const ro = typeof ResizeObserver !== 'undefined' && el.parentElement ? new ResizeObserver(fit) : null;
    if (ro && el.parentElement) ro.observe(el.parentElement);
    (document as any).fonts?.ready?.then(fit).catch(() => {});
    return () => ro?.disconnect();
  }, [text, alts.join('|')]);
  return <span ref={ref} class={cls} title={text} />;
}

export function PlayerStrip({ name, elo, side, session, thinking, top }: { name: string; elo?: number; side: 'w' | 'b'; session: Session | null; thinking: boolean; top?: boolean }) {
  return (
    <div class={`player ${top ? 'top' : 'bottom'}`}>
      <div class="player-id">
        <FitText cls="player-name" text={name} alts={top ? shorterNames(name) : []} />
        {elo !== undefined && <span class="player-elo">({elo})</span>}
        {/* the rival's strip keeps the dots' room even while it waits, so its name never jumps or gets cut when it starts thinking */}
        {(top || thinking) && <span class={`thinking ${thinking ? '' : 'idle'}`} role={thinking ? 'status' : undefined} aria-label={thinking ? tr('pensando') : undefined} aria-hidden={thinking ? undefined : 'true'}><i /><i /><i /></span>}
      </div>
      <ClockFace side={side} session={session} />
    </div>
  );
}

/** The gear before a game: the options worth changing on the spot. Everything else lives in Ajustes and Bots. */
function GameOptions({ settings, repColor, onUpdate, onStart, onClose, onMore }: {
  settings: Settings; repColor: 'w' | 'b'; onUpdate(p: Partial<Settings>): void; onStart(): void; onClose(): void; onMore(): void;
}) {
  const cn = (c: 'w' | 'b') => (c === 'w' ? tr('Blancas') : tr('Negras'));
  const opp = repColor === 'w' ? 'b' : 'w';
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, []);
  return (
    <div class="sheet-backdrop light" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div class="sheet game-opts" role="dialog" aria-label={tr('Opciones de la partida')}>
        <div class="go-head">
          <div>
            <span class="eyebrow">{tr('Antes de empezar')}</span>
            <h2>{tr('Opciones de la partida')}</h2>
          </div>
          <button type="button" class="icon-btn" aria-label={tr('Cerrar')} onClick={onClose}><Icon name="x" size={20} /></button>
        </div>
        <div class="go-body">
          <div class="control">
            <label class="field-label" for="go-elo">{tr('Fuerza del bot')}</label>
            <div class="range-row">
              <input id="go-elo" type="range" min={1800} max={2800} step={50} value={settings.elo} onInput={(e) => onUpdate({ elo: Number((e.target as HTMLInputElement).value) })} />
              <output class="range-out" for="go-elo">{settings.elo}</output>
            </div>
          </div>
          <div class="control">
            <span class="field-label">{tr('Tu color')}</span>
            <div class="color-pick" role="radiogroup" aria-label={tr('Tu color')}>
              {([['rep', repColor, tr('del repertorio')], ['opposite', opp, tr('contrario')]] as const).map(([mode, c, note]) => (
                <button type="button" role="radio" aria-checked={settings.colorMode === mode} class={settings.colorMode === mode ? 'active' : ''} onClick={() => onUpdate({ colorMode: mode })}>
                  <span class={`piece-dot ${c === 'w' ? 'white' : 'black'}`} aria-hidden="true" />
                  <span class="cp-text"><b>{cn(c)}</b><small>{note}</small></span>
                </button>
              ))}
            </div>
          </div>
          <div class="control control-inline">
            <span class="field-label">{tr('Líneas')}</span>
            <Segmented id="go-order" value={settings.lineOrder} options={[{ value: 'random', label: tr('Al azar') }, { value: 'ordered', label: tr('En orden') }]} onChange={(v) => onUpdate({ lineOrder: v })} />
          </div>
          <div class="control">
            <span class="field-label">{tr('Ritmo')}</span>
            <div class="chips" role="radiogroup" aria-label={tr('Ritmo')}>
              {TIME_PRESETS.map(([mi, inc]) => {
                const on = settings.baseMin === mi && settings.incSec === inc;
                return <button type="button" role="radio" aria-checked={on} class={`chip mono ${on ? 'active' : ''}`} onClick={() => onUpdate({ baseMin: mi, incSec: inc })}>{mi}+{inc}</button>;
              })}
            </div>
          </div>
        </div>
        <div class="sheet-foot">
          <button type="button" class="btn ghost go-more" onClick={onMore} aria-label={tr('Más ajustes')} title={tr('Más ajustes')}><Icon name="sliders" size={18} /><span class="go-more-lbl">{tr('Más ajustes')}</span></button>
          <button type="button" class="btn primary go-start" onClick={onStart}><Icon name="play" size={18} />{tr('Comenzar partida')}</button>
        </div>
      </div>
    </div>
  );
}

function ClockFace({ side, session }: { side: 'w' | 'b'; session: Session | null }) {
  const [, set] = useState(0);
  useEffect(() => { const t = setInterval(() => set((x) => x + 1), 100); return () => clearInterval(t); }, []);
  if (!session) return <div class="clock idle">–:––</div>;
  const ms = session.clock.left(side);
  const active = session.clock.running === side && session.phase !== 'over';
  const low = ms < 20_000;
  return <div class={`clock ${active ? 'active' : ''} ${low && active ? 'low' : ''}`} aria-label={tr('Reloj')}>{fmtClock(ms)}</div>;
}

export interface Row { no: number; w?: PlayedMove | null; b?: PlayedMove; wc: string; bc: string }
export function buildRows(played: PlayedMove[], startFen: string | undefined, linePlies: number): Row[] {
  const fen = startFen ?? 'x x x x x 1';
  let no = Number(fen.split(' ')[5]) || 1;
  let turn = fen.split(' ')[1] === 'b' ? 'b' : 'w';
  const rows: Row[] = [];
  let cur: Row | null = null;
  played.forEach((mv, i) => {
    const cls = mv.by === 'pre' ? 'line pre' : i < linePlies ? 'line' : 'free';
    if (turn === 'w') { cur = { no, w: mv, wc: cls, bc: '' }; rows.push(cur); }
    else { if (!cur) { cur = { no, w: null, wc: '', bc: '' }; rows.push(cur); } cur.b = mv; cur.bc = cls; no++; cur = null; }
    turn = turn === 'w' ? 'b' : 'w';
  });
  return rows;
}

function EndSheet(props: {
  outcomeText: string; outcome: 'win' | 'loss' | 'draw'; termination: string; result: string;
  line: Line; rep: RepMeta; bot: Bot; elo: number; mistakes: number; hints: number; userMoves: number; linePlies: number;
  medal: MedalState; color: 'w' | 'b'; onRetryMedal(): void; onOpenAtlas(): void;
  save: { state: string; res?: SaveResult }; onSave(): void; onDiscard(): void; onNext(): void; onClose(): void; onOpenGame(id: string): void;
  lichess: string; onLichess(): void; onAnalyse?(): void;
}) {
  const { line, bot, save } = props;
  return (
    <div class="sheet-backdrop">
      <div class="sheet" role="dialog" aria-label={tr('Resumen de la partida')}>
        <div class={`sheet-result ${props.outcome}`}>
          <span class="result-big">{props.outcomeText}</span>
          <span class="result-sub">{tr(props.termination)} · {props.result.replace('1/2-1/2', '½–½')}</span>
        </div>
        <div class="sheet-block">
          <span class="eyebrow">{tr('Variante jugada')}{line.event ? ` · ${line.event}` : ''}</span>
          <h3 class="variant-title">{line.white || tr('Sin nombre')}</h3>
          {line.black && line.black !== '?' && <span class="variant-sub">{line.black}</span>}
        </div>
        <MedalNote medal={props.medal} color={props.color} onRetry={props.onRetryMedal} onOpenAtlas={props.onOpenAtlas} />
        <div class="sheet-grid">
          <div class="sheet-bot">
            <BotAvatar bot={bot} size={40} />
            <div>
              <span class="bot-name">{bot.name}</span>
              <span class="bot-meta">{tr(bot.styleLabel)} · ≈{props.elo}</span>
            </div>
          </div>
          <dl class="stats">
            <div><dt>{tr('Errores en la línea')}</dt><dd>{props.mistakes}</dd></div>
            <div><dt>{tr('Jugadas de línea')}</dt><dd>{Math.ceil(props.linePlies / 2)}</dd></div>
            {props.hints > 0 && <div><dt>{tr('Ayudas usadas')}</dt><dd>{props.hints}</dd></div>}
          </dl>
        </div>

        <div class="save-ask an-ask">
          <AnalyseActions lichess={props.lichess} onLichess={props.onLichess} onAnalyse={props.onAnalyse} keeps={save.state !== 'saved'} />
          {save.state === 'idle' && save.res && !save.res.ok && <p class="save-msg bad">{save.res.message}</p>}
          {save.state === 'idle' && (
            <div class="an-save">
              <span>{tr('¿Solo guardarla?')}</span>
              <button type="button" class="btn ghost small" onClick={props.onSave}>{tr('Guardar')}</button>
              <button type="button" class="btn ghost small" onClick={props.onDiscard}>{tr('No guardar')}</button>
            </div>
          )}
          {save.state === 'saving' && <p class="save-msg">{tx('{0}Guardando…', <span class="spinner small" />)}</p>}
          {save.state === 'saved' && save.res && (
            <div class="an-save">
              <p class="save-msg good"><Icon name="check" size={16} />{save.res.message}</p>
              {save.res.gameId && <button type="button" class="btn ghost small" onClick={() => props.onOpenGame(save.res!.gameId!)}><Icon name="archive" size={16} />{tr('Ver partida')}</button>}
            </div>
          )}
          {save.state === 'discarded' && <p class="save-msg">{tr('Partida descartada.')}</p>}
        </div>

        <div class="sheet-foot">
          <button type="button" class="btn ghost" onClick={props.onClose}>{tr('Ver tablero')}</button>
          <button type="button" class="btn primary" onClick={props.onNext} disabled={save.state === 'saving'}>{tr('Siguiente línea')}<Icon name="next" size={18} /></button>
        </div>
      </div>
    </div>
  );
}

function MedalNote({ medal, color, onRetry, onOpenAtlas }: { medal: MedalState; color: 'w' | 'b'; onRetry(): void; onOpenAtlas(): void }) {
  if (medal.kind === 'none') return null;
  if (medal.kind === 'earned') {
    return (
      <div class={`medal-note ${medal.isNew ? 'new' : ''}`}>
        <MedalBadge state="earned" color={color} size={38} />
        <div class="mn-text">
          <strong>{medal.isNew ? tr('Emblema nuevo en tu Atlas') : tr('Emblema revalidado')}</strong>
          <span>{medal.isNew ? tr('Línea completada sin errores desde la jugada 1.') : tr('Llevas {0} repasos perfectos de esta línea.', medal.count)}</span>
        </div>
        <button type="button" class="btn ghost small" onClick={onOpenAtlas}>{tr('Ver Atlas')}</button>
      </div>
    );
  }
  if (medal.kind === 'pending') return <div class="medal-note"><span class="spinner small" /><div class="mn-text"><span>{tr('Registrando el emblema…')}</span></div></div>;
  if (medal.kind === 'error') {
    return (
      <div class="medal-note bad">
        <div class="mn-text"><strong>{tr('No se pudo registrar el emblema')}</strong><span>{medal.message}</span></div>
        <button type="button" class="btn ghost small" onClick={onRetry}>{tr('Reintentar')}</button>
      </div>
    );
  }
  if (medal.kind === 'guest') {
    return <div class="medal-note muted"><MedalBadge state="hidden" color={color} size={34} /><div class="mn-text"><strong>{tr('Línea perfecta')}</strong><span>{tr('Entra con Lichess (en Ajustes) para ganar su emblema.')}</span></div></div>;
  }
  return <div class="medal-note muted"><MedalBadge state="hidden" color={color} size={34} /><div class="mn-text"><strong>{tr('Línea perfecta desde la jugada {0}', medal.startMove)}</strong><span>{tr('Los emblemas solo cuentan si empiezas en la jugada 1.')}</span></div></div>;
}
