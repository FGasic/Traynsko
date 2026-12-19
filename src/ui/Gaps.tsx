/**
 * Biblioteca › «Depuración del repertorio» and «Variantes no consideradas»: the opponent's replies the repertoire does
 * not cover, measured against master and Lichess games from the door on (the trunk all the lines share, or a position
 * the owner chooses). Brechas first (the reply is the most played, or more played than one the repertoire covers),
 * then grietas, each by reach; grey the ones that transpose back or that another repertoire covers. Everyone with
 * access sees the last «Depuración»; the owner and the master change the door, ignore replies and depurate.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Chess } from 'chess.js';
import type { Api } from 'chessground/api';
import type { Key } from 'chessground/types';
import type { CoverageSettings, Line, Repertoire } from '../../shared/types';
import { countGaps, DEP_RULES, depurationState, type Depuration, type DoorInfo, type Gap } from '../../shared/coverage';
import { moveLabel, posKey, START_FEN } from '../../shared/repertoire';
import type { CoveragePatch } from '../lib/api';
import { covLinesOf, pathText, planCoverage } from '../lib/coverage';
import { depProgress, type DepJob } from '../lib/depuration';
import { Board, cgColor, destsOf } from './Board';
import { MoveGuide } from './MoveGuide';
import { MiniBoard } from './NeteroScreen';
import { useEscape } from './OwnEditor';
import { plural } from './format';
import { Icon } from './parts';
import { gapsToPgn, saveFile } from '../lib/pgnOut';
import { describeQuery, indexGap, matchGap, parseGapQuery, type GapIndex } from '../lib/gapSearch';
import { openingNames } from '../lib/explorer';
import { tr, tx, locale, getLang } from '../lib/i18n';

const pct = (x: number) => (x >= 0.995 ? '100 %' : x < 0.01 ? '<1 %' : `${Math.round(x * 100)} %`);
const games = (n: number) => (n >= 10000 ? tr('{0} mil', Math.round(n / 1000)) : n.toLocaleString(locale()));
const day = (iso: string) => new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short' }).format(new Date(iso));
const SHOWN = 12;

/** «Depuración del repertorio»: its state, the button (everyone with access) and the progress of one running here. */
export function DepurationBar({ reps, settings, dep, job, onDepurate }: {
  reps: Repertoire[];
  settings: CoverageSettings;
  /** the last one (undefined: still loading) */
  dep: Depuration | null | undefined;
  /** the running one, if it is this repertoire's */
  job: DepJob | null;
  onDepurate?(): void;
}) {
  const lines = useMemo(() => covLinesOf(reps.filter((r) => r.lines.length > 0)), [reps, getLang()]);
  const st = dep === undefined ? null : depurationState(dep, lines, settings.doors);
  const running = !!job && (job.state === 'run' || job.state === 'saving');
  const text = !st ? tr('Cargando…')
    : st.state === 'none' ? tr('Sin depurar.')
    : st.state === 'ok' ? tr('Depurado el {0}.', day(dep!.at))
    : tr('Depurado el {0} · {1}.', day(dep!.at), [
      st.changed ? plural(st.changed, 'línea nueva o cambiada', 'líneas nuevas o cambiadas') : '',
      st.doorChanged ? tr('cambió desde dónde se analiza') : '',
      !st.changed && !st.doorChanged && st.incomplete ? (!dep!.coverage ? tr('Lichess no respondió entonces') : (dep!.rules ?? 1) < DEP_RULES ? tr('hay criterios nuevos de análisis') : tr('faltan los datos nuevos de las líneas (orden, teoría)')) : '',
    ].filter(Boolean).join(' · '));
  const upToDate = st?.state === 'ok';
  return (
    <section class={`panel dep-bar ${st?.state === 'pending' || st?.state === 'none' ? 'is-pending' : ''}`} aria-label={tr('Depuración del repertorio')}>
      <div class="dep-head">
        <div class="dep-id">
          <h2 class="section-title">{tr('Depuración del repertorio')}</h2>
          <p class="help">{text} {settings.canDepurate && !running && (upToDate
            ? tr('Está al día: se podrá volver a depurar cuando cambien sus líneas.')
            : settings.canEdit
              ? tr('Cuando termines de subir o cambiar líneas, depúralo: busca las variantes no consideradas y comprueba los órdenes indistintos. Mientras tanto puedes seguir usando Traynsko.')
              : tr('{0} para ver las variantes no consideradas y los órdenes indistintos al día. Mientras tanto puedes seguir usando Traynsko.', st?.state === 'none' ? tr('Depúralo') : tr('Hay cambios: depúralo')))}</p>
        </div>
        {settings.canDepurate && onDepurate && (
          <button type="button" class={`btn ${upToDate ? 'ghost' : 'primary'}`} disabled={running || upToDate || !st} onClick={onDepurate} title={upToDate ? tr('Sin cambios desde la última depuración') : undefined}>
            {running ? tr('Depurando…') : upToDate ? tr('Al día') : tr('Depuración del repertorio')}
          </button>
        )}
      </div>
      {running && job && (
        <div class="gaps-progress" role="status">
          <div class="spinner" />
          <span>
            {job.state === 'saving' ? tr('Guardando…')
              : job.cov.waiting ? tr('Lichess pide esperar un momento; sigue en un minuto…')
              : job.cov.queued ? tr('En cola: otra depuración está consultando Lichess; sigue en unos segundos…')
              : tr('Variantes: {0} · Orden indistinto: {1}', job.cov.finished ? tr('hechas') : job.th.done ? tr('teoría, {0} de {1}', job.th.done, job.th.total) : job.cov.follow ? tr('siguiendo transposiciones, {0} de {1}', job.cov.follow.done, job.cov.follow.total) : tr('{0} de {1} posiciones', job.cov.done, job.cov.total), job.ord.finished ? tr('hecho') : job.ord.replies ? tr('respuestas del rival, {0} de {1}', job.ord.replies.done, job.ord.replies.total) : tr('{0} de {1}', job.ord.done, job.ord.total))}
          </span>
          <span class="gaps-bar"><i style={{ width: `${depProgress(job) * 100}%` }} /></span>
        </div>
      )}
      {job && job.state === 'error' && <p class="notice bad">{job.error}</p>}
    </section>
  );
}

