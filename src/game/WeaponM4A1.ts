import * as THREE from 'three';
import type { AudioEngine } from './AudioEngine';
import { clampDelta, damp } from './physics';
import type { RemotePlayerHitboxMeta } from './RemotePlayerManager';

export interface ShootableTarget {
  id: string;
  label: string;
  hitObject: THREE.Object3D;
  isKnockedDown: () => boolean;
  registerHit: () => boolean;
}

export const M4A1_CONFIG = {
  MAG_SIZE: 30,
  MAX_RESERVE: 90,
  RPM: 750,
  FIRE_INTERVAL: 60 / 750, // 0.08s
  RELOAD_DURATION: 2.0,
  DRY_FIRE_COOLDOWN: 0.28,
  ADS_FOV: 54.0,
  ADS_SPEED_MULTIPLIER: 0.68,
  HIP_SPREAD_RAD: 0.011,
  ADS_SPREAD_RAD: 0.0014,
  MAX_RANGE: 95.0,
  MUZZLE_FLASH_DURATION: 0.048,
} as const;

export interface WeaponInput {
  fireHeld: boolean;
  aimHeld: boolean;
  reloadJustPressed: boolean;
}

export interface WeaponState {
  mag: number;
  reserve: number;
  isReloading: boolean;
  reloadElapsed: number;
  reloadStage: number; // 0=none, 1=magOut, 2=magIn, 3=boltRack
  fireCooldown: number;
  dryFireCooldown: number;
  adsBlend: number; // 0 = hip, 1 = full ADS
  recoilKickZ: number;
  recoilPitch: number;
  recoilRoll: number;
  recoilVelZ: number;
  recoilVelPitch: number;
  muzzleFlashTimer: number;
  shotsFired: number;
  targetsHit: number;
}

export interface WeaponStepEvents {
  fired: boolean;
  dryFired: boolean;
  reloadStarted: boolean;
  magOut: boolean;
  magIn: boolean;
  boltRack: boolean;
  reloadCompleted: boolean;
  cameraKickPitch: number;
  cameraKickYaw: number;
}

export function createInitialWeaponState(): WeaponState {
  return {
    mag: M4A1_CONFIG.MAG_SIZE,
    reserve: M4A1_CONFIG.MAX_RESERVE,
    isReloading: false,
    reloadElapsed: 0,
    reloadStage: 0,
    fireCooldown: 0,
    dryFireCooldown: 0,
    adsBlend: 0,
    recoilKickZ: 0,
    recoilPitch: 0,
    recoilRoll: 0,
    recoilVelZ: 0,
    recoilVelPitch: 0,
    muzzleFlashTimer: 0,
    shotsFired: 0,
    targetsHit: 0,
  };
}

export function tryStartReload(state: WeaponState): boolean {
  if (state.isReloading) return false;
  if (state.mag >= M4A1_CONFIG.MAG_SIZE) return false;
  if (state.reserve <= 0) return false;

  state.isReloading = true;
  state.reloadElapsed = 0;
  state.reloadStage = 0;
  return true;
}

export function refillReserveAmmo(state: WeaponState): boolean {
  if (state.reserve >= M4A1_CONFIG.MAX_RESERVE) return false;
  state.reserve = M4A1_CONFIG.MAX_RESERVE;
  return true;
}

export function getReloadProgress(state: Readonly<WeaponState>): number {
  if (!state.isReloading) return 0;
  return Math.max(0, Math.min(1, state.reloadElapsed / M4A1_CONFIG.RELOAD_DURATION));
}

/**
 * Pure, zero-GC state step for M4A1 firing (750 RPM), ammo consumption,
 * 2.0s staged reload, ADS blend, and critically-damped recoil spring.
 */
