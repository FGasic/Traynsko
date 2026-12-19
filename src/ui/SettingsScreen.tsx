import { useEffect, useState } from 'preact/hooks';
import { Icon, Segmented, Toggle } from './parts';
import { sound } from '../lib/sound';
import { TIME_PRESETS as PRESETS, type Settings, type UserSession } from '../lib/prefs';
import { api } from '../lib/api';
import { lichessProfile } from '../lib/lichess';
import type { PublicWorld } from '../../shared/types';
import { Emblem } from './Emblem';
import type { Reward } from '../../shared/campaign';
import { tr, tl, LANGS, getLang, setLang } from '../lib/i18n';

const THEMES: { id: Settings['boardTheme']; label: string; reward?: Reward }[] = [
  { id: 'imperio', label: tl('Imperio') },
  { id: 'nogal', label: tl('Nogal') },
  { id: 'torneo', label: tl('Torneo') },
  { id: 'pizarra', label: tl('Pizarra') },
  // earned with 7 days in a row of Campaign
  { id: 'campana', label: tl('Campaña'), reward: 'board-campana' },
];

interface Props {
  /** rewards earned with the Campaign's streak */
  rewards: Reward[];
  settings: Settings;
  onUpdate(p: Partial<Settings>): void;
  world: PublicWorld;
  name: string;
  asMaster: boolean;
  token: string;
  user: UserSession | null;
  signingIn: boolean;
  onLogin(): void;
  onLogout(): void;
  onLogoutAll(): void;
  onDeleteAccount(): Promise<void>;
  onClaimed(games: number): void;
  onAuthError(e: unknown): boolean;
  onRename(name: string): void;
  onLeave(): void;
  onMaster(): void;
  /** Ajustes › Rival (the bots), after the game's settings */
  rival?: preact.ComponentChildren;
}

