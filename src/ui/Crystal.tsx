/**
 * «Cristalizar PGN»: a working PGN (a study, ChessBase or Lichess) turned into a few representative lines of the
 * repertoire, in one guided sheet — the games that go in and the player's colour; one move of the player's where the
 * file has several; and the selection by branch: masters and Lichess are asked, the lines are grouped by the rival's
 * replies that count, and one line of each branch is proposed (the most instructive, else the most likely) with the
 * similar variants folded; the player keeps, swaps or drops them, and the lines are saved as chapters
 * (`shared/crystal.ts`). The file is never changed; the decisions are kept on this device until the lines are saved
 * (`prefs.crystal`).
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Icon, Segmented } from './parts';
import { MiniBoard } from './NeteroScreen';
import { entriesOf, draftsOf, useEscape, type ChapterDraft, type SaveAll, type Toast } from './OwnEditor';
import { plural } from './format';
import { readStudyAsync, studyLines, nodeLabel, type Study } from '../../shared/pgnTree';
import {
  CRYSTAL, analyseLines, branchChapters, branchName, chosenOf, cleanDecisions, guessColor, initDecisions, ownChoices,
  proposeBranches, refreshChoices, setDrop, toAsk, toLines, type Branch, type Decisions, type LineInfo, type Move, type Proposal,
} from '../../shared/crystal';
import { OWN, planImport } from '../../shared/repertoire';
import type { OwnEdit, Repertoire } from '../../shared/types';
import type { CovAnswer } from '../../shared/coverage';
import { fetchPositions, pathText } from '../lib/coverage';
import { prefs } from '../lib/prefs';
import { tr, tx, tl, fixed, getLang } from '../lib/i18n';

type Step = 'material' | 'own' | 'select';
const STEPS: { id: Step; label: string }[] = [
  { id: 'material', label: tl('Material') },
  { id: 'own', label: tl('Tus jugadas') },
  { id: 'select', label: tl('Selección') },
];
const PAGE = 40;

/** The text's fingerprint: the decisions saved on the device belong to one file. */
export function textHash(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36) + s.length.toString(36);
}

const labels = (path: Move[]) => path.map(nodeLabel);
/** A line as the row shows it: from where its branch starts, its first moves and its last ones («… 8...Nc6 9.a5 … 18.Bxc1 Nxd7 19.Nc3»). */
function rowPath(moves: Move[], from: number): string {
  const shown = moves.slice(from);
  const lead = from > 0 ? '… ' : '';
  if (shown.length <= 10) return lead + pathText(labels(shown), 10);
  return `${lead}${pathText(labels(shown.slice(0, 5)), 5)} … ${pathText(labels(shown.slice(-5)), 5)}`;
}
/** a share of the games: «6%», «0,4%», «<0,1%» */
const share = (x: number) => (x >= 0.095 ? `${Math.round(x * 100)}%` : x >= 0.001 ? `${fixed(x * 100, 1)}%` : `<${fixed(0.1, 1)}%`);
const lineId = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-5);

