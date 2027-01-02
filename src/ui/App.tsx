import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Guard } from './Guard';
import { TrainScreen, type AwardResult, type SaveResult } from './TrainScreen';
import { BotsPanel } from './BotsScreen';
import { SettingsScreen } from './SettingsScreen';
import { LibraryScreen } from './WorldScreens';
import { GameViewer, variantName } from './GameViewer';
import { ReviewScreen, type ReviewCard } from './Review';
import { Portal, MasterGate } from './Portal';
import { AdminRoom } from './AdminRoom';
import { AtlasScreen } from './Atlas';
import { NeteroScreen } from './NeteroScreen';
import { FinalesScreen } from './FinalesScreen';
import { localDay, type NeteroLog, type NeteroState, type NeteroSummary } from '../../shared/netero';
import type { CampaignFinish, CampaignOutcome, CampaignView } from '../../shared/campaign';
import { Emblem } from './Emblem';
import { Icon, type IconName } from './parts';
import { api, ApiError, setPlayerName, setUserToken, type CoveragePatch, type NeteroResult, type NewGame, type OrderPatch } from '../lib/api';
import { prefs, type KnownWorld, type Settings, type UserSession, type WorldSession } from '../lib/prefs';
import { startLichessLogin, takeLichessReturn } from '../lib/lichess';
import { LichessLinkContext, type LichessLink } from './MoveGuide';
import { lineFingerprint, type Medal } from '../../shared/atlas';
import { lineKey } from '../../shared/picks';
import { dueKeys, lineClock } from '../../shared/progress';
import { hotKeys } from '../../shared/forja';
import { Engine } from '../lib/engine';
import { deviceShelf, Facts } from '../lib/facts';
import { positionAt, Review, type ReviewGame } from '../lib/review';
import { lichessAnalysis } from '../lib/pgnOut';
import type { Finding, NewFinding } from '../../shared/findings';
import { Maia } from '../lib/maia';
import { BOTS } from '../lib/bots';
import { setSoundEnabled, primeSound } from '../lib/sound';
import { playerKey, type AccountStatus, type CoverageSettings, type GameRecord, type Line, type OwnEdit, type OwnWorld, type PublicWorld, type RepMeta, type Repertoire, type ShareInfo, type SharedWorld } from '../../shared/types';
import { OWN, traceLine } from '../../shared/repertoire';
import { DEFAULT_ORDER, orderRules, primeOrder, type OrderAltFn, type OrderSettings } from '../../shared/order';
import { idleTasks } from '../lib/idle';
import { forkRule } from '../../shared/tourney';
import { doorFrom, needsDepuration, type Depuration } from '../../shared/coverage';
import { covLinesOf } from '../lib/coverage';
import { depJob, depProgress, startDepuration, type DepJob } from '../lib/depuration';
import type { ChapterDraft } from './OwnEditor';
import { cleanPicks, emptyPicks, fromDisabledChapters, trainingOrder, type Picks } from '../lib/picks';
import { tr, tl, getLang, plural } from '../lib/i18n';

type Tab = 'train' | 'netero' | 'finales' | 'library' | 'atlas' | 'settings';
const TABS: { id: Tab; label: string; icon: IconName }[] = [
  { id: 'train', label: tl('Entrenar'), icon: 'train' },
  { id: 'netero', label: tl('Netero'), icon: 'netero' },
  { id: 'finales', label: tl('Finales'), icon: 'rook' },
  { id: 'library', label: tl('Biblioteca'), icon: 'library' },
  { id: 'atlas', label: tl('Atlas'), icon: 'medal' },
  { id: 'settings', label: tl('Ajustes'), icon: 'sliders' },
];
// Bots became Ajustes › Rival; Partidas, the last section of the Atlas
const OLD_TABS: Record<string, Tab> = { reps: 'library', bots: 'settings', games: 'atlas' };

interface Toast { id: number; text: string; kind: 'info' | 'good' | 'bad' }
type View = 'portal' | 'world' | 'room';

const initialUser = prefs.user();
setUserToken(initialUser?.token ?? null);
setPlayerName(prefs.session()?.name ?? null);
// Read Lichess's answer before anything renders, so the address bar is clean from the first paint.
const lichessReturn = takeLichessReturn();

const inHand = () => window.matchMedia('(pointer: coarse)').matches;
/** What a review may use of this device: engines, engines while a game is being played (on the player's time), and whether to go easy on it. */
function spare(): { all: number; meanwhile: number; light: boolean } {
  const cores = navigator.hardwareConcurrency || 4, hand = inHand();
  return { all: hand ? Math.min(2, cores) : Math.max(1, Math.min(4, Math.floor(cores / 2))), meanwhile: cores < 6 ? 0 : hand || cores < 8 ? 1 : 2, light: hand || prefs.slow() };
}
/** What the engine has worked out on this device: no position is searched twice. */
const facts = new Facts(deviceShelf());
/** Running out of battery, where the browser tells. */
let lowBattery = false;
(navigator as any).getBattery?.().then((b: any) => {
  const see = () => { lowBattery = !b.charging && b.level <= 0.2; };
  see();
  for (const e of ['levelchange', 'chargingchange']) b.addEventListener(e, see);
}).catch(() => {});

