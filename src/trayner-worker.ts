/**
 * Trayner's look-ahead in the endings (shared/tenacity.ts), away from the screen so that the board never stops.
 * In: `{ tables }`, the referee's tables of some pawn squares (once each); `{ id, P, seen, ms }`, a position to answer.
 * Out: `{ id, from, to, easy }` (`easy`: see `isEasy`), or `{ id, error }`.
 */
import { referee, type RookPos, type RookTables } from '../shared/rookEnding';
import { isEasy, tenacity } from '../shared/tenacity';

type Ask = { tables: RookTables } | { id: number; P: RookPos; seen: Record<string, number>; ms: number };
const T: RookTables = {}, mind = tenacity(T, referee(T));

self.onmessage = (e: MessageEvent<Ask>) => {
  const a = e.data;
  if ('tables' in a) { Object.assign(T, a.tables); return; }
  try {
    const m = mind.best(a.P, a.seen, a.ms);
    self.postMessage({ id: a.id, from: m?.from ?? -1, to: m?.to ?? -1, easy: !!m && isEasy(mind, a.P, m) });
  } catch (err) { self.postMessage({ id: a.id, error: String(err) }); }
};