export function CrystalSheet({ text, fileName, reps, own, explorer, onClose, onSaveAll, toast }: {
  text: string; fileName: string; reps: Repertoire[]; own: OwnEdit;
  /** the Lichess token of the sign-in (the explorer) and the repertoire's session */
  explorer: { token: string | null; session: string };
  onClose(): void; onSaveAll: SaveAll; toast: Toast;
}) {
  const hash = useMemo(() => textHash(text), [text]);
  const [study, setStudy] = useState<Study | null>(null);
  const [reading, setReading] = useState<{ done: number; total: number } | null>({ done: 0, total: 0 });
  const [readErr, setReadErr] = useState<string | null>(null);
  const [dec, setDecState] = useState<Decisions | null>(null);
  const decRef = useRef<Decisions | null>(null);
  const setDec = (d: Decisions) => { decRef.current = d; setDecState(d); prefs.saveCrystal({ hash, dec: d, at: Date.now() }); };
  const answers = useRef(new Map<string, CovAnswer>());
  const [answersVer, setAnswersVer] = useState(0);
  const [step, setStep] = useState<Step>('material');
  const [resumed, setResumed] = useState(false);
  useEscape(onClose);

  // read the file without freezing the page; the decisions of the last time, if it is the same file
  useEffect(() => {
    const ctl = new AbortController();
    readStudyAsync(text, setReading, ctl.signal).then((s) => {
      setReading(null);
      if (!studyLines(s)) { setReadErr(s.errors[0] ? tr('No se encontró ninguna línea válida. {0}.', s.errors[0].reason) : tr('El texto no contiene partidas PGN.')); return; }
      setStudy(s);
      const saved = prefs.crystal();
      const back = saved && saved.hash === hash ? cleanDecisions(saved.dec) : null;
      if (back) { decRef.current = back; setDecState(back); setResumed(true); }
      else setDec(initDecisions(s));
    }).catch((e) => { if (e?.name !== 'AbortError') { setReading(null); setReadErr(tr('No se pudo leer el archivo.')); } });
    return () => ctl.abort();
  }, [text]);

  const choices = useMemo(() => (study && dec ? ownChoices(study, dec) : []), [study, dec?.color, dec?.skip.join(), getLang()]);
  // every line as decided, with its reasons; the proposal for the target; what the player changed in it
  const infos = useMemo(() => (study && dec ? analyseLines(study, dec, answers.current) : []), [study, dec?.color, dec?.skip.join(), dec?.own, dec?.drop, answersVer, getLang()]);
  const proposed = useMemo(() => proposeBranches(infos, dec?.target ?? CRYSTAL.target), [infos, dec?.target]);
  const chosen = useMemo(() => chosenOf(infos, proposed, dec?.pick ?? {}), [infos, proposed, dec?.pick]);

  /* ---------- asking masters and Lichess ---------- */
  const [asking, setAsking] = useState<{ asked: number; waiting: boolean; queued: boolean } | null>(null);
  const [askErr, setAskErr] = useState<string | null>(null);
  const ctlRef = useRef<AbortController | null>(null);
  useEffect(() => () => ctlRef.current?.abort(), []);
  const pending = study && dec ? toAsk(study, dec, answers.current, 1).length > 0 : false;

  async function ask() {
    if (!study || asking) return;
    const ctl = new AbortController();
    ctlRef.current = ctl;
    setAskErr(null);
    let asked = 0;
    setAsking({ asked, waiting: false, queued: false });
    try {
      for (;;) {
        const q = toAsk(study, decRef.current!, answers.current, CRYSTAL.askRound);
        if (!q.length || asked >= CRYSTAL.askMax) break;
        const got = await fetchPositions(q, explorer.token, (p) => setAsking({ asked: asked + p.done, waiting: p.waiting, queued: !!p.queued }), ctl.signal, explorer.session);
        for (const [k, a] of got) answers.current.set(k, a);
        asked += q.length;
        setAnswersVer((v) => v + 1);
      }
    } catch (e: any) {
      if (e?.name !== 'AbortError') setAskErr(e?.message || tr('No se pudo consultar Lichess.'));
    } finally {
      if (ctlRef.current === ctl) ctlRef.current = null;
      setAsking(null);
      setAnswersVer((v) => v + 1);
    }
  }

  /* ---------- saving ---------- */
  const existing = reps.reduce((n, r) => n + r.lines.length, 0);
  const room = Math.max(0, own.limit - existing);
  const chapterRoom = Math.max(0, OWN.chapters - reps.length);
  const color = dec?.color ?? 'w';
  const base = fileName.replace(/\.pgn$/i, '') || 'Principal';
  // against what the repertoire already has: what is there already goes, what contradicts it waits
  const vsSaved = useMemo(() => {
    if (!existing || !chosen.length) return null;
    const asLines = toLines([{ name: 'x', lines: chosen.map((x) => x.line) }], () => 'x')[0].lines;
    return planImport(entriesOf(reps), asLines, color, own.limit).items.map((it) => it.state as string);
  }, [chosen, reps, color]);
  const keep = useMemo(() => chosen.filter((_, i) => !vsSaved || vsSaved[i] === 'new' || vsSaved[i] === 'extends'), [chosen, vsSaved]);
  const chapters = useMemo(() => branchChapters(proposed, infos, new Set(keep.map((x) => x.key)), Math.max(1, chapterRoom), base), [proposed, infos, keep, chapterRoom]);
  const [busy, setBusy] = useState(false);

  async function save() {
    if (!study || busy || !keep.length || !chapterRoom || keep.length > room) return;
    const made = toLines(branchChapters(proposed, infos, new Set(keep.map((x) => x.key)), chapterRoom, base), lineId);
    // the saved lines a longer one replaces go
    const replaced = new Set<string>();
    if (vsSaved) {
      const plan = planImport(entriesOf(reps), made.flatMap((c) => c.lines), color, own.limit);
      plan.items.forEach((it) => { if (it.state === 'extends') it.replaces.forEach((id) => replaced.add(id)); });
    }
    const next: ChapterDraft[] = draftsOf(reps).map((c) => ({ ...c, lines: c.lines.filter((l) => !replaced.has(`${c.id}:${l.id}`)) }));
    made.forEach((c, i) => next.push({ id: `new${i}`, name: c.name, color, lines: c.lines }));
    const n = made.reduce((a, c) => a + c.lines.length, 0);
    setBusy(true);
    const ok = await onSaveAll(next);
    setBusy(false);
    if (ok) {
      prefs.saveCrystal(null);
      toast(tr('{0} en {1}.', plural(n, 'línea guardada', 'líneas guardadas'), plural(made.length, 'capítulo', 'capítulos')), 'good');
      onClose();
    }
  }

  /* ---------- the sheet ---------- */
  const rawLines = useMemo(() => (study ? studyLines(study) : 0), [study]);
  const notes = useMemo(() => (study ? countNotes(study) : 0), [study]);
  const stepIndex = STEPS.findIndex((s) => s.id === step);

  return (
    <div class="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div class="sheet gate xwide import-sheet crystal" role="dialog" aria-label={tr('Cristalizar PGN')}>
        <div class="gate-head add-head">
          <Icon name="book" size={28} />
          <div class="crystal-title"><span class="eyebrow">{tr('Cristalizar PGN')} · {tr('versión demo')}</span><h2>{fileName || tr('PGN de trabajo')}</h2></div>
          <span class="crystal-count" title={step === 'select' ? tr('Líneas elegidas') : tr('Líneas del archivo con lo decidido')}>
            <b>{step === 'select' ? chosen.length : infos.length}</b> {step === 'select' ? (chosen.length === 1 ? tr('elegida') : tr('elegidas')) : (infos.length === 1 ? tr('línea') : tr('líneas'))}
          </span>
        </div>
        {study && dec && (
          <nav class="crystal-steps" aria-label={tr('Pasos')}>
            {STEPS.map((s, i) => (
              <button type="button" class={`crystal-step ${s.id === step ? 'on' : ''} ${i < stepIndex ? 'done' : ''}`} aria-current={s.id === step ? 'step' : undefined} onClick={() => setStep(s.id)}>
                <span class="crystal-step-no">{i + 1}</span><span class="lbl-long">{tr(s.label)}</span>
              </button>
            ))}
          </nav>
        )}
        <div class="gate-body crystal-body">
          {reading && (
            <div class="gaps-progress" role="status">
              <div class="spinner" />
              <span>{tr('Leyendo el PGN…')} {reading.total ? tr('{0} de {1} partidas', reading.done, reading.total) : ''}</span>
              <span class="gaps-bar"><i style={{ width: `${reading.total ? (reading.done / reading.total) * 100 : 5}%` }} /></span>
            </div>
          )}
          {readErr && <p class="form-error" role="alert">{readErr}</p>}
          {study && dec && step === 'material' && (
            <Material study={study} dec={dec} rawLines={rawLines} notes={notes} lines={infos.length} resumed={resumed}
              onColor={(c) => setDec(refreshChoices(study, { ...initDecisions(study, c), skip: dec.skip, target: dec.target }))}
              onSkip={(skip) => setDec(refreshChoices(study, { ...dec, skip }))}
              onRestart={() => { setDec(initDecisions(study, guessColor(study))); setResumed(false); }} />
          )}
          {study && dec && step === 'own' && (
            <OwnStep choices={choices} dec={dec} onPick={(key, uci) => setDec({ ...dec, own: { ...dec.own, [key]: uci } })} />
          )}
          {study && dec && step === 'select' && (
            <SelectStep infos={infos} proposed={proposed} chosen={chosen} saving={keep.length} dec={dec} chapters={chapters} chapterRoom={chapterRoom} room={room} existing={existing} limit={own.limit}
              games={study.games.length - dec.skip.length} rawLines={rawLines}
              asking={asking} known={answers.current.size} pending={pending} error={askErr} hasToken={!!explorer.token}
              onAsk={ask} onStop={() => ctlRef.current?.abort()}
              onTarget={(t) => setDec({ ...dec, target: t })}
              onPick={(key, on) => setDec({ ...dec, pick: { ...dec.pick, [key]: on } })}
              onDiscard={(mid) => setDec(setDrop(dec, mid, true))}
              onRestore={() => setDec({ ...dec, drop: {} })} />
          )}
        </div>
        <div class="sheet-foot">
          <button type="button" class="btn ghost" onClick={stepIndex > 0 ? () => setStep(STEPS[stepIndex - 1].id) : onClose}>{stepIndex > 0 ? tr('Atrás') : tr('Cancelar')}</button>
          {step !== 'select'
            ? <button type="button" class="btn primary" disabled={!study || !dec} onClick={() => setStep(STEPS[stepIndex + 1].id)}>{tr('Siguiente: {0}', tr(STEPS[stepIndex + 1].label).toLowerCase())}</button>
            : <button type="button" class="btn primary" disabled={busy || !keep.length || !chapterRoom || keep.length > room || !!asking} onClick={save}>
              {busy ? tr('Guardando…') : tr('Guardar {0} en {1}', plural(keep.length, 'línea', 'líneas'), plural(chapters.length, 'capítulo', 'capítulos'))}
            </button>}
        </div>
      </div>
    </div>
  );
}

