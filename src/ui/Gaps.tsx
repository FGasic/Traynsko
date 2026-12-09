/**
 * Biblioteca › «Variantes no consideradas»: below the lines, the opponent's replies the repertoire does not cover,
 * measured against master and Lichess games, from the door on (the trunk all the lines share, or a position the
 * owner chooses). Brechas first (the reply is the most played, or more played than one the repertoire covers), then
 * grietas, each by reach; grey the ones that transpose back or that another repertoire covers. Only the owner and
 * the master see it.
 */
import { useContext, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Chess, SQUARES } from 'chess.js';
import type { Api } from 'chessground/api';
import type { Key } from 'chessground/types';
import type { CoverageSettings, Line, Repertoire } from '../../shared/types';
import { countGaps, type CoverageResult, type DoorInfo, type Gap } from '../../shared/coverage';
import { moveLabel, posKey, START_FEN } from '../../shared/repertoire';
import { ApiError, type CoveragePatch } from '../lib/api';
import { coverageSignature, covLinesOf, fetchAnswers, loadElsewhere, pathText, planCoverage, analyseCoverage, storedResult, storeResult, type CovProgress } from '../lib/coverage';
import { Board } from './Board';
import { LichessLinkContext, MoveGuide } from './MoveGuide';
import { MiniBoard } from './NeteroScreen';
import { useEscape } from './OwnEditor';

const pct = (x: number) => (x >= 0.995 ? '100 %' : x < 0.01 ? '<1 %' : `${Math.round(x * 100)} %`);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const games = (n: number) => (n >= 10000 ? `${Math.round(n / 1000)} mil` : n.toLocaleString('es-ES'));
const SHOWN = 12;

interface Props {
  worldId: string;
  reps: Repertoire[];
  settings: CoverageSettings;
  onSettings(patch: CoveragePatch): Promise<boolean>;
  /** the owner can add the answer to the repertoire (the master edits his from the Sala) */
  onAnswer?(gap: Gap): void;
  /** the player has a Lichess account (to look for replies another repertoire covers) */
  account: boolean;
  boardTheme: string;
  coords: boolean;
  toast(t: string, k?: 'info' | 'good' | 'bad'): void;
}

