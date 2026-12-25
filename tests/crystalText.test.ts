// «Texto Cristalizador» (shared/crystalText.ts): what the words of a tournament's text ask for, and the lines of the
// PGN they give: depth, what is out, transpositions, one reply of the player's in each position, and what is said when
// something cannot be done.
import { applyText, parseText, rowsOf, type TextLine } from '../shared/crystalText';
import { lineOf, readFolders } from '../shared/tourney';
import { keptNotes, problems } from '../shared/repertoire';

let ok = 0, failed = 0;
const check = (cond: unknown, what: string) => { if (cond) ok++; else { failed++; console.log('FAIL', what); } };
const game = (white: string, black: string, moves: string) => `[White "${white}"]\n[Black "${black}"]\n\n${moves} *\n\n`;

const PGN = game('Escandinava 3.Cf3', '?', `1. e4 d5 2. exd5 Nf6 3. Nf3 (3. d4 Bg4 (3... Nxd5 4. Nf3 (4. c4 Nf6 5. Nf3 c5 6. d5 e6 7. Nc3 exd5 8. cxd5 Bd6 9. Bb5+ Bd7 10. O-O O-O 11. Bxd7 Nbxd7) 4... Bf5 5. Bd3 Bxd3)) 3... Nxd5 4. d4 Bf5
  5. Bd3 $3 {La idea: cambiar el alfil} Bxd3 6. Qxd3 e6 7. O-O c5 8. c4 Nb6 9. Nc3 (9. d5 exd5 10. Re1+ Be7 11. Nc3 d4 12. Ne4 O-O) (9. Bg5 f6 10. Be3 Nc6) 9... cxd4 10. Nxd4 (10. Qe4 $1 Nc6 11. Nxd4 Be7 12. Be3 O-O) (10. b3 $4 dxc3) 10... Nc6 11. Rd1 {Stockfish 19: +0.2} Nxd4 12. Qxd4 Qxd4 13. Rxd4 Bc5 14. Rd1 O-O 15. b3 Rfd8 16. Bb2 Rxd1+`)
  + game('Rossolimo 5.Axc6', '7...Ce7', '1. e4 c5 2. Nf3 Nc6 3. Bb5 d6 4. O-O Bd7 5. Bxc6 (5. Re1 a6 (5... e5 6. c3 a6 7. Bxc6 Bxc6 8. d4 Ne7)) 5... Bxc6 6. Re1 e5 7. c3 Ne7 8. d4 Ng6 9. d5 Bd7 10. a4 Be7')
  + game('b3 g3 c4', '?', '1. b3 (1. Nf3 c5 2. c4 Nf6 3. Nc3 Nc6 4. d4 cxd4 5. Nxd4 e6 6. g3 Qb6) 1... Nf6 (1... e5 2. Bb2 Nc6) 2. Bb2 g6 3. Nf3 Bg7 4. g3 d6 5. c4 e5 6. Bg2 O-O 7. O-O Nc6 8. d3 Re8 9. Nc3 a5 10. a3 Rb8')
  + game('d4 b3', '?', '1. Nf3 Nf6 2. b3 d6 3. d4 g6 4. Bb2 Bg7 5. g3 b5 6. Bg2 Bb7 7. O-O O-O 8. Nbd2 Nbd7 9. Re1 c5 10. e4 cxd4')
  + game('Francesa', '?', '1. e4 e6 2. d4 d5 3. Nc3 Nf6 4. Bg5 Be7 5. e5 Nfd7');

const TEXT = `* CRISTALIZADOR: repertorio de NEGRAS.
REGLAS
1. "A fondo" = hasta la jugada 13. "Breve" = hasta la jugada 9-11, solo la línea principal.
2. Como mucho una alternativa de blancas por posición.
3. Ponle música.

PRIORIDAD 2. Siciliana (Rival B)
Rossolimo, 1.e4 c5 2.Cf3 Cc6 3.Ab5 d6 4.O-O Ad7:
- A fondo: 5.Te1 e5 (sin ...a6 en la jugada 5) 6.c3.
- Breve: 5.Axc6 Axc6 6.Te1 e5 7.c3 Ce7. Vale también para 5.Te1 e5 6.Axc6.

PRIORIDAD 1. Escandinava (Rival A)
1.e4 d5 2.exd5 Cf6, y siempre ...Cxd5. Fuera 3...Ag4 y 9.Ag5.
- A fondo: 3.d4 Cxd5 4.Cf3 Af5 5.Ad3 Axd3 6.Dxd3 e6 7.O-O c5 8.c4 Cb6, con 9.Cc3 y 9.d5.
- Breve, en esa misma posición: 9.Ae3.
- 3.Cf3 Cxd5: solo 4.d4, que transpone a lo anterior.
Que salga bonito.

PRIORIDAD 3. Dobles fianchettos
Conserva solo lo que empieza con 1.Cf3 o transpone desde ahí.
- A fondo: 1.Cf3 Cf6 2.b3 d6 3.d4 g6 4.Ab2 Ag7 5.g3 b5.
- A fondo: las posiciones con b3, g3 y c4 contra ...Cf6, ...g6, ...Ag7, ...d6 y ...e5.
- Excepción a la regla 1: conserva también 1.Cf3 c5 2.c4 Cf6 3.Cc3 Cc6, breve, como segunda opción.
Fuera 1.b3 e5.`;

