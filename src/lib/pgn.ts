import { Chess } from 'chess.js';

import type { Line } from '../../shared/types';
import { tr } from '../../shared/tr';
export type { Line };

export interface ParseReport {
  lines: Line[];
  trimmedVariations: number;   // games where side variations were removed
  errors: { index: number; name: string; reason: string }[];
}

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export function lineName(l: Pick<Line, 'white' | 'black'>): string {
  return [l.white, l.black].map((s) => s.trim()).filter((s) => s && s !== '?').join(' · ');
}

/** Split a multi-game PGN into raw game texts. */
export function splitGames(text: string): string[] {
  const src = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const games: string[] = [];
  let cur: string[] = [];
  let seenMoves = false;
  for (const raw of src.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('[') && seenMoves) {
      games.push(cur.join('\n'));
      cur = [];
      seenMoves = false;
    }
    if (line && !line.startsWith('[') && !line.startsWith('%')) seenMoves = true;
    cur.push(raw);
  }
  if (cur.some((l) => l.trim())) games.push(cur.join('\n'));
  return games.filter((g) => /\S/.test(g));
}

function headers(game: string): Record<string, string> {
  const h: Record<string, string> = {};
  const re = /^\s*\[(\w+)\s+"((?:[^"\\]|\\.)*)"\s*\]\s*$/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(game))) h[m[1]] = m[2].replace(/\\(.)/g, '$1');
  return h;
}

