/**
 * Biblioteca › the open repertoire: every line, the player's own sets, and what goes into training.
 * Lines are dragged between sets by their handle (mouse, pen or finger) or moved from their ⋯ menu;
 * the search finds lines by name or by move (Spanish or English letters) and acts on all of them at once.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Line, Repertoire } from '../../shared/types';
import { lineFp, lineShares, type LineStat } from '../../shared/coverage';
import {
  buildIndex, createSet, deleteSet, emptySetsFor, excerpt, foldSet, layoutChapter, lineTitle, lineSub, matchLine, moveLines,
  moveTokens, nextInOrder, onlyLines, parseQuery, renameSet, setLinesOn, shiftSet, trainingOrder,
  type LineSet, type LineView, type MoveToken, type Picks,
} from '../lib/picks';
import { prefs } from '../lib/prefs';
import { FORJA, heatOf, type Heat } from '../../shared/forja';
import type { AttemptLog } from '../../shared/netero';
import { traceLine } from '../../shared/repertoire';
import { Check, Dots, Grip, Icon, PieceDot, Segmented } from './parts';
import { plural, scoreText, shareText } from './format';
import { tr, tx, getLang } from '../lib/i18n';

type CheckState = 'on' | 'off' | 'mixed';
const stateOf = (keys: string[], off: Set<string>): CheckState => {
  const n = keys.filter((k) => !off.has(k)).length;
  return n === 0 ? 'off' : n === keys.length ? 'on' : 'mixed';
};

type Menu =
  | { kind: 'line'; view: LineView }
  | { kind: 'set'; set: LineSet; rep: string; siblings: string[] }
  | { kind: 'group'; keys: string[]; rep: string };

interface Props {
  worldId: string;
  reps: Repertoire[];
  picks: Picks;
  onChange(next: Picks): void;
  toast(t: string, k?: 'info' | 'good' | 'bad'): void;
  /** random, or one line after another as this list shows them */
  lineOrder: 'random' | 'ordered';
  /** in order: the last line started or skipped */
  orderAt: string | undefined;
  onLineOrder(v: 'random' | 'ordered'): void;
  onRestartOrder(): void;
  /** the owner of the repertoire can also edit a line from its ⋯ menu */
  onEditLine?(action: LineEditAction, view: LineView): void;
  /** there is another chapter to move a line to */
  canMove?: boolean;
  /** each line's chance and score from the last «Depuración» (by fingerprint), for «Más probable» and «Más fuerte» */
  stats?: Record<string, LineStat> | null;
  /** false in a tournament's preparation, which is never depurated: only the player's order */
  canRank?: boolean;
  /** Progreso's attempts by line (account only): the Forja's embers */
  attempts?: AttemptLog | null;
  /** the viewer: a line on the board (at `ply`, e.g. the first move a search found) */
  onOpenLine?(view: LineView, ply?: number): void;
}

type Sort = 'mine' | 'prob' | 'eval';


type LineEditAction = 'rename' | 'trim' | 'delete' | 'extend' | 'branch' | 'move';

