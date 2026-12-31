/**
 * «Finales»: rook and pawn against rook as maps under fog. The player places one piece, says whether Black holds
 * there and proves it against Trayner, with either side; each proof clears the fog around it, and a cleared map gives
 * its rule in one sentence, real games to try it on, and a place in «Relámpago».
 *
 * Every move is judged by exact tables (shared/rookEnding.ts): a slip is a move that changes the result, never one
 * that a book would not play.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Api } from 'chessground/api';
import type { Key } from 'chessground/types';
import { Board } from './Board';
import { Icon, Segmented } from './parts';
import { plural, tl, tr } from '../lib/i18n';
import { sound } from '../lib/sound';
import { prefs } from '../lib/prefs';
import { keepEndings, loadReferee, localEndings, syncEndings } from '../lib/endings';
import { api } from '../lib/api';
import { inCheck, posKey, rookFen, rookMoves, sqName, sqOf, type Referee, type RookMove, type RookPos } from '../../shared/rookEnding';
import { ENDING_CASES, ENDING_GROUPS, ENDING_MAPS, caseGoal, casePos, mapBase, mapById, tablesFor, type EndingCase, type EndingMap } from '../../shared/endingsData';
import { betterFlash, cleared, flashRound, kingSteps, mapSize, mergeEndings, onFrontier, type EndingsDoc, type FlashItem, type Proof } from '../../shared/endings';

interface Props {
  userId: string | null;
  boardTheme: string;
  coords: boolean;
  active: boolean;
  onAuthError(e: unknown): boolean;
}

/** moves to hold when defending */
const HOLD = 10;
type Level = 0 | 1 | 2;
const LEVELS: { name: string; what: string }[] = [
  { name: tl('Fácil'), what: tl('Trayner juega sin apretar.') },
  { name: tl('Medio'), what: tl('Trayner deja siempre las menos salidas posibles.') },
  { name: tl('Difícil'), what: tl('Como en Medio, pero si fallas no te avisa hasta el final.') },
];
/** the map open when the section was left, to come back to it */
let lastOpen: string | null = null;

export function FinalesScreen({ userId, boardTheme, coords, active, onAuthError }: Props) {
  const [doc, setDoc] = useState<EndingsDoc>(() => localEndings(userId));
  const [open, setOpenState] = useState<string | null>(lastOpen);
  const setOpen = (id: string | null) => { lastOpen = id === 'flash' ? null : id; setOpenState(id); };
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

  const full = ENDING_MAPS.filter((m) => doc.maps[m.id]?.best).map((m) => m.id);
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => { top.current?.closest('.screen')?.scrollTo(0, 0); }, [open]);

  const map = open ? mapById(open) : undefined;
  return (
    <div ref={top} class={`page-inner fn-page ${open ? 'fn-open' : ''}`}>
      {open === 'flash' && full.length > 0 ? (
        <FlashView ids={full} best={doc.flash} theme={boardTheme} coords={coords} active={active} onBack={() => setOpen(null)}
          onRound={(r) => change({ ...docRef.current, flash: betterFlash(docRef.current.flash, r) })} />
      ) : map ? (
        <MapView key={map.id} map={map} doc={doc} theme={boardTheme} coords={coords} active={active} onBack={() => setOpen(null)} onOpen={setOpen}
          onDoc={(f) => change(f(docRef.current))} />
      ) : (
        <Overview doc={doc} full={full} onOpen={setOpen} />
      )}
    </div>
  );
}

/* ---------- every map ---------- */
function Mini({ map, open }: { map: EndingMap; open: Set<number> }) {
  const path = (want: (q: number) => boolean) => {
    let d = '';
    for (let q = 0; q < 64; q++) if (want(q)) d += `M${q & 7} ${7 - (q >> 3)}h1v1h-1z`;
    return d;
  };
  return (
    <svg class="fn-mini" viewBox="0 0 8 8" aria-hidden="true" shape-rendering="crispEdges">
      <rect width="8" height="8" class="fn-m-out" />
      <path class="fn-m-fog" d={path((q) => map.sq[q] !== '.' && !open.has(q))} />
      <path class="fn-m-hold" d={path((q) => map.sq[q] === 'h' && open.has(q))} />
      <path class="fn-m-win" d={path((q) => map.sq[q] === 'w' && open.has(q))} />
    </svg>
  );
}

