export function normalizeGeminiModelName(modelName) {
  const cleaned = String(modelName || '')
    .trim()
    .replace(/^models\//i, '');
  return cleaned || 'gemini-3.5-flash-lite';
}

export function buildGeminiGenerationConfig(modelName, maxOutputTokens, temperature = 0.85) {
  const normalized = normalizeGeminiModelName(modelName);
  const config = {
    temperature,
    maxOutputTokens,
    responseMimeType: 'application/json',
  };
  // Keep reasoning overhead minimal on Flash models so maxOutputTokens isn't consumed by hidden traces:
  // Gemini 3.x Flash uses semantic thinkingLevel ('MINIMAL'); legacy Gemini 2.5 Flash uses thinkingBudget: 0.
  if (/gemini-3(\.\d+)?-flash/i.test(normalized)) {
    config.thinkingConfig = { thinkingLevel: 'MINIMAL' };
  } else if (/gemini-2\.5-flash/i.test(normalized)) {
    config.thinkingConfig = { thinkingBudget: 0 };
  }
  return config;
}

export function extractGeminiResponseText(data) {
  const parts = data?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .filter((p) => p && !p.thought && typeof p.text === 'string')
    .map((p) => p.text)
    .join('');
}

export async function readGeminiErrorDetail(res) {
  let detail = `HTTP ${res.status}`;
  try {
    let errJson = null;
    let rawText = '';
    if (typeof res.text === 'function') {
      rawText = String((await res.text()) || '').trim();
      if (rawText) {
        try {
          errJson = JSON.parse(rawText);
        } catch {
          // Non-JSON payload (e.g. proxy HTML/text error)
        }
      }
    } else if (typeof res.json === 'function') {
      errJson = await res.json();
    }

    const msg = errJson?.error?.message || errJson?.message;
    if (msg) {
      detail = `HTTP ${res.status}: ${msg}`;
    } else if (rawText) {
      detail = `HTTP ${res.status}: ${rawText.replace(/\s+/g, ' ').slice(0, 140)}`;
    }
  } catch {
    // Ignore unreadable error payloads
  }
  return detail;
}