export function stepWeaponState(
  state: WeaponState,
  input: Readonly<WeaponInput>,
  rawDt: number,
  eventsOut: WeaponStepEvents,
  rng: () => number = Math.random,
): void {
  eventsOut.fired = false;
  eventsOut.dryFired = false;
  eventsOut.reloadStarted = false;
  eventsOut.magOut = false;
  eventsOut.magIn = false;
  eventsOut.boltRack = false;
  eventsOut.reloadCompleted = false;
  eventsOut.cameraKickPitch = 0;
  eventsOut.cameraKickYaw = 0;

  const dt = clampDelta(rawDt);
  if (dt <= 0) return;

  if (state.fireCooldown > 0) {
    state.fireCooldown = Math.max(0, state.fireCooldown - dt);
  }
  if (state.dryFireCooldown > 0) {
    state.dryFireCooldown = Math.max(0, state.dryFireCooldown - dt);
  }
  if (state.muzzleFlashTimer > 0) {
    state.muzzleFlashTimer = Math.max(0, state.muzzleFlashTimer - dt);
  }

  // 1. Manual reload trigger
  if (input.reloadJustPressed && tryStartReload(state)) {
    eventsOut.reloadStarted = true;
  }

  // 2. Active 2.0s staged reload progression
  if (state.isReloading) {
    state.reloadElapsed += dt;
    const progress = state.reloadElapsed / M4A1_CONFIG.RELOAD_DURATION;

    if (state.reloadStage < 1 && progress >= 0.06) {
      state.reloadStage = 1;
      eventsOut.magOut = true;
    }
    if (state.reloadStage < 2 && progress >= 0.58) {
      state.reloadStage = 2;
      eventsOut.magIn = true;
    }
    if (state.reloadStage < 3 && progress >= 0.84) {
      state.reloadStage = 3;
      eventsOut.boltRack = true;
    }

    if (state.reloadElapsed >= M4A1_CONFIG.RELOAD_DURATION) {
      const needed = M4A1_CONFIG.MAG_SIZE - state.mag;
      const transfer = Math.min(needed, state.reserve);
      state.mag += transfer;
      state.reserve -= transfer;
      state.isReloading = false;
      state.reloadElapsed = 0;
      state.reloadStage = 0;
      eventsOut.reloadCompleted = true;
    }
  } else if (input.fireHeld) {
    // 3. Full-auto firing (~750 RPM) or empty dry-fire + auto-reload
    if (state.mag > 0) {
      if (state.fireCooldown <= 0) {
        state.mag -= 1;
        state.shotsFired += 1;
        state.fireCooldown = M4A1_CONFIG.FIRE_INTERVAL;
        state.muzzleFlashTimer = M4A1_CONFIG.MUZZLE_FLASH_DURATION;

        // Visual weapon kickback + spring impulse (tighter while ADS)
        const adsFactor = 1 - state.adsBlend * 0.42;
        state.recoilVelZ += 0.56 * adsFactor;
        state.recoilVelPitch += 0.72 * adsFactor;
        state.recoilRoll = (rng() * 2 - 1) * 0.028 * adsFactor;

        eventsOut.fired = true;
        eventsOut.cameraKickPitch = (0.0115 + rng() * 0.004) * adsFactor;
        eventsOut.cameraKickYaw = (rng() * 2 - 1) * 0.0045 * adsFactor;
      }
    } else if (state.dryFireCooldown <= 0) {
      state.dryFireCooldown = M4A1_CONFIG.DRY_FIRE_COOLDOWN;
      eventsOut.dryFired = true;
      if (state.reserve > 0 && tryStartReload(state)) {
        eventsOut.reloadStarted = true;
      }
    }
  }

  // 4. Smooth ADS transition (cancels cleanly while reloading)
  const targetAds = input.aimHeld && !state.isReloading ? 1 : 0;
  state.adsBlend = damp(state.adsBlend, targetAds, 14.5, dt);
  if (state.adsBlend < 0.001) state.adsBlend = 0;
  else if (state.adsBlend > 0.999) state.adsBlend = 1;

  // 5. Critically-damped harmonic spring recoil recovery (zero oscillation slop)
  const stiffnessZ = 210;
  const dampingZ = 24;
  state.recoilVelZ += (-stiffnessZ * state.recoilKickZ - dampingZ * state.recoilVelZ) * dt;
  state.recoilKickZ += state.recoilVelZ * dt;
  if (state.recoilKickZ > 0.048) state.recoilKickZ = 0.048;
  else if (state.recoilKickZ < -0.008) state.recoilKickZ = -0.008;

  const stiffnessP = 185;
  const dampingP = 22;
  state.recoilVelPitch += (-stiffnessP * state.recoilPitch - dampingP * state.recoilVelPitch) * dt;
  state.recoilPitch += state.recoilVelPitch * dt;
  if (state.recoilPitch > 0.14) state.recoilPitch = 0.14;
  else if (state.recoilPitch < -0.02) state.recoilPitch = -0.02;

  state.recoilRoll = damp(state.recoilRoll, 0, 18.0, dt);
}

/**
 * Pure smoothstep helper for reload animation keyframes.
 */
function smooth01(t: number): number {
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  return c * c * (3 - 2 * c);
}

export interface ReloadVisualPose {
  weaponOffsetX: number;
  weaponOffsetY: number;
  weaponOffsetZ: number;
  weaponRotX: number;
  weaponRotY: number;
  weaponRotZ: number;
  magOffsetY: number;
  magOffsetZ: number;
  magRotX: number;
  magVisible: boolean;
  chargingHandlePullZ: number;
  leftHandOffsetX: number;
  leftHandOffsetY: number;
  leftHandOffsetZ: number;
}

/**
 * Computes exact procedural reload keyframes across progress [0..1] into `out` (zero allocations):
 * 0.00-0.12: Tilt rifle slightly counterclockwise to expose magwell
 * 0.10-0.36: Curved magazine slides downward out of magwell (left hand follows)
 * 0.36-0.54: Old magazine out of view; fresh magazine brought up
 * 0.54-0.78: Fresh magazine snaps crisply upward into magwell
 * 0.80-0.95: Left hand slaps bolt/charging handle & pulls back, snapping forward
 * 0.92-1.00: Smooth return to ready firing pose
 */
