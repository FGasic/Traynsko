/**
 * Biblioteca: the viewer of the repertoire's lines. One line on the board, move by move (nothing is ever deleted here),
 * with what the repertoire plays in each position: your move (two of them is a contradiction) and the opponent's
 * replies you cover, each leading to its line. Editing opens the usual sheets over the viewer, which keeps its place.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Api } from 'chessground/api';
import type { Key } from 'chessground/types';
import type { DrawShape } from 'chessground/draw';
import type { Line, Repertoire } from '../../shared/types';
import { lineTitleOf, traceLine } from '../../shared/repertoire';
import { buildTree, contradicts, type LineRef, type TreeNode } from '../../shared/tree';
import { heatOf } from '../../shared/forja';
import type { AttemptLog } from '../../shared/netero';
import { lineKey } from '../../shared/picks';
import { Board, cgColor } from './Board';
import { Icon } from './parts';
import { Embers } from './LineManager';
import { plural } from './format';

export type ViewerEdit = 'branch' | 'extend' | 'trim' | 'rename' | 'move' | 'delete';
/** The line to open, and where (plies from its start; by default its end). */
export interface ViewerStart { repId: string; lineId: string; ply?: number }

interface Props {
  reps: Repertoire[];
  start: ViewerStart;
  boardTheme: string;
  coords: boolean;
  /** false while an edit sheet is open over the viewer: it ignores the keyboard */
  active: boolean;
  /** Progreso's attempts (account only): the Forja's embers of the line */
  attempts?: AttemptLog | null;
  /** present when the player may edit the repertoire */
  onEdit?(action: ViewerEdit, repId: string, lineId: string, ply: number): void;
  onClose(): void;
}

const refTitle = (r: LineRef) => lineTitleOf(r.line);
const sideOf = (fen: string) => (fen.split(' ')[1] === 'b' ? 'b' : 'w');

