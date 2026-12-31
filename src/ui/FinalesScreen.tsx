/**
 * «Finales»: rook and pawn against rook as maps. What nobody gets wrong is plain from the start, in a quiet colour; fog
 * covers only the squares where people do go wrong. The player places a piece on one, says whether Black holds there and
 * proves it against Trayner. A map never asks for more than two: one to win and one to hold. Then it is lit: its rule
 * in one sentence, real games to try it on, and a place in «Relámpago».
 *
 * As in the Atlas, it is a collection: a lit map is holographic, and a chapter lit whole opens its number in «Desafío»,
 * at the end.
 *
 * Every move is judged by exact tables (shared/rookEnding.ts): a slip is a move that changes the result, never one
 * that a book would not play. Trayner has no levels: he always plays what makes a strong player slip most often
 * (shared/tenacity.ts).
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Api } from 'chessground/api';
import type { Key } from 'chessground/types';
import { Board } from './Board';
import { Icon } from './parts';
import { plural, tr } from '../lib/i18n';
import { sound } from '../lib/sound';
import { prefs } from '../lib/prefs';
import { fmtClock } from '../lib/clock';
import { keepEndings, loadReferee, localEndings, syncEndings, traynerMove, wakeTrayner } from '../lib/endings';
import { api } from '../lib/api';
import { inCheck, posKey, rookFen, rookMoves, sqName, sqOf, type Referee, type RookMove, type RookPos } from '../../shared/rookEnding';
import { ENDING_CASES, ENDING_GROUPS, ENDING_MAPS, caseGoal, casePos, hardness, mapBase, mapById, tablesFor, type EndingCase, type EndingMap } from '../../shared/endingsData';
import {
  TRIAL_CLOCK, TRIAL_HOLD, betterFlash, flashRound, fogOf, groupLit, isKnown, isLit, isPlain, kingSteps, lessonsOf, litLessons, litMask, mergeEndings, trialRound, trialSize,
  type EndingsDoc, type FlashItem, type Proof, type TrialItem,
} from '../../shared/endings';

interface Props {
  userId: string | null;
  boardTheme: string;
  coords: boolean;
  active: boolean;
  onAuthError(e: unknown): boolean;
}

/** moves to hold when defending */
const HOLD = 10;
/** Trayner takes at least this long to answer, and up to as much again (ms) */
const PAUSE = 450;
const later = (ms: number) => new Promise<void>((done) => { setTimeout(done, ms); });
/** the map open when the section was left, to come back to it */
let lastOpen: string | null = null;
/** how the next one is chosen: in order (the route) or at random (into the fog) */
type Way = 'ruta' | 'niebla';
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'];

export function FinalesScreen({ userId, boardTheme, coords, active, onAuthError }: Props) {
  const [doc, setDoc] = useState<EndingsDoc>(() => localEndings(userId));
  const [open, setOpenState] = useState<string | null>(lastOpen);
  const setOpen = (id: string | null) => { lastOpen = id && mapById(id) ? id : null; setOpenState(id); };
  const [way, setWay] = useState<Way>(prefs.endingsWay);
  const docRef = useRef(doc);
  docRef.current = doc;
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const waiting = useRef(false);

  // the account's copy: read once, put together with this device's
  useEffect(() => {
    setDoc(localEndings(userId));
    if (!userId) return;
    let alive = true;
    syncEndings(userId).then((d) => { if (alive) setDoc((cur) => mergeEndings(cur, d)); }).catch((e) => { if (alive) onAuthError(e); });
    return () => { alive = false; };
  }, [userId]);

  const send = (keepalive = false) => {
    clearTimeout(timer.current);
    if (!userId || !waiting.current) return;
    waiting.current = false;
    api.saveEndings(docRef.current, keepalive).catch((e) => { waiting.current = true; if (!keepalive) onAuthError(e); });
  };
  useEffect(() => {
    const hide = () => { if (document.visibilityState === 'hidden') send(true); };
    document.addEventListener('visibilitychange', hide);
    return () => { document.removeEventListener('visibilitychange', hide); send(true); };
  }, [userId]);
  const change = (next: EndingsDoc) => {
    docRef.current = next;
    setDoc(next);
    keepEndings(userId, next);
    waiting.current = true;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => send(), 1200);
  };

  const full = ENDING_MAPS.filter((m) => !isPlain(m) && isKnown(m, doc.maps[m.id])).map((m) => m.id);
  /** The next map, one still to light while there is any. */
  const go = (w: Way, from?: string) => {
    const at = ENDING_MAPS.findIndex((m) => m.id === from), rest = [...ENDING_MAPS.slice(at + 1), ...ENDING_MAPS.slice(0, Math.max(0, at))];
    const dark = rest.filter((m) => !isLit(m, doc.maps[m.id])), pool = dark.length ? dark : rest.filter((m) => !isPlain(m));
    prefs.saveEndingsWay(w);
    setWay(w);
    setOpen(pool[w === 'ruta' ? 0 : Math.floor(Math.random() * pool.length)].id);
  };
  const trial = open?.startsWith('trial:') ? open.slice(6) : null, trialOpen = !!trial && (trial === 'all' ? ENDING_GROUPS.every((g) => groupLit(g.id, doc)) : groupLit(trial, doc));
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => { top.current?.closest('.screen')?.scrollTo(0, 0); }, [open]);

  const map = open ? mapById(open) : undefined;
  return (
    <div ref={top} class={`page-inner fn-page ${open ? 'fn-open' : ''}`}>
      {open === 'flash' && full.length > 0 ? (
        <FlashView ids={full} best={doc.flash} theme={boardTheme} coords={coords} active={active} onBack={() => setOpen(null)}
          onRound={(r) => change({ ...docRef.current, flash: betterFlash(docRef.current.flash, r) })} />
      ) : trial && trialOpen ? (
        <TrialView key={trial} id={trial} best={doc.trial?.[trial]} theme={boardTheme} coords={coords} active={active} onBack={() => setOpen(null)}
          onRound={(n) => change({ ...docRef.current, trial: { ...docRef.current.trial, [trial]: Math.max(n, docRef.current.trial?.[trial] ?? 0) } })} />
      ) : map ? (
        <MapView key={map.id} map={map} doc={doc} theme={boardTheme} coords={coords} active={active} way={way} onBack={() => setOpen(null)} onNext={() => go(way, map.id)}
          onDoc={(f) => change(f(docRef.current))} />
      ) : (
        <Overview doc={doc} full={full} onOpen={setOpen} onGo={go} />
      )}
    </div>
  );
}

