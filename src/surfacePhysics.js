/**
 * Pure 3D surface support & bounding-box placement physics helpers (zero DOM/Three.js deps).
 * Shared by src/world.js and unit tests so elevated ball/block resting physics stay exact.
 */

/**
 * Transforms a world-space (x, z) point into a surface's local XZ frame
 * (exact inverse of Three.js right-handed Y-axis rotation by +rotY).
 */
export function worldToSurfaceLocal(x, z, surface) {
  const dx = x - surface.x;
  const dz = z - surface.z;
  const rotY = surface.rotY || 0;
  if (!rotY) {
    return { lx: dx, lz: dz };
  }
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  return {
    lx: dx * cos - dz * sin,
    lz: dx * sin + dz * cos,
  };
}

/**
 * Transforms a surface-local (lx, lz) offset back into world XZ coordinates
 * (matches Three.js right-handed rotation.y = +rotY).
 */
export function surfaceLocalToWorld(lx, lz, surface) {
  const rotY = surface.rotY || 0;
  if (!rotY) {
    return { x: surface.x + lx, z: surface.z + lz };
  }
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  return {
    x: surface.x + (lx * cos + lz * sin),
    z: surface.z + (-lx * sin + lz * cos),
  };
}

/**
 * Tests whether a horizontal point (x, z) lies within a support surface's flat top footprint.
 * Returns { inside, distFromEdge, normDist } where inside=true means the center of mass is supported.
 */
export function testSurfaceFootprint(x, z, surface, edgeGrace = 0) {
  if (!surface) {
    return { inside: false, distFromEdge: -Infinity, normDist: Infinity };
  }

  if (surface.shape === 'circle') {
    const r = Math.max(0.05, surface.radius || 0.2);
    const d = Math.hypot(x - surface.x, z - surface.z);
    const effR = r + edgeGrace;
    return {
      inside: d <= effR,
      distFromEdge: effR - d,
      normDist: d / Math.max(0.01, effR),
    };
  }

  // Oriented box footprint ('box')
  const { lx, lz } = worldToSurfaceLocal(x, z, surface);
  const hw = Math.max(0.05, surface.halfW || 0.22) + edgeGrace;
  const hd = Math.max(0.05, surface.halfD || 0.22) + edgeGrace;
  const dxEdge = hw - Math.abs(lx);
  const dzEdge = hd - Math.abs(lz);
  const minEdge = Math.min(dxEdge, dzEdge);
  const normDist = Math.max(Math.abs(lx) / hw, Math.abs(lz) / hd);
  return {
    inside: dxEdge >= 0 && dzEdge >= 0,
    distFromEdge: minEdge,
    normDist,
    lx,
    lz,
  };
}

/**
 * Finds the highest valid elevated support surface directly underneath an object at (x, y, z).
 *
 * - Only returns a surface if the object's center of mass falls inside its top footprint
 *   AND the object's bottom (y - radius) is at or above `surface.topY - verticalTolerance`
 *   (so objects passing beside a tall block/bench never teleport upward onto its top!).
 * - When `ignoreVertical = true` (e.g., player hovering a dragged ball overhead to preview placement),
 *   returns the highest surface under (x, z) regardless of current y.
 */
export function findBestSupportSurface({
  x,
  y,
  z,
  radius = 0.2,
  surfaces = [],
  excludeId = null,
  edgeGrace = 0.015,
  verticalTolerance = 0.09,
  ignoreVertical = false,
} = {}) {
  let best = null;
  const objBottom = y - radius;

  for (const s of surfaces) {
    if (!s || s.id === excludeId) continue;
    const hit = testSurfaceFootprint(x, z, s, edgeGrace);
    if (!hit.inside) continue;

    if (!ignoreVertical && objBottom < s.topY - verticalTolerance) {
      continue;
    }

    if (!best || s.topY > best.topY) {
      best = {
        ...s,
        supportY: s.topY + radius,
        hit,
      };
    }
  }

  return best;
}

/**
 * Computes whether a ball or block moving at height `y` should skip horizontal side-pushing
 * against a prop because it is cleanly above (or resting on top of) that prop's top surface.
 */
export function isClearedAboveSurface(objY, objRadius, surfaceTopY, margin = 0.07) {
  if (!Number.isFinite(surfaceTopY)) return false;
  return objY - objRadius >= surfaceTopY - margin;
}

/**
 * Computes a gentle centering pull toward a surface's safe top interior when an object
 * is settling slowly near the middle of a small surface (like a cube top), preventing
 * unnatural micro-jitter while still letting objects near the rim roll off naturally.
 */
export function computeSurfaceSettlingPull(x, z, surface, hSpeed) {
  if (!surface || hSpeed > 0.35) {
    return { ax: 0, az: 0 };
  }
  const hit = testSurfaceFootprint(x, z, surface, 0);
  if (!hit.inside) return { ax: 0, az: 0 };

  // Only gently settle balls near the center of small square tops (blocks) or domed rocks;
  // large flat surfaces like the bench seat don't need centering pull!
  if (surface.kind === 'bench') {
    return { ax: 0, az: 0 };
  }

  if (hit.normDist < 0.72) {
    const dx = (surface.placeX ?? surface.x) - x;
    const dz = (surface.placeZ ?? surface.z) - z;
    return {
      ax: dx * 1.4,
      az: dz * 1.4,
    };
  }
  return { ax: 0, az: 0 };
}
