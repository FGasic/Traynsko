// Per-device storage: training preferences, the open world session and the master session.
import { DEFAULT_BOTS } from './bots';
import type { PublicWorld } from '../../shared/types';
import type { Snapshot } from './netero';
import type { CampaignLocal } from './campaign';

export interface Settings {
  v: number;
  baseMin: number;
  incSec: number;
  startMode: 'start' | 'fixed' | 'random';
  startMove: number;
  randomMax: number;
  elo: number;
  botMoveSec: number;
  enabledBots: string[];
  /** `campana`: earned with a 7-day Campaign streak */
  boardTheme: 'nogal' | 'torneo' | 'pizarra' | 'imperio' | 'campana';
  sound: boolean;
  coords: boolean;
  /** Play the repertoire's side, or the other one (the user plays the line's replies). */
  colorMode: 'rep' | 'opposite';
  /** Which line comes next: any of those in training, or one after another as the Biblioteca lists them. */
  lineOrder: 'random' | 'ordered';
  /** In order: the last line started or skipped, per repertoire (`chapter:line`). */
  orderAt: Record<string, string>;
  /** tournament repertoires (by id) whose games start where the line ends, with the line already on the board */
  fromPosition: Record<string, boolean>;
  lastLineId?: string;
  /** chapters switched off, per world: superseded by the selection of lines (read once, to carry it over) */
  disabledReps: Record<string, string[]>;
}

export const DEFAULT_SETTINGS: Settings = {
  v: 3,
  baseMin: 10,
  incSec: 5,
  startMode: 'start',
  startMove: 10,
  randomMax: 12,
  elo: 2300,
  botMoveSec: 3,
  enabledBots: [...DEFAULT_BOTS],
  boardTheme: 'imperio',
  sound: true,
  coords: true,
  colorMode: 'rep',
  lineOrder: 'random',
  orderAt: {},
  fromPosition: {},
  disabledReps: {},
};

/** Quick time controls (minutes + increment in seconds). */
export const TIME_PRESETS: [number, number][] = [[3, 2], [5, 3], [10, 5], [15, 10], [25, 10], [45, 15], [90, 30]];

export interface WorldSession { token: string; world: PublicWorld; name: string; asMaster?: boolean }
/** A repertoire this device has entered before. `stale`: its key changed, it needs the new one. */
export interface KnownWorld extends WorldSession { stale?: boolean }
/** Lichess account on this device (the token is signed by the Traynsko server, not a Lichess token). */
export interface UserSession {
  token: string; id: string; name: string;
  /** the Lichess token from the sign-in (no permissions: nothing private), only for the opening explorer */
  lichess?: { token: string; until: string | null } | null;
}

const P = 'traynsko:';
function get<T>(k: string, fallback: T): T {
  try { const v = localStorage.getItem(P + k); return v ? (JSON.parse(v) as T) : fallback; } catch { return fallback; }
}
function put(k: string, v: unknown) {
  try { if (v === null || v === undefined) localStorage.removeItem(P + k); else localStorage.setItem(P + k, JSON.stringify(v)); } catch { /* private mode */ }
}

