import * as THREE from 'three';
import {
  addOutline,
  addUniformOutline,
  inkOutlineMaterial,
  INK_COLOR,
} from './world.js';

// Bright crisp 2-band toon gradient so clothes & collar stay clean and never muddy
let brightGradientMap = null;
function getBrightGradientMap() {
  if (brightGradientMap) return brightGradientMap;
  const data = new Uint8Array([
    230, 228, 232, 255,
    255, 255, 255, 255,
  ]);
  const tex = new THREE.DataTexture(data, 2, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  brightGradientMap = tex;
  return tex;
}

function createBrightToon(color, extra = {}) {
  return new THREE.MeshToonMaterial({
    color,
    gradientMap: getBrightGradientMap(),
    ...extra,
  });
}

// Crisp dark ink outline specifically tuned for black hair silhouette
const hairInkOutlineMat = new THREE.MeshBasicMaterial({
  color: 0x0c0c12,
  side: THREE.BackSide,
});

/**
 * Builds sleek, straight shoulder-length black hair following the natural curve of the head:
 * - Close-fitting rounded crown hugging the skull cleanly (no helmet bulk, no bell flare)
 * - Neat straight bangs with two delicate triangular splits (^)
 * - Clean, straight, even shoulder-length hem ("retinho", zero jagged tips/rebarbinhas)
 *   draping smoothly right over the outer collar edge onto her shoulders while keeping
 *   her rounded chin & slender neck clearly visible in front
 */
function createSculptedBobGeometry() {
  const phiSegs = 72;
  const thetaSegs = 20;
  const thickness = 0.011;

  const smoothstep = (edge0, edge1, x) => {
    const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
  };

  // Straight bangs across forehead, clean even shoulder-length hem all around sides & back
  function getMaxParam(phi) {
    const absPhi = Math.abs(phi);

    // Clean hime-cut transition from forehead bangs to straight shoulder-length sides & back
    const sideBlend = smoothstep(0.65, 0.78, absPhi);
    let maxT = THREE.MathUtils.lerp(0.44, 0.98, sideBlend);

    // Two delicate triangular splits (^) in the forehead bangs
    const notchWidth = 0.072;
    const notchDepth = 0.075;
    for (const center of [-0.23, 0.23]) {
      const d = Math.abs(phi - center);
      if (d < notchWidth) {
        const tri = 1 - d / notchWidth;
        maxT -= tri * notchDepth;
      }
    }

    return maxT;
  }

  // Smooth rounded curve following the head cleanly down to shoulder level with zero collar clipping
  function getOuterPoint(phi, param) {
    const absPhi = Math.abs(phi);
    const crownR = 0.336; // Snug close-fitting curve over headRadius (0.312)
    const splitParam = 0.50; // Smoothly follows the spherical curve of the head to equator/cheek height

    let horizR;
    let y;

    if (param <= splitParam) {
      const theta = param * Math.PI;
      horizR = crownR * Math.sin(theta);
      y = crownR * Math.cos(theta) * 0.955;
    } else {
      // C1-smooth continuous drape straight down from the head curve to shoulder height (~world y = 0.944)
      const drop = param - splitParam; // 0 -> 0.48
      const t = Math.min(1, drop / 0.48);
      const backWeight = smoothstep(0.95, 1.65, absPhi);
      const frontSideWeight = 1 - backWeight;

      // Front/sides follow the curve of the head with a very gentle sleek taper
      const frontCurve = -Math.pow(t, 2.2) * 0.008;
      // Back follows the head contour cleanly down with just enough clearance over the white collar
      const backClearance = Math.sin(t * Math.PI * 0.72) * 0.022;

      horizR = crownR + frontSideWeight * frontCurve + backWeight * backClearance;
      y = -drop * 0.95;
    }

    // Clean temple & collar clearance while hugging the natural curve of the head
    const zScale = 0.985 + smoothstep(1.35, Math.PI, absPhi) * 0.012;
    const xScale = 1.015;

    return new THREE.Vector3(
      horizR * Math.sin(phi) * xScale,
      y,
      horizR * Math.cos(phi) * zScale + 0.014
    );
  }

  const positions = [];
  const indices = [];
  const ringStride = phiSegs + 1;
  const outerOffset = 0;

  // 1. Outer hair surface
  for (let j = 0; j <= thetaSegs; j++) {
    const v = j / thetaSegs;
    for (let i = 0; i <= phiSegs; i++) {
      const phi = -Math.PI + (i / phiSegs) * Math.PI * 2;
      const param = Math.max(0.002, v * getMaxParam(phi));
      const p = getOuterPoint(phi, param);
      positions.push(p.x, p.y, p.z);
    }
  }

  const innerOffset = positions.length / 3;

  // 2. Thin inner hair surface (tapers razor-delicate at the hair tips!)
  for (let j = 0; j <= thetaSegs; j++) {
    const v = j / thetaSegs;
    for (let i = 0; i <= phiSegs; i++) {
      const phi = -Math.PI + (i / phiSegs) * Math.PI * 2;
      const param = Math.max(0.002, v * getMaxParam(phi));
      const p = getOuterPoint(phi, param);
      const localThick = thickness * (1 - v * 0.55);
      // Push inward horizontally for lower hanging hair, radially on the crown
      const horizLen = Math.hypot(p.x, p.z) || 1;
      const crownBlend = 1 - smoothstep(0.35, 0.55, param);
      const radDir = p.clone().normalize();
      const ix = p.x - (radDir.x * crownBlend + (p.x / horizLen) * (1 - crownBlend)) * localThick;
      const iy = p.y - radDir.y * crownBlend * localThick;
      const iz = p.z - (radDir.z * crownBlend + (p.z / horizLen) * (1 - crownBlend)) * localThick;
      positions.push(ix, iy, iz);
    }
  }

  // Outer surface triangles
  for (let j = 0; j < thetaSegs; j++) {
    for (let i = 0; i < phiSegs; i++) {
      const v00 = outerOffset + j * ringStride + i;
      const v10 = v00 + 1;
      const v01 = v00 + ringStride;
      const v11 = v01 + 1;
      indices.push(v00, v01, v10);
      indices.push(v10, v01, v11);
    }
  }

  // Inner surface triangles
  for (let j = 0; j < thetaSegs; j++) {
    for (let i = 0; i < phiSegs; i++) {
      const v00 = innerOffset + j * ringStride + i;
      const v10 = v00 + 1;
      const v01 = v00 + ringStride;
      const v11 = v01 + 1;
      indices.push(v00, v10, v01);
      indices.push(v10, v11, v01);
    }
  }

  // Clean delicate rim stitching along bangs, side locks, and feathered back tips
  const rimOuterStart = outerOffset + thetaSegs * ringStride;
  const rimInnerStart = innerOffset + thetaSegs * ringStride;
  for (let i = 0; i < phiSegs; i++) {
    const o0 = rimOuterStart + i;
    const o1 = rimOuterStart + i + 1;
    const n0 = rimInnerStart + i;
    const n1 = rimInnerStart + i + 1;
    indices.push(o0, n0, o1);
    indices.push(o1, n0, n1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a sleek, narrow turned-down open-front collar fitting the slender doll shoulders.
 * Profile winds bottom -> outer edge -> top (ascending Y) so normals point cleanly outward/upward!
 */
function createCleanCollarGeometry() {
  const openHalf = 0.26;
  const profile = [
    new THREE.Vector2(0.165, -0.035),
    new THREE.Vector2(0.255, -0.052),
    new THREE.Vector2(0.305, -0.024),
    new THREE.Vector2(0.292, 0.018),
    new THREE.Vector2(0.215, 0.048),
    new THREE.Vector2(0.16, 0.040),
  ];
  return new THREE.LatheGeometry(
    profile,
    30,
    openHalf,
    Math.PI * 2 - openHalf * 2
  );
}

/**
 * Polished chibi cel-shaded character matching the close-up reference:
 * - Single seamless sculpted jet-black bob hair with two cute triangular bang notches (^)
 * - Round minimalist green eyes with crisp upper lid strokes & soft blush
 * - Sleek turned-down ivory collar with plum ribbon bow & matching emerald clasp
 * - Open-front navy bell cloak revealing the plum inner dress + floating hands
 * - Silky spring-damped locomotion, smooth acceleration/deceleration & secondary motion
 */
export function createCharacter(scene, platformRadius, props) {
  const root = new THREE.Group();
  root.name = 'ai-character';
  scene.add(root);

  // Contact shadow on the floor (slimmer to match slender doll silhouette)
  const shadowMesh = new THREE.Mesh(
    new THREE.CircleGeometry(0.47, 28),
    new THREE.MeshBasicMaterial({
      color: 0x1c1c24,
      transparent: true,
      opacity: 0.13,
      depthWrite: false,
    })
  );
  shadowMesh.rotation.x = -Math.PI / 2;
  shadowMesh.position.y = 0.015;
  shadowMesh.raycast = () => {};
  root.add(shadowMesh);

  // Body container (for smooth bounce, lean, banking & squash-stretch)
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const hairColor = 0x21212b;
  const cloakColor = 0x353568;
  const dressColor = 0x764062;
  const skinColor = 0xfef4e6;
  const creamColor = 0xfaf7f0;
  const emeraldColor = 0x2ea360;

  // --- Tiny Cute Boots (peek subtly underneath during smooth walk/hop) ---
  const bootMat = createBrightToon(0x252433);
  const bootGeo = new THREE.CapsuleGeometry(0.062, 0.055, 6, 12);
  const leftFoot = new THREE.Mesh(bootGeo, bootMat);
  leftFoot.rotation.x = Math.PI / 2;
  leftFoot.position.set(-0.11, 0.058, 0.03);
  addOutline(leftFoot, 1.15);
  bodyGroup.add(leftFoot);

  const rightFoot = new THREE.Mesh(bootGeo, bootMat);
  rightFoot.rotation.x = Math.PI / 2;
  rightFoot.position.set(0.11, 0.058, 0.03);
  addOutline(rightFoot, 1.15);
  bodyGroup.add(rightFoot);

  // --- Inner Plum Dress (sleek straight A-line doll silhouette peeking cleanly below cloak!) ---
  const dressProfile = [
    new THREE.Vector2(0.02, 0.08),
    new THREE.Vector2(0.425, 0.08),
    new THREE.Vector2(0.425, 0.115),
    new THREE.Vector2(0.365, 0.34),
    new THREE.Vector2(0.285, 0.64),
    new THREE.Vector2(0.205, 0.94),
    new THREE.Vector2(0.165, 1.03),
    new THREE.Vector2(0.02, 1.03),
  ];
  const dressGeo = new THREE.LatheGeometry(dressProfile, 28);
  const dressMat = createBrightToon(dressColor);
  const dressMesh = new THREE.Mesh(dressGeo, dressMat);
  addUniformOutline(dressMesh, 0.020);
  bodyGroup.add(dressMesh);

  // Subtle dainty cream buttons down the front of the inner plum dress
  const buttonMat = createBrightToon(creamColor);
  const buttonGeo = new THREE.SphereGeometry(0.017, 10, 10);
  [
    { y: 0.74, z: 0.262 },
    { y: 0.58, z: 0.305 },
    { y: 0.42, z: 0.348 },
  ].forEach((b) => {
    const btn = new THREE.Mesh(buttonGeo, buttonMat);
    btn.position.set(0, b.y, b.z);
    addOutline(btn, 1.28);
    bodyGroup.add(btn);
  });

  // --- Open-Front Sleek A-Line Cloak (straight slender sides, ending neatly above plum skirt!) ---
  const openHalfAngle = 0.42;
  const cloakProfile = [
    new THREE.Vector2(0.425, 0.215),
    new THREE.Vector2(0.375, 0.41),
    new THREE.Vector2(0.305, 0.68),
    new THREE.Vector2(0.23, 0.94),
    new THREE.Vector2(0.19, 1.02),
  ];
  const cloakGeo = new THREE.LatheGeometry(
    cloakProfile,
    30,
    openHalfAngle,
    Math.PI * 2 - openHalfAngle * 2
  );
  const cloakMat = createBrightToon(cloakColor, { side: THREE.DoubleSide });
  const cloakMesh = new THREE.Mesh(cloakGeo, cloakMat);
  addUniformOutline(cloakMesh, 0.022);
  bodyGroup.add(cloakMesh);

  // Clean dark ink edge along the front opening of the cloak
  const trimMat = new THREE.MeshBasicMaterial({ color: INK_COLOR });
  for (const sign of [-1, 1]) {
    const phi = sign * openHalfAngle;
    const edgePts = cloakProfile.map(
      (p) => new THREE.Vector3(p.x * Math.sin(phi), p.y, p.x * Math.cos(phi))
    );
    const edgeCurve = new THREE.CatmullRomCurve3(edgePts);
    const edgeMesh = new THREE.Mesh(
      new THREE.TubeGeometry(edgeCurve, 16, 0.013, 8, false),
      trimMat
    );
    bodyGroup.add(edgeMesh);
  }

  // --- Sleek Narrow Turned-Down White Collar ---
  const collarGeo = createCleanCollarGeometry();
  const collarMesh = new THREE.Mesh(
    collarGeo,
    new THREE.MeshBasicMaterial({ color: creamColor, side: THREE.DoubleSide })
  );
  collarMesh.position.y = 1.015;
  addUniformOutline(collarMesh, 0.018);
  bodyGroup.add(collarMesh);

  // --- Distinct Slender Neck (soft warm neck shadow separating head/chin cleanly from the white collar!) ---
  const neckGeo = new THREE.CylinderGeometry(0.088, 0.102, 0.17, 16);
  const neckMesh = new THREE.Mesh(
    neckGeo,
    new THREE.MeshBasicMaterial({ color: 0xead6c2 })
  );
  neckMesh.position.set(0, 1.07, 0.008);
  addUniformOutline(neckMesh, 0.014);
  bodyGroup.add(neckMesh);

  // --- Dainty Ribbon Bow + Emerald Gem at Collar Front ---
  const bowGroup = new THREE.Group();
  bowGroup.position.set(0, 0.955, 0.235);
  bodyGroup.add(bowGroup);

  const ribbonMat = createBrightToon(0x693656);
  const loopGeo = new THREE.SphereGeometry(0.052, 12, 10);
  for (const sign of [-1, 1]) {
    const loop = new THREE.Mesh(loopGeo, ribbonMat);
    loop.position.set(sign * 0.056, 0.003, -0.006);
    loop.scale.set(1.22, 0.65, 0.42);
    loop.rotation.z = sign * -0.22;
    loop.rotation.y = sign * -0.24;
    addOutline(loop, 1.18);
    bowGroup.add(loop);

    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.030, 0.115, 0.015), ribbonMat);
    tail.position.set(sign * 0.036, -0.068, 0.0);
    tail.rotation.z = sign * 0.24;
    addUniformOutline(tail, 0.010);
    bowGroup.add(tail);
  }

  const gemMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.028, 12, 10),
    new THREE.MeshBasicMaterial({ color: emeraldColor })
  );
  gemMesh.position.set(0, 0.0, 0.02);
  addOutline(gemMesh, 1.28);
  bowGroup.add(gemMesh);

  // --- Head Group (cleanly lifted above the slender neck so the rounded chin outline is distinct!) ---
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.40, 0);
  bodyGroup.add(headGroup);

  const headRadius = 0.312;
  const headScale = [1.0, 0.95, 0.95];
  const headOffset = [0, -0.008, 0.014];

  const headGeo = new THREE.SphereGeometry(headRadius, 22, 16);
  const headMesh = new THREE.Mesh(headGeo, new THREE.MeshBasicMaterial({ color: skinColor }));
  headMesh.position.set(...headOffset);
  headMesh.scale.set(...headScale);
  addUniformOutline(headMesh, 0.017);
  headGroup.add(headMesh);

  // --- Curved 3D Face Patch (256x256 scaled 0.5x from 512 logical space: 4x faster GPU upload, crisp & zero chin bleed!) ---
  const faceCanvas = document.createElement('canvas');
  faceCanvas.width = 256;
  faceCanvas.height = 256;
  const faceCtx = faceCanvas.getContext('2d');
  const faceTexture = new THREE.CanvasTexture(faceCanvas);
  faceTexture.colorSpace = THREE.SRGBColorSpace;
  faceTexture.generateMipmaps = false;
  faceTexture.minFilter = THREE.LinearFilter;
  faceTexture.magFilter = THREE.LinearFilter;

  const facePatchGeo = new THREE.SphereGeometry(
    headRadius + 0.005,
    18,
    12,
    Math.PI / 2 - 0.78,
    1.56,
    Math.PI * 0.28,
    Math.PI * 0.48
  );
  const faceMat = new THREE.MeshBasicMaterial({
    map: faceTexture,
    transparent: true,
    depthWrite: false,
  });
  const faceMesh = new THREE.Mesh(facePatchGeo, faceMat);
  faceMesh.position.set(...headOffset);
  faceMesh.scale.set(...headScale);
  headGroup.add(faceMesh);

  // --- Natural Close-Fitting Jet-Black Bob Hair (slim, proportional, NO helmet!) ---
  const hairGeo = createSculptedBobGeometry();
  const hairMat = createBrightToon(hairColor);
  const hairMesh = new THREE.Mesh(hairGeo, hairMat);
  hairMesh.position.set(0, 0.005, 0.0);
  addUniformOutline(hairMesh, 0.014, hairInkOutlineMat);
  headGroup.add(hairMesh);

  // --- Dainty Floating Round Hands (closer to slender A-line sides like the reference!) ---
  const handGeo = new THREE.SphereGeometry(0.084, 14, 12);
  const handMat = new THREE.MeshBasicMaterial({ color: 0xfef6ec });

  const leftHand = new THREE.Mesh(handGeo, handMat);
  leftHand.position.set(-0.50, 0.54, 0.12);
  addUniformOutline(leftHand, 0.018);
  bodyGroup.add(leftHand);

  const rightHand = new THREE.Mesh(handGeo, handMat);
  rightHand.position.set(0.50, 0.54, 0.12);
  addUniformOutline(rightHand, 0.018);
  bodyGroup.add(rightHand);

  // --- Tiny 3D Paper Letter Held Between Both Hands While Reading Mail (hidden by default!) ---
  const letterCanvas = document.createElement('canvas');
  letterCanvas.width = 128;
  letterCanvas.height = 96;
  const lCtx = letterCanvas.getContext('2d');
  lCtx.fillStyle = '#fffdf8';
  lCtx.fillRect(0, 0, 128, 96);
  lCtx.strokeStyle = '#1c1c24';
  lCtx.lineWidth = 6;
  lCtx.strokeRect(3, 3, 122, 90);
  lCtx.strokeStyle = '#7c7b88';
  lCtx.lineWidth = 3.5;
  lCtx.lineCap = 'round';
  for (const ly of [24, 42, 60, 76]) {
    lCtx.beginPath();
    lCtx.moveTo(18, ly);
    lCtx.lineTo(ly === 76 ? 82 : 110, ly);
    lCtx.stroke();
  }
  const letterTex = new THREE.CanvasTexture(letterCanvas);
  letterTex.colorSpace = THREE.SRGBColorSpace;
  const heldLetterMesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.32, 0.24, 0.018),
    new THREE.MeshBasicMaterial({ map: letterTex })
  );
  heldLetterMesh.position.set(0, 0.72, 0.44);
  heldLetterMesh.rotation.x = -0.34;
  heldLetterMesh.visible = false;
  heldLetterMesh.raycast = () => {};
  addUniformOutline(heldLetterMesh, 0.011);
  bodyGroup.add(heldLetterMesh);

  // --- Gentle Floating Pink Hearts & Notes Aura While Listening to the Carousel Music Box ---
  const musicAuraGroup = new THREE.Group();
  musicAuraGroup.visible = false;
  root.add(musicAuraGroup);

  const auraSprites = [];
  for (let i = 0; i < 4; i++) {
    const c = document.createElement('canvas');
    c.width = 96;
    c.height = 96;
    const g = c.getContext('2d');
    const isHeart = i % 2 === 0;
    if (isHeart) {
      g.fillStyle = '#e5889e';
      g.beginPath();
      g.moveTo(48, 72);
      g.bezierCurveTo(18, 52, 16, 26, 34, 26);
      g.bezierCurveTo(44, 26, 48, 36, 48, 39);
      g.bezierCurveTo(48, 36, 52, 26, 62, 26);
      g.bezierCurveTo(80, 26, 78, 52, 48, 72);
      g.closePath();
      g.fill();
    } else {
      g.fillStyle = '#d97892';
      g.font = 'bold 58px sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText('♪', 48, 50);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: 0, depthWrite: false })
    );
    sp.scale.set(0.24, 0.24, 1);
    sp.raycast = () => {};
    musicAuraGroup.add(sp);
    auraSprites.push({
      sprite: sp,
      phase: i * 1.57,
      radius: 0.46 + (i % 2) * 0.16,
      speed: 0.72 + i * 0.11,
    });
  }

  // --- Comic Marker / Empty Thought Cloud Sprite above head (☁, !, !?, sweat, black ♥) ---
  const emoteCanvas = document.createElement('canvas');
  emoteCanvas.width = 256;
  emoteCanvas.height = 192;
  const emoteCtx = emoteCanvas.getContext('2d');
  const emoteTex = new THREE.CanvasTexture(emoteCanvas);
  emoteTex.colorSpace = THREE.SRGBColorSpace;
  const emoteSprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: emoteTex, transparent: true, opacity: 0 })
  );
  emoteSprite.position.set(0.42, 1.94, 0);
  emoteSprite.scale.set(0.68, 0.51, 1);
  root.add(emoteSprite);

  // Minimalist cel-shaded ink pointing cue (3 subtle ink dots + tiny chevron extending from her pointing hand!)
  const pointCueGroup = new THREE.Group();
  pointCueGroup.visible = false;
  const pointCueMat = new THREE.MeshBasicMaterial({
    color: INK_COLOR,
    transparent: true,
    opacity: 0.85,
  });
  for (let i = 0; i < 3; i++) {
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.032 - i * 0.004, 10, 8), pointCueMat);
    dot.position.set(0, 0, 0.22 + i * 0.20);
    dot.raycast = () => {};
    pointCueGroup.add(dot);
  }
  const tipCone = new THREE.Mesh(new THREE.ConeGeometry(0.058, 0.14, 10), pointCueMat);
  tipCone.rotation.x = Math.PI / 2;
  tipCone.position.set(0, 0, 0.82);
  tipCone.raycast = () => {};
  pointCueGroup.add(tipCone);
  root.add(pointCueGroup);

  // Mark all character meshes for click picking
  root.traverse((obj) => {
    if (obj.isMesh && obj !== heldLetterMesh) {
      obj.userData.isCharacter = true;
    }
  });

  // --- State ---
  // Continuous parametric facial expression moods:
  // neutral | grudge | sad | worried | flustered | happy | surprised | thinking | curious | focused | bored | confused
  let mood = 'neutral';
  let isBlinking = false;
  let blinkAmount = 0; // Smooth 0..1 blink interpolation
  let blinkTimer = 3.0;
  let doubleBlinkQueued = false;
  let emoteTimer = 0;
  let currentMarker = null;
  let hopTimer = 0;
  let reachTimer = 0;
  let reachDuration = 0.68;
  let reachHeight = 'mid'; // 'low' | 'mid' | 'high'
  let reachCustomY = null; // Optional exact world-relative Y height for surface placement
  let reachHands = 'right'; // 'right' | 'both'
  let kickTimer = 0;
  let waveTimer = 0;
  let pointTimer = 0;
  let pointDuration = 2.4;
  let pointTarget = null; // { x, y, z } world position she is pointing toward
  let pointHand = 'right'; // 'left' | 'right'
  let startleTimer = 0;
  let spinTimer = 0;
  let nodTimer = 0;
  let nodSide = 1;
  let thinkTiltTimer = 1.8;
  let thinkTiltTarget = 0;
  let ambientGazeTarget = null;
  let ambientGazeTimer = 1.6;
  let isPeekingDown = false;
  let isCrouching = false;
  let crouchTimer = 0;
  let crouchAmount = 0;
  let isRunning = false;
  let runBlend = 0;
  let handsTucked = false; // Hands tucked closely near chest/collar while observing props!
  let holdingItem = null; // null | 'ball' | 'block' | 'letter' — cradling an interactive object between both hands!
  let isSitting = false;
  let sitSeatPose = null; // { x, y, z, yaw, frontX, frontZ }
  let isDrawing = false;
  let musicAuraActive = false;
  let speedMultiplier = 1.0;

  // Live 3D object / rolling-ball gaze target
  let watchTarget = null;

  // Live eye gaze state (makes her round green eyes dart & glance naturally!)
  let eyeGazeX = 0;
  let eyeGazeY = 0;
  let targetEyeGazeX = 0;
  let targetEyeGazeY = 0;
  let eyeGlanceTimer = 2.2;

  // Continuous Parametric Facial Expression Presets (interpolated smoothly every frame!)
  const EXPRESSION_PRESETS = {
    neutral: {
      rL: 32, rR: 32, eyeYOff: 0,
      lidClipL: 0, lidClipR: 0, lidTiltL: 0, lidTiltR: 0, lidLineAlpha: 0,
      browYL: -34, browYR: -34, browTiltL: 0, browTiltR: 0, browArchL: -2, browArchR: -2, browW: 6.8,
      frownAlpha: 0, gloomAlpha: 0, blushAlpha: 0,
      gazeBiasX: 0, gazeBiasY: 0, happyWeight: 0, chevronWeight: 0,
    },
    happy: {
      rL: 32, rR: 32, eyeYOff: 0,
      lidClipL: 0, lidClipR: 0, lidTiltL: 0, lidTiltR: 0, lidLineAlpha: 0,
      browYL: -35, browYR: -35, browTiltL: -0.05, browTiltR: -0.05, browArchL: -7, browArchR: -7, browW: 6.8,
      frownAlpha: 0, gloomAlpha: 0, blushAlpha: 0.34,
      gazeBiasX: 0, gazeBiasY: 0, happyWeight: 1, chevronWeight: 0,
    },
    curious: {
      rL: 35, rR: 35, eyeYOff: -1,
      lidClipL: 0, lidClipR: 0, lidTiltL: 0, lidTiltR: 0, lidLineAlpha: 0,
      browYL: -38, browYR: -38, browTiltL: -0.10, browTiltR: -0.10, browArchL: -6.5, browArchR: -6.5, browW: 6.8,
      frownAlpha: 0, gloomAlpha: 0, blushAlpha: 0,
      gazeBiasX: 0, gazeBiasY: -1, happyWeight: 0, chevronWeight: 0,
    },
    focused: {
      rL: 31, rR: 31, eyeYOff: 2,
      lidClipL: 0.25, lidClipR: 0.25, lidTiltL: 0.30, lidTiltR: 0.30, lidLineAlpha: 0.72,
      browYL: -27, browYR: -27, browTiltL: 0.36, browTiltR: 0.36, browArchL: -1.5, browArchR: -1.5, browW: 7.8,
      frownAlpha: 0.22, gloomAlpha: 0, blushAlpha: 0,
      gazeBiasX: 0, gazeBiasY: 1, happyWeight: 0, chevronWeight: 0,
    },
    surprised: {
      rL: 21, rR: 21, eyeYOff: 0,
      lidClipL: 0, lidClipR: 0, lidTiltL: 0, lidTiltR: 0, lidLineAlpha: 0,
      browYL: -42, browYR: -42, browTiltL: 0, browTiltR: 0, browArchL: -10.5, browArchR: -10.5, browW: 7.4,
      frownAlpha: 0, gloomAlpha: 0, blushAlpha: 0,
      gazeBiasX: 0, gazeBiasY: 0, happyWeight: 0, chevronWeight: 0,
    },
    worried: {
      rL: 28, rR: 28, eyeYOff: 3,
      lidClipL: 0.18, lidClipR: 0.18, lidTiltL: -0.62, lidTiltR: -0.62, lidLineAlpha: 0.38,
      browYL: -32, browYR: -32, browTiltL: -0.84, browTiltR: -0.84, browArchL: 2.5, browArchR: 2.5, browW: 7.6,
      frownAlpha: 0.38, gloomAlpha: 0.18, blushAlpha: 0,
      gazeBiasX: 0, gazeBiasY: 3, happyWeight: 0, chevronWeight: 0,
    },
    sad: {
      rL: 31, rR: 31, eyeYOff: 10,
      lidClipL: 0.56, lidClipR: 0.56, lidTiltL: -0.42, lidTiltR: -0.42, lidLineAlpha: 0.96,
      browYL: -24, browYR: -24, browTiltL: -0.68, browTiltR: -0.68, browArchL: 2.2, browArchR: 2.2, browW: 6.4,
      frownAlpha: 0, gloomAlpha: 0.10, blushAlpha: 0.24,
      gazeBiasX: 0, gazeBiasY: 11, happyWeight: 0, chevronWeight: 0,
    },
    grudge: {
      rL: 33, rR: 33, eyeYOff: 4,
      lidClipL: 0.44, lidClipR: 0.44, lidTiltL: 1.0, lidTiltR: 1.0, lidLineAlpha: 1.0,
      browYL: -17, browYR: -17, browTiltL: 1.0, browTiltR: 1.0, browArchL: -3.0, browArchR: -3.0, browW: 10.4,
      frownAlpha: 1.0, gloomAlpha: 1.0, blushAlpha: 0,
      gazeBiasX: 0, gazeBiasY: 0, happyWeight: 0, chevronWeight: 0,
    },
    bored: {
      rL: 31, rR: 31, eyeYOff: 3,
      lidClipL: 0.48, lidClipR: 0.48, lidTiltL: 0, lidTiltR: 0, lidLineAlpha: 0.94,
      browYL: -22, browYR: -22, browTiltL: 0, browTiltR: 0, browArchL: 1.5, browArchR: 1.5, browW: 7.2,
      frownAlpha: 0, gloomAlpha: 0.16, blushAlpha: 0,
      gazeBiasX: -9, gazeBiasY: 3, happyWeight: 0, chevronWeight: 0,
    },
    thinking: {
      rL: 32, rR: 32, eyeYOff: 2,
      lidClipL: 0.35, lidClipR: 0.35, lidTiltL: 0, lidTiltR: 0, lidLineAlpha: 0.86,
      browYL: -28, browYR: -26, browTiltL: -0.06, browTiltR: 0.16, browArchL: -3.5, browArchR: -1.0, browW: 7.2,
      frownAlpha: 0, gloomAlpha: 0, blushAlpha: 0,
      gazeBiasX: 11, gazeBiasY: -2, happyWeight: 0, chevronWeight: 0,
    },
    confused: {
      rL: 33, rR: 26, eyeYOff: 1,
      lidClipL: 0, lidClipR: 0.12, lidTiltL: 0, lidTiltR: 0.22, lidLineAlpha: 0.24,
      browYL: -38, browYR: -28, browTiltL: -0.14, browTiltR: 0.42, browArchL: -9.0, browArchR: 1.0, browW: 7.8,
      frownAlpha: 0.15, gloomAlpha: 0, blushAlpha: 0,
      gazeBiasX: 2, gazeBiasY: 0, happyWeight: 0, chevronWeight: 0,
    },
    flustered: {
      rL: 31, rR: 31, eyeYOff: 1,
      lidClipL: 0.14, lidClipR: 0.14, lidTiltL: -0.18, lidTiltR: -0.18, lidLineAlpha: 0.32,
      browYL: -32, browYR: -32, browTiltL: -0.34, browTiltR: -0.34, browArchL: 0.5, browArchR: 0.5, browW: 6.8,
      frownAlpha: 0, gloomAlpha: 0, blushAlpha: 0.22,
      gazeBiasX: 9, gazeBiasY: 2, happyWeight: 0, chevronWeight: 0,
    },
  };

  const EXPR_KEYS = Object.keys(EXPRESSION_PRESETS.neutral);
  const expr = { ...EXPRESSION_PRESETS.neutral };
  let lastFaceSignature = '';
  let faceRedrawTimer = 0;

  // Talking mouth animation state (synced cleanly with typewriter speech!)
  let isTalking = false;
  let talkOpen = 0; // 0 = closed, 1 = open
  let talkPhase = 0;

  // Fluid Locomotion & Spring State (calm, unhurried pace matching her quiet persona)
  const targetPos = new THREE.Vector3(0, 0, 0);
  let isMoving = false;
  let onArriveCallback = null;
  let targetFacingY = 0;
  let lookAtPoint = null;
  let stuckTimer = 0;
  let lastDistToTarget = Infinity;

  const maxSpeed = 1.48;
  let velX = 0;
  let velZ = 0;
  let walkBlend = 0;
  let walkPhase = 0;
  let prevYaw = 0;
  let smoothTurnBank = 0;

  /**
   * Draws a smoothly interpolated hand-inked eyebrow directly from continuous expression parameters.
   */
  function drawBlendedEyebrow(ctx, cx, cy, r, params, isLeft, gazeX = 0, gazeY = 0) {
    const bx = cx + gazeX * 0.16;
    const by = cy + gazeY * 0.12;
    const ink = '#1c1c24';
    const s = isLeft ? 1 : -1;
    const browY = isLeft ? params.browYL : params.browYR;
    const browTilt = isLeft ? params.browTiltL : params.browTiltR;
    const browArch = isLeft ? params.browArchL : params.browArchR;

    // When angry glare is strong, the bold glare lid line itself acts as the fierce slashing brow!
    const glareMerge = Math.max(0, (params.lidTiltL * 0.5 + params.lidTiltR * 0.5) - 0.65) / 0.35;
    const separateAlpha = Math.max(0, 1 - glareMerge * params.lidLineAlpha);
    if (separateAlpha <= 0.03) return;

    const halfW = Math.max(26, r * 0.96);
    const baseY = by + browY;
    const tiltPx = browTilt * 11.5;
    const outerX = bx - s * halfW;
    const innerX = bx + s * (halfW * 0.90);
    const outerY = baseY + 4 - tiltPx;
    const innerY = baseY + 2 + tiltPx;
    const midX = bx + s * (halfW * 0.05);
    const midY = (outerY + innerY) * 0.5 + browArch;

    ctx.save();
    ctx.globalAlpha = separateAlpha;
    ctx.strokeStyle = ink;
    ctx.lineWidth = params.browW;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(outerX, outerY);
    ctx.quadraticCurveTo(midX, midY, innerX, innerY);
    ctx.stroke();
    ctx.restore();
  }

  /**
   * Draws a smoothly blended eye preserving the locked visual style:
   * - Pure solid round emerald-green eye (#238c52) with NO circle outline and NO white shine dot
   * - True Canvas clip() eyelids for crisp angry (\ /), focused, thinking, bored, worried, and sad gazes
   * - Smooth crossfade through eyelid squint into ^ ^ (happy) and > < (flustered)
   */
  function drawBlendedEye(ctx, cx, cy, params, isLeft, gx = 0, gy = 0, blinkAmt = 0) {
    const greenFill = '#238c52';
    const ink = '#1c1c24';
    const r = isLeft ? params.rL : params.rR;
    const lidClip = isLeft ? params.lidClipL : params.lidClipR;
    const lidTilt = isLeft ? params.lidTiltL : params.lidTiltR;
    const gazeScale = 1 - Math.min(0.65, Math.abs(lidTilt) * 0.4 + params.happyWeight * 0.8 + params.chevronWeight * 0.8);
    const ex = cx + params.gazeBiasX + gx * gazeScale;
    const ey = cy + params.eyeYOff + params.gazeBiasY + gy * gazeScale;

    // Smooth morph phase for ^ ^ (happy) or > < (flustered): 0..0.5 squints open eye shut, 0.5..1 forms stylized eye!
    const styleWeight = Math.max(params.happyWeight, params.chevronWeight);
    const styleSquint = Math.min(1, styleWeight * 2.0);
    const effClip = Math.min(1, Math.max(lidClip, styleSquint) + blinkAmt * (1 - Math.max(lidClip, styleSquint)));

    ctx.save();

    if (params.chevronWeight > 0.52 && params.chevronWeight >= params.happyWeight) {
      const k = Math.min(1, (params.chevronWeight - 0.52) / 0.48);
      const s = isLeft ? 1 : -1;
      const spreadY = 4 + 17 * k;
      ctx.strokeStyle = ink;
      ctx.lineWidth = 8.2 + 0.8 * k;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(cx - s * 25, cy - spreadY);
      ctx.lineTo(cx + s * 21, cy + 2);
      ctx.lineTo(cx - s * 25, cy + spreadY + 2);
      ctx.stroke();
      drawBlendedEyebrow(ctx, cx, cy, 32, params, isLeft, 0, 0);
      ctx.restore();
      return;
    }

    if (params.happyWeight > 0.52 && params.happyWeight > params.chevronWeight) {
      const k = Math.min(1, (params.happyWeight - 0.52) / 0.48);
      ctx.strokeStyle = ink;
      ctx.lineWidth = 8.2 + 0.8 * k;
      ctx.lineCap = 'round';
      ctx.beginPath();
      // Smoothly curves upward from a flat closed lid into the classic happy (^ ^) arc!
      const archLift = -4 + 26 * k;
      ctx.moveTo(cx - 26, cy + 4 + 2 * k);
      ctx.quadraticCurveTo(cx, cy + 4 - archLift, cx + 26, cy + 4 + 2 * k);
      ctx.stroke();
      drawBlendedEyebrow(ctx, cx, cy, 32, params, isLeft, 0, 0);
      ctx.restore();
      return;
    }

    // Closed eyelid line when blinking or fully closed
    if (effClip >= 0.93) {
      ctx.strokeStyle = ink;
      ctx.lineCap = 'round';
      const halfSpan = Math.max(26, r * 0.96);
      const tiltPx = lidTilt * 11;
      const yOuter = cy + 3 - tiltPx;
      const yInner = cy + 3 + tiltPx;
      const yLeft = isLeft ? yOuter : yInner;
      const yRight = isLeft ? yInner : yOuter;
      const sag = Math.abs(lidTilt) > 0.5 ? 0 : 4;
      ctx.lineWidth = 8.0 + Math.max(0, lidTilt) * 1.4;
      ctx.beginPath();
      ctx.moveTo(cx - halfSpan, yLeft);
      ctx.quadraticCurveTo(cx, (yLeft + yRight) * 0.5 + sag, cx + halfSpan, yRight);
      ctx.stroke();
      drawBlendedEyebrow(ctx, cx, cy, r, params, isLeft, gx, gy);
      ctx.restore();
      return;
    }

    // Open or partially lidded pure solid emerald green circle clipped cleanly with ctx.clip()!
    const x1 = ex - r * 1.22;
    const x2 = ex + r * 1.22;
    const lidCenterY = ey - r * 1.06 + effClip * (r * 2.02);
    const tiltSpan = lidTilt * r * 0.45 * (1 - blinkAmt * 0.45);
    const yOuter = lidCenterY - tiltSpan;
    const yInner = lidCenterY + tiltSpan;
    const yLeft = isLeft ? yOuter : yInner;
    const yRight = isLeft ? yInner : yOuter;
    const ctrlY = (yLeft + yRight) * 0.5 - Math.max(0, lidTilt) * 3.0;

    if (effClip > 0.02) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(x1 - 24, yLeft - 4);
      ctx.quadraticCurveTo(ex, ctrlY, x2 + 24, yRight - 4);
      ctx.lineTo(x2 + 24, ey + r * 2.6);
      ctx.lineTo(x1 - 24, ey + r * 2.6);
      ctx.closePath();
      ctx.clip();

      ctx.beginPath();
      ctx.arc(ex, ey, r, 0, Math.PI * 2);
      ctx.fillStyle = greenFill;
      ctx.fill();
      ctx.restore();

      // Eyelid ink crease (bold slashing brow line for grudge, clean horizontal lid for bored/thinking, soft for focused/worried)
      const lineAlpha = Math.max(params.lidLineAlpha, blinkAmt * 0.9);
      if (lineAlpha > 0.04) {
        ctx.save();
        ctx.globalAlpha = Math.min(1, lineAlpha);
        ctx.strokeStyle = ink;
        ctx.lineCap = 'round';
        ctx.lineWidth = 7.4 + Math.max(0, lidTilt) * 3.2;
        ctx.beginPath();
        ctx.moveTo(x1 + r * 0.06, yLeft);
        ctx.quadraticCurveTo(ex, ctrlY, x2 - r * 0.06, yRight);
        ctx.stroke();
        ctx.restore();
      }
    } else {
      // Pure solid round emerald green circle (NO circle border, NO white shine dot!)
      ctx.beginPath();
      ctx.arc(ex, ey, r, 0, Math.PI * 2);
      ctx.fillStyle = greenFill;
      ctx.fill();
    }

    drawBlendedEyebrow(ctx, cx, cy, r, params, isLeft, gx, gy);
    ctx.restore();
  }

  function drawFace(params, blinkAmt = 0, mouthOpen = 0, gx = 0, gy = 0, micro = 0) {
    const ctx = faceCtx;
    ctx.setTransform(0.5, 0, 0, 0.5, 0, 0);
    ctx.clearRect(0, 0, 512, 512);

    const ink = '#1c1c24';
    const leftEyeX = 174;
    const rightEyeX = 338;
    const eyeY = 276;

    // Smoothly interpolated upper-face brooding gloom shade (strong on grudge, faint on worried/bored/sad)
    if (params.gloomAlpha > 0.02) {
      const gloom = ctx.createLinearGradient(0, 170, 0, 294);
      gloom.addColorStop(0, `rgba(28, 28, 38, ${(0.22 * params.gloomAlpha).toFixed(3)})`);
      gloom.addColorStop(1, 'rgba(28, 28, 38, 0)');
      ctx.fillStyle = gloom;
      ctx.fillRect(0, 170, 512, 128);
    }

    // Minimalist cheek blush ONLY when blended from flustered/happy/sad (zero kawaii blush on calm/angry/focused/bored!)
    if (params.blushAlpha > 0.015) {
      ctx.fillStyle = `rgba(242, 148, 164, ${params.blushAlpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.ellipse(112, 326, 26, 11.5, 0, 0, Math.PI * 2);
      ctx.ellipse(400, 326, 26, 11.5, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Subtle organic micro-offset on brows/eyelids (gives alive microexpressions!)
    const activeParams =
      Math.abs(micro) > 0.001
        ? {
            ...params,
            browYL: params.browYL + micro * 1.4,
            browYR: params.browYR + micro * 1.4,
            lidClipL: Math.max(0, Math.min(0.9, params.lidClipL + micro * 0.025)),
            lidClipR: Math.max(0, Math.min(0.9, params.lidClipR + micro * 0.025)),
          }
        : params;

    drawBlendedEye(ctx, leftEyeX, eyeY, activeParams, true, gx, gy, blinkAmt);
    drawBlendedEye(ctx, rightEyeX, eyeY, activeParams, false, gx, gy, blinkAmt);

    // Smoothly blended center brow furrow lines (sharp on grudge, subtle anxious tension on worried/focused)
    if (params.frownAlpha > 0.04) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, params.frownAlpha);
      ctx.strokeStyle = ink;
      ctx.lineWidth = 4.6 + params.frownAlpha * 0.8;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(244, 266);
      ctx.lineTo(249, 282);
      ctx.moveTo(268, 266);
      ctx.lineTo(263, 282);
      ctx.stroke();
      ctx.restore();
    }

    // --- Animated Minimalist Mouth (ONLY visible while actively speaking; pure clean mouthless face when quiet!) ---
    if (mouthOpen > 0.12) {
      ctx.strokeStyle = ink;
      ctx.lineWidth = 6.5;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const mouthY = 344;
      const angryTension = Math.max(params.frownAlpha * 0.85, Math.max(0, params.lidTiltL));

      if (angryTension > 0.55 || mood === 'grudge') {
        // Tense downturned angry/frustrated mouth while speaking (never a cute round kawaii 'o'!)
        const w = 13 + mouthOpen * 6;
        const h = 3.5 + mouthOpen * 6.5;
        ctx.fillStyle = '#a84b58';
        ctx.beginPath();
        ctx.moveTo(256 - w, mouthY + 5);
        ctx.quadraticCurveTo(256, mouthY - h, 256 + w, mouthY + 5);
        ctx.quadraticCurveTo(256, mouthY + h * 0.45, 256 - w, mouthY + 5);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (mood === 'worried' || mood === 'sad') {
        // Small quivering slightly downturned worried/sad speaking mouth
        const rx = 6.5 + mouthOpen * 4.5;
        const ry = 2.8 + mouthOpen * 6.0;
        ctx.fillStyle = '#ba6474';
        ctx.beginPath();
        ctx.ellipse(256, mouthY + 3, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else if (mood === 'bored') {
        // Low-effort small flat speaking mouth
        const rx = 7 + mouthOpen * 4.2;
        const ry = 2.4 + mouthOpen * 4.5;
        ctx.fillStyle = '#c47482';
        ctx.beginPath();
        ctx.ellipse(256, mouthY + 2, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else {
        const rx = params.happyWeight > 0.4 ? 10.5 + mouthOpen * 7 : 7.5 + mouthOpen * 5.5;
        const ry = mood === 'surprised' ? 7 + mouthOpen * 10 : 3.5 + mouthOpen * 8.5;
        ctx.fillStyle = '#cf6f7e';
        ctx.beginPath();
        ctx.ellipse(256, mouthY, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    faceTexture.needsUpdate = true;
  }

  /**
   * Draws Moopy-style minimalist comic markers above/beside her head:
   * - 'cloud': empty scalloped white thought cloud with 2 trailing dots (silent thinking!)
   * - '!' | '!?': bold black hand-drawn exclamation / bewildered marker
   * - 'sweat': 3 tiny blue sweat drops (flustered/cringing!)
   * - 'heart': minimalist solid black ink heart (rare soft happiness!)
   */
  function showComicMarker(kind, duration = 2.6) {
    const ctx = emoteCtx;
    ctx.clearRect(0, 0, 256, 192);
    currentMarker = kind || null;
    if (!kind) {
      emoteTimer = 0;
      emoteTex.needsUpdate = true;
      return;
    }

    const ink = '#1c1c24';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (kind === 'cloud') {
      // Authentic empty scalloped white thought cloud + two tiny trailing bubbles!
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = ink;
      ctx.lineWidth = 6.5;

      // Trailing dots
      ctx.beginPath();
      ctx.arc(62, 166, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(82, 142, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Scalloped cloud puff silhouette
      ctx.beginPath();
      ctx.arc(98, 86, 30, Math.PI * 0.5, Math.PI * 1.45);
      ctx.arc(132, 60, 34, Math.PI * 1.05, Math.PI * 1.92);
      ctx.arc(178, 66, 30, Math.PI * 1.25, Math.PI * 0.25);
      ctx.arc(192, 96, 26, Math.PI * 1.65, Math.PI * 0.65);
      ctx.arc(146, 108, 30, 0, Math.PI * 0.95);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (kind === '!' || kind === '!?') {
      // Bold minimalist black comic exclamation / bewildered icon (no bubble frame!)
      ctx.fillStyle = ink;
      ctx.font = 'bold 104px "Space Mono", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(kind, 128, 98);
    } else if (kind === 'sweat') {
      // 3 cute hand-drawn light-blue sweat drops (from Moopy's flustered/surprised scenes!)
      ctx.fillStyle = '#8ec5f0';
      ctx.strokeStyle = ink;
      ctx.lineWidth = 5;
      const drops = [
        { x: 96, y: 74, s: 1.0, rot: -0.35 },
        { x: 142, y: 58, s: 0.85, rot: 0.05 },
        { x: 162, y: 102, s: 0.8, rot: 0.4 },
      ];
      for (const d of drops) {
        ctx.save();
        ctx.translate(d.x, d.y);
        ctx.rotate(d.rot);
        ctx.scale(d.s, d.s);
        ctx.beginPath();
        ctx.moveTo(0, -24);
        ctx.quadraticCurveTo(16, 4, 0, 20);
        ctx.quadraticCurveTo(-16, 4, 0, -24);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    } else if (kind === 'heart') {
      // Minimalist solid black ink heart (exact Moopy "I missed you." thumbnail heart!)
      ctx.fillStyle = ink;
      ctx.save();
      ctx.translate(128, 102);
      ctx.beginPath();
      ctx.moveTo(0, 32);
      ctx.bezierCurveTo(-44, 2, -46, -34, -20, -34);
      ctx.bezierCurveTo(-5, -34, 0, -18, 0, -14);
      ctx.bezierCurveTo(0, -18, 5, -34, 20, -34);
      ctx.bezierCurveTo(46, -34, 44, 2, 0, 32);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    } else if (kind === 'anger') {
      // Crisp minimalist anime/chibi comic anger vein mark (4 curved corners)
      ctx.strokeStyle = '#c94a52';
      ctx.lineWidth = 10;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.save();
      ctx.translate(132, 96);
      const arms = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ];
      for (const [sx, sy] of arms) {
        ctx.beginPath();
        ctx.moveTo(sx * 34, sy * 10);
        ctx.quadraticCurveTo(sx * 11, sy * 11, sx * 10, sy * 34);
        ctx.stroke();
      }
      ctx.restore();
    } else if (kind === 'note') {
      ctx.fillStyle = '#c86a82';
      ctx.font = 'bold 96px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('♪', 128, 98);
    }

    emoteTex.needsUpdate = true;
    emoteTimer = duration;
  }

  function setMood(newMood, triggerVisual = true) {
    mood = EXPRESSION_PRESETS[newMood] ? newMood : 'neutral';

    if (triggerVisual) {
      if (mood === 'happy') {
        hopTimer = 0.34;
        showComicMarker('heart', 2.4);
      } else if (mood === 'flustered') {
        showComicMarker('sweat', 2.4);
      } else if (mood === 'worried') {
        showComicMarker('sweat', 2.0);
      } else if (mood === 'surprised') {
        showComicMarker('!?', 2.0);
      } else if (mood === 'grudge') {
        showComicMarker('anger', 2.6);
      }
    }
  }

  function setHandsTucked(active) {
    handsTucked = Boolean(active);
  }

  function setTalking(active) {
    const next = Boolean(active);
    if (isTalking !== next) {
      isTalking = next;
      if (!isTalking) {
        talkOpen = 0;
        lastFaceSignature = '';
        drawFace(expr, blinkAmount, 0, eyeGazeX, eyeGazeY, 0);
      }
    }
  }

  function reachOut(options = {}) {
    // Targeted floating-hand poke/push/pick/place gesture synced to exact object or surface height!
    const { height = 'mid', targetY = null, hands = 'right', duration = 0.68 } = options;
    reachHeight = height;
    reachCustomY =
      typeof targetY === 'number' && Number.isFinite(targetY)
        ? Math.max(0.22, Math.min(1.62, targetY))
        : null;
    reachHands = hands;
    reachDuration = duration;
    reachTimer = duration;
  }

  function kickPose() {
    // Quick, cute boot kick forward when tapping/kicking a ball!
    kickTimer = 0.46;
    hopTimer = Math.max(hopTimer, 0.28);
  }

  function setHoldingItem(kind) {
    holdingItem = kind === 'ball' || kind === 'block' || kind === 'letter' ? kind : null;
    heldLetterMesh.visible = holdingItem === 'letter';
  }

  function setHoldingBall(active) {
    setHoldingItem(active ? 'ball' : null);
  }

  function setSitting(active, seatPose = null) {
    if (active && seatPose) {
      isSitting = true;
      sitSeatPose = { ...seatPose };
      isMoving = false;
      onArriveCallback = null;
      velX = 0;
      velZ = 0;
      lookAtPoint = null;
      targetFacingY = seatPose.yaw;
    } else if (isSitting) {
      const standX = sitSeatPose?.frontX ?? root.position.x;
      const standZ = sitSeatPose?.frontZ ?? root.position.z;
      isSitting = false;
      sitSeatPose = null;
      root.position.set(standX, 0, standZ);
    }
  }

  function setDrawing(active) {
    isDrawing = Boolean(active);
  }

  function setMusicAura(active) {
    musicAuraActive = Boolean(active);
    musicAuraGroup.visible = musicAuraActive;
    if (!musicAuraActive) {
      for (const a of auraSprites) {
        a.sprite.material.opacity = 0;
      }
    }
  }

  function getHoldAnchorWorldPos(outVec, customLocalY = null, customLocalZ = null) {
    bodyGroup.updateWorldMatrix(true, false);
    const defaultY = holdingItem === 'block' ? 0.64 : 0.62;
    const defaultZ = holdingItem === 'block' ? 0.56 : 0.45;
    outVec.set(
      0,
      typeof customLocalY === 'number' ? customLocalY : defaultY,
      typeof customLocalZ === 'number' ? customLocalZ : defaultZ
    );
    return bodyGroup.localToWorld(outVec);
  }

  function setWatchTarget(posOrNull) {
    if (!posOrNull) {
      watchTarget = null;
    } else {
      watchTarget = {
        x: posOrNull.x,
        y: typeof posOrNull.y === 'number' ? posOrNull.y : 0.4,
        z: posOrNull.z,
      };
    }
  }

  function waveHand() {
    // Raises right floating hand and waves happily to get your attention or say hi!
    waveTimer = 1.45;
  }

  function pointAt(worldPos, duration = 2.4) {
    if (!worldPos) {
      pointTimer = 0;
      pointTarget = null;
      return;
    }
    pointTarget = {
      x: Number(worldPos.x) || 0,
      y: typeof worldPos.y === 'number' ? worldPos.y : 0.65,
      z: Number(worldPos.z) || 0,
    };
    pointDuration = Math.max(0.8, duration);
    pointTimer = pointDuration;

    // Pick the hand on the side of the target relative to her current facing!
    const dx = pointTarget.x - root.position.x;
    const dz = pointTarget.z - root.position.z;
    const cosY = Math.cos(root.rotation.y);
    const sinY = Math.sin(root.rotation.y);
    const localX = dx * cosY - dz * sinY;
    pointHand = localX < -0.15 ? 'left' : 'right';

    // Turn gently toward the object so the pointing silhouette reads super clearly!
    lookAt(pointTarget.x, pointTarget.z);
    setWatchTarget(pointTarget);
  }

  function startleHop() {
    // Tiny startled hop back when an object unexpectedly moves/bounces!
    startleTimer = 0.44;
    showComicMarker('!', 1.8);
  }

  function hop() {
    // Playful little elastic hop right in place!
    hopTimer = 0.48;
  }

  function spin() {
    // Clean 360° playful twirl + little hop on command!
    spinTimer = 0.72;
    hopTimer = Math.max(hopTimer, 0.36);
  }

  function spinJoy() {
    // Playful happy twirl + hop when deeply moved!
    spinTimer = 0.72;
    hopTimer = 0.46;
    showComicMarker('heart', 2.4);
  }

  function curiousNod(side = null) {
    // Subtle inquisitive head nod + gentle side tilt while counting or inspecting!
    nodTimer = 0.78;
    nodSide = side !== null ? Math.sign(side) || 1 : Math.random() < 0.5 ? 1 : -1;
  }

  function setPeekingDown(active) {
    isPeekingDown = Boolean(active);
  }

  function setCrouching(active, duration = 0) {
    isCrouching = Boolean(active);
    crouchTimer = active && duration > 0 ? duration : 0;
  }

  function setRunning(active) {
    isRunning = Boolean(active);
    if (isRunning) {
      speedMultiplier = Math.max(speedMultiplier, 1.56);
    } else if (speedMultiplier > 1.35) {
      speedMultiplier = 1.0;
    }
  }

  function setSpeedMultiplier(mult = 1.0) {
    speedMultiplier = Math.max(0.45, Math.min(1.68, mult));
    if (speedMultiplier < 1.32) isRunning = false;
  }

  function glanceAt(gx, gy) {
    targetEyeGazeX = Math.max(-14, Math.min(14, gx));
    targetEyeGazeY = Math.max(-10, Math.min(10, gy));
    eyeGlanceTimer = 1.6;
  }

  function clampToPlatform(x, z) {
    const maxR = platformRadius - 1.05;
    const dist = Math.hypot(x, z);
    if (dist > maxR) {
      const s = maxR / dist;
      x *= s;
      z *= s;
    }
    for (const p of props) {
      if (p.isBall || p.isHeld) continue;
      const dx = x - p.x;
      const dz = z - p.z;
      const d = Math.hypot(dx, dz);
      const minD = p.radius + 0.42;
      if (d < minD) {
        const nx = d > 0.001 ? dx / d : 1;
        const nz = d > 0.001 ? dz / d : 0;
        x = p.x + nx * minD;
        z = p.z + nz * minD;
      }
    }
    return { x, z };
  }

  function walkTo(x, z, onArrive = null) {
    if (isSitting) setSitting(false);
    isDrawing = false;
    const clamped = clampToPlatform(x, z);
    targetPos.set(clamped.x, 0, clamped.z);
    isMoving = true;
    lookAtPoint = null;
    onArriveCallback = onArrive;
    stuckTimer = 0;
    lastDistToTarget = Infinity;
  }

  function stopMoving() {
    isMoving = false;
    onArriveCallback = null;
    stuckTimer = 0;
  }

  function lookAt(x, z) {
    lookAtPoint = { x, z };
    const dx = x - root.position.x;
    const dz = z - root.position.z;
    if (Math.hypot(dx, dz) > 0.05) {
      targetFacingY = Math.atan2(dx, dz);
    }
  }

  function lookAwayFrom(x, z) {
    // Turns dramatically sideways/away when sulking with a grudge!
    lookAtPoint = null;
    const dx = x - root.position.x;
    const dz = z - root.position.z;
    if (Math.hypot(dx, dz) > 0.05) {
      targetFacingY = Math.atan2(dx, dz) + 1.45;
    }
  }

  function lookAwayShyly(x, z) {
    // Subtle shy ~65° turn while emerald eyes still peek sideways back toward viewer!
    lookAtPoint = null;
    const dx = x - root.position.x;
    const dz = z - root.position.z;
    if (Math.hypot(dx, dz) > 0.05) {
      const side = Math.random() < 0.5 ? 1 : -1;
      targetFacingY = Math.atan2(dx, dz) + side * 1.12;
      glanceAt(-side * 11, 2);
    }
  }

  function getSpeechAnchorWorldPos(outVec) {
    outVec.set(root.position.x, root.position.y + 2.08, root.position.z);
    return outVec;
  }

  // Frame-rate independent exponential damping factor
  const damp = (lambda, dt) => 1 - Math.exp(-lambda * dt);

  function update(dt, t, cameraPos = null) {
    // Natural mood-aware blinking cycle (heavier slower blinks when bored, steadier when focused!)
    blinkTimer -= dt;
    if (blinkTimer <= 0) {
      if (isBlinking) {
        isBlinking = false;
        if (doubleBlinkQueued) {
          doubleBlinkQueued = false;
          blinkTimer = 0.14;
        } else {
          const baseInterval = mood === 'focused' ? 3.4 : mood === 'bored' ? 2.6 : 2.1;
          blinkTimer = baseInterval + Math.random() * 2.8;
        }
      } else {
        isBlinking = true;
        blinkTimer = mood === 'bored' ? 0.19 : mood === 'sad' ? 0.15 : 0.11;
        if (!doubleBlinkQueued && mood !== 'focused' && Math.random() < 0.22) {
          doubleBlinkQueued = true;
        }
      }
    }
    const targetBlink = isBlinking ? 1 : 0;
    const blinkRate = isBlinking ? (mood === 'bored' ? 16 : 28) : mood === 'bored' ? 12 : 22;
    blinkAmount += (targetBlink - blinkAmount) * damp(blinkRate, dt);
    if (blinkAmount < 0.004 && !isBlinking) blinkAmount = 0;

    // Smooth continuous interpolation (blending) between facial expression presets (snaps cleanly once settled -> 0 idle GPU uploads!)
    const targetPreset = EXPRESSION_PRESETS[mood] || EXPRESSION_PRESETS.neutral;
    const exprBlendRate = mood === 'surprised' ? 16.0 : mood === 'grudge' ? 13.0 : 9.5;
    const alpha = damp(exprBlendRate, dt);
    let exprSettling = false;
    for (const key of EXPR_KEYS) {
      const diff = targetPreset[key] - expr[key];
      if (Math.abs(diff) < 0.004) {
        expr[key] = targetPreset[key];
      } else {
        expr[key] += diff * alpha;
        exprSettling = true;
      }
    }

    // Subtle organic microexpressions (only active on tense/expressive moods to keep idle GPU upload cost zero!)
    let microSignal = 0;
    if (mood === 'worried') {
      microSignal = Math.sin(t * 6.5) * 0.42;
    } else if (mood === 'sad') {
      // Slow melancholic sigh / heavy eyelid droop micro-motion
      microSignal = Math.sin(t * 1.15) * 0.38;
    } else if (mood === 'grudge') {
      microSignal = Math.sin(t * 4.5) * 0.16;
    } else if (mood === 'bored') {
      microSignal = Math.sin(t * 0.9) * 0.30;
    }

    // Live 3D object/ball tracking vs autonomous eye glances!
    let watchHeadYaw = 0;
    let watchHeadPitch = 0;
    if (watchTarget) {
      const wdx = watchTarget.x - root.position.x;
      const wdz = watchTarget.z - root.position.z;
      const wDist = Math.hypot(wdx, wdz);
      if (wDist > 0.08) {
        const desiredYaw = Math.atan2(wdx, wdz);
        let relYaw = desiredYaw - root.rotation.y;
        while (relYaw > Math.PI) relYaw -= Math.PI * 2;
        while (relYaw < -Math.PI) relYaw += Math.PI * 2;

        // If standing still and watched object rolls wide off her side, turn body smoothly toward it!
        if (!isMoving && Math.abs(relYaw) > 0.52) {
          targetFacingY = desiredYaw;
        }
        watchHeadYaw = Math.max(-0.56, Math.min(0.56, relYaw * 0.78));
        const dy = watchTarget.y - (1.38 - crouchAmount * 0.20);
        const elev = Math.atan2(dy, Math.max(0.55, wDist));
        // Keep head pitch gentle (especially while walking!) so her hair & collar stay clean;
        // her emerald eyes carry the rest of the downward look!
        const maxDownPitch = isMoving ? 0.12 : 0.20;
        watchHeadPitch = Math.max(-0.20, Math.min(maxDownPitch, -elev * 0.36));

        targetEyeGazeX = Math.max(-15, Math.min(15, relYaw * 18));
        targetEyeGazeY = Math.max(-9, Math.min(11, -elev * 14));
      }
    } else if (isDrawing) {
      // Eyes follow her hand strokes across the easel canvas
      targetEyeGazeX = Math.sin(t * 4.5) * 4.5;
      targetEyeGazeY = -2 + Math.cos(t * 3.2) * 2.0;
    } else if (holdingItem === 'letter') {
      // Eyes scan down across the letter held in her hands
      targetEyeGazeX = Math.sin(t * 2.4) * 6;
      targetEyeGazeY = 8;
    } else if (isCrouching || crouchAmount > 0.28 || isPeekingDown) {
      // Looking down toward the floor / Tic-Tac-Toe board / low item
      targetEyeGazeX = Math.sin(t * 1.8) * 3.5;
      targetEyeGazeY = 9;
    } else if (holdingItem === 'block' || holdingItem === 'ball') {
      // Glances down toward the cube or ball she is carrying
      targetEyeGazeX = (root.rotation.y - prevYaw) * 18;
      targetEyeGazeY = 5.5;
    } else if (isMoving) {
      // Looks naturally ahead into her movement direction & turns!
      const dxMove = targetPos.x - root.position.x;
      const dzMove = targetPos.z - root.position.z;
      const moveYaw = Math.atan2(dxMove, dzMove);
      let relMoveYaw = moveYaw - root.rotation.y;
      while (relMoveYaw > Math.PI) relMoveYaw -= Math.PI * 2;
      while (relMoveYaw < -Math.PI) relMoveYaw += Math.PI * 2;
      targetEyeGazeX = Math.max(-12, Math.min(12, relMoveYaw * 16));
      targetEyeGazeY = runBlend > 0.3 ? -1 : 1.5;
    } else {
      // Ambient 3D gaze: when idle/sitting/thinking, actually glance at real 3D props in the scene or up at the camera!
      ambientGazeTimer -= dt;
      if (ambientGazeTimer <= 0) {
        ambientGazeTimer = mood === 'worried' ? 1.1 + Math.random() * 1.1 : 2.4 + Math.random() * 2.6;
        const roll = Math.random();
        if (cameraPos && roll < 0.36 && mood !== 'bored') {
          ambientGazeTarget = {
            x: cameraPos.x,
            y: Math.min(2.6, Math.max(1.3, cameraPos.y * 0.35)),
            z: cameraPos.z,
          };
        } else if (Array.isArray(props) && props.length > 0 && roll < 0.88) {
          // Prefer non-held props within a comfortable ±115° field of view
          const fovCandidates = [];
          for (const p of props) {
            if (!p || p.isHeld) continue;
            const pdx = p.x - root.position.x;
            const pdz = p.z - root.position.z;
            const pDist = Math.hypot(pdx, pdz);
            if (pDist < 0.35) continue;
            let rel = Math.atan2(pdx, pdz) - root.rotation.y;
            while (rel > Math.PI) rel -= Math.PI * 2;
            while (rel < -Math.PI) rel += Math.PI * 2;
            if (Math.abs(rel) <= 2.0) {
              fovCandidates.push({
                x: p.x,
                y: typeof p.touchHeight === 'number' ? p.touchHeight : p.isBlock ? 0.35 : 0.65,
                z: p.z,
              });
            }
          }
          if (fovCandidates.length > 0) {
            ambientGazeTarget = fovCandidates[Math.floor(Math.random() * fovCandidates.length)];
          } else {
            ambientGazeTarget = null;
          }
        } else {
          ambientGazeTarget = null;
        }
      }

      if (ambientGazeTarget && mood !== 'thinking') {
        const adx = ambientGazeTarget.x - root.position.x;
        const adz = ambientGazeTarget.z - root.position.z;
        const aDist = Math.hypot(adx, adz);
        if (aDist > 0.12) {
          let relYaw = Math.atan2(adx, adz) - root.rotation.y;
          while (relYaw > Math.PI) relYaw -= Math.PI * 2;
          while (relYaw < -Math.PI) relYaw += Math.PI * 2;
          const dy = ambientGazeTarget.y - (1.38 - crouchAmount * 0.24);
          const elev = Math.atan2(dy, Math.max(0.55, aDist));
          watchHeadYaw = Math.max(-0.42, Math.min(0.42, relYaw * 0.55));
          watchHeadPitch = Math.max(-0.20, Math.min(0.24, -elev * 0.45));
          targetEyeGazeX = Math.max(-14, Math.min(14, relYaw * 15));
          targetEyeGazeY = Math.max(-8, Math.min(10, -elev * 13));
        }
      } else {
        eyeGlanceTimer -= dt;
        if (eyeGlanceTimer <= 0) {
          if (mood === 'worried') {
            targetEyeGazeX = (Math.random() < 0.5 ? -1 : 1) * (5 + Math.random() * 7);
            targetEyeGazeY = 1 + Math.random() * 4;
          } else if (mood === 'bored') {
            targetEyeGazeX = -6 + Math.random() * 14;
            targetEyeGazeY = 2 + Math.random() * 4;
          } else if (mood === 'focused') {
            targetEyeGazeX = (Math.random() - 0.5) * 4;
            targetEyeGazeY = 0;
          } else if (mood === 'thinking') {
            targetEyeGazeX = (thinkTiltTarget >= 0 ? 1 : -1) * (6 + Math.random() * 6);
            targetEyeGazeY = -3 + Math.random() * 3;
          } else {
            targetEyeGazeX = 0;
            targetEyeGazeY = -1;
          }
          eyeGlanceTimer = mood === 'worried' ? 0.65 + Math.random() * 0.9 : 1.4 + Math.random() * 2.0;
        }
      }
    }

    eyeGazeX += (targetEyeGazeX - eyeGazeX) * damp(watchTarget ? 13 : 10, dt);
    eyeGazeY += (targetEyeGazeY - eyeGazeY) * damp(watchTarget ? 13 : 10, dt);

    // Smooth talking mouth lip-sync animation while speaking!
    if (isTalking) {
      talkPhase += dt * 19.5;
      const targetOpen = 0.25 + Math.abs(Math.sin(talkPhase)) * 0.75;
      talkOpen += (targetOpen - talkOpen) * damp(22, dt);
    } else if (talkOpen > 0.01) {
      talkOpen += (0 - talkOpen) * damp(20, dt);
    } else {
      talkOpen = 0;
    }

    // Throttled & quantized dirty-check: silky smooth morphs (~25Hz cap) with ZERO canvas/GPU uploads on steady frames!
    faceRedrawTimer += dt;
    const urgentFaceChange = isBlinking || blinkAmount > 0.02 || isTalking || exprSettling;
    const minFaceInterval = urgentFaceChange ? 0.036 : 0.12;
    if (faceRedrawTimer >= minFaceInterval) {
      const faceSignature = [
        Math.round(expr.rL * 2),
        Math.round(expr.rR * 2),
        Math.round(expr.lidClipL * 32),
        Math.round(expr.lidClipR * 32),
        Math.round(expr.lidTiltL * 20),
        Math.round(expr.lidTiltR * 20),
        Math.round(expr.browYL * 1.5),
        Math.round(expr.browYR * 1.5),
        Math.round(expr.browTiltL * 20),
        Math.round(expr.browTiltR * 20),
        Math.round(expr.happyWeight * 24),
        Math.round(expr.chevronWeight * 24),
        Math.round(expr.blushAlpha * 24),
        Math.round(expr.gloomAlpha * 20),
        Math.round(expr.frownAlpha * 20),
        Math.round(blinkAmount * 16),
        Math.round(talkOpen * 7),
        Math.round(eyeGazeX * 0.5),
        Math.round(eyeGazeY * 0.5),
        Math.round(microSignal * 4),
        mood,
      ].join(',');
      if (faceSignature !== lastFaceSignature) {
        lastFaceSignature = faceSignature;
        faceRedrawTimer = 0;
        drawFace(expr, blinkAmount, talkOpen, eyeGazeX, eyeGazeY, microSignal);
      }
    }

    // --- Silky Acceleration / Deceleration Locomotion + Smooth Obstacle Steering ---
    let desiredVx = 0;
    let desiredVz = 0;

    if (isMoving) {
      const dx = targetPos.x - root.position.x;
      const dz = targetPos.z - root.position.z;
      const dist = Math.hypot(dx, dz);

      if (dist < lastDistToTarget - 0.015) {
        lastDistToTarget = dist;
        stuckTimer = 0;
      } else {
        stuckTimer += dt;
      }

      if (dist < 0.08 || (dist < 0.52 && stuckTimer > 0.65) || stuckTimer > 2.4) {
        isMoving = false;
        isRunning = false;
        if (speedMultiplier > 1.32) speedMultiplier = 1.0;
        stuckTimer = 0;
        if (onArriveCallback) {
          const cb = onArriveCallback;
          onArriveCallback = null;
          cb();
        }
      } else {
        // Ease smoothly out of a jog as she nears her destination so she doesn't skid into objects!
        if (isRunning && dist < 1.35) {
          isRunning = false;
          speedMultiplier = 1.0;
        }
        let dirX = dx / dist;
        let dirZ = dz / dist;

        // Smooth tangential obstacle avoidance so she curves gracefully around props!
        for (const p of props) {
          if (p.isBall || p.isHeld) continue;
          const ox = p.x - root.position.x;
          const oz = p.z - root.position.z;
          const oDist = Math.hypot(ox, oz);
          const avoidR = p.radius + 0.88;
          if (oDist < avoidR && oDist > 0.01) {
            const forwardDot = (ox * dirX + oz * dirZ) / oDist;
            // Only steer around obstacles actually lying between her and her destination
            if (forwardDot > 0.12 && dist > oDist * 0.85) {
              const cross = dirX * oz - dirZ * ox;
              const sideSign = cross >= 0 ? -1 : 1;
              const perpX = -dirZ * sideSign;
              const perpZ = dirX * sideSign;
              const weight = Math.pow(1 - oDist / avoidR, 1.3) * 1.45;
              dirX += perpX * weight;
              dirZ += perpZ * weight;
            }
          }
        }
        const dirLen = Math.hypot(dirX, dirZ) || 1;
        dirX /= dirLen;
        dirZ /= dirLen;

        // Gentle arrival ramp-down so she glides smoothly to a soft halt
        const arrivalRadius = 0.95;
        const tSlow = Math.min(1, dist / arrivalRadius);
        const effMax = maxSpeed * speedMultiplier * (holdingItem ? 0.82 : 1.0);
        const easedSpeed = effMax * (tSlow * tSlow * (3 - 2 * tSlow) * 0.72 + tSlow * 0.28);
        desiredVx = dirX * easedSpeed;
        desiredVz = dirZ * easedSpeed;
      }
    } else if (lookAtPoint) {
      const dx = lookAtPoint.x - root.position.x;
      const dz = lookAtPoint.z - root.position.z;
      if (Math.hypot(dx, dz) > 0.05) {
        targetFacingY = Math.atan2(dx, dz);
      }
    }

    // Smoothly damp velocity vector (no sudden jerky starts or stops!)
    if (isSitting && sitSeatPose) {
      velX = 0;
      velZ = 0;
      root.position.x += (sitSeatPose.x - root.position.x) * damp(9.0, dt);
      root.position.y += (sitSeatPose.y - root.position.y) * damp(9.0, dt);
      root.position.z += (sitSeatPose.z - root.position.z) * damp(9.0, dt);
      targetFacingY = sitSeatPose.yaw;
    } else {
      const accelRate = isMoving ? 6.4 : 10.0;
      velX += (desiredVx - velX) * damp(accelRate, dt);
      velZ += (desiredVz - velZ) * damp(accelRate, dt);

      root.position.x += velX * dt;
      root.position.y += (0 - root.position.y) * damp(12.0, dt);
      root.position.z += velZ * dt;

      // Tight physical boundary against static props & resting blocks (matching slender dress radius!)
      for (const p of props) {
        if (p.isBall || p.isHeld) continue;
        const dx = root.position.x - p.x;
        const dz = root.position.z - p.z;
        const d = Math.hypot(dx, dz);
        const minD = p.radius + 0.40;
        if (d < minD && d > 0.001) {
          const push = (minD - d) * 0.65;
          root.position.x += (dx / d) * push;
          root.position.z += (dz / d) * push;
        }
      }
    }

    const speed = Math.hypot(velX, velZ);
    if (speed > 0.08) {
      targetFacingY = Math.atan2(velX, velZ);
    }

    // Smooth frame-independent yaw rotation + banking measurement
    let diff = targetFacingY - root.rotation.y;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    root.rotation.y += diff * damp(7.5, dt);

    const yawVel = dt > 0.0001 ? (root.rotation.y - prevYaw) / dt : 0;
    prevYaw = root.rotation.y;
    const clampedYawVel = Math.max(-4, Math.min(4, yawVel));
    smoothTurnBank += (clampedYawVel * -0.045 - smoothTurnBank) * damp(8.0, dt);

    // Continuous walkBlend, runBlend & continuous walkPhase (zero snap when starting or stopping!)
    const targetWalkBlend = Math.min(1, speed / (maxSpeed * 0.75));
    walkBlend += (targetWalkBlend - walkBlend) * damp(8.5, dt);
    const targetRunBlend =
      !isSitting && (isRunning || speedMultiplier >= 1.32) && speed > maxSpeed * 0.95 ? 1 : 0;
    runBlend += (targetRunBlend - runBlend) * damp(9.0, dt);
    walkPhase += (1.2 + speed * (4.9 + runBlend * 1.15)) * dt * (walkBlend > 0.01 ? 1 : 0);

    if (crouchTimer > 0) {
      crouchTimer = Math.max(0, crouchTimer - dt);
      if (crouchTimer === 0) isCrouching = false;
    }

    // --- Fluid Body Bounce, Lean, Sway & Squash-and-Stretch ---
    const breathSpeed =
      mood === 'sad'
        ? 1.15
        : mood === 'bored'
          ? 1.45
          : mood === 'worried'
            ? 2.85
            : mood === 'curious' || mood === 'happy'
              ? 2.45
              : 2.1;
    const breathY = Math.sin(t * breathSpeed) * (mood === 'sad' ? 0.022 : mood === 'bored' ? 0.018 : 0.014);
    const sadBounceScale = mood === 'sad' ? 0.62 : 1.0;
    const walkBounce = Math.abs(Math.sin(walkPhase)) * (0.082 + 0.072 * runBlend) * walkBlend * sadBounceScale;
    const walkSwayZ = Math.sin(walkPhase) * (0.062 + 0.032 * runBlend) * walkBlend * sadBounceScale;
    const forwardLeanX = (speed / maxSpeed) * 0.085 + runBlend * 0.11;

    let hopY = 0;
    let squashY = 1;
    let squashXZ = 1;

    if (hopTimer > 0) {
      hopTimer = Math.max(0, hopTimer - dt);
      const hp = 1 - hopTimer / 0.48;
      hopY = Math.sin(hp * Math.PI) * 0.30;
      const stretch = Math.sin(hp * Math.PI * 2) * 0.058;
      squashY = 1 + stretch;
      squashXZ = 1 - stretch * 0.5;
    }

    // Startled little hop & brief lean-back when an object moves unexpectedly!
    let startleLeanX = 0;
    if (startleTimer > 0) {
      startleTimer = Math.max(0, startleTimer - dt);
      const sp = 1 - startleTimer / 0.44;
      hopY = Math.max(hopY, Math.sin(sp * Math.PI) * 0.24);
      startleLeanX = -Math.sin(sp * Math.PI) * 0.16;
      squashY = 1 + Math.sin(sp * Math.PI) * 0.08;
      squashXZ = 1 - Math.sin(sp * Math.PI) * 0.04;
    }

    // Cute targeted hand reach curve (peaks cleanly around ~35% into duration = ~220ms!)
    let reachProgress = 0;
    if (reachTimer > 0) {
      reachTimer = Math.max(0, reachTimer - dt);
      const u = 1 - reachTimer / Math.max(0.1, reachDuration);
      // Asymmetric smooth ease: quick natural reach out, brief contact hold, gentle retract
      reachProgress = Math.sin(Math.pow(u, 0.78) * Math.PI);
      if (reachTimer === 0) {
        reachCustomY = null;
      }
    }

    // Quick cute boot kick curve!
    let kickProgress = 0;
    if (kickTimer > 0) {
      kickTimer = Math.max(0, kickTimer - dt);
      const ku = 1 - kickTimer / 0.46;
      kickProgress = Math.sin(Math.pow(ku, 0.72) * Math.PI);
    }

    // Happy joyful twirl spin!
    if (spinTimer > 0) {
      spinTimer = Math.max(0, spinTimer - dt);
      const sp = 1 - spinTimer / 0.72;
      const easedSpin = sp * sp * (3 - 2 * sp);
      bodyGroup.rotation.y = easedSpin * Math.PI * 2;
    } else {
      bodyGroup.rotation.y *= Math.exp(-12 * dt);
    }

    // Gentle subtle squash during walk bounce
    const walkStretch = (Math.abs(Math.sin(walkPhase)) - 0.5) * 0.035 * walkBlend;
    bodyGroup.scale.set(
      squashXZ - walkStretch * 0.5,
      squashY + walkStretch,
      squashXZ - walkStretch * 0.5
    );

    // Smooth crouch/kneel pose (triggered explicitly for floor Tic-Tac-Toe / admiring low objects, or automatically when reaching low!)
    const autoLowCrouch = !isSitting && reachHeight === 'low' ? reachProgress * 0.85 : 0;
    const targetCrouch = !isSitting && !isMoving ? Math.max(isCrouching ? 1 : 0, autoLowCrouch) : 0;
    crouchAmount += (targetCrouch - crouchAmount) * damp(10.5, dt);

    const peekLeanX = isPeekingDown ? 0.07 : 0;
    const reachLeanX =
      reachProgress * (reachHeight === 'low' ? 0.08 : reachHeight === 'mid' ? 0.08 : -0.04);
    const crouchLeanX = crouchAmount * 0.14;
    const sadLeanX = mood === 'sad' && !isSitting ? 0.085 : 0;
    const sadSlumpY = mood === 'sad' && !isSitting ? -0.045 : 0;
    const kickLeanX = -kickProgress * 0.09;
    const crouchY = -crouchAmount * 0.20;

    const sitSwayZ = isSitting ? Math.sin(t * 1.45) * 0.032 : 0;
    const totalBodyLeanX = Math.max(-0.14, Math.min(0.24, forwardLeanX + startleLeanX + peekLeanX + reachLeanX + crouchLeanX + sadLeanX + kickLeanX));
    bodyGroup.position.y += (breathY + walkBounce + hopY + crouchY + sadSlumpY - bodyGroup.position.y) * damp(16, dt);
    bodyGroup.rotation.x += (totalBodyLeanX - bodyGroup.rotation.x) * damp(11, dt);
    bodyGroup.rotation.z += (walkSwayZ + smoothTurnBank + sitSwayZ - bodyGroup.rotation.z) * damp(10, dt);

    // Stepping little boots (+ energetic jog stride & lift + cute forward kick on right boot / seated dangle!)
    const footStride = Math.sin(walkPhase) * (0.10 + 0.065 * runBlend) * walkBlend;
    const leftLift = Math.max(0, Math.sin(walkPhase)) * (0.038 + 0.036 * runBlend) * walkBlend;
    const rightLift = Math.max(0, -Math.sin(walkPhase)) * (0.038 + 0.036 * runBlend) * walkBlend;
    const sitFootZ = isSitting ? 0.24 : 0;
    const sitFootY = isSitting ? -0.025 : 0;
    const sitSwingL = isSitting ? Math.sin(t * 2.1) * 0.028 : 0;
    const sitSwingR = isSitting ? Math.sin(t * 2.1 + Math.PI) * 0.028 : 0;
    leftFoot.position.z += (0.03 + footStride + sitFootZ + sitSwingL - leftFoot.position.z) * damp(14, dt);
    rightFoot.position.z += (0.03 - footStride + sitFootZ + sitSwingR + kickProgress * 0.26 - rightFoot.position.z) * damp(18, dt);
    leftFoot.position.y += (0.058 + leftLift + sitFootY - leftFoot.position.y) * damp(14, dt);
    rightFoot.position.y += (0.058 + rightLift + sitFootY + kickProgress * 0.11 - rightFoot.position.y) * damp(18, dt);

    // Occasional thoughtful head tilt when thinking, curious, or quietly idling
    if (!isMoving && (mood === 'thinking' || mood === 'curious' || mood === 'neutral')) {
      thinkTiltTimer -= dt;
      if (thinkTiltTimer <= 0) {
        if (mood === 'thinking') {
          // Strong, unmistakable inquisitive head tilt while thinking!
          thinkTiltTarget = Math.random() < 0.78 ? (Math.random() < 0.5 ? 1 : -1) * (0.20 + Math.random() * 0.06) : 0;
          thinkTiltTimer = 2.0 + Math.random() * 2.2;
        } else if (mood === 'curious') {
          thinkTiltTarget = Math.random() < 0.55 ? (Math.random() < 0.5 ? 1 : -1) * 0.16 : 0;
          thinkTiltTimer = 2.4 + Math.random() * 2.4;
        } else {
          // Rare subtle pensive head tilt when standing calmly
          thinkTiltTarget = Math.random() < 0.28 ? (Math.random() < 0.5 ? 1 : -1) * 0.14 : 0;
          thinkTiltTimer = 3.2 + Math.random() * 3.2;
        }
      }
    } else {
      thinkTiltTarget = 0;
    }

    // --- Fluid Head Tilt, Micro-Sway & Live Object Tracking ---
    let targetHeadZ = Math.sin(t * 1.3) * 0.022 + thinkTiltTarget;
    let targetHeadX =
      Math.sin(t * 1.9) * 0.015 +
      watchHeadPitch +
      (holdingItem === 'letter' ? 0.11 : holdingItem ? 0.05 : 0);
    let targetHeadY = clampedYawVel * 0.08 + watchHeadYaw;

    if (isPeekingDown) {
      targetHeadX += 0.10;
      targetHeadZ += Math.sin(t * 2.1) * 0.05;
    } else if (mood === 'grudge') {
      // Intense lowered angry glare posture
      targetHeadX += 0.11;
      targetHeadZ = 0;
    } else if (mood === 'flustered') {
      targetHeadZ -= 0.06;
      targetHeadX += 0.03;
    } else if (mood === 'surprised') {
      targetHeadX -= 0.08;
    } else if (mood === 'sad') {
      // Gently tucked head looking down toward the floor (matching reference posture)
      targetHeadX += 0.18;
      targetHeadZ = Math.sin(t * 0.85) * 0.025;
    } else if (mood === 'worried') {
      targetHeadX += 0.12;
      targetHeadZ -= 0.08 + Math.sin(t * 4.2) * 0.02;
    } else if (mood === 'focused') {
      targetHeadX += 0.09;
      targetHeadZ += 0.02;
    } else if (mood === 'bored') {
      targetHeadX += 0.08;
      targetHeadZ -= 0.14;
    } else if (mood === 'happy') {
      targetHeadZ += 0.12;
    } else if (mood === 'curious') {
      targetHeadZ += 0.12;
    } else if (mood === 'confused') {
      targetHeadZ -= 0.16;
    } else if (mood === 'thinking') {
      targetHeadX += 0.05;
      targetHeadZ += 0.06;
    }

    if (isTalking) {
      targetHeadX += Math.sin(t * 11) * 0.025;
    }

    if (nodTimer > 0) {
      nodTimer = Math.max(0, nodTimer - dt);
      const np = 1 - nodTimer / 0.78;
      targetHeadX += Math.sin(np * Math.PI) * 0.14;
      targetHeadZ += Math.sin(np * Math.PI) * 0.11 * nodSide;
    }

    // Final safety clamp on head pitch so hair never clips into collar/neck
    targetHeadX = Math.max(-0.22, Math.min(0.24, targetHeadX));
    headGroup.rotation.z += (targetHeadZ - headGroup.rotation.z) * damp(6.5, dt);
    headGroup.rotation.x += (targetHeadX - headGroup.rotation.x) * damp(7.0, dt);
    headGroup.rotation.y += (targetHeadY - headGroup.rotation.y) * damp(8.0, dt);

    // Friendly floating-hand wave gesture
    let waveLiftR = 0;
    let waveSwayR = 0;
    if (waveTimer > 0) {
      waveTimer = Math.max(0, waveTimer - dt);
      const wp = Math.sin(Math.min(1, waveTimer * 2.5) * Math.PI * 0.5);
      waveLiftR = 0.40 * wp;
      waveSwayR = Math.sin(t * 13) * 0.13 * wp;
    }

    // --- Authentic Moopy Floating Hand Poses (Mood + Ball/Block Cradling + Height-Targeted Reach!) ---
    let handBaseY = 0.50;
    let handBaseX = 0.50;
    let handBaseZ = 0.10;

    if (holdingItem === 'block') {
      // Grips the left & right side faces of the 0.46m cube cleanly in front of her cloak!
      handBaseY = 0.64;
      handBaseX = 0.295;
      handBaseZ = 0.56;
    } else if (holdingItem === 'ball') {
      // Cradles the ball cleanly right in front of her chest between both floating hands!
      handBaseY = 0.62;
      handBaseX = 0.23;
      handBaseZ = 0.44;
    } else if (holdingItem === 'letter') {
      // Holds the small paper letter open cleanly in front of her chest (exact Ep 5 reading pose!)
      handBaseY = 0.71;
      handBaseX = 0.20;
      handBaseZ = 0.43;
    } else if (isSitting) {
      // Calm seated pose resting hands lightly near her lap
      handBaseY = 0.56;
      handBaseX = 0.34;
      handBaseZ = 0.26;
    } else if (mood === 'happy') {
      handBaseY = 0.96;
      handBaseX = 0.36;
      handBaseZ = 0.24;
    } else if (mood === 'surprised') {
      handBaseY = 0.90;
      handBaseX = 0.64;
      handBaseZ = 0.16;
    } else if (mood === 'flustered' || handsTucked || mood === 'thinking') {
      handBaseY = 0.78;
      handBaseX = 0.26;
      handBaseZ = 0.30;
    } else if (mood === 'sad') {
      // Hands hang very low right beside the bottom hem of her cloak (matching reference pose!)
      handBaseY = 0.22;
      handBaseX = 0.44;
      handBaseZ = 0.18;
    } else if (mood === 'grudge') {
      // Tense stiff hands held firmly at sides/slightly forward when angry
      handBaseY = 0.43;
      handBaseX = 0.55;
      handBaseZ = 0.16;
    } else if (mood === 'worried') {
      // Slightly raised nervous hands drawn closer to chest
      handBaseY = 0.68;
      handBaseX = 0.34;
      handBaseZ = 0.26;
    } else if (mood === 'focused') {
      // Steady poised hands ready to act/balance
      handBaseY = 0.58;
      handBaseX = 0.42;
      handBaseZ = 0.22;
    } else if (mood === 'bored') {
      // Low droopy relaxed hands
      handBaseY = 0.36;
      handBaseX = 0.46;
      handBaseZ = 0.06;
    }

    const isHolding = Boolean(holdingItem);
    const handSwing = isHolding ? 0 : Math.sin(walkPhase) * (0.14 + 0.10 * runBlend) * walkBlend;
    if (!isHolding && crouchAmount > 0.05) {
      handBaseY -= crouchAmount * 0.18;
      handBaseZ += crouchAmount * 0.14;
    }
    const floatAmp = isHolding ? 0.010 : mood === 'sad' ? 0.006 : mood === 'grudge' || mood === 'focused' ? 0.008 : 0.028;
    const handFloatL = Math.sin(t * 2.3) * floatAmp;
    const handFloatR = Math.sin(t * 2.3 + 1.0) * floatAmp;
    const turnTrailZ = isHolding ? 0 : clampedYawVel * 0.032;
    const speedLagZ = isHolding ? 0 : -(speed / maxSpeed) * 0.055;

    // Height-targeted reach offsets for right hand (or both hands!) with exact surface Y support!
    const reachTargetY =
      reachCustomY !== null
        ? reachCustomY
        : reachHeight === 'high'
          ? 1.08
          : reachHeight === 'low'
            ? 0.26
            : 0.74;
    const reachL = reachHands === 'both' ? reachProgress : 0;
    const reachR = reachProgress;

    // Lively right-hand sketching stroke motion reaching cleanly onto the easel paper
    const drawOffsetX = isDrawing ? Math.sin(t * 8.2) * 0.14 - 0.24 : 0;
    const drawOffsetY = isDrawing ? Math.cos(t * 5.4) * 0.12 + 0.48 : 0;
    const drawOffsetZ = isDrawing ? 0.64 + Math.sin(t * 11.0) * 0.03 : 0;

    // Exact 3D directional pointing gesture ("tá bem ali!")
    let pointBlend = 0;
    let pointLocalX = 0;
    let pointLocalY = 0.72;
    let pointLocalZ = 0.68;
    if (pointTimer > 0 && pointTarget && !isHolding) {
      pointTimer = Math.max(0, pointTimer - dt);
      const u = 1 - pointTimer / Math.max(0.1, pointDuration);
      // Fast rise, steady hold, smooth ease back down
      pointBlend = u < 0.14 ? u / 0.14 : u > 0.84 ? (1 - u) / 0.16 : 1;
      const dx = pointTarget.x - root.position.x;
      const dy = pointTarget.y - (root.position.y + 0.62);
      const dz = pointTarget.z - root.position.z;
      const cosY = Math.cos(-root.rotation.y);
      const sinY = Math.sin(-root.rotation.y);
      const lx = dx * cosY + dz * sinY;
      const lz = -dx * sinY + dz * cosY;
      const len = Math.hypot(lx, dy, lz) || 1;
      const pulse = Math.sin(t * 5.5) * 0.055;
      const reachDist = 0.88 + pulse;
      pointLocalX = (lx / len) * reachDist + (pointHand === 'right' ? 0.18 : -0.18);
      pointLocalY = Math.max(0.30, Math.min(1.38, 0.68 + (dy / len) * reachDist));
      pointLocalZ = (lz / len) * reachDist + 0.10;

      // Position and orient the minimalist ink pointing cue straight from her pointing hand toward the target!
      pointCueGroup.visible = true;
      pointCueMat.opacity = 0.88 * pointBlend;
      pointCueGroup.position.set(pointLocalX, pointLocalY, pointLocalZ);
      pointCueGroup.lookAt(pointTarget.x, pointTarget.y, pointTarget.z);
      if (pointTimer === 0) {
        pointTarget = null;
        pointCueGroup.visible = false;
      }
    } else if (pointCueGroup.visible) {
      pointCueGroup.visible = false;
    }

    let targetLX =
      -THREE.MathUtils.lerp(handBaseX, 0.24, reachL) - kickProgress * 0.14;
    let targetRX =
      THREE.MathUtils.lerp(handBaseX, reachHands === 'both' ? 0.24 : 0.12, reachR) +
      waveSwayR +
      drawOffsetX +
      kickProgress * 0.14;
    let targetLY =
      THREE.MathUtils.lerp(handBaseY + handFloatL, reachTargetY, reachL) + kickProgress * 0.16;
    let targetRY =
      THREE.MathUtils.lerp(handBaseY + handFloatR, reachTargetY, reachR) +
      waveLiftR +
      drawOffsetY +
      kickProgress * 0.16;
    let targetLZ =
      handBaseZ + handSwing + speedLagZ + turnTrailZ + reachL * 0.44;
    let targetRZ =
      handBaseZ - handSwing + speedLagZ - turnTrailZ + reachR * 0.46 + drawOffsetZ + (waveTimer > 0 ? 0.12 : 0);

    if (pointBlend > 0.01) {
      if (pointHand === 'left') {
        targetLX = THREE.MathUtils.lerp(targetLX, pointLocalX, pointBlend);
        targetLY = THREE.MathUtils.lerp(targetLY, pointLocalY, pointBlend);
        targetLZ = THREE.MathUtils.lerp(targetLZ, pointLocalZ, pointBlend);
      } else {
        targetRX = THREE.MathUtils.lerp(targetRX, pointLocalX, pointBlend);
        targetRY = THREE.MathUtils.lerp(targetRY, pointLocalY, pointBlend);
        targetRZ = THREE.MathUtils.lerp(targetRZ, pointLocalZ, pointBlend);
      }
    }

    const handDamp = isHolding || reachProgress > 0.05 || isDrawing ? 14.0 : 8.2;
    leftHand.position.x += (targetLX - leftHand.position.x) * damp(handDamp, dt);
    rightHand.position.x += (targetRX - rightHand.position.x) * damp(handDamp, dt);
    leftHand.position.y += (targetLY - leftHand.position.y) * damp(handDamp, dt);
    rightHand.position.y += (targetRY - rightHand.position.y) * damp(handDamp, dt);
    leftHand.position.z += (targetLZ - leftHand.position.z) * damp(handDamp, dt);
    rightHand.position.z += (targetRZ - rightHand.position.z) * damp(handDamp, dt);

    // Subtle shadow scaling when hopping or seated
    const shadowScale = isSitting ? 0.01 : 1 - hopY * 0.45;
    shadowMesh.scale.setScalar(shadowScale);

    // Gentle floating hearts & music notes around her while listening to the music box
    if (musicAuraActive) {
      for (const item of auraSprites) {
        const cycle = ((t * item.speed + item.phase) % 2.4) / 2.4;
        const angle = item.phase + t * 0.55;
        item.sprite.position.set(
          Math.cos(angle) * item.radius,
          1.45 + cycle * 0.72,
          Math.sin(angle) * item.radius * 0.55
        );
        const fade = Math.sin(cycle * Math.PI);
        item.sprite.material.opacity = fade * 0.85;
      }
    }

    // Comic marker / thought cloud gentle float & fade
    if (emoteTimer > 0) {
      emoteTimer = Math.max(0, emoteTimer - dt);
      emoteSprite.material.opacity = Math.min(1, emoteTimer * 2.0);
      emoteSprite.position.y =
        (currentMarker === 'cloud' ? 1.98 : 1.92) + Math.sin(t * 3.8) * 0.035;
    } else {
      emoteSprite.material.opacity = 0;
      currentMarker = null;
    }
  }

  // Initial face render
  drawFace(expr, 0, 0, 0, 0, 0);

  return {
    root,
    walkTo,
    stopMoving,
    lookAt,
    lookAwayFrom,
    lookAwayShyly,
    setMood,
    showComicMarker,
    setHandsTucked,
    setHoldingItem,
    setHoldingBall,
    setSitting,
    setDrawing,
    setMusicAura,
    getHoldAnchorWorldPos,
    setWatchTarget,
    setTalking,
    reachOut,
    kickPose,
    hop,
    spin,
    waveHand,
    pointAt,
    startleHop,
    spinJoy,
    curiousNod,
    setPeekingDown,
    setCrouching,
    setRunning,
    setSpeedMultiplier,
    glanceAt,
    getMood: () => mood,
    getYaw: () => root.rotation.y,
    isMoving: () => isMoving,
    isSitting: () => isSitting,
    isCrouching: () => isCrouching || crouchAmount > 0.25,
    isRunning: () => isRunning || runBlend > 0.35,
    isDrawing: () => isDrawing,
    isHoldingBall: () => holdingItem === 'ball',
    isHoldingItem: () => Boolean(holdingItem),
    getPosition: () => root.position,
    getSpeechAnchorWorldPos,
    update,
  };
}
