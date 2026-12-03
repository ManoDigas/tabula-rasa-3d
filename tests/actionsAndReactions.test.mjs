import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ALLOWED_ACTIONS,
  parsePointTarget,
  inferActionModifier,
  validateAction,
  parseActionToken,
  parseAutonomousGoal,
  inferActionFromText,
} from '../src/ai/actionParser.js';
import {
  OLLAMA_CHAT_SCHEMA,
  OLLAMA_AUTO_SCHEMA,
  OLLAMA_ACTION_TOOLS,
} from '../src/providers/ollamaSchemas.js';
import { AIBrain } from '../src/aiBrain.js';
import { MindEngine, MOOD_DECAY_SECONDS, computeWorldSnapshot } from '../src/mindEngine.js';
import { extractColorHint, resolveBallTarget, resolveSceneTarget } from '../src/scene/targetResolver.js';
import {
  parseActionPlanFromText,
  sanitizeActionPlan,
  createActionQueue,
  MAX_PLAN_STEPS,
} from '../src/actions/actionQueue.js';
import {
  normalizeAutonomousResult,
  applyUnifiedChatGuards,
  CANONICAL_ACTIONS,
  AUTONOMOUS_GOALS,
  MOVE_TO_ENUM,
} from '../src/providers/providerContract.js';

function createOfflineBrain() {
  const brain = new AIBrain();
  brain.settings.provider = 'offline';
  return brain;
}

describe('point_at, run_around, and admire_object actions', () => {
  it('includes point_at, run_around, and admire_object in ALLOWED_ACTIONS and Ollama schemas', () => {
    for (const action of ['point_at', 'run_around', 'admire_object']) {
      assert.ok(ALLOWED_ACTIONS.has(action), `ALLOWED_ACTIONS missing ${action}`);
      assert.ok(
        OLLAMA_CHAT_SCHEMA.properties.action.enum.includes(action),
        `OLLAMA_CHAT_SCHEMA missing ${action}`
      );
      assert.ok(
        OLLAMA_ACTION_TOOLS[0].function.parameters.properties.action.enum.includes(action),
        `OLLAMA_ACTION_TOOLS missing ${action}`
      );
    }

    for (const goal of ['run_around', 'admire_object']) {
      assert.ok(
        OLLAMA_AUTO_SCHEMA.properties.goal.enum.includes(goal),
        `OLLAMA_AUTO_SCHEMA missing ${goal}`
      );
    }
  });

  it('parses point_at targets, tokens, and question prompts cleanly', () => {
    assert.equal(parsePointTarget('onde tá a caixa de correio?'), 'mailbox');
    assert.equal(parsePointTarget('cadê a caixinha de música?'), 'music_box');
    assert.equal(parsePointTarget('aponta pro cavalete'), 'easel');
    assert.equal(parsePointTarget('onde fica o banco?'), 'bench');
    assert.equal(parsePointTarget('cadê a esfera?'), 'orb');
    assert.equal(parsePointTarget('onde tá a bola?'), 'ball');
    assert.equal(parsePointTarget('onde ficam as pedras?'), 'rock');
    assert.equal(parsePointTarget('cadê os blocos?'), 'blocks');
    assert.equal(parsePointTarget('onde fica o sol?'), null);

    assert.equal(parseActionToken('apontar'), 'point_at');
    assert.equal(parseActionToken('point_at'), 'point_at');
    assert.equal(parseActionToken('mostrar_onde'), 'point_at');

    // Question prompts asking object location must still trigger point_at
    assert.equal(inferActionFromText('onde ta a bola', {}, false, 'onde tá a bola?'), 'point_at');
    assert.equal(inferActionFromText('cade a caixa de correio', {}, false, 'cadê a caixa de correio?'), 'point_at');
    assert.equal(inferActionFromText('aponta pro cavalete', {}, false, 'aponta pro cavalete'), 'point_at');
    assert.equal(inferActionModifier('point_at', 'onde tá a bola?'), 'ball');
    assert.deepEqual(validateAction('point_at', 'ball', {}), {
      ok: true,
      action: 'point_at',
      actionArg: 'ball',
    });
  });

  it('parses and validates run_around and admire_object actions and goals', () => {
    assert.equal(parseActionToken('correr'), 'run_around');
    assert.equal(parseActionToken('corridinha'), 'run_around');
    assert.equal(parseActionToken('run_around'), 'run_around');
    assert.equal(parseAutonomousGoal('run_around'), 'run_around');
    assert.equal(parseAutonomousGoal('corridinha'), 'run_around');
    assert.equal(inferActionFromText('da uma corridinha', {}, false, 'dá uma corridinha'), 'run_around');
    assert.equal(validateAction('run_around', null, {}).ok, true);

    assert.equal(parseActionToken('admirar'), 'admire_object');
    assert.equal(parseActionToken('admire_object'), 'admire_object');
    assert.equal(parseActionToken('inspecionar'), 'admire_object');
    assert.equal(parseAutonomousGoal('admire_object'), 'admire_object');
    assert.equal(parseAutonomousGoal('admirar'), 'admire_object');
    assert.equal(inferActionFromText('anda em volta olhando', {}, false, 'anda em volta olhando'), 'admire_object');
    assert.equal(inferActionFromText('admira os blocos', {}, false, 'admira os blocos'), 'admire_object');
    assert.equal(validateAction('admire_object', null, {}).ok, true);
  });

  it('executes point_at, run_around, and admire_object through offline brain replies', async () => {
    const brain = createOfflineBrain();
    const sceneContext = { blockCount: 5, ballCount: 1, placeableSurfaceCount: 4 };

    const pointRes = await brain.respond('onde tá a bola?', sceneContext);
    assert.equal(pointRes.action, 'point_at');
    assert.equal(pointRes.actionArg, 'ball');

    const runRes = await brain.respond('dá uma corridinha', sceneContext);
    assert.equal(runRes.action, 'run_around');

    const admireRes = await brain.respond('anda em volta olhando', sceneContext);
    assert.equal(admireRes.action, 'admire_object');
  });
});