export function GapsPanel({ worldId, reps, settings, onSettings, onAnswer, account, boardTheme, coords, toast }: Props) {
  const link = useContext(LichessLinkContext);
  const lines = useMemo(() => covLinesOf(reps), [reps]);
  const colors = useMemo(() => [...new Set(lines.map((l) => l.color))], [lines]);
  const doors = settings.doors;
  const plan = useMemo(() => planCoverage(lines, doors), [lines, doors.w, doors.b]);

  // positions of the player's other repertoires of the same colour (for «En tu repertorio X»)
  const [elsewhere, setElsewhere] = useState<{ map: Map<string, string>; sig: string } | null>(account ? null : { map: new Map(), sig: '' });
  useEffect(() => {
    if (!account) { setElsewhere({ map: new Map(), sig: '' }); return; }
    let alive = true;
    loadElsewhere(colors, worldId).then((e) => { if (alive) setElsewhere(e); }).catch(() => { if (alive) setElsewhere({ map: new Map(), sig: '' }); });
    return () => { alive = false; };
  }, [account, worldId, colors.join()]);

  const sig = useMemo(() => (elsewhere ? coverageSignature(lines, doors, elsewhere.sig) : null), [lines, doors.w, doors.b, elsewhere]);
  const [result, setResult] = useState<{ sig: string; result: CoverageResult; at: string } | null>(null);
  const [progress, setProgress] = useState<CovProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [run, setRun] = useState(0);   // «Volver a analizar»
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!sig || !elsewhere) return;
    setError(null);
    if (!run) {
      const kept = storedResult(worldId, sig);
      if (kept) { setResult({ sig, ...kept }); setProgress(null); return; }
    }
    if (!plan.nodes.length) {
      const r = analyseCoverage(plan, new Map(), elsewhere.map);
      setResult({ sig, result: r, at: new Date().toISOString() });
      setProgress(null);
      return;
    }
    if (!link.token) { setProgress(null); return; }
    abort.current?.abort();
    const ac = new AbortController();
    abort.current = ac;
    setProgress({ done: 0, total: plan.nodes.length, waiting: false });
    fetchAnswers(plan, link.token, (p) => { if (!ac.signal.aborted) setProgress(p); }, ac.signal).then((answers) => {
      if (ac.signal.aborted) return;
      const r = analyseCoverage(plan, answers, elsewhere.map);
      const at = storeResult(worldId, sig, r);
      setResult({ sig, result: r, at });
      setProgress(null);
      const c = countGaps(r.gaps, new Set(settings.ignored));
      onSettings({ summary: { ver: settings.ver, ...c } }).catch(() => {});
    }).catch((e) => {
      if (ac.signal.aborted || (e as Error)?.name === 'AbortError') return;
      setProgress(null);
      if (e instanceof ApiError && e.code === 'lichess_token') { link.drop(); return; }
      setError(e instanceof Error ? e.message : String(e));
    });
    return () => ac.abort();
  }, [sig, link.token, run]);

  const ignored = useMemo(() => new Set(settings.ignored), [settings.ignored]);
  const current = result && result.sig === sig ? result.result : result?.result ?? null;
  const stale = !!result && result.sig !== sig;
  const gaps = current?.gaps ?? [];
  const main = gaps.filter((g) => (g.level === 'brecha' || g.level === 'grieta') && !ignored.has(g.id));
  const grey = gaps.filter((g) => (g.level === 'transpone' || g.level === 'elsewhere') && !ignored.has(g.id));
  const set = gaps.filter((g) => ignored.has(g.id));
  const counts = countGaps(gaps, ignored);
  const [all, setAll] = useState(false);
  const [door, setDoor] = useState<'w' | 'b' | null>(null);
  const [view, setView] = useState<Gap | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const chapters = useMemo(() => new Map(reps.map((r) => [r.id, r.name])), [reps]);
  const manyChapters = reps.filter((r) => r.lines.length).length > 1;

  async function ignore(g: Gap, on: boolean) {
    setBusy(g.id);
    const ok = await onSettings(on ? { ignore: g.id } : { restore: g.id });
    setBusy(null);
    if (!ok) return;
    toast(on ? `${g.label} ignorada: ya no cuenta.` : `${g.label} vuelve a la lista.`);
    // the count of brechas follows
    if (current) {
      const next = new Set(ignored);
      if (on) next.add(g.id); else next.delete(g.id);
      onSettings({ summary: { ver: settings.ver, ...countGaps(current.gaps, next) } }).catch(() => {});
    }
  }

  const row = (g: Gap, i: number) => {
    const cov = g.covered.map((c) => `${c.label}${c.share !== null ? ` (${pct(c.share)})` : ''}`).join(', ');
    const first = i === 0 && g.level === 'brecha' && !ignored.has(g.id);
    return (
      <li class={`gap-row ${g.level} ${first ? 'first' : ''} ${ignored.has(g.id) ? 'is-ignored' : ''}`} key={g.id}>
        <button type="button" class="gap-board" onClick={() => setView(g)} title="Ver en el tablero" aria-label={`Ver ${g.label} en el tablero`}>
          <MiniBoard fen={g.fen} color={g.color} mark={g.uci} />
        </button>
        <div class="gap-text">
          <span class="gap-head">
            <span class={`gap-tag ${g.level}`}>{g.level === 'brecha' ? 'Brecha' : g.level === 'grieta' ? 'Grieta' : g.level === 'transpone' ? 'Transpone' : 'Cubierta'}</span>
            <b class="gap-move">{g.label}</b>
            {first && <span class="gap-first">prioridad</span>}
          </span>
          {g.labels.length > 0 && <span class="gap-path">tras {pathText(g.labels.slice(Math.max(0, g.doorAt - 1)))}</span>}
          <span class="gap-stats">
            {!!g.masters?.games && <span>Maestros <b>{pct(g.masters.share)}</b> · {games(g.masters.games)} {g.masters.games === 1 ? 'partida' : 'partidas'}</span>}
            {!!g.lichess?.games && <span>Lichess <b>{pct(g.lichess.share)}</b> · {games(g.lichess.games)} {g.lichess.games === 1 ? 'partida' : 'partidas'}</span>}
          </span>
          {g.level === 'elsewhere' ? <span class="gap-cov">Está en tu repertorio «{g.where}».</span>
            : g.level === 'transpone' ? <span class="gap-cov">Con tus jugadas vuelve a una posición de tu repertorio en pocas jugadas.</span>
            : cov && <span class="gap-cov">Cubres {cov}{g.level === 'brecha' && g.covered.every((c) => (c.share ?? 0) < g.share) ? ': juegan más esta.' : '.'}</span>}
          {manyChapters && <span class="gap-chap">{g.repIds.map((id) => chapters.get(id)).filter(Boolean).join(' · ')}</span>}
        </div>
        <div class="gap-actions">
          {onAnswer && !ignored.has(g.id) && (g.level === 'brecha' || g.level === 'grieta') && <button type="button" class={`btn small ${g.level === 'brecha' ? 'primary' : 'ghost'}`} onClick={() => onAnswer(g)}>Añadir respuesta</button>}
          <button type="button" class="btn ghost small" onClick={() => setView(g)}>Ver</button>
          {(g.level === 'brecha' || g.level === 'grieta' || ignored.has(g.id)) && (
            <button type="button" class="btn ghost small" disabled={busy === g.id} onClick={() => ignore(g, !ignored.has(g.id))}>{ignored.has(g.id) ? 'Restaurar' : 'Ignorar'}</button>
          )}
        </div>
      </li>
    );
  };

  const doorText = (d: DoorInfo) => {
    if (!d.key) return <>Con una sola línea no hay tronco común: <button type="button" class="link" onClick={() => setDoor(d.color)}>marca desde dónde analizar</button>.</>;
    const where = d.labels.length ? `tras ${d.labels[d.labels.length - 1]}` : 'desde la posición inicial';
    return (
      <>
        {colors.length > 1 && <>{d.color === 'w' ? 'Blancas' : 'Negras'}: </>}
        Analiza {where} <span class="hint-text">({d.manual ? 'elegido por ti' : 'donde tus líneas empiezan a separarse'})</span>
        {d.lost && <span class="hint-text"> · la posición que elegiste ya no está en tus líneas</span>}
        {' · '}<button type="button" class="link" onClick={() => setDoor(d.color)}>Cambiar</button>
      </>
    );
  };

  return (
    <section class="panel gaps" aria-label="Variantes no consideradas">
      <div class="gaps-top">
        <div class="gaps-title">
          <h2 class="section-title">Variantes no consideradas</h2>
          <p class="help">Respuestas del rival que tu repertorio no cubre, comparado con partidas de maestros y de jugadores de Lichess.</p>
        </div>
        {current && (
          <div class="gaps-pills" aria-live="polite">
            {counts.brechas > 0 && <span class="gap-pill brecha">{plural(counts.brechas, 'brecha', 'brechas')}</span>}
            {counts.grietas > 0 && <span class="gap-pill grieta">{plural(counts.grietas, 'grieta', 'grietas')}</span>}
            {!counts.brechas && !counts.grietas && <span class="gap-pill ok">Sin brechas</span>}
          </div>
        )}
      </div>

      {plan.doors.map((d) => <p class="gaps-door" key={d.color}>{doorText(d)}</p>)}

      {progress && (
        <div class="gaps-progress" role="status">
          <div class="spinner" />
          <span>{progress.waiting ? 'Lichess pide esperar un momento; el análisis sigue en un minuto…' : `Analizando ${progress.done} de ${progress.total} posiciones…`}</span>
          <span class="gaps-bar"><i style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} /></span>
        </div>
      )}
      {!progress && !current && !link.token && plan.nodes.length > 0 && (
        <p class="notice">
          <button type="button" class="link" disabled={link.signingIn} onClick={link.connect}>Conecta con Lichess</button> para comparar tu repertorio con lo que se juega. No da acceso a nada privado.
        </p>
      )}
      {error && <p class="notice bad">{error} <button type="button" class="link" onClick={() => setRun((n) => n + 1)}>Reintentar</button></p>}

      {current && (
        <>
          {stale && !progress && !link.token && <p class="hint-text">Tus líneas cambiaron desde el último análisis. Conecta con Lichess para actualizarlo.</p>}
          {main.length === 0 ? (
            current.analysed > 0 && <p class="notice good">Tu repertorio cubre todas las respuestas relevantes desde donde se analiza.</p>
          ) : (
            <ul class="gap-list">{(all ? main : main.slice(0, SHOWN)).map(row)}</ul>
          )}
          {main.length > SHOWN && <button type="button" class="btn ghost small gaps-more" onClick={() => setAll(!all)}>{all ? 'Ver menos' : `Ver todas (${main.length})`}</button>}
          {grey.length > 0 && (
            <details class="gaps-fold">
              <summary>Transponen o están en otro repertorio ({grey.length})</summary>
              <ul class="gap-list">{grey.map(row)}</ul>
            </details>
          )}
          {set.length > 0 && (
            <details class="gaps-fold">
              <summary>Ignoradas ({set.length})</summary>
              <ul class="gap-list">{set.map(row)}</ul>
            </details>
          )}
          <p class="gaps-foot hint-text">
            {plural(current.analysed, 'posición analizada', 'posiciones analizadas')}
            {current.withoutData > 0 && <> · {plural(current.withoutData, 'con muy pocas partidas', 'con muy pocas partidas')}</>}
            {current.truncated && <> · solo las más cercanas al punto de partida</>}
            {result && <> · {new Date(result.at).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })}</>}
            {link.token && !progress && <> · <button type="button" class="link" onClick={() => setRun((n) => n + 1)}>Volver a analizar</button></>}
          </p>
        </>
      )}

      {door && (
        <DoorSheet color={door} reps={reps} current={plan.doors.find((d) => d.color === door) ?? null}
          onClose={() => setDoor(null)} boardTheme={boardTheme} coords={coords}
          onSet={async (key) => { const ok = await onSettings({ door: { color: door, key } }); if (ok) setDoor(null); }} />
      )}
      {view && <GapSheet gap={view} reps={reps} onClose={() => setView(null)} onAnswer={onAnswer && !ignored.has(view.id) ? () => { const g = view; setView(null); onAnswer(g); } : undefined} boardTheme={boardTheme} coords={coords} />}
    </section>
  );
}

