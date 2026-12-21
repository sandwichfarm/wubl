/**
 * At most one run per `ms`, and never one before the last was taken: a busy studio gets fewer patches, not a queue of
 * them. The first run is immediate and the last is never dropped.
 */
export function paced(ms: number, run: () => unknown) {
  let busy = false, again = false, stopped = false;
  const go = async () => {
    busy = true; again = false;
    try { await Promise.all([run(), new Promise((r) => setTimeout(r, ms))]); } catch { /* the other side is gone */ }
    busy = false;
    if (again && !stopped) void go();
  };
  return Object.assign(() => { if (stopped) return; if (busy) again = true; else void go(); }, { stop: () => { stopped = true; } });
}
/** A subscription's promise: it ends when it is stopped or replaced, and its callback is let go then. */
export function until(): { ended: Promise<void>; end: () => void } {
  let end!: () => void;
  return { ended: new Promise<void>((r) => { end = r; }), end };
}