interface Props {
  reps: Repertoire[];
  settings: CoverageSettings;
  dep: Depuration | null | undefined;
  onSettings(patch: CoveragePatch): Promise<boolean>;
  /** the owner can add the answer to the repertoire (the master edits his from the Sala) */
  onAnswer?(gap: Gap): void;
  boardTheme: string;
  coords: boolean;
  toast(t: string, k?: 'info' | 'good' | 'bad'): void;
  /** the repertoire's name, for the downloaded PGN */
  title: string;
}

export function GapsPanel({ reps, settings, dep, onSettings, onAnswer, boardTheme, coords, toast, title }: Props) {
  const lines = useMemo(() => covLinesOf(reps.filter((r) => r.lines.length > 0)), [reps, getLang()]);
  const colors = useMemo(() => [...new Set(lines.map((l) => l.color))], [lines, getLang()]);
  const doors = settings.doors;
  const plan = useMemo(() => planCoverage(lines, doors), [lines, doors.w, doors.b, getLang()]);
  const canEdit = settings.canEdit;
  const ignored = useMemo(() => new Set(settings.ignored), [settings.ignored, getLang()]);
  const current = dep?.coverage ?? null;
  const gaps = current?.gaps ?? [];
  const main = gaps.filter((g) => (g.level === 'brecha' || g.level === 'grieta') && !ignored.has(g.id));
  const grey = gaps.filter((g) => (g.level === 'transpone' || g.level === 'elsewhere') && !ignored.has(g.id));
  const set = gaps.filter((g) => ignored.has(g.id));
  const counts = countGaps(gaps, ignored);
  const [all, setAll] = useState(false);
  // the search: a level, and a move, a name or a sequence of moves
  const [only, setOnly] = useState<'brecha' | 'grieta' | null>(null);
  const [query, setQuery] = useState('');
  const [names, setNames] = useState<Record<string, string> | null>(null);
  const q = useMemo(() => parseGapQuery(query), [query, getLang()]);
  useEffect(() => { if (q && !names) openingNames().then(setNames); }, [!!q]);
  const [door, setDoor] = useState<'w' | 'b' | null>(null);
  const [view, setView] = useState<Gap | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const chapters = useMemo(() => new Map(reps.map((r) => [r.id, r.name])), [reps, getLang()]);
  const manyChapters = reps.filter((r) => r.lines.length).length > 1;
  const index = useMemo(() => {
    if (!q) return null;
    const m = new Map<string, GapIndex>();
    for (const g of main) m.set(g.id, indexGap(g, names, g.repIds.map((id) => chapters.get(id) ?? '')));
    return m;
  }, [!!q, main, names, chapters, getLang()]);
  const filtering = !!q || !!only;
  const shown = filtering ? main.filter((g) => (!only || g.level === only) && (!q || matchGap(g, index!.get(g.id)!, q))) : main;
  const busyRef = useRef(false);

  async function ignore(g: Gap, on: boolean) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(g.id);
    const ok = await onSettings(on ? { ignore: g.id } : { restore: g.id });
    setBusy(null);
    busyRef.current = false;
    if (ok) toast(on ? tr('{0} ignorada: ya no cuenta.', g.label) : tr('{0} vuelve a la lista.', g.label));
  }

  /** The brechas, the grietas, both or the search's results (not the ignored ones) as a PGN database, one game each. */
  function exportPgn(level: 'brecha' | 'grieta' | 'found' | null) {
    const list = level === 'found' ? shown : main.filter((g) => !level || g.level === level);
    if (!list.length) return;
    const what = level === 'brecha' ? tr('brechas') : level === 'grieta' ? tr('grietas') : level === 'found' ? tr('búsqueda') : tr('brechas y grietas');
    const safe = title.replace(/[^\p{L}\p{N} _.-]/gu, '').trim() || tr('Repertorio');
    saveFile(`${safe} - ${what}.pgn`, gapsToPgn(list, title));
    toast(tr('{0} en el PGN: {1}.', plural(list.length, 'partida', 'partidas'), what), 'good');
  }

  const row = (g: Gap, i: number) => {
    const cov = g.covered.map((c) => `${c.label}${c.share !== null ? ` (${pct(c.share)})` : ''}`).join(', ');
    const first = i === 0 && !filtering && g.level === 'brecha' && !ignored.has(g.id);
    return (
      <li class={`gap-row ${g.level} ${first ? 'first' : ''} ${ignored.has(g.id) ? 'is-ignored' : ''}`} key={g.id}>
        <button type="button" class="gap-board" onClick={() => setView(g)} title={tr('Ver en el tablero')} aria-label={tr('Ver {0} en el tablero', g.label)}>
          <MiniBoard fen={g.fen} color={g.color} mark={g.uci} />
        </button>
        <div class="gap-text">
          <span class="gap-head">
            <span class={`gap-tag ${g.level}`}>{g.level === 'brecha' ? tr('Brecha') : g.level === 'grieta' ? tr('Grieta') : g.level === 'transpone' ? tr('Transpone') : tr('Cubierta')}</span>
            <b class="gap-move">{g.label}</b>
            {first && <span class="gap-first">{tr('prioridad')}</span>}
            {g.thin && <span class="gap-thin" title={tr('La posición tiene pocas partidas en las bases: el porcentaje es orientativo')}>{tr('pocas partidas')}</span>}
          </span>
          {g.labels.length > 0 && <span class="gap-path">{tr('tras {0}', pathText(g.labels.slice(Math.max(0, g.doorAt - 1))))}</span>}
          <span class="gap-stats">
            {!!g.masters?.games && <span>{tx('Maestros {0} · {1}', <b>{pct(g.masters.share)}</b>, games(g.masters.games))} {g.masters.games === 1 ? tr('partida') : tr('partidas')}</span>}
            {!!g.lichess?.games && <span>{tx('Lichess {0} · {1}', <b>{pct(g.lichess.share)}</b>, games(g.lichess.games))} {g.lichess.games === 1 ? tr('partida') : tr('partidas')}</span>}
          </span>
          {g.level === 'elsewhere' ? <span class="gap-cov">{tr('Está en el repertorio «{0}».', g.where ?? '')}</span>
            : g.level === 'transpone' ? <span class="gap-cov">{g.via ? (g.open?.length ? tx('Vuelve a tu repertorio con {0}; salvo {1}, en la lista.', <b>{g.via}</b>, g.open.join(', ')) : tx('Vuelve a tu repertorio con {0}.', <b>{g.via}</b>)) : tr('Con las jugadas del repertorio vuelve a una posición suya en pocas jugadas.')}</span>
            : cov && <span class="gap-cov">{g.level === 'brecha' && g.covered.every((c) => (c.share ?? 0) < g.share) ? tr('Cubre {0}: juegan más esta.', cov) : tr('Cubre {0}.', cov)}</span>}
          {manyChapters && <span class="gap-chap">{g.repIds.map((id) => chapters.get(id)).filter(Boolean).join(' · ')}</span>}
        </div>
        <div class="gap-actions">
          {onAnswer && canEdit && !ignored.has(g.id) && (g.level === 'brecha' || g.level === 'grieta') && <button type="button" class={`btn small ${g.level === 'brecha' ? 'primary' : 'ghost'}`} onClick={() => onAnswer(g)}>{tr('Añadir respuesta')}</button>}
          <button type="button" class="btn ghost small" onClick={() => setView(g)}>{tr('Ver')}</button>
          {canEdit && (g.level === 'brecha' || g.level === 'grieta' || ignored.has(g.id)) && (
            <button type="button" class="btn ghost small" disabled={busy === g.id} onClick={() => ignore(g, !ignored.has(g.id))}>{ignored.has(g.id) ? tr('Restaurar') : tr('Ignorar')}</button>
          )}
        </div>
      </li>
    );
  };

  const doorText = (d: DoorInfo) => {
    if (!d.key) return <>{tr('Con una sola línea no hay tronco común')}{canEdit ? <>: <button type="button" class="link" onClick={() => setDoor(d.color)}>{tr('marca desde dónde analizar')}</button></> : ''}.</>;
    const where = d.labels.length ? tr('tras {0}', d.labels[d.labels.length - 1]) : tr('desde la posición inicial');
    return (
      <>
        {colors.length > 1 && <>{d.color === 'w' ? tr('Blancas') : tr('Negras')}: </>}
        {tr('Analiza {0}', where)} <span class="hint-text">({d.manual ? tr('elegido por el dueño') : tr('donde las líneas empiezan a separarse')})</span>
        {d.lost && <span class="hint-text"> {tr('· la posición elegida ya no está en las líneas')}</span>}
        {canEdit && <>{' · '}<button type="button" class="link" onClick={() => setDoor(d.color)}>{tr('Cambiar')}</button></>}
      </>
    );
  };

  return (
    <section class="panel gaps" aria-label={tr('Variantes no consideradas')}>
      <div class="gaps-top">
        <div class="gaps-title">
          <h2 class="section-title">{tr('Variantes no consideradas')}</h2>
          <p class="help">{tr('Respuestas del rival que el repertorio no cubre, comparado con partidas de maestros y de jugadores de Lichess.')}</p>
        </div>
        {current && (
          <div class="gaps-pills" aria-live="polite">
            {counts.brechas > 0 && <button type="button" class={`gap-pill brecha ${only === 'brecha' ? 'on' : ''}`} aria-pressed={only === 'brecha'} title={only === 'brecha' ? tr('Ver todas') : tr('Ver solo las brechas')} onClick={() => setOnly(only === 'brecha' ? null : 'brecha')}>{plural(counts.brechas, 'brecha', 'brechas')}</button>}
            {counts.grietas > 0 && <button type="button" class={`gap-pill grieta ${only === 'grieta' ? 'on' : ''}`} aria-pressed={only === 'grieta'} title={only === 'grieta' ? tr('Ver todas') : tr('Ver solo las grietas')} onClick={() => setOnly(only === 'grieta' ? null : 'grieta')}>{plural(counts.grietas, 'grieta', 'grietas')}</button>}
            {!counts.brechas && !counts.grietas && <span class="gap-pill ok">{tr('Sin brechas')}</span>}
          </div>
        )}
      </div>

      {plan.doors.map((d) => <p class="gaps-door" key={d.color}>{doorText(d)}</p>)}

      {dep === null && <p class="hint-text">{settings.canDepurate ? tr('Aún no se ha depurado: pulsa «Depuración del repertorio».') : tr('El repertorio aún no se ha depurado.')}</p>}
      {current && (
        <>
          {main.length > 0 && (
            <div class="gaps-search">
              <div class="lm-search">
                <Icon name="search" size={18} />
                <input
                  id="gaps-query" class="input" type="search" value={query} autocomplete="off" spellcheck={false} enterkeyhint="search"
                  placeholder={tr('Busca: Ae2 · Botvinnik · d4 Cf6 c4 g6 Cc3 d5 h4')} aria-label={tr('Buscar brechas y grietas por jugada, variante o secuencia')}
                  onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
                  onKeyDown={(e) => { if (e.key === 'Escape') setQuery(''); }}
                />
                {query && <button type="button" class="icon-btn lm-clear" aria-label={tr('Borrar búsqueda')} onClick={() => setQuery('')}><Icon name="x" size={18} /></button>}
              </div>
              {filtering && (
                <p class="gaps-found hint-text" aria-live="polite">
                  {[q ? describeQuery(q) : '', only === 'brecha' ? tr('solo brechas') : only === 'grieta' ? tr('solo grietas') : ''].filter(Boolean).join(' · ')}
                  {' · '}{shown.length === 0 ? tr('ninguna') : plural(shown.length, 'variante', 'variantes')}
                  {q && !names && tr(' · cargando nombres…')}
                </p>
              )}
            </div>
          )}
          {main.length === 0 ? (
            current.analysed > 0 && <p class="notice good">{tr('El repertorio cubre todas las respuestas relevantes desde donde se analiza.')}</p>
          ) : shown.length > 0 && (
            <ul class="gap-list">{(all ? shown : shown.slice(0, SHOWN)).map(row)}</ul>
          )}
          {shown.length > SHOWN && <button type="button" class="btn ghost small gaps-more" onClick={() => setAll(!all)}>{all ? tr('Ver menos') : tr('Ver todas ({0})', shown.length)}</button>}
          {main.length > 0 && (
            <div class="gaps-export" role="group" aria-label={tr('Descargar en PGN')}>
              <span>{tr('Descargar PGN')}</span>
              {counts.brechas > 0 && <button type="button" class="btn ghost small" onClick={() => exportPgn('brecha')}><Icon name="download" size={16} />{tr('Brechas')}</button>}
              {counts.grietas > 0 && <button type="button" class="btn ghost small" onClick={() => exportPgn('grieta')}><Icon name="download" size={16} />{tr('Grietas')}</button>}
              {counts.brechas > 0 && counts.grietas > 0 && <button type="button" class="btn ghost small" onClick={() => exportPgn(null)}><Icon name="download" size={16} />{tr('Todas')}</button>}
              {filtering && shown.length > 0 && <button type="button" class="btn ghost small" onClick={() => exportPgn('found')}><Icon name="download" size={16} />{tr('Esta búsqueda ({0})', shown.length)}</button>}
            </div>
          )}
          {grey.length > 0 && <Fold title={tr('Transponen o están en otro repertorio ({0})', grey.length)}>{() => <ul class="gap-list">{grey.map(row)}</ul>}</Fold>}
          {set.length > 0 && <Fold title={tr('Ignoradas ({0})', set.length)}>{() => <ul class="gap-list">{set.map(row)}</ul>}</Fold>}
          <p class="gaps-foot hint-text">
            {plural(current.analysed, 'posición analizada', 'posiciones analizadas')}
            {current.withoutData > 0 && <> {tr('· {0} con muy pocas partidas', current.withoutData)}</>}
            {current.truncated && <> {tr('· solo las más cercanas al punto de partida')}</>}
            {dep && <> {dep.by ? tr('· depurado el {0} por {1}', day(dep.at), dep.by) : tr('· depurado el {0}', day(dep.at))}</>}
          </p>
        </>
      )}

      {door && (
        <DoorSheet color={door} reps={reps} current={plan.doors.find((d) => d.color === door) ?? null}
          onClose={() => setDoor(null)} boardTheme={boardTheme} coords={coords}
          onSet={async (key) => { const ok = await onSettings({ door: { color: door, key } }); if (ok) { setDoor(null); toast(tr('Se aplicará en la próxima depuración.')); } }} />
      )}
      {view && <GapSheet gap={view} reps={reps} onClose={() => setView(null)} onAnswer={onAnswer && canEdit && !ignored.has(view.id) ? () => { const g = view; setView(null); onAnswer(g); } : undefined} boardTheme={boardTheme} coords={coords} />}
    </section>
  );
}

