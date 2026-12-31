import { useEffect, useRef, useState } from 'preact/hooks';
import type { Ref } from 'preact';
import type { GameSummary } from '../../shared/types';
import { GameList, fmtPts, scoreLine } from './GameList';
import { Icon } from './parts';
import { api } from '../lib/api';
import { gamesToPgn } from '../lib/pgnOut';
import { tr } from '../lib/i18n';

/** Games shown until «Ver todas». */
const LATEST = 5;

export interface MyGamesProps {
  token: string; player: string; refreshKey: number;
  toast(t: string, k?: 'info' | 'good' | 'bad'): void; onAuthError(e: unknown): boolean;
  /** opens one in the viewer */
  onOpen(id: string): void;
}

/**
 * «Mis partidas»: the player's log, the last section of the Atlas. It is read when the page gets near it, or at once
 * with `now` (the parchment at the top), so that it never slows down the opening of the Atlas.
 */
export function MyGames({ token, player, refreshKey, toast, onAuthError, onOpen, now, sectionRef }: MyGamesProps & { now: boolean; sectionRef: Ref<HTMLElement> }) {
  const [games, setGames] = useState<GameSummary[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [near, setNear] = useState(false);
  const mark = useRef<HTMLDivElement>(null);
  const wanted = near || now;

  useEffect(() => {
    if (wanted || !mark.current) return;
    if (typeof IntersectionObserver === 'undefined') { setNear(true); return; }
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) setNear(true); }, { root: mark.current.closest('.screen'), rootMargin: '600px 0px' });
    io.observe(mark.current);
    return () => io.disconnect();
  }, [wanted]);

  const load = () => {
    setErr(null);
    api.myGames(token, player).then(setGames).catch((e) => { if (!onAuthError(e)) setErr(e.message); });
  };
  useEffect(() => { if (wanted) load(); }, [wanted, token, player, refreshKey]);

  async function downloadAll() {
    if (!games?.length) return;
    try {
      const full = await Promise.all(games.map((g) => api.game(token, g.id)));
      const blob = new Blob([gamesToPgn(full)], { type: 'application/x-chess-pgn' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = `Traynsko - ${player}.pgn`;
      document.body.appendChild(a); a.click(); a.remove();
    } catch (e: any) { toast(e.message, 'bad'); }
  }

  const s = games ? scoreLine(games) : null;
  return (
    <section class="panel my-games" ref={sectionRef} tabIndex={-1} aria-label={tr('Mis partidas')}>
      <div ref={mark} class="panel-head">
        <h2 class="section-title">{tr('Mis partidas')}</h2>
        {games && games.length > 0 && <button type="button" class="btn ghost small" onClick={downloadAll}><Icon name="download" size={16} />{tr('Descargar todo')}</button>}
      </div>
      {err && <p class="notice bad">{err} <button type="button" class="btn ghost small" onClick={load}>{tr('Reintentar')}</button></p>}
      {!games && !err && <div class="loading"><div class="spinner" />{tr('Cargando tu registro…')}</div>}
      {games && s && games.length > 0 && (
        <div class="tally">
          <div><b>{games.length}</b><span>{tr('partidas')}</span></div>
          <div><b>{fmtPts(s.pts)}</b><span>{tr('puntos')}</span></div>
          <div><b>{Math.round((s.perfect / games.length) * 100)}%</b><span>{tr('líneas sin error')}</span></div>
        </div>
      )}
      {games && (
        <GameList games={games} onOpen={onOpen} latest={LATEST} empty={<><h2>{tr('Aún no hay partidas')}</h2><p>{tr('Al terminar una partida pulsa «Guardar» y aparecerá aquí.')}</p></>} />
      )}
    </section>
  );
}
