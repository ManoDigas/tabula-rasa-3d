/**
 * Living Cognitive & Emotional Engine modeled on Moopy's "counting things." (Project Carousel).
 *
 * Gives the character genuine:
 * - Emotional inertia & momentum (emotions linger and gradually settle instead of wiping every 4s)
 * - Curiosity, social longing & energy drives
 * - Self-directed multi-step micro-projects (counting objects, stacking blocks, gathering near mailbox,
 *   examining the floating orb, checking mail, peeking at the void edge, checking on the viewer)
 * - Real-time perception of what the player builds, knocks down, throws, or spawns
 * - Provider-aware quota gating so cloud APIs (Gemini / OpenAI) last all day while local Ollama & Offline stay vivid
 */

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

export const MOOD_DECAY_SECONDS = {
  surprised: 11,
  confused: 16,
  focused: 18,
  worried: 18,
  thinking: 20,
  flustered: 7,
  curious: 30,
  bored: 34,
  happy: 34,
  sad: 38,
  grudge: 24, // Brief annoyance cools down naturally when grudgeLevel < 3; grudgeLevel >= 3 stays locked in update()
  neutral: Infinity,
};

export const PROJECT_LABELS_PT = {
  count_things: 'contando as coisas',
  build_tower: 'empilhando os blocos',
  gather_near_mailbox: 'arrumando perto da caixa',
  place_ball_on_surface: 'equilibrando a bola em cima',
  rearrange_object: 'reorganizando os objetos',
  observe_surroundings: 'observando o cenário',
  investigate_orb: 'observando a esfera',
  check_mailbox: 'conferindo a caixa de correio',
  play_with_ball: 'brincando com a bola',
  watch_edge: 'olhando a borda',
  check_on_player: 'olhando pra você',
  rest_on_bench: 'descansando no banco',
  listen_music_box: 'ouvindo a caixinha de música',
  draw_on_easel: 'desenhando no cavalete',
  quiet_pout: 'quieta no canto',
  rest_quietly: 'pensando quieta',
};

/**
 * Computes a grounded real-time snapshot of the 3D world so both the local MindEngine
 * and external LLMs (Ollama / Gemini / OpenAI) actually "see" the platform accurately.
 */
