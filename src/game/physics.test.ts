import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AABB,
  PHYSICS_CONFIG,
  PhysicsStepEvents,
  PlayerInput,
  RampVolume,
  clampDelta,
  clampPitch,
  createInitialPlayerState,
  stepPlayerPhysics,
} from './physics';

function idleInput(overrides: Partial<PlayerInput> = {}): PlayerInput {
  return {
    forward: 0,
    right: 0,
    sprint: false,
    crouch: false,
    jumpHeld: false,
    jumpJustPressed: false,
    ...overrides,
  };
}

function makeEvents(): PhysicsStepEvents {
  return {
    jumped: false,
    landed: false,
    landImpactSpeed: 0,
    footstep: false,
    surface: 'concrete',
  };
}

test('clampDelta clamps huge frame spikes and ignores non-positive values', () => {
  assert.equal(clampDelta(0.25), PHYSICS_CONFIG.MAX_DELTA_TIME);
  assert.equal(clampDelta(0.016), 0.016);
  assert.equal(clampDelta(-0.1), 0);
  assert.equal(clampDelta(Number.NaN), 0);
});

test('clampPitch enforces +/- 85 degree limits', () => {
  const maxRad = (85 * Math.PI) / 180;
  assert.ok(Math.abs(clampPitch(Math.PI) - maxRad) < 1e-6);
  assert.ok(Math.abs(clampPitch(-Math.PI) + maxRad) < 1e-6);
  assert.equal(clampPitch(0.35), 0.35);
});

test('sprint increases speed, widens FOV, and expands crosshair spread', () => {
  const state = createInitialPlayerState(0, 0, 0, 0, 0);
  const events = makeEvents();

  for (let i = 0; i < 60; i++) {
    stepPlayerPhysics(state, idleInput({ forward: 1, sprint: true }), 1 / 60, [], [], events);
  }

  assert.equal(state.isSprinting, true);
  assert.ok(state.horizontalSpeed > PHYSICS_CONFIG.WALK_SPEED + 1.5);
  assert.ok(state.fov > PHYSICS_CONFIG.BASE_FOV + 4.0);
  assert.ok(state.crosshairSpread > 0.4);
  assert.ok(state.z < -4.0, 'moving forward with yaw=0 advances toward -Z');
});

test('crouch lowers camera eye height, slows speed, and respects low ceiling clearance', () => {
  const state = createInitialPlayerState(0, 0, 0, 0, 0);
  const events = makeEvents();
  const lowOverhang: AABB[] = [
    { minX: -2, maxX: 2, minY: 1.45, maxY: 2.2, minZ: -2, maxZ: 2 },
  ];

  // Crouch under the low overhang
  for (let i = 0; i < 45; i++) {
    stepPlayerPhysics(state, idleInput({ crouch: true, forward: 1 }), 1 / 60, lowOverhang, [], events);
  }
  assert.equal(state.isCrouching, true);
  assert.ok(state.eyeHeight < PHYSICS_CONFIG.CROUCH_EYE_HEIGHT + 0.08);
  assert.ok(state.horizontalSpeed <= PHYSICS_CONFIG.CROUCH_SPEED + 0.1);

  // Release crouch while still under overhang -> must stay crouched
  stepPlayerPhysics(state, idleInput({ crouch: false }), 1 / 60, lowOverhang, [], events);
  assert.equal(state.isCrouching, true);

  // Clear overhang -> player can stand back up
  for (let i = 0; i < 45; i++) {
    stepPlayerPhysics(state, idleInput({ crouch: false }), 1 / 60, [], [], events);
  }
  assert.equal(state.isCrouching, false);
  assert.ok(state.eyeHeight > PHYSICS_CONFIG.STANDING_EYE_HEIGHT - 0.08);
});

test('jump rises cleanly under gravity and lands back on floor with grounded detection', () => {
  const state = createInitialPlayerState(0, 0, 0, 0, 0);
  const events = makeEvents();

  stepPlayerPhysics(
    state,
    idleInput({ jumpHeld: true, jumpJustPressed: true }),
    1 / 60,
    [],
    [],
    events,
  );
  assert.equal(events.jumped, true);
  assert.equal(state.isGrounded, false);
  assert.ok(state.y > 0);

  let maxHeight = state.y;
  let landed = false;
  for (let i = 0; i < 90; i++) {
    stepPlayerPhysics(state, idleInput({ jumpHeld: true }), 1 / 60, [], [], events);
    if (state.y > maxHeight) maxHeight = state.y;
    if (events.landed) landed = true;
  }

  assert.ok(maxHeight > 0.9 && maxHeight < 1.6, `jump apex reasonable (${maxHeight.toFixed(2)}m)`);
  assert.equal(landed, true);
  assert.equal(state.isGrounded, true);
  assert.equal(state.y, 0);
});

test('AABB collision prevents clipping and allows smooth diagonal wall sliding', () => {
  const wall: AABB[] = [
    { minX: -10, maxX: 10, minY: 0, maxY: 3, minZ: -3, maxZ: -2 },
  ];
  const state = createInitialPlayerState(0, 0, -1.2, 0, 0);
  const events = makeEvents();

  // Push diagonally forward (-Z) and right (+X) into the Z=-2 wall face
  for (let i = 0; i < 60; i++) {
    stepPlayerPhysics(state, idleInput({ forward: 1, right: 1 }), 1 / 60, wall, [], events);
  }

  // Must not penetrate past wall.maxZ + PLAYER_RADIUS
  assert.ok(
    state.z >= -2 + PHYSICS_CONFIG.PLAYER_RADIUS - 0.01,
    `player clipped wall: z=${state.z}`,
  );
  // Must slide smoothly along +X
  assert.ok(state.x > 2.0, `player failed to slide along wall: x=${state.x}`);
});

test('ramp traversal smoothly descends from elevated spawn deck to courtyard floor', () => {
  const deckCollider: AABB[] = [
    { minX: -10, maxX: 10, minY: 0, maxY: 1.8, minZ: 15, maxZ: 23, surface: 'wood' },
  ];
  const ramp: RampVolume[] = [
    { minX: -2, maxX: 2, minZ: 10, maxZ: 15, yMin: 0, yMax: 1.8, axis: 'z', surface: 'wood' },
  ];

  const state = createInitialPlayerState(0, 1.8, 16.0, 0, 0);
  const events = makeEvents();

  for (let i = 0; i < 120; i++) {
    stepPlayerPhysics(state, idleInput({ forward: 1 }), 1 / 60, deckCollider, ramp, events);
  }

  assert.ok(state.z < 9.5, `expected player past ramp, got z=${state.z.toFixed(2)}`);
  assert.equal(state.y, 0, 'player should arrive smoothly at courtyard floor Y=0');
  assert.equal(state.isGrounded, true);
});