/** The opening line of an answer: the way to the position, and the opponent's reply. */
export function answerLine(g: Gap): Line {
  return { id: 'gap', event: '', white: '', black: '', ...(g.start !== START_FEN ? { fen: g.start } : {}), uci: [...g.path, g.uci].join(' ') };
}

function destsOf(chess: Chess): Map<Key, Key[]> {
  const dests = new Map<Key, Key[]>();
  for (const s of SQUARES) {
    const ms = chess.moves({ square: s, verbose: true });
    if (ms.length) dests.set(s as Key, ms.map((m) => m.to as Key));
  }
  return dests;
}
const side = (c: 'w' | 'b') => (c === 'w' ? 'white' : 'black');
const play = (start: string, moves: string[]) => {
  const c = new Chess(start);
  const plies: { uci: string; label: string; turn: 'w' | 'b' }[] = [];
  for (const u of moves) {
    const no = c.moveNumber(), turn = c.turn();
    const m = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
    plies.push({ uci: u, label: moveLabel(no, turn, m.san), turn });
  }
  return { chess: c, plies };
};

/** A board that follows a list of moves (chessground, with optional arrows and moves played on it). */
function MovesBoard({ start, moves, color, arrows, onMove, boardTheme, coords }: {
  start: string; moves: string[]; color: 'w' | 'b'; arrows: { uci: string; brush: string }[]; onMove?(uci: string): void; boardTheme: string; coords: boolean;
}) {
  const cg = useRef<Api | null>(null);
  const [ready, setReady] = useState(0);
  const { chess, plies } = useMemo(() => play(start, moves), [start, moves.join(' ')]);
  // the board keeps its first config: its move handler reads the latest position from here
  const now = useRef({ chess, onMove });
  now.current = { chess, onMove };
  useEffect(() => {
    const api = cg.current;
    if (!api) return;
    const last = plies[plies.length - 1];
    const turn = side(chess.turn());
    api.set({
      fen: chess.fen(), orientation: side(color), turnColor: turn,
      lastMove: last ? [last.uci.slice(0, 2) as Key, last.uci.slice(2, 4) as Key] : undefined,
      check: chess.inCheck() ? turn : false,
      movable: onMove ? { free: false, color: turn, dests: destsOf(chess), showDests: true } : { free: false, color: undefined, dests: new Map() },
    });
    api.setAutoShapes(arrows.map((a) => ({ orig: a.uci.slice(0, 2) as Key, dest: a.uci.slice(2, 4) as Key, brush: a.brush })));
  }, [ready, start, moves.join(' '), color, arrows.map((a) => a.uci).join()]);
  return (
    <Board theme={boardTheme} coords={coords} onReady={(api) => { cg.current = api; setReady((n) => n + 1); }}
      config={{
        movable: { free: false, events: { after: (o, d) => {
          const m = now.current.chess.moves({ verbose: true }).find((x) => x.from === o && x.to === d);
          if (m) now.current.onMove?.(m.from + m.to + (m.promotion ? 'q' : ''));
        } } },
        premovable: { enabled: false },
      }} />
  );
}

