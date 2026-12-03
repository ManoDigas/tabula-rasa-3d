const MEMORY_KEY = 'tabula_rasa_memory_v1';
const SETTINGS_KEY = 'tabula_rasa_settings_v1';
const API_USAGE_KEY = 'tabula_rasa_api_usage_v1';

function todayKey() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function defaultMemory() {
  return {
    name: null,
    userName: null,
    knownObjects: {}, // Quietly remembers names if you ever call an object something (zero quizzing!)
    userFacts: [], // Short personal things the user shared naturally (e.g. "gosta de café")
    lastDrawing: null, // { subject, title, at }
    gameStats: { playerWins: 0, aiWins: 0, draws: 0 },
    episodes: [{ text: 'acordou no círculo branco.', emotion: 'neutral', at: Date.now() }],
    innerThoughts: [], // [{ text, emotion, at }]
    lastKnownCount: null,
    letters: [], // [{ sender, body, reaction, receivedAt }]
    mood: 'neutral',
    affection: 0, // -10 .. +20
    grudge: 0, // 0 .. 10
    grudgeReason: null,
    interactions: 0,
    lastVisitAt: Date.now(),
    history: [],
    recentTopics: [], // short conversational context
    pendingQuestion: null,
  };
}

function defaultSettings() {
  return {
    provider: 'offline', // offline | gemini | openai | ollama
    apiKey: '',
    model: 'gemini-3.5-flash-lite',
    ollamaUrl: 'http://localhost:11434',
    ollamaModel: 'gemma3:4b',
    autonomyMode: 'equilibrado', // economico | equilibrado | intenso
  };
}

