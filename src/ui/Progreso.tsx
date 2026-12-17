/**
 * Progreso (fase 3): the trend of Netero's nota, the Level of the Campaign and the calendar of days with activity.
 * The charts are plain SVG: a point is picked by tapping its column (or with the arrow keys), and what it says is
 * written below the chart.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { CAMPAIGN, streakToday, type CampaignState, type CampaignView } from '../../shared/campaign';
import { localDay, notaText, type NeteroDevice, type NeteroLog } from '../../shared/netero';
import { PROGRESS, calendarDays, chartMissing, habitCounts, habitDays, levelTrend, timedPoints, trendPoints, trendScopes, type HabitKind, type TrendPoint, type TrendScope } from '../../shared/progress';
import type { NeteroRecord, SessionEntry } from '../../shared/netero';
import type { NeteroResult } from '../lib/api';
import { fmtDuration, fmtSec } from '../lib/netero';
import type { Repertoire } from '../../shared/types';
import { fmtDay, plural } from './format';

/* ---------------- a small line chart ---------------- */

interface ChartSeries { id: string; cls: string; values: number[] }
interface ChartProps {
  series: ChartSeries[];
  yMin: number;
  yMax: number;
  ticks: number[];
  /** a vertical line between point i − 1 and point i */
  vlines?: number[];
  /** a mark over point i of a series */
  marks?: { s: number; i: number; cls: string }[];
  /** horizontal reference lines */
  refs?: { y: number; label: string }[];
  /** the first and last x labels */
  xLabels: [string, string];
  /** how a y label is written (default: as is) */
  fmtTick?: (v: number) => string;
  picked: number;
  onPick(i: number): void;
  label: string;
}

const CH = 176, PL = 38, PR = 12, PT = 12, PB = 24;

/** The width of an element in pixels, kept up to date: the charts draw at that size so their text stays readable. */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(640);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const set = () => setW(Math.max(260, Math.round(el.clientWidth)));
    set();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