export function LineManager({ worldId, reps, picks, onChange, toast, lineOrder, orderAt, onLineOrder, onRestartOrder, onEditLine, canMove, stats, canRank = true, attempts, onOpenLine }: Props) {
  // Forja: each line's heat, from Progreso's attempts (nothing without an account)
  const heats = useMemo(() => new Map(Object.entries(attempts ?? {}).map(([k, a]) => [k, heatOf(a)])), [attempts, getLang()]);
  const heatFor = (k: string) => heats.get(k);
  /** a line's row: the viewer opens on it (on the first move a search found), or without one its notation unfolds */
  const openLine = (v: LineView, hit?: Set<number>) => {
    if (onOpenLine) { onOpenLine(v, hit && hit.size ? Math.min(...hit) + 1 : undefined); return; }
    const id = v.rep.id + ':' + v.key;
    setFull(full === id ? null : id);
  };
  const index = useMemo(() => buildIndex(reps), [reps, getLang()]);
  const repIds = useMemo(() => reps.map((r) => r.id), [reps, getLang()]);
  const allViews = useMemo(() => reps.flatMap((r) => index.get(r.id) ?? []), [index, reps, getLang()]);
  const allKeys = useMemo(() => new Set(allViews.map((v) => v.key)), [allViews, getLang()]);
  const off = useMemo(() => new Set(picks.off), [picks.off, getLang()]);
  const [query, setQuery] = useState('');
  const q = useMemo(() => parseQuery(query), [query, getLang()]);
  const hits = useMemo(() => {
    if (!q) return null;
    const m = new Map<string, Set<number>>();
    for (const v of allViews) { const r = matchLine(v, q); if (r.ok) m.set(v.rep.id + ':' + v.key, r.plies); }
    return m;
  }, [q, allViews, getLang()]);
  const hitKeys = useMemo(() => (hits ? [...new Set([...hits.keys()].map((k) => k.slice(k.indexOf(':') + 1)))] : []), [hits, getLang()]);
  // «Más probable» / «Más fuerte»: one list of every line (or the search's), ranked; lines without data go last
  const [sort, setSortState] = useState<Sort>(() => (canRank ? prefs.libSort(worldId) : null) ?? 'mine');
  const setSort = (v: Sort) => { setSortState(v); prefs.saveLibSort(worldId, v); };
  const statOf = useMemo(() => {
    const m = new Map<LineView, LineStat | undefined>();
    for (const v of allViews) m.set(v, stats?.[lineFp(v.rep.color, v.line)]);
    return m;
  }, [allViews, stats, getLang()]);
  // «Más probable»: each line's weight in the repertoire (its colour's lines add up to 100 %)
  const shareOf = useMemo(() => {
    const m = new Map<LineView, number | null>();
    for (const color of ['w', 'b'] as const) {
      const vs = allViews.filter((v) => v.rep.color === color);
      const sh = lineShares(vs.map((v) => statOf.get(v)?.p));
      vs.forEach((v, i) => m.set(v, sh[i]));
    }
    return m;
  }, [allViews, statOf, getLang()]);
  const ranked = useMemo(() => {
    if (sort === 'mine') return null;
    // «Más fuerte»: the opponent's strongest first, the worst score for the player (where attention is needed)
    const pick = (v: LineView) => { if (sort === 'prob') return shareOf.get(v) ?? null; const e = statOf.get(v)?.e; return typeof e === 'number' ? -e : null; };
    const shown = hits ? allViews.filter((v) => hits.has(v.rep.id + ':' + v.key)) : allViews;
    return shown.map((v, i) => ({ v, i, x: pick(v) })).sort((a, b) => (a.x === null ? (b.x === null ? a.i - b.i : 1) : b.x === null ? -1 : b.x - a.x || a.i - b.i));
  }, [sort, statOf, shareOf, allViews, hits, getLang()]);
  const withData = useMemo(() => allViews.filter((v) => statOf.get(v)).length, [allViews, statOf, getLang()]);
  const [open, setOpenState] = useState<string[]>(() => prefs.libOpen(worldId) ?? (reps.length === 1 ? [reps[0].id] : []));
  const setOpen = (ids: string[]) => { setOpenState(ids); prefs.saveLibOpen(worldId, ids); };
  const [full, setFull] = useState<string | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [creating, setCreating] = useState<string | null>(null);
  const drag = useLineDrag((key, from, target) => {
    const owner = picks.sets.find((s) => s.lines.includes(key))?.id ?? null;
    const to = target.startsWith('set:') ? target.slice(4) : null;
    if (to === owner) return;
    onChange(moveLines(picks, [key], to));
    const name = to ? picks.sets.find((s) => s.id === to)?.name : null;
    toast(name ? tr('Línea movida a «{0}».', name) : tr('Línea fuera de su conjunto.'));
    void from;
  });

  // in order: the line that comes next (marked in the list)
  const next = useMemo(
    () => (lineOrder === 'ordered' ? nextInOrder(trainingOrder(reps, picks), off, orderAt) : null),
    [lineOrder, reps, picks.sets, off, orderAt, getLang()],
  );
  const isNext = (v: LineView) => !!next && next.item.rep.id === v.rep.id && next.item.key === v.key;
  const total = allViews.length;
  const narrow = window.innerWidth < 520;
  const active = allViews.filter((v) => !off.has(v.key)).length;
  const setsShown = picks.sets.length;

  /* ---------- actions ---------- */
  const toggle = (keys: string[], state: CheckState) => onChange(setLinesOn(picks, keys, state !== 'on'));

  function newSet(rep: string, name: string, keys: string[] = []) {
    const n = name.trim();
    if (!n) return;
    const r = createSet(picks, n, rep, keys);
    onChange(r.picks);
    setCreating(null);
    toast(keys.length ? tr('Conjunto «{0}» creado con {1}.', n, plural(keys.length, 'línea', 'líneas')) : tr('Conjunto «{0}» creado: arrastra líneas a él.', n), 'good');
  }

  return (
    <div class={`lm ${drag.state ? 'is-dragging' : ''}`}>
      <div class="lm-top">
        <p class="summary">
          {tx('En juego: {0} de {1}', <strong>{active}</strong>, plural(total, 'línea', 'líneas'))}
          {setsShown > 0 && <> · {plural(setsShown, 'conjunto', 'conjuntos')}</>}.
        </p>
        {active < total && <button type="button" class="btn ghost small" onClick={() => onChange(setLinesOn(picks, [...allKeys], true))}>{tr('Activar todas')}</button>}
      </div>

      <div class="lm-order" role="group" aria-label={tr('Orden de entrenamiento')}>
        <Segmented id="lm-order" value={lineOrder} options={[{ value: 'random', label: tr('Al azar') }, { value: 'ordered', label: tr('En orden') }]} onChange={onLineOrder} />
        <p class="lm-order-text">
          {lineOrder === 'random'
            ? tr('Cada partida toma al azar una de las líneas en juego.')
            : next
              ? (reps.length > 1 ? tx('Una tras otra, en el orden de esta lista. Sigue la {0} de {1}, en «{2}».', <strong>{next.pos}</strong>, next.total, next.item.rep.name) : tx('Una tras otra, en el orden de esta lista. Sigue la {0} de {1}.', <strong>{next.pos}</strong>, next.total))
              : tr('Una tras otra, en el orden de esta lista.')}
        </p>
        {next && next.pos > 1 && <button type="button" class="btn ghost small" onClick={() => { onRestartOrder(); toast(tr('El orden vuelve a empezar por la primera línea.')); }}>{tr('Volver a la primera')}</button>}
      </div>

      <div class="lm-search">
        <Icon name="search" size={18} />
        <input
          id="lm-query" class="input" type="search" value={query} autocomplete="off" spellcheck={false} enterkeyhint="search"
          placeholder={narrow ? tr('Nombre o jugada (12.Ae3)') : tr('Busca por nombre o jugada: Alapin, 12.Ae3, Cf6…')} aria-label={tr('Buscar líneas por nombre o jugada')}
          onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
          onKeyDown={(e) => { if (e.key === 'Escape') setQuery(''); }}
        />
        {query && <button type="button" class="icon-btn lm-clear" aria-label={tr('Borrar búsqueda')} onClick={() => setQuery('')}><Icon name="x" size={18} /></button>}
      </div>

      <div class="lm-sort" role="group" aria-label={tr('Ordenar las líneas')}>
        {canRank && <Segmented id="lm-sort" value={sort} options={[{ value: 'mine', label: tr('Mi orden') }, { value: 'prob', label: tr('Más probable') }, { value: 'eval', label: tr('Más fuerte') }]} onChange={(v) => setSort(v as Sort)} />}
        {sort !== 'mine' && (
          <p class="lm-order-text">
            {sort === 'prob' ? tr('Primero las que el rival más juega: el peso de cada línea en el repertorio (entre todas suman el 100 %).') : tr('Primero las más fuertes del rival: las que peor acaban para ti según Stockfish, las más críticas.')}
            {withData === 0 ? tr(' Aún no hay datos: pulsa «Depuración del repertorio».') : withData < total ? tr(' Sin datos (al final): {0}, nuevas o cambiadas desde la última depuración.', total - withData) : ''}
            {' '}{tr('Es solo una vista: no cambia tus conjuntos ni el orden de entrenamiento.')}
          </p>
        )}
      </div>

      {q && hits && (
        <div class="lm-results" role="status">
          {hitKeys.length === 0
            ? <span class="lm-res-text">{tr('Ninguna línea coincide con «{0}».', q.raw)}</span>
            : (
              <>
                <span class="lm-res-text">{tx('{0} · {1} en juego', <strong>{plural(hitKeys.length, 'línea coincide', 'líneas coinciden')}</strong>, hitKeys.filter((k) => !off.has(k)).length)}</span>
                <div class="lm-res-actions">
                  <button type="button" class="btn primary small" onClick={() => { onChange(onlyLines(picks, hitKeys, [...allKeys])); toast(hitKeys.length === 1 ? tr('Ahora entrenas solo esta línea.') : tr('Ahora entrenas solo estas {0} líneas.', hitKeys.length), 'good'); }}>{hitKeys.length === 1 ? tr('Entrenar solo esta') : tr('Entrenar solo estas')}</button>
                  {hitKeys.some((k) => off.has(k)) && <button type="button" class="btn ghost small" onClick={() => onChange(setLinesOn(picks, hitKeys, true))}>{tr('Activar')}</button>}
                  {hitKeys.some((k) => !off.has(k)) && <button type="button" class="btn ghost small" onClick={() => onChange(setLinesOn(picks, hitKeys, false))}>{tr('Desactivar')}</button>}
                  <button type="button" class="btn ghost small" onClick={() => setMenu({ kind: 'group', keys: hitKeys, rep: allViews.find((v) => hits.has(v.rep.id + ':' + v.key))!.rep.id })}>{tr('Agrupar…')}</button>
                </div>
              </>
            )}
        </div>
      )}

      {ranked && (
        <ol class="lm-lines lm-ranked" aria-label={sort === 'prob' ? tr('Líneas, de más a menos probable') : tr('Líneas, de la más fuerte del rival a la más cómoda para ti')}>
          {ranked.map(({ v, x }, i) => (
            <LineRow v={v} key={v.rep.id + ':' + v.key} heat={heatFor(v.key)} rank={i + 1} chapter={reps.length > 1 ? v.rep.name : undefined}
              stat={x === null ? '—' : sort === 'prob' ? shareText(x) : scoreText(-x)} statKind={x === null ? 'none' : sort === 'eval' ? (-x > 40 ? 'good' : -x < -80 ? 'bad' : 'even') : 'prob'}
              on={!off.has(v.key)} next={isNext(v)} hits={hits?.get(v.rep.id + ':' + v.key)} full={full === v.rep.id + ':' + v.key}
              onFull={() => openLine(v, hits?.get(v.rep.id + ':' + v.key))} opens={!!onOpenLine} onToggle={() => onChange(setLinesOn(picks, [v.key], off.has(v.key)))}
              onMenu={() => setMenu({ kind: 'line', view: v })} editable={!!onEditLine} dragging={false} />
          ))}
        </ol>
      )}

      {!ranked && <ul class="rep-list">
        {reps.map((rep) => {
          const views = index.get(rep.id) ?? [];
          const keys = views.map((v) => v.key);
          const st = stateOf(keys, off);
          const isOpen = !!q || open.includes(rep.id);
          const shown = q ? views.filter((v) => hits!.has(rep.id + ':' + v.key)) : views;
          if (q && shown.length === 0) return null;
          const on = keys.filter((k) => !off.has(k)).length;
          const lay = layoutChapter(views, picks, repIds);
          const empties = emptySetsFor(rep.id, picks, allKeys, repIds);
          const order = new Map(picks.sets.map((s, i) => [s.id, i]));
          const blocks = [...lay.sets, ...empties.map((set) => ({ set, lines: [] as LineView[] }))].sort((a, b) => order.get(a.set.id)! - order.get(b.set.id)!);
          const siblings = blocks.map((b) => b.set.id);
          return (
            <li class={`rep ${st === 'off' ? 'off' : ''}`} key={rep.id}>
              <div class="rep-main">
                <Check id={`rep-${rep.id}`} state={st} label={tr('Entrenar {0}', rep.name)} onToggle={() => toggle(keys, st)} />
                <PieceDot color={rep.color} />
                <button type="button" class="rep-id rep-open" aria-expanded={isOpen} onClick={() => !q && setOpen(isOpen ? open.filter((x) => x !== rep.id) : [...open, rep.id])}>
                  <span class="rep-name">{rep.name}</span>
                  <span class="rep-meta">{rep.color === 'w' ? tr('Blancas') : tr('Negras')} · {on === keys.length ? plural(keys.length, 'línea', 'líneas') : tr('{0} de {1} líneas en juego', on, keys.length)}{blocks.length > 0 && ` · ${plural(blocks.length, 'conjunto', 'conjuntos')}`}</span>
                </button>
                {!q && (
                  <button type="button" class="icon-btn" aria-label={isOpen ? tr('Plegar {0}', rep.name) : tr('Ver las líneas de {0}', rep.name)} aria-expanded={isOpen} onClick={() => setOpen(isOpen ? open.filter((x) => x !== rep.id) : [...open, rep.id])}>
                    <span class={`chev ${isOpen ? 'open' : ''}`}><Icon name="chevron" size={18} /></span>
                  </button>
                )}
              </div>

              {isOpen && (
                <div class="lm-body">
                  {blocks.map(({ set, lines }) => {
                    const vis = q ? lines.filter((v) => hits!.has(rep.id + ':' + v.key)) : lines;
                    if (q && vis.length === 0) return null;
                    const sk = lines.map((v) => v.key);
                    const sst = lines.length ? stateOf(sk, off) : 'off';
                    const closed = !q && !!set.closed;
                    const onIn = sk.filter((k) => !off.has(k)).length;
                    return (
                      <section class={`lm-set ${closed ? 'closed' : ''} ${drag.state?.over === 'set:' + set.id ? 'drop' : ''}`} data-drop={`set:${set.id}`} data-rep={rep.id} key={set.id} aria-label={tr('Conjunto {0}', set.name)}>
                        <header class="lm-set-head">
                          {lines.length > 0
                            ? <Check state={sst} label={tr('Entrenar el conjunto {0}', set.name)} onToggle={() => toggle(sk, sst)} />
                            : <span class="check-spacer" />}
                          <button type="button" class="lm-set-title" aria-expanded={!closed} onClick={() => !q && onChange(foldSet(picks, set.id, !set.closed))}>
                            <span class={`chev ${closed ? '' : 'open'}`}><Icon name="chevron" size={16} /></span>
                            <span class="lm-set-name">{set.name}</span>
                            <span class="lm-count" title={tr('{0} de {1} en juego', onIn, lines.length)}>{lines.length === onIn ? lines.length : `${onIn}/${lines.length}`}</span>
                          </button>
                          <button type="button" class="icon-btn lm-more" aria-label={tr('Opciones del conjunto {0}', set.name)} onClick={() => setMenu({ kind: 'set', set, rep: rep.id, siblings })}><Dots /></button>
                        </header>
                        {!closed && (vis.length
                          ? <ol class="lm-lines">{vis.map((v) => <LineRow v={v} on={!off.has(v.key)} next={isNext(v)} hits={hits?.get(rep.id + ':' + v.key)} full={full === rep.id + ':' + v.key} onFull={() => openLine(v, hits?.get(rep.id + ':' + v.key))} opens={!!onOpenLine} onToggle={() => onChange(setLinesOn(picks, [v.key], off.has(v.key)))} onMenu={() => setMenu({ kind: 'line', view: v })} editable={!!onEditLine} onGrab={(e) => drag.start(e, v)} dragging={drag.state?.key === v.key && drag.state.rep === rep.id} heat={heatFor(v.key)} />)}</ol>
                          : <p class="lm-empty">{tx('Arrastra líneas aquí, o usa {0} › Mover en cada línea.', <Dots size={14} />)}</p>)}
                      </section>
                    );
                  })}

                  {(() => {
                    const vis = q ? lay.loose.filter((v) => hits!.has(rep.id + ':' + v.key)) : lay.loose;
                    if (q && vis.length === 0) return null;
                    if (!vis.length && !blocks.length) return null;
                    return (
                      <section class={`lm-set loose ${blocks.length ? '' : 'bare'} ${drag.state?.over === 'loose:' + rep.id ? 'drop' : ''}`} data-drop={`loose:${rep.id}`} data-rep={rep.id} aria-label={tr('Líneas sin conjunto')}>
                        {blocks.length > 0 && <header class="lm-loose-head"><span>{tr('Sin conjunto')}</span><span class="lm-count">{lay.loose.length}</span></header>}
                        {vis.length
                          ? <ol class="lm-lines">{vis.map((v) => <LineRow v={v} on={!off.has(v.key)} next={isNext(v)} hits={hits?.get(rep.id + ':' + v.key)} full={full === rep.id + ':' + v.key} onFull={() => openLine(v, hits?.get(rep.id + ':' + v.key))} opens={!!onOpenLine} onToggle={() => onChange(setLinesOn(picks, [v.key], off.has(v.key)))} onMenu={() => setMenu({ kind: 'line', view: v })} editable={!!onEditLine} onGrab={(e) => drag.start(e, v)} dragging={drag.state?.key === v.key && drag.state.rep === rep.id} heat={heatFor(v.key)} />)}</ol>
                          : <p class="lm-empty">{tr('Todas las líneas están en algún conjunto. Arrastra una aquí para sacarla.')}</p>}
                      </section>
                    );
                  })()}

                  {!q && (creating === rep.id
                    ? <NameForm label={tr('Nombre del conjunto')} placeholder={tr('Por ejemplo: Alapin')} submit={tr('Crear')} focus="always" onSubmit={(n) => newSet(rep.id, n)} onCancel={() => setCreating(null)} />
                    : <button type="button" class="btn ghost small lm-new" onClick={() => setCreating(rep.id)}><Icon name="plus" size={16} />{tr('Nuevo conjunto')}</button>)}
                </div>
              )}
            </li>
          );
        })}
      </ul>}

      {drag.state && <div class="lm-ghost" ref={drag.ghost} aria-hidden="true"><Grip size={16} />{drag.state.title}</div>}

      {menu?.kind === 'line' && (
        <MoveSheet
          title={lineTitle(menu.view.line, menu.view.index)}
          eyebrow={onEditLine ? tr('Línea') : tr('Mover línea')}
          edit={onEditLine ? (a) => { const v = menu.view; setMenu(null); onEditLine(a, v); } : undefined}
          canMove={canMove}
          current={picks.sets.find((s) => s.lines.includes(menu.view.key))?.id ?? null}
          sets={setsFor(menu.view.rep.id)}
          onPick={(id) => { onChange(moveLines(picks, [menu.view.key], id)); setMenu(null); toast(id ? tr('Línea movida a «{0}».', picks.sets.find((s) => s.id === id)!.name) : tr('Línea fuera de su conjunto.')); }}
          onCreate={(n) => { newSet(menu.view.rep.id, n, [menu.view.key]); setMenu(null); }}
          onClose={() => setMenu(null)}
        />
      )}
      {menu?.kind === 'group' && (
        <MoveSheet
          title={plural(menu.keys.length, 'línea encontrada', 'líneas encontradas')}
          eyebrow={tr('Agrupar «{0}»', q?.raw ?? '')}
          current={undefined}
          sets={setsFor(null)}
          suggestion={q?.raw ?? ''}
          onPick={(id) => { onChange(moveLines(picks, menu.keys, id)); setMenu(null); toast(id ? tr('{0} a «{1}».', plural(menu.keys.length, 'línea movida', 'líneas movidas'), picks.sets.find((s) => s.id === id)!.name) : tr('Líneas fuera de sus conjuntos.')); }}
          onCreate={(n) => { newSet(menu.rep, n, menu.keys); setMenu(null); }}
          onClose={() => setMenu(null)}
        />
      )}
      {menu?.kind === 'set' && (
        <SetSheet
          set={menu.set}
          canUp={menu.siblings.indexOf(menu.set.id) > 0}
          canDown={menu.siblings.indexOf(menu.set.id) < menu.siblings.length - 1}
          onRename={(n) => { onChange(renameSet(picks, menu.set.id, n)); setMenu(null); }}
          onShift={(d) => { onChange(shiftSet(picks, menu.set.id, d, menu.siblings)); setMenu(null); }}
          onDelete={() => { onChange(deleteSet(picks, menu.set.id)); setMenu(null); toast(tr('Conjunto «{0}» eliminado. Sus líneas siguen en el repertorio.', menu.set.name)); }}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );

  /** The sets a line of `rep` can go to: those shown in that chapter (or every set, for a search across chapters). */
  function setsFor(rep: string | null): LineSet[] {
    if (!rep) return picks.sets;
    const views = index.get(rep) ?? [];
    const keys = new Set(views.map((v) => v.key));
    const empties = new Set(emptySetsFor(rep, picks, allKeys, repIds).map((s) => s.id));
    return picks.sets.filter((s) => empties.has(s.id) || s.lines.some((k) => keys.has(k)));
  }
}

/* ---------------- one line ---------------- */

function Moves({ tokens }: { tokens: MoveToken[] }) {
  return <>{tokens.map((t, i) => <>{i > 0 && ' '}{t.num && <span class="mn">{t.num}</span>}{t.hit ? <mark>{t.text}</mark> : t.text}</>)}</>;
}

function LineRow({ v, on, next, hits, full, onFull, onToggle, onMenu, onGrab, dragging, editable, rank, chapter, stat, statKind, heat, opens }: {
  /** the row opens the viewer (instead of unfolding the notation) */
  opens?: boolean;
  v: LineView; on: boolean; next: boolean; hits?: Set<number>; full: boolean; dragging: boolean; editable?: boolean;
  /** Forja: its embers (account only) */
  heat?: Heat;
  onFull(): void; onToggle(): void; onMenu(): void;
  /** without it (a ranked view) the line cannot be dragged: its place shows its rank */
  onGrab?(e: PointerEvent): void;
  rank?: number; chapter?: string; stat?: string; statKind?: 'prob' | 'good' | 'bad' | 'even' | 'none';
}) {
  const title = lineTitle(v.line, v.index);
  const sub = lineSub(v.line);
  // the PGN's Event, which the master uses to say which system the line belongs to (London Jobava, Trompowsky…)
  const event = v.line.event.trim();
  const tag = event && event !== title ? event : '';
  const ex = excerpt(v, hits);
  const moves = Math.ceil(v.sans.length / 2);
  return (
    <li class={`lm-line ${on ? '' : 'off'} ${dragging ? 'lifted' : ''} ${next ? 'is-next' : ''}`}>
      {onGrab
        ? <span class="lm-grip" title={tr('Arrastrar a otro conjunto')} onPointerDown={(e) => onGrab(e as unknown as PointerEvent)}><Grip /></span>
        : <span class="lm-rank" aria-label={rank ? tr('Puesto {0}', rank) : undefined}>{rank}</span>}
      <Check state={on ? 'on' : 'off'} label={tr('Entrenar {0}', title)} onToggle={onToggle} />
      <button type="button" class="lm-text" aria-expanded={opens ? undefined : full} aria-haspopup={opens ? 'dialog' : undefined} onClick={onFull}
        title={opens ? tr('Ver en el tablero') : full ? tr('Ocultar las jugadas') : tr('Ver todas las jugadas')}>
        {next && <span class="lm-next">{tr('Siguiente en el orden')}</span>}
        {(tag || chapter) && <span class="lm-event">{[chapter, tag].filter(Boolean).join(' · ')}</span>}
        <span class="lm-title"><span class="lm-name">{title}</span>{sub && <span class="lm-sub">{sub}</span>}{heat && <Embers h={heat} line={v.line} />}</span>
        {!full && <span class="lm-moves">{ex.head && '… '}<Moves tokens={ex.tokens} />{ex.tail && ' …'}</span>}
      </button>
      {stat !== undefined
        ? <span class={`lm-stat ${statKind ?? ''}`} title={tr('{0} jugadas', moves)}>{stat}</span>
        : <span class="lm-len">{tr('{0} jug.', moves)}</span>}
      <button type="button" class="icon-btn lm-more" aria-label={`${editable ? tr('Opciones de') : tr('Mover')} ${title}`} onClick={onMenu}><Dots /></button>
      {full && <p class="lm-full"><Moves tokens={moveTokens(v, 0, v.sans.length, hits)} /></p>}
    </li>
  );
}

/** Forja: a line's embers (hot), or the mark of a forged line; nothing for a cold one. */
export function Embers({ h, line }: { h: Heat; line: Line }) {
  if (!h.heat && !h.forged) return null;
  const at = h.burnsAt !== null ? traceLine(line)?.steps[h.burnsAt]?.label : undefined;
  const what = h.heat
    ? tr('Al rojo: {0} de {1} brasas · {2} de {3} días limpios para forjarla{4}', h.heat, FORJA.maxHeat, h.cleanDays, FORJA.cleanDays, at ? tr(' · se quema en {0}', at) : '')
    : tr('Forjada: tras fallar, salió limpia tres días distintos');
  return (
    <span class={`lm-forja ${h.heat ? `h${h.heat}` : 'forged'}`} title={what} aria-label={what} role="img">
      {h.heat
        ? Array.from({ length: FORJA.maxHeat }, (_, i) => <i class={i < h.heat ? 'lit' : ''}><Icon name="flame" size={13} /></i>)
        : <Icon name="check" size={13} />}
    </span>
  );
}

/* ---------------- sheets ---------------- */

/**
 * `focus`: put the cursor in it at once — `always` when the person asked for this form, `pointer` only with a mouse
 * (on a phone, a menu that opens with the keyboard up hides what it is about).
 */
function NameForm({ label, placeholder, submit, initial = '', onSubmit, onCancel, focus = 'pointer' }: {
  label: string; placeholder: string; submit: string; initial?: string; onSubmit(n: string): void; onCancel?(): void; focus?: 'always' | 'pointer';
}) {
  const [v, setV] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focus === 'pointer' && !matchMedia('(pointer: fine)').matches) return;
    ref.current?.focus({ preventScroll: true });
    ref.current?.select();
  }, []);
  return (
    <form class="lm-form" onSubmit={(e) => { e.preventDefault(); if (v.trim()) onSubmit(v); }}>
      <input ref={ref} class="input small" value={v} maxLength={60} placeholder={placeholder} aria-label={label} onInput={(e) => setV((e.target as HTMLInputElement).value)} onKeyDown={(e) => { if (e.key === 'Escape' && onCancel) { e.stopPropagation(); onCancel(); } }} />
      <button type="submit" class="btn primary small" disabled={!v.trim()}>{submit}</button>
      {onCancel && <button type="button" class="btn ghost small" onClick={onCancel}>{tr('Cancelar')}</button>}
    </form>
  );
}