describe('Threat, object removal, sadness, and new-ball reactions', () => {
  it('reacts worried (not hostile or sassy) when player threatens to remove her things offline', async () => {
    const brain = createOfflineBrain();
    const res = await brain.respond('vou tirar a bola', { blockCount: 5, ballCount: 1 });
    assert.equal(res.emotion, 'worried');
    assert.equal(res.action, null);
    assert.match(res.reply, /não tira|não faz isso|minhas coisas/i);
  });

  it('coerces neutral/grudge LLM emotion to worried+sweat on removal threats', () => {
    const brain = new AIBrain();
    const neutralThreat = brain.parseNaturalTaggedReply('[neutro] tanto faz.', 'vou tirar sua bola', {
      blockCount: 5,
      ballCount: 1,
    });
    assert.equal(neutralThreat.emotion, 'worried');
    assert.equal(neutralThreat.marker, 'sweat');

    const sassyThreat = brain.parseNaturalTaggedReply('[brava] não ligo.', 'vou apagar tudo', {
      blockCount: 5,
      ballCount: 1,
    });
    assert.equal(sassyThreat.emotion, 'worried');
    assert.equal(sassyThreat.marker, 'sweat');
  });

  it('reacts with curiosity (not removal anxiety) when a new ball is spawned', () => {
    const mind = new MindEngine();
    const beforeCuriosity = mind.curiosity;
    mind.observeEvent('player_spawned_ball', 'o jogador colocou uma bola nova na cena.');
    assert.ok(mind.curiosity >= beforeCuriosity);

    const reflection = mind.generateLocalThought(
      mind.pendingTrigger,
      { totalNotableThings: 11, ballCount: 1, blockCount: 5 },
      { grudge: 0 }
    );
    assert.equal(reflection.emotion, 'curious');
    assert.equal(reflection.goal, 'play_with_ball');
    assert.doesNotMatch(`${reflection.thought || ''} ${reflection.speech || ''}`, /não tira|tirou/i);
  });

  it('reacts with sadness or confusion when objects are removed or scene is cleared', () => {
    const mind = new MindEngine();
    mind.observeEvent('player_removed_ball', 'o jogador tirou a bola da cena.');
    const removedBallReflection = mind.generateLocalThought(
      mind.pendingTrigger,
      { totalNotableThings: 10, ballCount: 0, blockCount: 5 },
      { grudge: 0 }
    );
    assert.ok(['sad', 'confused'].includes(removedBallReflection.emotion));
    assert.equal(removedBallReflection.goal, 'count_things');

    const valenceBeforeClear = mind.valence;
    mind.observeEvent('scene_cleared', 'o jogador limpou todos os objetos da cena.');
    assert.ok(mind.valence < valenceBeforeClear);
    const clearedReflection = mind.generateLocalThought(
      mind.pendingTrigger,
      { totalNotableThings: 0, ballCount: 0, blockCount: 0 },
      { grudge: 0 }
    );
    assert.ok(['sad', 'confused'].includes(clearedReflection.emotion));

    const valenceBeforeMid = mind.valence;
    mind.observeEvent('object_removed_mid_action', 'o objeto sumiu no meio da ação.');
    assert.ok(mind.valence < valenceBeforeMid);
    const midReflection = mind.generateLocalThought(
      mind.pendingTrigger,
      { totalNotableThings: 9, ballCount: 0, blockCount: 4 },
      { grudge: 0 }
    );
    assert.ok(['surprised', 'confused'].includes(midReflection.emotion));
  });

  it('keeps flustered mood decay brief and natural (7 seconds)', () => {
    assert.equal(MOOD_DECAY_SECONDS.flustered, 7);
    const mind = new MindEngine();
    mind.setEmotion('flustered', 0.9);
    assert.equal(mind.mood, 'flustered');
    mind.update(8, { grudgeLevel: 0, isBusy: false, isMoving: false });
    assert.equal(mind.mood, 'neutral');
  });
});