export function computeWorldSnapshot(world, character, customObjects = [], mind = null) {
  const blocks = typeof world?.getBlocks === 'function' ? world.getBlocks() : [];
  const balls = typeof world?.getBalls === 'function' ? world.getBalls() : [];
  const props = Array.isArray(world?.props) ? world.props : [];
  const charPos =
    typeof character?.getPosition === 'function' ? character.getPosition() : { x: 0, y: 0, z: 0 };

  // Compute real tower height and stacked block count from 3D positions
  let maxTowerHeight = blocks.length > 0 ? 1 : 0;
  let stackedBlockCount = 0;
  for (const blk of blocks) {
    if (blk.held) continue;
    const baseY = blk.halfS || 0.23;
    const approxLayer = Math.max(1, Math.round((blk.y - baseY) / (baseY * 1.9)) + 1);
    if (approxLayer > maxTowerHeight) maxTowerHeight = approxLayer;
    if (blk.y > baseY * 2.1) stackedBlockCount += 1;
  }

  // Count loose (unstacked) ground blocks and blocks arranged near the mailbox
  const looseBlocks = findLooseGroundBlocks(blocks);
  const mailboxProp = props.find((p) => p.id === 'mailbox');
  let blocksNearMailbox = 0;
  let looseBlocksFarFromMailbox = 0;
  let ballsNearMailbox = 0;
  if (mailboxProp) {
    for (const blk of blocks) {
      if (Math.hypot(blk.x - mailboxProp.x, blk.z - mailboxProp.z) < 2.8) {
        blocksNearMailbox += 1;
      }
    }
    for (const blk of looseBlocks) {
      if (Math.hypot(blk.x - mailboxProp.x, blk.z - mailboxProp.z) > 2.4) {
        looseBlocksFarFromMailbox += 1;
      }
    }
    for (const ball of balls) {
      if (Math.hypot(ball.x - mailboxProp.x, ball.z - mailboxProp.z) < 2.8) {
        ballsNearMailbox += 1;
      }
    }
  }

  // Nearest prop to character
  let nearestProp = null;
  let bestDist = 2.5;
  for (const p of props) {
    if (p.isHeld) continue;
    const d = Math.hypot(charPos.x - p.x, charPos.z - p.z);
    if (d < bestDist) {
      bestDist = d;
      nearestProp = p;
    }
  }

  const rockCount = props.filter((p) => p.isRock).length;
  const ballCount = balls.length || customObjects.length;
  const blockCount = blocks.length;
  const benchPresent = props.some((p) => p.id === 'bench');
  const musicBoxPresent = props.some((p) => p.id === 'music_box');
  const easelPresent = props.some((p) => p.id === 'easel');
  const hasOrb = props.some((p) => p.id === 'orb');
  const hasMailbox = props.some((p) => p.id === 'mailbox');
  const hasPropMetadata = typeof world?.hasProp === 'function' || props.length > 0;
  const fixedInteractiveCount = hasPropMetadata
    ? (hasOrb ? 1 : 0) +
      (hasMailbox ? 1 : 0) +
      (benchPresent ? 1 : 0) +
      (musicBoxPresent ? 1 : 0) +
      (easelPresent ? 1 : 0)
    : 2;
  // Notable interactive things on the platform: blocks + fixed interactive props (orb, mailbox, bench, music box, easel) + balls
  const totalNotableThings = blockCount + fixedInteractiveCount + ballCount;

  const ballsElevatedCount = balls.filter((b) => !b.held && (b.restingOn || b.y > (b.r || 0.2) + 0.14)).length;
  const blocksOnBenchCount = blocks.filter((b) => !b.held && b.restingOn === 'bench').length;
  const placeableSurfaceCount =
    typeof world?.getPlaceableSurfaces === 'function'
      ? world.getPlaceableSurfaces({ forType: 'ball' }).length
      : blockCount + (benchPresent ? 1 : 0) + rockCount;

  const isSitting = typeof character?.isSitting === 'function' ? character.isSitting() : false;
  const musicBoxState =
    typeof world?.getMusicBoxState === 'function' ? world.getMusicBoxState() : { playing: false };
  const easelState =
    typeof world?.getEaselState === 'function' ? world.getEaselState() : { subject: null, title: null };
  const tictactoeActive =
    typeof world?.isTicTacToeVisible === 'function' ? world.isTicTacToeVisible() : false;

  const describeBallLocation = (ball) => {
    const dx = ball.x - charPos.x;
    const dz = ball.z - charPos.z;
    const distance = Math.hypot(dx, dz);
    const horizontal = Math.abs(dx) > Math.abs(dz) ? (dx < 0 ? 'à esquerda' : 'à direita') : '';
    const depth = Math.abs(dz) > Math.abs(dx) ? (dz < 0 ? 'atrás' : 'à frente') : '';
    const direction = [horizontal, depth].filter(Boolean).join(' e ') || 'bem perto';
    const edgeDistance = Math.max(0, (world?.platformRadius || 8) - Math.hypot(ball.x, ball.z));
    return {
      id: ball.id,
      name: ball.label || 'bola',
      distance: Number(distance.toFixed(1)),
      direction,
      location: `${direction}, a ${distance.toFixed(1)} passos${edgeDistance < 1.2 ? ', quase na borda' : ''}`,
      x: Number(ball.x.toFixed(2)),
      z: Number(ball.z.toFixed(2)),
      y: Number(ball.y.toFixed(2)),
      moving: Math.hypot(ball.vx || 0, ball.vz || 0) > 0.15,
      restingOn: ball.restingOn || null,
    };
  };
  const visibleBalls = balls.filter((ball) => !ball.held).map(describeBallLocation);
  // Compute camera-relative screen axes on XZ so "à esquerda / à direita / na frente / atrás" matches what the user sees!
  const camPos = world?.camera?.position;
  let fwdX = 0;
  let fwdZ = -1;
  let rightX = 1;
  let rightZ = 0;
  if (camPos && Number.isFinite(camPos.x) && Number.isFinite(camPos.z)) {
    const toTargetX = charPos.x - camPos.x;
    const toTargetZ = charPos.z - camPos.z;
    const fLen = Math.hypot(toTargetX, toTargetZ) || 1;
    fwdX = toTargetX / fLen;
    fwdZ = toTargetZ / fLen;
    // Right vector in Three.js XZ plane: forward × up(0,1,0) = (-fwdZ, 0, fwdX)
    rightX = -fwdZ;
    rightZ = fwdX;
  }

  const describeRelativeDir = (dx, dz, distance) => {
    if (distance < 1.15) return 'bem pertinho';
    const localRight = dx * rightX + dz * rightZ;
    const localFwd = dx * fwdX + dz * fwdZ;
    const horiz = Math.abs(localRight) > 0.65 ? (localRight < 0 ? 'à esquerda' : 'à direita') : '';
    const depth = Math.abs(localFwd) > 0.65 ? (localFwd > 0 ? 'mais pro fundo' : 'mais pra frente') : '';
    const dir = [horiz, depth].filter(Boolean).join(', ') || 'ali do lado';
    const prox = distance < 2.4 ? 'perto' : distance > 5.0 ? 'mais longe' : 'por ali';
    return `${dir} (${prox})`;
  };

  const describeObjectLocation = (obj) => {
    const dx = obj.x - charPos.x;
    const dz = obj.z - charPos.z;
    const distance = Math.hypot(dx, dz);
    return {
      id: obj.id,
      name: obj.label || 'objeto',
      location: describeRelativeDir(dx, dz, distance),
      x: Number(obj.x.toFixed(2)),
      z: Number(obj.z.toFixed(2)),
    };
  };
  const visibleObjects = [
    ...props.filter((prop) => !prop.isRock).map(describeObjectLocation),
    ...blocks.filter((block) => !block.held).map((block) => describeObjectLocation({ ...block, label: 'bloco' })),
    ...visibleBalls.map((ball) => ({ id: ball.id, name: ball.name, location: ball.location, x: ball.x, z: ball.z })),
  ];

  return {
    nearProp: isSitting
      ? 'sentada no banco de madeira'
      : nearestProp
        ? `perto de ${nearestProp.label}`
        : 'no meio do chão branco',
    nearPropId: isSitting ? 'bench' : nearestProp ? nearestProp.id : null,
    blockCount,
    maxTowerHeight,
    stackedBlockCount,
    looseBlockCount: looseBlocks.length,
    looseBlocksFarFromMailbox,
    blocksNearMailbox,
    ballsNearMailbox,
    ballCount,
    ballsElevatedCount,
    blocksOnBenchCount,
    placeableSurfaceCount,
    rockCount,
    hasOrb,
    hasMailbox,
    benchPresent,
    musicBoxPresent,
    easelPresent,
    isSitting,
    musicBoxPlaying: Boolean(musicBoxState?.playing),
    easelSubject: easelState?.subject || null,
    easelTitle: easelState?.title || null,
    tictactoeActive,
    totalNotableThings,
    customObjects: customObjects.map((o) => ({ id: o.id, name: o.name })),
    balls: visibleBalls,
    visibleObjects,
    mood: mind ? mind.mood : 'neutral',
    moodIntensity: mind ? Number(mind.moodIntensity.toFixed(2)) : 0,
    curiosity: mind ? Math.round(mind.curiosity * 100) : 50,
    social: mind ? Math.round(mind.social * 100) : 35,
    boredom: mind ? Math.round((mind.boredom || 0) * 100) : 15,
    currentProject: mind?.currentProject ? PROJECT_LABELS_PT[mind.currentProject] || mind.currentProject : null,
    lastCompletedProject: mind?.lastCompletedProject
      ? PROJECT_LABELS_PT[mind.lastCompletedProject] || mind.lastCompletedProject
      : null,
    lastThought: mind?.lastThought || null,
    recentEvents: mind ? mind.getRecentEventSummaries(5) : [],
    // Keep the most recent confirmed interaction explicit so the dialogue model
    // does not have to infer the touched object from a loose event list.
    lastInteraction: mind ? mind.getRecentEventSummaries(1)[0] || null : null,
    lastActionOutcome: mind ? mind.getLastActionOutcome() : null,
    actionState: mind
      ? {
          phase: mind.currentProject ? 'in_progress' : mind.lastCompletedProject ? 'completed' : 'idle',
          action: mind.currentProject || mind.lastCompletedProject || null,
          lastConfirmedEvent: mind.getRecentEventSummaries(1)[0] || null,
          lastOutcome: mind.getLastActionOutcome(),
        }
      : { phase: 'idle', action: null, lastConfirmedEvent: null, lastOutcome: null },
    worldTimeSeconds: mind ? mind.getWorldTimeSeconds() : 0,
    timeline: mind ? mind.getRecentTimeline(6) : [],
    secondsSinceUserChat: mind ? Math.round((Date.now() - mind.lastUserChatAt) / 1000) : 0,
  };
}

/**
 * Checks whether a released 3D physics block has physically come to rest.
 * When `allBlocks` is provided, also verifies physical support on the floor or another
 * unheld block so parabolic mid-air apexes (where vy briefly crosses 0) aren't misread.
 */
export function isBlockSettled(block, allBlocks = null) {
  if (!block || block.held) return false;
  const vx = Number(block.vx) || 0;
  const vy = Number(block.vy) || 0;
  const vz = Number(block.vz) || 0;
  if (Math.abs(vy) >= 0.08 || Math.hypot(vx, vz) >= 0.15) {
    return false;
  }
  if (Array.isArray(allBlocks)) {
    const halfS = block.halfS || 0.23;
    const y = Number(block.y) || 0;
    if (y <= halfS + 0.06) return true;
    return allBlocks.some((other) => {
      if (!other || other.id === block.id || other.held) return false;
      if (Math.abs(Number(other.vy) || 0) >= 0.08) return false;
      const otherHalf = other.halfS || 0.23;
      const hDist = Math.hypot((block.x || 0) - (other.x || 0), (block.z || 0) - (other.z || 0));
      const expectedY = (other.y || otherHalf) + otherHalf + halfS;
      return hDist < (halfS + otherHalf) * 0.96 && Math.abs(y - expectedY) < 0.09;
    });
  }
  return true;
}

/**
 * Classifies the player's settled block action into a grounded MindEngine event:
 * 'player_knocked_her_tower' | 'player_stacked_block' | 'player_tossed_block' | null.
 */
