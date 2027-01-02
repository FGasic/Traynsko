/**
 * The milestones of a game that has been analysed: only the moves with a sign, the player's and the rival's, in order.
 * A bar that goes from one to the next, and straight to any of them; the one under the board goes move by move.
 */
import { useEffect, useRef } from 'preact/hooks';
import type { Sign } from '../../shared/review';
import { tr } from '../lib/i18n';
import { SignMark, signWord } from './signs';

export interface Hito { i: number; sign: Sign; mine: boolean; /** «17...Rhd8» */ name: string }

/** The one before and the one after a half-move of the game. */
export const hitosFrom = (list: Hito[], at: number) => ({ prev: [...list].reverse().find((h) => h.i < at), next: list.find((h) => h.i > at) });

/** `at`: the half-move on the board. `busy`: there may be more to come. */
export function Hitos({ list, at, busy, onGo }: { list: Hito[]; at: number; busy?: boolean; onGo(i: number): void }) {
  const strip = useRef<HTMLDivElement>(null), { prev, next } = hitosFrom(list, at);
  /** it fades on the side where there are more */
  const edges = () => { const el = strip.current; if (el) { el.classList.toggle('more-l', el.scrollLeft > 4); el.classList.toggle('more-r', el.scrollLeft < el.scrollWidth - el.clientWidth - 4); } };
  // the one on the board, or the last one before it, stays in sight without scrolling anything else
  useEffect(() => {
    const el = strip.current, on = el?.children[Math.max(0, list.filter((h) => h.i <= at).length - 1)] as HTMLElement | undefined;
    if (el && on) el.scrollLeft = on.offsetLeft - (el.clientWidth - on.offsetWidth) / 2;
    edges();
  }, [at, list.length]);
  const wheel = (e: WheelEvent) => { const el = strip.current!; if (el.scrollWidth > el.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) { e.preventDefault(); el.scrollLeft += e.deltaY; } };
  if (!list.length && !busy) return null;
  const arrow = (to: Hito | undefined, label: string, back: boolean) => (
    <button type="button" class="nav-btn" aria-label={label} title={label} disabled={!to} onClick={() => to && onGo(to.i)}>{back && <i>◀</i>}{tr('Hito')}{!back && <i>▶</i>}</button>
  );
  return (
    <div class="hitos" role="group" aria-label={tr('Hitos de la partida')}>
      {arrow(prev, tr('Hito anterior'), true)}
      <div class="hitos-strip" ref={strip} onScroll={edges} onWheel={wheel}>
        {list.map((h) => (
          <button type="button" key={h.i} class={`${h.mine ? 'hito-own' : ''} ${h.i === at ? 'current' : ''}`} aria-current={h.i === at} aria-label={`${h.name}: ${signWord(h.sign)}`} title={`${h.name}: ${signWord(h.sign)}`} onClick={() => onGo(h.i)}>
            <SignMark of={h.sign} />
          </button>
        ))}
        {!list.length && <span>{tr('Los signos irán saliendo aquí')}</span>}
      </div>
      {arrow(next, tr('Hito siguiente'), false)}
    </div>
  );
}
