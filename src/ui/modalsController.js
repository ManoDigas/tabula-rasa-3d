const CATEGORY_LABELS_PT = {
  ball: 'Bola',
  block: 'Bloco',
  prop: 'Cenário',
};

export function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function openModal(el) {
  el?.classList.remove('hidden');
}

export function closeModal(el) {
  el?.classList.add('hidden');
}

export function createModalsController({
  elements,
  brain,
  mind,
  world,
  ttt,
  getCustomObjects,
  onRemoveObject,
}) {
  const {
    memHerName,
    memUserName,
    memTttScore,
    memLastDrawing,
    memAffectionVal,
    memAffectionBar,
    memCuriosityVal,
    memCuriosityBar,
    memGrudgeVal,
    memGrudgeBar,
    memGrudgeReason,
    episodeList,
    lettersList,
    lettersEmpty,
    historyLog,
    sceneModal,
    sceneTttStatus,
    btnSceneClearTtt,
    btnSceneStartTtt,
    sceneObjCount,
    btnSceneRemoveBalls,
    btnSceneRemoveAll,
    btnSceneAddBall,
    btnSceneRestoreDefaults,
    sceneObjectsList,
    sceneEmptyHint,
    ollamaModelChips,
    ollamaDetectHint,
    ollamaUrlInput,
    ollamaModelInput,
    apiUsageInfo,
    providerSelect,
    apiKeyInput,
    apiKeyGroup,
    apiKeyLabel,
    cloudModelInput,
    modelGroup,
    modelHint,
    ollamaGroup,
    autonomyModeSelect,
    autonomyHint,
    settingsStatus,
  } = elements;

  function renderMemoryModal() {
    const m = brain.memory;
    memHerName.textContent = m.name || 'nenhum';
    memUserName.textContent = m.userName || 'desconhecido';
    if (memTttScore) {
      const gs = m.gameStats || { playerWins: 0, aiWins: 0, draws: 0 };
      memTttScore.textContent = `${gs.playerWins} × ${gs.aiWins}`;
      memTttScore.title = `Você ${gs.playerWins} × ${gs.aiWins} Ela (${gs.draws} empate${gs.draws === 1 ? '' : 's'})`;
    }
    if (memLastDrawing) {
      memLastDrawing.textContent = m.lastDrawing?.title || 'em branco';
    }

    const affPct = Math.max(0, Math.min(100, ((m.affection + 10) / 30) * 100));
    memAffectionVal.textContent = `${m.affection > 0 ? '+' : ''}${m.affection}`;
    memAffectionBar.style.width = `${affPct}%`;

    const curPct = Math.round(mind.curiosity * 100);
    if (memCuriosityVal) memCuriosityVal.textContent = `${curPct}%`;
    if (memCuriosityBar) memCuriosityBar.style.width = `${curPct}%`;

    const grudgePct = Math.max(0, Math.min(100, (m.grudge / 10) * 100));
    memGrudgeVal.textContent = `${m.grudge}/10`;
    memGrudgeBar.style.width = `${grudgePct}%`;

    if (m.grudge >= 3) {
      memGrudgeReason.textContent = m.grudgeReason
        ? `com rancor (${m.grudgeReason}).`
        : 'com rancor agora.';
      memGrudgeReason.classList.remove('hidden');
    } else {
      memGrudgeReason.classList.add('hidden');
    }

    episodeList.innerHTML = '';
    for (const ep of [...m.episodes].reverse().slice(0, 10)) {
      const li = document.createElement('li');
      li.textContent = `• ${ep.text}`;
      episodeList.appendChild(li);
    }

    lettersList.innerHTML = '';
    if (m.letters.length === 0) {
      lettersEmpty.classList.remove('hidden');
    } else {
      lettersEmpty.classList.add('hidden');
      for (const l of [...m.letters].reverse()) {
        const li = document.createElement('li');
        li.innerHTML = `<strong>de: ${escapeHtml(l.sender)}</strong>
          <div class="letter-item-body">"${escapeHtml(l.body)}"</div>
          <div class="letter-item-reply">→ ${escapeHtml(l.reaction)}</div>`;
        lettersList.appendChild(li);
      }
    }

    historyLog.innerHTML = '';
    if (m.history.length === 0) {
      historyLog.innerHTML = '<div class="muted">nada ainda.</div>';
    } else {
      for (const h of m.history.slice(-22)) {
        const div = document.createElement('div');
        div.className = `history-item ${h.role}`;
        const who = h.role === 'user' ? m.userName || 'você' : m.name || '???';
        div.textContent = `${who}: ${h.text}`;
        historyLog.appendChild(div);
      }
      historyLog.scrollTop = historyLog.scrollHeight;
    }
  }

  function renderSceneModal(force = false) {
    if (!sceneModal) return;
    if (!force && sceneModal.classList.contains('hidden')) return;
    const tttOpen = ttt.active || world.isTicTacToeVisible();
    sceneTttStatus.textContent = ttt.active
      ? ttt.status === 'playing'
        ? `Partida ativa (${ttt.turn === 'player' ? 'sua vez' : 'vez dela'})`
        : 'Partida encerrada (visível no chão)'
      : world.isTicTacToeVisible()
        ? 'Tabuleiro visível no chão'
        : 'Nenhum tabuleiro no chão';
    btnSceneClearTtt.disabled = !tttOpen;
    btnSceneStartTtt.disabled = ttt.active && ttt.status === 'playing';

    const objects = world.getRemovableObjects();
    const customObjects = getCustomObjects ? getCustomObjects() : [];
    sceneObjCount.textContent = String(objects.length);
    const ballCount = objects.filter((o) => o.category === 'ball').length;
    btnSceneRemoveBalls.disabled = ballCount === 0;
    btnSceneRemoveAll.disabled = objects.length === 0 && !tttOpen;
    btnSceneAddBall.disabled = customObjects.length >= 5;
    btnSceneRestoreDefaults.disabled = world.getRemovedDefaultsCount() === 0;

    sceneObjectsList.innerHTML = '';
    sceneEmptyHint.classList.toggle('hidden', objects.length > 0);

    for (const obj of objects) {
      const row = document.createElement('div');
      row.className = 'scene-obj-item';

      const meta = document.createElement('div');
      meta.className = 'scene-obj-meta';

      const badge = document.createElement('span');
      badge.className = 'scene-obj-badge';
      badge.textContent = CATEGORY_LABELS_PT[obj.category] || 'Item';
      meta.appendChild(badge);

      if (obj.color) {
        const sw = document.createElement('span');
        sw.className = 'scene-obj-swatch';
        sw.style.background = obj.color;
        meta.appendChild(sw);
      }

      const labelEl = document.createElement('span');
      labelEl.className = 'scene-obj-label';
      const suffix = obj.restingOn ? ' (em cima)' : '';
      labelEl.textContent = `${obj.label}${suffix}`;
      meta.appendChild(labelEl);

      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'remove-obj-btn';
      rmBtn.textContent = 'Remover';
      rmBtn.addEventListener('click', () => {
        onRemoveObject?.(obj.id);
      });

      row.appendChild(meta);
      row.appendChild(rmBtn);
      sceneObjectsList.appendChild(row);
    }
  }

  async function detectAndRenderOllamaModels() {
    if (!ollamaModelChips || !ollamaDetectHint) return;
    ollamaDetectHint.textContent = 'Detectando modelos locais...';
    ollamaModelChips.innerHTML = '';

    const models = await brain.listOllamaModels(ollamaUrlInput.value.trim());
    if (!models || models.length === 0) {
      ollamaDetectHint.textContent = 'Nenhum modelo detectado (verifique se o Ollama está rodando).';
      return;
    }

    ollamaDetectHint.textContent = `${models.length} modelo(s) encontrado(s) — ★ = rápido na GPU (~1s).`;
    const current = ollamaModelInput.value.trim();

    for (const m of models) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `model-chip${m.recommended ? ' recommended' : ''}${m.name === current ? ' active' : ''}`;
      const sizeLabel = m.sizeGB > 0 ? ` · ${m.sizeGB}GB` : '';
      const star = m.recommended ? ' ★' : '';
      btn.textContent = `${m.name}${sizeLabel}${star}`;
      btn.title = m.recommended
        ? 'Modelo leve e rápido para conversa em tempo real'
        : m.isThinking
          ? 'Modelo grande/thinking (mais lento; modo think desativado automaticamente)'
          : 'Modelo local instalado no Ollama';
      btn.addEventListener('click', () => {
        ollamaModelInput.value = m.name;
        ollamaModelChips.querySelectorAll('.model-chip').forEach((el) => el.classList.remove('active'));
        btn.classList.add('active');
      });
      ollamaModelChips.appendChild(btn);
    }
  }

  function renderApiUsageInfo() {
    if (!apiUsageInfo) return;
    const p = providerSelect.value;
    const u = brain.getApiUsage();
    if (p === 'offline') {
      apiUsageInfo.textContent = 'Modo Offline: 100% local, sem uso de API.';
      return;
    }
    const extra =
      p === 'ollama'
        ? `Ollama local não consome cota de nuvem.${u.ollamaMetrics ? ` Última resposta: ${u.ollamaMetrics.elapsedMs} ms · ${u.ollamaMetrics.chars} caracteres${u.ollamaMetrics.tokensPerSecond ? ` · ${u.ollamaMetrics.tokensPerSecond} tokens/s` : ''}.` : ''}`
        : u.cloudBackoffUntil > Date.now()
          ? `Pausa automática por limite (429): ${u.lastCloudError || 'aguardando alguns minutos'}.`
          : 'Economia ativa: pausa pensamentos na nuvem se você trocar de aba ou ficar ausente.';
    apiUsageInfo.textContent = `Hoje: ${u.chatCalls} no chat · ${u.autoCalls} pensamentos autônomos. ${extra}`;
  }

  function updateProviderFields(detectOllama = true) {
    const p = providerSelect.value;
    apiKeyGroup.classList.toggle('hidden', p !== 'gemini' && p !== 'openai');
    modelGroup.classList.toggle('hidden', p !== 'gemini' && p !== 'openai');
    ollamaGroup.classList.toggle('hidden', p !== 'ollama');

    if (p === 'gemini') {
      apiKeyLabel.textContent = 'Google Gemini API Key';
      if (!cloudModelInput.value || cloudModelInput.value.startsWith('gpt') || cloudModelInput.value === 'gemini-2.5-flash') {
        cloudModelInput.value = 'gemini-3.5-flash-lite';
      }
      if (modelHint) {
        modelHint.textContent =
          'Recomendado (cota grátis): gemini-3.5-flash-lite (rápido e econômico) ou gemini-3.5-flash.';
      }
    } else if (p === 'openai') {
      apiKeyLabel.textContent = 'OpenAI API Key';
      if (!cloudModelInput.value || cloudModelInput.value.startsWith('gemini')) {
        cloudModelInput.value = 'gpt-4o-mini';
      }
      if (modelHint) {
        modelHint.textContent = 'Recomendado: gpt-4o-mini (rápido e econômico).';
      }
    } else if (modelHint) {
      modelHint.textContent = '';
    }

    if (p === 'ollama' && detectOllama) {
      detectAndRenderOllamaModels();
    }

    if (autonomyHint && autonomyModeSelect) {
      const mode = autonomyModeSelect.value;
      if (mode === 'economico') {
        autonomyHint.textContent =
          'Econômico: 0 chamadas autônomas em Gemini/OpenAI (100% da cota fica pro chat); emoções e curiosidade rodam localmente.';
      } else if (mode === 'intenso') {
        autonomyHint.textContent =
          'Vivo: pensamentos mais frequentes da IA (excelente no Ollama local grátis; usa mais cota se estiver em Gemini/OpenAI).';
      } else {
        autonomyHint.textContent =
          'Equilibrado (fiel ao vídeo): mente local contínua + pensamentos espaçados na IA, com pausa automática fora da aba.';
      }
    }

    renderApiUsageInfo();
  }

  function syncSettingsForm() {
    const s = brain.settings;
    providerSelect.value = s.provider;
    apiKeyInput.value = s.apiKey || '';
    ollamaUrlInput.value = s.ollamaUrl || 'http://localhost:11434';
    ollamaModelInput.value = s.ollamaModel || 'gemma3:4b';
    cloudModelInput.value =
      s.model || (s.provider === 'openai' ? 'gpt-4o-mini' : 'gemini-3.5-flash-lite');
    if (autonomyModeSelect) {
      autonomyModeSelect.value = s.autonomyMode || 'equilibrado';
    }
    settingsStatus.textContent = '';
    updateProviderFields();
  }

  function readSettingsFromForm() {
    return {
      provider: providerSelect.value,
      apiKey: apiKeyInput.value.trim(),
      model: cloudModelInput.value.trim(),
      ollamaUrl: ollamaUrlInput.value.trim(),
      ollamaModel: ollamaModelInput.value.trim(),
      autonomyMode: autonomyModeSelect ? autonomyModeSelect.value : 'equilibrado',
    };
  }

  return {
    renderMemoryModal,
    renderSceneModal,
    detectAndRenderOllamaModels,
    renderApiUsageInfo,
    syncSettingsForm,
    updateProviderFields,
    readSettingsFromForm,
  };
}