export function classifyBlockReleaseOutcome({
  towerHeightAtGrab = 1,
  afterTowerHeight = 1,
  hadHerRecentTower = false,
  landedStacked = false,
  movedPx = 0,
  throwSpeed = 0,
} = {}) {
  if (hadHerRecentTower && towerHeightAtGrab >= 2 && afterTowerHeight < towerHeightAtGrab) {
    return 'player_knocked_her_tower';
  }
  if (landedStacked && movedPx > 7) {
    return 'player_stacked_block';
  }
  if (throwSpeed >= 2.2) {
    return 'player_tossed_block';
  }
  return null;
}

/**
 * Groups unheld blocks into spatial clusters (horizontal distance <= clusterRadius)
 * and orders clusters greedily from `startPos` so she visits spread-out blocks separately
 * and counts stacked/clustered blocks beat-by-beat from bottom to top.
 */
export function buildBlockCountingClusters(blocks = [], startPos = { x: 0, z: 0 }, clusterRadius = 1.15) {
  const free = (Array.isArray(blocks) ? blocks : []).filter((b) => b && !b.held);
  if (free.length === 0) return [];

  const visited = new Set();
  const clusters = [];

  for (const blk of free) {
    if (visited.has(blk.id)) continue;
    visited.add(blk.id);
    const members = [blk];

    // Complete-linkage clustering: only group blocks whose pairwise horizontal distance
    // stays within clusterRadius (prevents wide spaced lines from chaining into one stop).
    let added = true;
    while (added) {
      added = false;
      for (const other of free) {
        if (visited.has(other.id)) continue;
        const fitsAll = members.every(
          (m) => Math.hypot((m.x || 0) - (other.x || 0), (m.z || 0) - (other.z || 0)) <= clusterRadius
        );
        if (fitsAll) {
          visited.add(other.id);
          members.push(other);
          added = true;
        }
      }
    }

    members.sort((a, b) => (a.y || 0) - (b.y || 0) || String(a.id).localeCompare(String(b.id)));
    const cx = members.reduce((s, b) => s + (b.x || 0), 0) / members.length;
    const cz = members.reduce((s, b) => s + (b.z || 0), 0) / members.length;
    clusters.push({ anchor: members[0], blocks: members, cx, cz });
  }

  const ordered = [];
  let curX = startPos?.x || 0;
  let curZ = startPos?.z || 0;
  const remaining = [...clusters];
  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const d = Math.hypot(remaining[i].cx - curX, remaining[i].cz - curZ);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    const [next] = remaining.splice(bestIdx, 1);
    ordered.push(next);
    curX = next.cx;
    curZ = next.cz;
  }

  return ordered;
}

/**
 * Returns all unheld ground-level blocks that have NO block stacked on top of them
 * (safe to move or stack without dismantling an existing tower!).
 */
export function findLooseGroundBlocks(blocks = []) {
  const free = (Array.isArray(blocks) ? blocks : []).filter((b) => b && !b.held);
  const loose = [];
  for (const blk of free) {
    const halfS = blk.halfS || 0.23;
    const y = blk.y ?? halfS;
    if (y > halfS + 0.14) continue;
    const hasBlockAbove = free.some((other) => {
      if (other.id === blk.id) return false;
      const otherHalf = other.halfS || 0.23;
      const hDist = Math.hypot((other.x || 0) - (blk.x || 0), (other.z || 0) - (blk.z || 0));
      return hDist < (halfS + otherHalf) * 0.9 && (other.y || 0) > y + halfS * 0.6;
    });
    if (!hasBlockAbove) loose.push(blk);
  }
  return loose;
}

/**
 * Finds an unheld ground-level block that has no other block stacked on top of it,
 * ready to be lifted onto an existing 1-high or 2-high stack.
 */
export function findFreeGroundBlockForTower(blocks = []) {
  return findLooseGroundBlocks(blocks)[0] || null;
}

/**
 * Validates whether an autonomous goal makes sense for the current 3D world state
 * (e.g., never dismantles a completed 3-high tower to gather near mailbox, never chases absent balls).
 */
export function isGoalValidForWorld(goal, snapshot = {}) {
  if (!goal) return false;
  if (goal === 'count_things') {
    return (snapshot.totalNotableThings ?? 1) > 0;
  }
  if (goal === 'build_tower') {
    const maxTowerTarget = Math.max(2, snapshot.blockCount ?? 3);
    return (snapshot.blockCount ?? 0) >= 2 && (snapshot.maxTowerHeight ?? 1) < maxTowerTarget;
  }
  if (goal === 'gather_near_mailbox') {
    if (snapshot.hasMailbox === false) return false;
    const maxTowerTarget = Math.max(3, snapshot.blockCount ?? 3);
    if ((snapshot.maxTowerHeight ?? 1) >= maxTowerTarget) return false;
    if ((snapshot.blocksNearMailbox ?? 0) >= 2) return false;
    const looseFar = snapshot.looseBlocksFarFromMailbox;
    if (typeof looseFar === 'number') return looseFar > 0;
    return (snapshot.looseBlockCount ?? 0) > 0;
  }
  if (goal === 'place_ball_on_surface') {
    return (snapshot.ballCount ?? 0) > 0 && (snapshot.placeableSurfaceCount ?? 0) > 0;
  }
  if (goal === 'rearrange_object') {
    const hasMovable = (snapshot.looseBlockCount ?? 0) > 0 || (snapshot.ballCount ?? 0) > 0;
    return hasMovable && (snapshot.placeableSurfaceCount ?? 0) > 0;
  }
  if (goal === 'observe_surroundings' || goal === 'admire_object') {
    return (snapshot.totalNotableThings ?? 0) > 0 || (snapshot.rockCount ?? 0) > 0;
  }
  if (goal === 'run_around') {
    return true;
  }
  if (goal === 'investigate_orb') {
    return snapshot.hasOrb !== false;
  }
  if (goal === 'check_mailbox') {
    return snapshot.hasMailbox !== false;
  }
  if (goal === 'play_with_ball') {
    return (snapshot.ballCount ?? 0) > 0;
  }
  if (goal === 'rest_on_bench') {
    return Boolean(snapshot.benchPresent) && !snapshot.isSitting;
  }
  if (goal === 'listen_music_box') {
    return Boolean(snapshot.musicBoxPresent) && !snapshot.musicBoxPlaying;
  }
  if (goal === 'draw_on_easel') {
    return Boolean(snapshot.easelPresent);
  }
  return true;
}

export class MindEngine {
  constructor(initialState = {}) {
    this.worldStartedAt = initialState.worldStartedAt || Date.now();
    this.mood = initialState.mood || 'neutral';
    this.moodIntensity = this.mood === 'neutral' ? 0 : 0.72;
    this.moodAge = 0;

    // Living internal drives (0..1)
    this.curiosity = clamp(initialState.curiosity ?? 0.58, 0, 1);
    this.social = clamp(initialState.social ?? 0.34, 0, 1);
    this.energy = clamp(initialState.energy ?? 0.74, 0.2, 1);
    this.boredom = clamp(initialState.boredom ?? 0.16, 0, 1);
    this.valence = clamp(initialState.valence ?? 0.05, -1, 1);

    // Self-directed project state
    this.currentProject = null;
    this.lastCompletedProject = null;
    this.projectHistory = [];
    this.lastKnownCount = initialState.lastKnownCount ?? null;
    this.previousKnownCount = null;
    this.herLastBuiltTowerAt = 0;

    // Short-term working memory of world & player events
    this.recentEvents = [];
    this.lastThought = initialState.lastThought || null;
    this.lastThoughtAt = 0;
    this.lastSpontaneousSpeechAt = 0;
    this.lastLLMPulseAt = 0;
    this.lastUserActivityAt = Date.now();
    this.lastUserChatAt = Date.now();
    this.pendingTrigger = null; // High-signal world event waiting for a thought/curiosity reaction
    this.lastEventReactionAt = 0;
    this.lastActionOutcome = null;
  }

