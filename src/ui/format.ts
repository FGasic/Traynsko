/** Words and numbers as the screens show them, in the language of the interface. */
import { STAT_MAX_CP } from '../../shared/coverage';
import { fixed, locale, plural as pluralOf, tr } from '../lib/i18n';

/** «1 línea», «3 líneas». */
export const plural = pluralOf;

/** «83%». */
export const pct = (x: number) => `${Math.round(x * 100)}%`;

/** «hoy», «ayer», «hace 12 días», «hace 3 meses»: how long ago, from whole days. */
export function agoText(days: number): string {
  if (days <= 0) return tr('hoy');
  if (days === 1) return tr('ayer');
  return tr('hace {0}', spanText(days));
}

/** «12 días», «3 meses», «2 años»: a length of time, from whole days. */
export function spanText(days: number): string {
  if (days < 60) return pluralOf(days, 'día', 'días');
  const m = Math.floor(days / 30.44);
  return m < 24 ? pluralOf(m, 'mes', 'meses') : pluralOf(Math.floor(m / 12), 'año', 'años');
}

/** «9 dic 2026». */
export const fmtDate = (iso: string) => new Date(iso).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' });

/** «17 dic»: a day as YYYY-MM-DD, without a time zone shifting it. */
export const fmtDay = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString(locale(), { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** A score from the player's side: «+0,35», «−1,20», «+M3». */
export function scoreText(e: number): string {
  if (Math.abs(e) > STAT_MAX_CP - 10000) return `${e > 0 ? '+' : '−'}M${Math.max(1, Math.round((STAT_MAX_CP - Math.abs(e)) / 100))}`;
  const v = fixed(Math.abs(e) / 100, 2);
  return e > 0 ? `+${v}` : e < 0 ? `−${v}` : v;
}

/** A line's weight in its repertoire: «12 %», «1,4 %», «0,3 %», «<0,1 %». */
export function shareText(x: number): string {
  const v = x * 100;
  return v >= 10 ? `${Math.round(v)} %` : v >= 0.1 ? `${fixed(v, 1)} %` : `<${fixed(0.1, 1)} %`;
}
