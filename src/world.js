import * as THREE from 'three';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  findBestSupportSurface,
  isClearedAboveSurface,
  computeSurfaceSettlingPull,
  surfaceLocalToWorld,
  worldToSurfaceLocal,
} from './surfacePhysics.js';

export const INK_COLOR = 0x2a2930;

// Shared blob-shadow material (prevents allocating ~20 separate transparent materials!)
const sharedBlobShadowMat = new THREE.MeshBasicMaterial({
  color: 0x222228,
  transparent: true,
  opacity: 0.12,
  depthWrite: false,
});

// Detects Software WebGL (SwiftShader / llvmpipe / Basic Render Driver) before creating main renderer
function detectWebGLProfile() {
  try {
    const probe = document.createElement('canvas');
    probe.width = 1;
    probe.height = 1;
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return { isSoftware: true, rendererName: 'unknown' };
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const rendererName = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '') : '';
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    const isSoftware = /swiftshader|llvmpipe|software|basic render|mesa offscreen|angle.*warp/i.test(rendererName);
    return { isSoftware, rendererName };
  } catch {
    return { isSoftware: false, rendererName: '' };
  }
}

/**
 * Safely disposes geometries, non-shared materials, and textures owned by a removed 3D subtree
 * so repeated spawning/removing never leaks WebGL resources.
 */
function disposeObject3D(rootObj, sharedMaterials = new Set()) {
  if (!rootObj) return;
  rootObj.traverse((obj) => {
    if (obj.geometry && typeof obj.geometry.dispose === 'function') {
      obj.geometry.dispose();
    }
    const mats = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
    for (const mat of mats) {
      if (!mat || sharedMaterials.has(mat)) continue;
      if (mat.map && typeof mat.map.dispose === 'function') {
        mat.map.dispose();
      }
      if (typeof mat.dispose === 'function') {
        mat.dispose();
      }
    }
  });
}

// Crisp 3-band toon gradient texture for clean cel-shading
let cachedGradientMap = null;
export function getToonGradientMap() {
  if (cachedGradientMap) return cachedGradientMap;
  const data = new Uint8Array([
    192, 192, 196, 255,
    232, 232, 234, 255,
    255, 255, 255, 255,
  ]);
  const tex = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  cachedGradientMap = tex;
  return tex;
}

const toonMaterialCache = new Map();
export function createToonMaterial(color, extra = {}) {
  const hasExtra = extra && Object.keys(extra).length > 0;
  if (!hasExtra && typeof color === 'number') {
    const cached = toonMaterialCache.get(color);
    if (cached) return cached;
    const mat = new THREE.MeshToonMaterial({
      color,
      gradientMap: getToonGradientMap(),
    });
    toonMaterialCache.set(color, mat);
    return mat;
  }
  return new THREE.MeshToonMaterial({
    color,
    gradientMap: getToonGradientMap(),
    ...extra,
  });
}

export const inkOutlineMaterial = new THREE.MeshBasicMaterial({
  color: INK_COLOR,
  side: THREE.BackSide,
});

/**
 * Computes welded/averaged smooth normals per spatial position and extrudes each vertex
 * outward by an exact world-space thickness.
 * Produces clean, gap-free, uniform hand-inked silhouettes on boxes, rocks, and curved shapes!
 */
export function createSmoothOutlineGeometry(sourceGeo, thickness = 0.026) {
  const geo = sourceGeo.clone();
  // Ensure vertex normals exist so we can average them across coincident sharp-edge vertices
  if (!geo.attributes.normal) {
    geo.computeVertexNormals();
  }
  const pos = geo.attributes.position;
  const norm = geo.attributes.normal;

  const accum = new Map();
  const keyOf = (i) =>
    `${Math.round(pos.getX(i) * 1000)},${Math.round(pos.getY(i) * 1000)},${Math.round(
      pos.getZ(i) * 1000
    )}`;

  for (let i = 0; i < pos.count; i++) {
    const k = keyOf(i);
    let v = accum.get(k);
    if (!v) {
      v = new THREE.Vector3();
      accum.set(k, v);
    }
    v.x += norm.getX(i);
    v.y += norm.getY(i);
    v.z += norm.getZ(i);
  }

  for (const v of accum.values()) {
    if (v.lengthSq() > 1e-8) v.normalize();
  }

  for (let i = 0; i < pos.count; i++) {
    const v = accum.get(keyOf(i));
    pos.setXYZ(
      i,
      pos.getX(i) + v.x * thickness,
      pos.getY(i) + v.y * thickness,
      pos.getZ(i) + v.z * thickness
    );
  }
  pos.needsUpdate = true;
  return geo;
}

/**
 * Adds a crisp uniform-thickness BackSide silhouette outline using averaged vertex normals.
 */
export function addUniformOutline(mesh, thickness = 0.028, mat = inkOutlineMaterial) {
  const outlineGeo = createSmoothOutlineGeometry(mesh.geometry, thickness);
  const outline = new THREE.Mesh(outlineGeo, mat);
  outline.raycast = () => {};
  mesh.add(outline);
  return outline;
}

/**
 * Legacy uniform scale helper (still useful for simple centered spheres).
 */
export function addOutline(mesh, scale = 1.055) {
  const outline = new THREE.Mesh(mesh.geometry, inkOutlineMaterial);
  outline.scale.setScalar(scale);
  outline.raycast = () => {};
  mesh.add(outline);
  return outline;
}

