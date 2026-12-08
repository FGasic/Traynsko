/**
 * Repertoires people build themselves: asking for access, «Mis repertorios», importing a PGN with a preview,
 * and the owner's edits of a line (rename, trim, delete). Every save is checked again by the server.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { AccountStatus, Line, OwnEdit, OwnWorld, Repertoire } from '../../shared/types';
import { OWN, lineTitleOf, planImport, problems, walk, type Entry, type ImportItem } from '../../shared/repertoire';
import { parseLines, type TreeReport } from '../lib/pgn';
import { lineSub, lineTitle } from '../lib/picks';
import { Emblem } from './Emblem';
import { Icon, PieceDot, Segmented } from './parts';

export type Toast = (t: string, k?: 'info' | 'good' | 'bad') => void;
/** Save chapters as they should be, in this order ('new' for a first chapter). False when it failed (already reported). */
export type SaveChapters = (changes: { rep: string; lines: Line[] }[]) => Promise<boolean>;

/** Every line of the repertoire, as the shared checks want them. */
export const entriesOf = (reps: Repertoire[]): Entry[] => reps.flatMap((r) => r.lines.map((l) => ({ id: `${r.id}:${l.id}`, line: l, color: r.color })));
const lineId = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-5);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function useEscape(onClose: () => void) {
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
    <section class="panel access-panel" aria-label="Acceso a Traynsko">
      {status === 'new' && (
        <form onSubmit={(e) => { e.preventDefault(); onSend(message.trim()); }}>
          <span class="eyebrow">Solicitud de acceso</span>
          <h2>Hola, {name}</h2>
          <p class="help">Traynsko es privado: el maestro aprueba cada cuenta. Envía tu solicitud y entrarás en cuanto la apruebe.</p>
          <label class="field-label" for="req-msg">Mensaje para el maestro (opcional)</label>
          <textarea id="req-msg" class="textarea" rows={2} maxLength={OWN.message} placeholder="Tu nombre, tu club…" value={message} onInput={(e) => setMessage((e.target as HTMLTextAreaElement).value)} />
          <p class="help small">Tus repertorios son privados, pero el administrador de Traynsko puede verlos para soporte y control de uso.</p>
          <div class="row-actions">
            <button type="submit" class="btn primary" disabled={busy}>{busy ? 'Enviando…' : 'Enviar solicitud'}</button>
            <button type="button" class="btn ghost" onClick={onLogout}>Salir</button>
          </div>
        </form>
      )}
      {status === 'pending' && (
        <>
          <span class="eyebrow">Solicitud enviada</span>
          <h2>Pendiente de aprobación</h2>
          <p class="help">Tu solicitud está pendiente. Podrás entrar en cuanto el maestro la apruebe.</p>
          {request?.message && <p class="quote">«{request.message}»</p>}
          <div class="row-actions">
            <button type="button" class="btn primary" disabled={busy} onClick={onCheck}>{busy ? 'Comprobando…' : 'Comprobar ahora'}</button>
            <button type="button" class="btn ghost" onClick={onLogout}>Salir</button>
          </div>
        </>
      )}
      {(status === 'rejected' || status === 'suspended') && (
        <>
          <span class="eyebrow">{status === 'rejected' ? 'Solicitud no aprobada' : 'Acceso suspendido'}</span>
          <h2>{status === 'rejected' ? 'Tu solicitud no fue aprobada' : 'Tu acceso está suspendido'}</h2>
          <p class="help">Habla con tu entrenador si crees que es un error.</p>
          <div class="row-actions"><button type="button" class="btn ghost" onClick={onLogout}>Salir</button></div>
        </>
      )}
    </section>
  );
}

/* ---------------- «Mis repertorios» on the cover ---------------- */

