/** Words and numbers as the screens show them (Spanish). */
import { STAT_MAX_CP } from '../../shared/coverage';

/** «1 línea», «3 líneas». */
export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** «83%». */
export const pct = (x: number) => `${Math.round(x * 100)}%`;

/** «9 dic 2026». */
export const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric' });

/** A score from the player's side: «+0,35», «−1,20», «+M3». */
export function scoreText(e: number): string {
  if (Math.abs(e) > STAT_MAX_CP - 10000) return `${e > 0 ? '+' : '−'}M${Math.max(1, Math.round((STAT_MAX_CP - Math.abs(e)) / 100))}`;
  const v = (Math.abs(e) / 100).toFixed(2).replace('.', ',');
  return e > 0 ? `+${v}` : e < 0 ? `−${v}` : v;
}

/** A line's weight in its repertoire: «12 %», «1,4 %», «0,3 %», «<0,1 %». */
export function shareText(x: number): string {
  const v = x * 100;
  return v >= 10 ? `${Math.round(v)} %` : v >= 0.1 ? `${v.toFixed(1).replace('.', ',')} %` : '<0,1 %';
}
