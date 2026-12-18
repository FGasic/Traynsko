/**
 * «Cristalizar PGN»: a working PGN (a study, ChessBase or Lichess) turned into the repertoire's lines in one guided
 * sheet — the games that go in and the player's colour; one move of the player's where the file has several; what
 * Lichess says (replies nobody plays, where the theory ends); and the lines that are saved, as chapters. The file is
 * never changed; the decisions are kept on this device until the lines are saved (`prefs.crystal`).
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Icon, Segmented } from './parts';
import { MiniBoard } from './NeteroScreen';
import { entriesOf, draftsOf, useEscape, type ChapterDraft, type SaveAll, type Toast } from './OwnEditor';
import { plural } from './format';
import { readStudyAsync, studyLines, nodeLabel, type Study } from '../../shared/pgnTree';
import {
  CRYSTAL, acceptDefaults, chaptersOf, crystalLines, fileNamer, guessColor, initDecisions, lineChance, lineMarks, marksOf,
  ownChoices, proposals, refreshChoices, setDrop, setProposal, toAsk, toLines, type CLine, type Color, type Decisions, type Move, type Proposal,
} from '../../shared/crystal';
import { OWN, planImport } from '../../shared/repertoire';
import type { OwnEdit, Repertoire } from '../../shared/types';
import type { CovAnswer } from '../../shared/coverage';
import { fetchPositions, pathText } from '../lib/coverage';
import { prefs } from '../lib/prefs';

type Step = 'material' | 'own' | 'freq' | 'seal';
const STEPS: { id: Step; label: string }[] = [
  { id: 'material', label: 'Material' },
  { id: 'own', label: 'Tus jugadas' },
  { id: 'freq', label: 'Frecuencia y teoría' },
  { id: 'seal', label: 'Sellar' },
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
const lineText = (l: CLine, max = 9) => pathText(labels(l.moves), max);
const lineId = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-5);

/** The move where a line branches off the others (its last such move): taking it out takes out that line only. */
function branchOf(l: CLine, below: Map<string, number>): Move {
  for (let i = l.moves.length - 1; i >= 0; i--) if ((below.get(l.moves[i].from) ?? 0) > 1) return l.moves[i];
  return l.moves[0];
}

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
      if (saved && saved.hash === hash) { decRef.current = saved.dec; setDecState(saved.dec); setResumed(true); }
      else setDec(initDecisions(s));
    }).catch((e) => { if (e?.name !== 'AbortError') { setReading(null); setReadErr('No se pudo leer el archivo.'); } });
    return () => ctl.abort();
  }, [text]);

  const marks = useMemo(() => (study ? marksOf(study) : new Map()), [study]);
  const choices = useMemo(() => (study && dec ? ownChoices(study, dec) : []), [study, dec?.color, dec?.skip.join()]);
  const lines = useMemo(() => (study && dec ? crystalLines(study, dec) : []), [study, dec]);
  const props = useMemo(() => (study && dec ? proposals(study, dec, answers.current, marks) : []), [study, dec, answersVer]);

  /* ---------- asking Lichess ---------- */
  const [asking, setAsking] = useState<{ asked: number; waiting: boolean; queued: boolean } | null>(null);
  const [askErr, setAskErr] = useState<string | null>(null);
  const [askedTotal, setAskedTotal] = useState(0);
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
        setAskedTotal((n) => n + q.length);
        // what is new is accepted by default, unless the file marks it or the player turned it down before
        setDec(acceptDefaults(decRef.current!, proposals(study, decRef.current!, answers.current, marks)));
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
  const stopAsking = () => ctlRef.current?.abort();

  /* ---------- sealing ---------- */
  const existing = reps.reduce((n, r) => n + r.lines.length, 0);
  const room = Math.max(0, own.limit - existing);
  const chapterRoom = Math.max(0, OWN.chapters - reps.length);
  const color: Color = dec?.color ?? 'w';
  const ranked = useMemo(() => {
    const chance = new Map(lines.map((l) => [l, lineChance(l, answers.current, color)]));
    const mark = lineMarks(lines);
    return [...lines].sort((a, b) => Number(!!mark.get(b)) - Number(!!mark.get(a)) || chance.get(b)! - chance.get(a)! || a.moves.length - b.moves.length)
      .map((l) => ({ l, chance: chance.get(l)!, mark: mark.get(l) ?? null, key: l.moves[l.moves.length - 1].mid }));
  }, [lines, answersVer, color]);
  /** the lines the player chose to leave out of the save (by their last move); by default, those past the room */
  const [out, setOut] = useState<Set<string> | null>(null);
  const chosen = useMemo(() => {
    if (out) return ranked.filter((x) => !out.has(x.key));
    return ranked.slice(0, room);
  }, [ranked, out, room]);
  const chapters = useMemo(() => (study ? chaptersOf(chosen.map((x) => x.l), Math.max(1, chapterRoom), fileName.replace(/\.pgn$/i, '') || 'Principal', fileNamer(study)) : []), [chosen, chapterRoom, study]);
  // against what the repertoire already has: what is there already goes, what contradicts it waits
  const vsSaved = useMemo(() => {
    if (!existing || !chosen.length) return null;
    const asLines = toLines([{ name: 'x', lines: chosen.map((x) => x.l) }], () => 'x')[0].lines;
    const plan = planImport(entriesOf(reps), asLines, color, own.limit);
    return plan.items.map((it) => it.state);
  }, [chosen, reps, color]);
  const [busy, setBusy] = useState(false);

  async function save() {
    if (!study || busy || !chosen.length || !chapterRoom) return;
    const keep = chosen.filter((_, i) => !vsSaved || vsSaved[i] === 'new' || vsSaved[i] === 'extends');
    const chs = chaptersOf(keep.map((x) => x.l), chapterRoom, fileName.replace(/\.pgn$/i, '') || 'Principal', fileNamer(study));
    const made = toLines(chs, lineId);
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
  // what is inside a guarded proposal still waiting only matters once that one is turned down
  const pruneProps = props.filter((p) => p.kind === 'prune' && !p.inside);
  const cutProps = props.filter((p) => p.kind === 'cut' && !p.inside);
  const undecided = props.filter((p) => !p.inside && p.guard && !isOn(dec, p) && !dec?.kept[p.move.mid]).length;
  const stepIndex = STEPS.findIndex((s) => s.id === step);

  return (
    <div class="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div class="sheet gate xwide import-sheet crystal" role="dialog" aria-label="Cristalizar PGN">
        <div class="gate-head add-head">
          <Icon name="book" size={28} />
          <div class="crystal-title"><span class="eyebrow">Cristalizar PGN</span><h2>{fileName || 'PGN de trabajo'}</h2></div>
          <span class="crystal-count" title="Líneas que quedan con lo decidido"><b>{lines.length}</b> {lines.length === 1 ? 'línea' : 'líneas'}</span>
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
            <Material study={study} dec={dec} rawLines={rawLines} notes={notes} lines={lines.length} resumed={resumed}
              onColor={(c) => setDec(refreshChoices(study, { ...initDecisions(study, c), skip: dec.skip }))}
              onSkip={(skip) => setDec(refreshChoices(study, { ...dec, skip }))}
              onRestart={() => { setDec(initDecisions(study, guessColor(study))); setResumed(false); setOut(null); }} />
          )}
          {study && dec && step === 'own' && (
            <OwnStep choices={choices} dec={dec} onPick={(key, uci) => setDec({ ...dec, own: { ...dec.own, [key]: uci } })} />
          )}
          {study && dec && step === 'freq' && (
            <FreqStep dec={dec} prune={pruneProps} cut={cutProps} undecided={undecided} asking={asking} askedTotal={askedTotal} pending={pending} error={askErr}
              hasToken={!!explorer.token} onAsk={ask} onStop={stopAsking}
              onSet={(p, on) => setDec(setProposal(dec, p, on))}
              onSetAll={(ps, on) => setDec(ps.reduce((d, p) => setProposal(d, p, on), dec))} />
          )}
          {study && dec && step === 'seal' && (
            <SealStep ranked={ranked} chosen={chosen} room={room} existing={existing} limit={own.limit} chapters={chapters} chapterRoom={chapterRoom}
              asked={answers.current.size > 0} vsSaved={vsSaved}
              onToggle={(key, on) => {
                const cur = out ?? new Set(ranked.slice(room).map((x) => x.key));
                const next = new Set(cur);
                if (on) next.delete(key); else next.add(key);
                setOut(next);
              }}
              onDiscard={(l) => {
                const below = new Map<string, number>();
                const per = new Map<string, Set<string>>();
                for (const x of lines) for (const m of x.moves) { if (!per.has(m.from)) per.set(m.from, new Set()); per.get(m.from)!.add(m.uci); }
                for (const [k, v] of per) below.set(k, v.size);
                setDec(setDrop(dec, branchOf(l, below).mid, true));
              }} />
          )}
        </div>
        <div class="sheet-foot">
          <button type="button" class="btn ghost" onClick={stepIndex > 0 ? () => setStep(STEPS[stepIndex - 1].id) : onClose}>{stepIndex > 0 ? 'Atrás' : 'Cancelar'}</button>
          {step !== 'seal'
            ? <button type="button" class="btn primary" disabled={!study || !dec} onClick={() => setStep(STEPS[stepIndex + 1].id)}>Siguiente: {STEPS[stepIndex + 1].label.toLowerCase()}</button>
            : <button type="button" class="btn primary" disabled={busy || !chosen.length || !chapterRoom || !!asking} onClick={save}>
              {busy ? 'Guardando…' : `Guardar ${plural(saveCount(chosen.length, vsSaved), 'línea', 'líneas')} en ${plural(chapters.length, 'capítulo', 'capítulos')}`}
            </button>}
        </div>
      </div>
    </div>
  );
}