export function SettingsScreen(props: Props) {
  const { settings: s, onUpdate, world, name, asMaster, onRename, onLeave, onMaster, user } = props;
  const num = (v: string, min: number, max: number) => Math.min(max, Math.max(min, Math.round(Number(v) || 0)));
  const [nm, setNm] = useState(name);
  return (
    <div class="page-inner">
      <header class="page-head">
        <div>
          <span class="eyebrow">{tr('Este dispositivo')}</span>
          <h1>{tr('Ajustes')}</h1>
          <p class="lede">{tr('Los cambios se aplican a la próxima partida. Una partida en curso no se toca.')}</p>
        </div>
        <button type="button" class="master-star inline" aria-label={tr('Acceso del maestro')} title={tr('Acceso del maestro')} onClick={onMaster}>★</button>
      </header>

      <section class="panel settings world-panel" style={{ '--h': world.hue } as any}>
        <Emblem emblem={world.emblem} hue={world.hue} size={52} />
        <div class="wp-id">
          <span class="eyebrow">{asMaster ? tr('Estás como maestro en') : tr('Estás en')}</span>
          <span class="wp-name">{world.name}</span>
        </div>
        <button type="button" class="btn ghost" onClick={onLeave}>{tr('Cambiar de repertorio')}</button>
      </section>

      {user ? <AccountPanel {...props} user={user} /> : (
        <>
          <section class="panel settings account-cta">
            <h2 class="section-title">{tr('Cuenta')}</h2>
            <p class="help">{tr('Entra con tu cuenta de Lichess para ganar emblemas en el Atlas y tener tus partidas a tu nombre en cualquier dispositivo. Traynsko no tiene acceso a nada privado de tu cuenta: ni tu correo ni tu contraseña.')}</p>
            <div class="row-actions">
              <button type="button" class="btn primary" onClick={props.onLogin} disabled={props.signingIn}><Icon name="login" size={18} />{props.signingIn ? tr('Conectando…') : tr('Entrar con Lichess')}</button>
            </div>
          </section>
          <section class="panel settings">
            <h2 class="section-title">{tr('Tu nombre (sin cuenta)')}</h2>
            <form class="inline-form" onSubmit={(e) => { e.preventDefault(); if (nm.trim()) onRename(nm.trim()); }}>
              <input id="player-name" class="input" value={nm} maxLength={40} onInput={(e) => setNm((e.target as HTMLInputElement).value)} />
              <button type="submit" class="btn ghost small" disabled={!nm.trim() || nm.trim() === name}>{tr('Guardar')}</button>
            </form>
            <p class="help">{tr('Sin cuenta, tus partidas se guardan con este nombre. Si lo cambias, verás las partidas guardadas con el nombre nuevo.')}</p>
          </section>
        </>
      )}

      <section class="panel settings">
        <h2 class="section-title">{tr('Ritmo')}</h2>
        <div class="chips" role="radiogroup" aria-label={tr('Ritmos rápidos')}>
          {PRESETS.map(([m, i]) => (
            <button type="button" role="radio" aria-checked={s.baseMin === m && s.incSec === i} class={`chip mono ${s.baseMin === m && s.incSec === i ? 'active' : ''}`} onClick={() => onUpdate({ baseMin: m, incSec: i })}>
              {m}+{i}
            </button>
          ))}
        </div>
        <div class="inline-fields">
          <label class="mini-field" for="base-min">{tr('Minutos')}<input id="base-min" class="input small num" type="number" inputMode="numeric" min={1} max={180} value={s.baseMin} onChange={(e) => onUpdate({ baseMin: num((e.target as HTMLInputElement).value, 1, 180) })} /></label>
          <label class="mini-field" for="inc-sec">{tr('Incremento (s)')}<input id="inc-sec" class="input small num" type="number" inputMode="numeric" min={0} max={60} value={s.incSec} onChange={(e) => onUpdate({ incSec: num((e.target as HTMLInputElement).value, 0, 60) })} /></label>
        </div>
        <p class="help">{tr('El reloj arranca con la primera jugada y sigue corriendo mientras corriges un error de la línea.')}</p>
      </section>

      {props.rival}

      <section class="panel settings">
        <h2 class="section-title">{tr('Desde qué jugada empiezas')}</h2>
        <Segmented id="start-mode" value={s.startMode} options={[{ value: 'start', label: tr('Desde el inicio') }, { value: 'fixed', label: tr('Jugada fija') }, { value: 'random', label: tr('Al azar') }]} onChange={(v) => onUpdate({ startMode: v })} />
        {s.startMode === 'fixed' && (
          <label class="mini-field" for="start-move">{tr('Empiezo en la jugada')}<input id="start-move" class="input small num" type="number" inputMode="numeric" min={1} max={80} value={s.startMove} onChange={(e) => onUpdate({ startMove: num((e.target as HTMLInputElement).value, 1, 80) })} /></label>
        )}
        {s.startMode === 'random' && (
          <label class="mini-field" for="random-max">{tr('Entre la jugada 1 y la')}<input id="random-max" class="input small num" type="number" inputMode="numeric" min={2} max={80} value={s.randomMax} onChange={(e) => onUpdate({ randomMax: num((e.target as HTMLInputElement).value, 2, 80) })} /></label>
        )}
        <p class="help">
          {s.startMode === 'start' ? tr('El tablero aparece en la posición inicial y juegas la línea completa.') :
            tr('El tablero aparece ya en esa posición, con las jugadas anteriores en la lista.')}
        </p>
      </section>

      <section class="panel settings">
        <h2 class="section-title">{tr('Tu color')}</h2>
        <Segmented id="color-mode" value={s.colorMode} options={[{ value: 'rep', label: tr('El del repertorio') }, { value: 'opposite', label: tr('El contrario') }]} onChange={(v) => onUpdate({ colorMode: v })} />
        <p class="help">
          {s.colorMode === 'rep' ? tr('Juegas el lado de tu repertorio; el rival responde con la línea.') :
            tr('Juegas el otro lado: repites las respuestas de la línea mientras tu repertorio juega solo. Así practicas contra tus propias jugadas. Con este color no se ganan emblemas.')}
        </p>
      </section>

      <section class="panel settings">
        <h2 class="section-title">{tr('Idioma')}</h2>
        <Segmented id="language" value={getLang()} options={LANGS.map((l) => ({ value: l.id, label: l.name }))} onChange={(v) => setLang(v)} />
        <p class="help">{tr('Se guarda en este dispositivo. La sala del maestro sigue en español.')}</p>
      </section>

      <section class="panel settings">
        <h2 class="section-title">{tr('Tablero')}</h2>
        <div class="swatches" role="radiogroup" aria-label={tr('Colores del tablero')}>
          {THEMES.map((t) => {
            const locked = !!t.reward && !props.rewards.includes(t.reward);
            return (
              <button type="button" role="radio" aria-checked={s.boardTheme === t.id} disabled={locked} title={locked ? tr('Se gana con 7 días seguidos de Campaña') : undefined}
                class={`swatch theme-${t.id} ${s.boardTheme === t.id ? 'active' : ''} ${locked ? 'locked' : ''}`} onClick={() => onUpdate({ boardTheme: t.id })}>
                <span class="swatch-board" aria-hidden="true"><i /><i /><i /><i /></span>
                <span>{locked ? <><Icon name="lock" size={12} /> {tr(t.label)}</> : tr(t.label)}</span>
              </button>
            );
          })}
        </div>
        <div class="toggle-row"><span>{tr('Coordenadas')}</span><Toggle id="coords" checked={s.coords} label={tr('Coordenadas')} onChange={(v) => onUpdate({ coords: v })} /></div>
        <div class="toggle-row">
          <span>{tr('Sonido')}</span>
          <span class="toggle-side">
            {s.sound && <button type="button" class="btn ghost small" onClick={() => sound.preview()}>{tr('Escuchar')}</button>}
            <Toggle id="sound" checked={s.sound} label={tr('Sonido')} onChange={(v) => onUpdate({ sound: v })} />
          </span>
        </div>
      </section>

      <p class="help credits">{tr('Motor: Stockfish 19 lite (GPLv3), en tu dispositivo. Tablero: chessground (GPLv3). Sonidos: Kenney (CC0).')}</p>
    </div>
  );
}

