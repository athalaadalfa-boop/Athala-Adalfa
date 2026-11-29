export type SurfaceKind = 'concrete' | 'wood';

export interface AABB {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  surface?: SurfaceKind;
}

/**
 * Axis-aligned sloped surface allowing smooth walking between elevations
 * (e.g., Spawn Deck at Y=1.8m down to Courtyard floor at Y=0.0m).
 */
export interface RampVolume {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /** Height at minZ (if axis === 'z') or minX (if axis === 'x') */
  yMin: number;
  /** Height at maxZ (if axis === 'z') or maxX (if axis === 'x') */
  yMax: number;
  axis: 'x' | 'z';
  surface?: SurfaceKind;
}

export interface PlayerInput {
  forward: number; // -1..1 (+1 = W / forward)
  right: number; // -1..1 (+1 = D / right)
  sprint: boolean;
  crouch: boolean;
  aiming?: boolean;
  jumpHeld: boolean;
  jumpJustPressed: boolean;
}

export interface PlayerState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  pitch: number;
  isGrounded: boolean;
  isCrouching: boolean;
  isSprinting: boolean;
  isAiming: boolean;
  eyeHeight: number;
  fov: number;
  bobPhase: number;
  bobAmount: number;
  bobOffsetX: number;
  bobOffsetY: number;
  landingDip: number;
  coyoteTimer: number;
  jumpBufferTimer: number;
  crosshairSpread: number;
  horizontalSpeed: number;
  surface: SurfaceKind;
}

export interface PhysicsStepEvents {
  jumped: boolean;
  landed: boolean;
  landImpactSpeed: number;
  footstep: boolean;
  surface: SurfaceKind;
}

export const PHYSICS_CONFIG = {
  MAX_DELTA_TIME: 0.05,
  MAX_PITCH_RAD: (85 * Math.PI) / 180,
  PLAYER_RADIUS: 0.38,
  STANDING_HEIGHT: 1.82,
  STANDING_EYE_HEIGHT: 1.66,
  CROUCH_HEIGHT: 1.12,
  CROUCH_EYE_HEIGHT: 0.96,
  WALK_SPEED: 5.5,
  SPRINT_SPEED: 8.6,
  CROUCH_SPEED: 2.9,
  ADS_SPEED_MULTIPLIER: 0.68,
  GROUND_ACCEL: 44.0,
  GROUND_FRICTION: 13.5,
  AIR_ACCEL: 11.5,
  AIR_DRAG: 1.4,
  GRAVITY: 22.0,
  JUMP_VELOCITY: 7.4,
  BASE_FOV: 72.0,
  SPRINT_FOV: 79.5,
  ADS_FOV: 54.0,
  COYOTE_TIME: 0.11,
  JUMP_BUFFER_TIME: 0.12,
  STEP_UP_TOLERANCE: 0.24,
  BOB_STEP_DISTANCE: 2.25, // meters per full stride cycle
  BOB_AMPLITUDE_Y: 0.048,
  BOB_AMPLITUDE_X: 0.024,
  FLOOR_Y: 0.0,
} as const;

export function createInitialPlayerState(
  spawnX = 0,
  spawnY = 1.8,
  spawnZ = 19.5,
  spawnYaw = 0,
  spawnPitch = -0.08,
): PlayerState {
  return {
    x: spawnX,
    y: spawnY,
    z: spawnZ,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: spawnYaw,
    pitch: clampPitch(spawnPitch),
    isGrounded: true,
    isCrouching: false,
    isSprinting: false,
    isAiming: false,
    eyeHeight: PHYSICS_CONFIG.STANDING_EYE_HEIGHT,
    fov: PHYSICS_CONFIG.BASE_FOV,
    bobPhase: 0,
    bobAmount: 0,
    bobOffsetX: 0,
    bobOffsetY: 0,
    landingDip: 0,
    coyoteTimer: PHYSICS_CONFIG.COYOTE_TIME,
    jumpBufferTimer: 0,
    crosshairSpread: 0,
    horizontalSpeed: 0,
    surface: spawnY > 0.1 ? 'wood' : 'concrete',
  };
}

export function clampDelta(rawDt: number): number {
  if (!Number.isFinite(rawDt) || rawDt <= 0) return 0;
  return rawDt > PHYSICS_CONFIG.MAX_DELTA_TIME ? PHYSICS_CONFIG.MAX_DELTA_TIME : rawDt;
}

