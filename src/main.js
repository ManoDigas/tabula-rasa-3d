import './style.css';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { createWorld } from './world.js';
import { createCharacter } from './character.js';
import { AIBrain, parseDrawingSubject } from './aiBrain.js';
import { VoiceSynth } from './voice.js';
import { TicTacToeGame, parseCellFromText, evaluateBoardSituation } from './tictactoe.js';
import {
  MindEngine,
  computeWorldSnapshot,
  isBlockSettled,
  classifyBlockReleaseOutcome,
  buildBlockCountingClusters,
  findLooseGroundBlocks,
  findFreeGroundBlockForTower,
  isGoalValidForWorld,
} from './mindEngine.js';

// --- Initialize 3D Scene, Character, Brain, Living Mind, Tic-Tac-Toe & Synth Voice ---
const canvas = document.getElementById('scene');
const world = createWorld(canvas);
const character = createCharacter(world.scene, world.platformRadius, world.props);
const brain = new AIBrain();
const voice = new VoiceSynth();
const ttt = new TicTacToeGame();
const mind = new MindEngine({
  mood: brain.memory.grudge >= 3 ? 'grudge' : brain.memory.mood || 'neutral',
  lastKnownCount: brain.memory.lastKnownCount,
  lastThought: brain.memory.innerThoughts?.[brain.memory.innerThoughts.length - 1]?.text || null,
});

// Restore her last easel drawing cleanly on startup (if she drew something previously)
if (brain.memory.lastDrawing?.subject) {
  world.setEaselDrawingInstant(brain.memory.lastDrawing.subject);
}
// Defer local Ollama warmup slightly so WebGL compiles shaders & settles smoothly without VRAM contention!
if (brain.settings.provider === 'ollama') {
  setTimeout(() => {
    if (brain.settings.provider === 'ollama' && !document.hidden) {
      brain.warmupOllama();
    }
  }, 3500);
}