function LineChart({ series, yMin, yMax, ticks, vlines = [], marks = [], refs = [], xLabels, picked, onPick, label, fmtTick = String }: ChartProps) {
  const [box, CW] = useWidth();
  const n = series[0]?.values.length ?? 0;
  if (n === 0) return null;
  const span = CW - PL - PR;
  const x = (i: number) => (n === 1 ? PL + span / 2 : PL + (i * span) / (n - 1));
  const y = (v: number) => PT + (1 - (v - yMin) / (yMax - yMin || 1)) * (CH - PT - PB);
  const step = n === 1 ? span : span / (n - 1);
  const key = (e: KeyboardEvent) => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); onPick(Math.max(0, picked - 1)); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); onPick(Math.min(n - 1, picked + 1)); }
  };
  return (
    <div class="pg-chartbox" ref={box}>
    <svg class="pg-chart" width={CW} height={CH} viewBox={`0 0 ${CW} ${CH}`} role="img" aria-label={label} tabIndex={0} onKeyDown={key}>
      {ticks.map((t) => (
        <g>
          <line class="pg-grid" x1={PL} x2={CW - PR} y1={y(t)} y2={y(t)} />
          <text class="pg-tick" x={PL - 6} y={y(t) + 4} text-anchor="end">{fmtTick(t)}</text>
        </g>
      ))}
      {refs.map((r) => (
        <g>
          <line class="pg-ref" x1={PL} x2={CW - PR} y1={y(r.y)} y2={y(r.y)} />
          <text class="pg-reflabel" x={CW - PR - 2} y={y(r.y) - 4} text-anchor="end">{r.label}</text>
        </g>
      ))}
      {vlines.map((i) => <line class="pg-change" x1={(x(i - 1) + x(i)) / 2} x2={(x(i - 1) + x(i)) / 2} y1={PT} y2={CH - PB} />)}
      <line class="pg-pick" x1={x(picked)} x2={x(picked)} y1={PT} y2={CH - PB} />
      {series.map((s) => <polyline class={`pg-line ${s.cls}`} points={s.values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')} />)}
      {series.map((s) => <circle class={`pg-dot ${s.cls}`} cx={x(picked)} cy={y(s.values[picked])} r={4} />)}
      {marks.map((m) => <circle class={`pg-mark ${m.cls}`} cx={x(m.i)} cy={y(series[m.s].values[m.i])} r={n > 60 ? 2.5 : 4.5} />)}
      <text class="pg-xlab" x={PL} y={CH - 6} text-anchor="start">{xLabels[0]}</text>
      <text class="pg-xlab" x={CW - PR} y={CH - 6} text-anchor="end">{xLabels[1]}</text>
      {Array.from({ length: n }, (_, i) => (
        <rect class="pg-hit" x={Math.max(PL - 4, x(i) - step / 2)} width={step} y={PT} height={CH - PT - PB} onPointerDown={() => onPick(i)} />
      ))}
    </svg>
    </div>
  );
}

/** Three y labels from `lo` to `hi`, the middle one rounded to a multiple of `unit`. */
const threeTicks = (lo: number, hi: number, unit: number) => [lo, Math.round((lo + hi) / 2 / unit) * unit, hi];

/* ---------------- Netero's trend ---------------- */

const DEVICE_NAME: Record<NeteroDevice, string> = { pc: 'PC', movil: 'Móvil' };

function TrendBlock({ log, reps }: { log: NeteroLog | null; reps: Repertoire[] }) {
  const scopes = useMemo(() => trendScopes(log?.sessions ?? []), [log]);
  const [scopeKey, setScopeKey] = useState('');
  const [device, setDevice] = useState<'all' | NeteroDevice>('all');
  const [withP, setWithP] = useState(false);
  const [withR, setWithR] = useState(false);
  // what the chart shows: the nota, or the real time per move (R stops moving below 2 s per move)
  const [metric, setMetric] = useState<'nota' | 'time'>('nota');
  const [picked, setPicked] = useState<number | null>(null);

  const keyOf = (s: TrendScope) => `${s.kind}:${s.id}`;
  const nameOf = (s: TrendScope) => (s.kind === 'world' ? 'Repertorio completo' : reps.find((r) => r.id === s.id)?.name ?? 'Capítulo');
  const active = scopes.find((s) => keyOf(s) === scopeKey) ?? scopes.find((s) => s.kind === 'world') ?? scopes[0] ?? null;

  const every = useMemo(() => (log && active ? trendPoints(log.sessions, active, 'all') : []), [log, active]);
  const devices = (['pc', 'movil'] as NeteroDevice[]).filter((d) => every.some((p) => p.device === d));
  const dev = devices.length > 1 ? device : 'all';
  const all = useMemo(() => (log && active ? trendPoints(log.sessions, active, dev) : []), [log, active, dev]);
  const pts = metric === 'time' ? timedPoints(all) : all;
  const secs = (ms: number) => fmtSec(ms).replace(' s', '');

  return (
    <div class="pg-block">
      <div class="pg-head">
        <span class="eyebrow">Tendencia de Netero</span>
        {pts.length > 0 && (metric === 'nota'
          ? <span class="atlas-small">{plural(pts.length, 'sesión', 'sesiones')} · mejor {notaText(Math.max(...pts.map((p) => p.nota)))} · última {notaText(pts[pts.length - 1].nota)}</span>
          : <span class="atlas-small">{plural(pts.length, 'sesión', 'sesiones')} · mejor {secs(Math.min(...pts.map((p) => p.meanMs!)))} s/jug · última {secs(pts[pts.length - 1].meanMs!)} s/jug</span>)}
      </div>
      {!log && <div class="loading"><div class="spinner small" />Cargando…</div>}
      {log && !active && <p class="help">Aún no hay sesiones completas. Un Netero del repertorio entero (o de un capítulo) con todas las líneas activas dibuja aquí tu nota.</p>}
      {log && active && (
        <>
          <div class="pg-chips">
            {scopes.length > 1 && (
              <span class="pg-group" role="group" aria-label="Alcance">
                {scopes.map((s) => (
                  <button type="button" class={`atlas-chip small ${keyOf(s) === keyOf(active) ? 'on' : ''}`} aria-pressed={keyOf(s) === keyOf(active)} onClick={() => { setScopeKey(keyOf(s)); setPicked(null); }}>{nameOf(s)}</button>
                ))}
              </span>
            )}
            {devices.length > 1 && (
              <span class="pg-group" role="group" aria-label="Dispositivo" title="Los tiempos no son comparables entre móvil y PC">
                {(['all', ...devices] as ('all' | NeteroDevice)[]).map((d) => (
                  <button type="button" class={`atlas-chip small ${dev === d ? 'on' : ''}`} aria-pressed={dev === d} onClick={() => { setDevice(d); setPicked(null); }}>{d === 'all' ? 'Todos' : DEVICE_NAME[d]}</button>
                ))}
              </span>
            )}
            <span class="pg-group" role="group" aria-label="Qué se dibuja">
              <button type="button" class={`atlas-chip small ${metric === 'nota' ? 'on' : ''}`} aria-pressed={metric === 'nota'} onClick={() => { setMetric('nota'); setPicked(null); }}>Nota</button>
              <button type="button" class={`atlas-chip small ${metric === 'time' ? 'on' : ''}`} aria-pressed={metric === 'time'} onClick={() => { setMetric('time'); setPicked(null); }}
                title="Tiempo medio por jugada: sigue bajando aunque el ritmo ya esté al 100 %">Tiempo · s/jug</button>
            </span>
            {metric === 'nota' && (
              <span class="pg-group" role="group" aria-label="Series">
                <button type="button" class={`atlas-chip small ${withP ? 'on' : ''}`} aria-pressed={withP} onClick={() => setWithP(!withP)} title="Precisión: jugadas acertadas a la primera">+ P · precisión</button>
                <button type="button" class={`atlas-chip small ${withR ? 'on' : ''}`} aria-pressed={withR} onClick={() => setWithR(!withR)} title="Ritmo: lo rápido que respondes (llega al 100 % por debajo de 2 s por jugada)">+ R · ritmo</button>
              </span>
            )}
          </div>
          {chartMissing(pts.length) > 0
            ? <p class="help">{nameOf(active)}: {plural(pts.length, 'sesión', 'sesiones')}{metric === 'time' ? ' con tiempo por jugada' : ''}. Faltan {plural(chartMissing(pts.length), 'sesión completa', 'sesiones completas')} para dibujar la curva.</p>
            : metric === 'nota'
              ? <TrendChart pts={pts} withP={withP} withR={withR} picked={picked} onPick={setPicked} name={nameOf(active)} />
              : <TimeChart pts={pts} picked={picked} onPick={setPicked} name={nameOf(active)} />}
        </>
      )}
    </div>
  );
}

function TrendChart({ pts, withP, withR, picked, onPick, name }: { pts: ReturnType<typeof trendPoints>; withP: boolean; withR: boolean; picked: number | null; onPick(i: number): void; name: string }) {
  const at = Math.min(picked ?? pts.length - 1, pts.length - 1);
  const p = pts[at];
  const series: ChartSeries[] = [{ id: 'nota', cls: 'nota', values: pts.map((q) => q.nota) }];
  if (withP) series.push({ id: 'p', cls: 'p', values: pts.map((q) => q.precision * 100) });
  if (withR) series.push({ id: 'r', cls: 'r', values: pts.map((q) => q.ritmo * 100) });
  const marks = pts.flatMap((q, i) => (q.record ? [{ s: 0, i, cls: 'rec' }] : []));
  const vlines = pts.flatMap((q, i) => (q.change ? [i] : []));
  return (
    <>
      <LineChart
        series={series} yMin={0} yMax={100} ticks={[0, 50, 100]} vlines={vlines} marks={marks}
        xLabels={[fmtDay(pts[0].day), fmtDay(pts[pts.length - 1].day)]} picked={at} onPick={onPick}
        label={`${name}: nota de ${pts.length} sesiones, de ${notaText(pts[0].nota)} a ${notaText(pts[pts.length - 1].nota)}`}
      />
      <p class="pg-readout" aria-live="polite">
        <b>{fmtDay(p.day)}</b> · {DEVICE_NAME[p.device]} · nota <b>{notaText(p.nota)}</b> · P {Math.round(p.precision * 100)} % · R {Math.round(p.ritmo * 100)} %
        {p.record && <span class="pg-tag rec"> · récord</span>}
        {p.change && <span class="pg-tag"> · el contenido cambió</span>}
      </p>
      <p class="pg-key">
        <span><i class="pg-sw ring" />récord de esa versión</span>
        {vlines.length > 0 && <span><i class="pg-sw cut" />el contenido cambió</span>}
        <span>Solo cuentan sesiones completas con todas las líneas activas.</span>
      </p>
    </>
  );
}

/** The real time per move, session after session: lower is better. */
function TimeChart({ pts, picked, onPick, name }: { pts: TrendPoint[]; picked: number | null; onPick(i: number): void; name: string }) {
  const at = Math.min(picked ?? pts.length - 1, pts.length - 1);
  const p = pts[at];
  const vals = pts.map((q) => q.meanMs! / 1000);
  // whole seconds on top, so the middle mark is a round number too (0,5 s steps)
  const hi = Math.max(1, Math.ceil(Math.max(...vals) * 1.15));
  const s1 = (x: number) => x.toFixed(1).replace('.', ',');
  const marks = pts.flatMap((q, i) => (q.fastest ? [{ s: 0, i, cls: 'rec' }] : []));
  const vlines = pts.flatMap((q, i) => (q.change ? [i] : []));
  return (
    <>
      <LineChart
        series={[{ id: 'time', cls: 'time', values: vals }]} yMin={0} yMax={hi} ticks={[0, hi / 2, hi]} fmtTick={s1} vlines={vlines} marks={marks}
        refs={[{ y: 2, label: 'R al 100 %' }].filter((r) => r.y < hi)}
        xLabels={[fmtDay(pts[0].day), fmtDay(pts[pts.length - 1].day)]} picked={at} onPick={onPick}
        label={`${name}: segundos por jugada en ${pts.length} sesiones, de ${s1(vals[0])} a ${s1(vals[vals.length - 1])}`}
      />
      <p class="pg-readout" aria-live="polite">
        <b>{fmtDay(p.day)}</b> · {DEVICE_NAME[p.device]} · <b>{s1(p.meanMs! / 1000)} s</b> por jugada · nota {notaText(p.nota)}
        {p.fastest && <span class="pg-tag rec"> · tu mejor tiempo</span>}
        {p.change && <span class="pg-tag"> · el contenido cambió</span>}
      </p>
      <p class="pg-key">
        <span><i class="pg-sw ring" />mejor tiempo de esa versión</span>
        <span>Por debajo de la línea de 2 s el ritmo ya cuenta al 100 %: la nota no lo refleja, esta curva sí.</span>
      </p>
    </>
  );
}

/* ---------------- the end of a session: this attempt against the previous one and the record ---------------- */

type Better = 'up' | 'down';
/**
 * A difference as the table writes it, and whether it is an improvement. Both values are rounded to `unit` first,
 * as the table shows them, so «1,3» against «1,2» never reads as «=».
 */
function delta(now: number, then: number | null | undefined, better: Better, fmt: (abs: number) => string, unit: number): { text: string; cls: string } | null {
  if (then === null || then === undefined || !isFinite(then)) return null;
  const r = (v: number) => Math.round(v / unit) * unit;
  const d = r(now) - r(then);
  if (Math.abs(d) < unit / 2) return { text: '=', cls: 'same' };
  const good = better === 'up' ? d > 0 : d < 0;
  return { text: `${d > 0 ? '+' : '−'}${fmt(Math.abs(d))}`, cls: good ? 'good' : 'bad' };
}

/** A few points, drawn small: the latest sessions of this scope on this device, this one last. */
function Sparkline({ values, line, label }: { values: number[]; line: number | null; label: string }) {
  const H = 46, P = 5;
  const W = 280;
  const lo = Math.min(...values, line ?? Infinity), hi = Math.max(...values, line ?? -Infinity);
  const y = (v: number) => (hi === lo ? H / 2 : P + (1 - (v - lo) / (hi - lo)) * (H - 2 * P));
  const x = (i: number) => (values.length === 1 ? W / 2 : P + (i * (W - 2 * P)) / (values.length - 1));
  return (
    <svg class="pg-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={label}>
      {line !== null && <line class="pg-ref" x1={0} x2={W} y1={y(line)} y2={y(line)} vector-effect="non-scaling-stroke" />}
      <polyline class="pg-line nota" points={values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')} vector-effect="non-scaling-stroke" />
    </svg>
  );
}

/**
 * This session against the previous one (same scope, content and device) and against the record it had to beat:
 * the nota, the time per move and the total time. Then the latest sessions, small.
 */
export function SessionCompare({ nota, meanMs, totalMs, device, result }: { nota: number; meanMs: number; totalMs: number; device: NeteroDevice; result: NeteroResult }) {
  const trend: SessionEntry[] = result.trend ?? [];
  const prevS = trend.length >= 2 ? trend[trend.length - 2] : null;
  // the record this session had to beat: the one it replaced, or the one still standing
  const best: NeteroRecord | null = result.isRecord ? result.prev : result.record;
  if (!prevS && !best) return null;
  const bestMean = best && best.nodes > 0 ? best.thinkMs / best.nodes : null;
  const secs = (ms: number) => fmtSec(ms).replace(' s', '');
  const rows: { name: string; now: string; prev: string; best: string; dp: ReturnType<typeof delta>; db: ReturnType<typeof delta> }[] = [
    {
      name: 'Nota', now: notaText(nota), prev: prevS ? notaText(prevS.nota) : '—', best: best ? notaText(best.nota) : '—',
      dp: prevS ? delta(nota, prevS.nota, 'up', (a) => notaText(a), 1) : null, db: best ? delta(nota, best.nota, 'up', (a) => notaText(a), 1) : null,
    },
    {
      name: 's/jug', now: secs(meanMs), prev: prevS?.meanMs !== undefined && prevS ? secs(prevS.meanMs) : '—', best: bestMean !== null ? secs(bestMean) : '—',
      dp: prevS ? delta(meanMs, prevS.meanMs, 'down', (a) => secs(a), 100) : null, db: delta(meanMs, bestMean, 'down', (a) => secs(a), 100),
    },
    {
      name: 'Tiempo', now: fmtDuration(totalMs), prev: prevS ? fmtDuration(prevS.totalMs) : '—', best: best ? fmtDuration(best.totalMs) : '—',
      dp: prevS ? delta(totalMs, prevS.totalMs, 'down', fmtDuration, 1000) : null, db: best ? delta(totalMs, best.totalMs, 'down', fmtDuration, 1000) : null,
    },
  ];
  const cell = (v: string, d: ReturnType<typeof delta>) => <td>{v}{d && <small class={`pg-delta ${d.cls}`}>{d.text}</small>}</td>;
  const notas = trend.map((s) => s.nota);
  const recNow = result.record?.nota ?? null;
  return (
    <div class="pg-compare">
      <table class="pg-table">
        <thead>
          <tr>
            <th scope="col" />
            <th scope="col">Hoy</th>
            <th scope="col" title={`Tu sesión anterior de este alcance en ${DEVICE_NAME[device]}`}>Anterior</th>
            <th scope="col" title={best ? `El récord que había que batir (${DEVICE_NAME[best.device]}, ${fmtDay(best.date.slice(0, 10))})` : undefined}>{result.isRecord ? 'Récord anterior' : 'Récord'}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => <tr><th scope="row">{r.name}</th><td class="now">{r.now}</td>{cell(r.prev, r.dp)}{cell(r.best, r.db)}</tr>)}
        </tbody>
      </table>
      {notas.length >= 2 && (
        <div class="pg-sparkbox">
          <Sparkline values={notas} line={recNow} label={`Nota de tus últimas ${notas.length} sesiones: ${notas.map(notaText).join(', ')}`} />
          <span class="atlas-small">Tus últimas {notas.length} sesiones en {DEVICE_NAME[device]}, la de hoy a la derecha{recNow !== null ? ' · la línea discontinua es tu récord' : ''}</span>
        </div>
      )}
    </div>
  );
}

/* ---------------- the Level of the Campaign ---------------- */

const RESULT_NAME = { win: 'victoria', draw: 'tablas', loss: 'derrota' } as const;

/** The Level of the rival over the games played; it goes above the strip of the last ten. */
export function LevelChart({ campaign }: { campaign: CampaignState | null }) {
  const [picked, setPicked] = useState<number | null>(null);
  const tr = useMemo(() => levelTrend(campaign, CAMPAIGN.historyMax), [campaign]);
  if (!tr) return null;
  const games = tr.points.length - 1;
  if (chartMissing(games) > 0) {
    return <p class="help">Con {plural(chartMissing(games), 'partida más', 'partidas más')} de Campaña se dibuja la curva del Nivel.</p>;
  }
  const levels = tr.points.map((p) => p.level);
  const lo = Math.floor(Math.min(...levels, tr.start) / 50) * 50 - 50;
  const hi = Math.ceil(Math.max(...levels, tr.max) / 50) * 50 + 50;
  const at = Math.min(picked ?? tr.points.length - 1, tr.points.length - 1);
  const p = tr.points[at];
  const marks = tr.points.flatMap((q, i) => (q.result ? [{ s: 0, i, cls: q.result }] : []));
  return (
    <div class="pg-block">
      <LineChart
        series={[{ id: 'level', cls: 'level', values: levels }]} yMin={lo} yMax={hi} ticks={threeTicks(lo, hi, 50)} marks={marks}
        refs={[{ y: tr.start, label: `inicio ${tr.start}` }, ...(tr.max !== tr.start ? [{ y: tr.max, label: `máximo ${tr.max}` }] : [])]}
        xLabels={[fmtDay(tr.points[0].day), fmtDay(tr.points[tr.points.length - 1].day)]} picked={at} onPick={setPicked}
        label={`Nivel del rival tras ${games} partidas de Campaña: de ${levels[0]} a ${levels[levels.length - 1]}, máximo ${tr.max}`}
      />
      <p class="pg-readout" aria-live="polite">
        {p.result ? <><b>{fmtDay(p.day)}</b> · {RESULT_NAME[p.result]} · nivel <b>{p.level}</b></> : <>Antes de la primera partida{tr.truncated ? ' guardada' : ''}: nivel <b>{p.level}</b></>}
      </p>
    </div>
  );
}

/* ---------------- the calendar ---------------- */

const KIND_NAME: Record<HabitKind, string> = { streak: 'Campaña', truce: 'tregua', practice: 'Netero' };
const DOW = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];

