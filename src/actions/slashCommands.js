export const BALL_COLOR_MAP = {
  verde: '#c7e6d4',
  rosa: '#f2d0d8',
  azul: '#cfd9ee',
  amarela: '#f4e7bd',
  amarelo: '#f4e7bd',
  roxa: '#dfd2ee',
  roxo: '#dfd2ee',
  lilas: '#dfd2ee',
  lilás: '#dfd2ee',
  branca: '#f2f1ec',
  branco: '#f2f1ec',
  cinza: '#d4d3ce',
};

export function createSlashCommandHandler({
  ttt,
  world,
  brain,
  getCustomObjects,
  getActiveSequenceId,
  parseDrawingSubject,
  say,
  setLivingMood,
  cancelLivingSequence,
  safeClearTicTacToe,
  safeRemoveAllObjects,
  safeRemoveSceneObject,
  safeRestoreDefaultObjects,
  startTicTacToeGame,
  runWindMusicBoxSequence,
  runDrawOnEaselProject,
  runSitOnBenchProject,
  spawnBallQuick,
}) {
  return function handleSlashCommand(rawText) {
    const trimmed = String(rawText || '').trim();
    if (!trimmed.startsWith('/')) return false;

    const lower = trimmed.toLowerCase();

    if (/^\/(remover|tirar|apagar|fechar)\s+(jogo|velha|tabuleiro)$/.test(lower)) {
      if (!ttt.active && !world.isTicTacToeVisible()) {
        say('não tem nenhum jogo aberto.', { mood: 'neutral', duration: 3.2 });
        return true;
      }
      safeClearTicTacToe();
      return true;
    }

    if (/^\/(limpar(\s+cena|\s+tudo)?|remover\s+tudo|apagar\s+tudo)$/.test(lower)) {
      safeRemoveAllObjects('all', { includeTicTacToe: true });
      return true;
    }

    if (/^\/(restaurar|resetar\s+cena)$/.test(lower)) {
      const restored = safeRestoreDefaultObjects();
      if (restored.length === 0) {
        say('já tá tudo aqui.', { mood: 'neutral', duration: 3.0 });
      }
      return true;
    }

    if (/^\/(jogo|velha|jogodavelha)$/.test(lower)) {
      if (brain.memory.grudge >= 3) {
        setLivingMood('grudge', 1.0, true);
        say('não quero jogar agora.', { mood: 'grudge', duration: 3.4 });
        return true;
      }
      startTicTacToeGame();
      return true;
    }

    if (/^\/(musica|m[uú]sica|carrossel|caixinha)$/.test(lower)) {
      if (!world.hasProp('music_box')) {
        say('a caixinha de música não tá aqui.', { mood: 'confused', duration: 3.4 });
        return true;
      }
      cancelLivingSequence();
      runWindMusicBoxSequence(getActiveSequenceId(), { sitAfter: true });
      return true;
    }

    if (/^\/(desenho|desenhar)(\s+.*)?$/.test(lower)) {
      if (!world.hasProp('easel')) {
        say('o cavalete sumiu daqui.', { mood: 'confused', duration: 3.4 });
        return true;
      }
      if (brain.memory.grudge >= 3) {
        setLivingMood('grudge', 1.0, true);
        say('não tô com vontade.', { mood: 'grudge', duration: 3.4 });
        return true;
      }
      const arg = lower.replace(/^\/(desenho|desenhar)\s*/, '').trim();
      const subject = arg ? parseDrawingSubject(arg) : null;
      cancelLivingSequence();
      runDrawOnEaselProject(getActiveSequenceId(), { subject, requestedByUser: true });
      return true;
    }

    if (/^\/(banco|sentar)$/.test(lower)) {
      if (!world.hasProp('bench')) {
        say('o banco não tá mais aqui.', { mood: 'confused', duration: 3.4 });
        return true;
      }
      cancelLivingSequence();
      runSitOnBenchProject(getActiveSequenceId(), { requestedByUser: true });
      return true;
    }

    if (/^\/(remover|tirar|apagar|deletar)(\s+bolas?|\s+todas?)?$/.test(lower)) {
      const removeAll = /bolas|todas/.test(lower);
      const customObjects = getCustomObjects ? getCustomObjects() : [];
      if (customObjects.length === 0) {
        say('não tem nenhuma.', { mood: 'neutral', duration: 3.5 });
        return true;
      }

      if (removeAll) {
        safeRemoveAllObjects('balls');
      } else {
        const last = customObjects[customObjects.length - 1];
        if (last) safeRemoveSceneObject(last.id);
      }
      return true;
    }

    if (/^\/bola(\s+.*)?$/.test(lower)) {
      const arg = lower.replace(/^\/bola\s*/, '').trim();
      spawnBallQuick(arg, { announce: true });
      return true;
    }

    say('comandos: /bola · /remover bola · /jogo · /remover jogo · /limpar cena · /restaurar · /musica · /desenho · /banco', {
      mood: 'neutral',
      duration: 5.0,
    });
    return true;
  };
}