function countNotes(study: Study): number {
  let n = 0;
  const walk = (kids: Study['roots'][number]['kids']) => { for (const k of kids) { if (k.note) n++; walk(k.kids); } };
  for (const r of study.roots) walk(r.kids);
  return n;
}

/* ---------------- 1. material ---------------- */

function Material({ study, dec, rawLines, notes, lines, resumed, onColor, onSkip, onRestart }: {
  study: Study; dec: Decisions; rawLines: number; notes: number; lines: number; resumed: boolean;
  onColor(c: Decisions['color']): void; onSkip(skip: number[]): void; onRestart(): void;
}) {
  const skip = new Set(dec.skip);
  return (
    <>
      {resumed && <p class="notice gold">{tr('Sigues donde lo dejaste con este archivo.')} <button type="button" class="btn ghost small" onClick={onRestart}>{tr('Empezar de cero')}</button></p>}
      <p class="crystal-lede">
        <b>{plural(study.games.length, 'partida', 'partidas')}</b> · {plural(rawLines, 'línea en bruto', 'líneas en bruto')}{notes ? ` · ${plural(notes, 'comentario', 'comentarios')}` : ''}.
        {' '}{tr('El archivo no se cambia: de todo lo que tiene se proponen unas pocas líneas representativas, y tú decides.')}
      </p>
      {study.errors.length > 0 && <ul class="notes">{study.errors.slice(0, 3).map((e) => <li class="bad">{tr('«{0}»: {1}. Se lee hasta ahí.', e.name, e.reason)}</li>)}</ul>}
      <span class="field-label">{tr('Juegas con')}</span>
      <Segmented id="cry-color" value={dec.color} options={[{ value: 'w', label: tr('Blancas') }, { value: 'b', label: tr('Negras') }]} onChange={(v) => onColor(v as Decisions['color'])} />
      <span class="field-label">{tx('Partidas del archivo {0}', <span class="hint-text">· {plural(study.games.length - skip.size, 'entra', 'entran')}</span>)}</span>
      <ul class="crystal-games">
        {study.games.map((g) => (
          <li>
            <label class={`crystal-game ${skip.has(g.index) ? 'off' : ''}`}>
              <input type="checkbox" checked={!skip.has(g.index)} onChange={() => {
                const next = new Set(skip);
                if (next.has(g.index)) next.delete(g.index); else next.add(g.index);
                onSkip([...next].sort((a, b) => a - b));
              }} />
              <span class="crystal-game-name"><b>{g.name}</b>{g.sub && <small>{g.sub}</small>}</span>
              {g.model && <em class="tag">{tr('partida modelo')}</em>}
              <span class="hint-text">{plural(g.lines, 'línea', 'líneas')}</span>
            </label>
          </li>
        ))}
      </ul>
      <p class="help">{tx('Con lo decidido el archivo da {0}: una jugada tuya por posición, cada línea hasta donde llega el análisis y terminada en tu jugada.', <b>{plural(lines, 'línea', 'líneas')}</b>)}</p>
    </>
  );
}

