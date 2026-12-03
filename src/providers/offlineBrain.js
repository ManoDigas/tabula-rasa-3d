import { normalizeStr } from '../ai/textUtils.js';
import { parseTargetSurfaceKind, inferActionModifier } from '../ai/actionParser.js';
import { parseActionPlanFromText } from '../actions/actionQueue.js';

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}
export function readLetterOffline(sender, body) {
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

export function respondOffline(text, sceneContext = {}, { parseDrawingSubject, extractUserFacts } = {}) {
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

  // 9b. Asking whether her last physical action worked ("deu certo?", "conseguiu?", "por que não foi?")
  if (
    sceneContext.lastActionOutcome &&
    /\b(deu certo|conseguiu|funcionou|ficou em pe|nao deu|por que nao foi|o que houve com a acao)\b/.test(norm)
  ) {
    const o = sceneContext.lastActionOutcome;
    if (o.status === 'failed') {
      return {
        reply: o.detail ? `não deu... ${o.detail}.` : 'não deu certo dessa vez.',
        emotion: 'confused',
        moveTo: 'player',
        action: null,
      };
    }
    if (o.status === 'interrupted') {
      return {
        reply: o.detail ? `eu não terminei... ${o.detail}.` : 'foi interrompido bem no meio.',
        emotion: 'sad',
        moveTo: 'player',
        action: null,
      };
    }
    return {
      reply: o.detail ? `sim, deu certo. ${o.detail}.` : 'sim, consegui.',
      emotion: 'happy',
      moveTo: 'player',
      action: null,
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

  // 12. Direct physical action requests & compound multi-step plans (2-3 steps!)
  const offlinePlan = parseActionPlanFromText(text, sceneContext);
  if (offlinePlan.length >= 2) {
    return {
      reply: this.pickFresh(['tá, vou fazer um de cada vez.', 'tá bom, deixa comigo.', 'tá, vou tentar fazer tudo.']),
      emotion: 'focused',
      moveTo: 'player',
      action: offlinePlan[0].action,
      actionArg: offlinePlan[0].actionArg,
      plan: offlinePlan,
    };
  }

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
      point_at: ['tá bem ali.', 'ali, ó.', 'bem ali.'],
      admire_object: ['vou dar uma volta pra olhar de perto.', 'deixa eu ver isso direito.'],
      run_around: ['tá, vou dar uma corridinha.', 'lá vou eu.'],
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
      actionArg: drawSubject || surfaceTarget || inferActionModifier(offlineAction, norm),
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
  if (/\b(vou tirar|vou apagar|vou sumir|vou remover|vou levar embora|tirar a bola|tirar sua bola|tirar suas coisas|apagar tudo|te deixar sozinha|vou embora)\b/.test(norm)) {
    return {
      reply: this.pickFresh([
        'não tira... eu gosto dela.',
        'ei, não faz isso... fica muito vazio aqui.',
        'por quê? não tira minhas coisas...',
      ]),
      emotion: 'worried',
      moveTo: 'player',
      action: null,
    };
  }

  if (/\b(caixa de correio|correio|carta|cartas)\b/.test(norm)) {
    return isQuestionAboutScene
      ? { reply: this.pickFresh(['a caixa de correio quase sempre tá vazia.', 'às vezes eu vou lá ver se chegou carta.']), emotion: 'thinking', moveTo: 'player', action: null }
      : { reply: this.pickFresh(['vou ver se tem algo no correio.', 'acho que tá vazio.']), emotion: 'neutral', action: 'open_mailbox' };
  }
  if (/\bcaixas?\b/.test(norm) && !/\b(musica|carrossel)\b/.test(norm)) {
    return isQuestionAboutScene
      ? { reply: this.pickFresh(['são as caixas cinzas aqui no chão.', 'dá pra empilhar elas se você quiser.']), emotion: 'curious', moveTo: 'player', action: null }
      : { reply: this.pickFresh(['tá, vou mexer nas caixas.', 'vou tentar empilhar elas.']), emotion: 'focused', action: 'stack_blocks' };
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
          { reply: 'hm... tá.', emotion: 'thinking' },
          { reply: 'ué... como assim?', emotion: 'curious' },
          { reply: 'tô ouvindo.', emotion: 'neutral' },
          { reply: 'hm, entendi.', emotion: 'neutral' },
          { reply: 'não sei bem o que dizer disso.', emotion: 'thinking' },
        ];
  const chosen = this.pickFresh(naturalReplies);
  return {
    ...chosen,
    affectionDelta: 1,
    moveTo: 'player',
  };
}