export function MyRepertoires({ worlds, limit, currentId, onOpen, onNew }: {
  worlds: OwnWorld[] | null; limit: number; currentId: string | null; onOpen(w: OwnWorld): void; onNew(): void;
}) {
  if (!worlds) return <div class="loading"><div class="spinner" />Cargando tus repertorios…</div>;
  const full = worlds.length >= limit;
  return (
    <section class="mine" aria-label="Mis repertorios">
      <div class="mine-head">
        <h2 class="section-title">Mis repertorios</h2>
        <span class="hint-text">{worlds.length}/{limit}</span>
      </div>
      <ul class="world-grid mine-grid">
        {worlds.map((w, i) => (
          <li style={{ '--i': i } as any}>
            <button type="button" class={`world-card ${w.id === currentId ? 'current' : ''}`} style={{ '--h': w.hue } as any} onClick={() => onOpen(w)}>
              <Emblem emblem={w.emblem} hue={w.hue} size={64} />
              <span class="wc-text">
                <span class="wc-name">{w.name}</span>
                <span class="wc-meta"><PieceDot color={w.color} /> {w.color === 'w' ? 'Blancas' : 'Negras'} · {plural(w.lineCount, 'línea', 'líneas')}</span>
                <span class="wc-enter">{w.id === currentId ? 'Continuar' : 'Entrar'}</span>
              </span>
            </button>
          </li>
        ))}
        {!full && (
          <li style={{ '--i': worlds.length } as any}>
            <button type="button" class="world-card new-card" onClick={onNew}>
              <span class="new-plus" aria-hidden="true"><Icon name="plus" size={30} /></span>
              <span class="wc-text">
                <span class="wc-name">Nuevo repertorio</span>
                <span class="wc-meta">Sube tus líneas desde un PGN</span>
              </span>
            </button>
          </li>
        )}
      </ul>
      {full && <p class="help">Tienes {plural(limit, 'repertorio', 'repertorios')}, el máximo. Si necesitas más, habla con tu entrenador.</p>}
    </section>
  );
}

export function NewRepertoireSheet({ onClose, onCreate }: { onClose(): void; onCreate(name: string, color: 'w' | 'b'): Promise<boolean> }) {
  const [name, setName] = useState('');
  const [color, setColor] = useState<'w' | 'b' | ''>('');
  const [busy, setBusy] = useState(false);
  useEscape(onClose);
  const ok = !!name.trim() && !!color;
  return (
    <div class="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form class="sheet gate" aria-label="Nuevo repertorio" onSubmit={async (e) => {
        e.preventDefault();
        if (!ok || busy) return;
        setBusy(true);
        if (!(await onCreate(name.trim(), color as 'w' | 'b'))) setBusy(false);
      }}>
        <div class="gate-head"><span class="new-plus" aria-hidden="true"><Icon name="plus" size={26} /></span><div><span class="eyebrow">Nuevo repertorio</span><h2>{name.trim() || 'Sin nombre'}</h2></div></div>
        <div class="gate-body">
          <label class="field-label" for="own-name">Nombre</label>
          <input id="own-name" class="input" value={name} maxLength={OWN.name} placeholder="Mi Benko, Negras contra 1.e4…" autoFocus onInput={(e) => setName((e.target as HTMLInputElement).value)} />
          <span class="field-label">Juegas con</span>
          <Segmented id="own-color" value={color as any} options={[{ value: 'w', label: 'Blancas' }, { value: 'b', label: 'Negras' }]} onChange={(v) => setColor(v as 'w' | 'b')} />
          <p class="help">Después añades sus líneas desde un PGN: cada partida y cada variante es una línea. Hasta {OWN.lines} líneas.</p>
        </div>
        <div class="sheet-foot">
          <button type="button" class="btn ghost" onClick={onClose}>Cancelar</button>
          <button type="submit" class="btn primary" disabled={!ok || busy}>{busy ? 'Creando…' : 'Crear repertorio'}</button>
        </div>
      </form>
    </div>
  );
}

/* ---------------- the owner's tools in the Biblioteca ---------------- */

export function OwnTools({ worldName, reps, own, autoImport, onAutoImportDone, onSave, onRename, onDelete, toast }: {
  worldName: string; reps: Repertoire[]; own: OwnEdit; autoImport: boolean; onAutoImportDone(): void;
  onSave: SaveChapters; onRename(name: string): Promise<boolean>; onDelete(): Promise<void>; toast: Toast;
}) {
  const [importing, setImporting] = useState(false);
  const [menu, setMenu] = useState(false);
  useEffect(() => { if (autoImport) { setImporting(true); onAutoImportDone(); } }, [autoImport]);
  const total = reps.reduce((n, r) => n + r.lines.length, 0);
  return (
    <>
      <div class="own-bar">
        <span class="own-count" title="Líneas de este repertorio"><b>{total}</b>/{own.limit} líneas</span>
        <span class="own-actions">
          <button type="button" class="btn primary small" onClick={() => setImporting(true)}><Icon name="upload" size={16} />Añadir líneas</button>
          <button type="button" class="btn ghost small" onClick={() => setMenu(true)}><Icon name="edit" size={16} />Repertorio</button>
        </span>
      </div>
      {total === 0 && (
        <div class="own-empty">
          <p>Tu repertorio aún no tiene líneas.</p>
          <p class="help">Súbelas desde un PGN: cada partida y cada variante es una línea. Antes de guardar verás cuáles entran.</p>
        </div>
      )}
      {importing && <ImportSheet reps={reps} own={own} onClose={() => setImporting(false)} onSave={async (changes, n) => {
        const ok = await onSave(changes);
        if (ok) { setImporting(false); toast(`${plural(n, 'línea añadida', 'líneas añadidas')}.`, 'good'); }
        return ok;
      }} />}
      {menu && <RepertoireSheet name={worldName} onClose={() => setMenu(false)} onRename={async (n) => { if (await onRename(n)) setMenu(false); }} onDelete={onDelete} />}
    </>
  );
}