/* ---------------- 2. the player's moves ---------------- */

function OwnStep({ choices, dec, onPick }: { choices: ReturnType<typeof ownChoices>; dec: Decisions; onPick(key: string, uci: string): void }) {
  const [shown, setShown] = useState(PAGE);
  if (!choices.length) return <p class="crystal-lede">{tr('El archivo tiene una sola jugada tuya en cada posición: no hay nada que elegir.')}</p>;
  const changed = choices.filter((c) => dec.own[c.key] && dec.own[c.key] !== c.pick).length;
  return (
    <>
      <p class="crystal-lede">
        {tx('En {0} el archivo tiene más de una jugada tuya. Queda la principal del archivo (nunca una que marque con ? o ?!); cambia la que quieras.', <b>{plural(choices.length, 'posición', 'posiciones')}</b>)}
        {changed > 0 && <> {tr('Cambiaste {0}.', changed)}</>}
      </p>
      <ol class="crystal-list">
        {choices.slice(0, shown).map((c) => {
          const pick = dec.own[c.key] ?? c.pick;
          const move = c.options.find((o) => o.uci === pick);
          return (
            <li class="crystal-choice">
              <MiniBoard fen={c.fen} color={dec.color} good={pick} />
              <div class="crystal-choice-main">
                <span class="crystal-path">{c.path.length ? pathText(labels(c.path), 10) : tr('Posición inicial')}</span>
                <div class="crystal-options" role="radiogroup" aria-label={tr('Tu jugada tras {0}', c.path.length ? pathText(labels(c.path), 3) : tr('el inicio'))}>
                  {c.options.map((o) => (
                    <button type="button" role="radio" aria-checked={o.uci === pick} class={`chip ${o.uci === pick ? 'active' : ''}`} onClick={() => onPick(c.key, o.uci)}>
                      {o.label}{o.praised ? ' !' : ''}{o.faulted ? ' ?' : ''}
                      {o.uci === c.pick && <small> {tr('· principal')}</small>}
                      {o.note && <small> {tr('· comentada')}</small>}
                    </button>
                  ))}
                </div>
                {move?.faulted && <span class="crystal-warn">{tr('El archivo la marca como dudosa.')}</span>}
              </div>
            </li>
          );
        })}
      </ol>
      {choices.length > shown && <button type="button" class="btn ghost small" onClick={() => setShown(shown + PAGE)}>{tr('Mostrar {0} más', Math.min(PAGE, choices.length - shown))}</button>}
    </>
  );
}

