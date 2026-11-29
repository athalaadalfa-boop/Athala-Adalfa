import { PHYSICS_CONFIG, PlayerState, damp } from './physics';

/**
 * Zero-GC mutable state struct owned by PlayerController and consumed by CharacterRig.
 * All arm-swinging, elbow follow-through, wrist roll, and torso-sway outputs are computed
 * via velocity-coupled multi-harmonic sine-wave oscillators with phase lag and damping.
 */
export interface ProceduralAnimState {
  // Continuous oscillator phases & damped envelopes
  stridePhase: number;
  breathPhase: number;
  microDriftPhase: number;
  swingEnvelope: number;
  cadenceHz: number;
  verticalImpulse: number;
  verticalImpulseVel: number;

  // Look & strafe inertia trackers
  prevYaw: number;
  prevPitch: number;
  hasPrevLook: boolean;
  lookSwayX: number;
  lookSwayY: number;
  strafeRoll: number;

  // Torso-sway outputs (anchors fpArmsRoot + subtle camera weight shift)
  torsoSwayX: number;
  torsoSwayY: number;
  torsoRollZ: number;
  torsoYawTwist: number;
  torsoPitchLean: number;

  // Phase-lagged First-Person arm-swinging outputs (shoulder -> elbow -> wrist)
  leftArmSwingY: number;
  rightArmSwingY: number;
  leftArmSwingZ: number;
  rightArmSwingZ: number;
  leftArmPitch: number;
  rightArmPitch: number;
  leftElbowFlex: number;
  rightElbowFlex: number;
  leftHandRoll: number;
  rightHandRoll: number;

  // Lower-body stride synced to the same oscillator
  leftLegSwingX: number;
  rightLegSwingX: number;
}

export function createProceduralAnimState(): ProceduralAnimState {
  return {
    stridePhase: 0,
    breathPhase: 0,
    microDriftPhase: 0,
    swingEnvelope: 0,
    cadenceHz: 0,
    verticalImpulse: 0,
    verticalImpulseVel: 0,

    prevYaw: 0,
    prevPitch: 0,
    hasPrevLook: false,
    lookSwayX: 0,
    lookSwayY: 0,
    strafeRoll: 0,

    torsoSwayX: 0,
    torsoSwayY: 0,
    torsoRollZ: 0,
    torsoYawTwist: 0,
    torsoPitchLean: 0,

    leftArmSwingY: 0,
    rightArmSwingY: 0,
    leftArmSwingZ: 0,
    rightArmSwingZ: 0,
    leftArmPitch: 0,
    rightArmPitch: 0,
    leftElbowFlex: 0,
    rightElbowFlex: 0,
    leftHandRoll: 0,
    rightHandRoll: 0,

    leftLegSwingX: 0,
    rightLegSwingX: 0,
  };
}