  /**
   * Records the physical outcome of an executed action ('succeeded' | 'failed' | 'interrupted')
   * so the LLM and offline mind get closed-loop perception of what actually happened.
   */
  recordActionOutcome(action, status = 'succeeded', detail = '', meta = {}) {
    if (!action) return null;
    const now = meta.nowMs || Date.now();
    const validStatus = ['succeeded', 'failed', 'interrupted'].includes(status) ? status : 'succeeded';
    this.lastActionOutcome = {
      action,
      status: validStatus,
      target: meta.target || null,
      detail: String(detail || '').trim(),
      at: now,
      elapsedSeconds: Math.max(0, Number(((now - this.worldStartedAt) / 1000).toFixed(1))),
    };
    if (validStatus === 'succeeded') {
      this.valence = clamp(this.valence + 0.06, -1, 1);
    } else if (validStatus === 'failed' || validStatus === 'interrupted') {
      this.valence = clamp(this.valence - 0.06, -1, 1);
    }
    return this.lastActionOutcome;
  }

  getLastActionOutcome(nowMs = Date.now()) {
    if (!this.lastActionOutcome) return null;
    return {
      ...this.lastActionOutcome,
      ageSeconds: Math.max(0, Number(((nowMs - this.lastActionOutcome.at) / 1000).toFixed(1))),
    };
  }

  markUserActivity(nowMs = Date.now()) {
    this.lastUserActivityAt = nowMs;
  }

  markUserChat(nowMs = Date.now()) {
    this.lastUserActivityAt = nowMs;
    this.lastUserChatAt = nowMs;
    // Chat satisfies social drive and clears boredom
    this.social = clamp(this.social - 0.38, 0.08, 1);
    this.boredom = clamp(this.boredom - 0.48, 0, 1);
  }

  /**
   * Sets an active emotional state with real inertia so moods linger naturally
   * instead of resetting flatly after a few seconds.
   */
  setEmotion(nextMood, intensity = 0.85, grudgeLevel = 0) {
    const valid = nextMood || 'neutral';
    if (grudgeLevel >= 3 && valid !== 'grudge' && valid !== 'sad' && valid !== 'flustered') {
      this.mood = 'grudge';
      this.moodIntensity = 1;
      this.moodAge = 0;
      return this.mood;
    }

    this.mood = valid;
    this.moodIntensity = valid === 'neutral' ? 0 : clamp(intensity, 0.25, 1);
    this.moodAge = 0;

    if (valid === 'happy') {
      this.valence = clamp(this.valence + 0.22, -1, 1);
      this.boredom = clamp(this.boredom - 0.24, 0, 1);
    } else if (valid === 'curious' || valid === 'focused') {
      this.curiosity = clamp(this.curiosity + 0.12, 0, 1);
      this.boredom = clamp(this.boredom - 0.18, 0, 1);
    } else if (valid === 'sad') {
      this.valence = clamp(this.valence - 0.18, -1, 1);
    } else if (valid === 'worried') {
      this.valence = clamp(this.valence - 0.12, -1, 1);
      this.boredom = clamp(this.boredom - 0.20, 0, 1);
    } else if (valid === 'grudge') {
      this.valence = clamp(this.valence - 0.35, -1, 1);
      this.boredom = clamp(this.boredom - 0.20, 0, 1);
    } else if (valid === 'flustered') {
      this.valence = clamp(this.valence + 0.08, -1, 1);
      this.boredom = clamp(this.boredom - 0.22, 0, 1);
    } else if (valid === 'bored') {
      this.boredom = clamp(Math.max(this.boredom, 0.72), 0, 1);
    }

    return this.mood;
  }

  /**
   * Advances emotional decay and internal drives smoothly each frame.
   * Returns `{ moodChanged, mood }` when a lingering emotion gently settles or boredom surfaces.
   */
  update(dt, options = {}) {
    const { grudgeLevel = 0, isBusy = false, isMoving = false, hasStimulus = false } = options;
    if (dt <= 0) return { moodChanged: false, mood: this.mood };

    // 1. Grudge overrides normal decay until softened/apologized
    if (grudgeLevel >= 3) {
      const changed = this.mood !== 'grudge';
      this.mood = 'grudge';
      this.moodIntensity = 1;
      this.moodAge = 0;
      return { moodChanged: changed, mood: this.mood };
    }

    // 2. Emotional inertia & gradual settling (never snaps abruptly right when speech ends!)
    let moodChanged = false;
    if (this.mood !== 'neutral') {
      this.moodAge += dt;
      const decayDur = MOOD_DECAY_SECONDS[this.mood] || 22;
      if (Number.isFinite(decayDur) && decayDur > 0) {
        // Decay pauses slightly slower while actively busy/talking
        const rate = isBusy ? 0.45 : 1.0;
        this.moodIntensity = Math.max(0, this.moodIntensity - (dt * rate) / decayDur);
        if (this.moodIntensity <= 0.04) {
          this.mood = 'neutral';
          this.moodIntensity = 0;
          this.moodAge = 0;
          moodChanged = true;
        }
      }
    }

    // 3. Natural living drives (curiosity rises softly, social rises when viewer is quiet, boredom climbs without stimulation)
    this.curiosity = clamp(this.curiosity + dt * (isMoving ? 0.004 : 0.011), 0.12, 1);
    this.social = clamp(this.social + dt * 0.0065, 0.05, 1);
    this.energy = clamp(this.energy + dt * (isMoving ? -0.007 : 0.010), 0.25, 1);
    const boredomDelta = isBusy || hasStimulus ? -0.025 : isMoving ? -0.004 : 0.0085;
    this.boredom = clamp(this.boredom + dt * boredomDelta, 0, 1);
    this.valence += (0.05 - this.valence) * Math.min(1, dt * 0.012);

    // Prolonged lack of stimulation organically drifts calm mood into 'bored'
    if (!isBusy && !isMoving && !hasStimulus && this.mood === 'neutral' && this.boredom >= 0.78) {
      this.mood = 'bored';
      this.moodIntensity = 0.72;
      this.moodAge = 0;
      moodChanged = true;
    }

    return { moodChanged, mood: this.mood };
  }

