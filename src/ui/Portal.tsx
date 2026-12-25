import { useEffect, useRef, useState } from 'preact/hooks';
import type { AccountStatus, OwnWorld, PublicWorld, SharedWorld } from '../../shared/types';
import { AccessPanel, MyRepertoires, NewRepertoireSheet } from './OwnEditor';
import { SharedRepertoires, isKeysRetired } from './Sharing';
import { api, ApiError } from '../lib/api';
import type { UserSession } from '../lib/prefs';
import { Icon } from './parts';
import { LangPicker } from './LangPicker';
import { tr, tx, locale } from '../lib/i18n';

interface Props {
  currentId: string | null;
  notice: string | null;
  /** Present when a repertoire is open underneath: back to it. */
  onBack?(): void;
  onEntered(entries: { token: string; world: PublicWorld }[], name: string): void;
  /** an old key was refused because keys no longer work: the cover reloads its lists */
  onKeysRetired(): void;
  onMaster(): void;
  hasMaster: boolean;
  user: UserSession | null;
  signingIn: boolean;
  onLogin(returnWorld?: string): void;
  onLogout(): void;
  /** where the signed-in account stands: until the master approves it, the cover only asks for access */
  account: { status: AccountStatus; request: { message: string } | null } | null;
  accBusy: boolean;
  onSendRequest(message: string): void;
  onCheckStatus(): void;
  /** the account's own repertoires, those shared with it, and until when old keys still work (approved accounts) */
  mine: { worlds: OwnWorld[]; shared: SharedWorld[]; limit: number; keysUntil: string | null } | null;
  onOpenOwn(w: OwnWorld | SharedWorld): void;
  onCreateOwn(name: string, color: 'w' | 'b', tournament: boolean): Promise<boolean>;
}

const fmtUntil = (iso: string) => new Date(iso).toLocaleDateString(locale(), { day: 'numeric', month: 'long' });

/**
 * The cover. Traynsko is used with a Lichess account the master approved: then «Mis repertorios» and
 * «Compartidos conmigo». While the transition lasts, an old key still adds its repertoire to the second list.
 */
