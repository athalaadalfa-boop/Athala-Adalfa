import * as THREE from 'three';
import {
  CameraViewMode,
  CharacterCustomization,
  FootwearStyleId,
  HairStyleId,
  LowerStyleId,
  UpperStyleId,
  getHairColorPreset,
  getLowerColorPreset,
  getSkinPreset,
  getUpperColorPreset,
} from './characterConfig';
import {
  createAtlantaScriptTexture,
  createDistressedDenimTextures,
  createFoldedClothTextures,
  createFootShadowTexture,
  createHairGrainBump,
  createRibbedKnitBump,
  createStreetTeeGraphicTexture,
  createVarsityPatchTexture,
  paintArtistFaceCanvas,
} from './characterTextures';
import {
  type ClothSleeveProfile,
  createWeightedKangarooPouchGeometry,
  createWeightedPantLegGeometry,
  createWeightedSleeveGeometry,
  createWeightedTorsoGeometry,
} from './clothGeometry';
import { damp, type PlayerState } from './physics';
import type { ProceduralAnimState } from './proceduralAnimation';
import type { WeaponVisualState } from './WeaponM4A1';

// Pre-allocated zero-GC scratch math objects for 2-bone analytic arm IK
const _ikDir = new THREE.Vector3();
const _ikPolePerp = new THREE.Vector3();
const _ikElbow = new THREE.Vector3();
const _ikX = new THREE.Vector3();
const _ikY = new THREE.Vector3();
const _ikZ = new THREE.Vector3();
const _ikMat = new THREE.Matrix4();
const _ikInvUpperQuat = new THREE.Quaternion();
const _ikForeDir = new THREE.Vector3();
const _ikDorsalLocal = new THREE.Vector3();
const _ikShoulder = new THREE.Vector3();
const _ikTarget = new THREE.Vector3();
const _ikPole = new THREE.Vector3();
const _ikDorsal = new THREE.Vector3();
const _tpGripLocal = new THREE.Vector3();
const _tpRailLocal = new THREE.Vector3();
const _tpGripInTorso = new THREE.Vector3();
const _tpRailInTorso = new THREE.Vector3();

const ARM_UPPER_LEN = 0.23;
const ARM_FORE_LEN = 0.295;

/**
 * Exact zero-GC 2-bone analytic IK solver aligning `arm.root` (shoulder->elbow)
 * and `arm.forearm` (elbow->wrist) so the customized wrist/hand lands squarely
 * on any weapon grip anchor while preserving dorsal orientation (watch & rings visible!).
 */
function solveTwoBoneArmIK(
  arm: ArmRig,
  shoulderPos: THREE.Vector3,
  wristTarget: THREE.Vector3,
  poleDir: THREE.Vector3,
  dorsalHint: THREE.Vector3,
  handRotX: number,
  handRotY: number,
  handRotZ: number,
): void {
  _ikDir.subVectors(wristTarget, shoulderPos);
  const rawDist = _ikDir.length();
  const maxReach = ARM_UPPER_LEN + ARM_FORE_LEN - 0.004;
  const minReach = 0.09;
  const dist = rawDist < minReach ? minReach : rawDist > maxReach ? maxReach : rawDist;
  if (rawDist > 1e-5) {
    _ikDir.multiplyScalar(1 / rawDist);
  } else {
    _ikDir.set(0, -1, 0);
  }

  // Orthogonalize elbow bend pole direction against shoulder->wrist axis
  const poleDot = poleDir.dot(_ikDir);
  _ikPolePerp.copy(poleDir).addScaledVector(_ikDir, -poleDot);
  if (_ikPolePerp.lengthSq() < 1e-6) {
    _ikPolePerp.set(0, -1, 0);
  } else {
    _ikPolePerp.normalize();
  }

  // Law of cosines for exact elbow joint position
  const cosA = THREE.MathUtils.clamp(
    (ARM_UPPER_LEN * ARM_UPPER_LEN + dist * dist - ARM_FORE_LEN * ARM_FORE_LEN) /
      (2 * ARM_UPPER_LEN * dist),
    -1,
    1,
  );
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
  _ikElbow
    .copy(shoulderPos)
    .addScaledVector(_ikDir, ARM_UPPER_LEN * cosA)
    .addScaledVector(_ikPolePerp, ARM_UPPER_LEN * sinA);

  // 1. Orient upper arm so local -Y points from shoulder -> elbow
  _ikY.subVectors(shoulderPos, _ikElbow).normalize();
  const dDotU = dorsalHint.dot(_ikY);
  _ikZ.copy(dorsalHint).addScaledVector(_ikY, -dDotU);
  if (_ikZ.lengthSq() < 1e-6) {
    _ikZ.set(0, 0, 1);
  } else {
    _ikZ.normalize();
  }
  _ikX.crossVectors(_ikY, _ikZ).normalize();
  _ikZ.crossVectors(_ikX, _ikY).normalize();
  _ikMat.makeBasis(_ikX, _ikY, _ikZ);

  arm.root.position.copy(shoulderPos);
  arm.root.quaternion.setFromRotationMatrix(_ikMat);

  // 2. Orient forearm inside upper-arm local space so local -Y points elbow -> wrist
  _ikInvUpperQuat.copy(arm.root.quaternion).invert();
  _ikForeDir.subVectors(wristTarget, _ikElbow).normalize().applyQuaternion(_ikInvUpperQuat);
  _ikY.copy(_ikForeDir).negate();

  _ikDorsalLocal.copy(dorsalHint).normalize().applyQuaternion(_ikInvUpperQuat);
  const dDotF = _ikDorsalLocal.dot(_ikY);
  _ikZ.copy(_ikDorsalLocal).addScaledVector(_ikY, -dDotF);
  if (_ikZ.lengthSq() < 1e-6) {
    _ikZ.set(0, 0, 1);
  } else {
    _ikZ.normalize();
  }
  _ikX.crossVectors(_ikY, _ikZ).normalize();
  _ikZ.crossVectors(_ikX, _ikY).normalize();
  _ikMat.makeBasis(_ikX, _ikY, _ikZ);
  arm.forearm.quaternion.setFromRotationMatrix(_ikMat);

  // 3. Natural wrist angle wrapping the grip
  arm.hand.rotation.set(handRotX, handRotY, handRotZ);
}

/**
 * Evaluates a chiseled, athletic stylized human head surface from unit direction (ux, uy, uz).
 * Sculpted brow ridge, subtle eye socket recess, projecting nose bridge/tip, defined cheekbones,
 * and angular masculine jawline (zero round egg/Mii look!).
 */
function evalSculptedHeadPoint(
  ux: number,
  uy: number,
  uz: number,
  out: [number, number, number],
): void {
  const baseR = 0.114;
  let x = ux * baseR * 0.96;
  let y = uy * baseR * 1.24;
  let z = uz * baseR * 1.06;

  // Slightly flatter temples & wider cranium back
  if (uy > 0.1 && Math.abs(ux) > 0.65) {
    x *= 0.96;
  }

  // Sculpted angular cheekbones
  if (uy > -0.16 && uy < 0.12 && uz > 0.22) {
    const cheek = Math.exp(-Math.pow((uy + 0.02) / 0.13, 2)) * Math.max(0, uz - 0.22);
    x *= 1 + cheek * 0.065;
    z += cheek * 0.005;
  }

  // Subtle anatomical brow ridge above eyes
  if (uy > 0.14 && uy < 0.34 && uz > 0.62) {
    const brow = Math.exp(-Math.pow((uy - 0.23) / 0.08, 2)) * Math.max(0, uz - 0.62);
    z += brow * 0.012;
  }

  // Subtle orbital eye socket recess (adds realistic graphic-novel shadow depth)
  if (uy > -0.02 && uy < 0.18 && uz > 0.72) {
    const eyeBand = Math.exp(-Math.pow((uy - 0.09) / 0.07, 2));
    const eyeX =
      Math.exp(-Math.pow((Math.abs(ux) - 0.33) / 0.13, 2)) * Math.max(0, uz - 0.72);
    z -= eyeBand * eyeX * 0.009;
  }

  // Integrated sculpted 3D nose bridge & projecting tip (aligned with face UV noseY = 0.558!)
  if (uz > 0.78 && Math.abs(ux) < 0.18 && uy > -0.28 && uy < 0.16) {
    const nx = Math.exp(-Math.pow(ux / 0.085, 2));
    const ny = Math.exp(-Math.pow((uy + 0.14) / 0.12, 2));
    const bridge = Math.exp(-Math.pow((uy - 0.01) / 0.14, 2)) * 0.55;
    z += nx * (ny * 0.017 + bridge * 0.008) * Math.max(0, uz - 0.78) * 4.2;
  }

  // Subtle sculpted lip volume around mouth (uy ~ -0.39)
  if (uz > 0.74 && Math.abs(ux) < 0.24 && uy > -0.52 && uy < -0.26) {
    const lx = Math.exp(-Math.pow(ux / 0.15, 2));
    const ly = Math.exp(-Math.pow((uy + 0.39) / 0.07, 2));
    z += lx * ly * 0.0075;
  }

  // Defined masculine angular jawline & tapered chin
  if (uy < -0.08) {
    const t = Math.min(1, (-uy - 0.08) / 0.92);
    const smoothT = t * t * (3 - 2 * t);
    // Keep jaw corners sharper around uy ~ -0.45, taper cleanly to defined chin
    const jawAngle = Math.exp(-Math.pow((uy + 0.44) / 0.18, 2)) * Math.abs(ux);
    x *= 1 - smoothT * 0.29 + jawAngle * 0.06;
    z *= 1 - smoothT * 0.13;
    if (uz > 0.4) {
      // Defined forward chin point
      const chin = Math.exp(-Math.pow((uy + 0.76) / 0.16, 2)) * Math.exp(-Math.pow(ux / 0.26, 2));
      z += chin * 0.012;
    }
  }

  out[0] = x;
  out[1] = y;
  out[2] = z;
}

/**
 * Builds the sculpted 3D human head with seam strictly at the back (-Z) and front center (+Z)
 * aligned exactly at u = 0.50 so the 512x512 painted artist face texture maps cleanly.
 */
function createSculptedArtistHeadGeometry(): THREE.SphereGeometry {
  // phiStart = -PI/2 puts UV seam at -Z (back) and u = 0.50 strictly at +Z (front center!)
  const geo = new THREE.SphereGeometry(1, 36, 28, -Math.PI / 2, Math.PI * 2);
  const pos = geo.attributes.position;
  const arr = new Float32Array(pos.array.length);
  const pt: [number, number, number] = [0, 0, 0];

  for (let i = 0; i < pos.count; i++) {
    const ux = pos.getX(i);
    const uy = pos.getY(i);
    const uz = pos.getZ(i);
    evalSculptedHeadPoint(ux, uy, uz, pt);
    arr[i * 3] = pt[0];
    arr[i * 3 + 1] = pt[1];
    arr[i * 3 + 2] = pt[2];
  }

  geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Hairline-contoured scalp shell strictly offset OUTSIDE the sculpted skull
 * with flush tapered bottom edge (zero clipping, zero brim overhang).
 */
function createOffsetScalpCapGeometry(
  clearance: number,
  frontCutoffY: number,
  backCutoffY: number,
): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(1, 28, 18, 0, Math.PI * 2, 0, Math.PI * 0.68);
  const pos = geo.attributes.position;
  const pt: [number, number, number] = [0, 0, 0];

  for (let i = 0; i < pos.count; i++) {
    const ux = pos.getX(i);
    const uy = pos.getY(i);
    const uz = pos.getZ(i);

    const frontFactor = THREE.MathUtils.clamp((uz + 0.35) / 1.35, 0, 1);
    const minUy = THREE.MathUtils.lerp(backCutoffY, frontCutoffY, frontFactor);
    const clampedUy = Math.max(uy, minUy);

    const horizLen = Math.hypot(ux, uz);
    const targetHoriz = Math.sqrt(Math.max(0.0001, 1 - clampedUy * clampedUy));
    const scaleH = horizLen > 1e-4 ? targetHoriz / horizLen : 0;
    const nux = ux * scaleH;
    const nuz = uz * scaleH;

    evalSculptedHeadPoint(nux, clampedUy, nuz, pt);
    const edgeT = THREE.MathUtils.clamp((clampedUy - minUy) / 0.22, 0, 1);
    const localClearance = THREE.MathUtils.lerp(0.0022, clearance, Math.sqrt(edgeT));
    pos.setXYZ(
      i,
      pt[0] + nux * localClearance,
      pt[1] + clampedUy * localClearance,
      pt[2] + nuz * localClearance,
    );
  }

  geo.computeVertexNormals();
  return geo;
}

// Weighted procedural cloth geometry builders live in ./clothGeometry.ts

/**
 * Smooth rounded stadium-profile sole/midsole layer for boots and sneakers.
 */
function createRoundedSoleGeometry(
  halfW: number,
  straightLen: number,
  depth: number,
  yTop: number,
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.absarc(0, straightLen * 0.5, halfW, 0, Math.PI, false);
  shape.absarc(0, -straightLen * 0.5, halfW * 0.88, Math.PI, Math.PI * 2, false);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.0055,
    bevelSize: 0.0045,
    bevelSegments: 3,
    curveSegments: 14,
  });
  geo.rotateX(Math.PI / 2);
  geo.translate(0, yTop, 0.032);
  geo.computeVertexNormals();
  return geo;
}

interface JewelryRefs {
  leftBracelet: THREE.Group;
  rightBracelet: THREE.Group;
  watchGroup: THREE.Group | null;
  accentRings: THREE.Object3D[];
  extraIcedRings: THREE.Object3D[];
}

interface ArmRig {
  root: THREE.Group;
  forearm: THREE.Group;
  hand: THREE.Group;
  thumbPivot: THREE.Group;
  fingerPivots: THREE.Group[];
  knucklePivots: THREE.Group[];
  shoulderCapMesh: THREE.Mesh;
  upperSleeveMesh: THREE.Mesh;
  elbowCapMesh: THREE.Mesh;
  forearmSleeveMesh: THREE.Mesh;
  cuffMesh: THREE.Mesh;
  bareForearmMesh: THREE.Mesh;
  upperTrackStripes: THREE.Group;
  forearmTrackStripes: THREE.Group;
  bomberPocketGroup: THREE.Group | null;
  isFirstPerson: boolean;
}