export function evaluateReloadPose(progress: number, out: ReloadVisualPose): void {
  const p = progress < 0 ? 0 : progress > 1 ? 1 : progress;
  if (p <= 0 || p >= 1) {
    out.weaponOffsetX = 0;
    out.weaponOffsetY = 0;
    out.weaponOffsetZ = 0;
    out.weaponRotX = 0;
    out.weaponRotY = 0;
    out.weaponRotZ = 0;
    out.magOffsetY = 0;
    out.magOffsetZ = 0;
    out.magRotX = 0;
    out.magVisible = true;
    out.chargingHandlePullZ = 0;
    out.leftHandOffsetX = 0;
    out.leftHandOffsetY = 0;
    out.leftHandOffsetZ = 0;
    return;
  }

  // Overall cant envelope (smoothly enters 0..0.14, holds, exits 0.86..1.0)
  const enter = smooth01(p / 0.14);
  const exit = 1 - smooth01((p - 0.86) / 0.14);
  const cant = enter * exit;

  // Magazine drop & snap-in curve
  let magDrop = 0;
  let magVis = true;
  if (p < 0.1) {
    magDrop = 0;
  } else if (p < 0.36) {
    magDrop = smooth01((p - 0.1) / 0.26);
  } else if (p < 0.52) {
    magDrop = 1;
    magVis = false;
  } else if (p < 0.76) {
    magDrop = 1 - smooth01((p - 0.52) / 0.24);
  } else {
    magDrop = 0;
  }

  // Subtle upward seat bounce right when fresh mag locks at p ~ 0.76
  const magLockPulse =
    p >= 0.74 && p <= 0.84 ? Math.sin(((p - 0.74) / 0.1) * Math.PI) * 0.012 : 0;

  // Charging handle rack at 0.82..0.94
  let rack = 0;
  if (p >= 0.81 && p < 0.89) {
    rack = smooth01((p - 0.81) / 0.08);
  } else if (p >= 0.89 && p <= 0.95) {
    rack = 1 - smooth01((p - 0.89) / 0.06);
  }

  out.weaponOffsetX = -0.025 * cant;
  out.weaponOffsetY = -0.028 * cant + magLockPulse;
  out.weaponOffsetZ = 0.022 * cant + rack * 0.012;
  out.weaponRotX = 0.16 * cant + magLockPulse * 2.2;
  out.weaponRotY = -0.1 * cant;
  out.weaponRotZ = 0.34 * cant - rack * 0.08;

  out.magOffsetY = -0.26 * magDrop;
  out.magOffsetZ = 0.045 * magDrop;
  out.magRotX = 0.22 * magDrop;
  out.magVisible = magVis;
  out.chargingHandlePullZ = 0.044 * rack;

  // Left hand animation target offset (relative to rail support wrist at z = -0.172)
  // Moves smoothly to magwell (z ~ -0.08), drops down with magazine, then slaps left-side bolt catch
  if (p < 0.78) {
    const toMag = smooth01(p / 0.14);
    out.leftHandOffsetX = 0.008 * toMag;
    out.leftHandOffsetY = (-0.045 - 0.18 * magDrop) * toMag;
    out.leftHandOffsetZ = (0.092 + 0.018 * magDrop) * toMag;
  } else if (p < 0.94) {
    const toBolt = smooth01((p - 0.78) / 0.07);
    const backToRail = smooth01((p - 0.89) / 0.06);
    const w = toBolt * (1 - backToRail);
    out.leftHandOffsetX = -0.024 * w;
    out.leftHandOffsetY = 0.042 * w;
    out.leftHandOffsetZ = (0.095 + 0.032 * rack) * w + 0.092 * (1 - toBolt);
  } else {
    const finish = 1 - smooth01((p - 0.94) / 0.06);
    out.leftHandOffsetX = 0;
    out.leftHandOffsetY = 0;
    out.leftHandOffsetZ = 0.015 * finish;
  }
}

export interface M4A1ModelParts {
  root: THREE.Group;
  magGroup: THREE.Group;
  chargingHandle: THREE.Object3D;
  muzzleFlashGroup: THREE.Group;
  muzzleLight: THREE.PointLight | null;
}

/**
 * Procedural M4A1 carbine rifle builder using matte PBR MeshStandardMaterial:
 * - Forged upper & lower receiver, brass deflector, dust cover, trigger guard & trigger
 * - Quad-rail handguard with Picatinny top rail teeth & polymer grip panels
 * - Free-float barrel, gas block, front sight post, and slotted birdcage flash hider
 * - Collapsible SOPMOD stock + buffer tube + rubber buttpad
 * - Minimalist red-dot reflex optic with glowing red reticle aligned at (0, +0.076, -0.015)
 * - Separate curved 30-round STANAG magazine mesh (`magGroup`) for reload animation
 * - Pooled muzzle flash mesh & pooled unshadowed PointLight
 */
