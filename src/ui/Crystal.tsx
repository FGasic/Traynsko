/**
 * «Cristalizar PGN»: a working PGN (a study, ChessBase or Lichess) turned into a few representative lines of the
 * repertoire, in one guided sheet — the games that go in and the player's colour; one move of the player's where the
 * file has several; and the selection: masters and Lichess are asked, a trunk covers the rival's replies that count
 * and the file's analyses worth having are proposed with their reasons (`shared/crystal.ts`); the player keeps or
 * drops each one, and the lines are saved as chapters. The file is never changed; the decisions are kept on this
 * device until the lines are saved (`prefs.crystal`).
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Icon, Segmented } from './parts';
import { MiniBoard } from './NeteroScreen';
import { entriesOf, draftsOf, useEscape, type ChapterDraft, type SaveAll, type Toast } from './OwnEditor';
import { plural } from './format';
import { readStudyAsync, studyLines, nodeLabel, type Study } from '../../shared/pgnTree';
import {
  CRYSTAL, KINDS, analyseLines, chaptersOf, chosenOf, cleanDecisions, fileNamer, guessColor, initDecisions, kindOf, ownChoices, ownReasons,
  propose, refreshChoices, setDrop, toAsk, toLines, trunkMoves, type Decisions, type LineInfo, type Move,
} from '../../shared/crystal';
import { OWN, planImport } from '../../shared/repertoire';
import type { OwnEdit, Repertoire } from '../../shared/types';
import type { CovAnswer } from '../../shared/coverage';
import { fetchPositions, pathText } from '../lib/coverage';
import { prefs } from '../lib/prefs';

type Step = 'material' | 'own' | 'select';
const STEPS: { id: Step; label: string }[] = [
  { id: 'material', label: 'Material' },
  { id: 'own', label: 'Tus jugadas' },
  { id: 'select', label: 'Selección' },
];
const PAGE = 40;

/** The text's fingerprint: the decisions saved on the device belong to one file. */
function textHash(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36) + s.length.toString(36);
}

