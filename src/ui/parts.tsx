import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { Bot } from '../lib/bots';
import { tr } from '../lib/i18n';

export type IconName = 'train' | 'book' | 'bot' | 'archive' | 'sliders' | 'upload' | 'drive' | 'download' | 'copy' | 'trash' | 'next' | 'flag' | 'skip' | 'eye' | 'check' | 'x' | 'refresh' | 'chevron' | 'edit' | 'medal' | 'login' | 'logout' | 'external' | 'library' | 'clock' | 'play' | 'lock' | 'back' | 'search' | 'plus' | 'netero' | 'pause' | 'people' | 'flame' | 'rook';

const PATHS: Record<IconName, string> = {
  train: 'M4 4h16v16H4z M4 12h16 M12 4v16 M4 4l8 8 M12 12l8 8',
  book: 'M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z M5 17a3 3 0 0 1 3-3h11 M9 8h6',
  bot: 'M7 8h10a3 3 0 0 1 3 3v5a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3v-5a3 3 0 0 1 3-3z M12 4v4 M9.5 13h.01 M14.5 13h.01 M10 16h4',
  archive: 'M4 5h16v4H4z M5 9v10h14V9 M10 13h4',
  sliders: 'M5 6h9 M18 6h1 M5 12h3 M12 12h7 M5 18h11 M20 18h-1 M16 4v4 M10 10v4 M18 16v4',
  upload: 'M12 16V4 M7 9l5-5 5 5 M5 20h14',
  drive: 'M8.5 4h7l5.5 9.5-3.5 6h-11L3 13.5z M8.5 4l5.5 9.5 M3 13.5h11 M15.5 4L10 13.5',
  download: 'M12 4v12 M7 11l5 5 5-5 M5 20h14',
  copy: 'M9 9h10v11H9z M5 15V4h10',
  trash: 'M5 7h14 M10 7V4h4v3 M7 7l1 13h8l1-13',
  next: 'M5 12h14 M13 6l6 6-6 6',
  flag: 'M6 21V4 M6 4h11l-2 4 2 4H6',
  skip: 'M5 5l9 7-9 7z M18 5v14',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  check: 'M5 12l5 5 9-10',
  flame: 'M12 3c.6 3 4.5 5.2 4.5 10a4.5 4.5 0 0 1-9 0c0-2.2 1-3.7 2.3-4.8.1 1.9.9 3 2 3.4-.6-3 .1-5.6.2-8.6z',
  x: 'M6 6l12 12 M18 6L6 18',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7 M20 4v7h-7',
  chevron: 'M9 6l6 6-6 6',
  edit: 'M4 20h4L19 9l-4-4L4 16z M13 7l4 4',
  medal: 'M12 3l7 2.6V11c0 4.6-3 8.2-7 10-4-1.8-7-5.4-7-10V5.6z M12 8l1.3 2.6 2.9.4-2.1 2 .5 2.9-2.6-1.4-2.6 1.4.5-2.9-2.1-2 2.9-.4z',
  login: 'M14 4h5v16h-5 M9 8l4 4-4 4 M13 12H4',
  logout: 'M10 4H5v16h5 M15 8l4 4-4 4 M19 12h-9',
  external: 'M14 4h6v6 M20 4l-9 9 M18 14v6H4V6h6',
  library: 'M4.5 4h3.5v16H4.5z M10 4h3.5v16H10z M15.6 5.4l3.3-.9 3.6 15-3.3.9z M4.5 8h3.5 M10 8h3.5',
  clock: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17z M12 7.5V12l3 2',
  play: 'M8 5.5l10.5 6.5L8 18.5z',
  lock: 'M6 11h12v9H6z M8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  back: 'M15 6l-6 6 6 6',
  search: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13z M15.3 15.3 20 20',
  plus: 'M12 5v14 M5 12h14',
  // a target: the same mark, hit again and again
  netero: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M12 7.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9z M12 11.2a.8.8 0 1 0 0 1.6.8.8 0 0 0 0-1.6z',
  rook: 'M6 20.5h12 M7.8 20.5v-2.8h8.4v2.8 M8.8 17.7l.8-7h4.8l.8 7 M7 3.8v4.4l2.2 2.5h5.6L17 8.2V3.8h-2.5v2h-1.4v-2h-2.2v2H9.5v-2z',
  pause: 'M8.5 5.5v13 M15.5 5.5v13',
  people: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6 M16 4.6a3.2 3.2 0 0 1 0 6.2 M18 14.4c1.8.8 3 2.6 3 4.6',
};

