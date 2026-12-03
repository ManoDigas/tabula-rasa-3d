import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  MindEngine,
  MOOD_DECAY_SECONDS,
  computeWorldSnapshot,
  isBlockSettled,
  classifyBlockReleaseOutcome,
  buildBlockCountingClusters,
  findLooseGroundBlocks,
  findFreeGroundBlockForTower,
  isGoalValidForWorld,
} from '../src/mindEngine.js';
import {
  AIBrain,
  trimConcisePortuguese,
  normalizeGeminiModelName,
  buildGeminiGenerationConfig,
  extractGeminiResponseText,
  isThinkingOllamaModel,
  stripThinkingBlocks,
  sanitizeFemininePortuguese,
  parseDrawingSubject,
  parseTargetSurfaceKind,
  extractUserFacts,
} from '../src/aiBrain.js';
import {
  TicTacToeGame,
  checkWinner,
  chooseAIMove,
  parseCellFromText,
  evaluateBoardSituation,
} from '../src/tictactoe.js';
import {
  worldToSurfaceLocal,
  surfaceLocalToWorld,
  testSurfaceFootprint,
  findBestSupportSurface,
  isClearedAboveSurface,
  computeSurfaceSettlingPull,
} from '../src/surfacePhysics.js';

// Lightweight in-memory localStorage mock for Node tests
function createStorageMock(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    getItem(k) {
      return store.has(k) ? store.get(k) : null;
    },
    setItem(k, v) {
      store.set(k, String(v));
    },
    removeItem(k) {
      store.delete(k);
    },
    clear() {
      store.clear();
    },
  };
}

function makeMockWorld({ blockHeights = [0.24, 0.71, 0.22], ballCount = 0 } = {}) {
  const blocks = blockHeights.map((y, idx) => ({
    id: `block_${idx}`,
    x: idx === 2 ? -3.0 : 3.6,
    y,
    z: idx === 2 ? -2.0 : 1.35,
    halfS: 0.23,
    held: false,
  }));
  const balls = Array.from({ length: ballCount }, (_, i) => ({
    id: `ball_${i}`,
    x: 0.5 + i,
    y: 0.2,
    z: 0.5,
    held: false,
  }));
  const props = [
    { id: 'mailbox', label: 'caixa de correio', x: -3.7, z: -2.4, isHeld: false },
    { id: 'orb', label: 'esfera brilhante', x: -2.1, z: 2.6, isHeld: false },
    ...blocks.map((b) => ({ id: b.id, label: 'bloco', x: b.x, z: b.z, isBlock: true, isHeld: false })),
    ...balls.map((b) => ({ id: b.id, label: 'bola', x: b.x, z: b.z, isBall: true, isHeld: false })),
    { id: 'rock', label: 'pedra redonda', x: 3.1, z: -6.2, isRock: true, isHeld: false },
    { id: 'rock_0', label: 'pedra redonda', x: -5.8, z: -4.6, isRock: true, isHeld: false },
  ];
  return {
    props,
    getBlocks: () => blocks,
    getBalls: () => balls,
  };
}

