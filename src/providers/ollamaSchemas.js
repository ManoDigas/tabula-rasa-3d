export const EMOTION_ENUM = [
  'neutral',
  'curious',
  'thinking',
  'happy',
  'sad',
  'surprised',
  'confused',
  'focused',
  'flustered',
  'bored',
  'grudge',
  'worried',
];

export const MARKER_ENUM = ['!', '!?', 'sweat', 'heart', 'note', 'anger', null];

export const MOVE_TO_ENUM = [
  'player',
  'away',
  'sulk',
  'blocks',
  'ball',
  'edge',
  'orb',
  'mailbox',
  'rock',
  'bench',
  'easel',
  'music_box',
  null,
];

export const CANONICAL_ACTIONS = [
  'count_things',
  'gather_near_mailbox',
  'throw_block_at_camera',
  'stack_blocks',
  'knock_blocks',
  'bring_block',
  'place_ball_on_surface',
  'kick_ball',
  'carry_ball',
  'poke_orb',
  'open_mailbox',
  'push_rock',
  'peek_edge',
  'hop',
  'spin',
  'wave',
  'come_closer',
  'turn_away',
  'stop_tictactoe',
  'play_tictactoe',
  'wind_music_box',
  'sit_bench',
  'draw_easel',
  'admire_object',
  'run_around',
  'point_at',
];

export const AUTONOMOUS_GOALS = [
  'count_things',
  'build_tower',
  'gather_near_mailbox',
  'investigate_orb',
  'check_mailbox',
  'place_ball_on_surface',
  'rearrange_object',
  'observe_surroundings',
  'admire_object',
  'run_around',
  'play_with_ball',
  'watch_edge',
  'rest_on_bench',
  'listen_music_box',
  'draw_on_easel',
  'check_on_player',
  'quiet_pout',
  'rest_quietly',
  null,
];

export const OLLAMA_CHAT_SCHEMA = {
  type: 'object',
  required: ['reply', 'emotion', 'marker', 'moveTo', 'action', 'actionArg'],
  properties: {
    reply: { type: 'string' },
    emotion: { type: 'string', enum: EMOTION_ENUM },
    marker: { type: ['string', 'null'], enum: MARKER_ENUM },
    moveTo: { type: ['string', 'null'], enum: MOVE_TO_ENUM },
    action: { type: ['string', 'null'], enum: [...CANONICAL_ACTIONS, null] },
    actionArg: { type: ['string', 'null'] },
    plan: {
      type: ['array', 'null'],
      maxItems: 3,
      items: {
        type: 'object',
        required: ['action', 'actionArg'],
        properties: {
          action: { type: 'string', enum: CANONICAL_ACTIONS },
          actionArg: { type: ['string', 'null'] },
        },
        additionalProperties: false,
      },
    },
  },
  additionalProperties: false,
};

export const OLLAMA_AUTO_SCHEMA = {
  type: 'object',
  required: ['thought', 'speech', 'emotion', 'marker', 'goal', 'target'],
  properties: {
    thought: { type: 'string' },
    speech: { type: ['string', 'null'] },
    emotion: { type: 'string', enum: EMOTION_ENUM },
    marker: { type: ['string', 'null'], enum: MARKER_ENUM },
    goal: { type: ['string', 'null'], enum: AUTONOMOUS_GOALS },
    target: { type: ['string', 'null'] },
  },
  additionalProperties: false,
};

export const OLLAMA_ACTION_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'execute_action',
      description: 'Escolhe uma única ação física já pedida pelo usuário. Nunca invente outra ação.',
      parameters: {
        type: 'object',
        required: ['action', 'actionArg'],
        properties: {
          action: {
            type: 'string',
            enum: CANONICAL_ACTIONS,
            description: 'Nome da ação física em inglês, conforme o prompt.',
          },
          actionArg: {
            type: ['string', 'null'],
            description:
              'Alvo ou modificador opcional: mailbox, bench, rock, block (ou bench|azul para colocar bola colorida); blocks, rocks, balls, all (para contar); all, add:1, target:3, all|count (para empilhar); ball:azul, orb, easel, mailbox, blocks (para point_at, admire_object, kick_ball, carry_ball).',
          },
        },
        additionalProperties: false,
      },
    },
  },
];