describe('Closed-loop action outcome tracking and specific target/color resolution', () => {
  it('records action outcomes on MindEngine, updates valence, and exposes them in world snapshot & perception', async () => {
    const mind = new MindEngine();
    const initialValence = mind.valence;
    mind.recordActionOutcome('place_ball_on_surface', 'failed', 'bola azul escorregou de cima do banco', {
      target: 'banco',
    });
    assert.ok(mind.valence < initialValence);

    const snapshot = computeWorldSnapshot(
      { getBlocks: () => [], getBalls: () => [], props: [] },
      { getPosition: () => ({ x: 0, y: 0, z: 0 }) },
      [],
      mind
    );
    assert.equal(snapshot.lastActionOutcome.action, 'place_ball_on_surface');
    assert.equal(snapshot.lastActionOutcome.status, 'failed');
    assert.equal(snapshot.actionState.lastOutcome.target, 'banco');

    const brain = createOfflineBrain();
    const perception = brain.buildLivePerceptionBlock(snapshot);
    assert.match(perception, /ÚLTIMO RESULTADO REAL DE AÇÃO: ação=place_ball_on_surface; alvo=banco; status=falhou/);

    const followUp = await brain.respond('deu certo?', snapshot);
    assert.equal(followUp.emotion, 'confused');
    assert.match(followUp.reply, /escorregou/i);
  });

  it('resolves balls by id, Portuguese color hint, and proximity fallback', () => {
    assert.equal(extractColorHint('chuta a bola azul'), 'azul');
    assert.equal(extractColorHint('pega a bolinha vermelha'), 'vermelha');
    assert.equal(extractColorHint('bola dourada'), 'amarela');
    assert.equal(extractColorHint('sem cor'), null);

    const balls = [
      { id: 'ball_1', label: 'bola vermelha', x: 1, y: 0.3, z: 0, held: false },
      { id: 'ball_2', label: 'bola azul', x: 4, y: 0.3, z: 0, held: false },
    ];
    assert.equal(resolveBallTarget(balls, 'ball_2', { x: 0, z: 0 }).id, 'ball_2');
    assert.equal(resolveBallTarget(balls, 'ball:azul', { x: 0, z: 0 }).id, 'ball_2');
    assert.equal(resolveBallTarget(balls, 'bola vermelha', { x: 5, z: 0 }).id, 'ball_1');
    // Without hint, picks nearest ball
    assert.equal(resolveBallTarget(balls, null, { x: 0, z: 0 }).id, 'ball_1');
  });

  it('resolves named props, blocks, and colored balls via resolveSceneTarget and actionParser modifiers', () => {
    const scene = {
      props: [
        { id: 'easel', label: 'cavalete', x: 2, z: -2, touchHeight: 0.9, radius: 0.6 },
        { id: 'rock_1', label: 'pedra', x: -3, z: 1, isRock: true, radius: 0.5 },
      ],
      blocks: [
        { id: 'b0', x: 0, y: 0.12, z: 1, halfS: 0.12, held: false },
        { id: 'b1', x: 0, y: 0.36, z: 1, halfS: 0.12, held: false },
      ],
      balls: [
        { id: 'ball_red', label: 'bola vermelha', x: 3, y: 0.3, z: 0, r: 0.3, held: false },
        { id: 'ball_blue', label: 'bola azul', x: -2, y: 0.3, z: 2, r: 0.3, held: false },
      ],
    };

    const blueBall = resolveSceneTarget(scene, 'ball:azul', { x: 0, z: 0 });
    assert.equal(blueBall.id, 'ball_blue');
    assert.equal(blueBall.kind, 'ball');

    const easel = resolveSceneTarget(scene, 'cavalete', { x: 0, z: 0 });
    assert.equal(easel.id, 'easel');

    const tower = resolveSceneTarget(scene, 'blocks', { x: 0, z: 0 });
    assert.equal(tower.id, 'b1');
    assert.equal(tower.label, 'a torre');

    assert.equal(parsePointTarget('onde tá a bola azul?'), 'ball:azul');
    assert.equal(inferActionModifier('kick_ball', 'chuta a bola azul'), 'ball:azul');
    assert.equal(inferActionModifier('admire_object', 'admira o cavalete'), 'easel');
    assert.equal(
      validateAction('place_ball_on_surface', 'bench|azul', { ballCount: 1, placeableSurfaceCount: 2 }).ok,
      true
    );
  });
});