export function buildProceduralM4A1(
  materials: {
    gunmetalMat: THREE.MeshStandardMaterial;
    polymerMat: THREE.MeshStandardMaterial;
    wearMetalMat: THREE.MeshStandardMaterial;
    magMat: THREE.MeshStandardMaterial;
    brassMat: THREE.MeshStandardMaterial;
    opticGlassMat: THREE.MeshStandardMaterial;
    reticleMat: THREE.MeshBasicMaterial;
    muzzleFlashMat: THREE.MeshBasicMaterial;
  },
  trackGeo: <T extends THREE.BufferGeometry>(g: T) => T,
  includeMuzzleLight: boolean,
  castShadow: boolean,
): M4A1ModelParts {
  const root = new THREE.Group();

  const addPart = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
    parent: THREE.Object3D = root,
    rx = 0,
    ry = 0,
    rz = 0,
  ): THREE.Mesh => {
    const m = new THREE.Mesh(trackGeo(geo), mat);
    m.position.set(x, y, z);
    if (rx || ry || rz) m.rotation.set(rx, ry, rz);
    m.castShadow = castShadow;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  // -------------------------------------------------------------------------
  // 1. UPPER & LOWER RECEIVER
  // -------------------------------------------------------------------------
  // Upper receiver body (matte dark gunmetal)
  addPart(new THREE.BoxGeometry(0.044, 0.042, 0.21), materials.gunmetalMat, 0, 0.015, -0.005);
  // Chamfered top receiver spine
  addPart(new THREE.BoxGeometry(0.032, 0.012, 0.212), materials.wearMetalMat, 0, 0.038, -0.005);
  // Lower receiver core
  addPart(new THREE.BoxGeometry(0.04, 0.038, 0.185), materials.gunmetalMat, 0, -0.018, 0.005);
  // Flared magazine well
  addPart(new THREE.BoxGeometry(0.044, 0.052, 0.072), materials.gunmetalMat, 0, -0.038, -0.048);
  addPart(new THREE.BoxGeometry(0.048, 0.012, 0.076), materials.wearMetalMat, 0, -0.062, -0.048);

  // Brass deflector + forward assist + ejection port dust cover (right side)
  addPart(new THREE.BoxGeometry(0.01, 0.022, 0.068), materials.wearMetalMat, 0.024, 0.012, -0.012);
  addPart(new THREE.BoxGeometry(0.014, 0.016, 0.02), materials.gunmetalMat, 0.025, 0.015, 0.034);
  const assist = addPart(
    new THREE.CylinderGeometry(0.007, 0.008, 0.032, 8),
    materials.wearMetalMat,
    0.026,
    0.008,
    0.058,
  );
  assist.rotation.set(Math.PI / 2, 0, -0.25);

  // Bolt catch paddle (left side — visible in POV!)
  addPart(new THREE.BoxGeometry(0.008, 0.022, 0.018), materials.wearMetalMat, -0.024, -0.008, -0.028);
  // Fire selector switch (left side)
  addPart(new THREE.BoxGeometry(0.008, 0.009, 0.024), materials.wearMetalMat, -0.024, -0.022, 0.048, root, 0, 0, 0.2);

  // T-Handle Charging Handle (animated during Stage 3 bolt rack!)
  const chargingHandle = new THREE.Group();
  chargingHandle.position.set(0, 0.032, 0.105);
  const chStem = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.016, 0.01, 0.035)),
    materials.wearMetalMat,
  );
  const chWings = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.056, 0.011, 0.014)),
    materials.wearMetalMat,
  );
  chWings.position.set(0, 0, 0.012);
  chargingHandle.add(chStem, chWings);
  root.add(chargingHandle);

  // Trigger guard & curved trigger
  addPart(new THREE.BoxGeometry(0.016, 0.006, 0.058), materials.polymerMat, 0, -0.054, 0.018);
  addPart(new THREE.BoxGeometry(0.006, 0.024, 0.008), materials.wearMetalMat, 0, -0.042, 0.022, root, 0.35);

  // Ergonomic Polymer Pistol Grip (right hand wraps cleanly around z ~ +0.078, y ~ -0.072)
  addPart(new THREE.BoxGeometry(0.034, 0.112, 0.046), materials.polymerMat, 0, -0.078, 0.078, root, 0.32);
  addPart(new THREE.BoxGeometry(0.037, 0.014, 0.052), materials.polymerMat, 0, -0.128, 0.095, root, 0.32);

  // -------------------------------------------------------------------------
  // 2. QUAD-RAIL HANDGUARD + PICATINNY RAIL TEETH
  // -------------------------------------------------------------------------
  // Delta slip ring joining receiver to handguard
  const deltaRing = addPart(
    new THREE.CylinderGeometry(0.028, 0.03, 0.024, 12),
    materials.wearMetalMat,
    0,
    0.012,
    -0.112,
  );
  deltaRing.rotation.x = Math.PI / 2;

  // Handguard core octagonal tube
  const handguardBody = addPart(
    new THREE.CylinderGeometry(0.027, 0.028, 0.225, 8),
    materials.gunmetalMat,
    0,
    0.012,
    -0.232,
  );
  handguardBody.rotation.x = Math.PI / 2;
  handguardBody.rotation.y = Math.PI / 8;

  // Polymer side rail panels & bottom handstop grip strip
  addPart(new THREE.BoxGeometry(0.01, 0.024, 0.185), materials.polymerMat, -0.028, 0.012, -0.232);
  addPart(new THREE.BoxGeometry(0.01, 0.024, 0.185), materials.polymerMat, 0.028, 0.012, -0.232);
  addPart(new THREE.BoxGeometry(0.026, 0.012, 0.195), materials.polymerMat, 0, -0.018, -0.232);
  // Compact angled tactical foregrip / handstop under rail (left hand support reference!)
  addPart(new THREE.BoxGeometry(0.024, 0.038, 0.052), materials.polymerMat, 0, -0.034, -0.215, root, -0.28);

  // Continuous top Picatinny rail teeth from receiver across handguard
  const toothGeo = trackGeo(new THREE.BoxGeometry(0.024, 0.006, 0.008));
  for (let i = 0; i < 16; i++) {
    const tooth = new THREE.Mesh(toothGeo, materials.wearMetalMat);
    tooth.position.set(0, 0.044, 0.075 - i * 0.027);
    root.add(tooth);
  }

  // -------------------------------------------------------------------------
  // 3. BARREL, FRONT GAS BLOCK/SIGHT POST & BIRDCAGE FLASH HIDER
  // -------------------------------------------------------------------------
  const barrel = addPart(
    new THREE.CylinderGeometry(0.0095, 0.0115, 0.24, 12),
    materials.gunmetalMat,
    0,
    0.012,
    -0.43,
  );
  barrel.rotation.x = Math.PI / 2;

  // Classic M4A1 A-frame front gas block + flip-down front sight tower
  addPart(new THREE.BoxGeometry(0.022, 0.038, 0.038), materials.wearMetalMat, 0, 0.022, -0.372);
  addPart(new THREE.BoxGeometry(0.016, 0.024, 0.018), materials.gunmetalMat, 0, 0.048, -0.372);
  // Thin front sight protective ears
  addPart(new THREE.BoxGeometry(0.004, 0.016, 0.012), materials.wearMetalMat, -0.007, 0.064, -0.372);
  addPart(new THREE.BoxGeometry(0.004, 0.016, 0.012), materials.wearMetalMat, 0.007, 0.064, -0.372);

  // Slotted A2 birdcage flash hider at muzzle
  const flashHider = addPart(
    new THREE.CylinderGeometry(0.0125, 0.0115, 0.056, 10),
    materials.wearMetalMat,
    0,
    0.012,
    -0.548,
  );
  flashHider.rotation.x = Math.PI / 2;

  // -------------------------------------------------------------------------
  // 4. BUFFER TUBE & COLLAPSIBLE CARBINE STOCK
  // -------------------------------------------------------------------------
  const bufferTube = addPart(
    new THREE.CylinderGeometry(0.016, 0.016, 0.21, 12),
    materials.gunmetalMat,
    0,
    0.014,
    0.205,
  );
  bufferTube.rotation.x = Math.PI / 2;

  // Castle nut
  const castleNut = addPart(
    new THREE.CylinderGeometry(0.02, 0.02, 0.018, 10),
    materials.wearMetalMat,
    0,
    0.014,
    0.106,
  );
  castleNut.rotation.x = Math.PI / 2;

  // Collapsible SOPMOD stock body + cheek rest + buttpad + adjustment lever
  addPart(new THREE.BoxGeometry(0.044, 0.054, 0.145), materials.polymerMat, 0, 0.008, 0.265);
  addPart(new THREE.BoxGeometry(0.036, 0.082, 0.045), materials.polymerMat, 0, -0.022, 0.315);
  addPart(new THREE.BoxGeometry(0.038, 0.105, 0.018), materials.polymerMat, 0, -0.018, 0.34);
  addPart(new THREE.BoxGeometry(0.022, 0.022, 0.088), materials.polymerMat, 0, -0.042, 0.262, root, -0.26);

  // -------------------------------------------------------------------------
  // 5. MINIMALIST RED-DOT REFLEX OPTIC (Reticle dead-center at y = +0.076!)
  // -------------------------------------------------------------------------
  const opticBaseY = 0.048;
  // Riser mount clamp
  addPart(new THREE.BoxGeometry(0.032, 0.014, 0.064), materials.wearMetalMat, 0, opticBaseY, -0.015);
  // Thin open reflex hood (left wall, right wall, top arch) so sight picture is super crisp!
  addPart(new THREE.BoxGeometry(0.005, 0.038, 0.046), materials.polymerMat, -0.018, opticBaseY + 0.026, -0.015);
  addPart(new THREE.BoxGeometry(0.005, 0.038, 0.046), materials.polymerMat, 0.018, opticBaseY + 0.026, -0.015);
  addPart(new THREE.BoxGeometry(0.041, 0.005, 0.046), materials.polymerMat, 0, opticBaseY + 0.045, -0.015);
  // Subtle tinted reflex glass pane
  addPart(new THREE.PlaneGeometry(0.031, 0.033), materials.opticGlassMat, 0, opticBaseY + 0.026, -0.018);
  // Crisp glowing emissive red-dot reticle suspended dead-center at (0, +0.074, -0.016)!
  const reticleDot = new THREE.Mesh(
    trackGeo(new THREE.SphereGeometry(0.0017, 8, 6)),
    materials.reticleMat,
  );
  reticleDot.position.set(0, 0.074, -0.016);
  root.add(reticleDot);

  // -------------------------------------------------------------------------
  // 6. SEPARATE CURVED 30-ROUND STANAG MAGAZINE (`magGroup` for reload anim!)
  // -------------------------------------------------------------------------
  const magGroup = new THREE.Group();
  magGroup.position.set(0, -0.056, -0.048);

  // Upper straight segment inside magwell
  const magTop = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.026, 0.068, 0.06)),
    materials.magMat,
  );
  magTop.position.set(0, -0.022, 0);
  magTop.castShadow = castShadow;

  // Lower curved segment angled slightly forward like an authentic 5.56 STANAG mag
  const magLow = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.026, 0.088, 0.06)),
    materials.magMat,
  );
  magLow.position.set(0, -0.086, -0.012);
  magLow.rotation.x = 0.24;
  magLow.castShadow = castShadow;

  // Mag floorplate lip
  const magBase = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.03, 0.012, 0.066)),
    materials.polymerMat,
  );
  magBase.position.set(0, -0.128, -0.023);
  magBase.rotation.x = 0.24;

  // Subtle brass top cartridge glint visible when magazine drops out!
  const brassRound = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.0055, 0.0055, 0.044, 8)),
    materials.brassMat,
  );
  brassRound.rotation.x = Math.PI / 2;
  brassRound.position.set(0, 0.014, -0.003);

  magGroup.add(magTop, magLow, magBase, brassRound);
  root.add(magGroup);

  // -------------------------------------------------------------------------
  // 7. POOLED MUZZLE FLASH MESH + POOLED POINT LIGHT
  // -------------------------------------------------------------------------
  const muzzleFlashGroup = new THREE.Group();
  muzzleFlashGroup.position.set(0, 0.012, -0.585);
  muzzleFlashGroup.visible = false;

  const flashPlaneGeo = trackGeo(new THREE.PlaneGeometry(0.11, 0.16));
  const f1 = new THREE.Mesh(flashPlaneGeo, materials.muzzleFlashMat);
  f1.rotation.x = Math.PI / 2;
  f1.position.z = -0.04;
  const f2 = new THREE.Mesh(flashPlaneGeo, materials.muzzleFlashMat);
  f2.rotation.x = Math.PI / 2;
  f2.rotation.z = Math.PI / 3;
  f2.position.z = -0.04;
  const f3 = new THREE.Mesh(flashPlaneGeo, materials.muzzleFlashMat);
  f3.rotation.x = Math.PI / 2;
  f3.rotation.z = -Math.PI / 3;
  f3.position.z = -0.04;
  const flashStarGeo = trackGeo(new THREE.PlaneGeometry(0.13, 0.13));
  const fStar = new THREE.Mesh(flashStarGeo, materials.muzzleFlashMat);
  fStar.position.z = -0.01;
  muzzleFlashGroup.add(f1, f2, f3, fStar);
  root.add(muzzleFlashGroup);

  let muzzleLight: THREE.PointLight | null = null;
  if (includeMuzzleLight) {
    muzzleLight = new THREE.PointLight(0xffb454, 0, 7.5, 2.0);
    muzzleLight.position.set(0, 0.018, -0.62);
    root.add(muzzleLight);
  }

  return {
    root,
    magGroup,
    chargingHandle,
    muzzleFlashGroup,
    muzzleLight,
  };
}