const labels = (path: Move[]) => path.map(nodeLabel);
/** a share of the games: «6%», «0,4%», «<0,1%» */
const share = (x: number) => (x >= 0.095 ? `${Math.round(x * 100)}%` : x >= 0.001 ? `${(x * 100).toFixed(1).replace('.', ',')}%` : '<0,1%');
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
      if (!studyLines(s)) { setReadErr(s.errors[0] ? `No se encontró ninguna línea válida. ${s.errors[0].reason}.` : 'El texto no contiene partidas PGN.'); return; }
      setStudy(s);
      const saved = prefs.crystal();
      const back = saved && saved.hash === hash ? cleanDecisions(saved.dec) : null;
      if (back) { decRef.current = back; setDecState(back); setResumed(true); }
      else setDec(initDecisions(s));
    }).catch((e) => { if (e?.name !== 'AbortError') { setReading(null); setReadErr('No se pudo leer el archivo.'); } });
    return () => ctl.abort();
  }, [text]);

  const choices = useMemo(() => (study && dec ? ownChoices(study, dec) : []), [study, dec?.color, dec?.skip.join()]);
  // every line as decided, with its reasons; the proposal for the target; what the player changed in it
  const infos = useMemo(() => (study && dec ? analyseLines(study, dec, answers.current) : []), [study, dec?.color, dec?.skip.join(), dec?.own, dec?.drop, answersVer]);
  const proposed = useMemo(() => propose(infos, dec?.target ?? CRYSTAL.target), [infos, dec?.target]);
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
      if (e?.name !== 'AbortError') setAskErr(e?.message || 'No se pudo consultar Lichess.');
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
  const chapters = useMemo(() => (study ? chaptersOf(keep.map((x) => x.line), Math.max(1, chapterRoom), base, fileNamer(study)) : []), [keep, chapterRoom, study]);
  const [busy, setBusy] = useState(false);

  async function save() {
    if (!study || busy || !keep.length || !chapterRoom || keep.length > room) return;
    const made = toLines(chaptersOf(keep.map((x) => x.line), chapterRoom, base, fileNamer(study)), lineId);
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
      toast(`${plural(n, 'línea guardada', 'líneas guardadas')} en ${plural(made.length, 'capítulo', 'capítulos')}.`, 'good');
      onClose();
    }
  }

  /* ---------- the sheet ---------- */
  const rawLines = useMemo(() => (study ? studyLines(study) : 0), [study]);
  const notes = useMemo(() => (study ? countNotes(study) : 0), [study]);
  const stepIndex = STEPS.findIndex((s) => s.id === step);

  return (
    <div class="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div class="sheet gate xwide import-sheet crystal" role="dialog" aria-label="Cristalizar PGN">
        <div class="gate-head add-head">
          <Icon name="book" size={28} />
          <div class="crystal-title"><span class="eyebrow">Cristalizar PGN</span><h2>{fileName || 'PGN de trabajo'}</h2></div>
          <span class="crystal-count" title={step === 'select' ? 'Líneas elegidas' : 'Líneas del archivo con lo decidido'}>
            <b>{step === 'select' ? chosen.length : infos.length}</b> {step === 'select' ? (chosen.length === 1 ? 'elegida' : 'elegidas') : (infos.length === 1 ? 'línea' : 'líneas')}
          </span>
        </div>
        {study && dec && (
          <nav class="crystal-steps" aria-label="Pasos">
            {STEPS.map((s, i) => (
              <button type="button" class={`crystal-step ${s.id === step ? 'on' : ''} ${i < stepIndex ? 'done' : ''}`} aria-current={s.id === step ? 'step' : undefined} onClick={() => setStep(s.id)}>
                <span class="crystal-step-no">{i + 1}</span><span class="lbl-long">{s.label}</span>
              </button>
            ))}
          </nav>
        )}
        <div class="gate-body crystal-body">
          {reading && (
            <div class="gaps-progress" role="status">
              <div class="spinner" />
              <span>Leyendo el PGN… {reading.total ? `${reading.done} de ${reading.total} partidas` : ''}</span>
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
              asking={asking} known={answers.current.size} pending={pending} error={askErr} hasToken={!!explorer.token}
              onAsk={ask} onStop={() => ctlRef.current?.abort()}
              onTarget={(t) => setDec({ ...dec, target: t })}
              onPick={(key, on) => setDec({ ...dec, pick: { ...dec.pick, [key]: on } })}
              onDiscard={(mid) => setDec(setDrop(dec, mid, true))}
              onRestore={() => setDec({ ...dec, drop: {} })} />
          )}
        </div>
        <div class="sheet-foot">
          <button type="button" class="btn ghost" onClick={stepIndex > 0 ? () => setStep(STEPS[stepIndex - 1].id) : onClose}>{stepIndex > 0 ? 'Atrás' : 'Cancelar'}</button>
          {step !== 'select'
            ? <button type="button" class="btn primary" disabled={!study || !dec} onClick={() => setStep(STEPS[stepIndex + 1].id)}>Siguiente: {STEPS[stepIndex + 1].label.toLowerCase()}</button>
            : <button type="button" class="btn primary" disabled={busy || !keep.length || !chapterRoom || keep.length > room || !!asking} onClick={save}>
              {busy ? 'Guardando…' : `Guardar ${plural(keep.length, 'línea', 'líneas')} en ${plural(chapters.length, 'capítulo', 'capítulos')}`}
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
      {resumed && <p class="notice gold">Sigues donde lo dejaste con este archivo. <button type="button" class="btn ghost small" onClick={onRestart}>Empezar de cero</button></p>}
      <p class="crystal-lede">
        <b>{plural(study.games.length, 'partida', 'partidas')}</b> · {plural(rawLines, 'línea en bruto', 'líneas en bruto')}{notes ? ` · ${plural(notes, 'comentario', 'comentarios')}` : ''}.
        {' '}El archivo no se cambia: de todo lo que tiene se proponen unas pocas líneas representativas, y tú decides.
      </p>
      {study.errors.length > 0 && <ul class="notes">{study.errors.slice(0, 3).map((e) => <li class="bad">«{e.name}»: {e.reason}. Se lee hasta ahí.</li>)}</ul>}
      <span class="field-label">Juegas con</span>
      <Segmented id="cry-color" value={dec.color} options={[{ value: 'w', label: 'Blancas' }, { value: 'b', label: 'Negras' }]} onChange={(v) => onColor(v as Decisions['color'])} />
      <span class="field-label">Partidas del archivo <span class="hint-text">· {plural(study.games.length - skip.size, 'entra', 'entran')}</span></span>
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
              {g.model && <em class="tag">partida modelo</em>}
              <span class="hint-text">{plural(g.lines, 'línea', 'líneas')}</span>
            </label>
          </li>
        ))}
      </ul>
      <p class="help">Con lo decidido el archivo da <b>{plural(lines, 'línea', 'líneas')}</b>: una jugada tuya por posición, cada línea hasta donde llega el análisis y terminada en tu jugada.</p>
    </>
  );
}