/**
 * Stylized Graphic-Novel Hip-Hop Operative Rig (zero-GC render loop, real-time modular swaps):
 * - Chiseled 3D sculpted head with 512x512 high-res painted Hip-Hop Artist Face Texture (4 archetypes)
 * - 5 Swappable Hair Styles including Freeform Crown Twists (default, matches reference!)
 * - Weighted Vertex-Offset Cloth Meshes for realistic baggy fabric bunching, folds, and ankle stacking
 * - Streetwear Category (Oversized Puffer, Vintage Bomber, Track Jacket) + Classic Tops (Atlanta Hoodie, Boxy Tee)
 * - 3 Swappable 3D Lower Outfits (Distressed Baggy Jeans, Tactical Cargos, Stacked Joggers)
 * - 3 Swappable 3D Footwear Styles (Tall 8-Eyelet Work Boots, Retro High-Tops, Street Runners)
 * - Tight Iced Choker / Double Chain, Iced Watch + Stacked Bracelets, Wide Pavé Rings, Shades
 * - Anatomical Dorsal First-Person POV Hands & Outfits driven directly by `PlayerController.animState`.
 */
export class CharacterRig {
  public readonly root = new THREE.Group();
  public readonly fpArmsRoot = new THREE.Group();

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];

  // Pre-allocated weighted sleeve geometries per jacket profile (O(1) zero-GC swaps!)
  private readonly upperSleeveGeos: Record<ClothSleeveProfile, THREE.BufferGeometry>;
  private readonly forearmSleeveGeos3P: Record<ClothSleeveProfile, THREE.BufferGeometry>;
  private readonly forearmSleeveGeosFP: Record<ClothSleeveProfile, THREE.BufferGeometry>;

  // Reusable 512x512 artist face canvas + texture (only repainted on customize change!)
  private readonly faceCanvas: HTMLCanvasElement;
  private readonly faceTexture: THREE.CanvasTexture;

  // Shared real-time swappable PBR materials
  private readonly faceMat: THREE.MeshStandardMaterial;
  private readonly skinMat: THREE.MeshStandardMaterial;
  private readonly nailMat: THREE.MeshStandardMaterial;
  private readonly hairBaseMat: THREE.MeshStandardMaterial;
  private readonly hairTipMat: THREE.MeshStandardMaterial;
  private readonly upperMainMat: THREE.MeshStandardMaterial;
  private readonly upperRibMat: THREE.MeshStandardMaterial;
  private readonly upperAccentMat: THREE.MeshStandardMaterial;
  private readonly upperInnerMat: THREE.MeshStandardMaterial;
  private readonly varsitySleeveMat: THREE.MeshStandardMaterial;
  private readonly pufferMat: THREE.MeshStandardMaterial;
  private readonly trackNylonMat: THREE.MeshStandardMaterial;
  private readonly trackStripeMat: THREE.MeshStandardMaterial;
  private readonly bomberTagMat: THREE.MeshStandardMaterial;
  private readonly atlantaScriptMat: THREE.MeshStandardMaterial;
  private readonly varsityPatchMat: THREE.MeshStandardMaterial;
  private readonly streetTeeGraphicMat: THREE.MeshStandardMaterial;
  private readonly lowerMat: THREE.MeshStandardMaterial;
  private readonly lowerDarkMat: THREE.MeshStandardMaterial;
  private readonly joggerStripeMat: THREE.MeshStandardMaterial;
  private readonly bootLeatherMat: THREE.MeshStandardMaterial;
  private readonly bootSoleMat: THREE.MeshStandardMaterial;
  private readonly bootLaceMat: THREE.MeshStandardMaterial;
  private readonly sneakerUpperMat: THREE.MeshStandardMaterial;
  private readonly sneakerAccentMat: THREE.MeshStandardMaterial;
  private readonly sneakerSoleMat: THREE.MeshStandardMaterial;
  private readonly silverMetalMat: THREE.MeshStandardMaterial;
  private readonly necklaceMetalMat: THREE.MeshStandardMaterial;
  private readonly diamondMat: THREE.MeshStandardMaterial;
  private readonly watchFaceMat: THREE.MeshStandardMaterial;
  private readonly shadesLensMat: THREE.MeshStandardMaterial;

  // Armature bone groups
  private readonly pelvisGroup = new THREE.Group();
  private readonly torsoGroup = new THREE.Group();
  private readonly headGroup = new THREE.Group();
  private readonly upperBody3POnly = new THREE.Group();
  private readonly leftArm3P: ArmRig;
  private readonly rightArm3P: ArmRig;
  private readonly leftLeg: THREE.Group;
  private readonly rightLeg: THREE.Group;

  // Swappable modular 3D groups
  private readonly hairGroups: Record<Exclude<HairStyleId, 'bald'>, THREE.Group>;
  private readonly upperStyleGroups: Record<UpperStyleId, THREE.Group>;
  private readonly lowerMeshRefs: Record<LowerStyleId, THREE.Object3D[]>;
  private readonly footwearRefs: Record<FootwearStyleId, THREE.Object3D[]>;
  private readonly chokerChainGroup = new THREE.Group();
  private readonly longPendantChainGroup = new THREE.Group();
  private readonly eyewearGroup = new THREE.Group();
  private readonly rimlessShadesMesh: THREE.Group;
  private readonly darkShadesMesh: THREE.Group;

  // Jewelry refs synced across 3P body and 1P POV arms
  private readonly jewelry3P: JewelryRefs;
  private readonly jewelryFP: JewelryRefs;
  private readonly fpLeftArm: ArmRig;
  private readonly fpRightArm: ArmRig;

  // Cached graphic print textures per ink hex
  private readonly scriptTextures: Record<string, THREE.CanvasTexture> = {};
  private readonly teeTextures: Record<string, THREE.CanvasTexture> = {};

  private currentMode: CameraViewMode = 'pov';
  private currentConfig: CharacterCustomization;
  private smoothedYaw = 0;

  // Attached weapon roots (synced across POV and 3P Customize views)
  private povWeaponObj: THREE.Object3D | null = null;
  private tpWeaponObj: THREE.Object3D | null = null;

  constructor(initialConfig: CharacterCustomization, maxAnisotropy: number) {
    this.currentConfig = { ...initialConfig };

    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      this.geometries.push(g);
      return g;
    };
    const trackMat = <T extends THREE.Material>(m: T): T => {
      this.materials.push(m);
      return m;
    };
    const trackTex = <T extends THREE.Texture>(t: T): T => {
      this.textures.push(t);
      return t;
    };

    // Dedicated 512x512 graphic-novel painted Hip-Hop Artist face canvas
    this.faceCanvas = document.createElement('canvas');
    this.faceCanvas.width = 512;
    this.faceCanvas.height = 512;
    this.faceTexture = trackTex(new THREE.CanvasTexture(this.faceCanvas));
    this.faceTexture.colorSpace = THREE.SRGBColorSpace;
    this.faceTexture.anisotropy = maxAnisotropy;

    const denim = createDistressedDenimTextures(maxAnisotropy);
    trackTex(denim.map);
    trackTex(denim.bump);
    const cloth = createFoldedClothTextures(maxAnisotropy);
    trackTex(cloth.map);
    trackTex(cloth.bump);
    const ribBump = trackTex(createRibbedKnitBump(maxAnisotropy));
    const hairBump = trackTex(createHairGrainBump(maxAnisotropy));
    const footShadowTex = trackTex(createFootShadowTexture());
    const varsityPatchTex = trackTex(createVarsityPatchTexture(maxAnisotropy));

    for (const ink of ['#eadec8', '#25211e', '#f5ead6', '#efe2c7', '#e8d7b8']) {
      this.scriptTextures[ink] = trackTex(createAtlantaScriptTexture(ink, maxAnisotropy));
      this.teeTextures[ink] = trackTex(createStreetTeeGraphicTexture(ink, maxAnisotropy));
    }

    // =========================================================================
    // SHARED PBR MATERIALS
    // =========================================================================
    this.faceMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: this.faceTexture,
        roughness: 0.56,
        metalness: 0.02,
      }),
    );

    this.skinMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x9e623d,
        roughness: 0.58,
        metalness: 0.02,
      }),
    );

    this.nailMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xdab096,
        roughness: 0.34,
        metalness: 0.04,
      }),
    );

    this.hairBaseMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1c1816,
        bumpMap: hairBump,
        bumpScale: 0.013,
        roughness: 0.86,
        metalness: 0.03,
      }),
    );

    this.hairTipMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xdfc28d,
        bumpMap: hairBump,
        bumpScale: 0.013,
        roughness: 0.82,
        metalness: 0.03,
      }),
    );

    this.upperMainMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x38485e,
        map: cloth.map,
        bumpMap: cloth.bump,
        bumpScale: 0.011,
        roughness: 0.78,
        metalness: 0.02,
      }),
    );

    this.upperRibMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x2c394b,
        bumpMap: ribBump,
        bumpScale: 0.018,
        roughness: 0.84,
        metalness: 0.02,
      }),
    );

    this.upperAccentMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xeadec8,
        roughness: 0.72,
        metalness: 0.02,
      }),
    );

    this.upperInnerMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1e2632,
        roughness: 0.92,
        metalness: 0.0,
      }),
    );

    this.varsitySleeveMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xebe0cc,
        bumpMap: cloth.bump,
        bumpScale: 0.008,
        roughness: 0.48,
        metalness: 0.08,
      }),
    );

    this.pufferMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x38485e,
        bumpMap: cloth.bump,
        bumpScale: 0.005,
        roughness: 0.42,
        metalness: 0.14,
      }),
    );

    this.trackNylonMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x38485e,
        bumpMap: cloth.bump,
        bumpScale: 0.009,
        roughness: 0.56,
        metalness: 0.08,
      }),
    );

    this.trackStripeMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf4ecdc,
        roughness: 0.52,
        metalness: 0.04,
      }),
    );

    this.bomberTagMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc94332,
        roughness: 0.68,
        metalness: 0.02,
      }),
    );

    this.atlantaScriptMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: this.scriptTextures['#eadec8'],
        transparent: true,
        roughness: 0.56,
        metalness: 0.04,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
    );

    this.varsityPatchMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: varsityPatchTex,
        transparent: true,
        roughness: 0.76,
        metalness: 0.02,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
    );

    this.streetTeeGraphicMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: this.teeTextures['#eadec8'],
        transparent: true,
        roughness: 0.62,
        metalness: 0.03,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
    );

    this.lowerMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x8ba4be,
        map: denim.map,
        bumpMap: denim.bump,
        bumpScale: 0.016,
        roughness: 0.88,
        metalness: 0.0,
      }),
    );

    this.lowerDarkMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x6c8096,
        bumpMap: ribBump,
        bumpScale: 0.012,
        roughness: 0.9,
        metalness: 0.0,
      }),
    );

    this.joggerStripeMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xeee4d2,
        roughness: 0.75,
        metalness: 0.02,
      }),
    );

    this.bootLeatherMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x2c231e,
        roughness: 0.56,
        metalness: 0.08,
      }),
    );

    this.bootSoleMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x191614,
        roughness: 0.88,
        metalness: 0.03,
      }),
    );

    this.bootLaceMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1e1916,
        roughness: 0.85,
        metalness: 0.02,
      }),
    );

    this.sneakerUpperMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf4eee4,
        roughness: 0.55,
        metalness: 0.04,
      }),
    );

    this.sneakerAccentMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xb93c34,
        roughness: 0.52,
        metalness: 0.06,
      }),
    );

    this.sneakerSoleMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf0e9dc,
        roughness: 0.74,
        metalness: 0.02,
      }),
    );

    this.silverMetalMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf0f4f8,
        roughness: 0.07,
        metalness: 1.0,
        envMapIntensity: 1.55,
      }),
    );

    this.necklaceMetalMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf0f4f8,
        roughness: 0.07,
        metalness: 1.0,
        envMapIntensity: 1.6,
      }),
    );

    this.diamondMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0xfff4df,
        emissiveIntensity: 0.34,
        roughness: 0.04,
        metalness: 0.94,
        envMapIntensity: 1.85,
      }),
    );

    this.watchFaceMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1b2638,
        roughness: 0.12,
        metalness: 0.85,
        envMapIntensity: 1.6,
      }),
    );

    this.shadesLensMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc27b38,
        roughness: 0.08,
        metalness: 0.45,
        transparent: true,
        opacity: 0.74,
        envMapIntensity: 1.6,
      }),
    );

    // Soft ground contact shadow disc at y = 0.015
    const footShadowMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: footShadowTex,
        transparent: true,
        opacity: 0.56,
        depthWrite: false,
      }),
    );
    const shadowDisc = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(1.06, 1.06)), footShadowMat);
    shadowDisc.rotation.x = -Math.PI / 2;
    shadowDisc.position.y = 0.015;
    this.root.add(shadowDisc);

    // =========================================================================
    // LOWER BODY: 3 Modular Pants (Jeans / Cargos / Sweats) + 3 Footwear Styles
    // =========================================================================
    this.pelvisGroup.position.set(0, 0.9, 0);
    this.root.add(this.pelvisGroup);

    // Open-ended hip/pelvis saddle + tailored front fly seam (never blocks POV look-down!)
    const waistSaddle = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.184, 0.204, 0.18, 28, 1, true)),
      this.lowerMat,
    );
    waistSaddle.scale.set(1.11, 1, 0.74);
    waistSaddle.position.y = -0.022;
    waistSaddle.castShadow = true;
    waistSaddle.receiveShadow = true;
    this.pelvisGroup.add(waistSaddle);

    // Subtle sculpted denim crotch bridge so legs join seamlessly like real pants
    const pelvisBridge = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.11, 14, 10)),
      this.lowerMat,
    );
    pelvisBridge.scale.set(1.38, 0.68, 1.04);
    pelvisBridge.position.set(0, -0.095, 0.008);
    this.pelvisGroup.add(pelvisBridge);

    // Denim front button & fly placket detail (cleanly below hoodie ribbed hem!)
    const flyPlacket = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.026, 0.11, 0.012)),
      this.lowerMat,
    );
    flyPlacket.position.set(0, -0.04, 0.148);
    const jeanButton = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.01, 0.01, 0.009, 10)),
      this.silverMetalMat,
    );
    jeanButton.rotation.x = Math.PI / 2;
    jeanButton.position.set(0, 0.008, 0.151);
    this.pelvisGroup.add(flyPlacket, jeanButton);

    this.lowerMeshRefs = {
      'baggy-jeans': [flyPlacket, jeanButton],
      'cargo-pants': [],
      'stacked-joggers': [],
    };
    this.footwearRefs = {
      'combat-boots': [],
      'retro-high-tops': [],
      'chunky-runners': [],
    };

    const cargoPocketGeo = trackGeo(new THREE.BoxGeometry(0.042, 0.145, 0.115));
    const cargoFlapGeo = trackGeo(new THREE.BoxGeometry(0.046, 0.036, 0.118));
    const cargoStrapGeo = trackGeo(new THREE.BoxGeometry(0.014, 0.13, 0.016));
    const joggerStripeGeo = trackGeo(new THREE.BoxGeometry(0.014, 0.66, 0.028));
    const joggerCuffGeo = trackGeo(new THREE.CylinderGeometry(0.072, 0.066, 0.052, 16));

    // Shared Footwear Geometries
    const bootSoleGeo = trackGeo(createRoundedSoleGeometry(0.064, 0.15, 0.028, 0.032));
    const bootMidGeo = trackGeo(createRoundedSoleGeometry(0.062, 0.146, 0.01, 0.044));
    const bootShaftGeo = trackGeo(new THREE.CylinderGeometry(0.067, 0.056, 0.235, 16));
    const bootToeGeo = trackGeo(new THREE.SphereGeometry(0.058, 14, 10));
    const bootTongueGeo = trackGeo(new THREE.CapsuleGeometry(0.026, 0.15, 4, 8));
    const laceGeo = trackGeo(new THREE.CylinderGeometry(0.0038, 0.0038, 0.058, 6));
    const eyeletGeo = trackGeo(new THREE.TorusGeometry(0.0044, 0.0016, 6, 10));

    const sneakerSoleGeo = trackGeo(createRoundedSoleGeometry(0.064, 0.152, 0.03, 0.036));
    const sneakerCollarGeo = trackGeo(new THREE.CylinderGeometry(0.06, 0.058, 0.145, 16));
    const sneakerPanelGeo = trackGeo(new THREE.BoxGeometry(0.116, 0.055, 0.11));

    const runnerPodGeo = trackGeo(new THREE.SphereGeometry(0.046, 12, 8));

    const buildLegAndFootwear = (side: -1 | 1): THREE.Group => {
      const legPivot = new THREE.Group();
      legPivot.position.set(side * 0.112, -0.05, 0);

      // Weighted vertex-offset per-side pant legs (organic asymmetric folds & heavy ankle stacking!)
      const baggyLegGeo = trackGeo(createWeightedPantLegGeometry('baggy-jeans', side));
      const cargoLegGeo = trackGeo(createWeightedPantLegGeometry('cargo-pants', side));
      const joggerLegGeo = trackGeo(createWeightedPantLegGeometry('stacked-joggers', side));

      // 1. Baggy Distressed Jeans Leg (weighted fabric ankle pooling & hanging pleats)
      const baggyLeg = new THREE.Mesh(baggyLegGeo, this.lowerMat);
      baggyLeg.castShadow = true;
      baggyLeg.receiveShadow = true;
      legPivot.add(baggyLeg);
      this.lowerMeshRefs['baggy-jeans'].push(baggyLeg);

      // 2. Tactical Cargo Pants Leg + 3D Side Cargo Pocket + Matching Flap + Strap
      const cargoGroup = new THREE.Group();
      const cargoLeg = new THREE.Mesh(cargoLegGeo, this.lowerMat);
      cargoLeg.castShadow = true;
      cargoLeg.receiveShadow = true;
      const pocket = new THREE.Mesh(cargoPocketGeo, this.lowerMat);
      pocket.position.set(side * 0.118, -0.29, 0.012);
      pocket.castShadow = true;
      const flap = new THREE.Mesh(cargoFlapGeo, this.lowerDarkMat);
      flap.position.set(side * 0.12, -0.215, 0.012);
      const strap = new THREE.Mesh(cargoStrapGeo, this.bootSoleMat);
      strap.position.set(side * 0.134, -0.37, 0.02);
      strap.rotation.z = side * 0.08;
      cargoGroup.add(cargoLeg, pocket, flap, strap);
      legPivot.add(cargoGroup);
      this.lowerMeshRefs['cargo-pants'].push(cargoGroup);

      // 3. Stacked Sweatpants / Joggers + Contrast Side Stripe + Matching Ribbed Ankle Cuff
      const joggerGroup = new THREE.Group();
      const joggerLeg = new THREE.Mesh(joggerLegGeo, this.lowerMat);
      joggerLeg.castShadow = true;
      joggerLeg.receiveShadow = true;
      const stripe = new THREE.Mesh(joggerStripeGeo, this.joggerStripeMat);
      stripe.position.set(side * 0.109, -0.33, 0.01);
      const ankleCuff = new THREE.Mesh(joggerCuffGeo, this.lowerDarkMat);
      ankleCuff.position.set(0, -0.71, 0.016);
      joggerGroup.add(joggerLeg, stripe, ankleCuff);
      legPivot.add(joggerGroup);
      this.lowerMeshRefs['stacked-joggers'].push(joggerGroup);

      // Footwear Anchor flush at y = 0 (pelvis 0.90 - 0.05 - 0.85 = 0.0)
      const footAnchor = new THREE.Group();
      footAnchor.position.set(0, -0.85, 0.025);
      legPivot.add(footAnchor);

      // FOOTWEAR A: Tall 10-Eyelet Laced Work/Combat Boots (exact reference match!)
      const bootsGroup = new THREE.Group();
      const bSole = new THREE.Mesh(bootSoleGeo, this.bootSoleMat);
      bSole.castShadow = true;
      bSole.receiveShadow = true;
      const bWelt = new THREE.Mesh(bootMidGeo, this.bootLeatherMat);
      const bShaft = new THREE.Mesh(bootShaftGeo, this.bootLeatherMat);
      bShaft.position.set(0, 0.158, -0.006);
      bShaft.castShadow = true;
      const bToe = new THREE.Mesh(bootToeGeo, this.bootLeatherMat);
      bToe.scale.set(0.98, 0.72, 1.32);
      bToe.position.set(0, 0.078, 0.086);
      bToe.castShadow = true;
      const bTongue = new THREE.Mesh(bootTongueGeo, this.bootLeatherMat);
      bTongue.scale.set(1.0, 1.0, 0.42);
      bTongue.position.set(0, 0.162, 0.054);
      bTongue.rotation.x = -0.14;
      bootsGroup.add(bSole, bWelt, bShaft, bToe, bTongue);

      for (let row = 0; row < 5; row++) {
        const y = 0.095 + row * 0.029;
        const z = 0.068 - row * 0.0038;
        const laceA = new THREE.Mesh(laceGeo, this.bootLaceMat);
        laceA.position.set(0, y, z);
        laceA.rotation.z = Math.PI / 2 + 0.24;
        const laceB = new THREE.Mesh(laceGeo, this.bootLaceMat);
        laceB.position.set(0, y, z);
        laceB.rotation.z = Math.PI / 2 - 0.24;
        bootsGroup.add(laceA, laceB);
        for (const eSide of [-1, 1]) {
          const eyelet = new THREE.Mesh(eyeletGeo, this.silverMetalMat);
          eyelet.position.set(eSide * 0.029, y, z - 0.003);
          eyelet.rotation.y = eSide * 0.55;
          bootsGroup.add(eyelet);
        }
      }
      footAnchor.add(bootsGroup);
      this.footwearRefs['combat-boots'].push(bootsGroup);

      // FOOTWEAR B: '90s Retro High-Top Basketball Sneakers
      const highTopsGroup = new THREE.Group();
      const sSole = new THREE.Mesh(sneakerSoleGeo, this.sneakerSoleMat);
      sSole.castShadow = true;
      const sCollar = new THREE.Mesh(sneakerCollarGeo, this.sneakerUpperMat);
      sCollar.position.set(0, 0.115, -0.004);
      sCollar.castShadow = true;
      const sAccentTop = new THREE.Mesh(
        trackGeo(new THREE.TorusGeometry(0.056, 0.015, 8, 16)),
        this.sneakerAccentMat,
      );
      sAccentTop.rotation.x = Math.PI / 2;
      sAccentTop.position.set(0, 0.172, -0.005);
      const sToe = new THREE.Mesh(bootToeGeo, this.sneakerUpperMat);
      sToe.scale.set(0.98, 0.62, 1.32);
      sToe.position.set(0, 0.068, 0.088);
      const sSidePanel = new THREE.Mesh(sneakerPanelGeo, this.sneakerAccentMat);
      sSidePanel.position.set(0, 0.086, 0.018);
      highTopsGroup.add(sSole, sCollar, sAccentTop, sToe, sSidePanel);
      for (let row = 0; row < 3; row++) {
        const y = 0.095 + row * 0.022;
        const z = 0.064 - row * 0.004;
        const l = new THREE.Mesh(laceGeo, this.sneakerSoleMat);
        l.position.set(0, y, z);
        l.rotation.z = Math.PI / 2;
        highTopsGroup.add(l);
      }
      footAnchor.add(highTopsGroup);
      this.footwearRefs['retro-high-tops'].push(highTopsGroup);

      // FOOTWEAR C: Chunky Futuristic Street Runners
      const runnersGroup = new THREE.Group();
      const rSole = new THREE.Mesh(sneakerSoleGeo, this.sneakerSoleMat);
      rSole.scale.set(1.08, 1.15, 1.08);
      rSole.castShadow = true;
      const rPodFront = new THREE.Mesh(runnerPodGeo, this.sneakerAccentMat);
      rPodFront.scale.set(1.38, 0.56, 1.3);
      rPodFront.position.set(0, 0.032, 0.075);
      const rPodHeel = new THREE.Mesh(runnerPodGeo, this.bootSoleMat);
      rPodHeel.scale.set(1.32, 0.62, 1.15);
      rPodHeel.position.set(0, 0.035, -0.032);
      const rUpper = new THREE.Mesh(bootToeGeo, this.bootSoleMat);
      rUpper.scale.set(1.04, 0.85, 1.55);
      rUpper.position.set(0, 0.082, 0.048);
      rUpper.castShadow = true;
      const rCollar = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.056, 0.058, 0.085, 14)),
        this.sneakerUpperMat,
      );
      rCollar.position.set(0, 0.115, -0.01);
      runnersGroup.add(rSole, rPodFront, rPodHeel, rUpper, rCollar);
      footAnchor.add(runnersGroup);
      this.footwearRefs['chunky-runners'].push(runnersGroup);

      return legPivot;
    };

    this.leftLeg = buildLegAndFootwear(-1);
    this.rightLeg = buildLegAndFootwear(1);
    this.pelvisGroup.add(this.leftLeg, this.rightLeg);

    // =========================================================================
    // UPPER BODY: Weighted Cloth Baggy Tops + 3 Streetwear Jackets + Iced Chains
    // =========================================================================
    this.torsoGroup.position.set(0, 0.04, 0);
    this.pelvisGroup.add(this.torsoGroup);
    this.torsoGroup.add(this.upperBody3POnly);

    // Pre-allocate weighted vertex-offset torso geometries for all 5 garments
    const hoodieTorsoGeo = trackGeo(createWeightedTorsoGeometry('baggy-hoodie'));
    const pufferTorsoGeo = trackGeo(createWeightedTorsoGeometry('oversized-puffer'));
    const bomberTorsoGeo = trackGeo(createWeightedTorsoGeometry('vintage-bomber'));
    const trackTorsoGeo = trackGeo(createWeightedTorsoGeometry('track-jacket'));
    const teeTorsoGeo = trackGeo(createWeightedTorsoGeometry('boxy-tee'));

    // Pre-allocate weighted sleeve geometries per profile (shared by 3P and 1P POV arms!)
    this.upperSleeveGeos = {
      'baggy-hoodie': trackGeo(createWeightedSleeveGeometry(0.083, 0.083, 0.09, 0.076, 0.232, 'baggy-hoodie')),
      'oversized-puffer': trackGeo(createWeightedSleeveGeometry(0.094, 0.096, 0.104, 0.084, 0.232, 'oversized-puffer')),
      'vintage-bomber': trackGeo(createWeightedSleeveGeometry(0.086, 0.088, 0.095, 0.078, 0.232, 'vintage-bomber')),
      'track-jacket': trackGeo(createWeightedSleeveGeometry(0.081, 0.081, 0.087, 0.074, 0.232, 'track-jacket')),
    };
    this.forearmSleeveGeos3P = {
      'baggy-hoodie': trackGeo(createWeightedSleeveGeometry(0.076, 0.086, 0.098, 0.055, 0.232, 'baggy-hoodie')),
      'oversized-puffer': trackGeo(createWeightedSleeveGeometry(0.086, 0.094, 0.106, 0.06, 0.232, 'oversized-puffer')),
      'vintage-bomber': trackGeo(createWeightedSleeveGeometry(0.078, 0.088, 0.098, 0.056, 0.232, 'vintage-bomber')),
      'track-jacket': trackGeo(createWeightedSleeveGeometry(0.074, 0.082, 0.092, 0.054, 0.232, 'track-jacket')),
    };
    this.forearmSleeveGeosFP = {
      'baggy-hoodie': trackGeo(createWeightedSleeveGeometry(0.076, 0.086, 0.098, 0.055, 0.205, 'baggy-hoodie')),
      'oversized-puffer': trackGeo(createWeightedSleeveGeometry(0.086, 0.094, 0.106, 0.06, 0.205, 'oversized-puffer')),
      'vintage-bomber': trackGeo(createWeightedSleeveGeometry(0.078, 0.088, 0.098, 0.056, 0.205, 'vintage-bomber')),
      'track-jacket': trackGeo(createWeightedSleeveGeometry(0.074, 0.082, 0.092, 0.054, 0.205, 'track-jacket')),
    };

    // --- UPPER 1: ATLANTA SCRIPT HOODIE (Weighted baggy blousing + sagging curved kangaroo pouch!) ---
    const hoodieGroup = new THREE.Group();
    const hoodieHem = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.194, 0.184, 0.068, 28)),
      this.upperRibMat,
    );
    hoodieHem.scale.set(1.08, 1, 0.75);
    hoodieHem.position.set(0, 0.012, 0);
    hoodieHem.castShadow = true;

    const hoodieBody = new THREE.Mesh(hoodieTorsoGeo, this.upperMainMat);
    hoodieBody.position.set(0, 0.02, 0);
    hoodieBody.castShadow = true;
    hoodieBody.receiveShadow = true;

    const pouch = new THREE.Mesh(
      trackGeo(createWeightedKangarooPouchGeometry()),
      this.upperMainMat,
    );
    pouch.position.set(0, 0.168, 0.186);
    pouch.castShadow = true;
    pouch.receiveShadow = true;

    // Vintage Cursive "Atlanta" baseball-script chest print clearing weighted chest drape
    const scriptGeo = trackGeo(
      new THREE.CylinderGeometry(0.196, 0.2, 0.155, 24, 1, true, -0.72, 1.44),
    );
    const scriptMesh = new THREE.Mesh(scriptGeo, this.atlantaScriptMat);
    scriptMesh.scale.set(1.09, 1.0, 0.9);
    scriptMesh.position.set(0, 0.352, 0.008);

    // Sculpted layered plush collar hood + 2-lobe back drape
    const hoodCollar = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.114, 0.039, 12, 26)),
      this.upperMainMat,
    );
    hoodCollar.rotation.x = Math.PI / 2 + 0.16;
    hoodCollar.position.set(0, 0.576, -0.012);
    hoodCollar.castShadow = true;

    const hoodInner = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.098, 0.022, 10, 20)),
      this.upperInnerMat,
    );
    hoodInner.rotation.x = Math.PI / 2 + 0.2;
    hoodInner.position.set(0, 0.585, -0.015);

    const hoodBackCenter = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.12, 16, 12)),
      this.upperMainMat,
    );
    hoodBackCenter.scale.set(1.12, 0.56, 1.04);
    hoodBackCenter.position.set(0, 0.522, -0.136);
    hoodBackCenter.rotation.x = 0.34;
    hoodBackCenter.castShadow = true;

    const lobeGeo = trackGeo(new THREE.SphereGeometry(0.11, 14, 12));
    for (const side of [-1, 1]) {
      const lobe = new THREE.Mesh(lobeGeo, this.upperMainMat);
      lobe.scale.set(0.92, 0.6, 1.08);
      lobe.position.set(side * 0.062, 0.535, -0.114);
      lobe.rotation.set(0.28, -side * 0.32, side * 0.12);
      lobe.castShadow = true;
      hoodieGroup.add(lobe);
    }

    hoodieGroup.add(hoodieHem, hoodieBody, pouch, scriptMesh, hoodCollar, hoodInner, hoodBackCenter);

    // --- STREETWEAR 1: OVERSIZED PUFFER JACKET (Full quilted baffled torso + high-loft stand collar!) ---
    const pufferGroup = new THREE.Group();
    const pHem = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.204, 0.194, 0.056, 28)),
      this.upperInnerMat,
    );
    pHem.scale.set(1.09, 1, 0.79);
    pHem.position.set(0, 0.014, 0);
    pHem.castShadow = true;

    const pBody = new THREE.Mesh(pufferTorsoGeo, this.pufferMat);
    pBody.position.set(0, 0.018, 0);
    pBody.castShadow = true;
    pBody.receiveShadow = true;

    // Plush oversized high-loft stand collar + inner matte fleece neck lining
    const pCollarOuter = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.12, 0.136, 0.096, 26)),
      this.pufferMat,
    );
    pCollarOuter.position.set(0, 0.582, -0.006);
    pCollarOuter.castShadow = true;
    const pCollarRim = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.118, 0.022, 10, 26)),
      this.pufferMat,
    );
    pCollarRim.rotation.x = Math.PI / 2;
    pCollarRim.position.set(0, 0.625, -0.006);
    const pCollarInner = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.102, 0.108, 0.098, 22)),
      this.upperInnerMat,
    );
    pCollarInner.position.set(0, 0.584, -0.006);

    // Storm flap + gleaming metallic center zipper + zipper pull tab
    const pStormFlap = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.032, 0.53, 0.024)),
      this.pufferMat,
    );
    pStormFlap.position.set(0, 0.302, 0.206);
    const pZipperTrack = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.01, 0.54, 0.012)),
      this.silverMetalMat,
    );
    pZipperTrack.position.set(0, 0.304, 0.218);
    const pZipPull = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.014, 0.026, 0.008)),
      this.silverMetalMat,
    );
    pZipPull.position.set(0, 0.545, 0.224);

    // Angled handwarmer welt pockets on lower front baffles
    const pWeltGeo = trackGeo(new THREE.BoxGeometry(0.092, 0.02, 0.018));
    for (const side of [-1, 1]) {
      const welt = new THREE.Mesh(pWeltGeo, this.upperInnerMat);
      welt.position.set(side * 0.128, 0.19, 0.184);
      welt.rotation.set(0, side * 0.44, side * 0.46);
      pufferGroup.add(welt);
    }

    pufferGroup.add(
      pHem,
      pBody,
      pCollarOuter,
      pCollarRim,
      pCollarInner,
      pStormFlap,
      pZipperTrack,
      pZipPull,
    );

    // --- STREETWEAR 2: VINTAGE BOMBER JACKET (Bloused MA-1 / Varsity silhouette + knit stripes + patch!) ---
    const bomberGroup = new THREE.Group();
    const bHem = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.194, 0.184, 0.07, 28)),
      this.upperRibMat,
    );
    bHem.scale.set(1.08, 1, 0.75);
    bHem.position.set(0, 0.012, 0);
    bHem.castShadow = true;
    const bHemStripe = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.197, 0.19, 0.017, 28)),
      this.upperAccentMat,
    );
    bHemStripe.scale.set(1.08, 1, 0.75);
    bHemStripe.position.set(0, 0.012, 0);

    const bBody = new THREE.Mesh(bomberTorsoGeo, this.upperMainMat);
    bBody.position.set(0, 0.02, 0);
    bBody.castShadow = true;
    bBody.receiveShadow = true;

    const bCollar = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.106, 0.026, 10, 26)),
      this.upperRibMat,
    );
    bCollar.rotation.x = Math.PI / 2 + 0.12;
    bCollar.position.set(0, 0.585, -0.005);

    const bCollarStripe = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.109, 0.0085, 8, 26)),
      this.upperAccentMat,
    );
    bCollarStripe.rotation.x = Math.PI / 2 + 0.12;
    bCollarStripe.position.set(0, 0.597, -0.003);

    // Center snap-button storm placket clearing bloused bomber folds
    const placket = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.026, 0.5, 0.018)),
      this.upperRibMat,
    );
    placket.position.set(0, 0.305, 0.175);
    const snapGeo = trackGeo(new THREE.CylinderGeometry(0.0068, 0.0068, 0.006, 10));
    for (let i = 0; i < 6; i++) {
      const snap = new THREE.Mesh(snapGeo, this.upperAccentMat);
      snap.rotation.x = Math.PI / 2;
      snap.position.set(0, 0.095 + i * 0.082, 0.185);
      bomberGroup.add(snap);
    }

    // Chenille "A" chest patch on left chest
    const patchMesh = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(0.092, 0.092)),
      this.varsityPatchMat,
    );
    patchMesh.position.set(0.088, 0.388, 0.174);
    patchMesh.rotation.y = 0.28;

    // Angled leather welt pockets
    const weltGeo = trackGeo(new THREE.BoxGeometry(0.088, 0.019, 0.016));
    for (const side of [-1, 1]) {
      const w = new THREE.Mesh(weltGeo, this.varsitySleeveMat);
      w.position.set(side * 0.12, 0.178, 0.158);
      w.rotation.set(0, side * 0.42, side * 0.42);
      bomberGroup.add(w);
    }

    bomberGroup.add(bHem, bHemStripe, bBody, bCollar, bCollarStripe, placket, patchMesh);

    // --- STREETWEAR 3: RETRO '90s TRACK JACKET (Crinkle nylon + V-chevron chest + racing stripes!) ---
    const trackGroup = new THREE.Group();
    const trHem = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.19, 0.182, 0.064, 28)),
      this.upperRibMat,
    );
    trHem.scale.set(1.08, 1, 0.75);
    trHem.position.set(0, 0.012, 0);
    trHem.castShadow = true;

    const trHemStripe = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.193, 0.186, 0.014, 28)),
      this.trackStripeMat,
    );
    trHemStripe.scale.set(1.08, 1, 0.75);
    trHemStripe.position.set(0, 0.014, 0);

    const trBody = new THREE.Mesh(trackTorsoGeo, this.trackNylonMat);
    trBody.position.set(0, 0.018, 0);
    trBody.castShadow = true;
    trBody.receiveShadow = true;

    // High zip-up retro athletic funnel collar with crisp contrast top & mid piping
    const trCollar = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.104, 0.116, 0.088, 24)),
      this.trackNylonMat,
    );
    trCollar.position.set(0, 0.584, -0.005);
    trCollar.castShadow = true;
    const trCollarInner = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.095, 0.102, 0.09, 20)),
      this.upperInnerMat,
    );
    trCollarInner.position.set(0, 0.585, -0.005);
    const trCollarStripe = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.106, 0.007, 8, 24)),
      this.trackStripeMat,
    );
    trCollarStripe.rotation.x = Math.PI / 2;
    trCollarStripe.position.set(0, 0.616, -0.005);

    // Bold V-Chevron retro athletic colorblock chest stripes (left & right angled ribbons!)
    const chevBarGeo = trackGeo(new THREE.BoxGeometry(0.195, 0.032, 0.014));
    const chevSubGeo = trackGeo(new THREE.BoxGeometry(0.195, 0.012, 0.014));
    for (const side of [-1, 1]) {
      const chevMain = new THREE.Mesh(chevBarGeo, this.trackStripeMat);
      chevMain.position.set(side * 0.084, 0.375, 0.156);
      chevMain.rotation.set(0, side * 0.34, side * 0.44);
      trackGroup.add(chevMain);

      const chevAccent = new THREE.Mesh(chevSubGeo, this.upperInnerMat);
      chevAccent.position.set(side * 0.084, 0.344, 0.157);
      chevAccent.rotation.set(0, side * 0.34, side * 0.44);
      trackGroup.add(chevAccent);

      // Angled zippered athletic hand pockets
      const tPocket = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.078, 0.012, 0.01)),
        this.silverMetalMat,
      );
      tPocket.position.set(side * 0.118, 0.175, 0.154);
      tPocket.rotation.set(0, side * 0.44, side * 0.52);
      trackGroup.add(tPocket);
    }

    // Gleaming full-length front zipper + athletic pull tab
    const trZipper = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.011, 0.54, 0.012)),
      this.silverMetalMat,
    );
    trZipper.position.set(0, 0.312, 0.174);
    const trPull = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.012, 0.022, 0.008)),
      this.silverMetalMat,
    );
    trPull.position.set(0, 0.558, 0.181);

    trackGroup.add(trHem, trHemStripe, trBody, trCollar, trCollarInner, trCollarStripe, trZipper, trPull);

    // --- UPPER 5: BOXY '90s GRAPHIC STREET TEE (Weighted cotton vertical folds + bare forearms!) ---
    const teeGroup = new THREE.Group();
    const tBody = new THREE.Mesh(teeTorsoGeo, this.upperMainMat);
    tBody.position.set(0, 0.01, 0);
    tBody.castShadow = true;
    tBody.receiveShadow = true;
    const tCollar = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.104, 0.016, 10, 24)),
      this.upperRibMat,
    );
    tCollar.rotation.x = Math.PI / 2 + 0.12;
    tCollar.position.set(0, 0.585, -0.004);

    const teeGraphicGeo = trackGeo(
      new THREE.CylinderGeometry(0.197, 0.201, 0.21, 24, 1, true, -0.66, 1.32),
    );
    const teeGraphicMesh = new THREE.Mesh(teeGraphicGeo, this.streetTeeGraphicMat);
    teeGraphicMesh.scale.set(1.09, 1.0, 0.9);
    teeGraphicMesh.position.set(0, 0.335, 0.008);
    teeGroup.add(tBody, tCollar, teeGraphicMesh);

    this.upperStyleGroups = {
      'atlanta-hoodie': hoodieGroup,
      'oversized-puffer': pufferGroup,
      'vintage-bomber': bomberGroup,
      'track-jacket': trackGroup,
      'graphic-tee': teeGroup,
    };
    this.upperBody3POnly.add(hoodieGroup, pufferGroup, bomberGroup, trackGroup, teeGroup);

    // =========================================================================
    // ICED CUBAN LINK CHOKER (Matches reference!) + OPTIONAL LONG MEDALLION CHAIN
    // =========================================================================
    const buildCurveChain = (
      points: THREE.Vector3[],
      count: number,
      linkR: number,
      tubeR: number,
      target: THREE.Group,
    ) => {
      const curve = new THREE.CatmullRomCurve3(points, true, 'centripetal');
      const lGeo = trackGeo(new THREE.TorusGeometry(linkR, tubeR, 9, 14));
      const pt = new THREE.Vector3();
      const tan = new THREE.Vector3();
      const q = new THREE.Quaternion();
      const up = new THREE.Vector3(0, 1, 0);
      for (let i = 0; i < count; i++) {
        const u = i / count;
        curve.getPointAt(u, pt);
        curve.getTangentAt(u, tan);
        const link = new THREE.Mesh(lGeo, this.necklaceMetalMat);
        link.position.copy(pt);
        q.setFromUnitVectors(up, tan);
        link.quaternion.copy(q);
        link.rotateY(i % 2 === 0 ? 0.52 : -0.52);
        link.castShadow = true;
        target.add(link);
      }
    };

    // Tight gleaming Iced Cuban Choker sitting cleanly over the collar (exact match to reference!)
    buildCurveChain(
      [
        new THREE.Vector3(0.0, 0.505, 0.168),
        new THREE.Vector3(0.068, 0.532, 0.146),
        new THREE.Vector3(0.114, 0.585, 0.072),
        new THREE.Vector3(0.118, 0.608, -0.032),
        new THREE.Vector3(0.078, 0.606, -0.112),
        new THREE.Vector3(0.0, 0.602, -0.138),
        new THREE.Vector3(-0.078, 0.606, -0.112),
        new THREE.Vector3(-0.118, 0.608, -0.032),
        new THREE.Vector3(-0.114, 0.585, 0.072),
        new THREE.Vector3(-0.068, 0.532, 0.146),
      ],
      36,
      0.0112,
      0.0046,
      this.chokerChainGroup,
    );

    // Secondary longer Cuban chain + beveled octagonal diamond medallion (for Double / Gold Cuban)
    buildCurveChain(
      [
        new THREE.Vector3(0.0, 0.436, 0.188),
        new THREE.Vector3(0.064, 0.47, 0.18),
        new THREE.Vector3(0.116, 0.54, 0.132),
        new THREE.Vector3(0.128, 0.604, 0.024),
        new THREE.Vector3(0.088, 0.604, -0.104),
        new THREE.Vector3(0.0, 0.6, -0.142),
        new THREE.Vector3(-0.088, 0.604, -0.104),
        new THREE.Vector3(-0.128, 0.604, 0.024),
        new THREE.Vector3(-0.116, 0.54, 0.132),
        new THREE.Vector3(-0.064, 0.47, 0.18),
      ],
      40,
      0.0108,
      0.0042,
      this.longPendantChainGroup,
    );

    const bail = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.0065, 0.0022, 8, 12)),
      this.necklaceMetalMat,
    );
    bail.position.set(0, 0.425, 0.19);
    bail.rotation.y = Math.PI / 2;
    const medFrame = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.02, 0.02, 0.006, 8)),
      this.necklaceMetalMat,
    );
    medFrame.rotation.x = Math.PI / 2;
    medFrame.position.set(0, 0.404, 0.19);
    const medGem = new THREE.Mesh(trackGeo(new THREE.OctahedronGeometry(0.011, 0)), this.diamondMat);
    medGem.scale.set(1.0, 1.1, 0.48);
    medGem.position.set(0, 0.404, 0.194);
    this.longPendantChainGroup.add(bail, medFrame, medGem);

    this.upperBody3POnly.add(this.chokerChainGroup, this.longPendantChainGroup);

    // =========================================================================
    // SCULPTED ATHLETIC NECK, CHISELED ARTIST HEAD, STUD EARRINGS, SHADES & HAIR
    // =========================================================================
    const neckMesh = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.052, 0.062, 0.14, 18)),
      this.skinMat,
    );
    neckMesh.position.set(0, 0.625, 0.002);
    neckMesh.castShadow = true;
    this.upperBody3POnly.add(neckMesh);

    this.headGroup.position.set(0, 0.742, 0.01);
    this.upperBody3POnly.add(this.headGroup);

    const headMesh = new THREE.Mesh(trackGeo(createSculptedArtistHeadGeometry()), this.faceMat);
    headMesh.castShadow = true;
    headMesh.receiveShadow = true;
    this.headGroup.add(headMesh);

    // Sculpted 3D Ears + Gleaming Iced Diamond Stud Earrings
    const earGeo = trackGeo(new THREE.SphereGeometry(0.023, 12, 10));
    const studGeo = trackGeo(new THREE.OctahedronGeometry(0.0052, 0));
    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(earGeo, this.skinMat);
      ear.scale.set(0.42, 1.08, 0.72);
      ear.position.set(side * 0.111, -0.005, -0.008);
      const stud = new THREE.Mesh(studGeo, this.diamondMat);
      stud.position.set(side * 0.115, -0.024, -0.002);
      this.headGroup.add(ear, stud);
    }

    // Swappable Eyewear (Rimless Amber Tint & Dark Street Shades)
    this.rimlessShadesMesh = this.buildEyewear(trackGeo, 'rimless');
    this.darkShadesMesh = this.buildEyewear(trackGeo, 'dark');
    this.eyewearGroup.add(this.rimlessShadesMesh, this.darkShadesMesh);
    this.headGroup.add(this.eyewearGroup);

    // 5 Swappable Hair Styles (all strictly clearing the sculpted skull!)
    this.hairGroups = {
      'freeform-twists': this.buildFreeformCrownTwists(trackGeo),
      'atlanta-dreads': this.buildAtlantaDreads(trackGeo),
      'high-top-fade': this.buildHighTopFade(trackGeo),
      cornrows: this.buildCornrows(trackGeo),
      buzzcut: this.buildBuzzcut(trackGeo),
    };
    this.headGroup.add(
      this.hairGroups['freeform-twists'],
      this.hairGroups['atlanta-dreads'],
      this.hairGroups['high-top-fade'],
      this.hairGroups.cornrows,
      this.hairGroups.buzzcut,
    );

    // =========================================================================
    // 3RD-PERSON ATHLETIC ARMS + ANATOMICAL HANDS + ICED WATCH & BRACELETS
    // =========================================================================
    const j3P: JewelryRefs = {
      leftBracelet: new THREE.Group(),
      rightBracelet: new THREE.Group(),
      watchGroup: null,
      accentRings: [],
      extraIcedRings: [],
    };
    this.jewelry3P = j3P;

    this.leftArm3P = this.buildStylizedArm(-1, trackGeo, j3P, false);
    this.rightArm3P = this.buildStylizedArm(1, trackGeo, j3P, false);
    this.leftArm3P.root.position.set(-0.214, 0.462, 0.004);
    this.rightArm3P.root.position.set(0.214, 0.462, 0.004);
    this.upperBody3POnly.add(this.leftArm3P.root, this.rightArm3P.root);

    // =========================================================================
    // FIRST-PERSON POV ARMS & DORSAL HANDS RIG (Exact Reference Layout!)
    // =========================================================================
    const jFP: JewelryRefs = {
      leftBracelet: new THREE.Group(),
      rightBracelet: new THREE.Group(),
      watchGroup: null,
      accentRings: [],
      extraIcedRings: [],
    };
    this.jewelryFP = jFP;

    this.fpLeftArm = this.buildStylizedArm(-1, trackGeo, jFP, true);
    this.fpRightArm = this.buildStylizedArm(1, trackGeo, jFP, true);
    this.fpArmsRoot.add(this.fpLeftArm.root, this.fpRightArm.root);

    this.applyCustomization(this.currentConfig);
    this.setCameraMode('pov');
  }

  /**
   * Builds sleek Rimless Amber-Tint or Dark Street Shades seated cleanly on the nose bridge.
   */
  private buildEyewear(
    trackGeo: <T extends THREE.BufferGeometry>(g: T) => T,
    variant: 'rimless' | 'dark',
  ): THREE.Group {
    const g = new THREE.Group();
    const lensMat =
      variant === 'rimless'
        ? this.shadesLensMat
        : new THREE.MeshStandardMaterial({
            color: 0x151417,
            roughness: 0.08,
            metalness: 0.72,
            envMapIntensity: 1.8,
          });
    if (variant === 'dark') this.materials.push(lensMat);

    const lensGeo = trackGeo(new THREE.BoxGeometry(0.044, 0.025, 0.004));
    const frameGeo = trackGeo(new THREE.BoxGeometry(0.048, 0.029, 0.003));
    const templeGeo = trackGeo(new THREE.BoxGeometry(0.004, 0.0045, 0.115));

    for (const side of [-1, 1]) {
      const lens = new THREE.Mesh(lensGeo, lensMat);
      lens.position.set(side * 0.036, 0.015, 0.129);
      lens.rotation.y = side * 0.16;
      g.add(lens);

      if (variant === 'dark') {
        const rim = new THREE.Mesh(frameGeo, this.bootSoleMat);
        rim.position.set(side * 0.036, 0.015, 0.127);
        rim.rotation.y = side * 0.16;
        g.add(rim);
      }

      const temple = new THREE.Mesh(templeGeo, variant === 'rimless' ? this.silverMetalMat : this.bootSoleMat);
      temple.position.set(side * 0.063, 0.018, 0.072);
      temple.rotation.y = side * -0.34;
      g.add(temple);
    }

    const bridge = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.026, 0.0038, 0.004)),
      variant === 'rimless' ? this.silverMetalMat : this.bootSoleMat,
    );
    bridge.position.set(0, 0.019, 0.131);
    g.add(bridge);
    return g;
  }

  /**
   * Freeform Crown Twists (Default — lush clustered curved frosted-tip locs matching reference!).
   * 38 organic thick twisted locs arching outward with natural gravity droop at the tips!
   */
  private buildFreeformCrownTwists(
    trackGeo: <T extends THREE.BufferGeometry>(g: T) => T,
  ): THREE.Group {
    const group = new THREE.Group();

    // Lush coiled crown pad sitting cleanly above the sharp barber fade hairline
    const crownBase = new THREE.Mesh(
      trackGeo(createOffsetScalpCapGeometry(0.008, 0.52, 0.22)),
      this.hairBaseMat,
    );
    crownBase.castShadow = true;
    group.add(crownBase);

    const tipBallGeo = trackGeo(new THREE.SphereGeometry(0.0132, 7, 6));

    // 4 dense organic rings from hairline perimeter up to the central crown crest
    const rings: {
      count: number;
      r: number;
      yBase: number;
      len: number;
      flare: number;
      droop: number;
      radius: number;
    }[] = [
      { count: 16, r: 0.094, yBase: 0.096, len: 0.068, flare: 0.92, droop: 0.032, radius: 0.0145 },
      { count: 11, r: 0.066, yBase: 0.118, len: 0.072, flare: 0.66, droop: 0.026, radius: 0.0142 },
      { count: 7, r: 0.038, yBase: 0.132, len: 0.074, flare: 0.36, droop: 0.016, radius: 0.0138 },
      { count: 4, r: 0.014, yBase: 0.14, len: 0.068, flare: 0.14, droop: 0.01, radius: 0.0135 },
    ];

    let idx = 0;
    for (const ring of rings) {
      for (let i = 0; i < ring.count; i++) {
        idx++;
        const angle = (i / ring.count) * Math.PI * 2 + ring.r * 13.0;
        const jA = ((idx * 37) % 13) / 13 - 0.5;
        const jB = ((idx * 23) % 11) / 11 - 0.5;
        const a = angle + jA * 0.24;
        const sinA = Math.sin(a);
        const cosA = Math.cos(a);

        // Front forehead row sits slightly higher & curls forward softly over the upper hairline
        const isFront = cosA > 0.35;
        const frontLift = isFront ? 0.012 : 0;
        const p0 = new THREE.Vector3(
          sinA * ring.r,
          ring.yBase + frontLift,
          cosA * ring.r * 1.06 - 0.004,
        );

        const len = ring.len * (0.88 + ((idx * 19) % 7) * 0.04);
        const spread = ring.flare + jB * 0.12;
        const twistSide = (idx % 2 === 0 ? 1 : -1) * 0.009;

        // Arch upward & outward to mid-point (dark coiled roots)
        const pMid = new THREE.Vector3(
          p0.x + sinA * len * spread * 0.58 + cosA * twistSide,
          p0.y + len * (0.62 - spread * 0.18),
          p0.z + cosA * len * spread * 0.58 - sinA * twistSide,
        );
        // Gently droop/curl outward at the honey-frosted tip!
        const pEnd = new THREE.Vector3(
          p0.x + sinA * len * spread * 1.06 - cosA * twistSide * 0.5,
          pMid.y + len * (0.28 - spread * 0.22) - ring.droop,
          p0.z + cosA * len * spread * 1.06 + sinA * twistSide * 0.5,
        );

        const baseCurve = new THREE.CatmullRomCurve3([
          p0,
          p0.clone().lerp(pMid, 0.55).add(new THREE.Vector3(0, 0.006, 0)),
          pMid,
        ]);
        const baseMesh = new THREE.Mesh(
          trackGeo(new THREE.TubeGeometry(baseCurve, 5, ring.radius, 7, false)),
          this.hairBaseMat,
        );
        baseMesh.castShadow = true;
        group.add(baseMesh);

        const tipCurve = new THREE.CatmullRomCurve3([
          pMid,
          pMid.clone().lerp(pEnd, 0.52).add(new THREE.Vector3(0, 0.004, 0)),
          pEnd,
        ]);
        const tipMesh = new THREE.Mesh(
          trackGeo(new THREE.TubeGeometry(tipCurve, 5, ring.radius * 0.9, 7, false)),
          this.hairTipMat,
        );
        tipMesh.castShadow = true;
        group.add(tipMesh);

        const tipCap = new THREE.Mesh(tipBallGeo, this.hairTipMat);
        tipCap.position.copy(pEnd);
        group.add(tipCap);
      }
    }

    return group;
  }

  /**
   * 22-Loc Layered Cascading Atlanta Dreads with metallic cuffs (zero skull clipping).
   */
  private buildAtlantaDreads(
    trackGeo: <T extends THREE.BufferGeometry>(g: T) => T,
  ): THREE.Group {
    const group = new THREE.Group();

    const scalpCap = new THREE.Mesh(
      trackGeo(createOffsetScalpCapGeometry(0.009, 0.5, 0.05)),
      this.hairBaseMat,
    );
    scalpCap.castShadow = true;
    group.add(scalpCap);

    const tipBallGeo = trackGeo(new THREE.SphereGeometry(0.0118, 8, 6));
    const cuffGeo = trackGeo(new THREE.TorusGeometry(0.0132, 0.0034, 6, 12));
    cuffGeo.rotateX(Math.PI / 2);

    const outerAngles: number[] = [];
    for (let i = 0; i < 14; i++) {
      outerAngles.push(THREE.MathUtils.lerp(0.56, Math.PI * 2 - 0.56, i / 13));
    }
    const innerAngles: number[] = [0.78, 1.38, 2.02, 2.74, 3.54, 4.26, 4.9, 5.5];

    const addLoc = (angle: number, isInner: boolean, idx: number) => {
      const sinA = Math.sin(angle);
      const cosA = Math.cos(angle);
      const isTemple = cosA > 0.35;

      const r0 = isInner ? 0.038 : 0.066;
      const r1 = isTemple ? 0.144 : isInner ? 0.156 : 0.15;
      const r2 = isTemple ? 0.156 : isInner ? 0.172 : 0.165;
      const dropY = isTemple ? -0.025 - (idx % 2) * 0.018 : -0.138 - (idx % 3) * 0.024;
      const waveSign = idx % 2 === 0 ? 1 : -1;

      const p0 = new THREE.Vector3(sinA * r0, isInner ? 0.162 : 0.156, cosA * r0 - 0.005);
      const p1 = new THREE.Vector3(sinA * r1, isInner ? 0.135 : 0.128, cosA * r1 - 0.005);
      const pMid = new THREE.Vector3(
        Math.sin(angle + 0.055 * waveSign) * (r2 * 0.96),
        (0.11 + dropY) * 0.5,
        Math.cos(angle + 0.055 * waveSign) * (r2 * 0.96) - 0.005,
      );
      const pEnd = new THREE.Vector3(
        Math.sin(angle - 0.04 * waveSign) * r2,
        dropY,
        Math.cos(angle - 0.04 * waveSign) * r2 - 0.005,
      );

      const upperMesh = new THREE.Mesh(
        trackGeo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([p0, p1, pMid]), 8, 0.012, 8, false)),
        this.hairBaseMat,
      );
      upperMesh.castShadow = true;
      group.add(upperMesh);

      const lowerMesh = new THREE.Mesh(
        trackGeo(
          new THREE.TubeGeometry(
            new THREE.CatmullRomCurve3([pMid, pMid.clone().lerp(pEnd, 0.55), pEnd]),
            6,
            0.0114,
            8,
            false,
          ),
        ),
        this.hairTipMat,
      );
      lowerMesh.castShadow = true;
      group.add(lowerMesh);

      const tipCap = new THREE.Mesh(tipBallGeo, this.hairTipMat);
      tipCap.position.copy(pEnd);
      group.add(tipCap);

      if (idx === 1 || idx === 6 || idx === 12) {
        const cuff = new THREE.Mesh(cuffGeo, this.silverMetalMat);
        cuff.position.copy(pMid).lerp(pEnd, 0.5);
        group.add(cuff);
      }
    };

    outerAngles.forEach((a, i) => addLoc(a, false, i));
    innerAngles.forEach((a, i) => addLoc(a, true, i + 14));
    return group;
  }

  /**
   * Sleek Barbered '90s High-Top Fade sitting cleanly on the sculpted skull.
   */
  private buildHighTopFade(
    trackGeo: <T extends THREE.BufferGeometry>(g: T) => T,
  ): THREE.Group {
    const group = new THREE.Group();

    const scalpBase = new THREE.Mesh(
      trackGeo(createOffsetScalpCapGeometry(0.0055, 0.52, 0.14)),
      this.hairBaseMat,
    );
    scalpBase.castShadow = true;
    group.add(scalpBase);

    const lowerPts: THREE.Vector2[] = [
      new THREE.Vector2(0.098, 0.094),
      new THREE.Vector2(0.109, 0.125),
      new THREE.Vector2(0.112, 0.156),
    ];
    const midTower = new THREE.Mesh(
      trackGeo(new THREE.LatheGeometry(lowerPts, 28)),
      this.hairBaseMat,
    );
    midTower.scale.set(0.98, 1, 1.07);
    midTower.position.set(0, 0, -0.005);
    midTower.castShadow = true;

    const topPts: THREE.Vector2[] = [
      new THREE.Vector2(0.112, 0.156),
      new THREE.Vector2(0.113, 0.18),
      new THREE.Vector2(0.102, 0.191),
      new THREE.Vector2(0.0, 0.195),
    ];
    const crown = new THREE.Mesh(trackGeo(new THREE.LatheGeometry(topPts, 28)), this.hairTipMat);
    crown.scale.set(0.98, 1, 1.07);
    crown.position.set(0, 0, -0.005);
    crown.castShadow = true;

    group.add(midTower, crown);
    return group;
  }

  /**
   * 9 Sculpted Cornrow Braids hugging the scalp from hairline to nape with hanging braided ends.
   */
  private buildCornrows(
    trackGeo: <T extends THREE.BufferGeometry>(g: T) => T,
  ): THREE.Group {
    const group = new THREE.Group();
    const pt: [number, number, number] = [0, 0, 0];
    const beadGeo = trackGeo(new THREE.SphereGeometry(0.0085, 7, 6));

    const rowOffsets = [-0.66, -0.5, -0.34, -0.17, 0, 0.17, 0.34, 0.5, 0.66];
    for (let r = 0; r < rowOffsets.length; r++) {
      const lateral = rowOffsets[r];
      const curvePts: THREE.Vector3[] = [];
      const steps = 9;
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        // Sweep from front hairline (angle +0.85) over crown to nape (-1.45)
        const pitch = THREE.MathUtils.lerp(0.88, -1.58, t);
        const ux = lateral * (1 - t * 0.18);
        const rem = Math.sqrt(Math.max(0.01, 1 - ux * ux));
        const uy = Math.cos(pitch) * rem;
        const uz = Math.sin(pitch) * rem;
        evalSculptedHeadPoint(ux, uy, uz, pt);
        curvePts.push(new THREE.Vector3(pt[0] + ux * 0.009, pt[1] + uy * 0.009, pt[2] + uz * 0.009));
      }
      // Hanging back braid tail
      const last = curvePts[curvePts.length - 1];
      const tailEnd = new THREE.Vector3(last.x * 1.05, last.y - 0.095, last.z - 0.025);
      curvePts.push(tailEnd);

      const braid = new THREE.Mesh(
        trackGeo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(curvePts), 18, 0.0095, 7, false)),
        this.hairBaseMat,
      );
      braid.castShadow = true;
      group.add(braid);

      const tip = new THREE.Mesh(beadGeo, this.hairTipMat);
      tip.position.copy(tailEnd);
      group.add(tip);
    }
    return group;
  }

  /**
   * Short Taper Buzzcut sitting cleanly outside the sculpted crown.
   */
  private buildBuzzcut(
    trackGeo: <T extends THREE.BufferGeometry>(g: T) => T,
  ): THREE.Group {
    const group = new THREE.Group();
    const buzz = new THREE.Mesh(
      trackGeo(createOffsetScalpCapGeometry(0.007, 0.48, -0.02)),
      this.hairBaseMat,
    );
    buzz.castShadow = true;
    group.add(buzz);
    return group;
  }

  /**
   * Builds an athletic multi-joint arm supporting ALL upper outfits (long sleeves OR bare tee forearm),
   * stacked double iced bracelets, an iced-out presidential watch on the left wrist, and
   * anatomical dorsal hands with wide iced pavé diamond bands (exact match to POV reference!).
   */
  private buildStylizedArm(
    side: -1 | 1,
    trackGeo: <T extends THREE.BufferGeometry>(g: T) => T,
    jewelryOut: JewelryRefs,
    isFirstPerson: boolean,
  ): ArmRig {
    const armRoot = new THREE.Group();

    const shoulderCapMesh = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.086, 16, 12)),
      this.upperMainMat,
    );
    shoulderCapMesh.scale.set(0.98, 0.96, 0.94);
    shoulderCapMesh.castShadow = !isFirstPerson;
    armRoot.add(shoulderCapMesh);

    const upperSleeveMesh = new THREE.Mesh(
      this.upperSleeveGeos['baggy-hoodie'],
      this.upperMainMat,
    );
    upperSleeveMesh.castShadow = !isFirstPerson;
    upperSleeveMesh.receiveShadow = true;
    armRoot.add(upperSleeveMesh);

    // Twin parallel Track Jacket racing stripes hugging upper sleeve taper tightly
    const upperTrackStripes = new THREE.Group();
    const uStripeGeo = trackGeo(new THREE.BoxGeometry(0.012, 0.21, 0.009));
    for (const offset of [-0.013, 0.013]) {
      const s = new THREE.Mesh(uStripeGeo, this.trackStripeMat);
      if (isFirstPerson) {
        s.position.set(-side * 0.044 + offset * 0.65, -0.114, 0.068 + offset * 0.45);
      } else {
        s.position.set(side * 0.079, -0.112, offset);
        s.rotation.z = -side * 0.03;
      }
      upperTrackStripes.add(s);
    }
    upperTrackStripes.visible = false;
    armRoot.add(upperTrackStripes);

    // Signature MA-1 Vintage Bomber zippered utility pocket + crimson/terracotta pull tag on left upper sleeve
    let bomberPocketGroup: THREE.Group | null = null;
    if (!isFirstPerson && side === -1) {
      bomberPocketGroup = new THREE.Group();
      const bPouch = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.018, 0.092, 0.068)),
        this.upperRibMat,
      );
      bPouch.position.set(-0.088, -0.112, 0.004);
      const bZip = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.008, 0.076, 0.009)),
        this.silverMetalMat,
      );
      bZip.position.set(-0.097, -0.112, 0.022);
      const bTag = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.006, 0.056, 0.018)),
        this.bomberTagMat,
      );
      bTag.position.set(-0.102, -0.168, 0.024);
      bTag.rotation.z = -0.12;
      bomberPocketGroup.add(bPouch, bZip, bTag);
      bomberPocketGroup.visible = false;
      armRoot.add(bomberPocketGroup);
    }

    const forearmGroup = new THREE.Group();
    forearmGroup.position.set(0, -0.23, 0);
    armRoot.add(forearmGroup);

    const elbowCapMesh = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.075, 14, 10)),
      this.upperMainMat,
    );
    elbowCapMesh.castShadow = !isFirstPerson;
    forearmGroup.add(elbowCapMesh);

    // Long sleeve forearm (weighted cloth geometry swapped per jacket style in applyCustomization!)
    const sleeveLen = isFirstPerson ? 0.205 : 0.232;
    const forearmSleeveMesh = new THREE.Mesh(
      isFirstPerson
        ? this.forearmSleeveGeosFP['baggy-hoodie']
        : this.forearmSleeveGeos3P['baggy-hoodie'],
      this.upperMainMat,
    );
    forearmSleeveMesh.castShadow = !isFirstPerson;
    forearmSleeveMesh.receiveShadow = true;
    forearmGroup.add(forearmSleeveMesh);

    // Twin parallel Track Jacket racing stripes angled flush along the forearm taper (zero cuff overhang!)
    const forearmTrackStripes = new THREE.Group();
    const fStripeGeo = trackGeo(new THREE.BoxGeometry(0.012, sleeveLen * 0.88, 0.009));
    for (const offset of [-0.013, 0.013]) {
      const s = new THREE.Mesh(fStripeGeo, this.trackStripeMat);
      if (isFirstPerson) {
        s.position.set(-side * 0.042 + offset * 0.65, -sleeveLen * 0.46, 0.07 + offset * 0.32);
        s.rotation.x = 0.09;
      } else {
        // Angle inward toward wrist cuff (from r~0.080 at elbow down to r~0.064 near cuff)
        s.position.set(side * 0.076, -sleeveLen * 0.45, offset);
        s.rotation.z = -side * 0.085;
      }
      forearmTrackStripes.add(s);
    }
    forearmTrackStripes.visible = false;
    forearmGroup.add(forearmTrackStripes);

    const cuffMesh = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.056, 0.046, 0.046, 18)),
      this.upperRibMat,
    );
    cuffMesh.position.set(0, -sleeveLen - 0.018, 0);
    cuffMesh.castShadow = !isFirstPerson;
    forearmGroup.add(cuffMesh);

    // Exposed sculpted bare forearm (shown when wearing Boxy Street Tee!)
    const bareForearmMesh = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.052, 0.036, 0.275, 14)),
      this.skinMat,
    );
    bareForearmMesh.position.set(0, -0.145, 0);
    bareForearmMesh.castShadow = !isFirstPerson;
    bareForearmMesh.visible = false;
    forearmGroup.add(bareForearmMesh);

    // Wrist + Stacked Double Iced Bracelets + Iced Presidential Watch (Left Wrist!)
    const wristGroup = new THREE.Group();
    wristGroup.position.set(0, -0.295, 0);
    forearmGroup.add(wristGroup);

    const wristSkin = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.035, 0.038, isFirstPerson ? 0.098 : 0.058, 14)),
      this.skinMat,
    );
    wristSkin.position.y = isFirstPerson ? 0.025 : 0.005;
    wristGroup.add(wristSkin);

    // Sleek Stacked Double Iced Cuban & Diamond Tennis Bracelets (flush & gleaming!)
    const braceletGroup = side === -1 ? jewelryOut.leftBracelet : jewelryOut.rightBracelet;
    const brLinkGeo = trackGeo(
      new THREE.TorusGeometry(isFirstPerson ? 0.0068 : 0.0064, isFirstPerson ? 0.0028 : 0.0026, 8, 12),
    );
    const tennisBandGeo = trackGeo(new THREE.TorusGeometry(0.0395, 0.0034, 8, 24));
    const tennisGemGeo = trackGeo(new THREE.OctahedronGeometry(isFirstPerson ? 0.0036 : 0.0032, 0));
    const brLinks = 18;
    for (let i = 0; i < brLinks; i++) {
      const a = (i / brLinks) * Math.PI * 2;
      const cx = Math.cos(a) * 0.0395;
      const cz = Math.sin(a) * 0.0395;
      const link = new THREE.Mesh(brLinkGeo, this.silverMetalMat);
      link.position.set(cx, -0.005, cz);
      link.rotation.y = -a + Math.PI / 2;
      link.rotation.x = i % 2 === 0 ? 0.45 : -0.45;
      braceletGroup.add(link);

      // Flush pavé tennis diamond row right above the Cuban bracelet!
      const gem = new THREE.Mesh(tennisGemGeo, this.diamondMat);
      gem.position.set(Math.cos(a) * 0.0415, 0.009, Math.sin(a) * 0.0415);
      braceletGroup.add(gem);
    }
    const tennisRing = new THREE.Mesh(tennisBandGeo, this.silverMetalMat);
    tennisRing.rotation.x = Math.PI / 2;
    tennisRing.position.y = 0.009;
    braceletGroup.add(tennisRing);
    wristGroup.add(braceletGroup);

    // Iced-Out Presidential Watch on the left wrist (dorsal face toward +Z!)
    if (side === -1) {
      const watch = new THREE.Group();
      watch.position.set(0, 0.025, 0);
      const strap = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.041, 0.041, 0.018, 18, 1, true)),
        this.silverMetalMat,
      );
      const caseRim = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.02, 0.02, 0.009, 18)),
        this.silverMetalMat,
      );
      caseRim.rotation.x = Math.PI / 2;
      caseRim.position.set(0, 0, 0.039);
      const bezelIce = new THREE.Mesh(
        trackGeo(new THREE.TorusGeometry(0.0185, 0.003, 8, 18)),
        this.diamondMat,
      );
      bezelIce.position.set(0, 0, 0.043);
      const dial = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.0155, 0.0155, 0.004, 18)),
        this.watchFaceMat,
      );
      dial.rotation.x = Math.PI / 2;
      dial.position.set(0, 0, 0.042);
      watch.add(strap, caseRim, bezelIce, dial);
      wristGroup.add(watch);
      jewelryOut.watchGroup = watch;
    }

    // =========================================================================
    // ANATOMICAL SCULPTED HAND (True Left/Right Chirality!)
    // Dorsal side = +Z, Palm = -Z, Fingers = -Y, Thumb = side * X
    // (When viewed dorsal-up in POV via Ry(PI)+Rx(1.72), thumb flips to -side * X = INWARD!)
    // =========================================================================
    const handGroup = new THREE.Group();
    handGroup.position.set(0, -0.042, 0);
    wristGroup.add(handGroup);

    // Smooth organic sculpted metacarpal back-of-hand (zero boxy corners!)
    const palmGeo = trackGeo(new THREE.SphereGeometry(0.044, 18, 14));
    palmGeo.scale(1.02, 1.08, 0.44);
    const palmMesh = new THREE.Mesh(palmGeo, this.skinMat);
    palmMesh.position.set(0, -0.036, 0);
    palmMesh.castShadow = !isFirstPerson;
    handGroup.add(palmMesh);

    // Smooth wrist-to-hand bridge so wrist flows seamlessly into dorsal hand
    const wristBridge = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.034, 0.041, 0.036, 16)),
      this.skinMat,
    );
    wristBridge.scale.set(1.0, 1.0, 0.56);
    wristBridge.position.set(0, -0.01, 0);
    handGroup.add(wristBridge);

    // Subtle sculpted dorsal knuckle ridge across the 4 finger roots
    const knuckleGeo = trackGeo(new THREE.SphereGeometry(0.0108, 10, 8));

    // Smooth sculpted thumb muscle pad (thenar web) + articulated Thumb at side * X
    const thenarPad = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.02, 10, 8)),
      this.skinMat,
    );
    thenarPad.scale.set(0.9, 1.25, 0.72);
    thenarPad.position.set(side * 0.032, -0.024, -0.005);
    handGroup.add(thenarPad);

    const thumbPivot = new THREE.Group();
    thumbPivot.position.set(side * 0.039, -0.032, -0.004);
    thumbPivot.rotation.set(isFirstPerson ? 0.12 : 0.2, side * 0.28, side * 0.54);
    const thumbBase = new THREE.Mesh(
      trackGeo(new THREE.CapsuleGeometry(0.0108, 0.028, 5, 10)),
      this.skinMat,
    );
    thumbBase.position.set(0, -0.016, 0);
    const thumbTip = new THREE.Mesh(
      trackGeo(new THREE.CapsuleGeometry(0.0092, 0.023, 5, 10)),
      this.skinMat,
    );
    thumbTip.position.set(0, -0.042, -0.004);
    thumbTip.rotation.x = 0.16;
    const thumbNail = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.0068, 8, 6)),
      this.nailMat,
    );
    thumbNail.scale.set(0.95, 1.2, 0.35);
    thumbNail.position.set(0, -0.052, 0.006);
    thumbPivot.add(thumbBase, thumbTip, thumbNail);
    handGroup.add(thumbPivot);

    // 4 Articulated Tapered Fingers (Index near thumb at side*0.03 -> Pinky at -side*0.03)
    const fingerSpecs = [
      { x: side * 0.03, yOff: 0.002, len1: 0.035, len2: 0.028, r: 0.0094, spread: side * 0.08, ringTier: 'accent' as const },
      { x: side * 0.01, yOff: -0.002, len1: 0.041, len2: 0.032, r: 0.0098, spread: side * 0.02, ringTier: 'iced' as const },
      { x: -side * 0.01, yOff: 0.0, len1: 0.037, len2: 0.029, r: 0.0093, spread: -side * 0.04, ringTier: 'accent' as const },
      { x: -side * 0.029, yOff: 0.008, len1: 0.029, len2: 0.023, r: 0.0082, spread: -side * 0.11, ringTier: 'iced' as const },
    ];

    // Sleek wide gleaming pavé iced ring band + oval dorsal fingernail
    const paveBandGeo = trackGeo(new THREE.CylinderGeometry(0.0108, 0.0108, 0.013, 14));
    const paveGemGeo = trackGeo(new THREE.OctahedronGeometry(0.0038, 0));
    const nailGeo = trackGeo(new THREE.SphereGeometry(0.0062, 8, 6));
    const fingerPivots: THREE.Group[] = [];
    const knucklePivots: THREE.Group[] = [];

    for (const f of fingerSpecs) {
      // Sculpted dorsal knuckle bump
      const kn = new THREE.Mesh(knuckleGeo, this.skinMat);
      kn.position.set(f.x, -0.07 + f.yOff, 0.006);
      kn.scale.set(1.0, 0.9, 0.72);
      handGroup.add(kn);

      const fPivot = new THREE.Group();
      fPivot.position.set(f.x, -0.072 + f.yOff, 0);
      // Natural gentle downward finger curl toward palm (-Z)!
      fPivot.rotation.set(isFirstPerson ? 0.14 : 0.24, 0, f.spread);
      fingerPivots.push(fPivot);

      const seg1 = new THREE.Mesh(
        trackGeo(new THREE.CapsuleGeometry(f.r, f.len1, 5, 10)),
        this.skinMat,
      );
      seg1.position.set(0, -f.len1 * 0.5, 0);
      fPivot.add(seg1);

      const knucklePivot = new THREE.Group();
      knucklePivot.position.set(0, -f.len1, 0);
      knucklePivot.rotation.x = isFirstPerson ? 0.18 : 0.3;
      knucklePivots.push(knucklePivot);

      const seg2 = new THREE.Mesh(
        trackGeo(new THREE.CapsuleGeometry(f.r * 0.85, f.len2, 5, 10)),
        this.skinMat,
      );
      seg2.position.set(0, -f.len2 * 0.5, 0);
      knucklePivot.add(seg2);

      // Sleek oval dorsal fingernail on +Z side
      const nail = new THREE.Mesh(nailGeo, this.nailMat);
      nail.scale.set(0.95, 1.32, 0.36);
      nail.position.set(0, -f.len2 * 0.94, f.r * 0.72);
      knucklePivot.add(nail);
      fPivot.add(knucklePivot);

      // Gleaming Wide Iced-Out Pavé Ring Band wrapping the proximal phalanx
      const ringHolder = new THREE.Group();
      ringHolder.position.set(0, -f.len1 * 0.42, 0);
      const band = new THREE.Mesh(paveBandGeo, this.silverMetalMat);
      ringHolder.add(band);
      for (let gIdx = 0; gIdx < 5; gIdx++) {
        const ga = ((gIdx - 2) / 2.2) * (Math.PI * 0.48);
        const gem = new THREE.Mesh(paveGemGeo, this.diamondMat);
        gem.position.set(Math.sin(ga) * 0.0112, 0, Math.cos(ga) * 0.0112);
        ringHolder.add(gem);
      }
      fPivot.add(ringHolder);

      if (f.ringTier === 'accent') {
        jewelryOut.accentRings.push(ringHolder);
      } else {
        jewelryOut.extraIcedRings.push(ringHolder);
      }

      handGroup.add(fPivot);
    }

    if (isFirstPerson) {
      // TRUE DORSAL POV HAND POSE matching right side of user's reference image!
      // Ry(PI) turns dorsal (+Z) -> -Z & thumb (side*X) -> -side*X (INWARD!);
      // then Rx(1.74) points arms forward & slightly upward from lower corners so the broad
      // dorsal back of both hands, iced watch dial, nails, and wide pavé rings face the viewer!
      handGroup.scale.setScalar(1.06);
      armRoot.position.set(side * 0.34, -0.41, -0.02);
      armRoot.rotation.set(1.72, Math.PI + side * 0.14, -side * 0.36);
      forearmGroup.rotation.set(-0.04, 0, 0);
      handGroup.rotation.set(-0.08, side * 0.06, 0);
    } else {
      // Confident athletic streetwear standing stance (dorsal outward, thumbs forward, palms to thighs!)
      armRoot.rotation.set(0.06, 0, side * 0.12);
      forearmGroup.rotation.set(-0.22, 0, -side * 0.06);
      handGroup.rotation.set(0.04, -side * 1.25, 0);
    }

    return {
      root: armRoot,
      forearm: forearmGroup,
      hand: handGroup,
      thumbPivot,
      fingerPivots,
      knucklePivots,
      shoulderCapMesh,
      upperSleeveMesh,
      elbowCapMesh,
      forearmSleeveMesh,
      cuffMesh,
      bareForearmMesh,
      upperTrackStripes,
      forearmTrackStripes,
      bomberPocketGroup,
      isFirstPerson,
    };
  }

  /**
   * Real-time visual customization update — swaps modular 3D garments, repaints the
   * 512x512 hip-hop artist face texture, and updates materials in O(1) without resetting animations.
   */
  public applyCustomization(config: CharacterCustomization): void {
    this.currentConfig = { ...config };

    // 1. Skin tone & 512x512 graphic-novel artist face texture
    const skinPreset = getSkinPreset(config.skinTone);
    const hairPreset = getHairColorPreset(config.hairColor);
    this.skinMat.color.set(skinPreset.hex);
    this.nailMat.color.set(skinPreset.hex).lerp(new THREE.Color(0xf6e6d8), 0.36);

    paintArtistFaceCanvas(
      this.faceCanvas,
      skinPreset.hex,
      hairPreset.hex,
      config.faceArchetype,
      config.hairStyle,
    );
    this.faceTexture.needsUpdate = true;

    // 2. Hair styles & dual-tone hair color (Frosted Tips!)
    this.hairGroups['freeform-twists'].visible = config.hairStyle === 'freeform-twists';
    this.hairGroups['atlanta-dreads'].visible = config.hairStyle === 'atlanta-dreads';
    this.hairGroups['high-top-fade'].visible = config.hairStyle === 'high-top-fade';
    this.hairGroups.cornrows.visible = config.hairStyle === 'cornrows';
    this.hairGroups.buzzcut.visible = config.hairStyle === 'buzzcut';

    this.hairBaseMat.color.set(hairPreset.hex);
    this.hairTipMat.color.set(hairPreset.secondaryHex ?? hairPreset.hex);

    // 3. Upper outfit style + colorway (synced across 3P torso AND 1P POV sleeves!)
    for (const key of Object.keys(this.upperStyleGroups) as UpperStyleId[]) {
      this.upperStyleGroups[key].visible = config.upperStyle === key;
    }

    const upperPreset = getUpperColorPreset(config.upperColor);
    this.upperMainMat.color.set(upperPreset.hex);
    this.upperRibMat.color.set(upperPreset.hex).multiplyScalar(0.8);
    this.upperInnerMat.color.set(upperPreset.hex).multiplyScalar(0.5);
    this.pufferMat.color.set(upperPreset.hex);
    this.trackNylonMat.color.set(upperPreset.hex);

    const inkHex = upperPreset.secondaryHex ?? '#eadec8';
    this.upperAccentMat.color.set(inkHex);
    this.trackStripeMat.color.set(inkHex === '#25211e' ? '#24211f' : '#f4ecdc');
    const scriptTex = this.scriptTextures[inkHex];
    if (scriptTex) {
      this.atlantaScriptMat.map = scriptTex;
      this.atlantaScriptMat.needsUpdate = true;
    }
    const teeTex = this.teeTextures[inkHex];
    if (teeTex) {
      this.streetTeeGraphicMat.map = teeTex;
      this.streetTeeGraphicMat.needsUpdate = true;
    }

    // Sync weighted sleeve meshes, materials, and streetwear accents in BOTH 3P and 1P POV!
    const sleeveProfile: ClothSleeveProfile =
      config.upperStyle === 'oversized-puffer'
        ? 'oversized-puffer'
        : config.upperStyle === 'vintage-bomber'
          ? 'vintage-bomber'
          : config.upperStyle === 'track-jacket'
            ? 'track-jacket'
            : 'baggy-hoodie';

    const sleeveMat =
      config.upperStyle === 'vintage-bomber'
        ? this.varsitySleeveMat
        : config.upperStyle === 'oversized-puffer'
          ? this.pufferMat
          : config.upperStyle === 'track-jacket'
            ? this.trackNylonMat
            : this.upperMainMat;
    const isShortSleeve = config.upperStyle === 'graphic-tee';
    const isTrack = config.upperStyle === 'track-jacket';
    const isBomber = config.upperStyle === 'vintage-bomber';

    for (const arm of [this.leftArm3P, this.rightArm3P, this.fpLeftArm, this.fpRightArm]) {
      arm.upperSleeveMesh.geometry = this.upperSleeveGeos[sleeveProfile];
      arm.forearmSleeveMesh.geometry = arm.isFirstPerson
        ? this.forearmSleeveGeosFP[sleeveProfile]
        : this.forearmSleeveGeos3P[sleeveProfile];

      arm.shoulderCapMesh.material = isShortSleeve ? this.upperMainMat : sleeveMat;
      arm.upperSleeveMesh.material = isShortSleeve ? this.upperMainMat : sleeveMat;
      arm.elbowCapMesh.material = sleeveMat;
      arm.forearmSleeveMesh.material = sleeveMat;

      arm.elbowCapMesh.visible = !isShortSleeve;
      arm.forearmSleeveMesh.visible = !isShortSleeve;
      arm.cuffMesh.visible = !isShortSleeve;
      arm.bareForearmMesh.visible = isShortSleeve;
      arm.upperTrackStripes.visible = isTrack;
      arm.forearmTrackStripes.visible = isTrack;
      if (arm.bomberPocketGroup) {
        arm.bomberPocketGroup.visible = isBomber;
      }
    }

    // 4. Lower outfit style + colorway
    for (const key of Object.keys(this.lowerMeshRefs) as LowerStyleId[]) {
      const active = config.lowerStyle === key;
      for (const obj of this.lowerMeshRefs[key]) {
        obj.visible = active;
      }
    }
    const lowerPreset = getLowerColorPreset(config.lowerColor);
    this.lowerMat.color.set(lowerPreset.hex);
    this.lowerDarkMat.color.set(lowerPreset.hex).multiplyScalar(0.78);

    // 5. Footwear style
    for (const key of Object.keys(this.footwearRefs) as FootwearStyleId[]) {
      const active = config.footwearStyle === key;
      for (const obj of this.footwearRefs[key]) {
        obj.visible = active;
      }
    }

    // 6. Necklaces (Iced Choker, Double + Pendant, Gold Cuban)
    const isPuffer = config.upperStyle === 'oversized-puffer';
    this.chokerChainGroup.visible =
      config.necklace === 'iced-choker' || config.necklace === 'double-iced';
    this.longPendantChainGroup.visible =
      config.necklace === 'double-iced' || config.necklace === 'gold-cuban';
    // Drape chains cleanly outside the thick high-loft Oversized Puffer baffles (zero clipping!)
    if (isPuffer) {
      this.chokerChainGroup.position.set(0, 0.036, 0.022);
      this.chokerChainGroup.scale.set(1.12, 1.0, 1.14);
      this.longPendantChainGroup.position.set(0, 0.024, 0.042);
      this.longPendantChainGroup.scale.set(1.12, 1.0, 1.12);
    } else {
      this.chokerChainGroup.position.set(0, 0, 0);
      this.chokerChainGroup.scale.set(1, 1, 1);
      this.longPendantChainGroup.position.set(0, 0, 0);
      this.longPendantChainGroup.scale.set(1, 1, 1);
    }
    if (config.necklace === 'gold-cuban') {
      this.necklaceMetalMat.color.set('#f2c86c');
    } else {
      this.necklaceMetalMat.color.set('#f2f6fa');
    }

    // 7. Wristwear (Iced Watch + Stacked Bracelets) & Pavé Rings
    const showWatch = config.bracelets === 'watch-and-ice';
    const showLeftBr =
      config.bracelets === 'left' ||
      config.bracelets === 'both' ||
      config.bracelets === 'watch-and-ice';
    const showRightBr = config.bracelets === 'both' || config.bracelets === 'watch-and-ice';
    const showAccentRings = config.rings === 'accent' || config.rings === 'iced-out';
    const showExtraRings = config.rings === 'iced-out';

    for (const j of [this.jewelry3P, this.jewelryFP]) {
      j.leftBracelet.visible = showLeftBr;
      j.rightBracelet.visible = showRightBr;
      if (j.watchGroup) j.watchGroup.visible = showWatch;
      for (const r of j.accentRings) r.visible = showAccentRings;
      for (const r of j.extraIcedRings) r.visible = showExtraRings;
    }

    // 8. Eyewear
    this.rimlessShadesMesh.visible = config.eyewear === 'tinted-rimless';
    this.darkShadesMesh.visible = config.eyewear === 'dark-shades';
  }

  /**
   * Attaches the procedural M4A1 rifle to BOTH the First-Person POV rig (parenting the customized
   * POV arms onto the weapon so hands/rings/watch/sleeves move in lockstep through Hip, ADS, Recoil & Reload)
   * and the Third-Person Customize rig (low-ready tactical carry).
   */
  public attachWeapon(povWeapon: THREE.Object3D, tpWeapon: THREE.Object3D): void {
    if (this.povWeaponObj) {
      this.fpArmsRoot.remove(this.povWeaponObj);
    }
    if (this.tpWeaponObj) {
      this.upperBody3POnly.remove(this.tpWeaponObj);
    }

    this.povWeaponObj = povWeapon;
    this.tpWeaponObj = tpWeapon;

    // Mount POV rifle under fpArmsRoot & re-parent customized POV arms onto the rifle root
    this.fpArmsRoot.add(povWeapon);
    povWeapon.add(this.fpLeftArm.root, this.fpRightArm.root);
    // Slightly scale POV hands for natural rifle ergonomics while preserving watch/ring clarity
    this.fpLeftArm.hand.scale.setScalar(0.88);
    this.fpRightArm.hand.scale.setScalar(0.88);

    // Curl fingers into authentic rifle grip poses (zero protruding open fingertips!)
    const applyPistolGripCurl = (arm: ArmRig) => {
      arm.thumbPivot.rotation.set(0.68, 0.24, 0.42);
      for (let i = 0; i < arm.fingerPivots.length; i++) {
        // Index finger rests near trigger; middle/ring/pinky wrap tightly around pistol grip
        const proxCurl = i === 0 ? 0.62 : 1.18;
        const distCurl = i === 0 ? 0.78 : 1.28;
        arm.fingerPivots[i].rotation.set(proxCurl, 0, 0);
        arm.knucklePivots[i].rotation.x = distCurl;
      }
    };
    const applyHandguardCupCurl = (arm: ArmRig) => {
      arm.thumbPivot.rotation.set(0.46, -0.24, -0.32);
      for (let i = 0; i < arm.fingerPivots.length; i++) {
        arm.fingerPivots[i].rotation.set(1.04, 0, 0);
        arm.knucklePivots[i].rotation.x = 1.18;
      }
    };

    applyPistolGripCurl(this.fpRightArm);
    applyHandguardCupCurl(this.fpLeftArm);
    applyPistolGripCurl(this.rightArm3P);
    applyHandguardCupCurl(this.leftArm3P);

    // Mount 3P rifle under upperBody3POnly in a clean low-ready tactical carry across waist/lower chest
    tpWeapon.position.set(0.015, 0.165, 0.245);
    tpWeapon.rotation.set(-0.22, 1.88, 0.08, 'YXZ');
    tpWeapon.scale.setScalar(0.96);
    this.upperBody3POnly.add(tpWeapon);
  }

  public setCameraMode(mode: CameraViewMode): void {
    this.currentMode = mode;
    if (mode === 'pov') {
      this.upperBody3POnly.visible = false;
      this.fpArmsRoot.visible = true;
    } else {
      this.upperBody3POnly.visible = true;
      this.fpArmsRoot.visible = false;
      this.fpArmsRoot.position.set(0, 0, 0);
      this.fpArmsRoot.rotation.set(0, 0, 0);
    }
  }

  public setVisible(visible: boolean): void {
    this.root.visible = visible;
    this.fpArmsRoot.visible = visible && this.currentMode === 'pov';
  }

  /**
   * Zero-GC per-frame animation consuming `PlayerController.animState`:
   * drives cohesive torso-sway on `fpArmsRoot`, phase-lagged multi-joint arm-swinging,
   * and synced look-down leg stride.
   */
  public updateAnimation(
    dt: number,
    elapsedTime: number,
    playerState: Readonly<PlayerState>,
    customizeTurnYaw: number,
    animState: Readonly<ProceduralAnimState>,
    weaponVisual?: Readonly<WeaponVisualState>,
  ): void {
    if (this.currentMode === 'customize') {
      this.root.position.set(playerState.x, playerState.y, playerState.z);
      this.smoothedYaw = damp(this.smoothedYaw, playerState.yaw + Math.PI + customizeTurnYaw, 10, dt);
      this.root.rotation.set(0, this.smoothedYaw, 0);

      const breathe = Math.sin(elapsedTime * 1.85) * 0.008;
      const sway = Math.sin(elapsedTime * 1.1) * 0.022;
      this.pelvisGroup.position.y = 0.9 + breathe;
      this.torsoGroup.rotation.set(0, 0, sway * 0.42);
      this.headGroup.rotation.set(
        Math.sin(elapsedTime * 0.85) * 0.022,
        Math.sin(elapsedTime * 0.58) * 0.068,
        0,
      );

      this.leftLeg.rotation.set(-0.025, 0.06, -0.025);
      this.rightLeg.rotation.set(0.025, -0.06, 0.025);

      if (this.tpWeaponObj) {
        // Subtle breathing micro-motion on the low-ready M4A1 carry
        this.tpWeaponObj.position.set(0.015, 0.165 + breathe * 0.8, 0.245);
        this.tpWeaponObj.rotation.set(-0.22 + breathe * 0.5, 1.88, 0.08, 'YXZ');
        this.tpWeaponObj.updateMatrix();

        // Transform exact pistol-grip & forward handguard anchors into upperBody3POnly space
        _tpGripLocal.set(0.0, -0.072, 0.088);
        _tpRailLocal.set(0.0, -0.024, -0.21);
        _tpGripInTorso.copy(_tpGripLocal).applyMatrix4(this.tpWeaponObj.matrix);
        _tpRailInTorso.copy(_tpRailLocal).applyMatrix4(this.tpWeaponObj.matrix);

        // Character's right arm (at +X = +0.214 in torso space) grips the M4A1 pistol grip
        _ikShoulder.set(0.214, 0.462, 0.004);
        _ikTarget.copy(_tpGripInTorso).addScaledVector(_ikY.set(0.026, 0.048, -0.022), 1);
        _ikPole.set(0.75, -0.45, -0.35);
        _ikDorsal.set(0.68, 0.35, 0.62);
        solveTwoBoneArmIK(this.rightArm3P, _ikShoulder, _ikTarget, _ikPole, _ikDorsal, 0.22, -0.14, 0);

        // Character's left arm (at -X = -0.214 in torso space) supports the forward rail handguard
        _ikShoulder.set(-0.214, 0.462, 0.004);
        _ikTarget.copy(_tpRailInTorso).addScaledVector(_ikY.set(-0.02, 0.014, -0.026), 1);
        _ikPole.set(-0.78, -0.52, -0.18);
        _ikDorsal.set(-0.52, -0.24, 0.82);
        solveTwoBoneArmIK(this.leftArm3P, _ikShoulder, _ikTarget, _ikPole, _ikDorsal, 0.2, 0.18, 0);
      } else {
        this.leftArm3P.root.rotation.set(0.06 + breathe * 1.3, 0, -0.12 - sway * 0.35);
        this.rightArm3P.root.rotation.set(0.06 + breathe * 1.3, 0, 0.12 + sway * 0.35);
        this.leftArm3P.forearm.rotation.set(-0.22 - breathe * 1.8, 0, 0.06);
        this.rightArm3P.forearm.rotation.set(-0.22 - breathe * 1.8, 0, -0.06);
      }
      return;
    }

    // FIRST-PERSON POV MODE
    const sinYaw = Math.sin(playerState.yaw);
    const cosYaw = Math.cos(playerState.yaw);

    // Anchor lower body cleanly beneath camera so looking down frames jeans & laced boots!
    const bodyBackOffset = 0.22;
    this.root.position.set(
      playerState.x + sinYaw * bodyBackOffset,
      playerState.y,
      playerState.z + cosYaw * bodyBackOffset,
    );
    this.root.rotation.set(0, playerState.yaw + Math.PI, 0);
    this.smoothedYaw = playerState.yaw + Math.PI;

    const targetPelvisY = playerState.isCrouching ? 0.64 : 0.9;
    this.pelvisGroup.position.y = damp(this.pelvisGroup.position.y, targetPelvisY, 13.0, dt);

    this.leftLeg.rotation.set(animState.leftLegSwingX, 0, 0);
    this.rightLeg.rotation.set(animState.rightLegSwingX, 0, 0);
    this.torsoGroup.rotation.set(
      animState.torsoPitchLean * 0.5,
      animState.torsoYawTwist * 0.5,
      animState.torsoRollZ * 0.5,
    );

    // 1. TORSO-SWAY LAYER on fpArmsRoot (tightens smoothly during ADS for steady aiming)
    const adsBlend = weaponVisual ? weaponVisual.adsBlend : 0;
    const swayScale = 1 - adsBlend * 0.78;
    const crouchLift = playerState.isCrouching ? -0.022 * swayScale : 0;
    this.fpArmsRoot.position.set(
      (animState.torsoSwayX + animState.lookSwayX) * swayScale,
      (animState.torsoSwayY + animState.lookSwayY) * swayScale + crouchLift,
      0,
    );
    this.fpArmsRoot.rotation.set(
      animState.torsoPitchLean * swayScale,
      animState.torsoYawTwist * swayScale,
      animState.torsoRollZ * swayScale,
    );

    if (this.povWeaponObj) {
      // 2. ARMED POV 2-BONE IK: Locks customized right hand to pistol grip & left hand to rail handguard
      const breathMicro = Math.sin(elapsedTime * 2.1) * 0.002 * (1 - adsBlend * 0.7);
      const reloadOffX = weaponVisual ? weaponVisual.leftHandReloadOffsetX : 0;
      const reloadOffY = weaponVisual ? weaponVisual.leftHandReloadOffsetY : 0;
      const reloadOffZ = weaponVisual ? weaponVisual.leftHandReloadOffsetZ : 0;

      // Right Arm -> Pistol Grip (curled fingers wrap pistol grip cleanly; sleeve, bracelet & rings visible!)
      _ikShoulder.set(0.24, -0.26 + breathMicro, 0.48);
      _ikTarget.set(0.022, -0.088, 0.132);
      _ikPole.set(0.58, -0.82, 0.18);
      _ikDorsal.set(0.86, 0.4, 0.16);
      solveTwoBoneArmIK(this.fpRightArm, _ikShoulder, _ikTarget, _ikPole, _ikDorsal, 0.2, 0.08, 0.04);

      // Left Arm -> Forward Quad-Rail Handguard (curled fingers cup underside of rail; iced watch gleams!)
      _ikShoulder.set(-0.34, -0.24 + breathMicro, 0.24);
      _ikTarget.set(
        -0.042 + reloadOffX,
        -0.068 + reloadOffY,
        -0.172 + reloadOffZ,
      );
      _ikPole.set(-0.72, -0.78, 0.1);
      _ikDorsal.set(-0.74, 0.42, 0.34);
      solveTwoBoneArmIK(this.fpLeftArm, _ikShoulder, _ikTarget, _ikPole, _ikDorsal, 0.14, -0.14, -0.08);
      return;
    }

    // Fallback unarmed multi-harmonic shoulder swing
    this.fpLeftArm.root.position.set(
      -0.34,
      -0.41 + animState.leftArmSwingY,
      -0.02 + animState.leftArmSwingZ,
    );
    this.fpRightArm.root.position.set(
      0.34,
      -0.41 + animState.rightArmSwingY,
      -0.02 + animState.rightArmSwingZ,
    );

    this.fpLeftArm.root.rotation.set(
      1.72 + animState.leftArmPitch,
      Math.PI - 0.14 + animState.leftArmSwingZ * 0.4,
      0.36 + animState.strafeRoll * 0.35,
    );
    this.fpRightArm.root.rotation.set(
      1.72 + animState.rightArmPitch,
      Math.PI + 0.14 - animState.rightArmSwingZ * 0.4,
      -0.36 + animState.strafeRoll * 0.35,
    );

    this.fpLeftArm.forearm.rotation.set(
      -0.04 - animState.leftElbowFlex * 0.85,
      0,
      -0.05 * animState.leftElbowFlex,
    );
    this.fpRightArm.forearm.rotation.set(
      -0.04 - animState.rightElbowFlex * 0.85,
      0,
      0.05 * animState.rightElbowFlex,
    );

    this.fpLeftArm.hand.rotation.set(
      -0.08 - animState.leftElbowFlex * 0.12,
      -0.06 + animState.leftHandRoll * 0.7,
      0,
    );
    this.fpRightArm.hand.rotation.set(
      -0.08 - animState.rightElbowFlex * 0.12,
      0.06 + animState.rightHandRoll * 0.7,
      0,
    );
  }

  public dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    for (const t of this.textures) t.dispose();
  }
}
