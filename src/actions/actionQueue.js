import { normalizeStr } from '../ai/textUtils.js';
import {
  inferActionFromText,
  inferActionModifier,
  parseTargetSurfaceKind,
  parseActionToken,
  validateAction,
} from '../ai/actionParser.js';

export const MAX_PLAN_STEPS = 3;

const CLAUSE_SPLIT_RE = /\s*(?:,\s*(?:e\s+)?(?:depois|em seguida|entao|ai)?|\b(?:e\s+depois|depois|em seguida|e\s+entao|entao)\b|\s+e\s+)\s*/i;

/**
 * Parses compound Portuguese commands like "pula e acena" or
 * "coloca a bola no banco e depois senta no banco" into an ordered list of up to 3 steps.
 * Returns [] if fewer than 2 distinct executable actions are found (single actions stay on normal path).
 */
export function parseActionPlanFromText(rawText = '', sceneContext = {}) {
  const raw = String(rawText || '').trim();
  const norm = normalizeStr(raw);
  if (!norm) return [];

  // Keep combined stack+count ("empilha e conta em voz alta") as a single composable stack_blocks|count action
  if (
    /\bempilh\w*\b/.test(norm) &&
    /\b(conta|conte|contar|contando)\b/.test(norm) &&
    !/\b(depois|em seguida)\b/.test(norm)
  ) {
    return [];
  }

  const clauses = norm
    .split(CLAUSE_SPLIT_RE)
    .map((c) => c.trim())
    .filter((c) => c.length >= 2);

  if (clauses.length < 2) return [];

  const steps = [];
  for (const clause of clauses) {
    if (steps.length >= MAX_PLAN_STEPS) break;
    const action = inferActionFromText(clause, sceneContext, false, clause);
    if (!action) continue;
    const surface = action === 'place_ball_on_surface' ? parseTargetSurfaceKind(clause) : null;
    const mod = inferActionModifier(action, clause);
    const actionArg = surface || mod || null;
    const prev = steps[steps.length - 1];
    if (prev && prev.action === action && prev.actionArg === actionArg) continue;
    steps.push({ action, actionArg });
  }

  return steps.length >= 2 ? steps : [];
}

/**
 * Normalizes and validates an LLM-emitted plan array (`[{ action, actionArg }]`) into up to MAX_PLAN_STEPS steps.
 */
export function sanitizeActionPlan(rawPlan, sceneContext = {}) {
  if (!Array.isArray(rawPlan) || rawPlan.length === 0) return [];
  const out = [];
  for (const item of rawPlan) {
    if (out.length >= MAX_PLAN_STEPS) break;
    if (!item || typeof item !== 'object') continue;
    const canonical = parseActionToken(item.action);
    if (!canonical) continue;
    const arg = item.actionArg != null ? String(item.actionArg).trim() || null : null;
    const check = validateAction(canonical, arg, sceneContext);
    if (!check.ok) continue;
    const prev = out[out.length - 1];
    if (prev && prev.action === check.action && prev.actionArg === check.actionArg) continue;
    out.push({ action: check.action, actionArg: check.actionArg });
  }
  return out;
}

/**
 * Lightweight, sequence-safe multi-step action queue.
 * Runs each step sequentially via `runStep(step, seq)` and waits until `isStepDone()` returns true
 * (or `maxStepMs` elapses) before dispatching the next step. Calling `clear()` or changing `seq`
 * immediately aborts remaining steps.
 */
export function createActionQueue({
  getSeq,
  schedule,
  isStepDone,
  runStep,
  pollMs = 260,
  settleDelayMs = 420,
  maxStepMs = 18000,
  onPlanComplete = null,
} = {}) {
  let pending = [];
  let queueSeq = -1;
  let running = false;

  const clear = () => {
    pending = [];
    queueSeq = -1;
    running = false;
  };

  const enqueue = (steps = [], seq = getSeq()) => {
    clear();
    if (!Array.isArray(steps) || steps.length === 0) return false;
    pending = steps.slice(0, MAX_PLAN_STEPS).map((s) => ({
      action: s.action,
      actionArg: s.actionArg ?? null,
      moveTo: s.moveTo ?? null,
    }));
    queueSeq = seq;
    running = true;
    dispatchNext(0);
    return true;
  };

  const dispatchNext = (stepIndex) => {
    if (!running || queueSeq !== getSeq()) {
      clear();
      return;
    }
    if (pending.length === 0) {
      const doneSeq = queueSeq;
      clear();
      if (typeof onPlanComplete === 'function') onPlanComplete(doneSeq);
      return;
    }

    const step = pending.shift();
    const stepStartedAt = Date.now();
    runStep(step, queueSeq, stepIndex);

    if (pending.length === 0) {
      const doneSeq = queueSeq;
      running = false;
      queueSeq = -1;
      if (typeof onPlanComplete === 'function') onPlanComplete(doneSeq);
      return;
    }

    const waitUntilDone = () => {
      if (!running || queueSeq !== getSeq()) {
        clear();
        return;
      }
      const elapsed = Date.now() - stepStartedAt;
      const done = (typeof isStepDone === 'function' && isStepDone(step, elapsed)) || elapsed >= maxStepMs;
      if (done) {
        schedule(() => dispatchNext(stepIndex + 1), settleDelayMs, queueSeq);
      } else {
        schedule(waitUntilDone, pollMs, queueSeq);
      }
    };

    schedule(waitUntilDone, Math.max(pollMs, settleDelayMs), queueSeq);
  };

  return {
    enqueue,
    clear,
    isRunning: () => running,
    remainingCount: () => pending.length,
  };
}
