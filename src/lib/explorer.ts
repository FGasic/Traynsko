/**
 * What is played in a position, for the line builder's guide: Lichess's opening explorer (master games, and Lichess
 * games of 1800+ players at blitz, rapid and classical), through Traynsko's server with the player's own Lichess token
 * (it gives access to nothing private), plus the names of openings (Lichess's list, CC0) and Stockfish's eval.
 */
import { Chess } from 'chess.js';
import { posKey } from '../../shared/repertoire';
import { refOf, replyCounts } from '../../shared/coverage';
import { api } from './api';
import type { Engine } from './engine';

declare const __OPENINGS__: string;

export interface DbMove { uci: string; san: string; white: number; draws: number; black: number }
export interface DbAnswer { white: number; draws: number; black: number; moves: DbMove[]; opening?: { eco: string; name: string } | null }
export interface ExplorerAnswer { masters: DbAnswer | null; lichess: DbAnswer | null }

/** One candidate move in the guide. */
export interface GuideMove {
  uci: string;           // standard UCI (castling king two squares)
  san: string;
  label: string;         // with its number: «2.c4», «1...d5»
  name: string | null;   // opening name of the position it leads to
  share: number | null;  // part of the games in the chosen database (0..1)
  games: number;
  /** results with this move: white wins, draws, black wins (0..1), from the Lichess games when there are enough */
  results: { w: number; d: number; b: number; games: number } | null;
}

const answers = new Map<string, Promise<ExplorerAnswer>>();

/** The explorer's answer for a position (cached for the session; the server caches it for everyone). */
export function explore(fen: string, token: string): Promise<ExplorerAnswer> {
  const key = fen.split(' ').slice(0, 4).join(' ');
  let p = answers.get(key);
  if (!p) {
    p = api.explorer(fen, token);
    answers.set(key, p);
    p.catch(() => answers.delete(key));
  }
  return p;
}

let names: Promise<Record<string, string>> | null = null;
/** Opening names by position («ECO|Name»), loaded once. */
export function openingNames(): Promise<Record<string, string>> {
  names ??= fetch(__OPENINGS__).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  return names;
}

/** «A00|Amar Opening» → «Amar Opening». */
export const nameOf = (entry: string | undefined) => (entry ? entry.slice(entry.indexOf('|') + 1) : null);

/**
 * The candidate moves of a position: those of the reference database (the depuración's, `refOf`: masters when they
 * have enough games, else Lichess; with very few in both, the one with more), plus any extra moves (the repertoire's
 * own), each with its share, results and opening name. `gap`: whether an uncovered reply counts as the depuración
 * counts it (a tenth of the games and a few games), to mark it «sin cubrir».
 */
export function guideMoves(fen: string, ans: ExplorerAnswer | null, names: Record<string, string>, extra: string[]): { moves: GuideMove[]; source: 'masters' | 'lichess' | null; gap: (m: GuideMove) => boolean } {
  const c = new Chess(fen);
  const total = (d: DbAnswer | null) => (d ? d.white + d.draws + d.black : 0);
  const ref = refOf(ans);
  const source = ref ? ref.db : ans && total(ans.lichess) > total(ans.masters) ? 'lichess' : ans && total(ans.masters) > 0 ? 'masters' : null;
  const db = source ? ans![source] : null;
  const sum = total(db);
  const byUci = new Map<string, GuideMove>();
  const add = (san: string, from?: DbMove) => {
    let m;
    try { m = new Chess(fen).move(san); } catch { return; }
    if (!m) return;
    const uci = m.from + m.to + (m.promotion ?? '');
    if (byUci.has(uci)) return;
    const after = new Chess(fen); after.move(san);
    const peer = ans?.lichess?.moves.find((x) => x.san === m.san);
    const res = peer && peer.white + peer.draws + peer.black >= 20 ? peer : from ?? peer;
    const n = res ? res.white + res.draws + res.black : 0;
    const games = from ? from.white + from.draws + from.black : 0;
    byUci.set(uci, {
      uci, san: m.san,
      label: `${c.moveNumber()}${c.turn() === 'w' ? '.' : '...'}${m.san}`,
      name: nameOf(names[posKey(after)]),
      share: db && sum ? games / sum : null,
      games,
      results: res && n ? { w: res.white / n, d: res.draws / n, b: res.black / n, games: n } : null,
    });
  };
  for (const m of db?.moves ?? []) {
    const games = m.white + m.draws + m.black;
    if (byUci.size >= 8 || (sum && games / sum < 0.005)) break;
    add(m.san, m);
  }
  for (const u of extra) {
    const m = c.moves({ verbose: true }).find((x) => x.from + x.to + (x.promotion ?? '') === u || x.from + x.to === u);
    if (m) add(m.san, db?.moves.find((x) => x.san === m.san));
  }
  const gap = (m: GuideMove) => !!ref && replyCounts(ref.db, m.games, sum, ref.thin);
  return { moves: [...byUci.values()], source, gap };
}

const evals = new Map<string, Promise<Map<string, { cp: number; mate?: number }>>>();

/** Stockfish's eval of some moves of a position, from White's side (cached for the session). */
export function evalMoves(engine: Engine, fen: string, ucis: string[], ms = 900): Promise<Map<string, { cp: number; mate?: number }>> {
  const key = fen.split(' ').slice(0, 4).join(' ') + '|' + [...ucis].sort().join(',');
  let p = evals.get(key);
  if (!p) {
    const sign = fen.split(' ')[1] === 'w' ? 1 : -1;
    p = engine.analyse(fen, ms, ucis.length ? ucis : undefined).then((a) => {
      const out = new Map<string, { cp: number; mate?: number }>();
      for (const c of a.cands) out.set(c.uci, { cp: c.cp * sign, ...(c.mate !== undefined ? { mate: c.mate * sign } : {}) });
      // a move that dropped out of the last iterations keeps its deepest score
      for (const [uci, byDepth] of a.byDepth) {
        if (out.has(uci) || !byDepth.size) continue;
        const cp = byDepth.get(Math.max(...byDepth.keys()))!;
        const mate = Math.abs(cp) > 90000 ? Math.round((100000 - Math.abs(cp)) / 100) * Math.sign(cp) : undefined;
        out.set(uci, { cp: cp * sign, ...(mate !== undefined ? { mate: mate * sign } : {}) });
      }
      return out;
    });
    evals.set(key, p);
    p.catch(() => evals.delete(key));
  }
  return p;
}

/** «+0.4», «−1.2», «=», «#3», «#−2» (White's side). */
export function fmtEval(e: { cp: number; mate?: number } | undefined): string {
  if (!e) return '';
  if (e.mate !== undefined) return e.mate > 0 ? `#${e.mate}` : `#−${-e.mate}`;
  if (Math.abs(e.cp) < 15) return '=';
  const v = (e.cp / 100).toFixed(1);
  return e.cp > 0 ? `+${v}` : `−${v.slice(1)}`;
}
