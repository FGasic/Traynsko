/**
 * Biblioteca: the viewer of the repertoire's lines, and its tree.
 * «Líneas»: one line on the board, move by move (nothing is ever deleted here), with what the repertoire plays in
 * each position: your move (two of them is a contradiction) and the opponent's replies you cover, each leading to its
 * line. «Árbol»: positions instead of lines; each move of the repertoire from here, with the lines that play it.
 * Both share the board. Editing opens the usual sheets over the viewer, which keeps its place.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Api } from 'chessground/api';
import type { Key } from 'chessground/types';
import type { DrawShape } from 'chessground/draw';
import type { Line, Repertoire } from '../../shared/types';
import { START_FEN, lineTitleOf, traceLine } from '../../shared/repertoire';
import { buildTree, contradicts, linesThrough, walkPath, type LineRef, type TreeNode } from '../../shared/tree';
import { heatOf } from '../../shared/forja';
import type { AttemptLog } from '../../shared/netero';
import { lineKey } from '../../shared/picks';
import { Board, cgColor } from './Board';
import { Icon } from './parts';
import { Embers } from './LineManager';
import { plural } from './format';

export type ViewerEdit = 'branch' | 'extend' | 'trim' | 'rename' | 'move' | 'delete';
export type ViewerStart = { kind: 'line'; repId: string; lineId: string; ply?: number } | { kind: 'tree'; color?: 'w' | 'b' };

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
  const [tab, setTab] = useState<'line' | 'tree'>(start.kind);
  // «Líneas»: the line shown (it survives edits: if it disappears, the one now in its place) and the cursor
  const firstRep = reps.find((r) => r.lines.length > 0);
  const [cur, setCur] = useState<{ repId: string; lineId: string; index: number }>(() => {
    if (start.kind === 'line') {
      const r = reps.find((x) => x.id === start.repId);
      return { repId: start.repId, lineId: start.lineId, index: Math.max(0, r?.lines.findIndex((l) => l.id === start.lineId) ?? 0) };
    }
    return { repId: firstRep?.id ?? '', lineId: firstRep?.lines[0]?.id ?? '', index: 0 };
  });
  const rep = reps.find((r) => r.id === cur.repId) ?? firstRep;
  const line: Line | undefined = rep?.lines.find((l) => l.id === cur.lineId) ?? rep?.lines[Math.min(cur.index, (rep?.lines.length ?? 1) - 1)];
  const index = rep && line ? rep.lines.indexOf(line) : 0;
  const trace = useMemo(() => (line ? traceLine(line) : null), [line?.uci, line?.fen]);
  const steps = trace?.steps ?? [];
  const [cursor, setCursor] = useState<number>(() => (start.kind === 'line' && start.ply !== undefined ? start.ply : Number.MAX_SAFE_INTEGER));
  const at = Math.max(0, Math.min(steps.length, cursor));

  // «Árbol»: the colour and the path from its root
  const colors = useMemo(() => (['w', 'b'] as const).filter((c) => reps.some((r) => r.color === c && r.lines.length > 0)), [reps]);
  const [treeColor, setTreeColor] = useState<'w' | 'b'>(() => (start.kind === 'tree' && start.color ? start.color : rep?.color ?? colors[0] ?? 'w'));
  const [path, setPath] = useState<string[]>([]);
  const color = tab === 'line' ? rep?.color ?? 'w' : treeColor;
  const tree = useMemo(() => buildTree(reps, color), [reps, color]);
  const rootFen = useMemo(() => tree.nodes.get(tree.root)?.fen ?? START_FEN, [tree]);
  const walked = useMemo(() => walkPath(rootFen, path), [rootFen, path]);

  // the position on the board, whichever the tab
  const view = tab === 'line'
    ? { key: at < steps.length ? steps[at].key : trace?.endKey ?? '', fen: at < steps.length ? steps[at].fen : trace?.endFen ?? START_FEN, last: at > 0 ? steps[at - 1].uci : undefined }
    : { key: walked ? walked.keys[walked.keys.length - 1] : tree.root, fen: walked?.fen ?? rootFen, last: path[path.length - 1] };
  const node: TreeNode | undefined = tree.nodes.get(view.key);
  const next = tab === 'line' && at < steps.length ? steps[at] : undefined;

  /* ---------- the board ---------- */
  const cg = useRef<Api | null>(null);
  const [ready, setReady] = useState(0);
  useEffect(() => {
    const api = cg.current;
    if (!api) return;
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
    setTab('line');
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
    setCursor(keep === at ? at : keep);
  }
  function toTree() {
    // the tree starts where this line's position is, when the line starts at the tree's root
    if (rep && line && (line.fen || START_FEN).split(' ').slice(0, 4).join(' ') === rootFenOf(reps, rep.color).split(' ').slice(0, 4).join(' ')) {
      setTreeColor(rep.color);
      setPath(steps.slice(0, at).map((s) => s.uci));
    } else if (rep) { setTreeColor(rep.color); setPath([]); }
    setTab('tree');
  }
  function lineFromTree() {
    const ref = node?.moves[0]?.refs[0];
    if (ref) { openLine(ref, ref.ply); return; }
    const end = node?.ends[0];
    if (end) openLine(end, end.ply);
  }

  // the keyboard reads the latest state through a ref (Escape too: an edit sheet open over the viewer has its own)
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e: KeyboardEvent) => {
    if (!active) return;
    if (e.key === 'Escape') { onClose(); return; }
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    let done = true;
    if (tab === 'line') {
      if (e.key === 'ArrowLeft') setCursor(Math.max(0, at - 1));
      else if (e.key === 'ArrowRight') setCursor(Math.min(steps.length, at + 1));
      else if (e.key === 'Home') setCursor(0);
      else if (e.key === 'End') setCursor(steps.length);
      else if (e.key === 'ArrowUp') stepLine(-1);
      else if (e.key === 'ArrowDown') stepLine(1);
      else done = false;
    } else {
      if (e.key === 'ArrowLeft') setPath(path.slice(0, -1));
      else if (e.key === 'ArrowRight' && node?.moves[0]) setPath([...path, node.moves[0].uci]);
      else if (e.key === 'Home') setPath([]);
      else done = false;
    }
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
      <div class="sheet gate xwide import-sheet lv-sheet" role="dialog" aria-label={tab === 'line' ? `Línea ${title}` : 'Árbol del repertorio'}>
        <div class="gate-head lv-head">
          <Icon name="book" size={26} />
          <div class="lv-titles">
            <span class="eyebrow">{tab === 'line' ? `${rep.name} · línea ${index + 1} de ${rep.lines.length}` : `Árbol · ${color === 'w' ? 'blancas' : 'negras'}`}</span>
            <h2>{tab === 'line' ? title : 'Todo el repertorio'}</h2>
          </div>
          <div class="lv-tabs" role="tablist">
            <button type="button" role="tab" aria-selected={tab === 'line'} class={`atlas-chip small ${tab === 'line' ? 'on' : ''}`} onClick={() => setTab('line')}>Líneas</button>
            <button type="button" role="tab" aria-selected={tab === 'tree'} class={`atlas-chip small ${tab === 'tree' ? 'on' : ''}`} onClick={toTree}>Árbol</button>
          </div>
          <button type="button" class="icon-btn lv-close" aria-label="Cerrar" onClick={onClose}><Icon name="x" size={20} /></button>
        </div>
        <div class="gate-body builder lv-body">
          <div class="lv-left">
            <div class="builder-board">
              <Board theme={boardTheme} coords={coords} active={active} onReady={(api) => { cg.current = api; setReady((n) => n + 1); }}
                config={{ viewOnly: true, premovable: { enabled: false } }} />
            </div>
            {tab === 'line' && (
              <div class="lv-nav" role="group" aria-label="Recorrer">
                <button type="button" class="btn ghost small" disabled={index === 0} onClick={() => stepLine(-1)} title="Línea anterior (↑)" aria-label="Línea anterior"><Icon name="back" size={16} /><span class="lv-navtxt">Anterior</span></button>
                <span class="lv-steps">
                  <button type="button" class="icon-btn" aria-label="Al inicio" disabled={at === 0} onClick={() => setCursor(0)}>«</button>
                  <button type="button" class="icon-btn" aria-label="Jugada anterior" disabled={at === 0} onClick={() => setCursor(at - 1)}>‹</button>
                  <button type="button" class="icon-btn" aria-label="Jugada siguiente" disabled={at >= steps.length} onClick={() => setCursor(at + 1)}>›</button>
                  <button type="button" class="icon-btn" aria-label="Al final" disabled={at >= steps.length} onClick={() => setCursor(steps.length)}>»</button>
                </span>
                <button type="button" class="btn ghost small" disabled={index >= rep.lines.length - 1} onClick={() => stepLine(1)} title="Línea siguiente (↓)" aria-label="Línea siguiente"><span class="lv-navtxt">Siguiente</span><Icon name="next" size={16} /></button>
              </div>
            )}
          </div>
          <div class="builder-side lv-side">
            {tab === 'line' ? (
              <>
                <p class="lv-meta">
                  {plural(Math.ceil(steps.length / 2), 'jugada', 'jugadas')}
                  {line.black && line.black !== '?' && <> · {line.black}</>}
                  {heat && (heat.heat > 0 || heat.forged) && <Embers h={heat} line={line} />}
                </p>
                <p class="builder-moves lv-moves" aria-label="Jugadas de la línea">
                  <button type="button" class={`trim-move ${at === 0 ? 'last' : ''}`} aria-current={at === 0 ? 'step' : undefined} onClick={() => setCursor(0)}>Inicio</button>
                  {steps.map((s, i) => (
                    <button type="button" class={`trim-move ${i === at - 1 ? 'last' : ''} ${i >= at ? 'ahead' : ''}`} aria-current={i === at - 1 ? 'step' : undefined} onClick={() => setCursor(i + 1)}>
                      {s.turn === 'w' || i === 0 ? s.label : s.san}
                    </button>
                  ))}
                </p>
                <PositionPanel node={node} own={own} theirs={theirs} clash={clash} nextUci={next?.uci} lineId={line.id} onOpen={openLine} />
                {onEdit && (
                  <div class="lv-edit" role="group" aria-label="Editar la línea">
                    <span class="eyebrow">Editar</span>
                    <div class="lv-edit-btns">
                      <button type="button" class="btn ghost small" onClick={() => onEdit('branch', rep.id, line.id, at)} title="Abre el constructor en esta jugada: lo que juegues desde aquí es una línea nueva">
                        <Icon name="plus" size={16} />Seguir distinto desde aquí</button>
                      <button type="button" class="btn ghost small" onClick={() => onEdit('extend', rep.id, line.id, steps.length)}><Icon name="next" size={16} />Alargar</button>
                      <button type="button" class="btn ghost small" disabled={at === 0 || at >= steps.length} onClick={() => onEdit('trim', rep.id, line.id, at)}
                        title="La línea termina en esta jugada">Recortar aquí</button>
                      <button type="button" class="btn ghost small" onClick={() => onEdit('rename', rep.id, line.id, at)}><Icon name="edit" size={16} />Renombrar</button>
                      {reps.length > 1 && <button type="button" class="btn ghost small" onClick={() => onEdit('move', rep.id, line.id, at)}>Mover</button>}
                      <button type="button" class="btn ghost small lv-del" onClick={() => onEdit('delete', rep.id, line.id, at)}><Icon name="trash" size={16} />Borrar</button>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <>
                {colors.length > 1 && (
                  <div class="lv-colors" role="group" aria-label="Color">
                    {colors.map((c) => <button type="button" class={`atlas-chip small ${treeColor === c ? 'on' : ''}`} aria-pressed={treeColor === c} onClick={() => { setTreeColor(c); setPath([]); }}>{c === 'w' ? 'Blancas' : 'Negras'}</button>)}
                  </div>
                )}
                <p class="builder-moves lv-moves" aria-label="Ruta">
                  <button type="button" class={`trim-move ${path.length === 0 ? 'last' : ''}`} onClick={() => setPath([])}>Inicio</button>
                  {(walked?.labels ?? []).map((l, i) => (
                    <button type="button" class={`trim-move ${i === path.length - 1 ? 'last' : ''}`} onClick={() => setPath(path.slice(0, i + 1))}>
                      {i > 0 && l.includes('...') ? l.replace(/^\d+\.\.\./, '') : l}
                    </button>
                  ))}
                </p>
                <TreePanel node={node} tree={tree} clash={clash} onGo={(u) => setPath([...path, u])} />
                <div class="lv-tree-foot">
                  <span class="hint-text">{plural(linesThrough(node), 'línea pasa', 'líneas pasan')} por aquí · ← vuelve, → sigue la más jugada</span>
                  <button type="button" class="btn ghost small" disabled={!node || (!node.moves.length && !node.ends.length)} onClick={lineFromTree}><Icon name="eye" size={16} />Ver línea</button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** The repertoire's starting position for one colour (the tree's root). */
function rootFenOf(reps: Repertoire[], color: 'w' | 'b'): string {
  for (const r of reps) if (r.color === color) for (const l of r.lines) return l.fen || START_FEN;
  return START_FEN;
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
    <div class="lv-pos" aria-label="En esta posición">
      <span class="eyebrow">En esta posición</span>
      {clash && (
        <p class="lv-clash" role="alert"><b>Contradicción:</b> aquí juegas {own.map((m) => `${m.label} (${plural(m.refs.length, 'línea', 'líneas')})`).join(' y ')}. Entrenar y Netero solo aceptan una.</p>
      )}
      {own.length > 0 && (
        <div class="lv-row">
          <span class="lv-label">{clash ? 'Tus jugadas' : 'Tu jugada'}</span>
          <span class="lv-moves-here">
            {own.map((m) => (
              <button type="button" class={`lv-move own ${m.uci === nextUci ? 'next' : ''} ${clash ? 'clash' : ''}`} onClick={() => { const r = pick(m.refs); onOpen(r, r.ply + 1); }}
                title={m.refs.map((r) => lineTitleOf(r.line)).join(' · ')}>
                {m.label}<small>{plural(m.refs.length, 'línea', 'líneas')}</small>
              </button>
            ))}
          </span>
        </div>
      )}
      {theirs.length > 0 && (
        <div class="lv-row">
          <span class="lv-label">Respuestas del rival que cubres</span>
          <span class="lv-moves-here">
            {theirs.map((m) => (
              <button type="button" class={`lv-move ${m.uci === nextUci ? 'next' : ''}`} onClick={() => { const r = pick(m.refs); onOpen(r, r.ply + 1); }}
                title={m.refs.map((r) => lineTitleOf(r.line)).join(' · ')}>
                {m.label}<small>{plural(m.refs.length, 'línea', 'líneas')}</small>
              </button>
            ))}
          </span>
        </div>
      )}
      {node.ends.length > 0 && (
        <p class="lv-end">Aquí termina {node.ends.some((r) => r.line.id === lineId) ? 'esta línea' : ''}{node.ends.some((r) => r.line.id === lineId) && ends.length ? ', y también ' : ''}{ends.length > 0 && ends.map((r) => `«${refTitle(r)}»`).join(', ')}.</p>
      )}
    </div>
  );
}

/** «Árbol»: each move of the repertoire from this position, who plays it and how many lines go through it. */
function TreePanel({ node, tree, clash, onGo }: { node: TreeNode | undefined; tree: ReturnType<typeof buildTree>; clash: boolean; onGo(uci: string): void }) {
  if (!node || (!node.moves.length && !node.ends.length)) return <p class="help">Tu repertorio no pasa por esta posición.</p>;
  return (
    <div class="lv-pos lv-tree">
      {clash && <p class="lv-clash" role="alert"><b>Contradicción:</b> aquí tienes más de una jugada tuya.</p>}
      {node.moves.length > 0 && (
        <ul class="lv-tree-list">
          {node.moves.map((m) => {
            const child = tree.nodes.get(walkPath(node.fen, [m.uci])!.keys[1]);
            const ends = child?.ends.length ?? 0;
            return (
              <li>
                <button type="button" class={`lv-tree-move ${m.own ? 'own' : ''} ${m.own && clash ? 'clash' : ''}`} onClick={() => onGo(m.uci)}>
                  <b>{m.label}</b>
                  <span class="lv-who">{m.own ? 'tú' : 'rival'}</span>
                  <span class="lv-count">{plural(m.refs.length, 'línea', 'líneas')}</span>
                  {ends > 0 && <span class="lv-fin" title={child!.ends.map(refTitle).join(' · ')}>{ends === 1 ? `fin: ${refTitle(child!.ends[0])}` : `${ends} terminan`}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {node.ends.length > 0 && <p class="lv-end">Aquí termina{node.ends.length > 1 ? 'n' : ''} {node.ends.map((r) => `«${refTitle(r)}»`).join(', ')}.</p>}
    </div>
  );
}
