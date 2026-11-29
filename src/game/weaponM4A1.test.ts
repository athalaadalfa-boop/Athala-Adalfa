import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AMMO_STATION_RADIUS,
  AMMO_STATION_RADIUS_SQ,
  evaluateAmmoStationProximity,
} from './AmmoStation';
import {
  M4A1_CONFIG,
  computeHudRecoilFeedback,
  createInitialWeaponState,
  evaluateReloadPose,
  getReloadProgress,
  refillReserveAmmo,
  stepWeaponState,
  tryStartReload,
  type ReloadVisualPose,
  type WeaponStepEvents,
} from './WeaponM4A1';

function freshEvents(): WeaponStepEvents {
  return {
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
}

test('M4A1 starts with 30/90 ammo and fires full-auto at ~750 RPM (0.08s interval)', () => {
  const state = createInitialWeaponState();
  assert.equal(state.mag, 30);
  assert.equal(state.reserve, 90);

  const ev = freshEvents();
  // Hold trigger for 0.80s in 0.02s ticks -> should fire ~10-11 rounds
  let shots = 0;
  for (let i = 0; i < 40; i++) {
    stepWeaponState(
      state,
      { fireHeld: true, aimHeld: false, reloadJustPressed: false },
      0.02,
      ev,
      () => 0.5,
    );
    if (ev.fired) shots++;
  }

  assert.equal(shots, 10, `Expected 10 rounds in 0.80s at 750 RPM, got ${shots}`);
  assert.equal(state.mag, 20);
  assert.equal(state.reserve, 90);
  assert.ok(state.recoilKickZ > 0, 'Expected positive recoil kickback after firing');
});

test('Reload (R) blocks firing during 2.0s animation, emits 3 staged cues, and transfers exact reserve rounds', () => {
  const state = createInitialWeaponState();
  state.mag = 12;
  state.reserve = 90;

  const ev = freshEvents();
  stepWeaponState(
    state,
    { fireHeld: true, aimHeld: true, reloadJustPressed: true },
    0.02,
    ev,
    () => 0.5,
  );
  assert.equal(ev.reloadStarted, true);
  assert.equal(state.isReloading, true);
  assert.equal(ev.fired, false, 'Cannot fire while reloading');

  let magOutCount = 0;
  let magInCount = 0;
  let boltRackCount = 0;
  let completed = false;
  let firedWhileReloading = false;

  for (let i = 0; i < 110; i++) {
    stepWeaponState(
      state,
      { fireHeld: true, aimHeld: true, reloadJustPressed: false },
      0.02,
      ev,
      () => 0.5,
    );
    if (ev.magOut) magOutCount++;
    if (ev.magIn) magInCount++;
    if (ev.boltRack) boltRackCount++;
    if (ev.reloadCompleted) {
      completed = true;
      break;
    }
    if (ev.fired) firedWhileReloading = true;
  }

  assert.equal(firedWhileReloading, false, 'Trigger held during reload must not fire');
  assert.equal(magOutCount, 1);
  assert.equal(magInCount, 1);
  assert.equal(boltRackCount, 1);
  assert.equal(completed, true);
  assert.equal(state.isReloading, false);
  assert.equal(state.mag, 30);
  assert.equal(state.reserve, 72);
});

test('Empty magazine dry-fires and auto-triggers reload when reserve > 0, and stays dry when reserve === 0', () => {
  const state = createInitialWeaponState();
  state.mag = 0;
  state.reserve = 10;

  const ev = freshEvents();
  stepWeaponState(
    state,
    { fireHeld: true, aimHeld: false, reloadJustPressed: false },
    0.02,
    ev,
  );
  assert.equal(ev.dryFired, true);
  assert.equal(ev.reloadStarted, true);
  assert.equal(state.isReloading, true);

  // Complete partial reload (10 rounds from reserve -> 10 in mag, 0 in reserve)
  for (let i = 0; i < 110; i++) {
    stepWeaponState(state, { fireHeld: false, aimHeld: false, reloadJustPressed: false }, 0.02, ev);
  }
  assert.equal(state.mag, 10);
  assert.equal(state.reserve, 0);

  // Empty remaining rounds completely
  state.mag = 0;
  state.dryFireCooldown = 0;
  stepWeaponState(state, { fireHeld: true, aimHeld: false, reloadJustPressed: false }, 0.02, ev);
  assert.equal(ev.dryFired, true);
  assert.equal(ev.reloadStarted, false, 'Must not reload when reserve is 0');
  assert.equal(state.isReloading, false);
  assert.equal(tryStartReload(state), false);
});

test('ADS smoothly blends to 1 when aiming and lowers recoil kick compared to hip-fire', () => {
  const hipState = createInitialWeaponState();
  const adsState = createInitialWeaponState();
  const evHip = freshEvents();
  const evAds = freshEvents();

  // Blend adsState into full ADS first
  for (let i = 0; i < 40; i++) {
    stepWeaponState(adsState, { fireHeld: false, aimHeld: true, reloadJustPressed: false }, 0.02, evAds);
  }
  assert.ok(adsState.adsBlend > 0.95, `Expected ADS blend near 1, got ${adsState.adsBlend}`);

  stepWeaponState(hipState, { fireHeld: true, aimHeld: false, reloadJustPressed: false }, 0.02, evHip, () => 0.5);
  stepWeaponState(adsState, { fireHeld: true, aimHeld: true, reloadJustPressed: false }, 0.02, evAds, () => 0.5);

  assert.ok(
    evAds.cameraKickPitch < evHip.cameraKickPitch,
    'ADS camera pitch kick should be tighter than hip-fire',
  );
});

test('Reload animation keyframes drop magazine, hide during swap, snap back, and rack bolt', () => {
  const pose: ReloadVisualPose = {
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

  evaluateReloadPose(0.28, pose);
  assert.ok(pose.magOffsetY < -0.1, 'Magazine should drop below magwell during detach phase');
  assert.equal(pose.magVisible, true);

  evaluateReloadPose(0.44, pose);
  assert.equal(pose.magVisible, false, 'Magazine should be out of view during swap window');

  evaluateReloadPose(0.88, pose);
  assert.equal(pose.magVisible, true);
  assert.ok(pose.chargingHandlePullZ > 0.02, 'Charging handle should pull back during bolt rack');

  const st = createInitialWeaponState();
  st.isReloading = true;
  st.reloadElapsed = 1.0;
  assert.equal(getReloadProgress(st), 0.5);
});

test('Ammo Refill Station uses exact distanceToSquared (<= 2.5m) and caps reserve at 90', () => {
  assert.equal(AMMO_STATION_RADIUS, 2.5);
  assert.equal(AMMO_STATION_RADIUS_SQ, 6.25);

  // Inside 2.5m with depleted reserve -> 'refill'
  const nearDepleted = evaluateAmmoStationProximity(1.0, 2.65, 18.6, 3.15, 2.65, 18.6, 45, 90);
  assert.equal(nearDepleted.inRange, true);
  assert.equal(nearDepleted.promptState, 'refill');

  // Inside 2.5m with full reserve -> 'full'
  const nearFull = evaluateAmmoStationProximity(1.5, 2.65, 18.6, 3.15, 2.65, 18.6, 90, 90);
  assert.equal(nearFull.inRange, true);
  assert.equal(nearFull.promptState, 'full');

  // Outside 2.5m -> 'hidden'
  const farAway = evaluateAmmoStationProximity(0.0, 2.65, 19.6, 3.15, 2.65, 18.6, 30, 90);
  assert.equal(farAway.inRange, false);
  assert.equal(farAway.promptState, 'hidden');

  // Refill reserve caps cleanly at 90 and returns false when already full
  const state = createInitialWeaponState();
  assert.equal(refillReserveAmmo(state), false);
  state.reserve = 18;
  assert.equal(refillReserveAmmo(state), true);
  assert.equal(state.reserve, M4A1_CONFIG.MAX_RESERVE);
});

test('computeHudRecoilFeedback produces active screen-shake and visual sway metrics on firing and decays to zero at rest', () => {
  const state = createInitialWeaponState();
  const ev = freshEvents();
  const feedback = {
    intensity: 0,
    shakeX: 0,
    shakeY: 0,
    crosshairBloomPx: 0,
    rollDeg: 0,
  };

  computeHudRecoilFeedback(state, feedback);
  assert.equal(feedback.intensity, 0);
  assert.equal(feedback.shakeY, 0);
  assert.equal(feedback.crosshairBloomPx, 0);

  // Fire a 3-round burst with non-zero roll
  for (let i = 0; i < 9; i++) {
    stepWeaponState(
      state,
      { fireHeld: true, aimHeld: false, reloadJustPressed: false },
      0.02,
      ev,
      () => 0.85,
    );
  }
  computeHudRecoilFeedback(state, feedback);
  assert.ok(feedback.intensity > 0.25, `Expected active recoil intensity > 0.25, got ${feedback.intensity}`);
  assert.ok(feedback.shakeY > 0.8, `Expected positive vertical screen-shake kick, got ${feedback.shakeY}`);
  assert.ok(feedback.crosshairBloomPx > 2.0, `Expected crosshair recoil bloom, got ${feedback.crosshairBloomPx}`);
  assert.ok(Math.abs(feedback.shakeX) > 0.1, 'Expected lateral sway offset when recoil roll is non-zero');

  // Let recoil spring settle back to rest
  for (let i = 0; i < 60; i++) {
    stepWeaponState(
      state,
      { fireHeld: false, aimHeld: false, reloadJustPressed: false },
      0.02,
      ev,
    );
  }
  computeHudRecoilFeedback(state, feedback);
  assert.equal(feedback.intensity, 0, 'Expected HUD recoil intensity to decay cleanly back to 0');
  assert.ok(Math.abs(feedback.shakeY) < 0.05);
});

