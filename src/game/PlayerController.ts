import * as THREE from 'three';
import { MovementAudio } from './audio';
import {
  CameraViewMode,
  CustomizerFocusPreset,
} from './characterConfig';
import {
  AABB,
  PHYSICS_CONFIG,
  PhysicsStepEvents,
  PlayerInput,
  PlayerState,
  RampVolume,
  clampDelta,
  clampPitch,
  createInitialPlayerState,
  damp,
  stepPlayerPhysics,
} from './physics';
import {
  ProceduralAnimState,
  createProceduralAnimState,
  resetProceduralAnimState,
  stepProceduralAnimation,
} from './proceduralAnimation';

import type { WeaponInput } from './WeaponM4A1';

export interface PlayerControllerCallbacks {
  onPointerLockChange?: (locked: boolean) => void;
  onPauseRequested?: () => void;
}

/**
 * Zero-GC first-person character controller with Pointer Lock look,
 * WASD + Sprint + Crouch + Jump + Head Bobbing + AABB/Ramp collision.
 */
export class PlayerController {
  public readonly state: PlayerState;
  public readonly animState: ProceduralAnimState = createProceduralAnimState();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly domElement: HTMLElement;
  private readonly colliders: readonly AABB[];
  private readonly ramps: readonly RampVolume[];
  private readonly audio: MovementAudio;
  private readonly callbacks: PlayerControllerCallbacks;
  private readonly spawn: { x: number; y: number; z: number; yaw: number; pitch: number };

  // Pre-allocated scratch math objects (zero GC in render loop)
  private readonly _euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly _quat = new THREE.Quaternion();
  private readonly _rightVec = new THREE.Vector3();
  private readonly _upVec = new THREE.Vector3(0, 1, 0);
  private readonly _camPos = new THREE.Vector3();
  private readonly _customPos = new THREE.Vector3();
  private readonly _customLook = new THREE.Vector3();
  private readonly _customDesiredPos = new THREE.Vector3();
  private readonly _customDesiredLook = new THREE.Vector3();

  // Pre-allocated input & physics event structs
  private readonly _input: PlayerInput = {
    forward: 0,
    right: 0,
    sprint: false,
    crouch: false,
    aiming: false,
    jumpHeld: false,
    jumpJustPressed: false,
  };

  private readonly _events: PhysicsStepEvents = {
    jumped: false,
    landed: false,
    landImpactSpeed: 0,
    footstep: false,
    surface: 'wood',
  };

  private readonly keysPressed = new Set<string>();
  private jumpQueued = false;
  private fireHeld = false;
  private aimHeld = false;
  private reloadQueued = false;
  private suppressAds = false;
  private eliminated = false;
  private enabled = false;
  private pointerLocked = false;
  private pointerLockGraceEvents = 0;
  private sensitivity = 1.0;

  // Smooth spring-damped camera recoil & victim damage flinch offsets
  private recoilPitchOffset = 0;
  private recoilYawOffset = 0;
  private flinchRollOffset = 0;
  private eliminatedDipY = 0;

  // Camera view mode & 3rd-person Customizer turntable state
  private cameraMode: CameraViewMode = 'pov';
  private focusPreset: CustomizerFocusPreset = 'full';
  private customizeTurnYaw = -0.34;
  private targetCustomizeTurnYaw = -0.34;
  private isDraggingCustomize = false;
  private customCameraInitialized = false;

  // Target yaw/pitch for silky-smooth frame-independent mouse smoothing
  private targetYaw = 0;
  private targetPitch = 0;

  // Fallback drag-look when Pointer Lock is blocked (e.g. sandboxed iframe / headless test)
  private isDraggingFallback = false;
  private lastDragX = 0;
  private lastDragY = 0;