/** Cog outline (eight teeth) with a hole, drawn once. */
const GEAR = (() => {
  const teeth = 8, rOut = 10.4, rIn = 8, pts: string[] = [];
  for (let i = 0; i < teeth; i++) {
    const a = (i / teeth) * Math.PI * 2, w = Math.PI / teeth;
    const at = (ang: number, r: number) => `${(12 + r * Math.cos(ang)).toFixed(2)} ${(12 + r * Math.sin(ang)).toFixed(2)}`;
    pts.push(at(a - w * 0.62, rIn), at(a - w * 0.42, rOut), at(a + w * 0.42, rOut), at(a + w * 0.62, rIn));
  }
  return `M${pts.join(' L')}Z M12 8.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8z`;
})();

export function GearIcon({ size = 20 }: { size?: number }) {
  return (
    <svg class="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true">
      <path d={GEAR} />
    </svg>
  );
}

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg class="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}

const GLYPHS: Record<Bot['glyph'], ComponentChildren> = {
  pawn: <path d="M14 6.6a3.1 3.1 0 1 0 0 6.2 3.1 3.1 0 0 0 0-6.2z M11.2 13.6h5.6l1.3 4.6H9.9z M8.6 19h10.8v2.4H8.6z" />,
  tower: <path d="M9 9h2v1.6h2V9h2v1.6h2V9h2v4l-2 1.5V20h-8v-5.5L9 13z" />,
  bolt: <path d="M15.5 6 9 15h4.5l-1.5 7 6.5-9h-4.5z" />,
  grid: <g><rect x="8" y="8" width="4" height="4" /><rect x="16" y="8" width="4" height="4" /><rect x="12" y="12" width="4" height="4" /><rect x="8" y="16" width="4" height="4" /><rect x="16" y="16" width="4" height="4" /></g>,
  scale: <path d="M14 7v13 M10 20h8 M8 10h12 M8 10l-2.5 5h5z M20 10l-2.5 5h5z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />,
  blade: <path d="M20.5 7.5 11 17l-1.8-1.8 9.5-9.5h1.8z M9 15l4 4-1.4 1.4-1.3-1.3L8.5 21 7 19.5l1.9-1.8-1.3-1.3z" />,
  dice: <g><rect x="8" y="8" width="12" height="12" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.6" /><circle cx="11" cy="11" r="1.3" /><circle cx="14" cy="14" r="1.3" /><circle cx="17" cy="17" r="1.3" /></g>,
  gear: <path d="M14 9.2a4.8 4.8 0 1 0 0 9.6 4.8 4.8 0 0 0 0-9.6zm0 2.8a2 2 0 1 1 0 4 2 2 0 0 1 0-4z M13 6h2v2.6h-2z M13 19.4h2V22h-2z M6 13h2.6v2H6z M19.4 13H22v2h-2.6z" />,
};

export function BotAvatar({ bot, size = 40, hidden = false }: { bot?: Bot; size?: number; hidden?: boolean }) {
  if (!bot || hidden) {
    return (
      <svg class="avatar" width={size} height={size} viewBox="0 0 28 28" aria-label={tr('Rival oculto')}>
        <rect width="28" height="28" rx="8" fill="var(--avatar-hidden-bg)" />
        <text x="14" y="19" text-anchor="middle" font-size="14" font-weight="700" fill="var(--fg-mute)" font-family="var(--font-display)">?</text>
      </svg>
    );
  }
  return (
    <svg class="avatar" width={size} height={size} viewBox="0 0 28 28" aria-label={bot.name} style={{ color: `hsl(${bot.hue} 70% 78%)` }}>
      <rect width="28" height="28" rx="8" fill={`hsl(${bot.hue} 32% 24%)`} />
      <g fill="currentColor" transform="translate(-0 -0)">{GLYPHS[bot.glyph]}</g>
    </svg>
  );
}