/** Remove comments, variations, NAGs, move numbers and results; return SAN tokens. */
function mainlineTokens(movetext: string): { tokens: string[]; hadVariations: boolean } {
  let s = movetext.replace(/\{[^}]*\}/g, ' ');           // { comments }
  s = s.replace(/;[^\n]*/g, ' ');                          // ; comments
  let hadVariations = false;
  // strip nested ( variations )
  let out = '';
  let depth = 0;
  for (const ch of s) {
    if (ch === '(') { depth++; hadVariations = true; continue; }
    if (ch === ')') { depth = Math.max(0, depth - 1); continue; }
    if (depth === 0) out += ch;
  }
  s = out.replace(/\$\d+/g, ' ');
  const tokens = s
    .split(/\s+/)
    .map((t) => t.replace(/^\d+\.(\.\.)?/, '').replace(/^\.+/, ''))
    .map((t) => t.replace(/[!?]+$/, '').replace(/[+#]+$/, (x) => x[0]))
    .filter((t) => t && !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(t) && !/^\d+\.*$/.test(t))
    .map((t) => t.replace(/^0-0-0/, 'O-O-O').replace(/^0-0/, 'O-O'));
  return { tokens, hadVariations };
}

function hash(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

export function parseRepertoire(text: string): ParseReport {
  const report: ParseReport = { lines: [], trimmedVariations: 0, errors: [] };
  const seen = new Set<string>();
  splitGames(text).forEach((game, index) => {
    const h = headers(game);
    const name = lineName({ white: h.White ?? '', black: h.Black ?? '' }) || `Partida ${index + 1}`;
    const movetext = game.split('\n').filter((l) => !l.trim().startsWith('[')).join('\n');
    const { tokens, hadVariations } = mainlineTokens(movetext);
    if (hadVariations) report.trimmedVariations++;
    const fen = h.SetUp === '1' && h.FEN ? h.FEN : undefined;
    let chess: Chess;
    try { chess = new Chess(fen ?? START_FEN); } catch { report.errors.push({ index, name, reason: 'FEN inicial no válido' }); return; }
    const uci: string[] = [];
    for (const san of tokens) {
      try {
        const mv = chess.move(san, { strict: false });
        uci.push(mv.from + mv.to + (mv.promotion ?? ''));
      } catch {
        report.errors.push({ index, name, reason: tr('Jugada no válida: {0} (tras {1} medias jugadas)', san, uci.length) });
        return;
      }
    }
    if (uci.length === 0) { report.errors.push({ index, name, reason: tr('La partida no tiene jugadas') }); return; }
    const key = (fen ?? '') + uci.join(' ');
    if (seen.has(key)) return; // exact duplicate line
    seen.add(key);
    report.lines.push({
      id: hash(key + name),
      event: (h.Event ?? '').replace(/^\?$/, ''),
      white: h.White ?? '',
      black: h.Black ?? '',
      ...(fen ? { fen } : {}),
      uci: uci.join(' '),
    });
  });
  return report;
}

/* ---------------- with variations: every variation is a line ---------------- */

/** Movetext as tokens: "(" and ")" around variations, and the moves (comments, NAGs, numbers and results dropped). */
function treeTokens(movetext: string): string[] {
  const s = movetext
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/;[^\n]*/g, ' ')
    .replace(/\$\d+/g, ' ')
    .replace(/[()]/g, (p) => ` ${p} `);
  return s
    .split(/\s+/)
    .map((t) => (t === '(' || t === ')' ? t : t.replace(/^\d+\.(\.\.)?/, '').replace(/^\.+/, '').replace(/[!?]+$/, '').replace(/[+#]+$/, (x) => x[0])))
    .filter((t) => t && !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(t) && !/^\d+\.*$/.test(t))
    .map((t) => t.replace(/^0-0-0/, 'O-O-O').replace(/^0-0/, 'O-O'));
}

interface MoveNode { san: string; kids: MoveNode[] }

/** The game as a tree: the first child of each node is the main continuation, the others its variations. */
function moveTree(tokens: string[]): MoveNode {
  const root: MoveNode = { san: '', kids: [] };
  let cur = root;
  let before: MoveNode | null = null;   // where the last move was played from
  const stack: { cur: MoveNode; before: MoveNode | null }[] = [];
  for (const t of tokens) {
    if (t === '(') { stack.push({ cur, before }); cur = before ?? cur; before = null; continue; }
    if (t === ')') { const s = stack.pop(); if (s) ({ cur, before } = s); continue; }
    let next = cur.kids.find((k) => k.san === t);
    if (!next) { next = { san: t, kids: [] }; cur.kids.push(next); }
    before = cur;
    cur = next;
  }
  return root;
}

export interface TreeReport extends ParseReport {
  /** lines that come from a variation rather than a game's main line */
  fromVariations: number;
}

/**
 * Every line in a PGN, variations included: each end of a variation is a line. Its name is the game's
 * (White, or Event), and the moves where it leaves the main line go in the subtitle: «Aceptada · 5.e3».
 */
export function parseLines(text: string, maxLines = 3000): TreeReport {
  const report: TreeReport = { lines: [], trimmedVariations: 0, errors: [], fromVariations: 0 };
  const seen = new Set<string>();
  splitGames(text).forEach((game, index) => {
    const h = headers(game);
    const white = (h.White ?? '').trim();
    const black = (h.Black ?? '').trim();
    const event = (h.Event ?? '').replace(/^\?$/, '');
    const name = lineName({ white, black }) || event || `Partida ${index + 1}`;
    const movetext = game.split('\n').filter((l) => !l.trim().startsWith('[')).join('\n');
    const fen = h.SetUp === '1' && h.FEN ? h.FEN : undefined;
    let chess: Chess;
    try { chess = new Chess(fen ?? START_FEN); } catch { report.errors.push({ index, name, reason: 'FEN inicial no válido' }); return; }
    const root = moveTree(treeTokens(movetext));
    if (!root.kids.length) { report.errors.push({ index, name, reason: tr('La partida no tiene jugadas') }); return; }
    const uci: string[] = [];
    const devs: string[] = [];
    const visit = (node: MoveNode) => {
      if (report.lines.length >= maxLines) return;
      if (!node.kids.length) {
        const key = (fen ?? '') + uci.join(' ');
        if (seen.has(key)) return;
        seen.add(key);
        if (devs.length) report.fromVariations++;
        const sub = [black && black !== '?' ? black : '', ...devs.slice(-3)].filter(Boolean).join(' · ');
        report.lines.push({
          id: hash(key + name + index),
          event,
          white: white && white !== '?' ? white : event || `Partida ${index + 1}`,
          black: sub,
          ...(fen ? { fen } : {}),
          uci: uci.join(' '),
        });
        return;
      }
      node.kids.forEach((kid, i) => {
        const no = chess.moveNumber(), turn = chess.turn();
        let mv;
        try { mv = chess.move(kid.san, { strict: false }); } catch {
          report.errors.push({ index, name, reason: tr('Jugada no válida: {0} (tras {1} medias jugadas)', kid.san, uci.length) });
          return;
        }
        uci.push(mv.from + mv.to + (mv.promotion ?? ''));
        if (i > 0) devs.push(`${no}${turn === 'w' ? '.' : '...'}${mv.san}`);
        visit(kid);
        if (i > 0) devs.pop();
        uci.pop();
        chess.undo();
      });
    };
    visit(root);
  });
  return report;
}

export { START_FEN };
