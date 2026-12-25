/**
 * «Preparación de torneo»: a PGN with a folder for each thing the rivals play, turned into short lines to practise
 * before a round (`shared/tourney.ts`). One sheet, no steps: every folder with its line cut where it already has the
 * shape the rival goes for (− and + move the cut), and its other ways folded, to add by hand. Nothing is a contradiction:
 * the lines are grouped by opening, a chapter each.
 */
import { useEffect, useMemo, useState } from 'preact/hooks';
import { Icon, Segmented } from './parts';
import { MiniBoard } from './NeteroScreen';
import { entriesOf, draftsOf, useEscape, type ChapterDraft, type SaveAll, type Toast } from './OwnEditor';
import { plural } from './format';
import { nodeLabel, type SNode } from '../../shared/pgnTree';
import { TOURNEY, cutsOf, defenceOf, guessSide, lineOf, prepare, readFolders, type Alt, type Color, type Folder, type Folders, type Pick } from '../../shared/tourney';
import { OWN, planImport } from '../../shared/repertoire';
import type { Line, OwnEdit, Repertoire } from '../../shared/types';
import { openingNames } from '../lib/explorer';
import { pathText } from '../lib/coverage';
import { tr, tx, getLang } from '../lib/i18n';

const lineId = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-5);
/** What a row shows of a line: its last moves, up to where the game starts. */
const tail = (path: SNode[], cut: number) => (cut > 6 ? '… ' : '') + pathText(path.slice(Math.max(0, cut - 6), cut).map(nodeLabel), 6);