export interface HudRecoilFeedback {
  intensity: number; // Normalized [0..1] recoil impact magnitude
  shakeX: number; // Horizontal HUD screen-shake / sway offset in px
  shakeY: number; // Vertical HUD screen-shake kick offset in px
  crosshairBloomPx: number; // Extra crosshair tick expansion in px
  rollDeg: number; // Subtle torsional sway angle in degrees
}

/**
 * Pure zero-GC calculation mapping the M4A1's physical recoil spring state
 * (pitch kick, Z kickback, lateral roll, and ADS blend) into HUD screen-shake
 * offsets and visual sway indicator metrics.
 */
export function computeHudRecoilFeedback(
  state: Readonly<WeaponState>,
  out: HudRecoilFeedback,
): void {
  const pitchNorm = Math.max(0, state.recoilPitch) / 0.036;
  const kickNorm = Math.max(0, state.recoilKickZ) / 0.026;
  const flashBoost =
    state.muzzleFlashTimer > 0
      ? (state.muzzleFlashTimer / M4A1_CONFIG.MUZZLE_FLASH_DURATION) * 0.25
      : 0;
  const rawIntensity = pitchNorm * 0.55 + kickNorm * 0.45 + flashBoost;
  const intensity = rawIntensity < 0.002 ? 0 : rawIntensity > 1 ? 1 : rawIntensity;

  const adsDampen = 1 - state.adsBlend * 0.35;
  const rawShakeX = -state.recoilRoll * 175 * adsDampen;
  const rawShakeY = (state.recoilPitch * 115 + state.recoilKickZ * 145) * adsDampen;

  out.intensity = intensity;
  out.shakeX = Math.max(-6.5, Math.min(6.5, rawShakeX));
  out.shakeY = Math.max(-2.0, Math.min(8.5, rawShakeY));
  out.crosshairBloomPx = intensity * 10.5 * (1 - state.adsBlend * 0.55);
  out.rollDeg = Math.max(-2.4, Math.min(2.4, state.recoilRoll * 52 * adsDampen));
}