(async () => {
  const { folders } = await readFolders(PGN);
  const t = parseText(TEXT);
  check(t.color === 'b' && t.spanish && t.deep === 13 && t.brief.join() === '9,11' && t.alts === 1, 'the text\'s own rules: colour, depth and alternatives');
  check(t.sections.map((s) => s.priority).join() === '2,1,3', 'sections with their priority');
  const a = applyText(t, folders, 'b', 70);
  const text = (l: TextLine) => l.path.slice(0, l.cut).map((n) => n.san).join(' ');
  const find = (name: string) => a.lines.find((l) => l.name === name);
  const rows = rowsOf(t, a);
  check(rows.map((r) => r.name).join('|') === 'Escandinava (Rival A)|Siciliana (Rival B)|Dobles fianchettos', 'chapters in the order of the priority');

  const cc3 = find('3.d4 9.Cc3'), d5 = find('3.d4 9.d5');
  check(cc3 && d5, `lines named by where they part (${a.lines.map((l) => l.name).join(' | ')})`);
  check(cc3 && text(cc3).startsWith('e4 d5 exd5 Nf6 d4 Nxd5 Nf3 Bf5 Bd3') && cc3.path[cc3.cut - 1].no === 13, 'the named order, carried on by another folder that has the position, to the move asked for');
  check(cc3 && cc3.alts.map((x) => x.label).join() === '10.De4' && cc3.on.length === 1, 'the praised alternative goes in; the blunder is not offered');
  check(find('3.d4 4.Cf3') === undefined, 'names say where the lines part');
  const ae3 = a.lines.find((l) => /9\.Ae3/.test(l.name));
  check(!ae3, 'no line for it when others go through there');
  check(a.report.find((r) => r.text.startsWith('Breve, en esa'))?.why?.kind === 'missing' && a.report.find((r) => r.text.startsWith('Breve, en esa'))?.why?.at === '9.Ae3', 'a named move the PGN does not have is said, not made up');
  check(!!find('3.Cf3') && text(find('3.Cf3')!).includes('Nf3 Nxd5 d4 Bf5'), 'the other order is kept when it is named');

  const ros = a.lines.filter((l) => l.block === 'Rossolimo');
  check(ros.length === 3 && ros.every((l) => !/Re1 a6/.test(text(l))), 'three of the Rossolimo, without the move left out in passing');
  check(ros.some((l) => /Re1 e5 Bxc6 Bxc6 c3 Ne7/.test(text(l)) && l.joint), 'a transposition the PGN only has by the other order, said to be one');

  const dob = a.lines.filter((l) => t.sections[l.section].priority === 3);
  check(dob.every((l) => text(l).startsWith('Nf3')), 'all begin with 1.Nf3');
  check(dob.some((l) => /c4/.test(text(l)) && /g3/.test(text(l)) && /e5/.test(text(l)) && text(l).startsWith('Nf3 Nf6 b3 d6')), `the structure, by an order in which the player's moves are the same as in the other lines (${dob.map(text).join(' | ')})`);
  check(dob.some((l) => text(l).startsWith('Nf3 c5 c4 Nf6')), 'the exception');
  const own = new Map<string, Set<string>>();
  for (const l of a.lines) if (!text(l).startsWith('Nf3 c5')) l.path.slice(0, l.cut).forEach((n, i) => { if (n.side === 'b') { const k = `${l.section} ${l.path[i - 1].key}`; if (!own.has(k)) own.set(k, new Set()); own.get(k)!.add(n.uci); } });
  check([...own.values()].every((s) => s.size === 1), 'one reply in each position of a section');

  const said = (s: string) => a.report.find((r) => r.text.startsWith(s))?.state;
  check(said('Ponle') === undefined ? a.report.some((r) => /Ponle/.test(r.text) && r.state === 'unknown') : said('Ponle') === 'unknown', 'a rule that is not understood is said');
  check(said('Que salga') === 'unknown' && said('1.e4 d5') === 'ok' && said('Fuera 1.b3') === 'ok', 'so is a sentence; the others are fine');
  check(a.unused.join() === 'Francesa', `the folder the text does not use (${a.unused.join()})`);

  // saved lines
  const lines = rows.flatMap((r) => r.folders.map((f, i) => ({ id: `${r.name}${i}`, line: lineOf({ folder: f, path: f.main, cut: f.cut }, `${i}`), color: 'b' as const })));
  check(!problems(lines, true).filter((p) => p.kind !== 'contained').length, 'they are legal lines');
  const one = lines.find((l) => l.line.white === '3.d4 9.Cc3')!.line;
  check(one.notes?.['9'] === 'La idea: cambiar el alfil' && !JSON.stringify(one.notes).includes('Stockfish'), 'the ideas are kept with the line, the engine\'s output is not');
  check(keptNotes(one, one.uci.split(' ').slice(0, 8).join(' ')) === undefined && !!keptNotes(one, one.uci.split(' ').slice(0, 10).join(' ')), 'a comment goes with its move');

  // too many
  const few = applyText(t, folders, 'b', 4);
  check(few.lines.length + few.lines.reduce((n, l) => n + l.on.length, 0) === 4 && few.lines.every((l) => t.sections[l.section].priority < 3) && few.trimmed > 0, 'over the limit, the last priority goes first');

  // a contradiction in the text, a move that cannot be played, and English
  const odd = applyText(parseText('PRIORITY 1. Scandinavian\n1.e4 d5 2.exd5:\n- In depth: 2...Nf6 3.Nf3 Nxd5 4.d4 Bf5.\n- Brief: 2...Nf6 3.Nf3 Bg4.\n- Brief: 2...Nf6 3.Qh8.'), folders, 'b', 70);
  check(odd.report[1].state === 'ok' && odd.report[2].why?.kind === 'clash' && odd.report[3].why?.kind === 'illegal' && odd.report[3].why.at === '3.Qh8', `English, a contradiction and an impossible move (${JSON.stringify(odd.report.map((r) => r.why))})`);
  check(!applyText(parseText('hola'), folders, 'b', 70).lines.length && !parseText('').sections.length, 'nothing from nothing');

  console.log(`crystal text: ${ok} ok, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