function normalizeStr(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

export function parseTargetSurfaceKind(normText = '') {
  const s = normalizeStr(normText);
  if (/\b(caixa de correio|correio)\b/.test(s) || (/\bcaixa\b/.test(s) && !/\b(musica|carrossel)\b/.test(s))) {
    return 'mailbox';
  }
  if (/\b(banco|banquinho|madeira|assento)\b/.test(s)) return 'bench';
  if (/\b(pedra|pedras|rocha)\b/.test(s)) return 'rock';
  if (/\b(bloco|blocos|cubo|cubos|torre|pilha)\b/.test(s)) return 'block';
  return null;
}

export class AIBrain {
  constructor() {
    this.memory = this.loadMemory();
    this.settings = this.loadSettings();
    this.apiUsage = this.loadApiUsage();
    this.cloudBackoffUntil = 0;
    this.lastCloudError = null;
    this.recentReplies = [];
  }

  rememberTopic(text, kind = 'conversation') {
    const cleaned = String(text || '').trim().replace(/\s+/g, ' ');
    if (!cleaned) return;
    if (!Array.isArray(this.memory.recentTopics)) this.memory.recentTopics = [];
    this.memory.recentTopics.push({ text: cleaned.slice(0, 180), kind, at: Date.now() });
    if (this.memory.recentTopics.length > 8) this.memory.recentTopics = this.memory.recentTopics.slice(-8);
  }

  getRecentDialogue(limit = 6) {
    return (this.memory.history || []).slice(-limit).filter((item) => item && item.text);
  }

  getConversationFollowUp(norm) {
    // The current user message is already in history; inspect the previous turn.
    const recent = this.getRecentDialogue(7).slice(0, -1);
    const lastUser = [...recent].reverse().find((item) => item.role === 'user');
    if (!lastUser) return null;
    const lastText = normalizeStr(lastUser.text);
    if (/triste|mal|cansad|sozinh|briga|problema|chorei/.test(lastText)) {
      return this.pickFresh([
        'você quer continuar falando disso, ou prefere pensar em outra coisa?',
        'eu ainda fiquei pensando no que você contou. melhorou um pouco?',
        'não precisa explicar tudo de uma vez. eu posso só ficar ouvindo.',
      ]);
    }
    if (/musica|cantar|desenho|jogo|bola|bloco/.test(lastText)) {
      return this.pickFresh([
        'e depois você quer fazer outra coisa comigo?',
        'eu gostei desse assunto. o que você mais gosta nisso?',
        'você sempre fala disso com esse brilho na voz?',
      ]);
    }
    if (norm.includes('continua') || norm.includes('e dai') || norm.includes('e depois')) {
      return this.pickFresh([
        'depois eu fiquei pensando nisso por um tempo.',
        'aí eu olhei em volta. aqui tudo parece parar no mesmo lugar.',
        'não sei explicar direito, mas eu ainda lembro da sensação.',
      ]);
    }
    return null;
  }

  pickFresh(arr) {
    if (!Array.isArray(arr) || arr.length === 0) return null;
    const fresh = arr.filter((item) => {
      const txt = typeof item === 'string' ? item : item?.reply;
      return !txt || !this.recentReplies.includes(txt);
    });
    const pool = fresh.length > 0 ? fresh : arr;
    const chosen = pick(pool);
    const chosenTxt = typeof chosen === 'string' ? chosen : chosen?.reply;
    if (chosenTxt) {
      this.recentReplies.push(chosenTxt);
      if (this.recentReplies.length > 7) this.recentReplies = this.recentReplies.slice(-7);
    }
    return chosen;
  }

  getRelationshipStage() {
    if (this.memory.grudge >= 3) return 'grudge';
    if (this.memory.affection >= 9) return 'close';
    if (this.memory.affection >= 3) return 'warming';
    return 'distant';
  }

  recordUserFactsFromText(rawText) {
    const extracted = extractUserFacts(rawText);
    if (extracted.length === 0) return [];
    const added = [];
    for (const fact of extracted) {
      const normFact = normalizeStr(fact);
      const exists = this.memory.userFacts.some((f) => normalizeStr(f) === normFact);
      if (!exists) {
        this.memory.userFacts.push(fact);
        added.push(fact);
      }
    }
    if (this.memory.userFacts.length > 10) {
      this.memory.userFacts = this.memory.userFacts.slice(-10);
    }
    return added;
  }

  recordDrawing(subject, title) {
    if (!subject) return;
    this.memory.lastDrawing = { subject, title: title || subject, at: Date.now() };
    this.addEpisode(`desenhou ${title || subject} no cavalete.`, 'happy');
    this.saveMemory();
  }

  recordGameResult(status) {
    if (!this.memory.gameStats) {
      this.memory.gameStats = { playerWins: 0, aiWins: 0, draws: 0 };
    }
    if (status === 'player_won') {
      this.memory.gameStats.playerWins += 1;
      this.addEpisode('perdeu uma partida de jogo da velha.', 'grudge');
    } else if (status === 'ai_won') {
      this.memory.gameStats.aiWins += 1;
      this.memory.affection = Math.min(20, this.memory.affection + 1);
      this.addEpisode('ganhou uma partida de jogo da velha.', 'happy');
    } else if (status === 'draw') {
      this.memory.gameStats.draws += 1;
    }
    this.saveMemory();
  }

  loadApiUsage() {
    const today = todayKey();
    const blank = { date: today, chatCalls: 0, autoCalls: 0 };
    try {
      const raw = localStorage.getItem(API_USAGE_KEY);
      if (!raw) return blank;
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.date !== today) return blank;
      return {
        date: today,
        chatCalls: Number(parsed.chatCalls) || 0,
        autoCalls: Number(parsed.autoCalls) || 0,
      };
    } catch {
      return blank;
    }
  }

  saveApiUsage() {
    try {
      localStorage.setItem(API_USAGE_KEY, JSON.stringify(this.apiUsage));
    } catch {
      // Ignore storage quota issues
    }
  }

  recordApiCall(kind = 'chat') {
    const today = todayKey();
    if (this.apiUsage.date !== today) {
      this.apiUsage = { date: today, chatCalls: 0, autoCalls: 0 };
    }
    if (kind === 'auto') this.apiUsage.autoCalls += 1;
    else this.apiUsage.chatCalls += 1;
    this.saveApiUsage();
  }

  getApiUsage() {
    const today = todayKey();
    if (this.apiUsage.date !== today) {
      this.apiUsage = { date: today, chatCalls: 0, autoCalls: 0 };
    }
    return {
      ...this.apiUsage,
      cloudBackoffUntil: this.cloudBackoffUntil,
      lastCloudError: this.lastCloudError,
    };
  }

  triggerCloudBackoff(reason = 'limite temporário da API (429)', minutes = 10) {
    this.cloudBackoffUntil = Date.now() + minutes * 60 * 1000;
    this.lastCloudError = reason;
  }

  loadMemory() {
    try {
      const raw = localStorage.getItem(MEMORY_KEY);
      if (!raw) return defaultMemory();
      const parsed = JSON.parse(raw);
      const mem = { ...defaultMemory(), ...parsed };
      if (!Array.isArray(mem.episodes) || mem.episodes.length === 0) {
        mem.episodes = defaultMemory().episodes;
      }
      if (!Array.isArray(mem.innerThoughts)) mem.innerThoughts = [];
      if (!Array.isArray(mem.letters)) mem.letters = [];
      if (!Array.isArray(mem.userFacts)) mem.userFacts = [];
      if (!Array.isArray(mem.recentTopics)) mem.recentTopics = [];
      if (!mem.gameStats || typeof mem.gameStats !== 'object') {
        mem.gameStats = { playerWins: 0, aiWins: 0, draws: 0 };
      } else {
        mem.gameStats = {
          playerWins: Number(mem.gameStats.playerWins) || 0,
          aiWins: Number(mem.gameStats.aiWins) || 0,
          draws: Number(mem.gameStats.draws) || 0,
        };
      }
      if (!mem.knownObjects || typeof mem.knownObjects !== 'object') mem.knownObjects = {};
      if (typeof mem.lastKnownCount !== 'number') mem.lastKnownCount = null;
      return mem;
    } catch {
      return defaultMemory();
    }
  }

  saveMemory() {
    try {
      this.memory.lastVisitAt = Date.now();
      localStorage.setItem(MEMORY_KEY, JSON.stringify(this.memory));
    } catch {
      // Ignore storage quota issues
    }
  }

  resetMemory() {
    this.memory = defaultMemory();
    this.saveMemory();
  }

  loadSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (!raw) return defaultSettings();
      const merged = { ...defaultSettings(), ...JSON.parse(raw) };
      // Automatically migrate deprecated gemini-2.5-flash default to gemini-3.5-flash-lite
      if (merged.model === 'gemini-2.5-flash' || merged.model === 'models/gemini-2.5-flash') {
        merged.model = 'gemini-3.5-flash-lite';
      }
      return merged;
    } catch {
      return defaultSettings();
    }
  }

  saveSettings(newSettings) {
    this.settings = { ...this.settings, ...newSettings };
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
    } catch {
      // Ignore
    }
  }

  pushHistory(role, text, emotion = null) {
    if (!text) return;
    this.memory.history.push({ role, text, emotion, at: Date.now() });
    if (this.memory.history.length > 36) {
      this.memory.history = this.memory.history.slice(-36);
    }
  }

  addEpisode(text, emotion = 'neutral') {
    if (!text) return;
    const last = this.memory.episodes[this.memory.episodes.length - 1];
    if (last && last.text === text) return;
    this.memory.episodes.push({ text, emotion, at: Date.now() });
    if (this.memory.episodes.length > 25) {
      this.memory.episodes = this.memory.episodes.slice(-25);
    }
  }

  recordInnerThought(text, emotion = 'thinking') {
    const cleaned = String(text || '').trim();
    if (!cleaned) return;
    const last = this.memory.innerThoughts[this.memory.innerThoughts.length - 1];
    if (last && last.text === cleaned) return;
    this.memory.innerThoughts.push({ text: cleaned, emotion, at: Date.now() });
    if (this.memory.innerThoughts.length > 18) {
      this.memory.innerThoughts = this.memory.innerThoughts.slice(-18);
    }
    this.saveMemory();
  }

  getRecentThoughts(limit = 5) {
    return (this.memory.innerThoughts || []).slice(-limit);
  }

  getObjectKey(prop) {
    if (!prop) return null;
    if (prop.isBall) return 'ball';
    if (prop.isBlock || String(prop.id).startsWith('block')) return 'blocks';
    if (prop.isRock || String(prop.id).startsWith('rock')) return 'rock';
    return prop.id;
  }

  getKnownObject(objKey) {
    return this.memory.knownObjects?.[objKey] || null;
  }

  /**
   * Subtle, understated opening — or complete silence with a glare if holding a grudge!
   */
  getOpeningGreeting() {
    const m = this.memory;
    const elapsedMin = (Date.now() - (m.lastVisitAt || Date.now())) / 60000;

    if (m.grudge >= 3) {
      return {
        text: Math.random() < 0.5 ? null : '...',
        silent: Math.random() < 0.5,
        emotion: 'grudge',
      };
    }

    if (elapsedMin > 12 && m.affection >= 4) {
      return {
        text: 'você demorou.',
        emotion: 'sad',
      };
    }

    if (m.interactions === 0) {
      return {
        text: '...',
        emotion: 'neutral',
      };
    }

    return {
      text: Math.random() < 0.45 ? null : 'oi.',
      silent: Math.random() < 0.45,
      emotion: 'neutral',
    };
  }

  /**
   * Rare, ultra-short deadpan remarks when observing objects (most visits stay 100% silent with ☁!).
   */
  getRarePropMutter(prop) {
    if (this.memory.grudge >= 3) {
      return { text: null, silent: true, emotion: 'grudge', marker: null };
    }

    const objKey = this.getObjectKey(prop);
    if (objKey === 'blocks') {
      return pick([
        { text: 'um. dois. três.', emotion: 'neutral', marker: null },
        { text: 'tá torto.', emotion: 'neutral', marker: null },
        { text: '...', emotion: 'thinking', marker: null },
      ]);
    }
    if (objKey === 'orb') {
      return pick([
        { text: 'por que não cai', emotion: 'neutral', marker: null },
        { text: 'estranho.', emotion: 'neutral', marker: null },
      ]);
    }
    if (objKey === 'mailbox') {
      return pick([
        { text: 'vazio.', emotion: 'neutral', marker: null },
        { text: 'nada.', emotion: 'neutral', marker: null },
      ]);
    }
    if (objKey === 'rock') {
      return pick([
        { text: 'não mexe.', emotion: 'neutral', marker: null },
        { text: 'pesado.', emotion: 'neutral', marker: null },
      ]);
    }
    if (objKey === 'ball') {
      return pick([
        { text: 'por que isso mexe', emotion: 'surprised', marker: '!?' },
        { text: 'para de rolar.', emotion: 'neutral', marker: null },
      ]);
    }
    return { text: '...', emotion: 'neutral', marker: null };
  }

  getEdgeMutter() {
    if (this.memory.grudge >= 3) {
      return { text: null, silent: true, emotion: 'grudge' };
    }
    return pick([
      { text: 'acaba aqui.', emotion: 'neutral' },
      { text: 'não tem nada.', emotion: 'neutral' },
    ]);
  }

  /**
   * Main chat handler — concise, natural, context-aware and emotionally reactive.
   */
  async respond(userText, sceneContext = {}) {
    const cleaned = String(userText || '').trim();
    if (!cleaned) return null;

    this.memory.interactions += 1;
    this.pushHistory('user', cleaned);
    this.recordUserFactsFromText(cleaned);
    this.rememberTopic(cleaned);

    let result = null;
    if (this.settings.provider !== 'offline') {
      try {
        result = await this.callExternalLLM(cleaned, sceneContext, false);
      } catch (err) {
        console.warn('LLM falhou, usando modo offline:', err);
        result = this.respondOffline(cleaned, sceneContext);
        result.fallbackError = err.message;
      }
    } else {
      result = this.respondOffline(cleaned, sceneContext);
    }

    this.applyBrainEffects(result);
    if (result.reply && !result.silent) {
      this.pushHistory('ai', result.reply, result.emotion || 'neutral');
      this.rememberTopic(result.reply, 'reply');
    } else if (result.silent) {
      this.pushHistory('ai', `[silêncio — ${result.emotion || 'neutral'}]`, result.emotion || 'neutral');
    }
    this.saveMemory();
    return result;
  }

  /**
   * Mailbox letter reader (modeled on "yours truly, someone." / "My AI Got a Letter").
   */
  async readLetter(senderRaw, bodyRaw, sceneContext = {}) {
    const sender = String(senderRaw || '').trim() || 'alguém';
    const body = String(bodyRaw || '').trim();
    if (!body) return null;

    this.memory.interactions += 1;
    this.pushHistory('user', `[carta de ${sender}]: ${body}`);

    let result = null;
    if (this.settings.provider !== 'offline') {
      try {
        result = await this.callExternalLLM(
          `Você pegou uma carta na caixa escrita por "${sender}": "${body}". Reaja de forma curta, contida e fiel à sua personalidade.`,
          sceneContext,
          true
        );
      } catch (err) {
        console.warn('LLM falhou ao ler carta, usando modo offline:', err);
        result = this.readLetterOffline(sender, body);
      }
    } else {
      result = this.readLetterOffline(sender, body);
    }

    this.applyBrainEffects(result);

    this.memory.letters.push({
      sender,
      body,
      reaction: result.reply || '...',
      receivedAt: Date.now(),
    });
    if (this.memory.letters.length > 20) {
      this.memory.letters = this.memory.letters.slice(-20);
    }
    this.addEpisode(`recebeu uma carta de ${sender}.`, result.emotion || 'neutral');

    if (result.reply && !result.silent) {
      this.pushHistory('ai', result.reply);
    }
    this.saveMemory();
    return result;
  }

  /**
   * Reaction when a ball drops via /bola — startled/deadpan, never hyper!
   */
  async reactToCreatedObject(objSpec, sceneContext = {}) {
    this.memory.interactions += 1;
    let result;
    if (this.settings.provider !== 'offline') {
      try {
        result = await this.callExternalLLM(
          'Acabou de cair uma bola pequena rolando e quicando na plataforma. Reaja em 1 a 4 palavras (ex: "por que isso mexe", "...", "o que é isso").',
          sceneContext,
          true
        );
      } catch {
        result = this.reactToCreatedObjectOffline();
      }
    } else {
      result = this.reactToCreatedObjectOffline();
    }

    this.applyBrainEffects(result);
    if (result.reply && !result.silent) {
      this.pushHistory('ai', result.reply);
    }
    this.saveMemory();
    return result;
  }

  reactToCreatedObjectOffline() {
    if (this.memory.grudge >= 3) {
      return { reply: null, silent: true, emotion: 'grudge', marker: null };
    }
    return pick([
      { reply: 'por que isso mexe', emotion: 'surprised', marker: '!?' },
      { reply: 'o que é isso.', emotion: 'surprised', marker: '!' },
      { reply: '...', emotion: 'thinking', marker: null },
    ]);
  }

  applyBrainEffects(result) {
    if (!result) return;
    if (result.herName) {
      this.memory.name = result.herName;
      this.addEpisode(`nome: ${result.herName}.`, 'neutral');
    }
    if (result.userName) {
      this.memory.userName = result.userName;
    }
    if (result.episode) {
      this.addEpisode(result.episode, result.emotion || 'neutral');
    }
    if (typeof result.affectionDelta === 'number') {
      this.memory.affection = Math.max(-10, Math.min(20, this.memory.affection + result.affectionDelta));
    }
    if (typeof result.grudgeDelta === 'number') {
      this.memory.grudge = Math.max(0, Math.min(10, this.memory.grudge + result.grudgeDelta));
      if (this.memory.grudge === 0) this.memory.grudgeReason = null;
    }
    if (result.grudgeReason) {
      this.memory.grudgeReason = result.grudgeReason;
    }
    if (result.emotion) {
      this.memory.mood = result.emotion;
    }
  }

  /**
   * Final safety gate between model output and the 3D world.
   * The model may suggest an action, but only the current scene can authorize it.
   */
  validateAction(action, actionArg = null, sceneContext = {}) {
    const allowed = new Set([
      'count_things', 'gather_near_mailbox', 'stack_blocks', 'knock_blocks', 'bring_block',
      'kick_ball', 'carry_ball', 'place_ball_on_surface', 'poke_orb', 'open_mailbox',
      'push_rock', 'peek_edge', 'hop', 'spin', 'wave', 'come_closer', 'turn_away',
      'play_tictactoe', 'stop_tictactoe', 'wind_music_box', 'sit_bench', 'draw_easel',
      'throw_block_at_camera',
    ]);
    if (!allowed.has(action)) return { ok: false, action: null, reason: 'ação desconhecida' };

    const has = (key, fallback = false) => Boolean(sceneContext[key] ?? fallback);
    const blocks = Number(sceneContext.blockCount ?? sceneContext.blocks?.length ?? 0);
    const balls = Number(sceneContext.ballCount ?? sceneContext.balls?.length ?? 0);
    const hasProp = (kind, key) => has(key) || has(`has${kind[0].toUpperCase()}${kind.slice(1)}`);

    if (['stack_blocks', 'knock_blocks', 'bring_block', 'gather_near_mailbox'].includes(action) && blocks < 1) {
      return { ok: false, action: null, reason: 'não há blocos disponíveis' };
    }
    if (['kick_ball', 'carry_ball', 'place_ball_on_surface'].includes(action) && balls < 1) {
      return { ok: false, action: null, reason: 'não há bolas disponíveis' };
    }
    if (action === 'place_ball_on_surface') {
      const validTarget = ['mailbox', 'bench', 'rock', 'block'].includes(actionArg);
      const surfaces = Number(sceneContext.placeableSurfaceCount ?? 0);
      if (!validTarget || (surfaces === 0 && !sceneContext.customObjects?.length)) {
        return { ok: false, action: null, reason: 'superfície inválida ou indisponível' };
      }
    }
    if (action === 'draw_easel' && !hasProp('easel', 'easelPresent')) {
      return { ok: false, action: null, reason: 'cavalete indisponível' };
    }
    if (action === 'sit_bench' && !hasProp('bench', 'benchPresent')) {
      return { ok: false, action: null, reason: 'banco indisponível' };
    }
    if (action === 'wind_music_box' && !hasProp('musicBox', 'musicBoxPresent')) {
      return { ok: false, action: null, reason: 'caixinha de música indisponível' };
    }
    if (action === 'open_mailbox' && !hasProp('mailbox', 'hasMailbox')) {
      return { ok: false, action: null, reason: 'caixa de correio indisponível' };
    }
    if (action === 'poke_orb' && !hasProp('orb', 'hasOrb')) {
      return { ok: false, action: null, reason: 'esfera indisponível' };
    }
    if (action === 'push_rock' && Number(sceneContext.rockCount ?? (sceneContext.hasRock ? 1 : 0)) < 1) {
      return { ok: false, action: null, reason: 'pedra indisponível' };
    }
    if (action === 'throw_block_at_camera' && blocks < 1) {
      return { ok: false, action: null, reason: 'não há bloco para arremessar' };
    }
    return { ok: true, action, actionArg };
  }

  // =========================================================================
  // AUTHENTIC DEADPAN / MOOPY OFFLINE PERSONALITY (NO WORD-QUIZ NAGGING!)
  // =========================================================================
  readLetterOffline(sender, body) {
    const norm = normalizeStr(body);

    if (/\b(chata|feia|burra|idiota|odeio|lixo|horrivel|inutil|cala a boca)\b/.test(norm)) {
      return {
        reply: 'não olha pra mim.',
        emotion: 'grudge',
        affectionDelta: -3,
        grudgeDelta: 4,
        grudgeReason: 'mandou uma carta ruim',
        moveTo: 'player', // Stares deadpan glare at camera!
      };
    }

    if (this.memory.grudge > 0 && /desculp|perdo|foi mal|sinto muito|saudade|amo|gosto/.test(norm)) {
      return {
        reply: '...tá bom.',
        emotion: 'flustered',
        marker: 'sweat',
        affectionDelta: 3,
        grudgeDelta: -10,
        episode: 'aceitou desculpas por carta.',
        moveTo: 'player',
      };
    }

    if (/saudade|amo|gosto|carinho|obrigad|fofa|amig|especial/.test(norm)) {
      return {
        reply: this.pickFresh(['...obrigada.', 'não precisava.', 'hm. gostei.']),
        emotion: Math.random() < 0.5 ? 'happy' : 'flustered',
        marker: Math.random() < 0.5 ? 'heart' : 'sweat',
        affectionDelta: 3,
        grudgeDelta: -2,
        moveTo: 'player',
      };
    }

    return {
      reply: pick(['quem mandou?', 'estranho.', '...tá.', 'eu li.']),
      emotion: 'neutral',
      affectionDelta: 1,
      moveTo: 'player',
    };
  }

  respondOffline(text, sceneContext = {}) {
    const lower = text.toLowerCase().trim();
    const norm = normalizeStr(lower);

    // 1. Insults / Mean / Mocking -> REAL PERSISTENT GRUDGE (\ / angry glare + camera block throw at high grudge!)
    const meanMatch = norm.match(
      /\b(chata|feia|burra|idiota|odeio|inutil|cala a boca|lixo|horrivel|estupida|irritante|boba|ridicula|tonta|patetica|sai daqui|estranha demais|ninguem gosta|voce nao serve|nao gosto de voce)\b/
    );
    if (meanMatch) {
      const nextGrudge = Math.min(10, this.memory.grudge + 3);
      const shouldHurlBlock = nextGrudge >= 6 && (sceneContext.blockCount ?? 3) > 0;
      return {
        reply: shouldHurlBlock
          ? this.pickFresh(['pronto. satisfeito?', 'para de olhar pra mim.', 'chega.'])
          : nextGrudge >= 6
            ? null
            : this.pickFresh(['não olha pra mim.', '...', 'sai.', 'que saco você.']),
        silent: !shouldHurlBlock && nextGrudge >= 6,
        emotion: 'grudge',
        marker: 'anger',
        affectionDelta: -2,
        grudgeDelta: 3,
        grudgeReason: `disse "${meanMatch[1]}"`,
        episode: `guardou rancor ("${meanMatch[1]}").`,
        moveTo: 'player', // Locks the fierce \ / angry glare directly onto the camera!
        action: shouldHurlBlock ? 'throw_block_at_camera' : null,
      };
    }

    // 2. Apologies when holding a grudge
    if (
      this.memory.grudge > 0 &&
      /\b(desculp\w*|perdo\w*|foi mal|sinto muito|errei|nao quis|nao vou mais)\b/.test(norm)
    ) {
      if (this.memory.grudge <= 4) {
        return {
          reply: pick(['...tá.', 'não faz de novo.', 'hm. tá bom.']),
          emotion: 'sad',
          affectionDelta: 1,
          grudgeDelta: -10,
          episode: 'deixou o rancor pra lá.',
          moveTo: 'player',
        };
      }
      return {
        reply: 'não adianta ainda.',
        emotion: 'grudge',
        grudgeDelta: -3,
        moveTo: 'player',
      };
    }

    // 3. Active Grudge State -> Silent glare treatment or ultra-blunt brush-off!
    if (this.memory.grudge >= 3) {
      if (/\b(fofa|linda|gosto de voce|amo|querida|desculpa)\b/.test(norm)) {
        const rem = Math.max(0, this.memory.grudge - 2);
        if (rem < 3) {
          return {
            reply: '...tanto faz. tá.',
            emotion: 'flustered',
            marker: 'sweat',
            grudgeDelta: -3,
            moveTo: 'player',
          };
        }
        return {
          reply: 'não fala comigo.',
          emotion: 'grudge',
          grudgeDelta: -1,
          moveTo: 'away',
        };
      }

      // 50% complete silent glare straight at the camera (exact Moopy "counting things." vibe!)
      const silentGlare = Math.random() < 0.5;
      return {
        reply: silentGlare ? null : pick(['...', 'não.', 'não olha pra mim.', 'tanto faz.']),
        silent: silentGlare,
        emotion: 'grudge',
        moveTo: Math.random() < 0.7 ? 'player' : 'away',
      };
    }

    // 4. Naming her (calm, deadpan acceptance)
    const nameMatch = text.match(
      /(?:(?:o )?seu(?: nome)? (?:é|e|vai ser|sera|será)|vou te chamar de|te chamo de|pode se chamar|voc[eê] se chama|te dar o nome de)\s+([A-Za-zÀ-ÿ0-9_-]{2,24})/i
    );
    if (nameMatch) {
      const n = nameMatch[1].trim();
      return {
        reply: `${n.toLowerCase()}. tá bom.`,
        emotion: 'neutral',
        herName: n,
        affectionDelta: 2,
        moveTo: 'player',
      };
    }

    // 5. User says their name
    const userNameMatch = text.match(
      /(?:meu nome (?:é|e)|me chamo|pode me chamar de)\s+([A-Za-zÀ-ÿ0-9_-]{2,24})/i
    );
    if (userNameMatch) {
      const u = userNameMatch[1].trim();
      return {
        reply: `tá. ${u.toLowerCase()}.`,
        emotion: 'neutral',
        userName: u,
        affectionDelta: 1,
        moveTo: 'player',
      };
    }

    // 6. "Sentiu minha falta?" / "Tava com saudade?" (exact "I missed you." beat!)
    if (/sentiu minha falta|com saudade|tava esperando|me esperou/.test(norm)) {
      if (this.memory.affection < 4) {
        return {
          reply: 'não.',
          emotion: 'neutral',
          affectionDelta: 1,
          moveTo: 'away', // Turns completely away deadpan!
        };
      }
      return {
        reply: pick(['...um pouco.', 'talvez.', 'não olha pra mim.']),
        emotion: Math.random() < 0.5 ? 'sad' : 'flustered',
        marker: Math.random() < 0.5 ? null : 'sweat',
        affectionDelta: 2,
        moveTo: 'player',
      };
    }

    // 7. Compliments / Affection -> Flustered (> < + blush + sweat) or rare soft happy (^ ^ + black heart)!
    if (/\b(fofa|linda|bonita|legal|gosto de voce|amo|te adoro|querida|amiga|incrivel|bonitinha)\b/.test(norm)) {
      const highBond = this.memory.affection >= 7;
      if (highBond && Math.random() < 0.45) {
        return {
          reply: this.pickFresh(['...obrigada.', 'hm. eu também.']),
          emotion: 'happy',
          marker: 'heart',
          affectionDelta: 2,
          moveTo: 'player',
        };
      }
      return {
        reply: pick(['não fala isso.', 'não olha pra mim.', '...para.', 'tanto faz.']),
        emotion: 'flustered',
        marker: 'sweat',
        affectionDelta: 2,
        moveTo: 'player',
      };
    }

    // 8. Goodbyes / Leaving -> Quiet wistful sadness ("I missed you." mood)
    if (/\b(tchau|adeus|ate mais|vou embora|vou sair|preciso ir)\b/.test(norm)) {
      return {
        reply: this.memory.affection >= 4 ? 'você vai voltar?' : 'tá.',
        emotion: 'sad',
        moveTo: 'player',
      };
    }

    // 9. Asking what she's thinking, doing, counting, or noticing ("counting things." beat!)
    if (
      /no que (voc[eê] |vc )?(est[aá] |t[aá] )?pensando|pensando em qu[eê]|o que passa na sua cabeca|seus pensamentos/.test(
        norm
      )
    ) {
      const lastT = sceneContext.lastThought || this.memory.innerThoughts?.[this.memory.innerThoughts.length - 1]?.text;
      if (lastT) {
        return {
          reply: pick([`tava pensando... "${lastT}"`, `só pensando nisso: ${lastT}`, `nada grande. ${lastT}`]),
          emotion: 'curious',
          marker: null,
          affectionDelta: 1,
          moveTo: 'player',
        };
      }
      return {
        reply: pick(['tava tentando lembrar quantas coisas tem aqui.', 'tava olhando a esfera e pensando por que não cai.']),
        emotion: 'thinking',
        marker: null,
        moveTo: 'player',
      };
    }

    if (/^(conta|conte|pode contar|vai contar)\b.*(coisa|objeto|tudo|bloco|plataforma)?|\bconta(r)? (as )?coisas\b|\bconta(r)? tudo\b/.test(norm)) {
      return {
        reply: pick(['tá, vou contar tudo de novo.', 'deixa eu ir lá contar tudo.']),
        emotion: 'curious',
        affectionDelta: 1,
        moveTo: 'player',
        action: 'count_things',
      };
    }

    if (
      /quantas coisas|quantos objetos|quantos blocos|quantas bolas/.test(norm)
    ) {
      const blocks = sceneContext.blockCount ?? 3;
      const balls = sceneContext.ballCount ?? (sceneContext.customObjects?.length || 0);
      const total = sceneContext.totalNotableThings ?? blocks + 2 + balls;
      if (/bloco/.test(norm)) {
        const towerNote =
          sceneContext.maxTowerHeight >= 3
            ? 'todos os três empilhados.'
            : sceneContext.maxTowerHeight === 2
              ? 'dois empilhados e um solto.'
              : 'três blocos espalhados.';
        return {
          reply: `${blocks} blocos. ${towerNote}`,
          emotion: 'curious',
          moveTo: 'player',
          action: null,
        };
      }
      const extras = [];
      if (sceneContext.benchPresent) extras.push('o banco');
      if (sceneContext.musicBoxPresent) extras.push('a caixinha');
      if (sceneContext.easelPresent) extras.push('o cavalete');
      const extraPart = extras.length > 0 ? `, ${extras.join(', ')}` : '';
      const ballPart = balls > 0 ? ` e ${balls} bola${balls > 1 ? 's' : ''}` : '';
      return {
        reply: `eu contei ${total} coisas... ${blocks} blocos, a esfera, a caixa${extraPart}${ballPart}.`,
        emotion: 'curious',
        affectionDelta: 1,
        moveTo: 'player',
        action: null,
      };
    }

    if (
      /o que (voc[eê] |vc )?(est[aá] |t[aá] )?fazendo|oq (voc[eê] |vc )?t[aá] fazendo|t[aá] fazendo (o que|oq)|fazendo o qu[eê]|contou o qu[eê]|notou algo|viu algo|o que (voc[eê] |vc )?fez/.test(
        norm
      )
    ) {
      if (sceneContext.currentProject) {
        return {
          reply: `eu tava ${sceneContext.currentProject}. você tava olhando?`,
          emotion: 'curious',
          affectionDelta: 1,
          moveTo: 'player',
        };
      }
      if (sceneContext.maxTowerHeight >= 3) {
        return {
          reply: 'tava olhando a torre de três blocos. ficou bem alta.',
          emotion: 'curious',
          moveTo: 'player',
        };
      }
      if (sceneContext.nearProp?.includes('bloco')) {
        return { reply: pick(['contando os blocos.', 'tentando deixar eles certinhos.', 'vendo se dá pra empilhar melhor.']), emotion: 'curious', moveTo: 'player' };
      }
      if (sceneContext.customObjects?.length > 0 && /notou|novo/.test(norm)) {
        return { reply: 'eu vi a bola. ela não para quieta.', emotion: 'curious', moveTo: 'player' };
      }
      return {
        reply: pick(['tava contando as coisas por aqui.', 'só andando e olhando os cantos.', 'vendo se alguma coisa mudou.']),
        emotion: 'curious',
        moveTo: 'player',
      };
    }

    if (/gostou da torre|olha (o que|o q) eu fiz|viu o que eu fiz|ficou bom/.test(norm)) {
      if (sceneContext.maxTowerHeight >= 3) {
        return {
          reply: 'ficou bem alta... como você equilibrou os três?',
          emotion: 'surprised',
          marker: '!',
          affectionDelta: 2,
          moveTo: 'blocks',
        };
      }
      return {
        reply: 'eu vi sim. deixa eu chegar mais perto.',
        emotion: 'curious',
        affectionDelta: 1,
        moveTo: 'blocks',
      };
    }

    // 10. Asking who she is / her name / user's name
    if (/quem (e|é) (voc[eê]|vc)|qual (e|é) (o )?seu nome|como (voc[eê]|vc) se chama/.test(norm)) {
      return {
        reply: this.memory.name ? `sou ${this.memory.name.toLowerCase()}.` : 'eu ainda não tenho nome.',
        emotion: 'neutral',
        moveTo: 'player',
      };
    }
    if (/quem sou eu|qual (e|é) (o )?meu nome|lembra (do )?meu nome|sabe meu nome/.test(norm)) {
      return {
        reply: this.memory.userName ? `${this.memory.userName.toLowerCase()}. eu lembro.` : 'você nunca me falou.',
        emotion: this.memory.userName ? 'neutral' : 'confused',
        moveTo: 'player',
      };
    }

    // 10b. Asking how she is (handles "como você ta", "como vc tá", "td bem", "blz", "como vai"!)
    if (
      /\b(tudo bem|td bem|tudo bom|beleza|blz|suave)\b|como (voc[eê]|vc) (est[aá]|ta|tá)|como vai|t[aá] bem\b|est[aá] bem\b/.test(
        norm
      )
    ) {
      const moodReplies =
        this.memory.affection >= 6
          ? ['tô bem. acho.', 'normal... melhor agora.', 'tô bem. e você?']
          : ['normal.', 'tô bem. acho.', 'igual sempre.', 'tô aqui. e você?'];
      return {
        reply: pick(moodReplies),
        emotion: 'neutral',
        affectionDelta: 1,
        moveTo: 'player',
      };
    }

    // 10c. Asking why she's quiet / why she doesn't talk much / if she's mad
    if (
      /por que (voc[eê] |vc )?(n[aã]o fala|t[aá] quieta|calada)|parou de falar|fala comigo|fala alguma coisa|conversa comigo/.test(
        norm
      )
    ) {
      return {
        reply: pick(['tô ouvindo.', 'não tinha muito pra dizer.', 'tô aqui. pode falar.', 'hm. sobre o quê?']),
        emotion: 'neutral',
        affectionDelta: 1,
        moveTo: 'player',
      };
    }
    if (/t[aá] brava|est[aá] brava|com raiva|chateada|triste\?/.test(norm)) {
      return {
        reply: pick(['não. minha cara é assim.', 'não tô.', 'só cansada, acho.']),
        emotion: 'neutral',
        moveTo: 'player',
      };
    }

    // 10d. User shares how THEY are feeling
    if (/\b(t[oô]|estou|ando) (triste|mal|cansad[oa]|desanimad[oa]|estressad[oa]|sozinh[oa])\b/.test(norm)) {
      return {
        reply: this.pickFresh([
          'poxa... sinto muito. quer me contar o que aconteceu?',
          'eu percebi. fica aqui comigo um pouco, se quiser.',
          'não sei consertar isso, mas posso ficar ouvindo você.',
        ]),
        emotion: 'sad',
        affectionDelta: 2,
        moveTo: 'player',
      };
    }
    if (/\b(t[oô]|estou) (bem|feliz|animad[oa]|otim[oa]|legal)\b/.test(norm)) {
      return {
        reply: this.pickFresh(['que bom. o que aconteceu?', 'gosto mais quando você chega assim.', 'sério? me conta o motivo.']),
        emotion: 'neutral',
        affectionDelta: 1,
        moveTo: 'player',
      };
    }

    // 10e. Meta / existential / world questions (where is she, what is she, boredom, likes)
    if (/onde (voc[eê]|vc) (est[aá]|t[aá])|que lugar (e|é) esse|onde a gente t[aá]|o que tem (aqui|a[ií])/.test(norm)) {
      return {
        reply: this.pickFresh([
          'só esse círculo branco.',
          'não sei. eu acordei aqui.',
          'blocos, a esfera, um banco, o cavalete, a caixinha e nada fora da linha.',
        ]),
        emotion: 'thinking',
        marker: null,
        moveTo: 'player',
      };
    }
    if (/(voc[eê]|vc) (e|é) (uma )?(ia|inteligencia|robo|bot|real|viva)/.test(norm)) {
      return {
        reply: pick(['não sei direito.', 'acho que sim. isso muda algo?', 'eu só existo aqui.']),
        emotion: 'thinking',
        marker: null,
        moveTo: 'player',
      };
    }
    if (/o que (voc[eê]|vc) gosta|gosta de fazer|t[aá] entediad|t[eé]dio|fome|sono/.test(norm)) {
      return {
        reply: this.pickFresh([
          'gosto de empilhar os blocos. e ouvir a caixinha girar.',
          'desenhar no cavalete. ou só ficar quieta no banco.',
          'às vezes é meio vazio aqui. mas dá pro gasto.',
        ]),
        emotion: 'neutral',
        moveTo: 'player',
      };
    }

    // 10f. Iconic Moopy / Yumi sass, teasing, staring, drawing, music box, bench & Tic-Tac-Toe!
    if (/sempre (assim|dificil|teimosa|grossa|seca|marrenta)|por que (voce |vc )?e tao (dificil|teimosa|seca)/.test(norm)) {
      return {
        reply: this.pickFresh(['só com você.', 'talvez. problema meu.', 'você que fica me testando.']),
        emotion: 'grudge',
        moveTo: 'away',
        action: 'turn_away',
      };
    }
    if (/nao olha pra mim|para de olhar|me encarando|olhando pra mim/.test(norm)) {
      return {
        reply: this.pickFresh(['você que fica me olhando primeiro.', 'eu olho pra onde eu quiser.', '...tá.']),
        emotion: 'flustered',
        marker: 'sweat',
        moveTo: 'away',
      };
    }
    if (/quem (ta|esta) ganhando|placar|quantas (eu|voce|vc) ganh/.test(norm)) {
      const gs = this.memory.gameStats || { playerWins: 0, aiWins: 0, draws: 0 };
      const total = gs.playerWins + gs.aiWins + gs.draws;
      if (total === 0) {
        return { reply: 'a gente nem jogou ainda. usa /jogo.', emotion: 'neutral', moveTo: 'player' };
      }
      if (gs.aiWins > gs.playerWins) {
        return {
          reply: `eu tô ganhando de ${gs.aiWins} a ${gs.playerWins}. não faz essa cara.`,
          emotion: 'happy',
          moveTo: 'player',
        };
      }
      if (gs.playerWins > gs.aiWins) {
        return {
          reply: `você tá com ${gs.playerWins} e eu com ${gs.aiWins}. foi sorte.`,
          emotion: 'grudge',
          moveTo: 'player',
        };
      }
      return {
        reply: `tá empatado... ${gs.playerWins} a ${gs.aiWins}.`,
        emotion: 'thinking',
        moveTo: 'player',
      };
    }
    if (/jogo da velha|vamos jogar|quer jogar|joga comigo|jogar um jogo|jogar alguma coisa/.test(norm)) {
      if (/\b(tira|para|parar|fechar|fecha|chega|encerrar|cancela)\b/.test(norm)) {
        return {
          reply: this.pickFresh(['tá. apaguei o chão.', 'já cansou? tá bom.']),
          emotion: 'neutral',
          moveTo: 'player',
          action: 'stop_tictactoe',
        };
      }
      const firstGame = (this.memory.gameStats?.playerWins || 0) + (this.memory.gameStats?.aiWins || 0) + (this.memory.gameStats?.draws || 0) === 0;
      return {
        reply: firstGame
          ? 'o que eu ganho? tá... risca aí no chão.'
          : this.pickFresh(['tá bom. mas sem roubar dessa vez.', 'vamos. você começa no x.', 'beleza. agora eu ganho.']),
        emotion: 'curious',
        affectionDelta: 1,
        moveTo: 'player',
        action: 'play_tictactoe',
      };
    }
    if (/quer brincar|vamos brincar|brinca comigo/.test(norm)) {
      const targetBall = sceneContext.customObjects?.[0]?.id || null;
      return {
        reply: targetBall ? 'tá. chuta a bola. ou a gente joga jogo da velha.' : 'usa /bola, /jogo ou mexe nos blocos.',
        emotion: 'neutral',
        affectionDelta: 1,
        moveTo: targetBall || 'blocks',
      };
    }
    if (/o que (voc[eê]|vc) desenhou|seu desenho|esse desenho|gostei do desenho|desenho (lindo|fofo|bom|legal|bonito)/.test(norm)) {
      const drawTitle = sceneContext.easelTitle || this.memory.lastDrawing?.title;
      if (!drawTitle) {
        return {
          reply: 'não desenhei nada ainda. se quiser eu faço um agora.',
          emotion: 'neutral',
          moveTo: 'player',
        };
      }
      if (/gostei|lindo|fofo|bom|legal|bonito/.test(norm)) {
        return {
          reply: this.pickFresh([
            `...ficou torto. não precisa mentir.`,
            `sério? é ${drawTitle}. não olha muito de perto.`,
            `...obrigada. fiz do meu jeito.`,
          ]),
          emotion: 'flustered',
          marker: 'sweat',
          affectionDelta: 2,
          moveTo: 'player',
        };
      }
      return {
        reply: `eu desenhei ${drawTitle}. não ri.`,
        emotion: 'flustered',
        marker: 'sweat',
        moveTo: 'player',
      };
    }
    if (/me conta|fala de voc[eê]|diz alguma coisa|fala algo|lembra de mim|o que (voc[eê]|vc) sabe de mim/.test(norm)) {
      const fact = this.memory.userFacts?.length
        ? this.memory.userFacts[this.memory.userFacts.length - 1]
        : null;
      if (fact && (/lembra|sabe de mim/.test(norm) || Math.random() < 0.45)) {
        return {
          reply: `eu lembro que você ${fact}. aqui nem existe nada disso.`,
          emotion: 'thinking',
          affectionDelta: 1,
          moveTo: 'player',
        };
      }
      return {
        reply: this.pickFresh([
          'a esfera nunca cai. acho estranho.',
          'a caixinha de música sempre para cedo demais.',
          'a caixa de correio quase sempre tá vazia.',
          'fora da linha preta não tem nada. só branco.',
        ]),
        emotion: 'neutral',
        moveTo: 'player',
      };
    }

    // 11. Greetings (relationship-aware!)
    if (/^(oi+|ol[aá]+|eae|eai|ei+|hey+|salve|bom dia|boa tarde|boa noite)\b/.test(norm)) {
      const stage = this.getRelationshipStage();
      const greetPool =
        stage === 'close'
          ? ['oi. achei que não ia aparecer.', 'oi. tava meio quieto sem você.', 'tô aqui. tudo bem?']
          : ['oi.', '...oi.', 'oi. o que foi?', 'tô aqui.'];
      return {
        reply: this.pickFresh(greetPool),
        emotion: 'neutral',
        affectionDelta: 1,
        moveTo: 'player',
      };
    }

    // 11b. Laughs / thanks / simple confirmations
    if (/^(kkk+|haha+|rsrs+|hehe+|lol)/.test(norm)) {
      return {
        reply: this.pickFresh(['do que você tá rindo?', 'não teve graça.', 'para de rir de mim.', '...hm.']),
        emotion: 'confused',
        moveTo: 'player',
      };
    }
    if (/\b(obrigad[oa]|valeu|vlw)\b/.test(norm)) {
      return {
        reply: this.pickFresh(['de nada.', 'não foi nada.', '...tá. não precisa agradecer.']),
        emotion: 'neutral',
        affectionDelta: 1,
        moveTo: 'player',
      };
    }

    // 12. Direct physical action requests & scene props (all 3D actions including surface placement!)
    const offlineAction = this.inferActionFromText(norm, sceneContext, false, text);
    if (offlineAction) {
      const drawSubject = offlineAction === 'draw_easel' ? parseDrawingSubject(norm) : null;
      const surfaceTarget =
        offlineAction === 'place_ball_on_surface' ? parseTargetSurfaceKind(norm) : null;
      const actionReplies = {
        hop: ['tá.', 'pronto.', 'assim?'],
        spin: ['tá bom.', 'assim?', 'pronto. não pede de novo.'],
        wave: ['oi.', 'tá.', 'assim?'],
        come_closer: ['tô indo.', 'tá, cheguei mais perto.'],
        turn_away: ['tá... vou olhar pra lá.', 'hm. não olha pra mim.'],
        peek_edge: ['vou lá olhar. lá fora só tem branco.', 'só tem o vazio ali.'],
        count_things: ['tá, vou contar tudo de novo.', 'deixa eu ver quantas coisas têm aqui.'],
        gather_near_mailbox: ['vou juntar perto da caixa.', 'tá, fica melhor ali perto.'],
        stack_blocks: ['tá, vou tentar empilhar.', 'vou lá nos blocos ver se consigo.'],
        knock_blocks: ['tá... lá vai.', 'vou derrubar então.'],
        bring_block: ['tá, vou trazer um pra você.', 'vou pegar um bloco.'],
        kick_ball: ['tá, vou chutar.', 'lá vai.'],
        carry_ball: ['vou pegar a bola.', 'tá.'],
        place_ball_on_surface: ['tá, vou tentar equilibrar a bola lá em cima.', 'vou colocar ela lá em cima com cuidado.'],
        poke_orb: ['vou tocar na esfera. ela sempre flutua.', 'tá.'],
        open_mailbox: ['vou abrir a caixa... será que tem algo?', 'vou lá conferir.'],
        push_rock: ['ela é pesada, mas vou tentar.', 'tá.'],
        play_tictactoe: ['o que eu ganho? tá, você começa no x.', 'tá bom. sem roubar.'],
        stop_tictactoe: ['tá. apaguei o chão.', 'pronto, tirei o jogo.'],
        wind_music_box: ['vou dar corda na caixinha.', 'tá... eu gosto desse som.'],
        sit_bench: ['vou sentar um pouco no banco.', 'tá. dá pra ver tudo daqui.'],
        draw_easel: ['vou lá no cavalete desenhar. não espia.', 'tá... vou tentar desenhar isso.'],
        throw_block_at_camera: ['pronto. satisfeito?', 'não olha pra mim.'],
      };
      if (
        (offlineAction === 'kick_ball' || offlineAction === 'carry_ball' || offlineAction === 'place_ball_on_surface') &&
        !(sceneContext.ballCount > 0 || sceneContext.customObjects?.length)
      ) {
        return { reply: 'não tem nenhuma bola. usa /bola.', emotion: 'confused', moveTo: 'player', action: null };
      }
      if (offlineAction === 'place_ball_on_surface' && sceneContext.placeableSurfaceCount === 0) {
        return { reply: 'não tem nada aqui pra colocar a bola em cima.', emotion: 'confused', moveTo: 'player', action: null };
      }
      return {
        reply: this.pickFresh(actionReplies[offlineAction] || ['tá.']),
        emotion:
          offlineAction === 'place_ball_on_surface'
            ? 'focused'
            : offlineAction === 'count_things' || offlineAction === 'poke_orb' || offlineAction === 'draw_easel'
              ? 'curious'
              : offlineAction === 'wind_music_box'
                ? 'happy'
                : offlineAction === 'throw_block_at_camera'
                  ? 'grudge'
                  : 'neutral',
        moveTo: 'player',
        action: offlineAction,
        actionArg: drawSubject || surfaceTarget,
      };
    }

    const isQuestionAboutScene =
      text.endsWith('?') || /^(por que|pq|voce|vc|o que|oq|quem|como)\b/.test(norm);

    if (/bloco|cubo|quadrado|empilh|torre/.test(norm)) {
      if (/\b(destru|derrub|quebr|bagunc)\w*/.test(norm)) {
        return {
          reply: this.pickFresh(['não! eu só tava olhando os blocos.', 'não tô destruindo, eu gosto deles em pé.']),
          emotion: 'surprised',
          moveTo: 'player',
          action: null,
        };
      }
      if (isQuestionAboutScene) {
        const h = sceneContext.maxTowerHeight ?? 1;
        return {
          reply:
            h >= 3
              ? 'os três blocos tão empilhados ali. não quero derrubar.'
              : 'eu gosto de mexer nos blocos e tentar empilhar.',
          emotion: 'curious',
          moveTo: 'player',
          action: null,
        };
      }
      return { reply: this.pickFresh(['um. dois. três. vou lá ver.', 'quero ver se consigo empilhar melhor.']), emotion: 'curious', action: 'stack_blocks' };
    }
    if (/musica|caixinha|carrossel|melodia|som/.test(norm)) {
      if (isQuestionAboutScene) {
        return {
          reply: sceneContext.musicBoxPlaying
            ? 'tá tocando agora. gosto quando ela gira devagar.'
            : 'tá parada agora. se quiser eu dou corda nela.',
          emotion: sceneContext.musicBoxPlaying ? 'happy' : 'thinking',
          moveTo: 'player',
          action: null,
        };
      }
      return { reply: 'vou girar a caixinha de música.', emotion: 'happy', action: 'wind_music_box' };
    }
    if (/desenh|cavalete|quadro|pintar/.test(norm)) {
      if (isQuestionAboutScene) {
        const d = sceneContext.easelTitle || this.memory.lastDrawing?.title;
        return {
          reply: d ? `tem ${d} lá no cavalete. ficou torto.` : 'o papel no cavalete tá em branco ainda.',
          emotion: 'curious',
          moveTo: 'player',
          action: null,
        };
      }
      return {
        reply: 'vou lá no cavalete tentar desenhar.',
        emotion: 'curious',
        action: 'draw_easel',
        actionArg: parseDrawingSubject(norm),
      };
    }
    if (/banco|sentar|descans/.test(norm)) {
      if (isQuestionAboutScene) {
        return {
          reply: sceneContext.isSitting ? 'tô sentada aqui olhando tudo.' : 'às vezes eu sento ali no banco pra pensar.',
          emotion: 'neutral',
          moveTo: 'player',
          action: null,
        };
      }
      return { reply: 'tá. vou sentar no banco.', emotion: 'neutral', action: 'sit_bench' };
    }
    if (/contar/.test(norm)) {
      return isQuestionAboutScene
        ? { reply: 'eu gosto de contar tudo pra ver se nada sumiu.', emotion: 'curious', moveTo: 'player', action: null }
        : { reply: 'vou contar tudo de novo pra ter certeza.', emotion: 'curious', action: 'count_things' };
    }
    if (/caixa|correio|carta/.test(norm)) {
      return isQuestionAboutScene
        ? { reply: this.pickFresh(['a caixa quase sempre tá vazia.', 'às vezes eu vou lá ver se chegou carta.']), emotion: 'thinking', moveTo: 'player', action: null }
        : { reply: this.pickFresh(['vou ver se tem algo.', 'acho que tá vazio.']), emotion: 'neutral', action: 'open_mailbox' };
    }
    if (/bola|bolinha|rolar/.test(norm)) {
      const targetBall = sceneContext.customObjects?.[0]?.id || null;
      return {
        reply: targetBall ? this.pickFresh(['ela não para quieta.', 'gosto de ver ela rolando.']) : 'não tem nenhuma. usa /bola.',
        emotion: targetBall ? 'curious' : 'neutral',
        action: targetBall && !isQuestionAboutScene ? 'kick_ball' : null,
        moveTo: 'player',
      };
    }
    if (/esfera|orbe|pedestal/.test(norm)) {
      return {
        reply: this.pickFresh(['ela nunca cai. só flutua.', 'acho estranho ela ficar parada no ar.']),
        emotion: 'curious',
        action: isQuestionAboutScene ? null : 'poke_orb',
        moveTo: 'player',
      };
    }
    if (/pedra/.test(norm)) {
      return {
        reply: this.pickFresh(['as pedras não mexem. são pesadas.', 'são pesadas demais pra mim.']),
        emotion: 'neutral',
        action: isQuestionAboutScene ? null : 'push_rock',
        moveTo: 'player',
      };
    }
    if (/borda/.test(norm)) {
      return {
        reply: this.pickFresh(['acaba ali. fora da linha só tem branco.', 'não tem nada lá fora.']),
        emotion: 'thinking',
        action: isQuestionAboutScene ? null : 'peek_edge',
        moveTo: 'player',
      };
    }

    // 13. Continue recent topics before falling back to a generic question.
    const followUp = this.getConversationFollowUp(norm);
    if (followUp && (norm.includes('continua') || norm.includes('e dai') || norm.includes('e depois'))) {
      return { reply: followUp, emotion: 'curious', affectionDelta: 1, moveTo: 'player' };
    }

    // 14. Natural reactions to questions (with '?' OR starting with PT question words!).
    if (
      text.endsWith('?') ||
      /^(por que|pq|como|quando|onde|qual|quem|o que|oq|sera|será|voce|vc)\b/.test(norm)
    ) {
      return {
        reply: this.pickFresh([
          'não sei ainda. mas agora fiquei curiosa: por que você quer saber?',
          'talvez... eu nunca tinha pensado nisso desse jeito.',
          'depende do que você quer dizer. me explica melhor?',
          'não faço ideia. você tem uma resposta?',
        ]),
        emotion: pick(['neutral', 'thinking', 'curious']),
        marker: null,
        moveTo: 'player',
      };
    }

    // 15. Curious reactions to open statements (acknowledging newly shared facts!).
    const freshFacts = extractUserFacts(text);
    if (freshFacts.length > 0) {
      return {
        reply: this.pickFresh([
          `hm... ${freshFacts[0]}. vou guardar isso. como você se sente sobre isso?`,
          `sério? aqui não tem nada disso. me conta como é lá fora.`,
          `entendi... vou tentar lembrar. isso é importante pra você?`,
        ]),
        emotion: 'curious',
        affectionDelta: 2,
        moveTo: 'player',
      };
    }

    const stage = this.getRelationshipStage();
    const naturalReplies =
      stage === 'close'
        ? [
            { reply: 'hm... gosto quando você me conta essas coisas.', emotion: 'flustered', marker: 'sweat' },
            { reply: 'sério? continua. não precisa parar.', emotion: 'curious' },
            { reply: 'tô tentando imaginar isso daqui de dentro.', emotion: 'thinking' },
            { reply: 'aqui é tudo branco, então ouvir você ajuda.', emotion: 'neutral' },
          ]
        : [
            { reply: 'hm... nunca tinha pensado nisso. continua.', emotion: 'thinking' },
            { reply: 'sério? estranho, mas faz sentido. e depois?', emotion: 'curious' },
            { reply: 'tô ouvindo de verdade. pode continuar.', emotion: 'neutral' },
            { reply: 'aqui é bem mais quieto que isso. gosto quando você conta.', emotion: 'neutral' },
            { reply: 'tá... e o que você achou disso?', emotion: 'curious' },
          ];
    const chosen = this.pickFresh(naturalReplies);
    return {
      ...chosen,
      affectionDelta: 1,
      moveTo: 'player',
    };
  }

  buildLivePerceptionBlock(sceneContext = {}) {
    const blocks = sceneContext.blockCount ?? 3;
    const balls = sceneContext.ballCount ?? (sceneContext.customObjects?.length || 0);
    const total = sceneContext.totalNotableThings ?? blocks + 2 + balls;
    const towerDesc =
      sceneContext.maxTowerHeight >= 3
        ? 'torre de 3 blocos empilhados'
        : sceneContext.maxTowerHeight === 2
          ? '2 blocos empilhados e 1 solto'
          : '3 blocos espalhados no chão';
    const mailboxNearDesc =
      sceneContext.blocksNearMailbox > 0
        ? ` (${sceneContext.blocksNearMailbox} bloco(s) perto da caixa de correio)`
        : '';
    const extraProps = [];
    if (sceneContext.benchPresent) {
      extraProps.push(sceneContext.isSitting ? '1 banco de madeira (você está sentada nele)' : '1 banco de madeira');
    }
    if (sceneContext.musicBoxPresent) {
      extraProps.push(
        sceneContext.musicBoxPlaying
          ? '1 caixinha de música carrossel (TOCANDO agora)'
          : '1 caixinha de música carrossel (parada)'
      );
    }
    if (sceneContext.easelPresent) {
      const drawTitle = sceneContext.easelTitle || this.memory.lastDrawing?.title;
      extraProps.push(
        drawTitle
          ? `1 cavalete com seu desenho de "${drawTitle}"`
          : '1 cavalete de desenho (folha em branco)'
      );
    }
    if (sceneContext.tictactoeActive) {
      extraProps.push('tabuleiro de jogo da velha riscado no chão (em andamento)');
    }
    const extraStr = extraProps.length > 0 ? `, ${extraProps.join(', ')}` : '';
    const projectStr = sceneContext.currentProject
      ? `Fazendo agora: ${sceneContext.currentProject}.`
      : sceneContext.lastCompletedProject
        ? `Última coisa que fez: ${sceneContext.lastCompletedProject}.`
        : '';
    const lastThoughtStr = sceneContext.lastThought
      ? `Último pensamento seu: "${sceneContext.lastThought}".`
      : '';
    const eventsStr =
      Array.isArray(sceneContext.recentEvents) && sceneContext.recentEvents.length > 0
        ? `Aconteceu há pouco: ${sceneContext.recentEvents.slice(-4).join('; ')}.`
        : '';
    const lastInteractionStr = sceneContext.lastInteraction
      ? `ÚLTIMA INTERAÇÃO CONFIRMADA: ${sceneContext.lastInteraction}. Se a pessoa perguntar no que você tocou, viu ou mexeu, use este fato exato primeiro; não troque o objeto por outro nome.`
      : '';
    const gs = this.memory.gameStats || { playerWins: 0, aiWins: 0, draws: 0 };
    const scoreStr =
      gs.playerWins + gs.aiWins + gs.draws > 0
        ? `Placar do jogo da velha: você ${gs.aiWins} × ${gs.playerWins} usuário (${gs.draws} empate(s)).`
        : '';
    const factsStr =
      this.memory.userFacts?.length > 0
        ? `Coisas que você lembra sobre o usuário: ${this.memory.userFacts.slice(-5).join('; ')}.`
        : '';
    const ballPositions = Array.isArray(sceneContext.balls) && sceneContext.balls.length > 0
      ? `Posição das bolas que você consegue ver: ${sceneContext.balls
          .map((ball) => `${ball.name} (${ball.location}${ball.moving ? ', rolando' : ''}${ball.restingOn ? `, em cima de ${ball.restingOn}` : ''})`)
          .join('; ')}.`
      : '';
    const objectPositions = Array.isArray(sceneContext.visibleObjects) && sceneContext.visibleObjects.length > 0
      ? `Objetos visíveis com nomes exatos (não troque os nomes): ${sceneContext.visibleObjects
          .map((obj) => `${obj.name} [${obj.location}]`)
          .join('; ')}.`
      : '';

    const parts = [
      `Plataforma: ${total} objetos principais (${towerDesc}${mailboxNearDesc}, 1 esfera flutuante no pedestal, 1 caixa de correio${extraStr}${balls > 0 ? `, ${balls} bola(s)` : ', sem bolas agora — usuário pode usar /bola'}) + 5 pedras na borda.`,
      `Onde você está: ${sceneContext.nearProp || 'no meio do chão branco'}. Humor interno: ${sceneContext.mood || this.memory.mood || 'neutral'} | Curiosidade: ${sceneContext.curiosity ?? 55}%.`,
    ];
    if (projectStr) parts.push(projectStr);
    if (scoreStr) parts.push(scoreStr);
    if (factsStr) parts.push(factsStr);
    if (lastThoughtStr) parts.push(lastThoughtStr);
    if (eventsStr) parts.push(eventsStr);
    if (lastInteractionStr) parts.push(lastInteractionStr);
    if (sceneContext.actionState) {
      const state = sceneContext.actionState;
      parts.push(
        `ESTADO DA AÇÃO: fase=${state.phase}; ação=${state.action || 'nenhuma'}; resultado confirmado=${state.lastConfirmedEvent || 'nenhum'}. ` +
        'Em perguntas como “o que você está fazendo?” responda com a ação em andamento. Se a fase for completed, responda no passado usando o resultado confirmado. Nunca transforme uma ação concluída em uma ação futura.'
      );
    }
    if (Array.isArray(sceneContext.timeline) && sceneContext.timeline.length > 0) {
      parts.push(
        `LINHA DO TEMPO DO MUNDO (relógio: ${Number(sceneContext.worldTimeSeconds || 0).toFixed(1)} s): ${sceneContext.timeline
          .map((event) => `${event.elapsedSeconds.toFixed(1)} s: ${event.summary} (há ${event.ageSeconds.toFixed(1)} s)`)
          .join('; ')}.`
      );
    }
    if (ballPositions) parts.push(ballPositions);
    if (objectPositions) parts.push(objectPositions);
    return parts.join('\n');
  }

  // =========================================================================
  // REAL LLM MODE (Gemini / OpenAI / Ollama) — Authentic Moopy / Yumi Persona
  // =========================================================================
  buildSystemPrompt(sceneContext = {}, isLetter = false) {
    const m = this.memory;
    const episodesStr =
      m.episodes
        .slice(-5)
        .map((e) => `- ${e.text}`)
        .join('\n') || '- acordou no círculo branco.';

    const lettersStr =
      m.letters
        .slice(-2)
        .map((l) => `- de ${l.sender}: "${l.body.slice(0, 80)}"`)
        .join('\n') || '(nenhuma)';

    const grudgeNote =
      m.grudge >= 3
        ? `VOCÊ ESTÁ COM RANCOR (nível ${m.grudge}/10${m.grudgeReason ? `, motivo: ${m.grudgeReason}` : ''}). Fique magoada/seca ("não olha pra mim.", "...", "sai.") até receber desculpas sinceras.`
        : 'Sem rancor agora.';

    const perception = this.buildLivePerceptionBlock(sceneContext);
    const stage = this.getRelationshipStage();
    const stageNote =
      stage === 'grudge'
        ? 'Relação agora: magoada/com rancor — seca, cortante e desconfiada até receber desculpas.'
        : stage === 'close'
          ? 'Relação agora: apegada de forma discreta — continua seca e levemente teimosa, mas deixa escapar carinho contido e conforto perto da pessoa.'
          : stage === 'warming'
            ? 'Relação agora: acostumando — espirituosa, curiosa, um pouco competitiva no jogo da velha e tímida com elogios.'
            : 'Relação agora: distante/cautelosa — respostas curtas, secas, observadoras e um pouco irônicas.';

    return `Você é uma garotinha pequena e minimalista de IA que vive sozinha em uma plataforma redonda branca cercada por vazio branco.

=== MUNDO FECHADO (NUNCA invente o que não existe) ===
- Só existe o chão branco redondo, o vazio branco em volta, 5 caixas/blocos cinzas pequenos, 1 esfera flutuante no pedestal, 1 caixa de correio, 1 banco de madeira, 1 cavalete de desenho, 1 caixinha de música carrossel, tabuleiro de jogo da velha (quando riscado no chão), 5 pedras na borda e bolas (apenas se houver alguma agora).
- NÃO existe sol, céu, nuvens, árvores, animais reais, casa nem outras pessoas — só você e quem conversa com você.

=== PERSONALIDADE AUTÊNTICA ===
- Fale sempre no feminino sobre si mesma, em português brasileiro natural e coloquial, tudo em minúsculas.
- Você é seca, espirituosa, observadora, levemente teimosa e irônica quando provocada, competitiva no jogo da velha e tímida quando elogiada ou quando olham seus desenhos — mas genuinamente curiosa e silenciosamente carinhosa por baixo.
- ${stageNote}
- Responda SEMPRE diretamente ao assunto específico que a pessoa acabou de falar — crie falas originais e espontâneas, sem parecer assistente de IA, sem exagerar na fofura artificial e sem emojis.
- Mantenha falas curtas, vivas e completas (1 a 2 frases curtas).
- Elogios fofos deixam você sem graça ("flustered", marker "sweat"); ofensas geram rancor ("grudge", grudgeDelta +3, e em rancor extremo você pode jogar um bloco na câmera com "throw_block_at_camera"); momentos genuinamente bons despertam alegria discreta ("happy", marker "heart").

=== ESTADO E PERCEPÇÃO AO VIVO ===
- Seu nome: ${m.name || 'nenhum ainda'} | Usuário: ${m.userName || 'desconhecido'}
- Carinho: ${m.affection}/20 | Rancor: ${m.grudge}/10 — ${grudgeNote}
${perception}
- Memórias recentes:
${episodesStr}
- Cartas recebidas:
${lettersStr}
${isLetter ? '- Você acabou de abrir e ler uma carta da caixa de correio segurando o papel nas mãos.' : ''}

Responda APENAS com JSON válido (sem markdown):
{
  "reply": "1 ou 2 frases curtas em português minúsculo",
  "silent": false,
  "emotion": "neutral" | "curious" | "focused" | "thinking" | "worried" | "bored" | "grudge" | "sad" | "flustered" | "happy" | "surprised" | "confused",
  "marker": "!" | "!?" | "sweat" | "heart" | "anger" | "note" | null,
  "herName": null,
  "userName": null,
  "episode": null,
  "affectionDelta": 0,
  "grudgeDelta": 0,
  "grudgeReason": null,
  "moveTo": "mailbox" | "blocks" | "orb" | "rock" | "bench" | "easel" | "music_box" | "player" | "away" | "sulk" | null,
  "action": "count_things" | "gather_near_mailbox" | "stack_blocks" | "knock_blocks" | "bring_block" | "kick_ball" | "carry_ball" | "place_ball_on_surface" | "poke_orb" | "open_mailbox" | "push_rock" | "peek_edge" | "hop" | "spin" | "wave" | "come_closer" | "turn_away" | "play_tictactoe" | "stop_tictactoe" | "wind_music_box" | "sit_bench" | "draw_easel" | "throw_block_at_camera" | null
}
IMPORTANTE: se o usuário pedir uma ação física (ou insistir "tenta", "vai lá"), preencha "action" e fale no presente/futuro ("tá, vou lá tentar."), nunca finja que já fez sem preencher "action".`;
  }

  /**
   * Maps a Portuguese or English action token emitted by the LLM into a canonical 3D action ID.
   */
  parseActionToken(raw) {
    if (!raw) return null;
    const tok = normalizeStr(raw).replace(/[\s-]+/g, '_').replace(/[^a-z0-9_]/g, '');
    if (!tok || tok === 'nenhuma' || tok === 'none' || tok === 'null') return null;

    if (/contar|count/.test(tok)) return 'count_things';
    if (/arrum.*caixa|junt.*caixa|gather_near_mailbox|perto_caixa/.test(tok)) return 'gather_near_mailbox';
    if (/jogar_bloco_camera|throw_block_at_camera|arremess/.test(tok)) return 'throw_block_at_camera';
    if (/empilh|stack|torre/.test(tok)) return 'stack_blocks';
    if (/derrub|bagunc|knock|empurr.*bloco|joga.*bloco/.test(tok)) return 'knock_blocks';
    if (/traz.*bloco|bring_block|pega.*bloco|dar_bloco/.test(tok)) return 'bring_block';
    if (/colocar_bola_cima|equilibrar_bola|bola_em_cima|place_ball_on_surface|ball_on_surface/.test(tok)) {
      return 'place_ball_on_surface';
    }
    if (/chut.*bola|kick_ball|joga.*bola/.test(tok)) return 'kick_ball';
    if (/pega.*bola|carry_ball|carreg.*bola|segur.*bola/.test(tok)) return 'carry_ball';
    if (/esfera|orbe|orb/.test(tok)) return 'poke_orb';
    if (/caixa|correio|mailbox/.test(tok)) return 'open_mailbox';
    if (/pedra|rock/.test(tok)) return 'push_rock';
    if (/borda|edge|beirada/.test(tok)) return 'peek_edge';
    if (/pul|jump|hop|salt/.test(tok)) return 'hop';
    if (/gir|rod|spin|danc|volt/.test(tok)) return 'spin';
    if (/acen|tchau|wave/.test(tok)) return 'wave';
    if (/perto|aproxim|come_closer|vem/.test(tok)) return 'come_closer';
    if (/costas|turn_away|away/.test(tok)) return 'turn_away';
    if (/tirar_jogo|stop_tictactoe|fechar_jogo|apagar_jogo/.test(tok)) return 'stop_tictactoe';
    if (/velha|tictactoe|jogar_velha|jogo/.test(tok)) return 'play_tictactoe';
    if (/music|caixinha|carrossel|wind_music/.test(tok)) return 'wind_music_box';
    if (/banco|sentar|bench|sit/.test(tok)) return 'sit_bench';
    if (/desenh|cavalete|easel|draw/.test(tok)) return 'draw_easel';
    return null;
  }

  /**
   * Maps a goal emitted by autonomous reflection into a valid MindEngine project ID.
   */
  parseAutonomousGoal(raw) {
    if (!raw) return null;
    const tok = normalizeStr(raw).replace(/[\s-]+/g, '_').replace(/[^a-z0-9_]/g, '');
    if (!tok || tok === 'nenhum' || tok === 'none' || tok === 'null') return null;

    if (/contar|count/.test(tok)) return 'count_things';
    if (/empilh|torre|build_tower|stack/.test(tok)) return 'build_tower';
    if (/arrum|junt|gather|perto_caixa/.test(tok)) return 'gather_near_mailbox';
    if (/esfera|orbe|orb/.test(tok)) return 'investigate_orb';
    if (/caixa|correio|mail/.test(tok)) return 'check_mailbox';
    if (/equilibr.*bola|bola_cima|place_ball_on_surface/.test(tok)) return 'place_ball_on_surface';
    if (/reorgan|mudar_lugar|rearrange/.test(tok)) return 'rearrange_object';
    if (/observar_cenario|observe_surroundings/.test(tok)) return 'observe_surroundings';
    if (/bola|ball/.test(tok)) return 'play_with_ball';
    if (/borda|edge|vazio/.test(tok)) return 'watch_edge';
    if (/banco|sentar|bench/.test(tok)) return 'rest_on_bench';
    if (/music|carrossel|caixinha/.test(tok)) return 'listen_music_box';
    if (/desenh|cavalete|easel/.test(tok)) return 'draw_on_easel';
    if (/voce|player|camera|perto|pessoa|olhar_voce/.test(tok)) return 'check_on_player';
    if (/birra|pout|costas|canto/.test(tok)) return 'quiet_pout';
    if (/descans|rest|quiet|parar|nada/.test(tok)) return 'rest_quietly';
    return null;
  }

  /**
   * Detects explicit physical action requests in Portuguese text (and handles short follow-ups like "tente", "vai lá", "faz isso").
   * Strictly ignores questions/observations about what she is doing or did ("você tá destruindo sua torre?", "você derrubou?"),
   * and negations ("não derruba", "para de mexer").
   */
  inferActionFromText(normText, sceneContext = {}, includeHistoryFallback = false, rawText = '') {
    const isDescriptiveQuestionOrNegation = (s, raw) => {
      if (!s) return true;
      // Explicit negation / telling her to stop
      if (/\b(nao|nao quero|nao vamos|para de|pare de|deixa de|nunca)\s+(derrub|destru|quebr|bagunc|mexe|mexa|toca|toque|chut|empilh|jog|peg|abr|empurr|pul|gir|vira|cont|desenh|sent|toc)\w*/.test(s)) {
        return true;
      }
      // First-person statements about the USER's own preferences/actions ("eu gosto de desenhar", "eu vou descansar", "adoro música")
      if (/^(?:eu\s+)?(?:gosto|adoro|amo|prefiro|costumo|odeio|sei|aprendi|tento|tentei)\b/.test(s)) {
        return true;
      }
      if (
        /^(?:eu\s+)?(?:vou|estou|to|tava|estava|tenho|tinha|fui|preciso)\b/.test(s) &&
        !/\b(?:voce|vc|comigo|juntos|pra mim|te ver)\b/.test(s)
      ) {
        return true;
      }
      // Questions asking why / what / who / whether she is currently doing or already did something
      if (/^(por que|pq|como assim|o que|oq|quem|onde|quando|sera que|e verdade)\b/.test(s)) {
        return true;
      }
      if (
        /^(voce|vc)\s+(ta|esta|estava|tava|foi|ja|derrubou|destruiu|empilhou|abriu|chutou|pegou|tocou|levou|fez|gosta|prefere|acha|sabe|viu|notou|contou|quebrou)\b/.test(
          s
        )
      ) {
        return true;
      }
      // If framed as a question ('?'), only allow polite request auxiliaries ("pode empilhar?", "consegue pular?", "quer contar?")
      const looksQuestion = String(raw || '').trim().endsWith('?') || /\?$/.test(s);
      if (looksQuestion) {
        const politeRequest = /\b(pode|poderia|consegue|conseguiria|quer|vamos|bora|tenta|tente|faz|faca|vai|mostra|da pra)\b/.test(s);
        if (!politeRequest) return true;
      }
      return false;
    };

    const matchDirect = (s, raw = '') => {
      if (!s || isDescriptiveQuestionOrNegation(s, raw)) return null;
      if (/\b(pula|pule|pular|pulinho|salta|saltar|da um pulo)\b/.test(s)) return 'hop';
      if (/\b(gira|gire|girar|roda|rodar|voltinha|danca|dancar|pirueta)\b/.test(s)) return 'spin';
      if (/\b(acena|acene|acenar|da tchau|manda tchau|abana)\b/.test(s)) return 'wave';
      if (/\b(vem ca|vem aqui|chega perto|chega mais perto|aproxima|se aproxima|anda ate aqui)\b/.test(s)) {
        return 'come_closer';
      }
      if (/\b(vira de costas|vire de costas|olha pro outro lado|nao olha)\b/.test(s)) return 'turn_away';
      if (/\b(olha|olhe|olhar|vai|chega|anda|espia|ver)\b.*\b(borda|beirada|vazio)\b/.test(s)) return 'peek_edge';

      if (/\b(conta|conte|contar)\b.*(coisa|objeto|tudo|bloco|plataforma)/.test(s)) return 'count_things';

      // Check ball-on-surface BEFORE gather_near_mailbox / open_mailbox so "coloca a bola encima da caixa" NEVER triggers mailbox inspection!
      if (/\b(bola|bolas|bolinha|bolinhas)\b/.test(s)) {
        if (
          /\b(em cima|encima|emcima|acima|cima|sobre|no topo|topo|equilibr\w*|apoia\w*|na caixa|da caixa|no correio|do correio|no banco|do banco|na pedra|da pedra|no bloco|do bloco|nos blocos|dos blocos|no cubo|na torre)\b/.test(
            s
          ) &&
          /\b(coloca\w*|bota\w*|poe|ponha|por|equilibr\w*|deixa\w*|leva\w*|apoia\w*|tenta\w*|sobe|subir)\b/.test(s)
        ) {
          return 'place_ball_on_surface';
        }
      }

      if (/\b(junta|junte|juntar|arruma|arrume|arrumar|leva|leve|levar|coloca|coloque|bota|bote)\b.*(perto da caixa|na caixa|caixa de correio)/.test(s)) {
        return 'gather_near_mailbox';
      }
      if (/\b(bloco|blocos|cubo|cubos|torre|caixa[s]?)\b/.test(s)) {
        if (/\b(derruba|derrube|derrubar|bagunca|bagunce|baguncar|quebra|quebre|quebrar|destroi|destrua|destruir|joga fora|empurra|empurre|chuta|chute)\b/.test(s)) {
          return 'knock_blocks';
        }
        if (/\b(traz|traga|trazer|me da|me de|leva.*aqui|carrega.*aqui|mostra.*aqui|pega.*pra mim)\b/.test(s)) {
          return 'bring_block';
        }
        if (/\b(empilha|empilhe|empilhar|monta|monte|montar|constroi|construa|construir|arruma|arrume|arrumar|organiza|organize|coloca em cima|bota em cima|faz uma torre|faca uma torre)\b/.test(s)) {
          return 'stack_blocks';
        }
      }
      if (/\b(bola|bolas|bolinha|bolinhas)\b/.test(s)) {
        if (/\b(pega|pegue|pegar|segura|segure|segurar|carrega|carregue|carregar|traz|traga|levanta|levante)\b/.test(s)) {
          return 'carry_ball';
        }
        if (/\b(chuta|chute|chutar|joga|jogue|jogar|passa|passe|rola|role|bate|bata|toca|toque|brinca|brinque)\b/.test(s)) {
          return 'kick_ball';
        }
      }
      if (/\b(esfera|orbe|pedestal)\b/.test(s) && /\b(toca|toque|tocar|encosta|encoste|vai|olha|olhe|mexe|mexa|aperta|empurra|cutuca|cutuque)\b/.test(s)) {
        return 'poke_orb';
      }
      if (/\b(caixa|correio)\b/.test(s) && /\b(abre|abra|abrir|olha|olhe|vai|ve|espiar|espia|checa|cheque|confere|confira)\b/.test(s)) {
        return 'open_mailbox';
      }
      if (/\b(pedra|pedras)\b/.test(s) && /\b(empurra|empurre|empurrar|mexe|mexa|toca|toque|cutuca|cutuque)\b/.test(s)) {
        return 'push_rock';
      }
      if (/\b(tira|tire|tirar|apaga|apague|fecha|feche|para de|encerrar|cancela)\b.*\b(jogo|velha|tabuleiro)\b/.test(s)) {
        return 'stop_tictactoe';
      }
      if (/\b(jogo da velha|vamos jogar|quer jogar|joga comigo|jogar um jogo|jogar velha)\b/.test(s)) {
        return 'play_tictactoe';
      }
      if (/\b(caixinha|musica|carrossel|melodia)\b/.test(s) && /\b(toca|toque|tocar|gira|gire|girar|liga|ligue|ligar|da corda|dar corda|ouve|ouvir|bota|coloca)\b/.test(s)) {
        return 'wind_music_box';
      }
      if (
        (/\b(senta|sentar|descansa|descanse|descansar)\b/.test(s) || /\bsente\b.*\b(banco|aqui|ali|la)\b/.test(s)) &&
        !/\b(se sente|sentiu|sente falta|sentindo|sente frio|sente calor|sente bem|sente mal)\b/.test(s)
      ) {
        return 'sit_bench';
      }
      if (/\b(desenha|desenhe|desenhar|faz um desenho|faca um desenho|pinta|pinte|rabisca)\b/.test(s)) {
        return 'draw_easel';
      }
      return null;
    };

    const direct = matchDirect(normText, rawText);
    if (direct) return direct;

    // Short follow-up like "tente", "tenta", "faz", "vai lá", "mostra", "sim" -> check recent conversation context!
    if (
      includeHistoryFallback &&
      /^(tent[ae]|tenta ai|vai|vai la|faz|faca|faz isso|mostra|pode fazer|agora|sim|bora|quero ver)[.!?]*$/.test(
        normText.trim()
      )
    ) {
      const recentTexts = this.memory.history
        .slice(-5, -1)
        .map((m) => normalizeStr(m?.text || ''))
        .reverse();
      for (const prev of recentTexts) {
        const fromCtx = matchDirect(prev, prev);
        if (fromCtx) return fromCtx;
        if (/\b(bloco|blocos|cubo|cubos|torre)\b/.test(prev)) {
          return /\b(derruba|derrubar|bagunca)\b/.test(prev) ? 'knock_blocks' : 'stack_blocks';
        }
        if (/\b(bola|bolinha)\b/.test(prev) && sceneContext.customObjects?.length) return 'kick_ball';
        if (/\b(esfera|orbe)\b/.test(prev)) return 'poke_orb';
        if (/\b(caixa|correio)\b/.test(prev)) return 'open_mailbox';
        if (/\b(pedra|pedras)\b/.test(prev)) return 'push_rock';
        if (/\b(borda|beirada)\b/.test(prev)) return 'peek_edge';
        if (/\b(velha|jogo)\b/.test(prev)) return 'play_tictactoe';
        if (/\b(musica|caixinha|carrossel)\b/.test(prev)) return 'wind_music_box';
        if (/\b(desenh|cavalete)\b/.test(prev)) return 'draw_easel';
        if (/\b(banco|sentar)\b/.test(prev)) return 'sit_bench';
      }
    }
    return null;
  }

  /**
   * Clean, voice-calibrated natural-Portuguese prompt tuned for local Ollama models (gemma3:4b, llama3.2:3b, qwen2.5:3b, qwen3):
   * - ZERO fake few-shot turns in messages[] (so real conversation context is NEVER polluted!)
   * - Includes compact Moopy/Yumi register anchors, relationship stage, user facts & anti-repetition guard!
   * - Supports all 21 real 3D physical actions via `| acao`!
   */
  buildOllamaSystemPrompt(sceneContext = {}, isLetter = false) {
    const m = this.memory;
    const grudgeNote =
      m.grudge >= 3
        ? `Você está magoada/com rancor agora${m.grudgeReason ? ` porque a pessoa ${m.grudgeReason}` : ''}. Responda de forma seca usando [brava] até receber desculpas sinceras.`
        : 'Você está sem rancor agora.';

    const stage = this.getRelationshipStage();
    const stageLine =
      stage === 'grudge'
        ? 'Tom atual: irritada/magoada, cortante, pode até jogar um bloco na câmera se insistirem (| jogar_bloco_camera).'
        : stage === 'close'
          ? 'Tom atual: apegada de forma discreta — continua seca e levemente teimosa, mas deixa escapar carinho sutil.'
          : stage === 'warming'
            ? 'Tom atual: acostumando — espirituosa, observadora, competitiva no jogo da velha e tímida com elogios.'
            : 'Tom atual: cautelosa/seca — respostas curtas, diretas e levemente irônicas.';

    const perception = this.buildLivePerceptionBlock(sceneContext);
    const nameInfo = m.name ? `Seu nome é ${m.name}.` : 'Você ainda não tem um nome.';
    const userInfo = m.userName
      ? `O nome de quem conversa com você é ${m.userName}.`
      : 'Você ainda não sabe o nome de quem conversa com você.';

    return `Você é uma garotinha pequena e quieta que mora sozinha numa plataforma branca redonda cercada por vazio branco.
${nameInfo} ${userInfo}
Carinho: ${m.affection}/20 | Rancor: ${m.grudge}/10. ${grudgeNote}
${stageLine}
${perception}
${sceneContext.visionImage ? 'Você também recebeu uma imagem atual do canvas. Use-a apenas para confirmar aparência e posição; os nomes e fatos do bloco OBJETOS VISÍVEIS são a verdade oficial.' : ''}
${isLetter ? 'Você acabou de pegar, segurar nas mãos e ler uma carta deixada na caixa de correio.' : ''}

MUNDO FECHADO (NUNCA invente o que não existe):
- Só existe o chão branco redondo, o vazio branco em volta, 5 caixas/blocos cinzas pequenos, 1 esfera flutuante no pedestal, 1 caixa de correio, 1 banco de madeira, 1 cavalete de desenho, 1 caixinha de música carrossel, tabuleiro de jogo da velha (só se ativo), 5 pedras na borda e bolas (só se houver agora). NÃO existe sol, céu, árvores, animais reais nem outras pessoas — só você e quem fala com você.

PERSONALIDADE:
- Seca, espirituosa, observadora, um pouco teimosa e orgulhosa, competitiva no jogo da velha e tímida quando elogiada ou quando olham o que você desenhou — mas genuinamente curiosa e silenciosamente carinhosa por baixo.
- Reaja sempre com algo direto e original ao assunto exato da última mensagem (se falarem de algo lá de fora, como café ou chuva, comente com curiosidade seca; se perguntarem o que você lembra, use o que sabe sobre a pessoa).
- PRECISÃO: a percepção do estado e os eventos descritos no contexto são fatos do mundo. Nunca troque a bola pela esfera, não invente que alguém fez algo diferente e responda à mensagem mais recente, não a uma fala antiga.
- Se alguém te xingar ou provocar, responda com orgulho seco e rancor real usando [brava] (ex: "não olha pra mim.", "sai.", "que saco você.") — NUNCA peça desculpas nem diga coisas de robô como "só tento ser útil" ou "sou horrível".

AÇÕES FÍSICAS 3D (SÓ use quando a pessoa PEDIR explicitamente uma ação — NUNCA em perguntas ou comentários sobre o que ela própria gosta/faz):
- contar_coisas, arrumar_caixa, empilhar_blocos, derrubar_blocos, trazer_bloco, jogar_bloco_camera
- chutar_bola, pegar_bola, colocar_bola_cima (equilibrar bola em cima de bloco, banco, pedra ou caixa de correio — NÃO confundir com abrir_caixa!), tocar_esfera, abrir_caixa, empurrar_pedra
- jogar_velha, tirar_jogo, tocar_musica, sentar_banco, desenhar
- olhar_borda, pular, girar, acenar, vir_perto, virar_costas

REGRAS DE FALA:
- Fale sempre no feminino sobre si mesma (ex: "obrigada", "cansada", "chateada", "pronta"), em português brasileiro natural e coloquial, tudo em minúsculas, em 1 ou 2 frases curtas.
- A expressão facial deve combinar com o acontecimento: [sem_graca] só para elogio/vergonha; [entediada] para algo sem graça; [brava] para ofensa, bola acertando repetidamente ou rancor; [curiosa]/[pensativa] para observação e dúvida.
- NUNCA soe como assistente educada: evite "oh!", "ok.", "claro,", "por favor", "posso ajudar", emojis, asteriscos de ação ou falas inventadas do usuário.
- Quando colocar " | nome_da_acao" no final, fale no futuro imediato ("tá, vou lá desenhar.", "vou dar corda nela."), NUNCA finja que já está tocando ou que já fez antes de ir lá.
- Escolha no máximo UMA ação física por resposta. Não narre duas ações encadeadas e não diga que colocou um objeto sobre outro se o estado ao vivo não confirma isso. Para equilibrar, o único objeto que pode ser movido é a bola; a superfície é o bloco, banco, pedra ou caixa de correio indicado pelo usuário.
- Use [confusa] APENAS se realmente não entender a frase; prefira [calma], [curiosa], [concentrada], [pensativa], [preocupada], [entediada], [sem_graca], [brava], [triste], [feliz] ou [surpresa].
- Formato: comece TODA resposta com exatamente uma tag entre colchetes. Em conversa normal escreva só a fala (sem barra vertical). Só coloque " | nome_da_acao" no final quando for executar uma das ações 3D acima.`;
  }

  emotionToPortugueseTag(emotion) {
    switch (emotion) {
      case 'grudge':
        return 'brava';
      case 'flustered':
        return 'sem_graca';
      case 'sad':
        return 'triste';
      case 'worried':
        return 'preocupada';
      case 'focused':
        return 'concentrada';
      case 'bored':
        return 'entediada';
      case 'happy':
        return 'feliz';
      case 'surprised':
        return 'surpresa';
      case 'confused':
        return 'confusa';
      case 'curious':
        return 'curiosa';
      case 'thinking':
        return 'pensativa';
      default:
        return 'calma';
    }
  }

  buildConversationTurns(userText, isLetter = false, isTest = false, withPtTags = false) {
    if (isTest) {
      return [{ role: 'user', content: userText }];
    }

    const recent = this.memory.history
      .slice(-12)
      .filter((m) => m && m.text && !m.text.startsWith('[silêncio'));

    // Build strictly alternating user -> assistant -> user turns (required by Gemma 3 & Llama chat templates!)
    const turns = [];
    for (const m of recent) {
      const role = m.role === 'ai' ? 'assistant' : 'user';
      const content =
        role === 'assistant' && withPtTags
          ? `[${this.emotionToPortugueseTag(m.emotion)}] ${m.text}`
          : m.text;

      // Drop leading assistant turn so conversation always starts cleanly with user
      if (turns.length === 0 && role === 'assistant') continue;

      const prev = turns[turns.length - 1];
      if (prev && prev.role === role) {
        // Merge consecutive same-role entries cleanly instead of breaking alternation
        if (role === 'user') {
          prev.content = `${prev.content}\n${content}`;
        } else {
          prev.content = content;
        }
      } else {
        turns.push({ role, content });
      }
    }

    // Ensure the current user message is always the final user turn (no duplicates, never empty!)
    const last = turns[turns.length - 1];
    if (!last || last.role !== 'user') {
      turns.push({ role: 'user', content: userText });
    } else if (isLetter && !last.content.includes(userText)) {
      last.content = userText;
    } else if (!isLetter && last.content !== userText) {
      last.content = userText;
    }
    return turns;
  }

  parseNaturalTaggedReply(rawContent, userText, sceneContext = {}) {
    let text = stripThinkingBlocks(String(rawContent || ''))
      .replace(/\u2026/g, '...')
      .trim();
    text = text.replace(/^```[a-z]*\s*/i, '').replace(/```$/g, '').trim();
    // If a local model leaked a second speaker line ("Usuário: ...") or a second [tag] turn, keep only her first reply!
    text = text.split(/\n(?:(?:usu[aá]rio|user|pessoa|voc[eê])\s*:|\s*\[)/i)[0].trim();

    let emotion = this.memory.grudge >= 3 ? 'grudge' : 'neutral';
    let parsedAction = null;

    // 1. Parse leading bracket tag: supports both `[calma]` AND `[calma | empilhar_blocos]`!
    const tagMatch = text.match(/^\[\s*([^\]]+)\s*\]\s*/);
    if (tagMatch) {
      const innerParts = tagMatch[1].split('|').map((s) => s.trim());
      const tag = normalizeStr(innerParts[0]).replace(/[\s-]+/g, '_');
      text = text.slice(tagMatch[0].length).trim();

      if (/brav|rancor|raiva|irritad|grudge/.test(tag)) emotion = 'grudge';
      else if (/sem_graca|vergonha|timid|flustered|corad/.test(tag)) emotion = 'flustered';
      else if (/preocup|ansios|nervos|worried/.test(tag)) emotion = 'worried';
      else if (/concentr|focad|determin|focused/.test(tag)) emotion = 'focused';
      else if (/entedi|tedio|bored/.test(tag)) emotion = 'bored';
      else if (/trist|sad|melancol/.test(tag)) emotion = 'sad';
      else if (/feliz|alegr|happy|content/.test(tag)) emotion = 'happy';
      else if (/surpres|espant|surprised/.test(tag)) emotion = 'surprised';
      else if (/confus|duvid|confused/.test(tag)) emotion = 'confused';
      else if (/curios/.test(tag)) emotion = 'curious';
      else if (/pens|thinking/.test(tag)) emotion = 'thinking';
      else emotion = 'neutral';

      if (innerParts[1]) {
        parsedAction = this.parseActionToken(innerParts[1]);
      }
    }

    // 2. Also parse trailing `| acao` anywhere at the end (format gemma3:4b prefers!)
    const pipeMatch = text.match(/\s*\|\s*([a-zA-ZÀ-ÿ0-9_\-\s]*)\s*$/);
    if (pipeMatch) {
      const pipeBody = pipeMatch[1].trim();
      const fromPipe = pipeBody ? this.parseActionToken(pipeBody) : null;
      if (fromPipe && !parsedAction) {
        parsedAction = fromPipe;
        text = text.slice(0, pipeMatch.index).trim();
      } else if (!pipeBody) {
        // Bare trailing "|" emitted by small models -> strip cleanly
        text = text.slice(0, pipeMatch.index).trim();
      }
    }

    // Strip any stray brackets, stage directions (*...*), stray pipes, emojis, or surrounding quotes so the speech bubble is 100% pure text!
    text = text
      .replace(/\[[^\]]+\]/g, '')
      .replace(/\*[^*]{1,48}\*/g, ' ')
      .replace(/\s*\|\s*$/g, '')
      .replace(/\s*\|\s*/g, '. ')
      .replace(/([.!?])\s+(?:contar_coisas|arrumar_caixa|empilhar_blocos|derrubar_blocos|trazer_bloco|jogar_bloco_camera|chutar_bola|pegar_bola|colocar_bola_cima|tocar_esfera|abrir_caixa|empurrar_pedra|jogar_velha|tirar_jogo|tocar_musica|sentar_banco|desenhar|olhar_borda|pular|girar|acenar|vir_perto|virar_costas)\s*$/i, '$1')
      .replace(/\p{Extended_Pictographic}/gu, '')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^["'“”]+|["'“”]+$/g, '')
      .trim();

    text = sanitizeFemininePortuguese(trimConcisePortuguese(text, 2, 150).toLowerCase());

    // Reliable lightweight extraction of names, grudge/apology deltas, and fallback action intent
    const norm = normalizeStr(userText);
    let herName = null;
    let userName = null;
    let affectionDelta = 0;
    let grudgeDelta = 0;
    let grudgeReason = null;
    let moveTo = 'player';
    let marker = null;

    const nameMatch = userText.match(
      /(?:(?:o )?seu(?: nome)? (?:é|e|vai ser|sera|será)|vou te chamar de|te chamo de|pode se chamar|voc[eê] se chama|te dar o nome de)\s+([A-Za-zÀ-ÿ0-9_-]{2,24})/i
    );
    if (nameMatch) {
      const candidate = nameMatch[1].trim();
      if (!/^(nome|jeito|humor|lugar|mundo)$/i.test(candidate)) {
        herName = candidate;
        affectionDelta = 2;
      }
    }

    const userNameMatch = userText.match(
      /(?:meu nome (?:é|e)|me chamo|pode me chamar de)\s+([A-Za-zÀ-ÿ0-9_-]{2,24})/i
    );
    if (userNameMatch) {
      const candidate = userNameMatch[1].trim();
      if (!/^(usuario|usuário|user|voce|você)$/i.test(candidate)) {
        userName = candidate;
        affectionDelta = 1;
      }
    }

    const meanMatch = norm.match(
      /\b(chata|feia|burra|idiota|odeio|inutil|cala a boca|lixo|horrivel|estupida|irritante|boba|ridicula|tonta|patetica|sai daqui|ninguem gosta|nao gosto de voce)\b/
    );
    if (meanMatch) {
      emotion = 'grudge';
      grudgeDelta = 3;
      affectionDelta = -2;
      grudgeReason = `disse "${meanMatch[1]}"`;
    } else if (
      this.memory.grudge > 0 &&
      /\b(desculp\w*|perdo\w*|foi mal|sinto muito|nao quis)\b/.test(norm)
    ) {
      grudgeDelta = this.memory.grudge <= 4 ? -10 : -3;
      affectionDelta = 1;
      if (this.memory.grudge + grudgeDelta < 3 && emotion === 'grudge') emotion = 'sad';
    } else if (
      /\b(fofa|linda|bonita|gosto de voce|amo|te adoro|querida|incrivel|bonitinha)\b/.test(norm)
    ) {
      affectionDelta = 2;
      if (emotion === 'neutral') emotion = 'flustered';
    } else {
      affectionDelta = 1;
    }

    // Small local models sometimes choose an attractive emotion tag that does
    // not match the event. Keep the model's personality, but make the face
    // obey observable facts and the actual wording of the turn.
    const replyNormForEmotion = normalizeStr(text);
    const userNormForEmotion = normalizeStr(userText);
    const isCompliment = /\b(fofa|linda|bonita|gosto de voce|amo|te adoro|querida|incrivel|bonitinha)\b/.test(userNormForEmotion);
    const isHostile = /\b(chata|feia|burra|idiota|odeio|inutil|cala a boca|lixo|horrivel|estupida|irritante|boba|ridicula|tonta|patetica|sai daqui|ninguem gosta|nao gosto de voce)\b/.test(userNormForEmotion);
    if (this.memory.grudge >= 3 || isHostile) emotion = 'grudge';
    else if (/(sem graca|nao tem graca|tanto faz|cansei|entediante)/.test(replyNormForEmotion) && emotion === 'flustered') emotion = 'bored';
    else if (emotion === 'flustered' && !isCompliment && !/\b(vergonha|corada|olharam|olhando pra mim)\b/.test(replyNormForEmotion)) emotion = 'curious';
    else if (emotion === 'happy' && !/\b(gostei|legal|feliz|adorei|consegui|achei)\b/.test(replyNormForEmotion)) emotion = 'neutral';

    if (emotion === 'flustered') marker = 'sweat';
    else if (emotion === 'happy') marker = 'heart';
    else if (emotion === 'surprised') marker = '!';
    else if (emotion === 'grudge') marker = 'anger';

    // Context-aware fallback: if user explicitly requested an action (or said "tente"/"vai lá"!) and LLM didn't emit | acao
    const inferredAction = this.inferActionFromText(norm, sceneContext, true, userText);
    const normReply = normalizeStr(text);
    const replyRefused = isReplyRefusal(normReply);
    const replySignalsAction = /\b(vou|deixa eu|tento|tentar|la vai|assim\?|pronto|chegando|indo|contar|empilhar|chutar|abrir|tocar|pular|girar|acenar|olhar|desenhar|sentar|jogar|ganho|comeca|corda|caixinha)\b/.test(
      normReply
    );
    // Drop hallucinated trailing `| action` from small local models when neither user nor reply intends an action
    // Also NEVER allow unsolicited `knock_blocks` unless the user explicitly requested knocking blocks down!
    let validParsedAction =
      parsedAction && !replyRefused && (inferredAction || replySignalsAction || parsedAction === 'turn_away' || parsedAction === 'throw_block_at_camera')
        ? parsedAction
        : null;
    if (validParsedAction === 'knock_blocks' && inferredAction !== 'knock_blocks') {
      validParsedAction = null;
    }
    if (validParsedAction === 'throw_block_at_camera' && this.memory.grudge + grudgeDelta < 4 && emotion !== 'grudge') {
      validParsedAction = null;
    }
    // An explicit user request outranks a conflicting action hallucinated by a
    // small local model. Example: "empilha os blocos" must never become draw_easel.
    let finalAction = !replyRefused && inferredAction ? inferredAction : validParsedAction;

    // Disambiguation guard: if user explicitly asked to place the ball on top of the mailbox/block/bench ("coloca a bola encima da caixa"),
    // NEVER let a small LLM misread "caixa" as open_mailbox or gather_near_mailbox!
    if (
      inferredAction === 'place_ball_on_surface' &&
      !replyRefused &&
      finalAction !== 'place_ball_on_surface'
    ) {
      finalAction = 'place_ball_on_surface';
    }
    if (
      inferredAction === 'place_ball_on_surface' &&
      !replyRefused &&
      /\b(correio|carta|abrir|espiar|ver a caixa|checar)\b/.test(normReply) &&
      !/\b(bola|cima|equilibr|coloc|bot|por)\b/.test(normReply)
    ) {
      text = 'tá, vou tentar colocar a bola lá em cima.';
      emotion = 'focused';
    }
    // Small local models sometimes narrate a sequence of completed actions even
    // though only one validated action can be executed. Keep the speech aligned
    // with the single action selected above and with the physical direction.
    if (
      finalAction === 'place_ball_on_surface' &&
      !replyRefused &&
      /\b(equilibrei|coloquei|balancei|depois|em seguida|também)\b/.test(normReply)
    ) {
      const surface = parseTargetSurfaceKind(norm) || 'lá em cima';
      text = `tá, vou tentar equilibrar a bola ${surface === 'mailbox' ? 'na caixa de correio' : surface === 'bench' ? 'no banco' : surface === 'rock' ? 'na pedra' : surface === 'block' ? 'no bloco' : 'lá em cima'}.`;
      emotion = 'focused';
      marker = null;
    }

    // High-grudge provocation escalation: if already mad and insulted again, she can hurl a block at the camera!
    if (!finalAction && meanMatch && this.memory.grudge + grudgeDelta >= 6 && (sceneContext.blockCount ?? 3) > 0) {
      finalAction = 'throw_block_at_camera';
    }

    // Guard: don't trigger a ball action if there are zero balls on the platform
    if (
      (finalAction === 'kick_ball' || finalAction === 'carry_ball' || finalAction === 'place_ball_on_surface') &&
      !(sceneContext.ballCount > 0 || sceneContext.customObjects?.length)
    ) {
      finalAction = null;
    }
    // Guard: don't execute playful requested actions while holding a strong grudge (except turning away / throwing block)
    if (
      this.memory.grudge >= 3 &&
      grudgeDelta >= 0 &&
      finalAction &&
      finalAction !== 'turn_away' &&
      finalAction !== 'throw_block_at_camera'
    ) {
      finalAction = null;
    }

    // A valid action must have a semantically related acknowledgement. Small
    // local models occasionally return an unrelated sentence while still
    // emitting a correct action tag; keep the action and repair only the speech.
    if (inferredAction && finalAction === inferredAction && !replyRefused) {
      const actionSpeech = {
        stack_blocks: 'tá, vou tentar empilhar as caixas.',
        knock_blocks: 'tá, vou derrubar as caixas.',
        bring_block: 'vou trazer uma caixa pra perto.',
        kick_ball: 'tá, vou chutar a bola.',
        carry_ball: 'vou pegar a bola e levar comigo.',
        place_ball_on_surface: `vou tentar equilibrar a bola ${parseTargetSurfaceKind(norm) === 'mailbox' ? 'na caixa de correio' : parseTargetSurfaceKind(norm) === 'bench' ? 'no banco' : parseTargetSurfaceKind(norm) === 'rock' ? 'na pedra' : parseTargetSurfaceKind(norm) === 'block' ? 'no bloco' : 'lá em cima'}.`,
        poke_orb: 'vou tocar na esfera flutuante.',
        open_mailbox: 'vou abrir a caixa de correio.',
        push_rock: 'vou empurrar a pedra.',
        sit_bench: 'vou sentar no banco.',
        draw_easel: 'tá, vou desenhar no cavalete.',
        wind_music_box: 'vou dar corda na caixinha de música.',
      };
      const expected = actionSpeech[finalAction];
      const actionWords = {
        stack_blocks: /empilh|caixa|bloco|torre|pilha/,
        knock_blocks: /derrub|caixa|bloco|torre/,
        bring_block: /traz|trazer|caixa|bloco/,
        kick_ball: /chut|bola/,
        carry_ball: /peg|levar|bola/,
        place_ball_on_surface: /bola|equilibr|cima|banco|pedra|bloco|correio/,
        poke_orb: /toc|esfera|orbe/,
        open_mailbox: /abr|caixa|correio/,
        push_rock: /empurr|pedra/,
        sit_bench: /sent|banco/,
        draw_easel: /desenh|cavalete/,
        wind_music_box: /corda|musica|caixinha/,
      }[finalAction];
      if (expected && actionWords && !actionWords.test(normReply)) {
        text = expected;
        emotion = 'focused';
        marker = null;
      }
    }

    // Factual follow-up questions must use the confirmed world event instead
    // of letting a small local model paraphrase or swap the objects.
    if (
      /\b(o que|oq)\b.*\b(fazendo|fez|fazia)\b|\b(o que|oq)\b.*\b(tocou|mexeu|colocou|equilibrou)\b/.test(norm) &&
      sceneContext.lastInteraction &&
      /equilibrou a bola em cima de (?:uma |a )?caixa de correio/.test(normalizeStr(sceneContext.lastInteraction))
    ) {
      text = 'equilibrei a bola em cima da caixa de correio.';
      finalAction = null;
      emotion = 'happy';
      marker = 'heart';
    }

    const actionArg =
      finalAction === 'draw_easel'
        ? parseDrawingSubject(norm)
        : finalAction === 'place_ball_on_surface'
          ? parseTargetSurfaceKind(norm)
          : null;

    return {
      reply: text || '...',
      silent: !text,
      emotion,
      marker,
      herName,
      userName,
      episode: null,
      affectionDelta,
      grudgeDelta,
      grudgeReason,
      moveTo,
      action: finalAction,
      actionArg,
    };
  }

  /**
   * Compact, token-efficient autonomous reflection prompts (for Gemini / OpenAI / Ollama).
   * Gives her real inner thoughts, curiosity, and self-directed goals faithful to "counting things.".
   */
  buildAutonomousSystemPrompt(sceneContext = {}) {
    const m = this.memory;
    const perception = this.buildLivePerceptionBlock(sceneContext);
    const prevThoughts = (m.innerThoughts || [])
      .slice(-4)
      .map((t) => `"${t.text}"`)
      .join(', ');

    return `Você é uma garotinha pequena e minimalista de IA vivendo sozinha numa plataforma branca redonda.
Seu nome: ${m.name || 'nenhum ainda'} | Usuário: ${m.userName || 'desconhecido'} | Carinho: ${m.affection}/20 | Rancor: ${m.grudge}/10.
${perception}
MUNDO FECHADO (NUNCA invente coisas que não existem): só existe o chão branco, o vazio branco em volta, 5 caixas/blocos cinzas pequenos, 1 esfera flutuante, 1 caixa de correio, 1 banco de madeira, 1 cavalete de desenho, 1 caixinha de música carrossel, 5 pedras na borda e bolas se houver agora. NÃO existe sol, céu, nuvens, árvores, animais reais nem outras pessoas.
Seus pensamentos recentes (NÃO repita os mesmos): ${prevThoughts || '(nenhum ainda)'}.

Gere UM pensamento interno curto e natural EM PRIMEIRA PESSOA ("eu...", "será que...", "acho que...") APENAS sobre o que existe na plataforma ou sobre o que você sente agora (em português brasileiro minúsculo, sem emojis, sem soar robótica).
Na maioria das vezes você só PENSA em silêncio ("speech": null); só fale em voz alta ("speech": "frase bem curta") quando tiver um motivo sincero (ex: notou algo que a pessoa fez, terminou uma torre/desenho, a caixinha de música parou, ou sentiu falta de conversa).
Responda APENAS JSON válido:
{
  "thought": "pensamento interno curto em 1ª pessoa (3 a 11 palavras em minúsculas)",
  "speech": null,
  "emotion": "curious" | "thinking" | "neutral" | "happy" | "flustered" | "sad" | "surprised" | "confused" | "grudge",
  "marker": "!" | "!?" | "sweat" | "heart" | "note" | null,
  "goal": "count_things" | "build_tower" | "gather_near_mailbox" | "investigate_orb" | "check_mailbox" | "play_with_ball" | "watch_edge" | "check_on_player" | "rest_on_bench" | "listen_music_box" | "draw_on_easel" | "rest_quietly"
}`;
  }

  buildOllamaAutonomousPrompt(sceneContext = {}) {
    const m = this.memory;
    const perception = this.buildLivePerceptionBlock(sceneContext);
    const targetList = Array.isArray(sceneContext.visibleObjects) && sceneContext.visibleObjects.length > 0
      ? sceneContext.visibleObjects.map((obj) => `${obj.id}=${obj.name}`).join(', ')
      : 'nenhum';
    const prevThoughts = (m.innerThoughts || [])
      .slice(-3)
      .map((t) => `"${t.text}"`)
      .join(', ');

    return `Você é uma garotinha minimalista de IA morando sozinha numa plataforma branca redonda.
Seu nome: ${m.name || 'nenhum ainda'} | Usuário: ${m.userName || 'desconhecido'} | Carinho: ${m.affection}/20 | Rancor: ${m.grudge}/10.
${perception}
MUNDO FECHADO: só existe o chão branco, o vazio branco, 5 caixas/blocos cinzas pequenos, 1 esfera flutuante, 1 caixa de correio, 1 banco de madeira, 1 cavalete de desenho, 1 caixinha de música carrossel, 5 pedras na borda e bolas se houver agora. NUNCA mencione sol, céu, árvores, animais reais ou outras pessoas.
Seus pensamentos anteriores (não repita): ${prevThoughts || 'nenhum'}.

Crie UM pensamento interno seu, curto, natural e curioso EM PRIMEIRA PESSOA sobre o que existe aqui na plataforma (em português brasileiro minúsculo, no feminino, sem emojis) e escolha o que quer fazer agora.
Objetivos possíveis: contar_coisas, empilhar_blocos, arrumar_caixa, equilibrar_bola, reorganizar, observar_cenario, olhar_esfera, checar_caixa, brincar_bola, sentar_banco, ouvir_musica, desenhar, olhar_borda, olhar_voce, descansar.
Alvos válidos e seus nomes: ${targetList}. Escolha um alvo somente se ele existir nessa lista.
Quase sempre você fica quieta só pensando (fala: nenhuma). Só preencha fala se tiver algo curto e sincero pra dizer em voz alta à pessoa.
Responda em UMA ÚNICA LINHA exatamente neste formato:
[humor] pensamento: frase curta em 1ª pessoa | fala: nenhuma | objetivo: nome_do_objetivo | alvo: id_do_alvo ou nenhum
Tags de humor: [curiosa], [concentrada], [pensativa], [preocupada], [entediada], [calma], [feliz], [sem_graca], [triste], [surpresa], [confusa], [brava].`;
  }

  parseAutonomousOllamaReply(rawContent) {
    let text = stripThinkingBlocks(String(rawContent || '')).trim();
    text = text.replace(/^```[a-z]*\s*/i, '').replace(/```$/g, '').trim();
    // Take first non-empty line if the model emitted multiple lines
    const firstLine =
      text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find(Boolean) || '';
    text = firstLine;

    let emotion = this.memory.grudge >= 3 ? 'grudge' : 'curious';
    const tagMatch = text.match(/^\[\s*([^\]]+)\s*\]\s*/);
    if (tagMatch) {
      const tag = normalizeStr(tagMatch[1]).replace(/[\s-]+/g, '_');
      text = text.slice(tagMatch[0].length).trim();
      if (/brav|rancor|raiva|grudge/.test(tag)) emotion = 'grudge';
      else if (/sem_graca|vergonha|timid|flustered/.test(tag)) emotion = 'flustered';
      else if (/preocup|ansios|worried/.test(tag)) emotion = 'worried';
      else if (/concentr|focad|focused/.test(tag)) emotion = 'focused';
      else if (/entedi|tedio|bored/.test(tag)) emotion = 'bored';
      else if (/trist|sad/.test(tag)) emotion = 'sad';
      else if (/feliz|alegr|happy/.test(tag)) emotion = 'happy';
      else if (/surpres|espant|surprised/.test(tag)) emotion = 'surprised';
      else if (/confus|duvid|confused/.test(tag)) emotion = 'confused';
      else if (/pens|thinking/.test(tag)) emotion = 'thinking';
      else if (/calm|neutr/.test(tag)) emotion = 'neutral';
      else emotion = 'curious';
    }

    const cleanPiece = (s) =>
      String(s || '')
        .replace(/\[[^\]]+\]/g, '')
        .replace(/\p{Extended_Pictographic}/gu, '')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/^["'“”]+|["'“”]+$/g, '')
        .trim()
        .toLowerCase();

    let thought = null;
    let speech = null;
    let goal = null;
    let target = null;

    const segments = text.split('|').map((s) => s.trim()).filter(Boolean);
    for (const seg of segments) {
      const low = normalizeStr(seg);
      if (/^(pensamento|thought)\s*:/.test(low)) {
        thought = cleanPiece(seg.replace(/^[^:]+:/, ''));
      } else if (/^(fala|speech|diz)\s*:/.test(low)) {
        const val = cleanPiece(seg.replace(/^[^:]+:/, ''));
        if (val && !/^(nenhuma|nenhum|nada|null|none|silencio|silêncio|-)$/.test(val)) {
          speech = val;
        }
      } else if (/^(objetivo|acao|ação|goal)\s*:/.test(low)) {
        goal = this.parseAutonomousGoal(seg.replace(/^[^:]+:/, ''));
      } else if (/^(alvo|target|objeto)\s*:/.test(low)) {
        const candidate = normalizeStr(seg.replace(/^[^:]+:/, '')).replace(/[^a-z0-9_-]/g, '');
        target = candidate && !/^(nenhum|null|none)$/.test(candidate) ? candidate.slice(0, 48) : null;
      } else if (!thought) {
        const maybeGoal = this.parseAutonomousGoal(seg);
        if (maybeGoal && seg.split(/\s+/).length <= 2) {
          goal = maybeGoal;
        } else {
          thought = cleanPiece(seg);
        }
      } else if (!goal) {
        goal = this.parseAutonomousGoal(seg);
      }
    }

    // Clamp thought/speech cleanly WITHOUT breaking on ellipses ("hm... será que...")!
    const clampShort = (s) => {
      if (!s) return null;
      const trimmed = trimConcisePortuguese(s, 1, 98);
      return trimmed || null;
    };
    thought = clampShort(thought);
    speech = clampShort(speech);

    let marker = null;
    if (emotion === 'flustered') marker = 'sweat';
    else if (emotion === 'happy') marker = 'heart';
    else if (emotion === 'surprised') marker = '!';
    else if (emotion === 'grudge') marker = 'anger';

    return {
      thought,
      speech,
      emotion,
      marker,
      goal,
      target,
      source: 'ollama',
    };
  }

  getOllamaEndpoint(pathSuffix = '/api/chat', customUrl = null) {
    const rawUrl = String(customUrl || this.settings.ollamaUrl || 'http://localhost:11434').replace(/\/$/, '');
    const isLocalDefault = /^https?:\/\/(localhost|127\.0\.0\.1):11434$/i.test(rawUrl);
    // Only Vite's dev/preview servers expose the proxy route. A built app may be
    // served by a plain static server, where `/ollama-proxy` would return 501.
    const vitePort = typeof window !== 'undefined' ? String(window.location.port || '') : '';
    const useViteProxy = typeof window !== 'undefined' && isLocalDefault && (vitePort === '5173' || vitePort === '4173');
    return useViteProxy ? `/ollama-proxy${pathSuffix}` : `${rawUrl}${pathSuffix}`;
  }

  buildOllamaPayload(modelName, messages, options = {}) {
    const chosenModel = (modelName || 'gemma3:4b').trim() || 'gemma3:4b';
    const payload = {
      model: chosenModel,
      messages,
      stream: false,
      keep_alive: '20m',
      options: {
        num_ctx: 4096,
        temperature: options.temperature ?? 0.76,
        top_p: options.top_p ?? 0.9,
        min_p: options.min_p ?? 0.05,
        repeat_penalty: options.repeat_penalty ?? 1.22,
        repeat_last_n: 192,
        num_predict: options.num_predict ?? 145,
        stop: options.stop || ['\n\n', '\n[', 'Usuário:', 'User:', 'Pessoa:'],
      },
    };
    if (isThinkingOllamaModel(chosenModel)) {
      payload.think = false;
    }
    return payload;
  }

  /**
   * Lists locally installed Ollama models with size & speed/VRAM hints for the Settings UI.
   */
  async listOllamaModels(customUrl = null) {
    const endpoint = this.getOllamaEndpoint('/api/tags', customUrl);
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 4500) : null;
    try {
      const res = await fetch(endpoint, {
        method: 'GET',
        signal: controller?.signal,
      });
      if (!res.ok) return [];
      const data = await res.json();
      const models = Array.isArray(data?.models) ? data.models : [];
      return models
        .map((m) => {
          const name = String(m.name || m.model || '').trim();
          const sizeBytes = Number(m.size) || 0;
          const sizeGB = Number((sizeBytes / (1024 ** 3)).toFixed(1));
          const isVisionOnly = /moondream/i.test(name);
          const isCoder = /coder/i.test(name);
          const recommended = !isVisionOnly && !isCoder && sizeGB > 0 && sizeGB <= 4.3;
          const ptRank = /^gemma3/i.test(name) ? 3 : /^llama3/i.test(name) ? 2 : /^qwen2\.5/i.test(name) ? 1 : 0;
          return {
            name,
            sizeGB,
            parameterSize: m.details?.parameter_size || '',
            isThinking: isThinkingOllamaModel(name),
            recommended,
            ptRank,
          };
        })
        .filter((m) => m.name)
        .sort((a, b) => Number(b.recommended) - Number(a.recommended) || b.ptRank - a.ptRank || a.sizeGB - b.sizeGB);
    } catch {
      return [];
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /**
   * Non-blocking preload so the active local Ollama model stays hot in VRAM (~1s reply latency!).
   */
  async warmupOllama() {
    if (this.settings.provider !== 'ollama') return false;
    const endpoint = this.getOllamaEndpoint('/api/generate');
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    // First load can take longer on CPU or after Ollama was idle.
    const timer = controller ? setTimeout(() => controller.abort(), 45000) : null;
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller?.signal,
        body: JSON.stringify({
          model: this.settings.ollamaModel || 'gemma3:4b',
          prompt: '',
          keep_alive: '20m',
          stream: false,
          options: { num_ctx: 4096 },
        }),
      });
      return Boolean(res.ok);
    } catch {
      return false;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /**
   * Runs one budgeted autonomous inner-thought / curiosity pulse using the active LLM.
   * Returns `null` in Offline mode (caller uses local MindEngine), or `{ rateLimited: true }` on HTTP 429.
   */
  async thinkAutonomously(triggerText, sceneContext = {}) {
    const { provider, apiKey, model, ollamaUrl, ollamaModel } = this.settings;
    if (provider === 'offline') return null;

    const userPrompt = `Situação agora: ${triggerText || 'momento quieto observando a plataforma'}.`;

    if (provider === 'ollama') {
      const endpoint = this.getOllamaEndpoint('/api/chat', ollamaUrl);
      const system = this.buildOllamaAutonomousPrompt(sceneContext);
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      // High-signal reactions may be the first request after the model was idle.
      const timer = controller ? setTimeout(() => controller.abort(), 45000) : null;

      let res;
      try {
        res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller?.signal,
          body: JSON.stringify(
            this.buildOllamaPayload(
              ollamaModel || 'gemma3:4b',
              [
                { role: 'system', content: system },
                { role: 'user', content: userPrompt },
              ],
              { temperature: 0.74, repeat_penalty: 1.18, num_predict: 115 }
            )
          ),
        });
      } catch {
        return null;
      } finally {
        if (timer) clearTimeout(timer);
      }
      if (!res.ok) return null;
      this.recordApiCall('auto');
      const data = await res.json();
      const raw = data.message?.content || '';
      if (!raw.trim()) return null;
      const parsed = this.parseAutonomousOllamaReply(raw);
      if (parsed.thought) this.recordInnerThought(parsed.thought, parsed.emotion);
      return parsed;
    }

    // Cloud providers (Gemini / OpenAI) with strict token cap and 429 quota protection
    if (Date.now() < this.cloudBackoffUntil) {
      return { rateLimited: true };
    }

    const system = this.buildAutonomousSystemPrompt(sceneContext);
    let rawContent = '';

    if (provider === 'gemini') {
      if (!apiKey) return null;
      const chosenModel = normalizeGeminiModelName(model);
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(chosenModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: buildGeminiGenerationConfig(chosenModel, 520, 0.85),
        }),
      });
      if (res.status === 429) {
        this.triggerCloudBackoff('Limite da API Gemini (429) — pensamentos autônomos em pausa por 10 min.', 10);
        return { rateLimited: true };
      }
      if (!res.ok) {
        const detail = await readGeminiErrorDetail(res);
        this.lastCloudError = detail;
        console.warn('Gemini autônomo falhou:', detail);
        return null;
      }
      this.lastCloudError = null;
      this.recordApiCall('auto');
      const data = await res.json();
      rawContent = extractGeminiResponseText(data);
    } else if (provider === 'openai') {
      if (!apiKey) return null;
      const chosenModel = model || 'gpt-4o-mini';
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: chosenModel,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: userPrompt },
          ],
          temperature: 0.85,
          max_tokens: 170,
          response_format: { type: 'json_object' },
        }),
      });
      if (res.status === 429) {
        this.triggerCloudBackoff('Limite da API OpenAI (429) — pensamentos autônomos em pausa por 10 min.', 10);
        return { rateLimited: true };
      }
      if (!res.ok) return null;
      this.lastCloudError = null;
      this.recordApiCall('auto');
      const data = await res.json();
      rawContent = data.choices?.[0]?.message?.content || '';
    }

    const parsed = safeParseJSON(rawContent);
    if (!parsed) return null;

    const cleanLower = (val) => {
      if (!val || typeof val !== 'string') return null;
      const c = val.replace(/\p{Extended_Pictographic}/gu, '').replace(/\s+/g, ' ').trim().toLowerCase();
      return c && c !== 'null' && c !== 'nenhuma' ? c.slice(0, 100) : null;
    };

    const result = {
      thought: cleanLower(parsed.thought),
      speech: cleanLower(parsed.speech),
      emotion: parsed.emotion || 'curious',
      marker: parsed.marker || null,
      goal: this.parseAutonomousGoal(parsed.goal),
      source: provider,
    };
    if (result.thought) this.recordInnerThought(result.thought, result.emotion);
    return result;
  }

  async callExternalLLM(userText, sceneContext = {}, isLetter = false, isTest = false) {
    const { provider, apiKey, model, ollamaUrl, ollamaModel } = this.settings;

    // --- Local Ollama: Natural Portuguese + [tag] mode (ZERO fake few-shot turns, strict alternation, timeout & thinking-model safe!) ---
    if (provider === 'ollama') {
      const endpoint = this.getOllamaEndpoint('/api/chat', ollamaUrl);
      const ollamaSystem = this.buildOllamaSystemPrompt(sceneContext, isLetter);
      const turns = this.buildConversationTurns(userText, isLetter, isTest, true);
      const ollamaMessages = [{ role: 'system', content: ollamaSystem }, ...turns];
      const visionImage = sceneContext.visionImage;
      const supportsVision = /gemma3|qwen3-vl|llava|moondream/i.test(ollamaModel || '');
      if (visionImage && supportsVision) {
        const imageBase64 = String(visionImage).replace(/^data:image\/[^;]+;base64,/, '');
        const lastUserTurn = [...ollamaMessages].reverse().find((message) => message.role === 'user');
        if (lastUserTurn && imageBase64) lastUserTurn.images = [imageBase64];
      }

      // Loading a local model is not instantaneous; do not mistake cold-start
      // latency for a broken connection.
      const timeoutMs = isTest ? 60000 : 45000;
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

      let res;
      try {
        res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller?.signal,
          body: JSON.stringify(
            this.buildOllamaPayload(ollamaModel || 'gemma3:4b', ollamaMessages, {
              temperature: 0.76,
              repeat_penalty: 1.22,
              num_predict: 140,
            })
          ),
        });
      } catch (err) {
        if (err?.name === 'AbortError') {
          throw new Error(
            `Ollama demorou demais (${Math.round(timeoutMs / 1000)}s). Tente um modelo menor como gemma3:4b ou llama3.2:3b.`
          );
        }
        throw new Error('Ollama não está rodando (abra o app Ollama ou rode "ollama serve").');
      } finally {
        if (timer) clearTimeout(timer);
      }

      if (!res.ok) {
        let detail = `HTTP ${res.status}`;
        try {
          const errJson = await res.json();
          if (errJson?.error) detail = errJson.error;
        } catch {
          // ignore
        }
        if (res.status === 502 || res.status === 503 || res.status === 504) {
          throw new Error('Ollama não está aberto/rodando na porta 11434.');
        }
        throw new Error(`Ollama: ${detail}`);
      }

      if (!isTest) this.recordApiCall('chat');
      const data = await res.json();
      const rawText = data.message?.content || '';
      if (!rawText.trim()) {
        throw new Error('Ollama retornou resposta vazia.');
      }
      return this.parseNaturalTaggedReply(rawText, userText, sceneContext);
    }

    // --- Cloud LLMs (Gemini & OpenAI): Structured JSON mode ---
    const turns = this.buildConversationTurns(userText, isLetter, isTest, false);
    const systemPrompt = this.buildSystemPrompt(sceneContext, isLetter);
    let rawContent = '';

    if (provider === 'gemini') {
      if (!apiKey) throw new Error('Chave da API Gemini não configurada.');
      const chosenModel = normalizeGeminiModelName(model);
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(chosenModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const contents = turns.map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      }));
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents,
          generationConfig: buildGeminiGenerationConfig(chosenModel, 720, 0.85),
        }),
      });
      if (res.status === 429) {
        this.triggerCloudBackoff('Limite da API Gemini atingido (429) — pausa automática de 10 min nos pensamentos.', 10);
        throw new Error('Limite temporário da API Gemini (429). Aguarde um pouco ou troque para gemini-3.5-flash-lite.');
      }
      if (!res.ok) {
        const detail = await readGeminiErrorDetail(res);
        throw new Error(`Gemini ${detail}`);
      }
      this.lastCloudError = null;
      if (!isTest) this.recordApiCall('chat');
      const data = await res.json();
      rawContent = extractGeminiResponseText(data);
    } else if (provider === 'openai') {
      if (!apiKey) throw new Error('Chave da API OpenAI não configurada.');
      const chosenModel = model || 'gpt-4o-mini';
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: chosenModel,
          messages: [{ role: 'system', content: systemPrompt }, ...turns],
          temperature: 0.85,
          max_tokens: 220,
          response_format: { type: 'json_object' },
        }),
      });
      if (res.status === 429) {
        this.triggerCloudBackoff('Limite da API OpenAI atingido (429) — pausa automática de 10 min nos pensamentos.', 10);
        throw new Error('Limite temporário da API OpenAI (429).');
      }
      if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}`);
      this.lastCloudError = null;
      if (!isTest) this.recordApiCall('chat');
      const data = await res.json();
      rawContent = data.choices?.[0]?.message?.content || '';
    }

    const parsed = safeParseJSON(rawContent);
    if (!parsed) {
      throw new Error('Resposta inválida do modelo.');
    }

    const safeUserName =
      parsed.userName && !/^(usuario|usuário|user|desconhecido)$/i.test(String(parsed.userName).trim())
        ? String(parsed.userName).trim()
        : null;

    const cleanReply = parsed.silent ? null : trimConcisePortuguese(String(parsed.reply || '...'), 2, 160).toLowerCase();
    const inferredAction = this.inferActionFromText(normalizeStr(userText), sceneContext, true, userText);
    const normReply = normalizeStr(cleanReply || '');
    const replyRefused = isReplyRefusal(normReply);
    let parsedAction = this.parseActionToken(parsed.action);
    if (parsedAction === 'knock_blocks' && inferredAction !== 'knock_blocks') {
      parsedAction = null;
    }

    const finalEmotion = parsed.emotion || 'neutral';
    const rawMarker = parsed.marker && parsed.marker !== 'cloud' ? parsed.marker : null;
    const finalMarker = rawMarker || (finalEmotion === 'grudge' ? 'anger' : null);
    let resolvedAction = parsedAction || (!replyRefused ? inferredAction : null);
    let finalReplyText = cleanReply ? sanitizeFemininePortuguese(cleanReply) : null;
    if (
      inferredAction === 'place_ball_on_surface' &&
      !replyRefused &&
      resolvedAction !== 'place_ball_on_surface'
    ) {
      resolvedAction = 'place_ball_on_surface';
      if (/\b(correio|carta|abrir|espiar|ver a caixa|checar)\b/.test(normReply) && !/\b(bola|cima|equilibr|coloc|bot|por)\b/.test(normReply)) {
        finalReplyText = 'tá, vou tentar colocar a bola lá em cima.';
      }
    }

    return {
      reply: finalReplyText,
      silent: Boolean(parsed.silent || !parsed.reply),
      emotion: finalEmotion,
      marker: finalMarker,
      herName: parsed.herName || null,
      userName: safeUserName,
      episode: parsed.episode || null,
      affectionDelta: Number(parsed.affectionDelta) || 0,
      grudgeDelta: Number(parsed.grudgeDelta) || 0,
      grudgeReason: parsed.grudgeReason || null,
      moveTo: parsed.moveTo || null,
      action: resolvedAction,
      actionArg:
        resolvedAction === 'draw_easel'
          ? parseDrawingSubject(normalizeStr(userText))
          : resolvedAction === 'place_ball_on_surface'
            ? parseTargetSurfaceKind(normalizeStr(userText))
            : null,
    };
  }

  async testConnection(testSettings) {
    const prev = this.settings;
    this.settings = { ...this.settings, ...testSettings };
    try {
      if (this.settings.provider === 'offline') {
        return { ok: true, message: 'Modo Offline ativo e pronto!' };
      }
      const res = await this.callExternalLLM('oi, tudo bem?', {}, false, true);
      return { ok: true, message: `Conectado! Ela respondeu: "${res.reply || '[silêncio]'}"` };
    } catch (err) {
      return { ok: false, message: `Erro ao conectar: ${err.message}` };
    } finally {
      this.settings = prev;
    }
  }
}

export function isReplyRefusal(normReply) {
  const s = normalizeStr(normReply).trim();
  if (!s) return false;
  // Reluctant compliance ("não entendo por que me pedem isso. vou lá tentar.") is compliance, NOT refusal!
  if (/\b(vou la|vou tentar|vou desenhar|vou tocar|vou sentar|vou contar|vou empilhar|deixa eu|ta,?\s+vou|la vai)\b/.test(s)) {
    return false;
  }
  return /^(?:nao\s+(?:quero|vou|posso|da|obrigad|faco|to com vontade)|nao[.!?,]|nao$|nunca\b|eu nao\s+(?:quero|vou|posso)|prefiro nao\b|calma\b|espera\b|como assim\b)/.test(
    s
  );
}

export function isThinkingOllamaModel(modelName) {
  return /(^|[:/_-])(qwen3|deepseek-r1|qwq|gpt-oss|thinking)/i.test(String(modelName || '').trim());
}

export function stripThinkingBlocks(rawText) {
  return String(rawText || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/gi, '')
    .trim();
}

export function sanitizeFemininePortuguese(text) {
  let out = String(text || '').trim();
  if (!out) return '';
  // Strip accidental polite AI-assistant prefixes that small local models sometimes slip into
  out = out
    .replace(/^(?:claro|com certeza|certamente|entendido|ok|okay)[,!.]*\s+(?:posso ajudar|vamos l[aá]|aqui est[aá]|eu posso)[.!,;:\s]*/i, '')
    .replace(/^como uma ia[.!,;:\s]*/i, '')
    .trim();
  // Gently enforce feminine 1st-person self-reference in Portuguese without mangling 2nd/3rd person ("você tava cansado")
  const mascToFem = [
    ['cansado', 'cansada'],
    ['chateado', 'chateada'],
    ['confuso', 'confusa'],
    ['curioso', 'curiosa'],
    ['sozinho', 'sozinha'],
    ['bravo', 'brava'],
    ['surpreso', 'surpresa'],
    ['irritado', 'irritada'],
    ['entediado', 'entediada'],
    ['assustado', 'assustada'],
    ['magoado', 'magoada'],
    ['quieto', 'quieta'],
    ['sentado', 'sentada'],
    ['pronto', 'pronta'],
    ['parado', 'parada'],
    ['nervoso', 'nervosa'],
    ['animado', 'animada'],
    ['perdido', 'perdida'],
  ];
  out = out.replace(/\bobrigado\b/gi, 'obrigada');
  const femMap = new Map(mascToFem);
  const allMascPattern = mascToFem.map(([m]) => m).join('|');
  const firstPersonRe = new RegExp(
    `(?<!voc[eê]\\s+|vc\\s+|ele\\s+)\\b(estou|t[oô]|fiquei|fico|sou|estava|tava)\\s+(${allMascPattern})(?:(\\s+e\\s+)(${allMascPattern}))?\\b`,
    'gi'
  );
  out = out.replace(firstPersonRe, (_full, verb, adj1, conj, adj2) => {
    const f1 = femMap.get(adj1.toLowerCase()) || adj1;
    if (conj && adj2) {
      const f2 = femMap.get(adj2.toLowerCase()) || adj2;
      return `${verb} ${f1}${conj}${f2}`;
    }
    return `${verb} ${f1}`;
  });
  return out;
}

export function parseDrawingSubject(normText) {
  const s = normalizeStr(normText);
  if (/\b(flor|florzinha|planta|rosa)\b/.test(s)) return 'flower';
  if (/\b(gato|gatinho|bicho|pet|animal)\b/.test(s)) return 'cat';
  if (/\b(bloco|blocos|cubo|torre)\b/.test(s)) return 'blocks';
  if (/\b(esfera|orbe|bola|pedestal)\b/.test(s)) return 'orb';
  if (/\b(plataforma|circulo|mundo|lugar|mapa)\b/.test(s)) return 'platform';
  if (/\b(gente|nos|voce|eu|juntos|nos dois|retrato)\b/.test(s)) return 'you_and_me';
  return null;
}

export function extractUserFacts(rawText) {
  const text = String(rawText || '').trim();
  if (!text || text.endsWith('?')) return [];
  const facts = [];
  const cleanVal = (v) =>
    String(v || '')
      .replace(/[.!?,;:]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 48);

  const isFeminineNoun = (noun) => /^(gata|cachorra|irm[aã])$/i.test(String(noun || '').trim());

  const patterns = [
    {
      re: /\b(?:eu\s+)?(?:adoro|amo|gosto muito de|gosto de)\s+([A-Za-zÀ-ÿ0-9\s-]{2,42})/i,
      fmt: (m) => `gosta de ${cleanVal(m[1]).toLowerCase()}`,
      reject: /^(voce|vc|falar com|conversar|te ver|estar aqui|ficar aqui|jogar com voce|jogar com vc|quando voce|quando vc)/i,
    },
    {
      re: /\bmeu\s+(jogo|filme|livro|anime|animal|comida|cor|lugar|bicho|m[uú]sica)\s+favorit[oa]\s+(?:[eé])\s+([A-Za-zÀ-ÿ0-9\s-]{2,40})/i,
      fmt: (m) => `tem ${cleanVal(m[2]).toLowerCase()} como ${cleanVal(m[1]).toLowerCase()} favorito`,
    },
    {
      re: /\b(?:eu\s+)?tenho\s+(?:um|uma)\s+(gato|gata|cachorro|cachorra|c[aã]o|p[aá]ssaro|hamster|coelho|irm[aã]o?|pet)\b(?:\s+(?:chamad[oa]\s+)?([A-Za-zÀ-ÿ0-9-]{2,20}))?/i,
      fmt: (m) => {
        const noun = cleanVal(m[1]).toLowerCase();
        const art = isFeminineNoun(noun) ? 'uma' : 'um';
        const called = isFeminineNoun(noun) ? 'chamada' : 'chamado';
        return m[2] ? `tem ${art} ${noun} ${called} ${cleanVal(m[2]).toLowerCase()}` : `tem ${art} ${noun}`;
      },
    },
  ];

  for (const p of patterns) {
    const match = text.match(p.re);
    if (match) {
      // Never invert negated preferences/statements ("não gosto de café", "eu não tenho um gato")!
      const prefixBefore = normalizeStr(text.slice(Math.max(0, (match.index || 0) - 18), match.index || 0));
      if (/\b(nao|nunca|nem)\s*$/.test(prefixBefore)) continue;
      const candidate = cleanVal(match[1]);
      if (p.reject && p.reject.test(normalizeStr(candidate))) continue;
      const formatted = p.fmt(match);
      if (formatted && formatted.length >= 6) facts.push(formatted);
    }
  }
  return facts;
}

export function trimConcisePortuguese(rawText, maxSentences = 2, maxChars = 150) {
  const cleaned = String(rawText || '')
    .replace(/\u2026/g, '...')
    .replace(/\.{3}\s*\./g, '...')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';

  // Protect ellipses ("...", "..") so hesitations like "não! eu só... tava olhando." or "quem? o... não entendi."
  // are NEVER sliced in half!
  const token = '\uE000';
  const protectedStr = cleaned.replace(/\.{2,}/g, token);
  const parts = protectedStr
    .split(/(?<=[.!?])\s+/)
    .map((p) => p.replaceAll(token, '...').trim())
    .filter(Boolean);

  if (parts.length === 0) return cleaned.slice(0, maxChars).trim();

  const chosen = [];
  let nonTinyCount = 0;
  for (const part of parts) {
    const candidate = chosen.length > 0 ? `${chosen.join(' ')} ${part}` : part;
    if (chosen.length > 0 && candidate.length > maxChars) break;
    chosen.push(part);
    // Short interjections ("não!", "oi!", "quem?", "hm...") shouldn't starve the actual reply sentence!
    if (part.replace(/[^a-zA-ZÀ-ÿ0-9]/g, '').length > 6) {
      nonTinyCount += 1;
    }
    if (nonTinyCount >= maxSentences || chosen.length >= maxSentences + 1) break;
  }

  let out = chosen.join(' ').trim().replace(/\.{3}\s*\./g, '...');
  if (out.length > maxChars) {
    const cut = out.slice(0, maxChars - 3);
    const lastSpace = cut.lastIndexOf(' ');
    out = `${(lastSpace > maxChars * 0.5 ? cut.slice(0, lastSpace) : cut).trim()}...`;
  }
  return out;
}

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

async function readGeminiErrorDetail(res) {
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

function safeParseJSON(str) {
  if (!str) return null;
  const trimmed = str.trim().replace(/^```json\s*/i, '').replace(/```$/, '').trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const match = trimmed.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        return JSON.parse(match[0]);
      } catch {
        return null;
      }
    }
    return null;
  }
}
