/**
 * Sharing a repertoire by Lichess username (like a Lichess study): the owner's (or the master's) sheet to invite and
 * take people out, «Compartidos conmigo» on the cover, and what someone it is shared with can do in the Biblioteca:
 * copy lines to a repertoire of their own, export them, or leave.
 */
import { useEffect, useState } from 'preact/hooks';
import type { MemberList, Repertoire, Role, ShareInfo, SharedWorld } from '../../shared/types';
import { OWN, lineTitleOf } from '../../shared/repertoire';
import { ApiError, type InviteResult } from '../lib/api';
import { lichessProfile } from '../lib/lichess';
import { Emblem } from './Emblem';
import { Check, Icon, Toggle } from './parts';
import { downloadPgn, useEscape, type Toast } from './OwnEditor';
import { plural } from './format';
import { tr, tx, tl, locale } from '../lib/i18n';

/** What someone a repertoire is shared with may do (the master sets it per person in the Sala). */
export const ROLE_LABEL: Record<Role, string> = { collab: tl('Colaborador'), viewer: tl('Visualizador') };
export const ROLE_HINT: Record<Role, string> = {
  collab: tl('Puedes añadir y cambiar líneas y capítulos, ajustar el análisis y depurarlo, como su dueño.'),
  viewer: tl('Lo entrenas y puedes depurarlo, pero no cambias sus líneas.'),
};
const list = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}`);

/** «hoy», «ayer», «hace 5 días», or the date. */
export function ago(iso: string) {
  const days = Math.floor((Date.now() - Date.parse(iso)) / 864e5);
  if (days <= 0) return tr('hoy');
  if (days === 1) return tr('ayer');
  if (days < 30) return tr('hace {0} días', days);
  return new Date(iso).toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
}

/** What an invitation did, in one or two sentences. */
export function inviteSummary(r: InviteResult) {
  const out: string[] = [];
  const one = (n: number, a: string, b: string, ...x: string[]) => tr(n === 1 ? a : b, ...x);
  if (r.added.length) out.push(one(r.added.length, tl('{0} ya lo tiene.'), tl('{0} ya lo tienen.'), list(r.added)));
  if (r.waiting.length) out.push(one(r.waiting.length, tl('{0} lo verá al entrar por primera vez a Traynsko.'), tl('{0} lo verán al entrar por primera vez a Traynsko.'), list(r.waiting)));
  if (r.already.length) out.push(one(r.already.length, tl('Ya estaba: {0}.'), tl('Ya estaban: {0}.'), list(r.already)));
  if (r.unknown.length) out.push(one(r.unknown.length, tl('No existe en Lichess: {0}.'), tl('No existen en Lichess: {0}.'), list(r.unknown)));
  return out.join(' ');
}

/* ---------------- «Compartidos conmigo» on the cover ---------------- */

export function SharedRepertoires({ worlds, currentId, onOpen }: { worlds: SharedWorld[]; currentId: string | null; onOpen(w: SharedWorld): void }) {
  return (
    <section class="mine shared-mine" aria-label={tr('Compartidos conmigo')}>
      <div class="mine-head"><h2 class="section-title">{tr('Compartidos conmigo')}</h2></div>
      {worlds.length === 0 ? (
        <p class="help">{tr('Cuando tu entrenador o un compañero te comparta un repertorio, aparecerá aquí.')}</p>
      ) : (
        <ul class="world-grid mine-grid">
          {worlds.map((w, i) => (
            <li style={{ '--i': i } as any}>
              <button type="button" class={`world-card ${w.id === currentId ? 'current' : ''} ${w.isNew ? 'is-new' : ''}`} style={{ '--h': w.hue } as any} onClick={() => onOpen(w)}>
                <Emblem emblem={w.emblem} hue={w.hue} size={64} />
                <span class="wc-text">
                  <span class="wc-name">{w.name}{w.isNew && <span class="new-badge">{tr('Nuevo')}</span>}</span>
                  <span class="wc-sub">{tr('De {0}', w.ownerName)}{w.role === 'viewer' ? tr(' · solo para entrenar') : ''}</span>
                  <span class="wc-meta">{plural(w.lineCount, 'línea', 'líneas')} · {plural(w.repCount, 'capítulo', 'capítulos')}</span>
                  <span class="wc-enter">{w.id === currentId ? tr('Continuar') : tr('Entrar')}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/* ---------------- the owner's (or the master's) sheet: who has it ---------------- */

export interface ShareOps {
  list(): Promise<MemberList>;
  invite(users: string[]): Promise<InviteResult>;
  remove(id: string): Promise<MemberList>;
}

export function ShareSheet({ name, ops, master, copyable, onCopyable, onClose, toast, onAuthError }: {
  name: string; ops: ShareOps;
  /** the master's invitation also approves the account */
  master?: boolean;
  copyable?: boolean; onCopyable?(v: boolean): Promise<boolean>;
  onClose(): void; toast: Toast; onAuthError(e: unknown): boolean;
}) {
  const [data, setData] = useState<MemberList | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  useEscape(onClose);
  const fail = (e: unknown) => { if (!onAuthError(e)) setErr(e instanceof Error ? e.message : String(e)); };
  const load = () => { setErr(null); ops.list().then(setData).catch(fail); };
  useEffect(load, []);

  async function invite(e: Event) {
    e.preventDefault();
    const users = text.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);
    if (!users.length || busy) return;
    if (users.length > 50) { setErr(tr('Como mucho 50 nombres a la vez.')); return; }
    setBusy(true); setErr(null); setSaid(null);
    try {
      const r = await ops.invite(users);
      setData({ members: r.members, pending: r.pending });
      setSaid(inviteSummary(r));
      if (!r.unknown.length) setText(''); else setText(r.unknown.join(' '));
    } catch (e) { fail(e); }
    setBusy(false);
  }
  async function remove(id: string, who: string, waiting: boolean) {
    setBusy(true); setErr(null);
    try { setData(await ops.remove(id)); setRemoving(null); toast(waiting ? tr('Invitación a {0} cancelada.', who) : tr('{0} ya no tiene «{1}».', who, name), 'good'); }
    catch (e) { fail(e); }
    setBusy(false);
  }

  const count = data ? data.members.length + data.pending.length : 0;
  return (
    <div class="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div class="sheet lm-sheet wide share-sheet" role="dialog" aria-label={tr('Compartir {0}', name)}>
        <div class="gate-body">
          <span class="eyebrow">{tr('Compartir')}</span>
          <h2 class="lm-sheet-title">{name}</h2>
          <form class="share-invite" onSubmit={invite}>
            <label class="field-label" for="share-users">{tr('Usuarios de Lichess')}</label>
            <div class="share-row">
              <input id="share-users" class="input" value={text} placeholder={tr('usuario1, usuario2…')} autoComplete="off" autoCapitalize="off" spellcheck={false} autoFocus
                onInput={(e) => setText((e.target as HTMLInputElement).value)} />
              <button type="submit" class="btn primary" disabled={busy || !text.trim()}>{busy ? tr('Invitando…') : tr('Invitar')}</button>
            </div>
            <p class="help small">
              {master
                ? tr('Tu invitación también aprueba su cuenta. Si aún no ha entrado nunca a Traynsko, lo verá al entrar.')
                : tr('Lo verá en «Compartidos conmigo», sin aceptar nada, y podrá editarlo y depurarlo contigo (colaborador). Si aún no tiene acceso a Traynsko, el maestro aprueba antes su cuenta.')}
            </p>
          </form>
          {said && <p class="notice good share-said" role="status">{said}</p>}
          {err && <p class="form-error" role="alert">{err}</p>}

          <div class="mine-head share-head">
            <span class="field-label">{tr('Lo tienen')}</span>
            {data && <span class="hint-text">{count}/{OWN.members}</span>}
          </div>
          {!data && !err && <div class="loading"><div class="spinner" />{tr('Cargando…')}</div>}
          {data && count === 0 && <p class="help">{tr('Todavía no lo has compartido con nadie.')}</p>}
          {data && count > 0 && (
            <ul class="member-list">
              {data.members.map((m) => (
                <li class="member">
                  <span class="mb-id">
                    <a class="mb-name" href={lichessProfile(m.id)} target="_blank" rel="noopener noreferrer">{m.name}</a>
                    <span class="mb-meta"><span class={`role-tag rt-${m.role}`} title={tr(ROLE_HINT[m.role])}>{tr(ROLE_LABEL[m.role])}</span> · {m.entered ? tr('Activo {0}', ago(m.last)) : tr('Aún no lo ha abierto')}{master && m.invitedBy ? tr(' · invitado por {0}', m.invitedBy) : ''}</span>
                  </span>
                  {removing === m.id ? (
                    <span class="confirm inline wrap-confirm">
                      <span>{tr('¿Quitar a {0}?', m.name)}</span>
                      <button type="button" class="btn danger small" disabled={busy} onClick={() => remove(m.id, m.name, false)}>{tr('Quitar')}</button>
                      <button type="button" class="btn ghost small" onClick={() => setRemoving(null)}>{tr('No')}</button>
                    </span>
                  ) : (
                    <button type="button" class="btn ghost small" onClick={() => setRemoving(m.id)}>{tr('Quitar')}</button>
                  )}
                </li>
              ))}
              {data.pending.map((p) => (
                <li class="member waiting">
                  <span class="mb-id">
                    <span class="mb-name">{p.id}</span>
                    <span class="mb-meta">{tr('Invitado {0}{1} · lo verá al entrar a Traynsko', ago(p.at), master && p.by ? ` por ${p.by}` : '')}</span>
                  </span>
                  <button type="button" class="btn ghost small" disabled={busy} onClick={() => remove(p.id, p.id, true)}>{tr('Cancelar')}</button>
                </li>
              ))}
            </ul>
          )}
          {data && data.members.length > 0 && <p class="help small">{tr('Quien quitas pierde el acceso al instante. Sus partidas y récords se conservan, por si vuelves a invitarle.')}</p>}

          {onCopyable && (
            <div class="toggle-row sheet-sep">
              <span class="tr-text"><b>{tr('Permitir copias')}</b><small>{tr('Quien lo tenga podrá copiar líneas a sus propios repertorios y exportarlas en PGN.')}</small></span>
              <Toggle id="share-copyable" checked={!!copyable} label={tr('Permitir copias')} onChange={(v) => { onCopyable(v); }} />
            </div>
          )}
        </div>
        <div class="sheet-foot"><span /><button type="button" class="btn ghost" onClick={onClose}>{tr('Cerrar')}</button></div>
      </div>
    </div>
  );
}

/* ---------------- a repertoire shared with me: copy, export, leave ---------------- */

export function MemberTools({ share, worldName, reps, room, onCopy, onLeave }: {
  share: ShareInfo; worldName: string; reps: Repertoire[];
  /** there is room for one more repertoire of one's own */
  room: boolean;
  onCopy(name: string, pick: Record<string, string[]>): Promise<boolean>;
  onLeave(): Promise<void>;
}) {
  const [copying, setCopying] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const total = reps.reduce((n, r) => n + r.lines.length, 0);
  // a collaborator has it as its own: copying it is always allowed
  const copy = (share.copyable || share.role === 'collab') && total > 0;
  return (
    <>
      <div class="own-bar member-bar">
        <span class="own-count">{tx('De {0} · {1}', <b>{share.ownerName}</b>, <span class={`role-tag rt-${share.role}`} title={tr(ROLE_HINT[share.role])}>{tr(ROLE_LABEL[share.role])}</span>)}</span>
        <span class="own-actions">
          {copy && <button type="button" class="btn ghost small" onClick={() => setCopying(true)}><Icon name="copy" size={16} />{tr('Copiar a mis repertorios')}</button>}
          {copy && <button type="button" class="btn ghost small" onClick={() => downloadPgn(worldName, reps)}><Icon name="download" size={16} />{tr('Exportar PGN')}</button>}
          {!leaving && <button type="button" class="btn ghost small" onClick={() => setLeaving(true)}><Icon name="logout" size={16} />{tr('Salir')}</button>}
        </span>
      </div>
      {leaving && (
        <div class="confirm wrap-confirm">
          <span>{tr('¿Salir de «{0}»? Dejará de aparecer en tu portada; para volver, pide que te inviten otra vez.', worldName)}</span>
          <button type="button" class="btn danger small" disabled={busy} onClick={async () => { setBusy(true); await onLeave(); setBusy(false); }}>{tr('Salir')}</button>
          <button type="button" class="btn ghost small" onClick={() => setLeaving(false)}>{tr('No')}</button>
        </div>
      )}
      {copying && <CopySheet worldName={worldName} reps={reps} room={room} onClose={() => setCopying(false)} onCopy={async (n, p) => { const ok = await onCopy(n, p); if (ok) setCopying(false); return ok; }} />}
    </>
  );
}

/** Choose lines (up to `OWN.lines`) for a new repertoire of one's own. */
function CopySheet({ worldName, reps, room, onClose, onCopy }: {
  worldName: string; reps: Repertoire[]; room: boolean; onClose(): void;
  onCopy(name: string, pick: Record<string, string[]>): Promise<boolean>;
}) {
  const withLines = reps.filter((r) => r.lines.length);
  const total = withLines.reduce((n, r) => n + r.lines.length, 0);
  const key = (r: string, l: string) => `${r}\u0000${l}`;
  const [name, setName] = useState(worldName.slice(0, OWN.name));
  const [picked, setPicked] = useState<Set<string>>(() => new Set(total <= OWN.lines ? withLines.flatMap((r) => r.lines.map((l) => key(r.id, l.id))) : []));
  const [open, setOpen] = useState<string | null>(withLines.length === 1 ? withLines[0].id : null);
  const [busy, setBusy] = useState(false);
  useEscape(onClose);
  const n = picked.size;
  const toggle = (keys: string[], on: boolean) => setPicked((s) => { const x = new Set(s); keys.forEach((k) => (on ? x.add(k) : x.delete(k))); return x; });
  const ok = room && n > 0 && n <= OWN.lines && !!name.trim();

  async function submit(e: Event) {
    e.preventDefault();
    if (!ok || busy) return;
    const pick: Record<string, string[]> = {};
    for (const r of withLines) {
      const ids = r.lines.filter((l) => picked.has(key(r.id, l.id))).map((l) => l.id);
      if (ids.length) pick[r.id] = ids;
    }
    setBusy(true);
    if (!(await onCopy(name.trim(), pick))) setBusy(false);
  }

  return (
    <div class="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form class="sheet lm-sheet wide copy-sheet" aria-label={tr('Copiar a mis repertorios')} onSubmit={submit}>
        <div class="gate-body">
          <span class="eyebrow">{tr('Copiar a mis repertorios')}</span>
          <h2 class="lm-sheet-title">{worldName}</h2>
          <label class="field-label" for="copy-name">{tr('Nombre de tu copia')}</label>
          <input id="copy-name" class="input" value={name} maxLength={OWN.name} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
          <div class="mine-head share-head">
            <span class="field-label">{tr('Líneas')}</span>
            <span class={`hint-text ${n > OWN.lines ? 'bad-text' : ''}`}>{n}/{OWN.lines}</span>
          </div>
          <ul class="copy-chapters">
            {withLines.map((r) => {
              const keys = r.lines.map((l) => key(r.id, l.id));
              const on = keys.filter((k) => picked.has(k)).length;
              const state = on === 0 ? 'off' : on === keys.length ? 'on' : 'mixed';
              return (
                <li class="copy-chap">
                  <div class="copy-chap-row">
                    <Check state={state} label={tr('Todas las líneas de {0}', r.name)} onToggle={() => toggle(keys, state !== 'on')} />
                    <button type="button" class="copy-chap-name" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}>
                      <span>{r.name}</span><span class="hint-text">{on}/{r.lines.length}</span><Icon name="chevron" size={14} />
                    </button>
                  </div>
                  {open === r.id && (
                    <ul class="copy-lines">
                      {r.lines.map((l) => {
                        const k = key(r.id, l.id);
                        return (
                          <li class="copy-line">
                            <Check state={picked.has(k) ? 'on' : 'off'} label={lineTitleOf(l)} onToggle={() => toggle([k], !picked.has(k))} />
                            <span class="copy-line-name" onClick={() => toggle([k], !picked.has(k))}>{lineTitleOf(l)}</span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
          {!room && <p class="form-error">{tr('Ya tienes el máximo de repertorios: borra uno de los tuyos para copiar este.')}</p>}
          {room && n > OWN.lines && <p class="form-error">{tr('Un repertorio tiene como máximo {0} líneas: quita {1}.', OWN.lines, n - OWN.lines)}</p>}
          {room && n <= OWN.lines && <p class="help small">{tr('Tu copia es tuya: la editas sin tocar el original, y no recibe sus cambios.')}</p>}
        </div>
        <div class="sheet-foot">
          <button type="button" class="btn ghost" onClick={onClose}>{tr('Cancelar')}</button>
          <button type="submit" class="btn primary" disabled={!ok || busy}>{busy ? tr('Copiando…') : tr('Copiar {0}', plural(n, 'línea', 'líneas'))}</button>
        </div>
      </form>
    </div>
  );
}

/** The cover's old-key form says this when keys no longer work. */
export const isKeysRetired = (e: unknown) => e instanceof ApiError && e.code === 'keys_retired';
