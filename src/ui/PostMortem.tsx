/**
 * «Analizar con Trayner»: the end of a game, looked at together. One decision after the line, as two players would do
 * it: what else did you look at, what would you have played against my other answers, which move serves against
 * almost all of them and which piece decides it. What is left goes to the back of the line's card.
 *
 * The analysis is lib/postmortem.ts, in the background; this is the board, the steps and the words. Trayner speaks in
 * the first person for the rival's side, and never in the name of the grandmaster the rival was called after.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Api } from 'chessground/api';
import type { DrawShape } from 'chessground/draw';
import type { Key } from 'chessground/types';
import { Chess, type PieceSymbol, type Square } from 'chess.js';
import type { Finding, NewFinding } from '../../shared/findings';
import type { Line } from '../../shared/types';
import { fmtClock } from '../lib/clock';
import { fixed, getLang, tl, tr, tx } from '../lib/i18n';
import {
  after, bestOf, emptyHanded, inOrder, label, lossOf, putBack, readings, sanOf, sansOf, SERVES, usualHits, verdict,
  type PmGame, type PostMortem, type Undone,
} from '../lib/postmortem';
import { sound } from '../lib/sound';
import { traceLine } from '../../shared/repertoire';
import { Board, cgColor, destsOf } from './Board';
import { CardBack, Flip, Mv, mineSan, Pips, points, type Pip } from './CardBack';
import { MiniBoard } from './NeteroScreen';
import { pct } from './format';
import { Icon } from './parts';

/** Where the finding goes: the card of the line the game came from. `why`: there is none. */
export type PmCard = { line: Line; fp: string; won: boolean; why?: undefined } | { why: 'gone' | 'color' | 'guest' };

interface Props {
  game: PmGame;
  job: PostMortem;
  title: string;
  eyebrow: string;
  card: PmCard;
  theme: string;
  coords: boolean;
  /** the game on Lichess's board */
  lichess: string;
  onKeep(f: NewFinding): Promise<Finding>;
  onAtlas(): void;
  /** it failed: once more */
  onRetry(): void;
  onClose(): void;
}

type Step = 'ideas' | 'first' | 'ask' | 'grid' | 'why' | 'card';
const STEP_NO: Record<Step, number> = { ideas: 0, first: 0, ask: 1, grid: 1, why: 2, card: 3 };
/** What the player has said so far: it lives in the job, so closing the screen loses nothing. */
interface Memo {
  k: number; step: Step;
  /** the moves they looked at (the one they played, first) and what they answer to each of my moves */
  ideas: string[]; ans: Record<number, string>; queue: number[];
  /** the switch: the pieces tried, the one that is back now and the one that decides */
  tried: Square[]; back: Square | null; found: Square | null;
  cell: string | null; kept: Finding | null;
}
interface View { fen: string; last?: string; arrows?: [uci: string, brush: string][]; rings?: string[]; pads?: string[]; play?: boolean; tap?: boolean; text?: ComponentChildren }
/** a line on the board: `lost`, the points its move gives up (null: being worked out); `his`, the move is one of mine */
interface Stepper { fen: string; us: string[]; sans: string[]; at: number; lost: number | null; his?: boolean }

const MINE: Record<PieceSymbol, string> = { p: tl('tu peón'), n: tl('tu caballo'), b: tl('tu alfil'), r: tl('tu torre'), q: tl('tu dama'), k: '' };
const HIS: Record<PieceSymbol, string> = { p: tl('mi peón'), n: tl('mi caballo'), b: tl('mi alfil'), r: tl('mi torre'), q: tl('mi dama'), k: '' };
const whose = (x: { piece: PieceSymbol; mine: boolean }) => tr((x.mine ? MINE : HIS)[x.piece]);
const cap = (s: string) => s.charAt(0).toLocaleUpperCase() + s.slice(1);

const brush = (key: string, color: string, lineWidth = 10) => ({ key, color, opacity: 0.92, lineWidth });
const BRUSHES = { pmGold: brush('pmg', '#e0a92e'), pmIdea: brush('pmi', '#2f86c0', 8), pmRed: brush('pmr', '#d8492a'), pmThin: brush('pmt', '#f3c64a', 6) };
/** a ring that shows on light and dark squares, around a piece of either colour */
const RING = '<circle cx="50" cy="50" r="44" fill="none" stroke="#0b1424" stroke-width="13" opacity=".6"/><circle cx="50" cy="50" r="44" fill="none" stroke="#fff1c1" stroke-width="7"/>';
const ends = (u: string) => [u.slice(0, 2), u.slice(2, 4)] as Key[];

const fresh = (job: PostMortem): Memo | null => {
  const s = job.study;
  return s ? { k: s.k, step: 'ideas', ideas: [s.d.mine], ans: { [s.mine]: s.d.mine }, queue: s.rows.map((_, i) => i).filter((i) => i !== s.mine), tried: [], back: null, found: null, cell: null, kept: null } : null;
};