describe('MindEngine — emotions, inertia, drives & perception', () => {
  it('keeps emotions alive with gradual inertia instead of snapping to neutral', () => {
    const mind = new MindEngine();
    mind.setEmotion('happy', 0.9, 0);
    assert.equal(mind.mood, 'happy');

    // After 6 seconds, happy MUST still be active (old code wiped it at ~4s!)
    let tick = mind.update(6, { grudgeLevel: 0, isBusy: false, isMoving: false });
    assert.equal(tick.moodChanged, false);
    assert.equal(mind.mood, 'happy');
    assert.ok(mind.moodIntensity > 0.5);

    // After enough real time (~40s total), mood gently settles back to neutral
    for (let i = 0; i < 40; i++) {
      tick = mind.update(1, { grudgeLevel: 0, isBusy: false, isMoving: false });
    }
    assert.equal(mind.mood, 'neutral');
    assert.equal(mind.moodIntensity, 0);
  });

  it('locks grudge state when grudgeLevel >= 3 and refuses to decay', () => {
    const mind = new MindEngine();
    mind.setEmotion('happy', 1.0, 4);
    assert.equal(mind.mood, 'grudge');

    for (let i = 0; i < 60; i++) {
      mind.update(1, { grudgeLevel: 4, isBusy: false, isMoving: false });
    }
    assert.equal(mind.mood, 'grudge');
    assert.equal(mind.moodIntensity, 1);
  });

  it('computes accurate 3D world snapshots (tower heights 1, 2, 3, mailbox proximity, totals)', () => {
    const mind = new MindEngine();
    const char = { getPosition: () => ({ x: 3.4, y: 0, z: 1.2 }) };

    // 3-high tower + 2 balls
    const w3 = makeMockWorld({ blockHeights: [0.23, 0.69, 1.15], ballCount: 2 });
    const snap3 = computeWorldSnapshot(w3, char, [{ id: 'ball_0', name: 'bola' }, { id: 'ball_1', name: 'bola' }], mind);
    assert.equal(snap3.blockCount, 3);
    assert.equal(snap3.maxTowerHeight, 3);
    assert.equal(snap3.stackedBlockCount, 2);
    assert.equal(snap3.ballCount, 2);
    assert.equal(snap3.totalNotableThings, 7); // 3 blocks + orb + mailbox + 2 balls
    assert.equal(snap3.blocksNearMailbox, 1); // block_2 is at (-3.0, -2.0), near mailbox (-3.7, -2.4)
    assert.match(snap3.nearProp, /bloco/);

    // Scattered flat blocks, 0 balls
    const w1 = makeMockWorld({ blockHeights: [0.23, 0.23, 0.23], ballCount: 0 });
    const snap1 = computeWorldSnapshot(w1, { getPosition: () => ({ x: 0, y: 0, z: 0 }) }, [], mind);
    assert.equal(snap1.maxTowerHeight, 1);
    assert.equal(snap1.stackedBlockCount, 0);
    assert.equal(snap1.totalNotableThings, 5);
    assert.equal(snap1.nearProp, 'no meio do chão branco');
  });

  it('detects object count changes accurately when finishing counting', () => {
    const mind = new MindEngine({ lastKnownCount: 5 });
    const snap6 = computeWorldSnapshot(
      makeMockWorld({ ballCount: 1 }),
      { getPosition: () => ({ x: 0, y: 0, z: 0 }) },
      [{ id: 'ball_0', name: 'bola' }],
      mind
    );
    assert.equal(snap6.totalNotableThings, 6);

    mind.observeEvent('she_finished_counting', 'ela contou 6 coisas', { count: 6 });
    const thought = mind.generateLocalThought('she_finished_counting', snap6, { grudge: 0, affection: 2 });
    assert.match(thought.thought, /antes não era 6/);
    assert.equal(mind.lastKnownCount, 6);
    assert.equal(mind.previousKnownCount, 5);
  });

  it('enforces strict cloud API quota protection across modes, visibility, idle & 429 backoff', () => {
    const mind = new MindEngine();
    const t0 = 1_700_000_000_000;
    mind.lastUserActivityAt = t0 - 10_000;
    mind.lastUserChatAt = t0 - 60_000;
    mind.lastLLMPulseAt = t0 - 120_000;

    // 1. Economico mode: NEVER calls Gemini or OpenAI autonomously
    assert.equal(
      mind.shouldTriggerLLMPulse(t0, { provider: 'gemini', autonomyMode: 'economico', tabVisible: true }),
      false
    );
    assert.equal(
      mind.shouldTriggerLLMPulse(t0, { provider: 'openai', autonomyMode: 'economico', tabVisible: true }),
      false
    );

    // 2. Hidden tab: NEVER calls Gemini/Ollama in background
    assert.equal(
      mind.shouldTriggerLLMPulse(t0, { provider: 'gemini', autonomyMode: 'equilibrado', tabVisible: false }),
      false
    );
    assert.equal(
      mind.shouldTriggerLLMPulse(t0, { provider: 'ollama', autonomyMode: 'equilibrado', tabVisible: false }),
      false
    );

    // 3. User inactive > 4 minutes: pauses cloud API calls
    mind.lastUserActivityAt = t0 - 5 * 60 * 1000;
    assert.equal(
      mind.shouldTriggerLLMPulse(t0, { provider: 'gemini', autonomyMode: 'equilibrado', tabVisible: true }),
      false
    );

    // 4. Active user + equilibrated cooldown met: allows Gemini pulse
    mind.lastUserActivityAt = t0 - 5000;
    assert.equal(
      mind.shouldTriggerLLMPulse(t0, { provider: 'gemini', autonomyMode: 'equilibrado', tabVisible: true }),
      true
    );

    // 5. 429 Cloud backoff active: blocks Gemini pulse
    assert.equal(
      mind.shouldTriggerLLMPulse(t0, {
        provider: 'gemini',
        autonomyMode: 'equilibrado',
        tabVisible: true,
        cloudBackoffUntil: t0 + 60_000,
      }),
      false
    );

    // 6. Ollama local works at faster balanced cadence (~34s) while Gemini requires ~80s
    mind.lastLLMPulseAt = t0 - 40_000;
    assert.equal(
      mind.shouldTriggerLLMPulse(t0, { provider: 'ollama', autonomyMode: 'equilibrado', tabVisible: true }),
      true
    );
    assert.equal(
      mind.shouldTriggerLLMPulse(t0, { provider: 'gemini', autonomyMode: 'equilibrado', tabVisible: true }),
      false
    );
  });

  it('picks valid self-directed projects and respects grudge mode', () => {
    const mind = new MindEngine();
    const snap = computeWorldSnapshot(
      makeMockWorld({ blockHeights: [0.23, 0.23, 0.23], ballCount: 1 }),
      { getPosition: () => ({ x: 0, y: 0, z: 0 }) },
      [{ id: 'ball_0', name: 'bola' }],
      mind
    );

    assert.equal(mind.pickNextProject(snap, { grudge: 4 }), 'quiet_pout');

    const seen = new Set();
    for (let i = 0; i < 40; i++) {
      const p = mind.pickNextProject(snap, { grudge: 0, affection: 5 });
      seen.add(p);
      mind.completeProject(p);
    }
    assert.ok(seen.size >= 4, `Expected diverse curiosity projects, got: ${[...seen].join(', ')}`);
  });

  it('verifies block settle physics (rejecting mid-air apexes) and classifies tower sabotage accurately', () => {
    const floorBlock = { id: 'b0', x: 1, y: 0.23, z: 1, halfS: 0.23, vx: 0, vy: 0, vz: 0, held: false };
    const stackedBlock = { id: 'b1', x: 1.02, y: 0.69, z: 1.01, halfS: 0.23, vx: 0.02, vy: 0, vz: -0.01, held: false };
    const midAirApexBlock = { id: 'b2', x: 3.0, y: 0.95, z: 2.0, halfS: 0.23, vx: 0, vy: 0.02, vz: 0, held: false };
    const fastSlidingBlock = { id: 'b3', x: 2.5, y: 0.23, z: 0, halfS: 0.23, vx: 0.45, vy: 0, vz: 0, held: false };
    const heldBlock = { id: 'b4', x: 0, y: 0.23, z: 0, halfS: 0.23, vx: 0, vy: 0, vz: 0, held: 'player' };
    const fallingBase = { id: 'b5', x: -2, y: 0.65, z: 0, halfS: 0.23, vx: 0, vy: -1.8, vz: 0, held: false };
    const blockOnFallingBase = { id: 'b6', x: -2, y: 1.11, z: 0, halfS: 0.23, vx: 0, vy: 0.01, vz: 0, held: false };
    const all = [floorBlock, stackedBlock, midAirApexBlock, fastSlidingBlock, heldBlock, fallingBase, blockOnFallingBase];

    assert.equal(isBlockSettled(floorBlock, all), true);
    assert.equal(isBlockSettled(stackedBlock, all), true);
    assert.equal(isBlockSettled(midAirApexBlock, all), false);
    assert.equal(isBlockSettled(fastSlidingBlock, all), false);
    assert.equal(isBlockSettled(heldBlock, all), false);
    assert.equal(isBlockSettled(blockOnFallingBase, all), false);

    // Pulling top block off her 2-high tower (sampled before grab!) -> player_knocked_her_tower
    assert.equal(
      classifyBlockReleaseOutcome({
        towerHeightAtGrab: 2,
        afterTowerHeight: 1,
        hadHerRecentTower: true,
        landedStacked: false,
        movedPx: 48,
        throwSpeed: 0.3,
      }),
      'player_knocked_her_tower'
    );

    // Pulling top block off her 3-high tower onto floor -> player_knocked_her_tower
    assert.equal(
      classifyBlockReleaseOutcome({
        towerHeightAtGrab: 3,
        afterTowerHeight: 2,
        hadHerRecentTower: true,
        landedStacked: false,
        movedPx: 65,
        throwSpeed: 3.4, // Sabotage takes priority over generic toss!
      }),
      'player_knocked_her_tower'
    );

    // Stacking a 3rd block onto her 2-high tower -> player_stacked_block (helpful, not sabotage)
    assert.equal(
      classifyBlockReleaseOutcome({
        towerHeightAtGrab: 2,
        afterTowerHeight: 3,
        hadHerRecentTower: true,
        landedStacked: true,
        movedPx: 50,
        throwSpeed: 0.2,
      }),
      'player_stacked_block'
    );

    // Throwing a block without knocking her recent tower -> player_tossed_block
    assert.equal(
      classifyBlockReleaseOutcome({
        towerHeightAtGrab: 1,
        afterTowerHeight: 1,
        hadHerRecentTower: false,
        landedStacked: false,
        movedPx: 90,
        throwSpeed: 3.1,
      }),
      'player_tossed_block'
    );

    // Gentle move or quick tap without stacking/sabotage -> null
    assert.equal(
      classifyBlockReleaseOutcome({
        towerHeightAtGrab: 2,
        afterTowerHeight: 2,
        hadHerRecentTower: false,
        landedStacked: true,
        movedPx: 3,
        throwSpeed: 0,
      }),
      null
    );
  });

  it('builds beat-by-beat block counting clusters, finds free 3rd tower block & reacts to count disruption', () => {
    // 1. Stacked cluster sorted bottom-to-top
    const stacked = [
      { id: 'block_2', x: 3.6, y: 1.15, z: 1.35, halfS: 0.23, held: false },
      { id: 'block_0', x: 3.6, y: 0.23, z: 1.35, halfS: 0.23, held: false },
      { id: 'block_1', x: 3.62, y: 0.69, z: 1.33, halfS: 0.23, held: false },
    ];
    const singleCluster = buildBlockCountingClusters(stacked, { x: 0, z: 0 });
    assert.equal(singleCluster.length, 1);
    assert.deepEqual(
      singleCluster[0].blocks.map((b) => b.id),
      ['block_0', 'block_1', 'block_2']
    );
    // All 3 stacked -> no free ground block left for tower continuation
    assert.equal(findFreeGroundBlockForTower(stacked), null);

    // 2. Spread-apart blocks -> 3 separate clusters ordered nearest-first from character
    const spread = [
      { id: 'block_far', x: 4.5, y: 0.23, z: 4.5, halfS: 0.23, held: false },
      { id: 'block_near', x: 0.5, y: 0.23, z: 0.5, halfS: 0.23, held: false },
      { id: 'block_mid', x: -2.2, y: 0.23, z: -1.8, halfS: 0.23, held: false },
    ];
    const spreadClusters = buildBlockCountingClusters(spread, { x: 0, z: 0 });
    assert.equal(spreadClusters.length, 3);
    assert.equal(spreadClusters[0].blocks[0].id, 'block_near');

    // 2b. Spaced line (dx = 1.05m <= 1.15m pairwise, but 2.10m total span) MUST NOT chain into 1 oversized cluster
    const spacedLine = [
      { id: 'line_0', x: 0, y: 0.23, z: 0, halfS: 0.23, held: false },
      { id: 'line_1', x: 1.05, y: 0.23, z: 0, halfS: 0.23, held: false },
      { id: 'line_2', x: 2.1, y: 0.23, z: 0, halfS: 0.23, held: false },
    ];
    const lineClusters = buildBlockCountingClusters(spacedLine, { x: -1, z: 0 }, 1.15);
    assert.ok(lineClusters.length >= 2, `Expected spaced line not to collapse into 1 cluster, got ${lineClusters.length}`);
    for (const c of lineClusters) {
      for (const a of c.blocks) {
        for (const b of c.blocks) {
          assert.ok(Math.hypot(a.x - b.x, a.z - b.z) <= 1.15 + 1e-9);
        }
      }
    }

    // 3. 2-high tower + 1 free ground cube -> finds ONLY the free ground cube
    const twoPlusOne = [
      { id: 'block_0', x: 3.6, y: 0.24, z: 1.35, halfS: 0.24, held: false },
      { id: 'block_1', x: 3.62, y: 0.71, z: 1.33, halfS: 0.23, held: false },
      { id: 'block_2', x: 1.2, y: 0.22, z: -0.5, halfS: 0.22, held: false },
    ];
    assert.equal(findFreeGroundBlockForTower(twoPlusOne)?.id, 'block_2');

    // 4. Mid-project disruption raises curiosity and produces an annoyed (grudge) or confused reaction
    const mind = new MindEngine({ curiosity: 0.5 });
    mind.observeEvent('counting_disrupted', 'você pegou um bloco no meio da contagem');
    assert.ok(mind.curiosity > 0.65);
    const disruptedThought = mind.generateLocalThought('counting_disrupted', { totalNotableThings: 5 }, { grudge: 0 });
    assert.ok(['grudge', 'confused'].includes(disruptedThought.emotion));
    assert.match(disruptedThought.thought, /conta|antes/);

    // 5. Tower sabotage triggers genuine anger (grudge + anger marker + spoken line), and brief annoyance cools off when grudgeLevel < 3
    const knocked = mind.generateLocalThought('player_knocked_her_tower', { totalNotableThings: 5 }, { grudge: 0 });
    assert.equal(knocked.emotion, 'grudge');
    assert.equal(knocked.marker, 'anger');
    assert.ok(knocked.speech);

    mind.setEmotion('grudge', 0.9, 0);
    assert.equal(mind.mood, 'grudge');
    for (let i = 0; i < 30; i++) {
      mind.update(1, { grudgeLevel: 0, isBusy: false, isMoving: false });
    }
    assert.equal(mind.mood, 'neutral');
  });
});

