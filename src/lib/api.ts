import type { AccountInfo, AccountStatus, AdminWorld, CoverageSettings, Emblem, GameRecord, GameSummary, Line, Member, MemberList, OwnEdit, OwnWorld, PublicWorld, RepMeta, Repertoire, Role, ShareInfo, SharedWorld } from '../../shared/types';
import type { Medal, UserInfo } from '../../shared/atlas';
import type { Picks } from '../../shared/picks';
import type { NeteroLog, NeteroRecord, NeteroState, NeteroSummary, SessionEntry } from '../../shared/netero';
import type { CampaignFinish, CampaignOutcome, CampaignView } from '../../shared/campaign';
import type { OrderSettings } from '../../shared/order';
import type { Depuration } from '../../shared/coverage';
import type { EndingsDoc } from '../../shared/endings';
import type { Finding, NewFinding } from '../../shared/findings';
import type { SavedReview } from '../../shared/review';
import { tl, tr } from '../../shared/tr';

/** Field names the server puts inside its messages («Falta el nombre.»). */
const FIELDS = [tl('el capítulo'), tl('el mensaje'), tl('el nombre'), tl('el nombre del capítulo'), tl('el repertorio'), tl('la clave'), tl('la clave maestra'), tl('la descripción'), tl('la persona'), tl('la posición'), tl('tu nombre')];
const up = (x: string) => x.charAt(0).toLocaleUpperCase() + x.slice(1);

/** Server messages that carry a number or a field name; the rest are translated whole. */
const SHAPES: [RegExp, (m: RegExpExecArray) => string][] = [
  [/^Falta (.+)\.$/, (m) => FIELDS.includes(m[1]) ? tr('Falta {0}.', tr(m[1])) : m[0]],
  [/^(.+) no es texto\.$/, (m) => FIELDS.includes(m[1]) ? tr('{0} no es texto.', up(tr(m[1]))) : m[0]],
  [/^(.+) es demasiado largo\.$/, (m) => FIELDS.includes(m[1]) ? tr('{0} es demasiado largo.', up(tr(m[1]))) : m[0]],
  [/^Un repertorio se comparte con (\d+) personas como máximo\.$/, (m) => tr('Un repertorio se comparte con {0} personas como máximo.', m[1])],
  [/^La línea (\d+) tiene un identificador no válido\.$/, (m) => tr('La línea {0} tiene un identificador no válido.', m[1])],
  [/^La línea (\d+) tiene jugadas no válidas\.$/, (m) => tr('La línea {0} tiene jugadas no válidas.', m[1])],
  [/^Un repertorio tiene como máximo (\d+) capítulos\.$/, (m) => tr('Un repertorio tiene como máximo {0} capítulos.', m[1])],
  [/^Un repertorio tiene como máximo (\d+) líneas\.$/, (m) => tr('Un repertorio tiene como máximo {0} líneas.', m[1])],
  [/^Un repertorio tiene como máximo (\d+) líneas: elige menos\.$/, (m) => tr('Un repertorio tiene como máximo {0} líneas: elige menos.', m[1])],
  [/^Envía entre 1 y (\d+) posiciones\.$/, (m) => tr('Envía entre 1 y {0} posiciones.', m[1])],
  [/^Como máximo (\d+) jugadas ignoradas\.$/, (m) => tr('Como máximo {0} jugadas ignoradas.', m[1])],
  [/^Como máximo (\d+)\.$/, (m) => tr('Como máximo {0}.', m[1])],
  [/^Ya tienes 1 repertorio: es el máximo\.$/, () => tr('Ya tienes 1 repertorio: es el máximo.')],
  [/^Ya tienes (\d+) repertorios: es el máximo\.$/, (m) => tr('Ya tienes {0} repertorios: es el máximo.', m[1])],
  [/^El límite va de 0 a (\d+) repertorios\.$/, (m) => tr('El límite va de 0 a {0} repertorios.', m[1])],
];

/** The server answers in Spanish; this shows its message in the reader's language. */
export function serverText(message: string): string {
  for (const [re, make] of SHAPES) { const m = re.exec(message); if (m) return make(m); }
  return tr(message);
}

