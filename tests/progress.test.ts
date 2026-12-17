// Progreso: the clock of a line, its states and the Dominio (fase 2); the trend, the Level and the calendar (fase 3).
import { lastClean, type Attempt, type SessionEntry } from '../shared/netero';
import { CAMPAIGN, addDays, bumpCampaignStreak, truceDays, type CampaignEntry, type CampaignState, type Streak } from '../shared/campaign';
import { PROGRESS, calendarDays, chartMissing, clockDay, comparable, dayOf, daysSince, dominio, dueKeys, habitCounts, habitDays, levelTrend, lineClock, lineState, timedPoints, trendPoints, trendScopes, type Rated } from '../shared/progress';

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

/* ============================ fase 3 ============================ */

/* ---------- the trend of a scope ---------- */
const W = { kind: 'world' as const, id: 'w1' }, R1 = { kind: 'rep' as const, id: 'r1' };
const S = (day: string, nota: number, over: Partial<SessionEntry> = {}): SessionEntry => ({
  day, at: `${day}T10:00:00.000Z`, mode: 'full', scope: W, fp: 'A', device: 'pc', nota, precision: 0.9, ritmo: nota / 90, fails: 1, lines: 10, totalMs: 1000, ...over,
});
const log: SessionEntry[] = [
  S('2026-12-01', 40), S('2026-12-02', 55, { device: 'movil' }), S('2026-12-03', 50), S('2026-12-04', 60, { scope: R1 }),
  S('2026-12-05', 70, { fp: 'B' }), S('2026-12-06', 65, { fp: 'B', device: 'movil' }), S('2026-12-07', 80, { fp: 'B' }),
  { ...S('2026-12-08', 99), scope: undefined, fp: undefined, mode: 'errors' },   // practice: no scope, never counts
];
check(trendScopes(log).map((x) => `${x.kind}:${x.id}`).join() === 'world:w1,rep:r1', 'scopes: the ones with sessions that count, in order');
check(trendScopes([]).length === 0, 'no sessions: no scopes');

let tp = trendPoints(log, W);
check(tp.length === 6 && tp.every((p) => p.nota !== 99 && p.nota !== 60), 'only the sessions of this scope that could set a record');
check(tp.map((p) => p.record).join() === 'true,true,false,true,false,true', 'records: strictly higher than any earlier of the same content (a new content starts again)');
check(tp.map((p) => p.change).join() === 'false,false,false,true,false,false', 'the content changes once: marked at the first point of the new one');
check(tp[0].change === false, 'the first point never marks a change');

tp = trendPoints(log, W, 'movil');
check(tp.length === 2 && tp.map((p) => p.nota).join() === '55,65', 'one device only');
check(tp[0].record === true && tp[1].record === false, 'a record stays decided across devices: 65 is no record because 70 came first on the other device');
check(tp[1].change === true, 'a content change is also marked in a filtered series');
tp = trendPoints(log, W, 'pc');
check(tp.map((p) => p.nota).join() === '40,50,70,80', 'the other device');

tp = trendPoints(log, R1);
check(tp.length === 1 && tp[0].record === true, 'a chapter has its own series');
// the same content in two scopes of one kind shares its record (as the server keeps it)
const share = [S('2026-12-01', 50, { scope: R1, fp: 'Z' }), S('2026-12-02', 45, { scope: { kind: 'rep', id: 'r2' }, fp: 'Z' })];
check(trendPoints(share, { kind: 'rep', id: 'r2' })[0].record === false, 'same content, same kind: the record is shared');
check(trendPoints(log, { kind: 'rep', id: 'nope' }).length === 0, 'an unknown scope: nothing');
check(trendPoints([S('2026-02-30', 50)], W).length === 0, 'an impossible day is not drawn');
check(chartMissing(0) === 3 && chartMissing(2) === 1 && chartMissing(3) === 0 && chartMissing(9) === 0, 'sessions still needed for a chart');

