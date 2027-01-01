import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { PIECE_SVG } from '../generated/pieces';
import { dexOrder, lineFingerprint, METAL, METALS, metals, type Medal, type Metal, type UserInfo } from '../../shared/atlas';
import { lineFp, lineShares, type Depuration, type LineStat } from '../../shared/coverage';
import { traceLine } from '../../shared/repertoire';
import { lineKey } from '../../shared/picks';
import { PROGRESS, daysSince, dominio, lineClock, lineState, type Dominio, type LineState } from '../../shared/progress';
import { MiniBoard } from './NeteroScreen';
import { localDay, notaText, recordFor, scopeFingerprint, scopeLines, topKey, type NeteroLog, type NeteroRecord, type NeteroScope, type NeteroState, type TopEntry } from '../../shared/netero';
import { CAMPAIGN, streakToday, type CampaignView } from '../../shared/campaign';
import type { Line, Repertoire } from '../../shared/types';
import { fmtDuration, fmtSec } from '../lib/netero';
import { Icon, PieceDot } from './parts';
import { LevelChart, ProgresoPanel } from './Progreso';
import { MyGames, type MyGamesProps } from './MyGames';
import { CardBack, Flip } from './CardBack';
import { findingsOf, type Finding } from '../../shared/findings';
import { FORJA, heatOf } from '../../shared/forja';
import type { Attempt } from '../../shared/netero';
import { agoText, spanText, fmtDate, fmtDay, pct, scoreText, shareText } from './format';
import { tr, tx, tl, locale, getLang, plural } from '../lib/i18n';

// German nouns keep their capital letter.
const lower = (s: string) => (getLang() === 'de' ? s : s.toLowerCase());


/** One Netero record, in a line: precision, pace, time, fails, date and device. */
export function RecordFacts({ rec }: { rec: NeteroRecord }) {
  return (
    <span class="nt-rec-facts">
      {tr('{0} · {1}/jug · {2} · {3}', pct(rec.precision), fmtSec(rec.thinkMs / Math.max(1, rec.nodes)), fmtDuration(rec.totalMs), rec.fails)} {rec.fails === 1 ? tr('fail') : tr('fails')} · {fmtDate(rec.date)} · {rec.device === 'movil' ? tr('móvil') : tr('PC')}
    </span>
  );
}

/** The Top 3 of a scope, shown only when the repertoire is shared (at least two people with a nota there). */
export function TopThree({ entry, me }: { entry: { top: TopEntry[]; n: number } | undefined; me?: string }) {
  if (!entry || entry.n < 2) return null;
  return (
    <ol class="nt-top" aria-label={tr('Top 3')}>
      {entry.top.map((t, i) => (
        <li class={t.id === me ? 'me' : ''}>
          <span class="nt-top-pos">{i + 1}</span>
          <span class="nt-top-name">{t.name}</span>
          <b>{notaText(t.nota)}</b>
          <small>{t.device === 'movil' ? tr('móvil') : tr('PC')}</small>
        </li>
      ))}
    </ol>
  );
}

/** The Netero record of a scope as it is now (or the latest of a previous version), and its Top 3. */
function NeteroRecordRow({ label, scope, fp, netero, me }: { label: string; scope: NeteroScope; fp: string | null; netero: NeteroState; me?: string }) {
  const { current, previous } = fp ? recordFor(netero.records, scope, fp) : { current: null, previous: null };
  return (
    <div class={`nt-atlas-row ${current ? '' : 'is-empty'}`}>
      <span class="nt-atlas-label">{label}</span>
      {current ? <><span class="nt-rec-nota">{notaText(current.nota)}</span><RecordFacts rec={current} /></> : <span class="nt-rec-none">{tr('Sin récord')}</span>}
      {!current && previous && <span class="nt-rec-prev">{tr('Versión anterior: {0} ({1})', notaText(previous.nota), fmtDate(previous.date))}</span>}
      <TopThree entry={fp ? netero.tops[topKey(scope.kind, fp)] : undefined} me={me} />
    </div>
  );
}

const RESULT_MARK = { win: '1', draw: '½', loss: '0' } as const;

/** The Campaign: streak and truces (per account), the rival's Level here, the latest results, the rivals collected. */
function CampaignPanel({ view, onOpen }: { view: CampaignView; onOpen(): void }) {
  const st = streakToday(view.streak, localDay());
  const c = view.campaign;
  const last = c?.history.slice(-10) ?? [];
  return (
    <section class="panel nt-atlas camp-atlas" aria-label={tr('Campaña')}>
      <div class="panel-head">
        <h2 class="section-title">{tr('Campaña')}</h2>
        <span class="nt-streak">{st.doneToday ? tr('Hoy: hecha') : tr('Hoy: pendiente')}</span>
      </div>
      <div class="camp-stats">
        <div><b>{st.cur}</b><span>{st.cur === 1 ? tr('día de racha') : tr('días de racha')}</span></div>
        <div><b>{st.best}</b><span>{tr('mejor racha')}</span></div>
        <div><b>{st.truces}<small> / {CAMPAIGN.truceMax}</small></b><span>{st.truces === 1 ? tr('tregua') : tr('treguas')}</span></div>
        <div><b>{c ? c.level : '—'}</b><span>{tr('nivel del rival')}</span></div>
        <div><b>{c ? c.max : '—'}</b><span>{tr('nivel máximo')}</span></div>
      </div>
      {c && <LevelChart campaign={c} />}
      {last.length > 0 && (
        <div class="camp-history" aria-label={tr('Últimas partidas de Campaña')}>
          {last.map((h) => <span class={`camp-dot ${h.result}`} title={`${h.day} · ${h.rival} (${h.level}) · ${h.result === 'win' ? tr('victoria') : h.result === 'draw' ? tr('tablas') : tr('derrota')}`}>{RESULT_MARK[h.result]}</span>)}
          {c && <span class="camp-start-note">{tr('empezó en {0}', c.start)}</span>}
        </div>
      )}
      <div class="camp-rivals">
        <span class="eyebrow">{tr('Colección de rivales · {0}', view.rivals.length)}</span>
        {view.rivals.length === 0
          ? <p class="help">{tr('Cada GM al que ganes o hagas tablas en la Campaña se queda aquí.')}</p>
          : <ul>{view.rivals.map((r) => <li class={r.result}><b>{r.name}</b><small>{r.result === 'win' ? tr('victoria') : tr('tablas')} · {r.level}{r.count > 1 ? ` · ×${r.count}` : ''}</small></li>)}</ul>}
      </div>
      {!c && <div class="row-actions"><button type="button" class="btn ghost small" onClick={onOpen}><Icon name="netero" size={16} />{tr('Empezar la Campaña')}</button></div>}
    </section>
  );
}