function RepertoireSheet({ name, onClose, onRename, onDelete }: { name: string; onClose(): void; onRename(n: string): void; onDelete(): Promise<void> }) {
  const [v, setV] = useState(name);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  useEscape(onClose);
  return (
    <div class="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div class="sheet lm-sheet" role="dialog" aria-label={`Repertorio ${name}`}>
        <div class="gate-body">
          <span class="eyebrow">Repertorio</span>
          <h2 class="lm-sheet-title">{name}</h2>
          <form class="lm-form" onSubmit={(e) => { e.preventDefault(); if (v.trim() && v.trim() !== name) onRename(v.trim()); }}>
            <input class="input small" value={v} maxLength={OWN.name} aria-label="Nombre del repertorio" onInput={(e) => setV((e.target as HTMLInputElement).value)} />
            <button type="submit" class="btn primary small" disabled={!v.trim() || v.trim() === name}>Renombrar</button>
          </form>
          {confirm ? (
            <div class="confirm">
              <span>¿Borrar «{name}»? Tu entrenador puede recuperarlo durante {OWN.keepDeletedDays} días.</span>
              <button type="button" class="btn danger small" disabled={busy} onClick={async () => { setBusy(true); await onDelete(); setBusy(false); }}>Borrar</button>
              <button type="button" class="btn ghost small" onClick={() => setConfirm(false)}>No</button>
            </div>
          ) : (
            <button type="button" class="btn ghost small danger-text lm-del" onClick={() => setConfirm(true)}><Icon name="trash" size={16} />Borrar repertorio</button>
          )}
        </div>
        <div class="sheet-foot"><span /><button type="button" class="btn ghost" onClick={onClose}>Cerrar</button></div>
      </div>
    </div>
  );
}

/* ---------------- importing a PGN ---------------- */

const STATE_LABEL: Record<ImportItem['state'], string> = {
  new: 'Nueva', extends: 'Alarga una línea', exists: 'Ya está', conflict: 'Contradicción', no_own: 'Sin jugadas tuyas', illegal: 'No válida',
};

