import { useEffect, useState } from 'preact/hooks';
import { BotAvatar, Toggle } from './parts';
import { BOTS } from '../lib/bots';
import type { Settings } from '../lib/prefs';
import type { MaiaState } from '../lib/maia';
import { tr, tx, tl } from '../lib/i18n';

const MAIA_NOTE: Record<MaiaState, string> = {
  idle: tl('El modelo se descarga la primera vez que juega (unos 12 MB).'),
  loading: tl('Preparando el modelo en este dispositivo…'),
  ready: tl('Modelo listo en este dispositivo.'),
  failed: tl('Este dispositivo no pudo cargar el modelo: mientras tanto juega con Stockfish.'),
};

/**
 * Ajustes › Rival: the bot's strength and time, and which bots may come out at the end of a line. Trayner (a
 * person's play, Maia-3) is the main one; the Stockfish bots stay as an annex, folded.
 */
export function BotsPanel({ settings, onUpdate, maiaState }: { settings: Settings; onUpdate(p: Partial<Settings>): void; maiaState(): MaiaState }) {
  const enabled = new Set(settings.enabledBots);
  const [state, setState] = useState<MaiaState>(maiaState());
  useEffect(() => {
    const t = setInterval(() => setState(maiaState()), 700);
    return () => clearInterval(t);
  }, []);
  const toggle = (id: string, on: boolean) => {
    const next = BOTS.map((b) => b.id).filter((x) => (x === id ? on : enabled.has(x)));
    if (next.length === 0) return; // keep at least one
    onUpdate({ enabledBots: next });
  };
  const card = (b: (typeof BOTS)[number]) => (
    <li class={`bot-card ${enabled.has(b.id) ? '' : 'off'}`}>
      <div class="bot-top">
        <BotAvatar bot={b} size={44} />
        <div class="bot-id">
          <span class="bot-name">{b.name}</span>
          <span class="bot-style">{tr(b.styleLabel)}</span>
        </div>
        <Toggle id={`bot-${b.id}`} checked={enabled.has(b.id)} label={tr('Jugar contra {0}', b.name)} onChange={(v) => toggle(b.id, v)} />
      </div>
      <p class="bot-blurb">{tr(b.blurb)}</p>
      {b.human && (
        <p class="bot-note">
          <span class={`maia-state ms-${state}`}>{tr(MAIA_NOTE[state])}</span>
          <span class="bot-credit">{tx('Modelo Maia-3 del CSSLab (Universidad de Toronto), licencia AGPL-3.0 · {0} · {1}', <a href="https://github.com/CSSLab/maia3" target="_blank" rel="noopener">{tr('Maia-3')}</a>, <a href="https://github.com/FGasic/Traynsko" target="_blank" rel="noopener">{tr('código de Traynsko')}</a>)}</span>
        </p>
      )}
    </li>
  );
  const human = BOTS.filter((b) => b.human);
  const others = BOTS.filter((b) => !b.human);
  const othersOn = others.filter((b) => enabled.has(b.id)).length;
  return (
    <section class="panel settings bots-panel" aria-label={tr('Rival')}>
      <h2 class="section-title">{tr('Rival')}</h2>
      <p class="help">{tr('Al terminar la línea juegas contra uno de los bots marcados, elegido al azar. Todo se calcula en tu dispositivo.')}</p>
      <div class="control">
        <label class="field-label" for="bot-elo">{tr('Fuerza aproximada')}</label>
        <div class="range-row">
          <input id="bot-elo" type="range" min={1800} max={2800} step={50} value={settings.elo} onInput={(e) => onUpdate({ elo: Number((e.target as HTMLInputElement).value) })} />
          <output class="range-out" for="bot-elo">≈{settings.elo}</output>
        </div>
        <p class="help">{tr('Para Trayner, el nivel de la persona que imita. Para los demás, cuánto pueden alejarse de la mejor jugada; el bot Máquina ignora casi todo el margen.')}</p>
      </div>
      <div class="control">
        <label class="field-label" for="bot-time">{tr('Tiempo medio del bot por jugada')}</label>
        <div class="range-row">
          <input id="bot-time" type="range" min={1} max={10} step={1} value={settings.botMoveSec} onInput={(e) => onUpdate({ botMoveSec: Number((e.target as HTMLInputElement).value) })} />
          <output class="range-out" for="bot-time">{tr('{0} s', settings.botMoveSec)}</output>
        </div>
        <p class="help">{tr('Trayner piensa poco en las jugadas obvias y más cuando la posición es complicada; los demás varían ±20 %. Con poco tiempo en su reloj, todos juegan más rápido.')}</p>
      </div>
      <ul class="bot-grid">{human.map(card)}</ul>
      {others.length > 0 && (
        <details class="bots-more">
          <summary>{othersOn ? tr('Otros bots, con Stockfish ({0} de {1} activos)', othersOn, others.length) : tr('Otros bots, con Stockfish (ninguno activo)')}</summary>
          <ul class="bot-grid">{others.map(card)}</ul>
        </details>
      )}
    </section>
  );
}