export function App() {
  const [settings, setSettings] = useState<Settings>(prefs.settings);
  const [session, setSession] = useState<WorldSession | null>(prefs.session);
  const [, setKnownState] = useState<KnownWorld[]>(prefs.known);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<{ run: () => void; label: string } | null>(null);
  const [user, setUserState] = useState<UserSession | null>(initialUser);
  const [signingIn, setSigningIn] = useState(lichessReturn?.kind === 'code');
  const [medals, setMedals] = useState<Medal[] | null>(null);
  const [medalErr, setMedalErr] = useState<string | null>(null);
  /** Modo Netero in the open repertoire (account only), tagged with its repertoire so a stale one is never shown */
  const [netero, setNetero] = useState<{ world: string; state: NeteroState } | null>(null);
  const [neteroErr, setNeteroErr] = useState<string | null>(null);
  /** Progreso in the open repertoire: each line's last attempts (account only), tagged like Netero's state; read when the Atlas opens */
  const [progress, setProgress] = useState<{ world: string; log: NeteroLog } | null>(null);
  /** the back of the cards in the open repertoire (account only), tagged and read like Progreso */
  const [findings, setFindings] = useState<{ world: string; list: Finding[] } | null>(null);
  /** «Ver en el Atlas» from a post mortem: the card to open, on its back */
  const [cardBack, setCardBack] = useState<string | null>(null);
  /** «Repasar» from the Atlas: lines to open in Netero, for one repertoire */
  const [review, setReview] = useState<{ id: number; world: string; keys: string[] } | null>(null);
  /** the Campaign in the open repertoire, the streak and the rivals (account only) */
  const [campaign, setCampaign] = useState<{ world: string; view: CampaignView } | null>(null);
  const [campaignErr, setCampaignErr] = useState<string | null>(null);
  const [adminToken, setAdminToken] = useState<string | null>(prefs.adminToken);
  const [view, setView] = useState<View>(() => (prefs.session() ? 'world' : 'portal'));
  const [reps, setReps] = useState<Repertoire[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [masterGate, setMasterGate] = useState(false);
  const [tab, setTab] = useState<Tab>(() => {
    const raw = location.hash.replace('#', '');
    const h = (OLD_TABS[raw] ?? raw) as Tab;
    return TABS.some((t) => t.id === h) ? h : 'train';
  });
  /** the Atlas opens on «Mis partidas» */
  const [toGames, setToGames] = useState(() => location.hash === '#games');
  const goTo = (t: string) => { setToGames(t === 'games'); setTab(OLD_TABS[t] ?? (t as Tab)); };
  /** a saved game in the viewer, over whatever is open */
  const [game, setGame] = useState<GameRecord | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  /** where the signed-in account stands (approval), its own repertoires, and the open one's editing data */
  const [account, setAccount] = useState<{ status: AccountStatus; request: { message: string } | null; repLimit: number } | null>(null);
  const [accBusy, setAccBusy] = useState(false);
  const [mine, setMine] = useState<{ worlds: OwnWorld[]; shared: SharedWorld[]; limit: number; keysUntil: string | null } | null>(null);
  const [own, setOwn] = useState<OwnEdit | null>(null);
  /** the open repertoire is shared with the player: whose it is, and whether its lines may be copied */
  const [share, setShare] = useState<ShareInfo | null>(null);
  /** «Variantes no consideradas» of the open repertoire (its owner and the master) */
  const [coverage, setCoverage] = useState<CoverageSettings | null>(null);
  /** «Orden indistinto» of the open repertoire: the rules everyone trains it with */
  const [order, setOrder] = useState<OrderSettings | null>(null);
  /** the open repertoire's last «Depuración» (undefined: loading) */
  const [dep, setDep] = useState<{ world: string; dep: Depuration | null } | null>(null);
  /** the «Depuración» running in the background, in any repertoire */
  const [job, setJob] = useState<DepJob | null>(depJob.get());
  const [autoImport, setAutoImport] = useState(false);
  const [gamesKey, setGamesKey] = useState(0);
  const engineRef = useRef<Engine | null>(null);
  /** The player's selection of lines in the open repertoire (tagged with its repertoire, so a stale one is never used). */
  const [picksState, setPicksState] = useState<{ world: string; picks: Picks } | null>(null);
  const picksRef = useRef<{ world: string; token: string; timer: ReturnType<typeof setTimeout> | undefined; pending: Picks | null; edited: boolean } | null>(null);

  const toast = (text: string, kind: Toast['kind'] = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4600);
  };
  const engine = () => (engineRef.current ??= new Engine());
  const maiaRef = useRef<Maia | null>(null);
  const depHinted = useRef(new Set<string>());
  const maia = () => (maiaRef.current ??= new Maia());
  // the human-style bot's network (≈12 MB, cached by the browser) loads in the background when it may play
  const humanOn = settings.enabledBots.some((id) => BOTS.find((b) => b.id === id)?.human);
  useEffect(() => {
    if (!humanOn || !loaded) return;
    const t = setTimeout(() => { try { maia().load().catch(() => {}); } catch { /* the bot falls back to Stockfish */ } }, 1500);
    return () => clearTimeout(t);
  }, [humanOn, loaded]);

  useEffect(() => { setSoundEnabled(settings.sound); }, [settings.sound]);
  setPlayerName(session && !session.asMaster ? session.name : null);
  useEffect(() => {
    const prime = () => { primeSound(); window.removeEventListener('pointerdown', prime, true); };
    window.addEventListener('pointerdown', prime, true);
    return () => window.removeEventListener('pointerdown', prime, true);
  }, []);
  useEffect(() => { if (view === 'world') try { history.replaceState(null, '', '#' + tab); } catch { /* ignore */ } }, [tab, view]);

  /* ---------- Lichess account ---------- */
  function setUser(u: UserSession | null) {
    prefs.saveUser(u);
    setUserToken(u?.token ?? null);
    setUserState(u);
    setMedals(null);
    setMedalErr(null);
  }

  async function login(returnWorld?: string) {
    setSigningIn(true);
    try { await startLichessLogin(returnWorld); }
    catch (e: any) { setSigningIn(false); toast(e.message, 'bad'); }
  }

  function logout(message = tr('Sesión de Lichess cerrada en este dispositivo.')) {
    const lt = user?.lichess?.token;
    if (lt) api.revokeLichess(lt).catch(() => {});
    setUser(null);
    if (session) setGamesKey((k) => k + 1);
    toast(message);
  }

  useEffect(() => {
    const r = lichessReturn;
    if (!r) return;
    if (r.kind === 'invalid') { toast(tr('No se pudo completar el acceso con Lichess. Vuelve a intentarlo.'), 'bad'); return; }
    if (r.kind === 'cancelled') { toast(tr('Acceso con Lichess cancelado.')); return; }
    api.lichessLogin(r.code, r.verifier, r.redirectUri).then(({ token, user: u, status, lichess }) => {
      setAccount({ status, request: null, repLimit: OWN.repertoires });
      const prevLichess = prefs.user()?.lichess?.token;
      if (prevLichess && prevLichess !== lichess?.token) api.revokeLichess(prevLichess).catch(() => {});
      setUser({ token, id: u.id, name: u.name, lichess });
      setGamesKey((k) => k + 1);
      toast(status === 'approved' ? tr('Has entrado como {0}.', u.name) : tr('Hola, {0}.', u.name), 'good');
    }).catch((e) => toast(e.message, 'bad')).finally(() => setSigningIn(false));
  }, []);

  /* ---------- approval of the account, and its own repertoires ---------- */
  const approved = !!user && account?.status === 'approved';
  const loadAccount = () => {
    if (!user) { setAccount(null); return; }
    api.me().then((r) => setAccount({ status: r.status, request: r.request, repLimit: r.repLimit })).catch((e) => { handleAuth(e); });
  };
  useEffect(loadAccount, [user?.token]);
  // while waiting for the master, coming back to the app checks again
  useEffect(() => {
    if (!user || !account || account.status === 'approved') return;
    const again = () => { if (document.visibilityState === 'visible') loadAccount(); };
    window.addEventListener('focus', again);
    document.addEventListener('visibilitychange', again);
    return () => { window.removeEventListener('focus', again); document.removeEventListener('visibilitychange', again); };
  }, [user?.token, account?.status]);
  async function sendRequest(message: string) {
    setAccBusy(true);
    try { const r = await api.requestAccess(message); setAccount((a) => ({ status: r.status, request: { message }, repLimit: a?.repLimit ?? OWN.repertoires })); toast(tr('Solicitud enviada.'), 'good'); }
    catch (e: any) { if (!handleAuth(e)) toast(e.message, 'bad'); }
    setAccBusy(false);
  }
  async function checkStatus() {
    setAccBusy(true);
    try { const r = await api.me(); setAccount({ status: r.status, request: r.request, repLimit: r.repLimit }); if (r.status === 'pending') toast(tr('Todavía pendiente.')); }
    catch (e: any) { if (!handleAuth(e)) toast(e.message, 'bad'); }
    setAccBusy(false);
  }
  const loadMine = () => {
    if (!approved) { setMine(null); return; }
    api.mine.list().then(setMine).catch((e) => { if (!handleAuth(e)) toast(e.message, 'bad'); });
  };
  useEffect(loadMine, [approved, user?.token]);

  const loadMedals = () => {
    if (!user || !approved) return;
    setMedalErr(null);
    api.medals().then(setMedals).catch((e) => { if (!handleAuth(e)) setMedalErr(e.message); });
  };
  useEffect(loadMedals, [user?.token, approved]);
  const medalFps = new Set((medals ?? []).map((m) => m.fp));

  async function awardMedal(rep: RepMeta, line: Line, via: 'game' | 'netero'): Promise<AwardResult> {
    if (!session) throw new Error(tr('Entra a un repertorio.'));
    try {
      const r = await api.awardMedal(session.token, { repId: rep.id, lineId: line.id, startPly: 0, errors: 0, hints: 0, via });
      setMedals((prev) => [...(prev ?? []).filter((m) => m.fp !== r.medal.fp), r.medal]);
      return { isNew: r.isNew, count: r.medal.count };
    } catch (e) {
      handleAuth(e);
      throw e;
    }
  }

  /* ---------- Modo Netero ---------- */
  const loadNetero = () => {
    if (!user || !session || !loaded) { setNetero(null); return; }
    const wid = session.world.id;
    setNeteroErr(null);
    api.netero(session.token).then((state) => setNetero({ world: wid, state })).catch((e) => { if (!handleAuth(e)) setNeteroErr(e.message); });
  };
  useEffect(loadNetero, [user?.token, session?.token, loaded]);
  const loadCampaign = () => {
    if (!user || !session || !loaded) { setCampaign(null); return; }
    const wid = session.world.id;
    setCampaignErr(null);
    api.campaign(session.token).then((view) => setCampaign({ world: wid, view })).catch((e) => { if (!handleAuth(e)) setCampaignErr(e.message); });
  };
  useEffect(loadCampaign, [user?.token, session?.token, loaded]);
  const campaignView = session && campaign?.world === session.world.id ? campaign.view : null;

  async function finishCampaign(f: CampaignFinish): Promise<CampaignOutcome> {
    if (!session) throw new Error(tr('Entra a un repertorio.'));
    const wid = session.world.id;
    try {
      const r = await api.finishCampaign(session.token, f);
      const { outcome, ...view } = r;
      setCampaign({ world: wid, view });
      return outcome;
    } catch (e) {
      handleAuth(e);
      throw e;
    }
  }
  const neteroState = session && netero?.world === session.world.id ? netero.state : null;
  // Progreso: read each time the Atlas or Netero opens, so what Netero and the games just recorded is there (without it, the emblems still give the clock)
  const loadProgress = () => {
    if (!user || !session || !loaded || (tab !== 'atlas' && tab !== 'netero' && tab !== 'library')) return;
    const wid = session.world.id;
    api.progress(session.token).then((log) => setProgress({ world: wid, log })).catch((e) => { handleAuth(e); });
  };
  useEffect(loadProgress, [user?.token, session?.token, loaded, tab]);
  const progressLog = session && progress?.world === session.world.id ? progress.log : null;
  const loadFindings = () => {
    if (!user || !session || !loaded || tab !== 'atlas') return;
    const wid = session.world.id;
    api.findings(session.token).then((list) => setFindings({ world: wid, list })).catch((e) => { handleAuth(e); });
  };
  useEffect(loadFindings, [user?.token, session?.token, loaded, tab]);

  async function saveNetero(s: NeteroSummary): Promise<NeteroResult> {
    if (!session) throw new Error(tr('Entra a un repertorio.'));
    const wid = session.world.id;
    try {
      const r = await api.saveNetero(session.token, s);
      setNetero({ world: wid, state: r.netero });
      // Progreso: the attempts just recorded (the Campaign's lines due and the Atlas read them)
      loadProgress();
      return r.result;
    } catch (e) {
      handleAuth(e);
      throw e;
    }
  }

  /* ---------- world session ---------- */
  function setKnown(list: KnownWorld[]) { prefs.saveKnown(list); setKnownState(list); }
  // The stored list is the source of truth: callbacks from older renders must never write back a stale copy.
  /** Most recent first; one entry per repertoire. */
  function remember(entries: KnownWorld[]) {
    const ids = new Set(entries.map((e) => e.world.id));
    setKnown([...entries, ...prefs.known().filter((k) => !ids.has(k.world.id))]);
  }
  function forget(id: string) {
    setKnown(prefs.known().filter((k) => k.world.id !== id));
    if (session?.world.id === id) leaveWorld(null);
  }
  /** Leaving the open game (another repertoire, the master room) loses it: ask first. */
  function guard(run: () => void, label: string) {
    if (busy && view !== 'room') setPending({ run, label }); else run();
  }

  function leaveWorld(message: string | null) {
    flushPicks();
    setBusy(false);
    prefs.saveSession(null);
    setSession(null);
    setReps([]);
    setLoaded(false);
    setNotice(message);
    setView('portal');
    try { history.replaceState(null, '', location.pathname); } catch { /* ignore */ }
  }

  /** Returns true when the error was a session problem that has been handled. */
  function handleAuth(e: unknown): boolean {
    if (!(e instanceof ApiError)) return false;
    if (e.status === 403 && e.code.startsWith('account_')) {
      // the account is waiting, refused or suspended: back to the cover, which says so
      const st = e.code.slice('account_'.length) as AccountStatus;
      setAccount((a) => ({ status: st, request: a?.request ?? null, repLimit: a?.repLimit ?? OWN.repertoires }));
      if (session) leaveWorld(null);
      return true;
    }
    if (e.status === 403 && (e.code === 'not_owner' || e.code === 'not_member' || e.code === 'access_blocked')) {
      // no longer shared with this person (left, taken out, or never in): out, and the cover's lists again
      const wid = session?.world.id;
      if (wid) setKnown(prefs.known().filter((k) => k.world.id !== wid));
      leaveWorld(e.message);
      loadMine();
      return true;
    }
    if (e.status !== 401) return false;
    if (e.code === 'account_required') { leaveWorld(e.message); return true; }
    if (e.code === 'account_expired' || e.code === 'no_account') { logout(e.message); return true; }
    if (e.code === 'admin_expired') { prefs.saveAdminToken(null); setAdminToken(null); setView(session ? 'world' : 'portal'); toast(e.message, 'bad'); return true; }
    const wid = session?.world.id;
    if (wid && e.code === 'password_changed' && user && !session?.asMaster) {
      // its old key changed: a repertoire is opened by the account now, so open it again without one
      const name = session!.world.name;
      api.mine.enter(wid).then((r) => enterWorld(r.token, r.world, user.name, false, [], tab)).catch((err) => { setKnown(prefs.known().filter((k) => k.world.id !== wid)); leaveWorld(err.message ?? tr('«{0}» ya no está disponible.', name)); loadMine(); });
      return true;
    }
    if (wid) setKnown(prefs.known().filter((k) => k.world.id !== wid));
    leaveWorld(e.code === 'password_changed' ? tr('La clave de «{0}» cambió: entra de nuevo desde la Sala.', session?.world.name ?? tr('este repertorio')) : e.message);
    loadMine();
    return true;
  }

  useEffect(() => {
    if (!session) return;
    let alive = true;
    setLoaded(false);
    setOwn(null);
    setShare(null);
    setCoverage(null);
    setOrder(null);
    const wid = session.world.id;
    api.depuration(session.token).then((d) => { if (alive) setDep({ world: wid, dep: d }); }).catch(() => { if (alive) setDep({ world: wid, dep: null }); });
    api.content(session.token).then((r) => {
      if (!alive) return;
      setReps(r.reps);
      setOwn(r.own ?? null);
      setShare(r.share ?? null);
      setCoverage(r.coverage ?? null);
      setOrder(r.order ?? null);
      const s = { ...session, world: r.world };
      prefs.saveSession(s);
      // keep the cover's card up to date (name, emblem, counts)
      const list = prefs.known();
      if (list.some((k) => k.world.id === r.world.id)) setKnown(list.map((k) => (k.world.id === r.world.id ? { ...k, world: r.world } : k)));
      setLoaded(true);
      setTimeout(() => { try { engine(); } catch { /* reported when used */ } }, 300);
    }).catch((e) => { if (alive && !handleAuth(e)) { toast(e.message, 'bad'); setLoaded(true); } });
    return () => { alive = false; };
  }, [session?.token]);

  function enterWorld(token: string, world: PublicWorld, name: string, asMaster = false, more: KnownWorld[] = [], at: Tab = 'train') {
    const s: WorldSession = { token, world, name, asMaster };
    flushPicks();
    prefs.saveSession(s);
    remember([s, ...more]);
    setBusy(false);
    setSession(s);
    setNotice(null);
    setTab(at);
    setView('world');
  }

  /** The key alone opened one or more repertoires: enter the first, keep the rest on the cover. */
  function enteredWithKey(entries: { token: string; world: PublicWorld }[], name: string) {
    const [first, ...rest] = entries;
    guard(() => {
      enterWorld(first.token, first.world, name, false, rest.map((e) => ({ token: e.token, world: e.world, name })));
      if (rest.length) toast(tr('Esa clave abre {0} repertorios: todos quedan en «Compartidos conmigo».', entries.length), 'good');
    }, tr('Abrir «{0}»', first.world.name));
    loadMine();
  }

  /* ---------- the player's own repertoires ---------- */
  /** The open repertoire again (after an edit), without starting it over. */
  async function refreshContent() {
    if (!session) return null;
    try {
      const r = await api.content(session.token);
      setReps(r.reps);
      setOwn(r.own ?? null);
      setShare(r.share ?? null);
      setCoverage(r.coverage ?? null);
      setOrder(r.order ?? null);
      const s = { ...session, world: r.world };
      prefs.saveSession(s);
      setSession(s);
      const list = prefs.known();
      if (list.some((k) => k.world.id === r.world.id)) setKnown(list.map((k) => (k.world.id === r.world.id ? { ...k, world: r.world } : k)));
      return r;
    } catch (e: any) { if (!handleAuth(e)) toast(e.message, 'bad'); return null; }
  }
  async function saveOwnAll(next: ChapterDraft[]): Promise<boolean> {
    if (!session || !own) return false;
    try {
      await api.mine.saveAll(session.world.id, own.ver, next);
      const r = await refreshContent();
      loadMine();
      const last = dep?.world === session.world.id ? dep.dep : undefined;
      if (session.world.tournament) return true;   // its gaps are on purpose: nothing to depurate
      if (r && r.coverage?.canEdit && last === null && !depJob.running()) {
        // a repertoire never depurated: its first save depurates it, in the background
        if (depurateWith(r.reps.filter((x) => x.lines.length > 0), r.coverage, r.order ?? DEFAULT_ORDER, null)) toast(tr('Depurando el repertorio en segundo plano: puedes seguir usando Traynsko.'));
      } else if (!depHinted.current.has(session.world.id) && !depJob.running()) {
        // once per repertoire and visit: later changes wait for the button
        depHinted.current.add(session.world.id);
        toast(tr('¿Terminaste de subir líneas? Depura el repertorio desde la Biblioteca.'));
      }
      return true;
    } catch (e: any) {
      await refreshContent();
      if (e instanceof ApiError && e.code === 'stale') toast(e.message);
      else if (!handleAuth(e)) toast(e.message, 'bad');
      return false;
    }
  }
  async function createOwn(name: string, color: 'w' | 'b', tournament: boolean): Promise<boolean> {
    if (!user) return false;
    try {
      const w = await api.mine.create(name, color, tournament);
      loadMine();
      const r = await api.mine.enter(w.id);
      guard(() => { enterWorld(r.token, r.world, user.name); setTab('library'); setAutoImport(true); }, tr('Abrir «{0}»', w.name));
      return true;
    } catch (e: any) {
      if (!handleAuth(e)) toast(e.message, 'bad');
      return false;
    }
  }
  /** One of the account's repertoires, or one shared with it: no key. */
  function openOwn(w: OwnWorld | SharedWorld) {
    if (session && session.world.id === w.id) { setView('world'); return; }
    if (!user) return;
    guard(() => {
      api.mine.enter(w.id).then((r) => {
        enterWorld(r.token, r.world, user.name);
        if ('isNew' in w && w.isNew) loadMine();   // no longer new
      }).catch((e) => { if (!handleAuth(e)) toast(e.message, 'bad'); });
    }, tr('Abrir «{0}»', w.name));
  }
  async function setCopyable(v: boolean): Promise<boolean> {
    if (!session) return false;
    try { await api.mine.setCopyable(session.world.id, v); await refreshContent(); toast(v ? tr('Quien lo tenga podrá copiarlo.') : tr('Ya no se puede copiar.'), 'good'); return true; }
    catch (e: any) { if (!handleAuth(e)) toast(e.message, 'bad'); return false; }
  }
  /** Lines of the open (shared) repertoire into a new one of the player's own, which then opens. */
  async function copyShared(name: string, pick: Record<string, string[]>): Promise<boolean> {
    if (!session || !user) return false;
    try {
      const w = await api.mine.copy(session.world.id, name, pick);
      loadMine();
      const r = await api.mine.enter(w.id);
      guard(() => { enterWorld(r.token, r.world, user.name, false, [], 'library'); toast(tr('«{0}» está en tus repertorios.', w.name), 'good'); }, tr('Abrir «{0}»', w.name));
      return true;
    } catch (e: any) {
      if (!handleAuth(e)) toast(e.message, 'bad');
      return false;
    }
  }
  async function leaveShared() {
    if (!session) return;
    const { id, name } = session.world;
    try {
      await api.leave(id);
      forget(id);
      loadMine();
      toast(tr('Saliste de «{0}».', name));
    } catch (e: any) { if (!handleAuth(e)) toast(e.message, 'bad'); }
  }
  /** «Variantes no consideradas»: the door, ignoring a reply, or the count after an analysis (that one quietly). */
  async function changeCoverage(patch: CoveragePatch): Promise<boolean> {
    if (!session) return false;
    const wid = session.world.id;
    try {
      const c = await api.coverage(session.token, patch);
      if (session.world.id === wid) setCoverage(c);
      // ignoring or restoring changes the count of brechas in «Mis repertorios»
      if (own) loadMine();
      return true;
    } catch (e: any) {
      if (!handleAuth(e)) toast(e.message, 'bad');
      return false;
    }
  }
  /* ---------- «Depuración del repertorio», in the background ---------- */
  // the job outlives screens and renders: what it calls when it ends is read from here, always the latest
  const depEnd = useRef<{ world: string | null; refresh(): void; loadMine(): void; toast(t: string, k?: 'info' | 'good' | 'bad'): void; drop(): void } | null>(null);
  useEffect(() => depJob.subscribe((j) => {
    setJob(j);
    const end = depEnd.current;
    if (!j || !end || (j.state !== 'done' && j.state !== 'error')) return;
    if (j.state === 'done' && j.result) {
      const c = j.result.coverage;
      const n = c ? c.gaps.filter((g) => g.level === 'brecha').length : 0, m = c ? c.gaps.filter((g) => g.level === 'grieta').length : 0;
      end.toast(tr('«{0}» depurado: {1} · {2}.', j.worldName, plural(n, 'brecha', 'brechas'), plural(m, 'grieta', 'grietas')), 'good');
      if (end.world === j.worldId) { setDep({ world: j.worldId, dep: j.result }); end.refresh(); }
      end.loadMine();
    } else if (j.state === 'error') {
      if (j.code === 'lichess_token') end.drop();
      end.toast(tr('No se pudo depurar «{0}»: {1}', j.worldName, j.error ?? ''), 'bad');
    }
  }), []);
  function depurateWith(reps: Repertoire[], cov: CoverageSettings, ord: OrderSettings, prev: Depuration | null): boolean {
    if (!session || !reps.length) return false;
    return startDepuration({
      worldId: session.world.id, worldName: session.world.name, worldToken: session.token,
      lichessToken: user?.lichess?.token ?? null, reps, coverage: cov, order: ord, account: !!user, prev,
    });
  }
  function depurate() {
    if (!session || !coverage || !order) return;
    const prev = dep?.world === session.world.id ? dep.dep : null;
    if (!needsDepuration(prev, covLinesOf(reps0), coverage.doors)) { toast(tr('Ya está depurado: no hay cambios desde la última depuración.')); return; }
    if (!depurateWith(reps0, coverage, order, prev)) toast(tr('Ya hay una depuración en marcha: espera a que termine.'));
  }

  /** «Orden indistinto»: accept or not, switch one off or on, or Stockfish's checks (those quietly). */
  async function changeOrder(patch: OrderPatch): Promise<boolean> {
    if (!session) return false;
    const wid = session.world.id;
    try {
      const o = await api.order(session.token, patch);
      if (session.world.id === wid) setOrder(o);
      return true;
    } catch (e: any) {
      if ('checked' in patch) return false;
      if (!handleAuth(e)) toast(e.message, 'bad');
      return false;
    }
  }
  async function renameOwn(name: string): Promise<boolean> {
    if (!session) return false;
    try { await api.mine.rename(session.world.id, name); await refreshContent(); loadMine(); toast(tr('Repertorio renombrado.'), 'good'); return true; }
    catch (e: any) { if (!handleAuth(e)) toast(e.message, 'bad'); return false; }
  }
  async function deleteOwn() {
    if (!session) return;
    const { id, name } = session.world;
    try {
      await api.mine.remove(id);
      forget(id);
      loadMine();
      toast(tr('«{0}» borrado. Si fue un error, tu entrenador puede recuperarlo durante {1} días.', name, OWN.keepDeletedDays));
    } catch (e: any) { if (!handleAuth(e)) toast(e.message, 'bad'); }
  }

  /* ---------- settings ---------- */
  function updateSettings(patch: Partial<Settings>) {
    setSettings((prev) => { const next = { ...prev, ...patch }; prefs.saveSettings(next); return next; });
  }
  /** Where the order stands in a repertoire (null: back to the first line). */
  function setOrderAt(worldId: string, at: string | null) {
    setSettings((prev) => {
      const orderAt = { ...prev.orderAt };
      if (at) orderAt[worldId] = at; else delete orderAt[worldId];
      const next = { ...prev, orderAt };
      prefs.saveSettings(next);
      return next;
    });
  }
  /* ---------- the player's selection of lines ---------- */
  // Whose selection this is: the Lichess account, or the name typed on this device.
  const who = user ? 'lichess:' + user.id : session ? (session.asMaster ? 'master' : 'guest:' + playerKey(session.name)) : '';
  const picks = session && picksState?.world === session.world.id ? picksState.picks : null;
  const offKeys = useMemo(() => new Set(picks?.off ?? []), [picks?.off, getLang()]);
  const lineOrder = useMemo(() => trainingOrder(reps, picks), [reps, picks?.sets, getLang()]);

  useEffect(() => {
    if (!session || !loaded) return;
    const wid = session.world.id, token = session.token;
    const stored = prefs.picks(wid);
    const local = stored ? cleanPicks(stored.picks) : null;
    // devices from before the selection of lines kept switched-off chapters in their settings
    const legacy = settings.disabledReps[wid];
    const migrated = !local && legacy?.length ? fromDisabledChapters(reps, legacy) : null;
    if (legacy) { const rest = { ...settings.disabledReps }; delete rest[wid]; updateSettings({ disabledReps: rest }); }
    const base = local ?? migrated ?? emptyPicks();
    if (migrated) prefs.savePicks(wid, { who, picks: migrated });
    // a change still waiting goes to whoever made it; from here on, this repertoire and this person
    flushPicks();
    picksRef.current = { world: wid, token, timer: undefined, pending: null, edited: false };
    setPicksState({ world: wid, picks: base });
    let alive = true;
    api.picks(token).then((r) => {
      const cur = picksRef.current;
      if (!alive || !r.synced || !cur || cur.world !== wid || cur.edited) return;
      const server = r.picks;
      const mine = (!!local && stored!.who === who) || !!migrated;
      if (server && !(mine && base.at > server.at)) {
        setPicksState({ world: wid, picks: server });
        prefs.savePicks(wid, { who, picks: server });
      } else if (local || migrated) {
        // the server has nothing (or an older copy): this device's selection goes up
        cur.pending = base;
        flushPicks();
      }
    }).catch((e) => { if (alive) handleAuth(e); });
    return () => { alive = false; };
  }, [session?.token, loaded, user?.id]);

  function changePicks(next: Picks) {
    const cur = picksRef.current;
    if (!session || !cur || cur.world !== session.world.id) return;
    setPicksState({ world: cur.world, picks: next });
    prefs.savePicks(cur.world, { who, picks: next });
    cur.edited = true;
    cur.pending = next;
    clearTimeout(cur.timer);
    cur.timer = setTimeout(() => flushPicks(), 900);
  }
  /** Send the latest change now. If it fails it stays on this device and goes up with the next visit. */
  function flushPicks(keepalive = false) {
    const cur = picksRef.current;
    if (!cur?.pending) return;
    const p = cur.pending;
    cur.pending = null;
    clearTimeout(cur.timer);
    api.savePicks(cur.token, p, keepalive).catch((e) => { if (!keepalive) handleAuth(e); });
  }
  useEffect(() => {
    const hide = () => { if (document.visibilityState === 'hidden') flushPicks(true); };
    const gone = () => flushPicks(true);
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', gone);
    return () => { document.removeEventListener('visibilitychange', hide); window.removeEventListener('pagehide', gone); };
  }, []);

  const playerName = user?.name ?? session?.name ?? '';

  async function saveGame(g: NewGame): Promise<SaveResult> {
    if (!session) return { ok: false, message: tr('Entra a un repertorio para guardar.') };
    try {
      const saved = await api.saveGame(session.token, session.name, g);
      setGamesKey((k) => k + 1);
      if (revRef.current && !revRef.current.gameId && revRef.current.job.isOf(g)) { revRef.current.gameId = saved.id; keepReview(); }
      return { ok: true, message: tr('Guardada en el registro de {0}.', playerName), gameId: saved.id };
    } catch (e: any) {
      if (handleAuth(e)) return { ok: false, message: e.message };
      return { ok: false, message: e.message };
    }
  }

  async function openGame(id: string) {
    if (!session) return;
    try { setGame(await api.game(session.token, id)); } catch (e: any) { if (!handleAuth(e)) toast(e.message, 'bad'); }
  }
  async function deleteGame(id: string) {
    if (!session) return;
    try { await api.deleteMyGame(session.token, id, playerName); setGame(null); setGamesKey((k) => k + 1); toast(tr('Partida borrada.')); }
    catch (e: any) { if (!handleAuth(e)) toast(e.message, 'bad'); }
  }

  /* ---------- «Analizar con Trayner» ---------- */
  /** the review in hand: one at a time, kept (with what the player said) until another game takes its place */
  const revRef = useRef<{ job: Review; gameId?: string; kept?: string } | null>(null);
  const [rev, setRev] = useState<{ game: NewGame; job: Review } | null>(null);
  const revOpen = useRef(false), onOpen = useRef<(() => void)[]>([]);
  revOpen.current = !!rev;
  /** Maia, for a review. Nobody downloads it for a review that has not been opened. */
  async function crowd(fens: string[], elo: number) {
    const net = maiaRef.current?.state;
    if (net !== 'ready' && net !== 'loading' && !revOpen.current) await new Promise<void>((r) => onOpen.current.push(r));
    return (await maia().policy(fens, elo, elo, 120_000)).moves;
  }
  function reviewOf(g: ReviewGame, from?: GameRecord): Review {
    const had = revRef.current;
    // the same one: that game of the log, or the one on the board with more moves (not another that began like it)
    if (had && (from && had.gameId ? had.gameId === from.id : from || had.gameId ? had.job.isOf(g) : had.job.sameAs(g))) { had.job.follow(g); if (from) had.gameId = from.id; return had.job; }
    had?.job.sleep();
    const { all, light } = spare();
    const job = new Review(g, { engine: () => new Engine(), engines: all, light, depth: (window as any).__reviewDepth, policy: crowd, facts }, from?.review);
    revRef.current = { job, gameId: from?.id, ...(from?.review ? { kept: JSON.stringify(from.review) } : {}) };
    job.subscribe(keepReview);
    (window as any).__review = job;   // read by the automated checks
    return job;
  }
  /** The screen has the review of another game: the one on the board waits for its turn. */
  const taken = (g: ReviewGame) => revOpen.current && !!revRef.current && !revRef.current.job.sameAs(g);
  /** Games in a row whose review nobody opened: after three, or with little battery, nothing is worked out before it is asked for. */
  const unread = useRef(prefs.unread());
  const count = (n: number) => { unread.current = n; prefs.saveUnread(n); };
  const ahead = () => unread.current < 3 && !lowBattery;
  /** A game goes on: its review follows it, on the player's time and with the engines the device can spare. */
  const playing = (g: ReviewGame, mine: boolean) => { if (!taken(g) && ahead()) reviewOf(g).during(mine ? spare().meanwhile : 0); };
  /** With the phone in a pocket nobody works. */
  useEffect(() => {
    const see = () => { if (inHand()) revRef.current?.job.hush(document.visibilityState === 'hidden'); };
    document.addEventListener('visibilitychange', see);
    return () => document.removeEventListener('visibilitychange', see);
  }, []);
  /** A game is over: its review goes on while the result is read, two minutes at most unless it is opened. Null: on to the next one. */
  const restTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  function gameOver(g: NewGame | null) {
    clearTimeout(restTimer.current);
    if (g && !taken(g)) {
      const go = ahead();
      count(unread.current + 1);
      if (!go) return;
      const job = reviewOf(g);
      job.finish();
      restTimer.current = setTimeout(() => { if (!revOpen.current) job.sleep(); }, 120_000);
    } else if (!g && !revOpen.current && revRef.current) { revRef.current.job.sleep(); revRef.current = null; }
  }
  function openReview(g: NewGame, from?: GameRecord) {
    setRev({ game: g, job: reviewOf(g, from) });
    revOpen.current = true;
    count(0);
    onOpen.current.splice(0).forEach((go) => go());
  }
  /** A finished review stays with its game, once it is in the log. */
  function keepReview() {
    const r = revRef.current, slow = r?.job.done ? r.job.crawls() : undefined;
    if (slow !== undefined && slow !== prefs.slow()) prefs.saveSlow(slow);
    if (!r?.gameId || !session) return;
    const review = r.job.save(), text = review && JSON.stringify(review);
    if (!review || text === r.kept) return;
    r.kept = text!;
    const id = r.gameId;
    api.keepReview(session.token, id, review).then(() => setGame((x) => (x?.id === id ? { ...x, review } : x))).catch(() => { r.kept = undefined; });
  }
  /** The card of a game: its line as it is now, or the one that ends in the same position (another order of moves). */
  function cardOf(g: NewGame): ReviewCard {
    if (!user) return { why: 'guest' };
    const rep = reps.find((r) => r.id === g.repId), end = positionAt(g, g.linePlies);
    if (rep && rep.color !== g.userColor) return { why: 'color' };
    const ends = (l: Line) => traceLine(l)?.endFen.split(' ').slice(0, 4).join(' ') === end;
    const own = rep?.lines.find((l) => l.id === g.lineId);
    const line = own && ends(own) ? own : reps.filter((r) => r.color === g.userColor).flatMap((r) => r.lines).find(ends);
    if (!line) return { why: 'gone' };
    const fp = lineFingerprint(g.userColor, line);
    return { line, fp, won: medalFps.has(fp) };
  }
  async function keepFinding(f: NewFinding): Promise<Finding> {
    if (!session) throw new Error(tr('Entra a un repertorio.'));
    const wid = session.world.id;
    try {
      const kept = await api.keepFinding(session.token, f);
      setFindings((x) => (x?.world === wid ? { ...x, list: [...x.list.filter((y) => y.id !== kept.id), kept] } : x));
      return kept;
    } catch (e) { handleAuth(e); throw e; }
  }
  async function dropFinding(id: string) {
    if (!session) return;
    try { await api.dropFinding(session.token, id); setFindings((x) => (x ? { ...x, list: x.list.filter((y) => y.id !== id) } : x)); toast(tr('Idea borrada.')); }
    catch (e: any) { if (!handleAuth(e)) toast(e.message, 'bad'); }
  }

  /* ---------- master ---------- */
  function openMaster() {
    if (adminToken) guard(() => setView('room'), tr('Abrir la Sala del maestro')); else setMasterGate(true);
  }

  // empty chapters (being built) stay out of training; the Biblioteca shows them all
  const reps0 = useMemo(() => reps.filter((r) => r.lines.length > 0), [reps, getLang()]);
  // Progreso: the won lines gone cold or to review, the oldest first (the Campaign makes room for them)
  // Forja: the hot lines, the hottest first
  const hot = useMemo(() => hotKeys(progressLog?.lines), [progressLog, getLang()]);
  const due = useMemo(() => {
    if (!medals) return [];
    const byFp = new Map(medals.map((m) => [m.fp, m]));
    const items: { key: string; clock: string | null }[] = [];
    for (const rep of reps0) for (const line of rep.lines) {
      const m = byFp.get(lineFingerprint(rep.color, line));
      if (!m) continue;
      const k = lineKey(line);
      items.push({ key: k, clock: lineClock(m.last, progressLog?.lines[k]) });
    }
    return dueKeys(items, localDay());
  }, [medals, reps0, progressLog, getLang()]);
  // «Orden indistinto»: the early moves training accepts in this repertoire
  // worked out when the app is idle (or when training first needs it), never while it opens: on a long repertoire it
  // takes a moment, and the Biblioteca reuses it (the results are cached by lines)
  const orderAlt = useMemo<OrderAltFn>(() => {
    let rules: OrderAltFn | null = null;
    const get = () => {
      if (!rules) { const lines = covLinesOf(reps0); rules = orderRules(lines, order ?? DEFAULT_ORDER, doorFrom(lines, coverage?.doors ?? {})); }
      return rules;
    };
    const fn: OrderAltFn & { warm?: () => void } = (start, moves, p, uci) => get()(start, moves, p, uci);
    fn.warm = () => { get(); };
    return fn;
  }, [reps0, order, coverage?.doors.w, coverage?.doors.b, getLang()]);
  useEffect(() => {
    if (!reps0.length) return;
    // line by line in idle time (each step is short), then the rules themselves, which by then are quick
    const lines = covLinesOf(reps0);
    let from: (number | null)[] = [];
    return idleTasks([
      ...lines.map((l) => () => { traceLine(l.line); }),
      () => { from = doorFrom(lines, coverage?.doors ?? {}); },
      ...lines.map((l, i) => () => primeOrder(l.color, l.line, from[i] ?? null)),
      () => (orderAlt as OrderAltFn & { warm?: () => void }).warm?.(),
    ]);
  }, [orderAlt]);
  // «Preparación de torneo»: the move of another of its lines is not a mistake
  const tournament = !!session?.world.tournament;
  const fork = useMemo(() => (tournament ? forkRule(covLinesOf(reps0)) : null), [reps0, tournament]);
  // With a repertoire open, the cover is drawn over it: the game below keeps its place and its clock.
  const inWorld = !!session && view !== 'room';
  const portal = (
    <Portal
      currentId={session?.world.id ?? null}
      notice={notice} hasMaster={!!adminToken} onMaster={openMaster}
      onBack={session ? () => setView('world') : undefined}
      onEntered={enteredWithKey} onKeysRetired={loadMine}
      user={user} signingIn={signingIn} onLogin={login} onLogout={() => logout()}
      account={account} accBusy={accBusy} onSendRequest={sendRequest} onCheckStatus={checkStatus}
      mine={mine} onOpenOwn={openOwn} onCreateOwn={createOwn}
    />
  );

  const lichessLink: LichessLink = {
    token: user?.lichess?.token ?? null,
    signingIn,
    connect: () => login(session?.world.id),
    drop: () => { if (user?.lichess) setUser({ ...user, lichess: null }); },
  };
  depEnd.current = { world: session?.world.id ?? null, refresh: refreshContent, loadMine, toast, drop: lichessLink.drop };
  const depRunning = !!job && (job.state === 'run' || job.state === 'saving');
  return (
    <LichessLinkContext.Provider value={lichessLink}>
    <div class={`app view-${inWorld ? 'world' : view}`}>
      {view === 'portal' && !session && portal}
      {view === 'portal' && session && <div class="portal-layer">{portal}</div>}

      {view === 'room' && adminToken && (
        <AdminRoom
          token={adminToken}
          boardTheme={settings.boardTheme}
          toast={toast}
          onExit={() => setView(session ? 'world' : 'portal')}
          onLogout={() => { prefs.saveAdminToken(null); setAdminToken(null); setView(session ? 'world' : 'portal'); toast(tr('Sesión de maestro cerrada.')); }}
          onAuthFail={handleAuth}
          onPlay={(t, w) => enterWorld(t, w, user?.name || session?.name || prefs.lastName() || tr('Maestro'), true)}
          lichessToken={user?.lichess?.token ?? null}
        />
      )}

      {inWorld && session && (
        <>
          <header class="topbar" aria-hidden={view === 'portal'}>
            <button type="button" class="brand" onClick={() => setView('portal')} aria-label={tr('Portada de Traynsko')} title={tr('Portada')}>
              <span class="wm-main small">{tr('TRAYNSKO')}</span>
            </button>
            <div class="topbar-world">
              <button type="button" class="world-badge" style={{ '--h': session.world.hue } as any} onClick={() => setTab('library')} title={tr('Biblioteca')}>
                <Emblem emblem={session.world.emblem} hue={session.world.hue} size={22} />
                <span>{session.world.name}</span>
              </button>
              {depRunning && job && (
                <button type="button" class="dep-chip" title={tr('Depurando «{0}» en segundo plano', job.worldName)} onClick={() => setTab('library')}>
                  <span class="spinner small" aria-hidden="true" />
                  <span class="dep-chip-text">{tr('Depurando')}</span> {Math.round(depProgress(job) * 100)} %
                </button>
              )}
            </div>
            <nav class="tabs" aria-label={tr('Secciones')}>
              {TABS.map((t) => (
                <button type="button" class={`tab ${tab === t.id ? 'active' : ''}`} aria-current={tab === t.id ? 'page' : undefined} aria-label={tr(t.label)} title={tr(t.label)} onClick={() => setTab(t.id)}>
                  <Icon name={t.icon} size={20} />
                  <span>{tr(t.label)}</span>
                </button>
              ))}
            </nav>
          </header>
          <main class="content" aria-hidden={view === 'portal'}>
            <div class={`screen train-layer ${tab === 'train' ? '' : 'is-hidden'}`} aria-hidden={tab !== 'train'}>
              <Guard name="Entrenar">
                <TrainScreen
                  key={session.world.id}
                  orderAlt={orderAlt}
                  fork={fork}
                  fromPosition={tournament ? !!settings.fromPosition[session.world.id] : undefined}
                  onFromPosition={(v) => updateSettings({ fromPosition: { ...settings.fromPosition, [session.world.id]: v } })}
                  active={tab === 'train' && view === 'world'}
                  settings={settings}
                  reps={reps0}
                  off={offKeys}
                  order={lineOrder}
                  orderAt={settings.orderAt[session.world.id]}
                  onOrderAt={(at) => setOrderAt(session.world.id, at)}
                  linesLoaded={loaded && !!picks}
                  engine={engine}
                  maia={maia}
                  playerName={playerName}
                  isMaster={!!session.asMaster}
                  account={!!user}
                  medalFps={medalFps}
                  onAwardMedal={awardMedal}
                  onSaveGame={saveGame}
                  onOpenGame={openGame}
                  onAnalyse={openReview}
                  onPlaying={playing}
                  onGameOver={gameOver}
                  onUpdateSettings={updateSettings}
                  onOpenMaster={openMaster}
                  goTo={goTo}
                  onBusy={setBusy}
                  campaignPending={!!campaignView && campaignView.campaign?.lastDay !== localDay()}
                />
              </Guard>
            </div>
            {/* Netero stays mounted like the board above: a session keeps its place while other tabs are open (it pauses) */}
            <div class={`screen train-layer netero-layer ${tab === 'netero' ? '' : 'is-hidden'}`} aria-hidden={tab !== 'netero'}>
              <Guard name="Netero">
                <NeteroScreen
                  key={session.world.id}
                  orderAlt={orderAlt}
                  fork={fork}
                  active={tab === 'netero' && view === 'world'}
                  worldId={session.world.id}
                  worldName={session.world.name}
                  settings={settings}
                  reps={reps0}
                  off={offKeys}
                  linesLoaded={loaded && !!picks}
                  playerName={playerName}
                  account={!!user}
                  userId={user?.id ?? null}
                  signingIn={signingIn}
                  netero={neteroState}
                  neteroError={neteroErr}
                  onRetryLoad={loadNetero}
                  medalFps={medalFps}
                  onAwardMedal={awardMedal}
                  onSave={saveNetero}
                  onUpdateSettings={updateSettings}
                  onLogin={() => login()}
                  goTo={goTo}
                  campaign={campaignView}
                  campaignError={campaignErr}
                  onRetryCampaign={loadCampaign}
                  onFinishCampaign={finishCampaign}
                  onSaveGame={saveGame}
                  onOpenGame={openGame}
                  onAnalyse={openReview}
                  onPlaying={playing}
                  onGameOver={gameOver}
                  maia={maia}
                  review={review?.world === session.world.id ? review : null}
                  onReviewTaken={() => setReview(null)}
                  due={due}
                  hot={hot}
                  progress={progressLog}
                />
              </Guard>
            </div>
            {tab === 'finales' && (
              <div class="screen page">
                <Guard name="los finales">
                  <FinalesScreen userId={user?.id ?? null} boardTheme={settings.boardTheme} coords={settings.coords} active={view === 'world'} onAuthError={handleAuth} />
                </Guard>
              </div>
            )}
            {tab === 'library' && (
              <div class="screen page">
                <Guard name="la Biblioteca">
                  <LibraryScreen
                    world={session.world} reps={reps} loaded={loaded} picks={picks} onPicks={changePicks} toast={toast}
                    lineOrder={settings.lineOrder} orderAt={settings.orderAt[session.world.id]}
                    onLineOrder={(v) => updateSettings({ lineOrder: v })} onRestartOrder={() => setOrderAt(session.world.id, null)}
                    isMaster={!!session.asMaster} onOpenMaster={openMaster}
                    own={own} onSaveAll={saveOwnAll} onRenameOwn={renameOwn} onDeleteOwn={deleteOwn} onSetCopyable={setCopyable}
                    share={share} room={!!mine && mine.worlds.length < mine.limit} onCopy={copyShared} onLeave={leaveShared} onAuthError={handleAuth}
                    boardTheme={settings.boardTheme} coords={settings.coords}
                    autoImport={autoImport} onAutoImportDone={() => setAutoImport(false)}
                    coverage={coverage} onCoverage={changeCoverage}
                    order={order} onOrder={changeOrder}
                    attempts={progressLog?.lines ?? null}
                    explorer={{ token: user?.lichess?.token ?? null, session: session.token }}
                    dep={dep?.world === session.world.id ? dep.dep : undefined}
                    job={job?.worldId === session.world.id ? job : null} onDepurate={depurate}
                  />
                </Guard>
              </div>
            )}
            {tab === 'atlas' && (
              <div class="screen page">
                <Guard name="el Atlas">
                  <AtlasScreen reps={reps0} user={user} medals={medals} error={medalErr} signingIn={signingIn} onLogin={() => login()} onRetry={loadMedals} worldId={session.world.id} worldName={session.world.name} netero={neteroState} progress={progressLog} campaign={campaignView} dep={dep?.world === session.world.id ? dep.dep : undefined} onOpenNetero={() => setTab('netero')}
                    onReview={(keys) => { setReview({ id: Date.now(), world: session.world.id, keys }); setTab('netero'); }}
                    games={{ token: session.token, player: playerName, refreshKey: gamesKey, toast, onAuthError: handleAuth, onOpen: openGame }}
                    showGames={toGames} onGamesShown={() => setToGames(false)}
                    findings={findings?.world === session.world.id ? findings.list : null} onDropFinding={dropFinding}
                    showBack={cardBack} onBackShown={() => setCardBack(null)} />
                </Guard>
              </div>
            )}
            {tab === 'settings' && (
              <div class="screen page">
                <Guard name="los ajustes">
                  <SettingsScreen
                    rival={<BotsPanel settings={settings} onUpdate={updateSettings} maiaState={() => maiaRef.current?.state ?? 'idle'} />}
                    rewards={campaignView?.streak.rewards ?? []}
                    settings={settings}
                    onUpdate={updateSettings}
                    world={session.world}
                    name={session.name}
                    asMaster={!!session.asMaster}
                    token={session.token}
                    user={user}
                    signingIn={signingIn}
                    onLogin={() => login()}
                    onLogout={() => logout()}
                    onLogoutAll={async () => { try { await api.logoutAll(); logout(tr('Sesión cerrada en todos tus dispositivos.')); } catch (e: any) { if (!handleAuth(e)) toast(e.message, 'bad'); } }}
                    onDeleteAccount={async () => {
                      try { const r = await api.deleteAccount(); logout(tr('Cuenta borrada, con {0} {1} y tus emblemas.', r.games, r.games === 1 ? tr('partida') : tr('partidas'))); }
                      catch (e: any) { if (!handleAuth(e)) toast(e.message, 'bad'); }
                    }}
                    onClaimed={(n) => { setGamesKey((k) => k + 1); toast(tr('{0} {1} a tu cuenta.', n, n === 1 ? tr('partida pasó') : tr('partidas pasaron')), 'good'); }}
                    onAuthError={handleAuth}
                    onRename={(n) => {
                      const s = { ...session, name: n };
                      prefs.saveSession(s); prefs.saveLastName(n); setSession(s);
                      setKnown(prefs.known().map((k) => (k.world.id === s.world.id ? { ...k, name: n } : k)));
                      toast(tr('Nombre guardado.'), 'good');
                    }}
                    onLeave={() => setView('portal')}
                    onMaster={openMaster}
                  />
                </Guard>
              </div>
            )}
          </main>
          {game && game.worldId === session.world.id && view === 'world' && (
            <Guard name="la partida">
              <GameViewer key={game.id} game={game} boardTheme={settings.boardTheme} toast={toast} onClose={() => setGame(null)} onDelete={() => deleteGame(game.id)} onAnalyse={() => openReview(game, game)} />
            </Guard>
          )}
          {rev && view === 'world' && (
            <Guard name="el análisis">
              <ReviewScreen game={rev.game} job={rev.job} title={variantName(rev.game)} eyebrow={rev.game.lineEvent || rev.game.repName} card={cardOf(rev.game)}
                theme={settings.boardTheme} coords={settings.coords} lichess={lichessAnalysis(rev.game, rev.game.linePlies)} onKeep={keepFinding} onClose={() => setRev(null)}
                onRetry={() => { if (maiaRef.current?.state === 'failed') maiaRef.current = null; rev.job.retry(); }}
                onAtlas={() => { const c = cardOf(rev.game); setRev(null); setGame(null); if (!c.why) setCardBack(c.fp); goTo('atlas'); }} />
            </Guard>
          )}
        </>
      )}

      {masterGate && (
        <MasterGate
          onClose={() => setMasterGate(false)}
          onOk={(t) => { prefs.saveAdminToken(t); setAdminToken(t); setMasterGate(false); guard(() => setView('room'), tr('Abrir la Sala del maestro')); }}
        />
      )}

      {pending && (
        <div class="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && setPending(null)}>
          <div class="sheet confirm-sheet" role="alertdialog" aria-label={tr('Partida en curso')}>
            <div class="gate-body">
              <span class="eyebrow">{tr('Partida en curso')}</span>
              <h2>{tr('¿Dejar la partida?')}</h2>
              <p class="help">{tr('La partida que estás jugando, o la que aún no guardaste, se perderá.')}</p>
            </div>
            <div class="sheet-foot">
              <button type="button" class="btn ghost" onClick={() => { setPending(null); setView('world'); setTab('train'); }}>{tr('Volver a la partida')}</button>
              <button type="button" class="btn primary" onClick={() => { const r = pending.run; setPending(null); r(); }}>{pending.label}</button>
            </div>
          </div>
        </div>
      )}

      <div class="toasts" aria-live="polite">
        {toasts.map((t) => <div class={`toast ${t.kind}`}>{t.text}</div>)}
      </div>
    </div>
    </LichessLinkContext.Provider>
  );
}
