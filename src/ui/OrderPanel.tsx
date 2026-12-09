/**
 * Biblioteca › «Orden indistinto» (the owner and the master): which of the player's later moves training accepts
 * first. Every candidate is found from the lines (the same position after one or two of the player's moves, in
 * every line that plays the repertoire's move there); Stockfish on this device checks that both moves are worth
 * the same, and the result is kept in the repertoire for everyone who trains it. Each one can be switched off.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Repertoire } from '../../shared/types';
import { accepted, DEFAULT_ORDER, ORDER, orderCandidates, type OrderCand, type OrderCheck, type OrderSettings } from '../../shared/order';
import type { OrderPatch } from '../lib/api';
import { Engine } from '../lib/engine';
import { pathText } from '../lib/coverage';
import { Toggle } from './parts';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const pawns = (cp: number) => (cp / 100).toFixed(2).replace('.', ',');
const SHOWN = 8;

/** Stockfish's verdict on one candidate: both moves from the position, at the deepest depth both reached. */
async function checkOne(engine: Engine, c: OrderCand): Promise<OrderCheck> {
  const a = await engine.analyse(c.fen, ORDER.evalMs, [c.e, c.m]);
  const de = a.byDepth.get(c.e), dm = a.byDepth.get(c.m);
  let depth = 0;
  if (de && dm) for (const d of de.keys()) if (dm.has(d) && d > depth) depth = d;
  if (!depth) return { ok: false, diff: 0, depth: 0 };
  const ce = de!.get(depth)!, cm = dm!.get(depth)!;
  // a mate on either side is never «worth the same» unless both are the same mate
  const mate = (x: number) => Math.abs(x) > 90000;
  const diff = mate(ce) || mate(cm) ? (ce === cm ? 0 : 10000) : Math.abs(ce - cm);
  return { ok: diff <= ORDER.maxDiffCp && depth >= ORDER.minDepth, diff, depth };
}

