import { Chess } from 'chess.js';
import { fmtClk } from './clock';
import { START_FEN } from './pgn';

import type { GameRecord } from '../../shared/types';
import type { Gap } from '../../shared/coverage';
import { isFault, type Sign } from '../../shared/review';
export type { GameRecord };

/** Signs as the numbers every chess program knows; a chance not taken is, for the others, a mistake. */
const NAG: Record<Sign, number> = { '!': 1, '?': 2, '!!': 3, '??': 4, '!?': 5, '?!': 6, x: 2 };
/** «0.35», «#-3»: a score as Lichess reads it; none once the game is over. */
const evalTag = (cp: number) => (Math.abs(cp) >= 100_000 ? '' : `[%eval ${Math.abs(cp) > 90_000 ? `#${cp < 0 ? '-' : ''}${Math.max(1, Math.round((100_000 - Math.abs(cp)) / 100))}` : (cp / 100).toFixed(2)}] `);

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

export function gameToPgn(g: GameRecord): string {
  const d = new Date(g.date);
  const date = `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
  const bot = `${g.botName} (bot ${g.botElo})`;
  const white = g.userColor === 'w' ? g.playerName : bot;
  const black = g.userColor === 'w' ? bot : g.playerName;
  const variation = [g.lineWhite, g.lineBlack].filter((s) => s && s !== '?').join(' · ');
  const tags: [string, string][] = [
    ['Event', `${g.worldName} · ${g.repName}`],
    ['Site', 'Traynsko'],
    ['Date', date],
    ['Round', '-'],
    ['White', white],
    ['Black', black],
    ['Result', g.result],
    ['TimeControl', g.timeControl],
    ['Opening', g.lineEvent || g.repName],
    ['Variation', variation],
    ['Termination', g.termination],
    ['Annotator', `Traynsko · ${g.lineErrors} error(es) en la línea`],
  ];
  const fen = g.startFen && g.startFen !== START_FEN ? g.startFen : undefined;
  if (fen) tags.push(['SetUp', '1'], ['FEN', fen]);

  // Move text
  const parts: string[] = [];
  const startTurn = fen ? fen.split(' ')[1] : 'w';
  let moveNo = fen ? Number(fen.split(' ')[5]) : 1;
  let turn = startTurn;
  // reviewed («Analizar con Trayner»): with its signs and scores, and the best move where the player failed
  const rv = g.review, c = new Chess(fen ?? START_FEN), me = g.userColor;
  g.sans.forEach((san, i) => {
    if (turn === 'w') parts.push(`${moveNo}.`);
    else if (i === 0) parts.push(`${moveNo}...`);
    parts.push(san);
    const sign = rv?.sg[i], best = rv && turn === me && isFault(sign) ? rv.best[i] : undefined;
    if (sign) parts.push(`$${NAG[sign]}`);
    // one comment for everything: some readers do not take two in a row
    parts.push(`{${rv && i >= rv.from ? evalTag(rv.ev[i - rv.from]) : ''}[%clk ${fmtClk(g.clocks[i] ?? 0)}]${i === g.linePlies - 1 ? ' Fin de la línea de repertorio' : ''}}`);
    if (best) {
      try { const m = c.move({ from: best[0].slice(0, 2), to: best[0].slice(2, 4), promotion: best[0][4] }); c.undo(); parts.push(`(${moveNo}${turn === 'w' ? '.' : '...'} ${m.san} $1 {${evalTag(best[1]).trim()}})`.replace(' {}', '')); } catch { /* not this game's */ }
    }
    if (rv) { try { c.move(san); } catch { /* nothing else is replayed */ } }
    if (turn === 'b') moveNo++;
    turn = turn === 'w' ? 'b' : 'w';
  });
  parts.push(g.result);

  // wrap at 80 chars
  const lines: string[] = [];
  let cur = '';
  for (const p of parts) {
    if (cur && (cur + ' ' + p).length > 80) { lines.push(cur); cur = p; }
    else cur = cur ? cur + ' ' + p : p;
  }
  if (cur) lines.push(cur);

  return tags.map(([k, v]) => `[${k} "${esc(v)}"]`).join('\n') + '\n\n' + lines.join('\n') + '\n';
}

/** The game on Lichess's analysis board, seen from the player's side and standing at half-move `ply`. */
export function lichessAnalysis(g: Pick<GameRecord, 'sans' | 'startFen' | 'userColor'>, ply: number): string {
  const fen = g.startFen && g.startFen !== START_FEN ? g.startFen : undefined;
  const no = fen ? Number(fen.split(' ')[5]) || 1 : 1, first = fen?.split(' ')[1] === 'b' ? 1 : 0;
  const moves = g.sans.map((san, i) => { const p = i + first; return (p % 2 === 0 ? `${no + p / 2}. ` : i === 0 ? `${no}... ` : '') + san; }).join(' ');
  const pgn = (fen ? `[SetUp "1"] [FEN "${fen}"] ` : '') + moves;
  const at = 2 * (no - 1) + first + Math.max(0, Math.min(g.sans.length, ply));   // Lichess counts from move 1, whatever the start
  return `https://lichess.org/analysis/pgn/${encodeURIComponent(pgn).replace(/%20/g, '_')}?color=${g.userColor === 'w' ? 'white' : 'black'}#${at}`;
}

export function gamesToPgn(games: GameRecord[]): string {
  return [...games].sort((a, b) => a.date.localeCompare(b.date)).map(gameToPgn).join('\n');
}

/** A repertoire as PGN: one game per line, its chapter as Event, its name as White and Black (imports back as it is). */
export function linesToPgn(reps: { name: string; lines: import('../../shared/types').Line[] }[]): string {
  const out: string[] = [];
  for (const r of reps) {
    for (const l of r.lines) {
      const fen = l.fen && l.fen !== START_FEN ? l.fen : undefined;
      const tags: [string, string][] = [['Event', r.name], ['Site', 'Traynsko'], ['White', l.white || '?'], ['Black', l.black || '?'], ['Result', '*']];
      if (fen) tags.push(['SetUp', '1'], ['FEN', fen]);
      const c = new Chess(fen ?? START_FEN);
      const parts: string[] = [];
      l.uci.split(' ').filter(Boolean).forEach((u, i) => {
        const no = c.moveNumber(), turn = c.turn();
        const m = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
        if (turn === 'w') parts.push(`${no}.`); else if (i === 0) parts.push(`${no}...`);
        parts.push(m.san);
      });
      parts.push('*');
      out.push(tags.map(([k, v]) => `[${k} "${esc(v)}"]`).join('\n') + '\n\n' + parts.join(' '));
    }
  }
  return out.join('\n\n') + '\n';
}

/** A percentage for a PGN comment: «41 %», «3,5 %». */
const pctText = (x: number) => {
  const v = x * 100;
  return `${v >= 10 || v === 0 ? Math.round(v) : v.toFixed(1).replace('.', ',')} %`;
};

/**
 * «Variantes no consideradas» as a PGN database: one game per brecha or grieta, from the start of the line to the
 * opponent's move the repertoire does not cover, with what the databases say in a comment and the moves the
 * repertoire plays there instead as variations. Ready for ChessBase or a Lichess study.
 */
export function gapsToPgn(gaps: Gap[], title: string): string {
  const today = new Date();
  const date = `${today.getFullYear()}.${String(today.getMonth() + 1).padStart(2, '0')}.${String(today.getDate()).padStart(2, '0')}`;
  return gaps.flatMap((g, k) => {
    try {
    const level = g.level === 'brecha' ? 'Brecha' : 'Grieta';
    const start = g.start && g.start.split(' ').slice(0, 4).join(' ') !== START_FEN.split(' ').slice(0, 4).join(' ') ? g.start : undefined;
    const c = start ? new Chess(start) : new Chess();
    const parts: string[] = [];
    const num = () => Number(c.fen().split(' ')[5]);
    let first = true;
    for (const u of g.path) {
      const white = c.turn() === 'w';
      const n = num();
      const m = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
      if (white) parts.push(`${n}.`); else if (first) parts.push(`${n}...`);
      parts.push(m.san);
      first = false;
    }
    // the opponent's move the repertoire does not cover, then what the repertoire plays there instead
    const before = c.fen();
    const white = c.turn() === 'w';
    const n = num();
    const gap = c.move({ from: g.uci.slice(0, 2), to: g.uci.slice(2, 4), promotion: g.uci[4] });
    parts.push(white ? `${n}.` : `${n}...`, gap.san);
    const stats = [
      g.masters?.games ? `maestros ${pctText(g.masters.share)} (${g.masters.games.toLocaleString('es-ES')} partidas)` : '',
      g.lichess?.games ? `Lichess ${pctText(g.lichess.share)} (${g.lichess.games.toLocaleString('es-ES')} partidas)` : '',
      g.thin ? 'pocas partidas' : '',
    ].filter(Boolean).join(' · ');
    const cover = g.covered.map((x) => `${x.label}${x.share !== null ? ` (${pctText(x.share)})` : ''}`).join(', ');
    parts.push(`{${level}: ${stats}.${cover ? ` El repertorio cubre ${cover}.` : ''}}`);
    for (const x of g.covered) {
      const alt = new Chess(before);
      const m = alt.move({ from: x.uci.slice(0, 2), to: x.uci.slice(2, 4), promotion: x.uci[4] });
      parts.push(`(${white ? `${n}.` : `${n}...`} ${m.san} {En el repertorio})`);
    }
    parts.push('*');
    const tags: [string, string][] = [
      ['Event', `${title} · ${level} ${k + 1}: ${g.label}`],
      ['Site', 'Traynsko'],
      ['Date', date],
      ['Round', String(k + 1)],
      ['White', g.color === 'w' ? 'Repertorio' : 'Rival'],
      ['Black', g.color === 'b' ? 'Repertorio' : 'Rival'],
      ['Result', '*'],
      ['Annotator', 'Traynsko · Variantes no consideradas'],
    ];
    if (start) tags.push(['SetUp', '1'], ['FEN', start]);
    const lines: string[] = [];
    let cur = '';
    for (const p of parts.filter(Boolean)) {
      if (cur && (cur + ' ' + p).length > 80) { lines.push(cur); cur = p; }
      else cur = cur ? cur + ' ' + p : p;
    }
    if (cur) lines.push(cur);
    // no double quotes inside a tag: some readers do not take them even escaped
    return [tags.map(([t, v]) => `[${t} "${esc(v.replace(/"/g, "'"))}"]`).join('\n') + '\n\n' + lines.join('\n') + '\n'];
    } catch {
      return [];   // a move that no longer replays: that one is left out
    }
  }).join('\n');
}

/** Saves text as a file in the device's downloads. */
export function saveFile(name: string, text: string, type = 'application/x-chess-pgn') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
