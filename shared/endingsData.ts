/**
 * Finales: the maps of rook and pawn against rook, and moments from real games where a strong player let the result go.
 *
 * A map: four pieces fixed and one to place (`put`). Its frontier fits in one sentence (`rule`), checked square by
 * square against the tables (tests/finales.test.ts). `sq` is the value of each square, a1 to h8: «w» White wins,
 * «h» Black holds, «.» out of the map (illegal, or a piece is lost at once).
 *
 * The groups go from where strong players fail most to where they fail least: 18,178 games between players rated 2400
 * or more that reached this ending (public databases, 1971–2026). `fail`: in how many of every 100 of those that
 * passed through the group some move changed the result. «El Torreón» goes last whatever its number: it is the high level.
 */
import { tl } from './tr';
import { sqOf, type PieceKey, type RookPos } from './rookEnding';

/** `high`: high level, apart from the order by failures */
export interface EndingGroup { id: string; name: string; games: number; fail: number; high?: true }
export interface EndingMap {
  id: string; group: string; name: string;
  put: 'k' | 'r' | 'K';
  /** where the other four stand (White has the pawn) */
  set: Partial<Record<PieceKey, string>>;
  /** who moves first: 0 White, 1 Black */
  turn: 0 | 1;
  /** the attack is proved by promoting (8) or by reaching this rank with the win still there */
  goal: 6 | 7 | 8;
  /** of every 100 times, in how many a careful 2200 lets the result go in its critical squares, against Trayner as he
   *  plays now (shared/tenacity.ts; the player simulated with Maia, to win and to hold counting the same). 0: a plain
   *  map, where hardly anyone fails */
  hard: number;
  rule: string;
  /** Academia: what each side is after */
  black: string; white: string;
  sq: string;
  /**
   * Which squares are critical, one by one as in `sq`: «1» goes under the fog, «0» is plain from the start. They are the
   * ones on both sides of the line where the result changes (or the hardest ones, where there is no line) that a 2200
   * gets wrong most often. Every square was played twice against Trayner by a player simulated with Maia, and the
   * critical ones four times more. A map asks for one to win and one to hold; for nothing, when hardly anyone fails.
   */
  les: string;
}
export interface EndingCase {
  id: string; map: string;
  set: Record<PieceKey, string>;
  turn: 0 | 1;
  /** who had to move in the game (its real colours) */
  by: 'w' | 'b';
  /** what was played there (from and to), which changed the result */
  played: string;
  w: string; b: string; year: number; ev: string;
  /** the board is turned or mirrored from the game, so that the pawn is White's and on files a–d */
  turned?: boolean;
}

export const ENDING_GROUPS: EndingGroup[] = [
  { id: 'lado', name: tl('Los dos lados'), games: 1490, fail: 13 },
  { id: 'corte', name: tl('El corte'), games: 4042, fail: 10 },
  { id: 'torre', name: tl('Peón de torre'), games: 4462, fail: 8 },
  { id: 'delante', name: tl('El rey delante'), games: 5611, fail: 5 },
  { id: 'septima', name: tl('A un paso'), games: 4277, fail: 2 },
  // White's king already on the sixth, next to a pawn on the fifth of files c or d
  { id: 'torreon', name: tl('El Torreón'), games: 1239, fail: 10, high: true },
];

