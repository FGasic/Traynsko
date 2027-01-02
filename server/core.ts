import type { KV } from './kv';
import { decrypt, deriveKeys, encrypt, newId, normPassword, readToken, sameText, signToken, verifySecret } from './crypto';
import type { AccountInfo, AccountStatus, AdminWorld, CoverageSettings, Emblem, GameRecord, GameSummary, Line, Member, MemberList, OwnEdit, OwnWorld, PlayerStats, PublicWorld, RepMeta, Role, ShareInfo, SharedWorld } from '../shared/types';
import { NOTES, OWN, containedIn, lineText, lineTitleOf, problems, type Entry } from '../shared/repertoire';
import { playerKey } from '../shared/types';
import { ACCOUNT_PREFIX, accountKey, lineFingerprint, type Medal, type UserInfo } from '../shared/atlas';
import { Chess } from 'chess.js';
import { COVERAGE, DEP_RULES, depurationComplete, GAP_ID, POS_KEY, STAT_MAX_CP, THEORY_MARK, type Depuration } from '../shared/coverage';
import { DEFAULT_ORDER, ORDER, ORDER_ID, type OrderCheck, type OrderSettings } from '../shared/order';
import { LichessError, lichessClient, type ExplorerData, type ExplorerDb, type LichessClient } from './lichess';
import { cleanPicks, lineKey, type Picks } from '../shared/picks';
import {
  addAttempts, addSession, applyRecord, cleanSummary, daysBetween, emptyLog, neteroScore, nextBest, nextQueue, recordFor, scopeFingerprint, scopeLines, sessionAttempts, topKey, topOf, updateTop,
  type NeteroLog, type NeteroRecord, type NeteroScope, type NeteroState, type SessionEntry, type TopEntry,
} from '../shared/netero';
import {
  addRival, applyCampaign, bumpCampaignStreak, cleanFinish, normStreak, type CampaignOutcome, type CampaignState, type CampaignView, type RivalCard, type Streak,
} from '../shared/campaign';
import { cleanEndings, mergeEndings } from '../shared/endings';
import { addFinding, cleanFinding, FINDINGS, findingId, type Finding } from '../shared/findings';
import { cleanReview } from '../shared/review';
import { comparable } from '../shared/progress';

export interface Req {
  method: string;
  path: string;                 // e.g. "/api/worlds"
  query: URLSearchParams;
  auth?: string;                // Authorization header: world or master session
  user?: string;                // X-Traynsko-User header: Lichess account session
  player?: string;              // X-Traynsko-Player header: the guest name typed on this device (URI-encoded)
  body: any;
  ip: string;
}
export interface Res { status: number; body: unknown }

interface WorldDoc {
  id: string;
  name: string;
  subtitle: string;
  emblem: Emblem;
  hue: number;
  pw: string;        // AES-GCM encrypted password
  pwv: number;       // bumps on every password change: invalidates sessions
  active: boolean;
  listed?: boolean;  // in the public Biblioteca (missing = yes, for repertoires created before the setting)
  accountOnly?: boolean;
  createdAt: string;
  reps: RepMeta[];
  /** Lichess id of the person it belongs to: they can edit it (and enter without a key when it has none) */
  owner?: string;
  /** «Preparación de torneo»: its lines may play different moves in the same position (set when it is created) */
  tournament?: boolean;
  /** colour for its first chapter (repertoires built by their owner) */
  color?: 'w' | 'b';
  /** deleted by its owner: hidden from everyone but the master, purged after OWN.keepDeletedDays */
  deletedAt?: string;
  /** bumps on every change of lines: an edit based on an older version is refused */
  ver?: number;
  /** its members may copy it to their own repertoires and export its PGN */
  copyable?: boolean;
  /** «Variantes no consideradas»: the door chosen by hand (per colour), replies ignored, and the last count */
  cov?: { doors?: { w?: string; b?: string }; ignored?: string[]; sum?: { ver: number; brechas: number; grietas: number; at: string } };
  /** «Orden indistinto»: accept the checked ones (missing: yes), those switched off, and Stockfish's checks */
  order?: Partial<OrderSettings>;
  /** what its members may do unless the master sets otherwise (missing: see `defaultRole`) */
  memberRole?: Role;
}
interface WorldStats { players: Record<string, PlayerStats> }
type NeteroDoc = Omit<NeteroState, 'tops'>;
/** Each scope's table (field `kind:fp`): the best nota of each account, by Lichess id. */
type TopTable = Record<string, Omit<TopEntry, 'id'>>;
interface UserDoc {
  id: string;        // Lichess id (lower case)
  name: string;      // Lichess username as displayed
  v: number;         // bumps to sign out every device
  createdAt: string;
  lastSeen: string;
  claims: string[];  // "worldId|guestKey" names whose old games were moved to this account
  hideRank?: boolean; // left out of every Top 3
  /** missing: approved (accounts from before approvals) */
  status?: AccountStatus;
  request?: { message: string; at: string };
  /** repertoires this account may own, when the master changed it */
  repLimit?: number;
  /** who invited it (when it was not the master), for the master's list of requests */
  invitedBy?: string;
  /** the repertoires it entered with a key are already in its «Compartidos conmigo» */
  sharedIndexed?: boolean;
}

/** An invitation to an account that has never entered Traynsko: it becomes a membership at its first sign-in. */
interface Invite { by: string; name: string; at: string; master?: boolean }

/** World session: `m` who entered (player key), `n` the guest name, `adm` issued to the master (never tracked or blocked). */
type Session = { k: 'w'; w: string; v: number; iat: number; m?: string; n?: string; adm?: 1 } | { k: 'a'; iat: number; exp: number };
type UserSession = { k: 'u'; u: string; v: number; iat: number; exp: number };

const USER_TTL = 180 * 864e5;
const LICHESS_ID = /^[a-z0-9][a-z0-9_-]{0,29}$/;
const PKCE_VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;

const K = {
  worlds: 'tr:worlds',
  world: (id: string) => `tr:w:${id}`,
  rep: (id: string) => `tr:rep:${id}`,
  game: (id: string) => `tr:g:${id}`,
  worldGames: (id: string) => `tr:wg:${id}`,
  stats: (id: string) => `tr:ws:${id}`,
  user: (id: string) => `tr:u:${id}`,
  medals: (id: string) => `tr:um:${id}`,
  userGames: (id: string) => `tr:ug:${id}`,
  claim: (worldId: string, guest: string) => `tr:claim:${worldId}:${guest}`,
  members: (worldId: string) => `tr:wm:${worldId}`,
  /** each person's selection of lines and sets in a repertoire (field: player key) */
  picks: (worldId: string) => `tr:wp:${worldId}`,
  /** Modo Netero, per account and repertoire: records, best time per line, lines to review */
  netero: (worldId: string, userId: string) => `tr:nt:${worldId}:${userId}`,
  /** Progreso, per account and repertoire: the last attempts of each line and the history of Netero sessions */
  neteroLog: (worldId: string, userId: string) => `tr:ntl:${worldId}:${userId}`,
  /** Modo Netero: each scope's table of best notas in a repertoire (field: `kind:fp`) */
  neteroTop: (worldId: string) => `tr:ntop:${worldId}`,
  /** the Campaign's streak, per account (it was the daily Netero's) */
  streak: (userId: string) => `tr:ns:${userId}`,
  /** the Campaign in a repertoire: the rival's Level and the history, per account */
  campaign: (worldId: string, userId: string) => `tr:cp:${worldId}:${userId}`,
  /** the back of the cards: what each post mortem left, per account and repertoire (field: the finding's id) */
  findings: (worldId: string, userId: string) => `tr:fnd:${worldId}:${userId}`,
  /** grandmasters beaten or held in the Campaign, per account */
  rivals: (userId: string) => `tr:nc:${userId}`,
  /** Finales, per account: squares and maps cleared, real games solved, the best Relámpago */
  endings: (userId: string) => `tr:end:${userId}`,
  rl: (scope: string, ip: string) => `tr:rl:${scope}:${ip}`,
  /** every account that ever signed in (since approvals) */
  users: 'tr:users',
  /** accounts waiting for the master's approval */
  requests: 'tr:req',
  /** the repertoires an account owns */
  owned: (userId: string) => `tr:uw:${userId}`,
  /** what happened in a repertoire, newest first (the master reads it) */
  log: (worldId: string) => `tr:wl:${worldId}`,
  /** the repertoires shared with an account («Compartidos conmigo») */
  shared: (userId: string) => `tr:us:${userId}`,
  /** invitations waiting for an account's first sign-in (field: repertoire id) */
  invites: (userId: string) => `tr:inv:${userId}`,
  /** the accounts a repertoire is waiting for */
  worldInvites: (worldId: string) => `tr:winv:${worldId}`,
  /** settings for everyone: until when the old keys still work */
  cfg: 'tr:cfg',
  /** the explorer's answer for a position (a cache, expiring) */
  explorer: (db: string, pos: string) => `tr:ex:${db}:${pos}`,
  /** a repertoire's last «Depuración»: variantes no consideradas and what it was about (everyone with access reads it) */
  dep: (worldId: string) => `tr:dep:${worldId}`,
  /** new positions an account had Lichess answer today (the daily quota of the «Depuración») */
  lxDay: (userId: string, day: string) => `tr:lxq:${userId}:${day}`,
  /** who is asking Lichess for a «Depuración» right now (one at a time, for everyone) */
  lxLease: 'tr:lx:lease',
  /** this month's use of what everyone shares: Lichess positions (total and per account) and depurations */
  use: (month: string) => `tr:use:${month}`,
};

interface LogEvent { at: string; by: string; name: string; text: string }
interface Chapter { id: string; name: string; color: 'w' | 'b'; lines: Line[] }
const MASTER = { id: 'master', name: 'Maestro' };
const LOG_MAX = 500;

/** «A», «B», «C» y 4 más */
function names(list: string[], max = 3): string {
  const shown = list.slice(0, max).map((n) => `«${n}»`).join(', ');
  return list.length > max ? `${shown} y ${list.length - max} más` : shown;
}
const lines_ = (n: number) => (n === 1 ? '1 línea' : `${n} líneas`);
const colorWord = (c: 'w' | 'b') => (c === 'w' ? 'blancas' : 'negras');

/** What changed between two versions of a repertoire, in a few short sentences for the activity log. */
export function describeChanges(prev: Chapter[], next: Chapter[]): string[] {
  const out: string[] = [];
  const prevById = new Map(prev.map((c) => [c.id, c]));
  const nextById = new Map(next.map((c) => [c.id, c]));
  for (const c of next) if (!prevById.has(c.id)) out.push(`Creó el capítulo «${c.name}»`);
  for (const c of prev) if (!nextById.has(c.id)) out.push(`Borró el capítulo «${c.name}» (${lines_(c.lines.length)})`);
  for (const c of next) {
    const p = prevById.get(c.id);
    if (p && p.name !== c.name) out.push(`Renombró el capítulo «${p.name}» → «${c.name}»`);
    if (p && p.color !== c.color) out.push(`Cambió el capítulo «${c.name}» a ${colorWord(c.color)}`);
  }
  const keptOrder = (cs: Chapter[], other: Map<string, Chapter>) => cs.filter((c) => other.has(c.id)).map((c) => c.id).join();
  if (keptOrder(prev, nextById) !== keptOrder(next, prevById)) out.push('Reordenó los capítulos');
  // lines, by id (lines of a deleted chapter are already told)
  type At = { chapter: Chapter; line: Line };
  const index = (cs: Chapter[]) => new Map(cs.flatMap((c) => c.lines.map((l) => [l.id, { chapter: c, line: l }] as [string, At])));
  const before = index(prev), after = index(next);
  const added = [...after.values()].filter((x) => !before.has(x.line.id));
  const removed = [...before.values()].filter((x) => !after.has(x.line.id) && nextById.has(x.chapter.id));
  // an added line that contains a removed one of the same chapter is that line, made longer
  const longer: string[] = [];
  for (const a of [...added]) {
    const r = removed.find((x) => x.chapter.id === a.chapter.id && containedIn(x.line, a.line));
    if (r) { longer.push(lineTitleOf(r.line)); added.splice(added.indexOf(a), 1); removed.splice(removed.indexOf(r), 1); }
  }
  const trimmed: string[] = [], grown: string[] = [], changedMoves: string[] = [], renamed: string[] = [], moved: string[] = [];
  for (const [id, a] of after) {
    const b = before.get(id);
    if (!b) continue;
    const ta = lineText(a.line), tb = lineText(b.line);
    if (ta !== tb) (containedIn(a.line, b.line) ? trimmed : containedIn(b.line, a.line) ? grown : changedMoves).push(lineTitleOf(a.line));
    if (a.line.white !== b.line.white || a.line.black !== b.line.black) renamed.push(`${lineTitleOf(b.line)}» → «${lineTitleOf(a.line)}`);
    if (a.chapter.id !== b.chapter.id) moved.push(`${lineTitleOf(a.line)}» a «${a.chapter.name}`);
  }
  if (added.length) out.push(`Añadió ${lines_(added.length)}: ${names(added.map((x) => lineTitleOf(x.line)))}`);
  if (longer.length || grown.length) out.push(`Alargó ${names([...longer, ...grown])}`);
  if (trimmed.length) out.push(`Recortó ${names(trimmed)}`);
  if (changedMoves.length) out.push(`Cambió las jugadas de ${names(changedMoves)}`);
  if (renamed.length) out.push(`Renombró ${names(renamed, 2)}`);
  if (moved.length) out.push(`Movió ${names(moved, 2)}`);
  if (removed.length) out.push(`Borró ${removed.length === 1 ? 'la línea' : `${removed.length} líneas:`} ${names(removed.map((x) => lineTitleOf(x.line)))}`);
  return out;
}

const EMBLEMS: Emblem[] = ['knight', 'rook', 'bishop', 'queen', 'king', 'pawn'];
/** «Variantes no consideradas»: positions per request, and how long one request may spend asking Lichess */
const EXPLORER_BATCH = 40;
const EXPLORER_BUDGET_MS = 8000;
/**
 * What everyone shares (Lichess's patience, the database): one «Depuración» asks Lichess at a time, and an account
 * has Lichess answer at most `perDay` new positions a day (cached ones are free). The line builder's guide never
 * waits for this.
 */
export const SHARED = { perDay: 2000, leaseMs: 15_000 };
/** the most lines of other repertoires sent to find replies covered elsewhere */
const ELSEWHERE_LINES = 2000;
/** the largest «Depuración» kept (bytes of JSON) and the most replies in it */
const DEP_BYTES = 600_000;
const DEP_GAPS = 400;
const UCI_LINE = /^[a-h][1-8][a-h][1-8][qrbn]?( [a-h][1-8][a-h][1-8][qrbn]?)*$/;
const RESULTS = new Set(['1-0', '0-1', '1/2-1/2']);

class HttpError extends Error {
  constructor(public status: number, public code: string, message?: string) { super(message ?? code); }
}
const fail = (status: number, code: string, message?: string): never => { throw new HttpError(status, code, message); };

const str = (v: unknown, max: number, field: string, required = true): string => {
  if (v === undefined || v === null || v === '') { if (required) fail(400, 'invalid', `Falta ${field}.`); return ''; }
  if (typeof v !== 'string') fail(400, 'invalid', `${field} no es texto.`);
  const s = (v as string).trim();
  if (s.length > max) fail(400, 'invalid', `${field} es demasiado largo.`);
  if (required && !s) fail(400, 'invalid', `Falta ${field}.`);
  return s;
};

const listed = (w: WorldDoc) => w.listed !== false;
const statusOf = (u: Pick<UserDoc, 'status'>): AccountStatus => u.status ?? 'approved';
const STATUS_TEXT: Record<Exclude<AccountStatus, 'approved'>, string> = {
  new: 'Envía tu solicitud de acceso para entrar a Traynsko.',
  pending: 'Tu solicitud está pendiente. Podrás entrar en cuanto el maestro la apruebe.',
  rejected: 'Tu solicitud de acceso no fue aprobada.',
  suspended: 'Tu acceso está suspendido. Habla con tu entrenador.',
};
const refuseStatus = (s: AccountStatus): never => fail(403, 'account_' + s, STATUS_TEXT[s as Exclude<AccountStatus, 'approved'>]);
const repLimitOf = (u: Pick<UserDoc, 'repLimit'>) => u.repLimit ?? OWN.repertoires;
const LINE_ID = /^[A-Za-z0-9_-]{1,40}$/;
const OWN_EMBLEMS: Emblem[] = ['knight', 'bishop', 'rook', 'queen', 'king', 'pawn'];
const OWN_HUES = [212, 0, 150, 270, 30, 190, 330, 95];
const BLOCKED = 'Ya no tienes acceso a este repertorio. Habla con tu entrenador.';
const VIEWER_ONLY = 'Tienes este repertorio para entrenarlo: no puedes cambiarlo. Habla con tu entrenador.';
const NEEDS_ACCOUNT = 'Traynsko se usa con tu cuenta de Lichess: entra con Lichess.';