  constructor(
    camera: THREE.PerspectiveCamera,
    domElement: HTMLElement,
    colliders: readonly AABB[],
    ramps: readonly RampVolume[],
    spawn: { x: number; y: number; z: number; yaw: number; pitch: number },
    audio: MovementAudio,
    callbacks: PlayerControllerCallbacks = {},
  ) {
    this.camera = camera;
    this.domElement = domElement;
    this.colliders = colliders;
    this.ramps = ramps;
    this.spawn = { ...spawn };
    this.audio = audio;
    this.callbacks = callbacks;

    this.state = createInitialPlayerState(
      spawn.x,
      spawn.y,
      spawn.z,
      spawn.yaw,
      spawn.pitch,
    );
    this.targetYaw = this.state.yaw;
    this.targetPitch = this.state.pitch;
    resetProceduralAnimState(this.animState, this.state.yaw, this.state.pitch);

    this.syncCameraTransform(true);
    this.bindEvents();
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.clearInputs();
    } else {
      this.audio.unlock();
    }
  }

  public isPointerLocked(): boolean {
    return this.pointerLocked;
  }

  public setSensitivity(multiplier: number): void {
    this.sensitivity = Math.min(2.5, Math.max(0.2, multiplier));
  }

  public getSensitivity(): number {
    return this.sensitivity;
  }

  public requestPointerLock(): void {
    this.audio.unlock();
    try {
      const req = this.domElement.requestPointerLock as (() => Promise<void> | void) | undefined;
      if (typeof req === 'function') {
        const res = req.call(this.domElement);
        if (res && typeof (res as Promise<void>).catch === 'function') {
          (res as Promise<void>).catch(() => {
            // Gracefully stay playable if browser denies pointer lock
          });
        }
      }
    } catch {
      // Ignore pointer lock rejection in restricted environments
    }
  }

  public exitPointerLock(): void {
    try {
      if (document.pointerLockElement && typeof document.exitPointerLock === 'function') {
        document.exitPointerLock();
      }
    } catch {
      // Ignore
    }
  }

  public resetToSpawn(): void {
    const fresh = createInitialPlayerState(
      this.spawn.x,
      this.spawn.y,
      this.spawn.z,
      this.spawn.yaw,
      this.spawn.pitch,
    );
    Object.assign(this.state, fresh);
    this.targetYaw = this.state.yaw;
    this.targetPitch = this.state.pitch;
    resetProceduralAnimState(this.animState, this.state.yaw, this.state.pitch);
    this.clearInputs();
    this.syncCameraTransform(true);
  }

  public setCameraMode(mode: CameraViewMode): void {
    if (this.cameraMode === mode) return;
    this.cameraMode = mode;
    this.clearInputs();

    if (mode === 'customize') {
      this.exitPointerLock();
      this.customCameraInitialized = false;
      this.setCustomizerFocusPreset(this.focusPreset);
      this.updateCustomizeCamera(0.016, true);
    } else {
      this.isDraggingCustomize = false;
      resetProceduralAnimState(this.animState, this.state.yaw, this.state.pitch);
      this.syncCameraTransform(true);
    }
  }

  public getCameraMode(): CameraViewMode {
    return this.cameraMode;
  }

  public setCustomizerFocusPreset(preset: CustomizerFocusPreset): void {
    this.focusPreset = preset;
    if (preset === 'back') {
      this.targetCustomizeTurnYaw = Math.PI - 0.28;
    } else if (preset === 'closeup') {
      this.targetCustomizeTurnYaw = -0.22;
    } else {
      this.targetCustomizeTurnYaw = -0.34;
    }
  }

  public getCustomizeTurnYaw(): number {
    return this.customizeTurnYaw;
  }

  public setAdsSuppressed(suppressed: boolean): void {
    this.suppressAds = suppressed;
  }

  public setEliminated(eliminated: boolean): void {
    if (this.eliminated === eliminated) return;
    this.eliminated = eliminated;
    if (eliminated) {
      this.clearInputs();
      this.flinchRollOffset = 0.24;
    } else {
      this.flinchRollOffset = 0;
      this.eliminatedDipY = 0;
    }
  }

  public isEliminated(): boolean {
    return this.eliminated;
  }

  public setSpawnPosition(x: number, y: number, z: number, yaw: number, pitch = -0.06): void {
    const fresh = createInitialPlayerState(x, y, z, yaw, pitch);
    Object.assign(this.state, fresh);
    this.targetYaw = this.state.yaw;
    this.targetPitch = this.state.pitch;
    this.eliminated = false;
    this.flinchRollOffset = 0;
    this.eliminatedDipY = 0;
    resetProceduralAnimState(this.animState, this.state.yaw, this.state.pitch);
    this.clearInputs();
    this.syncCameraTransform(true);
  }

  public applyDamageFlinch(intensity = 1): void {
    this.recoilPitchOffset = Math.min(0.11, this.recoilPitchOffset + 0.032 * intensity);
    this.flinchRollOffset = (Math.random() < 0.5 ? -1 : 1) * 0.045 * intensity;
  }

  public applyRecoilKick(pitchRad: number, yawRad: number): void {
    this.targetPitch = clampPitch(this.targetPitch + pitchRad * 0.42);
    this.targetYaw += yawRad * 0.35;
    this.recoilPitchOffset = Math.min(0.08, this.recoilPitchOffset + pitchRad * 0.65);
    this.recoilYawOffset = Math.max(-0.04, Math.min(0.04, this.recoilYawOffset + yawRad * 0.65));
  }

  public consumeWeaponInput(out: WeaponInput): void {
    const activePov = this.enabled && !this.eliminated && this.cameraMode === 'pov';
    out.fireHeld = activePov && this.fireHeld;
    out.aimHeld = activePov && this.aimHeld;
    out.reloadJustPressed = activePov && this.reloadQueued;
    this.reloadQueued = false;
  }

  public clearInputs(): void {
    this.keysPressed.clear();
    this.jumpQueued = false;
    this.fireHeld = false;
    this.aimHeld = false;
    this.reloadQueued = false;
    this.isDraggingFallback = false;
    this.isDraggingCustomize = false;
  }

  public update(rawDt: number): void {
    const dt = clampDelta(rawDt);
    if (dt <= 0) return;

    if (!this.enabled) return;

    // Third-Person Character Customizer camera mode (freezes player locomotion)
    if (this.cameraMode === 'customize') {
      this.customizeTurnYaw = damp(this.customizeTurnYaw, this.targetCustomizeTurnYaw, 10.0, dt);
      this.updateCustomizeCamera(dt, false);
      return;
    }

    if (this.eliminated) {
      this.recoilPitchOffset = damp(this.recoilPitchOffset, 0, 8.0, dt);
      this.recoilYawOffset = damp(this.recoilYawOffset, 0, 8.0, dt);
      this.flinchRollOffset = damp(this.flinchRollOffset, 0.28, 6.0, dt);
      this.eliminatedDipY = damp(this.eliminatedDipY, 0.85, 6.5, dt);
      this.syncCameraTransform(false);
      return;
    }
    this.eliminatedDipY = damp(this.eliminatedDipY, 0, 12.0, dt);
    this.flinchRollOffset = damp(this.flinchRollOffset, 0, 14.0, dt);

    // Optional keyboard look with Left/Right arrows if user prefers or isn't locked
    const keyTurnSpeed = 2.0 * this.sensitivity;
    if (this.keysPressed.has('ArrowLeft')) {
      this.targetYaw += keyTurnSpeed * dt;
    }
    if (this.keysPressed.has('ArrowRight')) {
      this.targetYaw -= keyTurnSpeed * dt;
    }

    // Ultra-responsive exponential look smoothing (eliminates raw mouse polling jitter)
    this.state.yaw = damp(this.state.yaw, this.targetYaw, 38.0, dt);
    this.state.pitch = clampPitch(damp(this.state.pitch, this.targetPitch, 38.0, dt));
    this.recoilPitchOffset = damp(this.recoilPitchOffset, 0, 14.0, dt);
    this.recoilYawOffset = damp(this.recoilYawOffset, 0, 14.0, dt);

    // Read continuous held inputs into pre-allocated struct
    const forward =
      (this.keysPressed.has('KeyW') || this.keysPressed.has('ArrowUp') ? 1 : 0) -
      (this.keysPressed.has('KeyS') || this.keysPressed.has('ArrowDown') ? 1 : 0);
    const right =
      (this.keysPressed.has('KeyD') ? 1 : 0) - (this.keysPressed.has('KeyA') ? 1 : 0);

    this._input.forward = forward;
    this._input.right = right;
    this._input.sprint =
      this.keysPressed.has('ShiftLeft') || this.keysPressed.has('ShiftRight');
    this._input.crouch =
      this.keysPressed.has('KeyC') ||
      this.keysPressed.has('ControlLeft') ||
      this.keysPressed.has('ControlRight');
    this._input.aiming = this.aimHeld && !this.suppressAds;
    this._input.jumpHeld = this.keysPressed.has('Space');
    this._input.jumpJustPressed = this.jumpQueued;
    this.jumpQueued = false;

    // Advance pure physics simulation (zero allocations)
    stepPlayerPhysics(
      this.state,
      this._input,
      dt,
      this.colliders,
      this.ramps,
      this._events,
    );

    // Advance velocity-coupled sine-wave procedural animation oscillators (arms & torso sway)
    stepProceduralAnimation(
      this.animState,
      this.state,
      dt,
      this._events.jumped,
      this._events.landed,
      this._events.landImpactSpeed,
    );

    // Trigger procedural movement audio cues
    if (this._events.jumped) {
      this.audio.playJump();
    } else if (this._events.landed) {
      this.audio.playLand(this._events.surface, this._events.landImpactSpeed);
    } else if (this._events.footstep) {
      this.audio.playFootstep(
        this._events.surface,
        this.state.isSprinting,
        this.state.isCrouching,
      );
    }

    this.syncCameraTransform(false);
  }

  /**
   * Computes a clean, obstacle-safe third-person camera framing the operative
   * slightly to the right of viewport center so the left-side CustomizeHUD never overlaps.
   */
  private updateCustomizeCamera(dt: number, snap: boolean): void {
    const sinYaw = Math.sin(this.state.yaw);
    const cosYaw = Math.cos(this.state.yaw);

    // Player forward direction (-sinYaw, 0, -cosYaw); camera sits in front looking back
    const fwdX = -sinYaw;
    const fwdZ = -cosYaw;
    // Camera-left vector in XZ so offsetting both pos and lookAt shifts operative to screen-right
    const camLeftX = cosYaw;
    const camLeftZ = -sinYaw;

    let dist = 2.52;
    let camYOffset = 1.18;
    let lookYOffset = 1.0;
    let screenOffset = 0.42;
    let targetFov = 50;

    if (this.focusPreset === 'closeup') {
      dist = 1.42;
      camYOffset = 1.58;
      lookYOffset = 1.5;
      screenOffset = 0.24;
      targetFov = 46;
    } else if (this.focusPreset === 'back') {
      dist = 2.42;
      camYOffset = 1.24;
      lookYOffset = 1.06;
      screenOffset = 0.4;
      targetFov = 50;
    }

    // Clamp camera distance if a wall/cover sits directly in front of the player
    let safeDist = dist;
    const probeY = this.state.y + camYOffset;
    for (let step = 0; step < 6; step++) {
      const testX = this.state.x + fwdX * safeDist + camLeftX * screenOffset;
      const testZ = this.state.z + fwdZ * safeDist + camLeftZ * screenOffset;
      let blocked = false;
      for (let i = 0; i < this.colliders.length; i++) {
        const b = this.colliders[i];
        if (
          testX >= b.minX - 0.25 &&
          testX <= b.maxX + 0.25 &&
          testZ >= b.minZ - 0.25 &&
          testZ <= b.maxZ + 0.25 &&
          probeY >= b.minY - 0.2 &&
          probeY <= b.maxY + 0.2
        ) {
          blocked = true;
          break;
        }
      }
      if (!blocked) break;
      safeDist = Math.max(0.95, safeDist - 0.3);
    }

    this._customDesiredPos.set(
      this.state.x + fwdX * safeDist + camLeftX * screenOffset,
      this.state.y + camYOffset,
      this.state.z + fwdZ * safeDist + camLeftZ * screenOffset,
    );
    this._customDesiredLook.set(
      this.state.x + camLeftX * screenOffset,
      this.state.y + lookYOffset,
      this.state.z + camLeftZ * screenOffset,
    );

    if (snap || !this.customCameraInitialized) {
      this._customPos.copy(this._customDesiredPos);
      this._customLook.copy(this._customDesiredLook);
      this.customCameraInitialized = true;
    } else {
      const alpha = 1 - Math.exp(-8.5 * dt);
      this._customPos.lerp(this._customDesiredPos, alpha);
      this._customLook.lerp(this._customDesiredLook, alpha);
    }

    this.camera.position.copy(this._customPos);
    this.camera.lookAt(this._customLook);

    const nextFov = snap ? targetFov : damp(this.camera.fov, targetFov, 8.5, dt);
    if (snap || Math.abs(this.camera.fov - nextFov) > 0.02) {
      this.camera.fov = nextFov;
      this.camera.updateProjectionMatrix();
    }
  }

  public syncCameraTransform(forceProjectionUpdate: boolean): void {
    // Apply yaw/pitch + smooth spring camera recoil kick + subtle torso micro-roll + damage flinch
    const effectivePitch = clampPitch(this.state.pitch + this.recoilPitchOffset);
    const effectiveYaw = this.state.yaw + this.recoilYawOffset;
    const rollScale = this.state.isAiming ? 0.05 : 0.18;
    this._euler.set(
      effectivePitch,
      effectiveYaw,
      this.animState.torsoRollZ * rollScale + this.flinchRollOffset,
      'YXZ',
    );
    this._quat.setFromEuler(this._euler);
    this.camera.quaternion.copy(this._quat);

    // Compute camera right vector in XZ plane for subtle horizontal head-bob sway
    this._rightVec.set(Math.cos(this.state.yaw), 0, -Math.sin(this.state.yaw));

    this._camPos.set(
      this.state.x + this._rightVec.x * this.state.bobOffsetX,
      this.state.y +
        this.state.eyeHeight +
        this.state.bobOffsetY -
        this.state.landingDip -
        this.eliminatedDipY,
      this.state.z + this._rightVec.z * this.state.bobOffsetX,
    );
    this.camera.position.copy(this._camPos);

    // Update FOV only when changed noticeably
    if (forceProjectionUpdate || Math.abs(this.camera.fov - this.state.fov) > 0.02) {
      this.camera.fov = this.state.fov;
      this.camera.updateProjectionMatrix();
    }

    // Keep _upVec referenced cleanly
    void this._upVec;
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (!this.enabled || this.cameraMode === 'customize') return;

    if (e.code === 'Space' && !e.repeat) {
      this.jumpQueued = true;
    }
    if (e.code === 'KeyR' && !e.repeat) {
      this.reloadQueued = true;
    }

    if (
      e.code === 'Space' ||
      e.code === 'ArrowUp' ||
      e.code === 'ArrowDown' ||
      e.code === 'ArrowLeft' ||
      e.code === 'ArrowRight'
    ) {
      e.preventDefault();
    }

    // Prevent browser Ctrl+W/C/S shortcuts when locked or moving
    if ((e.ctrlKey || e.metaKey) && (e.code === 'KeyW' || e.code === 'KeyS' || e.code === 'KeyD')) {
      e.preventDefault();
    }

    this.keysPressed.add(e.code);
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.keysPressed.delete(e.code);
  };

  private readonly onMouseMove = (e: MouseEvent): void => {
    if (!this.enabled) return;

    if (this.cameraMode === 'customize') {
      if (this.isDraggingCustomize) {
        const dx = e.clientX - this.lastDragX;
        this.lastDragX = e.clientX;
        this.lastDragY = e.clientY;
        this.targetCustomizeTurnYaw += dx * 0.011;
      }
      return;
    }

    const baseRadPerPx = 0.0021 * this.sensitivity;

    if (this.pointerLocked) {
      // Skip initial bogus Chromium movementX/Y jump events when pointer lock first engages
      if (this.pointerLockGraceEvents > 0) {
        this.pointerLockGraceEvents -= 1;
        return;
      }
      // Drop synthetic browser/OS cursor-recenter jump spikes (>250px in a single event)
      if (Math.abs(e.movementX) > 250 || Math.abs(e.movementY) > 250) {
        return;
      }
      const dx = Math.max(-120, Math.min(120, e.movementX));
      const dy = Math.max(-120, Math.min(120, e.movementY));
      this.targetYaw -= dx * baseRadPerPx;
      this.targetPitch = clampPitch(this.targetPitch - dy * baseRadPerPx);
    } else if (this.isDraggingFallback) {
      const dx = Math.max(-120, Math.min(120, e.clientX - this.lastDragX));
      const dy = Math.max(-120, Math.min(120, e.clientY - this.lastDragY));
      this.lastDragX = e.clientX;
      this.lastDragY = e.clientY;
      this.targetYaw -= dx * baseRadPerPx * 1.2;
      this.targetPitch = clampPitch(this.targetPitch - dy * baseRadPerPx * 1.2);
    }
  };

  private readonly onMouseDown = (e: MouseEvent): void => {
    if (!this.enabled) return;

    if (this.cameraMode === 'customize') {
      if (e.button === 0) {
        this.isDraggingCustomize = true;
        this.lastDragX = e.clientX;
        this.lastDragY = e.clientY;
      }
      return;
    }

    if (e.button === 0) {
      this.audio.unlock();
      this.fireHeld = true;
      if (!this.pointerLocked) {
        this.requestPointerLock();
        this.isDraggingFallback = true;
        this.lastDragX = e.clientX;
        this.lastDragY = e.clientY;
      }
    } else if (e.button === 2) {
      e.preventDefault();
      this.aimHeld = true;
    }
  };

  private readonly onMouseUp = (e: MouseEvent): void => {
    if (e.button === 0) {
      this.fireHeld = false;
      this.isDraggingFallback = false;
      this.isDraggingCustomize = false;
    } else if (e.button === 2) {
      this.aimHeld = false;
    }
  };

  private readonly onContextMenu = (e: MouseEvent): void => {
    if (this.enabled && this.cameraMode === 'pov') {
      e.preventDefault();
    }
  };

  private readonly onPointerLockChange = (): void => {
    const locked = document.pointerLockElement === this.domElement;
    const wasLocked = this.pointerLocked;
    this.pointerLocked = locked;
    if (locked && !wasLocked) {
      this.pointerLockGraceEvents = 3;
      this.isDraggingFallback = false;
    }
    this.callbacks.onPointerLockChange?.(locked);

    // Do not open the Pause overlay if we intentionally unlocked to enter Customize mode
    if (wasLocked && !locked && this.enabled && this.cameraMode === 'pov') {
      this.clearInputs();
      this.callbacks.onPauseRequested?.();
    }
  };

  private readonly onWindowBlur = (): void => {
    this.clearInputs();
  };

  private readonly onVisibilityChange = (): void => {
    if (document.hidden) {
      this.clearInputs();
    }
  };

  private bindEvents(): void {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('blur', this.onWindowBlur);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    this.domElement.addEventListener('mousedown', this.onMouseDown);
    this.domElement.addEventListener('contextmenu', this.onContextMenu);
  }

  public dispose(): void {
    this.exitPointerLock();
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('blur', this.onWindowBlur);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    this.domElement.removeEventListener('mousedown', this.onMouseDown);
    this.domElement.removeEventListener('contextmenu', this.onContextMenu);
    this.clearInputs();
  }
}

export { PHYSICS_CONFIG };