let seq = 0;
export type BadgeState = 'earned' | 'stale' | 'hidden';

/** A line's emblem: ivory shield for White chapters, midnight for Black; a dark silhouette while hidden. */
export function MedalBadge({ state, color, size = 56 }: { state: BadgeState; color: 'w' | 'b'; size?: number }) {
  const id = `md${++seq}`;
  const shield = 'M10 6 H90 V50 C90 80 72 99 50 110 C28 99 10 80 10 50 Z';
  const inner = 'M17 12.5 H83 V50 C83 75 67.5 91 50 100.5 C32.5 91 17 75 17 50 Z';
  if (state === 'hidden') {
    return (
      <svg class="medal-badge hidden" width={size} height={size * 1.16} viewBox="0 0 100 116" aria-hidden="true">
        <path d={shield} fill="#0b1424" stroke="rgba(220,183,94,.32)" stroke-width="3" stroke-dasharray="7 6" />
        <text x="50" y="72" text-anchor="middle" font-size="44" font-weight="800" font-family="var(--font-display)" fill="rgba(220,183,94,.35)">?</text>
      </svg>
    );
  }
  const white = color === 'w';
  return (
    <svg class={`medal-badge ${state}`} width={size} height={size * 1.16} viewBox="0 0 100 116" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}f`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color={white ? '#f6eedb' : '#2b4672'} />
          <stop offset="1" stop-color={white ? '#c2ad84' : '#0a1222'} />
        </linearGradient>
        <linearGradient id={`${id}g`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#fff1c1" />
          <stop offset=".45" stop-color="#e2bd66" />
          <stop offset=".55" stop-color="#a87f2e" />
          <stop offset="1" stop-color="#f0d68e" />
        </linearGradient>
        <mask id={`${id}m`} maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="116">
          <image href={`data:image/svg+xml;base64,${PIECE_SVG.knight}`} x="21" y="22" width="58" height="58" />
        </mask>
      </defs>
      <path d={shield} fill={`url(#${id}f)`} />
      <rect x="0" y="0" width="100" height="116" fill={white ? '#1b2a44' : `url(#${id}g)`} mask={`url(#${id}m)`} />
      <path d={shield} fill="none" stroke={`url(#${id}g)`} stroke-width="5" />
      <path d={inner} fill="none" stroke={white ? '#8a6b2c' : '#e2bd66'} stroke-opacity=".45" stroke-width="1.2" />
    </svg>
  );
}

interface Props {
  reps: Repertoire[];
  user: UserInfo | null;
  medals: Medal[] | null;
  error: string | null;
  signingIn: boolean;
  onLogin(): void;
  onRetry(): void;
  worldId: string;
  worldName: string;
  /** Modo Netero: records and Top 3 lists (null while loading) */
  netero: NeteroState | null;
  /** Progreso: each line's last attempts (null while loading, or when they could not be read: the emblems still give the clock) */
  progress: NeteroLog | null;
  /** the Campaign (null while loading) */
  campaign: CampaignView | null;
  /** the last «Depuración» (each line's chance and score give the medals; undefined while loading) */
  dep?: Depuration | null;
  onOpenNetero(): void;
  /** «Repasar»: these lines in Netero (by line key) */
  onReview(keys: string[]): void;
  /** «Mis partidas», the last section */
  games: MyGamesProps;
  /** open the Atlas on that section (then `onGamesShown`) */
  showGames: boolean;
  onGamesShown(): void;
  /** what the post mortems left on the back of the cards (null while loading) */
  findings: Finding[] | null;
  onDropFinding(id: string): void;
  /** open this card on its back (then `onBackShown`) */
  showBack: string | null;
  onBackShown(): void;
}

type Entry = { line: Line; index: number; state: BadgeState; medal?: Medal };
/** One card: its line, state, medal (null: none, or not depurated) and chance, and the last position (its picture). */
interface Card extends Entry {
  /** the card itself: the line's fingerprint, which its emblem and its back hang from */
  fp: string;
  rep: Repertoire; metal: Metal | null; p: number | null; fen: string | null; moves: number; plies: number; labels: string[];
  /** its place among the lines of its colour: by frequency, by strength, by length (1 = first; null without data) */
  ranks: { p: number | null; e: number | null; n: number };
  /** won only with Netero: the card shows in greys until it is won in a game */
  grey: boolean;
  /** its weight in the repertoire: its chance against all of its colour's lines (they add up to 1) */
  share: number | null;
  /** which plies are the player's own */
  own: boolean[];
  /** its number in the chapter's Atlas (the tree of moves, the most played branches first), and the ply where it leaves the others */
  no: number; diverge: number;
  /** what the last «Depuración» found about it (score, theory, master games) */
  stat: LineStat | null;
  /** Progreso: the day of its last clean attempt (the later of its attempts and its emblem) and what that makes of it; null when it is not won */
  clock: string | null; lapse: LineState | null;
  /** Progreso's attempts at this line (account only): its Forja and its last attempts in the card's sheet */
  attempts: Attempt[] | undefined;
}

/** The card's Forja (embers or forged, and where it burns) and its last attempts (✓ clean, ✗ failed). */
function forjaFacts(c: Card): [string, any][] {
  const a = c.attempts;
  if (!a || !a.length) return [];
  const h = heatOf(a);
  const steps = traceLine(c.line)?.steps;
  const at = h.burnsAt !== null ? steps?.[h.burnsAt]?.label : undefined;
  const out: [string, any][] = [];
  if (h.heat) out.push([tr('Forja'), tr('Al rojo: {0} de {1} brasas · {2} de {3} días limpios{4}', h.heat, FORJA.maxHeat, h.cleanDays, FORJA.cleanDays, at ? tr(' · se quema en {0}', at) : '')]);
  else if (h.forged) out.push([tr('Forja'), tr('Forjada: tras fallar, salió limpia tres días distintos')]);
  out.push([tr('Últimos intentos'), (
    <span class="acard-tries" role="img" aria-label={a.map((x) => (x.ok ? tr('limpio') : tr('fallo'))).join(', ')}>
      {a.map((x) => <i class={x.ok ? 'ok' : 'ko'} title={`${fmtDay(x.d)} · ${x.ok ? tr('limpio') : typeof x.p === 'number' && steps?.[x.p] ? tr('fallo en {0}', steps[x.p].label) : tr('fallo')}`}>{x.ok ? '✓' : '✗'}</i>)}
    </span>
  )]);
  return out;
}

/** A line's state by its clock, as the file says it. */
const LAPSE_NAME: Record<LineState, string> = { dominated: tl('dominada'), cold: tl('fría'), review: tl('por repasar') };