function toPublic(w: WorldDoc): PublicWorld {
  return {
    id: w.id, name: w.name, subtitle: w.subtitle, emblem: w.emblem, hue: w.hue,
    repCount: w.reps.length, lineCount: w.reps.reduce((n, r) => n + r.lineCount, 0),
    ...(w.tournament ? { tournament: true } : {}),
  };
}

function summary(g: GameRecord): GameSummary {
  const { sans, clocks, review, ...rest } = g;
  return { ...rest, plies: sans.length };
}

function outcomePoints(g: Pick<GameRecord, 'result' | 'userColor'>) {
  if (g.result === '1/2-1/2') return 0.5;
  return (g.result === '1-0') === (g.userColor === 'w') ? 1 : 0;
}

/** Player key for a game saved without an account. Names that would look like an account are refused. */
function guestKey(name: string): string {
  const k = playerKey(name);
  if (k.startsWith(ACCOUNT_PREFIX)) fail(400, 'invalid', 'Ese nombre no está permitido.');
  return k;
}
const headerName = (v: string | undefined) => {
  if (!v) return null;
  try { const n = decodeURIComponent(v).trim().slice(0, 40); return n || null; } catch { return null; }
};

function validRedirect(v: unknown): string {
  const s = str(v, 300, 'redirectUri');
  let u: URL;
  try { u = new URL(s); } catch { return fail(400, 'invalid', 'Dirección de retorno no válida.'); }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) fail(400, 'invalid', 'Dirección de retorno no válida.');
  if (u.search || u.hash) fail(400, 'invalid', 'Dirección de retorno no válida.');
  return s;
}

/** `autoApprove`: new accounts start approved (local development and automated checks only; never in production). */
/** The line a saved game played without errors, as a medal's fingerprint (null if it erred or the moves do not replay). */
function perfectLineFp(g: GameRecord): string | null {
  if (g.lineErrors !== 0 || !g.linePlies || !Array.isArray(g.sans) || g.sans.length < g.linePlies) return null;
  try {
    const c = g.startFen ? new Chess(g.startFen) : new Chess();
    const uci: string[] = [];
    for (const san of g.sans.slice(0, g.linePlies)) {
      const m = c.move(san);
      uci.push(m.from + m.to + (m.promotion ?? ''));
    }
    return lineFingerprint(g.userColor, { fen: g.startFen, uci: uci.join(' ') });
  } catch {
    return null;
  }
}

