/**
 * Repertoires people build themselves: asking for access, «Mis repertorios», adding lines (on the board or from
 * a PGN, with a preview), chapters, and the owner's edits of a line (rename, trim, extend, branch, move, delete).
 * Every save sends the whole repertoire, and the server checks it again.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Chess } from 'chess.js';
import type { Api } from 'chessground/api';
import type { Key } from 'chessground/types';
import type { AccountStatus, Line, OwnEdit, OwnWorld, Repertoire } from '../../shared/types';
import { CrystalSheet } from './Crystal';
import { TourneySheet } from './Tourney';
import { OWN, START_FEN, keptNotes, lineTitleOf, moveLabel, planImport, posKey, problems, walk, type Entry, type ImportItem } from '../../shared/repertoire';
import { parseLines, type TreeReport } from '../lib/pgn';
import { linesToPgn } from '../lib/pgnOut';
import { lineSub, lineTitle } from '../lib/picks';
import { Board, cgColor, destsOf } from './Board';
import { Emblem } from './Emblem';
import { Icon, PieceDot, Segmented } from './parts';
import { MoveGuide } from './MoveGuide';
import { plural } from './format';
import { tr, tx, tl, getLang } from '../lib/i18n';

export type Toast = (t: string, k?: 'info' | 'good' | 'bad') => void;
/** A chapter as it should be saved (`id` starting with 'new' for a new one). */
export interface ChapterDraft { id: string; name: string; color: 'w' | 'b'; lines: Line[] }
/** Save every chapter as it should be, in order. False when it failed (already reported). */
export type SaveAll = (next: ChapterDraft[]) => Promise<boolean>;

/** Every line of the repertoire, as the shared checks want them. */
export const entriesOf = (reps: Repertoire[]): Entry[] => reps.flatMap((r) => r.lines.map((l) => ({ id: `${r.id}:${l.id}`, line: l, color: r.color })));
export const draftsOf = (reps: Repertoire[]): ChapterDraft[] => reps.map((r) => ({ id: r.id, name: r.name, color: r.color, lines: [...r.lines] }));
/** The repertoire with one chapter's lines replaced. */
export const withLines = (reps: Repertoire[], repId: string, lines: Line[]): ChapterDraft[] => draftsOf(reps).map((c) => (c.id === repId ? { ...c, lines } : c));
const lineId = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-5);

/** The repertoire as a PGN file (one game per line: it can be imported again as it is). */
export function downloadPgn(name: string, reps: Repertoire[]) {
  const blob = new Blob([linesToPgn(reps)], { type: 'application/x-chess-pgn' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `${name.replace(/[^\p{L}\p{N} _.-]/gu, '').trim() || tr('Repertorio')}.pgn`;
  document.body.appendChild(a); a.click(); a.remove();
}

export function useEscape(onClose: () => void) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, []);
}

/* ---------------- asking for access ---------------- */

export function AccessPanel({ name, status, request, busy, onSend, onCheck, onLogout }: {
  name: string; status: AccountStatus; request: { message: string } | null; busy: boolean;
  onSend(message: string): void; onCheck(): void; onLogout(): void;
}) {
  const [message, setMessage] = useState('');
  return (
    <section class="panel access-panel" aria-label={tr('Acceso a Traynsko')}>
      {status === 'new' && (
        <form onSubmit={(e) => { e.preventDefault(); onSend(message.trim()); }}>
          <span class="eyebrow">{tr('Solicitud de acceso')}</span>
          <h2>{tr('Hola, {0}', name)}</h2>
          <p class="help">{tr('Traynsko es privado: el maestro aprueba cada cuenta. Envía tu solicitud y entrarás en cuanto la apruebe.')}</p>
          <label class="field-label" for="req-msg">{tr('Mensaje para el maestro (opcional)')}</label>
          <textarea id="req-msg" class="textarea" rows={2} maxLength={OWN.message} placeholder={tr('Tu nombre, tu club…')} value={message} onInput={(e) => setMessage((e.target as HTMLTextAreaElement).value)} />
          <p class="help small">{tr('Tus repertorios son privados, pero el administrador de Traynsko puede verlos para soporte y control de uso.')}</p>
          <div class="row-actions">
            <button type="submit" class="btn primary" disabled={busy}>{busy ? tr('Enviando…') : tr('Enviar solicitud')}</button>
            <button type="button" class="btn ghost" onClick={onLogout}>{tr('Salir')}</button>
          </div>
        </form>
      )}
      {status === 'pending' && (
        <>
          <span class="eyebrow">{tr('Solicitud enviada')}</span>
          <h2>{tr('Pendiente de aprobación')}</h2>
          <p class="help">{tr('Tu solicitud está pendiente. Podrás entrar en cuanto el maestro la apruebe.')}</p>
          {request?.message && <p class="quote">«{request.message}»</p>}
          <div class="row-actions">
            <button type="button" class="btn primary" disabled={busy} onClick={onCheck}>{busy ? tr('Comprobando…') : tr('Comprobar ahora')}</button>
            <button type="button" class="btn ghost" onClick={onLogout}>{tr('Salir')}</button>
          </div>
        </>
      )}
      {(status === 'rejected' || status === 'suspended') && (
        <>
          <span class="eyebrow">{status === 'rejected' ? tr('Solicitud no aprobada') : tr('Acceso suspendido')}</span>
          <h2>{status === 'rejected' ? tr('Tu solicitud no fue aprobada') : tr('Tu acceso está suspendido')}</h2>
          <p class="help">{tr('Habla con tu entrenador si crees que es un error.')}</p>
          <div class="row-actions"><button type="button" class="btn ghost" onClick={onLogout}>{tr('Salir')}</button></div>
        </>
      )}
    </section>
  );
}

/* ---------------- «Mis repertorios» on the cover ---------------- */

export function MyRepertoires({ worlds, limit, currentId, onOpen, onNew }: {
  worlds: OwnWorld[] | null; limit: number; currentId: string | null; onOpen(w: OwnWorld): void; onNew(): void;
}) {
  if (!worlds) return <div class="loading"><div class="spinner" />{tr('Cargando tus repertorios…')}</div>;
  const full = worlds.length >= limit;
  return (
    <section class="mine" aria-label={tr('Mis repertorios')}>
      <div class="mine-head">
        <h2 class="section-title">{tr('Mis repertorios')}</h2>
        <span class="hint-text">{worlds.length}/{limit}</span>
      </div>
      <ul class="world-grid mine-grid">
        {worlds.map((w, i) => (
          <li style={{ '--i': i } as any}>
            <button type="button" class={`world-card ${w.id === currentId ? 'current' : ''}`} style={{ '--h': w.hue } as any} onClick={() => onOpen(w)}>
              <Emblem emblem={w.emblem} hue={w.hue} size={64} />
              <span class="wc-text">
                <span class="wc-name">{w.name}</span>
                <span class="wc-meta"><PieceDot color={w.color} /> {w.color === 'w' ? tr('Blancas') : tr('Negras')} · {plural(w.lineCount, 'línea', 'líneas')}</span>
                {w.tournament && <span class="wc-tourney">{tr('Preparación de torneo')}</span>}
                {!!w.gaps && <span class="wc-gaps" title={tr('Variantes no consideradas: respuestas del rival muy jugadas que tu repertorio no cubre')}>{plural(w.gaps, 'brecha', 'brechas')}</span>}
                <span class="wc-enter">{w.id === currentId ? tr('Continuar') : tr('Entrar')}</span>
              </span>
            </button>
          </li>
        ))}
        {!full && (
          <li style={{ '--i': worlds.length } as any}>
            <button type="button" class="world-card new-card" onClick={onNew}>
              <span class="new-plus" aria-hidden="true"><Icon name="plus" size={30} /></span>
              <span class="wc-text">
                <span class="wc-name">{tr('Nuevo repertorio')}</span>
                <span class="wc-meta">{tr('Sube tus líneas desde un PGN')}</span>
              </span>
            </button>
          </li>
        )}
      </ul>
      {full && <p class="help">{tr('Tienes {0}, el máximo. Si necesitas más, habla con tu entrenador.', plural(limit, 'repertorio', 'repertorios'))}</p>}
    </section>
  );
}