export function OrderPanel({ reps, order, onOrder }: {
  reps: Repertoire[];
  order: OrderSettings | null;
  onOrder(patch: OrderPatch): Promise<boolean>;
}) {
  const s = order ?? DEFAULT_ORDER;
  const cands = useMemo(() => orderCandidates(reps.flatMap((r) => r.lines.map((line) => ({ color: r.color, line })))), [reps]);
  const todo = cands.filter((c) => !c.inRep && !s.checked[c.id]);
  const [checking, setChecking] = useState<{ done: number; total: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const engine = useRef<Engine | null>(null);
  useEffect(() => () => { engine.current?.destroy(); engine.current = null; }, []);

  // check the new candidates with Stockfish, a few at a time, and keep the results in the repertoire
  const sRef = useRef(s);
  sRef.current = s;
  const candsKey = cands.map((c) => c.id).join(',');
  useEffect(() => {
    if (failed) return;
    let alive = true;
    (async () => {
      for (;;) {
        const list = cands.filter((c) => !c.inRep && !sRef.current.checked[c.id]).slice(0, 5);
        if (!list.length || !alive) break;
        try { engine.current ??= new Engine(); await engine.current.ready; } catch { if (alive) setFailed(true); break; }
        const pending = cands.filter((c) => !c.inRep && !sRef.current.checked[c.id]).length;
        const batch: { id: string; ok: boolean; diff: number; depth: number }[] = [];
        for (const c of list) {
          if (!alive) return;
          setChecking({ done: cands.filter((x) => !x.inRep).length - pending + batch.length, total: cands.filter((x) => !x.inRep).length });
          try { batch.push({ id: c.id, ...(await checkOne(engine.current!, c)) }); } catch { /* left for next time */ }
        }
        if (!alive) return;
        if (!batch.length || !(await onOrder({ checked: batch }))) break;
        // the settings come back with these checks: give them a moment to arrive
        for (let i = 0; i < 20 && alive && batch.some((x) => !sRef.current.checked[x.id]); i++) await new Promise((r) => setTimeout(r, 50));
      }
      if (alive) setChecking(null);
    })();
    return () => { alive = false; engine.current?.stop(); setChecking(null); };
  }, [candsKey, failed]);

  async function switchOne(c: OrderCand, on: boolean) {
    setBusy(c.id);
    await onOrder(on ? { restore: c.id } : { off: c.id });
    setBusy(null);
  }

  if (!cands.length) return null;
  const inRep = cands.filter((c) => c.inRep);
  const checked = cands.filter((c) => !c.inRep && s.checked[c.id]);
  const good = checked.filter((c) => s.checked[c.id].ok);
  const shown = [...inRep, ...good, ...checked.filter((c) => !s.checked[c.id].ok)];
  const status = (c: OrderCand) => {
    if (c.inRep) return { cls: 'st-rep', text: 'Las dos órdenes están en tu repertorio' };
    const k = s.checked[c.id];
    if (!k) return { cls: 'st-wait', text: 'Pendiente' };
    if (k.ok) return { cls: 'st-ok', text: `Vale · diferencia ${pawns(k.diff)}` };
    if (k.depth < ORDER.minDepth) return { cls: 'st-no', text: 'Sin evaluación fiable' };
    return { cls: 'st-no', text: k.diff >= 10000 ? 'Cambia la evaluación (mate)' : `Cambia la evaluación (${pawns(k.diff)})` };
  };

  return (
    <section class="panel order" aria-label="Orden indistinto">
      <div class="gaps-top">
        <div class="gaps-title">
          <h2 class="section-title">Orden indistinto</h2>
          <p class="help">Jugadas tuyas que puedes adelantar una o dos jugadas sin cambiar nada: se llega a la misma posición y Stockfish las valora igual (diferencia de {pawns(ORDER.maxDiffCp)} como máximo). Al entrenar cuentan como acierto y se sigue en tu orden.</p>
        </div>
        <label class="order-switch" for="order-on"><span>Aceptarlas</span><Toggle id="order-on" checked={s.on} label="Aceptar órdenes indistintos" onChange={(v) => onOrder({ on: v })} /></label>
      </div>
      {checking && (
        <div class="gaps-progress" role="status">
          <div class="spinner" />
          <span>Stockfish comprueba {checking.done + 1} de {checking.total}…</span>
          <span class="gaps-bar"><i style={{ width: `${(checking.done / Math.max(1, checking.total)) * 100}%` }} /></span>
        </div>
      )}
      {failed && <p class="notice bad">Stockfish no pudo arrancar en este dispositivo: las que faltan se comprobarán en otro.</p>}
      <p class="hint-text">
        {plural(good.length + inRep.length, 'aceptada', 'aceptadas')}
        {inRep.length > 0 && <> ({inRep.length} porque tu repertorio ya tiene las dos órdenes)</>}
        {!s.on && good.length > 0 && <> · las comprobadas por Stockfish no se aceptan mientras esté desactivado</>}
      </p>
      <ul class="order-list">
        {(all ? shown : shown.slice(0, SHOWN)).map((c) => {
          const st = status(c);
          const on = accepted(c, s);
          return (
            <li class={`order-row ${st.cls} ${on ? 'on' : ''}`} key={c.id}>
              <div class="order-text">
                <span class="order-moves"><b>{c.mLabel}</b> antes que <b>{c.eLabel}</b></span>
                <span class="gap-path">{c.labels.length ? `tras ${pathText(c.labels, 8)}` : 'desde la posición inicial'}</span>
                <span class={`order-status ${st.cls}`}>{st.text}</span>
              </div>
              {!c.inRep && s.checked[c.id]?.ok && (
                <button type="button" class="btn ghost small" disabled={busy === c.id} onClick={() => switchOne(c, s.off.includes(c.id))}>
                  {s.off.includes(c.id) ? 'Activar' : 'Desactivar'}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {shown.length > SHOWN && <button type="button" class="btn ghost small gaps-more" onClick={() => setAll(!all)}>{all ? 'Ver menos' : `Ver todas (${shown.length})`}</button>}
      {todo.length > 0 && !checking && !failed && <p class="hint-text">{plural(todo.length, 'pendiente', 'pendientes')} de comprobar.</p>}
    </section>
  );
}