function ImportSheet({ reps, own, onClose, onSave }: {
  reps: Repertoire[]; own: OwnEdit; onClose(): void; onSave(changes: { rep: string; lines: Line[] }[], added: number): Promise<boolean>;
}) {
  const file = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [report, setReport] = useState<TreeReport | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [target, setTarget] = useState(reps[0]?.id ?? 'new');
  const [on, setOn] = useState<Set<number>>(new Set());
  const [off, setOff] = useState<Set<number>>(new Set());
  const [prefer, setPrefer] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  useEscape(onClose);

  function analyse(src: string) {
    const r = parseLines(src);
    if (!r.lines.length) { setErr(r.errors[0] ? `No se encontró ninguna línea válida. ${r.errors[0].reason}.` : 'El texto no contiene partidas PGN.'); return; }
    setErr(null); setOn(new Set()); setOff(new Set()); setPrefer([]);
    setReport(r);
  }
  const readFile = async (f: File) => { const t = await f.text(); setText(t); analyse(t); };

  const color = reps.find((r) => r.id === target)?.color ?? own.color;
  const saved = useMemo(() => entriesOf(reps), [reps]);
  const plan = useMemo(() => (report ? planImport(saved, report.lines, color, own.limit, { on, off, prefer }) : null), [report, saved, color, own.limit, on, off, prefer]);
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
    const changes: { rep: string; lines: Line[] }[] = [];
    for (const r of reps) {
      const kept = r.lines.filter((l) => !gone.has(`${r.id}:${l.id}`));
      if (r.id === target) continue;
      if (kept.length !== r.lines.length) changes.push({ rep: r.id, lines: kept });
    }
    const t = reps.find((r) => r.id === target);
    changes.push({ rep: t ? t.id : 'new', lines: [...(t ? t.lines.filter((l) => !gone.has(`${t.id}:${l.id}`)) : []), ...fresh] });
    setBusy(true);
    await onSave(changes, fresh.length);
    setBusy(false);
  }

  return (
    <div class="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div class={`sheet gate wide import-sheet ${drag ? 'drag' : ''}`} role="dialog" aria-label="Añadir líneas"
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer?.files?.[0]; if (f) readFile(f); }}>
        <div class="gate-head"><Icon name="upload" size={28} /><div><span class="eyebrow">Añadir líneas</span><h2>{report ? 'Vista previa' : 'Desde un PGN'}</h2></div></div>
        {!report ? (
          <div class="gate-body">
            <div class="row-actions">
              <button type="button" class="btn primary small" onClick={() => file.current?.click()}><Icon name="upload" size={16} />Subir PGN</button>
              <span class="hint-text">o arrástralo aquí, o pega el texto:</span>
              <input ref={file} type="file" accept=".pgn,.txt,application/x-chess-pgn,application/vnd.chess-pgn,text/plain" hidden
                onChange={(e) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) readFile(f); (e.target as HTMLInputElement).value = ''; }} />
            </div>
            <textarea id="imp-text" class="textarea" rows={8} value={text} placeholder={'[White "Benko"]\n\n1. d4 Nf6 2. c4 c5 3. d5 b5 (3... e6) …'} onInput={(e) => setText((e.target as HTMLTextAreaElement).value)} />
            <p class="help">Cada partida y cada variante es una línea. Los comentarios se ignoran.</p>
            {err && <p class="form-error" role="alert">{err}</p>}
          </div>
        ) : (
          <div class="gate-body imp-body">
            {reps.length > 1 && (
              <label class="mini-field">Capítulo
                <select class="input small" value={target} onChange={(e) => { setTarget((e.target as HTMLSelectElement).value); setOn(new Set()); setOff(new Set()); setPrefer([]); }}>
                  {reps.map((r) => <option value={r.id}>{r.name} · {r.color === 'w' ? 'blancas' : 'negras'}</option>)}
                </select>
              </label>
            )}
            <p class="imp-summary"><b>{plural(plan!.adding, 'línea se añade', 'líneas se añaden')}</b> · el repertorio queda con {plan!.total}/{own.limit}</p>
            {report.errors.length > 0 && (
              <ul class="notes">{report.errors.slice(0, 3).map((e) => <li class="bad">«{e.name}»: {e.reason}. No se importa.</li>)}</ul>
            )}
            {plan!.drop.length > 0 && (
              <p class="notice gold">Para usar las líneas que elegiste se borrarán {plural(plan!.drop.length, 'línea guardada', 'líneas guardadas')}: {plan!.drop.map((id) => `«${titleOf(id)}»`).join(', ')}.</p>
            )}
            {over > 0 && <p class="notice bad">Pasa de {own.limit} líneas: desmarca {plural(over, 'línea', 'líneas')}.</p>}
            <ol class="imp-list">
              {plan!.items.map((it, i) => {
                const selectable = it.state === 'new' || it.state === 'extends';
                const moves = Math.ceil(it.line.uci.split(' ').length / 2);
                const sub = lineSub(it.line);
                return (
                  <li class={`imp-item st-${it.state} ${it.on ? 'on' : ''}`}>
                    {selectable
                      ? <input type="checkbox" class="imp-check" checked={it.on} aria-label={`Añadir ${lineTitle(it.line, i)}`} onChange={() => toggle(i, it.on)} />
                      : <span class="imp-check-off" aria-hidden="true" />}
                    <span class="imp-text">
                      <span class="imp-title">{lineTitle(it.line, i)}{sub && <span class="lm-sub">{sub}</span>}</span>
                      <span class="imp-meta"><em class={`imp-state st-${it.state}`}>{STATE_LABEL[it.state]}</em>{moves} jug.{it.state === 'extends' && it.replaces.length > 0 && <> · sustituye a «{titleOf(it.replaces[0])}»</>}</span>
                      {it.note && it.state !== 'extends' && <span class="imp-note">{it.note}</span>}
                    </span>
                    {it.state === 'conflict' && <button type="button" class="btn ghost small" onClick={() => pick(i)}>Elegir esta</button>}
                  </li>
                );
              })}
            </ol>
          </div>
        )}
        <div class="sheet-foot">
          {!report
            ? <><button type="button" class="btn ghost" onClick={onClose}>Cancelar</button><button type="button" class="btn primary" disabled={!text.trim()} onClick={() => analyse(text)}>Analizar</button></>
            : <><button type="button" class="btn ghost" onClick={() => setReport(null)}>Volver</button><button type="button" class="btn primary" disabled={busy || !plan || plan.adding === 0 || over > 0} onClick={save}>{busy ? 'Guardando…' : plan!.adding ? `Añadir ${plural(plan!.adding, 'línea', 'líneas')}` : 'Nada que añadir'}</button></>}
        </div>
      </div>
    </div>
  );
}

