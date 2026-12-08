import { useEffect, useState } from 'preact/hooks';
import type { GameRecord, GameSummary, Line, OwnEdit, PublicWorld, Repertoire } from '../../shared/types';
import { GameList, fmtPts, scoreLine } from './GameList';
import { GameViewer } from './GameViewer';
import { Icon } from './parts';
import { LineManager } from './LineManager';
import type { Picks } from '../lib/picks';
import { api } from '../lib/api';
import { gamesToPgn } from '../lib/pgnOut';
import type { KnownWorld, UserSession } from '../lib/prefs';
import { Emblem } from './Emblem';
import { EnterSheet } from './Portal';
import { LineBoardSheet, LineEditSheet, OwnTools, withLines, type LineAction, type SaveAll } from './OwnEditor';

/* ---------------- Partidas: the player's log ---------------- */

export function MyGamesScreen({ token, player, boardTheme, refreshKey, toast, onAuthError }: {
  token: string; player: string; boardTheme: string; refreshKey: number;
  toast(t: string, k?: 'info' | 'good' | 'bad'): void; onAuthError(e: unknown): boolean;
}) {
  const [games, setGames] = useState<GameSummary[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<GameRecord | null>(null);

  const load = () => {
    setErr(null);
    api.myGames(token, player).then(setGames).catch((e) => { if (!onAuthError(e)) setErr(e.message); });
  };
  useEffect(load, [token, player, refreshKey]);

  async function openGame(id: string) {
    try { setOpen(await api.game(token, id)); } catch (e: any) { if (!onAuthError(e)) toast(e.message, 'bad'); }
  }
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
    <div class="page-inner">
      <header class="page-head">
        <div>
          <span class="eyebrow">Registro de {player}</span>
          <h1>Partidas</h1>
          <p class="lede">Cada partida que guardas queda aquí, en cualquier dispositivo donde entres con tu cuenta (o con el mismo nombre). Ábrela para repasarla jugada a jugada.</p>
        </div>
        {games && games.length > 0 && <button type="button" class="btn ghost" onClick={downloadAll}><Icon name="download" size={18} />Descargar todo</button>}
      </header>
      {err && <p class="notice bad">{err} <button type="button" class="btn ghost small" onClick={load}>Reintentar</button></p>}
      {!games && !err && <div class="loading"><div class="spinner" />Cargando tu registro…</div>}
      {games && s && games.length > 0 && (
        <div class="tally">
          <div><b>{games.length}</b><span>partidas</span></div>
          <div><b>{fmtPts(s.pts)}</b><span>puntos</span></div>
          <div><b>{Math.round((s.perfect / games.length) * 100)}%</b><span>líneas sin error</span></div>
        </div>
      )}
      {games && (
        <GameList games={games} onOpen={openGame} empty={<><h2>Aún no hay partidas</h2><p>Al terminar una partida pulsa «Guardar» y aparecerá aquí.</p></>} />
      )}
      {open && (
        <GameViewer
          game={open}
          boardTheme={boardTheme}
          toast={toast}
          onClose={() => setOpen(null)}
          onDelete={async () => {
            try { await api.deleteMyGame(token, open.id, player); setOpen(null); toast('Partida borrada.'); load(); }
            catch (e: any) { toast(e.message, 'bad'); }
          }}
        />
      )}
    </div>
  );
}

/* ---------------- Biblioteca: every repertoire, with the chapters of the open one ---------------- */