export function NewRepertoireSheet({ onClose, onCreate }: { onClose(): void; onCreate(name: string, color: 'w' | 'b', tournament: boolean): Promise<boolean> }) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<'normal' | 'tournament'>('normal');
  const [color, setColor] = useState<'w' | 'b' | ''>('');
  const [busy, setBusy] = useState(false);
  useEscape(onClose);
  const ok = !!name.trim() && !!color;
  return (
    <div class="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form class="sheet gate" aria-label={tr('Nuevo repertorio')} onSubmit={async (e) => {
        e.preventDefault();
        if (!ok || busy) return;
        setBusy(true);
        if (!(await onCreate(name.trim(), color as 'w' | 'b', kind === 'tournament'))) setBusy(false);
      }}>
        <div class="gate-head"><span class="new-plus" aria-hidden="true"><Icon name="plus" size={26} /></span><div><span class="eyebrow">{tr('Nuevo repertorio')}</span><h2>{name.trim() || tr('Sin nombre')}</h2></div></div>
        <div class="gate-body">
          <span class="field-label">{tr('Tipo')}</span>
          <Segmented id="own-kind" value={kind} options={[{ value: 'normal', label: tr('Repertorio') }, { value: 'tournament', label: tr('Preparación de torneo') }]} onChange={(v) => setKind(v as 'normal' | 'tournament')} />
          <label class="field-label" for="own-name">{tr('Nombre')}</label>
          <input id="own-name" class="input" value={name} maxLength={OWN.name} placeholder={kind === 'tournament' ? tr('Cerrado de MI, diciembre…') : tr('Mi Benko, Negras contra 1.e4…')} autoFocus onInput={(e) => setName((e.target as HTMLInputElement).value)} />
          <span class="field-label">{tr('Juegas con')}</span>
          <Segmented id="own-color" value={color as any} options={[{ value: 'w', label: tr('Blancas') }, { value: 'b', label: tr('Negras') }]} onChange={(v) => setColor(v as 'w' | 'b')} />
          <p class="help">{kind === 'tournament'
            ? tr('Para practicar antes de una ronda: varias defensas juntas, sin contradicciones que resolver. Subes un PGN con lo que juegan tus rivales y de cada partida queda una línea corta, desde la que juegas la posición.')
            : tr('Después añades sus líneas desde un PGN: cada partida y cada variante es una línea. Hasta {0} líneas.', OWN.lines)}</p>
        </div>
        <div class="sheet-foot">
          <button type="button" class="btn ghost" onClick={onClose}>{tr('Cancelar')}</button>
          <button type="submit" class="btn primary" disabled={!ok || busy}>{busy ? tr('Creando…') : tr('Crear repertorio')}</button>
        </div>
      </form>
    </div>
  );
}

/* ---------------- the owner's tools in the Biblioteca ---------------- */

export function OwnTools({ worldName, reps, own, autoImport, onAutoImportDone, onSaveAll, onRename, onDelete, onShare, toast, boardTheme, coords, explorer }: {
  worldName: string; reps: Repertoire[]; own: OwnEdit; autoImport: boolean; onAutoImportDone(): void;
  onSaveAll: SaveAll; onRename(name: string): Promise<boolean>; onDelete(): Promise<void>; onShare(): void; toast: Toast;
  boardTheme: string; coords: boolean;
  /** the opening explorer for «Cristalizar PGN» (the sign-in's Lichess token and the repertoire's session) */
  explorer: { token: string | null; session: string };
}) {
  const total = reps.reduce((n, r) => n + r.lines.length, 0);
  const [adding, setAdding] = useState<'board' | 'pgn' | null>(null);
  const [menu, setMenu] = useState(false);
  useEffect(() => { if (autoImport) { setAdding('pgn'); onAutoImportDone(); } }, [autoImport]);
  return (
    <>
      <div class="own-bar">
        <span class="own-count" title={tr('Líneas de este repertorio')}>{tx('{0}/{1} líneas', <b>{total}</b>, own.limit)}</span>
        <span class="own-actions">
          <button type="button" class="btn primary small" onClick={() => setAdding(total ? 'board' : 'pgn')}><Icon name="plus" size={16} />{tr('Añadir líneas')}</button>
          {own.creator && <button type="button" class="btn ghost small" onClick={onShare}><Icon name="people" size={16} />{tr('Compartir')}</button>}
          <button type="button" class="btn ghost small" onClick={() => setMenu(true)}><Icon name="edit" size={16} />{tr('Repertorio')}</button>
        </span>
      </div>
      {total === 0 && (
        <div class="own-empty">
          <p>{tr('Tu repertorio aún no tiene líneas.')}</p>
          <p class="help">{own.tournament ? tr('Sube un PGN con una partida por cada cosa que juegan tus rivales: de cada una queda una línea corta. Antes de guardar las verás todas.') : tr('Súbelas desde un PGN (cada partida y cada variante es una línea) o juégalas en el tablero. Antes de guardar verás cuáles entran.')}</p>
        </div>
      )}
      {adding && (
        <AddLinesSheet tab={adding} onTab={setAdding} reps={reps} own={own} onClose={() => setAdding(null)} onSaveAll={onSaveAll} toast={toast} boardTheme={boardTheme} coords={coords} explorer={explorer} />
      )}
      {menu && (
        <RepertoireSheet name={worldName} reps={reps} own={own} onClose={() => setMenu(false)} onSaveAll={onSaveAll} toast={toast}
          onRename={async (n) => { if (await onRename(n)) setMenu(false); }} onDelete={onDelete} />
      )}
    </>
  );
}

/* ---------------- the repertoire: name, chapters, export, delete ---------------- */