export const prefs = {
  settings: (): Settings => {
    const stored = get<Partial<Settings> & { revealBot?: unknown }>('settings', {});
    delete stored.revealBot;
    // v2: the Imperio board becomes the default for everyone
    if (!stored.v || stored.v < 2) { stored.boardTheme = 'imperio'; stored.v = 2; }
    // v3: Trayner (human style) becomes the bot everyone plays; the others can be switched back on in Bots
    if (stored.v < 3) { stored.enabledBots = [...DEFAULT_BOTS]; stored.v = 3; }
    return { ...DEFAULT_SETTINGS, ...stored };
  },
  saveSettings: (s: Settings) => put('settings', s),
  session: () => get<WorldSession | null>('session', null),
  saveSession: (s: WorldSession | null) => put('session', s),
  /** Repertoires entered on this device, most recent first (shown on the cover). */
  known: (): KnownWorld[] => {
    const list = get<KnownWorld[] | null>('known', null);
    if (list) return list;
    const cur = get<WorldSession | null>('session', null);   // before the cover existed: only the open one
    return cur ? [cur] : [];
  },
  saveKnown: (list: KnownWorld[]) => put('known', list),
  adminToken: () => get<string | null>('admin', null),
  saveAdminToken: (t: string | null) => put('admin', t),
  user: () => get<UserSession | null>('user', null),
  saveUser: (u: UserSession | null) => put('user', u),
  /** The player's selection of lines on this device (also kept on the server), and whose it is. */
  picks: (worldId: string) => get<{ who: string; picks: unknown } | null>('picks:' + worldId, null),
  savePicks: (worldId: string, v: { who: string; picks: unknown } | null) => put('picks:' + worldId, v),
  /** Chapters unfolded in the Biblioteca, per repertoire. */
  libOpen: (worldId: string) => get<Record<string, string[]>>('libOpen', {})[worldId] ?? null,
  saveLibOpen: (worldId: string, ids: string[]) => put('libOpen', { ...get<Record<string, string[]>>('libOpen', {}), [worldId]: ids }),
  /** the Biblioteca's order of the lines: the player's, «Más probable» or «Más fuerte» */
  libSort: (worldId: string) => { const v = get<Record<string, string>>('libSort', {})[worldId]; return v === 'prob' || v === 'eval' || v === 'mine' ? v : null; },
  saveLibSort: (worldId: string, v: 'mine' | 'prob' | 'eval') => put('libSort', { ...get<Record<string, string>>('libSort', {}), [worldId]: v }),
  /** «Analizar con Trayner»: a device where a whole game takes too long, and how many games in a row nobody opened it for */
  slow: () => get<boolean>('slow', false),
  saveSlow: (v: boolean) => put('slow', v || null),
  unread: () => get<number>('unread', 0),
  saveUnread: (n: number) => put('unread', n || null),
  /** Trayner's latest rivals on this device, newest first (so a name doesn't come back soon). */
  recentRivals: () => get<string[]>('rivals', []),
  saveRecentRivals: (list: string[]) => put('rivals', list),
  /** Modo Netero: the session in progress in a repertoire, saved after every move (to resume after closing). */
  netero: (worldId: string) => get<Snapshot | null>('netero:' + worldId, null),
  saveNetero: (worldId: string, s: Snapshot | null) => put('netero:' + worldId, s),
  /** The Campaign of the day in a repertoire, as it stands on this device. */
  /** «Cristalizar PGN»: the decisions on the last file worked on (its fingerprint), until its lines are saved */
  crystal: () => get<{ hash: string; dec: import('../../shared/crystal').Decisions; at: number } | null>('crystal', null),
  saveCrystal: (c: { hash: string; dec: import('../../shared/crystal').Decisions; at: number } | null) => put('crystal', c),
  /** the last «Texto Cristalizador» written, and the file it was for */
  crystalText: () => get<{ hash: string; text: string } | null>('crystalText', null),
  saveCrystalText: (v: { hash: string; text: string }) => put('crystalText', v),
  /** Finales: what is proved on this device, per account (`null`: without one) */
  endings: (who: string | null) => get<unknown>('endings:' + (who ?? '-'), null),
  saveEndings: (who: string | null, d: import('../../shared/endings').EndingsDoc) => put('endings:' + (who ?? '-'), d),
  /** Finales: how the next one is chosen, in order or at random */
  endingsWay: () => (get<string>('endingsWay', 'ruta') === 'niebla' ? 'niebla' : 'ruta') as 'ruta' | 'niebla',
  saveEndingsWay: (v: 'ruta' | 'niebla') => put('endingsWay', v),
  campaign: (worldId: string) => get<CampaignLocal | null>('campaign:' + worldId, null),
  saveCampaign: (worldId: string, c: CampaignLocal | null) => put('campaign:' + worldId, c),
  lastName: () => get<string>('name', ''),
  saveLastName: (n: string) => put('name', n),
};
