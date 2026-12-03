import { normalizeStr } from '../ai/textUtils.js';
import {
  EMOTION_ENUM,
  MARKER_ENUM,
  MOVE_TO_ENUM,
  CANONICAL_ACTIONS,
  AUTONOMOUS_GOALS,
} from './ollamaSchemas.js';

const VALID_EMOTIONS = new Set(EMOTION_ENUM);
const VALID_MARKERS = new Set(MARKER_ENUM.filter(Boolean));
const VALID_MOVE_TO = new Set(MOVE_TO_ENUM.filter(Boolean));

/**
 * Formats an enum array into a canonical JSON-prompt union string (e.g. `"a" | "b" | null`).
 */
export function formatEnumChoices(values = []) {
  return values.map((v) => (v === null ? 'null' : `"${v}"`)).join(' | ');
}

export function normalizeEmotion(raw, fallback = 'neutral') {
  const val = String(raw || '').trim().toLowerCase();
  return VALID_EMOTIONS.has(val) ? val : fallback;
}

export function normalizeMarker(raw) {
  if (!raw || raw === 'cloud') return null;
  const val = String(raw).trim();
  return VALID_MARKERS.has(val) ? val : null;
}

export function normalizeMoveTo(raw) {
  if (!raw) return null;
  const val = String(raw).trim().toLowerCase();
  return VALID_MOVE_TO.has(val) ? val : null;
}

/**
 * Unified autonomous reflection contract shared by Ollama, Gemini, and OpenAI.
 */
export function normalizeAutonomousResult(parsed, source, { parseAutonomousGoal } = {}) {
  if (!parsed || typeof parsed !== 'object') return null;

  const cleanLower = (val, maxLen = 100) => {
    if (!val || typeof val !== 'string') return null;
    const cleaned = val
      .replace(/\p{Extended_Pictographic}/gu, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
    return cleaned && cleaned !== 'null' && cleaned !== 'nenhuma' && cleaned !== 'nenhum'
      ? cleaned.slice(0, maxLen)
      : null;
  };

  const rawTarget = typeof parsed.target === 'string' ? parsed.target.trim() : null;
  const target =
    rawTarget && !/^(null|none|nenhum|nenhuma)$/i.test(rawTarget) ? rawTarget.slice(0, 48) : null;

  return {
    thought: cleanLower(parsed.thought, 100),
    speech: cleanLower(parsed.speech, 100),
    emotion: normalizeEmotion(parsed.emotion, 'curious'),
    marker: normalizeMarker(parsed.marker),
    goal: typeof parseAutonomousGoal === 'function' ? parseAutonomousGoal(parsed.goal) : parsed.goal || null,
    target,
    source,
  };
}

/**
 * Unified chat safety & schema contract guards applied identically across Ollama, Gemini, and OpenAI.
 */
export function applyUnifiedChatGuards(
  result,
  userText = '',
  { inferredAction = null, memoryGrudge = 0 } = {}
) {
  if (!result || typeof result !== 'object') return result;

  const norm = normalizeStr(userText);
  let emotion = normalizeEmotion(result.emotion, memoryGrudge >= 3 ? 'grudge' : 'neutral');
  let marker = normalizeMarker(result.marker);
  const moveTo = normalizeMoveTo(result.moveTo);
  let action = result.action || null;
  let actionArg = result.actionArg != null ? String(result.actionArg).trim() || null : null;

  // Threat vulnerability guard: threatening to remove her things should never look sassy/neutral
  if (
    /\b(vou tirar|vou apagar|vou sumir|vou remover|tirar a bola|tirar sua bola|tirar suas coisas|apagar tudo|te deixar sozinha)\b/.test(
      norm
    ) &&
    (emotion === 'neutral' || emotion === 'grudge')
  ) {
    emotion = 'worried';
    marker = 'sweat';
  }

  // Action safety guards shared across all providers
  if (action === 'knock_blocks' && inferredAction !== 'knock_blocks') {
    action = null;
    actionArg = null;
  }
  if (
    action === 'turn_away' &&
    inferredAction !== 'turn_away' &&
    emotion !== 'grudge' &&
    memoryGrudge + (Number(result.grudgeDelta) || 0) < 3
  ) {
    action = null;
    actionArg = null;
  }
  if (
    action === 'throw_block_at_camera' &&
    memoryGrudge + (Number(result.grudgeDelta) || 0) < 4 &&
    emotion !== 'grudge'
  ) {
    action = null;
    actionArg = null;
  }

  return {
    ...result,
    emotion,
    marker: marker || (emotion === 'grudge' ? 'anger' : null),
    moveTo,
    action,
    actionArg,
    plan: Array.isArray(result.plan) && result.plan.length >= 2 ? result.plan : null,
  };
}

export { EMOTION_ENUM, MARKER_ENUM, MOVE_TO_ENUM, CANONICAL_ACTIONS, AUTONOMOUS_GOALS };