function Overview({ doc, full, onOpen }: { doc: EndingsDoc; full: string[]; onOpen(id: string): void }) {
  const next = ENDING_MAPS.find((m) => !full.includes(m.id));
  return (
    <>
      <header class="page-head">
        <div>
          <span class="eyebrow">{tr('Torre y peón contra torre')}</span>
          <h1>{tr('Finales')}</h1>
          <p class="lede">{tr('Cada final es un mapa con niebla. Coloca una pieza, di si el negro aguanta y demuéstralo contra Trayner.')}</p>
        </div>
        <div class="row-actions">
          {full.length > 0 && <button type="button" class="btn ghost" onClick={() => onOpen('flash')}>{tr('Relámpago')}</button>}
          {next && <button type="button" class="btn primary" onClick={() => onOpen(next.id)}>{full.length ? tr('Siguiente: {0}', tr(next.name)) : tr('Empezar')}</button>}
        </div>
      </header>
      {full.length > 0 && <p class="summary">{tr('{0} de {1} mapas completos.', full.length, ENDING_MAPS.length)}</p>}
      {ENDING_GROUPS.map((g) => (
        <section class="panel fn-group" key={g.id}>
          <div class="fn-group-head">
            <h2 class="section-title">{tr(g.name)}</h2>
            <p class="help">{tr('Entre jugadores de 2400 o más, alguien falla aquí en {0} de cada 100 partidas.', g.fail)}</p>
          </div>
          <div class="fn-maps">
            {ENDING_MAPS.filter((m) => m.group === g.id).map((m) => {
              const mp = doc.maps[m.id], sq = cleared(m, mp?.p), n = Object.keys(mp?.p ?? {}).length;
              const cs = ENDING_CASES.filter((c) => c.map === m.id), done = cs.filter((c) => doc.cases[c.id]).length;
              return (
                <button type="button" class={`fn-tile ${mp?.best ? 'full' : ''}`} key={m.id} data-map={m.id} onClick={() => onOpen(m.id)}>
                  <Mini map={m} open={sq} />
                  <span class="fn-tile-text">
                    <strong>{tr(m.name)}</strong>
                    <span>{mp?.best ? (done < cs.length ? tr('Completo · {0} de {1} partidas reales', done, cs.length) : tr('Completo, con sus partidas reales')) : n ? tr('Empezado') : tr('Bajo la niebla')}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      ))}
      <p class="help small fn-source">{tr('Orden y porcentajes: 18.178 finales de torre y peón contra torre entre jugadores de 2400 o más, de bases públicas (1971–2026), comprobados con tablas exactas.')}</p>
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
  level: Level;
  slips: number;
  /** what the player said (null: did not have to say) */
  said: boolean | null;
  wait: boolean;
  queen: boolean;
  /** Difícil: the first slip, kept until the end */
  hid: (Snap & { bad: RookMove; good: RookMove[] }) | null;
  bad: RookMove | null; good: RookMove[]; late: boolean;
}
type Mode =
  | { k: 'map'; out?: boolean }
  | { k: 'bet'; q: number }
  | { k: 'play'; g: Game }
  | { k: 'slip'; g: Game }
  | { k: 'end'; g: Game; why: string; fresh: Set<number>; done: boolean };

const cgSide = (t: 0 | 1) => (t ? 'black' : 'white') as 'black' | 'white';
const key = (q: number) => sqName(q) as Key;

function MapView({ map, doc, theme, coords, active, onBack, onOpen, onDoc }: {
  map: EndingMap; doc: EndingsDoc; theme: string; coords: boolean; active: boolean;
  onBack(): void; onOpen(id: string): void; onDoc(f: (d: EndingsDoc) => EndingsDoc): void;
}) {
  const [mode, setMode] = useState<Mode>({ k: 'map' });
  const [level, setLevelState] = useState<Level>(prefs.endingsLevel);
  const [ref, setRef] = useState<Referee | null>(null);
  const [failed, setFailed] = useState(false);
  const cg = useRef<Api | null>(null);
  const [ready, setReady] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);

  const cases = useMemo(() => ENDING_CASES.filter((c) => c.map === map.id), [map.id]);
  const load = () => {
    setFailed(false);
    const pawns = new Set([map.set.p!, ...cases.map((c) => c.set.p)].flatMap(tablesFor));
    loadReferee([...pawns]).then(setRef).catch(() => setFailed(true));
  };
  useEffect(load, [map.id]);

  const base = useMemo(() => mapBase(map), [map.id]);
  const mp = doc.maps[map.id], proofs = mp?.p ?? {};
  const open = useMemo(() => cleared(map, proofs), [map.id, mp]);
  const size = mapSize(map.sq), left = size - open.size, all = left === 0, taken = Object.keys(proofs).length;
  const wins = (q: number) => map.sq[q] === 'w';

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
    if (g) {
      const mineTurn = mode.k === 'play' && !g.wait && g.P.t === g.side;
      const dests = new Map<Key, Key[]>();
      if (mineTurn) for (const m of rookMoves(g.P)) dests.set(key(m.from), [...(dests.get(key(m.from)) ?? []), key(m.to)]);
      a.set({
        fen: rookFen(g.P, g.queen), turnColor: cgSide(g.P.t), check: !g.queen && g.P.K >= 0 && inCheck(g.P) ? cgSide(g.P.t) : false,
        lastMove: g.last ? [key(g.last[0]), key(g.last[1])] : undefined,
        movable: { color: mineTurn ? cgSide(g.side) : undefined, dests }, highlight: { custom: new Map() },
      });
      a.setAutoShapes(mode.k === 'slip' && g.bad ? [
        { orig: key(g.bad.from), dest: key(g.bad.to), brush: 'red' },
        ...g.good.slice(0, 4).map((m) => ({ orig: key(m.from), dest: key(m.to), brush: 'green' })),
      ] : []);
      return;
    }
    const q = mode.k === 'bet' ? mode.q : mode.k === 'end' ? mode.g.q! : -1;
    const custom = new Map<Key, string>();
    const stands = new Set(Object.values(map.set));
    for (let s = 0; s < 64; s++) {
      if (map.sq[s] === '.') { if (!stands.has(sqName(s))) custom.set(key(s), 'fn-out'); continue; }
      if (!open.has(s)) { custom.set(key(s), 'fn-fog'); continue; }
      const z = proofs[s];
      custom.set(key(s), [wins(s) ? 'fn-win' : 'fn-hold', s === q ? 'fn-bare' : '', z === 1 ? 'fn-ok' : z === 2 ? 'fn-weak' : '',
        mode.k === 'end' && mode.fresh.has(s) ? `fn-new fn-d${Math.min(3, kingSteps(s, q))}` : ''].filter(Boolean).join(' '));
    }
    a.set({ fen: rookFen({ ...base, [map.put]: q }), turnColor: cgSide(map.turn), check: false, lastMove: undefined, movable: { color: undefined, dests: new Map() }, highlight: { custom } });
    a.setAutoShapes([]);
  }, [mode, open, ready]);

  /* ---------- playing ---------- */
  function start(from: { q: number; said: boolean | null } | { c: EndingCase }) {
    clearTimeout(timer.current);
    if (!ref) return;
    const c = 'c' in from ? from.c : null, P = c ? casePos(c) : { ...base, [map.put]: (from as { q: number }).q };
    const g: Game = {
      P, hist: [], ply: P.t, n: 0, last: null, seen: {}, q: c ? null : (from as { q: number }).q, c,
      side: ref.wins(P) ? 0 : 1, goal: c ? caseGoal(c) : map.goal, level, slips: 0, said: c ? null : (from as { said: boolean | null }).said,
      wait: false, queen: false, hid: null, bad: null, good: [], late: false,
    };
    if (P.t !== g.side) trayner(g); else setMode({ k: 'play', g });
  }
  /** The game after a move (no judging here). */
  function push(g: Game, m: RookMove): Game {
    const no = Math.floor(g.ply / 2) + 1, k = posKey(m.N);
    if (m.x) sound.capture(); else if (!m.pr && inCheck(m.N)) sound.check(); else sound.move();
    return {
      ...g, hist: [...g.hist, (g.ply % 2 ? (g.hist.length ? '' : `${no}…`) : `${no}.`) + ref!.san(g.P, m)], ply: g.ply + 1,
      last: [m.from, m.to], P: m.N, seen: { ...g.seen, [k]: (g.seen[k] ?? 0) + 1 }, queen: m.pr, wait: false,
    };
  }
  function trayner(g0: Game) {
    const g = { ...g0, wait: true };
    setMode({ k: 'play', g });
    timer.current = setTimeout(() => {
      const m = ref!.reply(g.P, g.seen, g.level === 0);
      if (!m) return g.hid ? late(g) : finish(g, tr('Ahogado: tablas.'));
      const n = push(g, m), P = n.P, a = m.pr ? [] : rookMoves(P);
      if (n.hid) return !a.length || P.r < 0 || P.p < 0 || P.R < 0 ? late(n) : setMode({ k: 'play', g: n });
      if (n.side === 1) {
        if (!a.length) return finish(n, tr('Ahogado: tablas.'));
        if ((P.p < 0 || P.R < 0) && !ref!.wins(P)) return finish(n, tr('No queda con qué ganar: tablas.'));
      }
      setMode({ k: 'play', g: n });
    }, 450 + Math.random() * 500);
  }
  /** Difícil: back to the slip that was kept. */
  function late(g: Game) {
    const h = g.hid!;
    sound.wrong();
    setMode({ k: 'slip', g: { ...g, P: h.P, hist: h.hist, ply: h.ply, n: h.n, last: h.last, seen: h.seen, bad: h.bad, good: h.good, hid: null, queen: false, wait: false, late: true, slips: g.slips + 1 } });
  }
  function mine(g: Game, m: RookMove) {
    const want = g.side === 0;
    if (!g.hid && ref!.after(m) !== want) {
      const good = rookMoves(g.P).filter((x) => ref!.after(x) === want).sort((x, y) => (x.pc === m.pc ? 0 : 1) - (y.pc === m.pc ? 0 : 1));
      if (g.level !== 2) { sound.wrong(); setMode({ k: 'slip', g: { ...g, bad: m, good, late: false, slips: g.slips + 1 } }); return; }
      g = { ...g, hid: { P: g.P, hist: g.hist, ply: g.ply, n: g.n, last: g.last, seen: g.seen, bad: m, good } };
    }
    const n = { ...push(g, m), n: g.n + 1 }, P = n.P;
    if (n.hid) {
      const over = m.pr || P.p < 0 || P.R < 0 || P.r < 0 || (n.side ? n.n >= HOLD : n.n >= n.hid.n + 5) || !rookMoves(P).length;
      return over ? late(n) : trayner(n);
    }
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
    trayner(n);
  }
  function finish(g: Game, why: string) {
    const z: Proof = g.slips ? 2 : 1;
    sound.end();
    if (g.c) {
      const id = g.c.id;
      onDoc((d) => ({ ...d, cases: { ...d.cases, [id]: Math.min(d.cases[id] ?? 3, z) as Proof } }));
      setMode({ k: 'end', g, why, fresh: new Set(), done: false });
      return;
    }
    const q = g.q!, p = { ...proofs, [q]: Math.min(proofs[q] ?? 3, z) as Proof }, now = cleared(map, p), done = now.size === size;
    const n = Object.keys(p).length;
    onDoc((d) => ({ ...d, maps: { ...d.maps, [map.id]: { p, n: mp?.n ?? 0, ...(done || mp?.best ? { best: Math.min(mp?.best ?? 99, done && !all ? n : 99) } : {}) } } }));
    setMode({ k: 'end', g, why, fresh: new Set([...now].filter((s) => !open.has(s))), done });
  }
  const quit = () => { clearTimeout(timer.current); setMode({ k: 'map' }); };
  const fogAgain = () => { onDoc((d) => ({ ...d, maps: { ...d.maps, [map.id]: { p: {}, n: (mp?.n ?? 0) + 1, ...(mp?.best ? { best: mp.best } : {}) } } })); setMode({ k: 'map' }); };
  const setLevel = (v: Level) => { prefs.saveEndingsLevel(v); setLevelState(v); };

  /* ---------- the panel ---------- */
  const NAMES = { k: tr('el rey negro'), r: tr('la torre negra'), K: tr('el rey blanco') };
  const turn = (t: 0 | 1) => (t ? tr('Juegan negras.') : tr('Juegan blancas.'));
  const legend = (
    <div class="fn-key"><span><i class="h">½</i>{tr('tablas')}</span><span><i class="w">1</i>{tr('gana el blanco')}</span></div>
  );
  const academy = (
    <details class="fn-academy">
      <summary>{tr('Academia')}</summary>
      <p><strong>{tr('Con negras.')}</strong> {tr(map.black)}</p>
      <p><strong>{tr('Con blancas.')}</strong> {tr(map.white)}</p>
    </details>
  );
  const levels = (
    <div class="fn-level">
      <Segmented id="fn-level" value={String(level)} options={LEVELS.map((l, i) => ({ value: String(i), label: tr(l.name) }))} onChange={(v) => setLevel(Number(v) as Level)} />
      <p class="help small">{tr(LEVELS[level].what)}</p>
    </div>
  );
  const real = (all || !!mp?.best) && (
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
  const nextMap = (() => { const i = ENDING_MAPS.indexOf(map); return [...ENDING_MAPS.slice(i + 1), ...ENDING_MAPS.slice(0, i)].find((m) => !doc.maps[m.id]?.best); })();
  const nextCase = mode.k === 'end' && mode.g.c ? cases.find((c) => !doc.cases[c.id]) : undefined;
  const wait = !ref && !failed ? <p class="fn-loading"><span class="spinner small" />{tr('Cargando el árbitro…')}</p> : null;
  const broke = failed ? <div class="notice bad">{tr('No se pudo cargar este final.')} <button type="button" class="btn ghost small" onClick={load}>{tr('Reintentar')}</button></div> : null;

  let body;
  if (mode.k === 'map') body = all ? (
    <>
      <h2>{tr('Mapa completo')}</h2>
      <p class="fn-rule">{tr(map.rule)}</p>
      {legend}
      <p class="help">{taken > map.par ? tr('Lo abriste con {0} casillas. Se puede con {1}.', taken, map.par) : tr('Lo abriste con el mínimo de casillas: {0}.', taken)}{mp?.best && mp.best < taken ? ' ' + tr('Tu mejor: {0}.', mp.best) : ''}</p>
      {real}
      {nextMap && <button type="button" class="btn primary" onClick={() => onOpen(nextMap.id)}>{tr('Siguiente: {0}', tr(nextMap.name))}</button>}
      {academy}{levels}
      <button type="button" class="btn ghost" onClick={fogAgain}>{tr('Volver a cubrirlo de niebla')}</button>
    </>
  ) : (
    <>
      <h2>{tr('¿Dónde pones {0}?', NAMES[map.put])}</h2>
      {mode.out && <p class="notice">{tr('Esa casilla queda fuera del mapa: o no es legal, o se pierde una pieza en el acto.')}</p>}
      <p>{taken ? tr('Toca otra casilla de la niebla. Junto a la frontera se despeja más.') : `${turn(map.turn)} ${tr('Toca una casilla y di si ahí el negro se salva. Después, lo demuestras.')}`}</p>
      {taken > 0 && legend}
      <p class="help">{tr('Casillas en la niebla: {0}.', left)}</p>
      {academy}{levels}
      {mp?.best ? real : null}
    </>
  );
  else if (mode.k === 'bet') {
    const q = mode.q, seen = open.has(q);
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
        <p class="help">{tr('Puedes tocar otra casilla antes de decidir.')}</p>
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
    const g = mode.g, w = g.side === 0, good = g.good.slice(0, 4).map((m) => ref!.san(g.P, m)).join(', '), more = g.good.length - 4;
    body = (
      <>
        <h2>{tr('Aquí se escapó')}</h2>
        <p>{g.late ? tr('Fue en tu jugada {0}.', g.n + 1) + ' ' : ''}{w ? tr('{0} suelta la victoria.', ref!.san(g.P, g.bad!)) : tr('{0} pierde.', ref!.san(g.P, g.bad!))}</p>
        <p>{w ? tr('Ganaba: {0}', good) : tr('Aguantaba: {0}', good)}{more > 0 ? ' ' + tr('y {0} más', more) : ''}</p>
        <button type="button" class="btn primary" onClick={() => setMode({ k: 'play', g: { ...g, bad: null, good: [], late: false } })}>{tr('Volver a esa jugada')}</button>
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
        {mode.fresh.size > 0 && <p>{onFrontier(map.sq, g.q!) ? tr('Casilla de frontera.') + ' ' : ''}{tr('Casillas despejadas: {0}.', mode.fresh.size)}</p>}
        {legend}
        <button type="button" class="btn primary" onClick={quit}>{mode.done ? tr('Ver el mapa completo') : tr('Otra casilla')}</button>
        {g.slips > 0 && <button type="button" class="btn ghost" onClick={() => start({ q: g.q!, said: null })}>{tr('Repetir')}</button>}
      </>
    );
  }

  return (
    <>
      <header class="fn-top">
        <button type="button" class="icon-btn" aria-label={tr('Todos los mapas')} title={tr('Todos los mapas')} onClick={onBack}><Icon name="back" size={22} /></button>
        <h1>{tr(map.name)}</h1>
        {!all && taken > 0 && <span class="fn-count">{open.size}/{size}</span>}
      </header>
      <div class="fn-play">
        <div class="board-area fn-board">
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