/** A folded list, drawn only once opened (a long one costs nothing while closed). */
function Fold({ title, children }: { title: string; children: () => preact.ComponentChildren }) {
  const [open, setOpen] = useState(false);
  return (
    <details class="gaps-fold" onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>{title}</summary>
      {open && children()}
    </details>
  );
}

/** The opening line of an answer: the way to the position, and the opponent's reply. */
export function answerLine(g: Gap): Line {
  return { id: 'gap', event: '', white: '', black: '', ...(g.start !== START_FEN ? { fen: g.start } : {}), uci: [...g.path, g.uci].join(' ') };
}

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
  const { chess, plies } = useMemo(() => play(start, moves), [start, moves.join(' '), getLang()]);
  // the board keeps its first config: its move handler reads the latest position from here
  const now = useRef({ chess, onMove });
  now.current = { chess, onMove };
  useEffect(() => {
    const api = cg.current;
    if (!api) return;
    const last = plies[plies.length - 1];
    const turn = cgColor(chess.turn());
    api.set({
      fen: chess.fen(), orientation: cgColor(color), turnColor: turn,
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
  const base = useMemo(() => [...gap.path, gap.uci], [gap.id, getLang()]);
  const [moves, setMoves] = useState<string[]>(base);
  const { chess, plies } = useMemo(() => play(gap.start, moves), [moves.join(' '), getLang()]);
  // what the repertoire plays in the position on the board (usually nothing, past the reply)
  const known = useMemo(() => knownMoves(reps.filter((r) => r.color === gap.color).flatMap((r) => r.lines)), [reps, gap.color, getLang()]);
  const covered = useMemo(() => new Map([...(known.get(posKey(chess))?.keys() ?? [])].map((u) => [u, 1])), [known, moves.join(' '), getLang()]);
  const shown = plies.slice(gap.doorAt);
  return (
    <div class="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div class="sheet gate xwide import-sheet" role="dialog" aria-label={tr('Variante no considerada: {0}', gap.label)}>
        <div class="gate-head">
          <span class={`gap-tag big ${gap.level}`}>{gap.level === 'brecha' ? tr('Brecha') : gap.level === 'grieta' ? tr('Grieta') : gap.level === 'transpone' ? tr('Transpone') : tr('Cubierta')}</span>
          <div><span class="eyebrow">{tr('Variante no considerada')}</span><h2>{gap.label}</h2></div>
        </div>
        <div class="gate-body builder">
          <div class="builder-board">
            <MovesBoard start={gap.start} moves={moves} color={gap.color} arrows={[...covered.keys()].map((u) => ({ uci: u, brush: chess.turn() === gap.color ? 'green' : 'paleBlue' }))}
              onMove={(u) => setMoves((m) => [...m, u])} boardTheme={boardTheme} coords={coords} />
          </div>
          <div class="builder-side">
            <p class="builder-moves" aria-label={tr('Jugadas')}>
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
            <button type="button" class="btn ghost" onClick={onClose}>{tr('Cerrar')}</button>
            <button type="button" class="btn ghost" disabled={moves.length <= base.length} onClick={() => setMoves(moves.slice(0, -1))}>{tr('Deshacer')}</button>
          </span>
          {onAnswer && <button type="button" class="btn primary" onClick={onAnswer}>{tr('Añadir respuesta')}</button>}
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
  const lines = useMemo(() => reps.filter((r) => r.color === color).flatMap((r) => r.lines), [reps, color, getLang()]);
  const start = current?.start ?? lines[0]?.fen ?? START_FEN;
  const [moves, setMoves] = useState<string[]>(() => current?.path ?? []);
  const [saving, setSaving] = useState(false);
  /** for each position, the moves the repertoire plays from it */
  const known = useMemo(() => knownMoves(lines, start), [lines, start, getLang()]);
  const { chess, plies } = useMemo(() => play(start, moves), [start, moves.join(' '), getLang()]);
  const here = known.get(posKey(chess));
  const next = here ? [...here.entries()] : [];
  const isCurrent = !!current?.key && posKey(chess) === current.key;
  return (
    <div class="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div class="sheet gate xwide import-sheet" role="dialog" aria-label={tr('Desde dónde analizar')}>
        <div class="gate-head"><div><span class="eyebrow">{tr('Variantes no consideradas')}</span><h2>{tr('Desde dónde analizar')}</h2></div></div>
        <div class="gate-body builder">
          <div class="builder-board">
            <MovesBoard start={start} moves={moves} color={color} arrows={next.map(([u]) => ({ uci: u, brush: chess.turn() === color ? 'green' : 'paleBlue' }))} boardTheme={boardTheme} coords={coords} />
          </div>
          <div class="builder-side">
            <p class="help">{tr('Recorre tus líneas hasta la posición desde la que quieres buscar respuestas del rival sin cubrir. Lo anterior no se analiza.')}</p>
            <p class="builder-moves" aria-label={tr('Jugadas')}>
              <button type="button" class={`trim-move ${moves.length === 0 ? 'last' : ''}`} onClick={() => setMoves([])}>{tr('Inicio')}</button>
              {plies.map((p, i) => (
                <button type="button" class={`trim-move ${i === plies.length - 1 ? 'last' : ''}`} onClick={() => setMoves(moves.slice(0, i + 1))}>
                  {p.turn === 'w' || i === 0 ? p.label : p.label.slice(p.label.indexOf('...') + 3)}
                </button>
              ))}
            </p>
            <span class="field-label">{next.length ? tr('Tus líneas siguen con') : tr('Aquí termina la línea')}</span>
            <div class="door-next">
              {next.map(([u, label]) => <button type="button" class="trim-move" onClick={() => setMoves([...moves, u])}>{label}</button>)}
            </div>
            {isCurrent && <p class="builder-status gold">{tr('Ahora se analiza desde aquí.')}</p>}
          </div>
        </div>
        <div class="sheet-foot">
          <span class="row-actions">
            <button type="button" class="btn ghost" onClick={onClose}>{tr('Cancelar')}</button>
            {current?.manual && <button type="button" class="btn ghost" disabled={saving} onClick={async () => { setSaving(true); await onSet(null); setSaving(false); }}>{tr('Usar el tronco común')}</button>}
          </span>
          <button type="button" class="btn primary" disabled={saving || isCurrent || !next.length} onClick={async () => { setSaving(true); await onSet(posKey(chess)); setSaving(false); }}>{tr('Analizar desde aquí')}</button>
        </div>
      </div>
    </div>
  );
}