/* ---------- the Level of the Campaign ---------- */
const E = (day: string, level: number, result: 'win' | 'draw' | 'loss', counted = true): CampaignEntry => ({
  day, level, after: result === 'win' ? level + 50 : result === 'loss' ? level - 50 : level, result, rival: 'GM X', nota: 80, counted, moves: 40,
});
check(levelTrend(null, 120) === null && levelTrend({ level: 2000, start: 2000, max: 2000, lastDay: '', history: [] }, 120) === null, 'no games: no chart');
const camp: CampaignState = { level: 2050, start: 2000, max: 2100, lastDay: '2026-12-04', history: [E('2026-12-01', 2000, 'win'), E('2026-12-02', 2050, 'win'), E('2026-12-03', 2100, 'loss'), E('2026-12-04', 2050, 'draw')] };
const lt = levelTrend(camp, 120)!;
check(lt.points.map((p) => p.level).join() === '2000,2050,2100,2050,2050', 'the Level before the first game, then after each');
check(lt.points[0].result === null && lt.points[4].result === 'draw', 'the first point has no result');
check(lt.start === 2000 && lt.max === 2100 && !lt.truncated && lt.last.length === 4, 'start, maximum, complete history');
const many: CampaignState = { ...camp, history: Array.from({ length: 12 }, (_, i) => E(plus(i - 20), 2000, 'draw')) };
check(levelTrend(many, 120)!.last.length === 10 && levelTrend(many, 12)!.truncated && !levelTrend(many, 13)!.truncated, 'the last ten games, and whether the history was cut');

/* ---------- the streak keeps its days and the ones a truce saved ---------- */
let sk = bumpCampaignStreak(null, '2026-11-01').streak;
check(sk.days?.join() === '2026-11-01' && !sk.covered?.length, 'the first day is listed; nothing was saved');
for (let d = 2; d <= 7; d++) sk = bumpCampaignStreak(sk, `2026-11-0${d}`).streak;
check(sk.days?.length === 7 && sk.truces === 1, 'seven days, one truce earned');
sk = bumpCampaignStreak(sk, '2026-11-09').streak;
check(sk.covered?.join() === '2026-11-08' && sk.days?.at(-1) === '2026-11-09' && !sk.days.includes('2026-11-08'), 'the missed day a truce saved is listed, and it does not count as a day of the streak');
const gone = bumpCampaignStreak(sk, '2026-11-12').streak;
check(gone.cur === 1 && gone.covered?.join() === '2026-11-08', 'a broken streak saves nothing');
check(bumpCampaignStreak(sk, '2026-11-09').counted === false, 'the same day again changes nothing');
// the lists are capped
let big: Streak = bumpCampaignStreak(null, '2026-01-01').streak;
for (let i = 1; i < CAMPAIGN.daysMax + 20; i++) big = bumpCampaignStreak(big, addDays('2026-01-01', i)).streak;
check(big.days!.length === CAMPAIGN.daysMax && big.days!.at(-1) === addDays('2026-01-01', CAMPAIGN.daysMax + 19), 'the list of days keeps the latest ones');
// an older streak (saved before Progreso) works
const old: Streak = { cur: 3, best: 5, last: '2026-11-10', truces: 1, rewards: [] };
check(bumpCampaignStreak(old, '2026-11-11').streak.days?.join() === '2026-11-11', 'a streak without the lists starts them');
check(truceDays(old, '2026-11-12').join() === '2026-11-11' && truceDays(old, '2026-11-14').length === 0 && truceDays({ ...old, cur: 0 }, '2026-11-12').length === 0 && truceDays(old, '2026-11-11').length === 0, 'days a truce would cover today: only when it can');