export function createApp(getKV: () => Promise<KV>, masterHash: string | undefined, opts: { lichess?: LichessClient; autoApprove?: boolean } = {}) {
  const keys = masterHash ? deriveKeys(masterHash) : null;
  const lichess = opts.lichess ?? lichessClient();

  /** A request made with the master's session: the Sala's key, or a repertoire entered with it (signed, so no lookup). */
  function masterSession(req: Req): boolean {
    if (!keys || !req.auth) return false;
    const s = readToken<Session>(req.auth.replace(/^Bearer\s+/i, ''), keys.sign);
    return !!s && ((s.k === 'a' && s.exp >= Date.now()) || (s.k === 'w' && !!s.adm));
  }

  async function limit(kv: KV, scope: string, ip: string, max: number, windowSec: number) {
    const n = await kv.hit(K.rl(scope, ip), windowSec);
    if (n > max) fail(429, 'too_many', 'Demasiados intentos. Espera unos minutos y vuelve a probar.');
  }

  async function loadWorld(kv: KV, id: string): Promise<WorldDoc> {
    const w = await kv.get<WorldDoc>(K.world(id));
    if (!w) fail(404, 'world_not_found', 'Ese repertorio ya no existe.');
    return w!;
  }

  /** The Lichess account in the X-Traynsko-User header, checked by signature only (no database read). */
  function accountIdOf(req: Req): string | null {
    const raw = (req.user ?? '').trim();
    if (!raw || !keys) return null;
    const s = readToken<UserSession>(raw, keys.sign);
    return s && s.k === 'u' && s.exp > Date.now() ? s.u : null;
  }

  async function memberOf(kv: KV, worldId: string, id: string) { return kv.hget<Member>(K.members(worldId), id); }

  /**
   * What the people a repertoire is shared with may do, unless the master set it for someone: a repertoire made by
   * an account belongs to everyone who has it (they edit and depurate it); one the master made in the Sala is
   * trained and depurated, not changed, unless the master says otherwise.
   */
  const defaultRole = (w: WorldDoc): Role => w.memberRole ?? (w.owner ? 'collab' : 'viewer');
  const roleOf = (w: WorldDoc, m: Member | null | undefined): Role => m?.role ?? defaultRole(w);

  /** Record (or refresh) who is using a repertoire. A block, once set, is kept. */
  async function touchMember(kv: KV, worldId: string, id: string, kind: Member['kind'], name: string) {
    const now = new Date().toISOString();
    const prev = await memberOf(kv, worldId, id);
    const m: Member = { ...(prev ?? { id, kind, first: now }), id, kind, name: name.slice(0, 40), last: now, entered: true };
    await kv.hset(K.members(worldId), id, m);
    return m;
  }

  /** Until when the old keys open their repertoire (set the first time it is asked: OWN.keysDays from then). */
  async function keysUntil(kv: KV): Promise<string> {
    const c = (await kv.get<{ keysUntil?: string }>(K.cfg)) ?? {};
    if (!c.keysUntil) { c.keysUntil = new Date(Date.now() + OWN.keysDays * 864e5).toISOString(); await kv.set(K.cfg, c); }
    return c.keysUntil;
  }
  const keysActive = async (kv: KV) => (await keysUntil(kv)) > new Date().toISOString();

  /** Make an account a member of a repertoire (an invitation). The master's invitation also approves the account. */
  async function addMember(kv: KV, w: WorldDoc, u: UserDoc, by: { id: string; name: string; master?: boolean }) {
    const ak = accountKey(u.id);
    const now = new Date().toISOString();
    const prev = await memberOf(kv, w.id, ak);
    const m: Member = { ...(prev ?? { first: now, last: now, entered: false }), id: ak, kind: 'account', name: u.name, invitedBy: by.name, invitedAt: now };
    delete m.blocked;
    delete m.blockedAt;
    await kv.hset(K.members(w.id), ak, m);
    await kv.sadd(K.shared(u.id), w.id);
    const st = statusOf(u);
    if (by.master && st !== 'approved' && st !== 'suspended') {
      await kv.set(K.user(u.id), { ...u, status: 'approved' });
      await kv.srem(K.requests, u.id);
    } else if (!by.master && st !== 'approved' && !u.invitedBy) {
      await kv.set(K.user(u.id), { ...u, invitedBy: by.name });
    }
  }

  /**
   * Invite Lichess accounts to a repertoire. An account that already signed in becomes a member at once;
   * one that never did (but exists on Lichess) gets it at its first sign-in.
   */
  async function invite(kv: KV, w: WorldDoc, raw: unknown, by: { id: string; name: string; master?: boolean }) {
    if (!Array.isArray(raw) || !raw.length || raw.length > 50) fail(400, 'invalid', 'Escribe uno o varios usuarios de Lichess.');
    const out = { added: [] as string[], waiting: [] as string[], unknown: [] as string[], already: [] as string[] };
    const members = await kv.hgetall<Member>(K.members(w.id));
    const waiting = new Set(await kv.smembers(K.worldInvites(w.id)));
    let count = Object.values(members).filter((m) => m.kind === 'account' && !m.blocked && m.id !== accountKey(w.owner ?? '')).length + waiting.size;
    const seen = new Set<string>();
    for (const item of raw as unknown[]) {
      const typed = typeof item === 'string' ? item.trim().replace(/^@/, '').replace(/^https?:\/\/lichess\.org\/@\//i, '').slice(0, 40) : '';
      const id = typed.toLowerCase();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      if (!LICHESS_ID.test(id)) { out.unknown.push(typed); continue; }
      const cur = members[accountKey(id)];
      if (id === w.owner || (cur && !cur.blocked) || waiting.has(id)) { out.already.push(cur?.name ?? typed); continue; }
      if (count >= OWN.members) fail(400, 'too_many_members', `Un repertorio se comparte con ${OWN.members} personas como máximo.`);
      if (!by.master) await limit(kv, 'invite', 'u:' + by.id, OWN.invitesPerDay, 86400);
      const u = await kv.get<UserDoc>(K.user(id));
      if (u) {
        await addMember(kv, w, u, by);
        out.added.push(u.name);
      } else {
        let who: { id: string; username: string } | null = { id, username: typed };
        if (lichess.user) {
          try { who = await lichess.user(id); } catch { fail(502, 'lichess_failed', 'Lichess no respondió. Vuelve a intentarlo.'); }
        }
        if (!who) { out.unknown.push(typed); continue; }
        const inv: Invite = { by: by.id, name: by.name, at: new Date().toISOString(), ...(by.master ? { master: true } : {}) };
        await kv.hset(K.invites(id), w.id, inv);
        await kv.sadd(K.worldInvites(w.id), id);
        out.waiting.push(who.username);
      }
      count++;
    }
    if (out.added.length || out.waiting.length) await logEvents(kv, w.id, by, [`Invitó a ${names([...out.added, ...out.waiting], 4)}`]);
    return out;
  }

  /** Take someone out of a repertoire (they lose access at once; their games and records stay), or cancel an invitation. */
  async function removeMember(kv: KV, w: WorldDoc, rawId: string, by: { id: string; name: string }) {
    const id = rawId.toLowerCase();
    if (id === w.owner) fail(400, 'invalid', 'El repertorio es suyo: no se le puede quitar.');
    if (await kv.hget<Invite>(K.invites(id), w.id)) {
      await kv.hdel(K.invites(id), w.id);
      await kv.srem(K.worldInvites(w.id), id);
      await logEvents(kv, w.id, by, [`Canceló la invitación a ${id}`]);
      return;
    }
    const ak = accountKey(id);
    const m = await memberOf(kv, w.id, ak);
    if (!m || m.blocked) fail(404, 'member_not_found', 'Esa persona ya no está en este repertorio.');
    await kv.hset(K.members(w.id), ak, { ...m, blocked: true, blockedAt: new Date().toISOString() });
    await kv.srem(K.shared(id), w.id);
    await logEvents(kv, w.id, by, [`Quitó a ${m!.name}`]);
  }

  /** Who a repertoire is shared with, and who it is waiting for. */
  async function memberList(kv: KV, w: WorldDoc): Promise<MemberList> {
    const all = Object.values(await kv.hgetall<Member>(K.members(w.id)));
    const members = all
      .filter((m) => m.kind === 'account' && !m.blocked && m.id !== accountKey(w.owner ?? ''))
      .map((m) => ({ id: m.id.slice(ACCOUNT_PREFIX.length), name: m.name, last: m.last, entered: m.entered !== false, ...(m.invitedBy ? { invitedBy: m.invitedBy } : {}), role: roleOf(w, m) }))
      .sort((x, y) => y.last.localeCompare(x.last));
    const ids = await kv.smembers(K.worldInvites(w.id));
    const invs = await Promise.all(ids.map((id) => kv.hget<Invite>(K.invites(id), w.id)));
    const pending = ids.map((id, i) => (invs[i] ? { id, at: invs[i]!.at, by: invs[i]!.name } : null)).filter(Boolean) as MemberList['pending'];
    return { members, pending };
  }

  /** `access`: the master (from the Sala), the account that created it, or what someone it is shared with may do */
  type WorldAuth = { role: 'world'; world: WorldDoc; session: Extract<Session, { k: 'w' }>; member: string | null; account: string | null; access: 'master' | 'owner' | Role };
  async function auth(kv: KV, req: Req): Promise<{ role: 'admin' } | WorldAuth> {
    if (!keys) fail(503, 'not_configured', 'Falta configurar la clave maestra en el servidor.');
    const raw = (req.auth ?? '').replace(/^Bearer\s+/i, '');
    const s = raw ? readToken<Session>(raw, keys!.sign) : null;
    if (!s) fail(401, 'no_session', 'Entra de nuevo a tu repertorio.');
    if (s!.k === 'a') {
      if (s!.exp < Date.now()) fail(401, 'admin_expired', 'Tu acceso maestro caducó. Escribe la clave maestra otra vez.');
      return { role: 'admin' };
    }
    const ws = s as Extract<Session, { k: 'w' }>;
    const w = await kv.get<WorldDoc>(K.world(ws.w));
    if (!w || !w.active) fail(401, 'world_closed', 'Este repertorio ya no está disponible.');
    if (w!.pwv !== ws.v) fail(401, 'password_changed', 'La clave de este repertorio cambió. Escribe la nueva para seguir.');
    if (ws.adm) return { role: 'world', world: w!, session: ws, member: null, account: null, access: 'master' };
    if (w!.deletedAt) fail(401, 'world_closed', 'Este repertorio ya no está disponible.');
    // only approved Lichess accounts: the owner, or someone it is shared with
    const account = accountIdOf(req);
    if (!account) fail(401, 'account_required', NEEDS_ACCOUNT);
    const u = await kv.get<UserDoc>(K.user(account!));
    if (u && statusOf(u) !== 'approved') refuseStatus(statusOf(u));
    const member = accountKey(account!);
    let access: WorldAuth['access'] = 'owner';
    if (w!.owner !== account) {
      // entering with a key already made the account a member; someone who left (or was never in) is not
      const m = await memberOf(kv, w!.id, member);
      if (!m) fail(403, 'not_member', 'Este repertorio no está compartido contigo.');
      if (m!.blocked) fail(403, 'access_blocked', BLOCKED);
      access = roleOf(w!, m);
    }
    return { role: 'world', world: w!, session: ws, member, account, access };
  }

  async function requireAdmin(kv: KV, req: Req) {
    const a = await auth(kv, req);
    if (a.role !== 'admin') fail(403, 'admin_only', 'Solo con la clave maestra.');
  }

  /** The Lichess account behind the X-Traynsko-User header (verified: signed by us, user still exists). */
  async function userOf(kv: KV, req: Req, required: true, anyStatus?: boolean): Promise<UserDoc>;
  async function userOf(kv: KV, req: Req, required: false, anyStatus?: boolean): Promise<UserDoc | null>;
  async function userOf(kv: KV, req: Req, required: boolean, anyStatus = false): Promise<UserDoc | null> {
    if (!keys) fail(503, 'not_configured', 'Falta configurar la clave maestra en el servidor.');
    const raw = (req.user ?? '').trim();
    if (!raw) { if (required) fail(401, 'no_account', 'Entra con tu cuenta de Lichess.'); return null; }
    const s = readToken<UserSession>(raw, keys!.sign);
    if (!s || s.k !== 'u' || s.exp < Date.now()) fail(401, 'account_expired', 'Tu sesión de Lichess caducó. Entra de nuevo.');
    const u = await kv.get<UserDoc>(K.user(s!.u));
    if (!u || u.v !== s!.v) fail(401, 'account_expired', 'Tu sesión de Lichess caducó. Entra de nuevo.');
    if (!anyStatus && statusOf(u!) !== 'approved') refuseStatus(statusOf(u!));
    return u!;
  }

  /** One of the account's own repertoires (deleted ones no longer count). */
  async function ownWorld(kv: KV, u: UserDoc, id: string): Promise<WorldDoc> {
    const w = await kv.get<WorldDoc>(K.world(id));
    if (!w || w.owner !== u.id || w.deletedAt) fail(404, 'world_not_found', 'Ese repertorio ya no existe.');
    return w!;
  }

  /** A repertoire whose lines and chapters the account may change: its own, or one it collaborates in. */
  async function editWorld(kv: KV, u: UserDoc, id: string): Promise<WorldDoc> {
    const w = await kv.get<WorldDoc>(K.world(id));
    if (!w || w.deletedAt) fail(404, 'world_not_found', 'Ese repertorio ya no existe.');
    if (w!.owner === u.id) return w!;
    const m = await memberOf(kv, w!.id, accountKey(u.id));
    if (!w!.active || !m || m.blocked) fail(404, 'world_not_found', 'Ese repertorio ya no existe.');
    if (roleOf(w!, m) !== 'collab') fail(403, 'viewer_only', VIEWER_ONLY);
    return w!;
  }

  async function ownedWorlds(kv: KV, userId: string): Promise<WorldDoc[]> {
    const ids = await kv.smembers(K.owned(userId));
    const docs = await kv.mget<WorldDoc>(ids.map(K.world));
    return (docs.filter((w) => !!w && w.owner === userId && !w.deletedAt) as WorldDoc[]).sort((x, y) => x.createdAt.localeCompare(y.createdAt));
  }

  const ownView = (w: WorldDoc): OwnWorld => ({
    ...toPublic(w), color: w.color ?? w.reps[0]?.color ?? 'w', copyable: !!w.copyable,
    // brechas from the last analysis, while it is about the current lines
    ...(w.cov?.sum && w.cov.sum.ver === (w.ver ?? 0) ? { gaps: w.cov.sum.brechas } : {}),
  });

  /** «Orden indistinto» of a repertoire: everyone who trains it follows the same rules. */
  const orderOf = (w: WorldDoc): OrderSettings => ({
    on: w.order?.on ?? DEFAULT_ORDER.on, off: [...(w.order?.off ?? [])], checked: { ...(w.order?.checked ?? {}) },
  });

  /** «Variantes no consideradas» settings, as everyone with access reads them (`canEdit`: they may change them). */
  const coverageOf = (w: WorldDoc, canEdit = false): CoverageSettings => ({ doors: { ...(w.cov?.doors ?? {}) }, ignored: [...(w.cov?.ignored ?? [])], ver: w.ver ?? 0, canEdit, canDepurate: true });

  /**
   * Who may change «Variantes no consideradas» and «Orden indistinto»: the master from the Sala, the account that
   * created the repertoire, and its collaborators. The master is the master key, never a Lichess account.
   * Depurating is for everyone with access (`auth` already turned away anyone restricted).
   */
  const canManage = (wa: WorldAuth): boolean => wa.access !== 'viewer';

  /** Brechas and grietas of the last «Depuración», without the ignored ones (for «Mis repertorios»). */
  async function recount(kv: KV, w: WorldDoc) {
    const dep = await kv.get<{ ver: number; coverage?: { gaps?: { id: string; level: string }[] } | null }>(K.dep(w.id));
    if (!dep?.coverage?.gaps) { if (w.cov) delete w.cov.sum; return; }
    const ignored = new Set(w.cov?.ignored ?? []);
    let brechas = 0, grietas = 0;
    for (const g of dep.coverage.gaps) {
      if (ignored.has(g.id)) continue;
      if (g.level === 'brecha') brechas++; else if (g.level === 'grieta') grietas++;
    }
    w.cov = { ...(w.cov ?? {}), sum: { ver: dep.ver, brechas, grietas, at: new Date().toISOString() } };
  }

  /** Lines a repertoire may hold now: `OWN.lines`, or what it has if the master gave it with more. */
  const lineLimit = (w: WorldDoc) => Math.max(OWN.lines, w.reps.reduce((n, r) => n + r.lineCount, 0));

  /** A line's comments as sent: only those after its moves, and not too long. */
  function cleanNotes(raw: unknown, uci: string): Line['notes'] {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
    const plies = uci.trim().split(/\s+/).length;
    const kept = Object.entries(raw).filter(([k, v]) => /^[1-9]\d{0,2}$/.test(k) && Number(k) <= plies && typeof v === 'string' && v.trim()).slice(0, NOTES.count);
    return kept.length ? Object.fromEntries(kept.map(([k, v]) => [k, (v as string).trim().slice(0, NOTES.length)])) : undefined;
  }

  /** Lines sent by an owner: shape only (moves are checked by `problems`). */
  function cleanLines(raw: unknown): Line[] {
    if (!Array.isArray(raw)) fail(400, 'invalid', 'Líneas no válidas.');
    if ((raw as unknown[]).length > 3000) fail(400, 'invalid', 'Demasiadas líneas.');
    const ids = new Set<string>();
    return (raw as any[]).map((l, i) => {
      const id = str(l?.id, 40, 'id');
      if (!LINE_ID.test(id) || ids.has(id)) fail(400, 'invalid', `La línea ${i + 1} tiene un identificador no válido.`);
      ids.add(id);
      const uci = str(l?.uci, 4000, `la línea ${i + 1}`);
      if (!UCI_LINE.test(uci)) fail(400, 'invalid', `La línea ${i + 1} tiene jugadas no válidas.`);
      const line: Line = { id, event: str(l?.event, 200, 'Event', false), white: str(l?.white, 200, 'el nombre', false), black: str(l?.black, 200, 'Black', false), uci };
      if (l?.fen) line.fen = str(l.fen, 100, 'FEN');
      const notes = cleanNotes(l?.notes, uci);
      if (notes) line.notes = notes;
      return line;
    });
  }

  async function logEvents(kv: KV, worldId: string, by: { id: string; name: string }, texts: string[]) {
    if (!texts.length) return;
    const at = new Date().toISOString();
    const doc = (await kv.get<{ events: LogEvent[] }>(K.log(worldId))) ?? { events: [] };
    // newest first: one change's sentences read upwards in the order they happened
    doc.events = [...texts.map((text) => ({ at, by: by.id, name: by.name, text: text.slice(0, 300) })).reverse(), ...doc.events].slice(0, LOG_MAX);
    await kv.set(K.log(worldId), doc);
  }

  /**
   * A repertoire's chapters as they should be (new, renamed, recoloured, reordered, deleted; lines added,
   * edited, moved or deleted). Only new or changed lines are checked, so problems already there never
   * block an edit. Saves the content, bumps the version and tells the activity log.
   */
  async function saveChapters(kv: KV, w: WorldDoc, next: Chapter[], by: { id: string; name: string }): Promise<WorldDoc> {
    const docs = await kv.mget<{ lines: Line[] }>(w.reps.map((r) => K.rep(r.id)));
    const prev: Chapter[] = w.reps.map((r, i) => ({ id: r.id, name: r.name, color: r.color, lines: docs[i]?.lines ?? [] }));
    if (next.length > Math.max(OWN.chapters, prev.length)) fail(400, 'too_many_chapters', `Un repertorio tiene como máximo ${OWN.chapters} capítulos.`);
    const entries = (cs: Chapter[]): Entry[] => cs.flatMap((c) => c.lines.map((l) => ({ id: `${c.id}:${l.id}`, line: l, color: c.color })));
    const before = entries(prev), after = entries(next);
    if (after.length > OWN.lines && after.length > before.length) fail(400, 'too_many_lines', `Un repertorio tiene como máximo ${OWN.lines} líneas.`);
    const old = new Map(before.map((e) => [e.id, e]));
    const changed = new Set(after.filter((e) => { const o = old.get(e.id); return !o || o.color !== e.color || lineText(o.line) !== lineText(e.line); }).map((e) => e.id));
    const issues = changed.size ? problems(after, !!w.tournament).filter((p) => p.ids.some((id) => changed.has(id))) : [];
    if (issues.length) fail(400, 'invalid_lines', issues[0].message);
    const prevById = new Map(prev.map((c) => [c.id, c]));
    for (const c of next) {
      const p = prevById.get(c.id);
      if (!p || JSON.stringify(p.lines) !== JSON.stringify(c.lines)) await kv.set(K.rep(c.id), { lines: c.lines });
    }
    const keep = new Set(next.map((c) => c.id));
    const gone = prev.filter((c) => !keep.has(c.id));
    if (gone.length) await kv.del(...gone.map((c) => K.rep(c.id)));
    w.reps = next.map((c) => ({ id: c.id, name: c.name, color: c.color, lineCount: c.lines.length }));
    w.ver = (w.ver ?? 0) + 1;
    await kv.set(K.world(w.id), w);
    await logEvents(kv, w.id, by, describeChanges(prev, next));
    return w;
  }

  /** Delete a repertoire and everything in it for good. */
  async function purgeWorld(kv: KV, w: WorldDoc) {
    const gameIds = await kv.zrevrange(K.worldGames(w.id), 0, -1);
    // each account's Netero data in this repertoire (accounts that entered are members)
    const accounts = Object.keys(await kv.hgetall<Member>(K.members(w.id))).filter((id) => id.startsWith(ACCOUNT_PREFIX));
    if (accounts.length) await kv.del(...accounts.flatMap((id) => [K.netero(w.id, id.slice(ACCOUNT_PREFIX.length)), K.neteroLog(w.id, id.slice(ACCOUNT_PREFIX.length)), K.campaign(w.id, id.slice(ACCOUNT_PREFIX.length)), K.findings(w.id, id.slice(ACCOUNT_PREFIX.length))]));
    await kv.del(K.neteroTop(w.id));
    await kv.del(...gameIds.map(K.game), ...w.reps.map((r) => K.rep(r.id)), K.worldGames(w.id), K.stats(w.id), K.world(w.id), K.members(w.id), K.picks(w.id), K.log(w.id));
    if (w.owner) await kv.srem(K.owned(w.owner), w.id);
    for (const id of await kv.smembers(K.worldInvites(w.id))) await kv.hdel(K.invites(id), w.id);
    await kv.del(K.worldInvites(w.id));
    const ids = (await kv.get<string[]>(K.worlds)) ?? [];
    await kv.set(K.worlds, ids.filter((x) => x !== w.id));
  }

  const info = (u: UserDoc): UserInfo => ({ id: u.id, name: u.name });

  async function worldUser(kv: KV, req: Req) {
    const s = await auth(kv, req);
    if (s.role !== 'world') fail(400, 'invalid', 'Entra a un repertorio.');
    const user = await userOf(kv, req, true);
    return { world: (s as { world: WorldDoc }).world, user };
  }

  async function allWorlds(kv: KV): Promise<WorldDoc[]> {
    const ids = (await kv.get<string[]>(K.worlds)) ?? [];
    const docs = await kv.mget<WorldDoc>(ids.map(K.world));
    return docs.filter(Boolean) as WorldDoc[];
  }

  function validLines(lines: unknown): Line[] {
    if (!Array.isArray(lines) || lines.length === 0) fail(400, 'invalid', 'El capítulo no tiene líneas.');
    if ((lines as unknown[]).length > 3000) fail(400, 'invalid', 'Máximo 3000 líneas por capítulo.');
    return (lines as any[]).map((l, i) => {
      const uci = str(l?.uci, 4000, `la línea ${i + 1}`);
      if (!UCI_LINE.test(uci)) fail(400, 'invalid', `La línea ${i + 1} tiene jugadas no válidas.`);
      const line: Line = {
        id: str(l?.id, 40, 'id') ,
        event: str(l?.event, 200, 'Event', false),
        white: str(l?.white, 200, 'White', false),
        black: str(l?.black, 200, 'Black', false),
        uci,
      };
      if (l?.fen) line.fen = str(l.fen, 100, 'FEN');
      const notes = cleanNotes(l?.notes, uci);
      if (notes) line.notes = notes;
      return line;
    });
  }

  function validGame(g: any): Omit<GameRecord, 'id' | 'worldId' | 'worldName' | 'playerName' | 'playerKey' | 'date'> {
    if (!g || typeof g !== 'object') fail(400, 'invalid', 'Partida vacía.');
    if (!Array.isArray(g.sans) || g.sans.length > 800 || g.sans.some((s: unknown) => typeof s !== 'string' || s.length > 10)) fail(400, 'invalid', 'Jugadas no válidas.');
    if (!Array.isArray(g.clocks) || g.clocks.length !== g.sans.length || g.clocks.some((c: unknown) => typeof c !== 'number' || !isFinite(c as number))) fail(400, 'invalid', 'Reloj no válido.');
    if (!RESULTS.has(g.result)) fail(400, 'invalid', 'Resultado no válido.');
    const num = (v: unknown, min: number, max: number) => (typeof v === 'number' && v >= min && v <= max ? Math.round(v) : fail(400, 'invalid', 'Número fuera de rango.')) as number;
    return {
      repId: str(g.repId, 40, 'repId'),
      repName: str(g.repName, 120, 'repName'),
      lineId: str(g.lineId, 40, 'lineId'),
      lineEvent: str(g.lineEvent, 200, 'lineEvent', false),
      lineWhite: str(g.lineWhite, 200, 'lineWhite', false),
      lineBlack: str(g.lineBlack, 200, 'lineBlack', false),
      userColor: g.userColor === 'b' ? 'b' : 'w',
      botId: str(g.botId, 40, 'botId'),
      botName: str(g.botName, 60, 'botName'),
      botElo: num(g.botElo, 800, 3600),
      result: g.result,
      termination: str(g.termination, 80, 'termination', false),
      timeControl: str(g.timeControl, 20, 'timeControl'),
      ...(g.startFen ? { startFen: str(g.startFen, 100, 'startFen') } : {}),
      sans: g.sans,
      clocks: g.clocks.map((c: number) => Math.max(0, Math.round(c))),
      linePlies: num(g.linePlies, 0, 800),
      lineErrors: num(g.lineErrors, 0, 100000),
      ...(g.mode === 'campaign' ? { mode: 'campaign' as const } : {}),
    };
  }

  async function bumpStats(kv: KV, worldId: string, g: GameRecord, sign: 1 | -1) {
    const st = (await kv.get<WorldStats>(K.stats(worldId))) ?? { players: {} };
    const p = st.players[g.playerKey] ?? { name: g.playerName, games: 0, points: 0, lineErrors: 0, last: g.date };
    p.games += sign;
    p.points += sign * outcomePoints(g);
    p.lineErrors += sign * g.lineErrors;
    if (sign > 0) { p.name = g.playerName; if (g.date > p.last) p.last = g.date; }
    if (p.games <= 0) delete st.players[g.playerKey]; else st.players[g.playerKey] = p;
    await kv.set(K.stats(worldId), st);
  }

  async function listGames(kv: KV, worldId: string, pkey?: string): Promise<GameSummary[]> {
    const ids = await kv.zrevrange(K.worldGames(worldId), 0, 799);
    const games = (await kv.mget<GameRecord>(ids.map(K.game))).filter(Boolean) as GameRecord[];
    return games.filter((g) => !pkey || g.playerKey === pkey).map(summary);
  }

  async function deleteGame(kv: KV, g: GameRecord) {
    await kv.del(K.game(g.id));
    await kv.zrem(K.worldGames(g.worldId), g.id);
    if (g.playerKey.startsWith(ACCOUNT_PREFIX)) await kv.srem(K.userGames(g.playerKey.slice(ACCOUNT_PREFIX.length)), g.id);
    await bumpStats(kv, g.worldId, g, -1);
  }

  /** Move every game saved under a guest name in one world to an account (stats follow). */
  async function claimGuestGames(kv: KV, worldId: string, gk: string, u: UserDoc): Promise<number> {
    const ids = await kv.zrevrange(K.worldGames(worldId), 0, -1);
    const games = (await kv.mget<GameRecord>(ids.map(K.game))).filter((g): g is GameRecord => !!g && g.playerKey === gk);
    const ak = accountKey(u.id);
    for (const g of games) {
      await kv.set(K.game(g.id), { ...g, playerName: u.name, playerKey: ak });
      await kv.sadd(K.userGames(u.id), g.id);
    }
    const st = (await kv.get<WorldStats>(K.stats(worldId))) ?? { players: {} };
    const from = st.players[gk];
    if (from) {
      const to = st.players[ak] ?? { name: u.name, games: 0, points: 0, lineErrors: 0, last: from.last };
      st.players[ak] = {
        name: u.name, games: to.games + from.games, points: to.points + from.points,
        lineErrors: to.lineErrors + from.lineErrors, last: from.last > to.last ? from.last : to.last,
      };
      delete st.players[gk];
      await kv.set(K.stats(worldId), st);
    }
    return games.length;
  }

  async function route(req: Req): Promise<Res> {
    const parts = req.path.replace(/^\/api\/?/, '').split('/').filter(Boolean);
    const [a, b, c, d] = parts;
    const M = req.method.toUpperCase();

    if (a === 'health' && M === 'GET') {
      let db = false;
      try { const kv = await getKV(); await kv.get('tr:ping'); db = true; } catch { db = false; }
      return { status: 200, body: { ok: db && !!keys, db, master: !!keys } };
    }

    const kv = await getKV().catch(() => fail(503, 'no_database', 'La base de datos no está conectada.'));

    /* ---------- public ---------- */
    if (a === 'worlds' && !b && M === 'GET') {
      // no public catalogue any more: repertoires are shared by invitation
      return { status: 200, body: { worlds: [] } };
    }

    if (a === 'enter' && M === 'POST') {
      if (!keys) fail(503, 'not_configured', 'Falta configurar la clave maestra en el servidor.');
      // a repertoire of one's own, or shared with one: no key
      const noKey = req.body?.password === undefined || req.body?.password === null || req.body?.password === '';
      if (req.body?.world && noKey) {
        await limit(kv, 'enter-own', req.ip, 120, 600);
        const u = await userOf(kv, req, true);
        const w = await loadWorld(kv, str(req.body.world, 40, 'repertorio'));
        if (!w.active || w.deletedAt) fail(404, 'world_not_found', 'Ese repertorio no está disponible.');
        const ak = accountKey(u.id);
        if (w.owner !== u.id) {
          const m = await memberOf(kv, w.id, ak);
          if (!m) fail(403, 'not_member', 'Este repertorio no está compartido contigo.');
          if (m!.blocked) fail(403, 'access_blocked', BLOCKED);
        }
        await touchMember(kv, w.id, ak, 'account', u.name);
        const tok = { k: 'w' as const, w: w.id, v: w.pwv, iat: Date.now(), m: ak };
        return { status: 200, body: { token: signToken(tok, keys!.sign), world: toPublic(w) } };
      }
      // with an old key: only while keys still work, and only with an approved account (who becomes a member)
      await limit(kv, 'enter', req.ip, 20, 600);
      const user = await userOf(kv, req, false);
      if (!user) fail(401, 'account_required', NEEDS_ACCOUNT);
      if (!(await keysActive(kv))) fail(410, 'keys_retired', 'Las claves ya no se usan: pide a tu entrenador que te invite a su repertorio.');
      const opens = (w: WorldDoc, given: string) => { const real = decrypt(w.pw, keys!.enc); return real !== null && sameText(given, normPassword(real)); };
      const member = accountKey(user!.id);
      const blocked = async (w: WorldDoc) => w.owner !== user!.id && !!(await memberOf(kv, w.id, member))?.blocked;
      const entry = async (w: WorldDoc) => {
        await touchMember(kv, w.id, member, 'account', user!.name);
        if (w.owner !== user!.id) await kv.sadd(K.shared(user!.id), w.id);
        const tok = { k: 'w' as const, w: w.id, v: w.pwv, iat: Date.now(), m: member };
        return { token: signToken(tok, keys!.sign), world: toPublic(w) };
      };
      if (req.body?.world === undefined || req.body?.world === null || req.body?.world === '') {
        // only the key: it says which repertoire(s) it opens
        const given = normPassword(str(req.body?.password, 200, 'la clave'));
        const matches = (await allWorlds(kv)).filter((w) => w.active && !w.deletedAt && opens(w, given));
        if (!matches.length) fail(401, 'wrong_password', 'Esa clave no abre ningún repertorio.');
        const out = await Promise.all(matches.map(blocked));
        const allowed = matches.filter((_, i) => !out[i]);
        if (!allowed.length) fail(403, 'access_blocked', BLOCKED);
        return { status: 200, body: { entries: await Promise.all(allowed.map(entry)) } };
      }
      const w = await loadWorld(kv, str(req.body?.world, 40, 'repertorio'));
      if (!w.active || w.deletedAt) fail(404, 'world_not_found', 'Ese repertorio no está disponible.');
      const given = normPassword(str(req.body?.password, 200, 'la clave'));
      if (!opens(w, given)) fail(401, 'wrong_password', 'Clave incorrecta.');
      if (await blocked(w)) fail(403, 'access_blocked', BLOCKED);
      return { status: 200, body: await entry(w) };
    }

    if (a === 'admin' && b === 'login' && M === 'POST') {
      if (!keys || !masterHash) fail(503, 'not_configured', 'Falta configurar la clave maestra en el servidor.');
      await limit(kv, 'admin', req.ip, 8, 900);
      const pw = str(req.body?.password, 200, 'la clave maestra');
      if (!verifySecret(pw, masterHash!)) fail(401, 'wrong_password', 'Clave maestra incorrecta.');
      const token = signToken({ k: 'a', iat: Date.now(), exp: Date.now() + 30 * 864e5 }, keys!.sign);
      return { status: 200, body: { token } };
    }

    /* ---------- Lichess account ---------- */
    if (a === 'auth' && b === 'lichess' && !c && M === 'POST') {
      if (!keys) fail(503, 'not_configured', 'Falta configurar la clave maestra en el servidor.');
      await limit(kv, 'login', req.ip, 30, 600);
      const code = str(req.body?.code, 300, 'code');
      const verifier = str(req.body?.verifier, 128, 'verifier');
      if (!PKCE_VERIFIER.test(verifier)) fail(400, 'invalid', 'Solicitud de acceso no válida.');
      const redirectUri = validRedirect(req.body?.redirectUri);
      let who: import('./lichess').LichessIdentity;
      try { who = await lichess.identify(code, verifier, redirectUri); }
      catch (e) { console.error('lichess login', e); return fail(502, 'lichess_failed', 'Lichess no confirmó tu cuenta. Vuelve a intentarlo.'); }
      if (!LICHESS_ID.test(who.id)) fail(502, 'lichess_failed', 'Lichess devolvió una cuenta no válida.');
      const now = new Date().toISOString();
      const prev = await kv.get<UserDoc>(K.user(who.id));
      // a new account waits for the master's approval; accounts from before approvals are approved
      const u: UserDoc = prev
        ? { ...prev, name: who.username.slice(0, 40), lastSeen: now }
        : { id: who.id, name: who.username.slice(0, 40), v: 1, createdAt: now, lastSeen: now, claims: [], status: opts.autoApprove ? 'approved' : 'new' };
      await kv.set(K.user(u.id), u);
      await kv.sadd(K.users, u.id);
      // invitations waiting for this first sign-in become memberships (the master's also approve the account)
      const waiting = Object.entries(await kv.hgetall<Invite>(K.invites(u.id)));
      for (const [wid, inv] of waiting) {
        const w = await kv.get<WorldDoc>(K.world(wid));
        await kv.srem(K.worldInvites(wid), u.id);
        if (w && !w.deletedAt) await addMember(kv, w, (await kv.get<UserDoc>(K.user(u.id)))!, { id: inv.by, name: inv.name, master: !!inv.master });
      }
      if (waiting.length) await kv.del(K.invites(u.id));
      const fresh = (await kv.get<UserDoc>(K.user(u.id)))!;
      const token = signToken({ k: 'u', u: u.id, v: u.v, iat: Date.now(), exp: Date.now() + USER_TTL }, keys!.sign);
      // the scope-less Lichess token goes back to the device (for the opening explorer); the server keeps nothing of it
      const lichessToken = who.token ? { token: who.token, until: who.expiresAt ?? null } : null;
      return { status: 200, body: { token, user: info(fresh), status: statusOf(fresh), lichess: lichessToken } };
    }
    /* logging out: the device's Lichess token is ended too (best effort) */
    if (a === 'auth' && b === 'lichess' && c === 'revoke' && M === 'POST') {
      await limit(kv, 'revoke', req.ip, 30, 600);
      const t = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
      if (t && t.length <= 200 && /^[\w.-]+$/.test(t)) await lichess.revoke?.(t);
      return { status: 200, body: { ok: true } };
    }

    /* ---------- the line builder's guide: Lichess's opening explorer, with the player's token, cached for all ---------- */
    if (a === 'explorer' && !b && M === 'POST') {
      const u = await userOf(kv, req, true);
      await limit(kv, 'explorer', 'u:' + u.id, 900, 600);
      const t = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
      let pos: string;
      try {
        const c = new Chess(str(req.body?.fen, 100, 'la posición'));
        pos = c.fen().split(' ').slice(0, 4).join(' ');
      } catch { return fail(400, 'invalid', 'Posición no válida.'); }
      const out: Partial<Record<ExplorerDb, ExplorerData>> = {};
      const missing: ExplorerDb[] = [];
      for (const db of ['masters', 'lichess'] as ExplorerDb[]) {
        const hit = await kv.get<ExplorerData>(K.explorer(db, pos));
        if (hit) out[db] = hit; else missing.push(db);
      }
      if (missing.length) {
        if (!t || t.length > 200 || !/^[\w.-]+$/.test(t) || !lichess.explore) fail(401, 'lichess_token', 'Conecta con Lichess para ver qué se juega aquí.');
        const got = await Promise.allSettled(missing.map((db) => lichess.explore!(db, `${pos} 0 1`, t)));
        let status = 0;
        for (const [i, r] of got.entries()) {
          const db = missing[i];
          if (r.status === 'fulfilled') { out[db] = r.value; await kv.set(K.explorer(db, pos), r.value, db === 'masters' ? 30 * 86400 : 7 * 86400); }
          else status = Math.max(status, r.reason instanceof LichessError ? r.reason.status : 502);
        }
        if (!out.masters && !out.lichess) {
          if (status === 401 || status === 403) fail(401, 'lichess_token', 'Conecta con Lichess para ver qué se juega aquí.');
          if (status === 429) fail(429, 'explorer_busy', 'Lichess pide esperar un momento: vuelve a intentarlo en un minuto.');
          fail(502, 'explorer_failed', 'El explorador de Lichess no respondió.');
        }
      }
      return { status: 200, body: { fen: pos, masters: out.masters ?? null, lichess: out.lichess ?? null } };
    }

    /*
     * «Variantes no consideradas»: many positions at once. Cached answers come back at once; missing ones are
     * asked from Lichess one request at a time, within a time budget. Positions left for later come back as null
     * (`busy`: Lichess asked to wait).
     */
    if (a === 'explorer' && b === 'batch' && !c && M === 'POST') {
      const u = await userOf(kv, req, true);
      // the master (the Sala's key, or a repertoire entered with it) has no limits: they are for everyone else
      const master = masterSession(req);
      if (!master) await limit(kv, 'explorer-batch', 'u:' + u.id, 300, 600);
      const raw = req.body?.fens;
      if (!Array.isArray(raw) || !raw.length || raw.length > EXPLORER_BATCH) fail(400, 'invalid', `Envía entre 1 y ${EXPLORER_BATCH} posiciones.`);
      const poss = (raw as unknown[]).map((f) => {
        try { return new Chess(str(f, 100, 'la posición')).fen().split(' ').slice(0, 4).join(' '); }
        catch { return fail(400, 'invalid', 'Posición no válida.'); }
      });
      // `dbs: "masters"`: only the masters' games (what is theory, for the player's own moves): half the requests
      const dbs: ExplorerDb[] = req.body?.dbs === 'masters' ? ['masters'] : ['masters', 'lichess'];
      const hits = await kv.mget<ExplorerData>(poss.flatMap((p) => dbs.map((db) => K.explorer(db, p))));
      const found = poss.map((_, i) => ({ masters: hits[dbs.length * i], lichess: dbs.length > 1 ? hits[2 * i + 1] : null }));
      const out: ({ masters: ExplorerData | null; lichess: ExplorerData | null } | null)[] = found.map((f) => (f.masters && (f.lichess || dbs.length === 1) ? f : null));
      const t = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
      const tokenOk = !!t && t.length <= 200 && /^[\w.-]+$/.test(t) && !!lichess.explore;
      if (out.every(Boolean)) return { status: 200, body: { answers: out, busy: false } };
      if (!tokenOk) fail(401, 'lichess_token', 'Conecta con Lichess para analizar el repertorio.');
      // what everyone shares: the daily quota (not for the master), then the turn to ask Lichess (one at a time, so
      // that Lichess does not turn everyone away)
      const day = new Date().toISOString().slice(0, 10);
      const used = master ? 0 : (await kv.get<number>(K.lxDay(u.id, day))) ?? 0;
      const over = (n: number) => !master && n >= SHARED.perDay;
      if (over(used)) return { status: 200, body: { answers: out, busy: false, quota: true } };
      if (!(await kv.setnx(K.lxLease, u.id, SHARED.leaseMs)) && (await kv.get<string>(K.lxLease)) !== u.id) {
        return { status: 200, body: { answers: out, busy: false, queued: true } };
      }
      let busy = false, asked = 0, requests = 0;
      const started = Date.now();
      try {
        for (const [i, p] of poss.entries()) {
          if (out[i] || busy) continue;
          if (Date.now() - started > EXPLORER_BUDGET_MS || over(used + asked)) break;
          const got = { ...found[i] };
          let answered = true;
          for (const db of dbs) {
            if (got[db]) continue;
            try {
              requests++;
              got[db] = await lichess.explore!(db, `${p} 0 1`, t);
              await kv.set(K.explorer(db, p), got[db], db === 'masters' ? 30 * 86400 : 7 * 86400);
            } catch (e) {
              const status = e instanceof LichessError ? e.status : 502;
              if (status === 401 || status === 403) fail(401, 'lichess_token', 'Conecta con Lichess para analizar el repertorio.');
              if (status === 429) { busy = true; answered = false; break; }
              // a database that fails is left without data this time (the other one may be enough)
            }
          }
          if (answered) { out[i] = { masters: got.masters ?? null, lichess: got.lichess ?? null }; asked++; }
        }
      } finally {
        await kv.del(K.lxLease);
        // what it cost, for the Sala: positions and requests answered by Lichess, and the server's time
        const month = day.slice(0, 7);
        if (asked) {
          if (!master) await kv.incrby(K.lxDay(u.id, day), asked, 2 * 86400);
          await kv.hincrby(K.use(month), 'lichess', asked);
          await kv.hincrby(K.use(month), 'u:' + u.id, asked);
        }
        if (requests) await kv.hincrby(K.use(month), 'requests', requests);
        await kv.hincrby(K.use(month), 'calls', 1);
        await kv.hincrby(K.use(month), 'ms', Date.now() - started);
      }
      return { status: 200, body: { answers: out, busy, ...(over(used + asked) ? { quota: true } : {}) } };
    }

    if (a === 'me' && !b && M === 'GET') {
      const u = await userOf(kv, req, true, true);
      const status = statusOf(u);
      const medals = status === 'approved' ? (await kv.get<Record<string, Medal>>(K.medals(u.id))) ?? {} : {};
      return { status: 200, body: { user: info(u), medals: Object.keys(medals).length, hideRank: !!u.hideRank, status, request: u.request ?? null, repLimit: repLimitOf(u) } };
    }

    /* ---------- asking the master for access ---------- */
    if (a === 'me' && b === 'request' && M === 'POST') {
      const u = await userOf(kv, req, true, true);
      const status = statusOf(u);
      if (status === 'approved') return { status: 200, body: { status } };
      if (status === 'rejected' || status === 'suspended') refuseStatus(status);
      await limit(kv, 'request', req.ip, 20, 3600);
      const message = str(req.body?.message, OWN.message, 'el mensaje', false);
      await kv.set(K.user(u.id), { ...u, status: 'pending', request: { message, at: new Date().toISOString() } });
      await kv.sadd(K.requests, u.id);
      return { status: 200, body: { status: 'pending' } };
    }

    if (a === 'me' && !b && M === 'PATCH') {
      const u = await userOf(kv, req, true);
      if (typeof req.body?.hideRank !== 'boolean') fail(400, 'invalid', 'Falta indicar si apareces en los rankings.');
      await kv.set(K.user(u.id), { ...u, hideRank: req.body.hideRank });
      return { status: 200, body: { hideRank: req.body.hideRank } };
    }

    if (a === 'me' && !b && M === 'DELETE') {
      const u = await userOf(kv, req, true, true);
      // the repertoires it owned go back to the master: nothing built there is lost
      for (const id of await kv.smembers(K.owned(u.id))) {
        const w = await kv.get<WorldDoc>(K.world(id));
        if (w && w.owner === u.id) { delete w.owner; await kv.set(K.world(w.id), w); }
      }
      await kv.del(K.owned(u.id), K.shared(u.id));
      await kv.srem(K.users, u.id);
      await kv.srem(K.requests, u.id);
      const ids = await kv.smembers(K.userGames(u.id));
      const games = (await kv.mget<GameRecord>(ids.map(K.game))).filter(Boolean) as GameRecord[];
      for (const g of games) await deleteGame(kv, g);
      const ak = accountKey(u.id);
      for (const w of await allWorlds(kv)) {
        await kv.hdel(K.picks(w.id), ak);
        await kv.del(K.netero(w.id, u.id), K.neteroLog(w.id, u.id), K.campaign(w.id, u.id), K.findings(w.id, u.id));
        const tops = await kv.hgetall<TopTable>(K.neteroTop(w.id));
        for (const [field, table] of Object.entries(tops)) {
          if (!table[u.id]) continue;
          const { [u.id]: _gone, ...rest } = table;
          if (Object.keys(rest).length) await kv.hset(K.neteroTop(w.id), field, rest); else await kv.hdel(K.neteroTop(w.id), field);
        }
        const m = await memberOf(kv, w.id, ak);
        if (!m) continue;
        if (m.blocked) await kv.hset(K.members(w.id), ak, { ...m, name: 'Cuenta borrada' });   // a block survives the account
        else await kv.hdel(K.members(w.id), ak);
      }
      const claimKeys = u.claims.map((c) => { const [w, gk] = c.split('|'); return K.claim(w, gk); });
      await kv.del(K.userGames(u.id), K.medals(u.id), K.user(u.id), K.streak(u.id), K.rivals(u.id), K.endings(u.id), ...claimKeys);
      return { status: 200, body: { ok: true, games: games.length } };
    }

    if (a === 'me' && b === 'logout-all' && M === 'POST') {
      const u = await userOf(kv, req, true, true);
      await kv.set(K.user(u.id), { ...u, v: u.v + 1 });
      return { status: 200, body: { ok: true } };
    }

    if (a === 'me' && b === 'claim' && (M === 'GET' || M === 'POST')) {
      const { world, user } = await worldUser(kv, req);
      const gk = guestKey(str(M === 'GET' ? req.query.get('name') : req.body?.name, 40, 'el nombre'));
      const owner = await kv.get<string>(K.claim(world.id, gk));
      if (M === 'GET') {
        const games = (await listGames(kv, world.id, gk)).length;
        return { status: 200, body: { games, claimed: owner ? (owner === user.id ? 'you' : 'other') : null } };
      }
      if (owner && owner !== user.id) fail(409, 'claimed', 'Las partidas de ese nombre ya pertenecen a otra cuenta.');
      await limit(kv, 'claim', req.ip, 20, 3600);
      const moved = await claimGuestGames(kv, world.id, gk, user);
      if (moved === 0) fail(404, 'nothing_to_claim', 'No hay partidas guardadas con ese nombre en este repertorio.');
      await kv.set(K.claim(world.id, gk), user.id);
      const tag = `${world.id}|${gk}`;
      if (!user.claims.includes(tag)) await kv.set(K.user(user.id), { ...user, claims: [...user.claims, tag] });
      return { status: 200, body: { games: moved } };
    }

    /* ---------- Finales (account only) ---------- */
    if (a === 'endings' && !b && (M === 'GET' || M === 'PUT')) {
      const u = await userOf(kv, req, true);
      const had = cleanEndings(await kv.get(K.endings(u.id)));
      if (M === 'GET') return { status: 200, body: { endings: had } };
      await limit(kv, 'endings', req.ip, 600, 3600);
      const sent = cleanEndings(req.body?.endings);
      if (!sent) fail(400, 'invalid', 'Progreso de Finales no válido.');
      // another device may have proved something else since: both are kept
      const endings = had ? mergeEndings(had, sent!) : sent!;
      await kv.set(K.endings(u.id), endings);
      return { status: 200, body: { endings } };
    }

    /* ---------- medals ---------- */
    if (a === 'medals' && !b && M === 'GET') {
      const u = await userOf(kv, req, true);
      const medals = (await kv.get<Record<string, Medal>>(K.medals(u.id))) ?? {};
      // medals from before games were told apart: whether a saved game played the line without errors, once
      if (Object.values(medals).some((m) => m.games === undefined)) {
        const ids = await kv.smembers(K.userGames(u.id));
        const games = ids.length ? ((await kv.mget<GameRecord>(ids.map(K.game))).filter(Boolean) as GameRecord[]) : [];
        const played = new Map<string, string[]>();
        for (const g of games) {
          const fp = perfectLineFp(g);
          if (fp) played.set(fp, [...(played.get(fp) ?? []), g.date]);
        }
        for (const m of Object.values(medals)) {
          if (m.games !== undefined) continue;
          const dates = (played.get(m.fp) ?? []).sort();
          m.games = dates.length;
          if (dates.length) m.firstGame = dates[0];
        }
        await kv.set(K.medals(u.id), medals);
      }
      return { status: 200, body: { medals: Object.values(medals) } };
    }

    if (a === 'medals' && !b && M === 'POST') {
      const { world, user } = await worldUser(kv, req);
      await limit(kv, 'medal', req.ip, 300, 3600);
      const p = req.body ?? {};
      const rep = world.reps.find((r) => r.id === str(p.repId, 40, 'repId'));
      if (!rep) fail(404, 'rep_not_found', 'Ese capítulo ya no existe.');
      const doc = await kv.get<{ lines: Line[] }>(K.rep(rep!.id));
      const line = doc?.lines.find((l) => l.id === str(p.lineId, 40, 'lineId'));
      if (!line) fail(404, 'line_not_found', 'Esa línea ya no existe en el capítulo.');
      if (p.errors !== 0 || p.hints !== 0) fail(400, 'not_perfect', 'El emblema exige la línea sin errores ni ayudas.');
      if (p.startPly !== 0) fail(400, 'not_from_start', 'El emblema exige empezar desde la jugada 1.');
      // in a game (Entrenar) the card takes its colours; Netero alone unlocks it in greys
      const inGame = p.via === 'game';
      const fp = lineFingerprint(rep!.color, line!);
      const all = (await kv.get<Record<string, Medal>>(K.medals(user.id))) ?? {};
      const prev = all[fp];
      const now = new Date().toISOString();
      const games = (prev?.games ?? 0) + (inGame ? 1 : 0);
      const firstGame = prev?.firstGame ?? (inGame ? now : undefined);
      const medal: Medal = {
        fp, worldId: world.id, repId: rep!.id, repName: rep!.name, color: rep!.color,
        event: line!.event, white: line!.white, black: line!.black, plies: line!.uci.split(' ').length,
        first: prev?.first ?? now, last: now, count: (prev?.count ?? 0) + 1, games, ...(firstGame ? { firstGame } : {}),
      };
      all[fp] = medal;
      await kv.set(K.medals(user.id), all);
      // Progreso: a game that played the line clean from its first move is a clean attempt (Netero's come with its session)
      if (inGame) {
        const log = (await kv.get<NeteroLog>(K.neteroLog(world.id, user.id))) ?? emptyLog();
        log.lines = addAttempts(log.lines, [{ k: lineKey(line!), a: { d: now.slice(0, 10), ok: 1 } }]);
        await kv.set(K.neteroLog(world.id, user.id), log);
      }
      return { status: 200, body: { medal, isNew: !prev } };
    }

    /* ---------- the player's selection of lines and sets ---------- */
    if (a === 'picks' && !b && (M === 'GET' || M === 'PUT')) {
      const s = await auth(kv, req);
      if (s.role !== 'world') fail(400, 'invalid', 'Entra a un repertorio.');
      const wa = s as WorldAuth;
      // the master playing his own repertoire keeps it on his Lichess account, if he is signed in
      const acc = wa.session.adm ? accountIdOf(req) : null;
      const who = wa.member ?? (acc ? accountKey(acc) : null);
      if (M === 'GET') {
        const picks = who ? await kv.hget<Picks>(K.picks(wa.world.id), who) : null;
        return { status: 200, body: { picks: picks ? cleanPicks(picks) : null, synced: !!who } };
      }
      const picks = cleanPicks(req.body?.picks);
      if (!picks) fail(400, 'invalid', 'Selección de líneas no válida.');
      if (!who) return { status: 200, body: { ok: true, synced: false } };
      await limit(kv, 'picks', req.ip, 900, 3600);
      await kv.hset(K.picks(wa.world.id), who, picks);
      return { status: 200, body: { ok: true, synced: true } };
    }

    /* ---------- Modo Netero (account only: without one, nothing is kept) ---------- */
    if (a === 'netero' && !b && (M === 'GET' || M === 'POST')) {
      const { world, user } = await worldUser(kv, req);
      /** Every Top 3 of the repertoire, leaving out people who hide from rankings. */
      const tops = async (): Promise<NeteroState['tops']> => {
        const all = await kv.hgetall<TopTable>(K.neteroTop(world.id));
        const ids = [...new Set(Object.values(all).flatMap((t) => Object.keys(t)))];
        const docs = await kv.mget<UserDoc>(ids.map(K.user));
        const hidden = new Set(ids.filter((id, i) => !docs[i] || docs[i]!.hideRank));
        return Object.fromEntries(Object.entries(all).map(([field, table]) => [field, topOf(table, hidden)]));
      };
      const load = async () => (await kv.get<NeteroDoc>(K.netero(world.id, user.id))) ?? { records: [], best: {}, queue: [] };
      if (M === 'GET') {
        const state: NeteroState = { ...(await load()), tops: await tops() };
        return { status: 200, body: { netero: state } };
      }
      await limit(kv, 'netero', req.ip, 240, 3600);
      const s = cleanSummary(req.body?.session);
      if (!s) fail(400, 'invalid', 'Sesión Netero no válida.');
      // the player's date may differ from the server's by the time zone, never by more
      const today = new Date().toISOString().slice(0, 10);
      if (Math.abs(daysBetween(today, s!.day)) > 1) fail(400, 'invalid', 'La fecha del dispositivo no es válida.');
      const score = neteroScore(s!.nodes, s!.firstTry, s!.thinkMs);
      // a record needs the whole scope, as it is now on the server
      let scope: NeteroScope | null = null;
      if (s!.eligible && s!.scope) {
        const docs = await kv.mget<{ lines: Line[] }>(world.reps.map((r) => K.rep(r.id)));
        const reps = world.reps.map((r, i) => ({ ...r, lines: docs[i]?.lines ?? [] }));
        const sc = s!.scope;
        const rep = sc.kind === 'rep' ? reps.find((r) => r.id === sc.id) : undefined;
        const fits = sc.kind === 'world' ? sc.id === world.id : !!rep;
        if (fits) {
          const lines = scopeLines(reps, sc).map((x) => ({ color: x.rep.color, line: x.line }));
          if (lines.length && scopeFingerprint(lines) === s!.fp) scope = { kind: sc.kind, id: sc.id, name: sc.kind === 'world' ? world.name : rep!.name };
        }
      }
      const doc = await load();
      let isRecord = false;
      let prev: NeteroRecord | null = null;
      let record: NeteroRecord | null = null;
      if (scope) {
        const now = new Date().toISOString();
        const rec: NeteroRecord = {
          fp: s!.fp!, scope, nota: score.nota, precision: score.precision, ritmo: score.ritmo,
          nodes: s!.nodes, firstTry: s!.firstTry, thinkMs: s!.thinkMs, totalMs: s!.totalMs, fails: s!.fails, lines: s!.lines,
          date: now, device: s!.device,
        };
        const r = applyRecord(doc.records, rec);
        doc.records = r.records;
        isRecord = r.isRecord;
        prev = r.prev;
        record = recordFor(doc.records, scope, rec.fp).current;
        // the repertoire's table for this scope and content: the person's best nota
        const field = topKey(scope.kind, rec.fp);
        const table = (await kv.hget<TopTable>(K.neteroTop(world.id), field)) ?? {};
        const t = updateTop(table, user.id, { name: user.name, nota: score.nota, device: s!.device, date: now });
        if (t.changed) await kv.hset(K.neteroTop(world.id), field, t.table);
      }
      doc.best = nextBest(doc.best, s!.lineMs);
      doc.queue = nextQueue(doc.queue, s!.failed, s!.clean);
      await kv.set(K.netero(world.id, user.id), doc);
      // Progreso: each line's first attempt in this session, and the session itself (its own key, so Netero's answers stay small)
      const log = (await kv.get<NeteroLog>(K.neteroLog(world.id, user.id))) ?? emptyLog();
      log.lines = addAttempts(log.lines, sessionAttempts(s!));
      const round = (n: number) => Math.round(n * 1e4) / 1e4;
      const entry: SessionEntry = {
        day: s!.day, at: new Date().toISOString(), mode: s!.mode,
        ...(scope ? { scope: { kind: scope.kind, id: scope.id }, fp: s!.fp! } : {}),
        device: s!.device, nota: round(score.nota), precision: round(score.precision), ritmo: round(score.ritmo),
        fails: s!.fails, lines: s!.lines, totalMs: s!.totalMs,
        ...(s!.nodes > 0 ? { meanMs: Math.round(s!.thinkMs / s!.nodes) } : {}),
      };
      log.sessions = addSession(log.sessions, entry);
      await kv.set(K.neteroLog(world.id, user.id), log);
      // what the end of the session compares it with: the latest sessions of the same scope, content and device
      const trend = scope ? comparable(log.sessions, entry) : [];
      const state: NeteroState = { ...doc, tops: await tops() };
      return { status: 200, body: { netero: state, result: { nota: score.nota, recordable: !!scope, isRecord, prev, record, trend } } };
    }

    /* ---------- Progreso: the attempts of each line and the Netero sessions (account only) ---------- */
    if (a === 'progress' && !b && M === 'GET') {
      const { world, user } = await worldUser(kv, req);
      const log = (await kv.get<NeteroLog>(K.neteroLog(world.id, user.id))) ?? emptyLog();
      return { status: 200, body: { progress: log } };
    }

    /* ---------- the back of the cards: what a post mortem left (account only) ---------- */
    if (a === 'findings' && !c) {
      const { world, user } = await worldUser(kv, req);
      const key = K.findings(world.id, user.id);
      if (!b && M === 'GET') return { status: 200, body: { findings: Object.values(await kv.hgetall<Finding>(key)) } };
      if (!b && M === 'POST') {
        await limit(kv, 'findings', req.ip, 120, 3600);
        const f = cleanFinding(req.body?.finding);
        if (!f) fail(400, 'invalid', 'Idea no válida.');
        const all = await kv.hgetall<Finding>(key), id = findingId(f!), had = all[id] ?? null;
        if (!had && (Object.keys(all).length >= FINDINGS.total || Object.values(all).filter((x) => x.card === f!.card).length >= FINDINGS.perCard)) fail(409, 'full', 'El reverso de esta carta está lleno: borra alguna idea para guardar otra.');
        const finding = addFinding(had, f!, new Date().toISOString().slice(0, 10));
        await kv.hset(key, id, finding);
        return { status: 200, body: { finding } };
      }
      if (b && M === 'DELETE') { await kv.hdel(key, b); return { status: 200, body: { ok: true } }; }
    }

    /* ---------- the Campaign (account only) ---------- */
    if (a === 'campaign' && !b && (M === 'GET' || M === 'POST')) {
      const { world, user } = await worldUser(kv, req);
      const view = async (): Promise<CampaignView> => {
        const campaign = await kv.get<CampaignState>(K.campaign(world.id, user.id));
        const streak = normStreak(await kv.get<Streak>(K.streak(user.id)));
        const cards = (await kv.get<Record<string, RivalCard>>(K.rivals(user.id))) ?? {};
        return { campaign, streak, rivals: Object.values(cards).sort((x, y) => y.date.localeCompare(x.date)) };
      };
      if (M === 'GET') return { status: 200, body: await view() };
      await limit(kv, 'campaign', req.ip, 60, 3600);
      const f = cleanFinish(req.body?.finish);
      if (!f) fail(400, 'invalid', 'Campaña no válida.');
      const today = new Date().toISOString().slice(0, 10);
      if (Math.abs(daysBetween(today, f!.day)) > 1) fail(400, 'invalid', 'La fecha del dispositivo no es válida.');
      const prev = await kv.get<CampaignState>(K.campaign(world.id, user.id));
      // one a day: a day already played (or a day before the last one) is refused
      if (prev && daysBetween(prev.lastDay, f!.day) <= 0) fail(409, 'campaign_done', 'La Campaña de ese día ya está jugada.');
      const c = applyCampaign(prev, f!);
      await kv.set(K.campaign(world.id, user.id), c.state);
      let streakCounted = false, truceEarned = false, rewardEarned: CampaignOutcome['rewardEarned'] = null;
      if (c.counted) {
        const r = bumpCampaignStreak(await kv.get<Streak>(K.streak(user.id)), f!.day);
        ({ counted: streakCounted, truceEarned, rewardEarned } = r);
        await kv.set(K.streak(user.id), r.streak);
      }
      const cards = (await kv.get<Record<string, RivalCard>>(K.rivals(user.id))) ?? {};
      const rv = addRival(cards, f!.rival, c.before, f!.result, new Date().toISOString());
      if (rv.cards !== cards) await kv.set(K.rivals(user.id), rv.cards);
      const outcome: CampaignOutcome = { before: c.before, after: c.after, counted: c.counted, streakCounted, truceEarned, rewardEarned, rivalNew: rv.isNew };
      return { status: 200, body: { ...(await view()), outcome } };
    }

    /* ---------- student or admin ---------- */
    if (a === 'session' && M === 'GET') {
      const s = await auth(kv, req);
      return { status: 200, body: s.role === 'world' ? { role: 'world', world: toPublic(s.world) } : { role: 'admin' } };
    }

    /* «Variantes no consideradas» of the open repertoire: the door chosen by hand, ignored replies, the count */
    if (a === 'coverage' && !b && M === 'POST') {
      const s = await auth(kv, req);
      if (s.role !== 'world') fail(400, 'invalid', 'Entra a un repertorio.');
      const wa = s as WorldAuth;
      const w = await loadWorld(kv, wa.world.id);
      if (!canManage(wa)) fail(403, 'viewer_only', VIEWER_ONLY);
      await limit(kv, 'coverage', req.ip, 300, 600);
      const p = req.body ?? {};
      const cov = { ...(w.cov ?? {}) };
      if (p.door !== undefined) {
        const color = p.door?.color === 'w' || p.door?.color === 'b' ? p.door.color as 'w' | 'b' : fail(400, 'invalid', 'Falta el color.');
        const key = p.door?.key;
        const doors = { ...(cov.doors ?? {}) };
        if (key === null) delete doors[color as 'w' | 'b'];
        else if (typeof key === 'string' && key.length <= 100 && POS_KEY.test(key)) doors[color as 'w' | 'b'] = key;
        else fail(400, 'invalid', 'Posición no válida.');
        cov.doors = doors;
      }
      if (p.ignore !== undefined || p.restore !== undefined) {
        const id = String(p.ignore ?? p.restore);
        if (id.length > 110 || !GAP_ID.test(id)) fail(400, 'invalid', 'Jugada no válida.');
        const set = new Set(cov.ignored ?? []);
        if (p.ignore !== undefined) {
          if (!set.has(id) && set.size >= COVERAGE.ignoredMax) fail(400, 'too_many', `Como máximo ${COVERAGE.ignoredMax} jugadas ignoradas.`);
          set.add(id);
        } else set.delete(id);
        cov.ignored = [...set];
      }
      w.cov = cov;
      // ignoring or restoring changes the count of brechas in «Mis repertorios»
      if (p.ignore !== undefined || p.restore !== undefined) await recount(kv, w);
      await kv.set(K.world(w.id), w);
      return { status: 200, body: { coverage: coverageOf(w, true) } };
    }

    /* «Depuración del repertorio»: its last result, and a new one, for everyone with access (only when something changed) */
    if (a === 'depuration' && !b && (M === 'GET' || M === 'POST')) {
      const s = await auth(kv, req);
      if (s.role !== 'world') fail(400, 'invalid', 'Entra a un repertorio.');
      const wa = s as WorldAuth;
      const w = await loadWorld(kv, wa.world.id);
      if (M === 'GET') return { status: 200, body: { depuration: (await kv.get(K.dep(w.id))) ?? null } };
      await limit(kv, 'depuration', req.ip, 60, 600);
      const d = req.body?.depuration;
      if (!d || typeof d !== 'object') fail(400, 'invalid', 'Depuración vacía.');
      const ver = d.ver;
      if (typeof ver !== 'number' || !Number.isInteger(ver) || ver < 0 || ver > (w.ver ?? 0)) fail(400, 'invalid', 'Versión no válida.');
      if (!Array.isArray(d.lines) || d.lines.length > 20000 || d.lines.some((x: unknown) => typeof x !== 'string' || x.length > 24)) fail(400, 'invalid', 'Líneas no válidas.');
      if (!Array.isArray(d.doors) || d.doors.length > 2) fail(400, 'invalid', 'Puertas no válidas.');
      const cov = d.coverage;
      if (cov !== null && (typeof cov !== 'object' || !Array.isArray(cov.gaps) || cov.gaps.length > DEP_GAPS)) fail(400, 'invalid', 'Variantes no válidas.');
      if (cov && cov.gaps.some((g: any) => !g || typeof g.id !== 'string' || !GAP_ID.test(g.id) || !['brecha', 'grieta', 'transpone', 'elsewhere'].includes(g.level))) fail(400, 'invalid', 'Variantes no válidas.');
      // per line: chance and score, only for lines of this depuration
      let stats: Record<string, { p: number | null; e: number | null }> | undefined;
      if (d.stats !== undefined && d.stats !== null) {
        if (typeof d.stats !== 'object' || Array.isArray(d.stats)) fail(400, 'invalid', 'Datos de líneas no válidos.');
        const fps = new Set<string>(d.lines);
        stats = {};
        for (const [fp, v] of Object.entries(d.stats as Record<string, any>)) {
          if (!fps.has(fp) || !v || typeof v !== 'object') fail(400, 'invalid', 'Datos de líneas no válidos.');
          const p = v.p === null ? null : Number(v.p), e = v.e === null ? null : Number(v.e);
          if ((p !== null && !(p >= 0 && p <= 1)) || (e !== null && !(Number.isInteger(e) && Math.abs(e) <= STAT_MAX_CP))) fail(400, 'invalid', 'Datos de líneas no válidos.');
          const t = v.t === undefined ? undefined : String(v.t);
          const g = v.g === undefined || v.g === null ? v.g : Number(v.g);
          if ((t !== undefined && !THEORY_MARK.test(t)) || (g !== undefined && g !== null && !(Number.isInteger(g) && g >= 0 && g <= 1e9))) fail(400, 'invalid', 'Datos de líneas no válidos.');
          stats[fp] = { p, e, ...(t !== undefined ? { t } : {}), ...(g !== undefined ? { g } : {}) };
        }
      }
      const rules = Number.isInteger(d.rules) && d.rules >= 1 && d.rules <= DEP_RULES ? d.rules : 1;
      const doc = {
        v: 1, rules, ver, at: new Date().toISOString(),
        by: wa.session.adm ? MASTER.name : (await kv.get<UserDoc>(K.user(wa.account!)))?.name ?? wa.account,
        lines: d.lines, doors: d.doors,
        doorKeys: { ...(typeof d.doorKeys === 'object' && d.doorKeys ? { w: typeof d.doorKeys.w === 'string' ? d.doorKeys.w.slice(0, 100) : undefined, b: typeof d.doorKeys.b === 'string' ? d.doorKeys.b.slice(0, 100) : undefined } : {}) },
        coverage: cov ? { gaps: cov.gaps, analysed: Number(cov.analysed) || 0, withoutData: Number(cov.withoutData) || 0, truncated: !!cov.truncated } : null,
        ...(stats ? { stats } : {}),
      };
      if (JSON.stringify(doc).length > DEP_BYTES) fail(400, 'too_big', 'La depuración es demasiado grande.');
      // only when something changed since the last one (or it was left incomplete)
      const prev = await kv.get<Depuration>(K.dep(w.id));
      if (prev && depurationComplete(prev) && (prev.doorKeys?.w ?? '') === (doc.doorKeys.w ?? '') && (prev.doorKeys?.b ?? '') === (doc.doorKeys.b ?? '')
        && prev.lines.length === doc.lines.length && (() => { const set = new Set(prev.lines); return (doc.lines as string[]).every((f) => set.has(f)); })()) {
        fail(409, 'up_to_date', 'Ya está depurado: no hay cambios desde la última depuración.');
      }
      await kv.set(K.dep(w.id), doc);
      await kv.hincrby(K.use(doc.at.slice(0, 7)), 'depurations', 1);
      await kv.hincrby(K.use(doc.at.slice(0, 7)), 'bytes', JSON.stringify(doc).length);
      await recount(kv, w);
      await kv.set(K.world(w.id), w);
      return { status: 200, body: { depuration: doc } };
    }

    /* «Orden indistinto» of the open repertoire: accept or not, switch one off or on (owner, collaborators, master);
       Stockfish's checks come from a depuración, so anyone with access sends them */
    if (a === 'order' && !b && M === 'POST') {
      const s = await auth(kv, req);
      if (s.role !== 'world') fail(400, 'invalid', 'Entra a un repertorio.');
      const wa = s as WorldAuth;
      const w = await loadWorld(kv, wa.world.id);
      const p = req.body ?? {};
      if (!canManage(wa) && (p.on !== undefined || p.off !== undefined || p.restore !== undefined)) fail(403, 'viewer_only', VIEWER_ONLY);
      await limit(kv, 'order', req.ip, 300, 600);
      const o = orderOf(w);
      if (p.on !== undefined) o.on = p.on === true;
      for (const field of ['off', 'restore'] as const) {
        if (p[field] === undefined) continue;
        const id = String(p[field]);
        if (id.length > 120 || !ORDER_ID.test(id)) fail(400, 'invalid', 'Jugada no válida.');
        const set = new Set(o.off);
        if (field === 'off') {
          if (!set.has(id) && set.size >= ORDER.maxOff) fail(400, 'too_many', `Como máximo ${ORDER.maxOff}.`);
          set.add(id);
        } else set.delete(id);
        o.off = [...set];
      }
      if (p.checked !== undefined) {
        if (!Array.isArray(p.checked) || p.checked.length > 100) fail(400, 'invalid', 'Comprobaciones no válidas.');
        for (const c of p.checked as any[]) {
          const id = String(c?.id ?? '');
          if (id.length > 120 || !ORDER_ID.test(id)) fail(400, 'invalid', 'Jugada no válida.');
          const diff = Number(c?.diff), depth = Number(c?.depth);
          if (typeof c?.ok !== 'boolean' || !isFinite(diff) || !isFinite(depth)) fail(400, 'invalid', 'Comprobación no válida.');
          // the rival's replies (how often they answer as the line does, in both orders), from the explorer
          const share = (x: unknown) => (x === null ? null : typeof x === 'number' && x >= 0 && x <= 1 ? Math.round(x * 1000) / 1000 : undefined);
          let reply: OrderCheck['reply'];
          if (c.reply !== undefined) {
            const ra = share(c.reply?.a), rb = share(c.reply?.b);
            if (ra === undefined || rb === undefined || typeof c.reply?.same !== 'boolean') fail(400, 'invalid', 'Comprobación no válida.');
            reply = { a: ra!, b: rb!, same: c.reply.same };
          }
          delete o.checked[id];
          o.checked[id] = { ok: c.ok, diff: Math.round(Math.min(10000, Math.abs(diff))), depth: Math.round(Math.min(99, Math.max(0, depth))), ...(reply ? { reply } : {}) };
        }
        // the oldest checks go first when there are too many
        const ids = Object.keys(o.checked);
        for (const id of ids.slice(0, Math.max(0, ids.length - ORDER.maxChecked))) delete o.checked[id];
      }
      w.order = o;
      await kv.set(K.world(w.id), w);
      return { status: 200, body: { order: orderOf(w) } };
    }

    if (a === 'content' && M === 'GET') {
      const s = await auth(kv, req);
      if (s.role !== 'world') fail(400, 'invalid', 'Entra a un repertorio.');
      const wa = s as WorldAuth;
      const w = wa.world;
      if (wa.member) {
        const u = wa.account ? await userOf(kv, req, false) : null;
        const name = u ? u.name : headerName(req.player) ?? wa.session.n ?? null;
        if (name) await touchMember(kv, w.id, wa.member, u ? 'account' : 'guest', name);
      }
      const docs = await kv.mget<{ lines: Line[] }>(w.reps.map((r) => K.rep(r.id)));
      const reps = w.reps.map((r, i) => ({ ...r, lines: docs[i]?.lines ?? [] }));
      // its owner and its collaborators edit it here; the master does it from the Sala
      const own: OwnEdit | undefined = wa.access === 'owner' || wa.access === 'collab'
        ? { creator: wa.access === 'owner', ver: w.ver ?? 0, color: w.color ?? w.reps[0]?.color ?? 'w', limit: lineLimit(w), copyable: !!w.copyable, ...(w.tournament ? { tournament: true } : {}) }
        : undefined;
      let share: ShareInfo | undefined;
      if (wa.access === 'collab' || wa.access === 'viewer') {
        const ownerName = w.owner ? (await kv.get<UserDoc>(K.user(w.owner)))?.name ?? w.owner : 'tu entrenador';
        share = { ownerName, copyable: !!w.copyable, role: wa.access };
      }
      // «Variantes no consideradas» and «Orden indistinto»: everyone sees them; whoever edits it changes them
      const coverage = coverageOf(w, canManage(wa));
      return { status: 200, body: { world: toPublic(w), reps, ...(own ? { own } : {}), ...(share ? { share } : {}), coverage, order: orderOf(w) } };
    }

    if (a === 'games' && !b && M === 'POST') {
      const s = await auth(kv, req);
      if (s.role !== 'world') fail(400, 'invalid', 'Entra a un repertorio.');
      const w = (s as { world: WorldDoc }).world;
      await limit(kv, 'save', req.ip, 120, 3600);
      const user = await userOf(kv, req, false);
      const name = user ? user.name : str(req.body?.player, 40, 'tu nombre');
      const g: GameRecord = {
        ...validGame(req.body?.game),
        id: newId(), worldId: w.id, worldName: w.name, playerName: name, playerKey: user ? accountKey(user.id) : guestKey(name), date: new Date().toISOString(),
      };
      await kv.set(K.game(g.id), g);
      await kv.zadd(K.worldGames(w.id), Date.now(), g.id);
      if (user) await kv.sadd(K.userGames(user.id), g.id);
      await bumpStats(kv, w.id, g, 1);
      return { status: 200, body: { game: summary(g) } };
    }

    if (a === 'games' && !b && M === 'GET') {
      const s = await auth(kv, req);
      if (s.role === 'world') {
        const user = await userOf(kv, req, false);
        const key = user ? accountKey(user.id) : guestKey(str(req.query.get('player'), 40, 'tu nombre'));
        return { status: 200, body: { games: await listGames(kv, s.world.id, key) } };
      }
      const world = str(req.query.get('world'), 40, 'repertorio');
      const player = req.query.get('player');
      return { status: 200, body: { games: await listGames(kv, world, player ? playerKey(player) : undefined) } };
    }

    if (a === 'games' && b && !c && (M === 'GET' || M === 'DELETE')) {
      const s = await auth(kv, req);
      const g = await kv.get<GameRecord>(K.game(b));
      if (!g) fail(404, 'game_not_found', 'Esa partida ya no existe.');
      if (s.role === 'world') {
        if (g!.worldId !== s.world.id) fail(404, 'game_not_found', 'Esa partida ya no existe.');
        if (M === 'DELETE') {
          const user = await userOf(kv, req, false);
          const mine = user ? accountKey(user.id) : guestKey(req.query.get('player') ?? '');
          if (g!.playerKey !== mine) fail(403, 'not_yours', 'Solo puedes borrar tus partidas.');
        }
      }
      if (M === 'GET') return { status: 200, body: { game: g } };
      await deleteGame(kv, g!);
      return { status: 200, body: { ok: true } };
    }

    // the review of one of the player's own games stays with it, so that it opens annotated on any device
    if (a === 'games' && b && c === 'review' && M === 'PUT') {
      const { world, user } = await worldUser(kv, req);
      await limit(kv, 'review', req.ip, 120, 3600);
      const g = await kv.get<GameRecord>(K.game(b));
      if (!g || g.worldId !== world.id) fail(404, 'game_not_found', 'Esa partida ya no existe.');
      if (g!.playerKey !== accountKey(user.id)) fail(403, 'not_yours', 'Solo puedes guardar el análisis de tus partidas.');
      const review = cleanReview(req.body?.review, g!.sans.length);
      if (!review) fail(400, 'invalid', 'Análisis no válido.');
      await kv.set(K.game(b), { ...g!, review: review! });
      return { status: 200, body: { ok: true } };
    }

    /* ---------- a repertoire shared with the account: leave it ---------- */
    if (a === 'shared' && b && !c && M === 'DELETE') {
      const u = await userOf(kv, req, true);
      const w = await loadWorld(kv, b);
      const ak = accountKey(u.id);
      const m = await memberOf(kv, w.id, ak);
      if (!m || w.owner === u.id) fail(404, 'member_not_found', 'No estás en ese repertorio.');
      await kv.hdel(K.members(w.id), ak);
      await kv.srem(K.shared(u.id), w.id);
      await logEvents(kv, w.id, u, ['Salió del repertorio']);
      return { status: 200, body: { ok: true } };
    }

    /* ---------- the account's own repertoires ---------- */
    if (a === 'mine') {
      const u = await userOf(kv, req, true);
      /** A new repertoire of the account's own (members may copy it unless the owner says otherwise). */
      const createOwn = async (name: string, color: 'w' | 'b', count: number, tournament = false): Promise<WorldDoc> => {
        const w: WorldDoc = {
          id: newId(), name, subtitle: '', emblem: OWN_EMBLEMS[count % OWN_EMBLEMS.length], hue: OWN_HUES[count % OWN_HUES.length],
          pw: '', pwv: 1, active: true, listed: false, accountOnly: true, createdAt: new Date().toISOString(), reps: [],
          owner: u.id, color, ver: 0, copyable: true, ...(tournament ? { tournament: true } : {}),
        };
        await kv.set(K.world(w.id), w);
        const ids = (await kv.get<string[]>(K.worlds)) ?? [];
        await kv.set(K.worlds, [...ids, w.id]);
        await kv.sadd(K.owned(u.id), w.id);
        return w;
      };
      const roomFor = async () => {
        const mine = await ownedWorlds(kv, u.id);
        if (mine.length >= repLimitOf(u)) fail(400, 'too_many_repertoires', `Ya tienes ${mine.length} ${mine.length === 1 ? 'repertorio' : 'repertorios'}: es el máximo.`);
        return mine.length;
      };
      if (!b && M === 'GET') {
        const worlds = (await ownedWorlds(kv, u.id)).map(ownView);
        // once per account: the repertoires it already entered with a key go to «Compartidos conmigo»
        if (!u.sharedIndexed) {
          const ak = accountKey(u.id);
          for (const w of await allWorlds(kv)) {
            if (w.owner === u.id || w.deletedAt) continue;
            const m = await memberOf(kv, w.id, ak);
            if (m && !m.blocked) await kv.sadd(K.shared(u.id), w.id);
          }
          await kv.set(K.user(u.id), { ...u, sharedIndexed: true });
        }
        const ids = await kv.smembers(K.shared(u.id));
        const docs = await kv.mget<WorldDoc>(ids.map(K.world));
        const ak = accountKey(u.id);
        const live = (docs.filter((w) => !!w && w.active && !w.deletedAt && w.owner !== u.id) as WorldDoc[]);
        const ms = await Promise.all(live.map((w) => memberOf(kv, w.id, ak)));
        const owners = [...new Set(live.map((w) => w.owner).filter(Boolean))] as string[];
        const ownerDocs = await kv.mget<UserDoc>(owners.map(K.user));
        const ownerName = (id?: string) => (id ? ownerDocs[owners.indexOf(id)]?.name ?? id : 'tu entrenador');
        const shared: SharedWorld[] = live
          .map((w, i) => ({ w, m: ms[i] }))
          .filter((x) => x.m && !x.m.blocked)
          .map(({ w, m }) => ({ ...toPublic(w), color: w.color ?? w.reps[0]?.color ?? 'w', ownerName: ownerName(w.owner), isNew: m!.entered === false, copyable: !!w.copyable, role: roleOf(w, m) }))
          .sort((x, y) => Number(y.isNew) - Number(x.isNew) || x.name.localeCompare(y.name));
        const until = await keysUntil(kv);
        return { status: 200, body: { worlds, shared, limit: repLimitOf(u), keysUntil: until > new Date().toISOString() ? until : null } };
      }
      if (!b && M === 'POST') {
        await limit(kv, 'mine-new', req.ip, 30, 3600);
        const n = await roomFor();
        const name = str(req.body?.name, OWN.name, 'el nombre');
        const color = req.body?.color === 'w' || req.body?.color === 'b' ? req.body.color as 'w' | 'b' : fail(400, 'invalid', 'Elige con qué color juegas.');
        const w = await createOwn(name, color as 'w' | 'b', n, req.body?.tournament === true);
        await logEvents(kv, w.id, u, [`Creó ${w.tournament ? 'la preparación de torneo' : 'el repertorio'} «${w.name}» (${colorWord(w.color!)})`]);
        return { status: 200, body: { world: ownView(w) } };
      }
      if (b === 'positions' && !c && M === 'GET') {
        // the lines of the account's other repertoires (own and shared with it) of one colour, so the analysis of
        // «Variantes no consideradas» can tell a reply that another repertoire already covers
        await limit(kv, 'positions', 'u:' + u.id, 120, 600);
        const color = req.query.get('color') === 'b' ? 'b' : req.query.get('color') === 'w' ? 'w' : fail(400, 'invalid', 'Falta el color.');
        const except = req.query.get('except') ?? '';
        const ak = accountKey(u.id);
        const sharedIds = await kv.smembers(K.shared(u.id));
        const sharedDocs = (await kv.mget<WorldDoc>(sharedIds.map(K.world))).filter((w): w is WorldDoc => !!w && w.active && !w.deletedAt && w.owner !== u.id);
        const sharedOk = (await Promise.all(sharedDocs.map((w) => memberOf(kv, w.id, ak)))).map((m) => !!m && !m.blocked);
        const worlds = [...(await ownedWorlds(kv, u.id)), ...sharedDocs.filter((_, i) => sharedOk[i])].filter((w) => w.id !== except);
        const out: { id: string; name: string; lines: { fen?: string; uci: string }[] }[] = [];
        let room = ELSEWHERE_LINES;
        for (const w of worlds) {
          const reps = w.reps.filter((r) => r.color === color && r.lineCount > 0);
          if (!reps.length || room <= 0) continue;
          const docs = await kv.mget<{ lines: Line[] }>(reps.map((r) => K.rep(r.id)));
          const lines = docs.flatMap((d) => d?.lines ?? []).slice(0, room).map((l) => (l.fen ? { fen: l.fen, uci: l.uci } : { uci: l.uci }));
          room -= lines.length;
          if (lines.length) out.push({ id: w.id, name: w.name, lines });
        }
        return { status: 200, body: { repertoires: out } };
      }
      if (b === 'copy' && !c && M === 'POST') {
        // a copy of a repertoire shared with the account (if its owner allows it), or of one of its own
        await limit(kv, 'mine-new', req.ip, 30, 3600);
        const src = await loadWorld(kv, str(req.body?.from, 40, 'el repertorio'));
        if (!src.active || src.deletedAt) fail(404, 'world_not_found', 'Ese repertorio ya no existe.');
        if (src.owner !== u.id) {
          const m = await memberOf(kv, src.id, accountKey(u.id));
          if (!m || m.blocked) fail(403, 'not_member', 'Este repertorio no está compartido contigo.');
          if (!src.copyable && roleOf(src, m) !== 'collab') fail(403, 'not_copyable', 'El dueño de este repertorio no permite copiarlo.');
        }
        const n = await roomFor();
        const pick = req.body?.pick;
        if (!pick || typeof pick !== 'object') fail(400, 'invalid', 'Elige qué líneas copiar.');
        const docs = await kv.mget<{ lines: Line[] }>(src.reps.map((r) => K.rep(r.id)));
        const chapters = src.reps.map((r, i) => {
          const want = Array.isArray(pick[r.id]) ? new Set((pick[r.id] as unknown[]).map(String)) : null;
          return { name: r.name, color: r.color, lines: want ? (docs[i]?.lines ?? []).filter((l) => want.has(l.id)) : [] };
        }).filter((ch) => ch.lines.length);
        const total = chapters.reduce((t, ch) => t + ch.lines.length, 0);
        if (!total) fail(400, 'invalid', 'Elige al menos una línea.');
        if (total > OWN.lines) fail(400, 'too_many_lines', `Un repertorio tiene como máximo ${OWN.lines} líneas: elige menos.`);
        const name = str(req.body?.name, OWN.name, 'el nombre');
        const w = await createOwn(name, chapters[0].color, n, !!src.tournament);
        w.reps = [];
        for (const ch of chapters) {
          const id = newId();
          await kv.set(K.rep(id), { lines: ch.lines });
          w.reps.push({ id, name: ch.name, color: ch.color, lineCount: ch.lines.length });
        }
        w.ver = 1;
        await kv.set(K.world(w.id), w);
        await logEvents(kv, w.id, u, [`Copió «${src.name}» (${lines_(total)})`]);
        if (src.owner !== u.id) await logEvents(kv, src.id, u, [`Hizo una copia (${lines_(total)})`]);
        return { status: 200, body: { world: ownView(w) } };
      }
      if (b && !c && M === 'PATCH') {
        const w = await ownWorld(kv, u, b);
        const before = { name: w.name, copyable: !!w.copyable };
        if (req.body?.name !== undefined) w.name = str(req.body.name, OWN.name, 'el nombre');
        if (typeof req.body?.copyable === 'boolean') w.copyable = req.body.copyable;
        await kv.set(K.world(w.id), w);
        await logEvents(kv, w.id, u, [
          ...(w.name !== before.name ? [`Renombró el repertorio: «${before.name}» → «${w.name}»`] : []),
          ...(!!w.copyable !== before.copyable ? [w.copyable ? 'Permitió copiarlo' : 'Dejó de permitir copiarlo'] : []),
        ]);
        return { status: 200, body: { world: ownView(w) } };
      }
      if (b && c === 'members' && !d && (M === 'GET' || M === 'POST')) {
        const w = await ownWorld(kv, u, b);
        if (M === 'POST') {
          const out = await invite(kv, w, req.body?.users, { id: u.id, name: u.name });
          return { status: 200, body: { ...out, ...(await memberList(kv, w)) } };
        }
        return { status: 200, body: await memberList(kv, w) };
      }
      if (b && c === 'members' && d && M === 'DELETE') {
        const w = await ownWorld(kv, u, b);
        await removeMember(kv, w, d, u);
        return { status: 200, body: await memberList(kv, w) };
      }
      if (b && !c && M === 'DELETE') {
        // kept for the master to restore for a while; gone from the owner's list at once
        const w = await ownWorld(kv, u, b);
        w.deletedAt = new Date().toISOString();
        await kv.set(K.world(w.id), w);
        await kv.srem(K.owned(u.id), w.id);
        await logEvents(kv, w.id, u, ['Borró el repertorio']);
        return { status: 200, body: { ok: true } };
      }
      if (b && !c && M === 'PUT') {
        // every chapter as it should be, in order: chapters added ('new…'), renamed, recoloured, moved or
        // deleted, and lines added, edited, moved between chapters or deleted, all at once
        await limit(kv, 'mine-save', req.ip, 600, 3600);
        const w = await editWorld(kv, u, b);
        if (typeof req.body?.ver !== 'number') fail(400, 'invalid', 'Falta la versión del repertorio.');
        if (req.body.ver !== (w.ver ?? 0)) fail(409, 'stale', 'El repertorio cambió en otro dispositivo; se ha actualizado.');
        const raw = req.body?.reps;
        if (!Array.isArray(raw)) fail(400, 'invalid', 'Capítulos no válidos.');
        const seen = new Set<string>();
        const next: Chapter[] = (raw as any[]).map((r) => {
          const id = str(r?.id, 40, 'el capítulo');
          const existing = w.reps.some((x) => x.id === id);
          if (!existing && !id.startsWith('new')) fail(409, 'stale', 'El repertorio cambió en otro dispositivo; se ha actualizado.');
          if (existing && seen.has(id)) fail(400, 'invalid', 'Capítulo repetido.');
          seen.add(id);
          const color = r?.color === 'w' || r?.color === 'b' ? r.color as 'w' | 'b' : fail(400, 'invalid', 'Color de capítulo no válido.');
          return { id: existing ? id : newId(), name: str(r?.name, 80, 'el nombre del capítulo'), color: color as 'w' | 'b', lines: cleanLines(r?.lines) };
        });
        await saveChapters(kv, w, next, u);
        return { status: 200, body: { ver: w.ver, reps: w.reps } };
      }
      if (b && c === 'reps' && d && !parts[4] && M === 'PUT') {
        // the whole chapter as it should be: lines added, renamed, trimmed or deleted
        await limit(kv, 'mine-save', req.ip, 600, 3600);
        const w = await editWorld(kv, u, b);
        if (typeof req.body?.ver !== 'number') fail(400, 'invalid', 'Falta la versión del repertorio.');
        if (req.body.ver !== (w.ver ?? 0)) fail(409, 'stale', 'El repertorio cambió en otro dispositivo; se ha actualizado.');
        const lines = cleanLines(req.body?.lines);
        const docs = await kv.mget<{ lines: Line[] }>(w.reps.map((r) => K.rep(r.id)));
        const next: Chapter[] = w.reps.map((r, i) => ({ id: r.id, name: r.name, color: r.color, lines: docs[i]?.lines ?? [] }));
        let id = d;
        if (d === 'new') {
          if (w.reps.length) fail(409, 'stale', 'El repertorio cambió en otro dispositivo; se ha actualizado.');
          if (!lines.length) fail(400, 'invalid', 'El capítulo no tiene líneas.');
          id = newId();
          next.push({ id, name: str(req.body?.name ?? 'Principal', 80, 'el nombre del capítulo'), color: w.color ?? 'w', lines });
        } else {
          const ch = next.find((r) => r.id === d);
          if (!ch) fail(404, 'rep_not_found', 'Ese capítulo ya no existe.');
          ch!.lines = lines;
        }
        await saveChapters(kv, w, next, u);
        return { status: 200, body: { rep: w.reps.find((r) => r.id === id), ver: w.ver } };
      }
      fail(404, 'not_found', 'Ruta desconocida.');
    }

    /* ---------- admin ---------- */
    if (a === 'admin') {
      await requireAdmin(kv, req);

      if (b === 'overview' && M === 'GET') {
        let docs = await allWorlds(kv);
        // deleted repertoires are kept for a while, then purged here
        const cutoff = new Date(Date.now() - OWN.keepDeletedDays * 864e5).toISOString();
        for (const w of docs.filter((x) => x.deletedAt && x.deletedAt < cutoff)) await purgeWorld(kv, w);
        docs = docs.filter((x) => !(x.deletedAt && x.deletedAt < cutoff));
        const ownerIds = [...new Set(docs.map((w) => w.owner).filter(Boolean))] as string[];
        const owners = new Map(ownerIds.map((id, i) => [id, i]));
        const ownerDocs = await kv.mget<UserDoc>(ownerIds.map(K.user));
        const invites = await Promise.all(docs.map(async (w) => {
          const ids = await kv.smembers(K.worldInvites(w.id));
          const invs = await Promise.all(ids.map((id) => kv.hget<Invite>(K.invites(id), w.id)));
          return ids.map((id, i) => (invs[i] ? { id, at: invs[i]!.at, by: invs[i]!.name } : null)).filter(Boolean) as AdminWorld['invites'];
        }));
        const stats = await kv.mget<WorldStats>(docs.map((w) => K.stats(w.id)));
        const counts = await Promise.all(docs.map((w) => kv.zcard(K.worldGames(w.id))));
        const members = await Promise.all(docs.map((w) => kv.hgetall<Member>(K.members(w.id))));
        const worlds: AdminWorld[] = docs.map((w, i) => ({
          ...toPublic(w),
          password: decrypt(w.pw, keys!.enc) ?? '',
          owner: w.owner ?? null,
          ownerName: w.owner ? ownerDocs[owners.get(w.owner)!]?.name ?? w.owner : null,
          keyless: !w.pw,
          deletedAt: w.deletedAt ?? null,
          copyable: !!w.copyable,
          invites: invites[i],
          active: w.active,
          listed: listed(w),
          accountOnly: !!w.accountOnly,
          createdAt: w.createdAt,
          reps: w.reps,
          gameCount: counts[i],
          players: Object.entries(stats[i]?.players ?? {}).map(([key, p]) => ({ ...p, key })).sort((x, y) => y.last.localeCompare(x.last)),
          members: Object.values(members[i]).sort((x, y) => y.last.localeCompare(x.last)),
          memberRole: defaultRole(w),
        }));
        const until = await keysUntil(kv);
        return { status: 200, body: { worlds, keysUntil: until, keysActive: until > new Date().toISOString() } };
      }

      if (b === 'enter' && M === 'POST') {
        const w = await loadWorld(kv, str(req.body?.world, 40, 'repertorio'));
        const token = signToken({ k: 'w', w: w.id, v: w.pwv, iat: Date.now(), adm: 1 }, keys!.sign);
        return { status: 200, body: { token, world: toPublic(w) } };
      }

      if (b === 'worlds' && !c && M === 'POST') {
        const name = str(req.body?.name, 60, 'el nombre');
        // new repertoires are shared by invitation: a key is optional (and only works while keys still do)
        const password = str(req.body?.password, 100, 'la clave', false);
        if (password && password.length < 4) fail(400, 'invalid', 'La clave debe tener al menos 4 caracteres.');
        const emblem = EMBLEMS.includes(req.body?.emblem) ? req.body.emblem : 'knight';
        const hue = typeof req.body?.hue === 'number' ? Math.round(req.body.hue) % 360 : 210;
        const w: WorldDoc = {
          id: newId(), name, subtitle: str(req.body?.subtitle, 120, 'la descripción', false), emblem, hue,
          pw: password ? encrypt(password, keys!.enc) : '', pwv: 1, active: true, createdAt: new Date().toISOString(), reps: [],
          listed: req.body?.listed === true, accountOnly: req.body?.accountOnly === true, copyable: req.body?.copyable === true,
        };
        await kv.set(K.world(w.id), w);
        const ids = (await kv.get<string[]>(K.worlds)) ?? [];
        await kv.set(K.worlds, [...ids, w.id]);
        await logEvents(kv, w.id, MASTER, [`Creó el repertorio «${w.name}»`]);
        return { status: 200, body: { world: toPublic(w) } };
      }

      if (b === 'worlds' && c && !d && M === 'PATCH') {
        const w = await loadWorld(kv, c);
        const p = req.body ?? {};
        if (p.name !== undefined) w.name = str(p.name, 60, 'el nombre');
        if (p.subtitle !== undefined) w.subtitle = str(p.subtitle, 120, 'la descripción', false);
        if (p.emblem !== undefined && EMBLEMS.includes(p.emblem)) w.emblem = p.emblem;
        if (typeof p.hue === 'number') w.hue = Math.round(p.hue) % 360;
        if (typeof p.active === 'boolean') w.active = p.active;
        if (typeof p.listed === 'boolean') w.listed = p.listed;
        if (typeof p.accountOnly === 'boolean') w.accountOnly = p.accountOnly;
        if (typeof p.copyable === 'boolean' && p.copyable !== !!w.copyable) {
          w.copyable = p.copyable;
          await logEvents(kv, w.id, MASTER, [w.copyable ? 'Permitió copiarlo' : 'Dejó de permitir copiarlo']);
        }
        if (p.memberRole !== undefined) {
          if (p.memberRole !== 'collab' && p.memberRole !== 'viewer') fail(400, 'invalid', 'Papel no válido.');
          if (p.memberRole !== defaultRole(w)) {
            w.memberRole = p.memberRole;
            await logEvents(kv, w.id, MASTER, [p.memberRole === 'collab' ? 'Quien lo tiene ya puede cambiarlo (colaborador)' : 'Quien lo tiene solo lo entrena (visualizador)']);
          }
        }
        if (p.password !== undefined) {
          const pw = str(p.password, 100, 'la clave');
          if (pw.length < 4) fail(400, 'invalid', 'La clave debe tener al menos 4 caracteres.');
          w.pw = encrypt(pw, keys!.enc);
          w.pwv += 1;
        }
        await kv.set(K.world(w.id), w);
        return { status: 200, body: { world: toPublic(w) } };
      }

      if (b === 'worlds' && c && !d && M === 'DELETE') {
        await purgeWorld(kv, await loadWorld(kv, c));
        return { status: 200, body: { ok: true } };
      }

      /* who a repertoire belongs to: they can edit it, and enter without a key */
      if (b === 'worlds' && c && d === 'owner' && M === 'POST') {
        const w = await loadWorld(kv, c);
        const raw = req.body?.owner;
        let next: string | undefined;
        if (raw !== null && raw !== undefined && raw !== '') {
          next = str(raw, 40, 'la cuenta').replace(/^@/, '').toLowerCase();
          if (!LICHESS_ID.test(next)) fail(400, 'invalid', 'Ese nombre de Lichess no es válido.');
          const u = await kv.get<UserDoc>(K.user(next));
          if (!u) fail(404, 'user_not_found', 'Esa cuenta aún no ha entrado a Traynsko con Lichess.');
        }
        if (w.owner === next) return { status: 200, body: { ok: true } };
        if (w.owner) await kv.srem(K.owned(w.owner), w.id);
        if (next) {
          w.owner = next;
          w.color = w.color ?? w.reps[0]?.color ?? 'w';
          if (!w.deletedAt) await kv.sadd(K.owned(next), w.id);
        } else delete w.owner;
        await kv.set(K.world(w.id), w);
        const who = next ? (await kv.get<UserDoc>(K.user(next)))?.name ?? next : null;
        await logEvents(kv, w.id, MASTER, [who ? `Se lo asignó a ${who}` : 'Lo devolvió al maestro']);
        return { status: 200, body: { ok: true } };
      }

      if (b === 'worlds' && c && d === 'log' && M === 'GET') {
        await loadWorld(kv, c);
        const doc = await kv.get<{ events: LogEvent[] }>(K.log(c));
        return { status: 200, body: { events: doc?.events ?? [] } };
      }

      if (b === 'worlds' && c && d === 'restore' && M === 'POST') {
        const w = await loadWorld(kv, c);
        if (w.deletedAt) {
          delete w.deletedAt;
          await kv.set(K.world(w.id), w);
          if (w.owner) await kv.sadd(K.owned(w.owner), w.id);
          await logEvents(kv, w.id, MASTER, ['Lo restauró']);
        }
        return { status: 200, body: { ok: true } };
      }

      /* the master shares a repertoire: invited accounts are approved at once */
      if (b === 'worlds' && c && d === 'members' && !parts[4] && M === 'GET') {
        return { status: 200, body: await memberList(kv, await loadWorld(kv, c)) };
      }
      if (b === 'worlds' && c && d === 'members' && !parts[4] && M === 'POST') {
        const w = await loadWorld(kv, c);
        const out = await invite(kv, w, req.body?.users, { ...MASTER, master: true });
        return { status: 200, body: { ...out, ...(await memberList(kv, w)) } };
      }
      if (b === 'worlds' && c && d === 'members' && parts[4] && M === 'DELETE') {
        const w = await loadWorld(kv, c);
        await removeMember(kv, w, parts[4], MASTER);
        return { status: 200, body: await memberList(kv, w) };
      }

      if (b === 'config' && !c && (M === 'GET' || M === 'PATCH')) {
        if (M === 'PATCH') {
          const cfg = (await kv.get<Record<string, unknown>>(K.cfg)) ?? {};
          if (req.body?.keysUntil !== undefined) {
            const v = req.body.keysUntil;
            if (typeof v !== 'string' || isNaN(Date.parse(v))) fail(400, 'invalid', 'Fecha no válida.');
            cfg.keysUntil = new Date(v).toISOString();
          }
          // the master is the master key: a Lichess account saved for it before no longer counts
          delete cfg.masterAccount;
          await kv.set(K.cfg, cfg);
        }
        const until = await keysUntil(kv);
        return { status: 200, body: { keysUntil: until, keysActive: until > new Date().toISOString() } };
      }

      /* ---------- this month's use of what everyone shares ---------- */
      if (b === 'usage' && !c && M === 'GET') {
        const month = new Date().toISOString().slice(0, 7);
        const all = await kv.hgetall<number>(K.use(month));
        const top = Object.entries(all).filter(([f]) => f.startsWith('u:')).map(([f, n]) => ({ id: f.slice(2), n: Number(n) || 0 })).sort((x, y) => y.n - x.n).slice(0, 5);
        const users = await kv.mget<UserDoc>(top.map((t) => K.user(t.id)));
        return {
          status: 200,
          body: {
            month, lichess: Number(all.lichess) || 0, depurations: Number(all.depurations) || 0, perDay: SHARED.perDay,
            // what it cost: requests to Lichess, calls to the server and their time, and what the depurations keep
            requests: Number(all.requests) || 0, calls: Number(all.calls) || 0, ms: Number(all.ms) || 0, bytes: Number(all.bytes) || 0,
            top: top.map((t, i) => ({ ...t, name: users[i]?.name ?? t.id })),
          },
        };
      }

      /* ---------- accounts: approvals, limits, suspensions ---------- */
      if (b === 'accounts' && !c && M === 'GET') {
        const worlds = await allWorlds(kv);
        const ids = new Set(await kv.smembers(K.users));
        // accounts from before approvals are known by the repertoires they entered or own
        const members = await Promise.all(worlds.map((w) => kv.hgetall<Member>(K.members(w.id))));
        for (const m of members) for (const id of Object.keys(m)) if (id.startsWith(ACCOUNT_PREFIX)) ids.add(id.slice(ACCOUNT_PREFIX.length));
        for (const w of worlds) if (w.owner) ids.add(w.owner);
        const list = [...ids];
        const docs = await kv.mget<UserDoc>(list.map(K.user));
        const owned = new Map<string, number>();
        for (const w of worlds) if (w.owner && !w.deletedAt) owned.set(w.owner, (owned.get(w.owner) ?? 0) + 1);
        const accounts: AccountInfo[] = (docs.filter(Boolean) as UserDoc[]).map((u) => ({
          id: u.id, name: u.name, status: statusOf(u), createdAt: u.createdAt, lastSeen: u.lastSeen,
          ...(u.request ? { request: u.request } : {}),
          ...(u.invitedBy ? { invitedBy: u.invitedBy } : {}),
          owned: owned.get(u.id) ?? 0, limit: repLimitOf(u), customLimit: u.repLimit !== undefined,
        })).sort((x, y) => y.lastSeen.localeCompare(x.lastSeen));
        return { status: 200, body: { accounts } };
      }

      if (b === 'accounts' && c && !d && M === 'PATCH') {
        const id = c.toLowerCase();
        const u = await kv.get<UserDoc>(K.user(id));
        if (!u) fail(404, 'user_not_found', 'Esa cuenta ya no existe.');
        const p = req.body ?? {};
        const next: UserDoc = { ...u! };
        if (p.status !== undefined) {
          if (!['approved', 'rejected', 'suspended'].includes(p.status)) fail(400, 'invalid', 'Estado no válido.');
          next.status = p.status;
          await kv.srem(K.requests, id);
        }
        if (p.repLimit !== undefined) {
          if (p.repLimit === null) delete next.repLimit;
          else if (typeof p.repLimit === 'number' && Number.isInteger(p.repLimit) && p.repLimit >= 0 && p.repLimit <= OWN.maxRepertoires) next.repLimit = p.repLimit;
          else fail(400, 'invalid', `El límite va de 0 a ${OWN.maxRepertoires} repertorios.`);
        }
        await kv.set(K.user(id), next);
        return { status: 200, body: { status: statusOf(next), limit: repLimitOf(next) } };
      }

      /* what one person may do in one repertoire: Colaborador, Visualizador or Restringir (`blocked`: the older form) */
      if (b === 'worlds' && c && d === 'access' && M === 'POST') {
        const w = await loadWorld(kv, c);
        const id = str(req.body?.member, 80, 'la persona');
        const raw = req.body?.access ?? (req.body?.blocked === true ? 'restricted' : req.body?.blocked === false ? 'allowed' : undefined);
        if (!['collab', 'viewer', 'restricted', 'allowed'].includes(raw)) fail(400, 'invalid', 'Falta indicar el acceso.');
        const kind: Member['kind'] = id.startsWith(ACCOUNT_PREFIX) ? 'account' : 'guest';
        if (kind === 'account' && id.slice(ACCOUNT_PREFIX.length) === w.owner) fail(400, 'invalid', 'Es quien lo creó: para quitárselo, cambia de dueño.');
        const now = new Date().toISOString();
        const prev = await memberOf(kv, w.id, id);
        const st = (await kv.get<WorldStats>(K.stats(w.id)))?.players[id];
        const name = prev?.name ?? st?.name ?? str(req.body?.name, 40, 'el nombre', false) ?? id;
        // what it had (invitation, first entry…) is kept
        const m: Member = { ...(prev ?? {}), id, kind, name: name || id, first: prev?.first ?? st?.last ?? now, last: prev?.last ?? st?.last ?? now } as Member;
        const was = prev?.blocked ? 'restricted' : roleOf(w, prev);
        if (raw === 'restricted') { m.blocked = true; m.blockedAt = prev?.blocked ? prev.blockedAt ?? now : now; }
        else {
          delete m.blocked;
          delete m.blockedAt;
          if (raw === 'collab' || raw === 'viewer') m.role = raw;
        }
        await kv.hset(K.members(w.id), id, m);
        const now_ = m.blocked ? 'restricted' : roleOf(w, m);
        if (kind === 'account') {
          const uid = id.slice(ACCOUNT_PREFIX.length);
          if (m.blocked) await kv.srem(K.shared(uid), w.id); else await kv.sadd(K.shared(uid), w.id);
        }
        if (was !== now_) {
          await logEvents(kv, w.id, MASTER, [
            now_ === 'restricted' ? `Quitó a ${m.name}`
              : now_ === 'collab' ? `${was === 'restricted' ? 'Devolvió el acceso a' : 'Hizo colaborador a'} ${m.name}${was === 'restricted' ? ' (colaborador)' : ''}`
              : `${was === 'restricted' ? 'Devolvió el acceso a' : 'Dejó solo para entrenar a'} ${m.name}${was === 'restricted' ? ' (visualizador)' : ''}`,
          ]);
        }
        return { status: 200, body: { member: m } };
      }

      if (b === 'worlds' && c && d === 'order' && M === 'POST') {
        const ids = (await kv.get<string[]>(K.worlds)) ?? [];
        const i = ids.indexOf(c);
        const dir = req.body?.dir === 'up' ? -1 : 1;
        if (i >= 0 && i + dir >= 0 && i + dir < ids.length) { [ids[i], ids[i + dir]] = [ids[i + dir], ids[i]]; await kv.set(K.worlds, ids); }
        return { status: 200, body: { ok: true } };
      }

      if (b === 'worlds' && c && d === 'reps' && M === 'POST') {
        const w = await loadWorld(kv, c);
        if (w.reps.length >= 40) fail(400, 'invalid', 'Máximo 40 capítulos por repertorio.');
        const lines = validLines(req.body?.lines);
        const meta: RepMeta = { id: newId(), name: str(req.body?.name, 80, 'el nombre'), color: req.body?.color === 'b' ? 'b' : 'w', lineCount: lines.length };
        await kv.set(K.rep(meta.id), { lines });
        w.reps.push(meta);
        w.ver = (w.ver ?? 0) + 1;
        await kv.set(K.world(w.id), w);
        await logEvents(kv, w.id, MASTER, [`Subió el capítulo «${meta.name}» (${lines_(lines.length)})`]);
        return { status: 200, body: { rep: meta } };
      }

      if (b === 'worlds' && c && d === 'reps' && parts[4] && (M === 'PATCH' || M === 'DELETE')) {
        const w = await loadWorld(kv, c);
        const rep = w.reps.find((r) => r.id === parts[4]);
        if (!rep) fail(404, 'rep_not_found', 'Ese capítulo ya no existe.');
        if (M === 'DELETE') {
          w.reps = w.reps.filter((r) => r.id !== rep!.id);
          await kv.del(K.rep(rep!.id));
          await logEvents(kv, w.id, MASTER, [`Eliminó el capítulo «${rep!.name}»`]);
        } else {
          const p = req.body ?? {};
          const was = { name: rep!.name, color: rep!.color };
          if (p.name !== undefined) rep!.name = str(p.name, 80, 'el nombre');
          if (p.color === 'w' || p.color === 'b') rep!.color = p.color;
          await logEvents(kv, w.id, MASTER, [
            ...(rep!.name !== was.name ? [`Renombró el capítulo «${was.name}» → «${rep!.name}»`] : []),
            ...(rep!.color !== was.color ? [`Cambió el capítulo «${rep!.name}» a ${colorWord(rep!.color)}`] : []),
          ]);
        }
        w.ver = (w.ver ?? 0) + 1;
        await kv.set(K.world(w.id), w);
        return { status: 200, body: { ok: true } };
      }
    }

    return fail(404, 'not_found', 'Ruta desconocida.');
  }

  return async function handle(req: Req): Promise<Res> {
    try {
      return await route(req);
    } catch (e) {
      if (e instanceof HttpError) return { status: e.status, body: { error: e.code, message: e.message } };
      console.error(e);
      return { status: 500, body: { error: 'server_error', message: 'Error del servidor. Inténtalo de nuevo.' } };
    }
  };
}
