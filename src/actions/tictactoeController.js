import { evaluateBoardSituation } from '../tictactoe.js';

export function createTicTacToeController({
  ttt,
  world,
  character,
  brain,
  mind,
  voice,
  scheduleSeq,
  cancelLivingSequence,
  setLivingMood,
  say,
  renderSceneModal,
  isActivelyTypingSpeech,
  getState,
  setState,
}) {
  function startTicTacToeGame(options = {}) {
    const { announcedAlready = false } = options;
    cancelLivingSequence(true, true);
    const seq = getState().activeSequenceId;
    setState({ tttMoveInFlight: false, autonomyCooldown: 18 });
    ttt.start();
    world.setTicTacToeVisible(true);
    world.renderTicTacToeBoard(ttt.board, null, false);
    voice.playChime('chalk');
    mind.observeEvent('tictactoe_started', 'começaram uma partida de jogo da velha no chão');
    renderSceneModal();

    // Walk neatly behind the floor grid and look down at the board ready for your move
    character.setSpeedMultiplier(0.95);
    character.walkTo(0.25, 0.08, () => {
      if (seq !== getState().activeSequenceId || !ttt.active) return;
      character.setSpeedMultiplier(1.0);
      character.lookAt(0.25, 1.55);
      character.setPeekingDown(true);
      if (!announcedAlready && !getState().isBusyTalking) {
        const firstTime =
          (brain.memory.gameStats?.playerWins || 0) +
            (brain.memory.gameStats?.aiWins || 0) +
            (brain.memory.gameStats?.draws || 0) ===
          0;
        setLivingMood('curious', 0.85, false);
        say(firstTime ? 'o que eu ganho? clica num quadrado aí.' : 'tá. você começa no x.', {
          mood: 'curious',
          duration: 4.8,
          recordInHistory: true,
        });
      }
    });
  }

  function stopTicTacToeGame() {
    setState({ tttMoveInFlight: false, tttRecoveryTimer: 0 });
    ttt.stop();
    world.clearTicTacToe();
    character.setPeekingDown(false);
    character.setCrouching(false);
    character.setWatchTarget(null);
    renderSceneModal();
  }

  function scheduleAITicTacToeTurn(focusCellPos = null, preMoveSituation = null) {
    if (!ttt.active || ttt.status !== 'playing' || ttt.turn !== 'ai' || getState().tttMoveInFlight) return;
    setState({ tttMoveInFlight: true });
    const seq = getState().activeSequenceId;
    if (focusCellPos) {
      character.lookAt(focusCellPos.x, focusCellPos.z);
      character.setWatchTarget(focusCellPos);
    }

    // Real-time board anticipation BEFORE her move
    const situation = preMoveSituation || evaluateBoardSituation(ttt.board, 'ai');
    if (situation.state === 'ai_doomed') {
      const doomedMood = Math.random() < 0.52 ? 'worried' : 'grudge';
      setLivingMood(doomedMood, 0.94, true);
      if (!getState().isBusyTalking && !isActivelyTypingSpeech()) {
        const lines =
          doomedMood === 'grudge'
            ? ['ei... dois lugares? você armou isso.', 'isso não é justo. não dá pra fechar os dois.']
            : ['espera... dois lugares? eu vou perder...', 'ah não... não tem como defender os dois.'];
        say(lines[Math.floor(Math.random() * lines.length)], {
          mood: doomedMood,
          duration: 3.8,
          recordInHistory: true,
        });
      }
    } else if (situation.state === 'player_threat') {
      setLivingMood('worried', 0.88, false);
      if (!getState().isBusyTalking && getState().speechTimer <= 0 && Math.random() < 0.72) {
        const warnLines = ['ei... quase.', 'vi essa. calma.', 'nem pensa.'];
        say(warnLines[Math.floor(Math.random() * warnLines.length)], { mood: 'worried', duration: 2.6 });
      }
    } else if (situation.state === 'ai_immediate_win') {
      setLivingMood('focused', 0.90, false);
      if (!getState().isBusyTalking && getState().speechTimer <= 0 && Math.random() < 0.65) {
        say('achei.', { mood: 'happy', duration: 2.2 });
      }
    } else {
      setLivingMood('focused', 0.80, false);
    }

    const thinkDelayMs = situation.state === 'player_threat' ? 460 : situation.state === 'ai_doomed' ? 760 : 560;

    scheduleSeq(() => {
      if (seq !== getState().activeSequenceId || !ttt.active || ttt.status !== 'playing') {
        setState({ tttMoveInFlight: false });
        return;
      }
      const aiIdx = ttt.pickNextAIMove();
      if (aiIdx < 0) {
        setState({ tttMoveInFlight: false });
        return;
      }

      const aiCellPos = world.getTicTacToeCellWorldPos(aiIdx);
      const standSpot =
        typeof world.getTicTacToeStandSpot === 'function'
          ? world.getTicTacToeStandSpot(aiIdx)
          : { x: aiCellPos.x, z: aiCellPos.z - 0.65 };

      if (situation.state === 'player_threat') {
        character.setRunning(true);
        character.setSpeedMultiplier(1.44);
      } else {
        character.setSpeedMultiplier(1.0);
      }
      character.walkTo(standSpot.x, standSpot.z, () => {
        if (seq !== getState().activeSequenceId || !ttt.active || ttt.status !== 'playing') {
          setState({ tttMoveInFlight: false });
          return;
        }
        character.setRunning(false);
        character.setSpeedMultiplier(1.0);
        character.lookAt(aiCellPos.x, aiCellPos.z);
        character.setPeekingDown(true);
        character.setCrouching(true, 0.88);
        character.reachOut({ height: 'low', hands: 'right', duration: 0.72 });

        scheduleSeq(() => {
          if (seq !== getState().activeSequenceId || !ttt.active || ttt.status !== 'playing') {
            setState({ tttMoveInFlight: false });
            return;
          }
          ttt.commitAIMove(aiIdx);
          world.renderTicTacToeBoard(ttt.board, ttt.winningLine, false);
          world.showGroundRipple(aiCellPos.x, aiCellPos.z);
          voice.playChime('chalk');
          setState({ tttMoveInFlight: false, tttRecoveryTimer: 0, autonomyCooldown: 18 });
          renderSceneModal();

          character.setPeekingDown(false);
          character.setWatchTarget(null);
          character.lookAt(world.camera.position.x, world.camera.position.z);

          if (ttt.status === 'ai_won') {
            brain.recordGameResult('ai_won');
            mind.observeEvent('tictactoe_finished', 'ela venceu no jogo da velha');
            voice.playChime('win');
            setLivingMood('happy', 0.96, true);
            const winLines = ['ganhei. fácil.', 'ganhei. o que eu ganho agora?', 'três seguidos. ganhei.'];
            say(winLines[Math.floor(Math.random() * winLines.length)], {
              mood: 'happy',
              duration: 4.5,
              recordInHistory: true,
            });
          } else if (ttt.status === 'draw') {
            brain.recordGameResult('draw');
            mind.observeEvent('tictactoe_finished', 'empataram no jogo da velha');
            setLivingMood('bored', 0.78, false);
            say('empate. ninguém ganhou. de novo?', { mood: 'bored', duration: 4.0, recordInHistory: true });
          } else {
            const postSituation = evaluateBoardSituation(ttt.board, 'player');
            if (postSituation.state === 'ai_doomed') {
              const dreadMood = situation.state === 'ai_doomed' ? 'sad' : 'worried';
              setLivingMood(dreadMood, 0.92, dreadMood === 'worried');
              if (!getState().isBusyTalking && !isActivelyTypingSpeech()) {
                const dreadLines =
                  dreadMood === 'sad'
                    ? ['ah... já era pra mim.', 'não clica aí...']
                    : ['espera... deixei aberto.', 'hm. fiz errado.'];
                say(dreadLines[Math.floor(Math.random() * dreadLines.length)], {
                  mood: dreadMood,
                  duration: 3.4,
                  recordInHistory: true,
                });
              }
            } else if (postSituation.state === 'ai_advantage') {
              setLivingMood('happy', 0.84, false);
              if (getState().speechTimer <= 0 && Math.random() < 0.65) {
                const smugLines = ['agora quero ver.', 'tenta sair dessa.', 'sua vez. cuidado.'];
                say(smugLines[Math.floor(Math.random() * smugLines.length)], { mood: 'happy', duration: 3.0 });
              }
            } else if (situation.state === 'player_threat') {
              setLivingMood('focused', 0.82, false);
              if (getState().speechTimer <= 0 && Math.random() < 0.65) {
                const blockLines = ['bloqueei.', 'essa foi perto.', 'não foi dessa vez.'];
                say(blockLines[Math.floor(Math.random() * blockLines.length)], { mood: 'focused', duration: 2.8 });
              }
            } else {
              setLivingMood('curious', 0.72, false);
              if (Math.random() < 0.35 && getState().speechTimer <= 0) {
                say('sua vez.', { mood: 'curious', duration: 2.8 });
              }
            }

            scheduleSeq(() => {
              if (seq !== getState().activeSequenceId || !ttt.active || ttt.status !== 'playing' || getState().tttMoveInFlight) {
                return;
              }
              character.setSpeedMultiplier(0.92);
              character.walkTo(0.25, 0.08, () => {
                if (seq !== getState().activeSequenceId || !ttt.active) return;
                character.setSpeedMultiplier(1.0);
                character.lookAt(0.25, 1.55);
                character.setPeekingDown(true);
              });
            }, 420);
          }
        }, 240);
      });
    }, thinkDelayMs);
  }

  function handlePlayerTicTacToeMove(cellIndex) {
    if (!ttt.active || getState().isDeliveringLetter || getState().tttMoveInFlight) return;

    if (ttt.status !== 'playing') {
      startTicTacToeGame({ announcedAlready: true });
      if (!getState().isBusyTalking) {
        say('de novo. você começa.', { mood: 'curious', duration: 3.4, recordInHistory: true });
      }
      return;
    }

    if (ttt.turn === 'ai') {
      scheduleAITicTacToeTurn();
      return;
    }

    const res = ttt.makePlayerMove(cellIndex);
    if (!res.ok) {
      if (res.reason === 'occupied' && !getState().isBusyTalking) {
        setLivingMood('grudge', 0.78, false);
        character.lookAt(world.camera.position.x, world.camera.position.z);
        say('aí já tem. não rouba.', { mood: 'grudge', duration: 3.0, recordInHistory: true });
      }
      return;
    }

    const cellPos = world.getTicTacToeCellWorldPos(cellIndex);
    world.renderTicTacToeBoard(ttt.board, ttt.winningLine, false);
    world.showGroundRipple(cellPos.x, cellPos.z);
    voice.playChime('chalk');
    setState({ autonomyCooldown: 18 });
    mind.markUserActivity();
    renderSceneModal();

    if (ttt.status === 'player_won') {
      brain.recordGameResult('player_won');
      mind.observeEvent('tictactoe_finished', 'você venceu ela no jogo da velha');
      voice.playChime('lose');

      const cheekyProtest = Math.random() < 0.35;
      if (cheekyProtest) {
        ttt.extraScribble = true;
        world.renderTicTacToeBoard(ttt.board, ttt.winningLine, true);
      }
      const loseMood = cheekyProtest || Math.random() < 0.65 ? 'grudge' : 'sad';
      setLivingMood(loseMood, 0.92, loseMood === 'grudge');
      character.setPeekingDown(false);
      character.lookAt(world.camera.position.x, world.camera.position.z);
      const loseLines = cheekyProtest
        ? ['espera... isso não valeu. eu coloquei outro ali fora.', 'não conta. clica de novo.']
        : loseMood === 'sad'
          ? ['perdi... droga.', 'eu achei que dava.']
          : ['...foi sorte.', 'eu ainda tava aquecendo. de novo.', 'hm. não faz essa cara.'];
      say(loseLines[Math.floor(Math.random() * loseLines.length)], {
        mood: loseMood,
        duration: 4.5,
        recordInHistory: true,
      });
      return;
    }

    if (ttt.status === 'draw') {
      brain.recordGameResult('draw');
      mind.observeEvent('tictactoe_finished', 'empataram no jogo da velha');
      setLivingMood('bored', 0.8, false);
      character.setPeekingDown(false);
      character.lookAt(world.camera.position.x, world.camera.position.z);
      say('empate. ninguém ganhou. clica aí pra ir de novo.', {
        mood: 'bored',
        duration: 4.2,
        recordInHistory: true,
      });
      return;
    }

    const situation = evaluateBoardSituation(ttt.board, 'ai');
    scheduleAITicTacToeTurn(cellPos, situation);
  }

  return {
    startTicTacToeGame,
    stopTicTacToeGame,
    scheduleAITicTacToeTurn,
    handlePlayerTicTacToeMove,
  };
}