/* ---------- the calendar ---------- */
// 2026-12-17 is a Thursday
const cal = calendarDays('2026-12-17');
check(cal.length === PROGRESS.calendarWeeks * 7, 'twelve weeks of seven days');
check(cal.slice(-7)[0] === '2026-12-14' && cal.slice(-7)[3] === '2026-12-17', 'the last week starts on its Monday and holds today');
check(cal[0] === addDays('2026-12-14', -(PROGRESS.calendarWeeks - 1) * 7), 'the first day is a Monday, eleven weeks before');
check(calendarDays('2026-12-20').slice(-7)[6] === '2026-12-20' && calendarDays('2026-12-14').slice(-7)[0] === '2026-12-14', 'Sunday and Monday close and open their week');
check(calendarDays('garbage').length === 0 && calendarDays('2026-12-17', 1).length === 7, 'a bad day: nothing; one week: seven days');

const stk: Streak = { cur: 4, best: 6, last: '2026-12-16', truces: 1, rewards: [], days: ['2026-12-12', '2026-12-13', '2026-12-16'], covered: ['2026-12-14', '2026-12-15'] };
const hist = [E('2026-12-10', 2000, 'win'), E('2026-12-11', 2050, 'loss', false)];
const prac = [S('2026-12-13', 50), S('2026-12-08', 50), S('2026-12-10', 50)];
let hd = habitDays({ streak: stk, history: hist, sessions: prac, today: '2026-12-17' });
check(hd.get('2026-12-12') === 'streak' && hd.get('2026-12-16') === 'streak' && hd.get('2026-12-10') === 'streak', 'days of the streak, and counted games of this repertoire');
check(hd.get('2026-12-11') === undefined, 'a game that did not count (resigned early) is not a day of the streak');
check(hd.get('2026-12-14') === 'truce' && hd.get('2026-12-15') === 'truce', 'days a truce saved');
check(hd.get('2026-12-13') === 'streak' && hd.get('2026-12-08') === 'practice', 'practice shows only on days with nothing stronger');
check(hd.get('2026-12-17') === undefined, 'a day with nothing: nothing');
// a streak saved before Progreso: its last day shows, and the truce about to be spent shows too
hd = habitDays({ streak: { cur: 3, best: 3, last: '2026-12-15', truces: 1, rewards: [] }, history: [], sessions: [], today: '2026-12-17' });
check(hd.get('2026-12-15') === 'streak' && hd.get('2026-12-16') === 'truce' && hd.size === 2, 'an older streak: its last day, and the day today will cost a truce');
hd = habitDays({ streak: { cur: 3, best: 3, last: '2026-12-10', truces: 1, rewards: [] }, history: [], sessions: [], today: '2026-12-17' });
check(hd.get('2026-12-10') === 'streak' && hd.size === 1, 'too many missed days: broken, no truce shown');
check(habitDays({ streak: null, history: undefined, sessions: undefined, today: '2026-12-17' }).size === 0, 'nothing known: an empty calendar');
const week = calendarDays('2026-12-17', 1);
hd = habitDays({ streak: stk, history: hist, sessions: prac, today: '2026-12-17' });
const hc = habitCounts(hd, week, '2026-12-17');
check(hc.streak === 1 && hc.truce === 2 && hc.practice === 0, 'counts for the week of the 14th: the 16th adds, the 14th and 15th were saved by truces');
check(habitCounts(hd, week, '2026-12-14').streak === 0 && habitCounts(hd, week, '2026-12-14').truce === 1, 'days after today are not counted');

/* ============================ repasar, frías y comparar intentos ============================ */