export function Portal({ currentId, notice, onBack, onEntered, onKeysRetired, onMaster, hasMaster, user, signingIn, onLogin, onLogout, account, accBusy, onSendRequest, onCheckStatus, mine, onOpenOwn, onCreateOwn }: Props) {
  const [setup, setSetup] = useState<{ db: boolean; master: boolean } | null>(null);
  const [creating, setCreating] = useState(false);
  const waiting = !!user && !!account && account.status !== 'approved';
  const approved = !!user && account?.status === 'approved';

  useEffect(() => { api.health().then((h) => { if (!h.ok) setSetup(h); }).catch(() => { /* offline: said when used */ }); }, []);
  // Escape closes the cover when a repertoire is open underneath (sheets handle their own Escape first)
  useEffect(() => {
    if (!onBack) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.portal .sheet-backdrop')) onBack(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onBack]);

  return (
    <div class="portal">
      <header class={`portal-top${onBack ? ' has-back' : ''}`}>
        {onBack && <button type="button" class="btn ghost small portal-back" onClick={onBack} aria-label={tr('Volver')} title={tr('Volver')}><Icon name="back" size={16} /><span class="pb-label">{tr('Volver')}</span></button>}
        <LangPicker class="in-portal" />
        <div class="wordmark" aria-label={tr('Traynsko')}>
          <span class="wm-main">{tr('TRAYNSKO')}</span>
          <span class="wm-sub">{tr('Entrenador de repertorio')}</span>
        </div>
        <button type="button" class="master-star" aria-label={tr('Acceso del maestro')} title={tr('Acceso del maestro')} onClick={onMaster}>★</button>
      </header>

      <section class="portal-hero">
        <span class="rule" aria-hidden="true" />
        <h1>{waiting ? tr('Bienvenido') : approved ? tr('Tus repertorios') : tr('Entra con Lichess')}</h1>
        <p>{waiting ? tr('Traynsko es privado: cada cuenta la aprueba el maestro.') : approved ? tr('Los tuyos y los que te compartieron.') : tr('Traynsko se usa con tu cuenta de Lichess. Tu entrenador te comparte sus repertorios y tú creas los tuyos.')}</p>
      </section>

      <AccountBar user={user} signingIn={signingIn} onLogin={() => onLogin()} onLogout={onLogout} />

      {notice && <p class="notice gold portal-notice">{notice}</p>}
      {setup && (
        <div class="notice bad portal-notice">
          {tr('Configuración pendiente en el servidor: {0}.', [!setup.db && tr('falta conectar la base de datos'), !setup.master && tr('falta la clave maestra')].filter(Boolean).join(' ' + tr('y') + ' '))}
        </div>
      )}

      {waiting && (
        <AccessPanel name={user!.name} status={account!.status} request={account!.request} busy={accBusy} onSend={onSendRequest} onCheck={onCheckStatus} onLogout={onLogout} />
      )}
      {approved && <MyRepertoires worlds={mine?.worlds ?? null} limit={mine?.limit ?? 0} currentId={currentId} onOpen={onOpenOwn} onNew={() => setCreating(true)} />}
      {approved && mine && <SharedRepertoires worlds={mine.shared} currentId={currentId} onOpen={onOpenOwn} />}
      {approved && mine?.keysUntil && <KeyForm until={mine.keysUntil} user={user!} onEntered={onEntered} onRetired={onKeysRetired} />}

      {hasMaster && !approved && <p class="help portal-help">{tr('Como maestro, entra a cualquier repertorio desde la')} <button type="button" class="link" onClick={onMaster}>{tr('Sala del maestro')}</button>.</p>}

      <footer class="portal-foot">{tr('Stockfish 19 se ejecuta en tu dispositivo · Traynsko beta')}</footer>

      {creating && <NewRepertoireSheet onClose={() => setCreating(false)} onCreate={async (n, c, t) => { const ok = await onCreateOwn(n, c, t); if (ok) setCreating(false); return ok; }} />}
    </div>
  );
}

/** During the transition, an old key still opens its repertoire (which then stays in «Compartidos conmigo»). */
function KeyForm({ until, user, onEntered, onRetired }: { until: string; user: UserSession; onEntered: Props['onEntered']; onRetired(): void }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [show, setShow] = useState(false);
  const [open, setOpen] = useState(false);
  const pwRef = useRef<HTMLInputElement>(null);

  async function submit(e: Event) {
    e.preventDefault();
    if (!password.trim()) { setErr(tr('Escribe la clave del repertorio.')); pwRef.current?.focus(); return; }
    setBusy(true); setErr(null);
    try {
      const entries = await api.enterWithKey(password);
      setPassword('');
      setBusy(false);
      onEntered(entries, user.name);
    } catch (e: any) {
      setErr(e instanceof ApiError && e.code === 'wrong_password' ? tr('Esa clave no abre ningún repertorio. Revísala y vuelve a probar.') : e.message);
      setBusy(false);
      if (isKeysRetired(e)) onRetired();
      pwRef.current?.select();
    }
  }

  if (!open) {
    return (
      <p class="help portal-help key-hint">
        {tr('¿Tienes una clave de las de antes? Sirve hasta el {0}.', fmtUntil(until))} <button type="button" class="link" onClick={() => { setOpen(true); setTimeout(() => pwRef.current?.focus(), 0); }}>{tr('Usar una clave')}</button>
      </p>
    );
  }
  return (
    <form class="panel key-form compact" onSubmit={submit} aria-label={tr('Entrar con una clave')}>
      <h2 class="section-title">{tr('Clave de las de antes')}</h2>
      <label class="field-label" for="key-pass">{tr('Clave del repertorio')}</label>
      <div class="pass-row">
        <input id="key-pass" ref={pwRef} class="input" type={show ? 'text' : 'password'} value={password} autoComplete="off" autoCapitalize="off" autoCorrect="off" spellcheck={false} onInput={(e) => setPassword((e.target as HTMLInputElement).value)} />
        <button type="button" class="btn ghost small" onClick={() => setShow(!show)}>{show ? tr('Ocultar') : tr('Ver')}</button>
      </div>
      <p class="help">{tr('Las claves dejan de funcionar el {0}. El repertorio queda en «Compartidos conmigo» y desde entonces entras sin clave.', fmtUntil(until))}</p>
      {err && <p class="form-error" role="alert">{err}</p>}
      <div class="row-actions">
        <button type="submit" class="btn primary" disabled={busy}>{busy ? tr('Comprobando…') : tr('Entrar')}</button>
        <button type="button" class="btn ghost" onClick={() => { setOpen(false); setErr(null); }}>{tr('Cancelar')}</button>
      </div>
    </form>
  );
}

/** Who is playing: a Lichess account, or nobody yet. */
function AccountBar({ user, signingIn, onLogin, onLogout }: { user: UserSession | null; signingIn: boolean; onLogin(): void; onLogout(): void }) {
  if (signingIn && !user) return <div class="account-bar"><span class="spinner small" /><span class="ab-text">{tr('Conectando con Lichess…')}</span></div>;
  if (user) {
    return (
      <div class="account-bar signed">
        <span class="ab-dot" aria-hidden="true" />
        <span class="ab-text">{tx('Jugando como {0}', <strong>{user.name}</strong>)}</span>
        <button type="button" class="btn ghost small" onClick={onLogout}><Icon name="logout" size={16} />{tr('Salir')}</button>
      </div>
    );
  }
  return (
    <div class="account-bar">
      <span class="ab-text">{tr('Tus repertorios, partidas y emblemas te siguen a cualquier dispositivo.')}</span>
      <button type="button" class="btn primary small" onClick={onLogin}><Icon name="login" size={16} />{tr('Entrar con Lichess')}</button>
    </div>
  );
}

export function MasterGate({ onClose, onOk }: { onClose(): void; onOk(token: string): void }) {
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  async function submit(e: Event) {
    e.preventDefault();
    if (!pw) return;
    setBusy(true); setErr(null);
    try { onOk(await api.admin.login(pw)); }
    catch (e: any) { setErr(e.message); setBusy(false); ref.current?.select(); }
  }
  return (
    <div class="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form class="sheet gate master" onSubmit={submit} aria-label={tr('Clave maestra')}>
        <div class="gate-head">
          <span class="big-star" aria-hidden="true">★</span>
          <div>
            <span class="eyebrow">{tr('Acceso del maestro')}</span>
            <h2>{tr('Clave maestra')}</h2>
          </div>
        </div>
        <div class="gate-body">
          <label class="field-label" for="master-pass">{tr('Clave')}</label>
          <input id="master-pass" ref={ref} class="input" type="password" value={pw} autoComplete="current-password" onInput={(e) => setPw((e.target as HTMLInputElement).value)} />
          {err && <p class="form-error" role="alert">{err}</p>}
        </div>
        <div class="sheet-foot">
          <button type="button" class="btn ghost" onClick={onClose}>{tr('Cancelar')}</button>
          <button type="submit" class="btn primary" disabled={busy || !pw}>{busy ? tr('Comprobando…') : tr('Entrar a la Sala')}</button>
        </div>
      </form>
    </div>
  );
}