export function LineViewer({ reps, start, boardTheme, coords, active, attempts, onEdit, onClose }: Props) {
  // the line shown (it survives edits: if it disappears, the one now in its place) and the cursor
  const [cur, setCur] = useState<{ repId: string; lineId: string; index: number }>(() => {
    const r = reps.find((x) => x.id === start.repId);
    return { repId: start.repId, lineId: start.lineId, index: Math.max(0, r?.lines.findIndex((l) => l.id === start.lineId) ?? 0) };
  });
  const rep = reps.find((r) => r.id === cur.repId) ?? reps.find((r) => r.lines.length > 0);
  const line: Line | undefined = rep?.lines.find((l) => l.id === cur.lineId) ?? rep?.lines[Math.min(cur.index, (rep?.lines.length ?? 1) - 1)];
  const index = rep && line ? rep.lines.indexOf(line) : 0;
  const trace = useMemo(() => (line ? traceLine(line) : null), [line?.uci, line?.fen]);
  const steps = trace?.steps ?? [];
  const [cursor, setCursor] = useState<number>(() => start.ply ?? Number.MAX_SAFE_INTEGER);
  const at = Math.max(0, Math.min(steps.length, cursor));
  const color = rep?.color ?? 'w';
  // what the repertoire plays in each position (chapters of this colour)
  const tree = useMemo(() => buildTree(reps, color), [reps, color]);
  const view = {
    key: at < steps.length ? steps[at].key : trace?.endKey ?? '',
    fen: at < steps.length ? steps[at].fen : trace?.endFen ?? '',
    last: at > 0 ? steps[at - 1].uci : undefined,
  };
  const node: TreeNode | undefined = tree.nodes.get(view.key);
  const next = at < steps.length ? steps[at] : undefined;

  /* ---------- the board ---------- */
  const cg = useRef<Api | null>(null);
  const [ready, setReady] = useState(0);
  useEffect(() => {
    const api = cg.current;
    if (!api || !view.fen) return;
    const turn = sideOf(view.fen);
    api.set({
      fen: view.fen, orientation: cgColor(color), turnColor: cgColor(turn),
      lastMove: view.last ? [view.last.slice(0, 2) as Key, view.last.slice(2, 4) as Key] : undefined,
      check: false, movable: { color: undefined, dests: new Map() },
    });
    const shapes: DrawShape[] = (node?.moves ?? []).map((m) => ({
      orig: m.uci.slice(0, 2) as Key, dest: m.uci.slice(2, 4) as Key,
      brush: next && m.uci === next.uci ? 'green' : m.own ? (contradicts(node) ? 'red' : 'green') : 'paleBlue',
      modifiers: next && m.uci !== next.uci ? { lineWidth: 6 } : undefined,
    }));
    api.setAutoShapes(shapes);
  }, [view.fen, view.last, color, node, next?.uci, ready]);

  /* ---------- moving around ---------- */
  function openLine(r: LineRef, ply: number) {
    setCur({ repId: r.rep.id, lineId: r.line.id, index: r.rep.lines.indexOf(r.line) });
    setCursor(ply);
  }
  function stepLine(d: number) {
    if (!rep) return;
    const i = Math.max(0, Math.min(rep.lines.length - 1, index + d));
    if (i === index) return;
    const l = rep.lines[i];
    // keep the place in the new line when it shares the moves so far
    const t = traceLine(l);
    let keep = 0;
    while (keep < at && t && keep < t.steps.length && t.steps[keep].uci === steps[keep]?.uci) keep++;
    setCur({ repId: rep.id, lineId: l.id, index: i });
    setCursor(keep);
  }
  // the keyboard reads the latest state through a ref (Escape too: an edit sheet open over the viewer has its own)
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e: KeyboardEvent) => {
    if (!active) return;
    if (e.key === 'Escape') { onClose(); return; }
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    // functional updates: two quick presses never read a cursor from before the last render
    const n = steps.length, clamp = (c: number) => Math.max(0, Math.min(n, c));
    let done = true;
    if (e.key === 'ArrowLeft') setCursor(c => clamp(clamp(c) - 1));
    else if (e.key === 'ArrowRight') setCursor(c => clamp(clamp(c) + 1));
    else if (e.key === 'Home') setCursor(0);
    else if (e.key === 'End') setCursor(n);
    else if (e.key === 'ArrowUp') stepLine(-1);
    else if (e.key === 'ArrowDown') stepLine(1);
    else done = false;
    if (done) e.preventDefault();
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);

  if (!rep || !line) return null;
  const title = lineTitleOf(line);
  const heat = attempts ? heatOf(attempts[lineKey(line)]) : null;
  const own = (node?.moves ?? []).filter((m) => m.own);
  const theirs = (node?.moves ?? []).filter((m) => !m.own);
  const clash = own.length > 1;

  return (
    <div class="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && active && onClose()}>
      <div class="sheet gate xwide import-sheet vl-sheet" role="dialog" aria-label={`Línea ${title}`}>
        <div class="gate-head vl-head">
          <Icon name="book" size={26} />
          <div class="vl-titles">
            <span class="eyebrow">{rep.name} · línea {index + 1} de {rep.lines.length}</span>
            <h2>{title}</h2>
          </div>
          <button type="button" class="icon-btn vl-close" aria-label="Cerrar" onClick={onClose}><Icon name="x" size={20} /></button>
        </div>
        <div class="gate-body builder vl-body">
          <div class="vl-left">
            <div class="builder-board">
              <Board theme={boardTheme} coords={coords} active={active} onReady={(api) => { cg.current = api; setReady((n) => n + 1); }}
                config={{ viewOnly: true, premovable: { enabled: false } }} />
            </div>
            <div class="vl-nav" role="group" aria-label="Recorrer">
                <button type="button" class="btn ghost small" disabled={index === 0} onClick={() => stepLine(-1)} title="Línea anterior (↑)" aria-label="Línea anterior"><Icon name="back" size={16} /><span class="vl-navtxt">Anterior</span></button>
                <span class="vl-steps">
                  <button type="button" class="icon-btn" aria-label="Al inicio" disabled={at === 0} onClick={() => setCursor(0)}>«</button>
                  <button type="button" class="icon-btn" aria-label="Jugada anterior" disabled={at === 0} onClick={() => setCursor(at - 1)}>‹</button>
                  <button type="button" class="icon-btn" aria-label="Jugada siguiente" disabled={at >= steps.length} onClick={() => setCursor(at + 1)}>›</button>
                  <button type="button" class="icon-btn" aria-label="Al final" disabled={at >= steps.length} onClick={() => setCursor(steps.length)}>»</button>
                </span>
                <button type="button" class="btn ghost small" disabled={index >= rep.lines.length - 1} onClick={() => stepLine(1)} title="Línea siguiente (↓)" aria-label="Línea siguiente"><span class="vl-navtxt">Siguiente</span><Icon name="next" size={16} /></button>
            </div>
          </div>
          <div class="builder-side vl-side">
                <p class="vl-meta">
                  {plural(Math.ceil(steps.length / 2), 'jugada', 'jugadas')}
                  {line.black && line.black !== '?' && <> · {line.black}</>}
                  {heat && (heat.heat > 0 || heat.forged) && <Embers h={heat} line={line} />}
                </p>
                <p class="builder-moves vl-moves" aria-label="Jugadas de la línea">
                  <button type="button" class={`trim-move ${at === 0 ? 'last' : ''}`} aria-current={at === 0 ? 'step' : undefined} onClick={() => setCursor(0)}>Inicio</button>
                  {steps.map((s, i) => (
                    <button type="button" class={`trim-move ${i === at - 1 ? 'last' : ''} ${i >= at ? 'ahead' : ''}`} aria-current={i === at - 1 ? 'step' : undefined} onClick={() => setCursor(i + 1)}>
                      {s.turn === 'w' || i === 0 ? s.label : s.san}
                    </button>
                  ))}
                </p>
                <PositionPanel node={node} own={own} theirs={theirs} clash={clash} nextUci={next?.uci} lineId={line.id} onOpen={openLine} />
                {onEdit && (
                  <div class="vl-edit" role="group" aria-label="Editar la línea">
                    <span class="eyebrow">Editar</span>
                    <div class="vl-edit-btns">
                      <button type="button" class="btn ghost small" onClick={() => onEdit('branch', rep.id, line.id, at)} title="Abre el constructor en esta jugada: lo que juegues desde aquí es una línea nueva">
                        <Icon name="plus" size={16} />Seguir distinto desde aquí</button>
                      <button type="button" class="btn ghost small" onClick={() => onEdit('extend', rep.id, line.id, steps.length)}><Icon name="next" size={16} />Alargar</button>
                      <button type="button" class="btn ghost small" disabled={at === 0 || at >= steps.length} onClick={() => onEdit('trim', rep.id, line.id, at)}
                        title="La línea termina en esta jugada">Recortar aquí</button>
                      <button type="button" class="btn ghost small" onClick={() => onEdit('rename', rep.id, line.id, at)}><Icon name="edit" size={16} />Renombrar</button>
                      {reps.length > 1 && <button type="button" class="btn ghost small" onClick={() => onEdit('move', rep.id, line.id, at)}>Mover</button>}
                      <button type="button" class="btn ghost small vl-del" onClick={() => onEdit('delete', rep.id, line.id, at)}><Icon name="trash" size={16} />Borrar</button>
                    </div>
                  </div>
                )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** «En esta posición»: your move (a contradiction if there are two), the replies you cover, and the lines that end here. */
function PositionPanel({ node, own, theirs, clash, nextUci, lineId, onOpen }: {
  node: TreeNode | undefined; own: TreeNode['moves']; theirs: TreeNode['moves']; clash: boolean; nextUci?: string; lineId: string;
  onOpen(r: LineRef, ply: number): void;
}) {
  if (!node) return null;
  /** the line to open for a move: this one if it plays it, else the first that does */
  const pick = (refs: LineRef[]) => refs.find((r) => r.line.id === lineId) ?? refs[0];
  const ends = node.ends.filter((r) => r.line.id !== lineId);
  return (
    <div class="vl-pos" aria-label="En esta posición">
      <span class="eyebrow">En esta posición</span>
      {clash && (
        <p class="vl-clash" role="alert"><b>Contradicción:</b> aquí juegas {own.map((m) => `${m.label} (${plural(m.refs.length, 'línea', 'líneas')})`).join(' y ')}. Entrenar y Netero solo aceptan una.</p>
      )}
      {own.length > 0 && (
        <div class="vl-row">
          <span class="vl-label">{clash ? 'Tus jugadas' : 'Tu jugada'}</span>
          <span class="vl-moves-here">
            {own.map((m) => (
              <button type="button" class={`vl-move own ${m.uci === nextUci ? 'next' : ''} ${clash ? 'clash' : ''}`} onClick={() => { const r = pick(m.refs); onOpen(r, r.ply + 1); }}
                title={m.refs.map((r) => lineTitleOf(r.line)).join(' · ')}>
                {m.label}<small>{plural(m.refs.length, 'línea', 'líneas')}</small>
              </button>
            ))}
          </span>
        </div>
      )}
      {theirs.length > 0 && (
        <div class="vl-row">
          <span class="vl-label">Respuestas del rival que cubres</span>
          <span class="vl-moves-here">
            {theirs.map((m) => (
              <button type="button" class={`vl-move ${m.uci === nextUci ? 'next' : ''}`} onClick={() => { const r = pick(m.refs); onOpen(r, r.ply + 1); }}
                title={m.refs.map((r) => lineTitleOf(r.line)).join(' · ')}>
                {m.label}<small>{plural(m.refs.length, 'línea', 'líneas')}</small>
              </button>
            ))}
          </span>
        </div>
      )}
      {node.ends.length > 0 && (
        <p class="vl-end">Aquí termina {node.ends.some((r) => r.line.id === lineId) ? 'esta línea' : ''}{node.ends.some((r) => r.line.id === lineId) && ends.length ? ', y también ' : ''}{ends.length > 0 && ends.map((r) => `«${refTitle(r)}»`).join(', ')}.</p>
      )}
    </div>
  );
}