// OrbitControls tuned for a calm monochrome diorama
const controls = new OrbitControls(world.camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.enablePan = false;
controls.minDistance = 4.8;
controls.maxDistance = 23.0;
controls.minPolarAngle = 0.45;
controls.maxPolarAngle = Math.PI / 2 - 0.12;
controls.target.set(0, 0.8, 0);
controls.update();

// --- DOM Elements ---
const speechBubble = document.getElementById('speech-bubble');
const speechText = document.getElementById('speech-text');
const userEcho = document.getElementById('user-echo');
const statusPill = document.getElementById('status-pill');
const moodDot = document.getElementById('mood-dot');
const charNameLabel = document.getElementById('char-name-label');
const moodLabel = document.getElementById('mood-label');
const providerBadge = document.getElementById('provider-badge');

const chatForm = document.getElementById('chat-form');
const chatInput = document.getElementById('chat-input');
const chatSend = document.getElementById('chat-send');

const btnCamera = document.getElementById('btn-camera');
const cameraModeLabel = document.getElementById('camera-mode-label');
const btnSound = document.getElementById('btn-sound');
const btnScene = document.getElementById('btn-scene');
const btnLetter = document.getElementById('btn-letter');
const btnMemory = document.getElementById('btn-memory');
const btnSettings = document.getElementById('btn-settings');

const sceneModal = document.getElementById('scene-modal');
const sceneTttStatus = document.getElementById('scene-ttt-status');
const btnSceneClearTtt = document.getElementById('btn-scene-clear-ttt');
const btnSceneStartTtt = document.getElementById('btn-scene-start-ttt');
const sceneObjCount = document.getElementById('scene-obj-count');
const btnSceneAddBall = document.getElementById('btn-scene-add-ball');
const btnSceneRemoveBalls = document.getElementById('btn-scene-remove-balls');
const btnSceneRemoveAll = document.getElementById('btn-scene-remove-all');
const btnSceneRestoreDefaults = document.getElementById('btn-scene-restore-defaults');
const sceneObjectsList = document.getElementById('scene-objects-list');
const sceneEmptyHint = document.getElementById('scene-empty-hint');

const letterModal = document.getElementById('letter-modal');
const letterForm = document.getElementById('letter-form');
const letterSenderInput = document.getElementById('letter-sender');
const letterBodyInput = document.getElementById('letter-body');

const memoryModal = document.getElementById('memory-modal');
const settingsModal = document.getElementById('settings-modal');

const memHerName = document.getElementById('mem-her-name');
const memUserName = document.getElementById('mem-user-name');
const memTttScore = document.getElementById('mem-ttt-score');
const memLastDrawing = document.getElementById('mem-last-drawing');
const memAffectionVal = document.getElementById('mem-affection-val');
const memAffectionBar = document.getElementById('mem-affection-bar');
const memCuriosityVal = document.getElementById('mem-curiosity-val');
const memCuriosityBar = document.getElementById('mem-curiosity-bar');
const memGrudgeVal = document.getElementById('mem-grudge-val');
const memGrudgeBar = document.getElementById('mem-grudge-bar');
const memGrudgeReason = document.getElementById('mem-grudge-reason');
const episodeList = document.getElementById('episode-list');
const lettersList = document.getElementById('letters-list');
const lettersEmpty = document.getElementById('letters-empty');
const historyLog = document.getElementById('history-log');
const btnResetMemory = document.getElementById('btn-reset-memory');

const providerSelect = document.getElementById('provider-select');
const apiKeyGroup = document.getElementById('api-key-group');
const apiKeyLabel = document.getElementById('api-key-label');
const apiKeyInput = document.getElementById('api-key-input');
const modelGroup = document.getElementById('model-group');
const cloudModelInput = document.getElementById('cloud-model-input');
const modelHint = document.getElementById('model-hint');
const ollamaGroup = document.getElementById('ollama-group');
const ollamaUrlInput = document.getElementById('ollama-url-input');
const ollamaModelInput = document.getElementById('ollama-model-input');
const btnDetectOllama = document.getElementById('btn-detect-ollama');
const ollamaDetectHint = document.getElementById('ollama-detect-hint');
const ollamaModelChips = document.getElementById('ollama-model-chips');
const autonomyModeSelect = document.getElementById('autonomy-mode-select');
const autonomyHint = document.getElementById('autonomy-hint');
const apiUsageInfo = document.getElementById('api-usage-info');
const settingsStatus = document.getElementById('settings-status');
const btnTestSettings = document.getElementById('btn-test-settings');
const btnSaveSettings = document.getElementById('btn-save-settings');

const MOOD_PT = {
  neutral: 'calma',
  curious: 'curiosa',
  focused: 'concentrada',
  happy: 'feliz',
  flustered: 'sem graça',
  surprised: 'surpresa',
  confused: 'confusa',
  worried: 'preocupada',
  bored: 'entediada',
  sad: 'triste',
  grudge: 'brava',
  thinking: 'pensando',
};

const PROVIDER_LABELS = {
  offline: 'Offline',
  gemini: 'Gemini',
  openai: 'OpenAI',
  ollama: 'Ollama',
};

// --- Camera Mode Controller ('free' diorama orbit vs 'follow' 3rd-person camera) ---
let cameraMode = 'free';
let isOrbitDragging = false;
let cameraTransition = 0;
const prevCharPos = new THREE.Vector3();
const desiredCamPos = new THREE.Vector3();
const desiredTarget = new THREE.Vector3();

controls.addEventListener('start', () => {
  isOrbitDragging = true;
  cameraTransition = 0;
});
controls.addEventListener('end', () => {
  isOrbitDragging = false;
});

function setCameraMode(mode) {
  cameraMode = mode === 'follow' ? 'follow' : 'free';
  cameraTransition = 0.85;
  cameraModeLabel.textContent = cameraMode === 'follow' ? '3ª Pessoa' : 'Livre';
  btnCamera.classList.toggle('active-mode', cameraMode === 'follow');

  if (cameraMode === 'follow') {
    controls.minDistance = 2.8;
    controls.maxDistance = 10.5;
    controls.maxPolarAngle = Math.PI / 2 - 0.06;
  } else {
    controls.minDistance = 4.8;
    controls.maxDistance = 23.0;
    controls.maxPolarAngle = Math.PI / 2 - 0.12;
  }
}

function toggleCameraMode() {
  setCameraMode(cameraMode === 'free' ? 'follow' : 'free');
}

function updateCamera(dt) {
  const charPos = character.getPosition();
  const moveDx = charPos.x - prevCharPos.x;
  const moveDz = charPos.z - prevCharPos.z;
  prevCharPos.copy(charPos);

  const damp = 1 - Math.exp(-6.5 * dt);

  if (cameraMode === 'follow') {
    world.camera.position.x += moveDx;
    world.camera.position.z += moveDz;
    desiredTarget.set(charPos.x, 1.02, charPos.z);
    controls.target.lerp(desiredTarget, 1 - Math.exp(-8.5 * dt));

    if (cameraTransition > 0) {
      cameraTransition = Math.max(0, cameraTransition - dt);
      const yaw = character.getYaw();
      const followDist = 4.6;
      const followHeight = 2.35;
      desiredCamPos.set(
        charPos.x - Math.sin(yaw) * followDist,
        followHeight,
        charPos.z - Math.cos(yaw) * followDist
      );
      world.camera.position.lerp(desiredCamPos, damp);
    } else if (!isOrbitDragging && character.isMoving()) {
      const offX = world.camera.position.x - controls.target.x;
      const offZ = world.camera.position.z - controls.target.z;
      const horizDist = Math.hypot(offX, offZ);
      if (horizDist > 0.5) {
        const curAngle = Math.atan2(offX, offZ);
        const behindAngle = character.getYaw() + Math.PI;
        let delta = behindAngle - curAngle;
        while (delta > Math.PI) delta -= Math.PI * 2;
        while (delta < -Math.PI) delta += Math.PI * 2;
        const nextAngle = curAngle + delta * (1 - Math.exp(-0.95 * dt));
        world.camera.position.x = controls.target.x + Math.sin(nextAngle) * horizDist;
        world.camera.position.z = controls.target.z + Math.cos(nextAngle) * horizDist;
      }
    }
  } else if (cameraTransition > 0) {
    cameraTransition = Math.max(0, cameraTransition - dt);
    desiredTarget.set(0, 0.8, 0);
    desiredCamPos.set(0, 7.2, 13.8);
    controls.target.lerp(desiredTarget, damp);
    world.camera.position.lerp(desiredCamPos, damp);
  }
}

// --- Typewriter Speech Bubble vs Soft Silent Thought Bubble + User Echo Pill ---
let speechTimer = 0;
let typeTargetText = '';
let typeShownCount = 0;
let typeAccum = 0;
let typeMood = 'neutral';
let typeInstant = false;
let isThoughtBubble = false;
let userEchoTimer = 0;

function showUserEcho(text) {
  userEcho.textContent = text;
  userEcho.classList.remove('hidden');
  userEchoTimer = 4.2;
}

function hideSpeech() {
  speechTimer = 0;
  isThoughtBubble = false;
  speechBubble.classList.add('hidden');
  speechBubble.classList.remove('thought-mode');
  character.setTalking(false);
}

function say(text, options = {}) {
  const { duration = 5.4, mood = character.getMood(), instant = false, recordInHistory = false } = options;
  if (!text) {
    hideSpeech();
    return;
  }
  isThoughtBubble = false;
  speechBubble.classList.remove('thought-mode');
  typeTargetText = String(text);
  typeMood = mood;
  typeInstant = instant;

  if (recordInHistory && !/^\.+$/.test(typeTargetText.trim())) {
    brain.pushHistory('ai', typeTargetText, mood);
    brain.saveMemory();
  }

  if (instant) {
    typeShownCount = typeTargetText.length;
    speechText.textContent = typeTargetText;
    character.setTalking(false);
  } else {
    typeShownCount = 0;
    typeAccum = 0;
    speechText.textContent = '';
    character.setTalking(typeTargetText.length > 0 && typeTargetText !== '...');
  }

  speechBubble.classList.remove('hidden');
  speechTimer = Math.max(duration, Math.min(10, 3.0 + typeTargetText.length * 0.075));
}

function isActivelyTypingSpeech() {
  return (
    !isThoughtBubble &&
    !speechBubble.classList.contains('hidden') &&
    typeShownCount < typeTargetText.length
  );
}

/**
 * Records a private internal thought purely in memory (NEVER displays floating thought bubbles on screen!).
 */
function think(text, options = {}) {
  const { mood = mind.mood, record = true } = options;
  if (!text) return;
  const cleaned = String(text).trim();
  if (!cleaned) return;

  const activeMood =
    mood && mood !== mind.mood
      ? setLivingMood(mood, mood === 'neutral' ? 0 : 0.78, false)
      : mind.mood;

  if (record) {
    mind.recordThought(cleaned, null);
    brain.recordInnerThought(cleaned, activeMood);
  }
}

function updateTypewriter(dt) {
  if (userEchoTimer > 0) {
    userEchoTimer -= dt;
    if (userEchoTimer <= 0) {
      userEcho.classList.add('hidden');
    }
  }

  if (speechBubble.classList.contains('hidden')) {
    character.setTalking(false);
    return;
  }

  if (!typeInstant && typeShownCount < typeTargetText.length) {
    typeAccum += dt;
    const isEllipsisOnly = /^\.+$/.test(typeTargetText);
    let advanced = 0;
    let playedBlip = false;

    while (typeShownCount < typeTargetText.length && advanced < 3) {
      const prevChar = typeTargetText[typeShownCount - 1] || '';
      const isPauseChar = prevChar === '.' || prevChar === '!' || prevChar === '?';
      const baseCharDelay = isThoughtBubble ? 0.036 : 0.028;
      const charDelay = isPauseChar ? 0.12 : prevChar === ',' ? 0.065 : baseCharDelay;

      if (typeAccum < charDelay) break;
      typeAccum -= charDelay;
      const nextChar = typeTargetText[typeShownCount];
      typeShownCount += 1;
      advanced += 1;

      if (!playedBlip && !isThoughtBubble && !isEllipsisOnly) {
        const progress = typeShownCount / Math.max(1, typeTargetText.length);
        const isQuestion = typeTargetText.includes('?');
        voice.playCharBlip(nextChar, typeMood, progress, isQuestion);
        playedBlip = true;
      }
    }

    if (advanced > 0) {
      speechText.textContent = typeTargetText.slice(0, typeShownCount);
    }

    const latestPrev = typeTargetText[typeShownCount - 1] || '';
    const latestPause = latestPrev === '.' || latestPrev === '!' || latestPrev === '?';
    character.setTalking(
      typeShownCount < typeTargetText.length && !isThoughtBubble && !latestPause && !isEllipsisOnly
    );
  } else {
    character.setTalking(false);
    if (speechTimer > 0) {
      speechTimer -= dt;
      if (speechTimer <= 0) {
        speechBubble.classList.add('hidden');
        speechBubble.classList.remove('thought-mode');
        isThoughtBubble = false;
      }
    }
  }
}

function updateSoundButton() {
  btnSound.textContent = voice.muted ? '🔇' : '🔊';
  btnSound.title = voice.muted ? 'Som desligado (clique para ligar)' : 'Voz ligada (clique para mutar)';
}

// --- Persistent Interactive Balls (/bola & /remover bola) ---
const CUSTOM_OBJECTS_KEY = 'tabula_rasa_custom_objects_v1';
let customObjects = loadCustomObjects();

function loadCustomObjects() {
  try {
    const raw = localStorage.getItem(CUSTOM_OBJECTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((o) => o && o.type === 'sphere');
  } catch {
    return [];
  }
}

function saveCustomObjects() {
  try {
    localStorage.setItem(CUSTOM_OBJECTS_KEY, JSON.stringify(customObjects));
  } catch {
    // Ignore storage quota issues
  }
}

for (const spec of customObjects) {
  world.spawnCustomObject(spec, false);
}

let chasingBallId = null;
let chaseGoalX = Infinity;
let chaseGoalZ = Infinity;
let chaseStartedAt = 0;
let chaseDistanceTravelled = 0;
let chaseLastX = null;
let chaseLastZ = null;
let heldBallId = null;
let heldBlockId = null;
let watchingBallId = null;
let watchingBlockId = null;
let watchClearTimer = 0;
let lastBallChatterAt = -10;
let lastBallReactionText = '';
let lastBallHitAt = -10;
let saveBallsTimer = 0;
const holdAnchorVec = new THREE.Vector3();

function dropHeldBall(tossSpeed = 0.5) {
  if (!heldBallId) return;
  const id = heldBallId;
  heldBallId = null;
  character.setHoldingItem(null);
  const yaw = character.getYaw();
  world.releaseBall(
    id,
    Math.sin(yaw) * tossSpeed,
    tossSpeed > 1.2 ? 1.5 : 0.4,
    Math.cos(yaw) * tossSpeed
  );
  saveBallsTimer = 2.5;
}

function dropHeldBlock(tossSpeed = 0.35) {
  if (!heldBlockId) return;
  const id = heldBlockId;
  heldBlockId = null;
  character.setHoldingItem(null);
  const yaw = character.getYaw();
  world.releaseBlock(
    id,
    Math.sin(yaw) * tossSpeed,
    tossSpeed > 1.0 ? 1.1 : 0.15,
    Math.cos(yaw) * tossSpeed,
    (Math.random() - 0.5) * 1.2
  );
}

function dropHeldItem(tossSpeed = 0.4) {
  dropHeldBall(tossSpeed);
  dropHeldBlock(tossSpeed);
}

const BALL_COLOR_MAP = {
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

function getSceneContext({ includeVision = false } = {}) {
  const snapshot = computeWorldSnapshot(world, character, customObjects, mind);
  if (includeVision && typeof canvas.toDataURL === 'function') {
    try {
      // Local-only visual context for multimodal Ollama models.
      snapshot.visionImage = canvas.toDataURL('image/jpeg', 0.58);
    } catch {
      snapshot.visionImage = null;
    }
  }
  return snapshot;
}

function setLivingMood(nextMood, intensity = 0.85, triggerVisual = false) {
  const finalMood = mind.setEmotion(nextMood || 'neutral', intensity, brain.memory.grudge);
  character.setMood(finalMood, triggerVisual);
  brain.memory.mood = finalMood;
  updateHUD();
  return finalMood;
}

function updateHUD() {
  const m = brain.memory;
  const mood = character.getMood();
  charNameLabel.textContent = m.name || '???';
  moodLabel.textContent = MOOD_PT[mood] || mood;
  moodDot.dataset.mood = mood;
  providerBadge.textContent = PROVIDER_LABELS[brain.settings.provider] || 'Offline';
}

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

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// --- Living Autonomous Cognitive Director (Faithful to Moopy's "counting things.") ---
// Combines zero-cost local MindEngine (curiosity projects, mood inertia, counting, stacking)
// with smart quota-safe LLM thought pulses (Gemini / OpenAI / Ollama / Offline).
let autonomyCooldown = 3.8;
let isBusyTalking = false;
let isDeliveringLetter = false;
let activeThinkingPulseSeq = 0;
let lastSpontaneousSpeechAt = 0;
let activeSequenceId = 0;
let thoughtPulseSeq = 0;
let activeCountDisruptionHandler = null;
let lastCountDisruptedAt = 0;
let blockReleaseSeq = 0;
let recentPokeCount = 0;
let lastPokeAt = 0;
let tttMoveInFlight = false;
let tttRecoveryTimer = 0;
let activeTargetPropId = null;
let autonomyDecisionInFlight = false;

// Track viewer presence so cloud API pulses automatically pause when user steps away!
['pointerdown', 'keydown', 'wheel'].forEach((evt) => {
  window.addEventListener(evt, () => mind.markUserActivity(), { passive: true });
});

function cancelLivingSequence(dropItem = true, standUp = true) {
  activeSequenceId += 1;
  thoughtPulseSeq += 1;
  activeCountDisruptionHandler = null;
  activeTargetPropId = null;
  tttMoveInFlight = false;
  chasingBallId = null;
  chaseGoalX = Infinity;
  chaseGoalZ = Infinity;
  chaseStartedAt = 0;
  chaseDistanceTravelled = 0;
  chaseLastX = null;
  chaseLastZ = null;
  character.stopMoving();
  character.setDrawing(false);
  world.cancelEaselDrawing();
  if (standUp) {
    character.setSitting(false);
  }
  if (dropItem) {
    dropHeldItem(0.35);
    character.setHoldingItem(null);
  }
  character.setPeekingDown(false);
  character.setHandsTucked(false);
  character.setWatchTarget(null);
  character.setSpeedMultiplier(1.0);
  world.setMailboxDoorOpen(false);
}

/**
 * Picks a natural, tight approach spot so her floating hands physically reach the prop!
 * - Mailbox: directly in front of the hinged door
 * - Other props / balls / blocks: nearest unobstructed side from her current position
 */
function getApproachSpot(prop) {
  const charPos = character.getPosition();
  const standDist = prop.isBall
    ? 0.66
    : prop.isBlock
      ? prop.radius + 0.48
      : prop.radius + 0.44;

  let dirX;
  let dirZ;

  if (prop.frontDir) {
    dirX = prop.frontDir.x;
    dirZ = prop.frontDir.z;
  } else {
    const dx = charPos.x - prop.x;
    const dz = charPos.z - prop.z;
    const len = Math.hypot(dx, dz);
    if (len > 0.12) {
      dirX = dx / len;
      dirZ = dz / len;
    } else {
      const toCenterLen = Math.hypot(-prop.x, -prop.z) || 1;
      dirX = -prop.x / toCenterLen;
      dirZ = -prop.z / toCenterLen;
    }
  }

  let tx = prop.x + dirX * standDist;
  let tz = prop.z + dirZ * standDist;

  // If approaching a perimeter rock from outside would hit the rim, pull cleanly inward toward center
  const maxR = world.platformRadius - 1.15;
  if (Math.hypot(tx, tz) > maxR) {
    const cLen = Math.hypot(-prop.x, -prop.z) || 1;
    tx = prop.x + (-prop.x / cLen) * standDist;
    tz = prop.z + (-prop.z / cLen) * standDist;
  }

  return { x: tx, z: tz };
}

function maybeRarePropMutter(prop, seq, allowSpeech = true) {
  if (!allowSpeech) return;
  const nowSec = performance.now() / 1000;
  if (speechTimer > 0 || nowSec - lastSpontaneousSpeechAt < 20 || Math.random() >= 0.22) return;

  setTimeout(() => {
    if (seq !== activeSequenceId || isBusyTalking || isDeliveringLetter) return;
    const mutter = brain.getRarePropMutter(prop);
    lastSpontaneousSpeechAt = performance.now() / 1000;
    const mutterMood = mutter.emotion || 'neutral';
    const activeMood =
      mutterMood !== 'neutral' || mind.mood === 'neutral'
        ? setLivingMood(mutterMood, mutterMood === 'neutral' ? 0 : 0.78, false)
        : mind.mood;
    if (mutter.marker && mutter.marker !== 'cloud') character.showComicMarker(mutter.marker, 2.4);
    if (mutter.text && !mutter.silent) {
      say(mutter.text, { mood: activeMood, duration: 4.5, recordInHistory: true });
    }
  }, 550);
}

function getSurfaceApproachSpot(surface) {
  const charPos = character.getPosition();
  const px = surface.placeX ?? surface.x;
  const pz = surface.placeZ ?? surface.z;

  let dirX;
  let dirZ;
  let standDist;

  if (surface.kind === 'bench' && surface.propEntry?.frontDir) {
    dirX = surface.propEntry.frontDir.x;
    dirZ = surface.propEntry.frontDir.z;
    standDist = 0.88;
  } else if (surface.kind === 'mailbox' && surface.propEntry?.frontDir) {
    dirX = surface.propEntry.frontDir.x;
    dirZ = surface.propEntry.frontDir.z;
    standDist = 0.84;
  } else {
    standDist =
      surface.kind === 'block'
        ? (surface.halfW || 0.23) + 0.54
        : (surface.radius || 0.30) + 0.56;
    const dx = charPos.x - px;
    const dz = charPos.z - pz;
    const len = Math.hypot(dx, dz);
    if (len > 0.12) {
      dirX = dx / len;
      dirZ = dz / len;
    } else {
      const cLen = Math.hypot(-px, -pz) || 1;
      dirX = -px / cLen;
      dirZ = -pz / cLen;
    }
  }

  let tx = px + dirX * standDist;
  let tz = pz + dirZ * standDist;
  const maxR = world.platformRadius - 1.15;
  if (Math.hypot(tx, tz) > maxR) {
    const cLen = Math.hypot(-px, -pz) || 1;
    tx = px + (-px / cLen) * standDist;
    tz = pz + (-pz / cLen) * standDist;
  }
  return { x: tx, z: tz };
}

function pickTargetPlaceableSurface({ forType = 'ball', excludeId = null, preferredKind = null } = {}) {
  const candidates = world.getPlaceableSurfaces({ forType, excludeId, maxTopY: 1.56 });
  if (candidates.length === 0) return null;
  if (preferredKind) {
    const filtered = candidates.filter((c) => c.kind === preferredKind);
    if (filtered.length > 0) {
      return filtered[Math.floor(Math.random() * filtered.length)];
    }
  }
  // Prefer blocks, wooden bench, and mailbox over perimeter rocks for great visual readability!
  const prime = candidates.filter((c) => c.kind === 'block' || c.kind === 'bench' || c.kind === 'mailbox');
  const pool = prime.length > 0 && Math.random() < 0.85 ? prime : candidates;
  return pool[Math.floor(Math.random() * pool.length)];
}

/**
 * Guides the character holding a ball to a target elevated surface (block, bench, or broad rock),
 * adapts dynamically if the target moves or is removed mid-walk, aligns hands to exact surface top Y,
 * releases gently, and verifies whether the ball balanced cleanly!
 */
function placeHeldBallOntoSurface(ballId, initialSurface, seq, options = {}) {
  const { preferredKind = null, requestedByUser = false, onDone = null } = options;
  if (seq !== activeSequenceId || heldBallId !== ballId) return;

  const targetSurface =
    initialSurface && world.hasProp(initialSurface.id)
      ? initialSurface
      : pickTargetPlaceableSurface({ forType: 'ball', excludeId: ballId, preferredKind });

  if (!targetSurface) {
    dropHeldBall(0.25);
    if (onDone) onDone(false, null);
    return;
  }

  activeTargetPropId = targetSurface.id;
  const spot = getSurfaceApproachSpot(targetSurface);
  setLivingMood('focused', 0.85, false);
  character.setSpeedMultiplier(0.84);
  character.setWatchTarget({ x: targetSurface.placeX, y: targetSurface.topY + 0.18, z: targetSurface.placeZ });

  character.walkTo(spot.x, spot.z, () => {
    if (seq !== activeSequenceId || heldBallId !== ballId) return;
    character.setSpeedMultiplier(1.0);

    // Re-resolve live surface geometry after walking (adapts dynamically if block moved or was removed!)
    const liveSurfaces = world.getPlaceableSurfaces({ forType: 'ball', excludeId: ballId, maxTopY: 1.56 });
    let liveSurf = liveSurfaces.find((s) => s.id === targetSurface.id) || null;
    if (!liveSurf) {
      // Target vanished or got stacked over mid-walk -> dynamically adapt to another open surface!
      liveSurf = pickTargetPlaceableSurface({ forType: 'ball', excludeId: ballId, preferredKind });
      if (liveSurf && Math.hypot((liveSurf.placeX ?? liveSurf.x) - character.getPosition().x, (liveSurf.placeZ ?? liveSurf.z) - character.getPosition().z) > 1.35) {
        placeHeldBallOntoSurface(ballId, liveSurf, seq, { preferredKind, requestedByUser, onDone });
        return;
      }
    }

    if (!liveSurf) {
      dropHeldBall(0.22);
      setLivingMood('confused', 0.82, false);
      if (requestedByUser && !isBusyTalking) {
        say('ué... não achei mais onde colocar.', { mood: 'confused', duration: 3.4, recordInHistory: true });
      }
      if (onDone) onDone(false, null);
      return;
    }

    const px = liveSurf.placeX ?? liveSurf.x;
    const pz = liveSurf.placeZ ?? liveSurf.z;
    const ballState = world.getBallState(ballId);
    if (!ballState) {
      heldBallId = null;
      character.setHoldingItem(null);
      if (onDone) onDone(false, null);
      return;
    }

    character.lookAt(px, pz);
    character.setWatchTarget({ x: px, y: liveSurf.topY + ballState.r, z: pz });

    setTimeout(() => {
      if (seq !== activeSequenceId || heldBallId !== ballId) return;
      const curBall = world.getBallState(ballId);
      const curSurf = world.getSupportSurfaces().find((s) => s.id === liveSurf.id);
      if (!curBall || !curSurf) {
        if (curBall) dropHeldBall(0.2);
        if (onDone) onDone(false, null);
        return;
      }

      const finalPlaceX = liveSurf.kind === 'bench' ? px : curSurf.placeX;
      const finalPlaceZ = liveSurf.kind === 'bench' ? pz : curSurf.placeZ;
      const targetBallY = curSurf.topY + curBall.r;

      // Exact height-aligned two-hand reach onto the target surface top (with cute hop stretch for tall mailbox!)
      if (targetBallY > 1.35) {
        character.hop();
      }
      character.reachOut({
        height: targetBallY > 0.86 ? 'high' : targetBallY < 0.42 ? 'low' : 'mid',
        targetY: targetBallY,
        hands: 'both',
        duration: 0.68,
      });

      setTimeout(() => {
        if (seq !== activeSequenceId || heldBallId !== ballId) return;
        const releaseBallState = world.getBallState(ballId);
        if (!releaseBallState || !world.hasProp(curSurf.id)) {
          if (releaseBallState) dropHeldBall(0.2);
          if (onDone) onDone(false, null);
          return;
        }

        // Smoothly guide ball directly above exact resting point & release with zero clip!
        world.setBallHeld(
          ballId,
          { x: finalPlaceX, y: targetBallY + 0.016, z: finalPlaceZ },
          'character'
        );
        heldBallId = null;
        activeTargetPropId = null;
        character.setHoldingItem(null);
        world.releaseBall(ballId, 0, -0.04, 0, { gentleSnap: true });
        voice.playChime('pop');
        watchingBallId = ballId;
        watchClearTimer = 2.4;
        saveBallsTimer = 2.0;

        // Observe whether it settled stably on top of the surface!
        setTimeout(() => {
          if (seq !== activeSequenceId) return;
          const settledBall = world.getBallState(ballId);
          const balanced =
            Boolean(settledBall) &&
            !settledBall.held &&
            (settledBall.restingOn === curSurf.id || settledBall.y >= curSurf.topY + settledBall.r - 0.04);

          if (balanced) {
            mind.observeEvent('she_balanced_ball', `ela equilibrou a bola em cima de ${curSurf.label}`, {
              surfaceId: curSurf.id,
              surfaceLabel: curSurf.label,
            });
            setLivingMood('happy', 0.90, true);
            character.curiousNod();
            character.lookAt(world.camera.position.x, world.camera.position.z);
            if (requestedByUser && !isBusyTalking && !isActivelyTypingSpeech()) {
              const okLines = ['pronto. ficou direitinho.', 'equilibrou. olha.', 'ficou em cima sem cair.'];
              say(okLines[Math.floor(Math.random() * okLines.length)], {
                mood: 'happy',
                duration: 3.8,
                recordInHistory: true,
              });
            }
          } else {
            mind.observeEvent('she_dropped_ball', 'a bola escorregou quando ela tentou equilibrar');
            setLivingMood('flustered', 0.84, true);
            if (requestedByUser && !isBusyTalking && !isActivelyTypingSpeech()) {
              say('escorregou... quase ficou.', { mood: 'flustered', duration: 3.4, recordInHistory: true });
            }
          }
          if (onDone) onDone(balanced, curSurf);
        }, 560);
      }, 210);
    }, 340);
  });
}

function runPlaceBallOnSurfaceProject(seq, options = {}) {
  const { preferredKind = null, requestedByUser = false } = options;
  if (seq !== activeSequenceId || isBusyTalking || isDeliveringLetter || brain.memory.grudge >= 3) return;

  const freeBalls = world.getBalls().filter((b) => !b.held);
  if (freeBalls.length === 0) {
    mind.completeProject('place_ball_on_surface');
    if (requestedByUser) {
      say('não tem nenhuma bola aqui. usa /bola.', { mood: 'confused', duration: 3.4, recordInHistory: true });
    }
    return;
  }

  // Prefer a ball on the floor (or one not already on the requested surface kind)
  const groundBalls = freeBalls.filter((b) => !b.restingOn || (preferredKind && b.restingOn !== preferredKind));
  const pool = groundBalls.length > 0 ? groundBalls : freeBalls;
  const charPos = character.getPosition();
  const chosenBall = [...pool].sort(
    (a, b) => Math.hypot(a.x - charPos.x, a.z - charPos.z) - Math.hypot(b.x - charPos.x, b.z - charPos.z)
  )[0];

  const targetSurface = pickTargetPlaceableSurface({
    forType: 'ball',
    excludeId: chosenBall.id,
    preferredKind,
  });
  if (!targetSurface) {
    mind.completeProject('place_ball_on_surface');
    if (requestedByUser) {
      say('não achei nenhum lugar livre pra apoiar a bola.', { mood: 'confused', duration: 3.6, recordInHistory: true });
    }
    return;
  }

  mind.currentProject = 'place_ball_on_surface';
  setLivingMood('focused', 0.82, false);
  autonomyCooldown = 14;
  walkToProp(chosenBall.propEntry, true, null, {
    allowSpeech: false,
    forceAction: 'place_on_surface',
    targetSurface,
    preferredKind,
    requestedByUser,
    onPlaceComplete: (balanced) => {
      mind.completeProject('place_ball_on_surface');
      autonomyCooldown = 6.5 + Math.random() * 3.5;
      if (!requestedByUser && seq === activeSequenceId && !isBusyTalking && !isDeliveringLetter && brain.memory.grudge < 3) {
        triggerAutonomousThoughtPulse(
          {
            type: balanced ? 'she_balanced_ball' : 'she_dropped_ball',
            summary: balanced
              ? `ela equilibrou a bola em cima de ${targetSurface.label}`
              : 'a bola escorregou quando ela tentou colocar em cima',
            meta: { surfaceLabel: targetSurface.label },
          },
          seq,
          { highSignal: balanced, allowLocalFallback: true, localChance: 0.72 }
        );
      }
    },
  });
}

/**
 * Tactile, synced interaction with a ball right in front of her:
 * - Pick up & carefully balance ON TOP of a block, wooden bench, or broad rock!
 * - OR pick up & cradle between both floating hands, carry a few steps, then gently toss!
 * - OR cute boot kick across the platform (synced to boot contact!)
 * - OR gentle low right-hand roll/tap (synced to hand contact!)
 */
function performBallInteraction(prop, seq, options = {}) {
  const {
    allowSpeech = true,
    forceAction = null,
    kickTowardCamera = false,
    targetSurface = null,
    preferredKind = null,
    requestedByUser = false,
    onPlaceComplete = null,
  } = options;
  const b = world.getBallState(prop.id);
  if (!b || b.held) return;

  const charPos = character.getPosition();
  if (Math.hypot(b.x - charPos.x, b.z - charPos.z) > 1.38) return;

  character.lookAt(b.x, b.z);
  character.setWatchTarget({ x: b.x, y: b.y, z: b.z });
  character.setHandsTucked(true);
  character.setPeekingDown(b.y < 0.36);

  const pauseMs = forceAction ? 360 : 680;

  setTimeout(() => {
    if (seq !== activeSequenceId || isBusyTalking || isDeliveringLetter) return;
    const liveBall = world.getBallState(prop.id);
    if (!liveBall || liveBall.held) {
      character.setPeekingDown(false);
      character.setHandsTucked(false);
      character.setWatchTarget(null);
      return;
    }

    // Re-check proximity so she NEVER telekinetically kicks a ball that rolled away!
    const curPos = character.getPosition();
    if (Math.hypot(liveBall.x - curPos.x, liveBall.z - curPos.z) > 1.42) {
      character.setPeekingDown(false);
      character.setHandsTucked(false);
      character.setWatchTarget(null);
      return;
    }

    character.lookAt(liveBall.x, liveBall.z);
    character.setPeekingDown(false);
    character.setHandsTucked(false);

    const hasPlaceableSurface = world.getPlaceableSurfaces({ forType: 'ball', excludeId: liveBall.id }).length > 0;
    const roll = Math.random();
    const action =
      forceAction ||
      (hasPlaceableSurface && !liveBall.restingOn && roll < 0.34
        ? 'place_on_surface'
        : roll < 0.62
          ? 'carry'
          : roll < 0.84
            ? 'kick'
            : 'tap');

    if (action === 'carry' || action === 'place_on_surface') {
      // Pick up cleanly at exact ball height with BOTH floating hands!
      character.reachOut({
        height: liveBall.y > 0.75 ? 'high' : liveBall.y > 0.40 ? 'mid' : 'low',
        targetY: liveBall.y,
        hands: 'both',
        duration: 0.60,
      });
      setTimeout(() => {
        if (seq !== activeSequenceId || isBusyTalking || isDeliveringLetter) return;
        const pickBall = world.getBallState(prop.id);
        if (!pickBall || pickBall.held) return;

        heldBallId = pickBall.id;
        character.setHoldingBall(true);
        character.setWatchTarget(null);
        character.getHoldAnchorWorldPos(holdAnchorVec);
        world.setBallHeld(pickBall.id, holdAnchorVec, 'character');
        voice.playChime('pop');

        if (action === 'place_on_surface') {
          placeHeldBallOntoSurface(pickBall.id, targetSurface, seq, {
            preferredKind,
            requestedByUser,
            onDone: onPlaceComplete,
          });
          return;
        }

        // Carry it calmly to a new open spot on the platform
        const carryAngle = Math.random() * Math.PI * 2;
        const carryDist = 2.0 + Math.random() * 2.2;
        let destX = curPos.x + Math.cos(carryAngle) * carryDist;
        let destZ = curPos.z + Math.sin(carryAngle) * carryDist;
        const maxR = world.platformRadius - 2.0;
        const dLen = Math.hypot(destX, destZ);
        if (dLen > maxR) {
          destX = (destX / dLen) * maxR;
          destZ = (destZ / dLen) * maxR;
        }

        character.setSpeedMultiplier(0.84);
        character.walkTo(destX, destZ, () => {
          if (seq !== activeSequenceId || heldBallId !== pickBall.id) return;
          character.setSpeedMultiplier(1.0);
          // Turn vaguely toward the camera or center before gently tossing it down
          const lookX = Math.random() < 0.55 ? world.camera.position.x * 0.45 : 0;
          const lookZ = Math.random() < 0.55 ? world.camera.position.z * 0.45 : 0;
          character.lookAt(lookX, lookZ);

          setTimeout(() => {
            if (seq !== activeSequenceId || heldBallId !== pickBall.id) return;
            character.reachOut({ height: 'mid', hands: 'both', duration: 0.54 });
            setTimeout(() => {
              if (seq !== activeSequenceId || heldBallId !== pickBall.id) return;
              const yaw = character.getYaw();
              const tossSpeed = 2.5 + Math.random() * 1.4;
              heldBallId = null;
              character.setHoldingBall(false);
              world.releaseBall(
                pickBall.id,
                Math.sin(yaw) * tossSpeed,
                1.85,
                Math.cos(yaw) * tossSpeed,
                { gentleSnap: false }
              );
              voice.playChime('kick');
              watchingBallId = pickBall.id;
              watchClearTimer = 2.8;
              saveBallsTimer = 2.5;
              maybeRarePropMutter(prop, seq, allowSpeech);
            }, 170);
          }, 420);
        });
      }, 200);
    } else if (action === 'kick') {
      // Cute boot kick (or elevated hand-push if the ball is perched on a surface!)
      if (liveBall.y > 0.42) {
        character.reachOut({ targetY: liveBall.y, hands: 'right', duration: 0.62 });
      } else {
        character.kickPose();
      }
      setTimeout(() => {
        if (seq !== activeSequenceId || isBusyTalking || isDeliveringLetter) return;
        const kickTarget = world.getBallState(prop.id);
        if (!kickTarget || kickTarget.held) return;
        const cPos = character.getPosition();
        if (Math.hypot(kickTarget.x - cPos.x, kickTarget.z - cPos.z) > 1.45) return;

        // Kick toward camera if requested, or away into open space!
        let dirX;
        let dirZ;
        if (kickTowardCamera) {
          dirX = world.camera.position.x * 0.45 - kickTarget.x;
          dirZ = world.camera.position.z * 0.45 - kickTarget.z;
        } else {
          dirX = kickTarget.x - cPos.x;
          dirZ = kickTarget.z - cPos.z;
        }
        const dLen = Math.hypot(dirX, dirZ) || 1;
        dirX /= dLen;
        dirZ /= dLen;
        const spread = kickTowardCamera ? (Math.random() - 0.5) * 0.28 : (Math.random() - 0.5) * 0.65;
        const cs = Math.cos(spread);
        const sn = Math.sin(spread);
        const fx = dirX * cs - dirZ * sn;
        const fz = dirX * sn + dirZ * cs;
        const speed = kickTowardCamera ? 4.2 + Math.random() * 1.0 : 3.2 + Math.random() * 1.2;

        world.kickBall(kickTarget.id, fx * speed, 2.35, fz * speed);
        world.showGroundRipple(kickTarget.x, kickTarget.z);
        voice.playChime('kick');
        watchingBallId = kickTarget.id;
        watchClearTimer = 3.0;
        saveBallsTimer = 2.5;
        maybeRarePropMutter(prop, seq, allowSpeech);
      }, 170);
    } else {
      // Gentle right-hand height-synced tap rolling the ball across the floor/surface!
      character.reachOut({
        height: liveBall.y > 0.42 ? 'mid' : 'low',
        targetY: liveBall.y,
        hands: 'right',
        duration: 0.64,
      });
      setTimeout(() => {
        if (seq !== activeSequenceId || isBusyTalking || isDeliveringLetter) return;
        const tapTarget = world.getBallState(prop.id);
        if (!tapTarget || tapTarget.held) return;
        const cPos = character.getPosition();
        if (Math.hypot(tapTarget.x - cPos.x, tapTarget.z - cPos.z) > 1.45) return;

        let dirX = tapTarget.x - cPos.x;
        let dirZ = tapTarget.z - cPos.z;
        const dLen = Math.hypot(dirX, dirZ) || 1;
        dirX /= dLen;
        dirZ /= dLen;
        const speed = 2.0 + Math.random() * 0.9;

        world.kickBall(tapTarget.id, dirX * speed, 0.9, dirZ * speed);
        voice.playChime('bounce');
        watchingBallId = tapTarget.id;
        watchClearTimer = 2.6;
        saveBallsTimer = 2.5;
        maybeRarePropMutter(prop, seq, allowSpeech);
      }, 210);
    }
  }, pauseMs);
}

/**
 * Tactile, synced interaction with an individual 3D block:
 * - Pick up between both floating hands & STACK cleanly on top of another block!
 * - OR pick up, carry calmly to a new spot on the platform, and set it down!
 * - OR playfully nudge/poke the block (flinching > < if she knocks a stacked block off!)
 */
function performBlockInteraction(prop, seq, options = {}) {
  const {
    allowSpeech = true,
    preferCarry = false,
    forceAction = null,
    onStackComplete = null,
    onCarryComplete = null,
  } = options;
  const topBlock = world.getTopBlockOfStack(prop.id);
  if (!topBlock || topBlock.held) return;

  const charPos = character.getPosition();
  if (Math.hypot(topBlock.x - charPos.x, topBlock.z - charPos.z) > 1.55) return;

  character.lookAt(topBlock.x, topBlock.z);
  character.setWatchTarget({ x: topBlock.x, y: topBlock.y, z: topBlock.z });
  character.setHandsTucked(true);
  character.setPeekingDown(topBlock.y < 0.42);

  const pauseMs = forceAction ? 360 : 760;

  setTimeout(() => {
    if (seq !== activeSequenceId || isBusyTalking || isDeliveringLetter) return;
    const liveBlk = forceAction === 'knock' ? world.getBlockState(prop.id) || world.getTopBlockOfStack(prop.id) : world.getTopBlockOfStack(prop.id);
    if (!liveBlk || liveBlk.held) {
      character.setPeekingDown(false);
      character.setHandsTucked(false);
      character.setWatchTarget(null);
      return;
    }

    const curPos = character.getPosition();
    if (Math.hypot(liveBlk.x - curPos.x, liveBlk.z - curPos.z) > 1.65) {
      character.setPeekingDown(false);
      character.setHandsTucked(false);
      character.setWatchTarget(null);
      return;
    }

    character.lookAt(liveBlk.x, liveBlk.z);
    character.setPeekingDown(false);
    character.setHandsTucked(false);

    const otherBlocks = world.getBlocks().filter((b) => b.id !== liveBlk.id && !b.held);
    const reachH = liveBlk.y > 0.45 ? 'mid' : 'low';
    const roll = Math.random();
    const action =
      forceAction ||
      (preferCarry
        ? otherBlocks.length > 0 && Math.random() < 0.55
          ? 'stack'
          : 'carry'
        : roll < 0.45 && otherBlocks.length > 0
          ? 'stack'
          : roll < 0.80
            ? 'carry'
            : 'poke');

    if (action === 'stack' || action === 'carry' || action === 'bring' || action === 'gather_mailbox') {
      // Reach with BOTH floating hands to the cube's exact height and lift it cleanly!
      character.reachOut({ height: reachH, targetY: liveBlk.y, hands: 'both', duration: 0.64 });
      setTimeout(() => {
        if (seq !== activeSequenceId || isBusyTalking || isDeliveringLetter) return;
        const pickBlk = world.getBlockState(liveBlk.id);
        if (!pickBlk || pickBlk.held) return;

        heldBlockId = pickBlk.id;
        character.setHoldingItem('block');
        character.setWatchTarget(null);
        character.getHoldAnchorWorldPos(holdAnchorVec);
        world.setBlockHeld(pickBlk.id, 'character', holdAnchorVec, character.getYaw());
        voice.playChime('pop');

        if (action === 'stack') {
          // Prefer completing an existing 2-high stack into a 3-high tower, else pick any free ground block
          const candidates = world
            .getBlocks()
            .filter((b) => b.id !== pickBlk.id && !b.held)
            .map((b) => world.getTopBlockOfStack(b.id))
            .filter((b, idx, arr) => b && b.id !== pickBlk.id && !b.held && arr.findIndex((x) => x?.id === b.id) === idx);
          const stackable = candidates.filter((b) => b.y < 0.95);
          const taller = stackable.filter((b) => b.y > (b.halfS || 0.23) + 0.16);
          const pool = taller.length > 0 ? taller : stackable.length > 0 ? stackable : candidates;
          const targetBlk = pool[Math.floor(Math.random() * pool.length)] || null;

          if (targetBlk) {
            activeTargetPropId = targetBlk.id;
            const spot = getApproachSpot(targetBlk.propEntry);
            character.setSpeedMultiplier(0.84);
            character.walkTo(spot.x, spot.z, () => {
              if (seq !== activeSequenceId || heldBlockId !== pickBlk.id) return;
              character.setSpeedMultiplier(1.0);
              const destTop = world.getTopBlockOfStack(targetBlk.id);
              if (!destTop || destTop.held || destTop.id === pickBlk.id) {
                dropHeldBlock(0.3);
                if (mind.currentProject === 'build_tower') mind.completeProject(null);
                return;
              }
              character.lookAt(destTop.x, destTop.z);
              character.setWatchTarget({ x: destTop.x, y: destTop.y + 0.35, z: destTop.z });

              setTimeout(() => {
                if (seq !== activeSequenceId || heldBlockId !== pickBlk.id) return;
                const placeH = destTop.y > 0.5 ? 'high' : 'mid';
                const targetStackY = destTop.y + destTop.halfS + pickBlk.halfS;
                character.reachOut({ height: placeH, targetY: targetStackY, hands: 'both', duration: 0.62 });
                setTimeout(() => {
                  if (seq !== activeSequenceId || heldBlockId !== pickBlk.id) return;
                  const liveDest = world.getTopBlockOfStack(targetBlk.id);
                  if (liveDest && !liveDest.held && liveDest.id !== pickBlk.id) {
                    const tinyOffX = (Math.random() - 0.5) * 0.06;
                    const tinyOffZ = (Math.random() - 0.5) * 0.06;
                    world.setBlockHeld(
                      pickBlk.id,
                      'character',
                      {
                        x: liveDest.x + tinyOffX,
                        y: liveDest.y + liveDest.halfS + pickBlk.halfS + 0.08,
                        z: liveDest.z + tinyOffZ,
                      },
                      character.getYaw() + (Math.random() - 0.5) * 0.3
                    );
                    heldBlockId = null;
                    character.setHoldingItem(null);
                    world.releaseBlock(pickBlk.id, 0, -0.15, 0, 0);
                    voice.playChime('pop');
                    watchingBlockId = pickBlk.id;
                    watchClearTimer = 2.2;
                    if (onStackComplete) {
                      setTimeout(() => {
                        if (seq === activeSequenceId) onStackComplete();
                      }, 420);
                    } else {
                      setTimeout(() => {
                        if (seq !== activeSequenceId) return;
                        const snap = getSceneContext();
                        if (snap.maxTowerHeight >= 2) {
                          mind.observeEvent('she_built_tower', `ela empilhou os blocos (altura ${snap.maxTowerHeight})`, {
                            height: snap.maxTowerHeight,
                          });
                        }
                        maybeRarePropMutter(prop, seq, allowSpeech);
                      }, 420);
                    }
                  } else {
                    dropHeldBlock(0.25);
                    if (mind.currentProject === 'build_tower') mind.completeProject(null);
                  }
                }, 200);
              }, 380);
            });
            return;
          }
        }

        // Carry it calmly to a new open spot (open front-side near mailbox, near camera, or open floor!)
        let destX;
        let destZ;
        if (action === 'gather_mailbox') {
          const mb = world.props.find((p) => p.id === 'mailbox');
          if (mb) {
            // Place cleanly on the open inward side beside the mailbox (never behind/into the post!)
            const baseAng = mb.frontDir ? Math.atan2(mb.frontDir.z, mb.frontDir.x) : 0.55;
            const sideSign = Math.random() < 0.5 ? 1 : -1;
            const otherBlks = world.getBlocks().filter((b) => b.id !== pickBlk.id && !b.held);
            let chosenX = mb.x + Math.cos(baseAng + sideSign * 0.72) * 1.65;
            let chosenZ = mb.z + Math.sin(baseAng + sideSign * 0.72) * 1.65;
            const candidateOffsets = [0.68, -0.68, 1.05, -1.05, 0.32];
            for (const off of candidateOffsets) {
              const dist = 1.55 + Math.random() * 0.35;
              const cx = mb.x + Math.cos(baseAng + off * sideSign) * dist;
              const cz = mb.z + Math.sin(baseAng + off * sideSign) * dist;
              const tooClose = otherBlks.some((ob) => Math.hypot(ob.x - cx, ob.z - cz) < 0.85);
              if (!tooClose) {
                chosenX = cx;
                chosenZ = cz;
                break;
              }
            }
            destX = chosenX;
            destZ = chosenZ;
          } else {
            destX = -2.2;
            destZ = -1.4;
          }
        } else if (action === 'bring') {
          const camX = world.camera.position.x;
          const camZ = world.camera.position.z;
          const camLen = Math.hypot(camX, camZ) || 1;
          destX = (camX / camLen) * Math.min(3.0, world.platformRadius - 2.4);
          destZ = (camZ / camLen) * Math.min(3.0, world.platformRadius - 2.4);
        } else if (Math.random() < 0.45) {
          destX = (Math.random() - 0.5) * 3.2;
          destZ = (Math.random() - 0.5) * 3.2;
        } else {
          const carryA = Math.random() * Math.PI * 2;
          const carryD = 1.9 + Math.random() * 2.2;
          destX = curPos.x + Math.cos(carryA) * carryD;
          destZ = curPos.z + Math.sin(carryA) * carryD;
        }
        const maxR = world.platformRadius - 2.2;
        const dLen = Math.hypot(destX, destZ);
        if (dLen > maxR) {
          destX = (destX / dLen) * maxR;
          destZ = (destZ / dLen) * maxR;
        }

        character.setSpeedMultiplier(0.84);
        character.walkTo(destX, destZ, () => {
          if (seq !== activeSequenceId || heldBlockId !== pickBlk.id) return;
          character.setSpeedMultiplier(1.0);
          if (action === 'gather_mailbox') {
            // Face gently toward the open center instead of pushing the block back into the mailbox post!
            character.lookAt(0, 0);
          } else {
            character.lookAt(world.camera.position.x, world.camera.position.z);
          }

          setTimeout(() => {
            if (seq !== activeSequenceId || heldBlockId !== pickBlk.id) return;
            character.reachOut({ height: 'low', hands: 'both', duration: 0.62 });
            setTimeout(() => {
              if (seq !== activeSequenceId || heldBlockId !== pickBlk.id) return;
              const yaw = character.getYaw();
              heldBlockId = null;
              character.setHoldingItem(null);
              const pushSpeed = action === 'gather_mailbox' ? 0.08 : 0.38;
              world.releaseBlock(
                pickBlk.id,
                Math.sin(yaw) * pushSpeed,
                0.08,
                Math.cos(yaw) * pushSpeed,
                (Math.random() - 0.5) * 0.4
              );
              voice.playChime('pop');
              watchingBlockId = pickBlk.id;
              watchClearTimer = 2.0;
              if (onCarryComplete) {
                setTimeout(() => {
                  if (seq === activeSequenceId) onCarryComplete();
                }, 420);
              } else {
                maybeRarePropMutter(prop, seq, allowSpeech);
              }
            }, 210);
          }, 380);
        });
      }, 210);
    } else if (action === 'knock') {
      // Deliberate two-hand push knocking the block / tower over!
      character.reachOut({ height: reachH, hands: 'both', duration: 0.66 });
      setTimeout(() => {
        if (seq !== activeSequenceId || isBusyTalking || isDeliveringLetter) return;
        const curBlk = world.getBlockState(liveBlk.id);
        if (!curBlk || curBlk.held) return;

        let dx = curBlk.x - curPos.x;
        let dz = curBlk.z - curPos.z;
        const dLen = Math.hypot(dx, dz) || 1;
        dx /= dLen;
        dz /= dLen;

        for (const blk of world.getBlocks()) {
          if (blk.held) continue;
          if (Math.hypot(blk.x - curBlk.x, blk.z - curBlk.z) < 0.72) {
            const spreadA = (Math.random() - 0.5) * 0.75;
            const cs = Math.cos(spreadA);
            const sn = Math.sin(spreadA);
            const fx = dx * cs - dz * sn;
            const fz = dx * sn + dz * cs;
            const power = 2.6 + Math.random() * 1.4;
            world.nudgeBlock(blk.id, fx * power, 2.0 + Math.random() * 0.8, fz * power, (Math.random() < 0.5 ? 1 : -1) * 4.5);
          }
        }
        world.showGroundRipple(curBlk.x, curBlk.z);
        voice.playChime('kick');
        mind.observeEvent('she_knocked_blocks', 'ela derrubou os blocos');
        watchingBlockId = curBlk.id;
        watchClearTimer = 2.5;
      }, 210);
    } else {
      // Playful right-hand poke/nudge!
      const wasStacked = liveBlk.y > liveBlk.halfS + 0.15;
      character.reachOut({ height: reachH, hands: 'right', duration: 0.68 });
      setTimeout(() => {
        if (seq !== activeSequenceId || isBusyTalking || isDeliveringLetter) return;
        const curBlk = world.getBlockState(liveBlk.id);
        if (!curBlk || curBlk.held) return;

        let dx = curBlk.x - curPos.x;
        let dz = curBlk.z - curPos.z;
        const dLen = Math.hypot(dx, dz) || 1;
        dx /= dLen;
        dz /= dLen;

        world.nudgeBlock(
          curBlk.id,
          dx * (wasStacked ? 1.5 : 1.0),
          wasStacked ? 1.55 : 1.1,
          dz * (wasStacked ? 1.5 : 1.0),
          (Math.random() < 0.5 ? 1 : -1) * 3.0
        );
        voice.playChime('pop');
        watchingBlockId = curBlk.id;
        watchClearTimer = 2.2;

        // Cute flustered (> < + sweat) cringe if she accidentally knocks a stacked cube off!
        if (wasStacked && Math.random() < 0.55) {
          setLivingMood('flustered', 0.85, true);
          return;
        }
        maybeRarePropMutter(prop, seq, allowSpeech);
      }, 220);
    }
  }, pauseMs);
}

/**
 * Contact-synced tactile interaction with scene props:
 * - Orb: reaches UP -> floats & pulses ink ring, head tracks orb upward!
 * - Blocks: picks up, carries, stacks on top of another block, or nudges!
 * - Mailbox: reaches UP -> swings hinged front door OPEN, peeks inside, closes!
 * - Rocks: leans down & pushes with both hands -> heavy tiny shudder!
 */
function performPropInteraction(prop, seq, options = {}) {
  const { allowSpeech = true } = options;
  if (prop.isBall) {
    performBallInteraction(prop, seq, options);
    return;
  }
  if (prop.isBlock) {
    performBlockInteraction(prop, seq, options);
    return;
  }

  const touchY = prop.touchHeight ?? 0.8;
  character.lookAt(prop.x, prop.z);
  character.setWatchTarget({ x: prop.x, y: touchY, z: prop.z });
  character.setHandsTucked(true);
  character.setPeekingDown(Boolean(prop.isRock));

  setTimeout(() => {
    if (seq !== activeSequenceId || isBusyTalking || isDeliveringLetter) return;
    character.setPeekingDown(false);
    character.setHandsTucked(false);

    if (prop.id === 'orb') {
      character.reachOut({ height: 'high', hands: 'right', duration: 0.72 });
      setTimeout(() => {
        if (seq !== activeSequenceId || isBusyTalking || isDeliveringLetter) return;
        world.interactWithProp('orb');
        voice.playChime('pop');
        character.setWatchTarget({ x: prop.x, y: 1.62, z: prop.z });
        setTimeout(() => {
          if (seq !== activeSequenceId) return;
          character.setWatchTarget({ x: prop.x, y: 1.20, z: prop.z });
        }, 520);
        setTimeout(() => {
          if (seq !== activeSequenceId) return;
          character.setWatchTarget(null);
        }, 1400);
        maybeRarePropMutter(prop, seq, allowSpeech);
      }, 220);
    } else if (prop.id === 'mailbox') {
      character.reachOut({ height: 'high', hands: 'right', duration: 0.72 });
      setTimeout(() => {
        if (seq !== activeSequenceId || isBusyTalking || isDeliveringLetter) return;
        world.interactWithProp('mailbox'); // Swings hinged front door OPEN!
        voice.playChime('pop');
        character.setHandsTucked(true);
        setTimeout(() => {
          if (seq !== activeSequenceId) return;
          character.setHandsTucked(false);
          character.setWatchTarget(null);
        }, 1350);
        maybeRarePropMutter(prop, seq, allowSpeech);
      }, 220);
    } else if (prop.isRock) {
      character.reachOut({ height: 'low', hands: 'both', duration: 0.80 });
      setTimeout(() => {
        if (seq !== activeSequenceId || isBusyTalking || isDeliveringLetter) return;
        world.interactWithProp(prop.id);
        voice.playChime('pop');
        setTimeout(() => {
          if (seq !== activeSequenceId) return;
          character.setWatchTarget(null);
        }, 1100);
        maybeRarePropMutter(prop, seq, allowSpeech);
      }, 240);
    } else if (prop.id === 'bench') {
      const seat = world.getBenchSeatPose();
      character.setWatchTarget(null);
      character.setSitting(true, seat);
      mind.observeEvent('she_sat_on_bench', 'ela sentou no banco de madeira');
    } else if (prop.id === 'music_box') {
      character.reachOut({ height: 'low', hands: 'right', duration: 0.68 });
      setTimeout(() => {
        if (seq !== activeSequenceId || isBusyTalking || isDeliveringLetter) return;
        if (!world.getMusicBoxState().playing) {
          startMusicBoxExperience(false);
        } else {
          character.curiousNod();
        }
        setTimeout(() => {
          if (seq !== activeSequenceId) return;
          character.setWatchTarget(null);
        }, 1000);
      }, 220);
    } else {
      character.curiousNod();
      setTimeout(() => {
        if (seq !== activeSequenceId) return;
        character.setWatchTarget(null);
      }, 1100);
    }
  }, 820);
}

function walkToProp(prop, interactOnArrive = true, customArrive = null, options = {}) {
  if (!prop || !world.hasProp(prop.id)) return;
  const seq = activeSequenceId;
  activeTargetPropId = prop.id;
  const spot = getApproachSpot(prop);

  character.setPeekingDown(false);
  character.setHandsTucked(false);
  character.setWatchTarget({ x: prop.x, y: prop.touchHeight ?? 0.6, z: prop.z });
  character.walkTo(spot.x, spot.z, () => {
    if (seq !== activeSequenceId || !world.hasProp(prop.id)) {
      if (activeTargetPropId === prop.id) activeTargetPropId = null;
      return;
    }
    character.lookAt(prop.x, prop.z);
    if (customArrive) {
      customArrive();
      return;
    }
    if (interactOnArrive) {
      performPropInteraction(prop, seq, options);
    }
  });
}

/**
 * Executes real 3D physical actions requested by the user or chosen by the AI!
 */
function executeRequestedAction(action, moveTo, actionArg = null) {
  const validation = brain.validateAction(action, actionArg, getSceneContext());
  if (!validation.ok) {
    console.debug('Ação ignorada pelo guardião do mundo:', validation.reason);
    applyMoveAction(moveTo);
    return;
  }
  action = validation.action;
  actionArg = validation.actionArg;
  const seq = activeSequenceId;
  const charPos = character.getPosition();

  if (action === 'play_tictactoe') {
    startTicTacToeGame({ announcedAlready: true });
    return;
  }
  if (action === 'stop_tictactoe') {
    safeClearTicTacToe({ silent: true });
    return;
  }
  if (action === 'wind_music_box') {
    autonomyCooldown = 14;
    runWindMusicBoxSequence(seq, { sitAfter: true });
    return;
  }
  if (action === 'sit_bench') {
    autonomyCooldown = 14;
    runSitOnBenchProject(seq, { requestedByUser: true });
    return;
  }
  if (action === 'draw_easel') {
    autonomyCooldown = 14;
    runDrawOnEaselProject(seq, { subject: actionArg, requestedByUser: true });
    return;
  }
  if (action === 'throw_block_at_camera') {
    autonomyCooldown = 10;
    performThrowBlockAtCamera(seq);
    return;
  }

  if (action === 'hop') {
    if (character.isSitting()) character.setSitting(false);
    character.lookAt(world.camera.position.x, world.camera.position.z);
    character.hop();
    voice.playChime('pop');
    return;
  }
  if (action === 'spin') {
    if (character.isSitting()) character.setSitting(false);
    character.lookAt(world.camera.position.x, world.camera.position.z);
    character.spin();
    voice.playChime('pop');
    return;
  }
  if (action === 'wave') {
    character.lookAt(world.camera.position.x, world.camera.position.z);
    character.waveHand();
    return;
  }
  if (action === 'turn_away') {
    if (character.isSitting()) character.setSitting(false);
    character.setWatchTarget(null);
    character.lookAwayFrom(world.camera.position.x, world.camera.position.z);
    return;
  }
  if (action === 'come_closer') {
    const camX = world.camera.position.x;
    const camZ = world.camera.position.z;
    const dx = camX - charPos.x;
    const dz = camZ - charPos.z;
    const dist = Math.hypot(dx, dz) || 1;
    const step = Math.min(2.6, Math.max(0.8, dist - 2.8));
    let tx = charPos.x + (dx / dist) * step;
    let tz = charPos.z + (dz / dist) * step;
    const maxR = world.platformRadius - 1.5;
    const dLen = Math.hypot(tx, tz);
    if (dLen > maxR) {
      tx = (tx / dLen) * maxR;
      tz = (tz / dLen) * maxR;
    }
    character.setSpeedMultiplier(1.0);
    character.walkTo(tx, tz, () => {
      if (seq !== activeSequenceId) return;
      character.lookAt(world.camera.position.x, world.camera.position.z);
      character.glanceAt(0, 0);
    });
    return;
  }
  if (action === 'peek_edge') {
    const edgeAngle = Math.atan2(charPos.z, charPos.x);
    const edgeR = world.platformRadius - 1.35;
    character.setSpeedMultiplier(0.9);
    character.walkTo(Math.cos(edgeAngle) * edgeR, Math.sin(edgeAngle) * edgeR, () => {
      if (seq !== activeSequenceId) return;
      character.lookAt(Math.cos(edgeAngle) * (edgeR + 3), Math.sin(edgeAngle) * (edgeR + 3));
      character.setPeekingDown(true);
      setTimeout(() => {
        if (seq !== activeSequenceId) return;
        character.setPeekingDown(false);
        character.setSpeedMultiplier(1.0);
      }, 3000);
    });
    return;
  }
  if (action === 'stack_blocks') {
    runBuildTowerProject(seq, { requestedByUser: true });
    return;
  }
  if (action === 'knock_blocks' || action === 'bring_block') {
    const freeBlocks = world.getBlocks().filter((b) => !b.held);
    if (freeBlocks.length > 0) {
      const chosen =
        action === 'knock_blocks'
          ? [...freeBlocks].sort((a, b) => b.y - a.y)[0]
          : world.getTopBlockOfStack(freeBlocks[0].id) || freeBlocks[0];
      const mode = action === 'knock_blocks' ? 'knock' : 'bring';
      autonomyCooldown = 12;
      walkToProp(chosen.propEntry, true, null, { allowSpeech: false, forceAction: mode });
      return;
    }
  }
  if (action === 'place_ball_on_surface') {
    autonomyCooldown = 14;
    runPlaceBallOnSurfaceProject(seq, { preferredKind: actionArg || null, requestedByUser: true });
    return;
  }
  if (action === 'kick_ball' || action === 'carry_ball') {
    const freeBalls = world.getBalls().filter((b) => !b.held);
    if (freeBalls.length > 0) {
      // Pick the nearest ball to her
      const nearest = [...freeBalls].sort(
        (a, b) => Math.hypot(a.x - charPos.x, a.z - charPos.z) - Math.hypot(b.x - charPos.x, b.z - charPos.z)
      )[0];
      autonomyCooldown = 12;
      walkToProp(nearest.propEntry, true, null, {
        allowSpeech: false,
        forceAction: action === 'kick_ball' ? 'kick' : 'carry',
        kickTowardCamera: action === 'kick_ball',
      });
      return;
    }
  }
  if (action === 'poke_orb') {
    const orb = world.props.find((p) => p.id === 'orb');
    if (orb) {
      autonomyCooldown = 11;
      walkToProp(orb, true, null, { allowSpeech: false });
      return;
    }
  }
  if (action === 'open_mailbox') {
    const mb = world.props.find((p) => p.id === 'mailbox');
    if (mb) {
      autonomyCooldown = 11;
      walkToProp(mb, true, null, { allowSpeech: false });
      return;
    }
  }
  if (action === 'count_things') {
    autonomyCooldown = 14;
    runCountThingsProject(seq, { requestedByUser: true });
    return;
  }
  if (action === 'gather_near_mailbox') {
    autonomyCooldown = 14;
    runGatherNearMailboxProject(seq, { requestedByUser: true });
    return;
  }
  if (action === 'push_rock') {
    const rocks = world.props.filter((p) => p.isRock);
    if (rocks.length > 0) {
      const nearestRock = [...rocks].sort(
        (a, b) => Math.hypot(a.x - charPos.x, a.z - charPos.z) - Math.hypot(b.x - charPos.x, b.z - charPos.z)
      )[0];
      autonomyCooldown = 11;
      walkToProp(nearestRock, true, null, { allowSpeech: false });
      return;
    }
  }

  applyMoveAction(moveTo);
}

function applyMoveAction(moveTo) {
  if (!moveTo) return;
  if (moveTo === 'player') {
    character.setWatchTarget(null);
    character.lookAt(world.camera.position.x, world.camera.position.z);
    character.glanceAt(0, 0);
  } else if (moveTo === 'away') {
    if (character.isSitting()) character.setSitting(false);
    character.setWatchTarget(null);
    character.lookAwayFrom(world.camera.position.x, world.camera.position.z);
  } else if (moveTo === 'sulk') {
    const rock = world.props.find((p) => p.id === 'rock');
    if (rock) {
      walkToProp(rock, false, () => {
        character.setWatchTarget(null);
        character.lookAt(world.camera.position.x, world.camera.position.z);
      });
    } else {
      character.lookAwayFrom(world.camera.position.x, world.camera.position.z);
    }
  } else if (moveTo === 'blocks') {
    const freeBlocks = world.getBlocks().filter((b) => !b.held);
    if (freeBlocks.length > 0) {
      const snap = getSceneContext();
      if (snap.maxTowerHeight >= 3) {
        // Never dismantle a completed 3-high tower when just walking over to look at it!
        const topBlk = [...freeBlocks].sort((a, b) => b.y - a.y)[0];
        walkToProp(topBlk.propEntry, false, () => {
          character.lookAt(topBlk.x, topBlk.z);
          character.curiousNod();
        });
      } else {
        const loose = findLooseGroundBlocks(freeBlocks);
        const chosen =
          loose[0] ||
          world.getTopBlockOfStack(freeBlocks[Math.floor(Math.random() * freeBlocks.length)].id) ||
          freeBlocks[0];
        walkToProp(chosen.propEntry, true, null, { allowSpeech: false, preferCarry: true });
      }
    }
  } else {
    const prop = world.props.find((p) => p.id === moveTo);
    if (prop) walkToProp(prop, true, null, { allowSpeech: false });
  }
}

/**
 * Budgeted autonomous thought & curiosity pulse:
 * - Respects provider-aware cooldowns, tab visibility, user activity, and 429 backoff
 * - NEVER blocks chat or letters (discards stale responses via thoughtPulseSeq)
 * - Falls back smoothly to zero-cost local MindEngine thoughts between cloud pulses!
 */
async function triggerAutonomousThoughtPulse(trigger, seq, options = {}) {
  const {
    highSignal = false,
    allowLocalFallback = true,
    localChance = 0.62,
    allowStartGoal = false,
  } = options;

  if (isBusyTalking || isDeliveringLetter || seq !== activeSequenceId) {
    return;
  }

  // Only treat an in-flight LLM pulse as active if it belongs to the current thoughtPulseSeq
  // (stale cancelled fetches must NEVER block high-signal reactions like sabotage or count disruption!)
  const llmBusyOnCurrentSeq = activeThinkingPulseSeq !== 0 && activeThinkingPulseSeq === thoughtPulseSeq;
  if (llmBusyOnCurrentSeq && !highSignal) {
    return;
  }

  const nowMs = Date.now();
  const snapshot = getSceneContext();
  const provider = brain.settings.provider || 'offline';
  const autonomyMode = brain.settings.autonomyMode || 'equilibrado';
  const canCallLLM =
    !llmBusyOnCurrentSeq &&
    provider !== 'offline' &&
    mind.shouldTriggerLLMPulse(nowMs, {
      provider,
      autonomyMode,
      tabVisible: !document.hidden,
      isBusy: isBusyTalking || isDeliveringLetter,
      cloudBackoffUntil: brain.cloudBackoffUntil,
      hasHighSignalTrigger: highSignal,
    });

  let outcome = null;

  if (canCallLLM) {
    const myPulseSeq = ++thoughtPulseSeq;
    activeThinkingPulseSeq = myPulseSeq;
    mind.lastLLMPulseAt = nowMs;
    if (trigger?.type === 'player_knocked_her_tower') {
      setLivingMood('grudge', 0.94, true);
    }
    const triggerSummary =
      typeof trigger === 'string'
        ? trigger
        : trigger?.summary || trigger?.type || 'observando a plataforma em silêncio';

    try {
      const llmRes = await brain.thinkAutonomously(triggerSummary, snapshot);
      if (activeThinkingPulseSeq === myPulseSeq) activeThinkingPulseSeq = 0;
      if (myPulseSeq !== thoughtPulseSeq || seq !== activeSequenceId || isBusyTalking || isDeliveringLetter) {
        return;
      }
      if (llmRes && !llmRes.rateLimited && (llmRes.thought || llmRes.speech)) {
        outcome = llmRes;
      }
    } catch {
      if (activeThinkingPulseSeq === myPulseSeq) activeThinkingPulseSeq = 0;
      if (myPulseSeq !== thoughtPulseSeq || seq !== activeSequenceId) return;
    }
  }

  // Zero-cost local MindEngine fallback (Offline mode, Economico cloud mode, or between cloud pulses)
  if (!outcome && allowLocalFallback && Math.random() < localChance) {
    if (nowMs - mind.lastThoughtAt < 9500 && !highSignal) return;
    outcome = mind.generateLocalThought(trigger, snapshot, brain.memory);
  }

  if (!outcome || seq !== activeSequenceId || isBusyTalking || isDeliveringLetter) return;

  if (outcome.emotion) {
    setLivingMood(outcome.emotion, highSignal ? 0.92 : 0.76, outcome.emotion === 'grudge' && !outcome.marker);
  }
  if (outcome.marker && outcome.marker !== 'cloud') {
    character.showComicMarker(outcome.marker, 2.4);
  }

  const nowSec = performance.now() / 1000;
  const canShowBubble = speechTimer <= 0 || (highSignal && !isActivelyTypingSpeech());
  const speechCooldownSec = highSignal ? 6 : 18;

  if (outcome.speech && nowSec - lastSpontaneousSpeechAt > speechCooldownSec && canShowBubble) {
    lastSpontaneousSpeechAt = nowSec;
    if (outcome.thought) {
      mind.recordThought(outcome.thought, null);
      brain.recordInnerThought(outcome.thought, outcome.emotion || mind.mood);
    }
    character.lookAt(world.camera.position.x, world.camera.position.z);
    say(outcome.speech, { mood: outcome.emotion || mind.mood, duration: 4.8, recordInHistory: true });
  } else if (outcome.thought) {
    // Store privately in memory without showing any floating thought bubble on screen
    think(outcome.thought, { mood: outcome.emotion || mind.mood });
  }

  if (
    allowStartGoal &&
    outcome.goal &&
    outcome.goal !== 'rest_quietly' &&
    isGoalValidForWorld(outcome.goal, getSceneContext()) &&
    !character.isMoving() &&
    !heldBallId &&
    !heldBlockId &&
    !grabbedBlockId
  ) {
    setTimeout(() => {
      if (seq !== activeSequenceId || isBusyTalking || isDeliveringLetter || character.isMoving()) return;
      if (!isGoalValidForWorld(outcome.goal, getSceneContext())) return;
      runMindProject(outcome.goal, seq);
    }, 1500);
  }
}

const COUNT_WORDS_PT = [
  'um...',
  'dois...',
  'três...',
  'quatro...',
  'cinco...',
  'seis...',
  'sete...',
  'oito...',
  'nove...',
  'dez...',
];

function countWordPt(n) {
  return COUNT_WORDS_PT[Math.min(COUNT_WORDS_PT.length - 1, Math.max(0, n - 1))];
}

/**
 * Signature "counting things." multi-stop project:
 * Counts blocks beat-by-beat (visiting separated block clusters when spread apart,
 * or pausing "um..." -> "dois..." -> "três..." on stacked blocks) before visiting
 * the floating orb, mailbox, and balls — reacting naturally if the player disrupts
 * or changes the count mid-project!
 */
function runCountThingsProject(seq, options = {}) {
  const { requestedByUser = false } = options;
  mind.currentProject = 'count_things';
  setLivingMood('curious', 0.85, false);

  const startTotal = getSceneContext().totalNotableThings;
  const initialBlockPos = new Map();
  for (const b of world.getBlocks()) {
    if (!b.held) {
      initialBlockPos.set(b.id, { x: b.x, y: b.y, z: b.z });
    }
  }
  const stops = [];

  const blockClusters = buildBlockCountingClusters(world.getBlocks(), character.getPosition(), 1.15);
  for (const cluster of blockClusters) {
    stops.push({
      kind: 'block_cluster',
      blockIds: cluster.blocks.map((b) => b.id),
    });
  }

  const orb = world.props.find((p) => p.id === 'orb');
  if (orb) stops.push({ kind: 'prop', prop: orb, suffix: 'a esfera.' });

  const mailbox = world.props.find((p) => p.id === 'mailbox');
  if (mailbox) stops.push({ kind: 'prop', prop: mailbox, suffix: 'a caixa.' });

  const benchProp = world.props.find((p) => p.id === 'bench');
  if (benchProp) stops.push({ kind: 'prop', prop: benchProp, suffix: 'o banco.' });

  const musicBoxProp = world.props.find((p) => p.id === 'music_box');
  if (musicBoxProp) stops.push({ kind: 'prop', prop: musicBoxProp, suffix: 'a caixinha.' });

  const easelProp = world.props.find((p) => p.id === 'easel');
  if (easelProp) stops.push({ kind: 'prop', prop: easelProp, suffix: 'o cavalete.' });

  const freeBalls = world.getBalls().filter((b) => !b.held);
  freeBalls.forEach((ball, idx) => {
    stops.push({
      kind: 'ball',
      ballId: ball.id,
      suffix: idx === 0 ? 'a bola.' : 'outra bola.',
    });
  });

  if (stops.length === 0) {
    mind.completeProject('count_things');
    return;
  }

  let runningCount = 0;
  let countEnded = false;

  const detectCountDisruption = () => {
    if (grabbedBlockId) {
      const heldBlk = world.getBlockState(grabbedBlockId);
      return {
        disrupted: true,
        focusPos: heldBlk ? { x: heldBlk.x, y: heldBlk.y, z: heldBlk.z } : null,
        reason: 'você pegou um bloco bem no meio da contagem dela',
      };
    }
    if (grabbedBallId) {
      const heldBall = world.getBallState(grabbedBallId);
      return {
        disrupted: true,
        focusPos: heldBall ? { x: heldBall.x, y: heldBall.y, z: heldBall.z } : null,
        reason: 'você mexeu na bola bem no meio da contagem dela',
      };
    }
    for (const [blkId, orig] of initialBlockPos.entries()) {
      const live = world.getBlockState(blkId);
      if (
        !live ||
        live.held ||
        Math.hypot(live.x - orig.x, live.z - orig.z) > 0.55 ||
        Math.abs(live.y - orig.y) > 0.30
      ) {
        return {
          disrupted: true,
          focusPos: live ? { x: live.x, y: live.y, z: live.z } : null,
          reason: 'você mexeu num bloco enquanto ela contava',
        };
      }
    }
    if (getSceneContext().totalNotableThings !== startTotal) {
      return {
        disrupted: true,
        focusPos: null,
        reason: 'a quantidade de coisas mudou enquanto ela contava',
      };
    }
    return { disrupted: false };
  };

  const handleCountDisrupted = (disruption) => {
    if (countEnded) return;
    countEnded = true;
    activeCountDisruptionHandler = null;
    lastCountDisruptedAt = performance.now();

    cancelLivingSequence(false);
    const disruptSeq = activeSequenceId;

    mind.observeEvent('counting_disrupted', disruption.reason);
    mind.completeProject('count_things');
    setLivingMood('confused', 0.85, false);
    character.showComicMarker('!?', 2.0);
    autonomyCooldown = 6.0 + Math.random() * 3.0;

    if (disruption.focusPos) {
      watchingBlockId = null;
      watchClearTimer = 0;
      character.lookAt(disruption.focusPos.x, disruption.focusPos.z);
      character.setWatchTarget(disruption.focusPos);
      setTimeout(() => {
        if (
          disruptSeq !== activeSequenceId ||
          isBusyTalking ||
          isDeliveringLetter ||
          grabbedBlockId ||
          grabbedBallId
        ) {
          return;
        }
        watchingBlockId = null;
        watchClearTimer = 0;
        character.setWatchTarget(null);
        character.lookAt(world.camera.position.x, world.camera.position.z);
      }, 650);
    } else {
      watchingBlockId = null;
      watchClearTimer = 0;
      character.setWatchTarget(null);
      character.lookAt(world.camera.position.x, world.camera.position.z);
    }

    triggerAutonomousThoughtPulse(
      { type: 'counting_disrupted', summary: disruption.reason },
      disruptSeq,
      { highSignal: true, allowLocalFallback: true, localChance: 1.0 }
    );
  };

  // Allows immediate mid-walk interruption when the player grabs a block or ball during counting
  activeCountDisruptionHandler = (focusPos, reason) => {
    if (
      countEnded ||
      seq !== activeSequenceId ||
      isBusyTalking ||
      isDeliveringLetter ||
      brain.memory.grudge >= 3
    ) {
      return;
    }
    handleCountDisrupted({ disrupted: true, focusPos, reason });
  };

  const visitStop = (idx) => {
    if (countEnded || seq !== activeSequenceId || isBusyTalking || isDeliveringLetter || brain.memory.grudge >= 3) {
      return;
    }
    const disruption = detectCountDisruption();
    if (disruption.disrupted) {
      handleCountDisrupted(disruption);
      return;
    }

    if (idx >= stops.length) {
      countEnded = true;
      activeCountDisruptionHandler = null;
      const snap = getSceneContext();
      const prevCount = mind.lastKnownCount;
      const total = snap.totalNotableThings;
      const changed = prevCount !== null && prevCount !== total;
      const evSummary = changed
        ? `ela contou ${total} coisas na plataforma (antes eram ${prevCount})`
        : `ela contou ${total} coisas na plataforma`;
      mind.observeEvent('she_finished_counting', evSummary, { count: total, prevCount });
      brain.memory.lastKnownCount = total;
      brain.saveMemory();
      mind.completeProject('count_things');
      autonomyCooldown = 6.5 + Math.random() * 3.5;

      character.setHandsTucked(false);
      character.setWatchTarget(null);
      character.setSpeedMultiplier(1.0);
      character.lookAt(world.camera.position.x, world.camera.position.z);
      if (requestedByUser && !isActivelyTypingSpeech()) {
        say(changed ? `agora são ${total} coisas.` : `${total} coisas.`, {
          mood: 'curious',
          duration: 4.0,
          recordInHistory: true,
        });
      } else {
        triggerAutonomousThoughtPulse(
          { type: 'she_finished_counting', summary: evSummary },
          seq,
          { highSignal: changed, allowLocalFallback: true, localChance: 0.85 }
        );
      }
      return;
    }

    const stop = stops[idx];
    autonomyCooldown = 14;
    character.setSpeedMultiplier(0.84);

    if (stop.kind === 'block_cluster') {
      const liveClusterBlocks = stop.blockIds
        .map((id) => world.getBlockState(id))
        .filter((b) => b && !b.held);
      if (liveClusterBlocks.length === 0) {
        handleCountDisrupted({
          disrupted: true,
          focusPos: null,
          reason: 'um bloco saiu do lugar enquanto ela contava',
        });
        return;
      }

      walkToProp(liveClusterBlocks[0].propEntry, false, () => {
        if (countEnded || seq !== activeSequenceId || isBusyTalking || isDeliveringLetter || brain.memory.grudge >= 3) {
          return;
        }
        const arriveDisruption = detectCountDisruption();
        if (arriveDisruption.disrupted) {
          handleCountDisrupted(arriveDisruption);
          return;
        }

        const countBlockBeat = (bIdx) => {
          if (countEnded || seq !== activeSequenceId || isBusyTalking || isDeliveringLetter || brain.memory.grudge >= 3) {
            return;
          }
          const beatDisruption = detectCountDisruption();
          if (beatDisruption.disrupted) {
            handleCountDisrupted(beatDisruption);
            return;
          }

          if (bIdx >= stop.blockIds.length) {
            character.setHandsTucked(false);
            character.setWatchTarget(null);
            visitStop(idx + 1);
            return;
          }

          // Wait briefly if her opening spoken reply is still typing so "um..." is NEVER skipped!
          if (isActivelyTypingSpeech()) {
            setTimeout(() => countBlockBeat(bIdx), 200);
            return;
          }

          const liveBlk = world.getBlockState(stop.blockIds[bIdx]);
          if (!liveBlk || liveBlk.held) {
            handleCountDisrupted({
              disrupted: true,
              focusPos: liveBlk ? { x: liveBlk.x, y: liveBlk.y, z: liveBlk.z } : null,
              reason: 'um bloco saiu do lugar no meio da contagem dela',
            });
            return;
          }

          runningCount += 1;
          autonomyCooldown = 14;
          character.lookAt(liveBlk.x, liveBlk.z);
          character.setWatchTarget({ x: liveBlk.x, y: liveBlk.y, z: liveBlk.z });
          character.setHandsTucked(true);
          character.curiousNod(runningCount % 2 === 1 ? 1 : -1);
          think(countWordPt(runningCount), { mood: 'curious', duration: 1.8, record: false });

          setTimeout(() => {
            countBlockBeat(bIdx + 1);
          }, 920);
        };

        countBlockBeat(0);
      });
      return;
    }

    const targetProp =
      stop.kind === 'ball' ? world.getBallState(stop.ballId)?.propEntry || null : stop.prop;
    if (!targetProp || targetProp.isHeld) {
      handleCountDisrupted({
        disrupted: true,
        focusPos: null,
        reason: 'uma bola saiu do lugar enquanto ela contava',
      });
      return;
    }

    walkToProp(targetProp, false, () => {
      const performPropCountBeat = () => {
        if (countEnded || seq !== activeSequenceId || isBusyTalking || isDeliveringLetter || brain.memory.grudge >= 3) {
          return;
        }
        const arriveDisruption = detectCountDisruption();
        if (arriveDisruption.disrupted) {
          handleCountDisrupted(arriveDisruption);
          return;
        }
        if (isActivelyTypingSpeech()) {
          setTimeout(performPropCountBeat, 200);
          return;
        }

        runningCount += 1;
        autonomyCooldown = 14;
        character.lookAt(targetProp.x, targetProp.z);
        character.setWatchTarget({ x: targetProp.x, y: targetProp.touchHeight ?? 0.7, z: targetProp.z });
        character.setHandsTucked(true);
        character.curiousNod(runningCount % 2 === 1 ? 1 : -1);
        think(`${countWordPt(runningCount)} ${stop.suffix}`, {
          mood: 'curious',
          duration: 2.2,
          record: false,
        });

        setTimeout(() => {
          if (countEnded || seq !== activeSequenceId) return;
          character.setHandsTucked(false);
          character.setWatchTarget(null);
          visitStop(idx + 1);
        }, 1350);
      };

      performPropCountBeat();
    });
  };

  visitStop(0);
}

/**
 * Coherent block-stacking project with 3-block tower continuity:
 * When she finishes stacking a 2nd block onto a 1st (height 2) and a 3rd free block
 * is resting on the ground, she naturally chains to fetch & stack the 3rd cube,
 * celebrating subtly with rare happy (^ ^) + heart!
 */
function runBuildTowerProject(seq, options = {}) {
  const { chainDepth = 0, requestedByUser = false } = options;
  if (seq !== activeSequenceId || isBusyTalking || isDeliveringLetter || brain.memory.grudge >= 3) return;

  const initialSnap = getSceneContext();
  if (initialSnap.maxTowerHeight >= 3) {
    mind.completeProject('build_tower');
    const freeBlocks = world.getBlocks().filter((b) => !b.held);
    const topBlk = [...freeBlocks].sort((a, b) => b.y - a.y)[0];
    if (topBlk) {
      character.lookAt(topBlk.x, topBlk.z);
      character.curiousNod();
    }
    if (requestedByUser) {
      setLivingMood('happy', 0.86, false);
      const showAlreadyStackedReply = () => {
        if (seq !== activeSequenceId || isBusyTalking || isDeliveringLetter) return;
        if (isActivelyTypingSpeech()) {
          setTimeout(showAlreadyStackedReply, 250);
          return;
        }
        if (speechTimer <= 0) {
          say('os três já tão empilhados.', { mood: 'happy', duration: 3.4, recordInHistory: true });
        }
      };
      setTimeout(showAlreadyStackedReply, 900);
    }
    autonomyCooldown = 6.5 + Math.random() * 3.5;
    return;
  }

  const freeBlocks = world.getBlocks().filter((b) => !b.held);
  if (freeBlocks.length < 2) {
    mind.completeProject('build_tower');
    return;
  }

  mind.currentProject = 'build_tower';
  const groundCandidate = findFreeGroundBlockForTower(freeBlocks);
  const tops = freeBlocks
    .map((b) => world.getTopBlockOfStack(b.id))
    .filter((b, i, arr) => b && !b.held && arr.findIndex((x) => x?.id === b.id) === i);
  const chosen = groundCandidate || tops.sort((a, b) => a.y - b.y)[0] || freeBlocks[0];
  if (!chosen) {
    mind.completeProject('build_tower');
    return;
  }

  setLivingMood('curious', 0.84, false);
  autonomyCooldown = 14;
  walkToProp(chosen.propEntry, true, null, {
    allowSpeech: false,
    forceAction: 'stack',
    onStackComplete: () => {
      if (seq !== activeSequenceId || isBusyTalking || isDeliveringLetter || brain.memory.grudge >= 3) return;
      const snap = getSceneContext();
      const evText = `ela empilhou os blocos (altura ${snap.maxTowerHeight})`;
      mind.observeEvent('she_built_tower', evText, { height: snap.maxTowerHeight });

      // Naturally chain to stack the 3rd free ground block when finishing a 2-high tower!
      const thirdFreeBlock =
        snap.maxTowerHeight === 2 && chainDepth < 1
          ? findFreeGroundBlockForTower(world.getBlocks())
          : null;

      if (thirdFreeBlock) {
        character.curiousNod();
        setLivingMood('curious', 0.88, false);
        autonomyCooldown = 14;
        if (speechTimer <= 0) {
          think(Math.random() < 0.5 ? 'falta mais um...' : 'será que o terceiro fica?', {
            mood: 'curious',
            duration: 2.5,
            record: false,
          });
        }
        setTimeout(() => {
          if (seq !== activeSequenceId || isBusyTalking || isDeliveringLetter || brain.memory.grudge >= 3) return;
          runBuildTowerProject(seq, { chainDepth: chainDepth + 1, requestedByUser });
        }, 780);
        return;
      }

      mind.completeProject('build_tower');
      character.curiousNod();
      const reachedFullTower = snap.maxTowerHeight >= 3;
      if (reachedFullTower) {
        // Subtle rare happy (^ ^ + heart) celebration for completing a 3-high tower!
        setLivingMood('happy', 0.94, true);
        character.lookAt(world.camera.position.x, world.camera.position.z);
      } else {
        setLivingMood('curious', 0.86, false);
      }
      autonomyCooldown = 6.5 + Math.random() * 3.5;
      setTimeout(() => {
        if (seq !== activeSequenceId || isBusyTalking || isDeliveringLetter || brain.memory.grudge >= 3) return;
        triggerAutonomousThoughtPulse(
          {
            type: 'she_built_tower',
            summary: reachedFullTower
              ? 'ela terminou de empilhar os três blocos numa torre completa'
              : evText,
          },
          seq,
          { highSignal: reachedFullTower, allowLocalFallback: true, localChance: reachedFullTower ? 1.0 : 0.72 }
        );
      }, reachedFullTower ? 280 : 0);
    },
  });
}

/**
 * Signature "counting things." Ep 3 project:
 * Picks ONLY a loose, unstacked ground block farther from the mailbox and carries it calmly
 * to arrange a neat collection beside the mailbox — NEVER dismantling her own stacked tower!
 */
function runGatherNearMailboxProject(seq, options = {}) {
  const { requestedByUser = false } = options;
  mind.currentProject = 'gather_near_mailbox';
  const mb = world.props.find((p) => p.id === 'mailbox');
  const freeBlocks = world.getBlocks().filter((b) => !b.held);
  if (!mb || freeBlocks.length === 0) {
    mind.completeProject('gather_near_mailbox');
    return;
  }

  // Strictly pick loose unstacked ground blocks so she NEVER rips apart a 2-high or 3-high tower!
  const looseBlocks = findLooseGroundBlocks(freeBlocks);
  const farLoose = looseBlocks
    .filter((b) => Math.hypot(b.x - mb.x, b.z - mb.z) > 2.4)
    .sort((a, b) => Math.hypot(b.x - mb.x, b.z - mb.z) - Math.hypot(a.x - mb.x, a.z - mb.z));

  let chosen = farLoose[0] || (requestedByUser ? looseBlocks[0] : null);
  if (!chosen && requestedByUser) {
    // Only if the player EXPLICITLY asked to move a block to the mailbox when all are stacked
    const tops = freeBlocks
      .map((b) => world.getTopBlockOfStack(b.id))
      .filter((b, i, arr) => b && !b.held && arr.findIndex((x) => x?.id === b.id) === i);
    chosen = tops.sort((a, b) => Math.hypot(b.x - mb.x, b.z - mb.z) - Math.hypot(a.x - mb.x, a.z - mb.z))[0] || null;
  }
  if (!chosen) {
    mind.completeProject('gather_near_mailbox');
    autonomyCooldown = 6.5 + Math.random() * 3.0;
    return;
  }

  setLivingMood('curious', 0.78, false);
  character.setSpeedMultiplier(0.9);
  autonomyCooldown = 14;
  walkToProp(chosen.propEntry, true, null, {
    allowSpeech: false,
    forceAction: 'gather_mailbox',
    onCarryComplete: () => {
      mind.observeEvent('she_gathered_near_mailbox', 'ela levou um bloco pra perto da caixa de correio');
      mind.completeProject('gather_near_mailbox');
      character.curiousNod();
      autonomyCooldown = 6.5 + Math.random() * 3.5;
      if (speechTimer <= 0 && Math.random() < 0.58) {
        think(Math.random() < 0.5 ? 'perto da caixa fica melhor.' : 'aqui fica mais organizado.', {
          mood: 'curious',
          duration: 3.8,
        });
      }
    },
  });
}

// =========================================================================
// AUTHENTIC MOOPY (@moopy33) INTERACTIVE EXPERIENCES:
// Bench, Carousel Music Box, Live Sketching Easel, Floor Tic-Tac-Toe & Block Throw!
// =========================================================================

const EASEL_SUBJECT_POOL = ['you_and_me', 'flower', 'blocks', 'orb', 'platform', 'cat'];

function triggerCameraBonkFX() {
  voice.playChime('thud');
  canvas.classList.remove('camera-bonk');
  // Force reflow so rapid re-triggers animate cleanly
  void canvas.offsetWidth;
  canvas.classList.add('camera-bonk');
  setTimeout(() => canvas.classList.remove('camera-bonk'), 380);
}

/**
 * Iconic "Don't look at me" beat: briskly picks up a block, glares straight into the camera
 * with fierce \ / angry brows, and hurls it at the screen!
 */
function performThrowBlockAtCamera(seq) {
  const freeBlocks = world.getBlocks().filter((b) => !b.held);
  if (freeBlocks.length === 0) return;

  const charPos = character.getPosition();
  const loose = findLooseGroundBlocks(freeBlocks);
  const topBlocks = freeBlocks
    .map((b) => world.getTopBlockOfStack(b.id))
    .filter((b, i, arr) => b && !b.held && arr.findIndex((x) => x?.id === b.id) === i);
  const candidates = loose.length > 0 ? loose : topBlocks.length > 0 ? topBlocks : freeBlocks;
  const chosen = [...candidates].sort(
    (a, b) => Math.hypot(a.x - charPos.x, a.z - charPos.z) - Math.hypot(b.x - charPos.x, b.z - charPos.z)
  )[0];
  if (!chosen) return;

  setLivingMood('grudge', 1.0, true);
  character.setSpeedMultiplier(1.26);
  autonomyCooldown = 12;

  walkToProp(chosen.propEntry, false, () => {
    if (seq !== activeSequenceId || isDeliveringLetter) return;
    const liveBlk = world.getBlockState(chosen.id);
    if (!liveBlk || liveBlk.held) return;

    character.setSpeedMultiplier(1.0);
    character.lookAt(liveBlk.x, liveBlk.z);
    character.reachOut({ height: liveBlk.y > 0.45 ? 'mid' : 'low', hands: 'both', duration: 0.52 });

    setTimeout(() => {
      if (seq !== activeSequenceId || isDeliveringLetter) return;
      const pickBlk = world.getBlockState(chosen.id);
      if (!pickBlk || pickBlk.held) return;

      heldBlockId = pickBlk.id;
      character.setHoldingItem('block');
      character.getHoldAnchorWorldPos(holdAnchorVec);
      world.setBlockHeld(pickBlk.id, 'character', holdAnchorVec, character.getYaw());
      voice.playChime('pop');

      // Spin sharply to lock her \ / glare right onto the viewer!
      character.lookAt(world.camera.position.x, world.camera.position.z);
      character.glanceAt(0, 0);

      setTimeout(() => {
        if (seq !== activeSequenceId || heldBlockId !== pickBlk.id) return;
        character.reachOut({ height: 'high', hands: 'both', duration: 0.48 });
        setTimeout(() => {
          if (seq !== activeSequenceId || heldBlockId !== pickBlk.id) return;
          heldBlockId = null;
          character.setHoldingItem(null);
          world.throwBlockTowardCamera(pickBlk.id, world.camera.position, () => {
            triggerCameraBonkFX();
          });
          mind.observeEvent('she_threw_block_at_camera', 'ela ficou brava e jogou um bloco na câmera');
          brain.addEpisode('jogou um bloco na câmera de raiva.', 'grudge');
          brain.saveMemory();
        }, 160);
      }, 360);
    }, 180);
  });
}

  function runSitOnBenchProject(seq, options = {}) {
  const { requestedByUser = false } = options;
  const bench = world.props.find((p) => p.id === 'bench');
  if (!bench) {
    mind.completeProject('rest_on_bench');
    if (requestedByUser) {
      say('o banco não tá mais aqui.', { mood: 'confused', duration: 3.4 });
    }
    return;
  }
  mind.currentProject = 'rest_on_bench';
  activeTargetPropId = 'bench';
  const seat = world.getBenchSeatPose();
  character.setSpeedMultiplier(0.84);
  autonomyCooldown = 14;

  character.walkTo(seat.frontX, seat.frontZ, () => {
    if (seq !== activeSequenceId || isBusyTalking || isDeliveringLetter || !world.hasProp('bench')) {
      if (activeTargetPropId === 'bench') activeTargetPropId = null;
      return;
    }
    character.setSpeedMultiplier(1.0);
    character.setSitting(true, seat);
    mind.observeEvent('she_sat_on_bench', 'ela sentou no banco de madeira');
    mind.completeProject('rest_on_bench');

    const musicPlaying = world.getMusicBoxState().playing;
    if (musicPlaying && brain.memory.grudge < 3) {
      setLivingMood('happy', 0.9, false);
      character.setMusicAura(true);
    } else if (!requestedByUser && brain.memory.grudge < 3) {
      setLivingMood('neutral', 0, false);
    }
    autonomyCooldown = musicPlaying ? 16 : 11 + Math.random() * 5;
  });
}

function startMusicBoxExperience(triggeredByPlayer = false) {
  const durationSec = 28;
  world.windMusicBox(durationSec);
  voice.playChime('crank');

  const musicBoxProp = world.props.find((p) => p.id === 'music_box');
  if (musicBoxProp) {
    world.showGroundRipple(musicBoxProp.x, musicBoxProp.z);
  }

  mind.observeEvent(
    'music_box_started',
    triggeredByPlayer ? 'você deu corda na caixinha de música' : 'ela deu corda na caixinha de música'
  );

  voice.startMusicBox(durationSec, () => {
    world.stopMusicBox();
    character.setMusicAura(false);
    mind.observeEvent('music_box_stopped', 'a caixinha de música parou de tocar');
    if (isBusyTalking || isDeliveringLetter || brain.memory.grudge >= 3) return;
    setLivingMood('sad', 0.78, false);
    const seq = activeSequenceId;
    triggerAutonomousThoughtPulse(
      { type: 'music_box_stopped', summary: 'a caixinha de música desacelerou até parar' },
      seq,
      { highSignal: true, allowLocalFallback: true, localChance: 1.0 }
    );
  });

  if (brain.memory.grudge < 3) {
    setLivingMood('happy', 0.9, false);
    character.showComicMarker('note', 2.6);
    character.setMusicAura(true);
  }

  // If the player wound the music box directly, she notices happily and walks over to sit on the bench!
  if (
    triggeredByPlayer &&
    !isBusyTalking &&
    !isDeliveringLetter &&
    !grabbedBlockId &&
    !grabbedBallId &&
    !ttt.active &&
    brain.memory.grudge < 3
  ) {
    cancelLivingSequence(true, !character.isSitting());
    const seq = activeSequenceId;
    if (musicBoxProp) {
      character.lookAt(musicBoxProp.x, musicBoxProp.z);
      character.setWatchTarget({ x: musicBoxProp.x, y: 0.55, z: musicBoxProp.z });
    }
    if (!character.isSitting()) {
      setTimeout(() => {
        if (seq !== activeSequenceId || isBusyTalking || isDeliveringLetter || ttt.active) return;
        runSitOnBenchProject(seq);
      }, 950);
    }
  }
}

function runWindMusicBoxSequence(seq, options = {}) {
  const { sitAfter = true } = options;
  const mb = world.props.find((p) => p.id === 'music_box');
  if (!mb) {
    mind.completeProject('listen_music_box');
    return;
  }
  mind.currentProject = 'listen_music_box';
  character.setSpeedMultiplier(0.9);
  autonomyCooldown = 14;

  walkToProp(mb, false, () => {
    if (seq !== activeSequenceId || isBusyTalking || isDeliveringLetter || !world.hasProp('music_box')) return;
    character.setSpeedMultiplier(1.0);
    character.lookAt(mb.x, mb.z);
    character.setWatchTarget({ x: mb.x, y: 0.45, z: mb.z });
    character.reachOut({ height: 'low', targetY: 0.42, hands: 'right', duration: 0.72 });

    setTimeout(() => {
      if (seq !== activeSequenceId || isBusyTalking || isDeliveringLetter || !world.hasProp('music_box')) return;
      startMusicBoxExperience(false);
      mind.completeProject('listen_music_box');

      if (sitAfter && brain.memory.grudge < 3 && world.hasProp('bench')) {
        setTimeout(() => {
          if (seq !== activeSequenceId || isBusyTalking || isDeliveringLetter || ttt.active || !world.hasProp('bench')) return;
          runSitOnBenchProject(seq);
        }, 1450);
      }
    }, 240);
  });
}

function runDrawOnEaselProject(seq, options = {}) {
  const { subject = null, requestedByUser = false } = options;
  const easel = world.props.find((p) => p.id === 'easel');
  if (!easel) {
    mind.completeProject('draw_on_easel');
    return;
  }

  let chosenSubject = subject;
  if (!chosenSubject) {
    const prev = world.getEaselState().subject || brain.memory.lastDrawing?.subject;
    const pool = EASEL_SUBJECT_POOL.filter((s) => s !== prev);
    chosenSubject = pool[Math.floor(Math.random() * pool.length)] || 'you_and_me';
  }

  mind.currentProject = 'draw_on_easel';
  setLivingMood('curious', 0.85, false);
  character.setSpeedMultiplier(0.88);
  autonomyCooldown = 16;

  walkToProp(easel, false, () => {
    if (seq !== activeSequenceId || isBusyTalking || isDeliveringLetter || !world.hasProp('easel')) return;
    character.setSpeedMultiplier(1.0);
    character.lookAt(easel.x, easel.z);
    character.setWatchTarget({ x: easel.x, y: 1.0, z: easel.z });
    character.setDrawing(true);

    world.startEaselDrawing(
      chosenSubject,
      () => {
        if (seq !== activeSequenceId || !world.hasProp('easel')) return;
        voice.playChime('chalk');
        autonomyCooldown = 12;
      },
      (subj, title) => {
        if (seq !== activeSequenceId || !world.hasProp('easel')) return;
        character.setDrawing(false);
        character.setWatchTarget(null);
        brain.recordDrawing(subj, title);
        mind.observeEvent('she_drew_easel', `ela desenhou ${title} no cavalete`, { subject: subj, title });
        mind.completeProject('draw_on_easel');
        character.lookAt(world.camera.position.x, world.camera.position.z);
        character.glanceAt(0, 0);
        autonomyCooldown = 8 + Math.random() * 4;

        if (isBusyTalking || isDeliveringLetter || brain.memory.grudge >= 3) return;
        if (requestedByUser) {
          const lines = [
            `terminei. é ${title}. não ri.`,
            `desenhei ${title}. ficou meio torto, tanto faz.`,
            `pronto... é ${title}. o que achou?`,
          ];
          setLivingMood('flustered', 0.88, true);
          say(lines[Math.floor(Math.random() * lines.length)], {
            mood: 'flustered',
            duration: 4.8,
            recordInHistory: true,
          });
        } else {
          triggerAutonomousThoughtPulse(
            { type: 'she_drew_easel', summary: `ela terminou de desenhar ${title} no cavalete`, meta: { title } },
            seq,
            { highSignal: true, allowLocalFallback: true, localChance: 1.0 }
          );
        }
      }
    );
  });
}

// --- Floor Tic-Tac-Toe ("Jogo da Velha" — Ep 6 & My Little Music Machine) ---
function startTicTacToeGame(options = {}) {
  const { announcedAlready = false } = options;
  cancelLivingSequence(true, true);
  const seq = activeSequenceId;
  tttMoveInFlight = false;
  ttt.start();
  world.setTicTacToeVisible(true);
  world.renderTicTacToeBoard(ttt.board, null, false);
  voice.playChime('chalk');
  mind.observeEvent('tictactoe_started', 'começaram uma partida de jogo da velha no chão');
  autonomyCooldown = 18;
  renderSceneModal();

  // Walk neatly behind the floor grid and look down at the board ready for your move!
  character.setSpeedMultiplier(0.95);
  character.walkTo(0.25, 0.08, () => {
    if (seq !== activeSequenceId || !ttt.active) return;
    character.setSpeedMultiplier(1.0);
    character.lookAt(0.25, 1.55);
    character.setPeekingDown(true);
    if (!announcedAlready && !isBusyTalking) {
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
  tttMoveInFlight = false;
  tttRecoveryTimer = 0;
  ttt.stop();
  world.clearTicTacToe();
  character.setPeekingDown(false);
  character.setWatchTarget(null);
  renderSceneModal();
}

function scheduleAITicTacToeTurn(focusCellPos = null, preMoveSituation = null) {
  if (!ttt.active || ttt.status !== 'playing' || ttt.turn !== 'ai' || tttMoveInFlight) return;
  tttMoveInFlight = true;
  const seq = activeSequenceId;
  if (focusCellPos) {
    character.lookAt(focusCellPos.x, focusCellPos.z);
    character.setWatchTarget(focusCellPos);
  }

  // Real-time board anticipation BEFORE her move!
  const situation = preMoveSituation || evaluateBoardSituation(ttt.board, 'ai');
  if (situation.state === 'ai_doomed') {
    // Player created an unblockable fork (2+ winning lines) -> worried/frustrated BEFORE the match even ends!
    const doomedMood = Math.random() < 0.52 ? 'worried' : 'grudge';
    setLivingMood(doomedMood, 0.94, true);
    if (!isBusyTalking && !isActivelyTypingSpeech()) {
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
    // Player lined up 2 in a row -> tense worried/focused anticipation while rushing to block!
    setLivingMood('worried', 0.88, false);
    if (!isBusyTalking && speechTimer <= 0 && Math.random() < 0.72) {
      const warnLines = ['ei... quase.', 'vi essa. calma.', 'nem pensa.'];
      say(warnLines[Math.floor(Math.random() * warnLines.length)], { mood: 'worried', duration: 2.6 });
    }
  } else if (situation.state === 'ai_immediate_win') {
    // She spotted a winning move! Confident focused excitement right before drawing O!
    setLivingMood('focused', 0.90, false);
    if (!isBusyTalking && speechTimer <= 0 && Math.random() < 0.65) {
      say('achei.', { mood: 'happy', duration: 2.2 });
    }
  } else {
    setLivingMood('focused', 0.80, false);
  }

  const thinkDelayMs = situation.state === 'player_threat' ? 460 : situation.state === 'ai_doomed' ? 760 : 560;

  setTimeout(() => {
    if (seq !== activeSequenceId || !ttt.active || ttt.status !== 'playing') {
      tttMoveInFlight = false;
      return;
    }
    const aiIdx = ttt.pickNextAIMove();
    if (aiIdx < 0) {
      tttMoveInFlight = false;
      return;
    }

    const aiCellPos = world.getTicTacToeCellWorldPos(aiIdx);
    const standSpot =
      typeof world.getTicTacToeStandSpot === 'function'
        ? world.getTicTacToeStandSpot(aiIdx)
        : { x: aiCellPos.x, z: aiCellPos.z - 0.65 };

    character.setSpeedMultiplier(situation.state === 'player_threat' ? 1.12 : 1.0);
    character.walkTo(standSpot.x, standSpot.z, () => {
      if (seq !== activeSequenceId || !ttt.active || ttt.status !== 'playing') {
        tttMoveInFlight = false;
        return;
      }
      character.setSpeedMultiplier(1.0);
      character.lookAt(aiCellPos.x, aiCellPos.z);
      character.setPeekingDown(true);
      character.reachOut({ height: 'low', hands: 'right', duration: 0.62 });

      setTimeout(() => {
        if (seq !== activeSequenceId || !ttt.active || ttt.status !== 'playing') {
          tttMoveInFlight = false;
          return;
        }
        ttt.commitAIMove(aiIdx);
        world.renderTicTacToeBoard(ttt.board, ttt.winningLine, false);
        world.showGroundRipple(aiCellPos.x, aiCellPos.z);
        voice.playChime('chalk');
        tttMoveInFlight = false;
        tttRecoveryTimer = 0;
        autonomyCooldown = 18;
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
          // Real-time anticipation AFTER her move (looking ahead at what the player can do next!)
          const postSituation = evaluateBoardSituation(ttt.board, 'player');
          if (postSituation.state === 'ai_doomed') {
            // She sees she left a winning move open or couldn't block a fork -> sad/worried BEFORE you click!
            const dreadMood = situation.state === 'ai_doomed' ? 'sad' : 'worried';
            setLivingMood(dreadMood, 0.92, dreadMood === 'worried');
            if (!isBusyTalking && !isActivelyTypingSpeech()) {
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
            // She set up a winning threat or fork -> confident happy/curious smirk!
            setLivingMood('happy', 0.84, false);
            if (speechTimer <= 0 && Math.random() < 0.65) {
              const smugLines = ['agora quero ver.', 'tenta sair dessa.', 'sua vez. cuidado.'];
              say(smugLines[Math.floor(Math.random() * smugLines.length)], { mood: 'happy', duration: 3.0 });
            }
          } else if (situation.state === 'player_threat') {
            // She just successfully blocked your 2-in-a-row -> relieved focused!
            setLivingMood('focused', 0.82, false);
            if (speechTimer <= 0 && Math.random() < 0.65) {
              const blockLines = ['bloqueei.', 'essa foi perto.', 'não foi dessa vez.'];
              say(blockLines[Math.floor(Math.random() * blockLines.length)], { mood: 'focused', duration: 2.8 });
            }
          } else {
            setLivingMood('curious', 0.72, false);
            if (Math.random() < 0.35 && speechTimer <= 0) {
              say('sua vez.', { mood: 'curious', duration: 2.8 });
            }
          }

          // Step cleanly back behind the board so the entire 3x3 chalk grid stays unobstructed!
          setTimeout(() => {
            if (seq !== activeSequenceId || !ttt.active || ttt.status !== 'playing' || tttMoveInFlight) return;
            character.setSpeedMultiplier(0.92);
            character.walkTo(0.25, 0.08, () => {
              if (seq !== activeSequenceId || !ttt.active) return;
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
  if (!ttt.active || isDeliveringLetter || tttMoveInFlight) return;

  // Clicking anywhere on a finished board cleanly starts a rematch!
  if (ttt.status !== 'playing') {
    startTicTacToeGame({ announcedAlready: true });
    if (!isBusyTalking) {
      say('de novo. você começa.', { mood: 'curious', duration: 3.4, recordInHistory: true });
    }
    return;
  }

  // Recovery: if an earlier chat/poke interrupted her walk on her turn, smoothly resume her move!
  if (ttt.turn === 'ai') {
    scheduleAITicTacToeTurn();
    return;
  }

  const res = ttt.makePlayerMove(cellIndex);
  if (!res.ok) {
    if (res.reason === 'occupied' && !isBusyTalking) {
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
  autonomyCooldown = 18;
  mind.markUserActivity();
  renderSceneModal();

  // Check if player immediately won or tied!
  if (ttt.status === 'player_won') {
    brain.recordGameResult('player_won');
    mind.observeEvent('tictactoe_finished', 'você venceu ela no jogo da velha');
    voice.playChime('lose');

    // Classic Moopy Ep 6 cheeky sore-loser reaction (~35% draws a tiny protest O outside the grid!)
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

  // Evaluate anticipation right now and start her turn!
  const situation = evaluateBoardSituation(ttt.board, 'ai');
  scheduleAITicTacToeTurn(cellPos, situation);
}

/**
 * Creative spontaneous rearrangement: moves a loose block onto the wooden bench seat
 * or carries an object to a new spot, expanding spontaneous variety without breaking towers!
 */
function runRearrangeObjectProject(seq) {
  if (seq !== activeSequenceId || isBusyTalking || isDeliveringLetter || brain.memory.grudge >= 3) return;
  mind.currentProject = 'rearrange_object';

  const freeBalls = world.getBalls().filter((b) => !b.held);
  const looseBlocks = findLooseGroundBlocks(world.getBlocks());
  const benchSurf = world.getPlaceableSurfaces({ forType: 'block' }).find((s) => s.kind === 'bench') || null;

  // Option A: Place a loose block neatly onto the wooden bench!
  if (looseBlocks.length > 0 && benchSurf && Math.random() < 0.58) {
    const blk = looseBlocks[Math.floor(Math.random() * looseBlocks.length)];
    setLivingMood('curious', 0.80, false);
    autonomyCooldown = 14;
    walkToProp(blk.propEntry, false, () => {
      if (seq !== activeSequenceId || !world.hasProp(blk.id)) return;
      const liveBlk = world.getBlockState(blk.id);
      if (!liveBlk || liveBlk.held) {
        mind.completeProject('rearrange_object');
        return;
      }
      character.lookAt(liveBlk.x, liveBlk.z);
      character.reachOut({ targetY: liveBlk.y, hands: 'both', duration: 0.60 });
      setTimeout(() => {
        if (seq !== activeSequenceId) return;
        const pickBlk = world.getBlockState(blk.id);
        if (!pickBlk || pickBlk.held) {
          mind.completeProject('rearrange_object');
          return;
        }
        heldBlockId = pickBlk.id;
        character.setHoldingItem('block');
        character.getHoldAnchorWorldPos(holdAnchorVec);
        world.setBlockHeld(pickBlk.id, 'character', holdAnchorVec, character.getYaw());
        voice.playChime('pop');

        const liveBench = world.getPlaceableSurfaces({ forType: 'block', excludeId: pickBlk.id }).find((s) => s.kind === 'bench');
        if (!liveBench) {
          dropHeldBlock(0.2);
          mind.completeProject('rearrange_object');
          return;
        }
        activeTargetPropId = 'bench';
        const spot = getSurfaceApproachSpot(liveBench);
        setLivingMood('focused', 0.82, false);
        character.setSpeedMultiplier(0.84);
        character.walkTo(spot.x, spot.z, () => {
          if (seq !== activeSequenceId || heldBlockId !== pickBlk.id) return;
          character.setSpeedMultiplier(1.0);
          if (!world.hasProp('bench')) {
            dropHeldBlock(0.2);
            mind.completeProject('rearrange_object');
            return;
          }
          const px = liveBench.placeX;
          const pz = liveBench.placeZ;
          const targetY = liveBench.topY + pickBlk.halfS;
          character.lookAt(px, pz);
          character.reachOut({ targetY, hands: 'both', duration: 0.64 });
          setTimeout(() => {
            if (seq !== activeSequenceId || heldBlockId !== pickBlk.id) return;
            world.setBlockHeld(pickBlk.id, 'character', { x: px, y: targetY + 0.02, z: pz }, liveBench.rotY);
            heldBlockId = null;
            activeTargetPropId = null;
            character.setHoldingItem(null);
            world.releaseBlock(pickBlk.id, 0, -0.05, 0, 0);
            voice.playChime('pop');
            character.curiousNod();
            setLivingMood('happy', 0.78, false);
            mind.completeProject('rearrange_object');
            autonomyCooldown = 7 + Math.random() * 4;
          }, 210);
        });
      }, 200);
    });
    return;
  }

  // Option B: If a ball is present, balance it on a surface!
  if (freeBalls.length > 0 && world.getPlaceableSurfaces({ forType: 'ball' }).length > 0) {
    runPlaceBallOnSurfaceProject(seq, { requestedByUser: false });
    return;
  }

  // Option C: Carry a loose block calmly to a new open floor spot
  if (looseBlocks.length > 0) {
    const blk = looseBlocks[Math.floor(Math.random() * looseBlocks.length)];
    autonomyCooldown = 13;
    walkToProp(blk.propEntry, true, null, {
      allowSpeech: false,
      forceAction: 'carry',
      onCarryComplete: () => {
        mind.completeProject('rearrange_object');
        autonomyCooldown = 7 + Math.random() * 4;
      },
    });
    return;
  }

  mind.completeProject('rearrange_object');
  autonomyCooldown = 6;
}

/**
 * Quiet spontaneous curiosity observation of interesting scene items (balanced balls, blocks, easel, rocks).
 */
function runObserveSurroundingsProject(seq) {
  if (seq !== activeSequenceId || isBusyTalking || isDeliveringLetter || brain.memory.grudge >= 3) return;
  const elevatedBall = world.getBalls().find((b) => !b.held && (b.restingOn || b.y > b.r + 0.14));
  const candidates = world.props.filter((p) => !p.isHeld);
  if (candidates.length === 0) {
    mind.completeProject('observe_surroundings');
    return;
  }
  const target = elevatedBall ? elevatedBall.propEntry : candidates[Math.floor(Math.random() * candidates.length)];
  mind.currentProject = 'observe_surroundings';
  setLivingMood('curious', 0.78, false);
  character.setSpeedMultiplier(0.84);
  autonomyCooldown = 12;

  walkToProp(target, false, () => {
    if (seq !== activeSequenceId || !world.hasProp(target.id)) {
      mind.completeProject('observe_surroundings');
      return;
    }
    character.setSpeedMultiplier(1.0);
    character.lookAt(target.x, target.z);
    character.setWatchTarget({ x: target.x, y: target.touchHeight ?? 0.6, z: target.z });
    character.setHandsTucked(true);
    character.curiousNod();

    setTimeout(() => {
      if (seq !== activeSequenceId) return;
      character.setHandsTucked(false);
      character.setWatchTarget(null);
      activeTargetPropId = null;
      mind.completeProject('observe_surroundings');
      autonomyCooldown = 6.5 + Math.random() * 4.0;
    }, 1800);
  });
}

/**
 * Executes a coherent self-directed curiosity project chosen by MindEngine or autonomous LLM.
 */
function runMindProject(projectId, seq, targetId = null) {
  if (seq !== activeSequenceId || isBusyTalking || isDeliveringLetter || ttt.active) return;

  if (projectId === 'place_ball_on_surface') {
    runPlaceBallOnSurfaceProject(seq, { requestedByUser: false });
    return;
  }

  if (projectId === 'rearrange_object') {
    runRearrangeObjectProject(seq);
    return;
  }

  if (projectId === 'observe_surroundings') {
    runObserveSurroundingsProject(seq);
    return;
  }

  if (projectId === 'rest_on_bench') {
    runSitOnBenchProject(seq);
    return;
  }

  if (projectId === 'listen_music_box') {
    runWindMusicBoxSequence(seq, { sitAfter: true });
    return;
  }

  if (projectId === 'draw_on_easel') {
    runDrawOnEaselProject(seq);
    return;
  }

  if (projectId === 'quiet_pout' || brain.memory.grudge >= 3) {
    mind.currentProject = 'quiet_pout';
    setLivingMood('grudge', 1.0, false);
    character.setWatchTarget(null);
    // Authentic "counting things." t=225s beat: sometimes turns away toward mailbox, sometimes locks \ / glare!
    if (Math.random() < 0.45) {
      const mb = world.props.find((p) => p.id === 'mailbox');
      if (mb && Math.hypot(character.getPosition().x - mb.x, character.getPosition().z - mb.z) > 1.8) {
        walkToProp(mb, false, () => {
          if (seq !== activeSequenceId) return;
          character.lookAt(mb.x, mb.z);
        });
      } else {
        character.lookAwayFrom(world.camera.position.x, world.camera.position.z);
      }
    } else {
      character.lookAt(world.camera.position.x, world.camera.position.z);
      character.glanceAt(0, 0);
    }
    autonomyCooldown = 6.0 + Math.random() * 4.0;
    return;
  }

  if (projectId === 'count_things') {
    autonomyCooldown = 16;
    runCountThingsProject(seq);
    return;
  }

  if (projectId === 'gather_near_mailbox') {
    runGatherNearMailboxProject(seq);
    return;
  }

  if (projectId === 'build_tower') {
    runBuildTowerProject(seq);
    return;
  }

  if (projectId === 'play_with_ball') {
    const freeBalls = world.getBalls().filter((b) => !b.held);
    if (freeBalls.length > 0) {
      const chosen = freeBalls.find((ball) => ball.id === targetId) || freeBalls[Math.floor(Math.random() * freeBalls.length)];
      setLivingMood('curious', 0.78, false);
      character.setSpeedMultiplier(0.96);
      autonomyCooldown = 12;
      walkToProp(chosen.propEntry, true, null, { allowSpeech: true });
      mind.completeProject('play_with_ball');
      return;
    }
  }

  if (projectId === 'investigate_orb') {
    const orb = world.props.find((p) => p.id === 'orb');
    if (orb) {
      setLivingMood('curious', 0.75, false);
      character.setSpeedMultiplier(0.86);
      autonomyCooldown = 11;
      walkToProp(orb, false, () => {
        if (seq !== activeSequenceId) return;
        performPropInteraction(orb, seq, { allowSpeech: false });
        setTimeout(() => {
          if (seq !== activeSequenceId) return;
          character.curiousNod();
          mind.completeProject('investigate_orb');
          triggerAutonomousThoughtPulse(
            { type: 'investigate_orb', summary: 'ela tocou na esfera flutuante e observou ela subir' },
            seq,
            { allowLocalFallback: true, localChance: 0.55 }
          );
        }, 1250);
      });
      return;
    }
  }

  if (projectId === 'check_mailbox') {
    const mb = world.props.find((p) => p.id === 'mailbox');
    if (mb) {
      character.setSpeedMultiplier(0.86);
      autonomyCooldown = 11;
      walkToProp(mb, false, () => {
        if (seq !== activeSequenceId) return;
        performPropInteraction(mb, seq, { allowSpeech: false });
        setTimeout(() => {
          if (seq !== activeSequenceId) return;
          mind.observeEvent('she_checked_mailbox', 'ela abriu a caixa de correio mas estava vazia');
          mind.completeProject('check_mailbox');
          triggerAutonomousThoughtPulse(
            { type: 'check_mailbox', summary: 'ela olhou dentro da caixa de correio vazia' },
            seq,
            { allowLocalFallback: true, localChance: 0.52 }
          );
        }, 1350);
      });
      return;
    }
  }

  if (projectId === 'watch_edge') {
    const edgeAngle = Math.random() * Math.PI * 2;
    const edgeR = world.platformRadius - 1.35;
    const ex = Math.cos(edgeAngle) * edgeR;
    const ez = Math.sin(edgeAngle) * edgeR;
    character.setSpeedMultiplier(0.76);
    character.setWatchTarget(null);
    autonomyCooldown = 12;
    character.walkTo(ex, ez, () => {
      if (seq !== activeSequenceId) return;
      character.lookAt(Math.cos(edgeAngle) * (edgeR + 3), Math.sin(edgeAngle) * (edgeR + 3));
      character.setPeekingDown(true);
      triggerAutonomousThoughtPulse(
        { type: 'watch_edge', summary: 'ela foi até a borda olhar pro vazio branco lá fora' },
        seq,
        { allowLocalFallback: true, localChance: 0.52 }
      );
      setTimeout(() => {
        if (seq !== activeSequenceId) return;
        character.setPeekingDown(false);
        character.setSpeedMultiplier(1.0);
        mind.completeProject('watch_edge');
      }, 3200);
    });
    return;
  }

  if (projectId === 'check_on_player') {
    const charPos = character.getPosition();
    const camX = world.camera.position.x;
    const camZ = world.camera.position.z;
    const dx = camX - charPos.x;
    const dz = camZ - charPos.z;
    const dist = Math.hypot(dx, dz) || 1;
    const step = Math.min(2.0, Math.max(0.4, dist - 3.6));
    let tx = charPos.x + (dx / dist) * step;
    let tz = charPos.z + (dz / dist) * step;
    const maxR = world.platformRadius - 1.8;
    const dLen = Math.hypot(tx, tz);
    if (dLen > maxR) {
      tx = (tx / dLen) * maxR;
      tz = (tz / dLen) * maxR;
    }
    character.setSpeedMultiplier(0.84);
    autonomyCooldown = 10;
    character.walkTo(tx, tz, () => {
      if (seq !== activeSequenceId) return;
      character.setSpeedMultiplier(1.0);
      character.lookAt(world.camera.position.x, world.camera.position.z);
      character.glanceAt(0, 0);
      character.curiousNod();
      if (brain.memory.affection >= 4 && Math.random() < 0.35) {
        character.waveHand();
      }
      mind.social = Math.max(0.15, mind.social - 0.35);
      mind.completeProject('check_on_player');
      triggerAutonomousThoughtPulse(
        { type: 'check_on_player', summary: 'ela se aproximou e olhou pra você em silêncio' },
        seq,
        { highSignal: mind.social > 0.5, allowLocalFallback: true, localChance: 0.68 }
      );
    });
    return;
  }

  // Default: quiet, contemplative pause ("rest_quietly") — authentic unhurried Moopy pacing!
  mind.completeProject('rest_quietly');
  character.setWatchTarget(null);
  triggerAutonomousThoughtPulse(
    { type: 'idle', summary: 'momento silencioso observando a plataforma branca' },
    seq,
    { allowLocalFallback: true, localChance: 0.42, allowStartGoal: true }
  );
  autonomyCooldown = 8.5 + Math.random() * 5.0;
}

async function runAutonomyStep() {
  if (isBusyTalking || isDeliveringLetter || character.isMoving() || heldBallId || heldBlockId || grabbedBlockId) {
    return;
  }
  if (autonomyDecisionInFlight) return;
  const seq = activeSequenceId;
  const snapshot = getSceneContext();

  // When Ollama is active, it is the one choosing what she wants to do next.
  // MindEngine remains the safe local fallback and validates whether the goal
  // still exists in the current world before anything is executed.
  if (brain.settings.provider === 'ollama') {
    autonomyDecisionInFlight = true;
    try {
      const decision = await brain.thinkAutonomously(
        'você está livre agora. decida se quer conversar em voz alta, observar algo ou iniciar uma atividade na plataforma.',
        snapshot
      );
      if (seq !== activeSequenceId || isBusyTalking || character.isMoving()) return;
      if (decision?.speech && speechTimer <= 0) {
        lastSpontaneousSpeechAt = performance.now() / 1000;
        setLivingMood(decision.emotion || 'neutral', 0.78, decision.emotion === 'grudge');
        if (decision.marker) character.showComicMarker(decision.marker, 2.4);
        say(decision.speech, { mood: decision.emotion || 'neutral', duration: 4.8, recordInHistory: true });
      }
      const ollamaGoal = decision?.goal;
      if (ollamaGoal && isGoalValidForWorld(ollamaGoal, getSceneContext())) {
        runMindProject(ollamaGoal, seq, decision?.target || null);
        return;
      }
    } finally {
      autonomyDecisionInFlight = false;
    }
  }

  const nextProject = mind.pickNextProject(snapshot, brain.memory);
  runMindProject(nextProject, seq);
}

// --- Raycasting: Direct Interactive Block Pick-Up/Stack/Toss + Ball Drag/Kick + Character Poke ---
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.2);
const blockDragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.58);
const dragIntersectPt = new THREE.Vector3();

let pointerDownPos = { x: 0, y: 0 };
let grabbedBallId = null;
let grabbedBlockId = null;
let grabStartWorld = new THREE.Vector3();
let lastDragWorld = new THREE.Vector3();
let ballGrabOffsetX = 0;
let ballGrabOffsetZ = 0;
let ballDragVelX = 0;
let ballDragVelZ = 0;
let lastBallDragAt = 0;
let ballDragLifted = false;
let blockGrabOffsetX = 0;
let blockGrabOffsetZ = 0;
let blockDragVelX = 0;
let blockDragVelZ = 0;
let lastBlockDragAt = 0;
let towerHeightAtBlockGrab = 1;
let hadHerRecentTowerAtGrab = false;

function updatePointerFromEvent(e) {
  const rect = canvas.getBoundingClientRect();
  pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
}

function startChasingBall(ballId) {
  watchingBallId = ballId;
  watchClearTimer = 3.4;
  if (isBusyTalking || isDeliveringLetter || brain.memory.grudge >= 3) return;
  cancelLivingSequence(true);
  const seq = activeSequenceId;
  autonomyCooldown = 10;

  // Give the thrown ball a short beat to fly/bounce while she tracks it, then trot over to play!
  setTimeout(() => {
    if (seq !== activeSequenceId || isBusyTalking || isDeliveringLetter || heldBallId || heldBlockId) return;
    if (world.getBallState(ballId)) {
      chasingBallId = ballId;
      chaseStartedAt = performance.now() / 1000;
      chaseDistanceTravelled = 0;
      const initial = world.getBallState(ballId);
      chaseLastX = initial?.x ?? null;
      chaseLastZ = initial?.z ?? null;
    }
  }, 460);
}

let lastHoverRaycastAt = 0;
let lastCanvasCursor = '';
function setCanvasCursor(next) {
  if (lastCanvasCursor !== next) {
    lastCanvasCursor = next;
    canvas.style.cursor = next;
  }
}

canvas.addEventListener('pointermove', (e) => {
  if (isOrbitDragging && !grabbedBallId && !grabbedBlockId) return;

  if (!grabbedBallId && !grabbedBlockId) {
    const now = performance.now();
    if (now - lastHoverRaycastAt < 50) return;
    lastHoverRaycastAt = now;
  }

  updatePointerFromEvent(e);
  raycaster.setFromCamera(pointer, world.camera);

  if (grabbedBallId) {
    const b = world.getBallState(grabbedBallId);
    const movedPx = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
    if (b && raycaster.ray.intersectPlane(groundPlane, dragIntersectPt)) {
      let tx = dragIntersectPt.x + ballGrabOffsetX;
      let tz = dragIntersectPt.z + ballGrabOffsetZ;
      const maxR = world.platformRadius - 0.55;
      const d = Math.hypot(tx, tz);
      if (d > maxR) {
        tx = (tx / d) * maxR;
        tz = (tz / d) * maxR;
      }

      const nowMs = performance.now();
      const dtSec = Math.max(0.008, (nowMs - lastBallDragAt) / 1000);
      lastBallDragAt = nowMs;
      const rawVx = (tx - lastDragWorld.x) / dtSec;
      const rawVz = (tz - lastDragWorld.z) / dtSec;
      ballDragVelX = ballDragVelX * 0.45 + rawVx * 0.55;
      ballDragVelZ = ballDragVelZ * 0.45 + rawVz * 0.55;
      lastDragWorld.set(tx, 0.25, tz);

      if (movedPx > 8) {
        ballDragLifted = true;
        const below = world.findSupportSurfaceAt(tx, 3.0, tz, b.r, grabbedBallId, true);
        const liftY = below ? below.topY + b.r + 0.24 : b.r + 0.34;
        world.setBallHeld(grabbedBallId, { x: tx, y: liftY, z: tz }, 'player');
        if (!isBusyTalking && !isDeliveringLetter && brain.memory.grudge < 3) {
          character.setWatchTarget({ x: tx, y: liftY, z: tz });
          watchClearTimer = 2.2;
        }
      }
    }
    setCanvasCursor('grabbing');
    return;
  }

  if (grabbedBlockId) {
    const blk = world.getBlockState(grabbedBlockId);
    if (blk && raycaster.ray.intersectPlane(blockDragPlane, dragIntersectPt)) {
      let tx = dragIntersectPt.x + blockGrabOffsetX;
      let tz = dragIntersectPt.z + blockGrabOffsetZ;
      const maxR = world.platformRadius - 0.65;
      const d = Math.hypot(tx, tz);
      if (d > maxR) {
        tx = (tx / d) * maxR;
        tz = (tz / d) * maxR;
      }

      const nowMs = performance.now();
      const dtSec = Math.max(0.008, (nowMs - lastBlockDragAt) / 1000);
      lastBlockDragAt = nowMs;
      const rawVx = (tx - lastDragWorld.x) / dtSec;
      const rawVz = (tz - lastDragWorld.z) / dtSec;
      blockDragVelX = blockDragVelX * 0.45 + rawVx * 0.55;
      blockDragVelZ = blockDragVelZ * 0.45 + rawVz * 0.55;
      lastDragWorld.set(tx, 0.58, tz);

      // Lift higher when hovering over another block OR wooden bench seat so stacking/placing is effortless!
      const belowBlock = world.getStackTopAt(tx, tz, grabbedBlockId, 0.44);
      const belowSurf = !belowBlock
        ? world.findSupportSurfaceAt(tx, 3.0, tz, blk.halfS, grabbedBlockId, true)
        : null;
      const topBelow = belowBlock
        ? belowBlock.topY
        : belowSurf && belowSurf.kind === 'bench'
          ? belowSurf.topY
          : 0;
      const liftY = topBelow > 0 ? topBelow + blk.halfS + 0.30 : blk.halfS + 0.48;
      world.setBlockHeld(grabbedBlockId, 'player', { x: tx, y: liftY, z: tz });

      // She follows the floating block with her head & green eyes as you move it!
      if (!isBusyTalking && !isDeliveringLetter && brain.memory.grudge < 3) {
        character.setWatchTarget({ x: tx, y: liftY, z: tz });
        watchClearTimer = 2.2;
      }
    }
    setCanvasCursor('grabbing');
    return;
  }

  const balls = world.getBalls();
  if (balls.length > 0 && raycaster.intersectObjects(balls.map((b) => b.ballMesh), false).length > 0) {
    setCanvasCursor('pointer');
    return;
  }
  const blocks = world.getBlocks();
  if (blocks.length > 0 && raycaster.intersectObjects(blocks.map((b) => b.boxMesh), false).length > 0) {
    setCanvasCursor('grab');
    return;
  }
  const tttCells = world.getTicTacToeCellMeshes();
  if (tttCells.length > 0 && raycaster.intersectObjects(tttCells, false).length > 0) {
    setCanvasCursor('pointer');
    return;
  }
  const musicMeshes = world.getMusicBoxMeshes();
  if (musicMeshes.length > 0 && raycaster.intersectObjects(musicMeshes, false).length > 0) {
    setCanvasCursor('pointer');
    return;
  }
  setCanvasCursor('');
});

canvas.addEventListener('pointerdown', (e) => {
  pointerDownPos = { x: e.clientX, y: e.clientY };
  voice.ensureContext();
  if (isDeliveringLetter) return;

  updatePointerFromEvent(e);
  raycaster.setFromCamera(pointer, world.camera);

  // 1. Check interactive balls first
  const ballMeshes = world.getBalls().map((b) => b.ballMesh);
  if (ballMeshes.length > 0) {
    const hits = raycaster.intersectObjects(ballMeshes, false);
    if (hits.length > 0) {
      const ballId = hits[0].object.userData.ballId;
      const b = world.getBallState(ballId);
      if (b) {
        if (heldBallId === ballId) {
          dropHeldBall(0);
          cancelLivingSequence(false);
          mind.observeEvent('player_snatched_item', 'você pegou a bola direto da mão dela');
          if (brain.memory.grudge < 3) {
            setLivingMood('grudge', 0.88, true);
            character.lookAt(world.camera.position.x, world.camera.position.z);
          }
        }
        grabbedBallId = ballId;
        ballDragLifted = false;
        ballDragVelX = 0;
        ballDragVelZ = 0;
        lastBallDragAt = performance.now();
        controls.enabled = false;
        grabStartWorld.set(b.x, b.y, b.z);
        lastDragWorld.set(b.x, b.y, b.z);
        if (raycaster.ray.intersectPlane(groundPlane, dragIntersectPt)) {
          ballGrabOffsetX = b.x - dragIntersectPt.x;
          ballGrabOffsetZ = b.z - dragIntersectPt.z;
          grabStartWorld.set(b.x, b.y, b.z);
          lastDragWorld.set(b.x, b.y, b.z);
        } else {
          ballGrabOffsetX = 0;
          ballGrabOffsetZ = 0;
        }
        if (activeCountDisruptionHandler) {
          activeCountDisruptionHandler(
            { x: b.x, y: b.y, z: b.z },
            'você mexeu na bola bem no meio da contagem dela'
          );
        }
        return;
      }
    }
  }

  // 2. Check pickable 3D blocks (lift, drag, stack, or toss!)
  const blockMeshes = world.getBlocks().map((b) => b.boxMesh);
  if (blockMeshes.length > 0) {
    const hits = raycaster.intersectObjects(blockMeshes, false);
    if (hits.length > 0) {
      const blockId = hits[0].object.userData.blockId;
      const blk = world.getBlockState(blockId);
      if (blk) {
        // Invalidate any earlier block settle poller so a newly held cube isn't misread as knocked!
        blockReleaseSeq += 1;

        // If she was currently carrying this cube, you snatch it right from her hands!
        if (heldBlockId === blockId) {
          heldBlockId = null;
          character.setHoldingItem(null);
          cancelLivingSequence(false);
          mind.observeEvent('player_snatched_item', 'você pegou o bloco direto da mão dela');
          if (brain.memory.grudge < 3) {
            setLivingMood('grudge', 0.94, true);
            character.lookAt(world.camera.position.x, world.camera.position.z);
            if (!isBusyTalking && Math.random() < 0.8) {
              say(Math.random() < 0.5 ? 'ei. eu tava levando.' : 'devolve.', {
                mood: 'grudge',
                duration: 3.2,
                recordInHistory: true,
              });
            }
          }
        }
        // Record real standing tower height BEFORE world.setBlockHeld marks this block as held!
        towerHeightAtBlockGrab = getSceneContext().maxTowerHeight;
        hadHerRecentTowerAtGrab =
          Date.now() - mind.herLastBuiltTowerAt < 75000 && towerHeightAtBlockGrab >= 2;

        grabbedBlockId = blockId;
        controls.enabled = false;
        blockDragPlane.constant = -(blk.y + 0.36);
        if (raycaster.ray.intersectPlane(blockDragPlane, dragIntersectPt)) {
          blockGrabOffsetX = blk.x - dragIntersectPt.x;
          blockGrabOffsetZ = blk.z - dragIntersectPt.z;
        } else {
          blockGrabOffsetX = 0;
          blockGrabOffsetZ = 0;
        }
        blockDragVelX = 0;
        blockDragVelZ = 0;
        lastBlockDragAt = performance.now();
        lastDragWorld.set(blk.x, blk.y + 0.36, blk.z);
        world.setBlockHeld(blockId, 'player', { x: blk.x, y: blk.y + 0.36, z: blk.z });
        voice.playChime('pop');
        canvas.style.cursor = 'grabbing';
        if (activeCountDisruptionHandler) {
          activeCountDisruptionHandler(
            { x: blk.x, y: blk.y + 0.36, z: blk.z },
            'você pegou um bloco bem no meio da contagem dela'
          );
        }
        if (!isBusyTalking && brain.memory.grudge < 3) {
          character.setWatchTarget({ x: blk.x, y: blk.y + 0.36, z: blk.z });
          watchClearTimer = 2.5;
        }
      }
    }
  }
});

function releaseGrabbedObject(clientX, clientY, cancelled = false) {
  const moved = cancelled
    ? 12
    : Math.hypot(clientX - pointerDownPos.x, clientY - pointerDownPos.y);

  // Release a grabbed 3D block: gentle stack/place OR flick-throw!
  if (grabbedBlockId) {
    const blockId = grabbedBlockId;
    const grabbedTowerH = towerHeightAtBlockGrab;
    const hadHerRecentTower = hadHerRecentTowerAtGrab;
    grabbedBlockId = null;
    towerHeightAtBlockGrab = 1;
    hadHerRecentTowerAtGrab = false;
    controls.enabled = true;
    canvas.style.cursor = '';

    const blk = world.getBlockState(blockId);
    if (blk) {
      const timeSinceMove = (performance.now() - lastBlockDragAt) / 1000;
      const velDecay = cancelled || timeSinceMove > 0.12 ? 0 : 1;
      const vx = Math.max(-5.8, Math.min(5.8, blockDragVelX * 0.55 * velDecay));
      const vz = Math.max(-5.8, Math.min(5.8, blockDragVelZ * 0.55 * velDecay));
      const hSpeed = Math.hypot(vx, vz);

      if (!cancelled && moved <= 7) {
        // Quick tap without dragging: cute little hop & twist in place
        world.releaseBlock(blockId, 0, 0.2, 0, 0);
        world.nudgeBlock(blockId, 0, 1.5, 0, (Math.random() < 0.5 ? 1 : -1) * 2.8);
      } else if (cancelled || hSpeed < 0.85) {
        // Gentle release: drops cleanly straight down (or snaps neatly onto a block underneath!)
        world.releaseBlock(blockId, 0, 0.05, 0, 0);
      } else {
        // Flicked / tossed across the platform!
        world.releaseBlock(
          blockId,
          vx,
          Math.min(3.4, 1.1 + hSpeed * 0.32),
          vz,
          (Math.random() - 0.5) * hSpeed * 1.1
        );
      }
      world.showGroundRipple(blk.x, blk.z);
      watchingBlockId = blockId;
      watchClearTimer = 2.6;
      autonomyCooldown = Math.min(autonomyCooldown, 3.8);

      // Wait until the released block (and any disturbed blocks) physically settle (up to 1.8s)
      const reactSeq = activeSequenceId;
      const myReleaseSeq = ++blockReleaseSeq;
      const releaseStartedAt = performance.now();
      const maxSettleMs = 1800;

      const pollBlockSettled = () => {
        if (
          myReleaseSeq !== blockReleaseSeq ||
          grabbedBlockId ||
          reactSeq !== activeSequenceId ||
          isBusyTalking ||
          isDeliveringLetter ||
          brain.memory.grudge >= 3
        ) {
          return;
        }
        const settled = world.getBlockState(blockId);
        if (!settled || settled.held) return;

        const elapsedMs = performance.now() - releaseStartedAt;
        const allBlocks = world.getBlocks();
        const targetSettled = isBlockSettled(settled, allBlocks);
        const othersSettled = allBlocks.every((b) => b.held || isBlockSettled(b, allBlocks));

        if ((!targetSettled || !othersSettled) && elapsedMs < maxSettleMs) {
          setTimeout(pollBlockSettled, 65);
          return;
        }

        const afterSnap = getSceneContext();
        const landedStacked = settled.y > settled.halfS + 0.16;
        const outcome = classifyBlockReleaseOutcome({
          towerHeightAtGrab: grabbedTowerH,
          afterTowerHeight: afterSnap.maxTowerHeight,
          hadHerRecentTower,
          landedStacked,
          movedPx: moved,
          throwSpeed: hSpeed,
        });

        if (outcome === 'player_stacked_block') {
          const evSummary =
            afterSnap.maxTowerHeight >= 3
              ? 'você empilhou os três blocos numa torre alta'
              : 'você empilhou um bloco em cima do outro';
          mind.observeEvent('player_stacked_block', evSummary, { height: afterSnap.maxTowerHeight });
          character.lookAt(settled.x, settled.z);
          character.curiousNod();
          setLivingMood(afterSnap.maxTowerHeight >= 3 ? 'surprised' : 'curious', 0.88, false);
          if (afterSnap.maxTowerHeight >= 3) character.showComicMarker('!', 1.8);
          triggerAutonomousThoughtPulse(
            { type: 'player_stacked_block', summary: evSummary },
            reactSeq,
            { highSignal: true, allowLocalFallback: true, localChance: 0.85 }
          );
        } else if (outcome === 'player_knocked_her_tower') {
          // Faithful 4th-wall beat: ! startle -> brief look at fallen block -> slow turn to camera -> silent beat -> coherent hurt/flustered reaction
          const evSummary = 'você derrubou a torre de blocos que ela tinha montado';
          mind.observeEvent('player_knocked_her_tower', evSummary);
          cancelLivingSequence(false);
          const beatSeq = activeSequenceId;
          autonomyCooldown = 10;

          character.startleHop();
          setLivingMood('surprised', 0.84, false);
          character.lookAt(settled.x, settled.z);
          character.setWatchTarget({ x: settled.x, y: settled.y, z: settled.z });
          character.setPeekingDown(true);
          character.setHandsTucked(true);

          setTimeout(() => {
            if (
              beatSeq !== activeSequenceId ||
              isBusyTalking ||
              isDeliveringLetter ||
              brain.memory.grudge >= 3
            ) {
              return;
            }
            character.setPeekingDown(false);
            if (!grabbedBlockId && !grabbedBallId) {
              watchingBlockId = null;
              watchClearTimer = 0;
              character.setWatchTarget(null);
              character.lookAt(world.camera.position.x, world.camera.position.z);
              character.glanceAt(0, 0);
            }

            setTimeout(() => {
              if (
                beatSeq !== activeSequenceId ||
                isBusyTalking ||
                isDeliveringLetter ||
                brain.memory.grudge >= 3
              ) {
                return;
              }
              character.setHandsTucked(false);
              triggerAutonomousThoughtPulse(
                { type: 'player_knocked_her_tower', summary: evSummary },
                beatSeq,
                { highSignal: true, allowLocalFallback: true, localChance: 1.0 }
              );
            }, 680);
          }, 620);
        } else if (outcome === 'player_tossed_block') {
          if (performance.now() - lastCountDisruptedAt < 2800) {
            return;
          }
          const evSummary = 'você jogou um bloco pela plataforma';
          mind.observeEvent('player_tossed_block', evSummary);
          character.lookAt(settled.x, settled.z);
          setLivingMood('surprised', 0.75, false);
          triggerAutonomousThoughtPulse(
            { type: 'player_tossed_block', summary: evSummary },
            reactSeq,
            { highSignal: false, allowLocalFallback: true, localChance: 0.55 }
          );
        }
      };

      setTimeout(pollBlockSettled, 120);
    }
    return true;
  }

  // Release a grabbed interactive ball: Gentle placement onto block/bench/rock OR flick-throw OR click-kick!
  if (grabbedBallId) {
    const ballId = grabbedBallId;
    const wasLifted = ballDragLifted;
    grabbedBallId = null;
    ballDragLifted = false;
    controls.enabled = true;
    canvas.style.cursor = '';

    const b = world.getBallState(ballId);
    if (b) {
      const timeSinceMove = (performance.now() - lastBallDragAt) / 1000;
      const velDecay = cancelled || timeSinceMove > 0.14 ? 0 : 1;
      const vx = Math.max(-6.8, Math.min(6.8, ballDragVelX * 0.58 * velDecay));
      const vz = Math.max(-6.8, Math.min(6.8, ballDragVelZ * 0.58 * velDecay));
      const hSpeed = Math.hypot(vx, vz);

      if (wasLifted) {
        const belowSurf = world.findSupportSurfaceAt(b.x, b.y, b.z, b.r, ballId, false);
        if (cancelled || hSpeed < 1.25) {
          // Gentle release: place neatly on top of block/bench/rock (or softly drop on floor!)
          world.releaseBall(ballId, 0, -0.05, 0, { gentleSnap: true });
          voice.playChime('pop');
          world.showGroundRipple(b.x, b.z);
          watchingBallId = ballId;
          watchClearTimer = 2.4;
          saveBallsTimer = 2.0;

          if (belowSurf && !cancelled) {
            const reactSeq = activeSequenceId;
            setTimeout(() => {
              if (reactSeq !== activeSequenceId || isBusyTalking || isDeliveringLetter || brain.memory.grudge >= 3) return;
              const live = world.getBallState(ballId);
              if (live && !live.held && (live.restingOn === belowSurf.id || live.y >= belowSurf.topY + live.r - 0.04)) {
                mind.observeEvent(
                  'player_placed_ball_on_surface',
                  `você equilibrou a bola em cima de ${belowSurf.label}`
                );
                character.lookAt(live.x, live.z);
                character.curiousNod();
                setLivingMood('curious', 0.85, false);
                triggerAutonomousThoughtPulse(
                  {
                    type: 'player_placed_ball_on_surface',
                    summary: `você equilibrou a bola em cima de ${belowSurf.label}`,
                  },
                  reactSeq,
                  { highSignal: true, allowLocalFallback: true, localChance: 0.85 }
                );
              }
            }, 420);
          }
        } else {
          // Flick-thrown across the platform!
          const vy = Math.min(4.4, 1.5 + hSpeed * 0.42);
          world.releaseBall(ballId, vx, vy, vz, { gentleSnap: false });
          world.showGroundRipple(b.x, b.z);
          voice.playChime('kick');
          saveBallsTimer = 2.5;
          startChasingBall(ballId);
        }
      } else if (!cancelled) {
        // Quick tap without dragging: kick playfully toward her!
        const charPos = character.getPosition();
        const toCharX = charPos.x - b.x;
        const toCharZ = charPos.z - b.z;
        const distToChar = Math.hypot(toCharX, toCharZ);

        let dirX;
        let dirZ;
        if (distToChar > 1.35) {
          dirX = toCharX / distToChar;
          dirZ = toCharZ / distToChar;
        } else {
          dirX = b.x - world.camera.position.x;
          dirZ = b.z - world.camera.position.z;
          const len = Math.hypot(dirX, dirZ) || 1;
          dirX /= len;
          dirZ /= len;
        }
        const speed = 4.4 + Math.random() * 1.1;
        world.kickBall(ballId, dirX * speed, 3.2, dirZ * speed);
        world.showGroundRipple(b.x, b.z);
        voice.playChime('kick');
        saveBallsTimer = 2.5;
        startChasingBall(ballId);
      } else {
        world.releaseBall(ballId, 0, 0, 0, { gentleSnap: true });
      }
    }
    return true;
  }

  return false;
}

canvas.addEventListener('pointerup', (e) => {
  if (releaseGrabbedObject(e.clientX, e.clientY, false)) {
    return;
  }

  const moved = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);

  // Gentle poke directly on character, active Tic-Tac-Toe cells, or winding Music Box (NO click-to-walk on ground or static props!)
  if (moved > 6 || isDeliveringLetter) return;

  updatePointerFromEvent(e);
  raycaster.setFromCamera(pointer, world.camera);

  // 1. Active Tic-Tac-Toe floor square click
  const tttCells = world.getTicTacToeCellMeshes();
  if (tttCells.length > 0) {
    const tttHits = raycaster.intersectObjects(tttCells, false);
    if (tttHits.length > 0) {
      handlePlayerTicTacToeMove(tttHits[0].object.userData.cellIndex);
      return;
    }
  }

  // 2. Winding the miniature Carousel Music Box directly (no click-to-walk!)
  const musicMeshes = world.getMusicBoxMeshes();
  if (musicMeshes.length > 0) {
    const mbHits = raycaster.intersectObjects(musicMeshes, false);
    if (mbHits.length > 0) {
      startMusicBoxExperience(true);
      return;
    }
  }

  // 3. Gentle poke directly on character
  const hits = raycaster.intersectObjects(character.root.children, true);
  if (hits.length > 0) {
    cancelLivingSequence();
    autonomyCooldown = 7;
    const nowMs = Date.now();
    recentPokeCount = nowMs - lastPokeAt < 7500 ? recentPokeCount + 1 : 1;
    lastPokeAt = nowMs;
    mind.observeEvent('player_poked_her', 'você cutucou ela');

    if (brain.memory.grudge >= 3) {
      setLivingMood('grudge', 1.0, true);
      character.lookAt(world.camera.position.x, world.camera.position.z);
      if (recentPokeCount >= 3 && world.getBlocks().some((b) => !b.held)) {
        say('chega.', { mood: 'grudge', duration: 3.0, recordInHistory: true });
        performThrowBlockAtCamera(activeSequenceId);
      } else {
        say('para.', { mood: 'grudge', duration: 3.5 });
      }
    } else if (recentPokeCount >= 3) {
      // Getting poked repeatedly makes her genuinely irritated & glaring right at you!
      setLivingMood('grudge', 0.96, true);
      character.lookAt(world.camera.position.x, world.camera.position.z);
      character.glanceAt(0, 0);
      say('ei. para de me cutucar.', { mood: 'grudge', duration: 3.6, recordInHistory: true });
    } else {
      character.lookAt(world.camera.position.x, world.camera.position.z);
      setLivingMood('surprised', 0.82, false);
      if (Math.random() < 0.72) {
        const pokes = ['...', 'para.', 'hm? o que foi?'];
        say(pokes[Math.floor(Math.random() * pokes.length)], { mood: 'surprised', duration: 3.2 });
      }
    }
  }
});

// Safety net: releasing off-canvas, pointercancel, or window blur never leaves controls locked
window.addEventListener('pointerup', (e) => {
  if (grabbedBlockId || grabbedBallId) {
    releaseGrabbedObject(e.clientX, e.clientY, false);
  }
});
window.addEventListener('pointercancel', () => {
  if (grabbedBlockId || grabbedBallId) {
    releaseGrabbedObject(0, 0, true);
  }
});
window.addEventListener('blur', () => {
  if (grabbedBlockId || grabbedBallId) {
    releaseGrabbedObject(0, 0, true);
  }
});

// --- Subtle Typing Awareness: glances calmly toward you when you start typing ---
let lastTypingNoticeAt = 0;
chatInput.addEventListener('input', () => {
  const now = performance.now();
  if (!chatInput.value.trim() || isBusyTalking || isDeliveringLetter || now - lastTypingNoticeAt < 2200) {
    return;
  }
  lastTypingNoticeAt = now;
  character.setPeekingDown(false);
  character.lookAt(world.camera.position.x, world.camera.position.z);
  character.glanceAt(0, 0);
  autonomyCooldown = Math.max(autonomyCooldown, 5.5);
});

// --- Safe Scene Object & Tic-Tac-Toe Removal + Scene Manager UI ---
function spawnBallQuick(colorArg = '', options = {}) {
  const { announce = true } = options;
  if (customObjects.length >= 5) {
    if (announce) say('já tem demais.', { mood: 'neutral', duration: 3.5 });
    return null;
  }

  const color = BALL_COLOR_MAP[colorArg] || '#e2e1dc';
  const charPos = character.getPosition();
  const dropAngle = Math.random() * Math.PI * 2;
  let px = charPos.x + Math.cos(dropAngle) * 1.95;
  let pz = charPos.z + Math.sin(dropAngle) * 1.95;
  const maxR = world.platformRadius - 1.5;
  const d = Math.hypot(px, pz);
  if (d > maxR) {
    px = (px / d) * maxR;
    pz = (pz / d) * maxR;
  }
  for (const p of world.props) {
    if (p.isBall) continue;
    const dx = px - p.x;
    const dz = pz - p.z;
    const pd = Math.hypot(dx, dz);
    const minD = p.radius + 0.55;
    if (pd < minD) {
      const nx = pd > 0.01 ? dx / pd : 1;
      const nz = pd > 0.01 ? dz / pd : 0;
      px = p.x + nx * minD;
      pz = p.z + nz * minD;
    }
  }

  const spec = {
    id: `ball_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
    type: 'sphere',
    name: 'bola',
    description: '',
    color,
    x: Number(px.toFixed(2)),
    z: Number(pz.toFixed(2)),
  };

  const prop = world.spawnCustomObject(spec, true);
  if (!prop) return null;

  cancelLivingSequence();
  const seq = activeSequenceId;
  customObjects.push(spec);
  saveCustomObjects();
  world.showGroundRipple(spec.x, spec.z);
  voice.playChime('kick');
  autonomyCooldown = 10;
  mind.observeEvent('player_spawned_ball', 'você criou uma bola nova na plataforma');
  renderSceneModal();

  if (brain.memory.grudge < 3 && announce) {
    character.lookAt(spec.x, spec.z);
    character.setWatchTarget({ x: spec.x, y: 0.4, z: spec.z });
    setLivingMood('surprised', 0.85, true);
    character.showComicMarker('!', 1.6);

    walkToProp(prop, false, async () => {
      if (seq !== activeSequenceId || !world.hasProp(prop.id)) return;
      const b = world.getBallState(prop.id);
      if (!b) return;
      character.lookAt(b.x, b.z);
      character.setWatchTarget({ x: b.x, y: b.y, z: b.z });
      character.setHandsTucked(true);
      character.setPeekingDown(true);

      setTimeout(() => {
        if (seq !== activeSequenceId || !world.hasProp(prop.id)) return;
        const liveBall = world.getBallState(prop.id);
        character.setHandsTucked(false);
        character.setPeekingDown(false);
        if (!liveBall || liveBall.held) return;

        character.reachOut({ height: 'low', targetY: liveBall.y, hands: 'right', duration: 0.66 });
        setTimeout(async () => {
          if (seq !== activeSequenceId || !world.hasProp(prop.id)) return;
          const curBall = world.getBallState(prop.id);
          const curPos = character.getPosition();
          if (curBall && !curBall.held && Math.hypot(curBall.x - curPos.x, curBall.z - curPos.z) < 1.35) {
            let dx = curBall.x - curPos.x;
            let dz = curBall.z - curPos.z;
            const dLen = Math.hypot(dx, dz) || 1;
            dx /= dLen;
            dz /= dLen;
            world.kickBall(curBall.id, dx * 2.1, 1.15, dz * 2.1);
            voice.playChime('bounce');
            watchingBallId = curBall.id;
            watchClearTimer = 2.8;
            saveBallsTimer = 2.5;
          }

          const res = await brain.reactToCreatedObject(spec, getSceneContext());
          if (!res || seq !== activeSequenceId) return;
          const finalMood = setLivingMood(res.emotion || 'curious', 0.82, false);
          if (res.marker && res.marker !== 'cloud') character.showComicMarker(res.marker, 2.2);
          if (res.reply && !res.silent) {
            say(res.reply, { mood: finalMood, duration: 4.8 });
          }
        }, 210);
      }, 720);
    });
  }
  return prop;
}

/**
 * Safely clears and removes the Tic-Tac-Toe board, interrupting any pending AI turn
 * with zero deadlocks or null references and triggering an organic emotional reaction.
 */
function safeClearTicTacToe({ silent = false } = {}) {
  const wasActive = ttt.active || world.isTicTacToeVisible();
  const prevSit = ttt.active && ttt.status === 'playing' ? evaluateBoardSituation(ttt.board, ttt.turn) : null;
  const wasInFlight = tttMoveInFlight;

  stopTicTacToeGame();
  if (wasActive || wasInFlight) {
    cancelLivingSequence(false, false);
    mind.currentProject = null;
    autonomyCooldown = 5.5 + Math.random() * 2.5;
    mind.observeEvent('ttt_cleared', 'você limpou o tabuleiro do jogo da velha');
    voice.playChime('pop');
  }

  if (!silent && wasActive && !isBusyTalking && !isDeliveringLetter && brain.memory.grudge < 3) {
    character.lookAt(world.camera.position.x, world.camera.position.z);
    if (prevSit && (prevSit.state === 'ai_immediate_win' || prevSit.state === 'ai_advantage')) {
      setLivingMood('grudge', 0.88, true);
      say('ei... eu tava ganhando.', { mood: 'grudge', duration: 3.6, recordInHistory: true });
    } else if (prevSit && prevSit.state === 'ai_doomed') {
      setLivingMood('flustered', 0.82, false);
      say('ah... apagou bem na hora. tanto faz.', { mood: 'flustered', duration: 3.6, recordInHistory: true });
    } else {
      setLivingMood('confused', 0.72, false);
      say('tá. apaguei o chão.', { mood: 'confused', duration: 3.2, recordInHistory: true });
    }
  }
  renderSceneModal();
  return wasActive;
}

/**
 * Atomically cleans up every character, physics, pointer, audio, and AI reference
 * pointing to removed scene objects so removing ANY object mid-action never throws or deadlocks!
 */
function handleObjectsRemovedCleanup(removedList = [], options = {}) {
  const { silent = false } = options;
  if (!Array.isArray(removedList) || removedList.length === 0) return;

  const removedIds = new Set(removedList.map((r) => r.id));
  let wasInterruptedMidAction = false;
  let wasHoldingRemoved = false;

  if (heldBallId && removedIds.has(heldBallId)) {
    heldBallId = null;
    character.setHoldingItem(null);
    wasInterruptedMidAction = true;
    wasHoldingRemoved = true;
  }
  if (heldBlockId && removedIds.has(heldBlockId)) {
    heldBlockId = null;
    character.setHoldingItem(null);
    wasInterruptedMidAction = true;
    wasHoldingRemoved = true;
  }
  if (grabbedBallId && removedIds.has(grabbedBallId)) {
    grabbedBallId = null;
    ballDragLifted = false;
    controls.enabled = true;
    canvas.style.cursor = '';
  }
  if (grabbedBlockId && removedIds.has(grabbedBlockId)) {
    grabbedBlockId = null;
    controls.enabled = true;
    canvas.style.cursor = '';
  }
  if (chasingBallId && removedIds.has(chasingBallId)) {
    chasingBallId = null;
    chaseGoalX = Infinity;
    chaseGoalZ = Infinity;
    wasInterruptedMidAction = true;
  }
  if (watchingBallId && removedIds.has(watchingBallId)) {
    watchingBallId = null;
    character.setWatchTarget(null);
  }
  if (watchingBlockId && removedIds.has(watchingBlockId)) {
    watchingBlockId = null;
    character.setWatchTarget(null);
  }
  if (activeTargetPropId && removedIds.has(activeTargetPropId)) {
    wasInterruptedMidAction = true;
  }
  if (removedIds.has('bench') && character.isSitting()) {
    character.setSitting(false);
    wasInterruptedMidAction = true;
  }
  if (removedIds.has('easel') && character.isDrawing()) {
    character.setDrawing(false);
    world.cancelEaselDrawing();
    wasInterruptedMidAction = true;
  }
  if (removedIds.has('music_box')) {
    if (voice.isMusicBoxPlaying()) {
      voice.stopMusicBox(false);
      wasInterruptedMidAction = true;
    }
    world.stopMusicBox();
    character.setMusicAura(false);
  }
  if (activeCountDisruptionHandler) {
    wasInterruptedMidAction = true;
  }

  // Sync persisted custom balls list
  const prevBallLen = customObjects.length;
  customObjects = customObjects.filter((o) => !removedIds.has(o.id));
  if (customObjects.length !== prevBallLen) {
    saveCustomObjects();
  }

  if (wasInterruptedMidAction) {
    // Safely abort active sequence without touching already-removed objects, keeping autonomy loop alive!
    cancelLivingSequence(false, false);
    mind.currentProject = null;
  }

  voice.playChime('pop');
  autonomyCooldown = Math.max(4.5, Math.min(autonomyCooldown, 6.5));
  renderSceneModal();

  const platformNowEmpty = world.props.length === 0;

  if (platformNowEmpty) {
    mind.observeEvent('scene_cleared', 'você removeu todos os objetos da plataforma');
  } else if (wasInterruptedMidAction) {
    const label = removedList[0]?.label || 'isso';
    mind.observeEvent('object_removed_mid_action', `você tirou ${label} bem quando ela estava usando`);
  } else {
    mind.observeEvent('player_removed_ball', `você tirou ${removedList.length > 1 ? 'objetos' : removedList[0].label} da plataforma`);
  }

  if (silent || isBusyTalking || isDeliveringLetter || brain.memory.grudge >= 3) return;

  character.lookAt(world.camera.position.x, world.camera.position.z);
  if (platformNowEmpty) {
    setLivingMood('sad', 0.86, false);
    say('tirou tudo... ficou só o branco agora.', { mood: 'sad', duration: 4.2, recordInHistory: true });
  } else if (wasHoldingRemoved) {
    character.startleHop();
    setLivingMood('surprised', 0.92, true);
    say('ei... sumiu da minha mão!', { mood: 'surprised', duration: 3.8, recordInHistory: true });
  } else if (wasInterruptedMidAction) {
    character.startleHop();
    setLivingMood('confused', 0.88, false);
    character.showComicMarker('!?', 2.0);
    const lines = ['ei... cadê? eu tava usando.', 'sumiu bem na minha frente.', 'ué... tava ali agora.'];
    say(lines[Math.floor(Math.random() * lines.length)], { mood: 'confused', duration: 3.8, recordInHistory: true });
  } else {
    setLivingMood('surprised', 0.78, false);
    if (Math.random() < 0.7) {
      say(removedList.length > 1 ? 'sumiram.' : 'sumiu.', { mood: 'surprised', duration: 3.2, recordInHistory: true });
    }
  }
}

function safeRemoveSceneObject(id, options = {}) {
  const removed = world.removeSceneObject(id);
  if (!removed) return null;
  handleObjectsRemovedCleanup([removed], options);
  return removed;
}

function safeRemoveAllObjects(scope = 'all', options = {}) {
  const { includeTicTacToe = false, silent = false } = options;
  const removed = world.removeAllObjects(scope);
  if (includeTicTacToe) {
    safeClearTicTacToe({ silent: true });
  }
  if (removed.length > 0) {
    handleObjectsRemovedCleanup(removed, { silent });
  } else if (includeTicTacToe && !silent) {
    say('não tinha mais nada no chão.', { mood: 'neutral', duration: 3.0 });
  }
  renderSceneModal();
  return removed;
}

function safeRestoreDefaultObjects({ silent = false } = {}) {
  const restored = world.restoreDefaultObjects();
  renderSceneModal();
  if (restored.length > 0) {
    voice.playChime('pop');
    autonomyCooldown = 5.5;
    if (!silent && !isBusyTalking && !isDeliveringLetter && brain.memory.grudge < 3) {
      setLivingMood('curious', 0.82, false);
      character.showComicMarker('!', 1.6);
      say('voltou tudo pro lugar.', { mood: 'curious', duration: 3.4, recordInHistory: true });
    }
  }
  return restored;
}

const CATEGORY_LABELS_PT = {
  ball: 'Bola',
  block: 'Bloco',
  prop: 'Cenário',
};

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
      safeRemoveSceneObject(obj.id);
    });

    row.appendChild(meta);
    row.appendChild(rmBtn);
    sceneObjectsList.appendChild(row);
  }
}

// --- Chat Slash Commands (/bola, /remover bola, /jogo, /remover jogo, /limpar cena, /restaurar, /musica, /desenho, /banco) ---
function handleSlashCommand(rawText) {
  const trimmed = rawText.trim();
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
    runWindMusicBoxSequence(activeSequenceId, { sitAfter: true });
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
    runDrawOnEaselProject(activeSequenceId, { subject, requestedByUser: true });
    return true;
  }

  if (/^\/(banco|sentar)$/.test(lower)) {
    if (!world.hasProp('bench')) {
      say('o banco não tá mais aqui.', { mood: 'confused', duration: 3.4 });
      return true;
    }
    cancelLivingSequence();
    runSitOnBenchProject(activeSequenceId, { requestedByUser: true });
    return true;
  }

  if (/^\/(remover|tirar|apagar|deletar)(\s+bolas?|\s+todas?)?$/.test(lower)) {
    const removeAll = /bolas|todas/.test(lower);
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
}

// --- Chat Interaction ---
chatForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  voice.ensureContext();
  const text = chatInput.value.trim();
  if (!text || isBusyTalking || isDeliveringLetter) return;

  chatInput.value = '';
  chasingBallId = null;

  if (handleSlashCommand(text)) return;

  // If a Tic-Tac-Toe round is active and the player typed a board cell ("meio", "canto superior esquerdo", "1".."9"), play it!
  if (ttt.active && ttt.status === 'playing') {
    const typedCell = parseCellFromText(text);
    if (typedCell !== null) {
      showUserEcho(text);
      if (ttt.turn === 'ai') {
        if (!tttMoveInFlight) scheduleAITicTacToeTurn();
        say('espera, é minha vez.', { mood: 'curious', duration: 2.6 });
        return;
      }
      handlePlayerTicTacToeMove(typedCell);
      return;
    }
  }

  showUserEcho(text);
  mind.markUserChat();
  cancelLivingSequence(true, !character.isSitting());
  isBusyTalking = true;
  chatSend.disabled = true;
  autonomyCooldown = 10;

  if (brain.memory.grudge < 3 && !character.isSitting()) {
    character.lookAt(world.camera.position.x, world.camera.position.z);
  }
  updateHUD();

  if (brain.settings.provider === 'offline') {
    await new Promise((r) => setTimeout(r, 340));
  }

  const res = await brain.respond(text, getSceneContext({ includeVision: true }));
  isBusyTalking = false;
  chatSend.disabled = false;

  if (!res) return;

  character.showComicMarker(null);
  const safeMarker = res.marker && res.marker !== 'cloud' ? res.marker : null;
  const finalMood = setLivingMood(res.emotion || 'neutral', 0.92, !safeMarker);
  if (safeMarker) {
    character.showComicMarker(safeMarker, 2.6);
  }

  if (finalMood === 'grudge') voice.playChime('grudge');

  if (res.silent || !res.reply) {
    hideSpeech();
  } else {
    say(res.reply, { mood: finalMood });
  }
  if (finalMood === 'flustered' && !res.action && !character.isSitting() && Math.random() < 0.55) {
    character.lookAwayShyly(world.camera.position.x, world.camera.position.z);
  } else {
    executeRequestedAction(res.action, res.moveTo, res.actionArg || null);
  }
  if (!res.action && ttt.active && ttt.status === 'playing' && ttt.turn === 'ai') {
    scheduleAITicTacToeTurn();
  }
});

// --- Mailbox Letter Delivery Sequence ("yours truly, someone." / "My AI Got a Letter") ---
letterForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  voice.ensureContext();
  const sender = letterSenderInput.value.trim();
  const body = letterBodyInput.value.trim();
  if (!body || isDeliveringLetter) return;

  closeModal(letterModal);
  letterBodyInput.value = '';
  cancelLivingSequence();
  isDeliveringLetter = true;
  chatSend.disabled = true;
  autonomyCooldown = 14;

  world.setMailboxHasLetter(true);
  voice.playChime('letter');

  const mailboxProp = world.props.find((p) => p.id === 'mailbox');
  setLivingMood('surprised', 0.82, false);
  character.showComicMarker('!', 1.8);
  say('quem mandou?', { mood: 'neutral', duration: 4.0 });

  const finishReading = async () => {
    character.reachOut({ height: 'high', hands: 'right', duration: 0.65 });
    await new Promise((r) => setTimeout(r, 220));
    world.setMailboxDoorOpen(true);
    voice.playChime('pop');
    // Takes the letter out and holds the paper sheet in both hands while reading (exact Ep 5 pose!)
    character.setHoldingItem('letter');
    character.setPeekingDown(true);
    character.lookAt(world.camera.position.x, world.camera.position.z);

    if (brain.settings.provider === 'offline') {
      await new Promise((r) => setTimeout(r, 920));
    }

    const res = await brain.readLetter(sender, body, getSceneContext());
    world.setMailboxHasLetter(false);
    world.setMailboxDoorOpen(false);
    character.setPeekingDown(false);
    character.setHandsTucked(false);
    character.setWatchTarget(null);
    character.showComicMarker(null);
    isDeliveringLetter = false;
    chatSend.disabled = false;

    if (!res) {
      character.setHoldingItem(null);
      return;
    }
    mind.markUserChat();
    const safeLetterMarker = res.marker && res.marker !== 'cloud' ? res.marker : null;
    const finalMood = setLivingMood(res.emotion || 'neutral', 0.94, !safeLetterMarker);
    if (safeLetterMarker) character.showComicMarker(safeLetterMarker, 2.6);
    if (finalMood === 'grudge') voice.playChime('grudge');

    if (res.reply && !res.silent) {
      say(res.reply, { mood: finalMood, duration: 5.5 });
    }
    // Keep holding the letter briefly while speaking her reaction, then tuck it away cleanly!
    const letterSeq = activeSequenceId;
    setTimeout(() => {
      if (letterSeq === activeSequenceId && !heldBallId && !heldBlockId) {
        character.setHoldingItem(null);
      }
    }, 2600);
    executeRequestedAction(res.action, res.moveTo || 'player', res.actionArg || null);
  };

  if (mailboxProp) {
    walkToProp(mailboxProp, false, finishReading);
  } else {
    finishReading();
  }
});

// --- Modals, Tabs, Camera Toggle & Settings UI ---
function openModal(el) {
  el.classList.remove('hidden');
}

function closeModal(el) {
  el.classList.add('hidden');
}

btnCamera.addEventListener('click', toggleCameraMode);

window.addEventListener('keydown', (e) => {
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (e.key === 'c' || e.key === 'C') {
    toggleCameraMode();
  }
});

btnSound.addEventListener('click', () => {
  voice.toggleMute();
  updateSoundButton();
});

btnScene.addEventListener('click', () => {
  voice.ensureContext();
  renderSceneModal(true);
  openModal(sceneModal);
});

btnSceneClearTtt.addEventListener('click', () => {
  voice.ensureContext();
  safeClearTicTacToe();
});

btnSceneStartTtt.addEventListener('click', () => {
  voice.ensureContext();
  if (brain.memory.grudge >= 3) {
    closeModal(sceneModal);
    setLivingMood('grudge', 1.0, true);
    say('não quero jogar agora.', { mood: 'grudge', duration: 3.4 });
    return;
  }
  closeModal(sceneModal);
  startTicTacToeGame();
});

btnSceneAddBall.addEventListener('click', () => {
  voice.ensureContext();
  spawnBallQuick('', { announce: true });
});

btnSceneRemoveBalls.addEventListener('click', () => {
  voice.ensureContext();
  safeRemoveAllObjects('balls');
});

btnSceneRemoveAll.addEventListener('click', () => {
  voice.ensureContext();
  safeRemoveAllObjects('all', { includeTicTacToe: true });
});

btnSceneRestoreDefaults.addEventListener('click', () => {
  voice.ensureContext();
  safeRestoreDefaultObjects();
});

btnLetter.addEventListener('click', () => {
  voice.ensureContext();
  if (!letterSenderInput.value && brain.memory.userName) {
    letterSenderInput.value = brain.memory.userName;
  }
  openModal(letterModal);
  setTimeout(() => letterBodyInput.focus(), 40);
});

btnMemory.addEventListener('click', () => {
  renderMemoryModal();
  openModal(memoryModal);
});

statusPill.addEventListener('click', () => {
  renderMemoryModal();
  openModal(memoryModal);
});

btnSettings.addEventListener('click', () => {
  syncSettingsForm();
  openModal(settingsModal);
});

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.add('hidden'));
    btn.classList.add('active');
    const panel = document.getElementById(btn.dataset.tab);
    if (panel) panel.classList.remove('hidden');
  });
});

document.querySelectorAll('[data-close]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const target = document.getElementById(btn.dataset.close);
    if (target) closeModal(target);
  });
});

[sceneModal, letterModal, memoryModal, settingsModal].forEach((modal) => {
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeModal(modal);
  });
});

btnResetMemory.addEventListener('click', () => {
  brain.resetMemory();
  mind.recentEvents = [];
  mind.lastThought = null;
  mind.lastKnownCount = null;
  mind.previousKnownCount = null;
  mind.currentProject = null;
  mind.lastCompletedProject = null;
  mind.curiosity = 0.58;
  mind.social = 0.34;
  world.setMailboxHasLetter(false);
  world.setEaselDrawingInstant(null);
  world.stopMusicBox();
  voice.stopMusicBox(false);
  character.setMusicAura(false);
  stopTicTacToeGame();
  cancelLivingSequence();
  setLivingMood('neutral', 0, false);
  say('...', { mood: 'neutral', duration: 4.0 });
  renderMemoryModal();
  closeModal(memoryModal);
});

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

if (btnDetectOllama) {
  btnDetectOllama.addEventListener('click', detectAndRenderOllamaModels);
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
      ? 'Ollama local não consome cota de nuvem.'
      : u.cloudBackoffUntil > Date.now()
        ? `Pausa automática por limite (429): ${u.lastCloudError || 'aguardando alguns minutos'}.`
        : 'Economia ativa: pausa pensamentos na nuvem se você trocar de aba ou ficar ausente.';
  apiUsageInfo.textContent = `Hoje: ${u.chatCalls} no chat · ${u.autoCalls} pensamentos autônomos. ${extra}`;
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

providerSelect.addEventListener('change', () => updateProviderFields(true));
if (autonomyModeSelect) {
  autonomyModeSelect.addEventListener('change', () => updateProviderFields(false));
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

btnTestSettings.addEventListener('click', async () => {
  settingsStatus.textContent = 'Testando conexão...';
  const res = await brain.testConnection(readSettingsFromForm());
  settingsStatus.textContent = res.message;
});

btnSaveSettings.addEventListener('click', () => {
  const nextSettings = readSettingsFromForm();
  brain.saveSettings(nextSettings);
  updateHUD();
  if (nextSettings.provider === 'ollama') {
    brain.warmupOllama();
  }
  settingsStatus.textContent = 'Configurações salvas!';
  setTimeout(() => closeModal(settingsModal), 450);
});

// --- Resize Handler ---
window.addEventListener('resize', () => {
  world.onResize(window.innerWidth, window.innerHeight);
});

// --- Speech Bubble 3D -> 2D Screen Projection (zero layout reflow per frame via GPU translate3d!) ---
const anchorPos = new THREE.Vector3();
let cachedBubbleHeight = 52;
let lastBubbleTextLen = -1;
let lastBubbleX = -9999;
let lastBubbleY = -9999;

function updateSpeechBubblePosition() {
  if (speechBubble.classList.contains('hidden')) return;
  // Measure offsetHeight ONLY when text length changes (never triggers per-frame synchronous reflow!)
  const textLen = speechText.textContent.length;
  if (textLen !== lastBubbleTextLen) {
    lastBubbleTextLen = textLen;
    cachedBubbleHeight = speechBubble.offsetHeight || 52;
  }

  character.getSpeechAnchorWorldPos(anchorPos);
  anchorPos.project(world.camera);

  const rawX = (anchorPos.x * 0.5 + 0.5) * window.innerWidth;
  const rawY = (-anchorPos.y * 0.5 + 0.5) * window.innerHeight;
  const minTop = Math.max(122, cachedBubbleHeight + 70);
  const x = Math.round(rawX * 2) * 0.5;
  const y = Math.round(Math.max(minTop, rawY) * 2) * 0.5;

  if (x !== lastBubbleX || y !== lastBubbleY) {
    lastBubbleX = x;
    lastBubbleY = y;
    speechBubble.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -100%)`;
  }
}

// --- Opening State (calm, quiet, zero chatter spam) ---
updateSoundButton();
updateHUD();
setLivingMood(brain.memory.grudge >= 3 ? 'grudge' : 'neutral', brain.memory.grudge >= 3 ? 1.0 : 0, false);
setTimeout(() => {
  const opening = brain.getOpeningGreeting();
  setLivingMood(opening.emotion || 'neutral', opening.emotion === 'neutral' ? 0 : 0.82, false);
  if (opening.text && !opening.silent) {
    say(opening.text, { mood: opening.emotion, duration: 4.5 });
  }
}, 700);

// --- Main Animation Loop ---
const clock = new THREE.Clock();

function sayFreshBallReaction(lines, mood = 'neutral', duration = 3.2) {
  const fresh = lines.filter((line) => line !== lastBallReactionText);
  const text = (fresh.length > 0 ? fresh : lines)[Math.floor(Math.random() * (fresh.length > 0 ? fresh.length : lines.length))];
  lastBallReactionText = text;
  say(text, { mood, duration });
}

function registerBallHitOnCharacter(ball, impactSpeed) {
  const now = clock.elapsedTime;
  if (now - lastBallHitAt < 1.1) return;
  lastBallHitAt = now;

  const severity = impactSpeed >= 2.8 ? 1.35 : impactSpeed >= 1.6 ? 0.9 : 0.55;
  brain.memory.grudge = Math.max(0, Math.min(10, Number(brain.memory.grudge || 0) + severity));
  brain.memory.grudgeReason = `a bola bateu nela (${Math.round(impactSpeed * 10) / 10} de impacto)`;
  brain.memory.mood = brain.memory.grudge >= 3 ? 'grudge' : 'worried';
  brain.addEpisode('a pessoa acertou a personagem com uma bola.', brain.memory.grudge >= 3 ? 'grudge' : 'worried');
  brain.saveMemory();
  mind.observeEvent('ball_hit_character', 'a bola bateu nela e ela ficou mais irritada', { impactSpeed, grudge: brain.memory.grudge });

  const angry = brain.memory.grudge >= 3;
  lastBallChatterAt = now;
  setLivingMood(angry ? 'grudge' : 'worried', angry ? 1.0 : 0.82, angry);
  character.showComicMarker(angry ? 'anger' : '!?', 2.2);
  if (brain.settings.provider === 'ollama') {
    // Ollama chooses the exact wording from the event, recent memory, mood and
    // accumulated grudge. The local line remains the Offline fallback only.
    triggerAutonomousThoughtPulse(
      { type: 'ball_hit_character', summary: `a bola bateu nela com impacto ${impactSpeed.toFixed(1)}; o rancor agora está em ${brain.memory.grudge.toFixed(1)}/10` },
      activeSequenceId,
      { highSignal: true, allowLocalFallback: true, localChance: 1.0 }
    );
  } else if (!isBusyTalking) {
    sayFreshBallReaction(
      angry
        ? ['para de jogar isso em mim.', 'já chega. fica longe com essa bola.', 'você tá fazendo de propósito?']
        : ['ei. acertou em mim.', 'não gostei disso.', 'vai com calma com essa bola.'],
      angry ? 'grudge' : 'worried'
    );
  }
}

function handleBallBumpCharacter(ball, impactSpeed) {
  if (isDeliveringLetter || heldBallId || heldBlockId) return;

  if (impactSpeed > 0.55) registerBallHitOnCharacter(ball, impactSpeed);

  // Even with a grudge, the ball already physically bounced off her body — she just glares!
  if (brain.memory.grudge >= 3) {
    setLivingMood('grudge', 1.0, false);
    character.lookAt(world.camera.position.x, world.camera.position.z);
    if (!isBusyTalking && clock.elapsedTime - lastBallChatterAt > 12) {
      lastBallChatterAt = clock.elapsedTime;
      sayFreshBallReaction(['para.', 'não olha pra mim.', 'eu avisei.', 'chega.'], 'grudge', 3.0);
    }
    return;
  }

  const charPos = character.getPosition();
  const dx = ball.x - charPos.x;
  const dz = ball.z - charPos.z;
  const ballAngle = Math.atan2(dx, dz);
  let relAngle = ballAngle - character.getYaw();
  while (relAngle > Math.PI) relAngle -= Math.PI * 2;
  while (relAngle < -Math.PI) relAngle += Math.PI * 2;

  // Hit fast from behind/side unexpectedly -> startled hop + brief annoyed glare!
  if (impactSpeed > 2.1 && Math.abs(relAngle) > 1.35) {
    cancelLivingSequence(false);
    character.stopMoving();
    character.startleHop();
    character.lookAt(ball.x, ball.z);
    setLivingMood(impactSpeed > 2.5 ? 'grudge' : 'surprised', 0.88, impactSpeed > 2.5);
    watchingBallId = ball.id;
    watchClearTimer = 2.6;
    voice.playChime('bounce');
    return;
  }

  // She sees the ball hit her -> either CATCHES it briefly & tosses it back, OR kicks it cleanly back!
  if (isBusyTalking) return;
  cancelLivingSequence(false);
  const seq = activeSequenceId;
  character.stopMoving();
  character.lookAt(ball.x, ball.z);

  if (impactSpeed < 4.5 && Math.random() < 0.42) {
    // Catches the ball smoothly into her two floating hands, pauses deadpan, then tosses it back!
    heldBallId = ball.id;
    character.setHoldingBall(true);
    character.getHoldAnchorWorldPos(holdAnchorVec);
    world.setBallHeld(ball.id, holdAnchorVec);
    voice.playChime('pop');
    autonomyCooldown = 8;

    setTimeout(() => {
      if (seq !== activeSequenceId || heldBallId !== ball.id) return;
      character.lookAt(world.camera.position.x, world.camera.position.z);
      setTimeout(() => {
        if (seq !== activeSequenceId || heldBallId !== ball.id) return;
        character.reachOut({ height: 'mid', hands: 'both', duration: 0.56 });
        setTimeout(() => {
          if (seq !== activeSequenceId || heldBallId !== ball.id) return;
          const aimX = world.camera.position.x * 0.35 - charPos.x + (Math.random() - 0.5) * 1.4;
          const aimZ = world.camera.position.z * 0.35 - charPos.z + (Math.random() - 0.5) * 1.4;
          const len = Math.hypot(aimX, aimZ) || 1;
          const tossSpeed = 3.2 + Math.random() * 1.0;
          heldBallId = null;
          character.setHoldingBall(false);
          world.releaseBall(ball.id, (aimX / len) * tossSpeed, 2.2, (aimZ / len) * tossSpeed);
          voice.playChime('kick');
          watchingBallId = ball.id;
          watchClearTimer = 3.0;
          saveBallsTimer = 2.5;
        }, 170);
      }, 650);
    }, 350);
  } else {
    // Playful synced boot kick right back toward the viewer!
    character.kickPose();
    const aimX = world.camera.position.x * 0.3 - charPos.x + (Math.random() - 0.5) * 2.0;
    const aimZ = world.camera.position.z * 0.3 - charPos.z + (Math.random() - 0.5) * 2.0;
    const len = Math.hypot(aimX, aimZ) || 1;
    const kickSpeed = 3.6 + Math.random() * 1.2;

    world.kickBall(ball.id, (aimX / len) * kickSpeed, 2.55, (aimZ / len) * kickSpeed);
    character.lookAt(ball.x + (aimX / len) * 2, ball.z + (aimZ / len) * 2);
    watchingBallId = ball.id;
    watchClearTimer = 3.0;
    voice.playChime('kick');
    saveBallsTimer = 2.5;
    autonomyCooldown = 7;

    if (clock.elapsedTime - lastBallChatterAt > 20 && Math.random() < 0.20) {
      lastBallChatterAt = clock.elapsedTime;
      sayFreshBallReaction(['...', 'isso foi desnecessário.', 'hm.'], 'neutral', 2.6);
    }
  }
}

function handleBallHitProp(ball, prop) {
  if (isBusyTalking || isDeliveringLetter || brain.memory.grudge >= 3) return;
  // Glances curiously when a ball knocks into a block, the floating orb, or mailbox!
  if (prop.isBlock || prop.id === 'orb' || prop.id === 'mailbox') {
    character.setWatchTarget({ x: prop.x, y: prop.touchHeight ?? 0.9, z: prop.z });
    watchClearTimer = Math.max(watchClearTimer, 2.0);
    if (prop.isBlock && Math.random() < 0.5) {
      character.showComicMarker('!', 1.5);
    }
  }
}

// Pre-allocated hooks object for world.updateWorld (zero closure allocations per frame!)
const worldUpdateHooks = {
  characterPos: character.getPosition(),
  onBallBounce: (impact) => {
    if (impact > 0.14) voice.playChime('bounce');
  },
  onBlockLand: (impact) => {
    if (impact > 0.16) voice.playChime('pop');
  },
  onBallBumpCharacter: handleBallBumpCharacter,
  onBallHitProp: handleBallHitProp,
};

// --- Smart 60fps Frame Pacing, Tab-Hidden Pause & Live Adaptive GPU Governor ---
const targetMinFrameMs = world.isSoftwareRenderer ? 32 : 15.2; // 30fps on Software WebGL, crisp 60fps cap on 120Hz/165Hz displays!
let lastRenderedAt = 0;
let emaFrameMs = 16.7;
let qualityScale = 1.0;
let governorElapsed = 0;

function animate(nowMs = performance.now()) {
  requestAnimationFrame(animate);

  // Zero GPU/CPU rendering when the tab is hidden in the background!
  if (document.hidden) {
    lastRenderedAt = nowMs;
    clock.getDelta();
    return;
  }

  const sinceLast = nowMs - lastRenderedAt;
  if (lastRenderedAt > 0 && sinceLast < targetMinFrameMs) {
    return;
  }
  lastRenderedAt = nowMs;

  const dt = Math.min(clock.getDelta(), 0.05);
  const elapsed = clock.elapsedTime;

  // Track real frame pacing & automatically trim pixel ratio if GPU/CPU gets stressed (e.g. Ollama running concurrently!)
  if (sinceLast > 0 && sinceLast < 500) {
    emaFrameMs = emaFrameMs * 0.92 + sinceLast * 0.08;
    governorElapsed += dt;
    if (governorElapsed >= 1.6) {
      governorElapsed = 0;
      const slowThresh = world.isSoftwareRenderer ? 52 : 36;
      const fastThresh = world.isSoftwareRenderer ? 36 : 21;
      if (emaFrameMs > slowThresh && qualityScale > 0.68) {
        qualityScale = Math.max(0.68, qualityScale - 0.12);
        world.setAdaptiveQuality(qualityScale);
      } else if (emaFrameMs < fastThresh && qualityScale < 1.0) {
        qualityScale = Math.min(1.0, qualityScale + 0.08);
        world.setAdaptiveQuality(qualityScale);
      }
    }
  }

  // Smart ball chasing: smoothly approaches the ball's side, stops cleanly, and runs real interaction!
  if (chasingBallId && !isBusyTalking && !isDeliveringLetter && !heldBallId && !heldBlockId && brain.memory.grudge < 3) {
    const ball = world.getBallState(chasingBallId);
    if (!ball || ball.held) {
      if (ball?.held && !isBusyTalking && performance.now() / 1000 - lastBallChatterAt > 8) {
        lastBallChatterAt = performance.now() / 1000;
        sayFreshBallReaction(['ah. você pegou antes de mim.', 'sumiu bem na hora.', 'eu estava quase alcançando.'], 'curious', 3.2);
      }
      chasingBallId = null;
      chaseGoalX = Infinity;
      chaseGoalZ = Infinity;
      chaseStartedAt = 0;
      chaseDistanceTravelled = 0;
    } else {
      const charPos = character.getPosition();
      const dx = ball.x - charPos.x;
      const dz = ball.z - charPos.z;
      const dist = Math.hypot(dx, dz);
      const ballSpeed = Math.hypot(ball.vx, ball.vz);
      const nowSec = performance.now() / 1000;
      if (chaseLastX !== null) chaseDistanceTravelled += Math.hypot(ball.x - chaseLastX, ball.z - chaseLastZ);
      chaseLastX = ball.x;
      chaseLastZ = ball.z;

      // She notices when the player keeps moving the ball away and gives up
      // instead of following forever. The limit is intentionally generous so
      // one normal throw still produces a real attempt to catch it.
      const chaseTimedOut = chaseStartedAt > 0 && nowSec - chaseStartedAt > 8.5;
      const chaseWentTooFar = chaseDistanceTravelled > 15 || dist > world.platformRadius - 0.75;
      if (chaseTimedOut || chaseWentTooFar) {
        chasingBallId = null;
        chaseGoalX = Infinity;
        chaseGoalZ = Infinity;
        chaseStartedAt = 0;
        chaseDistanceTravelled = 0;
        character.stopMoving();
        character.setSpeedMultiplier(1.0);
        character.setWatchTarget({ x: ball.x, y: ball.y, z: ball.z });
        setLivingMood('bored', 0.72, false);
        if (!isBusyTalking && nowSec - lastBallChatterAt > 8) {
          lastBallChatterAt = nowSec;
          sayFreshBallReaction(
            chaseWentTooFar
              ? ['foi longe demais. perdi.', 'não vejo mais a bola.', 'ela escapou de mim.']
              : ['cansei de correr atrás dela.', 'não vou continuar perseguindo isso.', 'depois eu vejo essa bola.'],
            'bored',
            3.6
          );
        }
        mind.observeEvent('ball_chase_abandoned', chaseWentTooFar ? 'a bola foi longe demais e ela perdeu de vista' : 'ela cansou de perseguir a bola');
      }

      if (!chasingBallId) {
        // The abandonment branch above intentionally leaves her looking at the
        // last known position for a short, believable beat.
      } else character.setWatchTarget({ x: ball.x, y: ball.y, z: ball.z });
      if (dist <= 0.88 && ballSpeed < 1.35) {
        // Arrived cleanly beside the ball -> stop and actually interact with it!
        const targetProp = ball.propEntry;
        chasingBallId = null;
        chaseGoalX = Infinity;
        chaseGoalZ = Infinity;
        character.stopMoving();
        character.setSpeedMultiplier(1.0);
        performBallInteraction(targetProp, activeSequenceId, { allowSpeech: true });
      } else {
        const nx = dx / (dist || 1);
        const nz = dz / (dist || 1);
        const goalX = ball.x - nx * 0.66;
        const goalZ = ball.z - nz * 0.66;
        const goalMoved = Math.hypot(goalX - chaseGoalX, goalZ - chaseGoalZ);
        if (!character.isMoving() || goalMoved > 0.22) {
          chaseGoalX = goalX;
          chaseGoalZ = goalZ;
          character.setSpeedMultiplier(1.15);
          character.walkTo(goalX, goalZ);
        }
      }
    }
  }

  character.update(dt, elapsed);

  // Keep any held ball cleanly cradled right between her two floating hands!
  if (heldBallId) {
    const held = world.getBallState(heldBallId);
    if (!held) {
      heldBallId = null;
      character.setHoldingItem(null);
    } else {
      character.getHoldAnchorWorldPos(holdAnchorVec);
      world.setBallHeld(heldBallId, holdAnchorVec);
    }
  }

  // Keep any held block cleanly gripped between her two floating hands as she walks & turns!
  if (heldBlockId) {
    const heldBlk = world.getBlockState(heldBlockId);
    if (!heldBlk || heldBlk.held !== 'character') {
      heldBlockId = null;
      if (!heldBallId) character.setHoldingItem(null);
    } else {
      character.getHoldAnchorWorldPos(holdAnchorVec);
      world.setBlockHeld(heldBlockId, 'character', holdAnchorVec, character.getYaw());
    }
  }

  // Smoothly track any rolling ball or moving/falling block with her head & green eyes!
  if (watchingBallId && !heldBallId && !grabbedBlockId) {
    const wb = world.getBallState(watchingBallId);
    if (!wb) {
      watchingBallId = null;
      character.setWatchTarget(null);
    } else {
      character.setWatchTarget({ x: wb.x, y: wb.y, z: wb.z });
      const speed = Math.hypot(wb.vx, wb.vz) + Math.abs(wb.vy);
      if (speed < 0.15) {
        watchClearTimer -= dt;
        if (watchClearTimer <= 0) {
          watchingBallId = null;
          character.setWatchTarget(null);
        }
      } else {
        watchClearTimer = Math.max(watchClearTimer, 1.4);
      }
    }
  } else if (watchingBlockId && !heldBlockId && !grabbedBlockId) {
    const wblk = world.getBlockState(watchingBlockId);
    if (!wblk) {
      watchingBlockId = null;
      character.setWatchTarget(null);
    } else {
      character.setWatchTarget({ x: wblk.x, y: wblk.y, z: wblk.z });
      const speed = Math.hypot(wblk.vx, wblk.vz) + Math.abs(wblk.vy);
      if (speed < 0.12) {
        watchClearTimer -= dt;
        if (watchClearTimer <= 0) {
          watchingBlockId = null;
          character.setWatchTarget(null);
        }
      } else {
        watchClearTimer = Math.max(watchClearTimer, 1.2);
      }
    }
  } else if (watchClearTimer > 0 && !chasingBallId && !grabbedBlockId) {
    watchClearTimer -= dt;
    if (watchClearTimer <= 0) {
      character.setWatchTarget(null);
    }
  }

  worldUpdateHooks.characterPos = character.getPosition();
  world.updateWorld(dt, elapsed, worldUpdateHooks);

  updateCamera(dt);
  controls.update();

  if (saveBallsTimer > 0) {
    saveBallsTimer -= dt;
    if (saveBallsTimer <= 0) saveCustomObjects();
  }

  updateTypewriter(dt);
  updateSpeechBubblePosition();

  // Smooth living emotional decay, boredom & drive evolution (moods linger naturally, never snap abruptly!)
  const mindTick = mind.update(dt, {
    grudgeLevel: brain.memory.grudge,
    isBusy: isBusyTalking || isDeliveringLetter || speechTimer > 0,
    isMoving: character.isMoving(),
    hasStimulus:
      ttt.active ||
      world.getMusicBoxState().playing ||
      character.isDrawing() ||
      Boolean(grabbedBallId || grabbedBlockId || heldBallId || heldBlockId || chasingBallId),
  });
  if (mindTick.moodChanged && character.getMood() !== mindTick.mood) {
    character.setMood(mindTick.mood, false);
    brain.memory.mood = mindTick.mood;
    updateHUD();
  }

  // Keep soft floating notes/hearts aura synced with the playing Carousel Music Box
  character.setMusicAura(world.getMusicBoxState().playing && brain.memory.grudge < 3);

  // Deadlock-proof Tic-Tac-Toe AI turn recovery (e.g., if interrupted mid-walk by poke, chat action, or block drag!)
  if (
    ttt.active &&
    ttt.status === 'playing' &&
    ttt.turn === 'ai' &&
    !tttMoveInFlight &&
    !isBusyTalking &&
    !isDeliveringLetter &&
    !character.isMoving() &&
    !grabbedBlockId &&
    !grabbedBallId &&
    !heldBlockId &&
    !heldBallId &&
    brain.memory.grudge < 3
  ) {
    tttRecoveryTimer += dt;
    if (tttRecoveryTimer >= 0.9) {
      tttRecoveryTimer = 0;
      scheduleAITicTacToeTurn();
    }
  } else {
    tttRecoveryTimer = 0;
  }

  if (
    !isBusyTalking &&
    !isDeliveringLetter &&
    !chasingBallId &&
    !heldBallId &&
    !heldBlockId &&
    !grabbedBlockId &&
    !ttt.active &&
    !character.isDrawing()
  ) {
    autonomyCooldown -= dt;
    if (autonomyCooldown <= 0) {
      runAutonomyStep();
      autonomyCooldown = Math.max(autonomyCooldown, 8.2 + Math.random() * 5.0);
    }
  }

  world.renderer.render(world.scene, world.camera);
}

animate();
