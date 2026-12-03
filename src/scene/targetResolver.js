import { normalizeStr } from '../ai/textUtils.js';

const COLOR_ALIASES = [
  { canonical: 'azul', regex: /\b(azul|azuis|celeste|ciano)\b/ },
  { canonical: 'vermelha', regex: /\b(vermelh[ao]s?|rubro|carmim)\b/ },
  { canonical: 'verde', regex: /\b(verdes?|esmeralda)\b/ },
  { canonical: 'amarela', regex: /\b(amarel[ao]s?|dourad[ao]s?)\b/ },
  { canonical: 'roxa', regex: /\b(rox[ao]s?|lilas|violeta)\b/ },
  { canonical: 'rosa', regex: /\b(rosa|rosinha|pink)\b/ },
  { canonical: 'laranja', regex: /\b(laranja|alaranjad[ao])\b/ },
  { canonical: 'preta', regex: /\b(pret[ao]s?|escur[ao])\b/ },
  { canonical: 'branca', regex: /\b(branc[ao]s?|clar[ao])\b/ },
  { canonical: 'cinza', regex: /\b(cinzas?|cinzent[ao]s?)\b/ },
];

/**
 * Extracts a canonical Portuguese color hint (e.g. 'azul', 'vermelha') from free text or actionArg.
 */
export function extractColorHint(raw = '') {
  const s = normalizeStr(raw);
  if (!s) return null;
  for (const { canonical, regex } of COLOR_ALIASES) {
    if (regex.test(s)) return canonical;
  }
  return null;
}

/**
 * Resolves a specific ball from a list of free balls using an id, color hint, or proximity fallback.
 */
export function resolveBallTarget(balls = [], targetHint = null, charPos = { x: 0, z: 0 }) {
  const free = (Array.isArray(balls) ? balls : []).filter((b) => b && !b.held);
  if (free.length === 0) return null;

  if (targetHint) {
    const rawHint = String(targetHint).trim();
    const byId = free.find((b) => b.id === rawHint);
    if (byId) return byId;

    const hintColor = extractColorHint(rawHint);
    if (hintColor) {
      const byColor = free.find((b) => {
        const labelColor = extractColorHint(`${b.label || ''} ${b.colorName || ''}`);
        return labelColor === hintColor;
      });
      if (byColor) return byColor;
    }

    const normHint = normalizeStr(rawHint);
    const byLabel = free.find((b) => normalizeStr(b.label || '').includes(normHint));
    if (byLabel) return byLabel;
  }

  const cx = charPos?.x || 0;
  const cz = charPos?.z || 0;
  return [...free].sort((a, b) => Math.hypot(a.x - cx, a.z - cz) - Math.hypot(b.x - cx, b.z - cz))[0];
}

/**
 * Resolves a general scene target (prop id, object kind, or colored ball) into a normalized target descriptor.
 */
export function resolveSceneTarget(
  { props = [], blocks = [], balls = [] } = {},
  targetHint = null,
  charPos = { x: 0, z: 0 }
) {
  if (!targetHint) return null;
  const raw = String(targetHint).trim();
  const norm = normalizeStr(raw);
  if (!norm) return null;

  // 1. Direct ball match (exact id, "ball", "ball:azul", "bola azul", etc.)
  if (norm === 'ball' || norm.startsWith('ball:') || /\b(bola|bolinha)\b/.test(norm) || balls.some((b) => b.id === raw)) {
    const ball = resolveBallTarget(balls, raw, charPos);
    if (!ball) return null;
    return {
      kind: 'ball',
      id: ball.id,
      label: ball.label || 'a bola',
      x: ball.x,
      y: ball.y ?? 0.32,
      z: ball.z,
      radius: (ball.r || 0.3) + 0.65,
      low: (ball.y ?? 0.32) < 0.45,
      propEntry: ball.propEntry || null,
      ball,
    };
  }

  // 2. Blocks / tower
  if (norm === 'blocks' || norm === 'tower' || /\b(bloco|blocos|cubo|cubos|torre|caixas?)\b/.test(norm) && !/\b(correio|musica|carrossel)\b/.test(norm)) {
    const freeBlocks = (Array.isArray(blocks) ? blocks : []).filter((b) => b && !b.held);
    if (freeBlocks.length === 0) return null;
    const topBlk = [...freeBlocks].sort((a, b) => (b.y || 0) - (a.y || 0))[0];
    const isTower = (topBlk.y || 0) > (topBlk.halfS || 0.12) + 0.14;
    return {
      kind: 'blocks',
      id: topBlk.id,
      label: isTower ? 'a torre' : 'os blocos',
      x: topBlk.x,
      y: (topBlk.y || 0.2) + 0.12,
      z: topBlk.z,
      radius: 0.92,
      low: !isTower,
      propEntry: topBlk.propEntry || null,
      block: topBlk,
    };
  }

  // 3. Rocks
  if (norm === 'rock' || /\b(pedra|pedras|rocha)\b/.test(norm)) {
    const rocks = (Array.isArray(props) ? props : []).filter((p) => p && p.isRock);
    if (rocks.length === 0) return null;
    const cx = charPos?.x || 0;
    const cz = charPos?.z || 0;
    const rock = [...rocks].sort((a, b) => Math.hypot(a.x - cx, a.z - cz) - Math.hypot(b.x - cx, b.z - cz))[0];
    return {
      kind: 'rock',
      id: rock.id,
      label: rock.label || 'a pedra',
      x: rock.x,
      y: rock.touchHeight || 0.35,
      z: rock.z,
      radius: (rock.radius || 0.45) + 0.65,
      low: true,
      propEntry: rock,
    };
  }

  // 4. Canonical named props (exact id or PT alias)
  const propAliases = [
    { id: 'mailbox', regex: /\b(mailbox|caixa de correio|correio)\b/ },
    { id: 'music_box', regex: /\b(music_box|caixinha|caixa de musica|musica|carrossel)\b/ },
    { id: 'easel', regex: /\b(easel|cavalete|desenho|quadro)\b/ },
    { id: 'bench', regex: /\b(bench|banco|banquinho)\b/ },
    { id: 'orb', regex: /\b(orb|esfera|orbe|pedestal)\b/ },
  ];
  let matchedId = raw;
  for (const entry of propAliases) {
    if (entry.regex.test(norm)) {
      matchedId = entry.id;
      break;
    }
  }
  const prop = (Array.isArray(props) ? props : []).find((p) => p && p.id === matchedId);
  if (prop) {
    return {
      kind: prop.id,
      id: prop.id,
      label: prop.label || prop.id,
      x: prop.x,
      y: prop.touchHeight || 0.75,
      z: prop.z,
      radius: (prop.radius || 0.5) + 0.68,
      low: false,
      propEntry: prop,
    };
  }

  return null;
}