function HabitBlock({ campaign, log }: { campaign: CampaignView | null; log: NeteroLog | null }) {
  const today = localDay();
  const days = useMemo(() => habitDays({ streak: campaign?.streak ?? null, history: campaign?.campaign?.history, sessions: log?.sessions, today }), [campaign, log, today]);
  const grid = useMemo(() => calendarDays(today), [today]);
  const c = habitCounts(days, grid, today);
  const st = campaign ? streakToday(campaign.streak, today) : null;
  return (
    <div class="pg-block">
      <div class="pg-head">
        <span class="eyebrow">Hábito</span>
        {st && <span class="atlas-small">Racha {st.cur} · mejor {st.best}</span>}
      </div>
      <div class="pg-cal">
        <div class="pg-dow" aria-hidden="true">{DOW.map((d) => <span>{d}</span>)}</div>
        <div class="pg-days" role="img"
          aria-label={`Últimas ${PROGRESS.calendarWeeks} semanas: ${plural(c.streak, 'día de Campaña', 'días de Campaña')}, ${plural(c.truce, 'día cubierto por una tregua', 'días cubiertos por treguas')} y ${plural(c.practice, 'día', 'días')} solo con Netero`}>
          {grid.map((d) => {
            const k = d <= today ? days.get(d) : undefined;
            return <i class={`pg-day ${d > today ? 'future' : k ?? 'none'} ${d === today ? 'today' : ''}`} title={d > today ? undefined : `${fmtDay(d)}${k ? ` · ${KIND_NAME[k]}` : ''}`} />;
          })}
        </div>
      </div>
      <p class="pg-key">
        <span><i class="pg-day streak" />Campaña hecha · {c.streak}</span>
        <span><i class="pg-day truce" />cubierto por tregua · {c.truce}</span>
        <span><i class="pg-day practice" />solo Netero · {c.practice}</span>
      </p>
    </div>
  );
}

/* ---------------- the panel ---------------- */

export function ProgresoPanel({ log, campaign, reps }: { log: NeteroLog | null; campaign: CampaignView | null; reps: Repertoire[] }) {
  return (
    <section class="panel nt-atlas pg-panel" aria-label="Progreso">
      <div class="panel-head">
        <h2 class="section-title">Progreso</h2>
      </div>
      <TrendBlock log={log} reps={reps} />
      <HabitBlock campaign={campaign} log={log} />
    </section>
  );
}