const saveCount = (n: number, vs: string[] | null) => (vs ? vs.filter((s) => s === 'new' || s === 'extends').length : n);
const GUARD: Record<string, string> = { comentario: 'comentada', '!': 'con !', 'partida modelo': 'partida modelo' };
const isOn = (dec: Decisions | null, p: Proposal) => !!dec && (p.kind === 'prune' ? dec.drop[p.move.mid] === 'freq' : !!dec.cut[p.move.mid]);
function countNotes(study: Study): number {
  let n = 0;
  const walk = (kids: Study['roots'][number]['kids']) => { for (const k of kids) { if (k.note) n++; walk(k.kids); } };
  for (const r of study.roots) walk(r.kids);
  return n;
}

/* ---------------- 1. material ---------------- */

function Material({ study, dec, rawLines, notes, lines, resumed, onColor, onSkip, onRestart }: {
  study: Study; dec: Decisions; rawLines: number; notes: number; lines: number; resumed: boolean;
  onColor(c: Color): void; onSkip(skip: number[]): void; onRestart(): void;
}) {
  const skip = new Set(dec.skip);
  return (
    <>
      {resumed && <p class="notice gold">Sigues donde lo dejaste con este archivo. <button type="button" class="btn ghost small" onClick={onRestart}>Empezar de cero</button></p>}
      <p class="crystal-lede">
        <b>{plural(study.games.length, 'partida', 'partidas')}</b> · {plural(rawLines, 'línea en bruto', 'líneas en bruto')}{notes ? ` · ${plural(notes, 'comentario', 'comentarios')}` : ''}.
        {' '}El archivo no se cambia: aquí eliges qué entra y cómo queda.
      </p>
      {study.errors.length > 0 && <ul class="notes">{study.errors.slice(0, 3).map((e) => <li class="bad">«{e.name}»: {e.reason}. Se lee hasta ahí.</li>)}</ul>}
      <span class="field-label">Juegas con</span>
      <Segmented id="cry-color" value={dec.color} options={[{ value: 'w', label: 'Blancas' }, { value: 'b', label: 'Negras' }]} onChange={(v) => onColor(v as Color)} />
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
      <p class="help">Quedan <b>{plural(lines, 'línea', 'líneas')}</b> con lo decidido: una jugada tuya por posición y cada línea terminada en tu jugada.</p>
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

/* ---------------- 3. what Lichess says ---------------- */

function FreqStep({ dec, prune, cut, undecided, asking, askedTotal, pending, error, hasToken, onAsk, onStop, onSet, onSetAll }: {
  dec: Decisions; prune: Proposal[]; cut: Proposal[]; undecided: number;
  asking: { asked: number; waiting: boolean; queued: boolean } | null; askedTotal: number; pending: boolean; error: string | null; hasToken: boolean;
  onAsk(): void; onStop(): void; onSet(p: Proposal, on: boolean): void; onSetAll(ps: Proposal[], on: boolean): void;
}) {
  return (
    <>
      <p class="crystal-lede">
        Lichess dice qué respuestas del rival casi no se juegan (menos del 10 % de las partidas) y dónde se acaba la teoría (menos de 8 partidas en Maestros y en Online). Lo que el archivo marca con un comentario, un ! o una partida modelo no se quita sin tu permiso.
      </p>
      {!hasToken && <p class="notice bad">Para consultar Lichess hay que entrar con tu cuenta de Lichess.</p>}
      {asking ? (
        <div class="gaps-progress" role="status">
          <div class="spinner" />
          <span>{asking.waiting ? 'Lichess pide esperar un momento; sigue en un minuto…' : asking.queued ? 'En cola: otra consulta está usando Lichess; sigue en unos segundos…' : `Consultando Lichess… ${asking.asked} posiciones`}</span>
          <button type="button" class="btn ghost small" onClick={onStop}>Detener</button>
        </div>
      ) : (
        <div class="row-actions">
          <button type="button" class="btn primary small" disabled={!hasToken || (!pending && askedTotal > 0)} onClick={onAsk}>
            <Icon name="search" size={16} />{askedTotal ? (pending ? 'Seguir consultando' : 'Consultado') : 'Consultar Lichess'}
          </button>
          {askedTotal > 0 && <span class="hint-text">{plural(askedTotal, 'posición consultada', 'posiciones consultadas')}{pending ? ` · quedan por consultar (hasta ${CRYSTAL.askMax} por vez)` : ''}</span>}
        </div>
      )}
      {error && <p class="notice bad">{error}</p>}
      {!asking && !askedTotal && (Object.values(dec.drop).some((v) => v === 'freq') || Object.keys(dec.cut).length > 0) && (
        <p class="notice">Lo que decidiste la última vez sigue aplicado. Consulta de nuevo para verlo (va rápido: lo ya consultado queda guardado).</p>
      )}
      {undecided > 0 && <p class="notice gold">{plural(undecided, 'propuesta protegida espera', 'propuestas protegidas esperan')} tu decisión (abajo, marcadas).</p>}
      <ProposalList title="Respuestas del rival que casi no se juegan" items={prune} dec={dec} onSet={onSet} onSetAll={onSetAll} />
      <ProposalList title="Fin de la teoría" items={cut} dec={dec} onSet={onSet} onSetAll={onSetAll} />
    </>
  );
}

function ProposalList({ title, items, dec, onSet, onSetAll }: {
  title: string; items: Proposal[]; dec: Decisions; onSet(p: Proposal, on: boolean): void; onSetAll(ps: Proposal[], on: boolean): void;
}) {
  const [shown, setShown] = useState(PAGE);
  if (!items.length) return null;
  // the guarded ones not decided first, then by lines
  const sorted = [...items].sort((a, b) => Number(!!b.guard && !isOn(dec, b) && !dec.kept[b.move.mid]) - Number(!!a.guard && !isOn(dec, a) && !dec.kept[a.move.mid]) || b.lines - a.lines);
  const on = items.filter((p) => isOn(dec, p)).length;
  return (
    <section class="crystal-section">
      <div class="panel-head">
        <h3 class="section-title">{title}</h3>
        <span class="hint-text">{on} de {items.length} {items[0].kind === 'prune' ? 'quitadas' : 'cortadas'}</span>
        <span class="row-actions">
          <button type="button" class="btn ghost small" onClick={() => onSetAll(items.filter((p) => !isOn(dec, p)), true)} disabled={on === items.length}>Aceptar todas</button>
          <button type="button" class="btn ghost small" onClick={() => onSetAll(items.filter((p) => isOn(dec, p)), false)} disabled={!on}>Ninguna</button>
        </span>
      </div>
      <ul class="crystal-list">
        {sorted.slice(0, shown).map((p) => {
          const active = isOn(dec, p);
          const waiting = !!p.guard && !active && !dec.kept[p.move.mid];
          return (
            <li class={`crystal-prop ${active ? 'on' : ''} ${waiting ? 'wait' : ''}`}>
              <div class="crystal-prop-main">
                <span class="crystal-path">{pathText(labels(p.path), 9)}</span>
                <span class="hint-text">
                  {p.kind === 'prune'
                    ? `${share(p.share ?? 0)} de ${p.db === 'masters' ? 'Maestros' : 'Online'}${p.thin ? ' (pocas partidas)' : ''} · ${plural(p.lines, 'línea', 'líneas')}`
                    : `quedan ${p.left!.masters} en Maestros y ${p.left!.lichess} en Online · ${plural(p.lines, 'línea se acorta', 'líneas se acortan')}`}
                  {p.guard && <em class="tag" title="El archivo la marca: no se quita sin tu permiso">{GUARD[p.guard] ?? p.guard}</em>}
                </span>
              </div>
              <button type="button" class={`btn small ${active ? 'primary' : 'ghost'}`} aria-pressed={active} onClick={() => onSet(p, !active)}>
                {p.kind === 'prune' ? (active ? 'Quitada' : 'Quitar') : (active ? 'Cortada' : 'Cortar')}
              </button>
            </li>
          );
        })}
      </ul>
      {sorted.length > shown && <button type="button" class="btn ghost small" onClick={() => setShown(shown + PAGE)}>Mostrar {Math.min(PAGE, sorted.length - shown)} más</button>}
    </section>
  );
}

/* ---------------- 4. sealing ---------------- */

function SealStep({ ranked, chosen, room, existing, limit, chapters, chapterRoom, asked, vsSaved, onToggle, onDiscard }: {
  ranked: { l: CLine; chance: number; mark: string | null; key: string }[]; chosen: { key: string }[]; room: number; existing: number; limit: number;
  chapters: { name: string; lines: CLine[] }[]; chapterRoom: number; asked: boolean; vsSaved: string[] | null;
  onToggle(key: string, on: boolean): void; onDiscard(l: CLine): void;
}) {
  const [shown, setShown] = useState(PAGE);
  const on = new Set(chosen.map((x) => x.key));
  const over = ranked.length - room;
  const skipped = vsSaved ? vsSaved.filter((s) => s !== 'new' && s !== 'extends').length : 0;
  return (
    <>
      <p class="crystal-lede">
        {plural(ranked.length, 'línea cristalizada', 'líneas cristalizadas')}; el repertorio tiene {existing} de {limit}{room < ranked.length ? <> y caben <b>{room}</b></> : null}.
        {over > 0 && <> Entran {asked ? 'las más probables' : 'las primeras'}, con las que tienen un comentario o un ! delante; marca o desmarca para cambiarlo.</>}
      </p>
      {!chapterRoom && <p class="notice bad">El repertorio ya tiene {OWN.chapters} capítulos: borra o une alguno para guardar las líneas.</p>}
      {skipped > 0 && <p class="notice gold">{plural(skipped, 'línea ya está', 'líneas ya están')} en el repertorio o lo contradice{skipped === 1 ? '' : 'n'}: no se guarda{skipped === 1 ? '' : 'n'} (manda lo que ya tienes).</p>}
      {chapters.length > 0 && (
        <div class="crystal-chapters">
          <span class="field-label">Capítulos</span>
          <ul>{chapters.map((c) => <li><b>{c.name}</b> <span class="hint-text">{plural(c.lines.length, 'línea', 'líneas')}</span></li>)}</ul>
        </div>
      )}
      <ol class="crystal-list">
        {ranked.slice(0, shown).map((x) => (
          <li class={`crystal-line ${on.has(x.key) ? 'on' : ''}`}>
            <input type="checkbox" checked={on.has(x.key)} aria-label={`Guardar ${lineText(x.l, 4)}`} onChange={() => onToggle(x.key, !on.has(x.key))} />
            <span class="crystal-line-main">
              <span class="crystal-path">{lineText(x.l)}</span>
              <span class="hint-text">{plural(Math.ceil(x.l.moves.length / 2), 'jugada', 'jugadas')}{asked ? ` · ${share(x.chance)} de las partidas` : ''}{x.mark && <em class="tag">{GUARD[x.mark] ?? x.mark}</em>}</span>
            </span>
            <button type="button" class="btn ghost small" title="Quitar esta variante del árbol (con lo que sigue)" onClick={() => onDiscard(x.l)}><Icon name="trash" size={15} /><span class="lbl-long">Descartar</span></button>
          </li>
        ))}
      </ol>
      {ranked.length > shown && <button type="button" class="btn ghost small" onClick={() => setShown(shown + PAGE)}>Mostrar {Math.min(PAGE, ranked.length - shown)} más</button>}
    </>
  );
}
