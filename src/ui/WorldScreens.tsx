import { useEffect, useState } from 'preact/hooks';
import { LineViewer, type ViewerStart } from './LineViewer';
import type { AttemptLog } from '../../shared/netero';
import type { CoverageSettings, GameRecord, GameSummary, Line, OwnEdit, PublicWorld, Repertoire, ShareInfo } from '../../shared/types';
import type { Depuration, Gap } from '../../shared/coverage';
import { GameList, fmtPts, scoreLine } from './GameList';
import { GameViewer } from './GameViewer';
import { Icon, useAfterPaint } from './parts';
import { LineManager } from './LineManager';
import type { Picks } from '../lib/picks';
import { api, type CoveragePatch, type OrderPatch } from '../lib/api';
import { gamesToPgn } from '../lib/pgnOut';
import { Emblem } from './Emblem';
import { MemberTools, ShareSheet } from './Sharing';
import { LineBoardSheet, LineEditSheet, OwnTools, withLines, type LineAction, type SaveAll } from './OwnEditor';
import { DepurationBar, GapsPanel, answerLine } from './Gaps';
import type { DepJob } from '../lib/depuration';
import { OrderPanel } from './OrderPanel';
import type { OrderSettings } from '../../shared/order';
import { tr, tx } from '../lib/i18n';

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
          <span class="eyebrow">{tr('Registro de {0}', player)}</span>
          <h1>{tr('Partidas')}</h1>
          <p class="lede">{tr('Cada partida que guardas queda aquí, en cualquier dispositivo donde entres con tu cuenta (o con el mismo nombre). Ábrela para repasarla jugada a jugada.')}</p>
        </div>
        {games && games.length > 0 && <button type="button" class="btn ghost" onClick={downloadAll}><Icon name="download" size={18} />{tr('Descargar todo')}</button>}
      </header>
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
        <GameList games={games} onOpen={openGame} empty={<><h2>{tr('Aún no hay partidas')}</h2><p>{tr('Al terminar una partida pulsa «Guardar» y aparecerá aquí.')}</p></>} />
      )}
      {open && (
        <GameViewer
          game={open}
          boardTheme={boardTheme}
          toast={toast}
          onClose={() => setOpen(null)}
          onDelete={async () => {
            try { await api.deleteMyGame(token, open.id, player); setOpen(null); toast(tr('Partida borrada.')); load(); }
            catch (e: any) { toast(e.message, 'bad'); }
          }}
        />
      )}
    </div>
  );
}

/* ---------------- Biblioteca: the open repertoire, its lines and chapters ---------------- */

