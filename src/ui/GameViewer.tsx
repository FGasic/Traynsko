import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Api } from 'chessground/api';
import type { Key } from 'chessground/types';
import { Chess } from 'chess.js';
import { Board } from './Board';
import { Hitos, hitosFrom, type Hito } from './Hitos';
import { AnalyseActions, BotAvatar, Icon } from './parts';
import { evText, SignMark, signShape, type Mark } from './signs';
import { botById } from '../lib/bots';
import type { GameRecord } from '../../shared/types';
import { keptMark } from '../../shared/review';
import { label } from '../lib/review';
import { gameToPgn, lichessAnalysis } from '../lib/pgnOut';
import { fmtClock } from '../lib/clock';
import { START_FEN } from '../lib/pgn';
import { tr, tx, locale } from '../lib/i18n';

interface Props {
  game: GameRecord;
  boardTheme: string;
  onClose(): void;
  onDelete?(): void;
  /** «Analizar con Trayner» (the player's own games) */
  onAnalyse?(): void;
  toast(text: string, kind?: 'info' | 'good' | 'bad'): void;
}

interface Ply { fen: string; san: string; from: Key; to: Key; check: boolean; clock: number }

export const outcomeOf = (g: Pick<GameRecord, 'result' | 'userColor'>): 'win' | 'loss' | 'draw' =>
  g.result === '1/2-1/2' ? 'draw' : (g.result === '1-0') === (g.userColor === 'w') ? 'win' : 'loss';

export const variantName = (g: Pick<GameRecord, 'lineWhite' | 'lineBlack'>) =>
  [g.lineWhite, g.lineBlack].filter((s) => s && s !== '?').join(' · ') || tr('Sin nombre');