describe('Multi-step action plans and cancellable actionQueue', () => {
  it('parses compound Portuguese commands into up to 3 ordered steps while preserving stack+count single action', () => {
    const plan1 = parseActionPlanFromText('pula e acena');
    assert.deepEqual(plan1, [
      { action: 'hop', actionArg: null },
      { action: 'wave', actionArg: null },
    ]);

    const plan2 = parseActionPlanFromText('coloca a bola no banco e depois senta no banco');
    assert.deepEqual(plan2, [
      { action: 'place_ball_on_surface', actionArg: 'bench' },
      { action: 'sit_bench', actionArg: null },
    ]);

    const plan3 = parseActionPlanFromText('pula, gira, acena e dá uma corridinha');
    assert.equal(plan3.length, MAX_PLAN_STEPS);

    // Combined "empilha e conta" without "depois" stays a single composable stack_blocks action
    assert.deepEqual(parseActionPlanFromText('empilha as caixas e conta em voz alta'), []);
  });

  it('sanitizes LLM-emitted plans against live scene context and caps at 3 steps', () => {
    const ctx = { blockCount: 5, ballCount: 0, benchPresent: true };
    const sanitized = sanitizeActionPlan(
      [
        { action: 'pular', actionArg: null },
        { action: 'kick_ball', actionArg: null }, // invalid: ballCount === 0
        { action: 'sentar_banco', actionArg: null },
        { action: 'acenar', actionArg: null },
        { action: 'girar', actionArg: null },
      ],
      ctx
    );
    assert.deepEqual(sanitized, [
      { action: 'hop', actionArg: null },
      { action: 'sit_bench', actionArg: null },
      { action: 'wave', actionArg: null },
    ]);
    assert.ok(OLLAMA_CHAT_SCHEMA.properties.plan);
    assert.equal(OLLAMA_CHAT_SCHEMA.properties.plan.maxItems, 3);
  });

  it('executes queued steps sequentially and aborts immediately when sequence is cancelled', () => {
    let seq = 1;
    const timers = [];
    const executed = [];
    let stepDone = false;
    let completed = false;

    const queue = createActionQueue({
      getSeq: () => seq,
      schedule: (fn, ms, expectedSeq) => {
        timers.push({ fn, ms, expectedSeq });
      },
      isStepDone: () => stepDone,
      runStep: (step) => {
        executed.push(step.action);
        stepDone = false;
      },
      pollMs: 100,
      settleDelayMs: 100,
      onPlanComplete: () => {
        completed = true;
      },
    });

    queue.enqueue(
      [
        { action: 'hop', actionArg: null },
        { action: 'wave', actionArg: null },
        { action: 'spin', actionArg: null },
      ],
      seq
    );
    assert.deepEqual(executed, ['hop']);
    assert.equal(queue.remainingCount(), 2);

    // While step 1 isn't done, polling does not dispatch step 2
    timers.shift().fn();
    assert.deepEqual(executed, ['hop']);

    // Mark step 1 done -> schedules settle -> dispatches step 2
    stepDone = true;
    timers.shift().fn();
    timers.shift().fn();
    assert.deepEqual(executed, ['hop', 'wave']);
    assert.equal(queue.remainingCount(), 1);

    // Cancelling sequence before step 3 aborts cleanly
    seq += 1;
    stepDone = true;
    while (timers.length > 0) timers.shift().fn();
    assert.deepEqual(executed, ['hop', 'wave']);
    assert.equal(completed, false);
    assert.equal(queue.isRunning(), false);
  });

  it('returns a multi-step plan from offline brain for compound commands', async () => {
    const brain = createOfflineBrain();
    const res = await brain.respond('pula e depois acena', { blockCount: 5, ballCount: 1 });
    assert.equal(res.action, 'hop');
    assert.deepEqual(res.plan, [
      { action: 'hop', actionArg: null },
      { action: 'wave', actionArg: null },
    ]);
  });
});

