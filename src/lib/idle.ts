/**
 * Runs `tasks` one after another in idle time, as many per slice as fit (a few milliseconds each), so a long job
 * never blocks a tap; returns a function that stops it.
 */
export function idleTasks(tasks: (() => void)[]): () => void {
  let i = 0, stop = false, cancel = () => {};
  const w = window as Window & { requestIdleCallback?: (cb: (d: { timeRemaining(): number }) => void, o?: { timeout: number }) => number };
  const step = (d?: { timeRemaining(): number }) => {
    if (stop) return;
    const until = performance.now() + 8;
    do { try { tasks[i++](); } catch { /* one task failing must not stop the rest */ } }
    while (i < tasks.length && !stop && (d ? d.timeRemaining() > 4 : performance.now() < until));
    if (i < tasks.length && !stop) cancel = next();
  };
  const next = () => {
    if (w.requestIdleCallback) { const id = w.requestIdleCallback(step, { timeout: 1000 }); return () => (window as any).cancelIdleCallback?.(id); }
    const id = setTimeout(() => step(), 16);
    return () => clearTimeout(id);
  };
  if (tasks.length) cancel = next();
  return () => { stop = true; cancel(); };
}
