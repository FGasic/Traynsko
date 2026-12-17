// Progreso (fase 2): the clock of a line, its states and the Dominio.
import { lastClean, type Attempt } from '../shared/netero';
import { PROGRESS, clockDay, dayOf, daysSince, dominio, lineState, type Rated } from '../shared/progress';

let ok = 0, bad = 0;
const check = (cond: boolean, msg: string) => { if (cond) ok++; else { bad++; console.log('FAIL', msg); } };
const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) < eps;

/** The day `n` days after 2026-12-17. */
const plus = (n: number) => new Date(Date.UTC(2026, 11, 17 + n)).toISOString().slice(0, 10);
const TODAY = plus(0);

/* ---------- the clock ---------- */
check(dayOf('2026-12-17T21:14:50.123Z') === '2026-12-17', 'the day of an ISO date');
check(clockDay() === null && clockDay(null, undefined) === null, 'no day: no clock');
check(clockDay('2026-12-01', null, '2026-12-10', '2026-11-30') === '2026-12-10', 'the clock is the latest day');
check(clockDay('2026-02-30', '2026-12-01') === '2026-12-01', 'an impossible day is ignored');
check(clockDay('garbage') === null, 'text is not a day');
const attempts: Attempt[] = [{ d: '2026-12-01', ok: 1 }, { d: '2026-12-05', ok: 0, p: 7 }];
check(clockDay(lastClean(attempts), dayOf('2026-12-03T10:00:00Z')) === '2026-12-03', 'the emblem can be later than the attempts log (older medals), and a failure does not reset it');
check(daysSince('2026-12-10', '2026-12-17') === 7 && daysSince('2026-12-18', '2026-12-17') === 0, 'days since: never negative');

/* ---------- states, at the edges of each threshold ---------- */
check(lineState(null, TODAY) === null, 'never won: no state');
check(lineState('2026-12-17', 'x') === null, 'a bad today: no state');
check(lineState(plus(0), TODAY) === 'dominated', 'today: dominated');
check(lineState(plus(-PROGRESS.coldDays), TODAY) === 'dominated', `${PROGRESS.coldDays} days: still dominated`);
check(lineState(plus(-PROGRESS.coldDays - 1), TODAY) === 'cold', `${PROGRESS.coldDays + 1} days: cold`);
check(lineState(plus(-PROGRESS.reviewDays), TODAY) === 'cold', `${PROGRESS.reviewDays} days: still cold`);
check(lineState(plus(-PROGRESS.reviewDays - 1), TODAY) === 'review', `${PROGRESS.reviewDays + 1} days: to review`);
check(lineState(plus(-400), TODAY) === 'review', 'a year: to review');
check(lineState(plus(1), TODAY) === 'dominated', 'a device a day ahead: dominated');
check(PROGRESS.coldDays < PROGRESS.reviewDays && PROGRESS.reviewDays === 90, 'three months to review');

/* ---------- the Dominio ---------- */
const L = (state: Rated['state'], share: number | null): Rated => ({ state, share });
let d = dominio([]);
check(d.value === 0 && d.cold === 0 && !d.weighted && d.counts.total === 0, 'empty repertoire: zero');

// weights add up to 1 within a colour; the Dominio is the weight mastered
d = dominio([L('dominated', 0.5), L('cold', 0.2), L('review', 0.2), L(null, 0.1)]);
check(d.weighted && near(d.value, 0.5) && near(d.cold, 0.2), 'weighted: the share of what is dominated and what went cold');
check(d.counts.dominated === 1 && d.counts.cold === 1 && d.counts.review === 1 && d.counts.rest === 1 && d.counts.total === 4, 'the lines by state');

// the heaviest line decides: one line of 90 % dominated beats nine of 1 %
d = dominio([L('dominated', 0.9), ...Array.from({ length: 9 }, () => L(null, 0.1 / 9))]);
check(near(d.value, 0.9), 'one heavy line weighs more than nine light ones');
d = dominio([L(null, 0.9), ...Array.from({ length: 9 }, () => L('dominated', 0.1 / 9))]);
check(near(d.value, 0.1), 'and the other way round');

// two colours: the shares add up to 2, and the Dominio is still a fraction of the whole
d = dominio([L('dominated', 0.5), L(null, 0.5), L('dominated', 1)]);
check(near(d.value, 1.5 / 2), 'two colours: weight over the total weight');

// a line out of the analysis carries no weight, while others have one
d = dominio([L('dominated', 1), L('review', null)]);
check(d.weighted && near(d.value, 1) && d.counts.review === 1, 'a line without a weight carries none');

// never depurated: every line weighs the same
d = dominio([L('dominated', null), L('dominated', null), L('cold', null), L(null, null)]);
check(!d.weighted && near(d.value, 0.5) && near(d.cold, 0.25), 'without weights, every line weighs the same');

// weights of zero or NaN are not weights
d = dominio([L('dominated', 0), L('cold', NaN)]);
check(!d.weighted && near(d.value, 0.5), 'zero or NaN weights count as none');
d = dominio([L(null, 1), L(null, 0)]);
check(d.value === 0 && d.cold === 0, 'nothing won: zero');

console.log(`progress: ${ok} ok, ${bad} failed`);
process.exit(bad ? 1 : 0);