export function LibraryScreen({ world, reps, loaded, picks, onPicks, toast, lineOrder, orderAt, onLineOrder, onRestartOrder, isMaster, onOpenMaster, known, onOpen, onEnter, user, signingIn, onLogin, own, onSaveAll, onRenameOwn, onDeleteOwn, autoImport, onAutoImportDone, hideOthers, boardTheme, coords }: {
  world: PublicWorld; reps: Repertoire[]; loaded: boolean; picks: Picks | null; onPicks(p: Picks): void; toast(t: string, k?: 'info' | 'good' | 'bad'): void;
  lineOrder: 'random' | 'ordered'; orderAt: string | undefined; onLineOrder(v: 'random' | 'ordered'): void; onRestartOrder(): void;
  isMaster: boolean; onOpenMaster(): void;
  known: KnownWorld[]; onOpen(k: KnownWorld): void; onEnter(token: string, world: PublicWorld, name: string): void;
  user: UserSession | null; signingIn: boolean; onLogin(returnWorld?: string): void;
  /** present when this repertoire is the player's own: they can edit it */
  own: OwnEdit | null; onSaveAll: SaveAll; onRenameOwn(name: string): Promise<boolean>; onDeleteOwn(): Promise<void>;
  boardTheme: string; coords: boolean;
  autoImport: boolean; onAutoImportDone(): void;
  /** the master's other repertoires are not listed (an account still waiting, or a private repertoire) */
  hideOthers?: boolean;
}) {
  const [all, setAll] = useState<PublicWorld[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [gate, setGate] = useState<PublicWorld | null>(null);
  const [edit, setEdit] = useState<{ action: LineAction; repId: string; lineId: string } | null>(null);
  const [undo, setUndo] = useState<{ repId: string; lines: Line[]; title: string } | null>(null);
  useEffect(() => { if (!undo) return; const t = setTimeout(() => setUndo(null), 12000); return () => clearTimeout(t); }, [undo]);
  const editRep = edit ? reps.find((r) => r.id === edit.repId) : undefined;
  const editLine = editRep?.lines.find((l) => l.id === edit!.lineId);
  const load = () => { setErr(null); api.worlds().then(setAll).catch((e) => setErr(e.message)); };
  useEffect(load, []);

  const others = (all ?? []).filter((w) => w.id !== world.id);
  const knownOf = (id: string) => known.find((k) => k.world.id === id);

  return (
    <div class="page-inner">
      <header class="page-head">
        <div>
          <span class="eyebrow">Todos los repertorios</span>
          <h1>Biblioteca</h1>
          <p class="lede">Elige qué líneas entrenas y ordénalas en tus propios conjuntos. Más abajo, los demás repertorios de tu entrenador.</p>
        </div>
        {isMaster && <button type="button" class="btn ghost" onClick={onOpenMaster}><span class="star">★</span>Gestionar en la Sala</button>}
      </header>

      <section class="panel lib-current" style={{ '--h': world.hue } as any} aria-label={`Líneas de ${world.name}`}>
        <div class="lib-head">
          <Emblem emblem={world.emblem} hue={world.hue} size={52} />
          <div class="lib-id">
            <span class="eyebrow">Abierto ahora</span>
            <span class="lib-name">{world.name}</span>
            {world.subtitle && <span class="lib-sub">{world.subtitle}</span>}
          </div>
        </div>
        {own && loaded && (
          <OwnTools worldName={world.name} reps={reps} own={own} autoImport={autoImport} onAutoImportDone={onAutoImportDone}
            onSaveAll={onSaveAll} onRename={onRenameOwn} onDelete={onDeleteOwn} toast={toast} boardTheme={boardTheme} coords={coords} />
        )}
        {undo && (
          <p class="notice gold undo-bar">Línea «{undo.title}» borrada.
            <button type="button" class="btn ghost small" onClick={async () => { const u = undo; setUndo(null); if (reps.some((r) => r.id === u.repId) && await onSaveAll(withLines(reps, u.repId, u.lines))) toast('Línea recuperada.', 'good'); }}>Deshacer</button>
          </p>
        )}
        {!loaded || !picks ? (
          <div class="loading"><div class="spinner" />Cargando las líneas…</div>
        ) : reps.length === 0 || reps.every((r) => r.lines.length === 0) ? (
          own ? null : <p class="help">{isMaster ? 'Aún no hay capítulos: sube un PGN desde la Sala del maestro.' : 'Tu entrenador todavía no ha subido líneas a este repertorio.'}</p>
        ) : (
          <LineManager worldId={world.id} reps={reps} picks={picks} onChange={onPicks} toast={toast} lineOrder={lineOrder} orderAt={orderAt} onLineOrder={onLineOrder} onRestartOrder={onRestartOrder}
            onEditLine={own ? (action, v) => setEdit({ action, repId: v.rep.id, lineId: v.line.id }) : undefined} canMove={reps.length > 1} />
        )}
      </section>
      {edit && editRep && editLine && own && (edit.action === 'extend' || edit.action === 'branch') && (
        <LineBoardSheet mode={{ kind: edit.action, rep: editRep, line: editLine }} reps={reps} own={own} onClose={() => setEdit(null)} onSaveAll={onSaveAll} toast={toast} boardTheme={boardTheme} coords={coords} />
      )}
      {edit && editRep && editLine && edit.action !== 'extend' && edit.action !== 'branch' && (
        <LineEditSheet action={edit.action} rep={editRep} line={editLine} reps={reps} onClose={() => setEdit(null)} onSaveAll={onSaveAll}
          onDeleted={(r, before, title) => setUndo({ repId: r.id, lines: before, title })} />
      )}

      {!hideOthers && <>
      <h2 class="section-title lib-title">Otros repertorios</h2>
      {err && <p class="notice bad">{err} <button type="button" class="btn ghost small" onClick={load}>Reintentar</button></p>}
      {!all && !err && <div class="loading"><div class="spinner" />Cargando la biblioteca…</div>}
      {all && others.length === 0 && <p class="help">Por ahora no hay más repertorios.</p>}
      {others.length > 0 && (
        <ul class="lib-grid">
          {others.map((w) => {
            const k = knownOf(w.id);
            const ready = !!k && !k.stale;
            return (
              <li>
                <button type="button" class="lib-card" style={{ '--h': w.hue } as any} onClick={() => (ready ? onOpen(k!) : setGate(w))}>
                  <Emblem emblem={w.emblem} hue={w.hue} size={44} />
                  <span class="lc-text">
                    <span class="lc-name">{w.name}</span>
                    {w.subtitle && <span class="lc-sub">{w.subtitle}</span>}
                    <span class="lc-meta">{w.lineCount} {w.lineCount === 1 ? 'línea' : 'líneas'} · {w.repCount} {w.repCount === 1 ? 'capítulo' : 'capítulos'}</span>
                  </span>
                  <span class={`lc-state ${ready ? 'open' : ''}`}>{ready ? 'Abrir' : <><Icon name="lock" size={14} />Clave</>}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      </>}

      {gate && (
        <EnterSheet
          world={gate} message={knownOf(gate.id)?.stale ? `La clave de «${gate.name}» cambió. Escribe la nueva para seguir.` : null}
          onClose={() => setGate(null)} onEnter={(t, w, n) => { setGate(null); onEnter(t, w, n); }}
          user={user} signingIn={signingIn} onLogin={() => onLogin(gate.id)}
        />
      )}
    </div>
  );
}