  /**
   * Records a meaningful world or player event in short-term working memory
   * and adjusts her drives/emotions immediately.
   */
  observeEvent(type, summary, meta = {}) {
    const now = meta.nowMs || Date.now();
    const entry = {
      type,
      summary,
      at: now,
      elapsedSeconds: Math.max(0, Number(((now - this.worldStartedAt) / 1000).toFixed(1))),
      meta,
    };
    this.recentEvents.push(entry);
    if (this.recentEvents.length > 10) {
      this.recentEvents = this.recentEvents.slice(-10);
    }

    switch (type) {
      case 'player_stacked_block':
        this.curiosity = clamp(this.curiosity + 0.26, 0, 1);
        this.valence = clamp(this.valence + 0.12, -1, 1);
        this.pendingTrigger = { type, summary, at: now, meta };
        break;
      case 'player_knocked_her_tower':
        this.curiosity = clamp(this.curiosity + 0.15, 0, 1);
        this.valence = clamp(this.valence - 0.14, -1, 1);
        this.pendingTrigger = { type, summary, at: now, meta };
        break;
      case 'player_tossed_block':
        this.curiosity = clamp(this.curiosity + 0.20, 0, 1);
        this.pendingTrigger = { type, summary, at: now, meta };
        break;
      case 'player_snatched_item':
        this.pendingTrigger = { type, summary, at: now, meta };
        break;
      case 'player_spawned_ball':
      case 'player_removed_ball':
        this.curiosity = clamp(this.curiosity + 0.30, 0, 1);
        this.pendingTrigger = { type, summary, at: now, meta };
        break;
      case 'she_built_tower':
        this.herLastBuiltTowerAt = now;
        this.curiosity = clamp(this.curiosity - 0.14, 0.15, 1);
        this.valence = clamp(this.valence + 0.18, -1, 1);
        this.pendingTrigger = { type, summary, at: now, meta };
        break;
      case 'she_finished_counting':
        if (typeof meta.count === 'number') {
          this.previousKnownCount = this.lastKnownCount;
          this.lastKnownCount = meta.count;
        }
        this.curiosity = clamp(this.curiosity - 0.16, 0.15, 1);
        this.pendingTrigger = { type, summary, at: now, meta };
        break;
      case 'counting_disrupted':
        this.curiosity = clamp(this.curiosity + 0.22, 0, 1);
        this.pendingTrigger = { type, summary, at: now, meta };
        break;
      case 'she_gathered_near_mailbox':
        this.curiosity = clamp(this.curiosity - 0.14, 0.15, 1);
        this.valence = clamp(this.valence + 0.10, -1, 1);
        break;
      case 'she_checked_mailbox':
        this.curiosity = clamp(this.curiosity - 0.10, 0.15, 1);
        break;
      case 'she_drew_easel':
        this.curiosity = clamp(this.curiosity - 0.16, 0.15, 1);
        this.valence = clamp(this.valence + 0.16, -1, 1);
        this.pendingTrigger = { type, summary, at: now, meta };
        break;
      case 'music_box_started':
        this.valence = clamp(this.valence + 0.22, -1, 1);
        this.energy = clamp(this.energy + 0.12, 0.25, 1);
        this.pendingTrigger = { type, summary, at: now, meta };
        break;
      case 'music_box_stopped':
        this.valence = clamp(this.valence - 0.08, -1, 1);
        this.pendingTrigger = { type, summary, at: now, meta };
        break;
      case 'she_sat_on_bench':
        this.energy = clamp(this.energy + 0.18, 0.25, 1);
        break;
      case 'tictactoe_started':
      case 'tictactoe_finished':
        this.curiosity = clamp(this.curiosity + 0.12, 0, 1);
        this.social = clamp(this.social - 0.25, 0.08, 1);
        this.boredom = clamp(this.boredom - 0.45, 0, 1);
        break;
      case 'she_balanced_ball':
        this.valence = clamp(this.valence + 0.22, -1, 1);
        this.boredom = clamp(this.boredom - 0.34, 0, 1);
        this.curiosity = clamp(this.curiosity - 0.08, 0.15, 1);
        this.pendingTrigger = { type, summary, at: now, meta };
        break;
      case 'she_dropped_ball':
        this.valence = clamp(this.valence - 0.10, -1, 1);
        this.boredom = clamp(this.boredom - 0.18, 0, 1);
        this.pendingTrigger = { type, summary, at: now, meta };
        break;
      case 'player_placed_ball_on_surface':
        this.curiosity = clamp(this.curiosity + 0.25, 0, 1);
        this.valence = clamp(this.valence + 0.14, -1, 1);
        this.boredom = clamp(this.boredom - 0.35, 0, 1);
        this.pendingTrigger = { type, summary, at: now, meta };
        break;
      case 'ball_hit_character':
        this.valence = clamp(this.valence - 0.18, -1, 1);
        this.curiosity = clamp(this.curiosity + 0.08, 0, 1);
        this.pendingTrigger = { type, summary, at: now, meta };
        break;
      case 'object_removed_mid_action':
        this.valence = clamp(this.valence - 0.16, -1, 1);
        this.curiosity = clamp(this.curiosity + 0.18, 0, 1);
        this.boredom = clamp(this.boredom - 0.25, 0, 1);
        this.pendingTrigger = { type, summary, at: now, meta };
        break;
      case 'scene_cleared':
        this.valence = clamp(this.valence - 0.14, -1, 1);
        this.boredom = clamp(this.boredom + 0.20, 0, 1);
        this.pendingTrigger = { type, summary, at: now, meta };
        break;
      case 'ttt_cleared':
        this.boredom = clamp(this.boredom - 0.10, 0, 1);
        this.pendingTrigger = { type, summary, at: now, meta };
        break;
      case 'she_threw_block_at_camera':
        this.valence = clamp(this.valence - 0.22, -1, 1);
        break;
      default:
        break;
    }
    return entry;
  }

  getRecentEventSummaries(limit = 5) {
    return this.recentEvents.slice(-limit).map((e) => e.summary);
  }

  getWorldTimeSeconds(nowMs = Date.now()) {
    return Math.max(0, Number(((nowMs - this.worldStartedAt) / 1000).toFixed(1)));
  }

  getRecentTimeline(limit = 5, nowMs = Date.now()) {
    return this.recentEvents.slice(-limit).map((event) => ({
      type: event.type,
      summary: event.summary,
      elapsedSeconds: event.elapsedSeconds ?? Math.max(0, Number(((event.at - this.worldStartedAt) / 1000).toFixed(1))),
      ageSeconds: Math.max(0, Number(((nowMs - event.at) / 1000).toFixed(1))),
    }));
  }

  recordThought(text, emotion = null, nowMs = Date.now()) {
    if (!text) return;
    this.lastThought = text;
    this.lastThoughtAt = nowMs;
    if (emotion && this.mood !== 'grudge') {
      this.setEmotion(emotion, 0.78);
    }
  }

  completeProject(projectId) {
    if (projectId) {
      this.lastCompletedProject = projectId;
      this.projectHistory.push(projectId);
      if (this.projectHistory.length > 8) {
        this.projectHistory = this.projectHistory.slice(-8);
      }
      if (projectId !== 'rest_quietly') {
        this.boredom = clamp(this.boredom - 0.16, 0, 1);
      }
    }
    this.currentProject = null;
  }

