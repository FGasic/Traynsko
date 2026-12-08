import { Chess } from 'chess.js';
import { fmtClk } from './clock';
import { START_FEN } from './pgn';

import type { GameRecord } from '../../shared/types';
export type { GameRecord };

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
  g.sans.forEach((san, i) => {
    if (turn === 'w') parts.push(`${moveNo}.`);
    else if (i === 0) parts.push(`${moveNo}...`);
    parts.push(san);
    parts.push(`{[%clk ${fmtClk(g.clocks[i] ?? 0)}]}`);
    if (i === g.linePlies - 1) parts.push('{Fin de la línea de repertorio}');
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
