/**
 * The back of a card (shared/findings.ts): in front, the line known by heart; behind, the player's first fault in a game
 * from it. The position, the move they played, the best one and, when it was clear, where the pieces went.
 */
import { Chess, type PieceSymbol, type Square } from 'chess.js';
import type { ComponentChildren } from 'preact';
import type { Finding } from '../../shared/findings';
import { after, label, sanOf } from '../lib/review';
import { MiniBoard } from './NeteroScreen';
import { tr, tx } from '../lib/i18n';
import { scoreText } from './format';
import { SignMark, signColor } from './signs';

export const GOLD = '#dcb75e', PALE = '#f3d27c', RED = '#e2694c';

/** A move in a sentence: bold, and never split between two lines. */
export const Mv = ({ children }: { children: ComponentChildren }) => <b class="rv-mv">{children}</b>;
/** The player's own move: «...Ne8» with Black, «Ne4» with White. */
export const mineSan = (me: 'w' | 'b', san: string) => (me === 'b' ? `...${san}` : san);
/** Points as they are said: whole, and never «10» for something that only yields. */
export const points = (l: number) => (l < 10 ? Math.min(9, Math.max(1, Math.round(l))) : Math.round(l));

/** One verdict: a gold dot (it serves), a ring (it yields), a cross (it fails) or a dash (it does not apply). */
export type Pip = 'ok' | 'half' | 'no' | 'na';
export const Pips = ({ of }: { of: Pip[] }) => <span class="pips" aria-hidden="true">{of.map((k) => <i class={`pip ${k}`} />)}</span>;
const LETTER: Record<string, Pip> = { o: 'ok', h: 'half', n: 'no', '-': 'na' };

interface Marks { arrows?: [uci: string, color: string, thin?: boolean][]; rings?: string[]; pads?: string[] }

/** A small board with arrows, rings around pieces and dashed squares. */
export function ShotBoard({ fen, color, last, arrows = [], rings = [], pads = [] }: { fen: string; color: 'w' | 'b'; last?: string } & Marks) {
  const at = (s: string): [number, number] => {
    const f = s.charCodeAt(0) - 97, r = Number(s[1]) - 1;
    return color === 'w' ? [f + 0.5, 7.5 - r] : [7.5 - f, r + 0.5];
  };
  return (
    <span class="shot-board">
      <MiniBoard fen={fen} color={color} mark={last} />
      <svg viewBox="0 0 8 8" aria-hidden="true">
        {pads.map((s) => { const [x, y] = at(s); return <rect x={x - 0.45} y={y - 0.45} width=".9" height=".9" rx=".12" fill="none" stroke={PALE} stroke-width=".1" stroke-dasharray=".22 .14" />; })}
        {arrows.map(([u, c, thin]) => {
          const [x1, y1] = at(u.slice(0, 2)), [x2, y2] = at(u.slice(2, 4)), d = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / d, uy = (y2 - y1) / d;
          const w = thin ? 0.08 : 0.15, h = w * 1.7, ex = x2 - ux * (0.1 + h * 1.35), ey = y2 - uy * (0.1 + h * 1.35);
          return (
            <g fill={c} stroke={c} opacity=".9">
              <line x1={x1 + ux * 0.3} y1={y1 + uy * 0.3} x2={ex} y2={ey} stroke-width={w} stroke-linecap="round" />
              <polygon stroke="none" points={`${x2 - ux * 0.1},${y2 - uy * 0.1} ${ex - uy * h},${ey + ux * h} ${ex + uy * h},${ey - ux * h}`} />
            </g>
          );
        })}
        {rings.map((s) => { const [x, y] = at(s); return <><circle cx={x} cy={y} r=".44" fill="none" stroke="#0b1424" stroke-width=".13" opacity=".55" /><circle cx={x} cy={y} r=".44" fill="none" stroke="#fff1c1" stroke-width=".08" /></>; })}
      </svg>
    </span>
  );
}

/** «Nd7-e5-c4»: a route as players write it. */
export const wayText = (piece: PieceSymbol, path: string[]) => (piece === 'p' ? '' : piece.toUpperCase()) + path.join('-');

