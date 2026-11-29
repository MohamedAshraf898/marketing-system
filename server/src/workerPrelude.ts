// Imported first by worker.ts. Workers forbid starting timers while the script loads (global scope), but some
// middleware starts one when it is created (express-rate-limit's cleanup interval). Timers created during start-up
// are held here and started on the first request, so the whole app can still be loaded at start-up, where its
// CPU time does not count against a request.
type Pending = { kind: 'interval' | 'timeout'; fn: (...a: unknown[]) => void; ms?: number; args: unknown[]; real?: unknown; cleared?: boolean };

const realSetInterval = globalThis.setInterval;
const realSetTimeout = globalThis.setTimeout;
const pending: Pending[] = [];
let started = false;

function deferred(kind: Pending['kind']) {
  return (fn: (...a: unknown[]) => void, ms?: number, ...args: unknown[]) => {
    const p: Pending = { kind, fn, ms, args };
    pending.push(p);
    // what callers do with a Node timer: unref/ref/hasRef, clear via clearInterval (handled below)
    const handle = { __deferred: p, unref: () => handle, ref: () => handle, hasRef: () => false, [Symbol.toPrimitive]: () => 0 };
    return handle as unknown as ReturnType<typeof setInterval>;
  };
}

const realClearInterval = globalThis.clearInterval;
const realClearTimeout = globalThis.clearTimeout;
const unwrap = (h: unknown) => {
  const p = (h as { __deferred?: Pending } | undefined)?.__deferred;
  if (!p) return h;
  p.cleared = true;
  return p.real;
};

globalThis.setInterval = deferred('interval') as unknown as typeof setInterval;
globalThis.setTimeout = deferred('timeout') as unknown as typeof setTimeout;
globalThis.clearInterval = ((h: unknown) => realClearInterval(unwrap(h) as never)) as typeof clearInterval;
globalThis.clearTimeout = ((h: unknown) => realClearTimeout(unwrap(h) as never)) as typeof clearTimeout;

/** Called at the start of every request: restores the real timers and starts the held ones (once). */
export function startDeferredTimers(): void {
  if (started) return;
  started = true;
  globalThis.setInterval = realSetInterval;
  globalThis.setTimeout = realSetTimeout;
  for (const p of pending) {
    if (p.cleared) continue;
    p.real = p.kind === 'interval' ? realSetInterval(p.fn, p.ms, ...p.args) : realSetTimeout(p.fn, p.ms, ...p.args);
  }
  pending.length = 0;
}
