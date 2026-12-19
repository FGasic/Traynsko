/**
 * The line builder's guide, beside the board: in each position, the moves that are played (masters, or Lichess
 * players when masters have few games), with the opening's name, how often, Stockfish's eval and the results.
 * Your turn: what to play. The opponent's turn: their replies by frequency, marking the ones the repertoire covers.
 * Tapping a row plays the move.
 */
import { createContext } from 'preact';
import { useContext, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { ApiError } from '../lib/api';
import { Engine } from '../lib/engine';
import { evalMoves, explore, fmtEval, guideMoves, nameOf, openingNames, type ExplorerAnswer, type GuideMove } from '../lib/explorer';
import { posKey } from '../../shared/repertoire';
import { Chess } from 'chess.js';
import { tr, tx, getLang } from '../lib/i18n';

/** The device's Lichess link: its token (no permissions) and how to get one. Provided by the app. */
export interface LichessLink { token: string | null; signingIn: boolean; connect(): void; drop(): void }
export const LichessLinkContext = createContext<LichessLink>({ token: null, signingIn: false, connect() {}, drop() {} });

const pct = (x: number | null) => (x === null ? '' : x >= 0.995 ? '100%' : x < 0.01 ? '<1%' : `${Math.round(x * 100)}%`);

let shared: Engine | null = null;
let users = 0;
/** one Stockfish for every open guide, ended when the last one closes */
function useGuideEngine(): Engine | null {
  const [eng, setEng] = useState<Engine | null>(null);
  useEffect(() => {
    users++;
    try { shared ??= new Engine(); setEng(shared); } catch { setEng(null); }
    return () => { if (--users === 0) { shared?.destroy(); shared = null; } };
  }, []);
  return eng;
}

export function MoveGuide({ fen, after, color, covered, onPlay }: {
  fen: string;
  /** the move that led here («1...d5»), for the heading */
  after?: string;
  /** the repertoire's side */
  color: 'w' | 'b';
  /** moves the repertoire already plays here (uci → how many lines) */
  covered: Map<string, number>;
  onPlay(uci: string): void;
}) {
  const link = useContext(LichessLinkContext);
  const engine = useGuideEngine();
  const [names, setNames] = useState<Record<string, string> | null>(null);
  const [ans, setAns] = useState<{ fen: string; data: ExplorerAnswer | null; err: string | null } | null>(null);
  const [evals, setEvals] = useState<{ fen: string; map: Map<string, { cp: number; mate?: number }> } | null>(null);
  const seq = useRef(0);
  const turn = fen.split(' ')[1] as 'w' | 'b';
  const mine = turn === color;

  useEffect(() => { openingNames().then(setNames); }, []);

  // what is played here (after a short pause, so stepping through moves doesn't fire a request per move)
  useEffect(() => {
    const n = ++seq.current;
    if (!link.token) { setAns({ fen, data: null, err: null }); return; }
    const t = setTimeout(() => {
      explore(fen, link.token!).then((data) => { if (n === seq.current) setAns({ fen, data, err: null }); }).catch((e) => {
        if (n !== seq.current) return;
        if (e instanceof ApiError && e.code === 'lichess_token') { link.drop(); setAns({ fen, data: null, err: null }); return; }
        setAns({ fen, data: null, err: e instanceof Error ? e.message : String(e) });
      });
    }, 180);
    return () => clearTimeout(t);
  }, [fen, link.token]);

  const ready = ans?.fen === fen;
  const { moves, source, gap } = useMemo(
    () => (names && ready ? guideMoves(fen, ans!.data, names, [...covered.keys()]) : { moves: [] as GuideMove[], source: null, gap: () => false }),
    [names, ready, ans, fen, covered, getLang()],
  );

  // Stockfish's eval of those moves (or its own best moves when nobody plays this position)
  const evalKey = moves.map((m) => m.uci).join(',');
  useEffect(() => {
    if (!engine || !ready) return;
    const n = seq.current;
    evalMoves(engine, fen, moves.map((m) => m.uci)).then((map) => { if (n === seq.current) setEvals({ fen, map }); }).catch(() => {});
  }, [engine, ready, fen, evalKey]);
  const ev = evals?.fen === fen ? evals.map : null;

  // nobody plays this position (or no Lichess link): Stockfish's best moves
  const rows: GuideMove[] = useMemo(() => {
    if (moves.length || !ev || !names) return moves;
    const c = new Chess(fen);
    return [...ev.keys()].slice(0, 5).flatMap((u) => {
      const m = c.moves({ verbose: true }).find((x) => x.from + x.to + (x.promotion ?? '') === u);
      if (!m) return [];
      const after = new Chess(fen); after.move(m.san);
      return [{ uci: u, san: m.san, label: `${c.moveNumber()}${c.turn() === 'w' ? '.' : '...'}${m.san}`, name: nameOf(names[posKey(after)]), share: null, games: 0, results: null }];
    });
  }, [moves, ev, names, fen, getLang()]);

  const coveredShare = !mine && source ? rows.filter((m) => covered.has(m.uci)).reduce((s, m) => s + (m.share ?? 0), 0) : null;
  const here = useMemo(() => { const c = new Chess(fen); return nameOf(names?.[posKey(c)]); }, [fen, names, getLang()]);

  return (
    <section class="guide" aria-label={tr('Jugadas que se juegan aquí')}>
      <div class="guide-head">
        <span class="field-label">{mine ? tr('Tu jugada') : tr('Respuestas del rival')}{after && <> {tx('tras {0}', <span class="gh-move">{after}</span>)}</>}</span>
        {here && <span class="guide-opening" title={here}>{here}</span>}
      </div>
      <div class="guide-table" role="table">
        <div class="guide-row guide-cols" role="row">
          <span role="columnheader">{tr('Jugada')}</span>
          <span role="columnheader" title={source === 'lichess' ? tr('Partidas de Lichess (1800+, blitz, rápidas y clásicas)') : source ? tr('Partidas de maestros') : tr('Sin datos de partidas')}>
            <span class="long">{source === 'lichess' ? tr('Lichess') : source ? tr('Maestros') : tr('Partidas')}</span><span class="short">%</span>
          </span>
          <span role="columnheader" title={tr('Evaluación de Stockfish, desde las blancas')}>{tr('Eval')}</span>
          <span role="columnheader" title={tr('Resultados: blancas ganan · tablas · negras ganan')}><span class="long">{tr('Resultados')}</span><span class="short">{tr('Res.')}</span></span>
        </div>
        {!names || (!ready && link.token) ? (
          <div class="guide-wait"><div class="spinner" />{tr('Consultando qué se juega…')}</div>
        ) : rows.length === 0 ? (
          <div class="guide-wait">{ev || !engine ? tr('Nadie ha jugado esta posición.') : <><div class="spinner" />{tr('Analizando…')}</>}</div>
        ) : rows.map((m) => {
          const inRep = covered.has(m.uci);
          const open = !mine && !inRep && gap(m);
          return (
            <button type="button" role="row" class={`guide-row guide-move ${inRep ? 'in-rep' : ''} ${open ? 'gap' : ''}`} onClick={() => onPlay(m.uci)}
              title={inRep ? (mine ? tr('Tu repertorio juega esta jugada') : tr('Ya cubierta en tu repertorio')) : m.name ?? m.label}>
              <span class="gm-move">
                <b>{m.label}{open && <em class="gm-gap">{tr('sin cubrir')}</em>}</b>
                {m.name && <small>{m.name}</small>}
              </span>
              <span class="gm-share">{pct(m.share)}{inRep && <i class="gm-mark" aria-label={mine ? tr('En tu repertorio') : tr('Cubierta')}>✓</i>}</span>
              <span class="gm-eval">{ev ? fmtEval(ev.get(m.uci)) || '·' : '…'}</span>
              <span class="gm-results" title={m.results ? tr('Blancas {0} · tablas {1} · negras {2} ({3} partidas)', pct(m.results.w), pct(m.results.d), pct(m.results.b), m.results.games) : ''}>
                {m.results && (
                  <span class="res-bar"><i class="rw" style={{ width: `${m.results.w * 100}%` }} /><i class="rd" style={{ width: `${m.results.d * 100}%` }} /><i class="rb" style={{ width: `${m.results.b * 100}%` }} /></span>
                )}
              </span>
            </button>
          );
        })}
      </div>
      {coveredShare !== null && rows.length > 0 && (
        <p class="guide-foot">{coveredShare < 0.005 ? tr('Aún no cubres ninguna de estas respuestas.') : (rows.some((m) => !covered.has(m.uci) && gap(m)) ? tr('Cubres {0} de las partidas que llegan aquí: las marcadas «sin cubrir» aún no las tienes.', pct(coveredShare)) : tr('Cubres {0} de las partidas que llegan aquí.', pct(coveredShare)))}</p>
      )}
      {ans?.err && <p class="guide-foot bad-text">{ans.err}</p>}
      {!link.token && (
        <p class="guide-foot">
          <button type="button" class="link" disabled={link.signingIn} onClick={link.connect}>{tr('Conectar con Lichess')}</button> {tr('para ver qué juegan maestros y jugadores. No da acceso a nada privado.')}
        </p>
      )}
    </section>
  );
}