function Sheet({ label, onClose, children }: { label: string; onClose(): void; children: any }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, []);
  return (
    <div class="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div class="sheet lm-sheet" role="dialog" aria-label={label}>{children}</div>
    </div>
  );
}

function MoveSheet({ eyebrow, title, current, sets, suggestion = '', onPick, onCreate, onClose, edit, canMove }: {
  eyebrow: string; title: string; current: string | null | undefined; sets: LineSet[]; suggestion?: string;
  onPick(id: string | null): void; onCreate(name: string): void; onClose(): void;
  edit?(action: LineEditAction): void; canMove?: boolean;
}) {
  return (
    <Sheet label={eyebrow} onClose={onClose}>
      <div class="gate-body">
        <span class="eyebrow">{eyebrow}</span>
        <h2 class="lm-sheet-title">{title}</h2>
        {edit && (
          <div class="row-actions lm-edit">
            <button type="button" class="btn ghost small" onClick={() => edit('extend')}><Icon name="next" size={16} />{tr('Alargar')}</button>
            <button type="button" class="btn ghost small" onClick={() => edit('branch')}><Icon name="plus" size={16} />{tr('Nueva línea desde aquí')}</button>
            <button type="button" class="btn ghost small" onClick={() => edit('trim')}><Icon name="x" size={16} />{tr('Recortar')}</button>
            <button type="button" class="btn ghost small" onClick={() => edit('rename')}><Icon name="edit" size={16} />{tr('Renombrar')}</button>
            {canMove && <button type="button" class="btn ghost small" onClick={() => edit('move')}><Icon name="library" size={16} />{tr('Mover a otro capítulo')}</button>}
            <button type="button" class="btn ghost small danger-text" onClick={() => edit('delete')}><Icon name="trash" size={16} />{tr('Borrar')}</button>
          </div>
        )}
        {edit && <span class="field-label">{tr('Mover a un conjunto')}</span>}
      </div>
      <div class="lm-targets" role="list">
        {sets.map((s) => (
          <button type="button" role="listitem" class={`lm-target ${current === s.id ? 'current' : ''}`} disabled={current === s.id} onClick={() => onPick(s.id)}>
            <span>{s.name}</span><span class="lm-count">{current === s.id ? tr('Aquí está') : s.lines.length}</span>
          </button>
        ))}
        {current !== undefined
          ? current !== null && <button type="button" role="listitem" class="lm-target loose" onClick={() => onPick(null)}><span>{tr('Sacar del conjunto')}</span></button>
          : sets.length > 0 && <button type="button" role="listitem" class="lm-target loose" onClick={() => onPick(null)}><span>{tr('Sacar de sus conjuntos')}</span></button>}
      </div>
      <div class="lm-sheet-new">
        <span class="field-label">{tr('Nuevo conjunto')}</span>
        <NameForm label={tr('Nombre del nuevo conjunto')} placeholder={tr('Por ejemplo: Alapin')} submit={tr('Crear')} initial={/^\d|[.…]/.test(suggestion) ? '' : suggestion.replace(/^./, (c) => c.toUpperCase())} onSubmit={onCreate} />
      </div>
      <div class="sheet-foot"><span /><button type="button" class="btn ghost" onClick={onClose}>{tr('Cerrar')}</button></div>
    </Sheet>
  );
}

