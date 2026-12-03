/**
 * Cancellable sequence timer scheduler for 3D character action chains.
 * Ensures every pending timeout is genuinely cleared via clearTimeout when
 * cancelAll() is invoked, preventing zombie timers and overlapping animations.
 */
export function createSequenceScheduler({
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
} = {}) {
  let seq = 0;
  const pending = new Set();

  function getSeq() {
    return seq;
  }

  function schedule(delayMs, fn, expectedSeq = seq) {
    if (typeof fn !== 'function') return null;
    if (expectedSeq !== seq) return null;

    const handle = setTimer(() => {
      pending.delete(handle);
      if (expectedSeq !== seq) return;
      fn();
    }, Math.max(0, Number(delayMs) || 0));

    pending.add(handle);
    return handle;
  }

  function cancel(handle) {
    if (handle == null) return false;
    if (!pending.has(handle)) return false;
    pending.delete(handle);
    clearTimer(handle);
    return true;
  }

  function cancelAll() {
    seq += 1;
    for (const handle of pending) {
      clearTimer(handle);
    }
    pending.clear();
    return seq;
  }

  function pendingCount() {
    return pending.size;
  }

  return {
    getSeq,
    schedule,
    cancel,
    cancelAll,
    pendingCount,
  };
}