/**
 * The Dominio: what is still dominated of the repertoire, by the weight of its lines (the share of the games that
 * reach them), with what went cold beside it. The ring beside it is the collection; this is what is still known.
 */
function DominioBlock({ dom }: { dom: Dominio }) {
  const n = (x: number) => Math.floor(x * 100 + 1e-9);
  const { counts } = dom;
  const what = dom.weighted ? tr('dominas lo que cubre el {0} % de tus partidas reales', n(dom.value)) : tr('dominas {0} de {1} líneas', counts.dominated, counts.total);
  return (
    <div class="atlas-dom">
      <span class="atlas-dom-head"><b>{tr('Dominio {0} %', n(dom.value))}</b>{what}</span>
      <span class="atlas-dombar" role="img" aria-label={dom.cold > 0 ? tr('Dominio {0} %, y {1} % frío', n(dom.value), n(dom.cold)) : tr('Dominio {0} %', n(dom.value))}>
        <i class="d" style={{ width: `${dom.value * 100}%` }} /><i class="c" style={{ width: `${dom.cold * 100}%` }} />
      </span>
      {counts.cold > 0 && <span class="atlas-small">{counts.cold === 1 ? tr('Una línea se enfrió: más de {0} días sin repasarse.', PROGRESS.coldDays) : tr('{0} líneas se enfriaron: más de {1} días sin repasarse.', counts.cold, PROGRESS.coldDays)}</span>}
    </div>
  );
}

/** Each value's place, 1 the highest (equal values share it; null without a value). */
function places(vals: (number | null)[]): (number | null)[] {
  return vals.map((v) => (v === null ? null : 1 + vals.filter((w) => w !== null && w > v).length));
}
/** Why a card is legendary, with its place in the repertoire: «la 2.ª línea que más te juegan del repertorio (pesa el 13 %)». */
function legendWhy(c: Card): string {
  const k = c.metal === 'plata' ? c.ranks.p : c.metal === 'oro' ? c.ranks.e : c.ranks.n;
  const nth = !!k && k > 1;
  if (c.metal === 'plata') {
    const sh = c.share !== null ? shareText(c.share) : null;
    if (nth) return sh ? tr('la {0}.ª línea que más te juegan del repertorio (pesa el {1})', k!, sh) : tr('la {0}.ª línea que más te juegan del repertorio', k!);
    return sh ? tr('la línea que más te juegan de todo el repertorio (pesa el {0})', sh) : tr('la línea que más te juegan de todo el repertorio');
  }
  if (c.metal === 'oro') {
    const e = typeof c.stat?.e === 'number' ? scoreText(c.stat.e) : null;
    if (nth) return e ? tr('la {0}.ª línea más fuerte del rival del repertorio ({1} para ti, Stockfish)', k!, e) : tr('la {0}.ª línea más fuerte del rival del repertorio', k!);
    return e ? tr('la línea más fuerte del rival de todo el repertorio: la peor evaluación para ti ({0}, Stockfish)', e) : tr('la línea más fuerte del rival de todo el repertorio: la peor evaluación para ti');
  }
  return nth ? tr('la {0}.ª línea más larga del repertorio ({1} jugadas)', k!, c.moves) : tr('la línea más larga de todo el repertorio ({0} jugadas)', c.moves);
}
/** The three borders, as a legend. */
function LegendSwatch({ metal }: { metal: Metal }) {
  return <i class={`leg-swatch m-${metal}`} aria-hidden="true" />;
}

type Filter = 'all' | 'earned' | 'missing' | 'review';
/** The Atlas's order: its own numbers (the tree, like a Pokédex), the likeliest, the strongest or the longest first. */
type Sort = 'dex' | 'prob' | 'eval' | 'len';
const SORTS: [Sort, string][] = [['dex', 'Nº'], ['prob', tl('Más probable')], ['eval', tl('Más fuerte')], ['len', tl('Más larga')]];
// «Más fuerte»: the opponent's strongest first (the worst score for the player), like the gold legendaries
const sortVal = (sort: Sort, c: Card) => (sort === 'prob' ? c.p : sort === 'eval' ? (typeof c.stat?.e === 'number' ? -c.stat.e : null) : c.plies);
const byKey = (sort: Sort) => (a: Card, b: Card) => {
  if (sort === 'dex') return a.no - b.no;
  const x = sortVal(sort, a), y = sortVal(sort, b);
  return x === null ? (y === null ? a.no - b.no : 1) : y === null ? -1 : y - x || a.no - b.no;
};
const dexNo = (n: number) => `#${String(n).padStart(2, '0')}`;
/** A line's length in plies (half-moves). */
const plyCount = (l: Line) => l.uci.split(' ').filter(Boolean).length;