function SetSheet({ set, canUp, canDown, onRename, onShift, onDelete, onClose }: {
  set: LineSet; canUp: boolean; canDown: boolean; onRename(n: string): void; onShift(d: -1 | 1): void; onDelete(): void; onClose(): void;
}) {
  const [confirm, setConfirm] = useState(false);
  return (
    <Sheet label={tr('Conjunto {0}', set.name)} onClose={onClose}>
      <div class="gate-body">
        <span class="eyebrow">{tr('Conjunto')}</span>
        <h2 class="lm-sheet-title">{set.name}</h2>
        <span class="field-label">{tr('Nombre')}</span>
        <NameForm label={tr('Nuevo nombre del conjunto')} placeholder={tr('Nombre')} submit={tr('Guardar')} initial={set.name} onSubmit={onRename} />
        <div class="row-actions">
          <button type="button" class="btn ghost small" disabled={!canUp} onClick={() => onShift(-1)}>{tr('Subir')}</button>
          <button type="button" class="btn ghost small" disabled={!canDown} onClick={() => onShift(1)}>{tr('Bajar')}</button>
        </div>
        {confirm
          ? (
            <div class="confirm">
              <span>{tr('Sus líneas no se borran: vuelven a «Sin conjunto».')}</span>
              <button type="button" class="btn danger small" onClick={onDelete}>{tr('Eliminar')}</button>
              <button type="button" class="btn ghost small" onClick={() => setConfirm(false)}>{tr('No')}</button>
            </div>
          )
          : <button type="button" class="btn ghost small danger-text lm-del" onClick={() => setConfirm(true)}><Icon name="trash" size={16} />{tr('Eliminar conjunto')}</button>}
      </div>
      <div class="sheet-foot"><span /><button type="button" class="btn ghost" onClick={onClose}>{tr('Cerrar')}</button></div>
    </Sheet>
  );
}