export function clampPitch(pitch: number): number {
  const max = PHYSICS_CONFIG.MAX_PITCH_RAD;
  if (pitch > max) return max;
  if (pitch < -max) return -max;
  return pitch;
}

export function damp(current: number, target: number, lambda: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

export function getRampElevationAt(
  x: number,
  z: number,
  ramps: readonly RampVolume[],
  margin = 0.08,
): { height: number; surface: SurfaceKind } | null {
  let bestHeight = -Infinity;
  let bestSurface: SurfaceKind = 'wood';
  let found = false;

  for (let i = 0; i < ramps.length; i++) {
    const r = ramps[i];
    if (
      x >= r.minX - margin &&
      x <= r.maxX + margin &&
      z >= r.minZ - margin &&
      z <= r.maxZ + margin
    ) {
      let t = 0;
      if (r.axis === 'z') {
        const span = r.maxZ - r.minZ;
        t = span > 1e-5 ? (z - r.minZ) / span : 0;
      } else {
        const span = r.maxX - r.minX;
        t = span > 1e-5 ? (x - r.minX) / span : 0;
      }
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
      const h = r.yMin + (r.yMax - r.yMin) * t;
      if (!found || h > bestHeight) {
        bestHeight = h;
        bestSurface = r.surface ?? 'wood';
        found = true;
      }
    }
  }

  return found ? { height: bestHeight, surface: bestSurface } : null;
}

/**
 * Checks whether the player has headroom to stand upright at (x, y, z).
 */
export function canStandUp(
  x: number,
  y: number,
  z: number,
  colliders: readonly AABB[],
  radius = PHYSICS_CONFIG.PLAYER_RADIUS,
): boolean {
  const minX = x - radius;
  const maxX = x + radius;
  const minZ = z - radius;
  const maxZ = z + radius;
  const minY = y + PHYSICS_CONFIG.CROUCH_HEIGHT;
  const maxY = y + PHYSICS_CONFIG.STANDING_HEIGHT;

  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    if (
      maxX > c.minX &&
      minX < c.maxX &&
      maxZ > c.minZ &&
      minZ < c.maxZ &&
      maxY > c.minY &&
      minY < c.maxY
    ) {
      return false;
    }
  }
  return true;
}

function overlapsXZ(
  px: number,
  pz: number,
  radius: number,
  c: AABB,
): boolean {
  return (
    px + radius > c.minX &&
    px - radius < c.maxX &&
    pz + radius > c.minZ &&
    pz - radius < c.maxZ
  );
}

/**
 * Resolves horizontal X then Z movement independently against static AABBs,
 * enabling clean wall-sliding without snagging on corners.
 */
export function resolveHorizontalAABB(
  curX: number,
  curY: number,
  curZ: number,
  nextX: number,
  nextZ: number,
  playerHeight: number,
  colliders: readonly AABB[],
  radius = PHYSICS_CONFIG.PLAYER_RADIUS,
): { x: number; z: number; blockedX: boolean; blockedZ: boolean } {
  const footClearance = curY + PHYSICS_CONFIG.STEP_UP_TOLERANCE;
  const headY = curY + playerHeight - 0.02;

  // Step 1: Move along X
  let resolvedX = nextX;
  let blockedX = false;
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    if (headY <= c.minY || footClearance >= c.maxY) continue;
    if (overlapsXZ(resolvedX, curZ, radius, c)) {
      if (resolvedX > curX) {
        resolvedX = Math.min(resolvedX, c.minX - radius - 0.0005);
      } else if (resolvedX < curX) {
        resolvedX = Math.max(resolvedX, c.maxX + radius + 0.0005);
      } else {
        // Already overlapping on X: push out via shortest axis on X
        const pushLeft = c.minX - radius - 0.0005;
        const pushRight = c.maxX + radius + 0.0005;
        resolvedX =
          Math.abs(resolvedX - pushLeft) < Math.abs(resolvedX - pushRight)
            ? pushLeft
            : pushRight;
      }
      blockedX = true;
    }
  }

  // Step 2: Move along Z using resolved X
  let resolvedZ = nextZ;
  let blockedZ = false;
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    if (headY <= c.minY || footClearance >= c.maxY) continue;
    if (overlapsXZ(resolvedX, resolvedZ, radius, c)) {
      if (resolvedZ > curZ) {
        resolvedZ = Math.min(resolvedZ, c.minZ - radius - 0.0005);
      } else if (resolvedZ < curZ) {
        resolvedZ = Math.max(resolvedZ, c.maxZ + radius + 0.0005);
      } else {
        const pushBack = c.minZ - radius - 0.0005;
        const pushFront = c.maxZ + radius + 0.0005;
        resolvedZ =
          Math.abs(resolvedZ - pushBack) < Math.abs(resolvedZ - pushFront)
            ? pushBack
            : pushFront;
      }
      blockedZ = true;
    }
  }

  return { x: resolvedX, z: resolvedZ, blockedX, blockedZ };
}