export function Toggle({ id, checked, onChange, label }: { id: string; checked: boolean; onChange(v: boolean): void; label: string }) {
  return (
    <button id={id} type="button" role="switch" aria-checked={checked} aria-label={label} class={`switch ${checked ? 'on' : ''}`} onClick={() => onChange(!checked)}>
      <span class="knob" />
    </button>
  );
}

export function Segmented<T extends string>({ id, value, options, onChange }: { id: string; value: T; options: { value: T; label: string }[]; onChange(v: T): void }) {
  return (
    <div id={id} class="segmented" role="radiogroup">
      {options.map((o) => (
        <button type="button" role="radio" aria-checked={o.value === value} class={o.value === value ? 'active' : ''} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function PieceDot({ color }: { color: 'w' | 'b' }) {
  return <span class={`piece-dot ${color === 'w' ? 'white' : 'black'}`} aria-label={color === 'w' ? tr('Blancas') : tr('Negras')} />;
}

/** Tri-state checkbox: a chapter or a set can be partly in training. */
export function Check({ id, state, label, onToggle }: { id?: string; state: 'on' | 'off' | 'mixed'; label: string; onToggle(): void }) {
  return (
    <button id={id} type="button" role="checkbox" aria-checked={state === 'mixed' ? 'mixed' : state === 'on'} aria-label={label} title={label} class={`check ${state}`} onClick={onToggle}>
      <span class="box" aria-hidden="true">
        {state === 'on' && <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>}
        {state === 'mixed' && <i />}
      </span>
    </button>
  );
}

/** Six dots: the handle to drag a line. */
export function Grip({ size = 18 }: { size?: number }) {
  return (
    <svg class="icon" width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      {[6, 12, 18].map((y) => <><circle cx="9" cy={y} r="1.7" /><circle cx="15" cy={y} r="1.7" /></>)}
    </svg>
  );
}

/** Three dots: more options. */
export function Dots({ size = 20 }: { size?: number }) {
  return (
    <svg class="icon" width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="5.5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="18.5" cy="12" r="1.8" />
    </svg>
  );
}

/**
 * False on the first render, true once the browser has painted it: what is further down a screen can wait one
 * frame, so the top shows at once.
 */
export function useAfterPaint(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let b = 0;
    const a = requestAnimationFrame(() => { b = requestAnimationFrame(() => setReady(true)); });
    return () => { cancelAnimationFrame(a); cancelAnimationFrame(b); };
  }, []);
  return ready;
}

/**
 * «Analizar la partida», when one ends: with Trayner, here, or on Lichess's board, which opens where the line ended.
 * Either way the game is kept in the log (`keeps`: it still isn't). The link is a real one: no blocker stops it.
 */
export function AnalyseActions({ lichess, onLichess, onAnalyse, keeps }: { lichess: string; onLichess?(): void; onAnalyse?(): void; keeps?: boolean }) {
  return (
    <>
      <div class="an-head"><span class="eyebrow">{tr('Analizar la partida')}</span>{keeps && <span class="hint-text">{tr('queda guardada')}</span>}</div>
      <div class="an-btns">
        {onAnalyse && <button type="button" class="btn primary" aria-label={tr('Analizar con Trayner')} onClick={onAnalyse}>{tr('Con Trayner')}</button>}
        <a class="btn ghost" href={lichess} target="_blank" rel="noopener" aria-label={tr('Analizar en Lichess')} onClick={onLichess}>{tr('En Lichess')}<Icon name="external" size={16} /></a>
      </div>
    </>
  );
}