/* ---------------- one line: rename, trim, delete ---------------- */

export type LineAction = 'rename' | 'trim' | 'delete';

export function LineEditSheet({ action, rep, line, reps, onClose, onSave, onDeleted }: {
  action: LineAction; rep: Repertoire; line: Line; reps: Repertoire[]; onClose(): void; onSave: SaveChapters;
  onDeleted(rep: Repertoire, before: Line[], title: string): void;
}) {
  const index = rep.lines.findIndex((l) => l.id === line.id);
  const title = lineTitle(line, index);
  const [name, setName] = useState(title);
  const plies = useMemo(() => walk(line) ?? [], [line]);
  const [cut, setCut] = useState(plies.length - 1);
  const [busy, setBusy] = useState(false);
  useEscape(onClose);

  const replaced = (l: Line) => rep.lines.map((x) => (x.id === line.id ? l : x));
  const trimmed: Line = { ...line, uci: plies.slice(0, cut + 1).map((p) => p.uci).join(' ') };
  const trimIssue = useMemo(() => {
    if (action !== 'trim' || cut === plies.length - 1) return null;
    const entries = entriesOf(reps.map((r) => (r.id === rep.id ? { ...r, lines: replaced(trimmed) } : r)));
    return problems(entries).find((p) => p.ids.includes(`${rep.id}:${line.id}`))?.message ?? null;
  }, [action, cut, reps]);

  async function run(lines: Line[]) {
    setBusy(true);
    const ok = await onSave([{ rep: rep.id, lines }]);
    setBusy(false);
    if (ok) onClose();
    return ok;
  }

  return (
    <div class="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div class={`sheet lm-sheet ${action === 'trim' ? 'wide' : ''}`} role="dialog" aria-label={`Editar ${title}`}>
        <div class="gate-body">
          <span class="eyebrow">{action === 'rename' ? 'Renombrar línea' : action === 'trim' ? 'Recortar línea' : 'Borrar línea'}</span>
          <h2 class="lm-sheet-title">{title}</h2>
          {action === 'rename' && (
            <form class="lm-form" onSubmit={(e) => { e.preventDefault(); if (name.trim()) run(replaced({ ...line, white: name.trim() })); }}>
              <input class="input small" value={name} maxLength={120} aria-label="Nuevo nombre" autoFocus onInput={(e) => setName((e.target as HTMLInputElement).value)} />
              <button type="submit" class="btn primary small" disabled={!name.trim() || name.trim() === title || busy}>Guardar</button>
            </form>
          )}
          {action === 'trim' && (
            <>
              <p class="help">Toca la última jugada que quieres conservar. Lo que viene después se borra.</p>
              <p class="trim-moves">
                {plies.map((p, i) => (
                  <button type="button" class={`trim-move ${i <= cut ? 'kept' : 'cut'} ${i === cut ? 'last' : ''}`} onClick={() => setCut(i)}>{p.turn === 'w' || i === 0 ? p.label : p.san}</button>
                ))}
              </p>
              {trimIssue && <p class="form-error" role="alert">{trimIssue}</p>}
              <div class="row-actions">
                <button type="button" class="btn primary small" disabled={busy || cut === plies.length - 1 || !!trimIssue} onClick={() => run(replaced(trimmed))}>
                  {cut === plies.length - 1 ? 'Elige dónde cortar' : `Recortar tras ${plies[cut].label}`}
                </button>
              </div>
            </>
          )}
          {action === 'delete' && (
            <div class="confirm">
              <span>Sus partidas y su emblema se conservan.</span>
              <button type="button" class="btn danger small" disabled={busy} onClick={async () => {
                const before = rep.lines;
                if (await run(rep.lines.filter((x) => x.id !== line.id))) onDeleted(rep, before, lineTitleOf(line));
              }}>Borrar</button>
            </div>
          )}
        </div>
        <div class="sheet-foot"><span /><button type="button" class="btn ghost" onClick={onClose}>Cerrar</button></div>
      </div>
    </div>
  );
}
