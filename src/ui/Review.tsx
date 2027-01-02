/**
 * «Analizar con Trayner»: the review of a game, the way players are used to. First, what else they looked at in a few
 * moments, with the score of each move as soon as it is played on the board; then the whole game with its signs and
 * scores, its milestones (the moves with a sign) and the engine's lines in any position; and at the end, the first fault,
 * which goes to the back of the card.
 *
 * The analysis is lib/review.ts, in the background; this is the board, the three pages and the words. Nothing is said
 * before its search is over, and what there is no proof of is not said at all.
 */
import type { ComponentChildren } from 'preact';
import { useContext, useEffect, useRef, useState } from 'preact/hooks';
import type { Api } from 'chessground/api';
import type { DrawShape } from 'chessground/draw';
import type { Key } from 'chessground/types';
import { Chess, type Square } from 'chess.js';
import type { Finding, NewFinding } from '../../shared/findings';
import { isFault, SLIGHT, type Sign } from '../../shared/review';
import type { Line } from '../../shared/types';
import { traceLine } from '../../shared/repertoire';
import { fmtClock } from '../lib/clock';
import { explore, type DbAnswer } from '../lib/explorer';
import { getLang, locale, tl, tr, tx } from '../lib/i18n';
import type { Fact } from '../lib/facts';
import { after, BAD, gameKey, label, sanOf, sansOf, SAME, type Moment, type Ply, type Review, type ReviewGame, type Route } from '../lib/review';
import { START_FEN } from '../lib/pgn';
import { sound } from '../lib/sound';
import { Board, cgColor, destsOf } from './Board';
import { CardBack, Flip, Mv, mineSan, wayText } from './CardBack';
import { LichessLinkContext } from './MoveGuide';
import { Hitos, hitosFrom, type Hito } from './Hitos';
import { MiniBoard } from './NeteroScreen';
import { pct, scoreText } from './format';
import { Icon, Segmented } from './parts';
import { evText, SIGN_ORDER, SignMark, signColor, signShape, signWord, type Mark } from './signs';

/** Where the first fault goes: the card of the line the game came from. `why`: there is none. */
export type ReviewCard = { line: Line; fp: string; won: boolean; why?: undefined } | { why: 'gone' | 'color' | 'guest' };