  /**
   * Picks a coherent self-directed curiosity goal based on drives, mood,
   * world state, and recent history (strongly penalizes repeating recent actions!).
   */
  pickNextProject(snapshot, memory = {}) {
    const grudge = memory.grudge || 0;
    if (grudge >= 3) {
      this.currentProject = 'quiet_pout';
      return 'quiet_pout';
    }

    const lastOne = this.projectHistory[this.projectHistory.length - 1] || null;
    const lastTwo = this.projectHistory.slice(-2);
    const lastThree = this.projectHistory.slice(-3);

    // Build weighted candidate list grounded in real drives and world state
    const weights = [];
    const add = (id, w) => {
      if (w <= 0) return;
      let adjusted = w;
      if (id === lastOne) adjusted *= 0.12;
      else if (lastTwo.includes(id)) adjusted *= 0.42;
      else if (lastThree.includes(id)) adjusted *= 0.72;
      weights.push({ id, w: adjusted });
    };

    const boredomBoost = 1 + (this.boredom || 0) * 0.55;

    // 1. Counting things! Stronger when curious OR when object count changed since last count!
    if (isGoalValidForWorld('count_things', snapshot)) {
      const countChanged =
        this.lastKnownCount !== null && this.lastKnownCount !== snapshot.totalNotableThings;
      add('count_things', (countChanged ? 3.8 : 1.55) * (0.6 + this.curiosity));
    }

    // 2. Building / stacking a tower when blocks aren't already all stacked 3-high
    if (isGoalValidForWorld('build_tower', snapshot)) {
      add('build_tower', 2.2 * (0.65 + this.curiosity) * boredomBoost);
    }

    // 3. Bringing a LOOSE unstacked block closer to the mailbox (NEVER dismantles a completed 3-high tower!)
    if (isGoalValidForWorld('gather_near_mailbox', snapshot)) {
      add('gather_near_mailbox', 1.25 * (0.5 + this.curiosity));
    }

    // 4. Spontaneously balancing a ball on top of a block, wooden bench, or broad rock!
    if (isGoalValidForWorld('place_ball_on_surface', snapshot)) {
      const noBallElevatedYet = (snapshot.ballsElevatedCount ?? 0) === 0;
      add('place_ball_on_surface', (noBallElevatedYet ? 2.85 : 1.45) * (0.65 + this.curiosity) * boredomBoost);
    }

    // 4b. Creative object rearrangement (carrying a loose block onto bench or open spot, or moving a ball)
    if (isGoalValidForWorld('rearrange_object', snapshot)) {
      add('rearrange_object', 1.75 * (0.6 + this.curiosity) * boredomBoost);
    }

    // 4c. Playing with balls (kick / carry / tap) when present
    if (isGoalValidForWorld('play_with_ball', snapshot)) {
      add('play_with_ball', 2.15 * (0.6 + this.energy) * boredomBoost);
    }

    // 4d. Admiring & circling around objects (walking around while looking closely & crouching for low items!)
    if (isGoalValidForWorld('admire_object', snapshot)) {
      add('admire_object', 2.45 * (0.65 + this.curiosity) * boredomBoost);
    }

    // 4e. Occasional playful little jog ("corridinha") only when energetic — keeps running feeling special!
    if (isGoalValidForWorld('run_around', snapshot) && this.energy > 0.58) {
      add('run_around', 0.55 * (0.4 + this.energy));
    }

    // 4f. Observing an interesting object or elevated ball in the environment
    if (isGoalValidForWorld('observe_surroundings', snapshot)) {
      add('observe_surroundings', 1.35 * (0.6 + this.curiosity));
    }

    // 5. Investigating the floating orb (only if present!)
    if (isGoalValidForWorld('investigate_orb', snapshot)) {
      add('investigate_orb', 1.35 * (0.55 + this.curiosity));
    }

    // 6. Checking the mailbox wistfully (only if present!)
    if (isGoalValidForWorld('check_mailbox', snapshot)) {
      add('check_mailbox', 1.25 + (memory.letters?.length > 0 ? 0.5 : 0.2));
    }

    // 7. Peeking over the white edge
    add('watch_edge', 1.15 * (1.25 - this.energy * 0.4));

    // 8. Checking on the viewer when social longing or boredom builds up!
    const quietSec = snapshot.secondsSinceUserChat || 0;
    if (this.social > 0.52 || quietSec > 38 || (this.boredom || 0) > 0.65) {
      add('check_on_player', 1.75 + this.social * 1.4 + (this.boredom || 0) * 0.8);
    } else {
      add('check_on_player', 0.45);
    }

    // 8b. Bench, music box & sketching easel (all guarded by presence!)
    if (isGoalValidForWorld('rest_on_bench', snapshot)) {
      add('rest_on_bench', this.energy < 0.58 ? 2.0 : 1.15);
    }
    if (isGoalValidForWorld('listen_music_box', snapshot)) {
      add('listen_music_box', ((memory.affection || 0) >= 2 ? 1.55 : 0.95) * boredomBoost);
    }
    if (isGoalValidForWorld('draw_on_easel', snapshot)) {
      add('draw_on_easel', (!snapshot.easelSubject ? 1.75 : 0.9) * (0.6 + this.curiosity) * boredomBoost);
    }

    // 9. Quiet reflective pause (kept light so she stays visibly active and curious!)
    add('rest_quietly', this.energy < 0.35 ? 1.1 : 0.38);

    const total = weights.reduce((acc, item) => acc + item.w, 0);
    let r = Math.random() * total;
    let chosen = 'rest_quietly';
    for (const item of weights) {
      r -= item.w;
      if (r <= 0) {
        chosen = item.id;
        break;
      }
    }

    this.currentProject = chosen;
    return chosen;
  }

  /**
   * Decides whether an autonomous LLM thought pulse should fire right now,
   * strictly protecting cloud API quotas (Gemini / OpenAI) while keeping
   * Ollama local and Offline deeply alive and faithful to "counting things.".
   */
  shouldTriggerLLMPulse(nowMs, options = {}) {
    const {
      provider = 'offline',
      autonomyMode = 'equilibrado', // 'economico' | 'equilibrado' | 'intenso'
      tabVisible = true,
      isBusy = false,
      cloudBackoffUntil = 0,
      hasHighSignalTrigger = false,
    } = options;

    if (isBusy) return false;

    const isCloud = provider === 'gemini' || provider === 'openai';

    // Never spend background tokens when tab is hidden!
    if (!tabVisible && provider !== 'offline') return false;

    // Cloud API safety rails
    if (isCloud) {
      if (autonomyMode === 'economico') return false;
      if (cloudBackoffUntil > nowMs) return false;
      // Pause cloud background thoughts if user has been completely inactive for > 4 minutes
      if (nowMs - this.lastUserActivityAt > 4 * 60 * 1000) return false;
    }

    // Provider + mode specific minimum cooldown (in ms)
    let minGapMs;
    if (provider === 'offline') {
      minGapMs = autonomyMode === 'intenso' ? 18000 : autonomyMode === 'economico' ? 38000 : 25000;
    } else if (provider === 'ollama') {
      // Local Ollama = $0 API cost, so it can breathe right at the video's rhythm!
      minGapMs = autonomyMode === 'intenso' ? 20000 : autonomyMode === 'economico' ? 58000 : 34000;
    } else {
      // Gemini / OpenAI: smart quota-safe balance (at most ~30-40 pulses/hr even during active play!)
      minGapMs = autonomyMode === 'intenso' ? 45000 : 80000;
    }

    // High-signal world events (e.g., player stacked a 3-block tower or knocked her tower down)
    // can shorten the wait slightly, while still enforcing a hard floor!
    const effectiveGap = hasHighSignalTrigger ? Math.max(16000, minGapMs * 0.65) : minGapMs;
    if (nowMs - this.lastLLMPulseAt < effectiveGap) return false;

    // Don't fire right after the user just chatted (let her reply breathe naturally!)
    if (nowMs - this.lastUserChatAt < 14000) return false;

    return true;
  }