/* ---------------- 2. the player's moves ---------------- */

function OwnStep({ choices, dec, onPick }: { choices: ReturnType<typeof ownChoices>; dec: Decisions; onPick(key: string, uci: string): void }) {
  const [shown, setShown] = useState(PAGE);
  if (!choices.length) return <p class="crystal-lede">El archivo tiene una sola jugada tuya en cada posición: no hay nada que elegir.</p>;
  const changed = choices.filter((c) => dec.own[c.key] && dec.own[c.key] !== c.pick).length;
  return (
    <>
      <p class="crystal-lede">
        En <b>{plural(choices.length, 'posición', 'posiciones')}</b> el archivo tiene más de una jugada tuya. Queda la principal del archivo (nunca una que marque con ? o ?!); cambia la que quieras.
        {changed > 0 && <> Cambiaste {changed}.</>}
      </p>
      <ol class="crystal-list">
        {choices.slice(0, shown).map((c) => {
          const pick = dec.own[c.key] ?? c.pick;
          const move = c.options.find((o) => o.uci === pick);
          return (
            <li class="crystal-choice">
              <MiniBoard fen={c.fen} color={dec.color} good={pick} />
              <div class="crystal-choice-main">
                <span class="crystal-path">{c.path.length ? pathText(labels(c.path), 10) : 'Posición inicial'}</span>
                <div class="crystal-options" role="radiogroup" aria-label={`Tu jugada tras ${c.path.length ? pathText(labels(c.path), 3) : 'el inicio'}`}>
                  {c.options.map((o) => (
                    <button type="button" role="radio" aria-checked={o.uci === pick} class={`chip ${o.uci === pick ? 'active' : ''}`} onClick={() => onPick(c.key, o.uci)}>
                      {o.label}{o.praised ? ' !' : ''}{o.faulted ? ' ?' : ''}
                      {o.uci === c.pick && <small> · principal</small>}
                      {o.note && <small> · comentada</small>}
                    </button>
                  ))}
                </div>
                {move?.faulted && <span class="crystal-warn">El archivo la marca como dudosa.</span>}
              </div>
            </li>
          );
        })}
      </ol>
      {choices.length > shown && <button type="button" class="btn ghost small" onClick={() => setShown(shown + PAGE)}>Mostrar {Math.min(PAGE, choices.length - shown)} más</button>}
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

function SelectStep({ infos, proposed, chosen, saving, dec, chapters, chapterRoom, room, existing, limit, asking, known, pending, error, hasToken, onAsk, onStop, onTarget, onPick, onDiscard, onRestore }: {
  infos: LineInfo[]; proposed: ReturnType<typeof propose>; chosen: LineInfo[]; saving: number; dec: Decisions;
  chapters: { name: string; lines: unknown[] }[]; chapterRoom: number; room: number; existing: number; limit: number;
  asking: { asked: number; waiting: boolean; queued: boolean } | null; known: number; pending: boolean; error: string | null; hasToken: boolean;
  onAsk(): void; onStop(): void; onTarget(t: number): void; onRestore(): void;
} & Omit<Handlers, 'forks'>) {
  const trunk = useMemo(() => new Set(proposed.trunk), [proposed]);
  const inTrunk = useMemo(() => trunkMoves(infos, proposed.trunk), [infos, proposed]);
  const on = new Set(chosen.map((x) => x.key));
  const groups = KINDS.map((k) => ({ ...k, lines: chosen.filter((x) => kindOf(x, trunk, inTrunk) === k.id) })).filter((g) => g.lines.length);
  // more candidates: the rest of the trunk, the lines with reasons of their own by kind, and the others
  const more = KINDS.map((k) => ({
    ...k,
    lines: infos.filter((x) => !on.has(x.key) && kindOf(x, trunk, inTrunk) === k.id),
  })).filter((g) => g.lines.length);
  const skipped = chosen.length - saving;
  const forks = useMemo(() => forksOf(infos), [infos]);
  const h = { onPick, onDiscard, forks };
  const dropped = Object.keys(dec.drop).length;
  return (
    <>
      <p class="crystal-lede">
        Se proponen <b>{plural(dec.target, 'línea', 'líneas')}</b> representativas. El <b>tronco</b> cubre las respuestas del rival que más se juegan (Maestros y Lichess); el resto son análisis del archivo con algo que vale la pena, cada uno con su motivo. Marca o desmarca: nada se guarda sin tu visto bueno.
      </p>
      {!hasToken && <p class="notice bad">Para consultar Maestros y Lichess hay que entrar con tu cuenta de Lichess. Sin consultar, la propuesta sigue solo las jugadas principales del archivo.</p>}
      {asking ? (
        <div class="gaps-progress" role="status">
          <div class="spinner" />
          <span>{asking.waiting ? 'Lichess pide esperar un momento; sigue en un minuto…' : asking.queued ? 'En cola: otra consulta está usando Lichess; sigue en unos segundos…' : `Consultando Maestros y Lichess… ${asking.asked} posiciones`}</span>
          <button type="button" class="btn ghost small" onClick={onStop}>Detener</button>
        </div>
      ) : (
        <div class="row-actions crystal-ask">
          <button type="button" class={`btn ${known ? 'ghost' : 'primary'} small`} disabled={!hasToken || (!pending && known > 0)} onClick={onAsk}>
            <Icon name="search" size={16} />{known ? (pending ? 'Seguir consultando' : 'Consultado') : 'Consultar Maestros y Lichess'}
          </button>
          <span class="hint-text">{known ? `${plural(known, 'posición consultada', 'posiciones consultadas')}${pending ? ' · quedan por consultar' : ''}` : 'Sin consultar, la propuesta sigue las jugadas principales del archivo.'}</span>
        </div>
      )}
      {error && <p class="notice bad">{error}</p>}
      <div class="crystal-target">
        <span class="field-label">Objetivo</span>
        <div class="crystal-stepper">
          <button type="button" class="btn ghost small" aria-label="Menos líneas" disabled={dec.target <= 5} onClick={() => onTarget(dec.target - 5)}>−</button>
          <b aria-live="polite">{dec.target}</b>
          <button type="button" class="btn ghost small" aria-label="Más líneas" disabled={dec.target >= Math.min(limit, 60)} onClick={() => onTarget(dec.target + 5)}>+</button>
        </div>
        <span class="hint-text">{plural(chosen.length, 'elegida', 'elegidas')}{skipped ? ` · se guardan ${saving}` : ''} · el repertorio tiene {existing} de {limit}{saving > room ? `; caben ${room}` : ''}</span>
      </div>
      {saving > room && <p class="notice bad">No caben: deja como mucho {room} (o borra líneas del repertorio).</p>}
      {!chapterRoom && <p class="notice bad">El repertorio ya tiene {OWN.chapters} capítulos: borra o une alguno para guardar las líneas.</p>}
      {skipped > 0 && <p class="notice gold">{skipped === 1 ? 'Una línea elegida ya está en el repertorio o lo contradice: no se guarda' : `${skipped} líneas elegidas ya están en el repertorio o lo contradicen: no se guardan`} (manda lo que ya tienes).</p>}
      {dropped > 0 && <p class="help">{plural(dropped, 'variante descartada', 'variantes descartadas')}. <button type="button" class="btn ghost small" onClick={onRestore}>Recuperarlas</button></p>}
      {chapters.length > 0 && (
        <div class="crystal-chapters">
          <span class="field-label">Capítulos</span>
          <ul>{chapters.map((c) => <li><b>{c.name}</b> <span class="hint-text">{plural(c.lines.length, 'línea', 'líneas')}</span></li>)}</ul>
        </div>
      )}
      {groups.map((g) => (
        <section class="crystal-section" data-kind={g.id}>
          <h3 class="section-title">{g.label} <span class="hint-text">{g.lines.length}</span></h3>
          <ol class="crystal-list">{g.lines.map((x) => <LineRow x={x} on trunk={trunk.has(x.key)} inTrunk={inTrunk} known={known > 0} {...h} />)}</ol>
        </section>
      ))}
      {more.length > 0 && (
        <details class="crystal-more">
          <summary>Más candidatas <span class="hint-text">{more.reduce((a, g) => a + g.lines.length, 0)}</span></summary>
          {more.map((g) => <MoreGroup g={g} trunk={trunk} inTrunk={inTrunk} known={known > 0} {...h} />)}
        </details>
      )}
    </>
  );
}

function MoreGroup({ g, trunk, inTrunk, known, ...h }: {
  g: { label: string; id: string; lines: LineInfo[] }; trunk: Set<string>; inTrunk: Set<string>; known: boolean;
} & Handlers) {
  const [shown, setShown] = useState(10);
  const sorted = [...g.lines].sort((a, b) => (ownReasons(b, inTrunk)[0]?.score ?? 0) - (ownReasons(a, inTrunk)[0]?.score ?? 0) || b.chance - a.chance);
  return (
    <section class="crystal-section" data-kind={g.id}>
      <h3 class="section-title">{g.id === 'trunk' ? 'Más del tronco' : g.label} <span class="hint-text">{g.lines.length}</span></h3>
      <ol class="crystal-list">{sorted.slice(0, shown).map((x) => <LineRow x={x} on={false} trunk={trunk.has(x.key)} inTrunk={inTrunk} known={known} {...h} />)}</ol>
      {sorted.length > shown && <button type="button" class="btn ghost small" onClick={() => setShown(shown + 20)}>Mostrar {Math.min(20, sorted.length - shown)} más</button>}
    </section>
  );
}

function LineRow({ x, on, trunk, inTrunk, known, onPick, onDiscard, forks }: {
  x: LineInfo; on: boolean; trunk: boolean; inTrunk: Set<string>; known: boolean;
} & Handlers) {
  const moves = x.line.moves;
  const reasons = (trunk ? x.reasons : ownReasons(x, inTrunk)).slice(0, 3);
  // where it parts from the other lines: taking it out from there takes out this line only
  let cut = moves[moves.length - 1];
  for (let i = moves.length - 1; i >= 0; i--) if ((forks.get(moves[i].from) ?? 0) > 1) { cut = moves[i]; break; }
  return (
    <li class={`crystal-line ${on ? 'on' : ''}`}>
      <input type="checkbox" checked={on} aria-label={`${on ? 'Quitar' : 'Elegir'} ${pathText(labels(moves), 4)}`} onChange={() => onPick(x.key, !on)} />
      <span class="crystal-line-main">
        <span class="crystal-path">{pathText(labels(moves), 9)}</span>
        <span class="hint-text">{plural(Math.ceil(moves.length / 2), 'jugada', 'jugadas')}{known ? ` · ${share(x.chance)} de las partidas` : ''}</span>
        {reasons.length > 0 && <span class="crystal-reasons">{reasons.map((r) => <em class={`crystal-reason r-${r.kind}`}>{r.text}</em>)}</span>}
      </span>
      <button type="button" class="btn ghost small" title="Quitar esta variante del árbol, desde donde se separa de las demás" onClick={() => onDiscard(cut.mid)}><Icon name="trash" size={15} /><span class="lbl-long">Descartar</span></button>
    </li>
  );
}
