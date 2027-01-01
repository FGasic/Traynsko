/** The signs of a move, as annotators write them: in a sentence, in the moves and on the board. */
import type { DrawShape } from 'chessground/draw';
import type { Key } from 'chessground/types';
import type { Sign } from '../../shared/review';
import { tl, tr } from '../lib/i18n';
import { scoreText } from './format';

/** `ok` is not a sign: a move that gives up nothing worth saying. */
export type Mark = Sign | 'ok';
/** Their colours on the board; the ones in the text are in the style sheet, a little darker under white. */
const LOOK: Record<Mark, { cls: string; color: string; ink?: string; word: string }> = {
  '!!': { cls: 'brill', color: '#1f9a8d', word: tl('Brillante') },
  '!': { cls: 'great', color: '#3f7fc4', word: tl('Muy buena') },
  '!?': { cls: 'inter', color: '#8665c9', word: tl('Interesante') },
  ok: { cls: 'good', color: '#5fa648', word: tl('Buena') },
  '?!': { cls: 'slight', color: '#e3bd2f', ink: '#241a02', word: tl('Dudosa') },
  '?': { cls: 'bad', color: '#ea8a35', ink: '#241002', word: tl('Mala') },
  '??': { cls: 'lose', color: '#d23c2e', word: tl('Perdedora') },
  x: { cls: 'miss', color: '#c94863', word: tl('Ocasión perdida') },
};
export const SIGN_ORDER: Sign[] = ['!!', '!', '!?', '?!', '?', '??', 'x'];
export const signColor = (s: Mark) => LOOK[s].color;
export const signWord = (s: Mark) => tr(LOOK[s].word);
/** The score after a move; once it ends the game, its result. */
export const evText = (cp: number) => (Math.abs(cp) >= 100_000 ? (cp > 0 ? '1-0' : '0-1') : scoreText(cp));
const glyph = (s: Mark) => (s === 'x' ? '✕' : s === 'ok' ? '✓' : s);

/** «?» after a move; for `ok`, a tick. */
export const SignMark = ({ of, title }: { of: Mark; title?: boolean }) => <b class={`sg sg-${LOOK[of].cls}`} title={title ? signWord(of) : undefined}>{glyph(of)}<span class="sr-only"> {signWord(of)}</span></b>;

/** The sign in a corner of the square a piece has just reached. */
export function signShape(square: string, s: Mark): DrawShape {
  const drawn: Partial<Record<Mark, string>> = { x: 'M74 12 90 28M90 12 74 28', ok: 'M73 21 79.5 27.5 91.5 13.5' };
  const text = `<text x="82" y="${s.length > 1 ? 28.5 : 30}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="${s.length > 1 ? 24 : 29}" fill="${LOOK[s].ink ?? '#fff'}">${s}</text>`;
  return { orig: square as Key, customSvg: { html: `<circle cx="82" cy="20" r="21" fill="#0b1424" opacity=".55"/><circle cx="82" cy="20" r="19" fill="${LOOK[s].color}"/>${drawn[s] ? `<path d="${drawn[s]}" fill="none" stroke="#fff" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/>` : text}` } };
}