/* ---------- every map ---------- */
/** The map in small: fog over what is still to prove, in colour what is proved, and the plain squares in their quiet grey. */
function Mini({ map, lit }: { map: EndingMap; lit: boolean[] }) {
  const { fog, wins } = lessonsOf(map);
  const path = (want: (q: number) => boolean) => {
    let d = '';
    for (let q = 0; q < 64; q++) if (map.sq[q] !== '.' && want(q)) d += `M${q & 7} ${7 - (q >> 3)}h1v1h-1z`;
    return d;
  };
  const on = (q: number) => lit[wins.indexOf(map.sq[q] === 'w')];
  return (
    <svg class="fn-mini" viewBox="0 0 8 8" aria-hidden="true" shape-rendering="crispEdges">
      <rect width="8" height="8" class="fn-m-out" />
      <path class="fn-m-easy" d={path((q) => !fog.has(q))} />
      <path class="fn-m-fog" d={path((q) => fog.has(q) && !on(q))} />
      <path class="fn-m-hold" d={path((q) => fog.has(q) && on(q) && map.sq[q] === 'h')} />
      <path class="fn-m-win" d={path((q) => fog.has(q) && on(q) && map.sq[q] === 'w')} />
    </svg>
  );
}
/** What the map asks for, to win (1) and to hold (½): grey until it is done on the board. */
function Marks({ map, lit }: { map: EndingMap; lit: boolean[] }) {
  const { wins } = lessonsOf(map);
  return (
    <span class="fn-zones" role="img" aria-label={wins.map((w, i) => `${w ? tr('Ganar') : tr('Defender')}: ${lit[i] ? tr('hecho') : tr('pendiente')}`).join(', ')}>
      {wins.map((w, i) => <i class={lit[i] ? (w ? 'w' : 'h') : ''}>{w ? '1' : '½'}</i>)}
    </span>
  );
}
const Rooks = ({ n }: { n: number }) => <span class="fn-rooks" role="img" aria-label={tr('{0} de {1}', n, 3)}>{[1, 2, 3].map((k) => <span class={k <= n ? 'on' : ''}><Icon name="rook" size={15} /></span>)}</span>;
function Hard({ map }: { map: EndingMap }) {
  const n = hardness(map);
  return <span class="fn-hard" title={tr('Dificultad: {0} de 3', n)}><span>{tr('Dificultad')}</span><Rooks n={n} /></span>;
}