/** What the server says about a finished Netero session. */
export interface NeteroResult {
  nota: number; recordable: boolean; isRecord: boolean; prev: NeteroRecord | null; record: NeteroRecord | null;
  /** Progreso: the latest sessions of the same scope, content and device, this one last (empty for practice; absent from an older server) */
  trend?: SessionEntry[];
}

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

/** Lichess account session: sent with every request while the player is signed in. */
let userToken: string | null = null;
export const setUserToken = (t: string | null) => { userToken = t; };
/** The guest name used on this device, so the server knows who is playing (and can honour a block). */
let playerName: string | null = null;
export const setPlayerName = (n: string | null) => { playerName = n; };

async function call<T>(method: string, path: string, body?: unknown, token?: string, keepalive = false): Promise<T> {
  let res: Response;
  try {
    res = await fetch('/api/' + path, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(userToken ? { 'X-Traynsko-User': userToken } : {}),
        ...(playerName ? { 'X-Traynsko-Player': encodeURIComponent(playerName) } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      keepalive,
    });
  } catch {
    throw new ApiError(0, 'offline', tr('Sin conexión. Revisa internet y vuelve a intentarlo.'));
  }
  let data: any = null;
  try { data = await res.json(); } catch { /* non-JSON */ }
  if (!res.ok) throw new ApiError(res.status, data?.error ?? 'error', data?.message ? serverText(String(data.message)) : tr('Algo salió mal. Inténtalo de nuevo.'));
  return data as T;
}

/** The answer to an invitation: who got it now, who gets it at their first sign-in, unknown names, already in; and the list after it. */
export type InviteResult = MemberList & { added: string[]; waiting: string[]; unknown: string[]; already: string[] };

export type OrderPatch =
  | { on: boolean }
  | { off: string }
  | { restore: string }
  | { checked: { id: string; ok: boolean; diff: number; depth: number }[] };

export type CoveragePatch =
  | { door: { color: 'w' | 'b'; key: string | null } }
  | { ignore: string }
  | { restore: string };

export type NewGame = Omit<GameRecord, 'id' | 'worldId' | 'worldName' | 'playerName' | 'playerKey' | 'date' | 'review'>;
export type WorldInput = { name: string; subtitle: string; emblem: Emblem; hue: number; password?: string; active?: boolean; listed?: boolean; accountOnly?: boolean; copyable?: boolean; memberRole?: Role };
/** What one person may do in one repertoire, as the master sets it. */
export type Access = Role | 'restricted';

const q = (o: Record<string, string | undefined>) => {
  const p = new URLSearchParams();
  Object.entries(o).forEach(([k, v]) => v !== undefined && v !== '' && p.set(k, v));
  const s = p.toString();
  return s ? '?' + s : '';
};

