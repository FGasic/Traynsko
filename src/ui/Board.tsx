import { useEffect, useRef } from 'preact/hooks';
import { Chessground } from 'chessground';
import type { Api } from 'chessground/api';
import { renderResized, updateBounds } from 'chessground/render';
import { renderResized as renderAutoPiecesResized } from 'chessground/autoPieces';
import type { Config } from 'chessground/config';
import type { Key } from 'chessground/types';
import { SQUARES, type Chess } from 'chess.js';

interface Props {
  theme: string;
  coords: boolean;
  onReady(api: Api): void;
  config: Config;
  flash?: number;   // increments to signal a wrong move
  active?: boolean; // false while the board sits behind another screen
}

/**
 * Chessground board with a self-healing layout guard.
 * Chessground caches the board's size to place pieces; if the size changes while it isn't looking
 * (hidden screen, zoom, window snapping, late font load), pieces drift off their squares.
 * We compare the cached size with the real one and fix it whenever they disagree: first by resizing in place (no
 * flicker), and only if pieces are still off by rebuilding the board.
 * A container that opens with a scale animation (a sheet) must not be measured mid-animation: chessground reads
 * getBoundingClientRect, which includes transforms, so the board would come out 2% small and then jump. We wait.
 */

/** Running animations on the board's containers (they distort its measured size until they end). */
function containerAnimations(node: Element): Animation[] {
  if (typeof document.getAnimations !== 'function') return [];
  return document.getAnimations().filter((a) => {
    const t = (a.effect as KeyframeEffect | null)?.target;
    return a.playState === 'running' && t instanceof Element && t !== node && t.contains(node);
  });
}
export function Board({ theme, coords, onReady, config, flash, active = true }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const api = useRef<Api | null>(null);
  const shell = useRef<HTMLDivElement>(null);

  const waiting = useRef(false);
  /** size the board to its container and put every piece and square back, without rebuilding it (no flicker) */
  const resizeInPlace = (a: Api) => {
    const st: any = a.state;
    updateBounds(st);
    renderResized(st);
    if (st.dom.elements.autoPieces) renderAutoPiecesResized(st);
    st.dom.redrawNow(false);
  };
  const heal = (force = false) => {
    if ((window as any).__traynskoNoHeal) return;
    const a = api.current, wrap = el.current;
    if (!a || !wrap) return;
    const moving = containerAnimations(wrap);
    if (moving.length) {
      // measure once the container has settled
      if (!waiting.current) {
        waiting.current = true;
        Promise.all(moving.map((m) => m.finished.catch(() => null))).then(() => { waiting.current = false; requestAnimationFrame(() => heal(true)); });
      }
      return;
    }
    const w = wrap.getBoundingClientRect();
    if (w.width < 16 || w.height < 16) return;                    // not laid out: nothing to fix yet
    const st: any = a.state;
    if (st.draggable?.current || st.animation?.current) return;     // never interrupt a drag or an animation
    const board = wrap.querySelector('cg-board') as HTMLElement | null;
    if (!board) return;
    const real = board.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const expected = Math.floor((w.width * dpr) / 8) * 8 / dpr;
    let cached: DOMRectReadOnly | null = null;
    try { cached = st.dom.bounds(); } catch { /* ignore */ }
    const stale = !!cached && (Math.abs(cached.width - real.width) > 0.5 || Math.abs(cached.left - real.left) > 0.5 || Math.abs(cached.top - real.top) > 0.5);
    const off = Math.abs(real.width - expected) > 0.75 || Math.abs(real.height - real.width) > 0.75 || stale || piecesOff(a, board);
    if (!force && !off) return;
    resizeInPlace(a);
    if (piecesOff(a, board)) a.redrawAll();   // last resort
  };
  /** some piece not exactly on its square */
  const piecesOff = (a: Api, board: HTMLElement) => {
    const st: any = a.state;
    const real = board.getBoundingClientRect();
    const white = st.orientation === 'white';
    const unit = real.width / 8;
    for (const p of board.querySelectorAll('piece')) {
      const pe = p as any;
      if (!pe.cgKey || pe.cgAnimating || p.classList.contains('ghost') || p.classList.contains('fading')) continue;
      const f = pe.cgKey.charCodeAt(0) - 97, r = pe.cgKey.charCodeAt(1) - 49;
      const ex = (white ? f : 7 - f) * unit, ey = (white ? 7 - r : r) * unit;
      const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec((p as HTMLElement).style.transform);
      if (!m || Math.abs(Number(m[1]) - ex) > 1 || Math.abs(Number(m[2]) - ey) > 1) return true;
    }
    return false;
  };

  useEffect(() => {
    if (!el.current) return;
    api.current = Chessground(el.current, {
      coordinates: coords,
      animation: { enabled: true, duration: 180 },
      highlight: { lastMove: true, check: true },
      draggable: { enabled: true, showGhost: true },
      premovable: { enabled: false },
      drawable: { enabled: true, visible: true },
      disableContextMenu: true,
      ...config,
    });
    onReady(api.current);
    // opened inside an animated container: once it settles, size the board for real
    if (containerAnimations(el.current).length) heal();

    const soon = () => requestAnimationFrame(() => heal());
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(soon) : null;
    ro?.observe(el.current);
    window.addEventListener('resize', soon);
    window.addEventListener('orientationchange', soon);
    document.addEventListener('visibilitychange', soon);
    (document as any).fonts?.ready?.then(soon).catch(() => {});
    const timer = setInterval(() => heal(), 800);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', soon);
      window.removeEventListener('orientationchange', soon);
      document.removeEventListener('visibilitychange', soon);
      clearInterval(timer);
      api.current?.destroy();
      api.current = null;
    };
  }, []);

  // coming back to the board: rebuild it from state so it is always exact, before anything moves on it and once it has settled
  useEffect(() => {
    if (!active) return;
    heal(true);
    requestAnimationFrame(() => heal(true));
  }, [active]);

  const firstCoords = useRef(true);
  useEffect(() => {
    if (firstCoords.current) { firstCoords.current = false; return; }
    api.current?.set({ coordinates: coords });
    api.current?.redrawAll();
  }, [coords]);

  // wrong move: a red glow on the frame (no movement, so the board geometry never changes)
  useEffect(() => {
    if (!flash || !shell.current) return;
    const s = shell.current;
    s.classList.remove('flash-wrong');
    void s.offsetWidth;
    s.classList.add('flash-wrong');
  }, [flash]);

  return (
    <div ref={shell} class={`board-shell theme-${theme}`}>
      <div ref={el} class="cg-wrap" />
    </div>
  );
}

/** Chessground's name for a side. */
export const cgColor = (c: 'w' | 'b') => (c === 'w' ? 'white' : 'black');

/** Every legal move of the side to move, as chessground wants them (from → destinations). */
export function destsOf(chess: Chess): Map<Key, Key[]> {
  const dests = new Map<Key, Key[]>();
  for (const s of SQUARES) {
    const ms = chess.moves({ square: s, verbose: true });
    if (ms.length) dests.set(s as Key, ms.map((m) => m.to as Key));
  }
  return dests;
}
