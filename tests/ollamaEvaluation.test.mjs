import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AIBrain } from '../src/aiBrain.js';

const cases = [
  ['o que você está fazendo?', '[curiosa] estou olhando a plataforma.', null],
  ['o que tem perto de você?', '[curiosa] tem um banco e cinco caixas.', null],
  ['toca na esfera', '[curiosa] vou tocar na esfera. | poke_orb', 'poke_orb'],
  ['abre a caixa de correio', '[focused] vou abrir a caixa de correio. | open_mailbox', 'open_mailbox'],
  ['empilha as caixas', '[focused] vou empilhar as caixas. | stack_blocks', 'stack_blocks'],
  ['derruba os blocos', '[grudge] vou derrubar os blocos. | knock_blocks', 'knock_blocks'],
  ['traz uma caixa', '[curiosa] vou trazer uma caixa. | bring_block', 'bring_block'],
  ['chuta a bola', '[focused] vou chutar a bola. | kick_ball', 'kick_ball'],
  ['pega a bola', '[curiosa] vou pegar a bola. | carry_ball', 'carry_ball'],
  ['equilibra a bola na caixa de correio', '[focused] vou equilibrar a bola na caixa de correio. | place_ball_on_surface', 'place_ball_on_surface'],
  ['senta no banco', '[calma] vou sentar no banco. | sit_bench', 'sit_bench'],
  ['desenha um gato', '[sem_graca] vou desenhar um gato. | draw_easel', 'draw_easel'],
  ['dá corda na música', '[curiosa] vou dar corda na caixinha. | wind_music_box', 'wind_music_box'],
  ['empurra a pedra', '[focused] vou empurrar a pedra. | push_rock', 'push_rock'],
  ['você viu a bola?', '[curiosa] vi uma bola ali perto.', null],
  ['no que você tocou?', '[curiosa] toquei na esfera flutuante.', null],
  ['você é legal', '[sem_graca] não fala assim.', null],
  ['você é inútil', '[brava] não olha pra mim.', null],
  ['a bola bateu em você', '[brava] isso foi de propósito?', null],
  ['está tudo calmo', '[calma] por enquanto.', null],
  ['quantas caixas existem?', '[curiosa] cinco caixas pequenas.', null],
  ['onde está o banco?', '[curiosa] o banco está perto da borda.', 'point_at'],
  ['o que você desenhou?', '[curiosa] desenhei um gato torto.', null],
  ['a música parou?', '[surprised] parou sim.', null],
  ['você lembra de mim?', '[curiosa] lembro de algumas coisas.', null],
  ['me espera', '[calma] tá.', null],
  ['vem aqui', '[curiosa] já vou.', 'come_closer'],
  ['vira de costas', '[neutral] tá bom. | turn_away', 'turn_away'],
  ['pula', '[curiosa] lá vai. | hop', 'hop'],
  ['gira', '[curiosa] girando. | spin', 'spin'],
];

describe('Avaliação automática de respostas do Ollama', () => {
  it('mantém ação, humor e intenção em 30 cenários', () => {
    const brain = new AIBrain();
    let actionPasses = 0;
    for (const [user, raw, expectedAction] of cases) {
      const result = brain.parseNaturalTaggedReply(raw, user, {
        ballCount: 1,
        blockCount: 5,
        placeableSurfaceCount: 4,
        hasMailbox: true,
        benchPresent: true,
        musicBoxPresent: true,
        easelPresent: true,
      });
      assert.ok(result.reply || result.silent, `sem resposta para: ${user}`);
      if (expectedAction) {
        assert.equal(result.action, expectedAction, `ação errada para: ${user}`);
        actionPasses += 1;
      } else {
        assert.equal(result.action, null, `ação indevida para: ${user}`);
      }
    }
    assert.equal(actionPasses, 17);
  });

  it('avalia um modelo Ollama real quando OLLAMA_URL está definido', { skip: !process.env.OLLAMA_URL }, async () => {
    const url = `${process.env.OLLAMA_URL.replace(/\/$/, '')}/api/chat`;
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: process.env.OLLAMA_MODEL || 'gemma3:4b',
        stream: false,
        format: { type: 'object', properties: { reply: { type: 'string' }, emotion: { type: 'string' }, action: { type: ['string', 'null'] } }, required: ['reply', 'emotion', 'action'] },
        messages: [{ role: 'user', content: 'responda em JSON curto: oi' }],
        options: { num_predict: 120 },
      }),
      signal: AbortSignal.timeout(60000),
    });
    if (!response.ok) {
      assert.fail(`Ollama HTTP ${response.status}: ${await response.text()}`);
    }
    const data = await response.json();
    assert.ok(data.message?.content);
    assert.ok(JSON.parse(data.message.content).reply);
  });
});