/**
 * Advances the player character state by `rawDt` seconds in-place (zero allocations).
 */
export function stepPlayerPhysics(
  state: PlayerState,
  input: Readonly<PlayerInput>,
  rawDt: number,
  colliders: readonly AABB[],
  ramps: readonly RampVolume[],
  eventsOut: PhysicsStepEvents,
): void {
  eventsOut.jumped = false;
  eventsOut.landed = false;
  eventsOut.landImpactSpeed = 0;
  eventsOut.footstep = false;
  eventsOut.surface = state.surface;

  const dt = clampDelta(rawDt);
  if (dt <= 0) return;

  // 1. Crouch & Sprint state
  const wantsCrouch = input.crouch;
  if (wantsCrouch) {
    state.isCrouching = true;
  } else if (state.isCrouching) {
    // Only stand up if there is headroom
    if (canStandUp(state.x, state.y, state.z, colliders)) {
      state.isCrouching = false;
    }
  }

  const movingForward = input.forward > 0.1;
  state.isAiming = Boolean(input.aiming);
  state.isSprinting =
    !state.isCrouching && !state.isAiming && input.sprint && movingForward && state.isGrounded;

  const currentHeight = state.isCrouching
    ? PHYSICS_CONFIG.CROUCH_HEIGHT
    : PHYSICS_CONFIG.STANDING_HEIGHT;

  // 2. Desired horizontal movement direction in world XZ from yaw
  // Three.js camera looks down -Z when yaw === 0.
  const sinYaw = Math.sin(state.yaw);
  const cosYaw = Math.cos(state.yaw);

  // Forward unit vector: (-sinYaw, -cosYaw), Right unit vector: (cosYaw, -sinYaw)
  let wishX = -sinYaw * input.forward + cosYaw * input.right;
  let wishZ = -cosYaw * input.forward - sinYaw * input.right;
  const wishLenSq = wishX * wishX + wishZ * wishZ;
  if (wishLenSq > 1e-6) {
    const invLen = 1 / Math.sqrt(wishLenSq);
    wishX *= invLen;
    wishZ *= invLen;
  } else {
    wishX = 0;
    wishZ = 0;
  }

  let targetSpeed = state.isCrouching
    ? PHYSICS_CONFIG.CROUCH_SPEED
    : state.isSprinting
      ? PHYSICS_CONFIG.SPRINT_SPEED
      : PHYSICS_CONFIG.WALK_SPEED;
  if (state.isAiming) {
    targetSpeed *= PHYSICS_CONFIG.ADS_SPEED_MULTIPLIER;
  }

  const targetVx = wishX * targetSpeed;
  const targetVz = wishZ * targetSpeed;

  // 3. Smooth acceleration & friction
  if (state.isGrounded) {
    const rate = wishLenSq > 1e-6 ? PHYSICS_CONFIG.GROUND_ACCEL : PHYSICS_CONFIG.GROUND_FRICTION;
    const alpha = 1 - Math.exp(-rate * dt);
    state.vx += (targetVx - state.vx) * alpha;
    state.vz += (targetVz - state.vz) * alpha;
    if (wishLenSq <= 1e-6 && state.vx * state.vx + state.vz * state.vz < 0.0004) {
      state.vx = 0;
      state.vz = 0;
    }
  } else {
    if (wishLenSq > 1e-6) {
      // Air control steering without exceeding sprint speed
      state.vx += (targetVx - state.vx) * (1 - Math.exp(-PHYSICS_CONFIG.AIR_ACCEL * dt * 0.45));
      state.vz += (targetVz - state.vz) * (1 - Math.exp(-PHYSICS_CONFIG.AIR_ACCEL * dt * 0.45));
    } else {
      const drag = Math.exp(-PHYSICS_CONFIG.AIR_DRAG * dt);
      state.vx *= drag;
      state.vz *= drag;
    }
  }

  // 4. Jump buffering & Coyote time
  if (input.jumpJustPressed) {
    state.jumpBufferTimer = PHYSICS_CONFIG.JUMP_BUFFER_TIME;
  } else if (state.jumpBufferTimer > 0) {
    state.jumpBufferTimer = Math.max(0, state.jumpBufferTimer - dt);
  }

  if (state.isGrounded) {
    state.coyoteTimer = PHYSICS_CONFIG.COYOTE_TIME;
  } else if (state.coyoteTimer > 0) {
    state.coyoteTimer = Math.max(0, state.coyoteTimer - dt);
  }

  if (state.jumpBufferTimer > 0 && state.coyoteTimer > 0) {
    state.vy = PHYSICS_CONFIG.JUMP_VELOCITY;
    state.isGrounded = false;
    state.coyoteTimer = 0;
    state.jumpBufferTimer = 0;
    eventsOut.jumped = true;
  }

  // Subtle variable jump cut if space released early while rising
  if (!input.jumpHeld && state.vy > PHYSICS_CONFIG.JUMP_VELOCITY * 0.45) {
    state.vy *= 0.86;
  }

  // 5. Horizontal movement + AABB wall-sliding
  const nextX = state.x + state.vx * dt;
  const nextZ = state.z + state.vz * dt;
  const horiz = resolveHorizontalAABB(
    state.x,
    state.y,
    state.z,
    nextX,
    nextZ,
    currentHeight,
    colliders,
  );
  state.x = horiz.x;
  state.z = horiz.z;
  if (horiz.blockedX) state.vx = 0;
  if (horiz.blockedZ) state.vz = 0;

  // 6. Vertical gravity + floor, box-top, ceiling & ramp resolution
  const wasGrounded = state.isGrounded;
  const prevVy = state.vy;

  state.vy -= PHYSICS_CONFIG.GRAVITY * dt;
  let nextY = state.y + state.vy * dt;

  // Ceiling check when rising
  if (state.vy > 0) {
    const nextHeadY = nextY + currentHeight;
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      if (!overlapsXZ(state.x, state.z, PHYSICS_CONFIG.PLAYER_RADIUS - 0.02, c)) continue;
      if (state.y + currentHeight <= c.minY + 0.05 && nextHeadY > c.minY) {
        nextY = c.minY - currentHeight - 0.001;
        state.vy = 0;
      }
    }
  }

  // Find highest supporting floor beneath player (base courtyard floor, AABB tops, or ramps)
  let supportY: number = PHYSICS_CONFIG.FLOOR_Y;
  let supportSurface: SurfaceKind = 'concrete';

  const stepTopThreshold = state.y + PHYSICS_CONFIG.STEP_UP_TOLERANCE + 0.02;

  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    if (!overlapsXZ(state.x, state.z, PHYSICS_CONFIG.PLAYER_RADIUS - 0.03, c)) continue;
    if (c.maxY <= stepTopThreshold && c.maxY > supportY) {
      supportY = c.maxY;
      supportSurface = c.surface ?? 'concrete';
    }
  }

  const rampHit = getRampElevationAt(state.x, state.z, ramps);
  if (rampHit && rampHit.height <= stepTopThreshold + 0.14 && rampHit.height >= supportY - 0.02) {
    if (rampHit.height > supportY) {
      supportY = rampHit.height;
      supportSurface = rampHit.surface;
    }
  }

  // Stick smoothly to downward slopes when walking down a ramp
  const slopeSnapTolerance = wasGrounded && state.vy <= 0 ? 0.24 : 0.0;
  if (nextY <= supportY + slopeSnapTolerance && state.vy <= 0 && nextY >= supportY - 0.55) {
    nextY = supportY;
    if (!wasGrounded && prevVy < -1.8) {
      eventsOut.landed = true;
      eventsOut.landImpactSpeed = Math.abs(prevVy);
      state.landingDip = Math.min(0.14, Math.abs(prevVy) * 0.015);
    }
    state.vy = 0;
    state.isGrounded = true;
    state.surface = supportSurface;
  } else if (nextY < supportY) {
    nextY = supportY;
    if (!wasGrounded && prevVy < -1.8) {
      eventsOut.landed = true;
      eventsOut.landImpactSpeed = Math.abs(prevVy);
      state.landingDip = Math.min(0.14, Math.abs(prevVy) * 0.015);
    }
    state.vy = 0;
    state.isGrounded = true;
    state.surface = supportSurface;
  } else {
    state.isGrounded = false;
  }

  state.y = nextY;
  eventsOut.surface = state.surface;

  // 7. Smooth camera eye height, landing dip decay, and sprint FOV lerp
  const targetEye = state.isCrouching
    ? PHYSICS_CONFIG.CROUCH_EYE_HEIGHT
    : PHYSICS_CONFIG.STANDING_EYE_HEIGHT;
  state.eyeHeight = damp(state.eyeHeight, targetEye, 13.0, dt);
  state.landingDip = damp(state.landingDip, 0, 12.0, dt);

  const hSpeed = Math.sqrt(state.vx * state.vx + state.vz * state.vz);
  state.horizontalSpeed = hSpeed;

  const targetFov = state.isAiming
    ? PHYSICS_CONFIG.ADS_FOV
    : state.isSprinting && hSpeed > PHYSICS_CONFIG.WALK_SPEED * 0.9
      ? PHYSICS_CONFIG.SPRINT_FOV
      : PHYSICS_CONFIG.BASE_FOV;
  state.fov = damp(state.fov, targetFov, state.isAiming ? 13.0 : 9.5, dt);

  // 8. Gait-synced procedural head bobbing (fades cleanly when idle, airborne, or ADS)
  const isMovingOnGround = state.isGrounded && hSpeed > 0.35;
  const speedRatio = Math.min(1.25, hSpeed / PHYSICS_CONFIG.WALK_SPEED);
  const adsBobScale = state.isAiming ? 0.32 : 1.0;
  const targetBobAmp = isMovingOnGround
    ? (state.isCrouching ? 0.55 : state.isSprinting ? 1.2 : 0.85) *
      Math.min(1, speedRatio) *
      adsBobScale
    : 0;
  state.bobAmount = damp(state.bobAmount, targetBobAmp, 10.0, dt);

  if (isMovingOnGround) {
    const prevCycle = Math.floor(state.bobPhase / Math.PI);
    const stepStride = state.isSprinting
      ? PHYSICS_CONFIG.BOB_STEP_DISTANCE * 1.15
      : state.isCrouching
        ? PHYSICS_CONFIG.BOB_STEP_DISTANCE * 0.72
        : PHYSICS_CONFIG.BOB_STEP_DISTANCE;
    state.bobPhase += (hSpeed * dt * Math.PI * 2) / stepStride;
    const nextCycle = Math.floor(state.bobPhase / Math.PI);
    if (nextCycle > prevCycle) {
      eventsOut.footstep = true;
    }
    if (state.bobPhase > Math.PI * 200) {
      state.bobPhase %= Math.PI * 2;
    }
  } else if (state.bobAmount < 0.01) {
    state.bobPhase = 0;
  }

  state.bobOffsetY = Math.sin(state.bobPhase * 2) * PHYSICS_CONFIG.BOB_AMPLITUDE_Y * state.bobAmount;
  state.bobOffsetX = Math.cos(state.bobPhase) * PHYSICS_CONFIG.BOB_AMPLITUDE_X * state.bobAmount;

  // 9. Dynamic crosshair spread (0 = calm idle dot, expands on move/sprint/airborne, tightens on ADS)
  const airSpread = state.isGrounded ? 0 : 0.85;
  const moveSpread = Math.min(0.65, (hSpeed / PHYSICS_CONFIG.SPRINT_SPEED) * 0.65);
  const crouchTighten = state.isCrouching && state.isGrounded ? -0.15 : 0;
  const rawSpread = Math.max(0, Math.min(1, moveSpread + airSpread + crouchTighten));
  const targetSpread = state.isAiming ? rawSpread * 0.22 : rawSpread;
  state.crosshairSpread = damp(state.crosshairSpread, targetSpread, 14.0, dt);
}
