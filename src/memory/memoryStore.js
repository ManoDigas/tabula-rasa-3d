export function readJsonStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback();
  } catch {
    return fallback();
  }
}

export function writeJsonStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function loadMemoryState(key, fallback) {
  const parsed = readJsonStorage(key, fallback);
  if (!parsed || typeof parsed !== 'object') return fallback();
  const memory = { ...fallback(), ...parsed };
  if (!Array.isArray(memory.episodes) || memory.episodes.length === 0) memory.episodes = fallback().episodes;
  for (const field of ['innerThoughts', 'letters', 'userFacts', 'recentTopics']) {
    if (!Array.isArray(memory[field])) memory[field] = [];
  }
  if (!memory.gameStats || typeof memory.gameStats !== 'object') memory.gameStats = { playerWins: 0, aiWins: 0, draws: 0 };
  memory.gameStats = {
    playerWins: Number(memory.gameStats.playerWins) || 0,
    aiWins: Number(memory.gameStats.aiWins) || 0,
    draws: Number(memory.gameStats.draws) || 0,
  };
  if (!memory.knownObjects || typeof memory.knownObjects !== 'object') memory.knownObjects = {};
  if (typeof memory.lastKnownCount !== 'number') memory.lastKnownCount = null;
  if (typeof memory.longMemorySummary !== 'string') memory.longMemorySummary = '';
  return memory;
}

export function saveMemoryState(key, memory) {
  memory.lastVisitAt = Date.now();
  return writeJsonStorage(key, memory);
}

export function loadSettingsState(key, fallback) {
  return { ...fallback(), ...readJsonStorage(key, fallback) };
}

export function saveSettingsState(key, settings) {
  return writeJsonStorage(key, settings);
}