export function resetProceduralAnimState(anim: ProceduralAnimState, yaw: number, pitch: number): void {
  anim.stridePhase = 0;
  anim.swingEnvelope = 0;
  anim.cadenceHz = 0;
  anim.verticalImpulse = 0;
  anim.verticalImpulseVel = 0;
  anim.prevYaw = yaw;
  anim.prevPitch = pitch;
  anim.hasPrevLook = true;
  anim.lookSwayX = 0;
  anim.lookSwayY = 0;
  anim.strafeRoll = 0;
  anim.torsoSwayX = 0;
  anim.torsoSwayY = 0;
  anim.torsoRollZ = 0;
  anim.torsoYawTwist = 0;
  anim.torsoPitchLean = 0;
  anim.leftArmSwingY = 0;
  anim.rightArmSwingY = 0;
  anim.leftArmSwingZ = 0;
  anim.rightArmSwingZ = 0;
  anim.leftArmPitch = 0;
  anim.rightArmPitch = 0;
  anim.leftElbowFlex = 0;
  anim.rightElbowFlex = 0;
  anim.leftHandRoll = 0;
  anim.rightHandRoll = 0;
  anim.leftLegSwingX = 0;
  anim.rightLegSwingX = 0;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * Advances velocity-coupled sine-wave oscillators and writes fluid, non-robotic
 * torso-sway & multi-joint arm-swinging outputs directly into `anim` (zero allocations).
 */
export function stepProceduralAnimation(
  anim: ProceduralAnimState,
  player: Readonly<PlayerState>,
  dt: number,
  justJumped: boolean,
  justLanded: boolean,
  landImpactSpeed: number,
): void {
  if (dt <= 0) return;

  // 1. Irrational-ratio organic idle breathing & micro-drift oscillators (never feels metronomic)
  anim.breathPhase += dt * 1.92;
  anim.microDriftPhase += dt * 1.187;
  if (anim.breathPhase > Math.PI * 200) anim.breathPhase -= Math.PI * 200;
  if (anim.microDriftPhase > Math.PI * 200) anim.microDriftPhase -= Math.PI * 200;

  // 2. Horizontal velocity ratio -> continuous oscillator cadence & asymmetric envelope
  const speed = Math.hypot(player.vx, player.vz);
  const walkSpeed = PHYSICS_CONFIG.WALK_SPEED;
  const speedRatio = clamp(speed / walkSpeed, 0, 1.7);

  // Target gait amplitude envelope (0 idle, ~1.0 walking, ~1.42 sprinting, reduced in air/crouch)
  const stanceScale = player.isCrouching ? 0.62 : player.isSprinting ? 1.24 : 1.0;
  const targetEnvelope = player.isGrounded && speed > 0.12 ? clamp(speedRatio * stanceScale, 0, 1.45) : 0;

  // Asymmetric attack/decay damping: snappy push-off, graceful coast to rest
  const envLambda = targetEnvelope > anim.swingEnvelope ? 11.5 : 7.2;
  anim.swingEnvelope = damp(anim.swingEnvelope, targetEnvelope, envLambda, dt);

  // Velocity-coupled frequency (Hz): slow relaxed stroll ~1.35 Hz -> brisk walk ~1.85 Hz -> sprint ~2.65 Hz
  const targetCadence =
    player.isGrounded && speed > 0.12
      ? 1.15 + speedRatio * (player.isSprinting ? 1.02 : 0.72)
      : 0;
  anim.cadenceHz = damp(anim.cadenceHz, targetCadence, 9.5, dt);

  // Integrate continuous phase (no phase resets or jumps when accelerating/decelerating!)
  anim.stridePhase += dt * anim.cadenceHz * Math.PI * 2;
  if (anim.stridePhase > Math.PI * 200) {
    anim.stridePhase -= Math.PI * 200;
  }

  // 3. Spring-damper vertical impulse for crisp jump lift and weighted landing rebound
  if (justJumped) {
    anim.verticalImpulseVel += 0.58;
  }
  if (justLanded) {
    const impact = clamp(landImpactSpeed / 9.0, 0.25, 1.35);
    anim.verticalImpulseVel -= 0.92 * impact;
  }
  const springK = 115.0;
  const springDamping = 14.5;
  const springAccel = -springK * anim.verticalImpulse - springDamping * anim.verticalImpulseVel;
  anim.verticalImpulseVel += springAccel * dt;
  anim.verticalImpulse = clamp(anim.verticalImpulse + anim.verticalImpulseVel * dt, -0.095, 0.085);

  // 4. Camera angular velocity inertia & strafe lateral velocity banking
  if (!anim.hasPrevLook) {
    anim.prevYaw = player.yaw;
    anim.prevPitch = player.pitch;
    anim.hasPrevLook = true;
  }
  const safeDt = Math.max(0.001, dt);
  const yawVel = clamp((player.yaw - anim.prevYaw) / safeDt, -6.5, 6.5);
  const pitchVel = clamp((player.pitch - anim.prevPitch) / safeDt, -6.5, 6.5);
  anim.prevYaw = player.yaw;
  anim.prevPitch = player.pitch;

  anim.lookSwayX = damp(anim.lookSwayX, -yawVel * 0.015, 10.5, dt);
  anim.lookSwayY = damp(anim.lookSwayY, -pitchVel * 0.013, 10.5, dt);

  const sinYaw = Math.sin(player.yaw);
  const cosYaw = Math.cos(player.yaw);
  // Project velocity onto player right vector (cosYaw, 0, -sinYaw) and forward (-sinYaw, 0, -cosYaw)
  const strafeVel = player.vx * cosYaw - player.vz * sinYaw;
  const forwardVel = -player.vx * sinYaw - player.vz * cosYaw;
  const forwardSign = forwardVel < -0.25 ? -0.78 : 1.0;

  anim.strafeRoll = damp(anim.strafeRoll, clamp(-strafeVel * 0.02, -0.13, 0.13), 9.5, dt);

  // 5. Evaluate multi-harmonic sine oscillators with organic phase lags
  const p = anim.stridePhase;
  const env = anim.swingEnvelope;

  const sin1 = Math.sin(p);
  const cos1 = Math.cos(p);
  const sin2 = Math.sin(p * 2 - 0.35);
  const cos2 = Math.cos(p * 2);

  // Phase-lagged secondary joints (elbows trail shoulders by 0.45 rad, wrists by 0.75 rad)
  const sinElbowL = Math.sin(p - 0.45);
  const sinElbowR = Math.sin(p + Math.PI - 0.45);
  const sinWristL = Math.sin(p - 0.75);
  const sinWristR = Math.sin(p + Math.PI - 0.75);

  // Idle organic breathing + micro-sway
  const breathY = Math.sin(anim.breathPhase) * 0.009 + Math.sin(anim.microDriftPhase * 1.3) * 0.0025;
  const breathX = Math.sin(anim.microDriftPhase) * 0.0055;
  const breathRoll = Math.sin(anim.breathPhase * 0.85 + 0.5) * 0.022;

  // =========================================================================
  // TORSO-SWAY OSCILLATOR (Fluid weight transfer, counter-roll & twist)
  // =========================================================================
  const airFloat = player.isGrounded ? 0 : 0.028;
  // Lateral shift onto planted foot + organic idle micro-drift
  anim.torsoSwayX = breathX + cos1 * 0.028 * env;
  // Double-harmonic vertical gait bounce (dips at footstrike, rises at mid-stance) + spring impulse
  anim.torsoSwayY = breathY + airFloat - cos2 * 0.019 * env + anim.verticalImpulse;
  // Subtle shoulder roll + strafe bank
  anim.torsoRollZ = Math.sin(p - 0.22) * 0.036 * env + anim.strafeRoll * 0.55;
  // Counter-phase torso yaw twist as opposite arms/shoulders drive forward
  anim.torsoYawTwist = Math.sin(p - 0.18) * 0.052 * env * forwardSign;
  // Athletic forward torso lean scaling smoothly with forward velocity
  const targetLean = player.isSprinting
    ? -0.14 * env
    : !player.isGrounded
      ? 0.08
      : player.isCrouching
        ? -0.06
        : -0.04 * clamp(forwardVel / walkSpeed, -0.5, 1.0);
  anim.torsoPitchLean = damp(anim.torsoPitchLean, targetLean, 9.0, dt);

  // =========================================================================
  // ARM-SWINGING OSCILLATORS (Non-robotic multi-harmonic + phase lag)
  // =========================================================================
  // Asymmetric swing waveform: fundamental + 2nd harmonic adds crisp drive & gentle apex hang
  const leftWave = (sin1 + 0.18 * sin2) * forwardSign;
  const rightWave = (-sin1 + 0.18 * sin2) * forwardSign;

  anim.leftArmSwingZ = leftWave * 0.115 * env;
  anim.rightArmSwingZ = rightWave * 0.115 * env;

  // Vertical swing arc: arms rise naturally at forward apex & dip softly through center
  anim.leftArmSwingY = (Math.sin(p - 0.3) * 0.036 + Math.abs(sin1) * 0.016) * env;
  anim.rightArmSwingY = (Math.sin(p + Math.PI - 0.3) * 0.036 + Math.abs(sin1) * 0.016) * env;

  // Dynamic shoulder pitch swing
  anim.leftArmPitch = leftWave * 0.27 * env;
  anim.rightArmPitch = rightWave * 0.27 * env;

  // Phase-lagged elbow flex (pumps naturally on the forward stroke, relaxes on the backstroke)
  const sprintTuck = player.isSprinting ? 0.34 : player.isCrouching ? 0.2 : 0.12;
  anim.leftElbowFlex = (sprintTuck + Math.max(0, sinElbowL) * 0.28 + sinElbowL * 0.08) * env;
  anim.rightElbowFlex = (sprintTuck + Math.max(0, sinElbowR) * 0.28 + sinElbowR * 0.08) * env;

  // Phase-lagged wrist roll follow-through
  anim.leftHandRoll = breathRoll + sinWristL * 0.13 * env;
  anim.rightHandRoll = -breathRoll + sinWristR * 0.13 * env;

  // Synced lower-body leg stride (visible when looking down in POV)
  const legAmp = player.isGrounded ? (player.isSprinting ? 0.58 : player.isCrouching ? 0.28 : 0.42) : 0.14;
  anim.leftLegSwingX = sin1 * legAmp * env * forwardSign;
  anim.rightLegSwingX = -sin1 * legAmp * env * forwardSign;
}