/* ---------- a won line's clock, and the lines due ---------- */
check(lineClock(null, [{ d: '2026-12-10', ok: 1 }]) === null, 'no emblem for the line as it is: no clock, whatever its attempts');
check(lineClock('2026-11-01T10:00:00Z', undefined) === '2026-11-01', 'only the emblem: its day');
check(lineClock('2026-11-01T10:00:00Z', [{ d: '2026-12-01', ok: 1 }, { d: '2026-12-09', ok: 0, p: 3 }]) === '2026-12-01', 'the latest clean attempt, a failure does not count');
const dk = dueKeys([
  { key: 'dom', clock: plus(-5) }, { key: 'cold1', clock: plus(-40) }, { key: 'rev', clock: plus(-200) }, { key: 'none', clock: null },
  { key: 'cold2', clock: plus(-60) }, { key: 'rev2', clock: plus(-120) }, { key: 'cold1', clock: plus(-40) },
], TODAY);
check(dk.join() === 'rev,rev2,cold2,cold1', 'due: to review and cold, the longest without a clean attempt first; dominated and never won stay out; once each');
check(dueKeys([{ key: 'a', clock: plus(-PROGRESS.coldDays) }, { key: 'b', clock: plus(-PROGRESS.coldDays - 1) }], TODAY).join() === 'b', 'due: from the first cold day');
check(dueKeys([{ key: 'x', clock: plus(-50) }, { key: 'y', clock: plus(-50) }], TODAY).join() === 'x,y', 'due: the same day keeps the order given');

/* ---------- the time per move in the trend ---------- */
const T = (day: string, nota: number, meanMs: number | undefined, over: Partial<SessionEntry> = {}) => S(day, nota, { ...(meanMs === undefined ? {} : { meanMs }), ...over });
const tlog = [T('2026-12-01', 60, undefined), T('2026-12-02', 70, 1800), T('2026-12-03', 72, 1500), T('2026-12-04', 71, 1600), T('2026-12-05', 80, 1200, { fp: 'B' }), T('2026-12-06', 80, 1400, { fp: 'B' })];
let tq = trendPoints(tlog, W);
check(tq[0].meanMs === null && tq[1].meanMs === 1800, 'an older session has no time per move');
check(tq.map((p) => p.fastest).join() === 'false,true,true,false,true,false', 'fastest: strictly quicker than any earlier of the same content (a new content starts again)');
const tt = timedPoints(tq);
check(tt.length === 5 && tt[0].meanMs === 1800, 'the time chart leaves out sessions without a time');
check(tt.map((p) => p.change).join() === 'false,false,false,true,false', 'content changes are marked again among the timed points');
check(timedPoints([]).length === 0, 'no points: none');
// the R that saturates: two sessions under 2 s per move have the same R, not the same time
check(tq[2].ritmo !== undefined && tt[1].meanMs! < tt[0].meanMs!, 'the time keeps going down where R no longer shows it');
check(trendPoints([T('2026-12-01', 60, NaN)], W)[0].meanMs === null && trendPoints([T('2026-12-01', 60, -5)], W)[0].meanMs === null, 'a broken time is no time');

/* ---------- the sessions to compare one with ---------- */
const clog = [
  T('2026-12-01', 50, 2000), T('2026-12-02', 55, 1900, { device: 'movil' }), T('2026-12-03', 60, 1800), T('2026-12-04', 99, 900, { scope: R1 }),
  T('2026-12-05', 65, 1700, { fp: 'B' }), T('2026-12-06', 70, 1600), { ...T('2026-12-07', 99, 500), scope: undefined, fp: undefined },
];
const me = clog[5];
const cmp = comparable(clog, me);
check(cmp.map((s) => s.nota).join() === '50,60,70', 'compare: same scope, same content, same device; the session itself last');
check(comparable(clog, clog[1]).map((s) => s.nota).join() === '55', 'compare: the phone with the phone');
check(comparable(clog, clog[4]).map((s) => s.nota).join() === '65', 'compare: another content is another series');
check(comparable(clog, clog[6]).length === 0, 'compare: practice has nothing to compare with');
check(comparable(clog, me, 2).map((s) => s.nota).join() === '60,70', 'compare: the latest ones only');
const many2 = Array.from({ length: 15 }, (_, i) => T(plus(i - 20), 40 + i, 1500));
check(comparable(many2, many2[14]).length === PROGRESS.compareMax && comparable(many2, many2[14]).at(-1)!.nota === 54, 'compare: at most ten, the newest last');

console.log(`progress: ${ok} ok, ${bad} failed`);
process.exit(bad ? 1 : 0);
