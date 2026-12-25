import { useEffect, useRef, useState } from 'preact/hooks';
import type { AccountInfo, AdminWorld, Emblem as EmblemName, GameRecord, GameSummary, Member, PlayerStats, PublicWorld } from '../../shared/types';
import { OWN } from '../../shared/repertoire';
import { ACCOUNT_PREFIX } from '../../shared/atlas';
import { lichessProfile } from '../lib/lichess';
import { depBatch, depJob, depProgress, depurateAll, type DepBatch, type DepJob } from '../lib/depuration';
import { api, type Access as Level } from '../lib/api';
import { parseRepertoire, lineName, type ParseReport } from '../lib/pgn';
import { Emblem, EMBLEMS, HUES } from './Emblem';
import { GameList, fmtPts } from './GameList';
import { GameViewer } from './GameViewer';
import { Icon, PieceDot, Segmented, Toggle } from './parts';
import { ROLE_HINT, ShareSheet } from './Sharing';

type Toast = (t: string, k?: 'info' | 'good' | 'bad') => void;

interface Props {
  token: string;
  boardTheme: string;
  toast: Toast;
  onExit(): void;
  onLogout(): void;
  onAuthFail(e: unknown): boolean;
  onPlay(token: string, world: PublicWorld): void;
  /** this device's Lichess token: «Depurar los que no estén al día» needs it for the explorer */
  lichessToken: string | null;
}

