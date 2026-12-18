// Forja: a line's heat from the attempts Progreso keeps.
import { FORJA, forjaChange, heatOf, hotKeys, temperedToday } from '../shared/forja';
import { addAttempts, type Attempt, type AttemptLog } from '../shared/netero';

let ok = 0, failed = 0;
function check(c: boolean, name: string) { if (c) ok++; else { failed++; console.log('FAIL', name); } }

const F = (d: string, p?: number): Attempt => ({ d, ok: 0, ...(p !== undefined ? { p } : {}) });
const C = (d: string): Attempt => ({ d, ok: 1 });

check(heatOf(undefined).heat === 0 && heatOf([]).forged === false && heatOf([]).burnsAt === null, 'no attempts: cold');
check(heatOf([C('2026-12-01'), C('2026-12-02')]).heat === 0 && !heatOf([C('2026-12-01')]).forged, 'only clean: cold, never forged (it was never hot)');
let h = heatOf([F('2026-12-01', 9)]);
check(h.heat === 1 && h.cleanDays === 0 && h.burnsAt === 9 && h.lastFail === '2026-12-01', 'one failure: one ember, where it burns');
h = heatOf([F('2026-12-01'), F('2026-12-02'), F('2026-12-03'), F('2026-12-04')]);
check(h.heat === FORJA.maxHeat, 'at most 3 embers');
h = heatOf([F('2026-12-01', 5), C('2026-12-02'), C('2026-12-02'), C('2026-12-03')]);
check(h.heat === 1 && h.cleanDays === 2, 'clean days count once per day');
h = heatOf([F('2026-12-01', 5), C('2026-12-01'), C('2026-12-02'), C('2026-12-03')]);
check(h.heat === 0 && h.forged && h.cleanDays === 0, 'three clean days forge it (the day of the failure counts, once)');
h = heatOf([F('2026-12-01'), F('2026-12-01'), C('2026-12-02'), C('2026-12-03'), C('2026-12-04')]);
check(h.forged && h.heat === 0, 'forged whatever its embers');
h = heatOf([F('2026-12-01'), C('2026-12-02'), C('2026-12-03'), F('2026-12-04', 7), C('2026-12-05')]);
check(h.heat === 2 && h.cleanDays === 1 && h.lastFail === '2026-12-04', 'a failure sets the clean days back to 0, and the embers stay');
h = heatOf([F('2026-12-01'), C('2026-12-02'), C('2026-12-03'), C('2026-12-04'), F('2026-12-10')]);
check(h.heat === 1 && !h.forged, 'a forged line that fails again is hot again, from one ember');
h = heatOf([F('2026-12-01', 4), F('2026-12-02', 9), F('2026-12-03', 9), F('2026-12-04', 4)]);
check(h.burnsAt === 4, 'where it burns: the ply that fails most, the latest on a tie');
h = heatOf([F('2026-12-01', 4), F('2026-12-02', 9), F('2026-12-03', 9)]);
check(h.burnsAt === 9, 'where it burns: the most frequent');
check(heatOf([F('2026-12-01')]).burnsAt === null, 'a failure without its ply (older apps): no place');

/* ---------- the hot lines, hottest first ---------- */
const log: AttemptLog = {
  a: [F('2026-12-01')],
  b: [F('2026-12-01'), F('2026-12-02')],
  c: [C('2026-12-01')],
  d: [F('2026-12-05')],
  e: [F('2026-12-01'), C('2026-12-02'), C('2026-12-03'), C('2026-12-04')],
};
check(hotKeys(log).join() === 'b,d,a', 'hot lines: more embers first, then the latest failure; cold and forged out');
check(hotKeys(null).length === 0 && hotKeys({}).length === 0, 'no log: none');

/* ---------- what a session did ---------- */
const before: AttemptLog = {
  x: [F('2026-12-01')],                                   // hot, 0 clean days
  y: [F('2026-12-01'), C('2026-12-02'), C('2026-12-03')],  // hot, 2 clean days
  z: [C('2026-12-01')],                                   // cold
  w: [F('2026-12-01'), F('2026-12-02'), F('2026-12-03')],  // 3 embers
};
const after = addAttempts(before, [
  { k: 'x', a: C('2026-12-10') }, { k: 'y', a: C('2026-12-10') }, { k: 'z', a: F('2026-12-10', 3) }, { k: 'w', a: F('2026-12-10', 3) }, { k: 'v', a: C('2026-12-10') },
]);
const ch = forjaChange(before, after, ['x', 'y', 'z', 'w', 'v']);
check(ch.cooled.join() === 'x', 'cooled: a clean day toward forging');
check(ch.forged.join() === 'y', 'forged: the third clean day');
check(ch.heated.join() === 'z,w', 'heated: a new failure, also at 3 embers already');
check(forjaChange(before, before, ['x', 'y']).heated.length + forjaChange(before, before, ['x', 'y']).cooled.length === 0, 'nothing new: no change');

// tempered today: its latest attempt came out clean today (a failure after it, or a clean one on another day, no)
const T = '2026-12-18';
check(temperedToday([{ d: T, ok: 0 }, { d: T, ok: 1 }], T), 'tempered today: failed, then clean, today');
check(!temperedToday([{ d: T, ok: 1 }, { d: T, ok: 0 }], T), 'not tempered: the latest attempt today failed');
check(!temperedToday([{ d: '2026-12-17', ok: 1 }], T) && !temperedToday(undefined, T) && !temperedToday([], T), 'not tempered: clean yesterday, or no attempts');
check(FORJA.session === 10, 'a Forja session takes up to 10 lines');

console.log(`forja: ${ok} ok, ${failed} failed`);
if (failed) process.exit(1);
