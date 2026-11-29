import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialPlayerState } from './physics';
import {
  createProceduralAnimState,
  resetProceduralAnimState,
  stepProceduralAnimation,
} from './proceduralAnimation';

test('velocity-coupled sine-wave oscillator scales cadence and amplitude with movement speed', () => {
  const walkAnim = createProceduralAnimState();
  const sprintAnim = createProceduralAnimState();

  const walkPlayer = createInitialPlayerState(0, 0, 0, 0, 0);
  walkPlayer.vz = -5.5;
  walkPlayer.horizontalSpeed = 5.5;

  const sprintPlayer = createInitialPlayerState(0, 0, 0, 0, 0);
  sprintPlayer.vz = -8.6;
  sprintPlayer.horizontalSpeed = 8.6;
  sprintPlayer.isSprinting = true;

  let peakWalkArmSwing = 0;
  let peakSprintArmSwing = 0;
  let peakWalkTorsoSway = 0;
  for (let i = 0; i < 40; i++) {
    stepProceduralAnimation(walkAnim, walkPlayer, 0.016, false, false, 0);
    stepProceduralAnimation(sprintAnim, sprintPlayer, 0.016, false, false, 0);
    peakWalkArmSwing = Math.max(
      peakWalkArmSwing,
      Math.abs(walkAnim.leftArmSwingZ),
      Math.abs(walkAnim.rightArmSwingZ),
    );
    peakSprintArmSwing = Math.max(
      peakSprintArmSwing,
      Math.abs(sprintAnim.leftArmSwingZ),
      Math.abs(sprintAnim.rightArmSwingZ),
    );
    peakWalkTorsoSway = Math.max(
      peakWalkTorsoSway,
      Math.abs(walkAnim.torsoSwayX),
      Math.abs(walkAnim.torsoRollZ),
    );
  }

  assert.ok(walkAnim.cadenceHz > 1.5, 'walking cadence should spin up smoothly');
  assert.ok(sprintAnim.cadenceHz > walkAnim.cadenceHz, 'sprinting should oscillate faster than walking');
  assert.ok(sprintAnim.swingEnvelope > walkAnim.swingEnvelope, 'sprinting should have larger swing envelope');
  assert.ok(peakWalkArmSwing > 0.08, 'arms should actively swing during walking');
  assert.ok(peakSprintArmSwing > peakWalkArmSwing, 'sprinting should swing arms with greater amplitude');
  assert.ok(peakWalkTorsoSway > 0.02, 'torso sway should react smoothly to gait velocity');
});

test('arm oscillators alternate out of phase and smoothly decay when stopping', () => {
  const anim = createProceduralAnimState();
  const player = createInitialPlayerState(0, 0, 0, 0, 0);
  player.vz = -5.5;
  player.horizontalSpeed = 5.5;

  let peakOppositeDiff = 0;
  for (let i = 0; i < 50; i++) {
    stepProceduralAnimation(anim, player, 0.016, false, false, 0);
    peakOppositeDiff = Math.max(peakOppositeDiff, Math.abs(anim.leftArmSwingZ - anim.rightArmSwingZ));
  }
  assert.ok(peakOppositeDiff > 0.14, 'left and right arms should swing strongly out of phase');

  // Stop moving and verify graceful decay back to idle breathing without snapping
  player.vz = 0;
  player.horizontalSpeed = 0;
  const envelopeAtStop = anim.swingEnvelope;
  stepProceduralAnimation(anim, player, 0.016, false, false, 0);
  assert.ok(anim.swingEnvelope < envelopeAtStop && anim.swingEnvelope > envelopeAtStop * 0.5);

  for (let i = 0; i < 90; i++) {
    stepProceduralAnimation(anim, player, 0.016, false, false, 0);
  }
  assert.ok(anim.swingEnvelope < 0.02, 'swing envelope should smoothly settle near zero at rest');
});

test('jump and landing impulses drive spring-damper vertical motion and reset clears state', () => {
  const anim = createProceduralAnimState();
  const player = createInitialPlayerState(0, 0, 0, 0, 0);

  stepProceduralAnimation(anim, player, 0.016, true, false, 0);
  stepProceduralAnimation(anim, player, 0.016, false, false, 0);
  assert.ok(anim.verticalImpulse > 0.005, 'jump should lift vertical spring impulse');

  stepProceduralAnimation(anim, player, 0.016, false, true, 7.5);
  stepProceduralAnimation(anim, player, 0.016, false, false, 0);
  assert.ok(anim.verticalImpulseVel < 0, 'landing should drive downward spring velocity');

  resetProceduralAnimState(anim, 0.5, -0.1);
  assert.equal(anim.swingEnvelope, 0);
  assert.equal(anim.verticalImpulse, 0);
});
