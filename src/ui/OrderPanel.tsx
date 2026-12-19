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
import { tr, tx, fixed, getLang } from '../lib/i18n';

const pawns = (cp: number) => fixed(cp / 100, 2);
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
  }, [reps, coverage.doors.w, coverage.doors.b, getLang()]);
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
    if (c.inRep) return { cls: 'st-rep', text: tr('Las dos órdenes están en el repertorio') };
    const k = s.checked[c.id];
    if (!k?.reply) return { cls: 'st-wait', text: tr('Pendiente') };
    const r = k.reply;
    if (r.a === null || r.b === null) return { cls: 'st-no', text: tr('Sin partidas suficientes para ver cómo responde el rival') };
    if (!r.same) return { cls: 'st-no', text: tr('El rival responde otra cosa: su jugada principal cambia') };
    const reply = tr('el rival responde igual {0} → {1}', pct(r.a), pct(r.b));
    if (!replyOk(r)) return { cls: 'st-no', text: tr('La respuesta del rival cambia de frecuencia ({0} → {1})', pct(r.a), pct(r.b)) };
    if (k.ok) return { cls: 'st-ok', text: tr('Vale · {0} · diferencia {1}', reply, pawns(k.diff)) };
    if (k.depth < ORDER.minDepth) return { cls: 'st-no', text: tr('Sin evaluación fiable') };
    return { cls: 'st-no', text: k.diff >= 10000 ? tr('Cambia la evaluación (mate)') : tr('Cambia la evaluación ({0})', pawns(k.diff)) };
  };

  return (
    <section class="panel order" aria-label={tr('Orden indistinto')}>
      <div class="gaps-top">
        <div class="gaps-title">
          <h2 class="section-title">{tr('Orden indistinto')}</h2>
          <p class="help">{tr('Tu jugada siguiente adelantada una jugada, cuando es una trasposición directa: se llega a la misma posición, por el camino nada cambia para el rival (ni capturas, ni jaques, ni piezas que quedan atacadas), el rival responde igual en los dos órdenes (la misma jugada principal, y la de la línea con frecuencia parecida, según el explorador de Lichess) y Stockfish las valora igual (diferencia de {0} como máximo). Solo desde donde las líneas empiezan a separarse: antes, el orden define la apertura. Al entrenar cuentan como acierto y se sigue en el orden del jugador.', pawns(ORDER.maxDiffCp))}</p>
        </div>
        {canEdit
          ? <label class="order-switch" for="order-on"><span>{tr('Aceptarlas')}</span><Toggle id="order-on" checked={s.on} label={tr('Aceptar órdenes indistintos')} onChange={(v) => onOrder({ on: v })} /></label>
          : <span class="hint-text">{s.on ? tr('Activado') : tr('Desactivado')}</span>}
      </div>
      {!cands.length ? (
        <p class="hint-text">{tr('Las líneas no tienen jugadas que se puedan cambiar de orden.')}</p>
      ) : (
        <>
          <p class="hint-text">
            {plural(good.length + inRep.length, 'aceptada', 'aceptadas')}
            {inRep.length > 0 && <> {tr('({0} porque el repertorio ya tiene las dos órdenes)', inRep.length)}</>}
            {pending > 0 && <> {tr('· {0} de comprobar en la próxima depuración', plural(pending, 'pendiente', 'pendientes'))}</>}
            {!s.on && good.length > 0 && <> {tr('· las comprobadas por Stockfish no se aceptan mientras esté desactivado')}</>}
          </p>
          <ul class="order-list">
            {(all ? shown : shown.slice(0, SHOWN)).map((c) => {
              const st = status(c);
              return (
                <li class={`order-row ${st.cls} ${accepted(c, s) ? 'on' : ''}`} key={c.id}>
                  <div class="order-text">
                    <span class="order-moves">{tx('{0} antes que {1}', <b>{c.mLabel}</b>, <b>{c.eLabel}</b>)}</span>
                    <span class="gap-path">{c.labels.length ? tr('tras {0}', pathText(c.labels, 8)) : tr('desde la posición inicial')}</span>
                    <span class={`order-status ${st.cls}`}>{st.text}{s.off.includes(c.id) ? tr(' · desactivada') : ''}</span>
                  </div>
                  {canEdit && !c.inRep && good.includes(c) && (
                    <button type="button" class="btn ghost small" disabled={busy === c.id} onClick={() => switchOne(c, s.off.includes(c.id))}>
                      {s.off.includes(c.id) ? tr('Activar') : tr('Desactivar')}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          {shown.length > SHOWN && <button type="button" class="btn ghost small gaps-more" onClick={() => setAll(!all)}>{all ? tr('Ver menos') : tr('Ver todas ({0})', shown.length)}</button>}
        </>
      )}
    </section>
  );
}
