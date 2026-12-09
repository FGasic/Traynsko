/** Types shared by the browser app and the server. */

export interface Line {
  id: string;
  event: string;
  white: string;
  black: string;
  fen?: string;
  uci: string;
}

export interface RepMeta {
  id: string;
  name: string;
  color: 'w' | 'b';
  lineCount: number;
}

export interface Repertoire extends RepMeta {
  lines: Line[];
}

export type Emblem = 'knight' | 'rook' | 'bishop' | 'queen' | 'king' | 'pawn';

/** What anyone can see on the world selection screen. */
export interface PublicWorld {
  id: string;
  name: string;
  subtitle: string;
  emblem: Emblem;
  hue: number;
  repCount: number;
  lineCount: number;
}

export interface PlayerStats {
  name: string;
  games: number;
  points: number;      // 1 per win, 0.5 per draw
  lineErrors: number;  // sum over games
  last: string;        // ISO date of last game
}

/**
 * Where an account stands. `new`: signed in, request not sent yet; `pending`: waiting for the master;
 * accounts from before approvals existed have no status and count as approved.
 */
export type AccountStatus = 'new' | 'pending' | 'approved' | 'rejected' | 'suspended';

/** One of the player's own repertoires, as listed in «Mis repertorios». */
export interface OwnWorld extends PublicWorld {
  color: 'w' | 'b';
  /** people it is shared with may copy lines from it */
  copyable: boolean;
  /** brechas found by the last analysis of «Variantes no consideradas» (only while the lines are the same) */
  gaps?: number;
}

/** «Variantes no consideradas» of the open repertoire, for its owner and the master. */
export interface CoverageSettings {
  /** the door chosen by hand, per colour (a position key); none: the trunk all the lines share */
  doors: { w?: string; b?: string };
  /** replies set aside with «Ignorar» (`position|uci`) */
  ignored: string[];
  /** the repertoire's content version */
  ver: number;
  /** the player may change them and depurate (the owner, or the master) */
  canEdit: boolean;
}

/** What the owner needs to edit the open repertoire (sent with its content, only to its owner). */
export interface OwnEdit {
  /** members may copy it and export its PGN */
  copyable: boolean;
  /** content version: an edit based on an older one is refused (changed on another device) */
  ver: number;
  /** colour for a first chapter */
  color: 'w' | 'b';
  /** most lines this repertoire may hold now (50, or more for one the master gave with more) */
  limit: number;
}

/** An account as the master sees it. */
export interface AccountInfo {
  id: string;
  name: string;
  status: AccountStatus;
  createdAt: string;
  lastSeen: string;
  request?: { message: string; at: string };
  /** who invited it, when it was not the master */
  invitedBy?: string;
  /** repertoires the account owns now, and how many it may own */
  owned: number;
  limit: number;
  customLimit: boolean;
}

export interface AdminWorld extends PublicWorld {
  password: string;
  /** Lichess id of the person it belongs to (they can edit it); none: the master's */
  owner: string | null;
  ownerName: string | null;
  /** built by its owner: no key, only the owner (and the master) enter */
  keyless: boolean;
  /** deleted by its owner: the master can restore it until it is purged */
  deletedAt: string | null;
  copyable: boolean;
  /** invited accounts that have never entered Traynsko */
  invites: { id: string; at: string; by: string }[];
  active: boolean;
  /** shown in everyone's Biblioteca (personal repertoires are not) */
  listed: boolean;
  /** only Lichess accounts may enter: a block can then never be dodged with another name */
  accountOnly: boolean;
  createdAt: string;
  reps: RepMeta[];
  gameCount: number;
  players: (PlayerStats & { key: string })[];
  members: Member[];
}

/** Someone who entered a repertoire. `id` is the player key: `lichess:<id>` for accounts, the normalised name for guests. */
export interface Member {
  id: string;
  kind: 'account' | 'guest';
  name: string;
  first: string;
  last: string;
  blocked?: boolean;
  blockedAt?: string;
  /** invited by (name), and when */
  invitedBy?: string;
  invitedAt?: string;
  /** false until they first open it (shown as «Nuevo») */
  entered?: boolean;
}

/** A repertoire someone shared with the player, as listed in «Compartidos conmigo». */
export interface SharedWorld extends PublicWorld {
  color: 'w' | 'b';
  ownerName: string;
  /** not opened yet */
  isNew: boolean;
  copyable: boolean;
}

/** What a member (not the owner) of the open repertoire needs. */
export interface ShareInfo {
  ownerName: string;
  /** the owner lets members copy it (and export its PGN) */
  copyable: boolean;
}

/** The people a repertoire is shared with, as its owner (or the master) sees them. */
export interface MemberList {
  members: { id: string; name: string; last: string; entered: boolean; invitedBy?: string }[];
  /** invited accounts that have never entered Traynsko: it appears to them at their first sign-in */
  pending: { id: string; at: string; by: string }[];
}

export interface GameRecord {
  id: string;
  worldId: string;
  worldName: string;
  playerName: string;
  playerKey: string;
  repId: string;
  repName: string;
  lineId: string;
  lineEvent: string;
  lineWhite: string;
  lineBlack: string;
  userColor: 'w' | 'b';
  botId: string;
  botName: string;
  botElo: number;
  result: '1-0' | '0-1' | '1/2-1/2';
  termination: string;
  timeControl: string;
  startFen?: string;
  sans: string[];
  clocks: number[];
  linePlies: number;
  lineErrors: number;
  /** played as the game of a Campaign */
  mode?: 'campaign';
  date: string;
}

export type GameSummary = Omit<GameRecord, 'sans' | 'clocks'> & { plies: number };

export const playerKey = (name: string) =>
  name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase().replace(/\s+/g, ' ');