export function GameViewer({ game, boardTheme, onClose, onDelete, onAnalyse, toast }: Props) {
  const cg = useRef<Api | null>(null);
  const startFen = game.startFen ?? START_FEN;
  const plies = useMemo<Ply[]>(() => {
    const c = new Chess(startFen);
    const out: Ply[] = [];
    for (let i = 0; i < game.sans.length; i++) {
      try {
        const m = c.move(game.sans[i]);
        out.push({ fen: c.fen(), san: m.san, from: m.from as Key, to: m.to as Key, check: c.inCheck(), clock: game.clocks[i] ?? 0 });
      } catch { break; }
    }
    return out;
  }, [game.id]);
  const [idx, setIdx] = useState(plies.length - 1);
  const [ready, setReady] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  /** the sign of a move, if the game was reviewed: a tick on the player's good ones */
  const rv = game.review;
  const markAt = (i: number): Mark | null => (rv && plies[i] ? keptMark(rv, i, plies[i].fen.split(' ')[1] !== game.userColor) : null);

  /** the moves with a sign, in order */
  const hitos = useMemo<Hito[]>(() => Object.entries(rv?.sg ?? {}).map(([k, sign]) => ({ i: Number(k), sign })).filter(({ i }) => plies[i]).sort((a, b) => a.i - b.i)
    .map(({ i, sign }) => ({ i, sign, mine: plies[i].fen.split(' ')[1] !== game.userColor, name: label(plies[i - 1]?.fen ?? startFen, plies[i].san) })), [rv, plies]);

  const go = (i: number) => setIdx(Math.max(-1, Math.min(plies.length - 1, i)));

  useEffect(() => {
    const api = cg.current;
    if (!api) return;
    const p = idx >= 0 ? plies[idx] : null;
    const fen = p ? p.fen : startFen;
    const turn = fen.split(' ')[1] === 'w' ? 'white' : 'black';
    api.set({ fen, lastMove: p ? [p.from, p.to] : undefined, check: p?.check ? turn : false, turnColor: turn });
    const mark = markAt(idx);
    api.setAutoShapes(p && mark ? [signShape(p.to, mark)] : []);
    // keep the current move visible by scrolling the list itself; scrollIntoView would also scroll the sheet
    // and, on a phone, push the board out of sight
    const list = listRef.current;
    const cur = list?.querySelector<HTMLElement>('.mv.current');
    if (list && !cur) list.scrollTop = 0;
    else if (list && cur) {
      const lr = list.getBoundingClientRect(), cr = cur.getBoundingClientRect();
      if (cr.top < lr.top + 4) list.scrollTop -= lr.top + 4 - cr.top;
      else if (cr.bottom > lr.bottom - 4) list.scrollTop += cr.bottom - (lr.bottom - 4);
    }
  }, [idx, ready, rv]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') { go(idx - 1); e.preventDefault(); }
      else if (e.key === 'ArrowRight') { go(idx + 1); e.preventDefault(); }
      else if (hitos.length && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { const h = hitosFrom(hitos, idx), to = e.key === 'ArrowUp' ? h.prev : h.next; if (to) go(to.i); e.preventDefault(); }
      else if (e.key === 'Home') go(-1);
      else if (e.key === 'End') go(plies.length - 1);
      else if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [idx, hitos]);

  const pgn = gameToPgn(game);
  const o = outcomeOf(game);
  const bot = botById(game.botId);
  const firstNo = Number(startFen.split(' ')[5]) || 1;
  const blackFirst = startFen.split(' ')[1] === 'b';

  async function copy() {
    try { await navigator.clipboard.writeText(pgn); toast(tr('PGN copiado.'), 'good'); }
    catch { toast(tr('No se pudo copiar. Usa «Descargar PGN».'), 'bad'); }
  }
  function download() {
    const blob = new Blob([pgn], { type: 'application/x-chess-pgn' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${variantName(game).replace(/[^\w\- .·]+/g, '').slice(0, 60) || 'partida'}.pgn`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  // rows of the move list
  const rows: { no: number; w?: number; b?: number }[] = [];
  plies.forEach((_, i) => {
    const ply = i + (blackFirst ? 1 : 0);
    const no = firstNo + Math.floor(ply / 2);
    if (ply % 2 === 0) rows.push({ no, w: i });
    else { if (!rows.length || rows[rows.length - 1].b !== undefined || rows[rows.length - 1].no !== no) rows.push({ no }); rows[rows.length - 1].b = i; }
  });
  const cls = (i?: number) => (i === undefined ? '' : `${i < game.linePlies ? 'line' : 'free'} ${i === idx ? 'current' : ''}`);
  const date = new Date(game.date);
  const cell = (i?: number) => {
    const mark = i === undefined ? null : markAt(i);
    return <button type="button" class={`mv ${cls(i)}`} onClick={() => i !== undefined && go(i)}>{i !== undefined && plies[i].san}{mark && <SignMark of={mark} title />}{rv && i !== undefined && i >= rv.from && <span class="rv-ev">{evText(rv.ev[i - rv.from])}</span>}</button>;
  };

  return (
    <div class="viewer-backdrop" role="dialog" aria-label={tr('Partida guardada')}>
      <div class={`viewer ${hitos.length ? 'signed' : ''}`}>
        <header class="viewer-head">
          <button type="button" class="icon-btn" aria-label={tr('Cerrar')} onClick={onClose}><Icon name="x" size={22} /></button>
          <div class="viewer-title">
            <span class="eyebrow">{game.lineEvent || game.repName}</span>
            <h2>{variantName(game)}</h2>
            <span class="viewer-meta">
              {game.playerName} {game.userColor === 'w' ? tr('(blancas)') : tr('(negras)')} {tr('vs {0} · {1} · {2}', game.botName, date.toLocaleDateString(locale(), { day: 'numeric', month: 'long' }), game.timeControl.replace(/^(\d+)\+/, (_, s) => `${Number(s) / 60}+`))}
            </span>
          </div>
          <span class={`result-chip ${o}`}>{o === 'win' ? tr('Victoria') : o === 'loss' ? tr('Derrota') : tr('Tablas')} · {game.result.replace('1/2-1/2', '½–½')}</span>
        </header>
        <div class="viewer-body">
          <div class="viewer-board">
            <div class="board-area">
              <Board theme={boardTheme} coords config={{ viewOnly: true, fen: startFen, orientation: game.userColor === 'w' ? 'white' : 'black' }} onReady={(api) => { cg.current = api; setReady(true); }} />
            </div>
            <div class="viewer-nav">
              <button type="button" class="nav-btn" aria-label={tr('Inicio')} disabled={idx < 0} onClick={() => go(-1)}>⏮</button>
              <button type="button" class="nav-btn" aria-label={tr('Anterior')} disabled={idx < 0} onClick={() => go(idx - 1)}>◀</button>
              <span class="nav-pos">{idx + 1}/{plies.length}{idx >= 0 && <em> · {fmtClock(plies[idx].clock)}</em>}</span>
              <button type="button" class="nav-btn" aria-label={tr('Siguiente')} disabled={idx >= plies.length - 1} onClick={() => go(idx + 1)}>▶</button>
              <button type="button" class="nav-btn" aria-label={tr('Final')} disabled={idx >= plies.length - 1} onClick={() => go(plies.length - 1)}>⏭</button>
            </div>
            <Hitos list={hitos} at={idx} onGo={go} />
          </div>
          <aside class="viewer-side">
            <div class="viewer-facts">
              <div class="fact"><BotAvatar bot={bot} size={34} /><span><b>{game.botName}</b><em>{tr(bot.styleLabel)} · ≈{game.botElo}</em></span></div>
              <div class="fact"><span><b>{game.lineErrors}</b><em>{tr('errores en la línea')}</em></span></div>
              <div class="fact"><span><b>{Math.ceil(game.linePlies / 2)}</b><em>{tr('jugadas de línea')}</em></span></div>
              <div class="fact"><span><b>{game.termination ? tr(game.termination) : '—'}</b><em>{tr('final')}</em></span></div>
            </div>
            <div class="moves viewer-moves" ref={listRef}>
              {rows.map((r) => (
                <div class="move-row">
                  <span class="mno">{r.no}.</span>
                  {r.w === undefined ? <span class="mv">…</span> : cell(r.w)}
                  {cell(r.b)}
                </div>
              ))}
            </div>
            <div class="legend">{tx('{0}Línea de repertorio{1}Partida libre', <span class="lg lg-line" />, <span class="lg lg-free" />)}</div>
            <div class="viewer-analyse"><AnalyseActions lichess={lichessAnalysis(game, idx + 1)} onAnalyse={onAnalyse} /></div>
            <div class="viewer-actions">
              <button type="button" class="btn ghost small" onClick={download}><Icon name="download" size={16} />{tr('PGN')}</button>
              <button type="button" class="btn ghost small" onClick={copy}><Icon name="copy" size={16} />{tr('Copiar')}</button>
              {onDelete && !confirmDel && <button type="button" class="btn ghost small" onClick={() => setConfirmDel(true)}><Icon name="trash" size={16} /></button>}
            </div>
            {onDelete && confirmDel && (
              <div class="confirm">
                <span>{tr('¿Borrar esta partida del registro?')}</span>
                <button type="button" class="btn danger small" onClick={onDelete}>{tr('Borrar')}</button>
                <button type="button" class="btn ghost small" onClick={() => setConfirmDel(false)}>{tr('No')}</button>
              </div>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}