export function createWorld(canvas) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xf6f5f0);
  scene.fog = new THREE.Fog(0xf6f5f0, 34, 68);

  const camera = new THREE.PerspectiveCamera(
    36,
    window.innerWidth / window.innerHeight,
    0.1,
    120
  );
  camera.position.set(0, 7.2, 13.8);

  const glProfile = detectWebGLProfile();
  const isSoftwareRenderer = glProfile.isSoftware;

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: !isSoftwareRenderer,
    powerPreference: 'high-performance',
    stencil: false,
  });

  // Pixel-budget pixelRatio cap: prevents supersampling to 4K on 2560x1600 HiDPI laptops!
  let dynamicQualityScale = 1.0;
  function computeSafePixelRatio(width, height, qualityScale = dynamicQualityScale) {
    const dpr = window.devicePixelRatio || 1;
    const maxPixels = isSoftwareRenderer ? 1280 * 720 : 1920 * 1080;
    const cssPixels = Math.max(1, width * height);
    const budgetDpr = Math.sqrt(maxPixels / cssPixels);
    const maxDpr = isSoftwareRenderer ? 1.0 : 1.5;
    return Math.max(0.65, Math.min(dpr, maxDpr, budgetDpr) * qualityScale);
  }

  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(computeSafePixelRatio(window.innerWidth, window.innerHeight, 1.0));
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  function setAdaptiveQuality(scale = 1.0) {
    const clamped = Math.max(0.65, Math.min(1.0, scale));
    if (Math.abs(clamped - dynamicQualityScale) < 0.04) return;
    dynamicQualityScale = clamped;
    renderer.setPixelRatio(computeSafePixelRatio(window.innerWidth, window.innerHeight, dynamicQualityScale));
  }

  // Shared ink edge materials (lightweight native LineBasicMaterial on Software WebGL, crisp LineMaterial on Hardware GPU!)
  const thickEdgeMaterial = new LineMaterial({
    color: INK_COLOR,
    linewidth: 2.5,
    worldUnits: false,
    resolution: new THREE.Vector2(window.innerWidth, window.innerHeight),
  });
  const thinEdgeMaterial = new THREE.LineBasicMaterial({ color: INK_COLOR });

  function buildEdgeObjectFromPositions(positions) {
    if (isSoftwareRenderer) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      const line = new THREE.LineSegments(geo, thinEdgeMaterial);
      line.raycast = () => {};
      return line;
    }
    const lineGeo = new LineSegmentsGeometry();
    lineGeo.setPositions(positions);
    const line = new LineSegments2(lineGeo, thickEdgeMaterial);
    line.raycast = () => {};
    return line;
  }

  function addBoldEdges(mesh, thresholdAngle = 22) {
    const edges = new THREE.EdgesGeometry(mesh.geometry, thresholdAngle);
    const line = buildEdgeObjectFromPositions(edges.attributes.position.array);
    mesh.add(line);
    edges.dispose();
    return line;
  }

  /**
   * Batches multiple static sub-parts into 1 fill mesh + 1 outline mesh + 1 optional edge mesh,
   * eliminating dozens of individual draw calls while keeping identical visuals!
   */
  function buildMergedStaticParts(parts, material, { outlineThickness = 0.018, withEdges = true } = {}) {
    const fillGeos = [];
    const outlineGeos = [];
    const edgeCoords = [];
    const mat4 = new THREE.Matrix4();
    const quat = new THREE.Quaternion();
    const euler = new THREE.Euler();
    const posVec = new THREE.Vector3();
    const scaleVec = new THREE.Vector3(1, 1, 1);
    const tmpV = new THREE.Vector3();

    for (const part of parts) {
      posVec.set(part.x || 0, part.y || 0, part.z || 0);
      euler.set(part.rx || 0, part.ry || 0, part.rz || 0);
      quat.setFromEuler(euler);
      scaleVec.set(part.sx || 1, part.sy || 1, part.sz || 1);
      mat4.compose(posVec, quat, scaleVec);

      const fg = part.geo.clone();
      fg.applyMatrix4(mat4);
      fillGeos.push(fg);

      const og = createSmoothOutlineGeometry(part.geo, part.outlineThickness ?? outlineThickness);
      og.applyMatrix4(mat4);
      outlineGeos.push(og);

      if (withEdges) {
        const edges = new THREE.EdgesGeometry(part.geo, 22);
        const arr = edges.attributes.position.array;
        for (let i = 0; i < arr.length; i += 3) {
          tmpV.set(arr[i], arr[i + 1], arr[i + 2]).applyMatrix4(mat4);
          edgeCoords.push(tmpV.x, tmpV.y, tmpV.z);
        }
        edges.dispose();
      }
      part.geo.dispose();
    }

    const mergedFill = mergeGeometries(fillGeos, false);
    const mergedOutline = mergeGeometries(outlineGeos, false);
    for (const g of fillGeos) g.dispose();
    for (const g of outlineGeos) g.dispose();

    const fillMesh = new THREE.Mesh(mergedFill, material);
    const outlineMesh = new THREE.Mesh(mergedOutline, inkOutlineMaterial);
    outlineMesh.raycast = () => {};
    fillMesh.add(outlineMesh);

    if (withEdges && edgeCoords.length > 0) {
      const edgeObj = buildEdgeObjectFromPositions(edgeCoords);
      fillMesh.add(edgeObj);
    }
    return fillMesh;
  }

  // Clean soft lighting for cel-shading
  const ambient = new THREE.AmbientLight(0xffffff, 1.05);
  scene.add(ambient);

  const dirLight = new THREE.DirectionalLight(0xfffdf7, 0.72);
  dirLight.position.set(6, 12, 8);
  scene.add(dirLight);

  // --- Spacious Round Black & White Platform ---
  const platformRadius = 9.5;
  const platformGroup = new THREE.Group();
  scene.add(platformGroup);

  // Main white disk (pure crisp paper-white top surface like the reference)
  const diskGeo = new THREE.CylinderGeometry(platformRadius, platformRadius * 0.985, 0.42, 56);
  const diskMat = new THREE.MeshBasicMaterial({
    color: 0xfbfaf6,
  });
  const groundMesh = new THREE.Mesh(diskGeo, diskMat);
  groundMesh.position.y = -0.21;
  groundMesh.name = 'platform-ground';
  platformGroup.add(groundMesh);

  // Crisp black outer rim ring (matches the clean curved horizon line in the reference)
  const rimGeo = new THREE.TorusGeometry(platformRadius, 0.048, 8, 72);
  const rimMat = new THREE.MeshBasicMaterial({ color: INK_COLOR });
  const topRim = new THREE.Mesh(rimGeo, rimMat);
  topRim.rotation.x = Math.PI / 2;
  topRim.position.y = 0.005;
  platformGroup.add(topRim);

  // Subtle dark lower edge band to emphasize the floating black-and-white disk
  const baseBandGeo = new THREE.CylinderGeometry(
    platformRadius * 0.992,
    platformRadius * 0.96,
    0.16,
    56
  );
  const baseBandMat = new THREE.MeshBasicMaterial({ color: INK_COLOR });
  const baseBand = new THREE.Mesh(baseBandGeo, baseBandMat);
  baseBand.position.y = -0.45;
  platformGroup.add(baseBand);

  // --- Interactive Props (all crisp light-gray / off-white with bold hand-inked outlines) ---
  const props = [];

  function registerProp(id, label, group, x, z, radius, observations) {
    group.position.set(x, 0, z);
    group.userData = { propId: id, label };
    group.traverse((obj) => {
      if (obj.isMesh) {
        obj.userData.propId = id;
        obj.userData.label = label;
      }
    });
    scene.add(group);
    props.push({
      id,
      label,
      group,
      x,
      z,
      radius,
      observations,
    });
  }

  // 1. Mailbox with real hinged front door/flap & rising side flag!
  const mailboxGroup = new THREE.Group();
  const mailboxRotY = -0.58; // Faces front door cleanly inward toward the platform
  mailboxGroup.rotation.y = mailboxRotY;

  const postMat = createToonMaterial(0xdcdbd6);
  const postMesh = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.04, 0.14), postMat);
  postMesh.position.y = 0.52;
  addUniformOutline(postMesh, 0.022);
  addBoldEdges(postMesh);
  mailboxGroup.add(postMesh);

  const boxBody = new THREE.Mesh(
    new THREE.BoxGeometry(0.54, 0.34, 0.36),
    createToonMaterial(0xe4e3de)
  );
  boxBody.position.set(0.05, 1.15, 0);
  addUniformOutline(boxBody, 0.024);
  addBoldEdges(boxBody);
  mailboxGroup.add(boxBody);

  // Dark inner cavity visible when the front mailbox flap opens!
  const boxCavity = new THREE.Mesh(
    new THREE.BoxGeometry(0.03, 0.25, 0.27),
    new THREE.MeshBasicMaterial({ color: 0x26252d })
  );
  boxCavity.position.set(0.312, 1.15, 0);
  mailboxGroup.add(boxCavity);

  const boxRoof = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18, 0.18, 0.54, 18, 1, false, 0, Math.PI),
    createToonMaterial(0xe4e3de)
  );
  boxRoof.rotation.z = Math.PI / 2;
  boxRoof.position.set(0.05, 1.32, 0);
  addUniformOutline(boxRoof, 0.024);
  mailboxGroup.add(boxRoof);

  // Real hinged front mailbox door/flap (bottom hinge at +x front face!)
  const doorPivot = new THREE.Group();
  doorPivot.position.set(0.325, 0.99, 0);
  mailboxGroup.add(doorPivot);

  const doorMesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.04, 0.32, 0.33),
    createToonMaterial(0xebeae5)
  );
  doorMesh.position.set(0.015, 0.16, 0);
  addUniformOutline(doorMesh, 0.016);
  doorPivot.add(doorMesh);

  const doorLatch = new THREE.Mesh(
    new THREE.BoxGeometry(0.04, 0.045, 0.08),
    new THREE.MeshBasicMaterial({ color: INK_COLOR })
  );
  doorLatch.position.set(0.04, 0.27, 0);
  doorPivot.add(doorLatch);

  // Cute little mailbox flag on a pivot (raises up when a letter arrives!)
  const flagPivot = new THREE.Group();
  flagPivot.position.set(0.16, 1.24, 0.21);
  mailboxGroup.add(flagPivot);

  // Dedicated material (bypasses toonMaterialCache) because flagMat.color mutates dynamically when letters arrive
  const flagMat = createToonMaterial(0xd0cfca, { name: 'mailbox-flag' });
  const flagStem = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.24, 0.038), flagMat);
  flagStem.position.set(0, 0.12, 0);
  addUniformOutline(flagStem, 0.015);
  flagPivot.add(flagStem);

  const flagHead = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.08, 0.04), flagMat);
  flagHead.position.set(0.045, 0.22, 0);
  addUniformOutline(flagHead, 0.015);
  flagPivot.add(flagHead);

  // Start flag resting gently forward until a letter arrives
  flagPivot.rotation.z = -1.25;

  // 3D Floating Red-Outlined Letter Envelope
  const envelopeSpriteCanvas = document.createElement('canvas');
  envelopeSpriteCanvas.width = 192;
  envelopeSpriteCanvas.height = 144;
  const envCtx = envelopeSpriteCanvas.getContext('2d');
  envCtx.fillStyle = '#fffdf9';
  envCtx.strokeStyle = '#c94a52';
  envCtx.lineWidth = 8;
  envCtx.lineJoin = 'round';
  envCtx.fillRect(14, 18, 164, 108);
  envCtx.strokeRect(14, 18, 164, 108);
  envCtx.beginPath();
  envCtx.moveTo(14, 18);
  envCtx.lineTo(96, 80);
  envCtx.lineTo(178, 18);
  envCtx.stroke();

  const envelopeTex = new THREE.CanvasTexture(envelopeSpriteCanvas);
  envelopeTex.colorSpace = THREE.SRGBColorSpace;
  const envelopeSprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: envelopeTex, transparent: true, opacity: 0 })
  );
  envelopeSprite.position.set(0.06, 1.88, 0.1);
  envelopeSprite.scale.set(0.68, 0.51, 1);
  envelopeSprite.visible = false;
  mailboxGroup.add(envelopeSprite);

  let mailboxHasLetter = false;
  let mailboxDoorHoldOpen = false;
  function setMailboxHasLetter(hasLetter) {
    mailboxHasLetter = Boolean(hasLetter);
    envelopeSprite.visible = mailboxHasLetter;
    flagMat.color.setHex(mailboxHasLetter ? 0xd9565e : 0xd0cfca);
  }
  function setMailboxDoorOpen(open) {
    mailboxDoorHoldOpen = Boolean(open);
  }

  mailboxGroup.add(createBlobShadow(0.42));

  registerProp('mailbox', 'caixa de correio', mailboxGroup, -3.7, -2.4, 0.44, [
    'vazio.',
    'nada.',
  ]);
  props[props.length - 1].frontDir = {
    x: Math.cos(mailboxRotY),
    z: -Math.sin(mailboxRotY),
  };
  props[props.length - 1].touchHeight = 1.12;

  // 2. Pedestal & Translucent White Orb (bold crisp ink contour + tactile halo ring!)
  const orbGroup = new THREE.Group();
  const pedMesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.48, 0.80, 0.48),
    createToonMaterial(0xd8d7d2)
  );
  pedMesh.position.y = 0.40;
  addUniformOutline(pedMesh, 0.025);
  addBoldEdges(pedMesh);
  orbGroup.add(pedMesh);

  const orbMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.32, 24, 20),
    new THREE.MeshBasicMaterial({
      color: 0xfbfaf7,
      transparent: true,
      opacity: 0.92,
    })
  );
  orbMesh.position.y = 1.20;
  addUniformOutline(orbMesh, 0.026);
  orbGroup.add(orbMesh);

  // Subtle ink pulse ring around the floating orb when poked!
  const orbRingMat = new THREE.MeshBasicMaterial({
    color: INK_COLOR,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
  });
  const orbPulseRing = new THREE.Mesh(new THREE.RingGeometry(0.34, 0.39, 32), orbRingMat);
  orbPulseRing.rotation.x = -Math.PI / 2;
  orbPulseRing.position.y = 1.20;
  orbPulseRing.raycast = () => {};
  orbGroup.add(orbPulseRing);

  orbGroup.add(createBlobShadow(0.44));

  registerProp('orb', 'esfera brilhante', orbGroup, -2.1, 2.6, 0.44, [
    'por que não cai',
    'estranho.',
  ]);
  props[props.length - 1].touchHeight = 1.18;

  // 3. Individual Interactive 3D Physics Blocks (pickable, stackable & tossable by BOTH player & AI!)
  const blockMat = createToonMaterial(0xd8d7d2);
  const initialBlockSpecs = [
    // Five smaller, easier-to-handle boxes are the normal starting scene.
    { id: 'block_0', x: 3.60, y: 0.12, z: 1.35, s: 0.24, ry: 0.15 },
    { id: 'block_1', x: 4.02, y: 0.12, z: 1.30, s: 0.24, ry: -0.22 },
    { id: 'block_2', x: 4.38, y: 0.12, z: 1.58, s: 0.24, ry: 0.55 },
    { id: 'block_3', x: 3.72, y: 0.12, z: 1.78, s: 0.24, ry: -0.40 },
    { id: 'block_4', x: 4.12, y: 0.12, z: 1.92, s: 0.24, ry: 0.35 },
  ];
  const physicsBlocks = [];

  for (const spec of initialBlockSpecs) {
    const group = new THREE.Group();
    const blockPivot = new THREE.Group();
    blockPivot.position.y = spec.y;
    blockPivot.rotation.y = spec.ry;
    group.add(blockPivot);

    const boxMesh = new THREE.Mesh(new THREE.BoxGeometry(spec.s, spec.s, spec.s), blockMat);
    addUniformOutline(boxMesh, 0.024);
    addBoldEdges(boxMesh);
    blockPivot.add(boxMesh);

    const shadow = createBlobShadow(spec.s * 0.72);
    group.add(shadow);

    registerProp(spec.id, 'bloco', group, spec.x, spec.z, spec.s * 0.58, [
      'um. dois. três.',
      'tá torto.',
    ]);
    const propEntry = props[props.length - 1];
    propEntry.isBlock = true;
    propEntry.isHeld = false;
    propEntry.touchHeight = spec.y;

    group.traverse((obj) => {
      if (obj.isMesh) {
        obj.userData.isBlock = true;
        obj.userData.blockId = spec.id;
      }
    });

    physicsBlocks.push({
      id: spec.id,
      initialSpec: { ...spec },
      propEntry,
      group,
      blockPivot,
      boxMesh,
      shadow,
      s: spec.s,
      halfS: spec.s * 0.5,
      x: spec.x,
      y: spec.y,
      z: spec.z,
      vx: 0,
      vy: 0,
      vz: 0,
      ry: spec.ry,
      vry: 0,
      squash: 0,
      tiltX: 0,
      tiltZ: 0,
      held: false, // false | 'character' | 'player'
      restingOn: null,
      grabTargetX: spec.x,
      grabTargetY: spec.y,
      grabTargetZ: spec.z,
      lastCharHitAt: -10,
    });
  }

  // 4. Perimeter Smooth Rocks (ALL 5 rocks share 1 cached unit geometry + 1 outline geometry!)
  const rockPositions = [
    { x: -5.8, z: -4.6, sx: 0.78, sy: 0.32, sz: 0.58, ry: 0.4 },
    { x: 3.1, z: -6.2, sx: 0.86, sy: 0.34, sz: 0.65, ry: -0.3 },
    { x: 6.5, z: -2.9, sx: 0.62, sy: 0.28, sz: 0.52, ry: 1.1 },
    { x: -6.5, z: 2.7, sx: 0.68, sy: 0.30, sz: 0.54, ry: 0.8 },
    { x: 4.8, z: 5.1, sx: 0.58, sy: 0.26, sz: 0.48, ry: -0.9 },
  ];
  const rockMat = createToonMaterial(0xe3e2dd);
  const sharedRockGeo = new THREE.DodecahedronGeometry(0.65, 1);
  const sharedRockOutlineGeo = createSmoothOutlineGeometry(sharedRockGeo, 0.048);
  const rockMeshById = new Map();

  rockPositions.forEach((rp, idx) => {
    const g = new THREE.Group();
    const rock = new THREE.Mesh(sharedRockGeo, rockMat);
    rock.scale.set(rp.sx, rp.sy, rp.sz);
    rock.position.y = rp.sy * 0.40;
    rock.rotation.y = rp.ry;
    const rockOutline = new THREE.Mesh(sharedRockOutlineGeo, inkOutlineMaterial);
    rockOutline.raycast = () => {};
    rock.add(rockOutline);
    g.add(rock);
    g.add(createBlobShadow(rp.sx * 0.78));

    const rockId = idx === 1 ? 'rock' : `rock_${idx}`;
    const rockRadius = Math.max(rp.sx, rp.sz) * 0.62;
    rockMeshById.set(rockId, rock);
    registerProp(rockId, 'pedra redonda', g, rp.x, rp.z, rockRadius, [
      'não mexe.',
      'pesado.',
    ]);
    const rockProp = props[props.length - 1];
    rockProp.isRock = true;
    rockProp.touchHeight = 0.26;
    rockProp.rockTopY = Number((rp.sy * 0.96).toFixed(3));
    rockProp.rockFlatRadius = Number((Math.min(rp.sx, rp.sz) * 0.44).toFixed(3));
  });

  // 4b. Minimalist Hand-Inked Wooden Bench (all 9 slats/legs batched into 3 draw calls total!)
  const benchGroup = new THREE.Group();
  const benchX = -0.45;
  const benchZ = -4.55;
  const benchRotY = 0.08;
  benchGroup.rotation.y = benchRotY;
  const benchMat = createToonMaterial(0xe6e5e0);

  const benchParts = [
    // Deeper 3-slat seat
    { geo: new THREE.BoxGeometry(1.66, 0.08, 0.18), x: 0, y: 0.44, z: -0.20, outlineThickness: 0.02 },
    { geo: new THREE.BoxGeometry(1.66, 0.08, 0.18), x: 0, y: 0.44, z: 0.02, outlineThickness: 0.02 },
    { geo: new THREE.BoxGeometry(1.66, 0.08, 0.18), x: 0, y: 0.44, z: 0.23, outlineThickness: 0.02 },
    // Backrest slats
    { geo: new THREE.BoxGeometry(1.66, 0.14, 0.065), x: 0, y: 0.76, z: -0.35, rx: -0.10, outlineThickness: 0.02 },
    { geo: new THREE.BoxGeometry(1.66, 0.14, 0.065), x: 0, y: 0.99, z: -0.35, rx: -0.10, outlineThickness: 0.02 },
    // Four legs & back posts
    { geo: new THREE.BoxGeometry(0.09, 0.44, 0.09), x: -0.68, y: 0.22, z: 0.24, outlineThickness: 0.018 },
    { geo: new THREE.BoxGeometry(0.09, 0.44, 0.09), x: 0.68, y: 0.22, z: 0.24, outlineThickness: 0.018 },
    { geo: new THREE.BoxGeometry(0.09, 1.08, 0.09), x: -0.68, y: 0.54, z: -0.33, outlineThickness: 0.018 },
    { geo: new THREE.BoxGeometry(0.09, 1.08, 0.09), x: 0.68, y: 0.54, z: -0.33, outlineThickness: 0.018 },
  ];
  benchGroup.add(buildMergedStaticParts(benchParts, benchMat, { outlineThickness: 0.019, withEdges: true }));
  benchGroup.add(createBlobShadow(1.02));

  registerProp('bench', 'banco de madeira', benchGroup, benchX, benchZ, 0.82, [
    'bom pra descansar.',
    'dá pra ver tudo daqui.',
  ]);
  const benchProp = props[props.length - 1];
  benchProp.frontDir = { x: Math.sin(benchRotY), z: Math.cos(benchRotY) };
  benchProp.touchHeight = 0.5;

  function getBenchSeatPose() {
    const fx = Math.sin(benchRotY);
    const fz = Math.cos(benchRotY);
    return {
      x: benchX + fx * 0.14,
      y: 0.415,
      z: benchZ + fz * 0.14,
      yaw: benchRotY,
      frontX: benchX + fx * 1.32,
      frontZ: benchZ + fz * 1.32,
    };
  }

  // 4c. Miniature Carousel Music Box ("My Little Music Machine" / "until it stops")
  const musicBoxGroup = new THREE.Group();
  const musicBoxX = 1.35;
  const musicBoxZ = -3.75;

  const mbBase = new THREE.Mesh(
    new THREE.CylinderGeometry(0.36, 0.40, 0.16, 20),
    createToonMaterial(0xdcdbd6)
  );
  mbBase.position.y = 0.08;
  addUniformOutline(mbBase, 0.02);
  musicBoxGroup.add(mbBase);

  const carouselSpinPivot = new THREE.Group();
  carouselSpinPivot.position.y = 0.16;
  musicBoxGroup.add(carouselSpinPivot);

  const mbFloor = new THREE.Mesh(
    new THREE.CylinderGeometry(0.33, 0.33, 0.04, 20),
    createToonMaterial(0xf0efe9)
  );
  mbFloor.position.y = 0.02;
  addUniformOutline(mbFloor, 0.016);
  carouselSpinPivot.add(mbFloor);

  const mbCenterPole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.035, 0.04, 0.56, 12),
    createToonMaterial(0xd4d3ce)
  );
  mbCenterPole.position.y = 0.30;
  addUniformOutline(mbCenterPole, 0.014);
  carouselSpinPivot.add(mbCenterPole);

  // 4 tiny carousel miniature riders & poles
  const carouselHorsePivots = [];
  for (let i = 0; i < 4; i++) {
    const ang = (i / 4) * Math.PI * 2;
    const px = Math.cos(ang) * 0.21;
    const pz = Math.sin(ang) * 0.21;
    const rod = new THREE.Mesh(
      new THREE.CylinderGeometry(0.012, 0.012, 0.46, 8),
      new THREE.MeshBasicMaterial({ color: INK_COLOR })
    );
    rod.position.set(px, 0.26, pz);
    carouselSpinPivot.add(rod);

    const horse = new THREE.Mesh(
      new THREE.BoxGeometry(0.09, 0.08, 0.14),
      createToonMaterial(0xf5f4ef)
    );
    horse.position.set(px, 0.20, pz);
    horse.rotation.y = -ang;
    addUniformOutline(horse, 0.014);
    carouselSpinPivot.add(horse);
    carouselHorsePivots.push({ mesh: horse, phase: i * 1.57 });
  }

  // Striped Carousel Canopy (monochrome gray-white when idle -> coral-red & ivory stripes when playing!)
  const canopyCanvas = document.createElement('canvas');
  canopyCanvas.width = 256;
  canopyCanvas.height = 64;
  const canopyCtx = canopyCanvas.getContext('2d');
  const canopyTex = new THREE.CanvasTexture(canopyCanvas);
  canopyTex.colorSpace = THREE.SRGBColorSpace;
  canopyTex.wrapS = THREE.RepeatWrapping;

  function drawCanopyTexture(colored) {
    const stripes = 8;
    const sw = canopyCanvas.width / stripes;
    for (let i = 0; i < stripes; i++) {
      canopyCtx.fillStyle =
        i % 2 === 0 ? (colored ? '#cc4b52' : '#d5d4cf') : '#faf9f5';
      canopyCtx.fillRect(i * sw, 0, sw, canopyCanvas.height);
    }
    canopyCtx.strokeStyle = '#2a2930';
    canopyCtx.lineWidth = 4;
    for (let i = 0; i <= stripes; i++) {
      canopyCtx.beginPath();
      canopyCtx.moveTo(i * sw, 0);
      canopyCtx.lineTo(i * sw, canopyCanvas.height);
      canopyCtx.stroke();
    }
    canopyTex.needsUpdate = true;
  }
  drawCanopyTexture(false);

  const canopyMesh = new THREE.Mesh(
    new THREE.ConeGeometry(0.39, 0.28, 16),
    createToonMaterial(0xffffff, { map: canopyTex })
  );
  canopyMesh.position.y = 0.62;
  addUniformOutline(canopyMesh, 0.02);
  carouselSpinPivot.add(canopyMesh);

  const finial = new THREE.Mesh(
    new THREE.SphereGeometry(0.048, 12, 10),
    createToonMaterial(0xe0dfda)
  );
  finial.position.y = 0.78;
  addUniformOutline(finial, 0.014);
  carouselSpinPivot.add(finial);

  // Side wind-up crank handle
  const crankPivot = new THREE.Group();
  crankPivot.position.set(0.39, 0.09, 0);
  musicBoxGroup.add(crankPivot);
  const crankArm = new THREE.Mesh(
    new THREE.BoxGeometry(0.11, 0.032, 0.032),
    createToonMaterial(0xc8c7c2)
  );
  crankArm.position.set(0.055, 0, 0);
  addUniformOutline(crankArm, 0.012);
  crankPivot.add(crankArm);
  const crankKnob = new THREE.Mesh(
    new THREE.SphereGeometry(0.034, 10, 8),
    createToonMaterial(0xebeae5)
  );
  crankKnob.position.set(0.11, 0.04, 0);
  addUniformOutline(crankKnob, 0.012);
  crankPivot.add(crankKnob);

  musicBoxGroup.add(createBlobShadow(0.46));

  registerProp('music_box', 'caixinha de música', musicBoxGroup, musicBoxX, musicBoxZ, 0.48, [
    'gira tão devagar.',
    'gosto desse som.',
  ]);
  const musicBoxProp = props[props.length - 1];
  musicBoxProp.isMusicBox = true;
  musicBoxProp.touchHeight = 0.42;
  const musicBoxMeshes = [];
  musicBoxGroup.traverse((obj) => {
    if (obj.isMesh && obj.material !== inkOutlineMaterial) {
      obj.userData.isMusicBox = true;
      musicBoxMeshes.push(obj);
    }
  });

  let musicBoxPlaying = false;
  let musicBoxDuration = 28;
  let musicBoxElapsed = 0;
  let musicBoxStartedAt = 0;
  let musicBoxCrankSpin = 0;

  function windMusicBox(durationSec = 28) {
    musicBoxPlaying = true;
    musicBoxDuration = Math.max(6, durationSec);
    musicBoxElapsed = 0;
    musicBoxStartedAt = Date.now();
    musicBoxCrankSpin = 1.0;
    drawCanopyTexture(true);
  }

  function stopMusicBox() {
    musicBoxPlaying = false;
    musicBoxElapsed = 0;
    musicBoxStartedAt = 0;
    drawCanopyTexture(false);
  }

  function getMusicBoxState() {
    return {
      playing: musicBoxPlaying,
      progress: musicBoxPlaying ? Math.min(1, musicBoxElapsed / musicBoxDuration) : 0,
      remainingSec: musicBoxPlaying ? Math.max(0, musicBoxDuration - musicBoxElapsed) : 0,
    };
  }

  function getMusicBoxMeshes() {
    return props.some((p) => p.id === 'music_box') ? musicBoxMeshes : [];
  }

  // 4d. Hand-Inked Sketching Easel ("Untitled (you and me)")
  const easelGroup = new THREE.Group();
  const easelX = -4.45;
  const easelZ = 0.85;
  const easelRotY = 0.78;
  easelGroup.rotation.y = easelRotY;
  const easelWoodMat = createToonMaterial(0xe2e1dc);

  // Batched easel wooden frame (4 wood bars merged into 3 draw calls!)
  const easelWoodParts = [
    { geo: new THREE.BoxGeometry(0.06, 1.38, 0.06), x: -0.30, y: 0.67, z: 0.08, rx: -0.12, rz: -0.10 },
    { geo: new THREE.BoxGeometry(0.06, 1.38, 0.06), x: 0.30, y: 0.67, z: 0.08, rx: -0.12, rz: 0.10 },
    { geo: new THREE.BoxGeometry(0.06, 1.32, 0.06), x: 0, y: 0.62, z: -0.30, rx: 0.34 },
    { geo: new THREE.BoxGeometry(0.84, 0.055, 0.12), x: 0, y: 0.64, z: 0.12 },
  ];
  easelGroup.add(buildMergedStaticParts(easelWoodParts, easelWoodMat, { outlineThickness: 0.016, withEdges: true }));

  // Live 512x512 hand-sketched canvas pad mounted on the easel
  const easelCanvas = document.createElement('canvas');
  easelCanvas.width = 512;
  easelCanvas.height = 512;
  const easelCtx = easelCanvas.getContext('2d');
  const easelTex = new THREE.CanvasTexture(easelCanvas);
  easelTex.colorSpace = THREE.SRGBColorSpace;
  easelTex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  const boardBack = new THREE.Mesh(
    new THREE.BoxGeometry(0.76, 0.72, 0.045),
    createToonMaterial(0xfbfaf6)
  );
  boardBack.position.set(0, 1.01, 0.04);
  boardBack.rotation.x = -0.13;
  addUniformOutline(boardBack, 0.018);
  addBoldEdges(boardBack);
  easelGroup.add(boardBack);

  const canvasPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(0.70, 0.66),
    new THREE.MeshBasicMaterial({ map: easelTex })
  );
  canvasPlane.position.set(0, 1.01, 0.072);
  canvasPlane.rotation.x = -0.13;
  easelGroup.add(canvasPlane);

  easelGroup.add(createBlobShadow(0.56));

  registerProp('easel', 'cavalete de desenho', easelGroup, easelX, easelZ, 0.56, [
    'ficou meio torto.',
    'eu fiz o que deu.',
  ]);
  const easelProp = props[props.length - 1];
  easelProp.isEasel = true;
  easelProp.frontDir = { x: Math.sin(easelRotY), z: Math.cos(easelRotY) };
  easelProp.touchHeight = 0.96;

  const EASEL_TITLES = {
    you_and_me: 'você e eu',
    flower: 'uma flor',
    blocks: 'os três blocos',
    orb: 'a esfera flutuante',
    platform: 'o círculo branco',
    cat: 'um gato torto',
  };
  let easelSubject = null;
  let easelDrawTimer = null;

  function renderEaselSketch(subject, stepCount = 99) {
    const ctx = easelCtx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.setLineDash([]);
    ctx.textAlign = 'start';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#fbfaf5';
    ctx.fillRect(0, 0, 512, 512);

    // Faint paper frame border
    ctx.strokeStyle = '#d8d7d0';
    ctx.lineWidth = 4;
    ctx.strokeRect(18, 18, 476, 476);

    if (!subject) {
      easelTex.needsUpdate = true;
      return;
    }

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const ink = '#24232c';

    const strokes = getEaselDrawingSteps(subject, ink);
    const limit = Math.min(strokes.length, stepCount);
    for (let i = 0; i < limit; i++) {
      strokes[i](ctx);
    }
    easelTex.needsUpdate = true;
  }

  function getEaselDrawingSteps(subject, ink) {
    if (subject === 'flower') {
      return [
        // Pot
        (ctx) => {
          ctx.strokeStyle = ink;
          ctx.lineWidth = 8;
          ctx.beginPath();
          ctx.moveTo(196, 345);
          ctx.lineTo(316, 345);
          ctx.lineTo(298, 435);
          ctx.lineTo(214, 435);
          ctx.closePath();
          ctx.stroke();
        },
        // Stem + leaves
        (ctx) => {
          ctx.strokeStyle = '#387d52';
          ctx.lineWidth = 9;
          ctx.beginPath();
          ctx.moveTo(256, 345);
          ctx.quadraticCurveTo(246, 265, 258, 198);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(254, 295);
          ctx.quadraticCurveTo(198, 275, 192, 245);
          ctx.quadraticCurveTo(228, 248, 254, 295);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(255, 275);
          ctx.quadraticCurveTo(314, 255, 322, 224);
          ctx.quadraticCurveTo(286, 232, 255, 275);
          ctx.stroke();
        },
        // Petals (soft rose pink like Ep 5's flower!)
        (ctx) => {
          ctx.fillStyle = '#eb8aa0';
          ctx.strokeStyle = ink;
          ctx.lineWidth = 6;
          for (let i = 0; i < 6; i++) {
            const a = (i / 6) * Math.PI * 2;
            ctx.beginPath();
            ctx.arc(258 + Math.cos(a) * 44, 170 + Math.sin(a) * 44, 28, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          }
        },
        // Center
        (ctx) => {
          ctx.fillStyle = '#f5da7a';
          ctx.strokeStyle = ink;
          ctx.lineWidth = 6;
          ctx.beginPath();
          ctx.arc(258, 170, 24, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        },
        // Caption
        (ctx) => {
          ctx.fillStyle = ink;
          ctx.font = '32px "Patrick Hand", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('pra não sumir.', 256, 474);
        },
      ];
    }

    if (subject === 'blocks') {
      return [
        // Bottom cube
        (ctx) => {
          ctx.fillStyle = '#deddd7';
          ctx.strokeStyle = ink;
          ctx.lineWidth = 8;
          ctx.fillRect(190, 320, 128, 112);
          ctx.strokeRect(190, 320, 128, 112);
        },
        // Middle cube (slightly crooked!)
        (ctx) => {
          ctx.save();
          ctx.translate(256, 264);
          ctx.rotate(-0.07);
          ctx.fillStyle = '#e4e3de';
          ctx.strokeStyle = ink;
          ctx.lineWidth = 8;
          ctx.fillRect(-58, -54, 116, 108);
          ctx.strokeRect(-58, -54, 116, 108);
          ctx.restore();
        },
        // Top cube
        (ctx) => {
          ctx.save();
          ctx.translate(262, 158);
          ctx.rotate(0.09);
          ctx.fillStyle = '#eae9e4';
          ctx.strokeStyle = ink;
          ctx.lineWidth = 8;
          ctx.fillRect(-52, -48, 104, 96);
          ctx.strokeRect(-52, -48, 104, 96);
          ctx.restore();
        },
        // Counting labels
        (ctx) => {
          ctx.fillStyle = ink;
          ctx.font = 'bold 34px "Patrick Hand", sans-serif';
          ctx.fillText('1', 345, 390);
          ctx.fillText('2', 345, 275);
          ctx.fillText('3!', 342, 168);
        },
      ];
    }

    if (subject === 'orb') {
      return [
        (ctx) => {
          ctx.fillStyle = '#dcdbd5';
          ctx.strokeStyle = ink;
          ctx.lineWidth = 8;
          ctx.fillRect(212, 290, 88, 140);
          ctx.strokeRect(212, 290, 88, 140);
        },
        (ctx) => {
          ctx.fillStyle = '#ffffff';
          ctx.strokeStyle = ink;
          ctx.lineWidth = 8;
          ctx.beginPath();
          ctx.arc(256, 186, 68, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        },
        (ctx) => {
          ctx.strokeStyle = ink;
          ctx.lineWidth = 5;
          ctx.setLineDash([10, 10]);
          ctx.beginPath();
          ctx.arc(256, 186, 94, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
        },
        (ctx) => {
          ctx.fillStyle = ink;
          ctx.font = 'bold 54px "Patrick Hand", sans-serif';
          ctx.fillText('?', 356, 146);
          ctx.font = '30px "Patrick Hand", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('não cai.', 256, 472);
        },
      ];
    }

    if (subject === 'cat') {
      return [
        // Round goofy head + ears
        (ctx) => {
          ctx.strokeStyle = ink;
          ctx.lineWidth = 8;
          ctx.beginPath();
          ctx.moveTo(182, 200);
          ctx.lineTo(166, 128);
          ctx.lineTo(226, 164);
          ctx.lineTo(286, 164);
          ctx.lineTo(346, 128);
          ctx.lineTo(330, 200);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(256, 224, 78, -0.35, Math.PI + 0.35);
          ctx.stroke();
        },
        // Face (dot eyes, :3 mouth, whiskers)
        (ctx) => {
          ctx.fillStyle = '#2ea360';
          ctx.beginPath();
          ctx.arc(224, 218, 10, 0, Math.PI * 2);
          ctx.arc(288, 218, 10, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = ink;
          ctx.lineWidth = 6;
          ctx.beginPath();
          ctx.arc(244, 242, 12, 0, Math.PI);
          ctx.arc(268, 242, 12, 0, Math.PI);
          ctx.stroke();
          for (const side of [-1, 1]) {
            ctx.beginPath();
            ctx.moveTo(256 + side * 66, 232);
            ctx.lineTo(256 + side * 124, 224);
            ctx.moveTo(256 + side * 68, 250);
            ctx.lineTo(256 + side * 122, 258);
            ctx.stroke();
          }
        },
        // Loaf body + curvy tail
        (ctx) => {
          ctx.strokeStyle = ink;
          ctx.lineWidth = 8;
          ctx.beginPath();
          ctx.ellipse(256, 360, 88, 62, 0, 0, Math.PI * 2);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(342, 364);
          ctx.quadraticCurveTo(412, 340, 396, 286);
          ctx.stroke();
        },
        (ctx) => {
          ctx.fillStyle = ink;
          ctx.font = '32px "Patrick Hand", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('miau?', 256, 468);
        },
      ];
    }

    if (subject === 'platform') {
      return [
        // Big circle rim
        (ctx) => {
          ctx.strokeStyle = ink;
          ctx.lineWidth = 8;
          ctx.beginPath();
          ctx.ellipse(256, 278, 186, 138, 0, 0, Math.PI * 2);
          ctx.stroke();
        },
        // Tiny bench, mailbox & blocks
        (ctx) => {
          ctx.strokeStyle = ink;
          ctx.lineWidth = 6;
          ctx.strokeRect(216, 174, 72, 26); // bench
          ctx.strokeRect(128, 212, 28, 38); // mailbox
          ctx.strokeRect(334, 290, 34, 34); // blocks
          ctx.strokeRect(354, 266, 30, 30);
          ctx.beginPath();
          ctx.arc(174, 326, 18, 0, Math.PI * 2); // orb
          ctx.stroke();
        },
        // Tiny Yumi in center
        (ctx) => {
          ctx.fillStyle = '#353568';
          ctx.beginPath();
          ctx.moveTo(256, 254);
          ctx.lineTo(234, 314);
          ctx.lineTo(278, 314);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = '#21212b';
          ctx.beginPath();
          ctx.arc(256, 240, 22, 0, Math.PI * 2);
          ctx.fill();
        },
        (ctx) => {
          ctx.fillStyle = ink;
          ctx.font = '30px "Patrick Hand", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('aqui.', 256, 468);
        },
      ];
    }

    // Default signature Moopy Ep 5 sketch: "you_and_me" ("você e eu")!
    return [
      // Little Yumi silhouette on left
      (ctx) => {
        ctx.fillStyle = '#353568';
        ctx.strokeStyle = ink;
        ctx.lineWidth = 7;
        ctx.beginPath();
        ctx.moveTo(166, 264);
        ctx.lineTo(122, 384);
        ctx.lineTo(210, 384);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#21212b';
        ctx.beginPath();
        ctx.arc(166, 224, 46, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fef4e6';
        ctx.beginPath();
        ctx.arc(166, 232, 30, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#2ea360';
        ctx.beginPath();
        ctx.arc(154, 234, 6, 0, Math.PI * 2);
        ctx.arc(178, 234, 6, 0, Math.PI * 2);
        ctx.fill();
      },
      // Funny sketchy viewer silhouette/eye on right (just like Ep 5's goofy drawing of Moopy!)
      (ctx) => {
        ctx.strokeStyle = ink;
        ctx.lineWidth = 7;
        ctx.beginPath();
        ctx.arc(348, 206, 56, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(348, 262);
        ctx.lineTo(348, 356);
        ctx.moveTo(348, 290);
        ctx.lineTo(304, 326);
        ctx.moveTo(348, 290);
        ctx.lineTo(392, 326);
        ctx.moveTo(348, 356);
        ctx.lineTo(322, 404);
        ctx.moveTo(348, 356);
        ctx.lineTo(374, 404);
        ctx.stroke();
      },
      // Goofy watchful face on viewer
      (ctx) => {
        ctx.strokeStyle = ink;
        ctx.lineWidth = 6;
        ctx.beginPath();
        ctx.arc(330, 198, 9, 0, Math.PI * 2);
        ctx.arc(366, 198, 9, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(334, 228);
        ctx.quadraticCurveTo(348, 238, 364, 226);
        ctx.stroke();
      },
      // Small heart / line connecting + caption
      (ctx) => {
        ctx.strokeStyle = '#c94a52';
        ctx.lineWidth = 6;
        ctx.beginPath();
        ctx.moveTo(256, 250);
        ctx.bezierCurveTo(234, 234, 234, 214, 246, 214);
        ctx.bezierCurveTo(254, 214, 256, 224, 256, 224);
        ctx.bezierCurveTo(256, 224, 258, 214, 266, 214);
        ctx.bezierCurveTo(278, 214, 278, 234, 256, 250);
        ctx.stroke();

        ctx.fillStyle = ink;
        ctx.font = '32px "Patrick Hand", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('eu          você', 256, 456);
      },
    ];
  }

  renderEaselSketch(null, 0);

  function setEaselDrawingInstant(subject) {
    if (easelDrawTimer) {
      clearInterval(easelDrawTimer);
      easelDrawTimer = null;
    }
    easelSubject = subject && EASEL_TITLES[subject] ? subject : null;
    renderEaselSketch(easelSubject, 99);
  }

  function startEaselDrawing(subject = 'you_and_me', onStroke = null, onDone = null) {
    const valid = EASEL_TITLES[subject] ? subject : 'you_and_me';
    if (easelDrawTimer) {
      clearInterval(easelDrawTimer);
      easelDrawTimer = null;
    }
    const totalSteps = getEaselDrawingSteps(valid, '#24232c').length;
    let step = 0;
    renderEaselSketch(valid, 0);

    easelDrawTimer = setInterval(() => {
      step += 1;
      renderEaselSketch(valid, step);
      if (onStroke) onStroke(step, totalSteps);
      if (step >= totalSteps) {
        clearInterval(easelDrawTimer);
        easelDrawTimer = null;
        easelSubject = valid;
        if (onDone) onDone(valid, EASEL_TITLES[valid]);
      }
    }, 480);
  }

  function cancelEaselDrawing() {
    if (easelDrawTimer) {
      clearInterval(easelDrawTimer);
      easelDrawTimer = null;
      // Restore previously completed drawing (or clean blank paper) so half-aborted sketches never desync state!
      renderEaselSketch(easelSubject, 99);
    }
  }

  function getEaselState() {
    return {
      subject: easelSubject,
      title: easelSubject ? EASEL_TITLES[easelSubject] : null,
    };
  }

  // 4e. Hand-Drawn Floor Tic-Tac-Toe Grid ("until it stops" / "My Little Music Machine")
  const tttCenterX = 0.25;
  const tttCenterZ = 1.55;
  const tttSize = 2.04;
  const tttGroup = new THREE.Group();
  tttGroup.position.set(tttCenterX, 0.018, tttCenterZ);
  tttGroup.visible = false;
  scene.add(tttGroup);

  const tttCanvas = document.createElement('canvas');
  tttCanvas.width = 512;
  tttCanvas.height = 512;
  const tttCtx = tttCanvas.getContext('2d');
  const tttTex = new THREE.CanvasTexture(tttCanvas);
  tttTex.colorSpace = THREE.SRGBColorSpace;
  tttTex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  const tttBoardMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(tttSize, tttSize),
    new THREE.MeshBasicMaterial({ map: tttTex, transparent: true, depthWrite: false })
  );
  tttBoardMesh.rotation.x = -Math.PI / 2;
  tttBoardMesh.raycast = () => {};
  tttGroup.add(tttBoardMesh);

  // 9 invisible clickable hit pads (active ONLY when the Tic-Tac-Toe board is visible!)
  const tttCellMeshes = [];
  const cellStep = tttSize / 3;
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3; col++) {
      const idx = row * 3 + col;
      const cellMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(cellStep * 0.88, cellStep * 0.88),
        new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
      );
      cellMesh.rotation.x = -Math.PI / 2;
      cellMesh.position.set((col - 1) * cellStep, 0.008, (row - 1) * cellStep);
      cellMesh.userData.isTicTacToeCell = true;
      cellMesh.userData.cellIndex = idx;
      tttGroup.add(cellMesh);
      tttCellMeshes.push(cellMesh);
    }
  }

  function renderTicTacToeBoard(board = Array(9).fill(null), winLine = null, extraScribble = false) {
    const ctx = tttCtx;
    ctx.clearRect(0, 0, 512, 512);
    ctx.strokeStyle = '#25242d';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Hand-drawn crisp organic # grid lines
    ctx.lineWidth = 12;
    const g1 = 174;
    const g2 = 338;
    const drawSketchLine = (x1, y1, x2, y2, bend = 5) => {
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.quadraticCurveTo((x1 + x2) * 0.5 + bend, (y1 + y2) * 0.5 - bend * 0.6, x2, y2);
      ctx.stroke();
    };
    drawSketchLine(g1, 32, g1 - 3, 480, 4);
    drawSketchLine(g2, 34, g2 + 2, 478, -4);
    drawSketchLine(34, g1, 478, g1 - 2, -4);
    drawSketchLine(32, g2, 480, g2 + 3, 5);

    // Draw X (player) and O (Yumi) marks
    for (let i = 0; i < 9; i++) {
      const mark = board[i];
      if (!mark) continue;
      const col = i % 3;
      const row = Math.floor(i / 3);
      const cx = 92 + col * 164;
      const cy = 92 + row * 164;

      if (mark === 'X') {
        ctx.strokeStyle = '#25242d';
        ctx.lineWidth = 14;
        drawSketchLine(cx - 40, cy - 38, cx + 38, cy + 40, 3);
        drawSketchLine(cx + 40, cy - 36, cx - 38, cy + 40, -3);
      } else if (mark === 'O') {
        ctx.strokeStyle = '#3d3b70';
        ctx.lineWidth = 14;
        ctx.beginPath();
        ctx.ellipse(cx, cy, 42, 38, 0.14, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // Winning strike-through line
    if (Array.isArray(winLine) && winLine.length === 3) {
      const first = winLine[0];
      const last = winLine[2];
      const x1 = 92 + (first % 3) * 164;
      const y1 = 92 + Math.floor(first / 3) * 164;
      const x2 = 92 + (last % 3) * 164;
      const y2 = 92 + Math.floor(last / 3) * 164;
      ctx.strokeStyle = '#c94a52';
      ctx.lineWidth = 13;
      drawSketchLine(x1, y1, x2, y2, 3);
    }

    // Cheeky extra outside-the-grid O scribble (classic Moopy Ep 6 sore-loser beat!)
    if (extraScribble) {
      ctx.strokeStyle = '#3d3b70';
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.arc(472, 46, 22, 0, Math.PI * 2);
      ctx.stroke();
    }

    tttTex.needsUpdate = true;
  }

  function setTicTacToeVisible(visible) {
    tttGroup.visible = Boolean(visible);
  }

  function clearTicTacToe() {
    tttGroup.visible = false;
    tttCtx.clearRect(0, 0, 512, 512);
    tttTex.needsUpdate = true;
  }

  function isTicTacToeVisible() {
    return tttGroup.visible;
  }

  function getTicTacToeCellMeshes() {
    return tttGroup.visible ? tttCellMeshes : [];
  }

  function getTicTacToeCellWorldPos(index) {
    const col = index % 3;
    const row = Math.floor(index / 3);
    return {
      x: tttCenterX + (col - 1) * cellStep,
      y: 0.04,
      z: tttCenterZ + (row - 1) * cellStep,
    };
  }

  function getTicTacToeStandSpot(index) {
    const col = index % 3;
    const row = Math.floor(index / 3);
    const cellX = tttCenterX + (col - 1) * cellStep;
    const cellZ = tttCenterZ + (row - 1) * cellStep;
    // Always stand cleanly outside the perimeter of the 3x3 chalk grid so she never tramples X/O marks!
    if (row === 0) return { x: cellX, z: tttCenterZ - 1.38 };
    if (col === 2) return { x: tttCenterX + 1.38, z: cellZ };
    if (col === 0) return { x: tttCenterX - 1.32, z: cellZ };
    if (row === 2) return { x: cellX, z: tttCenterZ + 1.38 };
    return { x: tttCenterX, z: tttCenterZ - 1.34 };
  }

  // 5. Minimal Sketchy Grass Tufts — ALL 16 tufts (48 blades) merged into just 2 GPU draw calls (down from 96)!
  const tuftMat = createToonMaterial(0xecebe6);
  const tuftLocations = [
    [-2.4, 0.4], [-1.9, -3.5], [2.1, -2.8], [4.6, -0.6],
    [1.1, 3.8], [-4.2, 3.5], [3.8, 4.1], [-5.0, -0.5],
    [0.2, -5.8], [-2.3, -5.2], [5.7, 2.4], [-1.3, 5.5],
    [-6.1, -1.7], [5.8, -4.4], [-3.8, 5.4], [1.6, -6.5],
  ];
  const grassBladesDef = [
    { x: 0, h: 0.27, r: 0.055, rz: 0.07 },
    { x: -0.065, h: 0.19, r: 0.045, rz: 0.34 },
    { x: 0.065, h: 0.21, r: 0.045, rz: -0.28 },
  ];
  const grassFillGeos = [];
  const grassOutlineGeos = [];
  const gBladeMat = new THREE.Matrix4();
  const gTuftMat = new THREE.Matrix4();
  const gFinalMat = new THREE.Matrix4();
  const gQuat = new THREE.Quaternion();
  const gEuler = new THREE.Euler();
  const gPos = new THREE.Vector3();
  const gUnitScale = new THREE.Vector3(1, 1, 1);

  for (const b of grassBladesDef) {
    const baseCone = new THREE.ConeGeometry(b.r, b.h, 4);
    const baseOutline = createSmoothOutlineGeometry(baseCone, 0.018);
    gPos.set(b.x, b.h * 0.45, 0);
    gEuler.set(0, 0, b.rz);
    gQuat.setFromEuler(gEuler);
    gBladeMat.compose(gPos, gQuat, gUnitScale);

    for (const [tx, tz] of tuftLocations) {
      gPos.set(tx, 0, tz);
      gEuler.set(0, (tx * 3.1 + tz * 1.7) % (Math.PI * 2), 0);
      gQuat.setFromEuler(gEuler);
      gTuftMat.compose(gPos, gQuat, gUnitScale);
      gFinalMat.multiplyMatrices(gTuftMat, gBladeMat);

      const fg = baseCone.clone();
      fg.applyMatrix4(gFinalMat);
      grassFillGeos.push(fg);

      const og = baseOutline.clone();
      og.applyMatrix4(gFinalMat);
      grassOutlineGeos.push(og);
    }
    baseCone.dispose();
    baseOutline.dispose();
  }
  const mergedGrassMesh = new THREE.Mesh(mergeGeometries(grassFillGeos, false), tuftMat);
  mergedGrassMesh.raycast = () => {};
  const mergedGrassOutline = new THREE.Mesh(mergeGeometries(grassOutlineGeos, false), inkOutlineMaterial);
  mergedGrassOutline.raycast = () => {};
  mergedGrassMesh.add(mergedGrassOutline);
  scene.add(mergedGrassMesh);
  for (const g of grassFillGeos) g.dispose();
  for (const g of grassOutlineGeos) g.dispose();

  // Subtle click ripple ring on the ground
  const rippleGeo = new THREE.RingGeometry(0.16, 0.23, 32);
  const rippleMat = new THREE.MeshBasicMaterial({
    color: INK_COLOR,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0,
  });
  const rippleMesh = new THREE.Mesh(rippleGeo, rippleMat);
  rippleMesh.rotation.x = -Math.PI / 2;
  rippleMesh.position.y = 0.02;
  scene.add(rippleMesh);

  let rippleTimer = 0;
  function showGroundRipple(x, z) {
    rippleMesh.position.set(x, 0.025, z);
    rippleTimer = 0.55;
  }

  // --- Live 3D Placement Ghost & Surface Highlight (shown while dragging balls/blocks!) ---
  const ghostGroup = new THREE.Group();
  ghostGroup.visible = false;
  scene.add(ghostGroup);

  const ghostCircleGroup = new THREE.Group();
  ghostGroup.add(ghostCircleGroup);

  const ghostOuterMat = new THREE.MeshBasicMaterial({
    color: INK_COLOR,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const ghostOuter = new THREE.Mesh(new THREE.RingGeometry(0.86, 1.0, 32), ghostOuterMat);
  ghostOuter.rotation.x = -Math.PI / 2;
  ghostOuter.position.y = 0.012;
  ghostOuter.raycast = () => {};
  ghostCircleGroup.add(ghostOuter);

  const ghostFillMat = new THREE.MeshBasicMaterial({
    color: 0x2a9c5c,
    transparent: true,
    opacity: 0.24,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const ghostFill = new THREE.Mesh(new THREE.CircleGeometry(0.86, 32), ghostFillMat);
  ghostFill.rotation.x = -Math.PI / 2;
  ghostFill.position.y = 0.010;
  ghostFill.raycast = () => {};
  ghostCircleGroup.add(ghostFill);

  const ghostSquareGroup = new THREE.Group();
  ghostSquareGroup.visible = false;
  ghostGroup.add(ghostSquareGroup);

  const ghostSquareFill = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 2.0), ghostFillMat);
  ghostSquareFill.rotation.x = -Math.PI / 2;
  ghostSquareFill.position.y = 0.010;
  ghostSquareFill.raycast = () => {};
  ghostSquareGroup.add(ghostSquareFill);

  const ghostSquareOutline = new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-1, 0.013, -1),
      new THREE.Vector3(1, 0.013, -1),
      new THREE.Vector3(1, 0.013, 1),
      new THREE.Vector3(-1, 0.013, 1),
    ]),
    new THREE.LineBasicMaterial({ color: INK_COLOR, transparent: true, opacity: 0.85 })
  );
  ghostSquareOutline.raycast = () => {};
  ghostSquareGroup.add(ghostSquareOutline);

  // Subtle vertical drop guide from dragged object down to the landing spot
  const ghostStemGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0.015, 0),
    new THREE.Vector3(0, 1.0, 0),
  ]);
  const ghostStemMat = new THREE.LineBasicMaterial({
    color: INK_COLOR,
    transparent: true,
    opacity: 0.35,
  });
  const ghostStem = new THREE.Line(ghostStemGeo, ghostStemMat);
  ghostStem.raycast = () => {};
  ghostGroup.add(ghostStem);

  function setPlacementGhost(visible, x = 0, z = 0, options = {}) {
    ghostGroup.visible = Boolean(visible);
    if (!visible) return;
    const {
      y = 0,
      radius = 0.24,
      shape = 'circle',
      elevated = false,
      objectY = y,
      rotY = 0,
    } = options;

    ghostGroup.position.set(x, y, z);
    const isSquare = shape === 'square';
    ghostCircleGroup.visible = !isSquare;
    ghostSquareGroup.visible = isSquare;

    if (isSquare) {
      ghostSquareGroup.scale.set(radius, 1, radius);
      ghostSquareGroup.rotation.y = rotY;
    } else {
      ghostCircleGroup.scale.set(radius, 1, radius);
    }

    if (elevated) {
      ghostFillMat.color.setHex(0x2a9c5c);
      ghostFillMat.opacity = 0.28;
      ghostOuterMat.color.setHex(0x1f7a47);
      ghostOuterMat.opacity = 0.92;
      ghostSquareOutline.material.color.setHex(0x1f7a47);
      ghostSquareOutline.material.opacity = 0.92;
      ghostStemMat.color.setHex(0x2a9c5c);
      ghostStemMat.opacity = 0.55;
    } else {
      ghostFillMat.color.setHex(INK_COLOR);
      ghostFillMat.opacity = 0.08;
      ghostOuterMat.color.setHex(INK_COLOR);
      ghostOuterMat.opacity = 0.48;
      ghostSquareOutline.material.color.setHex(INK_COLOR);
      ghostSquareOutline.material.opacity = 0.48;
      ghostStemMat.color.setHex(INK_COLOR);
      ghostStemMat.opacity = 0.24;
    }

    const dropHeight = Math.max(0, objectY - y);
    ghostStem.visible = dropHeight > 0.06;
    if (ghostStem.visible) {
      ghostStem.scale.set(1, dropHeight, 1);
    }
  }

  // --- Interactive Smaller Physics Balls (click or drag to kick, bounces off rim & props!) ---
  const physicsBalls = []; // { id, propEntry, group, ballPivot, ballMesh, shadow, r, x, y, z, vx, vy, vz, squash, spawnAge, lastCharHitAt }

  function buildInteractiveBallVisual(colorHex) {
    const r = 0.20; // Cute compact toy-ball size next to her slender doll body!
    const rootGroup = new THREE.Group();

    const ballPivot = new THREE.Group();
    ballPivot.position.y = r;
    rootGroup.add(ballPivot);

    const tint = new THREE.Color(colorHex || '#e2e1dc');
    const ballMesh = new THREE.Mesh(
      new THREE.SphereGeometry(r, 24, 18),
      createToonMaterial(tint)
    );
    addUniformOutline(ballMesh, 0.019);
    ballPivot.add(ballMesh);

    // Subtle crisp minimalist hand-drawn seam stripe so you can clearly see the ball rolling & spinning!
    const stripe = new THREE.Mesh(
      new THREE.TorusGeometry(r + 0.003, 0.012, 8, 28),
      new THREE.MeshBasicMaterial({ color: INK_COLOR })
    );
    stripe.raycast = () => {};
    ballPivot.add(stripe);

    // Second tiny accent dot on the pole for extra visual spin readability
    const poleDot = new THREE.Mesh(
      new THREE.SphereGeometry(0.036, 10, 8),
      new THREE.MeshBasicMaterial({ color: INK_COLOR })
    );
    poleDot.position.set(0, 0, r - 0.012);
    poleDot.raycast = () => {};
    ballPivot.add(poleDot);

    // Dynamic ground shadow beneath the ball
    const shadow = createBlobShadow(r * 1.15);
    rootGroup.add(shadow);

    return { group: rootGroup, ballPivot, ballMesh, shadow, r };
  }

  const sharedMaterials = new Set([
    inkOutlineMaterial,
    thickEdgeMaterial,
    thinEdgeMaterial,
    sharedBlobShadowMat,
    blockMat,
    rockMat,
    benchMat,
    tuftMat,
    postMat,
    ...toonMaterialCache.values(),
  ]);
  const removedDefaultArchive = new Map();

  function hasProp(id) {
    return props.some((p) => p.id === id);
  }

  function getPropCategory(p) {
    if (!p) return 'prop';
    if (p.isBall) return 'ball';
    if (p.isBlock) return 'block';
    return 'prop';
  }

  function getRemovableObjects() {
    const countsByLabel = new Map();
    return props.map((p) => {
      const cat = getPropCategory(p);
      const baseLabel = p.label || p.id;
      const n = (countsByLabel.get(baseLabel) || 0) + 1;
      countsByLabel.set(baseLabel, n);
      return {
        id: p.id,
        label: baseLabel,
        category: cat,
        color: p.customSpec?.color || null,
        restingOn: p.isBall ? getBallState(p.id)?.restingOn || null : p.isBlock ? getBlockState(p.id)?.restingOn || null : null,
      };
    });
  }

  function getRemovedDefaultsCount() {
    return removedDefaultArchive.size;
  }

  function getSupportSurfaces(options = {}) {
    const { includeRocks = true, includeBench = true, includeBlocks = true, includeMailbox = true } = options;
    const surfaces = [];

    if (includeBlocks) {
      for (const blk of physicsBlocks) {
        if (blk.held || blk.cameraThrow) continue;
        surfaces.push({
          id: blk.id,
          label: 'bloco',
          kind: 'block',
          shape: 'box',
          x: blk.x,
          z: blk.z,
          topY: blk.y + blk.halfS,
          halfW: blk.halfS,
          halfD: blk.halfS,
          rotY: blk.ry,
          placeX: blk.x,
          placeZ: blk.z,
          propEntry: blk.propEntry,
        });
      }
    }

    if (includeBench && hasProp('bench')) {
      const seatCenter = surfaceLocalToWorld(0, 0.04, {
        x: benchX,
        z: benchZ,
        rotY: benchRotY,
      });
      surfaces.push({
        id: 'bench',
        label: 'banco de madeira',
        kind: 'bench',
        shape: 'box',
        x: seatCenter.x,
        z: seatCenter.z,
        topY: 0.48,
        halfW: 0.78,
        halfD: 0.25,
        rotY: benchRotY,
        placeX: seatCenter.x,
        placeZ: seatCenter.z,
        propEntry: benchProp,
      });
    }

    if (includeMailbox && hasProp('mailbox')) {
      const mbProp = props.find((p) => p.id === 'mailbox');
      if (mbProp) {
        const roofCenter = surfaceLocalToWorld(0.05, 0, {
          x: mbProp.x,
          z: mbProp.z,
          rotY: mailboxRotY,
        });
        surfaces.push({
          id: 'mailbox',
          label: 'caixa de correio',
          kind: 'mailbox',
          shape: 'box',
          x: roofCenter.x,
          z: roofCenter.z,
          topY: 1.49,
          halfW: 0.25,
          halfD: 0.17,
          rotY: mailboxRotY,
          placeX: roofCenter.x,
          placeZ: roofCenter.z,
          propEntry: mbProp,
        });
      }
    }

    if (includeRocks) {
      for (const p of props) {
        if (!p.isRock || !p.rockTopY) continue;
        surfaces.push({
          id: p.id,
          label: p.label,
          kind: 'rock',
          shape: 'circle',
          x: p.x,
          z: p.z,
          topY: p.rockTopY,
          radius: p.rockFlatRadius || 0.24,
          rotY: 0,
          placeX: p.x,
          placeZ: p.z,
          propEntry: p,
        });
      }
    }

    return surfaces;
  }

  function findSupportSurfaceAt(x, y, z, radius = 0.2, excludeId = null, ignoreVertical = false) {
    const surfaces = getSupportSurfaces({
      includeRocks: true,
      includeBench: true,
      includeBlocks: true,
      includeMailbox: true,
    });
    return findBestSupportSurface({
      x,
      y,
      z,
      radius,
      surfaces,
      excludeId,
      edgeGrace: 0.015,
      verticalTolerance: 0.1,
      ignoreVertical,
    });
  }

  /**
   * Returns currently open, reachable elevated surfaces suitable for placing a ball or block
   * (top of an unobstructed block/tower, wooden bench seat, mailbox roof, or a broad rock).
   */
  function getPlaceableSurfaces({ forType = 'ball', excludeId = null, maxTopY = 1.56 } = {}) {
    const allSurfaces = getSupportSurfaces({
      includeRocks: forType === 'ball',
      includeBench: true,
      includeBlocks: true,
      includeMailbox: forType === 'ball',
    });
    const results = [];

    for (const s of allSurfaces) {
      if (s.id === excludeId) continue;
      if (s.topY > maxTopY) continue;

      if (s.kind === 'block') {
        const blk = getBlockState(s.id);
        if (!blk || blk.held) continue;
        // Must be the topmost block of its stack and free of any ball resting on it
        const hasBlockAbove = physicsBlocks.some(
          (other) =>
            other.id !== blk.id &&
            other.id !== excludeId &&
            !other.held &&
            Math.hypot(other.x - blk.x, other.z - blk.z) < (other.halfS + blk.halfS) * 0.9 &&
            other.y > blk.y + blk.halfS * 0.55
        );
        if (hasBlockAbove) continue;
        const hasBallAbove = physicsBalls.some(
          (ball) =>
            ball.id !== excludeId &&
            !ball.held &&
            Math.hypot(ball.x - blk.x, ball.z - blk.z) < blk.halfS + ball.r * 0.65 &&
            ball.y >= s.topY - 0.05
        );
        if (hasBallAbove) continue;
        results.push(s);
      } else if (s.kind === 'bench') {
        // Choose an unoccupied seat slot on the 3-slat bench (center, left, or right)
        const benchRef = { x: benchX, z: benchZ, rotY: benchRotY };
        const candidateLocalXs = [0.0, -0.46, 0.46];
        let chosenSlot = null;
        for (const lx of candidateLocalXs) {
          const pt = surfaceLocalToWorld(lx, 0.06, benchRef);
          const occupiedByBall = physicsBalls.some(
            (b) => b.id !== excludeId && !b.held && Math.hypot(b.x - pt.x, b.z - pt.z) < 0.42 && b.y >= 0.38
          );
          const occupiedByBlock = physicsBlocks.some(
            (b) => b.id !== excludeId && !b.held && Math.hypot(b.x - pt.x, b.z - pt.z) < 0.48 && b.y >= 0.38
          );
          if (!occupiedByBall && !occupiedByBlock) {
            chosenSlot = pt;
            break;
          }
        }
        if (chosenSlot) {
          results.push({
            ...s,
            placeX: chosenSlot.x,
            placeZ: chosenSlot.z,
          });
        }
      } else if (s.kind === 'mailbox') {
        const occupied = physicsBalls.some(
          (b) => b.id !== excludeId && !b.held && Math.hypot(b.x - s.x, b.z - s.z) < 0.38 && b.y >= s.topY - 0.05
        );
        if (!occupied) results.push(s);
      } else if (s.kind === 'rock') {
        const occupied = physicsBalls.some(
          (b) => b.id !== excludeId && !b.held && Math.hypot(b.x - s.x, b.z - s.z) < s.radius + b.r * 0.8 && b.y >= s.topY - 0.05
        );
        if (!occupied) results.push(s);
      }
    }

    return results;
  }

  function spawnCustomObject(spec, animateDrop = true) {
    if (props.some((p) => p.id === spec.id)) return null;

    const { group, ballPivot, ballMesh, shadow, r } = buildInteractiveBallVisual(spec.color);
    const observations = spec.description
      ? [
          `é "${spec.name}"! você me disse que é ${spec.description}. vamos brincar!`,
          `eu adoro quando "${spec.name}" quica pela plataforma!`,
        ]
      : [
          `é "${spec.name}" que você criou pra mim! clica nela pra jogar comigo!`,
          `ela rola tão lisinha... chuta "${spec.name}" pra mim!`,
        ];

    registerProp(spec.id, spec.name, group, spec.x, spec.z, r + 0.16, observations);
    const propEntry = props[props.length - 1];
    propEntry.isCustom = true;
    propEntry.isBall = true;
    propEntry.isHeld = false;
    propEntry.touchHeight = r;
    propEntry.customSpec = spec;

    // Tag all meshes inside as interactive ball so raycaster knows you clicked/dragged a ball!
    group.traverse((obj) => {
      if (obj.isMesh) {
        obj.userData.isBall = true;
        obj.userData.ballId = spec.id;
      }
    });

    const initialY =
      typeof spec.y === 'number' && Number.isFinite(spec.y) && !animateDrop
        ? Math.max(r, spec.y)
        : animateDrop
          ? r + 0.95
          : r;

    const ballState = {
      id: spec.id,
      name: spec.name,
      propEntry,
      group,
      ballPivot,
      ballMesh,
      shadow,
      r,
      x: spec.x,
      y: initialY,
      z: spec.z,
      vx: 0,
      vy: animateDrop ? 0.8 : 0,
      vz: 0,
      squash: 0,
      held: false, // false | 'character' | 'player'
      restingOn: null,
      grabTargetX: spec.x,
      grabTargetY: initialY,
      grabTargetZ: spec.z,
      lastCharHitAt: -10,
    };

    ballPivot.position.y = ballState.y;
    physicsBalls.push(ballState);
    return propEntry;
  }

  function removeCustomObject(id) {
    const idx = props.findIndex((p) => p.id === id && p.isCustom);
    if (idx === -1) return false;
    const [removed] = props.splice(idx, 1);
    scene.remove(removed.group);
    disposeObject3D(removed.group, sharedMaterials);

    const bIdx = physicsBalls.findIndex((b) => b.id === id);
    if (bIdx !== -1) physicsBalls.splice(bIdx, 1);
    return true;
  }

  /**
   * Cleanly removes ANY object in the scene (custom ball, physics block, or default prop)
   * with full scene detachment, collider/physics cleanup, and GPU disposal for dynamic objects.
   */
  function removeSceneObject(id) {
    const propIdx = props.findIndex((p) => p.id === id);
    if (propIdx === -1) return null;
    const prop = props[propIdx];
    const category = getPropCategory(prop);

    if (category === 'ball') {
      removeCustomObject(id);
      return { id, label: prop.label, category };
    }

    // Remove from active props array & detach 3D mesh group from scene immediately
    props.splice(propIdx, 1);
    scene.remove(prop.group);

    if (category === 'block') {
      const blkIdx = physicsBlocks.findIndex((b) => b.id === id);
      if (blkIdx !== -1) {
        const [blk] = physicsBlocks.splice(blkIdx, 1);
        blk.held = false;
        blk.cameraThrow = null;
        blk.vx = 0;
        blk.vy = 0;
        blk.vz = 0;
        blk.vry = 0;
        blk.restingOn = null;
        blk.propEntry.isHeld = false;
        removedDefaultArchive.set(id, { kind: 'block', blockState: blk, propEntry: prop });
      }
      // Wake any balls or blocks that were resting on this block so gravity drops them naturally
      for (const ball of physicsBalls) {
        if (ball.restingOn === id) {
          ball.restingOn = null;
          ball.vy = Math.min(ball.vy, -0.05);
        }
      }
      return { id, label: prop.label, category };
    }

    // Static / interactive scene prop cleanup
    if (id === 'music_box') {
      stopMusicBox();
    } else if (id === 'easel') {
      cancelEaselDrawing();
    } else if (id === 'mailbox') {
      setMailboxHasLetter(false);
      setMailboxDoorOpen(false);
      propAnim.mailboxDoor = 0;
    } else if (id === 'orb') {
      propAnim.orb = 0;
      orbSpinVel = 0;
    } else if (prop.isRock) {
      rockAnims.delete(id);
    }

    const rockMesh = prop.isRock ? rockMeshById.get(id) || null : null;
    if (prop.isRock) rockMeshById.delete(id);

    removedDefaultArchive.set(id, { kind: 'prop', propEntry: prop, rockMesh });

    // Wake any ball/block resting on this removed prop (e.g. bench or rock)
    for (const ball of physicsBalls) {
      if (ball.restingOn === id) {
        ball.restingOn = null;
        ball.vy = Math.min(ball.vy, -0.05);
      }
    }
    for (const blk of physicsBlocks) {
      if (blk.restingOn === id) {
        blk.restingOn = null;
        blk.vy = Math.min(blk.vy, -0.05);
      }
    }

    return { id, label: prop.label, category };
  }

  /**
   * Bulk-removes objects by scope: 'balls' | 'blocks' | 'props' | 'all'.
   */
  function removeAllObjects(scope = 'all') {
    const targetIds = props
      .filter((p) => {
        const cat = getPropCategory(p);
        if (scope === 'balls') return cat === 'ball';
        if (scope === 'blocks') return cat === 'block';
        if (scope === 'props') return cat === 'prop';
        return true;
      })
      .map((p) => p.id);

    const removed = [];
    for (const id of targetIds) {
      const res = removeSceneObject(id);
      if (res) removed.push(res);
    }
    return removed;
  }

  /**
   * Restores all previously removed default blocks and scene props cleanly back onto the platform.
   */
  function restoreDefaultObjects() {
    if (removedDefaultArchive.size === 0) return [];
    const restored = [];
    for (const [id, rec] of removedDefaultArchive.entries()) {
      if (hasProp(id)) continue;
      if (rec.kind === 'block') {
        const blk = rec.blockState;
        const init = blk.initialSpec;
        blk.x = init.x;
        blk.y = init.y;
        blk.z = init.z;
        blk.ry = init.ry;
        blk.vx = 0;
        blk.vy = 0;
        blk.vz = 0;
        blk.vry = 0;
        blk.tiltX = 0;
        blk.tiltZ = 0;
        blk.squash = 0;
        blk.held = false;
        blk.cameraThrow = null;
        blk.restingOn = null;
        blk.propEntry.x = init.x;
        blk.propEntry.z = init.z;
        blk.propEntry.touchHeight = init.y;
        blk.propEntry.isHeld = false;
        blk.group.position.set(init.x, 0, init.z);
        blk.blockPivot.position.y = init.y;
        blk.blockPivot.rotation.set(0, init.ry, 0);
        scene.add(blk.group);
        props.push(blk.propEntry);
        physicsBlocks.push(blk);
        restored.push({ id, label: blk.propEntry.label, category: 'block' });
      } else if (rec.kind === 'prop') {
        const prop = rec.propEntry;
        scene.add(prop.group);
        props.push(prop);
        if (prop.isRock && rec.rockMesh) {
          rockMeshById.set(id, rec.rockMesh);
        }
        restored.push({ id, label: prop.label, category: 'prop' });
      }
    }
    removedDefaultArchive.clear();
    return restored;
  }

  function kickBall(id, vx, vy, vz) {
    const b = physicsBalls.find((item) => item.id === id);
    if (!b) return null;
    b.held = false;
    b.restingOn = null;
    b.propEntry.isHeld = false;
    b.vx = vx;
    b.vy = Math.max(b.vy, vy);
    b.vz = vz;
    b.squash = 0.28;
    return b;
  }

  function setBallHeld(id, worldPos, holder = 'character') {
    const b = physicsBalls.find((item) => item.id === id);
    if (!b) return null;
    b.held = holder; // 'character' | 'player'
    b.restingOn = null;
    b.propEntry.isHeld = true;
    b.vx = 0;
    b.vy = 0;
    b.vz = 0;
    if (worldPos) {
      if (holder === 'character') {
        b.x = worldPos.x;
        b.y = Math.max(b.r, worldPos.y);
        b.z = worldPos.z;
      } else {
        b.grabTargetX = worldPos.x;
        b.grabTargetY = Math.max(b.r + 0.08, worldPos.y);
        b.grabTargetZ = worldPos.z;
      }
    }
    return b;
  }

  function releaseBall(id, vx = 0, vy = 0.8, vz = 0, options = {}) {
    const b = physicsBalls.find((item) => item.id === id);
    if (!b) return null;
    const { gentleSnap = true } = options;
    b.held = false;
    b.propEntry.isHeld = false;

    const hSpeed = Math.hypot(vx, vz);
    if (gentleSnap && hSpeed < 1.15) {
      const below = findSupportSurfaceAt(b.x, b.y, b.z, b.r, b.id, false);
      if (below) {
        if (below.kind === 'block' || below.kind === 'rock' || below.kind === 'mailbox') {
          b.x += (below.placeX - b.x) * 0.62;
          b.z += (below.placeZ - b.z) * 0.62;
        }
        b.y = Math.max(b.y, below.topY + b.r + 0.015);
        b.restingOn = below.id;
      }
    }

    b.vx = vx;
    b.vy = vy;
    b.vz = vz;
    b.squash = hSpeed < 0.6 ? 0.06 : 0.14;
    return b;
  }

  function getBallState(id) {
    return physicsBalls.find((b) => b.id === id) || null;
  }

  function getBalls() {
    return physicsBalls;
  }

  // --- Dynamic 3D Block Helpers (Pick up, Carry, Stack & Throw!) ---
  function getBlocks() {
    return physicsBlocks;
  }

  function getBlockState(id) {
    return physicsBlocks.find((b) => b.id === id) || null;
  }

  /**
   * If another unheld block rests directly on top of `id`, walks up to return the topmost cube!
   */
  function getTopBlockOfStack(id) {
    let current = getBlockState(id);
    if (!current) return null;
    for (let step = 0; step < 3; step++) {
      const above = physicsBlocks.find(
        (other) =>
          other.id !== current.id &&
          !other.held &&
          Math.hypot(other.x - current.x, other.z - current.z) < (other.halfS + current.halfS) * 0.88 &&
          other.y > current.y + current.halfS * 0.6
      );
      if (!above) break;
      current = above;
    }
    return current;
  }

  /**
   * Returns the highest unheld block under (x, z) within stack radius, or null if clear floor.
   */
  function getStackTopAt(x, z, excludeId = null, maxHoriz = 0.42) {
    let best = null;
    let bestTopY = 0;
    for (const blk of physicsBlocks) {
      if (blk.id === excludeId || blk.held) continue;
      if (Math.hypot(blk.x - x, blk.z - z) <= maxHoriz) {
        const topY = blk.y + blk.halfS;
        if (topY > bestTopY) {
          bestTopY = topY;
          best = blk;
        }
      }
    }
    return best ? { block: best, topY: bestTopY } : null;
  }

  function setBlockHeld(id, holder, worldPos, targetRy = null) {
    const blk = getBlockState(id);
    if (!blk) return null;
    blk.cameraThrow = null;
    blk.held = holder; // 'character' | 'player'
    blk.propEntry.isHeld = true;
    blk.vx = 0;
    blk.vy = 0;
    blk.vz = 0;
    blk.vry = 0;
    if (worldPos) {
      if (holder === 'character') {
        blk.x = worldPos.x;
        blk.y = Math.max(blk.halfS, worldPos.y);
        blk.z = worldPos.z;
      } else {
        blk.grabTargetX = worldPos.x;
        blk.grabTargetY = Math.max(blk.halfS + 0.15, worldPos.y);
        blk.grabTargetZ = worldPos.z;
      }
    }
    if (typeof targetRy === 'number') {
      blk.ry = targetRy;
    }
    return blk;
  }

  function releaseBlock(id, vx = 0, vy = 0.25, vz = 0, vry = 0) {
    const blk = getBlockState(id);
    if (!blk) return null;
    blk.held = false;
    blk.propEntry.isHeld = false;

    // Gentle snap-assist when placing slowly directly over another block or the wooden bench seat!
    const hSpeed = Math.hypot(vx, vz);
    if (hSpeed < 1.25) {
      const below = getStackTopAt(blk.x, blk.z, blk.id, 0.38);
      if (below && blk.y >= below.topY - 0.12) {
        blk.x += (below.block.x - blk.x) * 0.58;
        blk.z += (below.block.z - blk.z) * 0.58;
        blk.y = Math.max(blk.y, below.topY + blk.halfS + 0.04);
      } else {
        const benchSurf = findBestSupportSurface({
          x: blk.x,
          y: blk.y,
          z: blk.z,
          radius: blk.halfS,
          surfaces: getSupportSurfaces({ includeBlocks: false, includeRocks: false, includeBench: true }),
          excludeId: blk.id,
          edgeGrace: 0.04,
          verticalTolerance: 0.12,
        });
        if (benchSurf) {
          blk.y = Math.max(blk.y, benchSurf.topY + blk.halfS + 0.03);
          blk.restingOn = benchSurf.id;
        }
      }
    }

    blk.vx = vx;
    blk.vy = vy;
    blk.vz = vz;
    blk.vry = vry;
    blk.squash = 0.08;
    return blk;
  }

  function nudgeBlock(id, vx = 0, vy = 1.6, vz = 0, vry = 2.4) {
    const blk = getBlockState(id);
    if (!blk || blk.held) return null;
    blk.vx += vx;
    blk.vy = Math.max(blk.vy, vy);
    blk.vz += vz;
    blk.vry += vry;
    blk.squash = 0.14;
    blk.tiltZ = (Math.random() - 0.5) * 0.26;
    blk.tiltX = (Math.random() - 0.5) * 0.18;
    return blk;
  }

  /**
   * Iconic Moopy "Don't look at me" block hurl right at the camera lens!
   * Flies up close to the screen, triggers `onScreenBonk()`, then safely rebounds onto the platform.
   */
  function throwBlockTowardCamera(id, camPos, onScreenBonk = null) {
    const blk = getBlockState(id);
    if (!blk) return null;
    blk.held = false;
    blk.propEntry.isHeld = false;
    const startX = blk.x;
    const startY = blk.y;
    const startZ = blk.z;
    const dx = camPos.x - startX;
    const dy = camPos.y - startY;
    const dz = camPos.z - startZ;
    const dist = Math.hypot(dx, dy, dz) || 1;
    const travel = Math.max(2.0, dist - 2.35);
    const apexX = startX + (dx / dist) * travel;
    const apexY = Math.max(1.8, startY + (dy / dist) * travel);
    const apexZ = startZ + (dz / dist) * travel;

    blk.cameraThrow = {
      elapsed: 0,
      duration: 0.36,
      startX,
      startY,
      startZ,
      apexX,
      apexY,
      apexZ,
      onScreenBonk,
    };
    return blk;
  }

  // --- Physical Prop Interaction States (tactile, stateful & synced to hand/ball contact!) ---
  const propAnim = {
    orb: 0,
    mailboxDoor: 0,
  };
  const rockAnims = new Map();
  let orbSpinVel = 0;
  let mailboxDoorAngle = 0;

  function interactWithProp(propId, mode = 'poke') {
    if (propId === 'orb') {
      propAnim.orb = 1.0;
      orbSpinVel = 5.2;
      return;
    }
    const blk = getBlockState(propId);
    if (blk) {
      const dirA = Math.random() * Math.PI * 2;
      nudgeBlock(
        blk.id,
        Math.cos(dirA) * 0.75,
        1.65,
        Math.sin(dirA) * 0.75,
        (Math.random() < 0.5 ? 1 : -1) * 2.6
      );
      return;
    }
    if (propId === 'mailbox') {
      propAnim.mailboxDoor = 1.55;
      return;
    }
    if (rockMeshById.has(propId)) {
      rockAnims.set(propId, 1.0);
    }
  }

  // Reusable math objects for rolling rotation
  const rollAxis = new THREE.Vector3();
  const rollQuat = new THREE.Quaternion();

  function updateWorld(dt, t, hooks = {}) {
    const {
      characterPos = null,
      onBallBounce = null,
      onBlockLand = null,
      onBallBumpCharacter = null,
      onBallHitProp = null,
    } = hooks;

    // 1. Orb idle hover + buoyant float, gentle spin & expanding ink halo ring when touched!
    if (propAnim.orb > 0) {
      propAnim.orb = Math.max(0, propAnim.orb - dt * 0.95);
      const progress = 1 - propAnim.orb;
      const bounce = Math.sin(progress * Math.PI) * Math.exp(-progress * 0.6);
      orbMesh.position.y = 1.20 + Math.sin(t * 2.0) * 0.055 + bounce * 0.42;
      orbMesh.scale.setScalar(1 + bounce * 0.14);

      orbPulseRing.position.y = orbMesh.position.y;
      orbPulseRing.scale.setScalar(1 + progress * 1.45);
      orbRingMat.opacity = Math.max(0, (1 - progress) * 0.72);
    } else {
      orbMesh.position.y = 1.20 + Math.sin(t * 2.0) * 0.055;
      orbMesh.scale.setScalar(1);
      orbRingMat.opacity = 0;
    }
    if (orbSpinVel > 0.02) {
      orbMesh.rotation.y += orbSpinVel * dt;
      orbSpinVel *= Math.exp(-2.8 * dt);
    }

    // 2. Dynamic 3D Physics Blocks (gravity, stacking, bench placement, throwing, player/character carrying!)
    const blockGravity = 15.5;
    const blockMaxRimR = platformRadius - 0.55;
    const sortedBlocks = [...physicsBlocks].sort((a, b) => a.y - b.y);
    const benchOnlySurfaces = getSupportSurfaces({ includeBlocks: false, includeRocks: false, includeBench: true });
    const benchSurfaceRef = benchOnlySurfaces[0] || null;
    const benchWorldFrame = { x: benchX, z: benchZ, rotY: benchRotY };

    for (const blk of sortedBlocks) {
      if (blk.cameraThrow) {
        const ct = blk.cameraThrow;
        ct.elapsed += dt;
        const u = Math.min(1, ct.elapsed / ct.duration);
        const eased = 1 - Math.pow(1 - u, 2);
        blk.x = ct.startX + (ct.apexX - ct.startX) * eased;
        blk.y = ct.startY + (ct.apexY - ct.startY) * eased + Math.sin(u * Math.PI) * 0.55;
        blk.z = ct.startZ + (ct.apexZ - ct.startZ) * eased;
        blk.ry += dt * 11;
        blk.tiltX = Math.sin(u * Math.PI * 2) * 0.45;
        blk.tiltZ = Math.cos(u * Math.PI * 2) * 0.35;

        if (u >= 1) {
          const cb = ct.onScreenBonk;
          blk.cameraThrow = null;
          // Rebound cleanly back inside the circular platform after bonking the screen!
          const toCenterX = -blk.x;
          const toCenterZ = -blk.z;
          const cLen = Math.hypot(toCenterX, toCenterZ) || 1;
          const clampR = Math.min(Math.hypot(blk.x, blk.z), blockMaxRimR - 0.8);
          if (Math.hypot(blk.x, blk.z) > blockMaxRimR - 0.6) {
            blk.x = (blk.x / cLen) * clampR;
            blk.z = (blk.z / cLen) * clampR;
          }
          blk.vx = (toCenterX / cLen) * 3.4 + (Math.random() - 0.5) * 1.2;
          blk.vy = 1.6;
          blk.vz = (toCenterZ / cLen) * 3.4 + (Math.random() - 0.5) * 1.2;
          blk.vry = (Math.random() < 0.5 ? 1 : -1) * 5.0;
          blk.squash = 0.22;
          if (cb) cb();
        }
        continue;
      }
      if (blk.held === 'player') {
        const follow = 1 - Math.exp(-20 * dt);
        const prevX = blk.x;
        const prevZ = blk.z;
        blk.x += (blk.grabTargetX - blk.x) * follow;
        blk.y += (blk.grabTargetY - blk.y) * follow;
        blk.z += (blk.grabTargetZ - blk.z) * follow;
        const dx = blk.x - prevX;
        const dz = blk.z - prevZ;
        blk.tiltZ += (Math.max(-0.22, Math.min(0.22, -dx * 2.6)) - blk.tiltZ) * (1 - Math.exp(-12 * dt));
        blk.tiltX += (Math.max(-0.22, Math.min(0.22, dz * 2.6)) - blk.tiltX) * (1 - Math.exp(-12 * dt));
        blk.squash *= Math.exp(-14 * dt);
      } else if (blk.held === 'character') {
        blk.tiltX *= Math.exp(-14 * dt);
        blk.tiltZ *= Math.exp(-14 * dt);
        blk.squash *= Math.exp(-14 * dt);
      } else {
        // Free physical block
        blk.vy -= blockGravity * dt;
        blk.x += blk.vx * dt;
        blk.y += blk.vy * dt;
        blk.z += blk.vz * dt;
        blk.ry += blk.vry * dt;

        // Compute resting support surface (floor, top face of another unheld block, OR wooden bench seat!)
        let supportY = blk.halfS;
        let supportId = null;

        if (benchSurfaceRef) {
          const benchHit = findBestSupportSurface({
            x: blk.x,
            y: blk.y,
            z: blk.z,
            radius: blk.halfS,
            surfaces: benchOnlySurfaces,
            excludeId: blk.id,
            edgeGrace: 0.02,
            verticalTolerance: 0.09,
          });
          if (benchHit && benchHit.supportY > supportY) {
            supportY = benchHit.supportY;
            supportId = benchHit.id;
          }
        }

        for (const other of sortedBlocks) {
          if (other.id === blk.id || other.held) continue;
          const hDist = Math.hypot(blk.x - other.x, blk.z - other.z);
          if (hDist < (blk.halfS + other.halfS) * 0.86 && blk.y >= other.y + other.halfS * 0.55) {
            const topShelf = other.y + other.halfS + blk.halfS;
            if (topShelf > supportY) {
              supportY = topShelf;
              supportId = other.id;
            }
          }
        }

        if (blk.y <= supportY) {
          blk.y = supportY;
          blk.restingOn = supportId;
          if (blk.vy < -1.1) {
            const impact = Math.min(1, Math.abs(blk.vy) / 6.5);
            blk.vy = -blk.vy * 0.20;
            blk.squash = Math.min(0.18, impact * 0.16);
            if (onBlockLand && impact > 0.14) onBlockLand(impact);
          } else {
            blk.vy = 0;
          }
          const fr = Math.exp(-7.2 * dt);
          blk.vx *= fr;
          blk.vz *= fr;
          blk.vry *= Math.exp(-6.8 * dt);
          blk.tiltX *= Math.exp(-12 * dt);
          blk.tiltZ *= Math.exp(-12 * dt);
        } else {
          blk.restingOn = null;
          const drag = Math.exp(-0.35 * dt);
          blk.vx *= drag;
          blk.vz *= drag;
          blk.tiltX *= Math.exp(-4 * dt);
          blk.tiltZ *= Math.exp(-4 * dt);
        }

        if (Math.hypot(blk.vx, blk.vz) < 0.03 && Math.abs(blk.vy) < 0.04) {
          blk.vx = 0;
          blk.vz = 0;
        }

        // Keep neatly inside the circular black platform rim!
        const distCenter = Math.hypot(blk.x, blk.z);
        if (distCenter > blockMaxRimR) {
          const nx = blk.x / distCenter;
          const nz = blk.z / distCenter;
          blk.x = nx * blockMaxRimR;
          blk.z = nz * blockMaxRimR;
          const vn = blk.vx * nx + blk.vz * nz;
          if (vn > 0) {
            blk.vx -= 1.35 * vn * nx;
            blk.vz -= 1.35 * vn * nz;
          }
        }

        // Keep blocks outside static props (mailbox, orb pedestal, rocks, bench legs/backrest)
        for (const p of props) {
          if (p.isBall || p.isBlock) continue;
          if (p.id === 'bench') {
            // Accurate rotated-box collision so blocks can sit cleanly ON TOP of the bench seat without clipping backrest!
            const { lx, lz } = worldToSurfaceLocal(blk.x, blk.z, benchWorldFrame);
            if (isClearedAboveSurface(blk.y, blk.halfS, 0.48, 0.07)) {
              const backLimit = -0.31 + blk.halfS;
              if (Math.abs(lx) < 0.84 + blk.halfS && lz < backLimit && lz > -0.58 - blk.halfS && blk.y - blk.halfS < 1.08) {
                const fixed = surfaceLocalToWorld(lx, backLimit, benchWorldFrame);
                blk.x = fixed.x;
                blk.z = fixed.z;
                blk.vx *= 0.4;
                blk.vz *= 0.4;
              }
              continue;
            }
            const bHalfW = 0.83 + blk.halfS;
            const bHalfD = 0.36 + blk.halfS;
            if (Math.abs(lx) < bHalfW && Math.abs(lz) < bHalfD) {
              const penX = bHalfW - Math.abs(lx);
              const penZ = bHalfD - Math.abs(lz);
              const nextLx = penX < penZ ? (lx >= 0 ? bHalfW : -bHalfW) : lx;
              const nextLz = penX < penZ ? lz : lz >= 0 ? bHalfD : -bHalfD;
              const fixed = surfaceLocalToWorld(nextLx, nextLz, benchWorldFrame);
              blk.x = fixed.x;
              blk.z = fixed.z;
              blk.vx *= -0.25;
              blk.vz *= -0.25;
            }
            continue;
          }
          const dx = blk.x - p.x;
          const dz = blk.z - p.z;
          const d = Math.hypot(dx, dz);
          const minD = p.radius + blk.halfS * 1.15;
          if (d < minD && d > 0.001) {
            const nx = dx / d;
            const nz = dz / d;
            blk.x = p.x + nx * minD;
            blk.z = p.z + nz * minD;
            const vn = blk.vx * nx + blk.vz * nz;
            if (vn < 0) {
              blk.vx -= 1.3 * vn * nx;
              blk.vz -= 1.3 * vn * nz;
            }
          }
        }

        // Solid bounce off character body if tossed directly at her
        if (characterPos) {
          const dx = blk.x - characterPos.x;
          const dz = blk.z - characterPos.z;
          const d = Math.hypot(dx, dz);
          const minD = 0.39 + blk.halfS * 1.12;
          if (d < minD && d > 0.001 && blk.y < 1.35) {
            const nx = dx / d;
            const nz = dz / d;
            const vn = blk.vx * nx + blk.vz * nz;
            if (vn < -0.25) {
              blk.x = characterPos.x + nx * minD;
              blk.z = characterPos.z + nz * minD;
              blk.vx -= 1.35 * vn * nx;
              blk.vz -= 1.35 * vn * nz;
              blk.vry += (Math.random() - 0.5) * 3.0;
              if (onBlockLand) onBlockLand(0.45);
            }
          }
        }
      }
    }

    // Side-to-side collisions between unheld blocks at overlapping heights
    for (let i = 0; i < physicsBlocks.length; i++) {
      const a = physicsBlocks[i];
      if (a.held || a.cameraThrow) continue;
      for (let j = i + 1; j < physicsBlocks.length; j++) {
        const b = physicsBlocks[j];
        if (b.held || b.cameraThrow) continue;
        if (Math.abs(a.y - b.y) >= (a.halfS + b.halfS) * 0.82) continue;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const d = Math.hypot(dx, dz);
        const minD = (a.halfS + b.halfS) * 1.06;
        if (d < minD && d > 0.001) {
          const nx = dx / d;
          const nz = dz / d;
          const overlap = (minD - d) * 0.5;
          a.x -= nx * overlap;
          a.z -= nz * overlap;
          b.x += nx * overlap;
          b.z += nz * overlap;

          const rvx = b.vx - a.vx;
          const rvz = b.vz - a.vz;
          const sepVel = rvx * nx + rvz * nz;
          if (sepVel < 0) {
            const imp = -0.72 * sepVel;
            a.vx -= imp * nx;
            a.vz -= imp * nz;
            b.vx += imp * nx;
            b.vz += imp * nz;
            if (onBlockLand && Math.abs(sepVel) > 0.7) onBlockLand(0.35);
          }
        }
      }
    }

    // Sync block visual transforms, shadows, and prop coordinates
    for (const blk of physicsBlocks) {
      blk.squash *= Math.exp(-14 * dt);
      const sy = 1 - blk.squash;
      const sxz = 1 + blk.squash * 0.45;
      blk.blockPivot.scale.set(sxz, sy, sxz);
      blk.blockPivot.position.y = blk.y;
      blk.blockPivot.rotation.set(blk.tiltX, blk.ry, blk.tiltZ);
      blk.group.position.set(blk.x, 0, blk.z);

      let shadowBaseY = 0;
      if (blk.restingOn === 'bench' && benchSurfaceRef) {
        shadowBaseY = benchSurfaceRef.topY;
      } else if (blk.restingOn) {
        const suppBlk = getBlockState(blk.restingOn);
        if (suppBlk) shadowBaseY = suppBlk.y + suppBlk.halfS;
      }
      blk.shadow.position.y = shadowBaseY + 0.013;
      const airH = Math.max(0, blk.y - blk.halfS - shadowBaseY);
      blk.shadow.scale.setScalar(Math.max(0.42, 1 - airH * 0.28));

      blk.propEntry.x = blk.x;
      blk.propEntry.z = blk.z;
      blk.propEntry.touchHeight = blk.y;
      blk.propEntry.isHeld = Boolean(blk.held);
    }

    // 3. Mailbox hinged front door swings cleanly open when she inspects or reads a letter!
    if (propAnim.mailboxDoor > 0) {
      propAnim.mailboxDoor = Math.max(0, propAnim.mailboxDoor - dt);
    }
    const wantDoorOpen = mailboxDoorHoldOpen || propAnim.mailboxDoor > 0.35;
    const targetDoorAngle = wantDoorOpen ? -1.42 : 0;
    mailboxDoorAngle += (targetDoorAngle - mailboxDoorAngle) * (1 - Math.exp(-11 * dt));
    doorPivot.rotation.z = mailboxDoorAngle;

    // Subtle tiny post rattle right when the flap clicks
    if (propAnim.mailboxDoor > 1.25) {
      const k = (propAnim.mailboxDoor - 1.25) / 0.3;
      mailboxGroup.rotation.z = Math.sin(k * Math.PI * 2) * 0.035;
    } else {
      mailboxGroup.rotation.z *= Math.exp(-12 * dt);
    }

    // 4. Individual rock nudge wobbles across all 5 perimeter rocks!
    for (const [rockId, rockMesh] of rockMeshById.entries()) {
      const anim = rockAnims.get(rockId) || 0;
      if (anim > 0) {
        const next = Math.max(0, anim - dt * 1.8);
        rockAnims.set(rockId, next);
        rockMesh.rotation.z = Math.sin(next * Math.PI * 3) * 0.095 * next;
      } else {
        rockMesh.rotation.z = 0;
      }
    }

    // Subtle pulse on placement ghost ring
    if (ghostGroup.visible) {
      const pulse = 0.62 + Math.sin(t * 5.2) * 0.04;
      ghostGroup.scale.setScalar(pulse);
    }

    // --- 3D Interactive Ball Physics (Elevated Surface Resting + Hold/Carry + Solid Collision!) ---
    const gravity = 13.5;
    const maxRimR = platformRadius - 0.34;
    const allSupportSurfaces =
      physicsBalls.length > 0
        ? getSupportSurfaces({
            includeRocks: true,
            includeBench: true,
            includeBlocks: true,
            includeMailbox: true,
          })
        : null;

    for (let i = 0; i < physicsBalls.length; i++) {
      const b = physicsBalls[i];

      if (b.held) {
        if (b.held === 'player') {
          const follow = 1 - Math.exp(-22 * dt);
          b.x += (b.grabTargetX - b.x) * follow;
          b.y += (b.grabTargetY - b.y) * follow;
          b.z += (b.grabTargetZ - b.z) * follow;
        }
        // Ball is currently nestled cleanly between her floating hands or held by the player!
        b.squash *= Math.exp(-14 * dt);
        b.ballPivot.scale.set(1, 1, 1);
        b.group.position.set(b.x, 0, b.z);
        b.ballPivot.position.y = b.y;
        const underHeld = findBestSupportSurface({
          x: b.x,
          y: b.y,
          z: b.z,
          radius: b.r,
          surfaces: allSupportSurfaces,
          excludeId: b.id,
          edgeGrace: 0.02,
          verticalTolerance: 0.08,
        });
        const heldShadowY = underHeld ? underHeld.topY : 0;
        b.shadow.position.y = heldShadowY + 0.014;
        const airHeight = Math.max(0, b.y - b.r - heldShadowY);
        b.shadow.scale.setScalar(Math.max(0.42, 1 - airHeight * 0.32));
        b.propEntry.x = b.x;
        b.propEntry.z = b.z;
        b.propEntry.touchHeight = b.y;
        b.propEntry.isHeld = true;
        continue;
      }

      // Integrate velocity & gravity
      b.vy -= gravity * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.z += b.vz * dt;

      // Compute highest valid support surface beneath this ball (floor, block top, bench seat, mailbox roof, or broad rock)
      const supportSurf = findBestSupportSurface({
        x: b.x,
        y: b.y,
        z: b.z,
        radius: b.r,
        surfaces: allSupportSurfaces,
        excludeId: b.id,
        edgeGrace: 0.015,
        verticalTolerance: 0.09,
      });
      const supportY = supportSurf ? supportSurf.supportY : b.r;
      const isElevatedSupport = Boolean(supportSurf);

      // Landing, surface bounce, and stable settling friction (zero clipping or artificial drift!)
      if (b.y <= supportY) {
        b.y = supportY;
        b.restingOn = supportSurf ? supportSurf.id : null;
        const bounceThresh = isElevatedSupport ? -0.95 : -1.1;
        const restitution = isElevatedSupport ? 0.30 : 0.60;
        if (b.vy < bounceThresh) {
          const impact = Math.min(1, Math.abs(b.vy) / 6.0);
          b.vy = -b.vy * restitution;
          b.squash = Math.min(0.30, impact * (isElevatedSupport ? 0.22 : 0.32));
          if (onBallBounce) onBallBounce(impact);
        } else {
          b.vy = 0;
        }

        const frictionRate = isElevatedSupport ? 5.6 : 1.55;
        const friction = Math.exp(-frictionRate * dt);
        b.vx *= friction;
        b.vz *= friction;

        if (isElevatedSupport) {
          const curHSpeed = Math.hypot(b.vx, b.vz);
          const pull = computeSurfaceSettlingPull(b.x, b.z, supportSurf, curHSpeed);
          b.vx += pull.ax * dt;
          b.vz += pull.az * dt;
        }
      } else {
        b.restingOn = null;
        const airDrag = Math.exp(-0.22 * dt);
        b.vx *= airDrag;
        b.vz *= airDrag;
      }

      // Snap tiny residual speed to crisp rest
      const restSpeedThresh = isElevatedSupport ? 0.10 : 0.04;
      if (Math.hypot(b.vx, b.vz) < restSpeedThresh && b.y <= supportY + 0.004 && Math.abs(b.vy) < 0.05) {
        b.vx = 0;
        b.vz = 0;
      }

      // Rebound cleanly off the circular black rim so the ball never falls off!
      const distFromCenter = Math.hypot(b.x, b.z);
      if (distFromCenter > maxRimR) {
        const nx = b.x / distFromCenter;
        const nz = b.z / distFromCenter;
        b.x = nx * maxRimR;
        b.z = nz * maxRimR;
        const vn = b.vx * nx + b.vz * nz;
        if (vn > 0) {
          b.vx -= 1.72 * vn * nx;
          b.vz -= 1.72 * vn * nz;
          b.squash = 0.22;
          if (onBallBounce) onBallBounce(0.45);
        }
      }

      // Bounce off static props & dynamic 3D blocks (respecting 3D height so balls rest ON TOP cleanly!)
      for (const p of props) {
        if (p.isBall || p.isHeld) continue;
        let blk = null;
        if (p.isBlock) {
          blk = getBlockState(p.id);
          if (!blk || blk.held) continue;
          // 3D height check so balls rest stably on top or arc over blocks without side push-out!
          if (b.y + b.r < blk.y - blk.halfS || isClearedAboveSurface(b.y, b.r, blk.y + blk.halfS, 0.07)) {
            continue;
          }
        } else if (p.id === 'mailbox') {
          if (isClearedAboveSurface(b.y, b.r, 1.49, 0.08)) {
            continue;
          }
        } else if (p.id === 'bench') {
          // Accurate rotated-box collision: allows balls to rest anywhere on the 3-slat seat while blocking backrest & base!
          const { lx, lz } = worldToSurfaceLocal(b.x, b.z, benchWorldFrame);
          if (isClearedAboveSurface(b.y, b.r, 0.48, 0.07)) {
            const backLimit = -0.31 + b.r;
            if (Math.abs(lx) < 0.85 + b.r && lz < backLimit && lz > -0.56 - b.r && b.y - b.r < 1.08) {
              const fixed = surfaceLocalToWorld(lx, backLimit, benchWorldFrame);
              b.x = fixed.x;
              b.z = fixed.z;
              // Reflect velocity component pushing backward into backrest
              const fx = Math.sin(benchRotY);
              const fz = Math.cos(benchRotY);
              const vn = b.vx * fx + b.vz * fz;
              if (vn < 0) {
                b.vx -= 1.45 * vn * fx;
                b.vz -= 1.45 * vn * fz;
                b.squash = 0.16;
              }
            }
            continue;
          }
          const bHalfW = 0.83 + b.r;
          const bHalfD = 0.35 + b.r;
          if (Math.abs(lx) < bHalfW && Math.abs(lz) < bHalfD) {
            const penX = bHalfW - Math.abs(lx);
            const penZ = bHalfD - Math.abs(lz);
            let localNx = 0;
            let localNz = 0;
            let nextLx = lx;
            let nextLz = lz;
            if (penX < penZ) {
              localNx = lx >= 0 ? 1 : -1;
              nextLx = localNx * bHalfW;
            } else {
              localNz = lz >= 0 ? 1 : -1;
              nextLz = localNz * bHalfD;
            }
            const fixed = surfaceLocalToWorld(nextLx, nextLz, benchWorldFrame);
            b.x = fixed.x;
            b.z = fixed.z;
            const worldN = surfaceLocalToWorld(localNx, localNz, { x: 0, z: 0, rotY: benchRotY });
            const vn = b.vx * worldN.x + b.vz * worldN.z;
            if (vn < 0) {
              b.vx -= 1.55 * vn * worldN.x;
              b.vz -= 1.55 * vn * worldN.z;
              b.squash = 0.2;
              if (onBallBounce) onBallBounce(Math.min(0.7, -vn * 0.15));
            }
          }
          continue;
        } else if (p.isRock && p.rockTopY) {
          if (isClearedAboveSurface(b.y, b.r, p.rockTopY, 0.07)) {
            continue;
          }
        }

        const dx = b.x - p.x;
        const dz = b.z - p.z;
        const d = Math.hypot(dx, dz);
        const minD = p.radius + b.r;
        if (d < minD && d > 0.001) {
          const nx = dx / d;
          const nz = dz / d;
          b.x = p.x + nx * minD;
          b.z = p.z + nz * minD;
          const vn = b.vx * nx + b.vz * nz;
          if (vn < 0) {
            const impactSpeed = -vn;
            b.vx -= 1.65 * vn * nx;
            b.vz -= 1.65 * vn * nz;
            b.squash = 0.22;
            if (onBallBounce) onBallBounce(Math.min(0.8, impactSpeed * 0.16));
            if (blk && impactSpeed > 0.65) {
              nudgeBlock(
                blk.id,
                -nx * impactSpeed * 0.42,
                Math.min(1.8, impactSpeed * 0.35),
                -nz * impactSpeed * 0.42,
                (Math.random() - 0.5) * impactSpeed * 1.4
              );
              if (onBallHitProp) onBallHitProp(b, p, impactSpeed);
            } else if (!blk && impactSpeed > 0.95) {
              interactWithProp(p.id, 'poke');
              if (onBallHitProp) onBallHitProp(b, p, impactSpeed);
            }
          }
        }
      }

      // Ball-to-ball gentle elastic collision (3D height-aware!)
      for (let j = i + 1; j < physicsBalls.length; j++) {
        const other = physicsBalls[j];
        if (other.held) continue;
        if (Math.abs(other.y - b.y) > (b.r + other.r) * 1.05) continue;
        const dx = other.x - b.x;
        const dz = other.z - b.z;
        const d = Math.hypot(dx, dz);
        const minD = b.r + other.r;
        if (d < minD && d > 0.001) {
          const nx = dx / d;
          const nz = dz / d;
          const overlap = (minD - d) * 0.5;
          b.x -= nx * overlap;
          b.z -= nz * overlap;
          other.x += nx * overlap;
          other.z += nz * overlap;

          const rvx = other.vx - b.vx;
          const rvz = other.vz - b.vz;
          const sepVel = rvx * nx + rvz * nz;
          if (sepVel < 0) {
            const imp = -0.9 * sepVel;
            b.vx -= imp * nx;
            b.vz -= imp * nz;
            other.vx += imp * nx;
            other.vz += imp * nz;
            if (onBallBounce) onBallBounce(0.35);
          }
        }
      }

      // Solid physical collision with character body (only when not perched high above head!)
      if (characterPos && b.y < 1.55) {
        const dx = b.x - characterPos.x;
        const dz = b.z - characterPos.z;
        const d = Math.hypot(dx, dz);
        const bodyMinD = 0.39 + b.r;
        if (d < bodyMinD && d > 0.001) {
          const nx = dx / d;
          const nz = dz / d;
          b.x = characterPos.x + nx * bodyMinD;
          b.z = characterPos.z + nz * bodyMinD;
          const vn = b.vx * nx + b.vz * nz;
          if (vn < -0.18) {
            const impactSpeed = -vn;
            b.vx -= 1.48 * vn * nx;
            b.vz -= 1.48 * vn * nz;
            b.squash = Math.min(0.26, impactSpeed * 0.06);
            if (impactSpeed > 0.55 && t - b.lastCharHitAt > 0.55) {
              b.lastCharHitAt = t;
              if (onBallBumpCharacter) onBallBumpCharacter(b, impactSpeed);
            }
          }
        }
      }

      // True 3D rolling rotation proportional to horizontal velocity!
      const hSpeed = Math.hypot(b.vx, b.vz);
      if (hSpeed > 0.02) {
        rollAxis.set(b.vz / hSpeed, 0, -b.vx / hSpeed);
        const angle = (hSpeed * dt) / b.r;
        rollQuat.setFromAxisAngle(rollAxis, angle);
        b.ballPivot.quaternion.premultiply(rollQuat);
      }

      // Spring squash-and-stretch decay
      b.squash *= Math.exp(-14 * dt);
      const sy = 1 - b.squash;
      const sxz = 1 + b.squash * 0.52;
      b.ballPivot.scale.set(sxz, sy, sxz);

      // Sync visual transform, elevated surface shadow & prop coordinates
      b.group.position.set(b.x, 0, b.z);
      b.ballPivot.position.y = b.y;
      const shadowBaseY = supportSurf ? supportSurf.topY : 0;
      b.shadow.position.y = shadowBaseY + 0.014;
      const airHeight = Math.max(0, b.y - b.r - shadowBaseY);
      const shadowScale = Math.max(0.45, 1 - airHeight * 0.35);
      b.shadow.scale.setScalar(shadowScale);

      b.propEntry.x = b.x;
      b.propEntry.z = b.z;
      b.propEntry.touchHeight = b.y;
      b.propEntry.isHeld = false;
      if (b.propEntry.customSpec) {
        b.propEntry.customSpec.x = Math.round(b.x * 100) * 0.01;
        b.propEntry.customSpec.y = Math.round(b.y * 100) * 0.01;
        b.propEntry.customSpec.z = Math.round(b.z * 100) * 0.01;
      }
    }

    // Smooth mailbox flag raise & floating red-outlined letter envelope animation
    const targetFlagZ = mailboxHasLetter ? 0.0 : propAnim.mailboxDoor > 0.35 ? -0.95 : -1.25;
    flagPivot.rotation.z += (targetFlagZ - flagPivot.rotation.z) * (1 - Math.exp(-8 * dt));
    if (mailboxHasLetter) {
      envelopeSprite.position.y = 1.92 + Math.sin(t * 3.4) * 0.08;
      envelopeSprite.material.opacity += (1 - envelopeSprite.material.opacity) * (1 - Math.exp(-9 * dt));
      envelopeSprite.material.rotation = Math.sin(t * 2.2) * 0.08;
    } else {
      envelopeSprite.material.opacity = 0;
    }

    // Carousel music box spin & spring wind-down animation (synced to wall-clock with VoiceSynth!)
    if (musicBoxCrankSpin > 0) {
      musicBoxCrankSpin = Math.max(0, musicBoxCrankSpin - dt * 1.4);
      crankPivot.rotation.x += dt * 14 * musicBoxCrankSpin;
    }
    if (musicBoxPlaying) {
      musicBoxElapsed = musicBoxStartedAt > 0 ? (Date.now() - musicBoxStartedAt) / 1000 : musicBoxElapsed + dt;
      const prog = Math.min(1, musicBoxElapsed / musicBoxDuration);
      const slowFactor = prog > 0.72 ? Math.max(0.15, 1 - ((prog - 0.72) / 0.28) * 0.85) : 1;
      carouselSpinPivot.rotation.y += dt * 1.45 * slowFactor;
      for (const h of carouselHorsePivots) {
        h.mesh.position.y = 0.21 + Math.sin(t * 3.2 * slowFactor + h.phase) * 0.048;
      }
      // Small +0.45s fallback grace so VoiceSynth's onStop callback is the crisp single stop trigger
      if (musicBoxElapsed >= musicBoxDuration + 0.45) {
        stopMusicBox();
      }
    }

    // Ground click ripple animation
    if (rippleTimer > 0) {
      rippleTimer = Math.max(0, rippleTimer - dt);
      const p = 1 - rippleTimer / 0.55;
      const eased = 1 - Math.pow(1 - p, 2);
      const s = 0.55 + eased * 2.2;
      rippleMesh.scale.setScalar(s);
      rippleMat.opacity = (1 - p) * 0.6;
    } else {
      rippleMat.opacity = 0;
    }
  }

  function onResize(width, height) {
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
    renderer.setPixelRatio(computeSafePixelRatio(width, height, dynamicQualityScale));
    thickEdgeMaterial.resolution.set(width, height);
  }

  return {
    scene,
    camera,
    renderer,
    isSoftwareRenderer,
    setAdaptiveQuality,
    platformRadius,
    groundMesh,
    props,
    showGroundRipple,
    setMailboxHasLetter,
    setMailboxDoorOpen,
    setPlacementGhost,
    spawnCustomObject,
    removeCustomObject,
    hasProp,
    getRemovableObjects,
    getRemovedDefaultsCount,
    removeSceneObject,
    removeAllObjects,
    restoreDefaultObjects,
    getSupportSurfaces,
    getPlaceableSurfaces,
    findSupportSurfaceAt,
    interactWithProp,
    getBenchSeatPose,
    windMusicBox,
    stopMusicBox,
    getMusicBoxState,
    getMusicBoxMeshes,
    startEaselDrawing,
    cancelEaselDrawing,
    setEaselDrawingInstant,
    getEaselState,
    setTicTacToeVisible,
    clearTicTacToe,
    isTicTacToeVisible,
    renderTicTacToeBoard,
    getTicTacToeCellMeshes,
    getTicTacToeCellWorldPos,
    getTicTacToeStandSpot,
    getBlocks,
    getBlockState,
    getTopBlockOfStack,
    getStackTopAt,
    setBlockHeld,
    releaseBlock,
    nudgeBlock,
    throwBlockTowardCamera,
    kickBall,
    setBallHeld,
    releaseBall,
    getBallState,
    getBalls,
    updateWorld,
    onResize,
  };
}

function createBlobShadow(radius = 0.5, ox = 0, oz = 0) {
  const geo = new THREE.CircleGeometry(radius, 16);
  const mesh = new THREE.Mesh(geo, sharedBlobShadowMat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(ox, 0.012, oz);
  mesh.raycast = () => {};
  return mesh;
}