export function AtlasScreen({ reps, user, medals, error, signingIn, onLogin, onRetry, worldId, worldName, netero, progress, campaign, dep, onOpenNetero, onReview, games, showGames, onGamesShown, findings, onDropFinding, showBack, onBackShown }: Props) {
  // the day the clocks are read on
  const today = localDay();
  // Netero records belong to the content as it is now: the fingerprint of the repertoire and of each chapter
  const neteroFps = useMemo(() => {
    const fp = (scope: { kind: 'world' | 'rep'; id: string }) => {
      const lines = scopeLines(reps, scope).map((x) => ({ color: x.rep.color, line: x.line }));
      return lines.length ? scopeFingerprint(lines) : null;
    };
    return { world: fp({ kind: 'world', id: worldId }), reps: new Map(reps.map((r) => [r.id, fp({ kind: 'rep', id: r.id })])) };
  }, [reps, worldId, getLang()]);
  const chapters = useMemo(() => {
    if (!medals) return [];
    const byFp = new Map(medals.map((m) => [m.fp, m]));
    // weights and medals: each line against the others of its colour in the repertoire
    const chanceOf = new Map<Line, number | null>();
    const shareOf = new Map<Line, number | null>();
    const metalOf = new Map<Line, Metal | null>();
    const rankOf = new Map<Line, Card['ranks']>();
    for (const color of ['w', 'b'] as const) {
      const ls = reps.filter((r) => r.color === color).flatMap((r) => r.lines);
      const ps = ls.map((l) => dep?.stats?.[lineFp(color, l)]?.p ?? null);
      const sh = lineShares(ps);
      const es = ls.map((l) => dep?.stats?.[lineFp(color, l)]?.e ?? null);
      const ns = ls.map(plyCount);
      const ms = metals(ls.map((_, i) => ({ p: ps[i], e: es[i], plies: ns[i] })));
      const rp = places(ps), re = places(es.map((e) => (e === null ? null : -e))), rn = places(ns);
      ls.forEach((l, i) => { chanceOf.set(l, ps[i]); shareOf.set(l, sh[i]); metalOf.set(l, ms[i]); rankOf.set(l, { p: rp[i], e: re[i], n: rn[i]! }); });
    }
    return reps.map((rep) => {
      const dex = dexOrder(rep.lines, rep.lines.map((l) => chanceOf.get(l) ?? null));
      const noOf = new Map(dex.order.map((li, k) => [li, k + 1]));
      const cards: Card[] = rep.lines.map((line, index) => {
        const t = traceLine(line);
        const p = chanceOf.get(line) ?? null;
        const fp = lineFingerprint(rep.color, line);
        const base = {
          fp, rep, line, index, metal: metalOf.get(line) ?? null, ranks: rankOf.get(line) ?? { p: null, e: null, n: 0 }, grey: false,
          p, share: shareOf.get(line) ?? null, fen: t?.endFen ?? null, moves: Math.ceil(plyCount(line) / 2), plies: plyCount(line),
          labels: t?.steps.map((x) => x.label) ?? [], own: t?.steps.map((x) => x.turn === rep.color) ?? [], no: noOf.get(index) ?? index + 1, diverge: dex.diverge[index], stat: dep?.stats?.[lineFp(rep.color, line)] ?? null,
          clock: null as string | null, lapse: null as LineState | null, attempts: progress?.lines[lineKey(line)],
        };
        const medal = byFp.get(fp);
        if (medal) {
          // its clock: the latest clean attempt remembered, or the day of its emblem (which also covers what was won before Progreso)
          const clock = lineClock(medal.last, progress?.lines[lineKey(line)]);
          return { ...base, state: 'earned', medal, grey: !medal.games, clock, lapse: lineState(clock, today) };
        }
        // same chapter, same name, different moves: the line was edited after the medal
        const named = !!(line.white.trim() || line.black.trim());
        const old = named ? medals.find((m) => (m.repId === rep.id || m.repName === rep.name) && m.white === line.white && m.black === line.black) : undefined;
        return old ? { ...base, state: 'stale', medal: old } : { ...base, state: 'hidden' };
      });
      return { rep, cards: cards.sort((a, b) => a.no - b.no), earned: cards.filter((c) => c.state === 'earned').length };
    });
  }, [reps, medals, dep, progress, today, getLang()]);
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<Sort>('dex');
  const [open, setOpen] = useState<{ card: Card; back: boolean } | null>(null);
  const backs = useMemo(() => new Set((findings ?? []).map((f) => f.card)), [findings]);
  // «Mis partidas» is at the very end: the parchment goes there, and stays on it while what is above finishes loading
  const root = useRef<HTMLDivElement>(null);
  const gamesRef = useRef<HTMLElement>(null);
  const settle = useRef<(() => void) | null>(null);
  const [gamesNow, setGamesNow] = useState(false);
  const goToGames = (smooth: boolean) => {
    const el = gamesRef.current, page = el?.closest<HTMLElement>('.screen');
    if (!el || !page || !root.current) return;
    settle.current?.();
    setGamesNow(true);
    const calm = !smooth || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' });
    if (typeof ResizeObserver === 'undefined') return;
    let first = true;
    const ro = new ResizeObserver(() => { if (first) { first = false; return; } el.scrollIntoView({ block: 'start' }); });
    const acts = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
    const stop = () => { ro.disconnect(); clearTimeout(timer); acts.forEach((a) => page.removeEventListener(a, stop)); settle.current = null; };
    const timer = setTimeout(stop, 4000);
    ro.observe(root.current);
    acts.forEach((a) => page.addEventListener(a, stop, { passive: true }));
    settle.current = stop;
  };
  useEffect(() => { if (showGames) { goToGames(false); onGamesShown(); } }, [showGames]);
  useEffect(() => () => settle.current?.(), []);

  const all = chapters.flatMap((c) => c.cards);
  // «Ver en el Atlas» from a post mortem: that card, on its back
  useEffect(() => {
    if (!showBack || !medals || !findings) return;
    const card = all.find((c) => c.fp === showBack && c.state !== 'hidden');
    if (card) setOpen({ card, back: true });
    onBackShown();
  }, [showBack, medals, findings]);
  const total = all.length;
  const earned = all.filter((c) => c.state === 'earned').length;
  const stale = all.filter((c) => c.state === 'stale').length;
  const rated = all.some((c) => c.p !== null);
  // the legendary cards (the nine with a metal border): how many are won, and those won only with Netero
  const legends = all.filter((c) => c.metal);
  const legendsWon = legends.filter((c) => c.state === 'earned').length;
  const greys = all.filter((c) => c.state === 'earned' && c.grey).length;
  // Progreso: the cards that ask to be reviewed, and the Dominio (what is still dominated, by its weight in the repertoire)
  const lapsed = all.filter((c) => c.lapse === 'review').length;
  const dom = dominio(all.map((c) => ({ state: c.lapse, share: c.share })));
  // the filter of the cards that ask to be reviewed goes away with them
  const flt: Filter = filter === 'review' && lapsed === 0 ? 'all' : filter;

  return (
    <div class="page-inner atlas" ref={root}>
      <header class="page-head atlas-title">
        <div>
          <span class="eyebrow">{user ? tr('Colección de {0}', user.name) : tr('Tu colección')}</span>
          <h1>{tr('Atlas')}</h1>
        </div>
        <button type="button" class="scroll-btn" onClick={() => goToGames(true)}><span>{tr('Mis partidas')}</span></button>
        <p class="lede">{tr('Cada línea que completas sin errores desde la jugada 1 se convierte en una carta: con Netero, en grises; en una partida, a todo color. Las de borde de plata, oro y bronce son las legendarias.')}</p>
      </header>

      {!user && (
        <div class="empty atlas-gate">
          <MedalBadge state="hidden" color="w" size={48} />
          <h2>{tr('Las cartas necesitan una cuenta')}</h2>
          <p>{tr('Entra con tu cuenta de Lichess para guardar tu colección y verla en cualquier dispositivo. Traynsko no tiene acceso a nada privado de tu cuenta.')}</p>
          <button type="button" class="btn primary" onClick={onLogin} disabled={signingIn}><Icon name="login" size={18} />{signingIn ? tr('Conectando…') : tr('Entrar con Lichess')}</button>
        </div>
      )}

      {user && error && <p class="notice bad">{error} <button type="button" class="btn ghost small" onClick={onRetry}>{tr('Reintentar')}</button></p>}
      {user && !medals && !error && <div class="loading"><div class="spinner" />{tr('Abriendo el Atlas…')}</div>}

      {user && medals && (
        <>
          {total > 0 && (
            <section class="atlas-top" aria-label={tr('Progreso')}>
              <div class="atlas-card atlas-main">
                <Ring value={total ? earned / total : 0} size={128} stroke={12} color="var(--gold)">
                  <b>{total ? Math.floor((earned / total) * 100) : 0}%</b><span>{tr('{0} de {1}', earned, total)}</span>
                </Ring>
                <div class="atlas-main-text">
                  <h2>{worldName}</h2>
                  <p>
                    {earned === total ? tr('Colección completa: todas las líneas, sin errores desde la jugada 1.')
                      : <>{tr('Te faltan {0}.', total - earned)}{legends.length > legendsWon && <> {tx('Entre ellas, {0}.', <b>{legends.length - legendsWon === 1 ? tr('una legendaria') : tr('{0} legendarias', legends.length - legendsWon)}</b>)}</>}</>}
                    {greys > 0 && <> {greys === 1 ? tr('Una carta ganada con Netero espera') : tr('{0} cartas ganadas con Netero esperan', greys)} {tr('una partida para tomar color.')}</>}
                    {stale > 0 && <> {stale === 1 ? tr('Una carta cambió y espera') : tr('{0} cartas cambiaron y esperan', stale)} {tr('a que la vuelvas a completar.')}</>}
                    {lapsed > 0 && <> {lapsed === 1 ? tr('Una carta lleva') : tr('{0} cartas llevan', lapsed)} {tr('más de 3 meses sin repasarse.')}</>}
                  </p>
                  {rated
                    ? (
                      <div class="atlas-metals">
                        <span class="atlas-mpill">{METALS.map((m) => <LegendSwatch metal={m} />)}{tr('Legendarias {0}/{1}', legendsWon, legends.length)}</span>
                      </div>
                    )
                    : <p class="hint-text">{tr('Las legendarias aparecen al depurar el repertorio (Biblioteca › Depuración del repertorio).')}</p>}
                  {earned > 0 && <DominioBlock dom={dom} />}
                </div>
              </div>
              <NeteroCard netero={netero} worldId={worldId} worldName={worldName} fp={neteroFps.world} me={user?.id} onOpen={onOpenNetero} />
              <StreakCard campaign={campaign} />
            </section>
          )}

          {total > 0 && (
            <div class="atlas-tools">
              <div class="atlas-filters" role="group" aria-label={tr('Filtrar cartas')}>
                {flt === 'review' && lapsed > 0 && (
                  <button type="button" class="btn primary small atlas-review" onClick={() => onReview(all.filter((c) => c.lapse === 'review').map((c) => lineKey(c.line)))}>
                    <Icon name="netero" size={16} />{lapsed === 1 ? tr('Repasarla en Netero') : tr('Repasar las {0} en Netero', lapsed)}
                  </button>
                )}
                {([['all', tr('Todas')], ['earned', tr('Ganadas · {0}', earned)], ['missing', tr('Por descubrir · {0}', total - earned)], ...(lapsed > 0 ? [['review', tr('Por repasar · {0}', lapsed)]] : [])] as [Filter, string][]).map(([id, label]) => (
                  <button type="button" class={`atlas-chip ${flt === id ? 'on' : ''}`} aria-pressed={flt === id} onClick={() => setFilter(id)}
                    title={id === 'review' ? tr('Más de {0} meses sin repasarlas{1}', PROGRESS.reviewDays / 30, rated ? tr(': ordénalas por «Más probable» para empezar por las que más te juegan') : '') : undefined}>{label}</button>
                ))}
              </div>
              {rated && (
                <div class="atlas-legends">
                  <p class="atlas-legend"><span>{tr('Legendarias:')}</span>{METALS.map((m) => <span class="atlas-legend-item"><LegendSwatch metal={m} />{tr(METAL[m].what)}</span>)}</p>
                  <p class="atlas-legend"><span>{tr('Tus elecciones:')}</span><span class="amv t-n">{tr('Novedad')}</span><span>{tr('ningún maestro la jugó')}</span><span class="amv t-a">{tr('Curaduría')}</span><span>{tr('no es la principal de los maestros')}</span></p>
                </div>
              )}
              <div class="atlas-sort" role="group" aria-label={tr('Ordenar cartas')}>
                <span>{tr('Orden')}</span>
                {SORTS.map(([id, label]) => (
                  <button type="button" class={`atlas-chip small ${sort === id ? 'on' : ''}`} aria-pressed={sort === id} onClick={() => setSort(id)} disabled={(id === 'prob' || id === 'eval') && !rated}
                    title={id === 'dex' ? tr('El número de cada carta: el árbol de jugadas, primero las ramas más jugadas') : (id === 'prob' || id === 'eval') && !rated ? tr('Aparece al depurar el repertorio') : id === 'eval' ? tr('Primero las más fuertes del rival: la peor evaluación para ti') : undefined}>{tr(label)}</button>
                ))}
              </div>
            </div>
          )}

          {total === 0 && <div class="empty"><h2>{tr('Aún no hay capítulos')}</h2><p>{tr('Cuando haya líneas en este repertorio, aparecerán aquí como cartas por descubrir.')}</p></div>}

          {chapters.map(({ rep, cards, earned: got }) => {
            const shown = cards.filter((c) => flt === 'all' || (flt === 'earned' ? c.state === 'earned' : flt === 'review' ? c.lapse === 'review' : c.state !== 'earned')).sort(byKey(sort));
            if (!shown.length) return null;
            // the chapter's bar: dominated, gone cold, to review (what is not won stays empty)
            const nd = cards.filter((c) => c.lapse === 'dominated').length, nc = cards.filter((c) => c.lapse === 'cold').length, nr = cards.filter((c) => c.lapse === 'review').length;
            const w = (n: number) => `${cards.length ? (n / cards.length) * 100 : 0}%`;
            return (
              <section class="atlas-chapter" aria-label={rep.name}>
                <header class="atlas-head">
                  <PieceDot color={rep.color} />
                  <h2>{rep.name}</h2>
                  <span class="atlas-count">{got} / {cards.length}</span>
                  <span class="atlas-bar" role="progressbar" aria-valuemin={0} aria-valuemax={cards.length} aria-valuenow={got}
                    aria-label={tr('{0}: {1} de {2}{3}', rep.name, got, cards.length, nc + nr > 0 ? tr(' ({0} al día, {1} frías, {2} por repasar)', nd, nc, nr) : '')}>
                    <i class="d" style={{ width: w(nd) }} /><i class="c" style={{ width: w(nc) }} /><i class="r" style={{ width: w(nr) }} />
                  </span>
                  {got === cards.length && <span class="atlas-set">{tr('Set completo')}</span>}
                </header>
                <ul class="acard-grid">
                  {shown.map((c) => <li class={c.metal ? `leg m-${c.metal} ${c.grey ? 'grey' : ''}` : ''}><AtlasCard card={c} back={backs.has(c.fp)} onOpen={() => setOpen({ card: c, back: false })} /></li>)}
                </ul>
              </section>
            );
          })}

          {reps.length > 0 && campaign && <CampaignPanel view={campaign} onOpen={onOpenNetero} />}
          {reps.length > 0 && (
            <section class="panel nt-atlas" aria-label={tr('Récords Netero')}>
              <div class="panel-head">
                <h2 class="section-title">{tr('Récords Netero')}</h2>
              </div>
              {!netero && <div class="loading"><div class="spinner small" />{tr('Cargando récords…')}</div>}
              {netero && (
                <>
                  <NeteroRecordRow label={tr('Repertorio completo')} scope={{ kind: 'world', id: worldId, name: worldName }} fp={neteroFps.world} netero={netero} me={user?.id} />
                  {reps.length > 1 && reps.map((rep) => (
                    <NeteroRecordRow label={rep.name} scope={{ kind: 'rep', id: rep.id, name: rep.name }} fp={neteroFps.reps.get(rep.id) ?? null} netero={netero} me={user?.id} />
                  ))}
                </>
              )}
              <div class="row-actions"><button type="button" class="btn ghost small" onClick={onOpenNetero}><Icon name="netero" size={16} />{tr('Ir a Modo Netero')}</button></div>
            </section>
          )}
          {reps.length > 0 && <ProgresoPanel log={progress} campaign={campaign} reps={reps} />}
        </>
      )}

      <MyGames key={games.token} {...games} now={gamesNow} sectionRef={gamesRef} />

      {open && <CardSheet card={open.card} back={open.back} findings={findingsOf(findings, open.card.fp)} onDrop={onDropFinding} onClose={() => setOpen(null)} onReview={() => { setOpen(null); onReview([lineKey(open.card.line)]); }} />}
    </div>
  );
}