function RepertoireSheet({ name, reps, own, onClose, onRename, onDelete, onSaveAll, toast }: {
  name: string; reps: Repertoire[]; own: OwnEdit; onClose(): void; onRename(n: string): void; onDelete(): Promise<void>; onSaveAll: SaveAll; toast: Toast;
}) {
  const [v, setV] = useState(name);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [dropping, setDropping] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [newColor, setNewColor] = useState<'w' | 'b'>(own.color);
  useEscape(onClose);
  const total = reps.reduce((n, r) => n + r.lines.length, 0);

  async function apply(next: ChapterDraft[], ok: string) {
    setBusy(true);
    const done = await onSaveAll(next);
    setBusy(false);
    if (done) toast(ok, 'good');
    return done;
  }
  const drafts = () => draftsOf(reps);
  const shift = (i: number, d: -1 | 1) => { const n = drafts(); [n[i], n[i + d]] = [n[i + d], n[i]]; apply(n, tr('Capítulos reordenados.')); };
  const exportPgn = () => downloadPgn(name, reps);

  return (
    <div class="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div class="sheet lm-sheet wide" role="dialog" aria-label={tr('Repertorio {0}', name)}>
        <div class="gate-body">
          <span class="eyebrow">{tr('Repertorio')}</span>
          <h2 class="lm-sheet-title">{name}</h2>
          {own.creator ? (
            <form class="lm-form" onSubmit={(e) => { e.preventDefault(); if (v.trim() && v.trim() !== name) onRename(v.trim()); }}>
              <input class="input small" value={v} maxLength={OWN.name} aria-label={tr('Nombre del repertorio')} onInput={(e) => setV((e.target as HTMLInputElement).value)} />
              <button type="submit" class="btn primary small" disabled={!v.trim() || v.trim() === name}>{tr('Renombrar')}</button>
            </form>
          ) : <p class="help">{tr('Colaboras en este repertorio: cambias sus capítulos y sus líneas; su nombre, a quién se comparte y borrarlo quedan para quien lo creó.')}</p>}

          <span class="field-label">{tr('Capítulos')}</span>
          {reps.length === 0 && <p class="help">{tr('Aún no hay capítulos: el primero se crea al añadir líneas.')}</p>}
          <ul class="chap-list">
            {reps.map((r, i) => (
              <li class="chap">
                <div class="chap-row">
                  <PieceDot color={r.color} />
                  {renaming?.id === r.id ? (
                    <form class="lm-form chap-rename" onSubmit={(e) => {
                      e.preventDefault();
                      const n = renaming.name.trim();
                      if (n && n !== r.name) apply(drafts().map((c) => (c.id === r.id ? { ...c, name: n } : c)), tr('Capítulo renombrado.')).then((ok) => ok && setRenaming(null));
                    }}>
                      <input class="input small" value={renaming.name} maxLength={80} autoFocus aria-label={tr('Nombre del capítulo')} onInput={(e) => setRenaming({ id: r.id, name: (e.target as HTMLInputElement).value })} />
                      <button type="submit" class="btn primary small" disabled={busy}>{tr('Guardar')}</button>
                      <button type="button" class="btn ghost small" onClick={() => setRenaming(null)}>{tr('Cancelar')}</button>
                    </form>
                  ) : (
                    <span class="chap-id"><span class="chap-name">{r.name}</span><span class="chap-meta">{r.color === 'w' ? tr('Blancas') : tr('Negras')} · {plural(r.lines.length, 'línea', 'líneas')}</span></span>
                  )}
                  {renaming?.id !== r.id && (
                    <span class="chap-actions">
                      <button type="button" class="icon-btn small" aria-label={tr('Subir {0}', r.name)} disabled={busy || i === 0} onClick={() => shift(i, -1)}>▲</button>
                      <button type="button" class="icon-btn small" aria-label={tr('Bajar {0}', r.name)} disabled={busy || i === reps.length - 1} onClick={() => shift(i, 1)}>▼</button>
                      <button type="button" class="icon-btn small" aria-label={tr('Renombrar {0}', r.name)} disabled={busy} onClick={() => setRenaming({ id: r.id, name: r.name })}><Icon name="edit" size={14} /></button>
                      <button type="button" class="btn ghost small" disabled={busy} title={tr('Cambia qué jugadas son tuyas en este capítulo')}
                        onClick={() => apply(drafts().map((c) => (c.id === r.id ? { ...c, color: c.color === 'w' ? 'b' : 'w' } : c)), tr('«{0}» pasa a {1}.', r.name, r.color === 'w' ? tr('negras') : tr('blancas')))}>
                        {tr('A')} {r.color === 'w' ? tr('negras') : tr('blancas')}
                      </button>
                      <button type="button" class="icon-btn small" aria-label={tr('Borrar {0}', r.name)} disabled={busy} onClick={() => setDropping(r.id)}><Icon name="trash" size={14} /></button>
                    </span>
                  )}
                </div>
                {dropping === r.id && (
                  <div class="confirm">
                    <span>{r.lines.length > 1 ? tr('¿Borrar «{0}» y sus {1}?', r.name, plural(r.lines.length, 'línea', 'líneas')) : r.lines.length === 1 ? tr('¿Borrar «{0}» y su línea?', r.name) : tr('¿Borrar «{0}»?', r.name)}</span>
                    <button type="button" class="btn danger small" disabled={busy} onClick={() => apply(drafts().filter((c) => c.id !== r.id), tr('Capítulo «{0}» borrado.', r.name)).then(() => setDropping(null))}>{tr('Borrar')}</button>
                    <button type="button" class="btn ghost small" onClick={() => setDropping(null)}>{tr('No')}</button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          {reps.length < OWN.chapters ? (
            <form class="chap-new" onSubmit={(e) => {
              e.preventDefault();
              const n = newName.trim();
              if (n) apply([...drafts(), { id: 'new', name: n, color: newColor, lines: [] }], tr('Capítulo «{0}» creado.', n)).then((ok) => ok && setNewName(''));
            }}>
              <input class="input small" value={newName} maxLength={80} placeholder={tr('Nuevo capítulo')} aria-label={tr('Nombre del nuevo capítulo')} onInput={(e) => setNewName((e.target as HTMLInputElement).value)} />
              <Segmented id="chap-color" value={newColor} options={[{ value: 'w', label: tr('Blancas') }, { value: 'b', label: tr('Negras') }]} onChange={(c) => setNewColor(c as 'w' | 'b')} />
              <button type="submit" class="btn primary small" disabled={busy || !newName.trim()}>{tr('Crear')}</button>
            </form>
          ) : <p class="help">{tr('Máximo {0} capítulos.', OWN.chapters)}</p>}

          <div class="row-actions sheet-sep">
            <button type="button" class="btn ghost small" disabled={!total} onClick={exportPgn}><Icon name="download" size={16} />{tr('Exportar PGN')}</button>
            <span class="hint-text">{tr('Una partida por línea: se puede volver a importar tal cual.')}</span>
          </div>

          {!own.creator ? null : confirm ? (
            <div class="confirm">
              <span>{tr('¿Borrar «{0}»? Tu entrenador puede recuperarlo durante {1} días.', name, OWN.keepDeletedDays)}</span>
              <button type="button" class="btn danger small" disabled={busy} onClick={async () => { setBusy(true); await onDelete(); setBusy(false); }}>{tr('Borrar')}</button>
              <button type="button" class="btn ghost small" onClick={() => setConfirm(false)}>{tr('No')}</button>
            </div>
          ) : (
            <button type="button" class="btn ghost small danger-text lm-del" onClick={() => setConfirm(true)}><Icon name="trash" size={16} />{tr('Borrar repertorio')}</button>
          )}
        </div>
        <div class="sheet-foot"><span /><button type="button" class="btn ghost" onClick={onClose}>{tr('Cerrar')}</button></div>
      </div>
    </div>
  );
}

/* ---------------- adding lines: on the board, or from a PGN ---------------- */

function AddLinesSheet({ tab, onTab, reps, own, onClose, onSaveAll, toast, boardTheme, coords, explorer }: {
  tab: 'board' | 'pgn'; onTab(t: 'board' | 'pgn'): void; reps: Repertoire[]; own: OwnEdit; onClose(): void; onSaveAll: SaveAll; toast: Toast;
  boardTheme: string; coords: boolean; explorer: { token: string | null; session: string };
}) {
  const [crystal, setCrystal] = useState<{ text: string; name: string } | null>(null);
  if (crystal && own.tournament) return <TourneySheet text={crystal.text} fileName={crystal.name} reps={reps} own={own} onClose={onClose} onSaveAll={onSaveAll} toast={toast} />;
  if (crystal) return <CrystalSheet text={crystal.text} fileName={crystal.name} reps={reps} own={own} explorer={explorer} onClose={onClose} onSaveAll={onSaveAll} toast={toast} />;
  return <AddLinesBody tab={tab} onTab={onTab} reps={reps} own={own} onClose={onClose} onSaveAll={onSaveAll} toast={toast} boardTheme={boardTheme} coords={coords} onCrystal={(text, name) => setCrystal({ text, name })} />;
}

function AddLinesBody({ tab, onTab, reps, own, onClose, onSaveAll, toast, boardTheme, coords, onCrystal }: {
  tab: 'board' | 'pgn'; onTab(t: 'board' | 'pgn'): void; reps: Repertoire[]; own: OwnEdit; onClose(): void; onSaveAll: SaveAll; toast: Toast;
  boardTheme: string; coords: boolean; onCrystal(text: string, name: string): void;
}) {
  useEscape(onClose);
  return (
    <div class="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div class={`sheet gate ${tab === 'board' ? 'xwide' : 'wide'} import-sheet`} role="dialog" aria-label={tr('Añadir líneas')}>
        <div class="gate-head add-head">
          <Icon name="plus" size={28} />
          <div><span class="eyebrow">{tr('Añadir líneas')}</span><h2>{tab === 'board' ? tr('En el tablero') : tr('Desde un PGN')}</h2></div>
          <Segmented id="add-tab" value={tab} options={[{ value: 'board', label: tr('Tablero') }, { value: 'pgn', label: 'PGN' }]} onChange={(v) => onTab(v as 'board' | 'pgn')} />
        </div>
        {tab === 'board'
          ? <LineBuilder reps={reps} own={own} mode={{ kind: 'new' }} onSaveAll={onSaveAll} toast={toast} onDone={onClose} boardTheme={boardTheme} coords={coords} />
          : <PgnImport reps={reps} own={own} onClose={onClose} onCrystal={onCrystal} onSave={async (next, n) => {
            const ok = await onSaveAll(next);
            if (ok) { onClose(); toast(`${plural(n, 'línea añadida', 'líneas añadidas')}.`, 'good'); }
            return ok;
          }} />}
      </div>
    </div>
  );
}

const STATE_LABEL: Record<ImportItem['state'], string> = {
  new: tl('Nueva'), extends: tl('Alarga una línea'), exists: tl('Ya está'), conflict: tl('Contradicción'), no_own: tl('Sin jugadas tuyas'), illegal: tl('No válida'),
};

/** Saved lines taken out (by entry id `rep:line`) and new lines put into a chapter ('new' when there is none yet). */
function applyPlan(reps: Repertoire[], own: OwnEdit, target: string, gone: Set<string>, fresh: Line[]): ChapterDraft[] {
  const next = draftsOf(reps).map((c) => ({ ...c, lines: c.lines.filter((l) => !gone.has(`${c.id}:${l.id}`)) }));
  const t = next.find((c) => c.id === target);
  if (t) t.lines.push(...fresh);
  else next.push({ id: 'new', name: 'Principal', color: own.color, lines: fresh });
  return next;
}

/** «Cristalización» is still a demo: a quiet block at the bottom, never the way in. The traditional import is the main path. */
function CrystalDemo({ disabled, onClick }: { disabled: boolean; onClick(): void }) {
  return (
    <div class="crystal-demo">
      <span class="cd-text">
        <span class="cd-tag">{tr('Cristalización · versión demo')}</span>
        <span>{tr('Para un PGN de trabajo (variantes de más, alternativas tuyas, líneas muy largas): eliges tus jugadas y qué entra, con ayuda de Lichess.')}</span>
      </span>
      <button type="button" class="btn ghost small" disabled={disabled} onClick={onClick}><Icon name="book" size={16} />{tr('Probar Cristalización (versión demo)')}</button>
    </div>
  );
}

function PgnImport({ reps, own, onClose, onSave, onCrystal }: {
  reps: Repertoire[]; own: OwnEdit; onClose(): void; onSave(next: ChapterDraft[], added: number): Promise<boolean>;
  /** «Cristalizar PGN» with this text (and the file's name) */
  onCrystal(text: string, name: string): void;
}) {
  const file = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState('');
  const [report, setReport] = useState<TreeReport | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [target, setTarget] = useState(reps[0]?.id ?? 'new');
  const [on, setOn] = useState<Set<number>>(new Set());
  const [off, setOff] = useState<Set<number>>(new Set());
  const [prefer, setPrefer] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);

  // a working PGN with hundreds of variations: reading every one as a line takes long and freezes the page, and no
  // more than the limit fits anyway; the player is warned first and then imports it as it is (the traditional way) or tries the demo
  const [big, setBig] = useState<number | null>(null);
  const [analysing, setAnalysing] = useState(false);
  function analyse(src: string, anyway = false) {
    const ends = (src.match(/\(/g)?.length ?? 0) + (src.match(/^\s*\[Event\s/gm)?.length ?? 1);
    if (!anyway && ends > 3 * own.limit) { setErr(null); setBig(ends); return; }
    setBig(null);
    if (anyway) { setAnalysing(true); setTimeout(() => { analyseNow(src); setAnalysing(false); }, 40); return; }
    analyseNow(src);
  }
  function analyseNow(src: string) {
    const r = parseLines(src);
    if (!r.lines.length) { setErr(r.errors[0] ? tr('No se encontró ninguna línea válida. {0}.', r.errors[0].reason) : tr('El texto no contiene partidas PGN.')); return; }
    setErr(null); setOn(new Set()); setOff(new Set()); setPrefer([]);
    setReport(r);
  }
  // a tournament's preparation has its own sheet: a line for each game, cut where the rival's variation has its shape
  const readFile = async (f: File) => { const t = await f.text(); if (own.tournament) { onCrystal(t, f.name); return; } setText(t); setFileName(f.name); analyse(t); };

  // a chapter that no longer exists (or the first one, created by the first line saved here): the first chapter
  useEffect(() => { if (!reps.some((r) => r.id === target) && reps[0]) setTarget(reps[0].id); }, [reps]);
  const color = reps.find((r) => r.id === target)?.color ?? own.color;
  const saved = useMemo(() => entriesOf(reps), [reps, getLang()]);
  const plan = useMemo(() => (report ? planImport(saved, report.lines, color, own.limit, { on, off, prefer }) : null), [report, saved, color, own.limit, on, off, prefer, getLang()]);
  const over = plan ? plan.total - own.limit : 0;
  const titleOf = (id: string) => { const e = saved.find((x) => x.id === id); return e ? lineTitleOf(e.line) : ''; };

  function toggle(i: number, now: boolean) {
    const a = new Set(on), b = new Set(off);
    if (now) { a.delete(i); b.add(i); } else { b.delete(i); a.add(i); }
    setOn(a); setOff(b);
  }
  function pick(i: number) {
    const b = new Set(off); b.delete(i); setOff(b);
    setPrefer([...prefer.filter((x) => x !== i), i]);
  }

  async function save() {
    if (!plan || busy) return;
    const chosen = plan.items.filter((x) => x.on);
    const gone = new Set([...plan.drop, ...chosen.flatMap((x) => x.replaces)]);
    const fresh = chosen.map((x) => ({ ...x.line, id: lineId() }));
    setBusy(true);
    await onSave(applyPlan(reps, own, target, gone, fresh), fresh.length);
    setBusy(false);
  }

  return (
    <>
      {!report && (big || analysing) ? (
        <div class="gate-body">
          {analysing ? (
            <div class="gaps-progress" role="status"><div class="spinner" /><span>{tr('Leyendo cada variante como una línea… puede tardar un poco.')}</span></div>
          ) : (
            <>
              <p class="notice gold">{tr('Este PGN tiene unas {0} variantes y caben {1} líneas. Importarlo tal cual lee cada variante como una línea: con un archivo así, tarda.', big ?? '', own.limit ?? '')}</p>
              <CrystalDemo disabled={false} onClick={() => onCrystal(text, fileName)} />
            </>
          )}
        </div>
      ) : !report ? (
        <div class={`gate-body ${drag ? 'drag' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer?.files?.[0]; if (f) readFile(f); }}>
          <div class="row-actions">
            <button type="button" class="btn primary small" onClick={() => file.current?.click()}><Icon name="upload" size={16} />{tr('Subir PGN')}</button>
            <span class="hint-text">{tr('o arrástralo aquí, o pega el texto:')}</span>
            <input ref={file} type="file" accept=".pgn,.txt,application/x-chess-pgn,application/vnd.chess-pgn,text/plain" hidden
              onChange={(e) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) readFile(f); (e.target as HTMLInputElement).value = ''; }} />
          </div>
          <textarea id="imp-text" class="textarea" rows={8} value={text} placeholder={tr('[White "Benko"]\n\n1. d4 Nf6 2. c4 c5 3. d5 b5 (3... e6) …')} onInput={(e) => { setText((e.target as HTMLTextAreaElement).value); setFileName(''); }} />
          <p class="help">{own.tournament ? tr('Cada partida es una carpeta: su línea principal entra, cortada a tiempo, y sus variantes se ofrecen aparte. En el paso siguiente puedes añadir un Texto Cristalizador que diga qué conservar.') : tr('Cada partida y cada variante es una línea. Los comentarios se ignoran.')}</p>
          {err && <p class="form-error" role="alert">{err}</p>}
          {!own.tournament && <CrystalDemo disabled={!text.trim()} onClick={() => onCrystal(text, fileName)} />}
        </div>
      ) : (
        <div class="gate-body imp-body">
          {reps.length > 1 && (
            <label class="mini-field">{tr('Capítulo')}
              <select class="input small" value={target} onChange={(e) => { setTarget((e.target as HTMLSelectElement).value); setOn(new Set()); setOff(new Set()); setPrefer([]); }}>
                {reps.map((r) => <option value={r.id}>{r.name} · {r.color === 'w' ? tr('blancas') : tr('negras')}</option>)}
              </select>
            </label>
          )}
          <p class="imp-summary">{tx('{0} · el repertorio queda con {1}/{2}', <b>{plural(plan!.adding, 'línea se añade', 'líneas se añaden')}</b>, plan!.total, own.limit)}</p>
          {report.errors.length > 0 && (
            <ul class="notes">{report.errors.slice(0, 3).map((e) => <li class="bad">{tr('«{0}»: {1}. No se importa.', e.name, e.reason)}</li>)}</ul>
          )}
          {plan!.drop.length > 0 && (
            <p class="notice gold">{tr('Para usar las líneas que elegiste se borrarán {0}: {1}.', plural(plan!.drop.length, 'línea guardada', 'líneas guardadas'), plan!.drop.map((id) => `«${titleOf(id)}»`).join(', '))}</p>
          )}
          {over > 0 && <p class="notice bad">{tr('Pasa de {0} líneas: desmarca {1}.', own.limit, plural(over, 'línea', 'líneas'))}</p>}
          <ol class="imp-list">
            {plan!.items.map((it, i) => {
              const selectable = it.state === 'new' || it.state === 'extends';
              const moves = Math.ceil(it.line.uci.split(' ').length / 2);
              const sub = lineSub(it.line);
              return (
                <li class={`imp-item st-${it.state} ${it.on ? 'on' : ''}`}>
                  {selectable
                    ? <input type="checkbox" class="imp-check" checked={it.on} aria-label={tr('Añadir {0}', lineTitle(it.line, i))} onChange={() => toggle(i, it.on)} />
                    : <span class="imp-check-off" aria-hidden="true" />}
                  <span class="imp-text">
                    <span class="imp-title">{lineTitle(it.line, i)}{sub && <span class="lm-sub">{sub}</span>}</span>
                    <span class="imp-meta">{tx('{0}{1} jug.', <em class={`imp-state st-${it.state}`}>{tr(STATE_LABEL[it.state])}</em>, moves)}{it.state === 'extends' && it.replaces.length > 0 && <> {tr('· sustituye a «{0}»', titleOf(it.replaces[0]))}</>}</span>
                    {it.note && it.state !== 'extends' && <span class="imp-note">{it.note}</span>}
                  </span>
                  {it.state === 'conflict' && <button type="button" class="btn ghost small" onClick={() => pick(i)}>{tr('Elegir esta')}</button>}
                </li>
              );
            })}
          </ol>
          <CrystalDemo disabled={false} onClick={() => onCrystal(text, fileName)} />
        </div>
      )}
      <div class="sheet-foot">
        {!report
          ? <><button type="button" class="btn ghost" onClick={big ? () => setBig(null) : onClose}>{big ? tr('Volver') : tr('Cancelar')}</button>{big ? <button type="button" class="btn primary" onClick={() => analyse(text, true)}>{tr('Importar tal cual')}</button> : <button type="button" class="btn primary" disabled={!text.trim() || analysing} onClick={() => (own.tournament ? onCrystal(text, fileName) : analyse(text))}>{own.tournament ? tr('Preparar') : tr('Analizar')}</button>}</>
          : <><button type="button" class="btn ghost" onClick={() => setReport(null)}>{tr('Volver')}</button><button type="button" class="btn primary" disabled={busy || !plan || plan.adding === 0 || over > 0} onClick={save}>{busy ? tr('Guardando…') : plan!.adding ? tr('Añadir {0}', plural(plan!.adding, 'línea', 'líneas')) : tr('Nada que añadir')}</button></>}
      </div>
    </>
  );
}

/* ---------------- building a line on the board ---------------- */

/** `answer`: from «Variantes no consideradas», the way to an opponent's reply the repertoire lacks (the line is not saved) */
/** `at`: where the cursor starts (plies from the line's start); by default, its end */
export type BuildMode = { kind: 'new' } | { kind: 'extend' | 'branch' | 'answer'; rep: Repertoire; line: Line; at?: number };


/**
 * Plays a line move by move (both sides). Arrows show where the repertoire already goes from the position
 * (green: your moves, blue: the opponent's), so a new line branches off what is there. Tapping a move in the
 * list goes back to it. The line is checked like an import: new, extending a line (which it replaces),
 * already there, a contradiction, or still without a move of yours.
 */
export function LineBuilder({ reps, own, mode, onSaveAll, toast, onDone, boardTheme, coords }: {
  reps: Repertoire[]; own: OwnEdit; mode: BuildMode; onSaveAll: SaveAll; toast: Toast; onDone(): void; boardTheme: string; coords: boolean;
}) {
  const base = mode.kind === 'new' ? null : mode;
  const startFen = base?.line.fen || START_FEN;
  const [moves, setMoves] = useState<string[]>(() => (base ? base.line.uci.split(' ').filter(Boolean) : []));
  /**
   * Where the board is: how many of the line's moves are played. Going back never deletes anything; playing another
   * move from there replaces what follows (Deshacer brings it back).
   */
  const [cursor, setCursor] = useState<number>(() => {
    const n = base ? base.line.uci.split(' ').filter(Boolean).length : 0;
    return base?.at !== undefined ? Math.max(0, Math.min(n, base.at)) : n;
  });
  /** the changes to the line, to undo them one by one */
  const [history, setHistory] = useState<{ moves: string[]; cursor: number }[]>([]);
  const cursorRef = useRef(cursor);
  cursorRef.current = cursor;
  const [target, setTarget] = useState(base?.rep.id ?? reps[0]?.id ?? 'new');
  const [name, setName] = useState<string | null>(null);   // null: the suggested one
  const [busy, setBusy] = useState(false);
  /** after «Guardar y siguiente»: the line just saved, until the next move */
  const [justSaved, setJustSaved] = useState<string | null>(null);
  const cg = useRef<Api | null>(null);
  const movesRef = useRef(moves);
  movesRef.current = moves;

  // a chapter that no longer exists (or the first one, created by the first line saved here): the first chapter
  useEffect(() => { if (!reps.some((r) => r.id === target) && reps[0]) setTarget(reps[0].id); }, [reps]);
  const color = reps.find((r) => r.id === target)?.color ?? own.color;
  const saved = useMemo(() => entriesOf(reps), [reps, getLang()]);
  /** for each position, the moves the repertoire plays from it and the lines that play them */
  const known = useMemo(() => {
    const m = new Map<string, Map<string, { san: string; titles: string[] }>>();
    for (const e of saved) {
      for (const p of walk(e.line) ?? []) {
        let at = m.get(p.key);
        if (!at) m.set(p.key, (at = new Map()));
        const x = at.get(p.uci) ?? { san: p.san, titles: [] };
        x.titles.push(lineTitleOf(e.line));
        at.set(p.uci, x);
      }
    }
    return m;
  }, [saved, getLang()]);
  const { chess, plies } = useMemo(() => {
    const c = new Chess(startFen);
    const pl: { uci: string; label: string; san: string; turn: 'w' | 'b' }[] = [];
    let at: Chess | null = cursor === 0 ? new Chess(c.fen()) : null;
    for (const u of moves) {
      const no = c.moveNumber(), turn = c.turn();
      const m = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
      pl.push({ uci: u, san: m.san, turn, label: moveLabel(no, turn, m.san) });
      if (pl.length === cursor) at = new Chess(c.fen());
    }
    // `chess`: the position at the cursor (the board, the arrows and the guide are about it)
    return { chess: at ?? c, plies: pl };
  }, [moves, cursor, getLang()]);
  const here = known.get(posKey(chess));
  const hereMoves = here ? [...here.entries()] : [];
  const covered = useMemo(() => new Map(hereMoves.map(([u, x]) => [u, x.titles.length])), [here, getLang()]);

  // the saved line this one shares most moves with: its name is the suggestion
  const suggestion = useMemo(() => {
    if (mode.kind === 'extend') return { white: base!.line.white, black: base!.line.black };
    let best: { line: Line; n: number } | null = null;
    for (const e of saved) {
      if ((e.line.fen || '') !== (base?.line.fen || '')) continue;
      const a = e.line.uci.split(' ');
      let n = 0;
      while (n < a.length && n < moves.length && a[n] === moves[n]) n++;
      if (n > 0 && (!best || n > best.n)) best = { line: e.line, n };
    }
    if (!best) return { white: 'Línea nueva', black: '' };
    if (best.n >= moves.length || best.n === best.line.uci.split(' ').length) return { white: best.line.white, black: best.line.black };
    const sub = [...best.line.black.split(' · ').filter((x) => x && x !== '?'), plies[best.n].label].slice(-3).join(' · ');
    return { white: best.line.white && best.line.white !== '?' ? best.line.white : lineTitleOf(best.line), black: sub };
  }, [saved, moves, mode.kind, getLang()]);

  const candidate: Line = { id: 'cand', event: '', white: (name ?? suggestion.white).trim() || 'Línea nueva', black: suggestion.black, ...(base?.line.fen ? { fen: base.line.fen } : {}), uci: moves.join(' ') };
  const notes = base && keptNotes(base.line, candidate.uci);
  if (notes) candidate.notes = notes;
  const plan = useMemo(() => (moves.length ? planImport(saved, [candidate], color, own.limit, {}, !!own.tournament) : null), [saved, moves.join(' '), color, own.limit, getLang()]);
  const item = plan?.items[0];
  const titleOf = (id: string) => { const e = saved.find((x) => x.id === id); return e ? lineTitleOf(e.line) : ''; };
  // an answer needs at least one move of yours after the opponent's reply
  const answered = mode.kind !== 'answer' || moves.length > base!.line.uci.split(' ').filter(Boolean).length;
  const canSave = !!item && (item.state === 'new' || item.state === 'extends') && plan!.total <= own.limit && answered;

  // the board follows the cursor
  useEffect(() => {
    const api = cg.current;
    if (!api) return;
    const last = cursor > 0 ? plies[cursor - 1] : undefined;
    const turn = cgColor(chess.turn());
    api.set({
      fen: chess.fen(), orientation: cgColor(color), turnColor: turn,
      lastMove: last ? [last.uci.slice(0, 2) as Key, last.uci.slice(2, 4) as Key] : undefined,
      check: chess.inCheck() ? turn : false,
      movable: { free: false, color: turn, dests: destsOf(chess), showDests: true },
    });
    api.setAutoShapes(hereMoves.map(([u]) => ({ orig: u.slice(0, 2) as Key, dest: u.slice(2, 4) as Key, brush: chess.turn() === color ? 'green' : 'paleBlue' })));
  }, [moves, cursor, color, known]);

  /** A move from the cursor: the line's next move just goes on; another one replaces what follows. */
  function play(from: string, to: string) {
    const cur = cursorRef.current, all = movesRef.current;
    const c = new Chess(startFen);
    for (const u of all.slice(0, cur)) c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
    const m = c.moves({ verbose: true }).find((x) => x.from === from && x.to === to);
    if (!m) return;
    const uci = m.from + m.to + (m.promotion ? 'q' : '');
    setJustSaved(null);
    if (all[cur] === uci) { setCursor(cur + 1); return; }
    setHistory((h) => [...h, { moves: all, cursor: cur }].slice(-200));
    setMoves([...all.slice(0, cur), uci]);
    setCursor(cur + 1);
  }
  /** Move the cursor (nothing is deleted). */
  const goTo = (n: number) => { setJustSaved(null); setCursor(Math.max(0, Math.min(movesRef.current.length, n))); };
  /** Undo the last change to the line (a move added, or a continuation replaced). */
  function undo() {
    const last = history[history.length - 1];
    if (!last) return;
    setJustSaved(null);
    setHistory(history.slice(0, -1));
    setMoves(last.moves);
    setCursor(last.cursor);
  }
  // ← → Inicio Fin move the cursor (not while typing the name or choosing a chapter)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const n = movesRef.current.length, cur = cursorRef.current;
      const to = e.key === 'ArrowLeft' ? cur - 1 : e.key === 'ArrowRight' ? cur + 1 : e.key === 'Home' ? 0 : e.key === 'End' ? n : null;
      if (to === null) return;
      e.preventDefault();
      goTo(to);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /** next: back to just before the opponent's last move, to cover another of their replies */
  async function save(andNext = false) {
    if (!canSave || busy) return;
    const it = item!;
    const line: Line = { ...candidate, id: lineId() };
    // an extension takes the place of the line it extends; anything else goes at the end of the chapter
    const firstReplaced = it.replaces[0];
    // the chosen chapter; in a repertoire that was empty when the board opened, the one the first line created
    const into = firstReplaced ? firstReplaced.slice(0, firstReplaced.indexOf(':')) : reps.some((r) => r.id === target) ? target : reps[0]?.id ?? 'new';
    const next = draftsOf(reps).map((c) => {
      const lines: Line[] = [];
      for (const l of c.lines) {
        if (!it.replaces.includes(`${c.id}:${l.id}`)) lines.push(l);
        else if (`${c.id}:${l.id}` === firstReplaced) lines.push(line);
      }
      return { ...c, lines };
    });
    if (!firstReplaced) {
      const t = next.find((c) => c.id === into);
      if (t) t.lines.push(line); else next.push({ id: 'new', name: 'Principal', color: own.color, lines: [line] });
    }
    setBusy(true);
    const ok = await onSaveAll(next);
    setBusy(false);
    if (!ok) return;
    toast(it.state === 'extends' ? tr('«{0}» alargada.', titleOf(firstReplaced)) : tr('Línea «{0}» guardada.', lineTitleOf(line)), 'good');
    setName(null);
    if (mode.kind !== 'new' || !andNext) { onDone(); return; }
    let back = 0;
    plies.forEach((p, i) => { if (p.turn !== color) back = i; });
    setJustSaved(lineTitleOf(line));
    setHistory([]);
    setMoves(moves.slice(0, back));
    setCursor(back);
  }

  const status = justSaved
    ? { cls: 'good', text: tr('«{0}» guardada. Sigue desde aquí con otra respuesta del rival, o toca cualquier jugada de arriba para seguir desde ella.', justSaved) }
    : !moves.length
    ? { cls: '', text: hereMoves.length ? tr('Juega la primera jugada, o toca una de las que ya tienes.') : tr('Juega la primera jugada.') }
    : !answered
    ? { cls: '', text: tr('Juega tu respuesta a {0}.', plies[plies.length - 1]?.label ?? tr('esa jugada')) }
    : item!.state === 'new' ? { cls: 'good', text: tr('Línea nueva.') }
    : item!.state === 'extends' ? { cls: 'gold', text: tr('Alarga «{0}»: la sustituye.', titleOf(item!.replaces[0])) }
    : item!.state === 'no_own' ? { cls: '', text: tr('Aún no tiene ninguna jugada tuya.') }
    : item!.state === 'exists' ? { cls: '', text: item!.note ?? tr('Ya está en tu repertorio.') }
    : { cls: 'bad', text: item!.note ?? '' };

  return (
    <>
      <div class="gate-body builder">
        <div class="builder-board">
          <Board theme={boardTheme} coords={coords} onReady={(api) => { cg.current = api; setMoves((m) => [...m]); }}
            config={{ movable: { free: false, events: { after: (o, d) => play(o, d) } }, premovable: { enabled: false } }} />
        </div>
        <div class="builder-side">
          {mode.kind === 'branch' && <p class="help">{tr('Ve a la jugada desde la que quieres seguir distinto (tócala o usa ← →) y juega la nueva continuación. La línea original se conserva.')}</p>}
          {mode.kind === 'extend' && <p class="help">{tr('Sigue jugando desde el final de la línea. Al guardar, la línea alargada sustituye a la original.')}</p>}
          {mode.kind === 'answer' && <p class="help">{tr('Juega tu respuesta y, si quieres, sigue la línea. Se guarda como una línea nueva; la guía muestra qué se juega aquí.')}</p>}
          {mode.kind === 'new' && reps.length > 1 && (
            <label class="mini-field">{tr('Capítulo')}
              <select class="input small" value={target} onChange={(e) => setTarget((e.target as HTMLSelectElement).value)}>
                {reps.map((r) => <option value={r.id}>{r.name} · {r.color === 'w' ? tr('blancas') : tr('negras')}</option>)}
              </select>
            </label>
          )}
          <p class="builder-moves" aria-label={tr('Jugadas de la línea')}>
            <button type="button" class={`trim-move ${cursor === 0 ? 'last' : ''}`} aria-current={cursor === 0 ? 'step' : undefined} onClick={() => goTo(0)}>{tr('Inicio')}</button>
            {plies.map((p, i) => (
              <button type="button" class={`trim-move ${i === cursor - 1 ? 'last' : ''} ${i >= cursor ? 'ahead' : ''}`} aria-current={i === cursor - 1 ? 'step' : undefined}
                title={tr('Ir a esta jugada (no borra lo que sigue)')} onClick={() => goTo(i + 1)}>
                {p.turn === 'w' || i === 0 ? p.label : p.san}
              </button>
            ))}
          </p>
          {cursor < moves.length && (
            <p class="hint-text builder-cursor">{tr('En {0}: lo que sigue se conserva. Si juegas otra jugada aquí, la sustituye (Deshacer lo recupera).', cursor ? plies[cursor - 1].label : tr('el inicio'))}</p>
          )}
          <MoveGuide fen={chess.fen()} after={cursor ? plies[cursor - 1].label : undefined} color={color} covered={covered} onPlay={(u) => play(u.slice(0, 2), u.slice(2, 4))} />
          <p class={`builder-status ${status.cls}`} role="status">{status.text}</p>
          <label class="field-label" for="bl-name">{tr('Nombre')}</label>
          <input id="bl-name" class="input small" value={name ?? suggestion.white} maxLength={120} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
          {suggestion.black && <span class="hint-text">{suggestion.black}</span>}
          {plan && plan.total > own.limit && <p class="form-error">{tr('El repertorio pasaría de {0} líneas.', own.limit)}</p>}
        </div>
      </div>
      <div class="sheet-foot">
        <span class="row-actions">
          <button type="button" class="btn ghost" onClick={onDone}>{mode.kind === 'new' ? tr('Cerrar') : tr('Cancelar')}</button>
          <button type="button" class="btn ghost" disabled={!history.length} onClick={undo} title={tr('Deshace el último cambio de la línea')}>{tr('Deshacer')}</button>
        </span>
        {mode.kind === 'new' ? (
          <span class="row-actions">
            <button type="button" class="btn ghost" disabled={!canSave || busy} onClick={() => save(false)}>{tr('Guardar y cerrar')}</button>
            <button type="button" class="btn primary" disabled={!canSave || busy} onClick={() => save(true)}
              title={tr('Guarda la línea y vuelve a la última jugada del rival para preparar otra respuesta')}>{busy ? tr('Guardando…') : item?.state === 'extends' ? tr('Guardar (sustituye) y siguiente') : tr('Guardar y siguiente')}</button>
          </span>
        ) : (
          <button type="button" class="btn primary" disabled={!canSave || busy} onClick={() => save()}>{busy ? tr('Guardando…') : item?.state === 'extends' ? tr('Guardar (sustituye)') : tr('Guardar línea')}</button>
        )}
      </div>
    </>
  );
}

/** The board for one line, from its ⋯ menu: extend it, or branch off it. */
export function LineBoardSheet({ mode, reps, own, onClose, onSaveAll, toast, boardTheme, coords }: {
  mode: Extract<BuildMode, { kind: 'extend' | 'branch' | 'answer' }>; reps: Repertoire[]; own: OwnEdit; onClose(): void; onSaveAll: SaveAll; toast: Toast;
  boardTheme: string; coords: boolean;
}) {
  useEscape(onClose);
  const label = mode.kind === 'extend' ? tr('Alargar línea') : mode.kind === 'answer' ? tr('Añadir respuesta') : tr('Nueva línea desde aquí');
  return (
    <div class="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div class="sheet gate xwide import-sheet" role="dialog" aria-label={label}>
        <div class="gate-head"><Icon name={mode.kind === 'extend' ? 'next' : 'plus'} size={26} /><div><span class="eyebrow">{label}</span><h2>{lineTitleOf(mode.line)}</h2></div></div>
        <LineBuilder reps={reps} own={own} mode={mode} onSaveAll={onSaveAll} toast={toast} onDone={onClose} boardTheme={boardTheme} coords={coords} />
      </div>
    </div>
  );
}

/* ---------------- one line: rename, trim, move, delete ---------------- */

export type LineAction = 'rename' | 'trim' | 'delete' | 'extend' | 'branch' | 'move';

export function LineEditSheet({ action, rep, line, reps, free, onClose, onSaveAll, onDeleted, at }: {
  /** «Preparación de torneo»: several moves of the player's in a position are fine */
  free: boolean;
  action: 'rename' | 'trim' | 'delete' | 'move'; rep: Repertoire; line: Line; reps: Repertoire[]; onClose(): void; onSaveAll: SaveAll;
  /** trimming from the viewer: the line ends after this many moves */
  at?: number;
  onDeleted(rep: Repertoire, before: Line[], title: string): void;
}) {
  const index = rep.lines.findIndex((l) => l.id === line.id);
  const title = lineTitle(line, index);
  const [name, setName] = useState(title);
  const plies = useMemo(() => walk(line) ?? [], [line, getLang()]);
  const [cut, setCut] = useState(at !== undefined && at > 0 ? Math.min(plies.length - 1, at - 1) : plies.length - 1);
  const [busy, setBusy] = useState(false);
  useEscape(onClose);

  const replaced = (l: Line) => rep.lines.map((x) => (x.id === line.id ? l : x));
  const cutTo = plies.slice(0, cut + 1).map((p) => p.uci).join(' ');
  const trimmed: Line = { ...line, uci: cutTo, notes: keptNotes(line, cutTo) };
  const trimIssue = useMemo(() => {
    if (action !== 'trim' || cut === plies.length - 1) return null;
    const entries = entriesOf(reps.map((r) => (r.id === rep.id ? { ...r, lines: replaced(trimmed) } : r)));
    return problems(entries, free).find((p) => p.ids.includes(`${rep.id}:${line.id}`))?.message ?? null;
  }, [action, cut, reps, getLang()]);

  async function run(next: ChapterDraft[]) {
    setBusy(true);
    const ok = await onSaveAll(next);
    setBusy(false);
    if (ok) onClose();
    return ok;
  }
  function moveTo(to: Repertoire) {
    const taken = new Set(to.lines.map((l) => l.id));
    const moved = taken.has(line.id) ? { ...line, id: lineId() } : line;
    run(draftsOf(reps).map((c) => (c.id === rep.id ? { ...c, lines: c.lines.filter((l) => l.id !== line.id) } : c.id === to.id ? { ...c, lines: [...c.lines, moved] } : c)));
  }
  const label = { rename: tr('Renombrar línea'), trim: tr('Recortar línea'), delete: tr('Borrar línea'), move: tr('Mover a otro capítulo') }[action];

  return (
    <div class="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div class={`sheet lm-sheet ${action === 'trim' ? 'wide' : ''}`} role="dialog" aria-label={`${label}: ${title}`}>
        <div class="gate-body">
          <span class="eyebrow">{label}</span>
          <h2 class="lm-sheet-title">{title}</h2>
          {action === 'rename' && (
            <form class="lm-form" onSubmit={(e) => { e.preventDefault(); if (name.trim()) run(withLines(reps, rep.id, replaced({ ...line, white: name.trim() }))); }}>
              <input class="input small" value={name} maxLength={120} aria-label={tr('Nuevo nombre')} autoFocus onInput={(e) => setName((e.target as HTMLInputElement).value)} />
              <button type="submit" class="btn primary small" disabled={!name.trim() || name.trim() === title || busy}>{tr('Guardar')}</button>
            </form>
          )}
          {action === 'trim' && (
            <>
              <p class="help">{tr('Toca la última jugada que quieres conservar. Lo que viene después se borra.')}</p>
              <p class="trim-moves">
                {plies.map((p, i) => (
                  <button type="button" class={`trim-move ${i <= cut ? 'kept' : 'cut'} ${i === cut ? 'last' : ''}`} onClick={() => setCut(i)}>{p.turn === 'w' || i === 0 ? p.label : p.san}</button>
                ))}
              </p>
              {trimIssue && <p class="form-error" role="alert">{trimIssue}</p>}
              <div class="row-actions">
                <button type="button" class="btn primary small" disabled={busy || cut === plies.length - 1 || !!trimIssue} onClick={() => run(withLines(reps, rep.id, replaced(trimmed)))}>
                  {cut === plies.length - 1 ? tr('Elige dónde cortar') : tr('Recortar tras {0}', plies[cut].label)}
                </button>
              </div>
            </>
          )}
          {action === 'move' && (
            <div class="lm-targets" role="list">
              {reps.filter((r) => r.id !== rep.id).map((r) => (
                <button type="button" role="listitem" class="lm-target" disabled={busy} onClick={() => moveTo(r)}>
                  <span><PieceDot color={r.color} /> {r.name}</span><span class="lm-count">{r.color !== rep.color ? tr('{0}: cambian tus jugadas', r.color === 'w' ? tr('blancas') : tr('negras')) : plural(r.lines.length, 'línea', 'líneas')}</span>
                </button>
              ))}
            </div>
          )}
          {action === 'delete' && (
            <div class="confirm">
              <span>{tr('Sus partidas y su emblema se conservan.')}</span>
              <button type="button" class="btn danger small" disabled={busy} onClick={async () => {
                const before = rep.lines;
                if (await run(withLines(reps, rep.id, rep.lines.filter((x) => x.id !== line.id)))) onDeleted(rep, before, lineTitleOf(line));
              }}>{tr('Borrar')}</button>
            </div>
          )}
        </div>
        <div class="sheet-foot"><span /><button type="button" class="btn ghost" onClick={onClose}>{tr('Cerrar')}</button></div>
      </div>
    </div>
  );
}