/** For each position of some lines, the moves they play from it (uci → label). */
function knownMoves(lines: Line[], start?: string): Map<string, Map<string, string>> {
  const m = new Map<string, Map<string, string>>();
  for (const l of lines) {
    if (start && (l.fen || START_FEN) !== start) continue;
    try {
      const c = new Chess(l.fen || undefined);
      for (const u of l.uci.split(' ').filter(Boolean)) {
        const k = posKey(c);
        const no = c.moveNumber(), turn = c.turn();
        const mv = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
        let at = m.get(k);
        if (!at) m.set(k, (at = new Map()));
        if (!at.has(u)) at.set(u, moveLabel(no, turn, mv.san));
      }
    } catch { /* an illegal line adds what it had */ }
  }
  return m;
}

/** «Ver en el tablero»: the position after the reply, with the guide (what is played there) to explore it. */
function GapSheet({ gap, reps, onClose, onAnswer, boardTheme, coords }: {
  gap: Gap; reps: Repertoire[]; onClose(): void; onAnswer?(): void; boardTheme: string; coords: boolean;
}) {
  useEscape(onClose);
  const base = useMemo(() => [...gap.path, gap.uci], [gap.id]);
  const [moves, setMoves] = useState<string[]>(base);
  const { chess, plies } = useMemo(() => play(gap.start, moves), [moves.join(' ')]);
  // what the repertoire plays in the position on the board (usually nothing, past the reply)
  const known = useMemo(() => knownMoves(reps.filter((r) => r.color === gap.color).flatMap((r) => r.lines)), [reps, gap.color]);
  const covered = useMemo(() => new Map([...(known.get(posKey(chess))?.keys() ?? [])].map((u) => [u, 1])), [known, moves.join(' ')]);
  const shown = plies.slice(gap.doorAt);
  return (
    <div class="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div class="sheet gate xwide import-sheet" role="dialog" aria-label={`Variante no considerada: ${gap.label}`}>
        <div class="gate-head">
          <span class={`gap-tag big ${gap.level}`}>{gap.level === 'brecha' ? 'Brecha' : gap.level === 'grieta' ? 'Grieta' : gap.level === 'transpone' ? 'Transpone' : 'Cubierta'}</span>
          <div><span class="eyebrow">Variante no considerada</span><h2>{gap.label}</h2></div>
        </div>
        <div class="gate-body builder">
          <div class="builder-board">
            <MovesBoard start={gap.start} moves={moves} color={gap.color} arrows={[...covered.keys()].map((u) => ({ uci: u, brush: chess.turn() === gap.color ? 'green' : 'paleBlue' }))}
              onMove={(u) => setMoves((m) => [...m, u])} boardTheme={boardTheme} coords={coords} />
          </div>
          <div class="builder-side">
            <p class="builder-moves" aria-label="Jugadas">
              {gap.doorAt > 0 && <span class="hint-text">…</span>}
              {shown.map((p, i) => {
                const n = gap.doorAt + i + 1;
                return (
                  <button type="button" class={`trim-move ${n === moves.length ? 'last' : ''} ${n === base.length ? 'gap-at' : ''}`} disabled={n < base.length} onClick={() => setMoves(moves.slice(0, n))}>
                    {p.turn === 'w' || i === 0 ? p.label : p.label.slice(p.label.indexOf('...') + 3)}
                  </button>
                );
              })}
            </p>
            <MoveGuide fen={chess.fen()} after={plies.length ? plies[plies.length - 1].label : undefined} color={gap.color} covered={covered} onPlay={(u) => setMoves((m) => [...m, u])} />
          </div>
        </div>
        <div class="sheet-foot">
          <span class="row-actions">
            <button type="button" class="btn ghost" onClick={onClose}>Cerrar</button>
            <button type="button" class="btn ghost" disabled={moves.length <= base.length} onClick={() => setMoves(moves.slice(0, -1))}>Deshacer</button>
          </span>
          {onAnswer && <button type="button" class="btn primary" onClick={onAnswer}>Añadir respuesta</button>}
        </div>
      </div>
    </div>
  );
}