/** A progress ring with its text inside. */
function Ring({ value, size, stroke, color, children }: { value: number; size: number; stroke: number; color: string; children: any }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <div class="ring" style={{ width: `${size}px`, height: `${size}px` }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,.08)" stroke-width={stroke} />
        {value > 0 && <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} stroke-width={stroke} stroke-linecap="round" stroke-dasharray={`${Math.min(1, value) * c} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />}
      </svg>
      <div class="ring-text">{children}</div>
    </div>
  );
}

/** The repertoire's Netero record, compact: its nota as a ring, and the place in the Top 3. */
function NeteroCard({ netero, worldId, worldName, fp, me, onOpen }: { netero: NeteroState | null; worldId: string; worldName: string; fp: string | null; me?: string; onOpen(): void }) {
  const rec = netero && fp ? recordFor(netero.records, { kind: 'world', id: worldId, name: worldName }, fp).current : null;
  const top = netero && fp ? netero.tops[topKey('world', fp)] : undefined;
  const place = top && top.n >= 2 && me ? top.top.findIndex((t) => t.id === me) : -1;
  return (
    <div class="atlas-card atlas-mini">
      <span class="eyebrow">{tr('Récord Netero')}</span>
      {rec
        ? (
          <div class="atlas-mini-row">
            <Ring value={rec.precision} size={64} stroke={8} color="var(--good)"><b class="small">{notaText(rec.nota)}</b></Ring>
            <div><b class="atlas-big">{pct(rec.precision)}</b><span class="atlas-small">{place >= 0 ? tr('precisión · {0}.º del top 3', place + 1) : tr('de precisión')}</span></div>
          </div>
        )
        : <p class="atlas-small">{netero ? tr('Aún sin récord en el repertorio completo.') : tr('Cargando…')}</p>}
      <button type="button" class="btn ghost small" onClick={onOpen}><Icon name="netero" size={16} />{tr('Modo Netero')}</button>
    </div>
  );
}

/** The Campaign's streak, compact. */
function StreakCard({ campaign }: { campaign: CampaignView | null }) {
  const st = campaign ? streakToday(campaign.streak, localDay()) : null;
  return (
    <div class="atlas-card atlas-mini">
      <span class="eyebrow">{tr('Racha')}</span>
      {st
        ? (
          <>
            <div class="atlas-mini-row">
              <Ring value={st.best ? st.cur / st.best : 0} size={64} stroke={8} color="var(--gold)"><b class="small">{st.cur}</b></Ring>
              <div><b class="atlas-big">{st.cur} {st.cur === 1 ? tr('día') : tr('días')}</b><span class="atlas-small">{tr('mejor racha: {0}', st.best)}</span></div>
            </div>
            <span class={`atlas-small ${st.doneToday ? 'good' : ''}`}>{st.doneToday ? tr('Hoy: hecha') : tr('Hoy: pendiente')}</span>
          </>
        )
        : <p class="atlas-small">{tr('Cargando…')}</p>}
    </div>
  );
}

function cardTitle(c: Card) {
  return c.line.white.trim() || c.line.event || tr('Línea {0}', c.index + 1);
}

/** What makes a line special, from its own moves against the masters' games. */
/** The player's own moves that are not the masters' main one (curated) or that no master played (novelty), in order. */
function marksOf(c: Card): { label: string; mark: 'a' | 'n' }[] {
  const t = c.stat?.t ?? '';
  const out: { label: string; mark: 'a' | 'n' }[] = [];
  let own = -1;
  c.labels.forEach((l, i) => {
    if (!c.own[i]) return;
    const m = t[++own];
    if (m === 'a' || m === 'n') out.push({ label: l, mark: m });
  });
  return out;
}

const MARK_NAME = { a: tl('Curaduría'), n: tl('Novedad') } as const;

/** The moves that make the line the player's own, on the card's face: novelties first, then curated ones, at most three. */
function FaceMarks({ marks }: { marks: { label: string; mark: 'a' | 'n' }[] }) {
  const face = [...marks.filter((x) => x.mark === 'n'), ...marks.filter((x) => x.mark === 'a')].slice(0, 3).sort((x, y) => marks.indexOf(x) - marks.indexOf(y));
  return (
    <span class="acard-marks">
      {face.map((x) => <span class={`amv t-${x.mark}`} title={tr(MARK_TEXT[x.mark])}>{x.label}</span>)}
      {marks.length > face.length && <span class="acard-more">+{marks.length - face.length}</span>}
    </span>
  );
}

/**
 * A card: the variation's name and number on top, the line's last position, right under it the player's own choices
 * (novelties and curated moves), then how it was won and its medal. Hidden ones keep their name and moves secret and
 * show only their number, medal and length. A folded corner: there is something on its back.
 */
function AtlasCard({ card: c, back, onOpen }: { card: Card; back: boolean; onOpen(): void }) {
  const hidden = c.state === 'hidden';
  const title = hidden ? '???' : cardTitle(c);
  const sub = hidden ? tr('Por descubrir') : c.line.black.trim() && c.line.black !== '?' ? c.line.black : plural(c.moves, 'jugada', 'jugadas');
  const marks = hidden ? [] : marksOf(c);
  // when it was won does not help to remember the line: that is in the file, not on the face
  const meta = c.state === 'stale' ? tr('A revalidar') : hidden ? plural(c.moves, 'jugada', 'jugadas') : null;
  const inner = (
    <>
      <span class="acard-band">
        <span class="acard-title">{title}</span>
        <span class="acard-no">{dexNo(c.no)}</span>
      </span>
      <span class="acard-art">
        {hidden || !c.fen ? <span class="acard-sil" aria-hidden="true">?</span> : <MiniBoard fen={c.fen} color={c.rep.color} />}
        {c.state === 'earned' && <i class="acard-foil" aria-hidden="true" />}
      </span>
      <span class="acard-text">
        <span class="acard-subrow">
          {marks.length ? <FaceMarks marks={marks} /> : <span class="acard-sub">{sub}</span>}
        </span>
        {meta && (
          <span class="acard-foot">
            <span class="acard-meta">{meta}</span>
          </span>
        )}
      </span>
    </>
  );
  // more than 3 months without a clean attempt: it keeps its colour but loses its hologram (no text on its face)
  const cls = `acard ${c.state} ${c.metal ? `m-${c.metal}` : ''} ${c.grey ? 'grey' : ''} ${c.lapse === 'review' ? 'lapsed' : ''} ${back ? 'has-back' : ''}`;
  const label = `${dexNo(c.no)} ${hidden ? tr('por descubrir') : title}${c.metal ? tr(', legendaria de {0} ({1})', lower(tr(METAL[c.metal].label)), tr(METAL[c.metal].what)) : ''}${c.grey ? tr(', ganada con Netero') : ''}${c.lapse === 'review' ? tr(', por repasar') : ''}${marks.length ? `, ${marks.map((x) => `${MARK_NAME[x.mark]} ${x.label}`).join(', ')}` : ''}${back ? tr(', con ideas en el reverso') : ''}`;
  return hidden
    ? <div class={cls} aria-label={label}>{inner}</div>
    : <button type="button" class={cls} aria-label={tr('{0}. Ver su ficha', label)} onClick={onOpen}>{inner}</button>;
}

const MARK_TEXT: Record<string, string> = { a: tl('Curaduría: los maestros juegan sobre todo otra'), n: tl('Novedad: ningún maestro la jugó aquí'), m: tl('La principal de los maestros'), '-': tl('Pocas partidas de maestros en esta posición') };

/**
 * A card up close: it tilts after the pointer (or the phone's tilt) and its foil follows the light. Beside it, the
 * line's file: number, medal, weight, master games, final score, where it branches off, and its moves, the
 * player's own choices coloured by what the masters play.
 */
function CardSheet({ card: c, back, findings, onDrop, onClose, onReview }: { card: Card; back: boolean; findings: Finding[]; onDrop(id: string): void; onClose(): void; onReview(): void }) {
  const [turned, setTurned] = useState(false);
  const [which, setWhich] = useState(0);
  const [drop, setDrop] = useState(false);
  const f = findings[Math.min(which, findings.length - 1)];
  // opened from a post mortem, the card is seen turning over
  useEffect(() => { if (!back) return; const t = setTimeout(() => setTurned(true), 450); return () => clearTimeout(t); }, []);
  useEffect(() => { if (!findings.length) setTurned(false); setDrop(false); }, [findings.length, which]);
  const [tilt, setTilt] = useState<{ x: number; y: number; on: boolean }>({ x: 0.5, y: 0.5, on: false });
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    // on a phone the card follows its tilt, where the browser gives it without asking
    const orient = (e: DeviceOrientationEvent) => {
      if (e.beta === null || e.gamma === null) return;
      setTilt({ x: Math.min(1, Math.max(0, 0.5 + e.gamma / 60)), y: Math.min(1, Math.max(0, 0.5 + (e.beta - 40) / 60)), on: true });
    };
    window.addEventListener('keydown', esc);
    window.addEventListener('deviceorientation', orient);
    return () => { window.removeEventListener('keydown', esc); window.removeEventListener('deviceorientation', orient); };
  }, []);
  const move = (e: PointerEvent) => {
    const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setTilt({ x: Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)), y: Math.min(1, Math.max(0, (e.clientY - b.top) / b.height)), on: true });
  };
  const ry = tilt.on ? (tilt.x - 0.5) * 22 : -5;
  const rx = tilt.on ? (0.5 - tilt.y) * 18 : 3;
  const title = cardTitle(c);
  const t = c.stat?.t ?? '';
  const marks = marksOf(c);
  // the moves, the player's own ones marked by what the masters play
  let own = -1;
  const tokens = c.labels.map((l, i) => {
    const mine = !!c.own[i];
    const text = i > 0 && /^\d+\.\.\./.test(l) ? l.replace(/^\d+\.\.\./, '') : l;
    const mark = mine ? t[++own] ?? '' : '';
    return { text, mark, branch: i === c.diverge };
  });
  const facts: [string, any][] = [
    ['Nº', dexNo(c.no)],
    ...(c.metal ? [[tr('Legendaria'), <span class="acard-metal"><LegendSwatch metal={c.metal} /><b class={`m-${c.metal}`}>{tr(METAL[c.metal].label)}</b>: {legendWhy(c)}</span>] as [string, any]] : []),
    [tr('Peso en el repertorio'), c.share !== null ? tr('{0} (entre todas tus líneas suman el 100 %)', shareText(c.share)) : '—'],
    [tr('Partidas de maestros'), typeof c.stat?.g === 'number' ? tr('{0} llegan a su última posición conocida', c.stat.g.toLocaleString(locale())) : '—'],
    [tr('Evaluación final'), typeof c.stat?.e === 'number' ? tr('{0} (Stockfish, desde tu lado)', scoreText(c.stat.e)) : '—'],
    [tr('Se separa en'), c.labels[c.diverge] ?? '—'],
    [tr('Longitud'), plural(c.moves, 'jugada', 'jugadas')],
    ...forjaFacts(c),
    ...(c.state === 'earned' && c.clock && c.lapse ? [[tr('Último acierto limpio'), `${agoText(daysSince(c.clock, localDay()))} · ${tr(LAPSE_NAME[c.lapse])}`] as [string, any]] : []),
    ...(c.state === 'earned' && c.medal ? [[tr('Ganada'), tr('{0}, el {1}{2}', c.grey ? tr('con Netero') : tr('en una partida'), fmtDate(c.grey ? c.medal.first : c.medal.firstGame ?? c.medal.first), c.medal.count > 1 ? tr(' · {0} veces sin errores{1}', c.medal.count, !c.grey && c.medal.games! < c.medal.count ? tr(' ({0} en partida)', c.medal.games ?? 0) : '') : '')] as [string, any]] : []),
    [tr('Tus elecciones'), !t ? '—' : marks.length ? <>{marks.map((x) => <><span class={`amv t-${x.mark}`} title={tr(MARK_TEXT[x.mark])}>{x.label}</span>{' '}</>)}</> : tr('Todas son la principal de los maestros')],
  ];
  const face = (
        <div
          class={`acard big ${c.state} ${c.metal ? `m-${c.metal}` : ''} ${c.grey ? 'grey' : ''} ${c.lapse === 'review' ? 'lapsed' : ''}`}
          style={{ transform: `perspective(1100px) rotateX(${rx.toFixed(1)}deg) rotateY(${ry.toFixed(1)}deg)`, transition: `transform ${tilt.on ? '.08s' : '.5s'} ease-out`, '--fx': `${(tilt.x * 100).toFixed(0)}%`, '--fy': `${(tilt.y * 100).toFixed(0)}%` } as any}
          onPointerMove={move as any} onPointerLeave={() => setTilt({ x: 0.5, y: 0.5, on: false })}
        >
          <span class="acard-band">
            <span class="acard-title">{title}</span>
            <span class="acard-no">{dexNo(c.no)}</span>
          </span>
          <span class="acard-art">
            {c.fen && <MiniBoard fen={c.fen} color={c.rep.color} />}
            {c.state === 'earned' && <i class="acard-foil live" aria-hidden="true" />}
          </span>
          <span class="acard-text">
            {marks.length
              ? <span class="acard-subrow"><FaceMarks marks={marks} /></span>
              : <span class="acard-sub">{c.line.black.trim() && c.line.black !== '?' ? `${c.line.black} · ` : ''}{c.rep.name}</span>}
            {c.state === 'stale' && <span class="acard-foot"><span class="acard-meta">{tr('A revalidar')}</span></span>}
          </span>
        </div>
  );
  return (
    <div class="sheet-backdrop acard-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div class="acard-sheet" role="dialog" aria-label={tr('Ficha: {0}', title)}>
        {findings.length === 0 ? face : (
          <div class="acard-turn">
            <Flip turned={turned} front={face} back={f && <div class={`acard big back ${c.state} ${c.metal ? `m-${c.metal}` : ''}`}><CardBack f={f} title={title} tag={dexNo(c.no)} /></div>} />
            <div class="acard-turn-row">
              <button type="button" class="btn ghost small" aria-pressed={turned} onClick={() => setTurned(!turned)}><Icon name="refresh" size={16} />{turned ? tr('Ver la cara') : findings.length > 1 ? tr('Reverso · {0} ideas', findings.length) : tr('Ver el reverso')}</button>
              {turned && findings.length > 1 && <span class="acard-pager"><button type="button" class="icon-btn" aria-label={tr('Idea anterior')} disabled={which <= 0} onClick={() => setWhich(which - 1)}><Icon name="back" size={18} /></button>{tr('{0} de {1}', which + 1, findings.length)}<button type="button" class="icon-btn" aria-label={tr('Idea siguiente')} disabled={which >= findings.length - 1} onClick={() => setWhich(which + 1)}><Icon name="chevron" size={18} /></button></span>}
              {turned && f && (drop
                ? <><button type="button" class="btn danger small" onClick={() => { setWhich(0); onDrop(f.id); }}>{tr('Borrar')}</button><button type="button" class="btn ghost small" onClick={() => setDrop(false)}>{tr('No')}</button></>
                : <button type="button" class="icon-btn" aria-label={tr('Borrar esta idea')} title={tr('Borrar esta idea')} onClick={() => setDrop(true)}><Icon name="trash" size={17} /></button>)}
            </div>
            {turned && f && <p class="hint-text">{f.n > 1 ? tr('Te ha salido {0} veces; la última, {1}.', f.n, agoText(daysSince(f.last, localDay()))) : tr('Encontrada {0}, contra un rival de {1}.', agoText(daysSince(f.last, localDay())), f.elo)}</p>}
          </div>
        )}
        <div class="acard-info">
          <span class="eyebrow">{tr('Ficha')}</span>
          <dl class="acard-facts">
            {facts.map(([k, v]) => <div><dt>{k}</dt><dd>{v}</dd></div>)}
          </dl>
          {c.state === 'earned' && c.grey && <p>{tr('En grises: la ganaste con Netero. Juégala sin errores en una partida (Entrenar) para darle su color.')}</p>}
          {c.state === 'stale' && <p>{tr('La línea cambió desde que la ganaste: complétala de nuevo sin errores para recuperarla.')}</p>}
          {c.lapse === 'review' && c.clock && <p>{c.grey ? tr('Hace {0} que no la repasas. Complétala sin errores en Netero o en una partida.', spanText(daysSince(c.clock, localDay()))) : tr('Hace {0} que no la repasas. Complétala sin errores en Netero o en una partida y vuelve su holograma.', spanText(daysSince(c.clock, localDay())))}</p>}
          <p class="acard-moves" aria-label={tr('La línea')}>
            {tokens.map((k) => <><span class={`amv ${k.mark ? `t-${k.mark}` : ''} ${k.branch ? 'branch' : ''}`} title={k.mark ? MARK_TEXT[k.mark] : k.branch ? tr('Aquí se separa de las demás líneas') : undefined}>{k.text}</span>{' '}</>)}
          </p>
          {t
            ? <p class="acard-legend">{tx('{0} no es la principal de los maestros · {1} ningún maestro la jugó · {2} donde se separa', <span class="amv t-a">{tr('Curaduría')}</span>, <span class="amv t-n">{tr('Novedad')}</span>, <span class="amv branch">{tr('subrayada')}</span>)}</p>
            : <p class="hint-text">{tr('Depura el repertorio para completar la ficha: medalla, peso, partidas, evaluación y qué jugadas tuyas son de curaduría o novedad.')}</p>}
          <div class="row-actions">
            <button type="button" class={`btn ${c.lapse === 'review' || c.state === 'stale' ? 'primary' : 'ghost'}`} onClick={onReview}
              title={tr('Esta línea sola en Netero. Si sale limpia a la primera, cuenta como repaso.')}><Icon name="netero" size={18} />{tr('Repasar en Netero')}</button>
            <button ref={ref} type="button" class="btn ghost" onClick={onClose}>{tr('Cerrar')}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