function Overview({ doc, full, onOpen, onGo }: { doc: EndingsDoc; full: string[]; onOpen(id: string): void; onGo(w: Way): void }) {
  const asks = ENDING_MAPS.filter((m) => !isPlain(m)), lit = asks.filter((m) => isLit(m, doc.maps[m.id])).length, begun = Object.keys(doc.maps).length > 0;
  const open = ENDING_GROUPS.map((g) => groupLit(g.id, doc)), all = open.every(Boolean);
  return (
    <>
      <header class="page-head">
        <div>
          <span class="eyebrow">{tr('Torre y peón contra torre')}</span>
          <h1>{tr('Finales')}</h1>
          <p class="lede">{tr('Cada final es un mapa, y la niebla cubre solo las casillas decisivas, las que de verdad se fallan. Gana una, defiende otra y el final se ilumina.')}</p>
        </div>
        <div class="fn-ways">
          <button type="button" class="btn primary" onClick={() => onGo('ruta')}><span>{tr('Seguir la ruta')}</span><small>{tr('En orden')}</small></button>
          <button type="button" class="btn fn-mist" onClick={() => onGo('niebla')}><span>{tr('A la niebla')}</span><small>{tr('Al azar')}</small></button>
          {full.length > 0 && <button type="button" class="btn ghost" onClick={() => onOpen('flash')}><span>{tr('Relámpago')}</span><small>{tr('Contrarreloj')}</small></button>}
        </div>
      </header>
      {begun && <p class="summary">{tr('{0} de {1} finales iluminados.', lit, asks.length)}</p>}
      <p class="fn-hard-key"><span><strong>{tr('Dificultad')}.</strong> {tr('De cada 10 intentos de un jugador de 2200, fallan:')}</span><span class="fn-scale">{[6, 8, 9].map((n, i) => <span><Rooks n={i + 1} /><b>{n}</b></span>)}</span></p>
      {ENDING_GROUPS.map((g, i) => (
        <section class={`panel fn-group ${g.high ? 'high' : ''}`} key={g.id} data-group={g.id}>
          <div class="fn-group-head">
            <h2 class="section-title"><span class={`fn-roman ${open[i] ? 'on' : ''}`}>{ROMAN[i]}</span> {tr(g.name)}</h2>
            {g.high && <p class="fn-high">{tr('Alto nivel: el rey blanco ya está en la sexta, junto a su peón.')}</p>}
            <p class="help">{tr('Entre jugadores de 2400 o más, alguien falla aquí en {0} de cada 100 partidas.', g.fail)}</p>
          </div>
          <div class="fn-maps">
            {ENDING_MAPS.filter((m) => m.group === g.id).map((m) => {
              const mp = doc.maps[m.id], lessons = litLessons(m, mp), on = lessons.filter(Boolean).length, plain = isPlain(m), holo = !plain && isLit(m, mp);
              const cs = ENDING_CASES.filter((c) => c.map === m.id), done = cs.filter((c) => doc.cases[c.id]).length;
              return (
                <button type="button" class={`fn-tile ${plain ? 'plain' : holo ? 'lit' : on ? '' : 'dark'}`} key={m.id} data-map={m.id} onClick={() => onOpen(m.id)}>
                  <Mini map={m} lit={lessons} />
                  <span class="fn-tile-text">
                    <strong>{tr(m.name)}</strong>
                    <span>{plain ? tr('Sin niebla: casi nadie lo falla') : holo ? (done < cs.length ? tr('Iluminado · {0} de {1} partidas reales', done, cs.length) : tr('Iluminado, con sus partidas reales')) : on ? (lessons[0] ? tr('Falta defender una') : tr('Falta ganar una')) : tr('Bajo la niebla')}</span>
                    {!plain && <span class="fn-tile-row"><Marks map={m} lit={lessons} /><Hard map={m} /></span>}
                  </span>
                  {holo && <span class="fn-foil" aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        </section>
      ))}
      <section class={`panel fn-trial ${open.some(Boolean) ? '' : 'dark'}`}>
        <div class="fn-group-head">
          <h2 class="section-title">{tr('Desafío')}</h2>
          <p class="help">{tr('Posiciones directas y con reloj, sin avisos ni vuelta atrás, como en el final de una partida. Ilumina un capítulo entero y se abre su número.')}</p>
        </div>
        <div class="fn-numerals">
          {ENDING_GROUPS.map((g, i) => {
            const best = doc.trial?.[g.id], size = trialSize(g.id);
            return (
              <button type="button" class={`fn-numeral ${open[i] ? 'open' : ''} ${best === size ? 'won' : ''}`} key={g.id} data-trial={g.id} disabled={!open[i]} onClick={() => onOpen(`trial:${g.id}`)}
                aria-label={`${tr('Desafío')} ${ROMAN[i]}, ${tr(g.name)}. ${open[i] ? tr('{0} de {1}', best ?? 0, size) : tr('Bloqueado')}`}>
                <b>{ROMAN[i]}</b>
                <span>{open[i] ? `${best ?? 0}/${size}` : <Icon name="lock" size={16} />}</span>
                {best === size && <span class="fn-foil" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
        <button type="button" class={`btn ${all ? 'primary' : ''} fn-final`} data-trial="all" disabled={!all} onClick={() => onOpen('trial:all')}>
          {!all && <Icon name="lock" size={17} />}{tr('Desafío final')}{all && doc.trial?.all !== undefined ? ` · ${doc.trial.all}/${trialSize('all')}` : ''}
        </button>
        <p class="help small">{all ? tr('Una posición de cada capítulo, mezcladas.') : tr('El Desafío final se abre con toda la colección iluminada: {0} de {1} finales.', lit, asks.length)}</p>
      </section>
      <p class="help small fn-source">{tr('Orden y porcentajes: finales de torre y peón contra torre entre jugadores de 2400 o más, de bases públicas (1971–2026), comprobados con tablas exactas. La dificultad y la niebla salen de miles de intentos contra Trayner de un jugador de 2200, simulado con Maia.')}</p>
    </>
  );
}

/* ---------- a game against Trayner ---------- */
interface Snap { P: RookPos; hist: string[]; ply: number; n: number; last: [number, number] | null; seen: Record<string, number> }
interface Game extends Snap {
  /** the square of the map, or a real game */
  q: number | null; c: EndingCase | null;
  side: 0 | 1;
  goal: 6 | 7 | 8;
  slips: number;
  /** what the player said (null: did not have to say) */
  said: boolean | null;
  wait: boolean;
  queen: boolean;
  /** Desafío: the first slip, kept until the end */
  hid: (Snap & { bad: RookMove; good: RookMove[] }) | null;
  bad: RookMove | null; good: RookMove[]; late: boolean;
  /** half-moves without a capture or a pawn move */
  calm: number;
  /** before the player's last move */
  back?: Snap;
  /** the win was let go by going round in circles */
  round?: boolean;
}
type Mode =
  | { k: 'map'; out?: boolean }
  | { k: 'bet'; q: number }
  | { k: 'play'; g: Game }
  | { k: 'slip'; g: Game }
  /** `fresh`: squares just out of the fog; `lit`: a lesson lit for the first time; `holo`: with it, the whole map */
  | { k: 'end'; g: Game; why: string; fresh: Set<number>; lit: boolean; holo: boolean };

const cgSide = (t: 0 | 1) => (t ? 'black' : 'white') as 'black' | 'white';
const key = (q: number) => sqName(q) as Key;

/** The game after a move (no judging here). */
function push(ref: Referee, g: Game, m: RookMove): Game {
  const no = Math.floor(g.ply / 2) + 1, k = posKey(m.N);
  if (m.x) sound.capture(); else if (!m.pr && inCheck(m.N)) sound.check(); else sound.move();
  return {
    ...g, hist: [...g.hist, (g.ply % 2 ? (g.hist.length ? '' : `${no}…`) : `${no}.`) + ref.san(g.P, m)], ply: g.ply + 1,
    last: [m.from, m.to], P: m.N, seen: { ...g.seen, [k]: (g.seen[k] ?? 0) + 1 }, queen: m.pr, wait: false,
    calm: m.pc === 'p' || m.x ? 0 : g.calm + 1,
  };
}
/** A slip that was kept (Desafío): the game back at the move before it. */
function atSlip(g: Game): Game {
  const h = g.hid!;
  return { ...g, P: h.P, hist: h.hist, ply: h.ply, n: h.n, last: h.last, seen: h.seen, bad: h.bad, good: h.good, hid: null, queen: false, wait: false, late: true, slips: g.slips + 1 };
}
const snap = (g: Game): Snap => ({ P: g.P, hist: g.hist, ply: g.ply, n: g.n, last: g.last, seen: g.seen });
/** The same position for the third time: a draw. */
const thrice = (g: Game) => (g.seen[posKey(g.P)] ?? 0) >= 3;
/** Why a game ends before its end: nobody gets the rest wrong. */
const simple = (g: Game) => (g.side === 0 ? tr('Lo que queda se gana solo.') : tr('Ya no hay peligro: tablas.'));
/** The moves that kept the result where `m` did not, those of the same piece first. */
const keepers = (ref: Referee, g: Game, m: RookMove) => {
  const want = g.side === 0;
  return rookMoves(g.P).filter((x) => ref.after(x) === want).sort((x, y) => (x.pc === m.pc ? 0 : 1) - (y.pc === m.pc ? 0 : 1));
};
/** A game on the board. `mine`: the player may move; `slip`: with the move that let it go and the good ones. */
function drawGame(a: Api, g: Game, mine: boolean, slip: boolean) {
  const dests = new Map<Key, Key[]>();
  if (mine) for (const m of rookMoves(g.P)) dests.set(key(m.from), [...(dests.get(key(m.from)) ?? []), key(m.to)]);
  a.set({
    fen: rookFen(g.P, g.queen), turnColor: cgSide(g.P.t), check: !g.queen && g.P.K >= 0 && inCheck(g.P) ? cgSide(g.P.t) : false,
    lastMove: g.last ? [key(g.last[0]), key(g.last[1])] : undefined,
    movable: { color: mine ? cgSide(g.side) : undefined, dests }, highlight: { custom: new Map() },
  });
  a.setAutoShapes(slip && g.bad ? [
    { orig: key(g.bad.from), dest: key(g.bad.to), brush: 'red' },
    ...g.good.slice(0, 4).map((m) => ({ orig: key(m.from), dest: key(m.to), brush: 'green' })),
  ] : []);
}
/** What went wrong, in words: the move that let it go and the ones that kept it. */
function SlipText({ g, referee }: { g: Game; referee: Referee }) {
  const w = g.side === 0, good = g.good.slice(0, 4).map((m) => referee.san(g.P, m)).join(', '), more = g.good.length - 4;
  if (g.round) return <p>{tr('La misma posición tres veces: son tablas. Para ganar hay que progresar.')}</p>;
  return (
    <>
      <p>{g.late ? tr('Fue en tu jugada {0}.', g.n + 1) + ' ' : ''}{w ? tr('{0} suelta la victoria.', referee.san(g.P, g.bad!)) : tr('{0} pierde.', referee.san(g.P, g.bad!))}</p>
      <p>{w ? tr('Ganaba: {0}', good) : tr('Aguantaba: {0}', good)}{more > 0 ? ' ' + tr('y {0} más', more) : ''}</p>
    </>
  );
}

function MapView({ map, doc, theme, coords, active, way, onBack, onNext, onDoc }: {
  map: EndingMap; doc: EndingsDoc; theme: string; coords: boolean; active: boolean; way: Way;
  onBack(): void; onNext(): void; onDoc(f: (d: EndingsDoc) => EndingsDoc): void;
}) {
  const [mode, setMode] = useState<Mode>({ k: 'map' });
  const [ref, setRef] = useState<Referee | null>(null);
  const [failed, setFailed] = useState(false);
  const cg = useRef<Api | null>(null);
  const [ready, setReady] = useState(false);
  /** goes up when a game is left: what Trayner was thinking then no longer matters */
  const turnNo = useRef(0);
  useEffect(() => () => { turnNo.current++; }, []);

  const cases = useMemo(() => ENDING_CASES.filter((c) => c.map === map.id), [map.id]);
  const load = () => {
    setFailed(false);
    const pawns = new Set([map.set.p!, ...cases.map((c) => c.set.p)].flatMap(tablesFor));
    loadReferee([...pawns]).then((r) => { wakeTrayner(); setRef(r); }).catch(() => setFailed(true));
  };
  useEffect(load, [map.id]);

  const base = useMemo(() => mapBase(map), [map.id]);
  const mp = doc.maps[map.id], proofs = mp?.p ?? {};
  const fog = useMemo(() => fogOf(map, mp), [map.id, mp]);
  const wins = (q: number) => map.sq[q] === 'w';
  const lessons = litLessons(map, mp), plain = isPlain(map), holo = !plain && lessons.every(Boolean), hard = lessonsOf(map).fog;
  /** what is left under the fog, when all of it has the same result: no longer a question */
  const rest = [...fog], same = rest.length > 0 && rest.every((q) => wins(q) === wins(rest[0]));
  /** straight into one of them, without choosing it */
  const any = () => start({ q: rest[Math.floor(Math.random() * rest.length)], said: null });

  /* ---------- the board ---------- */
  const onSquare = (q: number) => {
    if (mode.k === 'play' || mode.k === 'slip' || (mode.k === 'end' && mode.g.c)) return;
    if (map.sq[q] !== '.') setMode({ k: 'bet', q });
    else if (!Object.values(map.set).includes(sqName(q))) setMode({ k: 'map', out: true });
  };
  const onMove = (from: Key, to: Key) => {
    if (mode.k !== 'play' || mode.g.wait) return;
    const m = rookMoves(mode.g.P).find((x) => x.from === sqOf(from) && x.to === sqOf(to));
    if (m) mine(mode.g, m); else setMode({ ...mode });
  };
  // chessground keeps the first handlers it gets: they read the latest from here
  const hand = useRef({ onSquare, onMove });
  hand.current = { onSquare, onMove };

  useEffect(() => {
    const a = cg.current;
    if (!a) return;
    const g = mode.k === 'play' || mode.k === 'slip' || (mode.k === 'end' && mode.g.c) ? mode.g : null;
    if (g) { drawGame(a, g, mode.k === 'play' && !g.wait && g.P.t === g.side, mode.k === 'slip'); return; }
    const q = mode.k === 'bet' ? mode.q : mode.k === 'end' ? mode.g.q! : -1;
    const custom = new Map<Key, string>();
    const stands = new Set(Object.values(map.set));
    for (let s = 0; s < 64; s++) {
      if (map.sq[s] === '.') { if (!stands.has(sqName(s))) custom.set(key(s), 'fn-out'); continue; }
      if (fog.has(s)) { custom.set(key(s), 'fn-fog'); continue; }
      const z = proofs[s];
      custom.set(key(s), [wins(s) ? 'fn-win' : 'fn-hold', s === q ? 'fn-bare' : '', !hard.has(s) ? 'fn-easy' : '', z === 1 ? 'fn-ok' : z === 2 ? 'fn-weak' : '',
        mode.k === 'end' && mode.fresh.has(s) ? `fn-new fn-d${Math.min(3, kingSteps(s, q))}` : ''].filter(Boolean).join(' '));
    }
    a.set({ fen: rookFen({ ...base, [map.put]: q }), turnColor: cgSide(map.turn), check: false, lastMove: undefined, movable: { color: undefined, dests: new Map() }, highlight: { custom } });
    a.setAutoShapes([]);
  }, [mode, fog, holo, ready]);

  /* ---------- playing ---------- */
  function start(from: { q: number; said: boolean | null } | { c: EndingCase }) {
    turnNo.current++;
    if (!ref) return;
    const c = 'c' in from ? from.c : null, P = c ? casePos(c) : { ...base, [map.put]: (from as { q: number }).q };
    const g: Game = {
      P, hist: [], ply: P.t, n: 0, last: null, seen: { [posKey(P)]: 1 }, q: c ? null : (from as { q: number }).q, c,
      side: ref.wins(P) ? 0 : 1, goal: c ? caseGoal(c) : map.goal, slips: 0, said: c ? null : (from as { said: boolean | null }).said,
      wait: false, queen: false, hid: null, bad: null, good: [], late: false, calm: 0,
    };
    if (P.t !== g.side) trayner(g); else setMode({ k: 'play', g });
  }
  async function trayner(g0: Game) {
    const g = { ...g0, wait: true }, turn = ++turnNo.current;
    setMode({ k: 'play', g });
    const [{ m, easy }] = await Promise.all([traynerMove(g.P, g.seen), later(PAUSE * (1 + Math.random()))]);
    if (turn !== turnNo.current) return;
    if (!m) return finish(g, tr('Ahogado: tablas.'));
    const n = push(ref!, g, m), P = n.P, a = m.pr ? [] : rookMoves(P);
    if (thrice(n)) return circles(n);
    if (n.side === 1) {
      if (!a.length) return finish(n, tr('Ahogado: tablas.'));
      if ((P.p < 0 || P.R < 0) && !ref!.wins(P)) return finish(n, tr('No queda con qué ganar: tablas.'));
    }
    if (easy && n.n > 0) return finish(n, simple(n));
    setMode({ k: 'play', g: n });
  }
  /** The same position three times: what Black was after, and for White no way to win. Back to his last move, and the
   *  count starts again: otherwise every move from there could be a repetition. */
  function circles(g: Game) {
    if (g.side === 1) return finish(g, tr('Triple repetición: tablas.'));
    sound.wrong();
    setMode({ k: 'slip', g: { ...g, ...g.back!, seen: { [posKey(g.back!.P)]: 1 }, round: true, queen: false, wait: false, bad: null, good: [], slips: g.slips + 1 } });
  }
  function mine(g: Game, m: RookMove) {
    if (ref!.after(m) !== (g.side === 0)) { sound.wrong(); setMode({ k: 'slip', g: { ...g, bad: m, good: keepers(ref!, g, m), slips: g.slips + 1 } }); return; }
    const n = { ...push(ref!, g, m), n: g.n + 1, back: snap(g) }, P = n.P;
    if (n.side === 1) {
      if (P.p < 0) return finish(n, tr('Cayó el peón: tablas.'));
      if (P.R < 0) return finish(n, tr('Cayó la torre: tablas.'));
      if (n.n >= HOLD) return finish(n, tr('Trayner no pasa: tablas.'));
    } else {
      if (m.pr) return finish(n, tr('El peón corona.'));
      if (P.r < 0) return finish(n, tr('Cae la torre negra.'));
      if (!rookMoves(P).length) return finish(n, tr('Mate.'));
      if (n.goal < 8 && (P.p >> 3) + 1 >= n.goal) return finish(n, n.goal === 6 ? tr('Peón en la sexta, y sigue ganado.') : tr('Peón en la séptima, y sigue ganado.'));
    }
    if (thrice(n)) return circles(n);
    trayner(n);
  }
  function finish(g: Game, why: string) {
    const z: Proof = g.slips ? 2 : 1;
    turnNo.current++;
    sound.end();
    if (g.c) {
      const id = g.c.id;
      onDoc((d) => ({ ...d, cases: { ...d.cases, [id]: Math.min(d.cases[id] ?? 3, z) as Proof } }));
      setMode({ k: 'end', g, why, fresh: new Set(), lit: false, holo: false });
      return;
    }
    const q = g.q!, next = { ...mp, p: { ...proofs, [q]: Math.min(proofs[q] ?? 3, z) as Proof }, n: mp?.n ?? 0 }, was = litMask(map, mp), r = was | litMask(map, next);
    const now = { ...next, ...(r ? { r } : {}) }, left = fogOf(map, now);
    onDoc((d) => ({ ...d, maps: { ...d.maps, [map.id]: now } }));
    setMode({ k: 'end', g, why, fresh: new Set([...fog].filter((s) => !left.has(s))), lit: r !== was, holo: !holo && isLit(map, now) });
  }
  const quit = () => { turnNo.current++; setMode({ k: 'map' }); };
  const fogAgain = () => { const r = litMask(map, mp); onDoc((d) => ({ ...d, maps: { ...d.maps, [map.id]: { ...mp, p: {}, n: (mp?.n ?? 0) + 1, ...(r ? { r } : {}) } } })); setMode({ k: 'map' }); };

  /* ---------- the panel ---------- */
  const NAMES = { k: tr('el rey negro'), r: tr('la torre negra'), K: tr('el rey blanco') };
  const turn = (t: 0 | 1) => (t ? tr('Juegan negras.') : tr('Juegan blancas.'));
  const legend = <div class="fn-key"><span><i class="h">½</i>{tr('tablas')}</span><span><i class="w">1</i>{tr('gana el blanco')}</span>{fog.size > 0 && <span><i class="g" />{tr('decisivas')}</span>}<span><i class="e" />{tr('las demás')}</span></div>;
  const next = <button type="button" class="btn ghost" data-next onClick={onNext}>{way === 'ruta' ? tr('Siguiente final') : tr('Otro al azar')}</button>;
  const academy = (
    <details class="fn-academy">
      <summary>{tr('Academia')}</summary>
      <p><strong>{tr('Con negras.')}</strong> {tr(map.black)}</p>
      <p><strong>{tr('Con blancas.')}</strong> {tr(map.white)}</p>
    </details>
  );
  const real = isKnown(map, mp) && (
    <div class="fn-cases">
      <h3>{tr('Partidas reales')}</h3>
      <p class="help small">{tr('Aquí falló uno de los dos. Te toca su lugar.')}</p>
      {cases.map((c) => (
        <button type="button" class={`fn-case ${doc.cases[c.id] ? 'done' : ''}`} key={c.id} data-case={c.id} disabled={!ref} onClick={() => start({ c })}>
          <span><strong>{c.w} – {c.b}</strong><span>{c.ev}, {c.year}</span></span>
          {doc.cases[c.id] ? <Icon name="check" size={18} /> : <Icon name="chevron" size={18} />}
        </button>
      ))}
    </div>
  );
  const nextCase = mode.k === 'end' && mode.g.c ? cases.find((c) => !doc.cases[c.id]) : undefined;
  const wait = !ref && !failed ? <p class="fn-loading"><span class="spinner small" />{tr('Cargando el árbitro…')}</p> : null;
  const broke = failed ? <div class="notice bad">{tr('No se pudo cargar este final.')} <button type="button" class="btn ghost small" onClick={load}>{tr('Reintentar')}</button></div> : null;

  let body;
  if (mode.k === 'map') body = fog.size === 0 ? (
    <>
      <h2>{plain ? tr('Sin niebla') : tr('Final iluminado')}</h2>
      {plain && <p class="help">{tr('Casi nadie falla aquí: se enseña entero y no cuenta para la colección.')}</p>}
      <p class="fn-rule">{tr(map.rule)}</p>
      {legend}
      {real}
      <button type="button" class="btn primary" data-next onClick={onNext}>{way === 'ruta' ? tr('Siguiente final') : tr('Otro al azar')}</button>
      {academy}
      {!plain && <button type="button" class="btn ghost" onClick={fogAgain}>{tr('Volver a cubrirlo de niebla')}</button>}
    </>
  ) : (
    <>
      <h2>{tr('¿Dónde pones {0}?', NAMES[map.put])}</h2>
      {mode.out && <p class="notice">{tr('Esa casilla queda fuera del mapa: o no es legal, o se pierde una pieza en el acto.')}</p>}
      <p>{!same ? tr('Toca una casilla de la niebla, di si el negro se salva y demuéstralo. Con una ganada y otra defendida, el final se ilumina.')
        : wins(rest[0]) ? tr('Toca una casilla de la niebla y gánala: con eso se ilumina el final.') : tr('Toca una casilla de la niebla y defiéndela: con eso se ilumina el final.')} {turn(map.turn)}</p>
      {broke ?? wait}
      {same && <button type="button" class="btn primary" data-any disabled={!ref} onClick={any}>{wins(rest[0]) ? tr('Gana una') : tr('Defiende una')}</button>}
      {legend}
      {next}
      {academy}
      {real}
    </>
  );
  else if (mode.k === 'bet') {
    const q = mode.q, seen = same || !fog.has(q);
    body = (
      <>
        <h2>{map.put === 'r' ? tr('Torre en {0}', sqName(q)) : tr('Rey en {0}', sqName(q))}</h2>
        {seen ? <p>{wins(q) ? tr('Aquí gana el blanco. Juégalo con blancas.') : tr('Aquí son tablas. Defiéndelo con negras.')}</p> : <p>{turn(map.turn)} {tr('¿Aguanta el negro?')}</p>}
        {broke ?? wait}
        {seen
          ? <button type="button" class="btn primary" disabled={!ref} onClick={() => start({ q, said: null })}>{tr('Jugar')}</button>
          : (
            <div class="fn-two">
              <button type="button" class="btn fn-b-hold" disabled={!ref} onClick={() => start({ q, said: false })}>½ {tr('Aguanta')}</button>
              <button type="button" class="btn fn-b-win" disabled={!ref} onClick={() => start({ q, said: true })}>1 {tr('Cae')}</button>
            </div>
          )}
        <p class="help">{plain || hard.has(q) ? tr('Puedes tocar otra casilla antes de decidir.') : tr('No es de las decisivas: no ilumina nada, pero puedes jugarla.')}</p>
      </>
    );
  } else if (mode.k === 'play') {
    const g = mode.g, w = g.side === 0;
    body = (
      <>
        <h2>{w ? tr('Juegas con blancas') : tr('Juegas con negras')}</h2>
        {g.c && <p><strong>{g.c.w} – {g.c.b}</strong>, {g.c.ev}, {g.c.year}. {w ? tr('Aquí se escapó la victoria.') : tr('Aquí se escaparon las tablas.')}</p>}
        {g.said !== null && <p>{g.said === w ? tr('Bien visto.') : tr('Al revés.')} {w ? tr('Aquí gana el blanco: demuéstralo.') : tr('Aquí son tablas: demuéstralo.')}</p>}
        <p><strong>{!w ? tr('Aguanta {0} jugadas.', HOLD) : g.goal === 8 ? tr('Corona el peón o da mate.') : g.goal === 6 ? tr('Lleva el peón a la sexta sin soltar la victoria.') : tr('Lleva el peón a la séptima sin soltar la victoria.')}</strong></p>
        {!w && <div class="fn-bar" role="img" aria-label={tr('{0} de {1} jugadas', g.n, HOLD)}>{[...Array(HOLD)].map((_, i) => <i class={i < g.n ? 'on' : ''} />)}</div>}
        <p class="fn-moves" aria-live="polite">{g.hist.slice(-6).join(' ') || (g.wait ? tr('Mueve Trayner…') : tr('Te toca.'))}</p>
        <button type="button" class="btn ghost" onClick={quit}>{tr('Dejarlo')}</button>
      </>
    );
  } else if (mode.k === 'slip') {
    const g = mode.g;
    body = (
      <>
        <h2>{g.round ? tr('Triple repetición') : tr('Aquí se escapó')}</h2>
        <SlipText g={g} referee={ref!} />
        <button type="button" class="btn primary" onClick={() => setMode({ k: 'play', g: { ...g, bad: null, good: [], round: false } })}>{tr('Volver a esa jugada')}</button>
        <button type="button" class="btn ghost" onClick={quit}>{g.c ? tr('Volver al mapa') : tr('Elegir otra casilla')}</button>
      </>
    );
  } else {
    const g = mode.g, slips = g.slips ? tr('Con {0}: repítela limpia para fijarla.', plural(g.slips, 'fallo', 'fallos')) : tr('Sin un fallo.');
    if (g.c) {
      const P = casePos(g.c), m = rookMoves(P).find((x) => sqName(x.from) + sqName(x.to) === g.c!.played)!;
      body = (
        <>
          <h2>{g.side === 0 ? tr('Victoria salvada') : tr('Tablas salvadas')}</h2>
          <p>{mode.why} {slips}</p>
          <p>{g.side === 0 ? tr('En la partida, {0} jugó {1} y se escapó la victoria.', g.c.by === 'w' ? g.c.w : g.c.b, ref!.san(P, m)) : tr('En la partida, {0} jugó {1} y se escaparon las tablas.', g.c.by === 'w' ? g.c.w : g.c.b, ref!.san(P, m))}</p>
          {g.c.turned && <p class="help small">{tr('El tablero está girado respecto a la partida: aquí el peón siempre es blanco y va por la mitad izquierda.')}</p>}
          {nextCase ? <button type="button" class="btn primary" onClick={() => start({ c: nextCase })}>{tr('Siguiente partida real')}</button> : null}
          <button type="button" class={`btn ${nextCase ? 'ghost' : 'primary'}`} onClick={quit}>{tr('Volver al mapa')}</button>
          {g.slips > 0 && <button type="button" class="btn ghost" onClick={() => start({ c: g.c! })}>{tr('Repetir')}</button>}
        </>
      );
    } else body = (
      <>
        <h2>{tr('{0}, demostrada', sqName(g.q!))}</h2>
        <p>{mode.why} {slips}</p>
        {mode.holo && <p class="fn-ask">{tr('Final iluminado.')}</p>}
        {mode.holo ? <p class="fn-rule">{tr(map.rule)}</p> : mode.fresh.size > 0 && <p>{tr(g.side === 0 ? map.white : map.black)}</p>}
        {fog.size > 0
          ? <button type="button" class="btn primary" data-any onClick={any}>{!same ? tr('Otra casilla') : wins(rest[0]) ? tr('Ahora, gana una') : tr('Ahora, defiende una')}</button>
          : <button type="button" class="btn primary" data-next onClick={onNext}>{way === 'ruta' ? tr('Siguiente final') : tr('Otro al azar')}</button>}
        <div class="fn-two">
          <button type="button" class="btn ghost" onClick={quit}>{tr('Ver el mapa')}</button>
          {fog.size > 0 ? next : <button type="button" class="btn ghost" onClick={() => start({ q: g.q!, said: null })}>{tr('Repetir')}</button>}
        </div>
        {g.slips > 0 && fog.size > 0 && <button type="button" class="btn ghost" onClick={() => start({ q: g.q!, said: null })}>{tr('Repetir')}</button>}
        {legend}
      </>
    );
  }

  return (
    <>
      <header class="fn-top">
        <button type="button" class="icon-btn" aria-label={tr('Todos los mapas')} title={tr('Todos los mapas')} onClick={onBack}><Icon name="back" size={22} /></button>
        <div class="fn-title"><h1>{tr(map.name)}</h1>{!plain && <Hard map={map} />}</div>
      </header>
      <div class="fn-play">
        <div class={`board-area fn-board ${holo && (mode.k === 'map' || (mode.k === 'end' && mode.holo)) ? 'holo' : ''}`}>
          <Board theme={theme} coords={coords} active={active}
            config={{
              fen: rookFen(base), orientation: 'white', movable: { free: false, color: undefined, showDests: true, events: { after: (o, d) => hand.current.onMove(o, d) } },
              events: { select: (k) => hand.current.onSquare(sqOf(k)) }, highlight: { lastMove: true, check: true }, drawable: { enabled: false, visible: true },
            }}
            onReady={(a) => { cg.current = a; setReady(true); }} />
        </div>
        <section class="panel fn-panel" data-turn={mode.k === 'play' ? (mode.g.wait ? 'trayner' : 'you') : undefined}>{mode.k !== 'bet' && (broke ?? null)}{body}</section>
      </div>
    </>
  );
}

/* ---------- Relámpago ---------- */
/** Eight positions from the maps already cleared, with nothing on the board to help: does Black hold? */
function FlashView({ ids, best, theme, coords, active, onBack, onRound }: {
  ids: string[]; best?: [number, number]; theme: string; coords: boolean; active: boolean; onBack(): void; onRound(r: [number, number]): void;
}) {
  const [items, setItems] = useState<FlashItem[]>(() => flashRound(ids));
  const [i, setI] = useState(0);
  const [said, setSaid] = useState<boolean | null>(null);
  const [right, setRight] = useState(0);
  const [end, setEnd] = useState<{ secs: number; record: boolean } | null>(null);
  const t0 = useRef(performance.now());
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const cg = useRef<Api | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => () => clearTimeout(timer.current), []);

  const it = items[i], map = mapById(it.map)!;
  useEffect(() => {
    cg.current?.set({
      fen: rookFen({ ...mapBase(map), [map.put]: it.q }), turnColor: cgSide(map.turn), movable: { color: undefined, dests: new Map() },
      highlight: { custom: said === null ? new Map() : new Map([[key(it.q), it.wins ? 'fn-win fn-bare' : 'fn-hold fn-bare']]) },
    });
  }, [i, items, said, ready]);

  function next(ok: number) {
    if (i + 1 < items.length) { setSaid(null); setI(i + 1); return; }
    const secs = Math.max(1, Math.round((performance.now() - t0.current) / 1000)), r: [number, number] = [ok, secs];
    setEnd({ secs, record: betterFlash(best, r) === r });
    sound.end();
    onRound(r);
  }
  function answer(v: boolean) {
    if (said !== null) return;
    setSaid(v);
    if (v === it.wins) { sound.move(); const ok = right + 1; setRight(ok); timer.current = setTimeout(() => next(ok), 700); } else sound.wrong();
  }
  function again() { setItems(flashRound(ids)); setI(0); setSaid(null); setRight(0); setEnd(null); t0.current = performance.now(); }

  return (
    <>
      <header class="fn-top">
        <button type="button" class="icon-btn" aria-label={tr('Todos los mapas')} title={tr('Todos los mapas')} onClick={onBack}><Icon name="back" size={22} /></button>
        <h1>{tr('Relámpago')}</h1>
      </header>
      <div class="fn-play">
        <div class="board-area fn-board">
          <Board theme={theme} coords={coords} active={active} config={{ fen: '8/8/8/8/8/8/8/8 w - - 0 1', orientation: 'white', viewOnly: true, highlight: { lastMove: false, check: false } }} onReady={(a) => { cg.current = a; setReady(true); }} />
        </div>
        <section class="panel fn-panel" aria-live="polite">
          {end ? (
            <>
              <p class="fn-score">{tr('{0} de {1}', right, items.length)}</p>
              <p>{plural(end.secs, 'segundo', 'segundos')}. {end.record || !best ? tr('Es tu mejor ronda.') : tr('Tu mejor ronda: {0} de {1} en {2} s.', best[0], items.length, best[1])}</p>
              <button type="button" class="btn primary" onClick={again}>{tr('Otra ronda')}</button>
              <button type="button" class="btn ghost" onClick={onBack}>{tr('Todos los mapas')}</button>
            </>
          ) : (
            <>
              <div class="fn-bar" role="img" aria-label={tr('{0} de {1}', i, items.length)}>{items.map((_, k) => <i class={k < i ? 'on' : ''} />)}</div>
              <h2>{map.turn ? tr('Juegan negras.') : tr('Juegan blancas.')} {tr('¿Aguanta el negro?')}</h2>
              {said === null ? (
                <div class="fn-two">
                  <button type="button" class="btn fn-b-hold" onClick={() => answer(false)}>½ {tr('Aguanta')}</button>
                  <button type="button" class="btn fn-b-win" onClick={() => answer(true)}>1 {tr('Cae')}</button>
                </div>
              ) : said === it.wins ? (
                <p><strong>{tr('Bien.')}</strong> {it.wins ? tr('Gana el blanco.') : tr('Son tablas.')}</p>
              ) : (
                <>
                  <p><strong>{tr('No.')}</strong> {it.wins ? tr('Gana el blanco.') : tr('Son tablas.')} {tr(map.rule)}</p>
                  <button type="button" class="btn primary" onClick={() => next(right)}>{tr('Seguir')}</button>
                </>
              )}
            </>
          )}
        </section>
      </div>
    </>
  );
}

/* ---------- Desafío ---------- */
/**
 * Positions of a chapter (or one from each) played straight away and with a clock, as the end of a game: nobody says
 * which ending it is, a slip is not announced and there is no going back. A slip lets the game go on for a few moves and
 * then ends it. Only the player's clock runs, and it is a new one in every position.
 */
function TrialView({ id, best, theme, coords, active, onBack, onRound }: {
  id: string; best?: number; theme: string; coords: boolean; active: boolean; onBack(): void; onRound(saved: number): void;
}) {
  type Step = { k: 'ready' } | { k: 'play'; g: Game } | { k: 'end'; g: Game; why: string; ok: boolean } | { k: 'score'; before?: number };
  const [items, setItems] = useState<TrialItem[]>(() => trialRound(id));
  const [i, setI] = useState(0);
  const [saved, setSaved] = useState<boolean[]>([]);
  const [step, setStep] = useState<Step | null>({ k: 'ready' });
  const [ref, setRef] = useState<Referee | null>(null);
  const [failed, setFailed] = useState(false);
  const cg = useRef<Api | null>(null);
  const [ready, setReady] = useState(false);
  const turnNo = useRef(0);
  useEffect(() => () => { turnNo.current++; }, []);
  /** the player's clock: what is left, and since when it has been running */
  const clock = useRef<{ left: number; since: number | null }>({ left: TRIAL_CLOCK[0], since: null });
  const [, tick] = useState(0);
  const time = () => Math.max(0, clock.current.left - (clock.current.since === null ? 0 : performance.now() - clock.current.since));

  const map = mapById(items[i].map)!, start: RookPos = { ...mapBase(map), [map.put]: items[i].q };
  const load = () => {
    setFailed(false);
    const pawns = new Set(items.flatMap((x) => tablesFor(mapById(x.map)!.set.p!)));
    loadReferee([...pawns]).then((r) => { wakeTrayner(); setRef(r); }).catch(() => setFailed(true));
  };
  useEffect(load, [items]);
  // a position begins as soon as the referee is there
  useEffect(() => {
    if (!ref || step) return;
    const side: 0 | 1 = items[i].wins ? 0 : 1;
    const g: Game = {
      P: start, hist: [], ply: start.t, n: 0, last: null, seen: { [posKey(start)]: 1 }, q: items[i].q, c: null, side, goal: 8, slips: 0, said: null,
      wait: false, queen: false, hid: null, bad: null, good: [], late: false, calm: 0,
    };
    clock.current = { left: TRIAL_CLOCK[0], since: null };
    if (start.t !== side) trayner(g); else setStep({ k: 'play', g });
  }, [ref, step, i, items]);
  // the clock runs while the player is to move
  useEffect(() => {
    if (step?.k !== 'play' || step.g.wait) return;
    const g = step.g;
    clock.current.since ??= performance.now();
    const run = setInterval(() => {
      tick((n) => n + 1);
      if (time() > 0) return;
      clock.current = { left: 0, since: null };
      if (g.hid) lost(g); else end(g, false, tr('Se acabó el tiempo.'));
    }, 100);
    return () => clearInterval(run);
  }, [step]);

  const end = (g: Game, ok: boolean, why: string) => { turnNo.current++; if (ok) sound.end(); else sound.wrong(); setSaved((s) => [...s, ok]); setStep({ k: 'end', g, why, ok }); };
  const lost = (g: Game) => end(atSlip(g), false, '');
  /** the draws of a real game: good for Black, not for White */
  const drawn = (g: Game) => (thrice(g) ? tr('Triple repetición: tablas.') : g.calm >= 100 ? tr('Cincuenta jugadas sin avanzar: tablas.') : null);
  async function trayner(g0: Game) {
    const g = { ...g0, wait: true }, turn = ++turnNo.current;
    setStep({ k: 'play', g });
    const [{ m, easy }] = await Promise.all([traynerMove(g.P, g.seen), later(PAUSE * (1 + Math.random()))]);
    if (turn !== turnNo.current) return;
    if (!m) return g.hid ? lost(g) : end(g, true, tr('Ahogado: tablas.'));
    const n = push(ref!, g, m), P = n.P, moves = m.pr ? [] : rookMoves(P);
    if (n.hid) return !moves.length || P.r < 0 || P.p < 0 || P.R < 0 ? lost(n) : setStep({ k: 'play', g: n });
    const d = drawn(n);
    if (d) return end(n, n.side === 1, d);
    if (n.side === 1) {
      if (!moves.length) return end(n, true, tr('Ahogado: tablas.'));
      if ((P.p < 0 || P.R < 0) && !ref!.wins(P)) return end(n, true, tr('No queda con qué ganar: tablas.'));
    }
    if (easy && n.n > 0) return end(n, true, simple(n));
    setStep({ k: 'play', g: n });
  }
  function mine(g: Game, m: RookMove) {
    clock.current = { left: time() + TRIAL_CLOCK[1], since: null };
    if (!g.hid && ref!.after(m) !== (g.side === 0)) g = { ...g, hid: { P: g.P, hist: g.hist, ply: g.ply, n: g.n, last: g.last, seen: g.seen, bad: m, good: keepers(ref!, g, m) } };
    const n = { ...push(ref!, g, m), n: g.n + 1 }, P = n.P;
    if (n.hid) return m.pr || P.p < 0 || P.R < 0 || P.r < 0 || n.n >= n.hid.n + 4 || !rookMoves(P).length ? lost(n) : trayner(n);
    if (n.side === 1) {
      if (P.p < 0) return end(n, true, tr('Cayó el peón: tablas.'));
      if (P.R < 0) return end(n, true, tr('Cayó la torre: tablas.'));
      if (n.n >= TRIAL_HOLD) return end(n, true, tr('Trayner no pasa: tablas.'));
    } else {
      if (m.pr) return end(n, true, tr('El peón corona.'));
      if (P.r < 0) return end(n, true, tr('Cae la torre negra.'));
      if (!rookMoves(P).length) return end(n, true, tr('Mate.'));
    }
    const d = drawn(n);
    if (d) return end(n, n.side === 1, d);
    trayner(n);
  }
  const hand = useRef<(from: Key, to: Key) => void>(() => {});
  hand.current = (from, to) => {
    if (step?.k !== 'play' || step.g.wait) return;
    const m = rookMoves(step.g.P).find((x) => x.from === sqOf(from) && x.to === sqOf(to));
    if (m) mine(step.g, m); else setStep({ ...step });
  };
  useEffect(() => {
    const a = cg.current;
    if (!a) return;
    if (step?.k === 'play' || step?.k === 'end') drawGame(a, step.g, step.k === 'play' && !step.g.wait && step.g.P.t === step.g.side, step.k === 'end' && !step.ok);
    else if (step?.k === 'ready') a.set({ fen: '8/8/8/8/8/8/8/8 w - - 0 1', lastMove: undefined, movable: { color: undefined, dests: new Map() } });
    else if (!step) a.set({ fen: rookFen(start), turnColor: cgSide(start.t), check: false, lastMove: undefined, movable: { color: undefined, dests: new Map() } });
  }, [step, i, items, ready]);

  function next() {
    if (i + 1 < items.length) { setStep(null); setI(i + 1); return; }
    setStep({ k: 'score', before: best });
    onRound(saved.filter(Boolean).length);
  }
  function again() { setItems(trialRound(id)); setI(0); setSaved([]); setStep({ k: 'ready' }); }

  const at = ENDING_GROUPS.findIndex((g) => g.id === id), n = saved.filter(Boolean).length;
  const bar = <div class="fn-bar fn-saved" role="img" aria-label={tr('{0} de {1}', n, items.length)}>{items.map((_, k) => <i class={saved[k] === undefined ? '' : saved[k] ? 'on' : 'no'} />)}</div>;
  const secs = TRIAL_CLOCK[0] / 1000, left = time();
  let body;
  if (step?.k === 'ready') body = (
    <>
      <h2>{tr('{0} posiciones', items.length)}</h2>
      <p>{tr('En cada una tienes {0} minutos, y {1} segundos más por jugada. El reloj corre desde que tocas «Empezar».', secs / 60, TRIAL_CLOCK[1] / 1000)}</p>
      <p>{tr('Con blancas hay que ganar; con negras, salvar las tablas. Sin avisos: si se escapa, lo sabrás después.')}</p>
      {failed ? <div class="notice bad">{tr('No se pudo cargar este final.')} <button type="button" class="btn ghost small" onClick={load}>{tr('Reintentar')}</button></div>
        : <button type="button" class="btn primary" disabled={!ref} onClick={() => setStep(null)}>{ref ? tr('Empezar') : tr('Cargando el árbitro…')}</button>}
      <button type="button" class="btn ghost" onClick={onBack}>{tr('Todos los mapas')}</button>
    </>
  );
  else if (step?.k === 'score') body = (
    <>
      <p class="fn-score">{tr('{0} de {1}', n, items.length)}</p>
      {bar}
      <p>{n === items.length ? tr('Desafío superado: ni una se escapó.') : step.before === undefined || n > step.before ? tr('Es tu mejor marca.') : tr('Tu mejor marca: {0} de {1}.', step.before, items.length)}</p>
      <button type="button" class="btn primary" onClick={again}>{tr('Otro desafío')}</button>
      <button type="button" class="btn ghost" onClick={onBack}>{tr('Todos los mapas')}</button>
    </>
  );
  else if (step?.k === 'end') body = (
    <>
      {bar}
      <h2>{step.ok ? (step.g.side === 0 ? tr('Victoria') : tr('Tablas')) : step.g.bad ? tr('Aquí se escapó') : tr('Se escapó')}</h2>
      {step.why && <p>{step.why}</p>}
      {!step.ok && step.g.bad && <SlipText g={step.g} referee={ref!} />}
      <p class="help"><strong>{tr(map.name)}.</strong> {tr(map.rule)}</p>
      <button type="button" class="btn primary" onClick={next}>{i + 1 < items.length ? tr('Siguiente posición') : tr('Ver el resultado')}</button>
    </>
  );
  else {
    const g = step?.g;
    body = (
      <>
        {bar}
        <h2>{tr('Posición {0} de {1}', i + 1, items.length)}</h2>
        <p><strong>{items[i].wins ? tr('Juegas con blancas: gana.') : tr('Juegas con negras: salva las tablas.')}</strong></p>
        {g && <p class="fn-moves" aria-live="polite">{g.hist.slice(-6).join(' ') || (g.wait ? tr('Mueve Trayner…') : tr('Te toca.'))}</p>}
        <p class="help">{tr('Sin avisos: si se escapa, lo sabrás después.')}</p>
        <button type="button" class="btn ghost" onClick={onBack}>{tr('Dejarlo')}</button>
      </>
    );
  }

  return (
    <>
      <header class="fn-top">
        <button type="button" class="icon-btn" aria-label={tr('Todos los mapas')} title={tr('Todos los mapas')} onClick={onBack}><Icon name="back" size={22} /></button>
        <h1>{id === 'all' ? tr('Desafío final') : `${tr('Desafío')} ${ROMAN[at]}`}</h1>
        {(step?.k === 'play' || step?.k === 'end') && <div class={`clock fn-clock ${step.k === 'play' && !step.g.wait ? 'active' : ''} ${left < 20_000 ? 'low' : ''}`} role="timer" aria-label={tr('Tu reloj')}>{fmtClock(left)}</div>}
      </header>
      <div class="fn-play">
        <div class="board-area fn-board">
          <Board theme={theme} coords={coords} active={active}
            config={{
              fen: rookFen(start), orientation: 'white', movable: { free: false, color: undefined, showDests: true, events: { after: (o, d) => hand.current(o, d) } },
              highlight: { lastMove: true, check: true }, drawable: { enabled: false, visible: true },
            }}
            onReady={(a) => { cg.current = a; setReady(true); }} />
        </div>
        <section class="panel fn-panel" data-turn={step?.k === 'play' ? (step.g.wait ? 'trayner' : 'you') : undefined}>{body}</section>
      </div>
    </>
  );
}