interface Props {
  game: ReviewGame;
  job: Review;
  title: string;
  eyebrow: string;
  card: ReviewCard;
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

type Page = 'ask' | 'game' | 'sum';
/** What the screen wants to find again: it lives in the job, so closing it loses nothing. */
interface Memo {
  page: Page;
  /** «Tus ideas»: the moment on the board, the ones already gone through, and those whose best move has been shown */
  cur: Moment | null; asked: Moment[]; open: number[];
  /** they asked for that page: with nothing left to ask it stays, instead of going on to the game */
  chose: boolean;
  /** the half-move on the board in the game (-1: the start) */
  at: number;
  kept: Finding | null;
}
/** Moves tried from a position of the game: the ones before `from` are the game's. `brief`: it goes back on its own. */
interface Branch { from: number; us: string[]; at: number; brief?: boolean }

const TALLY: Mark[] = [...SIGN_ORDER.slice(0, 3), 'ok', ...SIGN_ORDER.slice(3)];
const WHY: Record<Moment['why'], string> = { think: tl('Tu jugada más pensada'), first: tl('Tu primer error'), worst: tl('Tu mayor error') };

const brush = (key: string, color: string, lineWidth = 10) => ({ key, color, opacity: 0.9, lineWidth });
const BRUSHES = {
  rvBest: brush('rvb', '#5fa648'), rvWait: brush('rvw', '#2f86c0', 8), rvWay: brush('rvy', '#f3c64a', 6),
  rvSlight: brush('rvs', signColor('?!')), rvBad: brush('rvd', signColor('?')), rvLose: brush('rvl', signColor('??')), rvMiss: brush('rvm', signColor('x')),
};
const brushOf = (s: Sign | '' | undefined) => (s === undefined ? 'rvWait' : s === '?!' ? 'rvSlight' : s === '?' ? 'rvBad' : s === '??' ? 'rvLose' : s === 'x' ? 'rvMiss' : 'rvBest');
/** What goes beside a move: its sign and, on the player's own, a tick when it is good. */
const markOf = (x: Ply): Mark | null => (x.sign ? x.sign : x.sign === '' && x.mine && x.loss! <= SLIGHT ? 'ok' : null);
const ends = (u: string) => [u.slice(0, 2), u.slice(2, 4)] as Key[];
const arrow = (u: string, b: string): DrawShape => ({ orig: ends(u)[0], dest: ends(u)[1], brush: b });
/** The part of the bar that is White's, from a score in centipawns. */
const share = (cp: number) => 100 / (1 + Math.exp(-0.00368208 * Math.max(-1200, Math.min(1200, cp))));

export function ReviewScreen(p: Props) {
  const { job, game } = p, me = game.userColor;
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const link = useContext(LichessLinkContext);
  const cg = useRef<Api | null>(null);
  const [ready, setReady] = useState(false);
  const [, setVer] = useState(0);
  const last = game.linePlies + job.total - 1;
  const [memo, setMemo] = useState<Memo>(() => (job.memo as Memo | null) ?? { page: 'ask', cur: null, asked: [], open: [], chose: false, at: last, kept: null });
  const [branch, setBranch] = useState<Branch | null>(null);
  const [live, setLive] = useState<{ fen: string; f: Fact } | null>(null);
  const [turned, setTurned] = useState(false);
  const [keep, setKeep] = useState<{ state: 'idle' | 'saving' | 'bad'; message?: string }>({ state: 'idle' });
  const [people, setPeople] = useState<{ i: number; masters: DbAnswer | null; lichess: DbAnswer | null } | null>(null);
  const [legend, setLegend] = useState(false);
  const run = useRef(0);
  const body = useRef<HTMLDivElement>(null), list = useRef<HTMLDivElement>(null);

  const set = (m: Partial<Memo>) => setMemo((old) => { const now = { ...old, ...m }; job.memo = now; return now; });
  const stop = () => { run.current++; };
  const later = (ms: number, fn: () => void) => { const t = run.current; setTimeout(() => { if (t === run.current) fn(); }, calm ? 0 : ms); };

  /* ---------- the job ---------- */
  useEffect(() => {
    const un = job.subscribe(() => setVer((v) => v + 1));
    if (job.failed) p.onRetry(); else job.finish();
    return () => { un(); stop(); job.sleep(); };
  }, [job]);
  const first = job.first, more = first === undefined;
  // the moments there are, and the ones they went through that are not any more (a worse fault came up)
  const moments = job.moments(), past = [...memo.asked, ...(memo.cur ? [memo.cur] : [])];
  const spots = [...moments, ...past.filter((m, k) => !moments.some((x) => x.i === m.i) && past.findIndex((x) => x.i === m.i) === k)].sort((a, b) => a.i - b.i);
  const left = spots.filter((m) => m.i !== memo.cur?.i && !memo.asked.some((x) => x.i === m.i));
  const ask_ = (m: Moment, was: Partial<Memo> = {}) => { stop(); setBranch(null); set({ ...was, cur: m }); job.consider(m.i, job.ply(m.i)!.u); };
  // the next moment nobody has asked about; when there are no more, the game
  useEffect(() => {
    if (memo.page !== 'ask' || memo.cur) return;
    const to = left[0] ?? (memo.chose && !more ? spots[0] : undefined);
    if (to) ask_(to); else if (!more && !memo.chose) set({ page: 'game', at: first ? first.i : last });
  }, [memo.page, !!memo.cur, left[0]?.i, more]);

  /* ---------- words ---------- */
  const named = (i: number, u?: string) => { const x = job.ply(i)!; return label(x.fen, u ? sanOf(x.fen, u) ?? u : x.san); };
  const mine = (san: string) => mineSan(me, san);
  /** a distance, without its sign: «0,35» */
  const pawns = (cp: number) => scoreText(Math.abs(cp)).replace(/^[+−]/, '');
  /** a move without a sign that is good, and not one that no longer matters */
  const fine = (x: Ply, ev: number | null) => !x.best || ev === null || (me === 'w' ? 1 : -1) * (x.best.ev - ev) <= SLIGHT;

  /* ---------- positions ---------- */
  const fens = useRef<{ key: string; all: string[]; us: string[] }>({ key: '', all: [], us: [] });
  const key = `${game.sans.length}`;
  if (fens.current.key !== key) {
    const c = new Chess(game.startFen ?? START_FEN), all = [c.fen()], us: string[] = [];
    for (const san of game.sans) { let m; try { m = c.move(san); } catch { break; } us.push(m.from + m.to + (m.promotion ?? '')); all.push(c.fen()); }
    fens.current = { key, all, us };
  }
  const { all, us } = fens.current;
  const cur = memo.cur ? job.ply(memo.cur.i)! : null;
  const walk = (fen: string, moves: string[]) => moves.reduce((f, u) => after(f, u), fen);
  /** what is on the board now: in the summary, the first fault (when it is not on its card) */
  const spot = memo.page === 'ask' ? cur : memo.page === 'sum' ? first : null;
  const base = spot ? { fen: spot.fen, last: us[spot.i - 1] } : { fen: all[memo.at + 1], last: us[memo.at] };
  const shown = branch ? { fen: walk(all[branch.from], branch.us.slice(0, branch.at)), last: branch.at ? branch.us[branch.at - 1] : us[branch.from - 1] } : base;
  const here = memo.page === 'game' && !branch ? job.ply(memo.at) : undefined;
  const said = cur ? job.said.get(cur.i) ?? [] : [];
  const seen = !!cur && memo.open.includes(cur.i);
  /** in the summary, the first fault is on its card, which draws its own arrows: the board is put away */
  const onCard = memo.page === 'sum' && !!first && !p.card.why;

  function shapes(): DrawShape[] {
    if (branch) return [];
    if (memo.page === 'ask' && cur) {
      const best = seen && cur.best && !said.some((s) => s.u === cur.best!.u) ? [arrow(cur.best.u, 'rvBest')] : [];
      return [...said.map((s) => arrow(s.u, brushOf(s.sign))), ...best];
    }
    if (memo.page === 'sum') return !first || onCard ? [] : [...(job.plan ?? []).flatMap((r) => r.path.slice(1).map((sq, k) => arrow(r.path[k] + sq, 'rvWay'))), arrow(first.u, brushOf(first.sign)), arrow(first.best!.u, 'rvBest')];
    const mark = here && markOf(here);
    if (mark) return [...(isFault(here!.sign) && here!.mine && here!.best ? [arrow(here!.best.u, 'rvBest')] : []), signShape(here!.u.slice(2, 4), mark)];
    return [];
  }
  const drawn = shapes(), look = JSON.stringify(drawn);
  useEffect(() => {
    const api = cg.current;
    if (!api) return;
    const c = new Chess(shown.fen), turn = cgColor(c.turn());
    api.cancelMove();
    api.set({
      animation: { enabled: !calm && !onCard, duration: 200 }, fen: shown.fen, orientation: cgColor(me), turnColor: turn, lastMove: shown.last ? ends(shown.last) : undefined, check: c.inCheck() ? turn : false,
      movable: { free: false, color: turn, dests: destsOf(c), showDests: true },
    });
  }, [shown.fen, shown.last, ready, memo.page]);
  useEffect(() => { cg.current?.setAutoShapes(drawn); }, [look, ready, shown.fen, memo.page]);

  /** a move on the board: one more idea at this moment, or a try from any position */
  function onMove(orig: string, dest: string) {
    const pc = new Chess(shown.fen).get(orig as Square), u = orig + dest + (pc?.type === 'p' && /[18]$/.test(dest) ? 'q' : '');
    if (!sanOf(shown.fen, u)) return;
    sound.move();
    stop();
    if (memo.page === 'ask' && cur && !branch) {
      job.consider(cur.i, u);
      setBranch({ from: cur.i, us: [u], at: 1, brief: true });
      later(650, () => setBranch(null));
      return;
    }
    if (branch) { setBranch({ from: branch.from, us: [...branch.us.slice(0, branch.at), u], at: branch.at + 1 }); return; }
    const from = memo.at + 1, x = job.ply(from);
    if (us[from] === u) { set({ at: from }); return; }
    if (x?.mine) job.consider(from, u);
    setBranch({ from, us: [u], at: 1 });
  }
  const moveRef = useRef(onMove);
  moveRef.current = onMove;

  /** a move and what follows it, one by one on its own until the player takes the controls */
  function openLine(from: number, pv: string[]) {
    const line = sansOf(all[from], pv, 9).map((x) => x[0]);
    if (!line.length) return;
    stop();
    sound.move();
    setBranch({ from, us: line, at: 1 });
    const tick = (n: number) => { if (n > line.length) return; sound.move(); setBranch({ from, us: line, at: n }); later(800, () => tick(n + 1)); };
    later(900, () => tick(2));
  }
  /** that line is on the board: its button is lit, and pressed again it puts the position back */
  const opened = (from: number, u: string) => !!branch && !branch.brief && branch.from === from && branch.us[0] === u;
  const toggle = (from: number, u: string, pv: string[]) => { if (opened(from, u)) { stop(); setBranch(null); } else openLine(from, pv[0] === u ? pv : [u]); };
  const go = (i: number) => { stop(); setBranch(null); set({ at: Math.max(-1, Math.min(us.length - 1, i)) }); };
  function step(d: number) {
    if (memo.page === 'ask' && !branch) { const to = spots[spots.findIndex((m) => m.i === memo.cur?.i) + d]; if (to && memo.cur) ask_(to); return; }
    stop();
    if (branch) {
      const at = branch.at + d;
      if (at < 1) { setBranch(null); if (memo.page === 'game') set({ at: branch.from - 1 }); } else if (at <= branch.us.length) { if (d > 0) sound.move(); setBranch({ ...branch, at }); }
    } else if (memo.page === 'game') { if (d > 0 && memo.at < us.length - 1) sound.move(); go(memo.at + d); }
  }

  /* ---------- the engine, in the position on the board ---------- */
  const over = memo.page !== 'game' || job.failed;
  useEffect(() => {
    if (over) return;
    let cancel = () => {};
    // what is known shows at once; a search waits until they stop there
    const t = setTimeout(() => { cancel = job.look(shown.fen, (f) => setLive({ fen: shown.fen, f })); }, 160);
    return () => { clearTimeout(t); cancel(); };
  }, [over, shown.fen]);
  const lines = over ? null : live?.fen === shown.fen ? live.f : job.knows(shown.fen) ?? null, side = shown.fen.split(' ')[1] === 'w' ? 1 : -1;
  // a position has one score: the one beside the move that led to it (where the line ends, what its best move is worth),
  // which changes there when a longer look finds something better
  const [led, next] = branch ? [] : [job.ply(memo.at), job.ply(memo.at + 1)], from = led?.ev !== undefined ? led : next?.sign !== undefined ? next : undefined;
  const given = from === led ? led?.ev : next?.best?.ev, top = lines?.lines[0] ? side * lines.lines[0].cp : undefined;
  const now = given ?? top, depth = given === undefined ? lines?.d : Math.max(from!.d!, lines?.d ?? 0);

  /** the bar beside the board: the position on it or, among their ideas, the last one */
  const bar = (memo.page === 'ask' ? [...said].reverse().find((s) => s.ev !== null)?.ev : now) ?? 0;

  /** the moves with a sign, theirs and the rival's */
  const hitos: Hito[] = job.plies.filter((x) => x.sign).map((x) => ({ i: x.i, sign: x.sign as Sign, mine: x.mine, name: named(x.i) }));
  const spotAt = branch ? branch.from - 1 : memo.at;
  const leap = (i: number) => { sound.move(); go(i); };

  /* ---------- keys: for this screen, not for the viewer or the sheet underneath ---------- */
  const keyRef = useRef((_: KeyboardEvent) => {});
  keyRef.current = (e) => {
    const d = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
    if (e.key === 'Escape') { if (branch) { stop(); setBranch(null); } else p.onClose(); }
    else if (d) { e.preventDefault(); step(d); }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { if (memo.page !== 'game') return; e.preventDefault(); const h = hitosFrom(hitos, spotAt), to = e.key === 'ArrowUp' ? h.prev : h.next; if (to) leap(to.i); }
    else if (e.key === 'Home' || e.key === 'End') { if (memo.page === 'game') go(e.key === 'Home' ? -1 : us.length - 1); }
    else return;
    e.stopImmediatePropagation();
  };
  useEffect(() => { const on = (e: KeyboardEvent) => keyRef.current(e); window.addEventListener('keydown', on, true); return () => window.removeEventListener('keydown', on, true); }, []);

  function page(to: Page) {
    stop();
    setBranch(null);
    set({ page: to, ...(to === 'ask' ? { chose: true } : {}), ...(to === 'game' && memo.page === 'ask' ? { at: memo.cur?.i ?? (first ? first.i : memo.at) } : {}) });
    body.current?.scrollTo({ top: 0, behavior: calm ? 'auto' : 'smooth' });
  }
  // the move on the board stays in sight in the list, without scrolling anything else
  useEffect(() => {
    const el = list.current, row = el?.querySelector<HTMLElement>('.current');
    if (!el || !row || el.scrollHeight <= el.clientHeight + 4) return;
    const a = el.getBoundingClientRect(), b = row.getBoundingClientRect();
    if (b.top < a.top + 6) el.scrollTop -= a.top + 6 - b.top; else if (b.bottom > a.bottom - 6) el.scrollTop += b.bottom - a.bottom + 6;
  }, [memo.at, memo.page, branch?.from]);

  /* ---------- the summary ---------- */
  function finding(x: Ply, plan: Route[]): NewFinding {
    return {
      kind: 'fault', card: p.card.why ? '' : p.card.fp, base: x.fen, u: x.u, san: x.san, sign: x.sign as Sign, right: x.best!.u, rsan: x.best!.san,
      ev: [x.ev!, x.best!.ev], d: x.d!, v: Math.min(100, Math.round(x.loss! / 10) / 10), elo: game.botElo, game: gameKey(game), ...(plan.length ? { way: plan.map((r) => r.path.join('')) } : {}),
    };
  }
  async function save() {
    if (!first || p.card.why || memo.kept) return;
    setKeep({ state: 'saving' });
    try { const kept = await p.onKeep(finding(first, job.plan ?? [])); set({ kept }); setKeep({ state: 'idle' }); } catch (e: any) { setKeep({ state: 'bad', message: e?.message ?? tr('No se pudo guardar.') }); }
  }
  const routed = job.plan !== undefined;
  useEffect(() => { if (memo.page === 'sum' && first && routed) save(); }, [memo.page, first?.i, routed]);
  useEffect(() => {
    if (memo.page !== 'sum' || !first) return;
    setTurned(false);
    later(700, () => setTurned(true));
    if (link.token) explore(first.fen, link.token).then((a) => setPeople({ i: first.i, masters: a.masters, lichess: a.lichess })).catch(() => {});
  }, [memo.page, first?.i]);

  /* ---------- pieces of the pages ---------- */
  const main = (text: ComponentChildren, on: () => void) => <button type="button" class="btn primary block rv-main" onClick={on}>{text}</button>;
  const wait = (text: string) => <p class="rv-wait" role="status"><i class="spinner small" />{text}</p>;
  const lichess = () => <a class="btn ghost" href={p.lichess} target="_blank" rel="noopener">{tr('Analizar en Lichess')}<Icon name="external" size={16} /></a>;
  const progress = () => (job.settled < job.total ? wait(tr('Compruebo cada jugada a profundidad {0}: {1} de {2}.', job.depth, job.settled, job.total)) : null);
  const score = (cp: number | null | undefined) => <span class="rv-ev">{cp === null || cp === undefined ? '…' : evText(cp)}</span>;
  /** «21...Rb8 ?» */
  const signed = (text: string, s: Sign | '' | undefined) => <span class="rv-san"><Mv>{text}</Mv>{s && <SignMark of={s} title />}</span>;

  function ask() {
    if (!cur || !memo.cur) return more || spots.length ? <><h2>{tr('Busco tu primer error')}</h2>{progress() ?? wait(tr('Un momento…'))}<button type="button" class="btn ghost" onClick={() => page('game')}>{tr('Ver la partida mientras tanto')}</button></>
      : <><h2>{tr('Nada que preguntarte')}</h2><p>{tr('No hay errores tuyos ni jugadas que pensaras mucho. En «La partida» puedes probar lo que quieras en cualquier posición.')}</p>{main(tr('Ver la partida'), () => page('game'))}</>;
    const settled = cur.sign !== undefined, best = cur.best;
    const row = (s: { u: string; ev: number | null; d: number; sign?: Sign | ''; pv: string[] }, tag: string) => (
      <li class={s.u === cur.u ? 'played' : ''}>
        <button type="button" class={`rv-idea ${opened(cur.i, s.u) ? 'current' : ''}`} aria-pressed={opened(cur.i, s.u)} onClick={() => toggle(cur.i, s.u, s.pv)}>
          <span class="rv-mark">{s.sign === undefined ? <i class="spinner small" /> : (s.sign || fine(cur, s.ev)) && <SignMark of={s.sign || 'ok'} title />}</span>
          <Mv>{named(cur.i, s.u)}</Mv>
          <span class="rv-tag">{tag}</span>
          <span class="rv-depth">{s.d ? tr('prof. {0}', s.d) : ''}</span>
          {score(s.ev)}
        </button>
        {tag === '' && <button type="button" class="icon-btn rv-drop" aria-label={tr('Quitar {0}', named(cur.i, s.u))} onClick={() => job.unsay(cur.i, s.u)}><Icon name="x" size={14} /></button>}
      </li>
    );
    const top = settled && seen ? best!.u : '', asked = [...memo.asked, memo.cur];
    const on = () => { if (left[0]) ask_(left[0], { asked }); else if (more) { stop(); setBranch(null); set({ cur: null, asked, chose: false }); } else { set({ asked }); page('game'); } };
    return (
      <>
        {spots.length > 1 && <div class="rv-spots" role="group" aria-label={tr('Momentos')}>{spots.map((m) => { const x = job.ply(m.i)!; return <button type="button" key={m.i} class={m.i === cur.i ? 'current' : ''} aria-current={m.i === cur.i} title={tr(WHY[m.why])} onClick={() => ask_(m)}><Mv>{named(m.i)}</Mv>{markOf(x) && <SignMark of={markOf(x)!} />}</button>; })}</div>}
        <div><span class="eyebrow">{tr(WHY[memo.cur.why])}</span><h2>{cur.ms !== null && cur.ms >= 10_000 ? tx('{0}, en {1}', <Mv>{named(cur.i)}</Mv>, fmtClock(cur.ms)) : <Mv>{named(cur.i)}</Mv>}</h2></div>
        <p>{tr('¿Qué más consideraste? Juégalo en el tablero y te digo lo que vale.')}</p>
        <ul class="rv-ideas">
          {said.map((s) => row(s, s.u === top ? tr('la mejor') : s.u === cur.u ? tr('partida') : ''))}
          {top && !said.some((s) => s.u === top) && row({ u: best!.u, ev: best!.ev, d: cur.d!, sign: '', pv: best!.pv }, tr('la mejor'))}
        </ul>
        {!seen && (settled ? <button type="button" class="btn ghost" onClick={() => set({ open: [...memo.open, cur.i] })}>{tr('Ver la mejor')}</button> : wait(tr('Busco la mejor…')))}
        {main(left.length ? tr('Siguiente momento') : tr('Ver la partida'), on)}
      </>
    );
  }

  /** what is said of the move on the board */
  function verdict(x: Ply): ComponentChildren {
    const s = x.sign, b = x.best, gave = x.loss ? pawns(x.loss) : '';
    if (s === undefined) return wait(tr('Comprobando…'));
    if (!x.mine) return isFault(s) ? <>{s === 'x' ? tr('Trayner no aprovecha tu error.') : tr('Trayner falla: cede {0}.', gave)}</> : <>{tr('Jugada de Trayner.')}</>;
    if (s === '!!') return tr('Brillante: entrega material y es la mejor.');
    if (s === '!') return tr('Muy buena: cualquier otra era un error.');
    if (s === '!?') return tr('Interesante: pocos la ven, y la respuesta natural falla.');
    if (s === '') return b && b.u === x.u ? tr('La mejor.') : x.loss! > SLIGHT ? tr('Cede {0}, sin cambiar nada.', gave) : x.loss! > SAME ? tr('Buena: a {0} de la mejor.', gave) : tr('Tan buena como la mejor.');
    const head = s === 'x' ? tr('Ocasión perdida: Trayner acababa de fallar.') : s === '??' ? ((me === 'w' ? 1 : -1) * x.ev! <= -100 ? tr('Deja la partida perdida.') : tr('Deja escapar la victoria.')) : s === '?' ? tr('Mala: cede {0}.', gave) : tr('Dudosa: cede {0}.', gave);
    return <>{head} {tx('La mejor era {0} ({1}).', <button type="button" class="linky" onClick={() => openLine(x.i, b!.pv[0] === b!.u ? b!.pv : [b!.u])}>{mine(b!.san)}</button>, scoreText(b!.ev))}</>;
  }

  function engine() {
    const options = new Chess(shown.fen).moves().length, searching = options > 0 && !(lines?.end && !lines.cut && lines.wide);
    // the best one has the score of the position; the move of the game, the one beside it; and the others are as much worse as they are
    const gap = given === undefined || top === undefined || Math.abs(given - top) > BAD ? 0 : given - top;
    const worth = (lines?.lines ?? []).map((l, k) => ({ l, ev: k === 0 ? now! : side * Math.min(side * now!, side * (l.uci === next?.u ? next.ev ?? side * l.cp + gap : side * l.cp + gap)) }));
    const best = [...worth.slice(0, 1), ...worth.slice(1).sort((a, b) => side * (b.ev - a.ev))];
    return (
      <div class="rv-engine">
        <p class="rv-engine-head"><b>{now === undefined ? '…' : evText(now)}</b><span>Stockfish 19{depth !== undefined && ` · ${tr('prof. {0}', depth)}`}</span>{searching && <i class="spinner small" />}</p>
        <ol class={searching && !lines?.end ? 'soft' : ''}>
          {[0, 1, 2].slice(0, options).map((k) => {
            if (!best[k]) return <li aria-hidden="true" />;
            const { l, ev } = best[k], sans = sansOf(shown.fen, l.pv, 8);
            return <li><button type="button" onClick={() => onMove(sans[0][0].slice(0, 2), sans[0][0].slice(2, 4))}><b>{scoreText(ev)}</b><span>{line(shown.fen, sans)}</span></button></li>;
          })}
        </ol>
      </div>
    );
  }
  /** «21...Ne5 22.Be2 Nc4» */
  const line = (fen: string, sans: [string, string][]) => sans.map(([u, san], k) => { const t = k === 0 || fen.split(' ')[1] === 'w' ? label(fen, san) : san; fen = after(fen, u); return t; }).join(' ');

  const counts = (side: boolean) => TALLY.map((s) => [s, job.plies.filter((x) => x.mine === side && markOf(x) === s).length] as const).filter(([, n]) => n > 0);
  const tally = () => (
    <div class="rv-tally">
      {[true, false].map((mine_) => { const c = counts(mine_); return <p><span>{mine_ ? tr('Tú') : 'Trayner'}</span>{c.length ? c.map(([s, n]) => <span class="rv-count" title={signWord(s)}><SignMark of={s} />{n}</span>) : <em>{job.settled < job.total ? '…' : tr('sin errores')}</em>}</p>; })}
    </div>
  );

  function moves() {
    const rows: { no: string; w?: number; b?: number }[] = [];
    for (let i = game.linePlies; i < us.length; i++) {
      const f = all[i].split(' '), no = f[5];
      if (f[1] === 'w') rows.push({ no, w: i }); else if (rows.length && rows[rows.length - 1].no === no) rows[rows.length - 1].b = i; else rows.push({ no, b: i });
    }
    const on = branch ? branch.from - 1 : memo.at;
    const cell = (i?: number) => {
      const x = i === undefined ? undefined : job.ply(i);
      if (!x) return <span class="rv-cell" />;
      return <button type="button" class={`rv-cell ${x.mine ? 'mine-move' : ''} ${i === on && !branch ? 'current' : ''}`} onClick={() => go(x.i)}><b>{x.san}</b>{markOf(x) && <SignMark of={markOf(x)!} title />}<span class="rv-ev">{x.ev === undefined ? '·' : evText(x.ev)}</span></button>;
    };
    /** under a move of theirs: the best one when it was a fault, and what they considered */
    const others = (i?: number) => {
      const x = i === undefined ? undefined : job.ply(i);
      if (!x?.mine) return null;
      const alt = (job.said.get(x.i) ?? []).filter((s) => s.u !== x.u && s.sign !== undefined), best = isFault(x.sign) ? x.best! : null;
      if (!alt.length && !best) return null;
      const item = (u: string, san: string, ev: number, s: Sign | '', top: boolean, pv: string[]) => (
        <button type="button" class={opened(x.i, u) ? 'current' : ''} aria-pressed={opened(x.i, u)} onClick={() => toggle(x.i, u, pv)}>{top && <i>{tr('mejor')}</i>}<b>{label(x.fen, san)}</b>{s ? <SignMark of={s} /> : !top && fine(x, ev) && <SignMark of="ok" />}<span class="rv-ev">{evText(ev)}</span></button>
      );
      return <div class="rv-others">{best && item(best.u, best.san, best.ev, '', true, best.pv)}{alt.filter((s) => s.u !== best?.u).map((s) => item(s.u, s.san, s.ev!, s.sign!, false, s.pv))}</div>;
    };
    return (
      <div class="rv-moves" ref={list}>
        {game.linePlies > 0 && <button type="button" class={`rv-line ${memo.at < game.linePlies && !branch ? 'current' : ''}`} onClick={() => go(game.linePlies - 1)}>{tr('Tu línea, hasta {0}', label(all[game.linePlies - 1], game.sans[game.linePlies - 1]))}</button>}
        {rows.map((r) => <><div class="rv-row"><span class="mno">{r.no}</span>{cell(r.w)}{cell(r.b)}</div>{others(r.w)}{others(r.b)}</>)}
      </div>
    );
  }

  function gamePage() {
    const x = here;
    return (
      <>
        <div class="rv-say">{branch ? <p><Mv>{line(all[branch.from], sansOf(all[branch.from], branch.us.slice(0, branch.at), 12))}</Mv> <button type="button" class="linky" onClick={() => { stop(); setBranch(null); }}>{tr('Volver a la partida')}</button></p>
          : x ? <p>{signed(named(x.i), x.sign)} <span>{verdict(x)}</span></p> : <p>{tr('Las jugadas de tu línea no se juzgan.')}</p>}</div>
        {engine()}
        {progress()}
        {moves()}
        <div class="rv-foot">{tally()}<button type="button" class="linky rv-legend-btn" aria-expanded={legend} onClick={() => setLegend(!legend)}>{tr('Qué significa cada signo')}</button></div>
        {legend && (
          <dl class="rv-legend">
            {([['!!', tr('entrega material y es la mejor')], ['!', tr('cualquier otra era un error, y no era evidente')], ['!?', tr('pocos la ven, y la respuesta natural falla')], ['ok', tr('buena: a 0,20 o menos de la mejor')], ['?!', tr('dudosa: cede de 0,20 a 0,60')], ['?', tr('mala: cede más de 0,60')], ['??', tr('cambia el resultado de la partida')], ['x', tr('el rival falló y no se aprovechó')]] as [Mark, string][]).map(([s, t]) => <><dt><SignMark of={s} /></dt><dd>{t}</dd></>)}
            <dt /><dd>{tr('La evaluación va en peones, desde las blancas.')}{job.depth < job.truth.depth && job.plies.some((x) => x.light) && ` ${tr('En este dispositivo cada jugada se mira a profundidad {0}, y lo dudoso a {1}.', job.depth, job.truth.depth)}`}</dd>
          </dl>
        )}
        {main(tr('El resumen'), () => page('sum'))}
      </>
    );
  }

  const played = (d: DbAnswer | null) => (d ? d.white + d.draws + d.black : 0);
  const split = (x: Ply, best: number, own: number) => <>{mine(x.best!.san)} {pct(best)} · {mine(x.san)} {pct(own)}</>;
  /** «Maestros (23 partidas): ...Ne5 61% · ...Rb8 9%» */
  function told(d: DbAnswer | null, name: string, least: number, x: Ply) {
    const n = played(d);
    if (!d || n < least) return null;
    const of = (san: string) => { const m = d.moves.find((y) => y.san === san); return m ? (m.white + m.draws + m.black) / n : 0; };
    const a = of(x.best!.san), b = of(x.san);
    return a || b ? <p class="rv-people"><b>{name}</b> {tr('({0} partidas)', n.toLocaleString(locale()))}: {split(x, a, b)}</p> : null;
  }
  /** a move of the first fault, with what follows it: a tap plays it on the board */
  const pair = (x: Ply, s: Mark, u: string, pv: string[] | undefined, name: string, ev: number) => {
    const whole = pv && pv[0] === u ? pv : [u], rest = sansOf(after(x.fen, u), whole.slice(1), 7);
    return (
      <li><button type="button" onClick={() => { page('game'); set({ at: x.i }); openLine(x.i, whole); }}>
        <i style={{ background: signColor(s) }} /><Mv>{mine(sanOf(x.fen, u)!)}</Mv><span>{name}</span>{score(ev)}
        {rest.length > 0 && <small>{line(after(x.fen, u), rest)}</small>}
      </button></li>
    );
  };
  /** what the player's own PGN says where the line ends, when the fault comes soon after it */
  function written(x: Ply): string | undefined {
    if (p.card.why || x.i - game.linePlies > 10) return undefined;
    const n = p.card.line.uci.split(' ').length;
    return p.card.line.notes?.[n] ?? p.card.line.notes?.[n - 1];
  }
  function sum() {
    if (first === undefined) return <><h2>{tr('Busco tu primer error')}</h2>{progress() ?? wait(tr('Un momento…'))}</>;
    const own = job.plies.filter((x) => x.mine), n = own.length, good = own.filter((x) => x.sign !== undefined && x.loss! <= SLIGHT).length, noted = own.filter((x) => x.sign);
    /** every move of theirs with a sign: a tap goes to it */
    const marked = (noted.length > 1 || !first) && noted.length > 0 && <div class="rv-marked">{noted.map((x) => <button type="button" onClick={() => { page('game'); go(x.i); }}><Mv>{named(x.i)}</Mv><SignMark of={x.sign as Sign} title /></button>)}</div>;
    const count = n > 3 && own.every((x) => x.sign !== undefined) && <p>{tr('{0} de tus {1} jugadas tras la línea están a 0,20 o menos de la mejor.', good, n)}</p>;
    if (!first) return <><h2>{tr('Sin errores')}</h2>{good === n ? <p>{tr('Todas tus jugadas tras la línea están a 0,20 o menos de la mejor.')}</p> : count}{marked}{progress()}<div class="row-actions">{lichess()}</div></>;
    const c = p.card, kept = memo.kept, b = first.best!;
    const none = c.why === 'gone' ? tr('Esta línea ya no está en tu repertorio: no va a ninguna carta.') : c.why === 'color' ? tr('Jugaste con el color contrario: no va a ninguna carta.') : c.why === 'guest' ? tr('Entra con Lichess para guardarlo en tu Atlas.') : null;
    return (
      <>
        <div><span class="eyebrow">{tr('Tu primer error')}</span><h2>{signed(named(first.i), first.sign)}</h2></div>
        <ul class="rv-pair">
          {pair(first, first.sign as Sign, first.u, first.pv, tr('la tuya'), first.ev!)}
          {pair(first, 'ok', b.u, b.pv, tr('la mejor'), b.ev)}
        </ul>
        {!routed && wait(tr('Miro si alguna pieza tenía una ruta clara…'))}
        {(job.plan ?? []).map((r) => <p class="rv-way"><i /><span>{tx('Ruta clara: {0}, contra {1} de sus {2} respuestas naturales.', <Mv>{mine(wayText(r.piece, r.path))}</Mv>, r.c, r.n)}</span></p>)}
        {written(first) && <div><span class="eyebrow">{tr('Comentario del PGN')}</span><p class="vl-note">{written(first)}</p></div>}
        {people?.i === first.i && <>{told(people.masters, tr('Maestros'), 5, first)}{told(people.lichess, 'Lichess, 1800+', 50, first)}</>}
        {job.odds && played(people?.i === first.i ? people.lichess : null) < 50 && <p class="rv-people"><b>{tr('Jugadores de {0}, según Maia', game.botElo)}</b>: {split(first, job.odds[1], job.odds[0])}</p>}
        {marked}
        {count}
        {none && <p class="rv-note">{none}</p>}
        {keep.state === 'saving' && wait(tr('Guardando…'))}
        {keep.state === 'bad' && <p class="save-msg bad">{keep.message} <button type="button" class="btn ghost small" onClick={save}>{tr('Reintentar')}</button></p>}
        {kept && <p class="save-msg good"><Icon name="check" size={16} />{!c.why && !c.won ? tr('En el reverso de su carta: la verás en el Atlas cuando la ganes.') : tr('En el reverso de su carta, en tu Atlas.')}{kept.n > 1 && ` ${tr('Ya van {0} veces.', kept.n)}`}</p>}
        {progress()}
        {kept && !c.why && c.won && main(tr('Ver en el Atlas'), p.onAtlas)}
        <div class="row-actions"><button type="button" class="btn ghost" onClick={() => { set({ page: 'game', at: first.i }); }}>{tr('Ver la partida')}</button>{lichess()}</div>
      </>
    );
  }

  const broken = () => <><h2>{tr('No he podido analizarla')}</h2><p>{tr('Comprueba la conexión y vuelve a intentarlo, o analízala en Lichess.')}</p><div class="row-actions"><button type="button" class="btn primary" onClick={p.onRetry}>{tr('Reintentar')}</button>{lichess()}</div></>;
  const empty = !job.plies.some((x) => x.mine);
  const trace = onCard ? traceLine((p.card as { line: Line }).line) : null;
  const foot = branch ? line(all[branch.from], sansOf(all[branch.from], branch.us.slice(0, branch.at), 12)).split(' ').slice(-4).join(' ')
    : memo.page !== 'game' ? (spot ? tr('Te tocaba a ti.') : '') : memo.at >= 0 ? label(all[memo.at], game.sans[memo.at]) : tr('Inicio');
  /** whether the arrows lead anywhere, back and forward; none where there is nothing to go through */
  const k = spots.findIndex((m) => m.i === memo.cur?.i);
  const steps = branch ? [true, branch.at < branch.us.length] : memo.page === 'game' ? [memo.at >= 0, memo.at < us.length - 1] : memo.page === 'ask' && memo.cur && spots.length > 1 ? [k > 0, k < spots.length - 1] : null;
  return (
    <div class="viewer-backdrop rv-backdrop" role="dialog" aria-label={tr('Analizar con Trayner')}>
      <div class="viewer rv">
        <header class="viewer-head">
          <button type="button" class="icon-btn" aria-label={tr('Cerrar')} onClick={p.onClose}><Icon name="x" size={22} /></button>
          <div class="viewer-title"><span class="eyebrow">{p.eyebrow}</span><h2>{p.title}</h2></div>
          {!empty && !job.failed && <div class="rv-tabs"><Segmented id="rv-pages" value={memo.page} onChange={page} options={[{ value: 'ask', label: tr('Tus ideas') }, { value: 'game', label: tr('La partida') }, { value: 'sum', label: tr('El resumen') }]} /></div>}
        </header>
        <div class="rv-body" ref={body} key={getLang()}>
          <section class={`rv-board ${onCard ? 'is-off' : ''}`} aria-label={tr('Tablero')}>
            <div class="rv-play">
              <div class={`rv-bar ${me === 'w' ? '' : 'flip'}`} aria-hidden="true"><i style={{ height: `${share(bar)}%` }} /></div>
              <div class="board-area">
                <Board theme={p.theme} coords={p.coords} active={!onCard} onReady={(api) => { cg.current = api; setReady(true); }}
                  config={{
                    fen: shown.fen, orientation: cgColor(me), movable: { free: false, color: undefined, showDests: true, events: { after: (o, d) => moveRef.current(o, d) } },
                    animation: { enabled: !calm, duration: 200 }, drawable: { enabled: false, visible: true, brushes: BRUSHES as any },
                  }} />
              </div>
            </div>
            <div class="rv-nav">
              {memo.page === 'game' && !branch && <button type="button" class="nav-btn end" aria-label={tr('Inicio')} disabled={memo.at < 0} onClick={() => go(-1)}>⏮</button>}
              {steps && <button type="button" class="nav-btn" aria-label={tr('Anterior')} disabled={!steps[0]} onClick={() => step(-1)}>◀</button>}
              <p aria-live="polite">{foot}{here && markOf(here) && <SignMark of={markOf(here)!} />}</p>
              {steps && <button type="button" class="nav-btn" aria-label={tr('Siguiente')} disabled={!steps[1]} onClick={() => step(1)}>▶</button>}
              {branch && !branch.brief && <button type="button" class="nav-btn" aria-label={tr('Volver')} title={tr('Volver')} onClick={() => { stop(); setBranch(null); }}>↩</button>}
              {memo.page === 'game' && !branch && <button type="button" class="nav-btn end" aria-label={tr('Final')} disabled={memo.at >= us.length - 1} onClick={() => go(us.length - 1)}>⏭</button>}
            </div>
            {memo.page === 'game' && <Hitos list={hitos} at={spotAt} busy={job.settled < job.total} onGo={leap} />}
          </section>
          {onCard && (
            <section class="rv-card" aria-label={tr('La carta')}>
              <button type="button" class="rv-flip" aria-label={tr('Dar la vuelta')} onClick={() => { stop(); setTurned(!turned); }}>
                <Flip turned={turned}
                  front={<span class="acard earned"><span class="acard-band"><span class="acard-title">{p.title}</span></span><span class="acard-art"><MiniBoard fen={trace?.endFen ?? first!.fen} color={me} /><i class="acard-foil" aria-hidden="true" /></span><span class="acard-text"><span class="acard-sub">{p.eyebrow}</span></span></span>}
                  back={<span class="acard earned"><CardBack title={p.title} f={memo.kept ?? { ...finding(first!, job.plan ?? []), id: '', n: 1, first: '', last: '' }} /></span>} />
              </button>
            </section>
          )}
          <section class={`panel rv-panel ${memo.page === 'game' && !legend && !empty && !job.failed ? 'fit' : ''}`} aria-label={tr('Analizar con Trayner')}>
            {empty ? <><h2>{tr('Nada que repasar')}</h2><p>{tr('La partida acabó sin decisiones tuyas fuera de la línea.')}</p><div class="row-actions">{lichess()}</div></>
              : job.failed ? broken() : memo.page === 'ask' ? ask() : memo.page === 'game' ? gamePage() : sum()}
          </section>
        </div>
      </div>
    </div>
  );
}