describe('Unified provider contract across Ollama, Gemini, and OpenAI', () => {
  it('keeps Gemini/OpenAI chat & autonomous prompts in lockstep with canonical schema enums', () => {
    const brain = new AIBrain();
    const chatPrompt = brain.buildSystemPrompt({ blockCount: 5, ballCount: 1 });
    const autoPrompt = brain.buildAutonomousSystemPrompt({
      blockCount: 5,
      ballCount: 1,
      visibleObjects: [{ id: 'ball_1', name: 'bola azul', location: 'perto' }],
    });

    for (const action of CANONICAL_ACTIONS) {
      assert.ok(chatPrompt.includes(`"${action}"`), `chatPrompt missing canonical action: ${action}`);
    }
    for (const target of MOVE_TO_ENUM.filter(Boolean)) {
      assert.ok(chatPrompt.includes(`"${target}"`), `chatPrompt missing moveTo target: ${target}`);
    }
    assert.ok(chatPrompt.includes('"plan"'));

    for (const goal of AUTONOMOUS_GOALS.filter(Boolean)) {
      assert.ok(autoPrompt.includes(`"${goal}"`), `autoPrompt missing autonomous goal: ${goal}`);
    }
    assert.ok(autoPrompt.includes('"target"'));
    assert.ok(autoPrompt.includes('ball_1=bola azul'));
  });

  it('normalizes autonomous results identically across Ollama, Gemini, and OpenAI', () => {
    const brain = new AIBrain();
    const rawPayload = {
      thought: 'A bola azul tá bem perto ✨',
      speech: 'null',
      emotion: 'focused',
      marker: 'cloud',
      goal: 'admire_object',
      target: 'ball_1',
    };

    const ollamaOut = normalizeAutonomousResult(rawPayload, 'ollama', {
      parseAutonomousGoal: (g) => brain.parseAutonomousGoal(g),
    });
    const geminiOut = normalizeAutonomousResult(rawPayload, 'gemini', {
      parseAutonomousGoal: (g) => brain.parseAutonomousGoal(g),
    });
    const openaiOut = normalizeAutonomousResult(rawPayload, 'openai', {
      parseAutonomousGoal: (g) => brain.parseAutonomousGoal(g),
    });

    for (const [res, src] of [
      [ollamaOut, 'ollama'],
      [geminiOut, 'gemini'],
      [openaiOut, 'openai'],
    ]) {
      assert.equal(res.source, src);
      assert.equal(res.thought, 'a bola azul tá bem perto');
      assert.equal(res.speech, null);
      assert.equal(res.emotion, 'focused');
      assert.equal(res.marker, null); // 'cloud' stripped uniformly
      assert.equal(res.goal, 'admire_object');
      assert.equal(res.target, 'ball_1');
    }
  });

  it('applies identical chat safety guards across all providers', () => {
    const guardedThreat = applyUnifiedChatGuards(
      { reply: 'tanto faz.', emotion: 'grudge', marker: 'cloud', moveTo: 'ball', action: 'turn_away', actionArg: null },
      'vou tirar sua bola',
      { inferredAction: null, memoryGrudge: 0 }
    );
    assert.equal(guardedThreat.emotion, 'worried');
    assert.equal(guardedThreat.marker, 'sweat');
    assert.equal(guardedThreat.moveTo, 'ball');
    assert.equal(guardedThreat.action, null); // unsolicited turn_away blocked

    const guardedUnknownMove = applyUnifiedChatGuards(
      { reply: 'tá.', emotion: 'invalid_mood', marker: '!', moveTo: 'moon', action: 'knock_blocks', actionArg: null },
      'oi',
      { inferredAction: null, memoryGrudge: 0 }
    );
    assert.equal(guardedUnknownMove.emotion, 'neutral');
    assert.equal(guardedUnknownMove.moveTo, null);
    assert.equal(guardedUnknownMove.action, null); // unsolicited knock_blocks blocked
  });
});