export function LibraryScreen({ world, reps, loaded, picks, onPicks, toast, lineOrder, orderAt, onLineOrder, onRestartOrder, isMaster, onOpenMaster, own, onSaveAll, onRenameOwn, onDeleteOwn, onSetCopyable, share, room, onCopy, onLeave, onAuthError, autoImport, onAutoImportDone, boardTheme, coords, coverage, onCoverage, order, onOrder, dep, job, onDepurate, attempts, explorer }: {
  /** Progreso's attempts by line (account only): the Forja's embers */
  attempts: AttemptLog | null;
  /** the opening explorer («Cristalizar PGN»): the sign-in's Lichess token and the repertoire's session */
  explorer: { token: string | null; session: string };
  world: PublicWorld; reps: Repertoire[]; loaded: boolean; picks: Picks | null; onPicks(p: Picks): void; toast(t: string, k?: 'info' | 'good' | 'bad'): void;
  lineOrder: 'random' | 'ordered'; orderAt: string | undefined; onLineOrder(v: 'random' | 'ordered'): void; onRestartOrder(): void;
  isMaster: boolean; onOpenMaster(): void;
  /** present when the player may edit it: its creator (who also shares it) or a collaborator */
  own: OwnEdit | null; onSaveAll: SaveAll; onRenameOwn(name: string): Promise<boolean>; onDeleteOwn(): Promise<void>; onSetCopyable(v: boolean): Promise<boolean>;
  /** present when it is shared with the player: whose it is, and whether lines may be copied */
  share: ShareInfo | null; room: boolean; onCopy(name: string, pick: Record<string, string[]>): Promise<boolean>; onLeave(): Promise<void>;
  onAuthError(e: unknown): boolean;
  boardTheme: string; coords: boolean;
  autoImport: boolean; onAutoImportDone(): void;
  /** «Variantes no consideradas» (everyone sees them; `canEdit`: the owner and the master change them) */
  coverage: CoverageSettings | null; onCoverage(patch: CoveragePatch): Promise<boolean>;
  /** «Orden indistinto» (changed by the owner and the master) */
  order: OrderSettings | null; onOrder(patch: OrderPatch): Promise<boolean>;
  /** the last «Depuración» (undefined: loading), the one running (if it is this repertoire's), and starting one */
  dep: Depuration | null | undefined; job: DepJob | null; onDepurate(): void;
}) {
  // the panels below the lines (depuración, variantes, orden) come one frame later: the top shows at once
  const painted = useAfterPaint();
  /** `at`: the viewer's cursor (where to branch off or trim) */
  const [edit, setEdit] = useState<{ action: LineAction; repId: string; lineId: string; at?: number } | null>(null);
  /** the viewer of lines */
  const [viewer, setViewer] = useState<ViewerStart | null>(null);
  const [answer, setAnswer] = useState<Gap | null>(null);
  const answerRep = answer ? reps.find((r) => answer.repIds.includes(r.id) && r.color === answer.color) ?? reps.find((r) => r.color === answer.color) : undefined;
  const hasLines = reps.some((r) => r.lines.length > 0);
  const [undo, setUndo] = useState<{ repId: string; lines: Line[]; title: string } | null>(null);
  const [sharing, setSharing] = useState(false);
  useEffect(() => { if (!undo) return; const t = setTimeout(() => setUndo(null), 12000); return () => clearTimeout(t); }, [undo]);
  const editRep = edit ? reps.find((r) => r.id === edit.repId) : undefined;
  const editLine = editRep?.lines.find((l) => l.id === edit!.lineId);

  return (
    <div class="page-inner">
      <header class="page-head">
        <div>
          <span class="eyebrow">{world.tournament ? tr('Preparación de torneo') : own?.creator ? tr('Tu repertorio') : share ? tr('De {0}', share.ownerName) : tr('Repertorio abierto')}</span>
          <h1>{tr('Biblioteca')}</h1>
          <p class="lede">{tr('Elige qué líneas entrenas y ordénalas en tus propios conjuntos.')}{own ? (own.creator ? tr(' Aquí también lo editas y lo compartes.') : tr(' Colaboras en él: aquí también lo editas.')) : ''}</p>
        </div>
        {isMaster && <button type="button" class="btn ghost" onClick={onOpenMaster}>{tx('{0}Gestionar en la Sala', <span class="star">★</span>)}</button>}
      </header>

      <section class="panel lib-current" style={{ '--h': world.hue } as any} aria-label={tr('Líneas de {0}', world.name)}>
        <div class="lib-head">
          <Emblem emblem={world.emblem} hue={world.hue} size={52} />
          <div class="lib-id">
            <span class="eyebrow">{tr('Abierto ahora')}</span>
            <span class="lib-name">{world.name}</span>
            {world.subtitle && <span class="lib-sub">{world.subtitle}</span>}
          </div>
        </div>
        {own && loaded && (
          <OwnTools worldName={world.name} reps={reps} own={own} autoImport={autoImport} onAutoImportDone={onAutoImportDone} explorer={explorer}
            onSaveAll={onSaveAll} onRename={onRenameOwn} onDelete={onDeleteOwn} onShare={() => setSharing(true)} toast={toast} boardTheme={boardTheme} coords={coords} />
        )}
        {share && loaded && <MemberTools share={share} worldName={world.name} reps={reps} room={room} onCopy={onCopy} onLeave={onLeave} />}
        {undo && (
          <p class="notice gold undo-bar">{tr('Línea «{0}» borrada.', undo.title)}
            <button type="button" class="btn ghost small" onClick={async () => { const u = undo; setUndo(null); if (reps.some((r) => r.id === u.repId) && await onSaveAll(withLines(reps, u.repId, u.lines))) toast(tr('Línea recuperada.'), 'good'); }}>{tr('Deshacer')}</button>
          </p>
        )}
        {!loaded || !picks ? (
          <div class="loading"><div class="spinner" />{tr('Cargando las líneas…')}</div>
        ) : reps.length === 0 || reps.every((r) => r.lines.length === 0) ? (
          own ? null : <p class="help">{isMaster ? tr('Aún no hay capítulos: sube un PGN desde la Sala del maestro.') : tr('Todavía no hay líneas en este repertorio.')}</p>
        ) : (
          <LineManager worldId={world.id} reps={reps} picks={picks} onChange={onPicks} toast={toast} lineOrder={lineOrder} orderAt={orderAt} onLineOrder={onLineOrder} onRestartOrder={onRestartOrder}
            onEditLine={own ? (action, v) => setEdit({ action, repId: v.rep.id, lineId: v.line.id }) : undefined} canMove={reps.length > 1} canRank={!world.tournament} stats={dep?.stats ?? null} attempts={attempts}
            onOpenLine={(v, ply) => setViewer({ repId: v.rep.id, lineId: v.line.id, ply })} />
        )}
      </section>
      {/* a tournament's preparation is what the player chose for their rivals: its gaps are on purpose */}
      {coverage && loaded && hasLines && painted && !world.tournament && (
        <>
          <DepurationBar reps={reps} settings={coverage} dep={dep} job={job} onDepurate={onDepurate} />
          <GapsPanel reps={reps} settings={coverage} dep={dep} onSettings={onCoverage}
            onAnswer={own ? (g) => setAnswer(g) : undefined} boardTheme={boardTheme} coords={coords} toast={toast} title={world.name} />
          <OrderPanel reps={reps} order={order} coverage={coverage} onOrder={onOrder} />
        </>
      )}
      {viewer && loaded && hasLines && (
        <LineViewer reps={reps} free={!!world.tournament} start={viewer} boardTheme={boardTheme} coords={coords} active={!edit && !answer && !sharing} attempts={attempts}
          onEdit={own ? (action, repId, lineId, at) => setEdit({ action, repId, lineId, at }) : undefined} onClose={() => setViewer(null)} />
      )}
      {answer && answerRep && own && (
        <LineBoardSheet mode={{ kind: 'answer', rep: answerRep, line: { ...answerLine(answer), white: `Respuesta a ${answer.label}` } }} reps={reps} own={own}
          onClose={() => setAnswer(null)} onSaveAll={onSaveAll} toast={toast} boardTheme={boardTheme} coords={coords} />
      )}
      {edit && editRep && editLine && own && (edit.action === 'extend' || edit.action === 'branch') && (
        <LineBoardSheet mode={{ kind: edit.action, rep: editRep, line: editLine, at: edit.at }} reps={reps} own={own} onClose={() => setEdit(null)} onSaveAll={onSaveAll} toast={toast} boardTheme={boardTheme} coords={coords} />
      )}
      {edit && editRep && editLine && edit.action !== 'extend' && edit.action !== 'branch' && (
        <LineEditSheet free={!!world.tournament} action={edit.action} rep={editRep} line={editLine} at={edit.at} reps={reps} onClose={() => setEdit(null)} onSaveAll={onSaveAll}
          onDeleted={(r, before, title) => setUndo({ repId: r.id, lines: before, title })} />
      )}
      {sharing && own?.creator && (
        <ShareSheet name={world.name} copyable={own.copyable} onCopyable={onSetCopyable} onClose={() => setSharing(false)} toast={toast} onAuthError={onAuthError}
          ops={{ list: () => api.mine.members(world.id), invite: (u) => api.mine.invite(world.id, u), remove: (id) => api.mine.removeMember(world.id, id) }} />
      )}
    </div>
  );
}