export interface WeaponVisualState {
  adsBlend: number;
  isReloading: boolean;
  reloadProgress: number;
  leftHandReloadOffsetX: number;
  leftHandReloadOffsetY: number;
  leftHandReloadOffsetZ: number;
  hudRecoil: HudRecoilFeedback;
}

/**
 * Procedural M4A1 Rifle Controller:
 * - Owns both First-Person POV (`povRoot`) and Third-Person Customize (`tpRoot`) meshes
 * - Drives full-auto 750 RPM firing, zero-GC hitscan raycasting, recoil spring,
 *   ADS alignment, 4-stage 2.0s reload animation, pooled muzzle flash & PointLight,
 *   and procedural Web Audio cues.
 */
export class WeaponM4A1 {
  public readonly state: WeaponState = createInitialWeaponState();
  public readonly povRoot: THREE.Group;
  public readonly tpRoot: THREE.Group;
  public readonly visualState: WeaponVisualState = {
    adsBlend: 0,
    isReloading: false,
    reloadProgress: 0,
    leftHandReloadOffsetX: 0,
    leftHandReloadOffsetY: 0,
    leftHandReloadOffsetZ: 0,
    hudRecoil: {
      intensity: 0,
      shakeX: 0,
      shakeY: 0,
      crosshairBloomPx: 0,
      rollDeg: 0,
    },
  };

  private readonly povParts: M4A1ModelParts;
  private readonly tpParts: M4A1ModelParts;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  private readonly shootableHitObjects: THREE.Object3D[] = [];
  private readonly hitObjectToTarget = new Map<THREE.Object3D, ShootableTarget>();
  private readonly bulletBlockers: THREE.Object3D[] = [];

  // Pre-allocated zero-GC scratch structures
  private readonly _raycaster = new THREE.Raycaster();
  private readonly _spreadNdc = new THREE.Vector2(0, 0);
  private readonly _targetHits: THREE.Intersection[] = [];
  private readonly _remoteHits: THREE.Intersection[] = [];
  private readonly _blockerHits: THREE.Intersection[] = [];
  private readonly _hitscanResult: {
    kind: 'none' | 'range_target' | 'remote_player';
    rangeTarget: ShootableTarget | null;
    remoteMeta: RemotePlayerHitboxMeta | null;
  } = {
    kind: 'none',
    rangeTarget: null,
    remoteMeta: null,
  };
  private readonly _stepEvents: WeaponStepEvents = {
    fired: false,
    dryFired: false,
    reloadStarted: false,
    magOut: false,
    magIn: false,
    boltRack: false,
    reloadCompleted: false,
    cameraKickPitch: 0,
    cameraKickYaw: 0,
  };
  private readonly _reloadPose: ReloadVisualPose = {
    weaponOffsetX: 0,
    weaponOffsetY: 0,
    weaponOffsetZ: 0,
    weaponRotX: 0,
    weaponRotY: 0,
    weaponRotZ: 0,
    magOffsetY: 0,
    magOffsetZ: 0,
    magRotX: 0,
    magVisible: true,
    chargingHandlePullZ: 0,
    leftHandOffsetX: 0,
    leftHandOffsetY: 0,
    leftHandOffsetZ: 0,
  };

  constructor(
    shootableTargets: readonly ShootableTarget[],
    bulletBlockers: readonly THREE.Object3D[],
    isSoftwareGl: boolean,
  ) {
    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      this.geometries.push(g);
      return g;
    };
    const trackMat = <T extends THREE.Material>(m: T): T => {
      this.materials.push(m);
      return m;
    };