/* ---------------- 3. the selection ---------------- */

type Handlers = { onPick(key: string, on: boolean): void; onDiscard(mid: string): void; forks: Map<string, number> };

/** How many ways the lines go on from each position: «Descartar» takes a line out where it parts from the others. */
function forksOf(infos: LineInfo[]): Map<string, number> {
  const ways = new Map<string, Set<string>>();
  for (const x of infos) for (const m of x.line.moves) { if (!ways.has(m.from)) ways.set(m.from, new Set()); ways.get(m.from)!.add(m.mid); }
  return new Map([...ways].map(([k, v]) => [k, v.size]));
}

function SelectStep({ infos, proposed, chosen, saving, dec, chapters, chapterRoom, room, existing, limit, games, rawLines, asking, known, pending, error, hasToken, onAsk, onStop, onTarget, onPick, onDiscard, onRestore }: {
  infos: LineInfo[]; proposed: Proposal; chosen: LineInfo[]; saving: number; dec: Decisions; games: number; rawLines: number;
  chapters: { name: string; lines: unknown[] }[]; chapterRoom: number; room: number; existing: number; limit: number;
  asking: { asked: number; waiting: boolean; queued: boolean } | null; known: number; pending: boolean; error: string | null; hasToken: boolean;
  onAsk(): void; onStop(): void; onTarget(t: number): void; onRestore(): void;
} & Omit<Handlers, 'forks'>) {
  const on = new Set(chosen.map((x) => x.key));
  const byKey = useMemo(() => new Map(infos.map((x) => [x.key, x])), [infos]);
  const aside = proposed.aside.map((k) => byKey.get(k)!).filter(Boolean);
  const skipped = chosen.length - saving;
  const forks = useMemo(() => forksOf(infos), [infos]);
  const h = { onPick, onDiscard, forks };
  const dropped = Object.keys(dec.drop).length;
  return (
    <>
      <p class="crystal-lede">
        {tr('Cada rama es una respuesta distinta del rival. De cada una se propone una sola línea: la más instructiva (con comentario, ! o partida modelo) y, si no hay, la más probable. Las parecidas quedan plegadas. Marca, cambia o desmarca: nada se guarda sin tu visto bueno.')}
      </p>
      <p class="crystal-funnel" aria-label={tr('Del archivo a la propuesta')}>
        <span><b>{plural(games, 'partida', 'partidas')}</b></span>
        <i aria-hidden="true">→</i><span>{plural(rawLines, 'línea en bruto', 'líneas en bruto')}</span>
        <i aria-hidden="true">→</i><span>{plural(infos.length, 'línea', 'líneas')}</span>
        <i aria-hidden="true">→</i><span><b>{plural(proposed.branches.length, 'rama', 'ramas')}</b></span>
        <i aria-hidden="true">→</i><span>{plural(chosen.length, 'elegida', 'elegidas')}</span>
      </p>
      {!hasToken && <p class="notice bad">{tr('Para consultar Maestros y Lichess hay que entrar con tu cuenta de Lichess. Sin consultar, la propuesta sigue solo las jugadas principales del archivo.')}</p>}
      {asking ? (
        <div class="gaps-progress" role="status">
          <div class="spinner" />
          <span>{asking.waiting ? tr('Lichess pide esperar un momento; sigue en un minuto…') : asking.queued ? tr('En cola: otra consulta está usando Lichess; sigue en unos segundos…') : tr('Consultando Maestros y Lichess… {0} posiciones', asking.asked)}</span>
          <button type="button" class="btn ghost small" onClick={onStop}>{tr('Detener')}</button>
        </div>
      ) : (
        <div class="row-actions crystal-ask">
          <button type="button" class={`btn ${known ? 'ghost' : 'primary'} small`} disabled={!hasToken || (!pending && known > 0)} onClick={onAsk}>
            <Icon name="search" size={16} />{known ? (pending ? tr('Seguir consultando') : tr('Consultado')) : tr('Consultar Maestros y Lichess')}
          </button>
          <span class="hint-text">{known ? `${plural(known, 'posición consultada', 'posiciones consultadas')}${pending ? tr(' · quedan por consultar') : ''}` : tr('Sin consultar, la propuesta sigue las jugadas principales del archivo.')}</span>
        </div>
      )}
      {error && <p class="notice bad">{error}</p>}
      <div class="crystal-target">
        <span class="field-label">{tr('Objetivo')}</span>
        <div class="crystal-stepper">
          <button type="button" class="btn ghost small" aria-label={tr('Menos líneas')} disabled={dec.target <= 5} onClick={() => onTarget(dec.target - 5)}>−</button>
          <b aria-live="polite">{dec.target}</b>
          <button type="button" class="btn ghost small" aria-label={tr('Más líneas')} disabled={dec.target >= Math.min(limit, 60)} onClick={() => onTarget(dec.target + 5)}>+</button>
        </div>
        <span class="hint-text">{plural(chosen.length, 'elegida', 'elegidas')}{skipped ? tr(' · se guardan {0}', saving) : ''}{tr(' · el repertorio tiene {0} de {1}', existing, limit)}{saving > room ? tr('; caben {0}', room) : ''}</span>
      </div>
      {saving > room && <p class="notice bad">{tr('No caben: deja como mucho {0} (o borra líneas del repertorio).', room)}</p>}
      {!chapterRoom && <p class="notice bad">{tr('El repertorio ya tiene {0} capítulos: borra o une alguno para guardar las líneas.', OWN.chapters)}</p>}
      {skipped > 0 && <p class="notice gold">{skipped === 1 ? tr('Una línea elegida ya está en el repertorio o lo contradice: no se guarda (manda lo que ya tienes).') : tr('{0} líneas elegidas ya están en el repertorio o lo contradicen: no se guardan (manda lo que ya tienes).', skipped)}</p>}
      {dropped > 0 && <p class="help">{plural(dropped, 'variante descartada', 'variantes descartadas')}. <button type="button" class="btn ghost small" onClick={onRestore}>{tr('Recuperarlas')}</button></p>}
      {chapters.length > 0 && (
        <div class="crystal-chapters">
          <span class="field-label">{tr('Capítulos')}</span>
          <ul>{chapters.map((c) => <li><b>{c.name}</b> <span class="hint-text">{plural(c.lines.length, 'línea', 'líneas')}</span></li>)}</ul>
        </div>
      )}
      {proposed.branches.map((b) => <BranchCard b={b} on={on} known={known > 0} {...h} />)}
      {aside.length > 0 && <AsideList lines={aside} on={on} known={known > 0} {...h} />}
    </>
  );
}