/* ---------------- dragging a line by its handle ---------------- */

interface DragState { key: string; rep: string; title: string; over: string | null }

function useLineDrag(onDrop: (key: string, rep: string, target: string) => void) {
  const [state, setState] = useState<DragState | null>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const live = useRef<{ x: number; y: number; dx: number; dy: number; over: string | null; data: DragState | null; scroller: HTMLElement | null; raf: number; stop: () => void } | null>(null);
  const dropRef = useRef(onDrop);
  dropRef.current = onDrop;

  const place = () => {
    const l = live.current, g = ghost.current;
    if (l && g) g.style.transform = `translate3d(${l.x - l.dx}px, ${l.y - l.dy}px, 0)`;
  };
  useLayoutEffect(place, [state?.key, state?.rep]);
  useEffect(() => () => live.current?.stop(), []);

  function hitTest() {
    const l = live.current;
    if (!l?.data) return;
    const el = (document.elementFromPoint(l.x, l.y) as HTMLElement | null)?.closest<HTMLElement>('[data-drop]');
    const over = el && el.dataset.rep === l.data.rep ? el.dataset.drop! : null;
    if (over !== l.over) { l.over = over; setState({ ...l.data, over }); }
  }

  function start(e: PointerEvent, v: LineView) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    live.current?.stop();
    const handle = e.currentTarget as HTMLElement;
    try { handle.setPointerCapture(e.pointerId); } catch { /* not supported */ }
    const row = handle.closest('li')!.getBoundingClientRect();
    const data: DragState = { key: v.key, rep: v.rep.id, title: lineTitle(v.line, v.index), over: null };
    const scroller = handle.closest<HTMLElement>('.screen.page') ?? (document.scrollingElement as HTMLElement | null);
    const move = (ev: PointerEvent) => { if (ev.pointerId !== e.pointerId) return; ev.preventDefault(); l.x = ev.clientX; l.y = ev.clientY; place(); hitTest(); };
    const up = (ev: PointerEvent) => { if (ev.pointerId !== e.pointerId) return; const over = l.over; stop(); if (over && ev.type === 'pointerup') dropRef.current(data.key, data.rep, over); };
    const key = (ev: KeyboardEvent) => { if (ev.key === 'Escape') stop(); };
    // near the top or bottom edge, the page scrolls by itself, by time and not by frame: the same speed on a
    // 120 Hz screen and on a slow phone (up to ~960 px/s at the very edge; a long pause doesn't jump)
    let last = 0;
    const tick = (now: number) => {
      const dt = last ? Math.min(now - last, 100) : 16;
      last = now;
      if (scroller) {
        const r = scroller.getBoundingClientRect();
        const top = Math.max(r.top, 0), bottom = Math.min(r.bottom, window.innerHeight);
        const zone = 72, speed = 0.96;
        let dy = 0;
        if (l.y < top + zone) dy = -Math.ceil(((top + zone - l.y) / zone) * speed * dt);
        else if (l.y > bottom - zone) dy = Math.ceil(((l.y - (bottom - zone)) / zone) * speed * dt);
        if (dy) { scroller.scrollTop += dy; hitTest(); }
      }
      l.raf = requestAnimationFrame(tick);
    };
    const stop = () => {
      cancelAnimationFrame(l.raf);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      window.removeEventListener('keydown', key);
      document.documentElement.classList.remove('lm-dragging');
      live.current = null;
      setState(null);
    };
    const l = { x: e.clientX, y: e.clientY, dx: Math.min(e.clientX - row.left, 40), dy: e.clientY - row.top, over: null as string | null, data, scroller, raf: 0, stop };
    live.current = l;
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    window.addEventListener('keydown', key);
    document.documentElement.classList.add('lm-dragging');
    l.raf = requestAnimationFrame(tick);
    setState(data);
  }

  return { state, start, ghost };
}