    const matBundle = {
      gunmetalMat: trackMat(
        new THREE.MeshStandardMaterial({
          color: 0x333840,
          roughness: 0.46,
          metalness: 0.64,
        }),
      ),
      polymerMat: trackMat(
        new THREE.MeshStandardMaterial({
          color: 0x1e2024,
          roughness: 0.78,
          metalness: 0.1,
        }),
      ),
      wearMetalMat: trackMat(
        new THREE.MeshStandardMaterial({
          color: 0x555c66,
          roughness: 0.34,
          metalness: 0.78,
        }),
      ),
      magMat: trackMat(
        new THREE.MeshStandardMaterial({
          color: 0x2b2f35,
          roughness: 0.58,
          metalness: 0.46,
        }),
      ),
      brassMat: trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xd4a652,
          roughness: 0.32,
          metalness: 0.85,
        }),
      ),
      opticGlassMat: trackMat(
        new THREE.MeshStandardMaterial({
          color: 0x99cbe8,
          roughness: 0.08,
          metalness: 0.2,
          transparent: true,
          opacity: 0.18,
          side: THREE.DoubleSide,
        }),
      ),
      reticleMat: trackMat(
        new THREE.MeshBasicMaterial({
          color: 0xff3b2f,
        }),
      ),
      muzzleFlashMat: trackMat(
        new THREE.MeshBasicMaterial({
          color: 0xffd27a,
          transparent: true,
          opacity: 0.92,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      ),
    };

    // Build POV rifle (no shadow casting to avoid self-shadow artifacts on POV hands)
    this.povParts = buildProceduralM4A1(matBundle, trackGeo, !isSoftwareGl, false);
    this.povRoot = this.povParts.root;

    // Build 3P synced rifle (casts shadow onto character & sunlit deck)
    this.tpParts = buildProceduralM4A1(matBundle, trackGeo, false, !isSoftwareGl);
    this.tpRoot = this.tpParts.root;

    this._raycaster.near = 0.2;
    this._raycaster.far = M4A1_CONFIG.MAX_RANGE;

    for (let i = 0; i < shootableTargets.length; i++) {
      const t = shootableTargets[i];
      this.shootableHitObjects.push(t.hitObject);
      this.hitObjectToTarget.set(t.hitObject, t);
    }
    for (let i = 0; i < bulletBlockers.length; i++) {
      this.bulletBlockers.push(bulletBlockers[i]);
    }
  }

  public refillReserve(): boolean {
    return refillReserveAmmo(this.state);
  }

  public resetAmmo(): void {
    const fresh = createInitialWeaponState();
    Object.assign(this.state, fresh);
    this.povParts.muzzleFlashGroup.visible = false;
    if (this.povParts.muzzleLight) {
      this.povParts.muzzleLight.intensity = 0;
    }
  }

  /**
   * Advances weapon simulation, performs zero-GC hitscan raycasting on shot,
   * triggers procedural audio & hitmarker callbacks, and updates POV rifle transforms.
   */
  public update(
    dt: number,
    camera: THREE.Camera,
    input: Readonly<WeaponInput>,
    audio: AudioEngine,
    callbacks: {
      onRecoilKick?: (pitchRad: number, yawRad: number) => void;
      onTargetHit?: (target: ShootableTarget) => void;
      onShotFired?: () => void;
      remoteHitboxes?: readonly THREE.Object3D[];
      resolveRemoteHitbox?: (obj: THREE.Object3D) => RemotePlayerHitboxMeta | undefined;
      pvpEnabled?: boolean;
      onRemotePlayerHit?: (meta: RemotePlayerHitboxMeta, pvpEnabled: boolean) => void;
    },
  ): void {
    stepWeaponState(this.state, input, dt, this._stepEvents);

    // 1. Trigger audio & hitscan on weapon events
    if (this._stepEvents.fired) {
      audio.unlock();
      audio.playGunshot();
      callbacks.onRecoilKick?.(this._stepEvents.cameraKickPitch, this._stepEvents.cameraKickYaw);
      callbacks.onShotFired?.();

      // Randomize flash roll without allocations
      this.povParts.muzzleFlashGroup.rotation.z = Math.random() * Math.PI * 2;
      const flashScale = 0.85 + Math.random() * 0.4;
      this.povParts.muzzleFlashGroup.scale.setScalar(flashScale);

      // Perform Zero-GC Hitscan Raycast against range targets AND remote player hitboxes
      this.performHitscan(
        camera,
        callbacks.remoteHitboxes,
        callbacks.resolveRemoteHitbox,
      );
      if (this._hitscanResult.kind === 'range_target' && this._hitscanResult.rangeTarget) {
        this.state.targetsHit += 1;
        audio.playTargetHit();
        callbacks.onTargetHit?.(this._hitscanResult.rangeTarget);
      } else if (this._hitscanResult.kind === 'remote_player' && this._hitscanResult.remoteMeta) {
        const pvpOn = Boolean(callbacks.pvpEnabled);
        if (pvpOn) {
          this.state.targetsHit += 1;
          if (this._hitscanResult.remoteMeta.hitbox === 'head') {
            audio.playPvpHeadshotHit();
          } else {
            audio.playPvpBodyHit();
          }
        }
        callbacks.onRemotePlayerHit?.(this._hitscanResult.remoteMeta, pvpOn);
      }
    } else if (this._stepEvents.dryFired) {
      audio.unlock();
      audio.playDryFire();
    }

    if (this._stepEvents.magOut) {
      audio.unlock();
      audio.playMagOut();
    }
    if (this._stepEvents.magIn) {
      audio.unlock();
      audio.playMagIn();
    }
    if (this._stepEvents.boltRack) {
      audio.unlock();
      audio.playBoltRack();
    }

    // 2. Update muzzle flash visibility & pooled PointLight intensity
    const flashRatio = this.state.muzzleFlashTimer / M4A1_CONFIG.MUZZLE_FLASH_DURATION;
    const flashActive = flashRatio > 0;
    this.povParts.muzzleFlashGroup.visible = flashActive;
    if (this.povParts.muzzleLight) {
      this.povParts.muzzleLight.intensity = flashActive ? flashRatio * 3.8 : 0;
    }

    // 3. Evaluate reload keyframes & magazine / charging handle animation
    const reloadProgress = getReloadProgress(this.state);
    evaluateReloadPose(reloadProgress, this._reloadPose);

    this.povParts.magGroup.position.set(
      0,
      -0.056 + this._reloadPose.magOffsetY,
      -0.048 + this._reloadPose.magOffsetZ,
    );
    this.povParts.magGroup.rotation.x = this._reloadPose.magRotX;
    this.povParts.magGroup.visible = this._reloadPose.magVisible;
    this.povParts.chargingHandle.position.z = 0.105 + this._reloadPose.chargingHandlePullZ;

    // 4. Compute exact POV weapon mount placement (Hip-Fire <-> ADS + Recoil + Reload tilt)
    // Hip-fire: comfortably framed in lower-right foreground so both customized hands & sleeves shine!
    // ADS: exact center alignment (x=0, y=-0.074 so glowing red-dot at local y=+0.074 sits dead-center!)
    const ads = this.state.adsBlend;
    const hipX = 0.175;
    const hipY = -0.175;
    const hipZ = -0.35;
    const adsX = 0.0;
    const adsY = -0.074;
    const adsZ = -0.255;

    const baseX = hipX + (adsX - hipX) * ads;
    const baseY = hipY + (adsY - hipY) * ads;
    const baseZ = hipZ + (adsZ - hipZ) * ads;

    this.povRoot.position.set(
      baseX + this._reloadPose.weaponOffsetX,
      baseY + this._reloadPose.weaponOffsetY,
      baseZ + this.state.recoilKickZ + this._reloadPose.weaponOffsetZ,
    );

    const hipRotY = 0.04 * (1 - ads);
    const hipRotZ = -0.03 * (1 - ads);
    this.povRoot.rotation.set(
      this.state.recoilPitch + this._reloadPose.weaponRotX,
      hipRotY + this._reloadPose.weaponRotY,
      hipRotZ + this.state.recoilRoll + this._reloadPose.weaponRotZ,
    );

    // Export lightweight visual state for CharacterRig POV hand IK & HUD recoil screen-shake
    this.visualState.adsBlend = ads;
    this.visualState.isReloading = this.state.isReloading;
    this.visualState.reloadProgress = reloadProgress;
    this.visualState.leftHandReloadOffsetX = this._reloadPose.leftHandOffsetX;
    this.visualState.leftHandReloadOffsetY = this._reloadPose.leftHandOffsetY;
    this.visualState.leftHandReloadOffsetZ = this._reloadPose.leftHandOffsetZ;
    computeHudRecoilFeedback(this.state, this.visualState.hudRecoil);
  }

  /**
   * Zero-GC hitscan check against explicit shootable range targets, remote player hitboxes,
   * and solid cover blockers. Writes result into `this._hitscanResult`.
   */
  private performHitscan(
    camera: THREE.Camera,
    remoteHitboxes?: readonly THREE.Object3D[],
    resolveRemoteHitbox?: (obj: THREE.Object3D) => RemotePlayerHitboxMeta | undefined,
  ): void {
    this._hitscanResult.kind = 'none';
    this._hitscanResult.rangeTarget = null;
    this._hitscanResult.remoteMeta = null;

    const hasRangeTargets = this.shootableHitObjects.length > 0;
    const hasRemoteHitboxes = Boolean(remoteHitboxes && remoteHitboxes.length > 0);
    if (!hasRangeTargets && !hasRemoteHitboxes) return;

    const spread =
      M4A1_CONFIG.HIP_SPREAD_RAD +
      (M4A1_CONFIG.ADS_SPREAD_RAD - M4A1_CONFIG.HIP_SPREAD_RAD) * this.state.adsBlend;
    this._spreadNdc.set(
      (Math.random() * 2 - 1) * spread,
      (Math.random() * 2 - 1) * spread,
    );

    this._raycaster.setFromCamera(this._spreadNdc, camera);

    this._targetHits.length = 0;
    if (hasRangeTargets) {
      this._raycaster.intersectObjects(this.shootableHitObjects, false, this._targetHits);
    }

    this._remoteHits.length = 0;
    if (hasRemoteHitboxes && remoteHitboxes) {
      this._raycaster.intersectObjects(remoteHitboxes as THREE.Object3D[], false, this._remoteHits);
    }

    if (this._targetHits.length === 0 && this._remoteHits.length === 0) return;

    // Check closest solid cover blocker so bullets cannot pass through walls/cover blocks
    let nearestBlockerDist = Infinity;
    if (this.bulletBlockers.length > 0) {
      this._blockerHits.length = 0;
      this._raycaster.intersectObjects(this.bulletBlockers, false, this._blockerHits);
      if (this._blockerHits.length > 0) {
        nearestBlockerDist = this._blockerHits[0].distance;
      }
    }

    // Find closest valid remote player hit
    let bestRemoteDist = Infinity;
    let bestRemoteMeta: RemotePlayerHitboxMeta | null = null;
    if (resolveRemoteHitbox) {
      for (let i = 0; i < this._remoteHits.length; i++) {
        const hit = this._remoteHits[i];
        if (hit.distance >= nearestBlockerDist) break;
        const meta = resolveRemoteHitbox(hit.object);
        if (meta) {
          bestRemoteDist = hit.distance;
          bestRemoteMeta = meta;
          break;
        }
      }
    }

    // Find closest valid range target hit
    let bestRangeDist = Infinity;
    let bestRangeTarget: ShootableTarget | null = null;
    for (let i = 0; i < this._targetHits.length; i++) {
      const hit = this._targetHits[i];
      if (hit.distance >= nearestBlockerDist) break;
      const target = this.hitObjectToTarget.get(hit.object);
      if (target && !target.isKnockedDown()) {
        bestRangeDist = hit.distance;
        bestRangeTarget = target;
        break;
      }
    }

    if (bestRemoteMeta && bestRemoteDist <= bestRangeDist) {
      this._hitscanResult.kind = 'remote_player';
      this._hitscanResult.remoteMeta = bestRemoteMeta;
      return;
    }

    if (bestRangeTarget && bestRangeTarget.registerHit()) {
      this._hitscanResult.kind = 'range_target';
      this._hitscanResult.rangeTarget = bestRangeTarget;
    }
  }

  public dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    this.shootableHitObjects.length = 0;
    this.hitObjectToTarget.clear();
    this.bulletBlockers.length = 0;
  }
}
