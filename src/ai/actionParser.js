import { normalizeStr } from './textUtils.js';
import { extractColorHint } from '../scene/targetResolver.js';

export const ALLOWED_ACTIONS = new Set([
  'count_things',
  'gather_near_mailbox',
  'stack_blocks',
  'knock_blocks',
  'bring_block',
  'kick_ball',
  'carry_ball',
  'place_ball_on_surface',
  'poke_orb',
  'open_mailbox',
  'push_rock',
  'peek_edge',
  'hop',
  'spin',
  'wave',
  'come_closer',
  'turn_away',
  'play_tictactoe',
  'stop_tictactoe',
  'wind_music_box',
  'sit_bench',
  'draw_easel',
  'throw_block_at_camera',
  'admire_object',
  'run_around',
  'point_at',
]);

const PT_NUMBER_WORDS = {
  um: 1,
  uma: 1,
  dois: 2,
  duas: 2,
  tres: 3,
  quatro: 4,
  cinco: 5,
  seis: 6,
};

function extractRequestedCount(s) {
  const digitMatch = s.match(/\b([1-9])\b/);
  if (digitMatch) return Number(digitMatch[1]);
  for (const [word, val] of Object.entries(PT_NUMBER_WORDS)) {
    if (new RegExp(`\\b${word}\\b`).test(s)) return val;
  }
  return null;
}

export function parseCountTarget(normText = '') {
  const s = normalizeStr(normText);
  if (/\b(tudo|coisa|coisas|objeto|objetos|plataforma|cena|cenario)\b/.test(s)) return 'all';
  if (/\b(pedra|pedras|rocha|rochas)\b/.test(s)) return 'rocks';
  if (/\b(bola|bolas|bolinha|bolinhas)\b/.test(s)) return 'balls';
  if (/\b(caixa|caixas|bloco|blocos|cubo|cubos|torre|elas|eles)\b/.test(s)) return 'blocks';
  return 'all';
}

export function parseStackSpec(normText = '') {
  const s = normalizeStr(normText);
  const countAloud = /\b(conta|conte|contar|contando|voz alta)\b/.test(s);
  let mode = 'all';

  if (/\b(resto|restante|restantes|todos|todas|tudo|continua|continue|termina|termine|acaba|acabe)\b/.test(s)) {
    mode = 'all';
  } else if (/\bmais\s+(um|uma|1|dois|duas|2|tres|3)\b/.test(s)) {
    const n = extractRequestedCount(s.match(/\bmais\s+(\w+)\b/)?.[1] || '') || 1;
    mode = `add:${n}`;
  } else {
    const n = extractRequestedCount(s);
    if (n && n >= 2) {
      mode = `target:${n}`;
    } else if (n === 1) {
      mode = 'add:1';
    }
  }

  return countAloud ? `${mode}|count` : mode;
}

export function parsePointTarget(normText = '') {
  const s = normalizeStr(normText);
  if (/\b(caixa de correio|correio)\b/.test(s)) return 'mailbox';
  if (/\b(caixinha|caixa de musica|musica|carrossel)\b/.test(s)) return 'music_box';
  if (/\b(cavalete|desenho|quadro)\b/.test(s)) return 'easel';
  if (/\b(banco|banquinho)\b/.test(s)) return 'bench';
  if (/\b(esfera|orbe|pedestal)\b/.test(s)) return 'orb';
  if (/\b(bola|bolas|bolinha|bolinhas)\b/.test(s)) {
    const color = extractColorHint(s);
    return color ? `ball:${color}` : 'ball';
  }
  if (/\b(pedra|pedras|rocha)\b/.test(s)) return 'rock';
  if (/\b(bloco|blocos|cubo|cubos|torre|caixas?)\b/.test(s)) return 'blocks';
  return null;
}

export function inferActionModifier(action, normText = '') {
  const s = normalizeStr(normText);
  if (action === 'stack_blocks') {
    return parseStackSpec(s);
  }
  if (action === 'count_things') {
    return parseCountTarget(s);
  }
  if (action === 'point_at' || action === 'admire_object') {
    return parsePointTarget(s);
  }
  if (action === 'kick_ball' || action === 'carry_ball') {
    const color = extractColorHint(s);
    return color ? `ball:${color}` : null;
  }
  return null;
}