/** What is drawn and written for a finding; null when it can no longer be replayed. */
function told(f: Finding, me: 'w' | 'b') {
  const mine = (san: string) => mineSan(me, san), his = (u: string) => label(f.base, sanOf(f.base, u) ?? u);
  if (f.kind === 'fault') {
    const steps = (w: string) => (w.match(/../g) ?? []).slice(0, -1).map((s, k) => s + w.slice(2 * k + 2, 2 * k + 4)), way = f.way ?? [];
    return {
      scene: { fen: f.base, last: undefined as string | undefined, arrows: [[f.u, signColor(f.sign!)], [f.right!, signColor('ok')], ...way.flatMap(steps).filter((u) => u !== f.right!.slice(0, 4)).map((u) => [u, PALE, true])] as Marks['arrows'] },
      head: <>{tx('{0}, no {1}', mine(f.rsan!), <>{mine(f.san)}<SignMark of={f.sign!} /></>)}</>, say: tr('{0}, no {1}', mine(f.rsan!), mine(f.san)),
      rows: [
        tr('{0} frente a {1}, prof. {2}', scoreText(f.ev![1]), scoreText(f.ev![0]), f.d!),
        ...way.map((w) => tr('Luego, {0}', mine(wayText(new Chess(f.base).get(w.slice(0, 2) as Square)?.type ?? 'p', w.match(/../g) ?? [])))),
      ] as ComponentChildren[],
    };
  }
  if (f.kind === 'typical') {
    const pips = [...(f.marks ?? '')].map((c) => LETTER[c] ?? 'na');
    return {
      scene: { fen: f.base, last: undefined as string | undefined, arrows: [[f.u, GOLD], ...(f.next ? [[f.next[0], PALE, true]] : [])] as Marks['arrows'] },
      head: <>{mine(f.san)}<Pips of={pips} /></>,
      say: `${mine(f.san)}, ${tr('{0} de {1}', pips.filter((p) => p === 'ok').length, pips.length)}`,
      rows: [
        ...(f.ask ?? []).slice(0, 2).map(([r, m]) => tx('{0} pide {1}', his(r), <Mv>{mine(sanOf(after(f.base, r), m) ?? m)}</Mv>)),
        ...(f.next ? [tx('Luego, {0}', <Mv>{mine(f.next[1])}</Mv>)] : []),
      ],
    };
  }
  const fen = after(f.base, f.at!), M = mine(f.san);
  return f.kind === 'trap'
    ? {
      scene: { fen, last: f.at, arrows: [[f.u, RED], [f.right!, GOLD]] as Marks['arrows'] },
      head: <>{tr('{0}, no {1}', mine(sanOf(fen, f.right!) ?? f.right!), M)}</>, say: tr('{0}, no {1}', mine(sanOf(fen, f.right!) ?? f.right!), M),
      rows: [tx('Contra {0}', his(f.at!)), tr('{0} pierde {1} puntos', M, points(f.l ?? 0))],
    }
    : {
      scene: { fen, last: f.at, arrows: [[f.u, GOLD]] as Marks['arrows'] },
      head: <>{M}</>, say: M,
      rows: [tx('Si juegan {0}', his(f.at!)), tr('Gana {0} puntos', points(f.l ?? 0))],
    };
}

/** The player's side, from the position kept: theirs to move in a fault, the rival's in the rest. */
export const sideOf = (f: Pick<Finding, 'base' | 'kind'>): 'w' | 'b' => ((new Chess(f.base).turn() === 'w') === (f.kind === 'fault') ? 'w' : 'b');

export function CardBack({ f, title, tag }: { f: Finding; title: string; tag?: string }) {
  const me = sideOf(f), t = told(f, me);
  return (
    <>
      <span class="acard-band"><span class="acard-title">{title}</span>{tag && <span class="acard-no">{tag}</span>}</span>
      <span class="acard-art"><ShotBoard color={me} {...t.scene} rings={f.by} pads={f.key ? [f.key] : []} /></span>
      <span class="acard-text acard-back-text">
        <strong aria-label={t.say}>{t.head}</strong>
        {t.rows.map((r) => <span>{r}</span>)}
      </span>
    </>
  );
}

/** A card that turns: its face and its back, one at a time for the keyboard and the screen reader too. */
export function Flip({ turned, front, back }: { turned: boolean; front: ComponentChildren; back: ComponentChildren }) {
  return (
    <div class={`cflip ${turned ? 'turned' : ''}`}>
      <div class="cflip-in">
        <div class="cflip-face" aria-hidden={turned}>{front}</div>
        <div class="cflip-face rear" aria-hidden={!turned}>{back}</div>
      </div>
    </div>
  );
}