describe('AIBrain — backwards-compatible memory, parsers, offline mind & API quota guard', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.localStorage = createStorageMock();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('migrates legacy localStorage payloads missing innerThoughts, lastKnownCount & autonomyMode', () => {
    globalThis.localStorage = createStorageMock({
      tabula_rasa_memory_v1: JSON.stringify({ name: 'Yumi', affection: 5, grudge: 0 }),
      tabula_rasa_settings_v1: JSON.stringify({ provider: 'ollama', ollamaModel: 'gemma3:4b' }),
    });
    const brain = new AIBrain();
    assert.equal(brain.memory.name, 'Yumi');
    assert.deepEqual(brain.memory.innerThoughts, []);
    assert.equal(brain.memory.lastKnownCount, null);
    assert.equal(brain.settings.autonomyMode, 'equilibrado');
  });

  it('answers offline questions about her recent thoughts, object counts, and towers', async () => {
    const brain = new AIBrain();
    brain.recordInnerThought('por que a esfera nunca cai?', 'curious');

    const ctx = {
      blockCount: 3,
      ballCount: 1,
      totalNotableThings: 6,
      maxTowerHeight: 3,
      lastThought: 'por que a esfera nunca cai?',
      currentProject: 'contando as coisas',
      customObjects: [{ id: 'ball_0', name: 'bola' }],
    };

    const rThink = await brain.respond('no que você tá pensando?', ctx);
    assert.match(rThink.reply, /esfera nunca cai/);
    assert.equal(rThink.emotion, 'curious');

    const rCount = await brain.respond('quantas coisas tem aqui?', ctx);
    assert.match(rCount.reply, /6 coisas/);
    assert.match(rCount.reply, /1 bola/);

    const rTower = await brain.respond('você gostou da torre?', ctx);
    assert.match(rTower.reply, /alta|equilibrou/);
    assert.equal(rTower.emotion, 'surprised');

    const rAction = await brain.respond('conta as coisas pra mim', ctx);
    assert.equal(rAction.action, 'count_things');

    const rGather = await brain.respond('leva um bloco pra perto da caixa de correio', ctx);
    assert.equal(rGather.action, 'gather_near_mailbox');
  });

  it('parses Ollama natural tagged replies and autonomous thoughts robustly even on messy LLM outputs', () => {
    const brain = new AIBrain();

    // Clean tagged chat reply with action
    const r1 = brain.parseNaturalTaggedReply(
      '[curiosa] vou contar tudo de novo pra ver se mudou algo. | contar_coisas',
      'conta tudo',
      {}
    );
    assert.equal(r1.emotion, 'curious');
    assert.equal(r1.action, 'count_things');
    assert.equal(r1.reply, 'vou contar tudo de novo pra ver se mudou algo.');

    // Hallucinated trailing action on a pure conversational question is dropped cleanly
    const rHallucinated = brain.parseNaturalTaggedReply(
      '[pensativa] a caixa de correio ainda tá vazia... | olhar_borda',
      'no que você tava pensando?',
      {}
    );
    assert.equal(rHallucinated.emotion, 'thinking');
    assert.equal(rHallucinated.action, null);
    assert.equal(rHallucinated.reply, 'a caixa de correio ainda tá vazia...');

    // Messy autonomous Ollama output with markdown fences, emoji, and speech=nenhuma
    const a1 = brain.parseAutonomousOllamaReply(
      '```text\n[curiosa] pensamento: "será que dá pra empilhar os três blocos? 😊" | fala: nenhuma | objetivo: empilhar_blocos\n```'
    );
    assert.equal(a1.emotion, 'curious');
    assert.equal(a1.thought, 'será que dá pra empilhar os três blocos?');
    assert.equal(a1.speech, null);
    assert.equal(a1.goal, 'build_tower');

    // Autonomous output where she actually decides to speak aloud!
    const a2 = brain.parseAutonomousOllamaReply(
      '[sem_graca] pensamento: ele tá me olhando faz tempo | fala: você ainda tá aí? | objetivo: olhar_voce'
    );
    assert.equal(a2.emotion, 'flustered');
    assert.equal(a2.thought, 'ele tá me olhando faz tempo');
    assert.equal(a2.speech, 'você ainda tá aí?');
    assert.equal(a2.goal, 'check_on_player');
    assert.equal(a2.marker, 'sweat');

    // Fallback when model drops labels and emits simple bracket + pipe
    const a3 = brain.parseAutonomousOllamaReply('[pensativa] a caixa de correio tá sempre vazia | checar_caixa');
    assert.equal(a3.emotion, 'thinking');
    assert.equal(a3.thought, 'a caixa de correio tá sempre vazia');
    assert.equal(a3.speech, null);
    assert.equal(a3.goal, 'check_mailbox');
  });

  it('handles Gemini HTTP 429 cleanly with automatic backoff and counts successful calls', async () => {
    const brain = new AIBrain();
    brain.saveSettings({ provider: 'gemini', apiKey: 'fake-key', model: 'gemini-2.5-flash' });

    // 1. Simulate successful Gemini autonomous thought pulse
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    thought: 'será que os três blocos aguentam em pé?',
                    speech: null,
                    emotion: 'curious',
                    marker: 'cloud',
                    goal: 'build_tower',
                  }),
                },
              ],
            },
          },
        ],
      }),
    });

    const okThought = await brain.thinkAutonomously('olhando os blocos', { totalNotableThings: 5 });
    assert.equal(okThought.thought, 'será que os três blocos aguentam em pé?');
    assert.equal(okThought.speech, null);
    assert.equal(okThought.goal, 'build_tower');
    assert.equal(brain.getApiUsage().autoCalls, 1);

    // 2. Simulate Gemini HTTP 429 rate limit -> automatic 10-min backoff
    globalThis.fetch = async () => ({ ok: false, status: 429, json: async () => ({}) });
    const rateLimited = await brain.thinkAutonomously('outro momento', { totalNotableThings: 5 });
    assert.deepEqual(rateLimited, { rateLimited: true });
    assert.ok(brain.cloudBackoffUntil > Date.now());
  });

  it('configures Gemini thinkingConfig safely (2.5 Flash vs 2.5 Pro), raises maxOutputTokens, skips thought parts & surfaces error details', async () => {
    // 1. Direct helper checks
    const flashCfg = buildGeminiGenerationConfig('gemini-2.5-flash', 380);
    assert.deepEqual(flashCfg.thinkingConfig, { thinkingBudget: 0 });
    assert.equal(flashCfg.maxOutputTokens, 380);
    assert.equal(flashCfg.responseMimeType, 'application/json');

    const flashLiteCfg = buildGeminiGenerationConfig('gemini-2.5-flash-lite', 500);
    assert.deepEqual(flashLiteCfg.thinkingConfig, { thinkingBudget: 0 });
    assert.equal(flashLiteCfg.maxOutputTokens, 500);

    const proCfg = buildGeminiGenerationConfig('gemini-2.5-pro', 500);
    assert.equal(proCfg.thinkingConfig, undefined);
    assert.equal(proCfg.maxOutputTokens, 500);

    // 2. Non-thought parts extraction (ignores thought:true blocks and joins split non-thought JSON parts)
    const extracted = extractGeminiResponseText({
      candidates: [
        {
          content: {
            parts: [
              { thought: true, text: 'let me think about what to say...' },
              { text: '{"reply": "oi.", ' },
              { text: '"emotion": "curious"}' },
            ],
          },
        },
      ],
    });
    assert.equal(extracted, '{"reply": "oi.", "emotion": "curious"}');
    assert.equal(extractGeminiResponseText({ candidates: [{ content: { parts: [{ thought: true, text: 'only thought' }] } }] }), '');
    assert.equal(extractGeminiResponseText({}), '');

    // 3. End-to-end callExternalLLM & thinkAutonomously payload inspection on gemini-2.5-flash
    const brain = new AIBrain();
    brain.saveSettings({ provider: 'gemini', apiKey: 'fake-key', model: 'gemini-2.5-flash' });

    const seenPayloads = [];
    globalThis.fetch = async (_url, opts) => {
      const body = JSON.parse(opts.body);
      seenPayloads.push(body);
      const isAuto = seenPayloads.length === 1;
      const jsonPayload = isAuto
        ? { thought: 'os três blocos tão alinhados.', speech: null, emotion: 'curious', marker: null, goal: 'count_things' }
        : { reply: 'tô aqui.', silent: false, emotion: 'neutral', marker: null, moveTo: 'player', action: null };
      const serialized = JSON.stringify(jsonPayload);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  { thought: true, text: 'thinking trace that must be ignored' },
                  { text: serialized.slice(0, 12) },
                  { text: serialized.slice(12) },
                ],
              },
            },
          ],
        }),
      };
    };

    const autoRes = await brain.thinkAutonomously('observando os blocos', { totalNotableThings: 5 });
    assert.equal(autoRes.thought, 'os três blocos tão alinhados.');
    assert.deepEqual(seenPayloads[0].generationConfig.thinkingConfig, { thinkingBudget: 0 });
    assert.equal(seenPayloads[0].generationConfig.maxOutputTokens, 520);

    const chatRes = await brain.callExternalLLM('oi', { totalNotableThings: 5 }, false, false);
    assert.equal(chatRes.reply, 'tô aqui.');
    assert.deepEqual(seenPayloads[1].generationConfig.thinkingConfig, { thinkingBudget: 0 });
    assert.equal(seenPayloads[1].generationConfig.maxOutputTokens, 720);

    // 4. End-to-end gemini-2.5-pro MUST NOT send thinkingConfig; gemini-3.5-flash-lite uses thinkingLevel: 'MINIMAL'
    brain.saveSettings({ provider: 'gemini', apiKey: 'fake-key', model: 'gemini-2.5-pro' });
    await brain.callExternalLLM('tudo bem?', { totalNotableThings: 5 }, false, true);
    assert.equal(seenPayloads[2].generationConfig.thinkingConfig, undefined);
    assert.equal(seenPayloads[2].generationConfig.maxOutputTokens, 720);

    const g35Cfg = buildGeminiGenerationConfig('gemini-3.5-flash-lite', 720);
    assert.deepEqual(g35Cfg.thinkingConfig, { thinkingLevel: 'MINIMAL' });
    assert.equal(g35Cfg.maxOutputTokens, 720);

    // 5. Gemini non-OK error JSON & plain-text fallback surface details, and subsequent success clears lastCloudError
    assert.equal(normalizeGeminiModelName('  models/gemini-2.5-flash '), 'gemini-2.5-flash');
    assert.equal(normalizeGeminiModelName(''), 'gemini-3.5-flash-lite');

    globalThis.fetch = async () => ({
      ok: false,
      status: 400,
      json: async () => ({ error: { message: 'API key not valid. Please pass a valid API key.' } }),
    });
    await assert.rejects(
      () => brain.callExternalLLM('oi', {}, false, true),
      /Gemini HTTP 400: API key not valid/
    );
    const failedAuto = await brain.thinkAutonomously('teste', {});
    assert.equal(failedAuto, null);
    assert.match(brain.lastCloudError, /HTTP 400: API key not valid/);

    // Plain-text / non-JSON gateway error still surfaces readable detail
    globalThis.fetch = async () => ({
      ok: false,
      status: 502,
      text: async () => 'Bad Gateway from upstream proxy',
    });
    await assert.rejects(
      () => brain.callExternalLLM('oi', {}, false, true),
      /Gemini HTTP 502: Bad Gateway from upstream proxy/
    );

    // Next successful Gemini response clears stale lastCloudError
    let capturedUrl = '';
    brain.saveSettings({ provider: 'gemini', apiKey: 'fake-key', model: 'models/gemini-2.5-flash' });
    globalThis.fetch = async (url) => {
      capturedUrl = url;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [{ text: JSON.stringify({ reply: 'oi.', emotion: 'neutral' }) }],
              },
            },
          ],
        }),
      };
    };
    const recovered = await brain.callExternalLLM('oi', {}, false, true);
    assert.equal(recovered.reply, 'oi.');
    assert.equal(brain.lastCloudError, null);
    assert.match(capturedUrl, /\/v1beta\/models\/gemini-2\.5-flash:generateContent/);
  });

  it('never chops ellipses mid-sentence, never turns descriptive questions into destructive actions, and protects completed 3-high towers', async () => {
    // 1. Ellipsis-safe Portuguese trimming (exact regression from "quem? o..." & "não! eu só...")
    assert.equal(
      trimConcisePortuguese('quem? o... eu não entendi o que você disse.', 2, 150),
      'quem? o... eu não entendi o que você disse.'
    );
    assert.equal(
      trimConcisePortuguese('não! eu só... tava ajeitando o bloco aqui.', 2, 150),
      'não! eu só... tava ajeitando o bloco aqui.'
    );
    assert.equal(
      trimConcisePortuguese('hm... será que a esfera nunca cai?', 1, 98),
      'hm... será que a esfera nunca cai?'
    );

    const brain = new AIBrain();

    // 2. Descriptive questions & negations NEVER hijack into knock_blocks or stack_blocks
    const rQuestion = brain.parseNaturalTaggedReply(
      '[surpresa] não! eu só... tava olhando os blocos.',
      'Voce ta destruindo sua torre?',
      { blockCount: 3, maxTowerHeight: 3 }
    );
    assert.equal(rQuestion.reply, 'não! eu só... tava olhando os blocos.');
    assert.equal(rQuestion.action, null);

    // Unsolicited | derrubar_blocos from a small model is also blocked when user didn't ask to knock blocks
    const rUnsolicitedKnock = brain.parseNaturalTaggedReply(
      '[curiosa] vou mexer ali nos blocos. | derrubar_blocos',
      'o que você tá fazendo com os blocos?',
      { blockCount: 3, maxTowerHeight: 3 }
    );
    assert.equal(rUnsolicitedKnock.action, null);

    // Negation ("não derruba a torre!") and praise ("que torre linda") NEVER trigger actions
    assert.equal(brain.inferActionFromText('nao derruba a torre!', {}, false, 'não derruba a torre!'), null);
    assert.equal(brain.inferActionFromText('que torre legal', {}, false, 'que torre legal'), null);
    assert.equal(brain.inferActionFromText('por que voce derrubou os blocos?', {}, false, 'por que você derrubou os blocos?'), null);

    // Real commands & polite requests STILL trigger actions cleanly
    assert.equal(brain.inferActionFromText('derruba a torre', {}, false, 'derruba a torre'), 'knock_blocks');
    assert.equal(brain.inferActionFromText('pode empilhar os blocos?', {}, false, 'pode empilhar os blocos?'), 'stack_blocks');
    assert.equal(brain.inferActionFromText('conta as coisas', {}, false, 'conta as coisas'), 'count_things');

    // Offline mode also answers "Voce ta destruindo sua torre?" conversationally without acting
    const rOffline = await brain.respond('Voce ta destruindo sua torre?', { blockCount: 3, maxTowerHeight: 3 });
    assert.equal(rOffline.action, null);
    assert.match(rOffline.reply, /não/);

    // 3. MindEngine NEVER dismantles a completed 3-high tower via gather_near_mailbox
    const mind = new MindEngine();
    const stackedBlocks = [
      { id: 'block_0', x: 3.6, y: 0.23, z: 1.35, halfS: 0.23, held: false },
      { id: 'block_1', x: 3.6, y: 0.69, z: 1.35, halfS: 0.23, held: false },
      { id: 'block_2', x: 3.6, y: 1.15, z: 1.35, halfS: 0.23, held: false },
    ];
    assert.equal(findLooseGroundBlocks(stackedBlocks).length, 0);

    const w3 = {
      props: [
        { id: 'mailbox', label: 'caixa de correio', x: -3.7, z: -2.4, isHeld: false },
        { id: 'orb', label: 'esfera brilhante', x: -2.1, z: 2.6, isHeld: false },
      ],
      getBlocks: () => stackedBlocks,
      getBalls: () => [],
    };
    const snap3 = computeWorldSnapshot(w3, { getPosition: () => ({ x: 0, y: 0, z: 0 }) }, [], mind);
    assert.equal(snap3.maxTowerHeight, 3);
    assert.equal(snap3.looseBlockCount, 0);
    assert.equal(isGoalValidForWorld('gather_near_mailbox', snap3), false);
    assert.equal(isGoalValidForWorld('build_tower', snap3), false);

    for (let i = 0; i < 60; i++) {
      const p = mind.pickNextProject(snap3, { grudge: 0, affection: 3 });
      assert.notEqual(p, 'gather_near_mailbox', 'Must NEVER pick gather_near_mailbox when 3-high tower is built');
      assert.notEqual(p, 'build_tower', 'Must NEVER pick build_tower when 3-high tower is already built');
      mind.completeProject(p);
    }
  });
});

