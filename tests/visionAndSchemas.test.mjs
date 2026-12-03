import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { captureVisionImage } from '../src/scene/vision.js';
import { createSequenceScheduler } from '../src/scene/sequenceScheduler.js';
import { closedWorldRules } from '../src/prompts/promptBlocks.js';
import { parseCountTarget, parseStackSpec } from '../src/ai/actionParser.js';
import {
  OLLAMA_CHAT_SCHEMA,
  OLLAMA_AUTO_SCHEMA,
  OLLAMA_ACTION_TOOLS,
} from '../src/providers/ollamaSchemas.js';

describe('Vision capture, prompt grounding, and Ollama schemas', () => {
  it('calls renderNow before capturing and falls back cleanly without DOM', () => {
    const order = [];
    const mockCanvas = {
      width: 1920,
      height: 1080,
      toDataURL(mime, quality) {
        order.push(`toDataURL:${mime}:${quality}`);
        return 'data:image/jpeg;base64,MOCK';
      },
    };

    const result = captureVisionImage(mockCanvas, {
      quality: 0.65,
      maxWidth: 512,
      renderNow: () => order.push('renderNow'),
    });

    assert.equal(result, 'data:image/jpeg;base64,MOCK');
    assert.deepEqual(order, ['renderNow', 'toDataURL:image/jpeg:0.65']);
  });

  it('downscales large canvases to maxWidth when 2D offscreen canvas is available', () => {
    const prevDocument = globalThis.document;
    const drawn = [];
    const offscreen = {
      width: 0,
      height: 0,
      getContext(kind) {
        assert.equal(kind, '2d');
        return {
          drawImage(src, dx, dy, dw, dh) {
            drawn.push({ srcW: src.width, srcH: src.height, dx, dy, dw, dh });
          },
        };
      },
      toDataURL(mime, quality) {
        return `data:${mime};w=${this.width};h=${this.height};q=${quality}`;
      },
    };

    globalThis.document = {
      createElement(tag) {
        assert.equal(tag, 'canvas');
        return offscreen;
      },
    };

    try {
      let rendered = false;
      const srcCanvas = { width: 1920, height: 1080 };
      const out = captureVisionImage(srcCanvas, {
        quality: 0.65,
        maxWidth: 512,
        renderNow: () => {
          rendered = true;
        },
      });
      assert.equal(rendered, true);
      assert.equal(out, 'data:image/jpeg;w=512;h=288;q=0.65');
      assert.equal(drawn.length, 1);
      assert.deepEqual(drawn[0], { srcW: 1920, srcH: 1080, dx: 0, dy: 0, dw: 512, dh: 288 });
    } finally {
      globalThis.document = prevDocument;
    }
  });

  it('keeps closedWorldRules grounded to 3 blocks and dynamic scene state', () => {
    const chatRules = closedWorldRules({ autonomous: false });
    const autoRules = closedWorldRules({ autonomous: true });

    for (const text of [chatRules, autoRules]) {
      assert.match(text, /5 blocos\/caixas\/cubos cinzas/);
      assert.match(text, /quantidades exatas/i);
      assert.match(text, /alvo "block"/);
      assert.match(text, /alvo "mailbox"/);
    }
  });

  it('aligns Ollama schemas with supported markers, moveTo targets, and canonical actions', () => {
    // 'cloud' marker is disabled
    assert.ok(!OLLAMA_CHAT_SCHEMA.properties.marker.enum.includes('cloud'));
    assert.ok(!OLLAMA_AUTO_SCHEMA.properties.marker.enum.includes('cloud'));

    // moveTo matches applyMoveAction in main.js (including 'ball' and 'edge')
    const moveEnum = OLLAMA_CHAT_SCHEMA.properties.moveTo.enum;
    for (const target of ['player', 'away', 'sulk', 'blocks', 'ball', 'edge', 'orb', 'mailbox', 'rock', 'bench', 'easel', 'music_box', null]) {
      assert.ok(moveEnum.includes(target), `missing moveTo target: ${target}`);
    }

    // action & goal are constrained to canonical enums
    const chatActionEnum = OLLAMA_CHAT_SCHEMA.properties.action.enum;
    assert.ok(Array.isArray(chatActionEnum));
    assert.ok(chatActionEnum.includes('place_ball_on_surface'));
    assert.ok(chatActionEnum.includes('stop_tictactoe'));
    assert.ok(chatActionEnum.includes(null));

    const autoGoalEnum = OLLAMA_AUTO_SCHEMA.properties.goal.enum;
    assert.ok(Array.isArray(autoGoalEnum));
    assert.ok(autoGoalEnum.includes('place_ball_on_surface'));
    assert.ok(autoGoalEnum.includes('rearrange_object'));
    assert.ok(autoGoalEnum.includes(null));

    const toolActionEnum = OLLAMA_ACTION_TOOLS[0].function.parameters.properties.action.enum;
    assert.ok(Array.isArray(toolActionEnum));
    assert.ok(!toolActionEnum.includes(null));
    assert.ok(toolActionEnum.includes('place_ball_on_surface'));
  });

  it('parses flexible counting targets and dynamic stacking specs', () => {
    assert.equal(parseCountTarget('conta as pedras'), 'rocks');
    assert.equal(parseCountTarget('conta as bolas'), 'balls');
    assert.equal(parseCountTarget('pega as caixas e vai contando'), 'blocks');
    assert.equal(parseCountTarget('conta tudo na plataforma'), 'all');

    assert.equal(parseStackSpec('empilha o resto'), 'all');
    assert.equal(parseStackSpec('empilha 2 caixas'), 'target:2');
    assert.equal(parseStackSpec('empilha mais um'), 'add:1');
    assert.equal(parseStackSpec('pega elas e vai empilhando e contando em voz alta'), 'all|count');
    assert.equal(parseStackSpec('empilha 3 contando'), 'target:3|count');
  });

  it('cancels all pending SequenceScheduler timers via clearTimeout and drops stale sequences', () => {
    let nextId = 1;
    const timers = new Map();
    const cleared = [];
    const scheduler = createSequenceScheduler({
      setTimer: (fn, ms) => {
        const id = nextId++;
        timers.set(id, { fn, ms });
        return id;
      },
      clearTimer: (id) => {
        cleared.push(id);
        timers.delete(id);
      },
    });

    const fired = [];
    const seq0 = scheduler.getSeq();
    const h1 = scheduler.schedule(100, () => fired.push('a'), seq0);
    const h2 = scheduler.schedule(250, () => fired.push('b'), seq0);
    assert.equal(scheduler.pendingCount(), 2);

    const seq1 = scheduler.cancelAll();
    assert.equal(seq1, seq0 + 1);
    assert.equal(scheduler.pendingCount(), 0);
    assert.deepEqual(cleared, [h1, h2]);

    // Stale expectedSeq is rejected immediately without scheduling
    assert.equal(scheduler.schedule(50, () => fired.push('stale'), seq0), null);
    assert.equal(scheduler.pendingCount(), 0);

    // Valid new sequence callback fires cleanly
    const h3 = scheduler.schedule(50, () => fired.push('c'), seq1);
    assert.equal(scheduler.pendingCount(), 1);
    timers.get(h3).fn();
    assert.equal(scheduler.pendingCount(), 0);
    assert.deepEqual(fired, ['c']);
  });
});
