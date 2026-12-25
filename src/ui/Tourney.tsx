/**
 * «Preparación de torneo»: a PGN with a folder for each thing the rivals play, turned into short lines to practise
 * before a round (`shared/tourney.ts`). One sheet, no steps: every folder with its line cut where it already has the
 * shape the rival goes for (− and + move the cut), and its other ways folded, to add by hand. Nothing is a contradiction:
 * the lines are grouped by opening, a chapter each.
 *
 * With a «Texto Cristalizador» (`shared/crystalText.ts`) the text decides: its sections are the chapters, its lines the
 * rows, and what it asks for and could not be done is said.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Icon, Segmented } from './parts';
import { MiniBoard } from './NeteroScreen';
import { entriesOf, draftsOf, useEscape, type ChapterDraft, type SaveAll, type Toast } from './OwnEditor';
import { plural } from './format';
import { nodeLabel, type SNode } from '../../shared/pgnTree';
import { TOURNEY, cutsOf, defenceOf, guessSide, lineOf, prepare, readFolders, type Alt, type Color, type Folder, type Folders, type Pick } from '../../shared/tourney';
import { TEXT, applyText, parseText, rowsOf, type Applied, type CrystalText, type Report } from '../../shared/crystalText';
import { OWN, planImport } from '../../shared/repertoire';
import type { Line, OwnEdit, Repertoire } from '../../shared/types';
import { openingNames } from '../lib/explorer';
import { pathText } from '../lib/coverage';
import { prefs } from '../lib/prefs';
import { tr, tx, getLang } from '../lib/i18n';
import { textHash } from './Crystal';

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
  /** the «Texto Cristalizador»: what is written (kept on the device for this file), and what came of it */
  const hash = useMemo(() => textHash(text), [text]);
  const [words, setWords] = useState(() => { const w = prefs.crystalText(); return w?.hash === hash ? w.text : ''; });
  const [writing, setWriting] = useState(!!words);
  const [told, setTold] = useState<{ t: CrystalText; a: Applied } | null>(null);
  const [telling, setTelling] = useState(false);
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

  const folders = useMemo(() => (read && !told ? prepare(read.folders, color) : []), [read, color, told]);
  const spanish = getLang() === 'es';
  const groups = useMemo((): [string, Folder[]][] => {
    if (told) return rowsOf(told.t, told.a).map((s, i) => [s.name || tr('Capítulo {0}', i + 1), s.folders]);
    const m = new Map<string, Folder[]>();
    for (const f of folders) {
      const k = defenceOf(f.main.slice(0, f.cut), names, spanish) ?? tr('Otras aperturas');
      const at = m.get(k);
      if (at) at.push(f); else m.set(k, [f]);
    }
    return [...m];
  }, [folders, names, spanish, told]);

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
  const wanted = told ? told.a.lines.flatMap((l) => l.on) : [];
  const touched = out.size > 0 || added.size !== wanted.length || wanted.some((id) => !added.has(id)) || Object.keys(cuts).length > 0;

  const flip = <T,>(s: Set<T>, v: T) => { const n = new Set(s); if (n.has(v)) n.delete(v); else n.add(v); return n; };
  const asked = (a: Applied | undefined) => new Set(a?.lines.flatMap((l) => l.on) ?? []);
  const reset = () => { setOut(new Set()); setAdded(asked(told?.a)); setCuts({}); };

  function tell() {
    if (!read || telling || !words.trim()) return;
    setTelling(true);
    prefs.saveCrystalText({ hash, text: words });
    // the page shows that it is working before the lines are looked for
    setTimeout(() => {
      try {
        const t = parseText(words), c = t.color ?? color, a = applyText(t, read.folders, c, Math.max(1, own.limit - entriesOf(reps).length));
        if (!a.lines.length) { toast(tr('El texto no lleva a ninguna línea del PGN.'), 'bad'); return; }
        setColor(c); setTold({ t, a }); setTitles({}); setOut(new Set()); setCuts({}); setAdded(asked(a)); setWriting(false);
      } finally { setTelling(false); }
    }, 30);
  }
  const untell = () => { setTold(null); setTitles({}); setOut(new Set()); setCuts({}); setAdded(new Set()); };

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
              {!told && <p class="crystal-lede">
                {tx('{0} con {1} variantes. De cada una queda una línea, cortada cuando ya tiene la forma que juega tu rival: desde ahí empieza la partida.', <b>{plural(read.folders.length, 'carpeta', 'carpetas')}</b>, read.raw)}
                {' '}{tr('Con − y + mueves el corte.')}
              </p>}
              <Words told={told} words={words} writing={writing} busy={telling} limit={own.limit} onWords={setWords} onWriting={setWriting} onTell={tell} onUntell={untell} />
              {read.errors.length > 0 && <ul class="notes">{read.errors.slice(0, 3).map((e) => <li class="bad">{tr('«{0}»: {1}. Se lee hasta ahí.', e.name, e.reason)}</li>)}</ul>}
              <div class="tn-bar">
                <Segmented id="tn-color" value={color} options={[{ value: 'w', label: tr('Blancas') }, { value: 'b', label: tr('Negras') }]} onChange={(v) => { setColor(v as Color); untell(); }} />
                {touched && <button type="button" class="btn ghost small" onClick={reset}>{told ? tr('Volver a lo que pide el texto') : tr('Solo las líneas principales')}</button>}
              </div>
              {groups.map(([key, fs]) => (
                <section class="crystal-branch on tn-group">
                  <h3 class="section-title">
                    <input class="input small tn-name" value={titles[key] ?? key} maxLength={80} aria-label={tr('Nombre del capítulo')} onInput={(e) => setTitles({ ...titles, [key]: (e.target as HTMLInputElement).value })} />
                    <span class="hint-text">{plural(fs.flatMap(picksOf).length, 'línea', 'líneas')}</span>
                  </h3>
                  <ol class="crystal-list">
                    {fs.map((f) => (
                      <FolderRow key={f.index} f={f} joint={told?.a.lines[f.index]?.joint} color={color} on={!out.has(f.index)} added={added} cutOf={cutOf}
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

/** The «Texto Cristalizador»: where it is written, and once applied what came of it. */
function Words({ told, words, writing, busy, limit, onWords, onWriting, onTell, onUntell }: {
  told: { t: CrystalText; a: Applied } | null; words: string; writing: boolean; busy: boolean; limit: number;
  onWords(v: string): void; onWriting(v: boolean): void; onTell(): void; onUntell(): void;
}) {
  const file = useRef<HTMLInputElement>(null);
  const bad = told?.a.report.filter((r) => r.state !== 'ok') ?? [];
  if (!writing && !told) {
    return (
      <div class="tn-words closed">
        <span><b>{tr('Texto Cristalizador')}</b> <span class="hint-text">{tr('Di con palabras qué conservar del PGN: secciones por prioridad, «a fondo» o «breve», y lo que queda fuera.')}</span></span>
        <button type="button" class="btn ghost small" onClick={() => onWriting(true)}><Icon name="edit" size={16} />{tr('Añadir texto')}</button>
      </div>
    );
  }
  return (
    <div class="tn-words">
      {told && (
        <div class="tn-told" role="status">
          <p class="crystal-lede">{bad.length
            ? tx('{0} del texto: {1} aplicadas y {2} por revisar.', <b>{plural(told.a.report.length, 'instrucción', 'instrucciones')}</b>, told.a.report.length - bad.length, bad.length)
            : tx('{0} del texto, todas aplicadas.', <b>{plural(told.a.report.length, 'instrucción', 'instrucciones')}</b>)}</p>
          {bad.length > 0 && <ul class="notes">{bad.map((r) => <li class={r.state === 'unknown' ? 'bad' : ''}>«{r.text}»: {whyOf(r)}</li>)}</ul>}
          {told.a.trimmed > 0 && <p class="hint-text">{tr('Para no pasar de {0} líneas quedan fuera {1}, empezando por la última prioridad.', limit, told.a.trimmed)}</p>}
          {told.a.unused.length > 0 && <p class="hint-text">{tr('Carpetas que el texto no usa: {0}.', told.a.unused.join('; '))}</p>}
          <div class="row-actions">
            {!writing && <button type="button" class="btn ghost small" onClick={() => onWriting(true)}><Icon name="edit" size={16} />{tr('Editar el texto')}</button>}
            <button type="button" class="btn ghost small" onClick={onUntell}>{tr('Quitar el texto')}</button>
          </div>
        </div>
      )}
      {writing && (
        <>
          <label class="eyebrow" for="tn-words">{tr('Texto Cristalizador')}</label>
          <textarea id="tn-words" class="textarea" rows={10} value={words} maxLength={TEXT.max} placeholder={tr('PRIORIDAD 1. Escandinava (rival)\n1.e4 d5 2.exd5 Cf6. Fuera 3...Ag4.\n- A fondo: 3.d4 Cxd5, con 4.Cf3 y 4.c4.\n- Breve: 3.Cf3 Cxd5 4.d4.')} onInput={(e) => onWords((e.target as HTMLTextAreaElement).value)} />
          <div class="row-actions">
            <button type="button" class="btn primary small" disabled={busy || !words.trim()} onClick={onTell}>{busy ? tr('Aplicando…') : tr('Aplicar el texto')}</button>
            <button type="button" class="btn ghost small" onClick={() => file.current?.click()}><Icon name="upload" size={16} />{tr('Subir texto')}</button>
            <button type="button" class="btn ghost small" onClick={() => onWriting(false)}>{tr('Cerrar')}</button>
            <input ref={file} type="file" accept=".txt,.md,text/plain,text/markdown" hidden onChange={async (e) => { const el = e.target as HTMLInputElement, f = el.files?.[0]; el.value = ''; if (f) onWords((await f.text()).slice(0, TEXT.max)); }} />
          </div>
          <p class="help">{tr('Se lee con reglas, sin IA: solo entran jugadas del texto y del PGN. Escríbelo en español o en inglés.')}</p>
        </>
      )}
    </div>
  );
}

function whyOf(r: Report): string {
  const at = r.why?.at ?? '';
  switch (r.why?.kind) {
    case 'missing': return tr('el PGN no tiene {0}: no hay línea desde ahí.', at);
    case 'illegal': return tr('{0} no se puede jugar en esa posición.', at);
    case 'clash': return tr('{0} contradice otra jugada tuya del texto en la misma posición; se guardan las dos.', at);
    case 'order': return tr('«{0}» no entra: para llegar ahí tendrías que cambiar otra jugada tuya de esta sección.', at);
    case 'structure': return tr('ninguna carpeta llega a esa estructura.');
    default: return tr('no se entiende; no cambia nada.');
  }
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

function FolderRow({ f, joint, color, on, added, cutOf, onToggle, onAlt, onCut }: {
  f: Folder; joint?: string; color: Color; on: boolean; added: Set<string>; cutOf(key: string, d: number): number;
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
        {joint && <span class="hint-text">{tr('Enlaza dos carpetas por transposición en {0}.', joint)}</span>}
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