export const api = {
  health: () => call<{ ok: boolean; db: boolean; master: boolean }>('GET', 'health'),
  worlds: () => call<{ worlds: PublicWorld[] }>('GET', 'worlds').then((r) => r.worlds),
  enter: (world: string, password: string, name?: string) => call<{ token: string; world: PublicWorld }>('POST', 'enter', { world, password, name }),
  /** Enter with only the key: every active repertoire it opens. */
  enterWithKey: (password: string, name?: string) => call<{ entries: { token: string; world: PublicWorld }[] }>('POST', 'enter', { password, name }).then((r) => r.entries),
  session: (t: string) => call<{ role: string; world?: PublicWorld }>('GET', 'session', undefined, t),
  /** `coverage`: «Variantes no consideradas» settings, for the owner and the master */
  content: (t: string) => call<{ world: PublicWorld; reps: Repertoire[]; own?: OwnEdit; share?: ShareInfo; coverage?: CoverageSettings; order?: OrderSettings }>('GET', 'content', undefined, t),
  /** The last «Depuración del repertorio» of the open repertoire (anyone with access), or null. */
  depuration: (t: string) => call<{ depuration: Depuration | null }>('GET', 'depuration', undefined, t).then((r) => r.depuration),
  /** Keep a «Depuración» (owner or master). */
  saveDepuration: (t: string, d: Omit<Depuration, 'at' | 'by'>) => call<{ depuration: Depuration }>('POST', 'depuration', { depuration: d }, t).then((r) => r.depuration),
  /** «Orden indistinto» of the open repertoire (owner or master): accept or not, switch one off/on, Stockfish's checks. */
  order: (t: string, patch: OrderPatch) => call<{ order: OrderSettings }>('POST', 'order', patch, t).then((r) => r.order),
  /** Change «Variantes no consideradas» in the open repertoire (owner or master): door, ignore/restore a reply, count. */
  coverage: (t: string, patch: CoveragePatch) => call<{ coverage: CoverageSettings }>('POST', 'coverage', patch, t).then((r) => r.coverage),
  saveGame: (t: string, player: string, game: NewGame) => call<{ game: GameSummary }>('POST', 'games', { player, game }, t).then((r) => r.game),
  myGames: (t: string, player: string) => call<{ games: GameSummary[] }>('GET', 'games' + q({ player }), undefined, t).then((r) => r.games),
  game: (t: string, id: string) => call<{ game: GameRecord }>('GET', 'games/' + id, undefined, t).then((r) => r.game),
  deleteMyGame: (t: string, id: string, player: string) => call('DELETE', 'games/' + id + q({ player }), undefined, t),
  /** the review of a game («Analizar con Trayner»), kept with it */
  keepReview: (t: string, id: string, review: SavedReview) => call<{ ok: true }>('PUT', `games/${id}/review`, { review }, t),

  /** `lichess`: the scope-less Lichess token, kept on this device for the opening explorer */
  lichessLogin: (code: string, verifier: string, redirectUri: string) => call<{ token: string; user: UserInfo; status: AccountStatus; lichess: { token: string; until: string | null } | null }>('POST', 'auth/lichess', { code, verifier, redirectUri }),
  revokeLichess: (token: string) => call('POST', 'auth/lichess/revoke', { token }),
  /** What masters and Lichess players play in a position (with the player's Lichess token; cached by the server). */
  explorer: (fen: string, token: string) => call<import('./explorer').ExplorerAnswer>('POST', 'explorer', { fen, token }),
  /** Many positions at once (null: not asked yet, ask again; `busy`: Lichess asked to wait). */
  /** `masters`: only the masters' base (the player's own moves against theory). */
  /** `session`: the repertoire's session (the master's has no daily quota) */
  explorerBatch: (fens: string[], token: string | null, masters = false, session?: string) =>
    call<{ answers: (import('./explorer').ExplorerAnswer | null)[]; busy: boolean; queued?: boolean; quota?: boolean }>('POST', 'explorer/batch', { fens, ...(token ? { token } : {}), ...(masters ? { dbs: 'masters' } : {}) }, session),
  me: () => call<{ user: UserInfo; medals: number; hideRank: boolean; status: AccountStatus; request: { message: string; at: string } | null; repLimit: number }>('GET', 'me'),
  /** Ask the master for access (a new account), with an optional message. */
  requestAccess: (message: string) => call<{ status: AccountStatus }>('POST', 'me/request', { message }),

  /** The account's own repertoires. */
  mine: {
    /** Own repertoires, those shared with the account, and until when the old keys still work (null: no longer). */
    list: () => call<{ worlds: OwnWorld[]; shared: SharedWorld[]; limit: number; keysUntil: string | null }>('GET', 'mine'),
    create: (name: string, color: 'w' | 'b', tournament = false) => call<{ world: OwnWorld }>('POST', 'mine', { name, color, tournament }).then((r) => r.world),
    rename: (id: string, name: string) => call<{ world: OwnWorld }>('PATCH', 'mine/' + id, { name }).then((r) => r.world),
    remove: (id: string) => call('DELETE', 'mine/' + id),
    /** One chapter as it should be (`rep` = 'new' for the first one). Refused with `stale` if `ver` is not the latest. */
    saveChapter: (id: string, rep: string, ver: number, lines: Line[]) => call<{ rep: RepMeta; ver: number }>('PUT', `mine/${id}/reps/${rep}`, { ver, lines }),
    /** Every chapter as it should be, in order (new chapters with an id starting with 'new'). */
    saveAll: (id: string, ver: number, reps: { id: string; name: string; color: 'w' | 'b'; lines: Line[] }[]) =>
      call<{ ver: number; reps: RepMeta[] }>('PUT', 'mine/' + id, { ver, reps }),
    enter: (id: string) => call<{ token: string; world: PublicWorld }>('POST', 'enter', { world: id }),
    setCopyable: (id: string, copyable: boolean) => call<{ world: OwnWorld }>('PATCH', 'mine/' + id, { copyable }).then((r) => r.world),
    members: (id: string) => call<MemberList>('GET', `mine/${id}/members`),
    invite: (id: string, users: string[]) => call<InviteResult>('POST', `mine/${id}/members`, { users }),
    /** Take someone out (or cancel a waiting invitation). */
    removeMember: (id: string, user: string) => call<MemberList>('DELETE', `mine/${id}/members/${encodeURIComponent(user)}`),
    /** Lines of the account's other repertoires (own and shared) of one colour, but `except`. */
    positions: (color: 'w' | 'b', except: string) => call<{ repertoires: { id: string; name: string; lines: { fen?: string; uci: string }[] }[] }>('GET', 'mine/positions' + q({ color, except })).then((r) => r.repertoires),
    /** A new repertoire of one's own with the chosen lines (`pick`: chapter id → line ids). */
    copy: (from: string, name: string, pick: Record<string, string[]>) => call<{ world: OwnWorld }>('POST', 'mine/copy', { from, name, pick }).then((r) => r.world),
  },
  /** Leave a repertoire shared with the account. */
  leave: (id: string) => call('DELETE', 'shared/' + id),
  /** Leave the account out of every Top 3 (or back in). */
  setHideRank: (hideRank: boolean) => call<{ hideRank: boolean }>('PATCH', 'me', { hideRank }),
  deleteAccount: () => call<{ ok: true; games: number }>('DELETE', 'me'),
  logoutAll: () => call('POST', 'me/logout-all'),
  claimPreview: (t: string, name: string) => call<{ games: number; claimed: 'you' | 'other' | null }>('GET', 'me/claim' + q({ name }), undefined, t),
  claim: (t: string, name: string) => call<{ games: number }>('POST', 'me/claim', { name }, t),
  /** Finales: what the account has proved (null: nothing yet). The server merges what it gets with what it has. */
  endings: () => call<{ endings: EndingsDoc | null }>('GET', 'endings').then((r) => r.endings),
  saveEndings: (endings: EndingsDoc, keepalive = false) => call<{ endings: EndingsDoc }>('PUT', 'endings', { endings }, undefined, keepalive).then((r) => r.endings),
  medals: () => call<{ medals: Medal[] }>('GET', 'medals').then((r) => r.medals),
  /** The player's selection of lines and sets in the open repertoire (`synced`: kept on the server for this person). */
  picks: (t: string) => call<{ picks: Picks | null; synced: boolean }>('GET', 'picks', undefined, t),
  savePicks: (t: string, picks: Picks, keepalive = false) => call<{ ok: true; synced: boolean }>('PUT', 'picks', { picks }, t, keepalive),
  /** `via`: a game (Entrenar) gives the card its colours; Netero unlocks it in greys */
  awardMedal: (t: string, m: { repId: string; lineId: string; startPly: number; errors: number; hints: number; via: 'game' | 'netero' }) =>
    call<{ medal: Medal; isNew: boolean }>('POST', 'medals', m, t),
  /** Modo Netero in the open repertoire: records, best times, lines to review and the daily streak (account only). */
  netero: (t: string) => call<{ netero: NeteroState }>('GET', 'netero', undefined, t).then((r) => r.netero),
  saveNetero: (t: string, session: NeteroSummary) => call<{ netero: NeteroState; result: NeteroResult }>('POST', 'netero', { session }, t),
  /** The back of the cards (account only): what each post mortem left in the open repertoire. */
  findings: (t: string) => call<{ findings: Finding[] }>('GET', 'findings', undefined, t).then((r) => r.findings),
  keepFinding: (t: string, finding: NewFinding) => call<{ finding: Finding }>('POST', 'findings', { finding }, t).then((r) => r.finding),
  dropFinding: (t: string, id: string) => call('DELETE', 'findings/' + id, undefined, t),
  /** Progreso in the open repertoire: each line's last attempts and the Netero sessions (account only). */
  progress: (t: string) => call<{ progress: NeteroLog }>('GET', 'progress', undefined, t).then((r) => r.progress),
  /** The Campaign in the open repertoire, the streak and the collection of rivals (account only). */
  campaign: (t: string) => call<CampaignView>('GET', 'campaign', undefined, t),
  finishCampaign: (t: string, finish: CampaignFinish) => call<CampaignView & { outcome: CampaignOutcome }>('POST', 'campaign', { finish }, t),

  admin: {
    login: (password: string) => call<{ token: string }>('POST', 'admin/login', { password }).then((r) => r.token),
    overview: (t: string) => call<{ worlds: AdminWorld[] }>('GET', 'admin/overview', undefined, t).then((r) => r.worlds),
    enter: (t: string, world: string) => call<{ token: string; world: PublicWorld }>('POST', 'admin/enter', { world }, t),
    createWorld: (t: string, w: WorldInput) => call<{ world: PublicWorld }>('POST', 'admin/worlds', w, t).then((r) => r.world),
    updateWorld: (t: string, id: string, patch: Partial<WorldInput>) => call('PATCH', 'admin/worlds/' + id, patch, t),
    deleteWorld: (t: string, id: string) => call('DELETE', 'admin/worlds/' + id, undefined, t),
    moveWorld: (t: string, id: string, dir: 'up' | 'down') => call('POST', `admin/worlds/${id}/order`, { dir }, t),
    /** What one person may do in one repertoire: Colaborador, Visualizador or Restringir (nobody else changes). */
    setAccess: (t: string, world: string, member: string, access: Access, name?: string) =>
      call<{ member: Member }>('POST', `admin/worlds/${world}/access`, { member, access, name }, t).then((r) => r.member),
    addRep: (t: string, world: string, rep: { name: string; color: 'w' | 'b'; lines: Line[] }) => call<{ rep: RepMeta }>('POST', `admin/worlds/${world}/reps`, rep, t).then((r) => r.rep),
    updateRep: (t: string, world: string, rep: string, patch: { name?: string; color?: 'w' | 'b' }) => call('PATCH', `admin/worlds/${world}/reps/${rep}`, patch, t),
    deleteRep: (t: string, world: string, rep: string) => call('DELETE', `admin/worlds/${world}/reps/${rep}`, undefined, t),
    accounts: (t: string) => call<{ accounts: AccountInfo[] }>('GET', 'admin/accounts', undefined, t).then((r) => r.accounts),
    updateAccount: (t: string, id: string, patch: { status?: 'approved' | 'rejected' | 'suspended'; repLimit?: number | null }) => call('PATCH', 'admin/accounts/' + id, patch, t),
    setOwner: (t: string, world: string, owner: string | null) => call('POST', `admin/worlds/${world}/owner`, { owner }, t),
    restore: (t: string, world: string) => call('POST', `admin/worlds/${world}/restore`, {}, t),
    /** Share a repertoire: the master's invitation also approves the account. */
    members: (t: string, world: string) => call<MemberList>('GET', `admin/worlds/${world}/members`, undefined, t),
    invite: (t: string, world: string, users: string[]) => call<InviteResult>('POST', `admin/worlds/${world}/members`, { users }, t),
    removeMember: (t: string, world: string, user: string) => call<MemberList>('DELETE', `admin/worlds/${world}/members/${encodeURIComponent(user)}`, undefined, t),
    config: (t: string) => call<{ keysUntil: string; keysActive: boolean }>('GET', 'admin/config', undefined, t),
    /** This month's use of what everyone shares: positions Lichess answered (total, top accounts) and depurations. */
    usage: (t: string) => call<{ month: string; lichess: number; depurations: number; perDay: number; requests: number; calls: number; ms: number; bytes: number; top: { id: string; name: string; n: number }[] }>('GET', 'admin/usage', undefined, t),
    /** Until when the old keys open their repertoire (a past date ends them now). */
    setKeysUntil: (t: string, keysUntil: string) => call<{ keysUntil: string; keysActive: boolean }>('PATCH', 'admin/config', { keysUntil }, t),
    /** What happened in a repertoire, newest first. */
    log: (t: string, world: string) => call<{ events: { at: string; by: string; name: string; text: string }[] }>('GET', `admin/worlds/${world}/log`, undefined, t).then((r) => r.events),
    games: (t: string, world: string, player?: string) => call<{ games: GameSummary[] }>('GET', 'games' + q({ world, player }), undefined, t).then((r) => r.games),
    game: (t: string, id: string) => call<{ game: GameRecord }>('GET', 'games/' + id, undefined, t).then((r) => r.game),
    deleteGame: (t: string, id: string) => call('DELETE', 'games/' + id, undefined, t),
  },
};