export const ENDING_MAPS: EndingMap[] = [
  {
    id: 'corto', group: 'lado', name: tl('Lado corto'), put: 'k', set: { K: 'e6', R: 'c1', r: 'h8', p: 'd6' }, turn: 1, goal: 8, hard: 72, sq: 'w...wwwww...wwwwwwwwwwwwwwwwwwwwhhh...wwhhh...wwhhh...wwhhhhhww.', les: '0...00000...00000000000011111000011...00011...00001...000011000.',
    rule: tl('Delante del peón o en el lado corto, de la quinta fila hacia arriba, aguanta. En el lado largo el rey estorba a su propia torre y cae.'),
    black: tl('Rey al lado corto y torre al largo: así los jaques de lado tienen sitio.'),
    white: tl('Si el rey negro quedó en el lado largo, acompaña al peón: a la torre negra le faltan jaques.'),
  },
  {
    id: 'largo6', group: 'lado', name: tl('Lado largo, peón en sexta'), put: 'r', set: { K: 'd7', k: 'b7', R: 'c1', p: 'd6' }, turn: 1, goal: 8, hard: 89, sq: '........ww.wwhhhww.wwhhhww.wwhhhww.wwhhhww..whhhw.......ww..whhh', les: '........00.0110000.0110000.0110000.0110000..11000.......00..0100',
    rule: tl('Con el peón en la sexta, a la torre le basta una columna libre por medio: de la f a la h, aguanta.'),
    black: tl('Jaques de lado desde lejos. Si el rey blanco se acerca a la torre, deja solo al peón.'),
    white: tl('Contra una torre cercana, acerca el rey a ella: gana tiempos y el peón avanza.'),
  },
  {
    id: 'largo7', group: 'lado', name: tl('Lado largo, peón en séptima'), put: 'r', set: { K: 'd8', k: 'b7', R: 'c1', p: 'd7' }, turn: 1, goal: 8, hard: 76, sq: '........ww.wwwwhww.wwwwhww.wwwwhww.wwwwhww.wwwwhw...wwwh........', les: '........00.0001100.0001100.0001100.0001100.000110...0011........',
    rule: tl('Con el peón en la séptima hacen falta tres columnas libres por medio: solo salva la h.'),
    black: tl('Jaques de lado desde la columna h, uno tras otro. No hay tiempo para nada más.'),
    white: tl('Si la torre negra está más cerca, tu rey se acerca a ella y los jaques se acaban. Luego, el puente.'),
  },
  {
    id: 'una', group: 'corte', name: tl('Una columna'), put: 'k', set: { K: 'd3', R: 'e1', r: 'd8', p: 'd4' }, turn: 0, goal: 6, hard: 87, sq: '........ww...wwwww...wwwww...wwwwh.h.hwwwhhh.hwwwhhh.wwwwhh..www', les: '........00...00000...00000...00011.0.1001100.1101100.110110..000',
    rule: tl('Delante del peón, aguanta. Cortado por una sola columna, solo en la quinta y la sexta.'),
    black: tl('La torre se queda en la octava y molesta de frente: jaques cuando el rey blanco sube y ataque al peón cuando se aleja.'),
    white: tl('Sube el rey primero, esquiva los jaques y pon la torre detrás del peón en el momento justo.'),
  },
  {
    id: 'b4', group: 'corte', name: tl('Dos columnas, peón de caballo'), put: 'k', set: { K: 'b3', R: 'd1', r: 'b8', p: 'b4' }, turn: 0, goal: 6, hard: 95, sq: '............wwww....wwww....wwww.h..hwwwhhh.hwwwhhh.wwwwh.h.wwww', les: '............0000....0000....0000.0..1100000.1100000.11000.0.0000',
    rule: tl('Delante del peón, aguanta. Con peón de caballo, cortado por dos columnas todavía se salva en e5 y e6.'),
    black: tl('Torre en la octava y jaques de frente. El rey busca la quinta o la sexta para molestar a la torre que lo corta.'),
    white: tl('Primero el rey y después el peón. No sueltes el corte sin ganar algo a cambio.'),
  },
  {
    id: 'dos', group: 'corte', name: tl('Dos columnas, peón central'), put: 'k', set: { K: 'd3', R: 'f1', r: 'd8', p: 'd4' }, turn: 0, goal: 6, hard: 78, sq: '........ww....wwww....wwww....wwwh.h..wwwhhhh.wwwhhhh.wwwhh.h.ww', les: '........00....0000....0000....0011.0..0011000.0011000.00110.0.00',
    rule: tl('Con peón central, cortado por dos columnas ya no hay refugio: o el rey está delante del peón, o cae.'),
    black: tl('Torre en la octava y jaques de frente. Solo alcanza si el rey llega delante del peón.'),
    white: tl('El rey sube hasta la sexta para esquivar los jaques y luego la torre se pone detrás del peón.'),
  },
  {
    id: 'fila', group: 'corte', name: tl('Una fila'), put: 'k', set: { K: 'c3', R: 'g5', r: 'd8', p: 'd4' }, turn: 0, goal: 6, hard: 95, sq: 'wwwwww.ww...ww.ww...ww.ww...ww.w........hhhhhh.whhhhhh.whhh.hh.w', les: '000000.00...00.00...11.00...11.0........100000.0100001.0100.11.0',
    rule: tl('Por encima del corte aguanta desde la columna a hasta la f. En la h llega tarde, y por debajo del corte cae siempre.'),
    black: tl('La torre molesta de frente mientras el rey se coloca delante del peón.'),
    white: tl('Si el rey negro está por debajo del corte, tu rey y el peón suben juntos. Si está lejos por arriba, sube antes de que llegue.'),
  },
  {
    id: 'vancura', group: 'torre', name: tl('Vancura'), put: 'r', set: { K: 'd4', k: 'g7', R: 'a8', p: 'a6' }, turn: 0, goal: 8, hard: 100, sq: 'wwwwwwwwwwwwwwwwww...wwwww...wwwww...www.hhhhhhh..wwww.w........', les: '000000000000000000...00000...00000...111.1111111..1111.0........',
    rule: tl('La torre negra aguanta solo en la sexta, atacando al peón de lado. Detrás del peón, como en a1, ya cae.'),
    black: tl('Rey en g7 o h7 y torre en la sexta. Si el rey blanco se acerca al peón, jaques de lado y vuelta a la sexta. Si el peón avanza, la torre pasa detrás.'),
    white: tl('Mientras la torre negra no ataque al peón de lado, lleva tu rey hacia él para liberar a la torre de a8.'),
  },
  {
    id: 'contra', group: 'torre', name: tl('Contra la Vancura'), put: 'K', set: { k: 'g7', R: 'a8', r: 'd6', p: 'a6' }, turn: 0, goal: 8, hard: 95, sq: 'hhhhhhhhhhhhhhhhhhhhhhhhwwwhhhhhww...hhh.w......ww.......wwhh...', les: '0000000000000000111000001111000000...000.0......00.......0110...',
    rule: tl('Contra la Vancura solo se gana si tu rey ya está junto al peón: columnas a, b o c, de la cuarta fila hacia arriba.'),
    black: tl('La misma receta: torre en la sexta y jaques de lado cuando el rey blanco toque al peón.'),
    white: tl('Con el rey junto al peón, tu torre sale de a8 y el peón ya tiene quien lo cuide.'),
  },
  {
    id: 'quinta', group: 'torre', name: tl('Peón en quinta'), put: 'k', set: { K: 'e4', R: 'a8', r: 'a1', p: 'a5' }, turn: 0, goal: 7, hard: 79, sq: '.wwwwwwwwwwwwwwwhhh...wwhhh...ww.hh...ww..hhhwww.hhhhwww........', les: '.000000011100000111...00000...00.00...00..001100.0001100........',
    rule: tl('Con el peón aún en la quinta, esconderse en g7 es tarde: el rey negro aguanta de la columna e hacia el peón, entre la tercera fila y la séptima.'),
    black: tl('Acerca el rey al peón. Desde ahí la torre negra puede dejar la columna a sin miedo.'),
    white: tl('Tu rey corre hacia el peón antes de que la torre negra llegue a atacarlo de lado.'),
  },
  {
    id: 'delantea', group: 'torre', name: tl('Rey encerrado'), put: 'k', set: { K: 'a7', R: 'e1', r: 'h2', p: 'a6' }, turn: 0, goal: 8, hard: 89, sq: '........wwww.ww.wwww.wwwwwww.wwwwhhh.www..hh.www..hh.www..hh.www', les: '........0000.00.0000.0001111.0001111.000..11.000..00.000..00.000',
    rule: tl('El rey blanco va delante de su peón. Con el negro entre las columnas b y d, de la quinta fila hacia arriba, no sale. Si está más lejos, sale.'),
    black: tl('Rey cerca, hacia la columna c, y la torre lista para dar jaques cuando el blanco asome.'),
    white: tl('Pon la torre en la columna b para abrirle paso a tu rey.'),
  },
  {
    id: 'philidor', group: 'delante', name: tl('Philidor'), put: 'k', set: { K: 'e5', R: 'a7', r: 'b6', p: 'd5' }, turn: 0, goal: 8, hard: 84, sq: '.wwwwwww.wwwwwww.wwwwwww.ww...ww.ww...ww......ww.........hhhhwww', les: '.0000000.0000000.0000000.00...00.11...00......00.........1111100',
    rule: tl('El rey negro aguanta en la octava, delante del peón o hacia el lado corto. Si queda al otro lado, cae.'),
    black: tl('Rey delante del peón y torre en la sexta, sin prisa. Cuando el peón avance y ya no tape a su rey, la torre baja a dar jaques por detrás.'),
    white: tl('Con el rey negro lejos del peón, avanza y mete tu rey delante. Al final, la torre hace de puente contra los jaques.'),
  },
  {
    id: 'caballo', group: 'delante', name: tl('Torre pasiva, peón de caballo'), put: 'r', set: { K: 'a6', k: 'b8', R: 'h7', p: 'b6' }, turn: 0, goal: 8, hard: 0, sq: 'hwwwwww.hwwwwww.hwwwwww.hwwwwww...wwwww...wwwww.........h.hhhhh.', les: '0000000.0000000.0000000.0000000...00000...00000.........0.00000.',
    rule: tl('Con peón de caballo, la torre aguanta quieta en la octava. También vale dar jaque desde abajo por la columna a. En lo demás, cae.'),
    black: tl('Torre en la octava y paciencia: el rey blanco no tiene sitio al otro lado del peón.'),
    white: tl('Si la torre negra no guarda la octava, la tuya entra ahí y es mate.'),
  },
  {
    id: 'alfil', group: 'delante', name: tl('Torre pasiva, peón de alfil'), put: 'r', set: { K: 'b6', k: 'c8', R: 'h7', p: 'c6' }, turn: 0, goal: 8, hard: 0, sq: 'whwwwww.whwwwww.whwwwww.whwwwww....wwww....wwww.........ww.wwww.', les: '0000000.0000000.0000000.0000000....0000....0000.........00.0000.',
    rule: tl('Un peón más al centro y la octava ya no basta: solo salva el jaque desde abajo, por la columna b.'),
    black: tl('Jaques desde lejos por detrás. La torre quieta en la octava pierde.'),
    white: tl('Aquí sí hay sitio al otro lado del peón: pasa la torre a la columna a y amenaza mate en la octava.'),
  },
  {
    id: 'lucena', group: 'septima', name: tl('Lucena'), put: 'r', set: { K: 'd8', k: 'f7', R: 'e1', p: 'd7' }, turn: 1, goal: 8, hard: 54, sq: '........wwww.wwwwwww.wwwwwww.wwwwwww.wwwwwww.wwwwww...ww........', les: '........0000.0000000.0110000.1110000.0000000.000000...00........',
    rule: tl('No hay refugio. Con el rey negro cortado en el lado largo, a su torre le falta distancia para los jaques de lado.'),
    black: tl('No busques aquí: la defensa está en no llegar a esta posición.'),
    white: tl('El puente: torre a la cuarta fila, sal con el rey y, cuando lleguen los jaques, tápalos con la torre.'),
  },
  {
    id: 'septima', group: 'septima', name: tl('Torre atada'), put: 'k', set: { K: 'c5', R: 'a8', r: 'a1', p: 'a7' }, turn: 0, goal: 8, hard: 67, sq: '.wwwwwwwwwwwwwwwwwwwwwwww...wwwww...wwwwh...wwww.hhwwwhh........', les: '.000000000000000000000000...00000...00000...0000.0011111........',
    rule: tl('O el rey está junto al peón (a6, b7 o c7), o se esconde en g7 y h7. En cualquier otro sitio la torre blanca se aparta con ganancia.'),
    black: tl('Rey entre g7 y h7. La torre, detrás del peón; si el rey blanco se acerca, jaques desde lejos y vuelta a la columna a.'),
    white: tl('Busca que la torre salga de a8 dando jaque o amenazando otro. Con el rey en f7, mira h8.'),
  },
  {
    id: 'esquina', group: 'septima', name: tl('La esquina'), put: 'k', set: { K: 'a8', R: 'h1', r: 'b2', p: 'a7' }, turn: 0, goal: 8, hard: 89, sq: '........w.wwwww.wwwwwww.wwwwwww.wwwwwww.whhhwww...hhwww...hhwww.', les: '........0.00000.0000000.0000000.0111100.0111100...01100...01100.',
    rule: tl('El rey blanco está encerrado. Con el negro entre las columnas b y d, de la sexta fila hacia arriba, no sale. Desde la e, sale.'),
    black: tl('Rey en c7 o c8 y torre en la columna b: el rey blanco no puede salir de la esquina.'),
    white: tl('Lleva la torre a b8 para abrir la puerta, y luego saca al rey.'),
  },
  {
    id: 'abajo', group: 'torreon', name: tl('Philidor por abajo'), put: 'r', set: { K: 'd6', k: 'e8', R: 'a8', p: 'd5' }, turn: 1, goal: 8, hard: 92, sq: '.wwhwwww.wwhwwww.wwhwwww.wwhwwww.ww.wwww.........ww.wwww.....www', les: '.0111000.0111000.0110000.0110000.00.0000.........00.0000.....000',
    rule: tl('Con el rey blanco ya en la sexta, la torre negra solo aguanta detrás del peón: de d1 a d4.'),
    black: tl('Cuando el rey blanco pisa la sexta, baja la torre detrás del peón. Con su rey delante, el peón no avanza; cuando se aparta, tu rey se acerca a e7.'),
    white: tl('Si la torre negra no está detrás del peón, tu rey pasa por d7 y el peón avanza.'),
  },
  {
    id: 'ambos', group: 'torreon', name: tl('Peón central, torre detrás'), put: 'k', set: { K: 'd6', R: 'a7', r: 'd1', p: 'd5' }, turn: 0, goal: 8, hard: 90, sq: '.ww.wwww.wwwwwww.wwwwwww.wwwwwww.w...www.h...www.........hhwhhww', les: '.00.0000.0000000.0000000.0000000.1...100.1...000.........1101110',
    rule: tl('En d8 recibe mate. A un lado o al otro, de b8 a f8, aguanta; también en b6, junto a la torre.'),
    black: tl('Con peón central y la torre detrás, el rey puede esquivar el mate hacia los dos lados, sin alejarse más de dos casillas.'),
    white: tl('Amenaza mate en la octava para que el rey negro elija lado. Si se aleja hasta g8, es tuyo.'),
  },
  {
    id: 'delado', group: 'torreon', name: tl('Peón central, torre de lado'), put: 'k', set: { K: 'd6', R: 'a7', r: 'g1', p: 'd5' }, turn: 0, goal: 8, hard: 85, sq: '.wwwww.w.wwwwwww.wwwwwww.wwwwwww.w...www.h...www.........hhwwwww', les: '.00000.0.0000000.0000000.0000000.1...000.1...000.........1101110',
    rule: tl('Con la torre de lado, el rey solo aguanta en el lado corto: b8, c8 o b6. En d8 es mate y en el lado largo, cae.'),
    black: tl('Rey al lado corto. Desde ahí la torre tiene tiempo para dar jaque o pasar detrás del peón.'),
    white: tl('Si el rey negro quedó en el lado largo, jaque en la octava y el peón avanza.'),
  },
  {
    id: 'karstedt', group: 'torreon', name: tl('Peón de alfil, torre detrás'), put: 'k', set: { K: 'c6', R: 'h7', r: 'c1', p: 'c5' }, turn: 0, goal: 8, hard: 88, sq: 'ww.wwww.wwwwwww.wwwwwww.wwwwwww.w...www.h...www.........hhwwwww.', les: '00.0000.0000000.0000000.0000000.1...000.1...100.........1101100.',
    rule: tl('Con peón de alfil solo vale el lado corto: a8, b8 o a6. En c8 es mate y en el lado largo, cae.'),
    black: tl('Rey al lado corto, siempre. El otro lado salva con peón central, pero no aquí.'),
    white: tl('Si el rey negro va al lado largo, jaque en la octava y después la torre a c8: ya no vuelve.'),
  },
];

