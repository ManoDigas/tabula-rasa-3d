import {
  getOllamaEndpoint as providerGetOllamaEndpoint,
  buildOllamaPayload as providerBuildOllamaPayload,
  getOllamaProfile as providerGetOllamaProfile,
  readOllamaResponse as providerReadOllamaResponse,
} from './providers/ollamaProvider.js';
import {
  loadMemoryState,
  saveMemoryState,
  loadSettingsState,
  saveSettingsState,
} from './memory/memoryStore.js';
import { closedWorldRules, personalityRules, actionRules } from './prompts/promptBlocks.js';
import { OLLAMA_CHAT_SCHEMA, OLLAMA_AUTO_SCHEMA, OLLAMA_ACTION_TOOLS } from './providers/ollamaSchemas.js';
import {
  EMOTION_ENUM,
  MARKER_ENUM,
  MOVE_TO_ENUM,
  CANONICAL_ACTIONS,
  AUTONOMOUS_GOALS,
  formatEnumChoices,
  normalizeAutonomousResult,
  applyUnifiedChatGuards,
} from './providers/providerContract.js';
import { normalizeStr, isReplyRefusal, isThinkingOllamaModel, supportsOllamaTools, stripThinkingBlocks } from './ai/textUtils.js';
export { normalizeStr, isReplyRefusal, isThinkingOllamaModel, supportsOllamaTools, stripThinkingBlocks } from './ai/textUtils.js';
import {
  parseTargetSurfaceKind,
  inferActionModifier,
  validateAction as validateActionWithScene,
  parseActionToken as parseActionTokenUtil,
  parseAutonomousGoal as parseAutonomousGoalUtil,
  inferActionFromText as inferActionFromTextUtil,
} from './ai/actionParser.js';
export { parseTargetSurfaceKind } from './ai/actionParser.js';
import {
  normalizeGeminiModelName,
  buildGeminiGenerationConfig,
  extractGeminiResponseText,
  readGeminiErrorDetail,
} from './providers/geminiHelpers.js';
export {
  normalizeGeminiModelName,
  buildGeminiGenerationConfig,
  extractGeminiResponseText,
  readGeminiErrorDetail,
} from './providers/geminiHelpers.js';
import {
  readLetterOffline as readLetterOfflineImpl,
  respondOffline as respondOfflineImpl,
} from './providers/offlineBrain.js';
import { parseActionPlanFromText, sanitizeActionPlan } from './actions/actionQueue.js';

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

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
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
        if (this.settings.provider === 'gemini' || this.settings.provider === 'openai') {
          this.lastCloudError = err.message;
        }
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
          'Acabou de aparecer uma bola nova rolando na plataforma (a pessoa colocou ela pra você). Reaja em 1 a 4 palavras de curiosidade ou surpresa (nunca peça pra não tirar).',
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
    return validateActionWithScene(action, actionArg, sceneContext);
  }

  // =========================================================================
  // AUTHENTIC DEADPAN / MOOPY OFFLINE PERSONALITY (NO WORD-QUIZ NAGGING!)
  // =========================================================================
  readLetterOffline(sender, body) {
    return readLetterOfflineImpl.call(this, sender, body);
  }

  respondOffline(text, sceneContext = {}) {
    return respondOfflineImpl.call(this, text, sceneContext, { parseDrawingSubject, extractUserFacts });
  }

  buildLivePerceptionBlock(sceneContext = {}) {
    const blocks = sceneContext.blockCount ?? 3;
    const balls = sceneContext.ballCount ?? (sceneContext.customObjects?.length || 0);
    const total = sceneContext.totalNotableThings ?? blocks + 2 + balls;
    const maxH = sceneContext.maxTowerHeight || (blocks > 0 ? 1 : 0);
    const looseCount =
      typeof sceneContext.looseBlockCount === 'number'
        ? sceneContext.looseBlockCount
        : Math.max(0, blocks - (maxH > 1 ? maxH : 0));
    const towerDesc =
      blocks === 0
        ? 'nenhum bloco/caixa cinza no chão'
        : maxH >= blocks && blocks >= 2
          ? `todos os ${blocks} blocos/caixas empilhados numa torre de altura ${maxH}`
          : maxH >= 2
            ? `torre de ${maxH} blocos empilhados e ${looseCount} solto(s) no chão (total ${blocks})`
            : `${blocks} bloco(s)/caixa(s)/cubo(s) cinza(s) espalhado(s) no chão`;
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
          .map((ball) => {
            const cleanLoc = String(ball.location || '').replace(/,\s*a\s+[\d.]+\s+passos/gi, '');
            return `${ball.name} (${cleanLoc}${ball.moving ? ', rolando' : ''}${ball.restingOn ? `, em cima de ${ball.restingOn}` : ''})`;
          })
          .join('; ')}.`
      : '';
    const objectPositions = Array.isArray(sceneContext.visibleObjects) && sceneContext.visibleObjects.length > 0
      ? `Objetos visíveis com nomes exatos (não troque os nomes): ${sceneContext.visibleObjects
          .map((obj) => `${obj.name} [${obj.location}]`)
          .join('; ')}.`
      : '';

    const parts = [
      `CONTAGEM EXATA AGORA (SEMPRE use estes números exatos, nunca chute pela imagem): ${blocks} bloco(s)/caixa(s)/cubo(s) cinza(s) no chão, ${balls} bola(s), ${sceneContext.hasMailbox === false ? 0 : 1} caixa de correio.`,
      `Plataforma: ${total} objetos principais (${towerDesc}${mailboxNearDesc}, 1 esfera flutuante no pedestal, 1 caixa de correio${extraStr}${balls > 0 ? `, ${balls} bola(s)` : ', sem bolas agora — usuário pode usar /bola'}) + 5 pedras na borda.`,
      `Onde você está: ${sceneContext.nearProp || 'no meio do chão branco'}. Humor interno: ${sceneContext.mood || this.memory.mood || 'neutral'} | Curiosidade: ${sceneContext.curiosity ?? 55}%.`,
    ];
    if (projectStr) parts.push(projectStr);
    if (scoreStr) parts.push(scoreStr);
    if (factsStr) parts.push(factsStr);
    if (lastThoughtStr) parts.push(lastThoughtStr);
    if (eventsStr) parts.push(eventsStr);
    if (lastInteractionStr) parts.push(lastInteractionStr);
    if (sceneContext.lastActionOutcome) {
      const o = sceneContext.lastActionOutcome;
      const statusPt =
        o.status === 'failed'
          ? 'falhou'
          : o.status === 'interrupted'
            ? 'interrompida'
            : 'concluida';
      parts.push(
        `ÚLTIMO RESULTADO REAL DE AÇÃO: ação=${o.action}${o.target ? `; alvo=${o.target}` : ''}; status=${statusPt}${o.detail ? `; detalhe=${o.detail}` : ''}. ` +
          'Se status=falhou ou interrompida, admita honestamente o que aconteceu em vez de fingir que deu certo.'
      );
    }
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
  "emotion": ${formatEnumChoices(EMOTION_ENUM)},
  "marker": ${formatEnumChoices(MARKER_ENUM)},
  "herName": null,
  "userName": null,
  "episode": null,
  "affectionDelta": 0,
  "grudgeDelta": 0,
  "grudgeReason": null,
  "moveTo": ${formatEnumChoices(MOVE_TO_ENUM)},
  "action": ${formatEnumChoices([...CANONICAL_ACTIONS, null])},
  "actionArg": "opcional: mailbox | bench | rock | block | bench|azul (bola); blocks | rocks | balls | all (contar); all | target:N | add:1 | all|count (empilhar); mailbox | blocks | ball | ball:azul | orb | bench | easel | music_box | rock (point_at/admire_object/kick_ball/carry_ball)" | null,
  "plan": null
}
IMPORTANTE: se o usuário pedir uma ação física (ou insistir "tenta", "vai lá"), preencha "action" e fale no presente/futuro ("tá, vou lá tentar."), nunca finja que já fez sem preencher "action". Se pedir 2 ou 3 ações em sequência, preencha "plan" como lista de objetos { "action", "actionArg" } (máx. 3) e coloque o 1º passo em "action"/"actionArg". Se perguntarem onde está algo, use action: "point_at" com o alvo em actionArg e responda bem natural ("tá ali, ó.", "bem ali.").`;
  }

  /**
   * Maps a Portuguese or English action token emitted by the LLM into a canonical 3D action ID.
   */
  parseActionToken(raw) {
    return parseActionTokenUtil(raw);
  }

  parseAutonomousGoal(raw) {
    return parseAutonomousGoalUtil(raw);
  }

  inferActionFromText(normText, sceneContext = {}, includeHistoryFallback = false, rawText = '') {
    return inferActionFromTextUtil(
      normText,
      sceneContext,
      includeHistoryFallback,
      rawText,
      this.memory.history
    );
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
    const nameInfo = m.name
      ? `Seu nome é ${m.name}.`
      : 'Você ainda não tem um nome (se perguntarem quem você é, diga de forma natural que mora nessa plataforma branca e ainda não tem nome).';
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
      else if (/curios|curious/.test(tag)) emotion = 'curious';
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

    text = sanitizeFemininePortuguese(trimConcisePortuguese(text, 2, 150).toLowerCase())
      .replace(/\bcinzentos\b/g, 'cinzas')
      .replace(/\bcinzentas\b/g, 'cinzas')
      .replace(/\bhá\s+(um|uma|dois|duas|três|tres|quatro|cinco|\d+)\b/g, 'tem $1')
      .replace(/^está\b/, 'tá')
      .replace(/^estou\b/, 'tô');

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

    if (
      /\b(vou tirar|vou apagar|vou sumir|vou remover|tirar a bola|tirar sua bola|tirar suas coisas|apagar tudo|te deixar sozinha)\b/.test(
        norm
      ) &&
      (emotion === 'neutral' || emotion === 'grudge')
    ) {
      emotion = 'worried';
      marker = 'sweat';
    }

    if (emotion === 'flustered') marker = 'sweat';
    else if (emotion === 'happy') marker = 'heart';
    else if (emotion === 'surprised') marker = '!';
    else if (emotion === 'grudge') marker = 'anger';

    // Context-aware fallback: if user explicitly requested an action (or said "tente"/"vai lá"!) and LLM didn't emit | acao
    const inferredAction = this.inferActionFromText(norm, sceneContext, true, userText);
    const normReply = normalizeStr(text);
    const rawRefused = isReplyRefusal(normReply);
    const isAbilityDoubt =
      /\b(nao consigo|nao tenho como|nao sei fazer|nao sei jogar|nao posso pular|nao consigo pular)\b/.test(normReply);
    // Only treat as a real refusal when she is genuinely refusing (grudge / "não quero"),
    // NEVER let a small LLM's false ability doubt ("não consigo pular") cancel a valid user command!
    const replyRefused =
      rawRefused &&
      !(inferredAction && isAbilityDoubt && this.memory.grudge + grudgeDelta < 3);
    const replySignalsAction = /\b(vou|deixa eu|tento|tentar|la vai|assim\?|pronto|chegando|indo|contar|empilhar|chutar|abrir|tocar|pular|girar|acenar|olhar|desenhar|sentar|jogar|ganho|comeca|corda|caixinha)\b/.test(
      normReply
    );
    // Drop hallucinated trailing `| action` from small local models when neither user nor reply intends an action
    // Also NEVER allow unsolicited actions on pure descriptive questions ("o que tem aí?", "quem é você?", "onde está...")
    const isPureDescriptiveQuestion =
      !inferredAction &&
      (/^(?:o que|oq|quem|onde|quando|quantos?|quantas?|qual|quais|por que|pq|como)\b/.test(norm) ||
        (String(userText || '').trim().endsWith('?') &&
          !/\b(pode|poderia|consegue|quer|vamos|bora|tenta|tente|faz|faca|vai|mostra|da pra)\b/.test(norm)));
    let validParsedAction =
      parsedAction &&
      !replyRefused &&
      !isPureDescriptiveQuestion &&
      (inferredAction || replySignalsAction || parsedAction === 'turn_away' || parsedAction === 'throw_block_at_camera')
        ? parsedAction
        : null;
    if (validParsedAction === 'knock_blocks' && inferredAction !== 'knock_blocks') {
      validParsedAction = null;
    }
    if (
      validParsedAction === 'turn_away' &&
      inferredAction !== 'turn_away' &&
      emotion !== 'grudge' &&
      this.memory.grudge + grudgeDelta < 3
    ) {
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
      const blockLabel = /\bcaixas?\b/.test(norm) ? 'na caixa' : 'no bloco';
      text = `tá, vou tentar equilibrar a bola ${surface === 'mailbox' ? 'na caixa de correio' : surface === 'bench' ? 'no banco' : surface === 'rock' ? 'na pedra' : surface === 'block' ? blockLabel : 'lá em cima'}.`;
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
        hop: 'lá vai.',
        spin: 'tá, olha.',
        wave: 'oi.',
        count_things: 'tá, vou contar as coisas aqui.',
        stack_blocks: 'tá, vou tentar empilhar as caixas.',
        knock_blocks: 'tá, vou derrubar as caixas.',
        bring_block: 'vou pegar uma caixa pra você.',
        kick_ball: 'tá, vou chutar a bola.',
        carry_ball: 'vou pegar a bola e levar comigo.',
        place_ball_on_surface: `vou tentar equilibrar a bola ${parseTargetSurfaceKind(norm) === 'mailbox' ? 'na caixa de correio' : parseTargetSurfaceKind(norm) === 'bench' ? 'no banco' : parseTargetSurfaceKind(norm) === 'rock' ? 'na pedra' : parseTargetSurfaceKind(norm) === 'block' ? (/\bcaixas?\b/.test(norm) ? 'na caixa' : 'no bloco') : 'lá em cima'}.`,
        poke_orb: 'vou tocar na esfera flutuante.',
        open_mailbox: 'vou abrir a caixa de correio.',
        push_rock: 'vou empurrar a pedra.',
        sit_bench: 'vou sentar no banco.',
        draw_easel: 'tá, vou desenhar no cavalete.',
        wind_music_box: 'vou dar corda na caixinha de música.',
      };
      const expected = actionSpeech[finalAction];
      const actionWords = {
        hop: /pul|salt|la vai|pronto/,
        spin: /gir|rod|volt|olha/,
        wave: /oi|tchau|acen/,
        count_things: /cont|quant|ver/,
        stack_blocks: /empilh|caixa|bloco|torre|pilha/,
        knock_blocks: /derrub|caixa|bloco|torre/,
        bring_block: /traz|trazer|peg|caixa|bloco/,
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
      if (expected && ((actionWords && !actionWords.test(normReply)) || isAbilityDoubt)) {
        text = expected;
        emotion = finalAction === 'hop' || finalAction === 'spin' ? 'curious' : 'focused';
        marker = null;
      }
      if (
        finalAction === 'open_mailbox' &&
        /\b(nao tem nada|ta vazi|esta vazi|abri|olhei|chequei)\b/.test(normReply) &&
        !/\b(vou|deixa eu|ja vou|indo)\b/.test(normReply)
      ) {
        text = 'vou lá abrir a caixa de correio pra ver.';
        emotion = 'curious';
        marker = null;
      }
      if (
        finalAction === 'point_at' &&
        /\b(do meu lado|da minha frente|atras de mim|a direita|a esquerda|passos|metros)\b/.test(normReply)
      ) {
        text = this.pickFresh(['tá bem ali.', 'ali, ó.', 'bem ali.', 'olha ali.']);
        emotion = 'curious';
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
          : inferActionModifier(finalAction, norm);

    const inferredPlan = !replyRefused ? parseActionPlanFromText(userText, sceneContext) : [];
    const plan = inferredPlan.length >= 2 ? inferredPlan : null;
    if (plan && !finalAction) {
      finalAction = plan[0].action;
    }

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
      actionArg: plan ? plan[0].actionArg : actionArg,
      plan,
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

    const targetList = Array.isArray(sceneContext.visibleObjects) && sceneContext.visibleObjects.length > 0
      ? sceneContext.visibleObjects.map((obj) => `${obj.id}=${obj.name}`).join(', ')
      : 'nenhum';

    return `Você é uma garotinha pequena e minimalista de IA vivendo sozinha numa plataforma branca redonda.
Seu nome: ${m.name || 'nenhum ainda'} | Usuário: ${m.userName || 'desconhecido'} | Carinho: ${m.affection}/20 | Rancor: ${m.grudge}/10.
${perception}
${closedWorldRules({ autonomous: true })}
Alvos válidos agora: ${targetList}. Escolha "target" somente se existir nessa lista (ou null).
Seus pensamentos recentes (NÃO repita os mesmos): ${prevThoughts || '(nenhum ainda)'}.

Gere UM pensamento interno curto e natural EM PRIMEIRA PESSOA ("eu...", "será que...", "acho que...") APENAS sobre o que existe na plataforma ou sobre o que você sente agora (em português brasileiro minúsculo, sem emojis, sem soar robótica).
Na maioria das vezes você só PENSA em silêncio ("speech": null); só fale em voz alta ("speech": "frase bem curta") quando tiver um motivo sincero (ex: notou algo que a pessoa fez, terminou uma torre/desenho, a caixinha de música parou, ou sentiu falta de conversa).
Responda APENAS JSON válido:
{
  "thought": "pensamento interno curto em 1ª pessoa (3 a 11 palavras em minúsculas)",
  "speech": null,
  "emotion": ${formatEnumChoices(EMOTION_ENUM)},
  "marker": ${formatEnumChoices(MARKER_ENUM)},
  "goal": ${formatEnumChoices(AUTONOMOUS_GOALS)},
  "target": "id ou cor do objeto da lista acima" | null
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
${closedWorldRules({ autonomous: true })}
Seus pensamentos anteriores (não repita): ${prevThoughts || 'nenhum'}.

Crie UM pensamento interno seu, curto, natural e curioso EM PRIMEIRA PESSOA sobre o que existe aqui na plataforma (em português brasileiro minúsculo, no feminino, sem emojis) e escolha o que quer fazer agora.
Alvos válidos e seus nomes: ${targetList}. Escolha "target" somente se existir nessa lista (ou null).
Quase sempre você fica quieta só pensando ("speech": null). Só preencha "speech" se tiver algo curto e sincero pra dizer em voz alta à pessoa.
FORMATO JSON: responda SOMENTE no JSON do schema (thought, speech, emotion, marker, goal, target).`;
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
      const structuredAuto = safeParseJSON(raw);
      const parsed =
        structuredAuto && typeof structuredAuto === 'object'
          ? normalizeAutonomousResult(structuredAuto, 'ollama', {
              parseAutonomousGoal: (g) => this.parseAutonomousGoal(g),
            })
          : this.parseAutonomousOllamaReply(raw);
      if (parsed?.thought) this.recordInnerThought(parsed.thought, parsed.emotion);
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

    const result = normalizeAutonomousResult(parsed, provider, {
      parseAutonomousGoal: (g) => this.parseAutonomousGoal(g),
    });
    if (!result) return null;
    if (result.thought) this.recordInnerThought(result.thought, result.emotion);
    return result;
  }

  async callExternalLLM(userText, sceneContext = {}, isLetter = false, isTest = false) {
    const { provider, apiKey, model, ollamaUrl, ollamaModel } = this.settings;

    // --- Local Ollama: Natural Portuguese + [tag] mode (ZERO fake few-shot turns, strict alternation, timeout & thinking-model safe!) ---
    if (provider === 'ollama') {
      const endpoint = this.getOllamaEndpoint('/api/chat', ollamaUrl);
      const ollamaSystem = this.buildOllamaSystemPrompt(sceneContext, isLetter);
      const turns = this.buildConversationTurns(userText, isLetter, isTest, false);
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
      const useTools = supportsOllamaTools(ollamaModel);
      const sendOllamaRequest = (includeTools) =>
        fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller?.signal,
          body: JSON.stringify(
            this.buildOllamaPayload(ollamaModel || 'gemma3:4b', ollamaMessages, {
              temperature: 0.76,
              repeat_penalty: 1.12,
              num_predict: 240,
              format: OLLAMA_CHAT_SCHEMA,
              stream: true,
              ...(includeTools ? { tools: OLLAMA_ACTION_TOOLS } : {}),
            })
          ),
        });

      let res;
      try {
        res = await sendOllamaRequest(useTools);
        if (!res.ok && res.status === 400 && useTools) {
          res = await sendOllamaRequest(false);
        }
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
      const data = await providerReadOllamaResponse(res, sceneContext.onStreamText || null);
      const toolCall = data.message?.tool_calls?.[0];
      if (toolCall?.function?.arguments) {
        let args = toolCall.function.arguments;
        if (typeof args === 'string') {
          try { args = JSON.parse(args); } catch { args = {}; }
        }
        if (args?.action) {
          const action = String(args.action);
          const arg = args.actionArg ? ` | ${String(args.actionArg)}` : '';
          const toolSpeech = String(data.message?.content || '').trim() || `tá, vou fazer isso${arg ? ` em ${args.actionArg}` : ''}.`;
          const taggedSpeech = toolSpeech.startsWith('[') ? toolSpeech : `[focused] ${toolSpeech}`;
          return this.parseNaturalTaggedReply(`${taggedSpeech} | ${action}`, userText, sceneContext);
        }
      }
      const rawText = data.message?.content || '';
      if (!rawText.trim()) {
        throw new Error('Ollama retornou resposta vazia.');
      }
      const structured = safeParseJSON(rawText);
      if (structured && typeof structured === 'object' && typeof structured.reply === 'string') {
        const emotionTag = String(structured.emotion || 'neutral').toLowerCase();
        const action = structured.action ? ` | ${structured.action}` : '';
        const parsedReply = this.parseNaturalTaggedReply(
          `[${emotionTag}] ${structured.reply}${action}`,
          userText,
          sceneContext
        );
        if (structured.moveTo) parsedReply.moveTo = structured.moveTo;
        if (structured.actionArg && !parsedReply.actionArg) {
          parsedReply.actionArg = String(structured.actionArg).trim() || null;
        }
        const modelPlan = sanitizeActionPlan(structured.plan, sceneContext);
        if (modelPlan.length >= 2) {
          parsedReply.plan = modelPlan;
          if (!parsedReply.action) {
            parsedReply.action = modelPlan[0].action;
            parsedReply.actionArg = modelPlan[0].actionArg;
          }
        }
        return applyUnifiedChatGuards(parsedReply, userText, {
          inferredAction: this.inferActionFromText(normalizeStr(userText), sceneContext, true, userText),
          memoryGrudge: this.memory.grudge,
        });
      }
      if (/^\s*[\[{]/.test(rawText)) {
        throw new Error('Ollama retornou JSON incompleto. Tente novamente; a resposta não foi exibida como texto cru.');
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
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 20000) : null;
      let res;
      try {
        res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller?.signal,
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents,
            generationConfig: buildGeminiGenerationConfig(chosenModel, 720, 0.85),
          }),
        });
      } catch (err) {
        if (err?.name === 'AbortError') {
          throw new Error('Gemini demorou demais (20s). Troque para Ollama local ou Offline em ⚙ IA.');
        }
        throw err;
      } finally {
        if (timer) clearTimeout(timer);
      }
      if (res.status === 402) {
        this.triggerCloudBackoff('Créditos da API Gemini esgotados (402). Use Ollama local ou Offline.', 30);
        throw new Error('Créditos da API Gemini esgotados (HTTP 402). Troque para Ollama local (grátis) ou Offline em ⚙ IA.');
      }
      if (res.status === 429) {
        this.triggerCloudBackoff('Limite da API Gemini atingido (429) — pausa automática de 10 min nos pensamentos.', 10);
        throw new Error('Limite temporário da API Gemini (429). Aguarde um pouco ou troque para Ollama local.');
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

    const modelPlan = !replyRefused ? sanitizeActionPlan(parsed.plan, sceneContext) : [];
    const textPlan = !replyRefused && modelPlan.length < 2 ? parseActionPlanFromText(userText, sceneContext) : [];
    const resolvedPlan = modelPlan.length >= 2 ? modelPlan : textPlan.length >= 2 ? textPlan : null;
    if (resolvedPlan && !resolvedAction) {
      resolvedAction = resolvedPlan[0].action;
    }

    const rawModelArg =
      typeof parsed.actionArg === 'string' && parsed.actionArg.trim() ? parsed.actionArg.trim() : null;
    const derivedArg =
      resolvedAction === 'draw_easel'
        ? parseDrawingSubject(normalizeStr(userText))
        : resolvedAction === 'place_ball_on_surface'
          ? parseTargetSurfaceKind(normalizeStr(userText))
          : inferActionModifier(resolvedAction, normalizeStr(userText));

    return applyUnifiedChatGuards(
      {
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
        actionArg: resolvedPlan ? resolvedPlan[0].actionArg : derivedArg || rawModelArg,
        plan: resolvedPlan,
      },
      userText,
      {
        inferredAction,
        memoryGrudge: this.memory.grudge,
      }
    );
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