describe('TicTacToeGame — Moopy floor game logic, AI & strict Portuguese cell parser', () => {
  it('detects wins, draws, illegal moves & picks winning/blocking AI moves cleanly', () => {
    const g = new TicTacToeGame();
    g.start();
    assert.equal(g.active, true);
    assert.equal(g.status, 'playing');

    // Out-of-bounds & occupied checks
    assert.equal(g.makePlayerMove(9).ok, false);
    assert.equal(g.makePlayerMove(0).ok, true);
    assert.equal(g.turn, 'ai');
    assert.equal(g.makePlayerMove(1).ok, false); // Not player's turn

    // AI takes a move, player cannot overwrite occupied cell
    const ai0 = g.pickNextAIMove({ rng: () => 0.1 });
    assert.equal(ai0, 4); // Center
    assert.equal(g.commitAIMove(ai0).ok, true);
    assert.equal(g.makePlayerMove(4).reason, 'occupied');

    // Immediate AI win takes absolute priority over blocking
    const winBoard = ['O', 'O', null, 'X', 'X', null, null, null, null];
    assert.equal(chooseAIMove(winBoard, { blockChance: 1, rng: () => 0.5 }), 2);

    // Immediate player threat gets blocked when blockChance = 1
    const blockBoard = ['X', 'X', null, 'O', null, null, null, null, null];
    assert.equal(chooseAIMove(blockBoard, { blockChance: 1, rng: () => 0.1 }), 2);

    // Draw board detection
    const drawBoard = ['X', 'O', 'X', 'X', 'O', 'O', 'O', 'X', 'X'];
    assert.deepEqual(checkWinner(drawBoard), { winner: 'draw', line: null });
  });

  it('parses explicit Portuguese board positions while NEVER hijacking normal chat sentences', () => {
    assert.equal(parseCellFromText('meio'), 4);
    assert.equal(parseCellFromText('no centro'), 4);
    assert.equal(parseCellFromText('1'), 0);
    assert.equal(parseCellFromText('casa 9'), 8);
    assert.equal(parseCellFromText('canto superior esquerdo'), 0);
    assert.equal(parseCellFromText('marca no baixo direita'), 8);
    assert.equal(parseCellFromText('em cima no meio'), 1);

    // Normal conversational phrases containing "meio", "cima", "baixo", "esquerda", "direita" MUST return null
    assert.equal(parseCellFromText('tá meio torto'), null);
    assert.equal(parseCellFromText('tô meio cansado hoje'), null);
    assert.equal(parseCellFromText('olha pra cima'), null);
    assert.equal(parseCellFromText('você tá no meio?'), null);
    assert.equal(parseCellFromText(''), null);
  });
});