/** How hard a map is, from 1 to 3 (see `hard`): on average they fail 6, 8 and 9 times out of 10. */
export const hardness = (m: EndingMap): 1 | 2 | 3 => (m.hard >= 88 ? 3 : m.hard >= 70 ? 2 : 1);

/** Games between strong players: the side to move held the result and let it go. */
export const ENDING_CASES: EndingCase[] = [
  { id: 'una1', map: 'una', set: { K: 'c3', k: 'e5', R: 'h6', r: 'b1', p: 'c4' }, turn: 1, by: 'b', played: 'e5e4', w: "Ibarra Jerez", b: "Kamsky", year: 2022, ev: "Titled Tuesday", turned: true },
  { id: 'una2', map: 'una', set: { K: 'b4', k: 'e6', R: 'd2', r: 'c8', p: 'c4' }, turn: 1, by: 'b', played: 'e6e7', w: "Oro", b: "Kravtsiv", year: 2026, ev: "Titled Tuesday" },
  { id: 'una3', map: 'una', set: { K: 'c3', k: 'e7', R: 'd2', r: 'c8', p: 'c4' }, turn: 0, by: 'w', played: 'd2d5', w: "Jojua", b: "Golubov", year: 2019, ev: "PRO League", turned: true },
  { id: 'b41', map: 'b4', set: { K: 'c3', k: 'd6', R: 'c4', r: 'd1', p: 'b4' }, turn: 0, by: 'b', played: 'c4h4', w: "Andreikin", b: "Nakamura", year: 2026, ev: "Titled Tuesday", turned: true },
  { id: 'b42', map: 'b4', set: { K: 'a4', k: 'd6', R: 'c4', r: 'b8', p: 'b4' }, turn: 1, by: 'b', played: 'b8a8', w: "Firouzja", b: "Shevchenko", year: 2021, ev: "World Rapid", turned: true },
  { id: 'b43', map: 'b4', set: { K: 'b3', k: 'd5', R: 'c4', r: 'b8', p: 'b4' }, turn: 1, by: 'w', played: 'b8b7', w: "Tari", b: "Yu Yangyi", year: 2024, ev: "World Rapid", turned: true },
  { id: 'dos1', map: 'dos', set: { K: 'd2', k: 'h6', R: 'a3', r: 'h5', p: 'd4' }, turn: 1, by: 'b', played: 'h5h2', w: "Xu Jun", b: "Alterman", year: 1996, ev: "Olympiad, Yerevan", turned: true },
  { id: 'dos2', map: 'dos', set: { K: 'e3', k: 'g5', R: 'e4', r: 'a8', p: 'd4' }, turn: 0, by: 'w', played: 'e4f4', w: "Gasanov", b: "Oleksienko", year: 2014, ev: "Bronstein Memorial" },
  { id: 'dos3', map: 'dos', set: { K: 'c3', k: 'f5', R: 'e4', r: 'c8', p: 'c4' }, turn: 0, by: 'b', played: 'c3d3', w: "Geller", b: "Shimanov", year: 2007, ev: "Vasylyshyn Memorial", turned: true },
  { id: 'fila1', map: 'fila', set: { K: 'b4', k: 'f7', R: 'e5', r: 'c8', p: 'd4' }, turn: 0, by: 'b', played: 'b4b5', w: "Polgar", b: "Kamsky", year: 1995, ev: "Melody Amber, Monaco", turned: true },
  { id: 'fila2', map: 'fila', set: { K: 'b4', k: 'e7', R: 'c5', r: 'f5', p: 'c4' }, turn: 1, by: 'b', played: 'f5f6', w: "Motylev", b: "Shirov", year: 2001, ev: "FIDE World Championship", turned: true },
  { id: 'fila3', map: 'fila', set: { K: 'c4', k: 'f7', R: 'e5', r: 'h8', p: 'd4' }, turn: 0, by: 'b', played: 'd4d5', w: "Praggnanandhaa", b: "Firouzja", year: 2019, ev: "Asian Blitz", turned: true },
  { id: 'corto1', map: 'corto', set: { K: 'd6', k: 'b8', R: 'e6', r: 'h1', p: 'd5' }, turn: 0, by: 'w', played: 'd6d7', w: "Anand", b: "Karjakin", year: 2017, ev: "Norway Chess Blitz", turned: true },
  { id: 'corto2', map: 'corto', set: { K: 'c6', k: 'a6', R: 'd1', r: 'a4', p: 'c5' }, turn: 1, by: 'b', played: 'a6a5', w: "Carlsen", b: "P. H. Nielsen", year: 2014, ev: "Rapid, Caxias do Sul", turned: true },
  { id: 'corto3', map: 'corto', set: { K: 'd7', k: 'b7', R: 'e2', r: 'h8', p: 'd6' }, turn: 1, by: 'b', played: 'b7b6', w: "Narayanan", b: "Vitiugov", year: 2025, ev: "World Cup", turned: true },
  { id: 'largo61', map: 'largo6', set: { K: 'd7', k: 'b7', R: 'e6', r: 'h8', p: 'd6' }, turn: 1, by: 'b', played: 'h8h7', w: "Aronian", b: "Carlsen", year: 2006, ev: "Tal Memorial", turned: true },
  { id: 'largo62', map: 'largo6', set: { K: 'c7', k: 'a7', R: 'd8', r: 'h5', p: 'c6' }, turn: 1, by: 'w', played: 'h5h1', w: "Nepomniachtchi", b: "Kamsky", year: 2011, ev: "World Cup", turned: true },
  { id: 'largo63', map: 'largo6', set: { K: 'd7', k: 'b7', R: 'g8', r: 'a6', p: 'd5' }, turn: 1, by: 'b', played: 'a6a1', w: "Artemiev", b: "Mamedyarov", year: 2020, ev: "Lichess, match", turned: true },
  { id: 'largo71', map: 'largo7', set: { K: 'c8', k: 'a8', R: 'e7', r: 'h1', p: 'c7' }, turn: 1, by: 'b', played: 'h1d1', w: "Studer", b: "Gupta", year: 2018, ev: "PRO League", turned: true },
  { id: 'largo72', map: 'largo7', set: { K: 'c8', k: 'b6', R: 'd7', r: 'h1', p: 'c7' }, turn: 1, by: 'w', played: 'h1h8', w: "Novikov", b: "Khismatullin", year: 2017, ev: "Russian Rapid Ch.", turned: true },
  { id: 'largo73', map: 'largo7', set: { K: 'c8', k: 'b6', R: 'd7', r: 'h1', p: 'c7' }, turn: 1, by: 'b', played: 'h1h8', w: "Shomoev", b: "Goganov", year: 2009, ev: "Chigorin Memorial" },
  { id: 'philidor1', map: 'philidor', set: { K: 'c6', k: 'd8', R: 'h2', r: 'b4', p: 'd5' }, turn: 1, by: 'b', played: 'b4c4', w: "Tregubov", b: "Almasi", year: 2014, ev: "European Ch.", turned: true },
  { id: 'philidor2', map: 'philidor', set: { K: 'c6', k: 'c8', R: 'h6', r: 'f1', p: 'c5' }, turn: 1, by: 'b', played: 'c8d8', w: "Ohanyan", b: "Gukesh", year: 2023, ev: "Junior Speed Chess" },
  { id: 'philidor3', map: 'philidor', set: { K: 'e5', k: 'e7', R: 'h5', r: 'b6', p: 'd5' }, turn: 0, by: 'w', played: 'h5h7', w: "Keymer", b: "Alonso Rosell", year: 2023, ev: "Chessable Masters" },
  { id: 'alfil1', map: 'alfil', set: { K: 'd6', k: 'b8', R: 'g1', r: 'c7', p: 'c6' }, turn: 1, by: 'w', played: 'c7h7', w: "Grischuk", b: "Moiseenko", year: 2022, ev: "World Blitz", turned: true },
  { id: 'alfil2', map: 'alfil', set: { K: 'b6', k: 'c8', R: 'f7', r: 'c1', p: 'c6' }, turn: 1, by: 'w', played: 'c1d1', w: "Sjugirov", b: "Paravyan", year: 2022, ev: "Rapid Chess Ch.", turned: true },
  { id: 'alfil3', map: 'alfil', set: { K: 'b6', k: 'b8', R: 'g7', r: 'h1', p: 'c6' }, turn: 1, by: 'w', played: 'b8c8', w: "Vetokhin", b: "Vachier-Lagrave", year: 2025, ev: "Online Blitz", turned: true },
  { id: 'caballo1', map: 'caballo', set: { K: 'b6', k: 'b8', R: 'f6', r: 'd8', p: 'b5' }, turn: 1, by: 'b', played: 'b8a8', w: "Andreikin", b: "Firouzja", year: 2025, ev: "Titled Tuesday", turned: true },
  { id: 'caballo2', map: 'caballo', set: { K: 'c6', k: 'b8', R: 'e7', r: 'f1', p: 'b5' }, turn: 1, by: 'b', played: 'f1b1', w: "Shankland", b: "Dardha", year: 2024, ev: "Titled Tuesday", turned: true },
  { id: 'caballo3', map: 'caballo', set: { K: 'b6', k: 'c8', R: 'h7', r: 'g6', p: 'b5' }, turn: 0, by: 'w', played: 'b6a5', w: "Gledura", b: "Xiong", year: 2019, ev: "Junior Speed Chess" },
  { id: 'vancura1', map: 'vancura', set: { K: 'd4', k: 'h6', R: 'a7', r: 'f5', p: 'a6' }, turn: 1, by: 'w', played: 'h6g6', w: "Nepomniachtchi", b: "Firouzja", year: 2023, ev: "AI Cup", turned: true },
  { id: 'vancura2', map: 'vancura', set: { K: 'e3', k: 'f6', R: 'a7', r: 'g5', p: 'a6' }, turn: 1, by: 'b', played: 'g5a5', w: "Short", b: "Amonatov", year: 2012, ev: "Bangkok Open" },
  { id: 'vancura3', map: 'vancura', set: { K: 'f5', k: 'g7', R: 'a8', r: 'a3', p: 'a6' }, turn: 1, by: 'b', played: 'a3f3', w: "Bologan", b: "Berg", year: 2008, ev: "Olympiad" },
  { id: 'contra1', map: 'contra', set: { K: 'b2', k: 'f6', R: 'a8', r: 'a5', p: 'a6' }, turn: 0, by: 'w', played: 'a8a7', w: "Gelfand", b: "Anand", year: 2012, ev: "World Championship, tie-break", turned: true },
  { id: 'contra2', map: 'contra', set: { K: 'c7', k: 'g7', R: 'a8', r: 'f1', p: 'a6' }, turn: 0, by: 'w', played: 'c7d6', w: "Malakhatko", b: "Gupta", year: 2013, ev: "Jakarta Open", turned: true },
  { id: 'contra3', map: 'contra', set: { K: 'e4', k: 'f6', R: 'a7', r: 'd6', p: 'a6' }, turn: 0, by: 'b', played: 'a7a8', w: "Garcia Cardenas", b: "Pavlidis", year: 2018, ev: "Olympiad", turned: true },
  { id: 'delantea1', map: 'delantea', set: { K: 'a7', k: 'd6', R: 'c8', r: 'b5', p: 'a6' }, turn: 1, by: 'b', played: 'd6d7', w: "Nakamura", b: "So", year: 2020, ev: "Speed Chess" },
  { id: 'delantea2', map: 'delantea', set: { K: 'a6', k: 'e5', R: 'b6', r: 'd3', p: 'a5' }, turn: 1, by: 'b', played: 'd3d7', w: "Ding Liren", b: "Firouzja", year: 2019, ev: "World Cup" },
  { id: 'delantea3', map: 'delantea', set: { K: 'a6', k: 'd6', R: 'c7', r: 'd8', p: 'a5' }, turn: 0, by: 'w', played: 'c7c1', w: "Svidler", b: "Jumabayev", year: 2021, ev: "Titled Tuesday" },
  { id: 'quinta1', map: 'quinta', set: { K: 'c6', k: 'g7', R: 'a8', r: 'e5', p: 'a5' }, turn: 0, by: 'b', played: 'c6d6', w: "Howell", b: "Nakamura", year: 2015, ev: "Gibraltar", turned: true },
  { id: 'quinta2', map: 'quinta', set: { K: 'a3', k: 'c3', R: 'b6', r: 'g4', p: 'a5' }, turn: 1, by: 'w', played: 'g4g5', w: "Duda", b: "Nakamura", year: 2026, ev: "Online Blitz", turned: true },
  { id: 'quinta3', map: 'quinta', set: { K: 'c7', k: 'd5', R: 'g6', r: 'c3', p: 'a5' }, turn: 0, by: 'b', played: 'c7d7', w: "Le Quang Liem", b: "Donchenko", year: 2025, ev: "World Cup", turned: true },
  { id: 'lucena1', map: 'lucena', set: { K: 'c8', k: 'a7', R: 'h7', r: 'g1', p: 'c7' }, turn: 0, by: 'w', played: 'c8d8', w: "Laznicka", b: "Fedoseev", year: 2017, ev: "World Blitz" },
  { id: 'lucena2', map: 'lucena', set: { K: 'd8', k: 'b7', R: 'g6', r: 'h7', p: 'd7' }, turn: 0, by: 'b', played: 'g6f6', w: "Plischki", b: "Cernousek", year: 2014, ev: "Orlová", turned: true },
  { id: 'lucena3', map: 'lucena', set: { K: 'd8', k: 'a6', R: 'h7', r: 'd1', p: 'c7' }, turn: 0, by: 'w', played: 'd8e7', w: "Leenhouts", b: "Csonka", year: 2023, ev: "Titled Tuesday", turned: true },
  { id: 'septima1', map: 'septima', set: { K: 'e6', k: 'g6', R: 'a8', r: 'f7', p: 'a7' }, turn: 1, by: 'w', played: 'g6g7', w: "Moiseenko", b: "Amin", year: 2020, ev: "PRO League", turned: true },
  { id: 'septima2', map: 'septima', set: { K: 'a2', k: 'c3', R: 'a8', r: 'c6', p: 'a7' }, turn: 1, by: 'b', played: 'c6a6', w: "Agibileg", b: "Elias Reyes", year: 2020, ev: "World University Ch." },
  { id: 'septima3', map: 'septima', set: { K: 'e4', k: 'f6', R: 'a8', r: 'f7', p: 'a7' }, turn: 1, by: 'w', played: 'f6g7', w: "Nguyen", b: "Predojevic", year: 2019, ev: "Zadar Open", turned: true },
  { id: 'esquina1', map: 'esquina', set: { K: 'b7', k: 'd6', R: 'c3', r: 'b1', p: 'a7' }, turn: 0, by: 'w', played: 'b7a8', w: "Anton", b: "Guliyev", year: 2024, ev: "Champions Chess Tour", turned: true },
  { id: 'esquina2', map: 'esquina', set: { K: 'a8', k: 'd6', R: 'b8', r: 'a2', p: 'a7' }, turn: 0, by: 'w', played: 'b8b3', w: "Goryachkina", b: "Makarian", year: 2025, ev: "Titled Tuesday", turned: true },
  { id: 'esquina3', map: 'esquina', set: { K: 'a8', k: 'c8', R: 'b1', r: 'a4', p: 'a7' }, turn: 1, by: 'w', played: 'c8c7', w: "Steinberg", b: "Suyarov", year: 2024, ev: "Titled Tuesday", turned: true },
  { id: 'abajo1', map: 'abajo', set: { K: 'e6', k: 'd8', R: 'h7', r: 'a1', p: 'd5' }, turn: 1, by: 'b', played: 'a1e1', w: "Sarana", b: "Duda", year: 2024, ev: "Titled Tuesday", turned: true },
  { id: 'abajo2', map: 'abajo', set: { K: 'c6', k: 'd8', R: 'g7', r: 'h4', p: 'd5' }, turn: 1, by: 'w', played: 'h4h8', w: "Rustemov", b: "Nepomniachtchi", year: 2025, ev: "Titled Tuesday", turned: true },
  { id: 'abajo3', map: 'abajo', set: { K: 'd6', k: 'e8', R: 'a7', r: 'c4', p: 'd5' }, turn: 1, by: 'b', played: 'c4b4', w: "Graf", b: "Kovacevic", year: 2005, ev: "European Ch." },
  { id: 'ambos1', map: 'ambos', set: { K: 'd6', k: 'f7', R: 'b5', r: 'd4', p: 'd5' }, turn: 0, by: 'w', played: 'b5b7', w: "Carlsen", b: "Vetokhin", year: 2025, ev: "Titled Tuesday", turned: true },
  { id: 'ambos2', map: 'ambos', set: { K: 'e6', k: 'c7', R: 'h7', r: 'd1', p: 'd5' }, turn: 1, by: 'b', played: 'c7b6', w: "Van den Doel", b: "Van Wely", year: 2005, ev: "Rapid, Vlaardingen", turned: true },
  { id: 'ambos3', map: 'ambos', set: { K: 'd6', k: 'b8', R: 'e1', r: 'd3', p: 'd5' }, turn: 0, by: 'w', played: 'e1e8', w: "Banusz", b: "Zilka", year: 2013, ev: "Austrian League", turned: true },
  { id: 'delado1', map: 'delado', set: { K: 'd6', k: 'd8', R: 'g6', r: 'h1', p: 'd5' }, turn: 1, by: 'b', played: 'h1h8', w: "Guseinov", b: "Ladva", year: 2019, ev: "European Blitz", turned: true },
  { id: 'delado2', map: 'delado', set: { K: 'd6', k: 'd8', R: 'a7', r: 'c1', p: 'd5' }, turn: 1, by: 'b', played: 'd8e8', w: "Kosteniuk", b: "Vaishali", year: 2023, ev: "Women's Speed Chess" },
  { id: 'delado3', map: 'delado', set: { K: 'd6', k: 'b6', R: 'e7', r: 'b1', p: 'd5' }, turn: 0, by: 'b', played: 'd6d7', w: "Akopian", b: "Vásquez", year: 2013, ev: "World Rapid", turned: true },
  { id: 'karstedt1', map: 'karstedt', set: { K: 'c6', k: 'c8', R: 'h7', r: 'c1', p: 'c5' }, turn: 1, by: 'b', played: 'c8d8', w: "Niemann", b: "Lagarde", year: 2026, ev: "Titled Tuesday" },
  { id: 'karstedt2', map: 'karstedt', set: { K: 'c6', k: 'c8', R: 'g6', r: 'h4', p: 'c5' }, turn: 1, by: 'w', played: 'h4h8', w: "Santos Latasa", b: "Svane", year: 2021, ev: "World Blitz", turned: true },
  { id: 'karstedt3', map: 'karstedt', set: { K: 'c6', k: 'd8', R: 'h7', r: 'c1', p: 'c5' }, turn: 0, by: 'w', played: 'c6b6', w: "Bacrot", b: "Cheparinov", year: 2020, ev: "Capechecs Online", turned: true },
];

/** The pawn's square and every one ahead of it: the tables a position needs (the pawn never leaves its file with both rooks on). */
export const tablesFor = (pawn: string): number[] => { const p = sqOf(pawn); return [p, p + 8, p + 16, p + 24, p + 32].filter((s) => s < 56); };
/** A case is proved like its map: the attack ends on the sixth, the seventh or by promoting, according to where the pawn starts. */
export const caseGoal = (c: EndingCase): 6 | 7 | 8 => (c.set.p[1] === '4' ? 6 : c.set.p[1] === '5' ? 7 : 8);

const at = (set: Partial<Record<PieceKey, string>>, turn: 0 | 1): RookPos => {
  const s = (k: PieceKey) => (set[k] ? sqOf(set[k]!) : -1);
  return { K: s('K'), k: s('k'), R: s('R'), r: s('r'), p: s('p'), t: turn };
};
/** The map's position without the piece to place (-1). */
export const mapBase = (m: EndingMap): RookPos => at(m.set, m.turn);
export const casePos = (c: EndingCase): RookPos => at(c.set, c.turn);
export const mapById = (id: string) => ENDING_MAPS.find((m) => m.id === id);