/** One branch: the line proposed, and the similar variants folded (the player can swap or add). */
function BranchCard({ b, on, known, ...h }: { b: Branch; on: Set<string>; known: boolean } & Handlers) {
  const [shown, setShown] = useState(10);
  const rep = b.lines[0], alts = b.lines.slice(1);
  // where its rival's last reply of the path is played (the line is shown from there)
  const from = Math.max(0, b.path.length ? rep.line.moves.indexOf(b.path[b.path.length - 1]) : 0);
  const exact = b.path.every((m) => rep.known.has(m.mid) || !rep.shares.has(m.mid));
  const used = b.lines.filter((x) => on.has(x.key)).length;
  return (
    <section class={`crystal-branch ${used ? 'on' : ''}`}>
      <h3 class="section-title">
        {b.path.length ? tx('Si juega {0}', <span class="mv">{branchName(b)}</span>) : tr('Línea principal')}
        <span class="hint-text">{plural(b.lines.length, 'línea', 'líneas')}{known && exact ? tr(' · {0} de las partidas', share(b.mass)) : ''}</span>
      </h3>
      <ol class="crystal-list"><LineRow x={rep} on={on.has(rep.key)} known={known} from={from} plain={alts.length > 0} {...h} /></ol>
      {alts.length > 0 && (
        <details class="crystal-more">
          <summary>{plural(alts.length, 'variante parecida', 'variantes parecidas')}</summary>
          <ol class="crystal-list">{alts.slice(0, shown).map((x) => <LineRow x={x} on={on.has(x.key)} known={known} from={from} {...h} />)}</ol>
          {alts.length > shown && <button type="button" class="btn ghost small" onClick={() => setShown(shown + 20)}>{tr('Mostrar {0} más', Math.min(20, alts.length - shown))}</button>}
        </details>
      )}
    </section>
  );
}