describe('Moopy (@moopy33) Interactions, Personality & Ollama Upgrades', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.localStorage = createStorageMock();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('tracks bench, music box & easel in world snapshots and validates new MindEngine goals', () => {
    const mind = new MindEngine();
    const baseWorld = makeMockWorld({ blockHeights: [0.23, 0.23, 0.23], ballCount: 1 });
    baseWorld.props.push(
      { id: 'bench', label: 'banco de madeira', x: -0.45, z: -4.45, isHeld: false },
      { id: 'music_box', label: 'caixinha de música', x: 1.35, z: -3.75, isHeld: false },
      { id: 'easel', label: 'cavalete de desenho', x: -4.45, z: 0.85, isHeld: false }
    );
    baseWorld.getMusicBoxState = () => ({ playing: true, progress: 0.4 });
    baseWorld.getEaselState = () => ({ subject: 'flower', title: 'uma flor' });
    baseWorld.isTicTacToeVisible = () => true;

    const char = { getPosition: () => ({ x: -0.45, y: 0.37, z: -4.45 }), isSitting: () => true };
    const snap = computeWorldSnapshot(baseWorld, char, [{ id: 'ball_0', name: 'bola' }], mind);

    assert.equal(snap.totalNotableThings, 9); // 3 blocks + orb + mailbox + bench + music_box + easel + 1 ball
    assert.equal(snap.isSitting, true);
    assert.equal(snap.nearProp, 'sentada no banco de madeira');
    assert.equal(snap.musicBoxPlaying, true);
    assert.equal(snap.easelTitle, 'uma flor');
    assert.equal(snap.tictactoeActive, true);

    assert.equal(isGoalValidForWorld('rest_on_bench', snap), false); // Already sitting!
    assert.equal(isGoalValidForWorld('listen_music_box', snap), false); // Already playing!
    assert.equal(isGoalValidForWorld('draw_on_easel', snap), true);

    const stopThought = mind.generateLocalThought('music_box_stopped', snap, { grudge: 0 });
    assert.equal(stopThought.emotion, 'sad');
    assert.match(stopThought.thought, /parou|corda/);
  });

  it('remembers user facts naturally, handles Moopy personality/interactions & preserves question-vs-command guard', async () => {
    assert.deepEqual(extractUserFacts('eu gosto de café'), ['gosta de café']);
    assert.deepEqual(extractUserFacts('meu jogo favorito é Omori.'), ['tem omori como jogo favorito']);
    assert.deepEqual(extractUserFacts('eu tenho um gato chamado Tofu'), ['tem um gato chamado tofu']);
    assert.deepEqual(extractUserFacts('eu tenho uma gata chamada Luna'), ['tem uma gata chamada luna']);
    assert.deepEqual(extractUserFacts('eu não gosto de café'), []);
    assert.deepEqual(extractUserFacts('eu não tenho um gato'), []);
    assert.deepEqual(extractUserFacts('eu amo você'), []);
    assert.deepEqual(extractUserFacts('gosto de ficar aqui'), []);
    assert.deepEqual(extractUserFacts('você gosta de café?'), []);

    assert.equal(parseDrawingSubject('desenha uma flor'), 'flower');
    assert.equal(parseDrawingSubject('faz um desenho de um gato'), 'cat');
    assert.equal(parseDrawingSubject('desenha a gente'), 'you_and_me');

    const brain = new AIBrain();

    // Teasing sass ("Don't look at me" beat!)
    const rSass = await brain.respond('você é sempre difícil assim?', { blockCount: 3 });
    assert.equal(rSass.action, 'turn_away');

    // Tic-Tac-Toe invitation ("until it stops" beat!)
    const rTtt = await brain.respond('vamos jogar jogo da velha', { blockCount: 3 });
    assert.equal(rTtt.action, 'play_tictactoe');
    assert.match(rTtt.reply, /ganho|x/i);

    // Drawing on easel with subject extraction
    const rDraw = await brain.respond('desenha uma flor no cavalete', { blockCount: 3, easelPresent: true });
    assert.equal(rDraw.action, 'draw_easel');
    assert.equal(rDraw.actionArg, 'flower');

    // Music box & bench actions
    const rMusic = await brain.respond('toca a caixinha de música', { blockCount: 3, musicBoxPresent: true });
    assert.equal(rMusic.action, 'wind_music_box');

    const rBench = await brain.respond('senta no banco', { blockCount: 3, benchPresent: true });
    assert.equal(rBench.action, 'sit_bench');

    // Offline count breakdown accurately includes bench, music box & easel when present (8 things total!)
    const rCount8 = await brain.respond('quantas coisas tem aqui?', {
      blockCount: 3,
      ballCount: 0,
      benchPresent: true,
      musicBoxPresent: true,
      easelPresent: true,
      totalNotableThings: 8,
    });
    assert.match(rCount8.reply, /8 coisas/);
    assert.match(rCount8.reply, /banco/);
    assert.match(rCount8.reply, /caixinha/);
    assert.match(rCount8.reply, /cavalete/);

    // Question-vs-command AND first-person user statement guards MUST NOT hijack normal chat into 3D actions!
    assert.equal(brain.inferActionFromText('como voce se sente', {}, false, 'como você se sente'), null);
    assert.equal(brain.inferActionFromText('voce sente frio?', {}, false, 'você sente frio?'), null);
    assert.equal(brain.inferActionFromText('o que voce desenhou?', {}, false, 'o que você desenhou?'), null);
    assert.equal(brain.inferActionFromText('nao quero jogar', {}, false, 'não quero jogar'), null);
    assert.equal(brain.inferActionFromText('eu gosto de desenhar tambem', {}, false, 'eu gosto de desenhar também'), null);
    assert.equal(brain.inferActionFromText('eu vou descansar agora', {}, false, 'eu vou descansar agora'), null);
    assert.equal(brain.inferActionFromText('eu adoro ouvir musica', {}, false, 'eu adoro ouvir música'), null);

    // High-grudge provocation escalates to throwing a block at the camera!
    brain.memory.grudge = 4;
    const rThrow = await brain.respond('você é muito chata e irritante', { blockCount: 3 });
    assert.equal(rThrow.emotion, 'grudge');
    assert.equal(rThrow.action, 'throw_block_at_camera');
  });

  it('upgrades Ollama with thinking-model protection, sanitization, model discovery & timeout handling', async () => {
    assert.equal(isThinkingOllamaModel('qwen3-vl:8b'), true);
    assert.equal(isThinkingOllamaModel('deepseek-r1:8b'), true);
    assert.equal(isThinkingOllamaModel('gemma3:4b'), false);
    assert.equal(isThinkingOllamaModel('llama3.2:3b'), false);

    assert.equal(stripThinkingBlocks('<think>hmm let me think</think>[curiosa] oi.'), '[curiosa] oi.');
    assert.equal(
      sanitizeFemininePortuguese('claro, posso ajudar. estou cansado, obrigado. tô pronto e sentado.'),
      'estou cansada, obrigada. tô pronta e sentada.'
    );
    // 2nd/3rd person references ("você tava cansado") MUST NOT be corrupted to feminine!
    assert.equal(sanitizeFemininePortuguese('você tava cansado hoje?'), 'você tava cansado hoje?');
    // Unicode ellipsis + trailing stray period normalization ("oh… ." -> "oh...")
    assert.equal(trimConcisePortuguese('oh… . talvez eu seja.', 2, 150), 'oh... talvez eu seja.');

    const brain = new AIBrain();
    const pGemma = brain.buildOllamaPayload('gemma3:4b', [{ role: 'user', content: 'oi' }]);
    assert.equal(pGemma.think, undefined);
    assert.equal(pGemma.options.num_ctx, 4096);
    assert.equal(pGemma.keep_alive, '20m');
    assert.ok(pGemma.options.stop.includes('\n['));

    const pQwen3 = brain.buildOllamaPayload('qwen3-vl:8b', [{ role: 'user', content: 'oi' }]);
    assert.equal(pQwen3.think, false);

    // Messy thinking-model reply + leaked turn + leaked second [tag] line + new drawing action + subject extraction
    const parsed = brain.parseNaturalTaggedReply(
      '<think>pensando em português</think>\n[curiosa] tá, vou tentar desenhar um gato. | desenhar\n[calma] pronto.\nUsuário: legal!',
      'desenha um gato pra mim',
      { easelPresent: true }
    );
    assert.equal(parsed.emotion, 'curious');
    assert.equal(parsed.action, 'draw_easel');
    assert.equal(parsed.actionArg, 'cat');
    assert.equal(parsed.reply, 'tá, vou tentar desenhar um gato.');

    // First-person user statement MUST NOT hijack Ollama reply into draw_easel
    const parsedUserLikesDraw = brain.parseNaturalTaggedReply(
      '[curiosa] sério? que legal.',
      'eu gosto de desenhar também',
      { easelPresent: true }
    );
    assert.equal(parsedUserLikesDraw.action, null);

    // Reluctant compliance starting with "não entendo... vou lá tentar." MUST STILL trigger draw_easel (not be mistaken for refusal!)
    const reluctantDraw = brain.parseNaturalTaggedReply(
      '[pensativa] não entendo porque me pedem pra desenhar coisas. vou lá tentar.',
      'desenha uma flor no cavalete',
      { easelPresent: true }
    );
    assert.equal(reluctantDraw.action, 'draw_easel');
    assert.equal(reluctantDraw.actionArg, 'flower');

    // Genuine refusal ("não quero.") STILL blocks the action cleanly
    const trueRefusal = brain.parseNaturalTaggedReply(
      '[brava] não quero.',
      'desenha uma flor no cavalete',
      { easelPresent: true }
    );
    assert.equal(trueRefusal.action, null);

    // Warmup sends matching num_ctx: 4096 so Ollama does not reload the runner on Turn 1
    let warmupBody = null;
    brain.saveSettings({ provider: 'ollama', ollamaModel: 'gemma3:4b', ollamaUrl: 'http://127.0.0.1:11434' });
    globalThis.fetch = async (_url, opts) => {
      warmupBody = JSON.parse(opts.body);
      return { ok: true, json: async () => ({ done: true }) };
    };
    assert.equal(await brain.warmupOllama(), true);
    assert.equal(warmupBody.options.num_ctx, 4096);
    assert.equal(warmupBody.keep_alive, '20m');

    // Unsolicited throw_block_at_camera is blocked when not mad
    const blockedThrow = brain.parseNaturalTaggedReply(
      '[calma] tá bom. | jogar_bloco_camera',
      'oi tudo bem?',
      { blockCount: 3 }
    );
    assert.equal(blockedThrow.action, null);

    // Stray trailing pipes, mid-sentence pipes, *stage directions*, and dangling action words are stripped cleanly
    const strayPipe = brain.parseNaturalTaggedReply('[calma] parece sim |', 'você é difícil?', {});
    assert.equal(strayPipe.reply, 'parece sim');
    const strayMid = brain.parseNaturalTaggedReply(
      '[flustered] está bem feia | vou desenhar. *vai fazer* desenhar',
      'desenha uma flor',
      {}
    );
    assert.equal(strayMid.reply, 'está bem feia. vou desenhar.');
    assert.equal(strayMid.action, 'draw_easel');

    // Model discovery via /api/tags sorts fast VRAM-friendly chat models first
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ({
        models: [
          { name: 'qwen3-vl:8b', size: 6.2 * 1024 ** 3, details: { parameter_size: '8.2B' } },
          { name: 'moondream:latest', size: 1.7 * 1024 ** 3, details: { parameter_size: '1B' } },
          { name: 'gemma3:4b', size: 3.1 * 1024 ** 3, details: { parameter_size: '3.9B' } },
          { name: 'qwen2.5-coder:7b', size: 4.5 * 1024 ** 3, details: { parameter_size: '7.6B' } },
        ],
      }),
    });
    const list = await brain.listOllamaModels('http://127.0.0.1:11434');
    assert.equal(list[0].name, 'gemma3:4b');
    assert.equal(list[0].recommended, true);
    const moondream = list.find((m) => m.name === 'moondream:latest');
    assert.equal(moondream.recommended, false);

    // AbortError timeout surfaces actionable Portuguese error instead of hanging
    brain.saveSettings({ provider: 'ollama', ollamaModel: 'qwen3-vl:8b', ollamaUrl: 'http://127.0.0.1:11434' });
    globalThis.fetch = async () => {
      const err = new Error('The operation was aborted');
      err.name = 'AbortError';
      throw err;
    };
    await assert.rejects(
      () => brain.callExternalLLM('oi', {}, false, true),
      /Ollama demorou demais.*gemma3:4b/
    );
  });

  it('validates model actions against the live scene before execution', () => {
    const brain = new AIBrain();
    assert.equal(brain.validateAction('stack_blocks', null, { blockCount: 0 }).ok, false);
    assert.equal(brain.validateAction('open_mailbox', null, { hasMailbox: false }).ok, false);
    assert.equal(brain.validateAction('place_ball_on_surface', 'bench', { ballCount: 1, placeableSurfaceCount: 2 }).ok, true);
    assert.equal(brain.validateAction('place_ball_on_surface', 'tree', { ballCount: 1, placeableSurfaceCount: 2 }).ok, false);
    assert.equal(brain.validateAction('invent_action', null, {}).ok, false);
  });
});