/** «Cambiar»: go through the repertoire's moves and choose where the analysis starts. */
function DoorSheet({ color, reps, current, onSet, onClose, boardTheme, coords }: {
  color: 'w' | 'b'; reps: Repertoire[]; current: DoorInfo | null; onSet(key: string | null): Promise<void>; onClose(): void; boardTheme: string; coords: boolean;
}) {
  useEscape(onClose);
  const lines = useMemo(() => reps.filter((r) => r.color === color).flatMap((r) => r.lines), [reps, color]);
  const start = current?.start ?? lines[0]?.fen ?? START_FEN;
  const [moves, setMoves] = useState<string[]>(() => current?.path ?? []);
  const [saving, setSaving] = useState(false);
  /** for each position, the moves the repertoire plays from it */
  const known = useMemo(() => knownMoves(lines, start), [lines, start]);
  const { chess, plies } = useMemo(() => play(start, moves), [start, moves.join(' ')]);
  const here = known.get(posKey(chess));
  const next = here ? [...here.entries()] : [];
  const isCurrent = !!current?.key && posKey(chess) === current.key;
  return (
    <div class="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div class="sheet gate xwide import-sheet" role="dialog" aria-label="Desde dónde analizar">
        <div class="gate-head"><div><span class="eyebrow">Variantes no consideradas</span><h2>Desde dónde analizar</h2></div></div>
        <div class="gate-body builder">
          <div class="builder-board">
            <MovesBoard start={start} moves={moves} color={color} arrows={next.map(([u]) => ({ uci: u, brush: chess.turn() === color ? 'green' : 'paleBlue' }))} boardTheme={boardTheme} coords={coords} />
          </div>
          <div class="builder-side">
            <p class="help">Recorre tus líneas hasta la posición desde la que quieres buscar respuestas del rival sin cubrir. Lo anterior no se analiza.</p>
            <p class="builder-moves" aria-label="Jugadas">
              <button type="button" class={`trim-move ${moves.length === 0 ? 'last' : ''}`} onClick={() => setMoves([])}>Inicio</button>
              {plies.map((p, i) => (
                <button type="button" class={`trim-move ${i === plies.length - 1 ? 'last' : ''}`} onClick={() => setMoves(moves.slice(0, i + 1))}>
                  {p.turn === 'w' || i === 0 ? p.label : p.label.slice(p.label.indexOf('...') + 3)}
                </button>
              ))}
            </p>
            <span class="field-label">{next.length ? 'Tus líneas siguen con' : 'Aquí termina la línea'}</span>
            <div class="door-next">
              {next.map(([u, label]) => <button type="button" class="trim-move" onClick={() => setMoves([...moves, u])}>{label}</button>)}
            </div>
            {isCurrent && <p class="builder-status gold">Ahora se analiza desde aquí.</p>}
          </div>
        </div>
        <div class="sheet-foot">
          <span class="row-actions">
            <button type="button" class="btn ghost" onClick={onClose}>Cancelar</button>
            {current?.manual && <button type="button" class="btn ghost" disabled={saving} onClick={async () => { setSaving(true); await onSet(null); setSaving(false); }}>Usar el tronco común</button>}
          </span>
          <button type="button" class="btn primary" disabled={saving || isCurrent || !next.length} onClick={async () => { setSaving(true); await onSet(posKey(chess)); setSaving(false); }}>Analizar desde aquí</button>
        </div>
      </div>
    </div>
  );
}
