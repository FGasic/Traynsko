/**
 * Biblioteca › «Orden indistinto»: which of the player's next moves training accepts one move early. The candidates
 * come from the lines (a direct transposition, in every line that plays the repertoire's move there), only from the
 * door on: before it, the order of the moves is what defines the opening. The «Depuración del repertorio» checks the
 * rival's replies (opening explorer) and the evaluation (Stockfish); everyone sees the list, those who edit it switch
 * them off or on.
 */
import { useMemo, useState } from 'preact/hooks';
import type { CoverageSettings, Repertoire } from '../../shared/types';
import { accepted, DEFAULT_ORDER, ORDER, orderCandidates, replyOk, type OrderCand, type OrderSettings } from '../../shared/order';
import { doorFrom } from '../../shared/coverage';
import type { OrderPatch } from '../lib/api';
import { covLinesOf, pathText } from '../lib/coverage';
import { Toggle } from './parts';
import { plural } from './format';

const pawns = (cp: number) => (cp / 100).toFixed(2).replace('.', ',');
const pct = (x: number) => `${Math.round(x * 100)} %`;
const SHOWN = 8;

export function OrderPanel({ reps, order, coverage, onOrder }: {
  reps: Repertoire[];
  order: OrderSettings | null;
  coverage: CoverageSettings;
  onOrder(patch: OrderPatch): Promise<boolean>;
}) {
  const s = order ?? DEFAULT_ORDER;
  const canEdit = coverage.canEdit;
  const cands = useMemo(() => {
    const lines = covLinesOf(reps.filter((r) => r.lines.length > 0));
    return orderCandidates(lines, doorFrom(lines, coverage.doors));
  }, [reps, coverage.doors.w, coverage.doors.b]);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  async function switchOne(c: OrderCand, on: boolean) {
    setBusy(c.id);
    await onOrder(on ? { restore: c.id } : { off: c.id });
    setBusy(null);
  }

  const inRep = cands.filter((c) => c.inRep);
  // a check from before the rival's replies counted is pending again
  const checked = cands.filter((c) => !c.inRep && s.checked[c.id]?.reply);
  const good = checked.filter((c) => s.checked[c.id].ok && replyOk(s.checked[c.id].reply));
  const pending = cands.length - inRep.length - checked.length;
  const shown = [...inRep, ...good, ...checked.filter((c) => !good.includes(c))];
  const status = (c: OrderCand) => {
    if (c.inRep) return { cls: 'st-rep', text: 'Las dos órdenes están en el repertorio' };
    const k = s.checked[c.id];
    if (!k?.reply) return { cls: 'st-wait', text: 'Pendiente' };
    const r = k.reply;
    if (r.a === null || r.b === null) return { cls: 'st-no', text: 'Sin partidas suficientes para ver cómo responde el rival' };
    if (!r.same) return { cls: 'st-no', text: 'El rival responde otra cosa: su jugada principal cambia' };
    const reply = `el rival responde igual ${pct(r.a)} → ${pct(r.b)}`;
    if (!replyOk(r)) return { cls: 'st-no', text: `La respuesta del rival cambia de frecuencia (${pct(r.a)} → ${pct(r.b)})` };
    if (k.ok) return { cls: 'st-ok', text: `Vale · ${reply} · diferencia ${pawns(k.diff)}` };
    if (k.depth < ORDER.minDepth) return { cls: 'st-no', text: 'Sin evaluación fiable' };
    return { cls: 'st-no', text: k.diff >= 10000 ? 'Cambia la evaluación (mate)' : `Cambia la evaluación (${pawns(k.diff)})` };
  };

  return (
    <section class="panel order" aria-label="Orden indistinto">
      <div class="gaps-top">
        <div class="gaps-title">
          <h2 class="section-title">Orden indistinto</h2>
          <p class="help">Tu jugada siguiente adelantada una jugada, cuando es una trasposición directa: se llega a la misma posición, por el camino nada cambia para el rival (ni capturas, ni jaques, ni piezas que quedan atacadas), el rival responde igual en los dos órdenes (la misma jugada principal, y la de la línea con frecuencia parecida, según el explorador de Lichess) y Stockfish las valora igual (diferencia de {pawns(ORDER.maxDiffCp)} como máximo). Solo desde donde las líneas empiezan a separarse: antes, el orden define la apertura. Al entrenar cuentan como acierto y se sigue en el orden del jugador.</p>
        </div>
        {canEdit
          ? <label class="order-switch" for="order-on"><span>Aceptarlas</span><Toggle id="order-on" checked={s.on} label="Aceptar órdenes indistintos" onChange={(v) => onOrder({ on: v })} /></label>
          : <span class="hint-text">{s.on ? 'Activado' : 'Desactivado'}</span>}
      </div>
      {!cands.length ? (
        <p class="hint-text">Las líneas no tienen jugadas que se puedan cambiar de orden.</p>
      ) : (
        <>
          <p class="hint-text">
            {plural(good.length + inRep.length, 'aceptada', 'aceptadas')}
            {inRep.length > 0 && <> ({inRep.length} porque el repertorio ya tiene las dos órdenes)</>}
            {pending > 0 && <> · {plural(pending, 'pendiente', 'pendientes')} de comprobar en la próxima depuración</>}
            {!s.on && good.length > 0 && <> · las comprobadas por Stockfish no se aceptan mientras esté desactivado</>}
          </p>
          <ul class="order-list">
            {(all ? shown : shown.slice(0, SHOWN)).map((c) => {
              const st = status(c);
              return (
                <li class={`order-row ${st.cls} ${accepted(c, s) ? 'on' : ''}`} key={c.id}>
                  <div class="order-text">
                    <span class="order-moves"><b>{c.mLabel}</b> antes que <b>{c.eLabel}</b></span>
                    <span class="gap-path">{c.labels.length ? `tras ${pathText(c.labels, 8)}` : 'desde la posición inicial'}</span>
                    <span class={`order-status ${st.cls}`}>{st.text}{s.off.includes(c.id) ? ' · desactivada' : ''}</span>
                  </div>
                  {canEdit && !c.inRep && good.includes(c) && (
                    <button type="button" class="btn ghost small" disabled={busy === c.id} onClick={() => switchOne(c, s.off.includes(c.id))}>
                      {s.off.includes(c.id) ? 'Activar' : 'Desactivar'}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          {shown.length > SHOWN && <button type="button" class="btn ghost small gaps-more" onClick={() => setAll(!all)}>{all ? 'Ver menos' : `Ver todas (${shown.length})`}</button>}
        </>
      )}
    </section>
  );
}