  /**
   * Rich, context-aware local inner thought & quiet reaction generator.
   * Used both in Offline mode AND between cloud API pulses so she always has
   * grounded thoughts, curiosity, and subtle emotion at zero extra API cost!
   */
  generateLocalThought(trigger, snapshot, memory = {}) {
    const grudge = memory.grudge || 0;
    const affection = memory.affection || 0;
    const name = memory.userName ? memory.userName.toLowerCase() : null;

    if (grudge >= 3) {
      return pick([
        { thought: 'não quero falar agora.', speech: null, emotion: 'grudge', marker: null, goal: 'quiet_pout' },
        { thought: 'ainda tô chateada.', speech: null, emotion: 'grudge', marker: null, goal: 'quiet_pout' },
        { thought: '...', speech: null, emotion: 'grudge', marker: null, goal: 'quiet_pout' },
      ]);
    }

    const trigType = typeof trigger === 'string' ? trigger : trigger?.type || 'idle';

    if (trigType === 'player_stacked_block') {
      const h = snapshot.maxTowerHeight;
      if (h >= 3) {
        return pick([
          {
            thought: 'nossa... os três ficaram em pé.',
            speech: Math.random() < 0.45 ? 'ficou alto.' : null,
            emotion: 'surprised',
            marker: '!',
            goal: 'count_things',
          },
          {
            thought: 'como você equilibrou tudo isso?',
            speech: null,
            emotion: 'curious',
            marker: null,
            goal: 'count_things',
          },
        ]);
      }
      return pick([
        { thought: 'você empilhou... deixa eu ver de perto.', speech: null, emotion: 'curious', marker: null, goal: 'build_tower' },
        { thought: 'hm... parece torto. ou será que não?', speech: null, emotion: 'thinking', marker: null, goal: 'build_tower' },
      ]);
    }

    if (trigType === 'player_knocked_her_tower') {
      return pick([
        {
          thought: 'eu tinha acabado de arrumar...',
          speech: 'ei. eu tinha empilhado.',
          emotion: 'grudge',
          marker: 'anger',
          goal: 'build_tower',
        },
        {
          thought: 'por que você derrubou...?',
          speech: 'por que você derrubou?',
          emotion: 'grudge',
          marker: 'anger',
          goal: 'build_tower',
        },
        {
          thought: 'eu tinha acabado de montar tudo.',
          speech: 'para de derrubar.',
          emotion: 'grudge',
          marker: 'anger',
          goal: 'build_tower',
        },
      ]);
    }

    if (trigType === 'counting_disrupted') {
      return pick([
        {
          thought: 'ei... eu perdi a conta.',
          speech: Math.random() < 0.65 ? 'ei... perdi a conta.' : null,
          emotion: 'confused',
          marker: '!?',
          goal: 'count_things',
        },
        {
          thought: 'calma, eu tava contando.',
          speech: Math.random() < 0.55 ? 'calma, eu tava contando.' : null,
          emotion: 'confused',
          marker: '!?',
          goal: 'count_things',
        },
        {
          thought: 'você mexeu bem no meio da conta...',
          speech: null,
          emotion: 'confused',
          marker: '!?',
          goal: 'check_on_player',
        },
      ]);
    }

    if (trigType === 'player_tossed_block') {
      return pick([
        { thought: 'por que você jogou o bloco?', speech: null, emotion: 'curious', marker: '!?', goal: 'count_things' },
        { thought: 'achei que ia cair da borda.', speech: null, emotion: 'surprised', marker: null, goal: 'build_tower' },
      ]);
    }

    if (trigType === 'player_spawned_ball') {
      const total = snapshot.totalNotableThings;
      return pick([
        {
          thought: `agora tem ${total} coisas aqui...`,
          speech: null,
          emotion: 'curious',
          marker: null,
          goal: 'play_with_ball',
        },
        {
          thought: 'isso rola sozinho. estranho.',
          speech: null,
          emotion: 'curious',
          marker: null,
          goal: 'play_with_ball',
        },
      ]);
    }

    if (trigType === 'player_removed_ball') {
      return pick([
        { thought: 'espera... sumiu mesmo.', speech: null, emotion: 'confused', marker: '!?', goal: 'count_things' },
        { thought: 'eu ia contar de novo.', speech: null, emotion: 'sad', marker: null, goal: 'count_things' },
      ]);
    }

    if (trigType === 'she_balanced_ball') {
      const surfaceLabel = trigger?.meta?.surfaceLabel || 'em cima';
      return pick([
        {
          thought: `consegui equilibrar a bola em cima de ${surfaceLabel}.`,
          speech: Math.random() < 0.65 ? 'olha. ficou direitinho.' : null,
          emotion: 'happy',
          marker: 'heart',
          goal: 'check_on_player',
        },
        {
          thought: 'ficou parada sem cair.',
          speech: Math.random() < 0.55 ? 'equilibrou.' : null,
          emotion: 'happy',
          marker: null,
          goal: 'observe_surroundings',
        },
      ]);
    }

    if (trigType === 'she_dropped_ball') {
      return pick([
        {
          thought: 'escorregou... quase ficou.',
          speech: Math.random() < 0.5 ? 'quase ficou...' : null,
          emotion: 'flustered',
          marker: 'sweat',
          goal: 'place_ball_on_surface',
        },
        {
          thought: 'rolou pra fora. difícil.',
          speech: null,
          emotion: 'confused',
          marker: null,
          goal: 'play_with_ball',
        },
      ]);
    }

    if (trigType === 'player_placed_ball_on_surface') {
      return pick([
        {
          thought: 'você equilibrou a bola ali em cima.',
          speech: Math.random() < 0.65 ? 'ei, ficou certinho aí em cima.' : null,
          emotion: 'curious',
          marker: '!',
          goal: 'observe_surroundings',
        },
        {
          thought: 'nem caiu. boa.',
          speech: Math.random() < 0.5 ? 'olha... não caiu.' : null,
          emotion: 'happy',
          marker: null,
          goal: 'observe_surroundings',
        },
      ]);
    }

    if (trigType === 'object_removed_mid_action') {
      return pick([
        {
          thought: 'sumiu bem quando eu ia mexer.',
          speech: 'ei... cadê? eu tava usando.',
          emotion: 'surprised',
          marker: '!?',
          goal: 'check_on_player',
        },
        {
          thought: 'você tirou bem na minha frente.',
          speech: 'ué... sumiu.',
          emotion: 'confused',
          marker: '!?',
          goal: 'rest_quietly',
        },
      ]);
    }

    if (trigType === 'scene_cleared') {
      return pick([
        {
          thought: 'não sobrou nada aqui no chão...',
          speech: 'tirou tudo... ficou vazio.',
          emotion: 'sad',
          marker: null,
          goal: 'watch_edge',
        },
        {
          thought: 'tudo branco de novo.',
          speech: 'sumiu tudo.',
          emotion: 'confused',
          marker: '!?',
          goal: 'check_on_player',
        },
      ]);
    }

    if (trigType === 'bored_stretch') {
      return pick([
        {
          thought: 'nada acontece por aqui...',
          speech: Math.random() < 0.42 ? 'que tédio...' : null,
          emotion: 'bored',
          marker: null,
          goal: 'watch_edge',
        },
        {
          thought: 'tô sem nada pra fazer.',
          speech: null,
          emotion: 'bored',
          marker: null,
          goal: 'check_on_player',
        },
      ]);
    }

    if (trigType === 'she_built_tower') {
      const h = snapshot.maxTowerHeight;
      if (h >= 3) {
        return pick([
          {
            thought: 'os três juntos... consegui.',
            speech: Math.random() < 0.45 ? 'olha. eu consegui.' : null,
            emotion: 'happy',
            marker: 'heart',
            goal: 'check_on_player',
          },
          {
            thought: 'os três em pé... será que você viu?',
            speech: null,
            emotion: 'happy',
            marker: 'heart',
            goal: 'check_on_player',
          },
        ]);
      }
      return pick([
        {
          thought: 'ficou em pé. bom.',
          speech: null,
          emotion: 'curious',
          marker: null,
          goal: 'check_on_player',
        },
        {
          thought: 'será que você viu?',
          speech: null,
          emotion: 'curious',
          marker: null,
          goal: 'check_on_player',
        },
      ]);
    }

    if (trigType === 'she_finished_counting') {
      const total = snapshot.totalNotableThings;
      const changed =
        (this.previousKnownCount !== null && this.previousKnownCount !== total) ||
        (this.lastKnownCount !== null && this.lastKnownCount !== total);
      if (changed) {
        return {
          thought: `antes não era ${total}... mudou alguma coisa.`,
          speech: Math.random() < 0.35 ? `agora são ${total}.` : null,
          emotion: 'curious',
          marker: '!',
          goal: 'check_on_player',
        };
      }
      return pick([
        {
          thought: `${total} coisas. tudo ainda tá aqui.`,
          speech: Math.random() < 0.24 ? `${total} coisas. contei de novo.` : null,
          emotion: 'thinking',
          marker: null,
          goal: isGoalValidForWorld('gather_near_mailbox', snapshot) ? 'gather_near_mailbox' : 'rest_quietly',
        },
        {
          thought: 'um, dois, três blocos... e o resto.',
          speech: null,
          emotion: 'neutral',
          marker: null,
          goal: 'rest_quietly',
        },
      ]);
    }

    if (trigType === 'count_step') {
      const idx = trigger?.meta?.stepNum || 1;
      const label = trigger?.meta?.label || 'isso';
      const words = ['um...', 'dois...', 'três...', 'quatro...', 'cinco...', 'seis...', 'sete...'];
      const numWord = words[Math.min(words.length - 1, Math.max(0, idx - 1))];
      return {
        thought: idx === 1 ? `${numWord} ${label}.` : `${numWord}`,
        speech: null,
        emotion: 'curious',
        marker: null,
        goal: 'count_things',
      };
    }

    if (trigType === 'check_mailbox') {
      return pick([
        { thought: 'ainda vazia...', speech: null, emotion: 'sad', marker: null, goal: 'rest_quietly' },
        { thought: 'será que alguém vai mandar carta?', speech: null, emotion: 'thinking', marker: null, goal: 'watch_edge' },
      ]);
    }

    if (trigType === 'investigate_orb') {
      return pick([
        { thought: 'por que ela nunca cai?', speech: null, emotion: 'curious', marker: null, goal: 'count_things' },
        { thought: 'parece leve. mas não sai daqui.', speech: null, emotion: 'thinking', marker: null, goal: 'rest_quietly' },
      ]);
    }

    if (trigType === 'she_drew_easel') {
      const title = trigger?.meta?.title || snapshot.easelTitle || 'isso';
      return pick([
        {
          thought: `desenhei ${title}... ficou meio torto.`,
          speech: Math.random() < 0.72 ? `desenhei ${title}. não ri.` : null,
          emotion: 'flustered',
          marker: 'sweat',
          goal: 'check_on_player',
        },
        {
          thought: `terminei o desenho de ${title}.`,
          speech: Math.random() < 0.72 ? 'terminei. ficou estranho mas tá bom.' : null,
          emotion: 'happy',
          marker: 'heart',
          goal: 'check_on_player',
        },
      ]);
    }

    if (trigType === 'music_box_started') {
      return pick([
        {
          thought: 'essa música deixa tudo menos vazio.',
          speech: Math.random() < 0.45 ? 'gosto desse som.' : null,
          emotion: 'happy',
          marker: 'note',
          goal: 'rest_on_bench',
        },
        {
          thought: 'gira tão devagar... bom.',
          speech: null,
          emotion: 'happy',
          marker: 'note',
          goal: 'rest_on_bench',
        },
      ]);
    }

    if (trigType === 'music_box_stopped') {
      return pick([
        {
          thought: 'parou... ficou silencioso de novo.',
          speech: Math.random() < 0.68 ? 'parou.' : null,
          emotion: 'sad',
          marker: null,
          goal: 'rest_quietly',
        },
        {
          thought: 'já acabou a corda.',
          speech: Math.random() < 0.68 ? 'acabou... gira de novo depois?' : null,
          emotion: 'sad',
          marker: null,
          goal: 'check_on_player',
        },
      ]);
    }

    if (trigType === 'watch_edge') {
      return pick([
        { thought: 'o que será que tem lá fora?', speech: null, emotion: 'thinking', marker: null, goal: 'check_on_player' },
        { thought: 'tudo branco. sem fim.', speech: null, emotion: 'sad', marker: null, goal: 'rest_quietly' },
      ]);
    }

    if (trigType === 'check_on_player' || snapshot.secondsSinceUserChat > 42) {
      if (affection >= 5) {
        return pick([
          {
            thought: name ? `${name} tá bem quieto...` : 'você tá bem quieto...',
            speech: Math.random() < 0.42 ? 'você ainda tá aí?' : null,
            emotion: 'curious',
            marker: null,
            goal: 'check_on_player',
          },
          {
            thought: 'gosto quando você fica por perto.',
            speech: null,
            emotion: 'flustered',
            marker: 'sweat',
            goal: 'rest_quietly',
          },
        ]);
      }
      return pick([
        {
          thought: 'você só fica olhando?',
          speech: Math.random() < 0.35 ? 'você tá aí ainda?' : null,
          emotion: 'curious',
          marker: null,
          goal: 'check_on_player',
        },
        {
          thought: 'tá bem silencioso aqui.',
          speech: null,
          emotion: 'thinking',
          marker: null,
          goal: 'count_things',
        },
      ]);
    }

    // General reflective / curious idle thoughts (strictly grounded in current world state!)
    const idleChoices = [
      {
        thought: `quero contar tudo de novo. são ${snapshot.totalNotableThings}?`,
        speech: null,
        emotion: 'curious',
        marker: null,
        goal: 'count_things',
      },
      {
        thought: 'a esfera nunca para de flutuar.',
        speech: null,
        emotion: 'curious',
        marker: null,
        goal: 'investigate_orb',
      },
      {
        thought: 'será que alguém mandou carta?',
        speech: null,
        emotion: 'thinking',
        marker: null,
        goal: 'check_mailbox',
      },
    ];
    if (isGoalValidForWorld('build_tower', snapshot)) {
      idleChoices.push({
        thought: 'os blocos podiam ficar mais altos.',
        speech: null,
        emotion: 'thinking',
        marker: null,
        goal: 'build_tower',
      });
    } else if ((snapshot.maxTowerHeight ?? 1) >= 3) {
      idleChoices.push({
        thought: 'a torre de três blocos ainda tá de pé.',
        speech: null,
        emotion: 'happy',
        marker: null,
        goal: 'rest_quietly',
      });
    }
    if (isGoalValidForWorld('gather_near_mailbox', snapshot)) {
      idleChoices.push({
        thought: 'será que aquele bloco solto fica melhor perto da caixa?',
        speech: null,
        emotion: 'curious',
        marker: null,
        goal: 'gather_near_mailbox',
      });
    }
    return pick(idleChoices);
  }
}