export function TourneySheet({ text, fileName, reps, own, onClose, onSaveAll, toast }: {
  text: string; fileName: string; reps: Repertoire[]; own: OwnEdit; onClose(): void; onSaveAll: SaveAll; toast: Toast;
}) {
  const [read, setRead] = useState<Folders | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 });
  const [err, setErr] = useState<string | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [color, setColor] = useState<Color>(own.color);
  /** what the player changed: folders left out, other ways added, cuts moved, chapters renamed */
  const [out, setOut] = useState<Set<number>>(new Set());
  const [added, setAdded] = useState<Set<string>>(new Set());
  const [cuts, setCuts] = useState<Record<string, number>>({});
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEscape(onClose);

  useEffect(() => {
    let live = true;
    Promise.all([readFolders(text, (done, total) => { if (live) setProgress({ done, total }); }), openingNames()]).then(([r, n]) => {
      if (!live) return;
      if (!r.folders.length) { setErr(r.errors[0] ? tr('No se encontró ninguna línea válida. {0}.', r.errors[0].reason) : tr('El texto no contiene partidas PGN.')); return; }
      setNames(n); setColor(guessSide(r.folders)); setRead(r);
    }).catch(() => { if (live) setErr(tr('No se pudo leer el archivo.')); });
    return () => { live = false; };
  }, [text]);

  const folders = useMemo(() => (read ? prepare(read.folders, color) : []), [read, color]);
  const spanish = getLang() === 'es';
  const groups = useMemo(() => {
    const m = new Map<string, Folder[]>();
    for (const f of folders) {
      const k = defenceOf(f.main.slice(0, f.cut), names, spanish) ?? tr('Otras aperturas');
      const at = m.get(k);
      if (at) at.push(f); else m.set(k, [f]);
    }
    return [...m];
  }, [folders, names, spanish]);

  const cutOf = (key: string, d: number) => cuts[key] ?? d;
  const picksOf = (f: Folder): Pick[] => [
    ...(out.has(f.index) ? [] : [{ folder: f, path: f.main, cut: cutOf(`f${f.index}`, f.cut) }]),
    ...f.alts.filter((a) => added.has(a.id)).map((a) => ({ folder: f, path: a.path, cut: cutOf(a.id, a.cut), label: a.label })),
  ].filter((p) => p.cut > 0);
  const { all, plan, linesOf } = useMemo(() => {
    const linesOf = groups.map(([, fs]) => fs.flatMap(picksOf).map((p) => lineOf(p, lineId())));
    const all = linesOf.flat();
    // what is already there (or is the beginning of another line) is not saved again; a longer line replaces a shorter one
    return { all, linesOf, plan: planImport(entriesOf(reps), all, color, Infinity, {}, true) };
  }, [groups, out, added, cuts, reps, color, getLang()]);
  const chapters = groups.map(([key], i) => ({ name: (titles[key] ?? key).trim() || key, lines: linesOf[i] })).filter((c) => c.lines.length);
  const fresh = new Set(plan.items.filter((x) => x.on).map((x) => x.line.id));
  const over = plan.total - own.limit;
  const target = (name: string) => reps.find((r) => r.name === name && r.color === color);
  const newChapters = new Set(chapters.filter((c) => !target(c.name) && c.lines.some((l) => fresh.has(l.id))).map((c) => c.name));
  const tooMany = reps.length + newChapters.size > OWN.chapters;
  const touched = out.size > 0 || added.size > 0 || Object.keys(cuts).length > 0;

  const flip = <T,>(s: Set<T>, v: T) => { const n = new Set(s); if (n.has(v)) n.delete(v); else n.add(v); return n; };
  const reset = () => { setOut(new Set()); setAdded(new Set()); setCuts({}); };

  async function save() {
    if (busy || !plan.adding || over > 0 || tooMany) return;
    const gone = new Set(plan.items.filter((x) => x.on).flatMap((x) => x.replaces));
    const next: ChapterDraft[] = draftsOf(reps).map((c) => ({ ...c, lines: c.lines.filter((l) => !gone.has(`${c.id}:${l.id}`)) }));
    for (const c of chapters) {
      const lines: Line[] = c.lines.filter((l) => fresh.has(l.id));
      if (!lines.length) continue;
      const at = next.find((x) => x.name === c.name && x.color === color);
      if (at) at.lines.push(...lines); else next.push({ id: `new${next.length}`, name: c.name, color, lines });
    }
    setBusy(true);
    const ok = await onSaveAll(next);
    setBusy(false);
    if (ok) { toast(tr('{0} para el torneo. Empieza con un Netero y juega después las posiciones.', plural(plan.adding, 'línea lista', 'líneas listas')), 'good'); onClose(); }
  }

  return (
    <div class="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div class="sheet gate xwide import-sheet crystal tourney" role="dialog" aria-label={tr('Preparación de torneo')}>
        <div class="gate-head add-head">
          <Icon name="book" size={28} />
          <div class="crystal-title"><span class="eyebrow">{tr('Preparación de torneo')}</span><h2>{fileName || tr('PGN de trabajo')}</h2></div>
          {read && <span class="crystal-count"><b>{all.length}</b> {all.length === 1 ? tr('línea') : tr('líneas')}</span>}
        </div>
        <div class="gate-body crystal-body">
          {!read && !err && (
            <div class="gaps-progress" role="status">
              <div class="spinner" />
              <span>{tr('Leyendo el PGN…')} {progress.total ? tr('{0} de {1} carpetas', progress.done, progress.total) : ''}</span>
              <span class="gaps-bar"><i style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 5}%` }} /></span>
            </div>
          )}
          {err && <p class="form-error" role="alert">{err}</p>}
          {read && (
            <>
              <p class="crystal-lede">
                {tx('{0} con {1} variantes. De cada una queda una línea, cortada cuando ya tiene la forma que juega tu rival: desde ahí empieza la partida.', <b>{plural(folders.length, 'carpeta', 'carpetas')}</b>, read.raw)}
                {' '}{tr('Con − y + mueves el corte.')}
              </p>
              {read.errors.length > 0 && <ul class="notes">{read.errors.slice(0, 3).map((e) => <li class="bad">{tr('«{0}»: {1}. Se lee hasta ahí.', e.name, e.reason)}</li>)}</ul>}
              <div class="tn-bar">
                <Segmented id="tn-color" value={color} options={[{ value: 'w', label: tr('Blancas') }, { value: 'b', label: tr('Negras') }]} onChange={(v) => { setColor(v as Color); reset(); }} />
                {touched && <button type="button" class="btn ghost small" onClick={reset}>{tr('Solo las líneas principales')}</button>}
              </div>
              {groups.map(([key, fs]) => (
                <section class="crystal-branch on tn-group">
                  <h3 class="section-title">
                    <input class="input small tn-name" value={titles[key] ?? key} maxLength={80} aria-label={tr('Nombre del capítulo')} onInput={(e) => setTitles({ ...titles, [key]: (e.target as HTMLInputElement).value })} />
                    <span class="hint-text">{plural(fs.flatMap(picksOf).length, 'línea', 'líneas')}</span>
                  </h3>
                  <ol class="crystal-list">
                    {fs.map((f) => (
                      <FolderRow key={f.index} f={f} color={color} on={!out.has(f.index)} added={added} cutOf={cutOf}
                        onToggle={() => setOut(flip(out, f.index))} onAlt={(id) => setAdded(flip(added, id))} onCut={(k, v) => setCuts({ ...cuts, [k]: v })} />
                    ))}
                  </ol>
                </section>
              ))}
              {over > 0 && <p class="notice bad">{tr('Pasa de {0} líneas: desmarca {1}.', own.limit, plural(over, 'línea', 'líneas'))}</p>}
              {tooMany && <p class="notice bad">{tr('Máximo {0} capítulos: pon el mismo nombre a dos aperturas para unirlas.', OWN.chapters)}</p>}
            </>
          )}
        </div>
        <div class="sheet-foot">
          <button type="button" class="btn ghost" onClick={onClose}>{tr('Cancelar')}</button>
          <button type="button" class="btn primary" disabled={busy || !read || !plan.adding || over > 0 || tooMany} onClick={save}>
            {busy ? tr('Guardando…') : read && !plan.adding ? tr('Nada que añadir') : tr('Guardar {0}', plural(plan.adding, 'línea', 'líneas'))}
          </button>
        </div>
      </div>
    </div>
  );
}

/** − and +: the line ends one of the player's moves sooner or later. */
function Cut({ path, cut, color, onCut }: { path: SNode[]; cut: number; color: Color; onCut(v: number): void }) {
  const all = cutsOf(path, color), i = all.indexOf(cut);
  return (
    <span class="tn-cut">
      <button type="button" class="icon-btn small" aria-label={tr('Cortar una jugada antes')} disabled={i <= 0} onClick={() => onCut(all[i - 1])}>−</button>
      <span title={tr('La partida empieza después de esta jugada')}>{tr('Se juega tras {0}', nodeLabel(path[cut - 1]))}</span>
      <button type="button" class="icon-btn small" aria-label={tr('Cortar una jugada después')} disabled={i < 0 || i >= all.length - 1} onClick={() => onCut(all[i + 1])}>+</button>
    </span>
  );
}

function FolderRow({ f, color, on, added, cutOf, onToggle, onAlt, onCut }: {
  f: Folder; color: Color; on: boolean; added: Set<string>; cutOf(key: string, d: number): number;
  onToggle(): void; onAlt(id: string): void; onCut(key: string, v: number): void;
}) {
  const [more, setMore] = useState(false);
  const key = `f${f.index}`, cut = cutOf(key, f.cut);
  if (!cut) return null;
  const shown = f.alts.filter((a, i) => more || i < TOURNEY.altShown || added.has(a.id));
  const name = f.name || nodeLabel(f.main[cut - 1]);
  return (
    <li class={`crystal-line tn-folder ${on ? 'on' : ''}`}>
      <input type="checkbox" checked={on} aria-label={on ? tr('Quitar {0}', name) : tr('Elegir {0}', name)} onChange={onToggle} />
      <MiniBoard fen={f.main[cut - 1].fen} color={color} good={f.main[cut - 1].uci} />
      <span class="crystal-line-main">
        <b class="tn-title">{name}{f.sub && <small>{f.sub}</small>}</b>
        <span class="crystal-path">{tail(f.main, cut)}</span>
        {on && <Cut path={f.main} cut={cut} color={color} onCut={(v) => onCut(key, v)} />}
        {f.alts.length > 0 && (
          <span class="tn-alts">
            <span class="hint-text">{tr('Añadir también:')}</span>
            {shown.map((a) => (
              <button type="button" class={`chip ${added.has(a.id) ? 'active' : ''}`} aria-pressed={added.has(a.id)} title={tail(a.path, a.cut)} onClick={() => onAlt(a.id)}>
                {a.label}{a.praised ? ' !' : ''}{a.own && <small> {tr('· tuya')}</small>}
              </button>
            ))}
            {f.alts.length > shown.length && <button type="button" class="link" onClick={() => setMore(true)}>{tr('{0} más', f.alts.length - shown.length)}</button>}
          </span>
        )}
        {f.alts.filter((a: Alt) => added.has(a.id)).map((a) => {
          const c = cutOf(a.id, a.cut);
          return <span class="tn-extra"><span class="crystal-path">{tail(a.path, c)}</span><Cut path={a.path} cut={c} color={color} onCut={(v) => onCut(a.id, v)} /></span>;
        })}
      </span>
    </li>
  );
}