/** The lines of the rival's replies that do not count: set aside, not proposed. */
function AsideList({ lines, on, known, ...h }: { lines: LineInfo[]; on: Set<string>; known: boolean } & Handlers) {
  const [shown, setShown] = useState(10);
  return (
    <details class="crystal-more crystal-aside">
      <summary>{tr('Respuestas poco probables o dudosas del rival')} <span class="hint-text">{lines.length}</span></summary>
      <ol class="crystal-list">{lines.slice(0, shown).map((x) => <LineRow x={x} on={on.has(x.key)} known={known} from={Math.max(0, x.line.moves.findIndex((m) => x.off.has(m.mid)))} {...h} />)}</ol>
      {lines.length > shown && <button type="button" class="btn ghost small" onClick={() => setShown(shown + 20)}>{tr('Mostrar {0} más', Math.min(20, lines.length - shown))}</button>}
    </details>
  );
}

function LineRow({ x, on, known, from, plain, onPick, onDiscard, forks }: {
  x: LineInfo; on: boolean; known: boolean; from: number; plain?: boolean;
} & Handlers) {
  const moves = x.line.moves;
  const reasons = x.reasons.filter((r) => r.at >= from).slice(0, 3);
  // where it parts from the other lines: taking it out from there takes out this line only
  let cut = moves[moves.length - 1];
  for (let i = moves.length - 1; i >= 0; i--) if ((forks.get(moves[i].from) ?? 0) > 1) { cut = moves[i]; break; }
  return (
    <li class={`crystal-line ${on ? 'on' : ''}`}>
      <input type="checkbox" checked={on} aria-label={on ? tr('Quitar {0}', pathText(labels(moves), 4)) : tr('Elegir {0}', pathText(labels(moves), 4))} onChange={() => onPick(x.key, !on)} />
      <span class="crystal-line-main">
        <span class="crystal-path">{rowPath(moves, from)}</span>
        <span class="hint-text">{plural(Math.ceil(moves.length / 2), 'jugada', 'jugadas')}{known ? tr(' · {0} de las partidas', share(x.chance)) : ''}</span>
        {(reasons.length > 0 || plain) && (
          <span class="crystal-reasons">
            {reasons.map((r) => <em class={`crystal-reason r-${r.kind}`}>{r.text}</em>)}
            {!reasons.length && plain && <em class="crystal-reason">{tr('La más probable de su rama')}</em>}
          </span>
        )}
      </span>
      <button type="button" class="btn ghost small" title={tr('Quitar esta variante del árbol, desde donde se separa de las demás')} onClick={() => onDiscard(cut.mid)}><Icon name="trash" size={15} /><span class="lbl-long">{tr('Descartar')}</span></button>
    </li>
  );
}