export function PostMortemScreen(p: Props) {
  const { job, game } = p, me = game.userColor;
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const cg = useRef<Api | null>(null);
  const [ready, setReady] = useState(false);
  const [, setVer] = useState(0);
  const [memo, setMemo] = useState<Memo | null>(() => (job.memo as Memo | null) ?? fresh(job));
  const [view, setView] = useState<View>(() => ({ fen: job.decisions[0]?.prev ?? new Chess().fen() }));
  const [line, setLine] = useState<Stepper | null>(null);
  const [turned, setTurned] = useState(false);
  const [keep, setKeep] = useState<{ state: 'idle' | 'saving' | 'ok' | 'bad'; message?: string }>({ state: 'idle' });
  const run = useRef(0);
  const panel = useRef<HTMLDivElement>(null), body = useRef<HTMLDivElement>(null);

  const s = memo && job.study?.k === memo.k ? job.study : null;
  const set = (m: Partial<Memo>) => setMemo((old) => { const now = { ...old!, ...m }; job.memo = now; return now; });
  const stop = () => { run.current++; };
  const later = (ms: number, fn: () => void) => { const t = run.current; setTimeout(() => { if (t === run.current) fn(); }, calm ? 0 : ms); };
  const show = (v: View) => { setLine(null); setView(v); };

  /* ---------- the job ---------- */
  useEffect(() => {
    const un = job.subscribe(() => setVer((v) => v + 1));
    if (job.phase === 'failed') p.onRetry(); else job.open();
    return () => { un(); stop(); job.sleep(); };
  }, [job]);
  // the stop is known: what the player says from here belongs to it
  useEffect(() => { if (job.study && memo?.k !== job.study.k) { const m = fresh(job); job.memo = m; setMemo(m); setKeep({ state: 'idle' }); setTurned(false); } });
  // the keys are for this screen, not for the viewer or the sheet underneath
  const keyRef = useRef((_: KeyboardEvent) => {});
  keyRef.current = (e) => {
    const way = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
    if (e.key === 'Escape') p.onClose();
    else if (way && line) { e.preventDefault(); stop(); play(line.at + way); }
    else if (!way && e.key !== 'Home' && e.key !== 'End') return;
    e.stopImmediatePropagation();
  };
  useEffect(() => { const on = (e: KeyboardEvent) => keyRef.current(e); window.addEventListener('keydown', on, true); return () => window.removeEventListener('keydown', on, true); }, []);

  /* ---------- words ---------- */
  const mine = (san: string) => mineSan(me, san);
  const rows = s?.rows ?? [];
  const his = (i: number) => label(s!.d.prev, rows[i].san);
  const in_ = (i: number, u: string) => mine(sanOf(rows[i].fen, u) ?? u);
  /** the move as it is written in most of the table */
  const nameOf = (u: string) => {
    const c = new Map<string, number>();
    for (const r of rows) { const x = sanOf(r.fen, u); if (x) c.set(x, (c.get(x) ?? 0) + 1); }
    return mine([...c].sort((a, b) => b[1] - a[1])[0]?.[0] ?? u);
  };
  const list = (a: string[]): string => (a.length < 2 ? a.join('') : tr('{0} y {1}', a.slice(0, -1).join(', '), a[a.length - 1]));
  const loss = (i: number, u: string) => lossOf(rows[i], u);
  const good = (i: number, u: string) => (loss(i, u) ?? 99) < SERVES;
  const r = s?.reading ?? null;
  const na = s && r?.kind === 'typical' ? emptyHanded(rows, r.u) : new Set<number>();
  const shot = () => (r!.kind === 'typical' ? nameOf(r!.u) : in_(r!.at, r!.u));
  const served = () => rows.filter((_, i) => !na.has(i) && good(i, r!.u)).length;
  const elo = String(game.botElo);
  const gives = (l: number) => (verdict(l) === 'no' ? tr('pierde {0}', points(l)) : tr('cede {0}', points(l)));
  const deciding = (s?.undone ?? []).filter((x) => x.flip).slice(0, 3);
  /** where the switch is tried: before my answer for a typical move, after it for the rest */
  const scene = () => (r!.kind === 'typical' ? { fen: s!.d.prev } : { fen: rows[r!.at].fen, last: rows[r!.at].u });
  const arrow = (): [string, string] => [r!.u, r!.kind === 'trap' ? 'pmRed' : 'pmGold'];

  /* ---------- the board ---------- */
  function play(at: number, moved = true) {
    setLine((l) => {
      if (!l || at < 0 || at > l.us.length) return l;
      if (moved && at > l.at) sound.move();
      return { ...l, at };
    });
  }
  const reach = (l: Stepper) => l.us.slice(0, l.at).reduce((fen, u) => after(fen, u), l.fen);
  /** moves from a position, each with its number */
  const labels = (fen: string, us: string[]) => us.map((u) => { const t = label(fen, sanOf(fen, u)!); fen = after(fen, u); return t; });
  /** a line from the table, move by move on its own, until the player takes the controls */
  function openLine(i: number, u: string) {
    const x = rows[i], c = x.ev.get(u), us = [x.u, ...sansOf(x.fen, c && c.pv[0] === u ? c.pv : [u], 6).map((y) => y[0])];
    stop();
    setLine({ fen: s!.d.prev, us, sans: labels(s!.d.prev, us), at: 1, lost: c?.l ?? 0 });
    const tick = (n: number) => { if (n > us.length) return; play(n); later(760, () => tick(n + 1)); };
    later(640, () => tick(2));
  }
  /** from there, any move of either side: what it gives up, and how it goes on. To one of theirs, I answer. */
  async function tryMove(u: string) {
    const l = line!, fen = reach(l), his = fen.split(' ')[1] !== me, us = [...l.us.slice(0, l.at), u], open = { fen: l.fen, at: us.length, his };
    stop();
    sound.move();
    if (memo?.cell) set({ cell: null });   // it is no longer the line of that result
    setLine({ ...open, us, sans: labels(l.fen, us), lost: null });
    const t = run.current, x = await job.probe(fen, u);
    if (t !== run.current) return;
    const all = x ? [...us, ...sansOf(fen, x.pv, 7).slice(1).map((y) => y[0])] : us;
    setLine({ ...open, us: all, sans: labels(l.fen, all), lost: x?.l ?? 0 });
    if (!his) later(420, () => play(us.length + 1));
  }
  useEffect(() => {
    const api = cg.current;
    if (!api) return;
    let v: View = view;
    if (line) v = { fen: reach(line), last: line.at ? line.us[line.at - 1] : undefined };
    const c = new Chess(v.fen), turn = cgColor(c.turn()), mover = line ? turn : v.play ? cgColor(me) : undefined;
    const shapes: DrawShape[] = [...(v.arrows ?? []).map(([u, b]) => ({ orig: ends(u)[0], dest: ends(u)[1], brush: b })), ...(v.rings ?? []).map((q) => ({ orig: q as Key, customSvg: { html: RING } }))];
    api.cancelMove();
    api.set({
      fen: v.fen, orientation: cgColor(me), turnColor: turn, lastMove: v.last ? ends(v.last) : undefined, check: c.inCheck() ? turn : false,
      movable: { free: false, color: mover, dests: mover ? destsOf(c) : new Map(), showDests: true },
      highlight: { lastMove: true, check: true, custom: new Map((v.pads ?? []).map((q) => [q as Key, 'pm-pad'])) },
    });
    api.setAutoShapes(shapes);
  }, [view, line, ready]);

  // the quick look: the board goes through the decisions as they are looked at
  const looked = job.seen.filter(Boolean).length;
  useEffect(() => { if (!s && job.phase === 'looking') { const d = job.decisions[Math.min(looked, job.decisions.length - 1)]; if (d) show({ fen: after(d.prev, d.reply), last: d.reply }); } }, [looked, !!s]);

  /* ---------- the steps ---------- */
  const knows = (i: number, u: string) => job.knows(i, u);
  const firstReady = !!s && !!memo && memo.ideas.every((u) => knows(s.mine, u));
  const gridReady = !!s?.done && s.reading !== undefined && !!memo && Object.entries(memo.ans).every(([i, u]) => knows(Number(i), u));
  const step = memo?.step;

  function enter(to: Step) {
    if (!s || !memo) return;
    stop();
    const own = rows[s.mine];
    if (to === 'ideas') show({ fen: own.fen, last: own.u, play: true, arrows: memo.ideas.map((u, i) => [u, i ? 'pmIdea' : 'pmGold']), text: tr('{0}. Te tocaba a ti.', his(s.mine)) });
    else if (to === 'first') show({ fen: own.fen, last: own.u, text: tr('Toca un resultado y mira la jugada en el tablero.') });
    else if (to === 'ask') {
      const i = memo.queue[0];
      if (i === undefined) return;
      show({ fen: s.d.prev });
      later(380, () => { sound.move(); show({ fen: rows[i].fen, last: rows[i].u, play: true, text: tr('{0}. ¿Qué juegas?', his(i)) }); });
    } else if (to === 'grid') {
      if (!r) show({ fen: own.fen, last: own.u, text: tr('Toca un resultado y mira la jugada en el tablero.') });
      else if (r.kind === 'typical') show({ fen: s.d.prev, arrows: [arrow()], text: tr('Toca un resultado y mira la jugada en el tablero.') });
      else { set({ cell: `${r.at},${r.u}` }); openLine(r.at, r.u); }
    } else if (to === 'why') show({ ...scene(), arrows: [arrow()], rings: (s.undone ?? []).map((x) => x.now), tap: true, text: tr('Las piezas con anillo ya se han movido.') });
  }
  const go = (to: Step) => { set({ step: to, cell: null }); };
  // entering a step draws its board; the two that need the analysis wait for it
  const entered = step === 'first' ? firstReady : step === 'grid' ? gridReady : !!s;
  useEffect(() => {
    if (!entered || !step) return;
    if (step !== 'why' || !memo?.found) enter(step); else settled();
    if (step === 'card') { save(); setTurned(false); later(900, () => setTurned(true)); }
    if (body.current && body.current.scrollHeight > body.current.clientHeight + 4) body.current.scrollTo({ top: 0, behavior: calm ? 'auto' : 'smooth' });
  }, [step, entered, memo?.k]);

  /** a move on the board: one more idea, the answer to mine, or whatever they want to try from an open line */
  function onMove(orig: string, dest: string) {
    if (!s || !memo) return;
    const i = memo.step === 'ideas' ? s.mine : memo.queue[0], fen = line ? reach(line) : rows[i].fen, pc = new Chess(fen).get(orig as Square);
    const u = orig + dest + (pc?.type === 'p' && /[18]$/.test(dest) ? 'q' : '');
    if (!sanOf(fen, u)) { if (line) setLine({ ...line }); else enter(memo.step); return; }
    if (line) { tryMove(u); return; }
    sound.move();
    if (memo.step === 'ideas') {
      if (!memo.ideas.includes(u) && memo.ideas.length < 5) { set({ ideas: [...memo.ideas, u] }); job.ask(u); }
      show({ fen: after(rows[i].fen, u), last: u });
      later(520, () => enterIdeas.current());
    } else if (memo.step === 'ask') answer(u);
  }
  // after a pause, with the ideas as they are then
  const enterIdeas = useRef(() => {});
  enterIdeas.current = () => enter('ideas');
  const moveRef = useRef(onMove), tapRef = useRef(onTap);
  moveRef.current = onMove; tapRef.current = onTap;

  function answer(u: string) {
    if (!s || !memo) return;
    const [i, ...rest] = memo.queue;
    stop();
    job.ask(u);
    show({ fen: after(rows[i].fen, u), last: u, text: tr('Anotada: {0}', in_(i, u)) });
    set({ ans: { ...memo.ans, [i]: u }, queue: rest });
    later(600, () => (rest.length ? nextAsk.current() : go('grid')));
  }
  const nextAsk = useRef(() => {});
  nextAsk.current = () => enter('ask');

  /** the switch: a ring goes back to where it was, or returns */
  function onTap(q: string) {
    if (!s || !memo || memo.step !== 'why' || memo.found || !view.tap) return;
    const all = s.undone ?? [], x = all.find((y) => (memo.back === y.now ? y.was : y.now) === q);
    if (!x) return;
    stop();
    if (memo.back === x.now) { set({ back: null }); enter('why'); return; }
    sound.move();
    const sc = scene();
    set({ back: x.now, tried: memo.tried.includes(x.now) ? memo.tried : [...memo.tried, x.now], ...(x.flip ? { found: x.now } : {}) });
    show({ fen: putBack(sc.fen, x.now, x.was) ?? sc.fen, arrows: [arrow()], rings: [x.was, ...all.map((y) => y.now).filter((y) => y !== x.now)], tap: true, text: tr('{0}, como si no se hubiera movido.', cap(whose(x))) });
    if (x.flip) { sound.phase(); later(2200, () => settled()); }
  }
  /** the piece that decides is known: the position as it was, and what it is about */
  function settled() {
    const k = s!.key;
    show({ ...scene(), arrows: [arrow(), ...(k && k.hop !== r!.u.slice(2, 4) ? [[r!.u.slice(2, 4) + k.hop, 'pmThin'] as [string, string]] : [])], rings: deciding.map((x) => x.now), pads: k ? [k.sq] : [] });
  }

  /* ---------- the card ---------- */
  /** what goes to the back of the card */
  function finding(): NewFinding {
    const typical = r!.kind === 'typical', LETTER = { ok: 'o', half: 'h', no: 'n' } as const;
    return {
      kind: r!.kind, card: p.card.why ? '' : p.card.fp, base: s!.d.prev, u: r!.u, san: shot().replace(/^\.\.\./, ''), v: Math.round(r!.v * 10) / 10, elo: game.botElo,
      by: deciding.map((x) => x.now), ...(s!.key ? { key: s!.key.sq } : {}),
      ...(typical
        ? {
          marks: inOrder(rows.flatMap((_, i) => (na.has(i) ? [] : [verdict(loss(i, r!.u) ?? 30)]))).map((k) => LETTER[k]).join('') + '-'.repeat(na.size),
          ask: rows.flatMap((x, i): [string, string][] => (good(i, r!.u) && !na.has(i) ? [] : [[x.u, bestOf(x).u]])),
          ...(s!.next ? { next: [s!.next.u, s!.next.san] as [string, string] } : {}),
        }
        : { at: rows[r!.at].u, l: Math.round(r!.l * 10) / 10, ...(r!.kind === 'trap' ? { right: bestOf(rows[r!.at]).u } : {}) }),
    };
  }
  async function save() {
    if (p.card.why || memo?.kept) return;
    setKeep({ state: 'saving' });
    try { const kept = await p.onKeep(finding()); set({ kept }); setKeep({ state: 'ok' }); } catch (e: any) { setKeep({ state: 'bad', message: e?.message ?? tr('No se pudo guardar.') }); }
  }

  /** the line under the board: its verdict, and the moves around the one on it */
  function moved(l: Stepper) {
    const from = Math.max(0, Math.min(l.at - 4, l.sans.length - 8)), lost = l.lost;
    return (
      <>
        {lost === null ? <i class="spinner small" /> : l.his ? lost >= SERVES && <em class="gift">+{points(lost)}</em> : <><Pips of={[verdict(lost)]} />{lost >= SERVES && <em>−{points(lost)}</em>}</>}
        {l.sans.slice(from, from + 8).map((x, k) => { const t = k ? x.replace(/^\d+\.{3}/, '') : x; return <>{' '}{from + k === l.at - 1 ? <mark>{t}</mark> : <span>{t}</span>}</>; })}
      </>
    );
  }

  /* ---------- the table ---------- */
  /** the moves worth a row: what serves, what goes, mine and the natural mistake; the best ones on top */
  function tableMoves(): string[] {
    const trap = r?.kind === 'typical' ? readings(rows).find((x) => x.kind === 'trap') : null;
    const us = [...new Set([...(r ? [r.u] : []), ...(r?.kind === 'trap' ? [bestOf(rows[r.at]).u] : []), ...memo!.ideas, ...Object.values(memo!.ans), ...(trap ? [trap.u] : [])])].slice(0, 7);
    const score = (u: string) => rows.reduce((a, _, i) => a + Math.min(40, loss(i, u) ?? 40), 0), hits = (u: string) => rows.filter((_, i) => good(i, u)).length;
    return us.sort((a, b) => hits(b) - hits(a) || score(a) - score(b));
  }
  const moves = step === 'grid' && gridReady ? tableMoves() : [];
  // what the table shows has to be known against every answer
  useEffect(() => { if (moves.length) moves.forEach((u) => job.ask(u)); }, [moves.join(' ')]);

  function table(us: string[], open: (i: number) => boolean, top?: string) {
    const said = (k: Pip, l: number) => (k === 'ok' ? tr('sirve') : k === 'na' ? tr('no se aplica') : gives(l));
    return (
      <>
        <table class="pm-mx">
          <thead><tr><th class="who"><span class="sr-only">{tr('Tu jugada')}</span></th>{rows.map((x, i) => <th scope="col" class={i === s!.mine ? 'pm-own' : ''}>{x.san}<small>{i === s!.mine ? tr('partida') : pct(x.p)}</small></th>)}</tr></thead>
          <tbody>
            {us.map((u) => (
              <tr class={u === top ? 'top' : ''}>
                <th scope="row">{nameOf(u)}</th>
                {rows.map((x, i) => {
                  if (!open(i)) return <td><span class="q" aria-label={tr('por contestar')}>?</span></td>;
                  const yours = memo!.ans[i] === u, l = loss(i, u), legal = sanOf(x.fen, u) !== null;
                  if (!legal || (u === r?.u && na.has(i) && !yours)) return <td><span class="q"><Pips of={['na']} /></span></td>;
                  if (l === undefined) return <td><span class="q"><i class="spinner small" /></span></td>;
                  const k = verdict(l), id = `${i},${u}`;
                  return <td><button type="button" data-cell={id} aria-pressed={memo!.cell === id} class={yours ? 'yours' : ''} onClick={() => { set({ cell: id }); openLine(i, u); }}><Pips of={[k]} /><span class="sr-only">{said(k, l)}{yours ? tr(', la tuya') : ''}</span></button></td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <div class="pm-key"><span><Pips of={['ok']} />{tr('sirve')}</span><span><Pips of={['half']} />{tr('cede de 3 a 9 puntos')}</span><span><Pips of={['no']} />{tr('falla, 10 o más')}</span></div>
      </>
    );
  }

  /* ---------- what each step says ---------- */
  const main = (text: ComponentChildren, on: () => void) => <button type="button" class="btn primary block pm-main" onClick={on}><span>{text}</span></button>;
  const broken = () => <><p>{tr('Comprueba la conexión y vuelve a intentarlo, o analízala en Lichess.')}</p><div class="row-actions"><button type="button" class="btn primary" onClick={p.onRetry}>{tr('Reintentar')}</button>{lichess(false)}</div></>;
  const busy = () => (job.phase === 'failed' ? broken() : <button type="button" class="btn primary block pm-main" disabled><i class="spinner small" />{tr('Un momento…')}</button>);
  const lichess = (main_: boolean) => <a class={`btn ${main_ ? 'primary' : 'ghost'}`} href={p.lichess} target="_blank" rel="noopener">{tr('Analizar en Lichess')}<Icon name="external" size={16} /></a>;
  /** the card waits for everything that goes on it */
  const toCard = () => (s!.full ? main(tr('Guardar en la carta'), () => go('card')) : busy());
  const free = () => tr('Mueve tú desde cualquier posición y te contesto.');
  const wait = (text: string) => (job.phase === 'failed' ? broken() : <p class="pm-wait" role="status"><i class="spinner small" />{text}</p>);

  /** the other decisions of the game, to look at any of them */
  function others() {
    const ks = job.decisions.map((_, k) => k).filter((k) => k !== memo?.k);
    if (!ks.length) return null;
    return (
      <div class="pm-others">
        <span class="field-label">{tr('Mirar otra jugada')}</span>
        <div class="chips">{ks.map((k) => {
          const d = job.decisions[k], fen = after(d.prev, d.reply), seen = job.seen[k], x = seen?.find((y) => y.u === d.reply), l = x && lossOf(x, d.mine);
          return <button type="button" class="chip pm-chip" onClick={() => { stop(); job.memo = null; setMemo(null); setKeep({ state: 'idle' }); job.pick(k); }}>{label(fen, sanOf(fen, d.mine) ?? d.mine)}{l !== undefined && <Pips of={[verdict(l)]} />}</button>;
        })}</div>
      </div>
    );
  }

  function looking() {
    if (job.phase === 'failed') return <><h2>{tr('No he podido analizarla')}</h2>{broken()}</>;
    if (job.phase === 'nothing') {
      return !job.decisions.length
        ? <><h2>{tr('Nada que repasar')}</h2><p>{tr('La partida acabó sin decisiones tuyas fuera de la línea.')}</p><div class="row-actions">{lichess(true)}</div></>
        : <><h2>{tr('Esta vez, nada que guardar')}</h2><p>{tr('He mirado tus primeras decisiones tras la línea y ninguna deja una idea clara.')}</p>{others()}<div class="row-actions">{lichess(false)}</div></>;
    }
    return <><h2>{tr('Busco la jugada que más enseña')}</h2>{wait(tr('Repaso tus decisiones tras la línea: {0} de {1}.', Math.min(looked + 1, job.decisions.length), job.decisions.length))}</>;
  }

  function ideas() {
    const d = s!.d, own = (u: string) => in_(s!.mine, u);
    return (
      <>
        <h2>{d.ms !== null && d.ms >= 5000 ? tx('Pensaste {0} y jugaste {1}', fmtClock(d.ms), <Mv>{own(d.mine)}</Mv>) : tx('Jugaste {0}', <Mv>{own(d.mine)}</Mv>)}</h2>
        <p>{tr('¿Qué más miraste? Juégalo en el tablero y lo comprobamos.')}</p>
        <div class="chips">{memo!.ideas.map((u, i) => (i
          ? <button type="button" class="chip pm-chip" aria-label={tr('Quitar {0}', own(u))} onClick={() => { set({ ideas: memo!.ideas.filter((x) => x !== u) }); setTimeout(() => enterIdeas.current()); }}>{own(u)}<Icon name="x" size={14} /></button>
          : <span class="chip pm-chip on">{own(u)}</span>))}</div>
        {main(memo!.ideas.length > 1 ? tr('Comprobar') : tr('Solo esa'), () => go('first'))}
      </>
    );
  }

  function first() {
    if (!firstReady) return <><h2>{tx('Jugaste {0}', <Mv>{in_(s!.mine, s!.d.mine)}</Mv>)}</h2>{wait(tr('Lo compruebo…'))}</>;
    // the right move only when none of theirs was: if it is the typical one, they are about to find it
    const own = (u: string) => <Mv>{in_(s!.mine, u)}</Mv>, seen = memo!.ideas.slice(1).filter((u) => good(s!.mine, u)), best = bestOf(rows[s!.mine]).u;
    const rest = rows.map((_, i) => i).filter((i) => i !== s!.mine);
    return (
      <>
        <h2 class="pm-in">{good(s!.mine, s!.d.mine) ? tx('{0} servía', own(s!.d.mine)) : seen.length ? tx('{0} servía, y la miraste', own(seen[0])) : tx('Aquí servía {0}', own(best))}</h2>
        {table(memo!.ideas.some((u) => good(s!.mine, u)) ? memo!.ideas : [...memo!.ideas, best], (i) => i === s!.mine)}
        <p class="pm-note">{line ? free() : tr('Los puntos son probabilidad de ganar, de 100.')}</p>
        {rest.length > 0 && <p>{rest.length > 1 ? tr('También podía jugar {0}. ¿Qué habrías jugado contra cada una?', list(rest.map(his))) : tr('También podía jugar {0}. ¿Qué habrías jugado entonces?', his(rest[0]))}</p>}
        {main(rest.length ? tr('Contestar') : tr('Seguir'), () => go(memo!.queue.length ? 'ask' : 'grid'))}
      </>
    );
  }

  function ask() {
    const i = memo!.queue[0], same = i === undefined ? [] : [...new Set([...memo!.ideas, ...Object.values(memo!.ans)])].filter((u) => sanOf(rows[i].fen, u)).slice(0, 4);
    return (
      <>
        <h2>{i === undefined ? tr('Vamos a verlo') : tr('¿Y si juego {0}?', his(i))}</h2>
        <ol class="pm-four">{rows.map((_, k) => (k === s!.mine ? null : <li class={k === i ? 'now' : ''}><b>{his(k)}</b><span>{memo!.ans[k] ? in_(k, memo!.ans[k]) : k === i ? tr('te toca') : ''}</span></li>))}</ol>
        {i !== undefined && <p class="pm-note">{same.length ? tr('Juégala en el tablero, o repite una de las tuyas:') : tr('Juégala en el tablero.')}</p>}
        {same.length > 0 && <div class="chips">{same.map((u) => <button type="button" class="chip pm-chip" onClick={() => { sound.move(); answer(u); }}>{in_(i, u)}</button>)}</div>}
      </>
    );
  }

  /** what the whole table teaches: a title, what it means for the player, and the question that follows */
  function read(): [ComponentChildren, ComponentChildren[], ComponentChildren | null] {
    const a: ComponentChildren[] = [], M = r ? shot() : '', B = <Mv>{M}</Mv>, say = memo!;
    if (!r) {
      const top = Math.max(0, ...[...new Set(rows.flatMap((x) => [...x.ev.keys()]))].map((u) => rows.filter((_, i) => good(i, u)).length));
      return top > rows.length / 2 && usualHits(rows) > rows.length * 0.55
        ? [tr('Aquí casi todo sirve'), [tr('Valen varias jugadas: nada que memorizar.')], null]
        : [tr('Aquí no hay jugada típica'), [tr('Cada respuesta pide la suya: aquí se calcula.')], null];
    }
    if (r.kind === 'typical') {
      a.push(s!.d.mine === r.u ? tr('Es la que jugaste.') : say.ideas.includes(r.u) ? tr('La miraste y no la jugaste.') : Object.values(say.ans).includes(r.u) ? tr('No la viste en la partida; ahora sí.') : tr('No estaba entre tus ideas.'));
      rows.forEach((x, i) => {
        if (na.has(i)) a.push(tx('Contra {0} no hay nada que capturar: va {1}.', his(i), <Mv>{in_(i, bestOf(x).u)}</Mv>));
        else if (!good(i, r.u)) a.push(tx('Contra {0} {1}: ahí va {2}.', his(i), gives(loss(i, r.u) ?? 30), <Mv>{in_(i, bestOf(x).u)}</Mv>));
      });
      const t = readings(rows).find((x) => x.kind === 'trap');
      if (t) a.push(tx('El error natural es {0} contra {1}: a {2} lo juega el {3} y {4}.', <Mv>{in_(t.at, t.u)}</Mv>, his(t.at), elo, pct(t.p), gives(t.l)));
      return [tx('{0} sirve contra {1} de {2}', B, served(), rows.length), a, tx('¿Por qué {0}?', B)];
    }
    const i = r.at, x = rows[i], u = say.ans[i], share = r.p < 0.02 ? pct(0.01) : pct(r.p);
    if (r.kind === 'trap') {
      a.push(u === r.u ? (r.p < 0.15 ? tr('Es la que jugaste; a {0} solo la juega el {1}.', elo, share) : i === s!.mine ? tr('Es la que jugaste, y no eres el único: a {0} la juega el {1}.', elo, share) : tr('Has caído, y no eres el único: a {0} la juega el {1}.', elo, share))
        : good(i, u) ? tr('Tú la has esquivado; a {0} la juega el {1}.', elo, share) : tx('Tu {0} tampoco sirve: {1}. A {2}, {3} la juega el {4}.', in_(i, u), gives(loss(i, u) ?? 30), elo, M, share));
      a.push(tx('Va {0}.', <Mv>{in_(i, bestOf(x).u)}</Mv>));
      const safe = rows.map((_, k) => k).filter((k) => good(k, r.u));
      if (safe.length && safe.length <= 2) a.push(tr('{0} solo sirve contra {1}.', M, list(safe.map(his))));
      return [tx('Contra {0}, {1} {2}', his(i), B, gives(r.l)), a, tx('¿Qué castiga a {0}?', B)];
    }
    a.push(good(i, u) ? tr('La has visto.') : i === s!.mine && say.ideas.includes(r.u) ? tr('La miraste y no la jugaste.') : tr('Se te ha escapado.'));
    a.push(tr('{0} parece natural y regala {1} puntos. A {2}, {3} la ve el {4}.', his(i), points(r.l), elo, M, share));
    const bad = rows.map((_, k) => k).filter((k) => k !== i && !rows[k].san.includes('x') && verdict(loss(k, r.u) ?? 0) === 'no')[0];
    if (bad !== undefined) a.push(tr('Pero contra {0} la misma jugada {1}.', his(bad), gives(loss(bad, r.u)!)));
    return [i === s!.mine ? tx('Contra {0}, {1}', his(i), B) : tx('Si juego {0}, {1}', his(i), B), a, tx('¿Qué permite {0}?', B)];
  }

  function grid() {
    if (!gridReady) return <><h2>{tr('Vamos a verlo')}</h2>{wait(tr('Lo compruebo…'))}</>;
    const [h, a, why] = read(), hits = rows.filter((_, i) => good(i, memo!.ans[i])).length;
    return (
      <>
        <h2 class="pm-in">{h}</h2>
        {table(moves, () => true, r?.kind === 'typical' ? r.u : undefined)}
        {line && <p class="pm-note">{free()}</p>}
        <p>{a.map((x, i) => <>{i > 0 && ' '}{x}</>)}</p>
        <p class="pm-note">{tr('Aciertas {0} de {1}. A {2}, la media es {3}.', hits, rows.length, elo, fixed(usualHits(rows), 1))}</p>
        {!r ? <>{others()}<div class="row-actions">{lichess(false)}</div></>
          : !s!.undone ? busy()
          : deciding.length ? main(why, () => go('why')) : toCard()}
      </>
    );
  }

  function compare(name: ComponentChildren, pips: Pip[], said: ComponentChildren) {
    return <div class="pm-cmp"><p><span>{name}</span><b>{said}</b></p><Pips of={pips} /></div>;
  }
  function why() {
    const typical = r!.kind === 'typical', trap = r!.kind === 'trap', M = shot(), all = s!.undone ?? [], u = all.find((x) => x.now === (memo!.found ?? memo!.back)) ?? null;
    const now = rows.map((_, i): Pip => (na.has(i) ? 'na' : verdict(loss(i, r!.u) ?? 30)));
    const word = (l: number) => (verdict(l) === 'ok' ? tr('sirve') : gives(l));
    const then = (x: Undone) => compare(tr('{0} en {1}', cap(whose(x)), x.was), typical ? x.marks! : [verdict(x.l!)], typical ? tr('{0} de {1}', x.c!, x.n!) : word(x.l!));
    const boxes = (
      <div class="pm-cmps">
        {typical ? compare(tr('{0} en la partida', M), [...inOrder(now.filter((k) => k !== 'na') as Exclude<Pip, 'na'>[]), ...now.filter((k) => k === 'na')], tr('{0} de {1}', served(), rows.length))
          : compare(tr('{0} contra {1}', M, his(r!.at)), [verdict(loss(r!.at, r!.u) ?? 0)], word(loss(r!.at, r!.u) ?? 0))}
        {u && then(u)}
      </div>
    );
    if (memo!.found && u) {
      const more = deciding.filter((x) => x.now !== u.now), k = s!.key, eye = k && [u, ...more].find((x) => x.now === k.by), a: ComponentChildren[] = [];
      if (typical) a.push(u.alt ? tx('Ahí lo típico sería {0}, contra {1} de {2}.', <Mv>{mine(u.alt.san)}</Mv>, u.alt.c, u.n!) : tr('Ahí ya no hay jugada típica.'));
      else a.push(trap ? tr('Sin eso, {0} se puede jugar.', M) : u.best ? tx('Sin eso, va {0}.', <Mv>{mine(u.best)}</Mv>) : null);
      if (more.length) { const l = list(more.map((x) => tr('{0} en {1}', whose(x), x.now))); a.push(more.length > 1 ? tr('También cuentan {0}.', l) : tr('También cuenta {0}.', l)); }
      const own = new Chess(scene().fen).get(r!.u.slice(0, 2) as Square);
      if (eye && own) a.push(tr('{0} apunta a {1}; {2} la disputa desde {3}.', cap(whose(eye)), k!.sq, tr(MINE[own.type]), k!.hop));
      return <><h2 class="pm-in">{tr('Lo decide {0} de {1}', whose(u), u.now)}</h2>{boxes}<p>{a.filter(Boolean).map((x, i) => <>{i > 0 && ' '}{x}</>)}</p>{toCard()}</>;
    }
    const some = u && (typical ? u.c! < served() : verdict(u.l!) === 'half');
    return (
      <>
        <h2>{trap ? tx('¿Qué castiga a {0}?', <Mv>{M}</Mv>) : typical ? tx('¿Por qué {0}?', <Mv>{M}</Mv>) : tx('¿Qué permite {0}?', <Mv>{M}</Mv>)}</h2>
        <p>{trap ? tr('Toca una pieza con anillo y la devuelvo a donde estaba. ¿Con cuál deja de fallar?') : tr('Toca una pieza con anillo y la devuelvo a donde estaba. ¿Con cuál deja de servir?')}</p>
        {boxes}
        {u && <p class="pm-in">{some ? tr('Cambia algo, pero no lo decide. Prueba con otra.') : tr('No es esa. Prueba con otra.')}</p>}
        {memo!.tried.length > 1 && <button type="button" class="btn ghost" onClick={() => { const x = deciding.find((y) => y.now === s!.key?.by) ?? deciding[0]; onTap(x.now); }}>{tr('Enséñamela')}</button>}
      </>
    );
  }

  function cardStep() {
    const c = p.card, kept = memo!.kept;
    const state = c.why === 'gone' ? tr('Esta línea ya no está en tu repertorio: la idea no se guarda.')
      : c.why === 'color' ? tr('Jugaste con el color contrario: la idea no va a ninguna carta.')
      : c.why === 'guest' ? tr('Entra con Lichess para guardar tus ideas.')
      : null;
    return (
      <>
        <h2 class="pm-in">{tr('La carta tiene reverso')}</h2>
        <p>{tr('Delante, la línea que sabes de memoria. Detrás, lo que acabas de entender.')}</p>
        {state && <p class="pm-note">{state}</p>}
        {keep.state === 'saving' && <p class="pm-wait" role="status"><i class="spinner small" />{tr('Guardando…')}</p>}
        {keep.state === 'bad' && <p class="save-msg bad">{keep.message} <button type="button" class="btn ghost small" onClick={save}>{tr('Reintentar')}</button></p>}
        {kept && <p class="save-msg good"><Icon name="check" size={16} />{!c.why && !c.won ? tr('Guardada: la verás en el Atlas cuando ganes la carta.') : tr('Guardada en tu Atlas.')}{kept.n > 1 && ` ${tr('Ya van {0} veces.', kept.n)}`}</p>}
        {kept && !c.why && c.won ? main(tr('Ver en el Atlas'), p.onAtlas) : main(tr('Cerrar'), p.onClose)}
        {others()}
      </>
    );
  }

  const fr = step === 'card' && !p.card.why ? traceLine(p.card.line) : null;
  return (
    <div class="viewer-backdrop pm-backdrop" role="dialog" aria-label={tr('Analizar con Trayner')}>
      <div class="viewer pm">
        <header class="viewer-head">
          <button type="button" class="icon-btn" aria-label={tr('Cerrar')} onClick={p.onClose}><Icon name="x" size={22} /></button>
          <div class="viewer-title"><span class="eyebrow">{p.eyebrow}</span><h2>{p.title}</h2></div>
        </header>
        <div class="pm-body" ref={body} key={getLang()}>
          <section class={`pm-board ${step === 'card' ? 'is-off' : ''}`} aria-label={tr('Tablero')}>
            <div class="board-area">
              <Board theme={p.theme} coords={p.coords} active={step !== 'card'} onReady={(api) => { cg.current = api; setReady(true); }}
                config={{
                  fen: view.fen, orientation: cgColor(me), movable: { free: false, color: undefined, showDests: true, events: { after: (o, d) => moveRef.current(o, d) } },
                  events: { select: (q) => tapRef.current(q) }, animation: { enabled: !calm, duration: 230 },
                  drawable: { enabled: false, visible: true, brushes: BRUSHES as any },
                }} />
            </div>
            <div class={`pm-nav ${line ? '' : 'idle'}`}>
              {line && <button type="button" class="nav-btn" aria-label={tr('Anterior')} disabled={line.at <= 0} onClick={() => { stop(); play(line.at - 1); }}>◀</button>}
              <p aria-live="polite">{line ? moved(line) : view.text}</p>
              {line && <button type="button" class="nav-btn" aria-label={tr('Siguiente')} disabled={line.at >= line.us.length} onClick={() => { stop(); play(line.at + 1); }}>▶</button>}
            </div>
          </section>
          {step === 'card' && s && r && (
            <section class="pm-card" aria-label={tr('La carta')}>
              <button type="button" class="pm-flip" aria-label={tr('Dar la vuelta')} onClick={() => { stop(); setTurned(!turned); }}>
                <Flip turned={turned}
                  front={<span class="acard earned"><span class="acard-band"><span class="acard-title">{p.title}</span></span><span class="acard-art">{fr ? <MiniBoard fen={fr.endFen} color={me} /> : <MiniBoard fen={job.decisions[0].prev} color={me} />}<i class="acard-foil" aria-hidden="true" /></span><span class="acard-text"><span class="acard-sub">{p.eyebrow}</span></span></span>}
                  back={<span class="acard earned"><CardBack title={p.title} f={memo!.kept ?? { ...finding(), id: '', n: 1, first: '', last: '' }} /></span>} />
              </button>
            </section>
          )}
          <section class="panel pm-panel" ref={panel} aria-label={tr('Analizar con Trayner')}>
            {s && memo && <div class="pm-bar" role="img" aria-label={tr('Paso {0} de {1}', STEP_NO[memo.step] + 1, 4)}>{[0, 1, 2, 3].map((n) => <i class={n < STEP_NO[memo.step] ? 'done' : n === STEP_NO[memo.step] ? 'now' : ''} />)}</div>}
            {!s || !memo ? looking() : { ideas, first, ask, grid, why, card: cardStep }[memo.step]()}
          </section>
        </div>
      </div>
    </div>
  );
}