export function AdminRoom(p: Props) {
  const [worlds, setWorlds] = useState<AdminWorld[] | null>(null);
  const [accounts, setAccounts] = useState<AccountInfo[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [view, setView] = useState<'worlds' | 'requests' | 'accounts' | 'users'>('worlds');
  const [person, setPerson] = useState<string | null>(null);
  const [focus, setFocus] = useState<string | null>(null);   // person whose games to show when opening a repertoire from a profile
  const [creating, setCreating] = useState(false);
  const [keys, setKeys] = useState<{ keysUntil: string; keysActive: boolean } | null>(null);
  const [usage, setUsage] = useState<Awaited<ReturnType<typeof api.admin.usage>> | null>(null);

  const load = async () => {
    setErr(null);
    try {
      const [w, a, c, u] = await Promise.all([api.admin.overview(p.token), api.admin.accounts(p.token), api.admin.config(p.token), api.admin.usage(p.token).catch(() => null)]);
      setWorlds(w);
      setAccounts(a);
      setKeys(c);
      setUsage(u);
    }
    catch (e: any) { if (!p.onAuthFail(e)) setErr(e.message); }
  };
  useEffect(() => { load(); }, []);
  // after a round of depurations, what it cost
  useEffect(() => depBatch.subscribe((b) => { if (b && b.state !== 'run') api.admin.usage(p.token).then(setUsage).catch(() => undefined); }), []);

  const guard = async (fn: () => Promise<unknown>, ok?: string) => {
    try { await fn(); if (ok) p.toast(ok, 'good'); await load(); return true; }
    catch (e: any) { if (!p.onAuthFail(e)) p.toast(e.message, 'bad'); return false; }
  };

  const world = worlds?.find((w) => w.id === sel) ?? null;
  const everyone = worlds ? people(worlds) : [];
  const who = person ? everyone.find((x) => x.id === person) ?? null : null;
  const back = sel ? () => { setSel(null); setFocus(null); } : who ? () => setPerson(null) : p.onExit;
  const backLabel = sel ? (who ? who.name : 'Todos los repertorios') : who ? 'Todos los usuarios' : 'Salir de la Sala';
  const pending = (accounts ?? []).filter((a) => a.status === 'pending');
  const setAccount = (a: AccountInfo, patch: { status?: 'approved' | 'rejected' | 'suspended'; repLimit?: number | null }, ok: string) =>
    guard(() => api.admin.updateAccount(p.token, a.id, patch), ok);
  const setAccess: OnAccess = (w, id, name, to) => guard(() => api.admin.setAccess(p.token, w.id, id, to, name), LEVEL_OK[to](name, w.name));

  return (
    <div class="room">
      <header class="room-top">
        <button type="button" class="btn ghost small" onClick={back}>
          <span class="back">‹</span>{backLabel}
        </button>
        <div class="room-title"><span class="star">★</span><span>Sala del maestro</span></div>
        <button type="button" class="btn ghost small" onClick={p.onLogout}>Cerrar sesión</button>
      </header>

      <div class="page-inner">
        {err && <p class="notice bad">{err} <button type="button" class="btn ghost small" onClick={load}>Reintentar</button></p>}
        {!worlds && !err && <div class="loading"><div class="spinner" />Abriendo la Sala…</div>}

        {worlds && !world && !who && (
          <div class="segmented room-nav" role="tablist" aria-label="Sala del maestro">
            <button type="button" role="tab" aria-selected={view === 'worlds'} class={view === 'worlds' ? 'active' : ''} onClick={() => setView('worlds')}>Repertorios · {worlds.filter((w) => !w.deletedAt).length}</button>
            <button type="button" role="tab" aria-selected={view === 'requests'} class={`${view === 'requests' ? 'active' : ''} ${pending.length ? 'has-news' : ''}`} onClick={() => setView('requests')}>Solicitudes · {pending.length}</button>
            <button type="button" role="tab" aria-selected={view === 'accounts'} class={view === 'accounts' ? 'active' : ''} onClick={() => setView('accounts')}>Cuentas · {(accounts ?? []).length}</button>
            <button type="button" role="tab" aria-selected={view === 'users'} class={view === 'users' ? 'active' : ''} onClick={() => setView('users')}>Usuarios · {everyone.length}</button>
          </div>
        )}

        {worlds && !world && !who && view === 'requests' && <RequestsList list={pending} onSet={setAccount} />}
        {worlds && !world && !who && view === 'accounts' && <AccountsList list={accounts ?? []} onSet={setAccount} />}
        {worlds && !world && !who && view === 'users' && <UsersList people={everyone} onOpen={setPerson} />}
        {worlds && !world && who && (
          <Profile person={who} onAccess={setAccess} onGames={(w) => { setFocus(who.id); setSel(w.id); }} />
        )}

        {worlds && !world && !who && view === 'worlds' && (
          <>
            <header class="page-head">
              <div>
                <span class="eyebrow">Tus repertorios</span>
                <h1>Repertorios</h1>
                <p class="lede">Crea un repertorio y compártelo con tus alumnos por su usuario de Lichess, como un estudio. Lo que creen ellos también aparece aquí.</p>
              </div>
              <button type="button" class="btn primary" onClick={() => setCreating(true)}>+ Nuevo repertorio</button>
            </header>
            {keys && <KeysBanner keys={keys} onSet={(iso, ok) => guard(() => api.admin.setKeysUntil(p.token, iso), ok)} />}
            {usage && <UsagePanel usage={usage} />}
            <DepurateAll worlds={worlds} token={p.token} lichessToken={p.lichessToken} />
            {worlds.length === 0 && (
              <div class="empty"><h2>Todavía no hay repertorios</h2><p>Crea el primero, por ejemplo «Benko», y compártelo con tus alumnos.</p></div>
            )}
            <ul class="admin-worlds">
              {worlds.map((w, i) => (
                <li class={`aw ${w.active && !w.deletedAt ? '' : 'hidden-world'}`}>
                  <button type="button" class="aw-main" onClick={() => setSel(w.id)}>
                    <Emblem emblem={w.emblem} hue={w.hue} size={48} />
                    <span class="aw-id">
                      <span class="aw-name">{w.name}{w.deletedAt && <em class="tag bad">Borrado</em>}{!w.active && <em class="tag">Cerrado</em>}{w.owner && <em class="tag own">De {w.ownerName}</em>}{w.copyable && <em class="tag">Copiable</em>}</span>
                      <span class="aw-meta">{w.lineCount} líneas · {peopleOf(w).length} {peopleOf(w).length === 1 ? 'persona' : 'personas'} · {w.gameCount} partidas</span>
                    </span>
                    {keys?.keysActive && !w.keyless && <span class="aw-key"><span class="field-label">Clave antigua</span><code>{w.password}</code></span>}
                  </button>
                  <span class="aw-order">
                    <button type="button" class="icon-btn" aria-label="Subir" disabled={i === 0} onClick={() => guard(() => api.admin.moveWorld(p.token, w.id, 'up'))}>▲</button>
                    <button type="button" class="icon-btn" aria-label="Bajar" disabled={i === worlds.length - 1} onClick={() => guard(() => api.admin.moveWorld(p.token, w.id, 'down'))}>▼</button>
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}

        {world && <WorldEditor key={world.id} world={world} {...p} guard={guard} keys={keys} initialStudent={focus} onAccess={setAccess} onDeleted={() => { setSel(null); load(); }} onReload={load} />}
      </div>

      {creating && (
        <CreateWorld
          onClose={() => setCreating(false)}
          onCreate={async (w) => {
            try {
              const created = await api.admin.createWorld(p.token, w);
              setCreating(false);
              p.toast(`«${created.name}» creado.`, 'good');
              await load();
              setSel(created.id);
            } catch (e: any) { if (!p.onAuthFail(e)) p.toast(e.message, 'bad'); }
          }}
        />
      )}
    </div>
  );
}

/* ---------------- one world ---------------- */

function WorldEditor({ world, token, boardTheme, toast, guard, keys, onPlay, onAuthFail, onDeleted, onReload, initialStudent, onAccess }: Props & {
  world: AdminWorld; guard(fn: () => Promise<unknown>, ok?: string): Promise<boolean>; onDeleted(): void; onReload(): void;
  keys: { keysUntil: string; keysActive: boolean } | null;
  initialStudent: string | null; onAccess: OnAccess;
}) {
  const [name, setName] = useState(world.name);
  const [subtitle, setSubtitle] = useState(world.subtitle);
  const [emblem, setEmblem] = useState<EmblemName>(world.emblem);
  const [hue, setHue] = useState(world.hue);
  const dirty = name !== world.name || subtitle !== world.subtitle || emblem !== world.emblem || hue !== world.hue;
  const [sharing, setSharing] = useState(false);
  const [games, setGames] = useState<GameSummary[] | null>(null);
  const [student, setStudent] = useState<string | null>(initialStudent);
  const [open, setOpen] = useState<GameRecord | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);

  const loadGames = () => api.admin.games(token, world.id).then(setGames).catch((e) => { if (!onAuthFail(e)) toast(e.message, 'bad'); });
  useEffect(() => { loadGames(); }, [world.id, world.gameCount]);

  async function copy(text: string) {
    try { await navigator.clipboard.writeText(text); toast('Clave copiada.', 'good'); } catch { toast('No se pudo copiar.', 'bad'); }
  }
  async function play() {
    try { const r = await api.admin.enter(token, world.id); onPlay(r.token, r.world); }
    catch (e: any) { if (!onAuthFail(e)) toast(e.message, 'bad'); }
  }

  const shownGames = games && student ? games.filter((g) => g.playerKey === student) : games;

  return (
    <div class="editor">
      <header class="editor-head" style={{ '--h': hue } as any}>
        <Emblem emblem={emblem} hue={hue} size={84} />
        <div class="editor-id">
          <span class="eyebrow">{!world.active ? 'Cerrado' : world.owner ? `De ${world.ownerName}` : 'Tuyo'}{world.copyable ? ' · se puede copiar' : ''}</span>
          <h1>{name || 'Sin nombre'}</h1>
          {subtitle && <p class="lede">{subtitle}</p>}
        </div>
        <button type="button" class="btn primary" onClick={play}>Jugar en este repertorio</button>
      </header>

      {world.deletedAt && (
        <div class="notice bad deleted-note">
          Su dueño lo borró el {fmtDay(world.deletedAt)}. Se elimina para siempre el {fmtDay(new Date(Date.parse(world.deletedAt) + OWN.keepDeletedDays * 864e5).toISOString())}.
          <button type="button" class="btn primary small" onClick={() => guard(() => api.admin.restore(token, world.id), `«${world.name}» restaurado.`)}>Restaurar</button>
        </div>
      )}

      <OwnerPanel world={world} onSet={(owner, ok) => guard(() => api.admin.setOwner(token, world.id, owner), ok)} />
      <ActivityPanel token={token} world={world} onAuthFail={onAuthFail} />

      {/* Sharing */}
      <section class="panel">
        <div class="panel-head">
          <h2 class="section-title">Compartir</h2>
          <button type="button" class="btn primary small" onClick={() => setSharing(true)}><Icon name="people" size={16} />Compartir</button>
        </div>
        <p class="help">Lo tienen {world.members.filter((m) => m.kind === 'account' && !m.blocked && m.id !== ACCOUNT_PREFIX + (world.owner ?? '')).length} {world.members.filter((m) => m.kind === 'account' && !m.blocked && m.id !== ACCOUNT_PREFIX + (world.owner ?? '')).length === 1 ? 'persona' : 'personas'}{world.invites.length ? ` y ${world.invites.length} ${world.invites.length === 1 ? 'invitación espera' : 'invitaciones esperan'} su primera entrada` : ''}. Invitas por usuario de Lichess; tu invitación también aprueba la cuenta.</p>
        {keys?.keysActive && !world.keyless && (
          <div class="key-row">
            <span class="field-label">Clave antigua</span>
            <code class="key">{world.password}</code>
            <button type="button" class="btn ghost small" onClick={() => copy(world.password)}><Icon name="copy" size={16} />Copiar</button>
            <span class="help">Funciona hasta el {fmtDay(keys.keysUntil)}: quien entra con ella queda invitado.</span>
          </div>
        )}
        <div class="toggle-row">
          <span class="tr-text"><b>Quien lo recibe</b><small>{world.memberRole === 'collab' ? 'Colabora: añade y cambia líneas y capítulos, ajusta el análisis y lo depura.' : 'Lo entrena y lo depura, sin cambiarlo.'} En «Personas» lo cambias para cada una.</small></span>
          <Segmented id="world-role" value={world.memberRole} options={ROLE_OPTIONS}
            onChange={(v) => v !== world.memberRole && guard(() => api.admin.updateWorld(token, world.id, { memberRole: v }), v === 'collab' ? 'Quien lo tiene ya puede cambiarlo y depurarlo.' : 'Quien lo tiene lo entrena sin cambiarlo (salvo a quien hagas colaborador).')} />
        </div>
        <div class="toggle-row">
          <span class="tr-text"><b>Abierto</b><small>Apagado, nadie entra (ni su dueño); tú sí, desde aquí.</small></span>
          <Toggle id="world-active" checked={world.active} label="Abierto" onChange={(v) => guard(() => api.admin.updateWorld(token, world.id, { active: v }), v ? 'Repertorio abierto.' : 'Repertorio cerrado: nadie puede entrar.')} />
        </div>
      </section>
      {sharing && (
        <ShareSheet name={world.name} master copyable={world.copyable} toast={toast} onAuthError={onAuthFail}
          onClose={() => { setSharing(false); onReload(); }}
          onCopyable={(v) => guard(() => api.admin.updateWorld(token, world.id, { copyable: v }), v ? 'Quien lo tenga podrá copiarlo.' : 'Ya no se puede copiar.')}
          ops={{ list: () => api.admin.members(token, world.id), invite: (u) => api.admin.invite(token, world.id, u), remove: (id) => api.admin.removeMember(token, world.id, id) }} />
      )}

      {/* Identity */}
      <section class="panel">
        <h2 class="section-title">Identidad</h2>
        <div class="two-col">
          <div>
            <label class="field-label" for="w-name">Nombre</label>
            <input id="w-name" class="input" value={name} maxLength={60} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
          </div>
          <div>
            <label class="field-label" for="w-sub">Descripción corta</label>
            <input id="w-sub" class="input" value={subtitle} maxLength={120} placeholder="Gambito Benko con negras" onInput={(e) => setSubtitle((e.target as HTMLInputElement).value)} />
          </div>
        </div>
        <EmblemPicker emblem={emblem} hue={hue} onEmblem={setEmblem} onHue={setHue} />
        <div class="row-actions">
          <button type="button" class="btn primary" disabled={!dirty || !name.trim()} onClick={() => guard(() => api.admin.updateWorld(token, world.id, { name: name.trim(), subtitle: subtitle.trim(), emblem, hue }), 'Cambios guardados.')}>Guardar identidad</button>
          {dirty && <button type="button" class="btn ghost" onClick={() => { setName(world.name); setSubtitle(world.subtitle); setEmblem(world.emblem); setHue(world.hue); }}>Descartar</button>}
        </div>
      </section>

      {/* Repertoires */}
      <RepertoireAdmin world={world} token={token} guard={guard} toast={toast} />

      {/* People */}
      <section class="panel">
        <h2 class="section-title">Personas</h2>
        {peopleOf(world).length === 0 ? (
          <p class="help">Quien lo abra aparecerá aquí, con su acceso y sus partidas.</p>
        ) : (
          <div class="table-wrap">
            <table class="students">
              <thead><tr><th>Persona</th><th>Partidas</th><th>Puntos</th><th>Errores / partida</th><th>Última vez</th><th>Acceso</th></tr></thead>
              <tbody>
                {peopleOf(world).map((x) => (
                  <tr class={`${student === x.id ? 'sel' : ''} ${x.member?.blocked ? 'blocked' : ''}`} onClick={() => setStudent(student === x.id ? null : x.id)}>
                    <td><b>{x.name}</b>{x.kind === 'account' && <em class="tag">Lichess</em>}</td>
                    <td>{x.stats?.games ?? 0}</td>
                    <td>{x.stats ? <>{fmtPts(x.stats.points)} <em>({Math.round((x.stats.points / Math.max(1, x.stats.games)) * 100)}%)</em></> : '—'}</td>
                    <td>{x.stats ? (x.stats.lineErrors / Math.max(1, x.stats.games)).toFixed(1) : '—'}</td>
                    <td>{fmtDay(x.last)}</td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <AccessSwitch id={`acc-${world.id}-${x.id}`} world={world} person={x.id} name={x.name} kind={x.kind} member={x.member} onAccess={onAccess} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Games */}
      <section class="panel">
        <div class="panel-head">
          <h2 class="section-title">{student ? `Partidas de ${games?.find((g) => g.playerKey === student)?.playerName ?? 'este alumno'}` : 'Partidas'}</h2>
          {student && <button type="button" class="btn ghost small" onClick={() => setStudent(null)}>Ver todas</button>}
        </div>
        {!games && <div class="loading"><div class="spinner" />Cargando…</div>}
        {shownGames && (
          <GameList games={shownGames} showPlayer onOpen={async (id) => { try { setOpen(await api.admin.game(token, id)); } catch (e: any) { toast(e.message, 'bad'); } }}
            empty={<p>Sin partidas guardadas todavía.</p>} />
        )}
      </section>

      {/* Danger */}
      <section class="panel danger-zone">
        <h2 class="section-title">Eliminar repertorio</h2>
        {!confirmDel ? (
          <div class="row-actions">
            <p class="help">Borra el repertorio, sus capítulos y sus {world.gameCount} partidas. No se puede deshacer.</p>
            <button type="button" class="btn ghost small danger-text" onClick={() => setConfirmDel(true)}>Eliminar «{world.name}»</button>
          </div>
        ) : (
          <div class="confirm">
            <span>¿Eliminar «{world.name}» y todo su contenido?</span>
            <button type="button" class="btn danger small" onClick={async () => { if (await guard(() => api.admin.deleteWorld(token, world.id), 'Repertorio eliminado.')) onDeleted(); }}>Eliminar definitivamente</button>
            <button type="button" class="btn ghost small" onClick={() => setConfirmDel(false)}>Cancelar</button>
          </div>
        )}
      </section>

      {open && (
        <GameViewer game={open} boardTheme={boardTheme} toast={toast} onClose={() => setOpen(null)}
          onDelete={async () => { if (await guard(() => api.admin.deleteGame(token, open.id), 'Partida borrada.')) { setOpen(null); loadGames(); } }} />
      )}
    </div>
  );
}

function EmblemPicker({ emblem, hue, onEmblem, onHue }: { emblem: EmblemName; hue: number; onEmblem(e: EmblemName): void; onHue(h: number): void }) {
  return (
    <div class="picker">
      <div>
        <span class="field-label">Emblema</span>
        <div class="emblem-row" role="radiogroup" aria-label="Emblema">
          {EMBLEMS.map((e) => (
            <button type="button" role="radio" aria-checked={emblem === e.id} aria-label={e.label} class={`emblem-opt ${emblem === e.id ? 'active' : ''}`} onClick={() => onEmblem(e.id)}>
              <Emblem emblem={e.id} hue={hue} size={36} />
            </button>
          ))}
        </div>
      </div>
      <div>
        <span class="field-label">Color</span>
        <div class="hue-row" role="radiogroup" aria-label="Color">
          {HUES.map((h) => (
            <button type="button" role="radio" aria-checked={hue === h} aria-label={`Color ${h}`} class={`hue-opt ${hue === h ? 'active' : ''}`} style={{ background: `linear-gradient(hsl(${h} 46% 38%), hsl(${h} 55% 16%))` }} onClick={() => onHue(h)} />
          ))}
        </div>
      </div>
    </div>
  );
}

function CreateWorld({ onClose, onCreate }: { onClose(): void; onCreate(w: { name: string; subtitle: string; emblem: EmblemName; hue: number }): void }) {
  const [name, setName] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [emblem, setEmblem] = useState<EmblemName>('knight');
  const [hue, setHue] = useState(HUES[0]);
  const [busy, setBusy] = useState(false);
  const ok = !!name.trim();
  return (
    <div class="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form class="sheet gate wide" onSubmit={async (e) => { e.preventDefault(); if (!ok) return; setBusy(true); await onCreate({ name: name.trim(), subtitle: subtitle.trim(), emblem, hue }); setBusy(false); }}>
        <div class="gate-head" style={{ '--h': hue } as any}>
          <Emblem emblem={emblem} hue={hue} size={58} />
          <div><span class="eyebrow">Nuevo repertorio</span><h2>{name || 'Sin nombre'}</h2></div>
        </div>
        <div class="gate-body">
          <label class="field-label" for="c-name">Nombre</label>
          <input id="c-name" class="input" value={name} maxLength={60} placeholder="Catalana, Benko, Mesa 1…" autoFocus onInput={(e) => setName((e.target as HTMLInputElement).value)} />
          <label class="field-label" for="c-sub">Descripción corta (opcional)</label>
          <input id="c-sub" class="input" value={subtitle} maxLength={120} placeholder="Gambito Benko con negras" onInput={(e) => setSubtitle((e.target as HTMLInputElement).value)} />
          <EmblemPicker emblem={emblem} hue={hue} onEmblem={setEmblem} onHue={setHue} />
          <p class="help">Después sube su PGN y compártelo con tus alumnos por su usuario de Lichess.</p>
        </div>
        <div class="sheet-foot">
          <button type="button" class="btn ghost" onClick={onClose}>Cancelar</button>
          <button type="submit" class="btn primary" disabled={!ok || busy}>{busy ? 'Creando…' : 'Crear repertorio'}</button>
        </div>
      </form>
    </div>
  );
}

/** While the old keys still work: until when, and the master's say on it. */
function KeysBanner({ keys, onSet }: { keys: { keysUntil: string; keysActive: boolean }; onSet(iso: string, ok: string): Promise<boolean> }) {
  const [ending, setEnding] = useState(false);
  const week = () => new Date(Math.max(Date.now(), Date.parse(keys.keysUntil)) + 7 * 864e5).toISOString();
  if (!keys.keysActive) {
    return (
      <div class="notice keys-banner">
        <span>Las claves antiguas ya no funcionan: los repertorios se comparten por invitación.</span>
        <button type="button" class="btn ghost small" onClick={() => onSet(new Date(Date.now() + 7 * 864e5).toISOString(), 'Las claves vuelven a funcionar 7 días.')}>Reactivarlas 7 días</button>
      </div>
    );
  }
  return (
    <div class="notice gold keys-banner">
      <span>Las claves antiguas funcionan hasta el <b>{fmtDay(keys.keysUntil)}</b>. Quien entra con una queda invitado a ese repertorio, con su cuenta de Lichess.</span>
      <span class="kb-actions">
        <button type="button" class="btn ghost small" onClick={() => onSet(week(), 'Claves alargadas 7 días.')}>Alargar 7 días</button>
        {ending ? (
          <>
            <button type="button" class="btn danger small" onClick={async () => { if (await onSet(new Date(Date.now() - 1000).toISOString(), 'Las claves ya no funcionan.')) setEnding(false); }}>Terminar ahora</button>
            <button type="button" class="btn ghost small" onClick={() => setEnding(false)}>No</button>
          </>
        ) : <button type="button" class="btn ghost small" onClick={() => setEnding(true)}>Terminar ya</button>}
      </span>
    </div>
  );
}

/** This month's use of what everyone shares (Lichess, the server, the database): what the depurations cost. */
function UsagePanel({ usage }: { usage: Awaited<ReturnType<typeof api.admin.usage>> }) {
  const month = new Date(usage.month + '-01T12:00:00Z').toLocaleDateString('es-ES', { month: 'long' });
  const n = (x: number) => Math.round(x).toLocaleString('es-ES');
  const mins = (ms: number) => (ms < 60_000 ? `${Math.round(ms / 1000)} s` : `${(ms / 60_000).toFixed(1).replace('.', ',')} min`);
  const mb = (b: number) => (b < 1e6 ? `${n(b / 1000)} kB` : `${(b / 1e6).toFixed(1).replace('.', ',')} MB`);
  const d = usage.depurations;
  return (
    <section class="notice usage-panel" aria-label="Consumo del mes">
      <span>
        <b>Consumo de {month}</b>: {n(d)} {d === 1 ? 'depuración' : 'depuraciones'} · Lichess respondió {n(usage.lichess)} {usage.lichess === 1 ? 'posición nueva' : 'posiciones nuevas'}
        {usage.requests > 0 && <> en {n(usage.requests)} {usage.requests === 1 ? 'consulta' : 'consultas'}</>}
        {usage.calls > 0 && <> · servidor: {n(usage.calls)} {usage.calls === 1 ? 'llamada' : 'llamadas'}, {mins(usage.ms)}</>}
        {usage.bytes > 0 && <> · base de datos: {mb(usage.bytes)} guardados</>}.
      </span>
      {d > 0 && usage.calls > 0 && (
        <span>Por depuración, de media: {n(usage.lichess / d)} posiciones nuevas, {n(usage.requests / d)} consultas a Lichess, {mins(usage.ms / d)} de servidor y {mb(usage.bytes / d)}. Stockfish corre en el dispositivo de quien depura y no cuesta nada aquí.</span>
      )}
      <span class="usage-top">Cada cuenta puede consultar {n(usage.perDay)} posiciones nuevas al día (el maestro, sin límite); lo que ya está en caché no cuenta, y Lichess atiende una depuración a la vez.{usage.top.length > 0 && <> {usage.top.map((t) => `${t.name}: ${n(t.n)}`).join(' · ')}</>}</span>
    </section>
  );
}

/** «Depurar los que no estén al día»: every repertoire checked, and those with changes depurated one after another. */
function DepurateAll({ worlds, token, lichessToken }: { worlds: AdminWorld[]; token: string; lichessToken: string | null }) {
  const [b, setB] = useState<DepBatch | null>(depBatch.get());
  const [job, setJob] = useState<DepJob | null>(depJob.get());
  useEffect(() => depBatch.subscribe(setB), []);
  useEffect(() => depJob.subscribe(setJob), []);
  const list = worlds.filter((w) => !w.deletedAt && w.lineCount > 0 && !w.tournament);
  const n = (x: number, one: string, many: string) => `${x} ${x === 1 ? one : many}`;
  const summary = (x: DepBatch) => {
    const parts = [
      x.depurated.length ? n(x.depurated.length, 'depurado', 'depurados') : '',
      x.upToDate ? n(x.upToDate, 'ya estaba al día', 'ya estaban al día') : '',
      x.empty ? n(x.empty, 'sin líneas', 'sin líneas') : '',
    ].filter(Boolean);
    return parts.length ? parts.join(' · ') : 'nada que depurar';
  };
  const running = b?.state === 'run';
  return (
    <section class="notice dep-all" aria-label="Depurar repertorios" aria-live="polite">
      <span class="dep-all-text">
        <b>Depuración</b>:{' '}
        {running
          ? <>revisando {Math.min(b!.seen + 1, b!.total)} de {b!.total}{b!.current ? <> · «{b!.current}»</> : ''}{job && job.state === 'run' && job.worldName === b!.current ? ` · ${Math.round(depProgress(job) * 100)} %` : ''}…</>
          : b
            ? <>{b.state === 'stopped' ? `se detuvo tras ${b.seen} de ${b.total}` : 'listo'}: {summary(b)}.{b.stop ? ` ${b.stop}` : ''}</>
            : <>revisa {list.length === 1 ? 'el repertorio' : `los ${list.length} repertorios`} y depura {list.length === 1 ? 'si no está' : 'los que no están'} al día, uno tras otro, en este dispositivo y con tu cuenta de Lichess.</>}
        {b && b.failed.length > 0 && <span class="dep-all-failed">{b.failed.map((f) => <>No se pudo depurar «{f.name}»: {f.error} </>)}</span>}
        {!lichessToken && !running && <span class="dep-all-failed">Entra con tu cuenta de Lichess en este dispositivo para depurar desde la Sala.</span>}
      </span>
      {running
        ? <button type="button" class="btn ghost small" onClick={() => depBatch.stop()}>Detener</button>
        : <button type="button" class="btn small" disabled={!lichessToken || !list.length} onClick={() => lichessToken && depurateAll(list, token, lichessToken)}>Depurar los que no estén al día</button>}
    </section>
  );
}

/* ---------------- repertoires of a world ---------------- */

function RepertoireAdmin({ world, token, guard, toast }: { world: AdminWorld; token: string; guard(fn: () => Promise<unknown>, ok?: string): Promise<boolean>; toast: Toast }) {
  const file = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<{ name: string; color: 'w' | 'b' | ''; report: ParseReport } | null>(null);
  const [paste, setPaste] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);

  function prepare(text: string, name: string) {
    const report = parseRepertoire(text);
    if (!report.lines.length) { toast(report.errors[0] ? `No se encontró ninguna línea válida. ${report.errors[0].reason}.` : 'El texto no contiene partidas PGN.', 'bad'); return; }
    setPaste(null);
    setDraft({ name, color: '', report });
  }
  const readFile = async (f: File) => prepare(await f.text(), f.name.replace(/\.(pgn|txt)$/i, ''));

  return (
    <section class={`panel ${drag ? 'drag' : ''}`}
      onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
      onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer?.files?.[0]; if (f) readFile(f); }}>
      <div class="panel-head">
        <h2 class="section-title">Capítulos</h2>
        <div class="row-actions">
          <button type="button" class="btn primary small" onClick={() => file.current?.click()}><Icon name="upload" size={16} />Subir PGN</button>
          <button type="button" class="btn ghost small" onClick={() => setPaste('')}>Pegar texto</button>
          <input ref={file} id="rep-file" type="file" accept=".pgn,.txt,application/x-chess-pgn,application/vnd.chess-pgn,text/plain" hidden
            onChange={(e) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) readFile(f); (e.target as HTMLInputElement).value = ''; }} />
        </div>
      </div>

      {paste !== null && !draft && (
        <div class="subpanel">
          <label class="field-label" for="rep-paste">Contenido del PGN</label>
          <textarea id="rep-paste" class="textarea" rows={7} value={paste} onInput={(e) => setPaste((e.target as HTMLTextAreaElement).value)} />
          <div class="row-actions">
            <button type="button" class="btn primary small" disabled={!paste.trim()} onClick={() => prepare(paste, 'Capítulo')}>Analizar</button>
            <button type="button" class="btn ghost small" onClick={() => setPaste(null)}>Cancelar</button>
          </div>
        </div>
      )}

      {draft && (
        <div class="subpanel">
          <div class="import-head"><span class="eyebrow">Nuevo capítulo</span><span class="import-count">{draft.report.lines.length} líneas</span></div>
          <div class="two-col">
            <div>
              <label class="field-label" for="rep-name">Nombre</label>
              <input id="rep-name" class="input" value={draft.name} onInput={(e) => setDraft({ ...draft, name: (e.target as HTMLInputElement).value })} />
            </div>
            <div>
              <span class="field-label">El alumno juega con</span>
              <Segmented id="rep-color" value={draft.color as any} options={[{ value: 'w', label: 'Blancas' }, { value: 'b', label: 'Negras' }]} onChange={(v) => setDraft({ ...draft, color: v as 'w' | 'b' })} />
            </div>
          </div>
          {(draft.report.trimmedVariations > 0 || draft.report.errors.length > 0) && (
            <ul class="notes">
              {draft.report.trimmedVariations > 0 && <li>{draft.report.trimmedVariations} partidas tenían subvariantes: se usa solo la línea principal.</li>}
              {draft.report.errors.slice(0, 4).map((e) => <li class="bad">«{e.name}»: {e.reason}. No se importa.</li>)}
            </ul>
          )}
          <ol class="line-preview">
            {draft.report.lines.slice(0, 6).map((l) => <li><span class="lp-event">{l.event}</span><span class="lp-name">{lineName(l) || 'Sin nombre'}</span><span class="lp-len">{Math.ceil(l.uci.split(' ').length / 2)} jug.</span></li>)}
            {draft.report.lines.length > 6 && <li class="more">… y {draft.report.lines.length - 6} más</li>}
          </ol>
          <div class="row-actions">
            <button type="button" class="btn primary" disabled={!draft.color || !draft.name.trim() || busy} onClick={async () => {
              setBusy(true);
              const ok = await guard(() => api.admin.addRep(token, world.id, { name: draft.name.trim(), color: draft.color as 'w' | 'b', lines: draft.report.lines }), `«${draft.name.trim()}» añadido a ${world.name}.`);
              setBusy(false);
              if (ok) setDraft(null);
            }}>{busy ? 'Subiendo…' : `Añadir a ${world.name}`}</button>
            <button type="button" class="btn ghost" onClick={() => setDraft(null)}>Cancelar</button>
            {!draft.color && <span class="hint-text">Elige el color para continuar.</span>}
          </div>
        </div>
      )}

      {world.reps.length === 0 && !draft && <p class="help">Arrastra aquí un .pgn o pulsa «Subir PGN». Cada partida del archivo es una línea; su nombre sale de los campos White y Black.</p>}
      {world.reps.length > 0 && (
        <ul class="rep-list">
          {world.reps.map((r) => (
            <li class="rep">
              <div class="rep-main">
                <PieceDot color={r.color} />
                <div class="rep-id">
                  <span class="rep-name">{r.name}</span>
                  <span class="rep-meta">{r.color === 'w' ? 'Blancas' : 'Negras'} · {r.lineCount} líneas</span>
                </div>
                <button type="button" class="btn ghost small" onClick={() => guard(() => api.admin.updateRep(token, world.id, r.id, { color: r.color === 'w' ? 'b' : 'w' }), 'Color cambiado.')}>Cambiar a {r.color === 'w' ? 'negras' : 'blancas'}</button>
                <button type="button" class="icon-btn" aria-label="Eliminar capítulo" onClick={() => setConfirm(r.id)}><Icon name="trash" size={18} /></button>
              </div>
              {confirm === r.id && (
                <div class="confirm">
                  <span>¿Eliminar «{r.name}»? Las partidas guardadas se conservan.</span>
                  <button type="button" class="btn danger small" onClick={() => { setConfirm(null); guard(() => api.admin.deleteRep(token, world.id, r.id), 'Capítulo eliminado.'); }}>Eliminar</button>
                  <button type="button" class="btn ghost small" onClick={() => setConfirm(null)}>Cancelar</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/* ---------------- people: who entered which repertoire ---------------- */

type Stat = PlayerStats & { key: string };
interface Access { world: AdminWorld; member?: Member; stats?: Stat }
interface Person { id: string; kind: Member['kind']; name: string; first: string; last: string; access: Access[] }
interface WorldPerson { id: string; kind: Member['kind']; name: string; last: string; member?: Member; stats?: Stat }

const kindOf = (id: string): Member['kind'] => (id.startsWith(ACCOUNT_PREFIX) ? 'account' : 'guest');

/* ---------------- what each person may do in each repertoire ---------------- */

type OnAccess = (w: AdminWorld, id: string, name: string, to: Level) => void;
const ROLE_OPTIONS: { value: 'collab' | 'viewer'; label: string }[] = [{ value: 'collab', label: 'Colaborador' }, { value: 'viewer', label: 'Visualizador' }];
const LEVELS: { value: Level; label: string }[] = [...ROLE_OPTIONS, { value: 'restricted', label: 'Restringir' }];
const LEVEL_LABEL: Record<Level | 'creator', string> = { collab: 'Colaborador', viewer: 'Visualizador', restricted: 'Restringido', creator: 'Creador' };
const LEVEL_OK: Record<Level, (n: string, w: string) => string> = {
  collab: (n, w) => `${n} colabora en «${w}»: puede cambiarlo y depurarlo.`,
  viewer: (n, w) => `${n} entrena «${w}» sin cambiarlo.`,
  restricted: (n, w) => `${n} ya no puede entrar a «${w}».`,
};
/** What someone may do in a repertoire now: it is theirs, they are restricted, or their role (set for them, or the repertoire's). */
const levelOf = (w: AdminWorld, id: string, m?: Member): Level | 'creator' =>
  w.owner && id === ACCOUNT_PREFIX + w.owner ? 'creator' : m?.blocked ? 'restricted' : m?.role ?? w.memberRole;

/** Colaborador · Visualizador · Restringir, for one person in one repertoire (its creator is not changed here). */
function AccessSwitch({ id, world, person, name, kind, member, onAccess }: {
  id: string; world: AdminWorld; person: string; name: string; kind: Member['kind']; member?: Member; onAccess: OnAccess;
}) {
  const level = levelOf(world, person, member);
  if (level === 'creator') return <span class="ac-state creator" title="Lo creó: para quitárselo, cambia su dueño">Creador</span>;
  // without a Lichess account nobody edits: those are trained or restricted
  const options = kind === 'guest' ? LEVELS.filter((o) => o.value !== 'collab') : LEVELS;
  const shown = kind === 'guest' && level === 'collab' ? 'viewer' : level;
  return (
    <div class={`access-switch lv-${shown}`} title={shown === 'restricted' ? 'No puede entrar' : ROLE_HINT[shown]}>
      <Segmented id={id} value={shown} options={options} onChange={(v) => { if (v !== shown) onAccess(world, person, name, v); }} />
    </div>
  );
}
const fmtDay = (iso: string) => (iso ? new Date(iso).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }) : '—');
const later = (a: string, b: string) => (a > b ? a : b);

/** Everyone in one repertoire: who entered it (members) and who saved games there before entries were recorded. */
function peopleOf(w: AdminWorld): WorldPerson[] {
  const map = new Map<string, WorldPerson>();
  for (const m of w.members) map.set(m.id, { id: m.id, kind: m.kind, name: m.name, last: m.last, member: m });
  for (const st of w.players) {
    const x = map.get(st.key);
    if (x) { x.stats = st; x.last = later(x.last, st.last); }
    else map.set(st.key, { id: st.key, kind: kindOf(st.key), name: st.name, last: st.last, stats: st });
  }
  return [...map.values()].sort((a, b) => b.last.localeCompare(a.last));
}

/** One entry per person across all repertoires (accounts by Lichess id, guests by name). */
function people(worlds: AdminWorld[]): Person[] {
  const map = new Map<string, Person>();
  for (const w of worlds) {
    for (const x of peopleOf(w)) {
      const first = x.member?.first ?? x.last;
      const p = map.get(x.id) ?? { id: x.id, kind: x.kind, name: x.name, first, last: x.last, access: [] };
      p.first = p.first < first ? p.first : first;
      if (x.last >= p.last) { p.last = x.last; p.name = x.name; }
      p.access.push({ world: w, member: x.member, stats: x.stats });
      map.set(x.id, p);
    }
  }
  return [...map.values()].sort((a, b) => b.last.localeCompare(a.last));
}

function UsersList({ people: list, onOpen }: { people: Person[]; onOpen(id: string): void }) {
  const [q, setQ] = useState('');
  const norm = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const shown = q.trim() ? list.filter((x) => norm(x.name).includes(norm(q.trim())) || x.access.some((a) => norm(a.world.name).includes(norm(q.trim())))) : list;
  const blocked = list.filter((x) => x.access.some((a) => a.member?.blocked)).length;
  return (
    <>
      <header class="page-head">
        <div>
          <span class="eyebrow">Quién entra a tus repertorios</span>
          <h1>Usuarios</h1>
          <p class="lede">Abre un perfil para ver sus repertorios y sus partidas, y decidir en cada uno si colabora, solo lo entrena o queda fuera, sin cambiar nada a nadie más.</p>
        </div>
      </header>
      <div class="users-tools">
        <input id="user-search" class="input" type="search" value={q} placeholder="Buscar por nombre o repertorio" onInput={(e) => setQ((e.target as HTMLInputElement).value)} />
        <span class="hint-text">{q.trim() ? `${shown.length} de ${list.length}` : list.length} {list.length === 1 ? 'persona' : 'personas'}{blocked ? ` · ${blocked} con alguna restricción` : ''}</span>
      </div>
      {list.length === 0 && <div class="empty"><h2>Todavía no hay usuarios</h2><p>Cuando alguien entre con la clave de un repertorio aparecerá aquí.</p></div>}
      {list.length > 0 && shown.length === 0 && <p class="help">Nadie coincide con «{q}».</p>}
      <ul class="people">
        {shown.map((x) => {
          const games = x.access.reduce((n, a) => n + (a.stats?.games ?? 0), 0);
          return (
            <li>
              <button type="button" class="person" onClick={() => onOpen(x.id)}>
                <span class="pr-id">
                  <span class="pr-name">{x.name}{x.kind === 'account' && <em class="tag">Lichess</em>}</span>
                  <span class="pr-meta">{games} {games === 1 ? 'partida' : 'partidas'} · última vez {fmtDay(x.last)}</span>
                </span>
                <span class="pr-access">
                  {x.access.map((a) => {
                    const lv = levelOf(a.world, x.id, a.member);
                    return <span class={`acc-chip ${lv === 'restricted' ? 'off' : lv === 'viewer' ? 'view' : ''}`} style={{ '--h': a.world.hue } as any} title={LEVEL_LABEL[lv]}>{lv === 'restricted' ? <Icon name="lock" size={12} /> : <i aria-hidden="true" />}{a.world.name}</span>;
                  })}
                </span>
                <Icon name="chevron" size={18} />
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function Profile({ person: x, onAccess, onGames }: { person: Person; onAccess: OnAccess; onGames(w: AdminWorld): void }) {
  const games = x.access.reduce((n, a) => n + (a.stats?.games ?? 0), 0);
  const pts = x.access.reduce((n, a) => n + (a.stats?.points ?? 0), 0);
  const errs = x.access.reduce((n, a) => n + (a.stats?.lineErrors ?? 0), 0);
  const lichessId = x.kind === 'account' ? x.id.slice(ACCOUNT_PREFIX.length) : null;
  return (
    <div class="editor profile">
      <header class="editor-head profile-head">
        <div class="editor-id">
          <span class="eyebrow">{x.kind === 'account' ? 'Cuenta de Lichess' : 'Sin cuenta · entró con su nombre (antes de Lichess)'}</span>
          <h1>{x.name}</h1>
          <p class="lede">Primera vez {fmtDay(x.first)} · última vez {fmtDay(x.last)}</p>
        </div>
        {lichessId && <a class="btn ghost" href={lichessProfile(lichessId)} target="_blank" rel="noopener noreferrer"><Icon name="external" size={16} />Perfil en Lichess</a>}
      </header>

      <div class="tally">
        <div><b>{games}</b><span>partidas</span></div>
        <div><b>{fmtPts(pts)}</b><span>puntos</span></div>
        <div><b>{(errs / Math.max(1, games)).toFixed(1)}</b><span>errores por partida</span></div>
      </div>

      <section class="panel">
        <h2 class="section-title">Repertorios</h2>
        <ul class="access-list">
          {x.access.map((a) => {
            const on = !a.member?.blocked;
            const lv = levelOf(a.world, x.id, a.member);
            return (
              <li class={`access ${on ? '' : 'off'} lv-${lv}`}>
                <Emblem emblem={a.world.emblem} hue={a.world.hue} size={40} />
                <div class="ac-id">
                  <span class="ac-name">{a.world.name}{a.world.owner && <em class="tag own">De {a.world.ownerName}</em>}</span>
                  <span class="ac-meta">
                    {a.stats ? `${a.stats.games} ${a.stats.games === 1 ? 'partida' : 'partidas'} · ${Math.round((a.stats.points / Math.max(1, a.stats.games)) * 100)}% · ${(a.stats.lineErrors / Math.max(1, a.stats.games)).toFixed(1)} errores/partida` : 'Sin partidas guardadas'}
                    {on ? '' : ` · restringido el ${fmtDay(a.member?.blockedAt ?? '')}`}
                    {on && lv !== 'creator' && !a.member?.role ? ' · como todos en este repertorio' : ''}
                  </span>
                </div>
                <div class="ac-actions">
                  {a.stats && <button type="button" class="btn ghost small" onClick={() => onGames(a.world)}>Partidas</button>}
                  <AccessSwitch id={`pacc-${a.world.id}`} world={a.world} person={x.id} name={x.name} kind={x.kind} member={a.member} onAccess={onAccess} />
                </div>
              </li>
            );
          })}
        </ul>
        <p class="help"><b>Colaborador</b>: añade y cambia líneas y capítulos, ajusta el análisis y lo depura. <b>Visualizador</b>: lo entrena y lo depura, sin cambiarlo. <b>Restringir</b>: queda fuera al instante; sus partidas se conservan. Nada de esto afecta a nadie más.</p>
      </section>
    </div>
  );
}

/* ---------------- who a repertoire belongs to ---------------- */

function OwnerPanel({ world, onSet }: { world: AdminWorld; onSet(owner: string | null, ok: string): Promise<boolean> }) {
  const [who, setWho] = useState('');
  return (
    <section class="panel">
      <h2 class="section-title">Dueño</h2>
      {world.owner
        ? <p class="help">Es de <b>{world.ownerName}</b> (Lichess: {world.owner}): puede editar sus líneas y compartirlo.</p>
        : <p class="help">Es tuyo. Asígnalo a un alumno para que pueda editarlo y compartirlo él mismo; quien ya lo tiene lo conserva.</p>}
      <form class="inline-form" onSubmit={async (e) => {
        e.preventDefault();
        const id = who.trim();
        if (id && await onSet(id, `«${world.name}» ahora es de ${id}.`)) setWho('');
      }}>
        <input class="input" value={who} placeholder="Usuario de Lichess" autoComplete="off" autoCapitalize="off" aria-label="Usuario de Lichess del nuevo dueño" onInput={(e) => setWho((e.target as HTMLInputElement).value)} />
        <button type="submit" class="btn primary small" disabled={!who.trim()}>{world.owner ? 'Cambiar dueño' : 'Asignar'}</button>
        {world.owner && <button type="button" class="btn ghost small" onClick={() => onSet(null, `«${world.name}» vuelve a ser tuyo.`)}>Devolver al maestro</button>}
      </form>
      <p class="help">La cuenta tiene que haber entrado antes a Traynsko con Lichess.</p>
    </section>
  );
}

/* ---------------- accounts: requests, limits, suspensions ---------------- */

const STATUS_LABEL: Record<AccountInfo['status'], string> = { new: 'Sin solicitud', pending: 'Pendiente', approved: 'Aprobada', rejected: 'Rechazada', suspended: 'Suspendida' };
type SetAccount = (a: AccountInfo, patch: { status?: 'approved' | 'rejected' | 'suspended'; repLimit?: number | null }, ok: string) => Promise<boolean>;

function RequestsList({ list, onSet }: { list: AccountInfo[]; onSet: SetAccount }) {
  return (
    <>
      <header class="page-head">
        <div>
          <span class="eyebrow">Quién quiere entrar</span>
          <h1>Solicitudes</h1>
          <p class="lede">Nadie entra a Traynsko sin tu visto bueno. A quien invitas tú ya queda aprobado; si lo invitó un alumno, verás aquí quién.</p>
        </div>
      </header>
      {list.length === 0 && <div class="empty"><h2>No hay solicitudes pendientes</h2><p>Cuando alguien entre con Lichess y envíe su solicitud, aparecerá aquí.</p></div>}
      <ul class="requests">
        {list.map((a) => (
          <li class="request">
            <div class="rq-id">
              <a class="rq-name" href={lichessProfile(a.id)} target="_blank" rel="noopener noreferrer">{a.name}<Icon name="external" size={14} /></a>
              <span class="rq-meta">Solicitó el {fmtDay(a.request?.at ?? a.createdAt)}{a.invitedBy ? <> · <b>Invitado por {a.invitedBy}</b></> : ''}</span>
              {a.request?.message && <p class="quote">«{a.request.message}»</p>}
            </div>
            <div class="rq-actions">
              <button type="button" class="btn primary small" onClick={() => onSet(a, { status: 'approved' }, `${a.name} ya puede entrar.`)}><Icon name="check" size={16} />Aprobar</button>
              <button type="button" class="btn ghost small" onClick={() => onSet(a, { status: 'rejected' }, `Solicitud de ${a.name} rechazada.`)}>Rechazar</button>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

function AccountsList({ list, onSet }: { list: AccountInfo[]; onSet: SetAccount }) {
  return (
    <>
      <header class="page-head">
        <div>
          <span class="eyebrow">Cuentas de Lichess</span>
          <h1>Cuentas</h1>
          <p class="lede">Cada cuenta puede tener {OWN.repertoires} repertorios propios; amplíalo a quien lo necesite. Suspender deja fuera a la persona al instante, sin borrar nada.</p>
        </div>
      </header>
      {list.length === 0 && <div class="empty"><h2>Todavía no hay cuentas</h2></div>}
      {list.length > 0 && (
        <div class="table-wrap">
          <table class="students accounts">
            <thead><tr><th>Cuenta</th><th>Estado</th><th>Repertorios propios</th><th>Última vez</th><th /></tr></thead>
            <tbody>
              {list.map((a) => (
                <tr class={a.status === 'suspended' || a.status === 'rejected' ? 'blocked' : ''}>
                  <td><a href={lichessProfile(a.id)} target="_blank" rel="noopener noreferrer"><b>{a.name}</b></a></td>
                  <td><span class={`acc-status st-${a.status}`}>{STATUS_LABEL[a.status]}</span></td>
                  <td>
                    <span class="limit-ctl">
                      <span>{a.owned}/{a.limit}</span>
                      <button type="button" class="icon-btn small" aria-label={`Un repertorio menos para ${a.name}`} disabled={a.limit <= 0} onClick={() => onSet(a, { repLimit: a.limit - 1 }, `${a.name}: ${a.limit - 1} repertorios.`)}>−</button>
                      <button type="button" class="icon-btn small" aria-label={`Un repertorio más para ${a.name}`} disabled={a.limit >= OWN.maxRepertoires} onClick={() => onSet(a, { repLimit: a.limit + 1 }, `${a.name}: ${a.limit + 1} repertorios.`)}>+</button>
                      {a.customLimit && <button type="button" class="link" onClick={() => onSet(a, { repLimit: null }, `${a.name}: vuelve a ${OWN.repertoires} repertorios.`)}>volver a {OWN.repertoires}</button>}
                    </span>
                  </td>
                  <td>{fmtDay(a.lastSeen)}</td>
                  <td>
                    {a.status === 'approved' && <button type="button" class="btn ghost small danger-text" onClick={() => onSet(a, { status: 'suspended' }, `${a.name} queda suspendido.`)}>Suspender</button>}
                    {a.status === 'suspended' && <button type="button" class="btn ghost small" onClick={() => onSet(a, { status: 'approved' }, `${a.name} vuelve a tener acceso.`)}>Reactivar</button>}
                    {(a.status === 'rejected' || a.status === 'new' || a.status === 'pending') && <button type="button" class="btn ghost small" onClick={() => onSet(a, { status: 'approved' }, `${a.name} ya puede entrar.`)}>Aprobar</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

/* ---------------- what happened in a repertoire ---------------- */

function ActivityPanel({ token, world, onAuthFail }: { token: string; world: AdminWorld; onAuthFail(e: unknown): boolean }) {
  const [events, setEvents] = useState<{ at: string; by: string; name: string; text: string }[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const load = () => { setErr(null); api.admin.log(token, world.id).then(setEvents).catch((e) => { if (!onAuthFail(e)) setErr(e.message); }); };
  useEffect(load, [world.id, world.lineCount, world.owner, world.deletedAt, world.name]);
  const when = (iso: string) => new Date(iso).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const shown = events ? (all ? events : events.slice(0, 12)) : [];
  return (
    <section class="panel">
      <div class="panel-head">
        <h2 class="section-title">Actividad</h2>
        <button type="button" class="btn ghost small" onClick={load}><Icon name="refresh" size={14} />Actualizar</button>
      </div>
      {err && <p class="notice bad">{err}</p>}
      {!events && !err && <div class="loading"><div class="spinner" />Cargando…</div>}
      {events && events.length === 0 && <p class="help">Todavía no hay cambios registrados.</p>}
      {shown.length > 0 && (
        <ol class="activity">
          {shown.map((e) => (
            <li><span class="act-when">{when(e.at)}</span><span class={`act-who ${e.by === 'master' ? 'master' : ''}`}>{e.name}</span><span class="act-text">{e.text}</span></li>
          ))}
        </ol>
      )}
      {events && events.length > 12 && <button type="button" class="link" onClick={() => setAll(!all)}>{all ? 'Ver menos' : `Ver todo (${events.length})`}</button>}
    </section>
  );
}
