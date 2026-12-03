/**
 * Spatial approach & surface selection helpers for 3D prop/ball interactions.
 * Pure functions decoupled from DOM and animation timers.
 */

export function getApproachSpot(prop, charPos, platformRadius) {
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

  // Pull cleanly inward if approaching a perimeter prop from outside would hit the rim
  const maxR = platformRadius - 1.15;
  if (Math.hypot(tx, tz) > maxR) {
    const cLen = Math.hypot(-prop.x, -prop.z) || 1;
    tx = prop.x + (-prop.x / cLen) * standDist;
    tz = prop.z + (-prop.z / cLen) * standDist;
  }

  return { x: tx, z: tz };
}

export function getSurfaceApproachSpot(surface, charPos, platformRadius) {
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
  const maxR = platformRadius - 1.15;
  if (Math.hypot(tx, tz) > maxR) {
    const cLen = Math.hypot(-px, -pz) || 1;
    tx = px + (-px / cLen) * standDist;
    tz = pz + (-pz / cLen) * standDist;
  }
  return { x: tx, z: tz };
}

export function pickTargetPlaceableSurface(
  world,
  { forType = 'ball', excludeId = null, preferredKind = null, rng = Math.random } = {}
) {
  const candidates = world.getPlaceableSurfaces({ forType, excludeId, maxTopY: 1.56 });
  if (candidates.length === 0) return null;
  if (preferredKind) {
    const filtered = candidates.filter((c) => c.kind === preferredKind);
    if (filtered.length > 0) {
      return filtered[Math.floor(rng() * filtered.length)];
    }
  }
  // Prefer blocks, wooden bench, and mailbox over perimeter rocks for great visual readability
  const prime = candidates.filter((c) => c.kind === 'block' || c.kind === 'bench' || c.kind === 'mailbox');
  const pool = prime.length > 0 && rng() < 0.85 ? prime : candidates;
  return pool[Math.floor(rng() * pool.length)];
}