export function parseTargetSurfaceKind(normText = '') {
  const s = normalizeStr(normText);
  if (/\b(caixa de correio|correio)\b/.test(s)) {
    return 'mailbox';
  }
  if (/\b(banco|banquinho|madeira|assento)\b/.test(s)) return 'bench';
  if (/\b(pedra|pedras|rocha)\b/.test(s)) return 'rock';
  if (
    /\b(bloco|blocos|cubo|cubos|torre|pilha)\b/.test(s) ||
    (/\bcaixas?\b/.test(s) && !/\b(musica|carrossel)\b/.test(s))
  ) {
    return 'block';
  }
  return null;
}

export function validateAction(action, actionArg = null, sceneContext = {}) {
  if (!ALLOWED_ACTIONS.has(action)) return { ok: false, action: null, reason: 'ação desconhecida' };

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
    const baseSurface = String(actionArg || '').split('|')[0];
    const validTarget = ['mailbox', 'bench', 'rock', 'block'].includes(baseSurface);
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

/**
 * Maps a Portuguese or English action token emitted by the LLM into a canonical 3D action ID.
 */
export function parseActionToken(raw) {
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
  if (/admir|volta|inspecion|admire_object/.test(tok)) return 'admire_object';
  if (/corrid|correr|run_around|jog/.test(tok)) return 'run_around';
  if (/apont|point_at|mostrar_onde/.test(tok)) return 'point_at';
  return null;
}

/**
 * Maps a goal emitted by autonomous reflection into a valid MindEngine project ID.
 */
export function parseAutonomousGoal(raw) {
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
  if (/admir|volta|admire_object/.test(tok)) return 'admire_object';
  if (/corrid|correr|run_around|jog/.test(tok)) return 'run_around';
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
 * Strictly ignores questions/observations about what she is doing or did, and negations.
 */
export function inferActionFromText(
  normText,
  sceneContext = {},
  includeHistoryFallback = false,
  rawText = '',
  history = []
) {
  const isDescriptiveQuestionOrNegation = (s, raw) => {
    if (!s) return true;
    if (/\b(nao|nao quero|nao vamos|para de|pare de|deixa de|nunca)\s+(derrub|destru|quebr|bagunc|mexe|mexa|toca|toque|chut|empilh|jog|peg|abr|empurr|pul|gir|vira|cont|desenh|sent|toc)\w*/.test(s)) {
      return true;
    }
    if (/^(?:eu\s+)?(?:gosto|adoro|amo|prefiro|costumo|odeio|sei|aprendi|tento|tentei)\b/.test(s)) {
      return true;
    }
    if (
      /^(?:eu\s+)?(?:vou|estou|to|tava|estava|tenho|tinha|fui|preciso)\b/.test(s) &&
      !/\b(?:voce|vc|comigo|juntos|pra mim|te ver)\b/.test(s)
    ) {
      return true;
    }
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
    const looksQuestion = String(raw || '').trim().endsWith('?') || /\?$/.test(s);
    if (looksQuestion) {
      const politeRequest = /\b(pode|poderia|consegue|conseguiria|quer|vamos|bora|tenta|tente|faz|faca|vai|mostra|da pra)\b/.test(s);
      if (!politeRequest) return true;
    }
    return false;
  };

  const matchDirect = (s, raw = '') => {
    if (!s) return null;
    // "onde tá / cadê / onde fica / aponta pra..." triggers a non-destructive 3D pointing gesture!
    if (
      (/\b(onde\s+(?:ta|esta|fica|ficam|estao|tao)|cade|aonde)\b/.test(s) ||
        /\b(aponta|aponte|apontar|mostra onde)\b/.test(s)) &&
      parsePointTarget(s)
    ) {
      return 'point_at';
    }
    if (isDescriptiveQuestionOrNegation(s, raw)) return null;
    if (/\b(pula|pule|pular|pulinho|salta|saltar|da um pulo)\b/.test(s)) return 'hop';
    if (/\b(corridinha|corre|corra|correr|da uma corridinha|da uma corrida)\b/.test(s)) return 'run_around';
    if (/\b(admira|admire|admirar|anda em volta|ande em volta|andar em volta|olha em volta|da uma volta olhando)\b/.test(s)) {
      return 'admire_object';
    }
    if (/\b(gira|gire|girar|roda|rodar|voltinha|danca|dancar|pirueta)\b/.test(s)) return 'spin';
    if (/\b(acena|acene|acenar|da tchau|manda tchau|abana)\b/.test(s)) return 'wave';
    if (/\b(vem ca|vem aqui|chega perto|chega mais perto|aproxima|se aproxima|anda ate aqui)\b/.test(s)) {
      return 'come_closer';
    }
    if (/\b(vira de costas|vire de costas|olha pro outro lado|nao olha)\b/.test(s)) return 'turn_away';
    if (/\b(olha|olhe|olhar|vai|chega|anda|espia|ver)\b.*\b(borda|beirada|vazio)\b/.test(s)) return 'peek_edge';

    // Standalone stacking commands ("empilha elas", "empilha o resto", "pega elas e vai empilhando e contando")
    // MUST run before count_things so combined stack+count triggers stacking while counting aloud!
    if (/\b(empilh\w*|faz uma torre|faca uma torre|monta uma torre|construa uma torre)\b/.test(s)) {
      return 'stack_blocks';
    }

    if (
      /\b(conta|conte|contar|contando)\b/.test(s) &&
      /\b(coisa|coisas|objeto|objetos|tudo|bloco|blocos|caixa|caixas|cubo|cubos|pedra|pedras|bola|bolas|plataforma|elas|eles|pra mim|de novo)\b/.test(s)
    ) {
      return 'count_things';
    }
    if (/^\s*(conta|conte|contar)\s*[.!?]*$/.test(s)) return 'count_things';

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

    if (/\b(junta|junte|juntar|arruma|arrume|arrumar|leva|leve|levar|coloca|coloque|bota|bote)\b.*(perto da caixa|caixa de correio|correio)/.test(s)) {
      return 'gather_near_mailbox';
    }
    if (/\b(bloco|blocos|cubo|cubos|torre|caixas?)\b/.test(s) && !/\b(caixa de correio|correio|musica|carrossel)\b/.test(s)) {
      if (/\b(derruba|derrube|derrubar|bagunca|bagunce|baguncar|quebra|quebre|quebrar|destroi|destrua|destruir|joga fora|empurra|empurre|chuta|chute)\b/.test(s)) {
        return 'knock_blocks';
      }
      if (/\b(traz|traga|trazer|me da|me de|leva.*aqui|carrega|carregue|carregar|mostra.*aqui|pega|pegue|pegar|segura|segure|segurar|levanta|levante)\b/.test(s)) {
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
    if (
      (/\b(caixa de correio|correio|carta|cartas)\b/.test(s) && /\b(abre|abra|abrir|olha|olhe|vai|ve|espiar|espia|checa|cheque|confere|confira)\b/.test(s)) ||
      (/\bcaixa\b/.test(s) && !/\b(musica|carrossel)\b/.test(s) && /\b(abre|abra|abrir)\b/.test(s))
    ) {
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

  if (
    includeHistoryFallback &&
    /^(tent[ae]|tenta ai|vai|vai la|faz|faca|faz isso|mostra|pode fazer|agora|sim|bora|quero ver)[.!?]*$/.test(
      normText.trim()
    )
  ) {
    const recentTexts = (history || [])
      .slice(-5, -1)
      .map((m) => normalizeStr(m?.text || ''))
      .reverse();
    for (const prev of recentTexts) {
      const fromCtx = matchDirect(prev, prev);
      if (fromCtx) return fromCtx;
      if (/\b(bloco|blocos|cubo|cubos|torre|caixas?)\b/.test(prev) && !/\b(caixa de correio|correio|musica|carrossel)\b/.test(prev)) {
        return /\b(derruba|derrubar|bagunca)\b/.test(prev) ? 'knock_blocks' : 'stack_blocks';
      }
      if (/\b(bola|bolinha)\b/.test(prev) && sceneContext.customObjects?.length) return 'kick_ball';
      if (/\b(esfera|orbe)\b/.test(prev)) return 'poke_orb';
      if (/\b(caixa de correio|correio|carta)\b/.test(prev)) return 'open_mailbox';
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