function AccountPanel(p: Props & { user: UserSession }) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [old, setOld] = useState(p.name !== p.user.name ? p.name : '');
  const [preview, setPreview] = useState<{ name: string; games: number; claimed: 'you' | 'other' | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [hideRank, setHideRank] = useState<boolean | null>(null);
  useEffect(() => { api.me().then((r) => setHideRank(r.hideRank)).catch(() => setHideRank(false)); }, [p.user.id]);
  async function toggleRank(show: boolean) {
    const prev = hideRank;
    setHideRank(!show);
    try { await api.setHideRank(!show); } catch (err: any) { setHideRank(prev); if (!p.onAuthError(err)) setMsg({ text: err.message, bad: true }); }
  }

  async function look(e: Event) {
    e.preventDefault();
    const n = old.trim();
    if (!n) return;
    setBusy(true); setMsg(null); setPreview(null);
    try { setPreview({ name: n, ...(await api.claimPreview(p.token, n)) }); }
    catch (err: any) { if (!p.onAuthError(err)) setMsg({ text: err.message, bad: true }); }
    setBusy(false);
  }
  async function claim() {
    if (!preview) return;
    setBusy(true); setMsg(null);
    try {
      const r = await api.claim(p.token, preview.name);
      setPreview(null); setOld('');
      setMsg({ text: r.games === 1 ? tr('Listo: la partida de «{0}» ya está en tu cuenta.', preview.name) : tr('Listo: las {0} partidas de «{1}» ya están en tu cuenta.', r.games, preview.name) });
      p.onClaimed(r.games);
    } catch (err: any) { if (!p.onAuthError(err)) setMsg({ text: err.message, bad: true }); }
    setBusy(false);
  }

  return (
    <>
      <section class="panel settings account-panel">
        <h2 class="section-title">{tr('Tu cuenta')}</h2>
        <div class="account-id">
          <span class="ab-dot" aria-hidden="true" />
          <div class="ai-text">
            <span class="ai-name">{p.user.name}</span>
            <span class="ai-meta">{tr('Cuenta de Lichess')}</span>
          </div>
          <a class="btn ghost small" href={lichessProfile(p.user.name)} target="_blank" rel="noopener noreferrer"><Icon name="external" size={16} />{tr('Perfil')}</a>
        </div>
        <p class="help">{tr('Traynsko solo guarda tu nombre de usuario de Lichess, las partidas que decides guardar y tus emblemas. No tiene acceso a nada privado de tu cuenta de Lichess: ni tu correo ni tu contraseña.')}</p>
        <div class="toggle-row">
          <span>{tr('Aparecer en los rankings de Netero')}</span>
          <Toggle id="show-rank" checked={hideRank === false} label={tr('Aparecer en los rankings de Netero')} onChange={toggleRank} />
        </div>
        <p class="help">{tr('En los repertorios compartidos, tu mejor nota de Netero completo puede salir en el Top 3 con tu nombre de Lichess. Si lo desactivas, conservas tus récords pero no apareces.')}</p>
        <div class="row-actions">
          <button type="button" class="btn ghost small" onClick={p.onLogout}><Icon name="logout" size={16} />{tr('Cerrar sesión')}</button>
          <button type="button" class="btn ghost small" onClick={p.onLogoutAll}>{tr('Cerrar sesión en todos los dispositivos')}</button>
        </div>
      </section>

      <section class="panel settings">
        <h2 class="section-title">{tr('Partidas de antes')}</h2>
        <p class="help">{tr('Si jugaste en «{0}» sin cuenta, escribe el nombre que usabas para pasar esas partidas a tu cuenta.', p.world.name)}</p>
        <form class="inline-form" onSubmit={look}>
          <input id="claim-name" class="input" value={old} maxLength={40} placeholder={tr('Nombre que usabas')} onInput={(e) => { setOld((e.target as HTMLInputElement).value); setPreview(null); }} />
          <button type="submit" class="btn ghost small" disabled={busy || !old.trim()}>{tr('Buscar')}</button>
        </form>
        {preview && (preview.claimed === 'other'
          ? <p class="save-msg bad">{tr('Las partidas de «{0}» ya pertenecen a otra cuenta.', preview.name)}</p>
          : preview.games === 0
            ? <p class="save-msg">{tr('No hay partidas guardadas con «{0}» en este repertorio.', preview.name)}</p>
            : (
              <div class="confirm">
                <span>{preview.games} {preview.games === 1 ? tr('partida') : tr('partidas')} {tr('con «{0}».', preview.name)}</span>
                <button type="button" class="btn primary small" onClick={claim} disabled={busy}>{preview.games === 1 ? tr('Pasarla a mi cuenta') : tr('Pasarlas a mi cuenta')}</button>
              </div>
            ))}
        {msg && <p class={`save-msg ${msg.bad ? 'bad' : 'good'}`}>{msg.text}</p>}
      </section>

      <section class="panel settings danger-zone">
        <h2 class="section-title">{tr('Borrar mi cuenta')}</h2>
        <p class="help">{tr('Borra tus emblemas y todas las partidas guardadas con tu cuenta, en todos los repertorios. No se puede deshacer.')}</p>
        {!confirmDelete
          ? <div class="row-actions"><button type="button" class="btn ghost small danger-text" onClick={() => setConfirmDelete(true)}><Icon name="trash" size={16} />{tr('Borrar mi cuenta')}</button></div>
          : (
            <div class="confirm">
              <span>{tr('¿Borrar la cuenta de {0} y todos sus datos?', p.user.name)}</span>
              <button type="button" class="btn danger small" disabled={deleting} onClick={async () => { setDeleting(true); await p.onDeleteAccount(); setDeleting(false); setConfirmDelete(false); }}>{deleting ? tr('Borrando…') : tr('Sí, borrar')}</button>
              <button type="button" class="btn ghost small" onClick={() => setConfirmDelete(false)}>{tr('Cancelar')}</button>
            </div>
          )}
      </section>
    </>
  );
}