describe('Surface Placement, Scene Cleanup Safety, Anticipatory Emotions & Expanded Autonomy', () => {
  beforeEach(() => {
    globalThis.localStorage = createStorageMock();
  });

  it('computes accurate rotated-box & circular support surfaces without clipping or upward snapping', () => {
    const benchSurface = {
      id: 'bench',
      kind: 'bench',
      shape: 'box',
      x: -0.45,
      z: -4.51,
      topY: 0.48,
      halfW: 0.78,
      halfD: 0.25,
      rotY: 0.08,
      placeX: -0.45,
      placeZ: -4.51,
    };
    const blockSurface = {
      id: 'block_1',
      kind: 'block',
      shape: 'box',
      x: 3.64,
      z: 1.33,
      topY: 0.94,
      halfW: 0.23,
      halfD: 0.23,
      rotY: 0.42,
      placeX: 3.64,
      placeZ: 1.33,
    };
    const rockSurface = {
      id: 'rock',
      kind: 'rock',
      shape: 'circle',
      x: 3.1,
      z: -6.2,
      topY: 0.326,
      radius: 0.286,
      placeX: 3.1,
      placeZ: -6.2,
    };
    const surfaces = [benchSurface, blockSurface, rockSurface];

    // Exact round-trip with Three.js right-handed rotation.y
    const worldPt = surfaceLocalToWorld(0.45, 0.06, benchSurface);
    const localBack = worldToSurfaceLocal(worldPt.x, worldPt.z, benchSurface);
    assert.ok(Math.abs(localBack.lx - 0.45) < 1e-6);
    assert.ok(Math.abs(localBack.lz - 0.06) < 1e-6);
    assert.equal(testSurfaceFootprint(worldPt.x, worldPt.z, benchSurface).inside, true);

    // Ball descending cleanly onto rotated 2-high block top lands at topY + r = 1.14
    const hitBlock = findBestSupportSurface({
      x: 3.65,
      y: 1.16,
      z: 1.34,
      radius: 0.2,
      surfaces,
    });
    assert.equal(hitBlock?.id, 'block_1');
    assert.ok(Math.abs(hitBlock.supportY - 1.14) < 1e-6);
    assert.equal(isClearedAboveSurface(1.14, 0.2, 0.94), true);

    // Ball rolling on the floor beside/under tall block does NOT snap upward onto topY!
    const lowRoll = findBestSupportSurface({
      x: 3.65,
      y: 0.2,
      z: 1.34,
      radius: 0.2,
      surfaces,
    });
    assert.equal(lowRoll, null);

    // Ball placed on the wooden bench seat rests cleanly at 0.48 + 0.20 = 0.68 with zero artificial centering drift
    const hitBench = findBestSupportSurface({
      x: worldPt.x,
      y: 0.70,
      z: worldPt.z,
      radius: 0.2,
      surfaces,
    });
    assert.equal(hitBench?.id, 'bench');
    assert.ok(Math.abs(hitBench.supportY - 0.68) < 1e-6);
    const benchPull = computeSurfaceSettlingPull(worldPt.x, worldPt.z, benchSurface, 0.1);
    assert.deepEqual(benchPull, { ax: 0, az: 0 });

    // Slow ball slightly off-center on a small cube top gets gentle settling stabilization
    const blkPull = computeSurfaceSettlingPull(3.70, 1.33, blockSurface, 0.08);
    assert.ok(blkPull.ax < 0);

    // Ball perched on broad perimeter rock
    const hitRock = findBestSupportSurface({
      x: 3.12,
      y: 0.54,
      z: -6.18,
      radius: 0.2,
      surfaces,
    });
    assert.equal(hitRock?.id, 'rock');
  });

  it('anticipates Tic-Tac-Toe outcomes BEFORE match end (fork/doomed, single threat, AI win, advantage)', () => {
    // Unblockable player fork on AI's turn: X at 0, 2, 6; O at 1 -> X threatens BOTH 4 (diag 2-4-6) and 3 (col 0-3-6)!
    const forkBoard = ['X', 'O', 'X', null, null, null, 'X', null, null];
    const doomed = evaluateBoardSituation(forkBoard, 'ai');
    assert.equal(doomed.state, 'ai_doomed');
    assert.ok(doomed.playerWinMoves.length >= 2);

    // Open winning square on player's turn -> AI knows loss is imminent right before player clicks!
    const openLossBoard = ['X', 'X', null, 'O', null, null, null, 'O', null];
    const aboutToLose = evaluateBoardSituation(openLossBoard, 'player');
    assert.equal(aboutToLose.state, 'ai_doomed');
    assert.deepEqual(aboutToLose.playerWinMoves, [2]);

    // Single player threat on AI's turn -> urgent block anticipation!
    const threatBoard = ['X', 'X', null, null, 'O', null, null, null, null];
    const threatened = evaluateBoardSituation(threatBoard, 'ai');
    assert.equal(threatened.state, 'player_threat');
    assert.deepEqual(threatened.playerWinMoves, [2]);

    // AI immediate winning move on AI's turn!
    const aiWinBoard = ['O', 'O', null, 'X', 'X', null, null, null, null];
    const aiCanWin = evaluateBoardSituation(aiWinBoard, 'ai');
    assert.equal(aiCanWin.state, 'ai_immediate_win');
    assert.deepEqual(aiCanWin.aiWinMoves, [2]);

    // AI advantage on player's turn (O threatens 2 ways: col 0-3-6 and diag 2-4-6; X at 1 & 5 has zero immediate wins)
    const aiForkBoard = ['O', 'X', 'O', null, null, 'X', 'O', null, null];
    const adv = evaluateBoardSituation(aiForkBoard, 'player');
    assert.equal(adv.state, 'ai_advantage');
    assert.ok(adv.aiWinMoves.length >= 2);

    // Early balanced board
    const balanced = evaluateBoardSituation(['X', null, null, null, 'O', null, null, null, null], 'player');
    assert.equal(balanced.state, 'balanced');
  });

  it('supports new moods, boredom drift, ball-on-surface commands, and safe empty-platform autonomy', async () => {
    assert.ok(MOOD_DECAY_SECONDS.focused > 0);
    assert.ok(MOOD_DECAY_SECONDS.worried > 0);
    assert.ok(MOOD_DECAY_SECONDS.bored > 0);

    // Prolonged quiet without stimulation drifts neutral -> bored, and chat resets boredom
    const mind = new MindEngine({ mood: 'neutral', boredom: 0.72 });
    const tick = mind.update(10, { grudgeLevel: 0, isBusy: false, isMoving: false, hasStimulus: false });
    assert.equal(tick.moodChanged, true);
    assert.equal(mind.mood, 'bored');
    mind.markUserChat();
    assert.ok(mind.boredom < 0.45);

    // Empty platform (all objects & props removed) never breaks snapshot or pickNextProject!
    const emptyWorld = {
      props: [],
      hasProp: () => false,
      getBlocks: () => [],
      getBalls: () => [],
      getPlaceableSurfaces: () => [],
      getMusicBoxState: () => ({ playing: false }),
      getEaselState: () => ({ subject: null, title: null }),
      isTicTacToeVisible: () => false,
    };
    const emptySnap = computeWorldSnapshot(emptyWorld, { getPosition: () => ({ x: 0, y: 0, z: 0 }) }, [], mind);
    assert.equal(emptySnap.totalNotableThings, 0);
    assert.equal(emptySnap.hasOrb, false);
    assert.equal(emptySnap.hasMailbox, false);
    assert.equal(isGoalValidForWorld('investigate_orb', emptySnap), false);
    assert.equal(isGoalValidForWorld('check_mailbox', emptySnap), false);
    assert.equal(isGoalValidForWorld('count_things', emptySnap), false);
    assert.equal(isGoalValidForWorld('place_ball_on_surface', emptySnap), false);
    for (let i = 0; i < 20; i++) {
      const picked = mind.pickNextProject(emptySnap, { grudge: 0, affection: 1 });
      assert.ok(['watch_edge', 'check_on_player', 'rest_quietly', 'run_around'].includes(picked));
    }

    // Portuguese ball-on-surface command parsing + target surface detection + new emotion tags
    const brain = new AIBrain();
    assert.equal(parseTargetSurfaceKind('coloca a bola em cima do bloco'), 'block');
    assert.equal(parseTargetSurfaceKind('equilibra a bola no banco de madeira'), 'bench');
    assert.equal(parseTargetSurfaceKind('bota a bola na pedra'), 'rock');
    assert.equal(parseTargetSurfaceKind('coloca a bola encima da caixa'), 'block');
    assert.equal(parseTargetSurfaceKind('coloca a bola encima da caixa de correio'), 'mailbox');

    const resBoxOffline = await brain.respond('colocar a bola encima da caixa', {
      ballCount: 1,
      placeableSurfaceCount: 4,
      customObjects: [{ id: 'ball_1', name: 'bola' }],
    });
    assert.equal(resBoxOffline.action, 'place_ball_on_surface');
    assert.equal(resBoxOffline.actionArg, 'block');

    const resMailboxOffline = await brain.respond('colocar a bola encima da caixa de correio', {
      ballCount: 1,
      placeableSurfaceCount: 4,
      customObjects: [{ id: 'ball_1', name: 'bola' }],
    });
    assert.equal(resMailboxOffline.action, 'place_ball_on_surface');
    assert.equal(resMailboxOffline.actionArg, 'mailbox');

    // Guard: even if Ollama misreads "caixa" as open_mailbox, disambiguation overrides to place_ball_on_surface (block)
    const disambig = brain.parseNaturalTaggedReply(
      '[curiosa] vou ver o correio. | abrir_caixa',
      'coloca a bola encima da caixa',
      { ballCount: 1, placeableSurfaceCount: 4 }
    );
    assert.equal(disambig.action, 'place_ball_on_surface');
    assert.equal(disambig.actionArg, 'block');
    assert.doesNotMatch(disambig.reply, /correio/i);

    // Normal mailbox request still works cleanly
    const normalMailbox = await brain.respond('abre a caixa de correio', { hasMailbox: true });
    assert.equal(normalMailbox.action, 'open_mailbox');

    const resOffline = await brain.respond('coloca a bola em cima do bloco', {
      ballCount: 1,
      placeableSurfaceCount: 3,
      customObjects: [{ id: 'ball_1', name: 'bola' }],
    });
    assert.equal(resOffline.action, 'place_ball_on_surface');
    assert.equal(resOffline.actionArg, 'block');
    assert.equal(resOffline.emotion, 'focused');

    const parsedWorried = brain.parseNaturalTaggedReply(
      '[preocupada] espera... quase perdi.',
      'vou ganhar',
      {}
    );
    assert.equal(parsedWorried.emotion, 'worried');
    const parsedBored = brain.parseNaturalTaggedReply(
      '[entediada] que silêncio por aqui.',
      'tá fazendo o que?',
      {}
    );
    assert.equal(parsedBored.emotion, 'bored');
    const parsedFocused = brain.parseNaturalTaggedReply(
      '[concentrada] vou tentar equilibrar no banco. | colocar_bola_cima',
      'bota a bola no banco',
      { ballCount: 1, placeableSurfaceCount: 2 }
    );
    assert.equal(parsedFocused.emotion, 'focused');
    assert.equal(parsedFocused.action, 'place_ball_on_surface');
    assert.equal(parsedFocused.actionArg, 'bench');

    const parsedMultiAction = brain.parseNaturalTaggedReply(
      '[pensando] balancei a bola nela. depois equilibrei a caixa de correio nela. | colocar_bola_cima',
      'equilibra a bola na caixa de correio',
      { ballCount: 1, placeableSurfaceCount: 2 }
    );
    assert.equal(parsedMultiAction.action, 'place_ball_on_surface');
    assert.match(parsedMultiAction.reply, /vou tentar equilibrar a bola na caixa de correio/);
  });

  it('exposes grounded ball perception with relative location and movement', () => {
    const snapshot = computeWorldSnapshot(
      {
        props: [],
        platformRadius: 8,
        getBlocks: () => [],
        getBalls: () => [{ id: 'ball_1', label: 'bola azul', x: 2.4, y: 0.2, z: 0.2, vx: 0.5, vz: 0, r: 0.2 }],
        getPlaceableSurfaces: () => [],
      },
      { getPosition: () => ({ x: 0, y: 0, z: 0 }) },
      [],
      null
    );
    assert.equal(snapshot.balls.length, 1);
    assert.match(snapshot.balls[0].location, /passos/);
    assert.equal(snapshot.balls[0].moving, true);
  });

  it('keeps an explicit user action over a conflicting Ollama action tag', () => {
    const brain = new AIBrain();
    const parsed = brain.parseNaturalTaggedReply(
      '[curiosa] tá, vou desenhar. | desenhar',
      'tenta empilhar as caixas',
      { blockCount: 3 }
    );
    assert.equal(parsed.action, 'stack_blocks');
  });
});
