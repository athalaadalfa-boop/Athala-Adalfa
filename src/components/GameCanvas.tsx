import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import * as THREE from 'three';
import { AMMO_STATION_RADIUS_SQ, type AmmoStationPromptState } from '../game/AmmoStation';
import { AudioEngine } from '../game/AudioEngine';
import {
  CameraViewMode,
  CharacterCustomization,
  CustomizerFocusPreset,
} from '../game/characterConfig';
import { CharacterRig } from '../game/Customizer';
import { InteractionSystem } from '../game/InteractionSystem';
import type { InteractableMeta } from '../game/interactionBus';
import {
  MULTIPLAYER_CONFIG,
  computeDirectionalDamageAngle,
  type HitZone,
  type KillFeedEntry,
  type RoomPlayerSnapshot,
  type RoomStateSnapshot,
} from '../game/multiplayerProtocol';
import { NetworkManager, type ConnectionStatus } from '../game/NetworkManager';
import { PlayerController } from '../game/PlayerController';
import { clampDelta } from '../game/physics';
import { RemotePlayerManager } from '../game/RemotePlayerManager';
import { buildShootingRangeScene } from '../game/SceneBuilder';
import {
  type HudRecoilFeedback,
  M4A1_CONFIG,
  WeaponM4A1,
  type WeaponInput,
} from '../game/WeaponM4A1';

export type GameState = 'title' | 'playing' | 'paused';
export type PlayerStance = 'standing' | 'sprinting' | 'crouching' | 'airborne';

export interface AmmoSnapshot {
  mag: number;
  reserve: number;
  isReloading: boolean;
}

export interface GameCanvasHandle {
  requestPointerLock: () => void;
  exitPointerLock: () => void;
  resetPlayer: () => void;
  unlockAudio: () => void;
  createRoom: (username: string) => void;
  joinRoom: (roomCode: string, username: string) => void;
  leaveRoom: () => void;
  togglePvp: () => void;
}

export interface GameCanvasProps {
  gameState: GameState;
  cameraMode: CameraViewMode;
  customization: CharacterCustomization;
  customizerPreset: CustomizerFocusPreset;
  sensitivity: number;
  ambientVolume: number;
  muted: boolean;
  onFpsChange: (fps: number) => void;
  onStanceChange: (stance: PlayerStance) => void;
  onPointerLockChange: (locked: boolean) => void;
  onPauseRequested: () => void;
  onCrosshairSpreadFrame: (
    spread: number,
    adsBlend: number,
    recoil: Readonly<HudRecoilFeedback>,
  ) => void;
  onReloadProgressFrame: (progress: number, isReloading: boolean) => void;
  onTargetHit: (variant?: 'default' | 'body' | 'head') => void;
  onDamageFeedback: (relativeAngleRad: number, isHeadshot?: boolean) => void;
  onPvpDisabledHint: () => void;
  onAmmoChange: (ammo: AmmoSnapshot) => void;
  onAmmoStationPromptChange: (state: AmmoStationPromptState) => void;
  onFocusedInteractableChange: (target: InteractableMeta | null) => void;
  onInteractionTriggered: (feedback: string) => void;
  onNetworkStatusChange: (status: ConnectionStatus, errorMsg?: string) => void;
  onRoomError: (code: string, message: string) => void;
  onRoomStateSync: (snapshot: {
    inRoom: boolean;
    roomCode: string | null;
    selfId: string | null;
    hostId: string | null;
    isHost: boolean;
    pvpEnabled: boolean;
    players: RoomPlayerSnapshot[];
    localHp: number;
    isEliminated: boolean;
    eliminatedBy: string | null;
  }) => void;
  onKillFeedEntry: (entry: KillFeedEntry) => void;
}

// Pre-allocated scratch vectors for the Title Screen live-world camera flyover & Ammo Station check (zero GC)
const _tourPos = new THREE.Vector3();
const _tourTarget = new THREE.Vector3();
const _playerCenter = new THREE.Vector3();
const _weaponInput: WeaponInput = {
  fireHeld: false,
  aimHeld: false,
  reloadJustPressed: false,
};

function detectSoftwareWebGL(): boolean {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

export const GameCanvas = forwardRef<GameCanvasHandle, GameCanvasProps>(function GameCanvas(
  {
    gameState,
    cameraMode,
    customization,
    customizerPreset,
    sensitivity,
    ambientVolume,
    muted,
    onFpsChange,
    onStanceChange,
    onPointerLockChange,
    onPauseRequested,
    onCrosshairSpreadFrame,
    onReloadProgressFrame,
    onTargetHit,
    onDamageFeedback,
    onPvpDisabledHint,
    onAmmoChange,
    onAmmoStationPromptChange,
    onFocusedInteractableChange,
    onInteractionTriggered,
    onNetworkStatusChange,
    onRoomError,
    onRoomStateSync,
    onKillFeedEntry,
  },
  ref,
) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<PlayerController | null>(null);
  const characterRigRef = useRef<CharacterRig | null>(null);
  const weaponRef = useRef<WeaponM4A1 | null>(null);
  const interactionRef = useRef<InteractionSystem | null>(null);
  const audioRef = useRef<AudioEngine | null>(null);
  const networkRef = useRef<NetworkManager | null>(null);
  const remotePlayersRef = useRef<RemotePlayerManager | null>(null);

  // Authoritative local room state cache inside GameCanvas ref (zero 60Hz React churn)
  const roomRosterRef = useRef<{
    inRoom: boolean;
    roomCode: string | null;
    selfId: string | null;
    hostId: string | null;
    pvpEnabled: boolean;
    players: RoomPlayerSnapshot[];
    localHp: number;
    isEliminated: boolean;
    eliminatedBy: string | null;
  }>({
    inRoom: false,
    roomCode: null,
    selfId: null,
    hostId: null,
    pvpEnabled: false,
    players: [],
    localHp: MULTIPLAYER_CONFIG.MAX_HP,
    isEliminated: false,
    eliminatedBy: null,
  });

  // Store reactive props & callbacks in refs so React updates NEVER re-initialize WebGL
  const gameStateRef = useRef<GameState>(gameState);
  const cameraModeRef = useRef<CameraViewMode>(cameraMode);
  const customizationRef = useRef<CharacterCustomization>(customization);
  const customizerPresetRef = useRef<CustomizerFocusPreset>(customizerPreset);
  const callbacksRef = useRef({
    onFpsChange,
    onStanceChange,
    onPointerLockChange,
    onPauseRequested,
    onCrosshairSpreadFrame,
    onReloadProgressFrame,
    onTargetHit,
    onDamageFeedback,
    onPvpDisabledHint,
    onAmmoChange,
    onAmmoStationPromptChange,
    onFocusedInteractableChange,
    onInteractionTriggered,
    onNetworkStatusChange,
    onRoomError,
    onRoomStateSync,
    onKillFeedEntry,
  });

  useEffect(() => {
    callbacksRef.current = {
      onFpsChange,
      onStanceChange,
      onPointerLockChange,
      onPauseRequested,
      onCrosshairSpreadFrame,
      onReloadProgressFrame,
      onTargetHit,
      onDamageFeedback,
      onPvpDisabledHint,
      onAmmoChange,
      onAmmoStationPromptChange,
      onFocusedInteractableChange,
      onInteractionTriggered,
      onNetworkStatusChange,
      onRoomError,
      onRoomStateSync,
      onKillFeedEntry,
    };
  });

  const emitRoomSync = () => {
    const r = roomRosterRef.current;
    if (mountRef.current) {
      mountRef.current.dataset.roomCode = r.roomCode ?? '';
      mountRef.current.dataset.pvpEnabled = r.pvpEnabled ? 'true' : 'false';
      mountRef.current.dataset.playerCount = String(r.players.length);
      mountRef.current.dataset.localHp = String(r.localHp);
      mountRef.current.dataset.eliminated = r.isEliminated ? 'true' : 'false';
    }
    callbacksRef.current.onRoomStateSync({
      inRoom: r.inRoom,
      roomCode: r.roomCode,
      selfId: r.selfId,
      hostId: r.hostId,
      isHost: r.selfId !== null && r.selfId === r.hostId,
      pvpEnabled: r.pvpEnabled,
      players: [...r.players],
      localHp: r.localHp,
      isEliminated: r.isEliminated,
      eliminatedBy: r.eliminatedBy,
    });
  };

  useEffect(() => {
    gameStateRef.current = gameState;
    const isPlaying = gameState === 'playing';
    controllerRef.current?.setEnabled(isPlaying);
    characterRigRef.current?.setVisible(
      gameState !== 'title' && !roomRosterRef.current.isEliminated,
    );
    audioRef.current?.setAmbientDucked(gameState === 'paused');
    if (isPlaying && cameraModeRef.current === 'pov') {
      controllerRef.current?.syncCameraTransform(true);
    }
    interactionRef.current?.setEnabled(isPlaying && cameraModeRef.current === 'pov');
  }, [gameState]);

  useEffect(() => {
    cameraModeRef.current = cameraMode;
    controllerRef.current?.setCameraMode(cameraMode);
    characterRigRef.current?.setCameraMode(cameraMode);
    interactionRef.current?.setEnabled(
      gameStateRef.current === 'playing' && cameraMode === 'pov',
    );
    if (mountRef.current) {
      mountRef.current.dataset.cameraMode = cameraMode;
    }
  }, [cameraMode]);

  useEffect(() => {
    customizationRef.current = customization;
    characterRigRef.current?.applyCustomization(customization);
    networkRef.current?.sendCustomizationUpdate(customization);
    if (roomRosterRef.current.inRoom && roomRosterRef.current.selfId) {
      const selfPlayer = roomRosterRef.current.players.find(
        (p) => p.id === roomRosterRef.current.selfId,
      );
      if (selfPlayer) {
        selfPlayer.customization = customization;
      }
    }
    if (mountRef.current) {
      mountRef.current.dataset.characterSummary = `${customization.skinTone}|${customization.faceArchetype}|${customization.hairStyle}|${customization.hairColor}|${customization.upperStyle}:${customization.upperColor}|${customization.lowerStyle}:${customization.lowerColor}|${customization.footwearStyle}|${customization.necklace}|${customization.bracelets}|${customization.rings}`;
    }
  }, [customization]);

  useEffect(() => {
    customizerPresetRef.current = customizerPreset;
    controllerRef.current?.setCustomizerFocusPreset(customizerPreset);
  }, [customizerPreset]);

  useEffect(() => {
    controllerRef.current?.setSensitivity(sensitivity);
  }, [sensitivity]);

  useEffect(() => {
    audioRef.current?.setMuted(muted);
    if (mountRef.current && audioRef.current) {
      mountRef.current.dataset.ambientAudio = audioRef.current.isAmbientRunning()
        ? 'active'
        : 'idle';
    }
  }, [muted]);

  useEffect(() => {
    audioRef.current?.setAmbientVolume(ambientVolume);
    if (mountRef.current) {
      mountRef.current.dataset.ambientVolume = ambientVolume.toFixed(2);
      if (audioRef.current) {
        mountRef.current.dataset.ambientAudio = audioRef.current.isAmbientRunning()
          ? 'active'
          : 'idle';
      }
    }
  }, [ambientVolume]);

  useImperativeHandle(ref, () => ({
    requestPointerLock: () => {
      controllerRef.current?.requestPointerLock();
    },
    exitPointerLock: () => {
      controllerRef.current?.exitPointerLock();
    },
    resetPlayer: () => {
      controllerRef.current?.resetToSpawn();
    },
    unlockAudio: () => {
      audioRef.current?.unlock();
    },
    createRoom: (username: string) => {
      const ctrl = controllerRef.current;
      networkRef.current?.createRoom(
        username,
        customizationRef.current,
        ctrl
          ? {
              x: ctrl.state.x,
              y: ctrl.state.y,
              z: ctrl.state.z,
              yaw: ctrl.state.yaw,
              pitch: ctrl.state.pitch,
              isCrouching: ctrl.state.isCrouching,
              isReloading: false,
            }
          : undefined,
      );
    },
    joinRoom: (roomCode: string, username: string) => {
      const ctrl = controllerRef.current;
      networkRef.current?.joinRoom(
        roomCode,
        username,
        customizationRef.current,
        ctrl
          ? {
              x: ctrl.state.x,
              y: ctrl.state.y,
              z: ctrl.state.z,
              yaw: ctrl.state.yaw,
              pitch: ctrl.state.pitch,
              isCrouching: ctrl.state.isCrouching,
              isReloading: false,
            }
          : undefined,
      );
    },
    leaveRoom: () => {
      networkRef.current?.leaveRoom();
      remotePlayersRef.current?.clearAll();
      roomRosterRef.current = {
        inRoom: false,
        roomCode: null,
        selfId: null,
        hostId: null,
        pvpEnabled: false,
        players: [],
        localHp: MULTIPLAYER_CONFIG.MAX_HP,
        isEliminated: false,
        eliminatedBy: null,
      };
      controllerRef.current?.setEliminated(false);
      characterRigRef.current?.setVisible(gameStateRef.current !== 'title');
      emitRoomSync();
    },
    togglePvp: () => {
      networkRef.current?.sendTogglePvp();
    },
  }));

  // Mount Three.js WebGLRenderer & Multiplayer Managers exactly once (completely decoupled from React state)
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const width = Math.max(1, container.clientWidth || window.innerWidth);
    const height = Math.max(1, container.clientHeight || window.innerHeight);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.setSize(width, height);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.setAttribute('data-testid', 'game-canvas');

    container.appendChild(renderer.domElement);

    // Tight 0.05m near plane so close-up POV sleeves, hands, and ADS red-dot optic never clip
    const camera = new THREE.PerspectiveCamera(72, width / height, 0.05, 320);

    const built = buildShootingRangeScene(renderer, isSoftwareGl);
    built.scene.add(camera);

    const maxAniso = isSoftwareGl ? 1 : Math.min(renderer.capabilities.getMaxAnisotropy(), 8);
    const characterRig = new CharacterRig(customizationRef.current, maxAniso);
    built.scene.add(characterRig.root);
    camera.add(characterRig.fpArmsRoot);

    // Procedural M4A1 Rifle attached seamlessly to BOTH First-Person POV and Third-Person Customize rigs
    const weapon = new WeaponM4A1(built.shootableTargets, built.bulletBlockers, isSoftwareGl);
    characterRig.attachWeapon(weapon.povRoot, weapon.tpRoot);
    weaponRef.current = weapon;

    characterRig.setCameraMode(cameraModeRef.current);
    characterRig.setVisible(gameStateRef.current !== 'title');
    characterRigRef.current = characterRig;

    // Remote Player Manager (3P avatars, zero-GC interpolation, 3D nametags & head/body hitboxes)
    const remotePlayerManager = new RemotePlayerManager(built.scene, maxAniso, isSoftwareGl);
    remotePlayersRef.current = remotePlayerManager;

    container.dataset.cameraMode = cameraModeRef.current;
    container.dataset.characterSummary = `${customizationRef.current.skinTone}|${customizationRef.current.faceArchetype}|${customizationRef.current.hairStyle}|${customizationRef.current.hairColor}|${customizationRef.current.upperStyle}:${customizationRef.current.upperColor}|${customizationRef.current.lowerStyle}:${customizationRef.current.lowerColor}|${customizationRef.current.footwearStyle}|${customizationRef.current.necklace}|${customizationRef.current.bracelets}|${customizationRef.current.rings}`;
    container.dataset.ammoMag = String(weapon.state.mag);
    container.dataset.ammoReserve = String(weapon.state.reserve);
    container.dataset.reloading = 'false';
    container.dataset.ads = '0.00';
    container.dataset.shotsFired = '0';
    container.dataset.targetsHit = '0';
    container.dataset.recoilIntensity = '0.00';
    container.dataset.ammoStationState = 'hidden';
    container.dataset.ambientAudio = 'idle';
    container.dataset.ambientWind = '0.25';
    container.dataset.ambientVolume = ambientVolume.toFixed(2);
    container.dataset.roomCode = '';
    container.dataset.pvpEnabled = 'false';
    container.dataset.playerCount = '0';
    container.dataset.localHp = '100';
    container.dataset.eliminated = 'false';

    const audio = new AudioEngine();
    audio.setMuted(muted);
    audio.setAmbientVolume(ambientVolume);
    audioRef.current = audio;

    const controller = new PlayerController(
      camera,
      renderer.domElement,
      built.colliders,
      built.ramps,
      built.spawnPoint,
      audio,
      {
        onPointerLockChange: (locked) => {
          container.dataset.pointerLocked = locked ? 'true' : 'false';
          callbacksRef.current.onPointerLockChange(locked);
        },
        onPauseRequested: () => {
          callbacksRef.current.onPauseRequested();
        },
      },
    );
    controller.setSensitivity(sensitivity);
    controller.setCameraMode(cameraModeRef.current);
    controller.setCustomizerFocusPreset(customizerPresetRef.current);
    controller.setEnabled(gameStateRef.current === 'playing');
    controllerRef.current = controller;

    // Decoupled WebSocket NetworkManager
    const networkManager = new NetworkManager({
      onStatusChange: (status, err) => {
        callbacksRef.current.onNetworkStatusChange(status, err);
      },
      onRoomError: (code, message) => {
        callbacksRef.current.onRoomError(code, message);
      },
      onRoomJoined: (room: RoomStateSnapshot) => {
        const selfRecord = room.players.find((p) => p.id === room.selfId);
        roomRosterRef.current = {
          inRoom: true,
          roomCode: room.roomCode,
          selfId: room.selfId,
          hostId: room.hostId,
          pvpEnabled: room.pvpEnabled,
          players: room.players,
          localHp: selfRecord ? selfRecord.hp : MULTIPLAYER_CONFIG.MAX_HP,
          isEliminated: selfRecord ? selfRecord.isEliminated : false,
          eliminatedBy: null,
        };
        if (selfRecord) {
          controller.setSpawnPosition(
            selfRecord.transform.x,
            selfRecord.transform.y,
            selfRecord.transform.z,
            selfRecord.transform.yaw,
            selfRecord.transform.pitch,
          );
        }
        remotePlayerManager.setPvpEnabled(room.pvpEnabled);
        remotePlayerManager.syncRoomPlayers(room.players, room.selfId);
        emitRoomSync();
      },
      onPlayerJoined: (player) => {
        const r = roomRosterRef.current;
        if (!r.inRoom) return;
        const idx = r.players.findIndex((p) => p.id === player.id);
        if (idx === -1) {
          r.players.push(player);
        } else {
          r.players[idx] = player;
        }
        if (player.id !== r.selfId) {
          remotePlayerManager.addOrUpdatePlayer(player);
        }
        emitRoomSync();
        callbacksRef.current.onInteractionTriggered(`${player.username} joined the range`);
      },
      onPlayerLeft: (playerId, newHostId) => {
        const r = roomRosterRef.current;
        if (!r.inRoom) return;
        const leaving = r.players.find((p) => p.id === playerId);
        r.players = r.players.filter((p) => p.id !== playerId);
        r.hostId = newHostId;
        remotePlayerManager.removePlayer(playerId);
        emitRoomSync();
        if (leaving) {
          callbacksRef.current.onInteractionTriggered(`${leaving.username} left the room`);
        }
      },
      onHostChanged: (newHostId) => {
        const r = roomRosterRef.current;
        if (!r.inRoom) return;
        r.hostId = newHostId;
        emitRoomSync();
      },
      onRemoteTransform: (playerId, transform) => {
        remotePlayerManager.updateRemoteTransform(playerId, transform);
      },
      onRemoteCustomization: (playerId, nextCustomization) => {
        const r = roomRosterRef.current;
        const p = r.players.find((item) => item.id === playerId);
        if (p) p.customization = nextCustomization;
        remotePlayerManager.updateRemoteCustomization(playerId, nextCustomization);
      },
      onPvpToggled: (pvpEnabled) => {
        const r = roomRosterRef.current;
        r.pvpEnabled = pvpEnabled;
        remotePlayerManager.setPvpEnabled(pvpEnabled);
        emitRoomSync();
        callbacksRef.current.onInteractionTriggered(
          pvpEnabled ? 'Host enabled PvP combat!' : 'Host disabled PvP (Safe Range)',
        );
      },
      onRemoteShoot: (playerId, origin) => {
        remotePlayerManager.triggerRemoteShoot(playerId);
        const dx = origin[0] - controller.state.x;
        const dy = origin[1] - (controller.state.y + 1.5);
        const dz = origin[2] - controller.state.z;
        const dist = Math.hypot(dx, dy, dz);
        const rightX = Math.cos(controller.state.yaw);
        const rightZ = -Math.sin(controller.state.yaw);
        const pan = dist > 0.2 ? ((dx * rightX + dz * rightZ) / dist) * 0.75 : 0;
        audio.playRemoteGunshot(dist, pan);
      },
      onDamageApplied: ({ targetId, shooterName, hitZone, hp, attackerPos }) => {
        const r = roomRosterRef.current;
        const p = r.players.find((item) => item.id === targetId);
        if (p) p.hp = hp;

        if (targetId === r.selfId) {
          r.localHp = hp;
          audio.playDamageTaken(hitZone === 'head');
          controller.applyDamageFlinch(hitZone === 'head' ? 1.35 : 0.85);
          const relAngle = computeDirectionalDamageAngle(
            controller.state.x,
            controller.state.z,
            controller.state.yaw,
            attackerPos[0],
            attackerPos[2],
          );
          callbacksRef.current.onDamageFeedback(relAngle, hitZone === 'head');
          emitRoomSync();
        } else {
          remotePlayerManager.updateRemoteHealth(targetId, hp, false);
          emitRoomSync();
        }
        void shooterName;
      },
      onPlayerEliminated: ({
        targetId,
        targetName,
        shooterId,
        shooterName,
        hitZone,
        attackerPos,
        shooterKills,
        targetDeaths,
      }) => {
        const r = roomRosterRef.current;
        const shooterRec = r.players.find((item) => item.id === shooterId);
        if (shooterRec) shooterRec.kills = shooterKills;
        const targetRec = r.players.find((item) => item.id === targetId);
        if (targetRec) {
          targetRec.hp = 0;
          targetRec.isEliminated = true;
          targetRec.deaths = targetDeaths;
        }

        callbacksRef.current.onKillFeedEntry({
          id: `${Date.now()}_${targetId}`,
          attackerId: shooterId,
          attackerName: shooterName,
          victimId: targetId,
          victimName: targetName,
          hitZone,
          timestamp: Date.now(),
        });

        if (targetId === r.selfId) {
          r.localHp = 0;
          r.isEliminated = true;
          r.eliminatedBy = shooterName;
          controller.setEliminated(true);
          characterRig.setVisible(false);
          audio.playDamageTaken(true);
          const relAngle = computeDirectionalDamageAngle(
            controller.state.x,
            controller.state.z,
            controller.state.yaw,
            attackerPos[0],
            attackerPos[2],
          );
          callbacksRef.current.onDamageFeedback(relAngle, true);
        } else {
          remotePlayerManager.updateRemoteHealth(targetId, 0, true);
        }
        emitRoomSync();
      },
      onPlayerRespawned: (playerId, hp, transform) => {
        const r = roomRosterRef.current;
        const p = r.players.find((item) => item.id === playerId);
        if (p) {
          p.hp = hp;
          p.isEliminated = false;
          p.transform = transform;
        }

        if (playerId === r.selfId) {
          r.localHp = hp;
          r.isEliminated = false;
          r.eliminatedBy = null;
          controller.setSpawnPosition(
            transform.x,
            transform.y,
            transform.z,
            transform.yaw,
            transform.pitch,
          );
          weapon.resetAmmo();
          callbacksRef.current.onAmmoChange({
            mag: weapon.state.mag,
            reserve: weapon.state.reserve,
            isReloading: false,
          });
          characterRig.setVisible(gameStateRef.current !== 'title');
          audio.playAmmoRefill();
        } else {
          remotePlayerManager.updateRemoteHealth(playerId, hp, false, transform);
        }
        emitRoomSync();
      },
    });
    networkRef.current = networkManager;

    // Decoupled raycasting interaction system (Range Bell + Target Reset Lever)
    const interactionSystem = new InteractionSystem(camera, built.interactables);
    interactionSystem.setEnabled(
      gameStateRef.current === 'playing' && cameraModeRef.current === 'pov',
    );
    interactionRef.current = interactionSystem;

    let currentAmmoStationPrompt: AmmoStationPromptState = 'hidden';

    // Capture-phase 'E' listener for Ammo Refill Station proximity (<= 2.5m)
    const onAmmoStationKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'KeyE' || e.repeat) return;
      if (gameStateRef.current !== 'playing' || cameraModeRef.current !== 'pov') return;
      if (roomRosterRef.current.isEliminated) return;
      if (currentAmmoStationPrompt === 'hidden') return;

      e.stopImmediatePropagation();
      e.preventDefault();

      if (weapon.refillReserve()) {
        audio.unlock();
        audio.playAmmoRefill();
        currentAmmoStationPrompt = 'full';
        container.dataset.ammoStationState = 'full';
        container.dataset.ammoReserve = String(weapon.state.reserve);
        callbacksRef.current.onAmmoStationPromptChange('full');
        callbacksRef.current.onAmmoChange({
          mag: weapon.state.mag,
          reserve: weapon.state.reserve,
          isReloading: weapon.state.isReloading,
        });
        callbacksRef.current.onInteractionTriggered('5.56 Reserve Refilled (90 / 90)');
      }
    };
    window.addEventListener('keydown', onAmmoStationKeyDown, true);

    const unsubFocus = interactionSystem.bus.on('focus-change', ({ current }) => {
      container.dataset.focusedInteractable = current ? current.id : '';
      callbacksRef.current.onFocusedInteractableChange(current);
    });

    const unsubInteract = interactionSystem.bus.on('interact', ({ target, feedbackText }) => {
      container.dataset.lastInteraction = target.id;
      audio.unlock();
      if (target.id === 'range-bell') {
        audio.playBellChime();
      } else if (target.id === 'target-reset-lever') {
        audio.playLeverClick();
      } else if (target.id === 'wind-vane') {
        audio.playVaneWhoosh();
      } else {
        audio.playLeverClick();
      }
      callbacksRef.current.onInteractionTriggered(feedbackText);
    });

    const handleResize = () => {
      if (!mountRef.current) return;
      const w = Math.max(1, mountRef.current.clientWidth || window.innerWidth);
      const h = Math.max(1, mountRef.current.clientHeight || window.innerHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };

    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);
    window.addEventListener('resize', handleResize);

    let frameId = 0;
    let disposed = false;
    let lastNow = performance.now();
    let elapsedTime = 0;

    let fpsFrameCount = 0;
    let fpsAccumMs = 0;
    let lastReportedFps = 60;
    let lastStance: PlayerStance = 'standing';
    let lastTelemetryTime = 0;
    let lastAmmoMag = weapon.state.mag;
    let lastAmmoReserve = weapon.state.reserve;
    let lastIsReloading = weapon.state.isReloading;

    const gl = renderer.getContext() as WebGL2RenderingContext;
    const afterDraw = (cb: () => void) => {
      if (typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) {
            if (sync) gl.deleteSync(sync);
            return;
          }
          const status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
          if (status === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      } else {
        frameId = window.setTimeout(cb, 80);
      }
    };

    const updateTitleCamera = (t: number) => {
      const angle = t * 0.14 + 0.42;
      _tourPos.set(
        Math.sin(angle) * 9.5,
        4.6 + Math.sin(t * 0.24) * 0.45,
        12.4 + Math.cos(angle) * 2.1,
      );
      _tourTarget.set(Math.sin(angle * 0.5) * 2.2 - 1.2, 2.0, -9.5);
      camera.position.copy(_tourPos);
      camera.lookAt(_tourTarget);
      if (Math.abs(camera.fov - 62) > 0.1) {
        camera.fov = 62;
        camera.updateProjectionMatrix();
      }
    };

    const resolveRemoteHitbox = (obj: THREE.Object3D) => remotePlayerManager.getHitboxMeta(obj);

    const tick = () => {
      if (disposed) return;

      const now = performance.now();
      const rawDtMs = now - lastNow;
      lastNow = now;
      const dt = clampDelta(rawDtMs / 1000);
      elapsedTime += dt;

      fpsFrameCount++;
      fpsAccumMs += rawDtMs;
      if (fpsAccumMs >= 250) {
        const fps = Math.max(1, Math.round((fpsFrameCount * 1000) / fpsAccumMs));
        fpsFrameCount = 0;
        fpsAccumMs = 0;
        if (fps !== lastReportedFps) {
          lastReportedFps = fps;
          callbacksRef.current.onFpsChange(fps);
        }
      }

      const mode = gameStateRef.current;
      audio.updateAmbient(dt);
      remotePlayerManager.update(dt, elapsedTime);

      if (mode === 'title') {
        built.updateAmbient(elapsedTime, dt);
        built.ammoStation.update(dt, elapsedTime, false, true);
        updateTitleCamera(elapsedTime);
      } else if (mode === 'playing') {
        built.updateAmbient(elapsedTime, dt);

        if (cameraModeRef.current === 'pov') {
          controller.setAdsSuppressed(weapon.state.isReloading);
          controller.update(dt);

          controller.consumeWeaponInput(_weaponInput);
          weapon.update(dt, camera, _weaponInput, audio, {
            onRecoilKick: (pitchRad, yawRad) => {
              controller.applyRecoilKick(pitchRad, yawRad);
            },
            onShotFired: () => {
              networkManager.sendShoot(
                controller.state.x,
                controller.state.y + controller.state.eyeHeight,
                controller.state.z,
                controller.state.yaw,
                controller.state.pitch,
              );
            },
            onTargetHit: () => {
              callbacksRef.current.onTargetHit('default');
            },
            remoteHitboxes: remotePlayerManager.getHitboxObjects(),
            resolveRemoteHitbox,
            pvpEnabled: roomRosterRef.current.pvpEnabled,
            onRemotePlayerHit: (meta, pvpOn) => {
              if (!pvpOn) {
                callbacksRef.current.onPvpDisabledHint();
                return;
              }
              const hitVariant: 'body' | 'head' = meta.hitbox === 'head' ? 'head' : 'body';
              callbacksRef.current.onTargetHit(hitVariant);
              networkManager.sendPlayerHit(meta.playerId, meta.hitbox as HitZone);
            },
          });

          // Throttled 20 Hz transform transmission to WebSocket server
          if (roomRosterRef.current.inRoom && !roomRosterRef.current.isEliminated) {
            networkManager.sendTransformThrottled(
              now,
              controller.state.x,
              controller.state.y,
              controller.state.z,
              controller.state.yaw,
              controller.state.pitch,
              controller.state.isCrouching,
              weapon.state.isReloading,
            );
          }

          // Zero-GC distanceToSquared check for Ammo Refill Station (<= 2.5m)
          _playerCenter.set(controller.state.x, controller.state.y + 0.85, controller.state.z);
          const distSq = _playerCenter.distanceToSquared(built.ammoStation.interactionCenter);
          const isNearStation = distSq <= AMMO_STATION_RADIUS_SQ;
          const reserveFull = weapon.state.reserve >= M4A1_CONFIG.MAX_RESERVE;
          built.ammoStation.update(dt, elapsedTime, isNearStation, reserveFull);

          const nextStationPrompt: AmmoStationPromptState = !isNearStation
            ? 'hidden'
            : reserveFull
              ? 'full'
              : 'refill';
          if (nextStationPrompt !== currentAmmoStationPrompt) {
            currentAmmoStationPrompt = nextStationPrompt;
            container.dataset.ammoStationState = nextStationPrompt;
            callbacksRef.current.onAmmoStationPromptChange(nextStationPrompt);
          }

          // Discrete ammo UI updates (only on actual mag/reserve/reload transitions)
          if (
            weapon.state.mag !== lastAmmoMag ||
            weapon.state.reserve !== lastAmmoReserve ||
            weapon.state.isReloading !== lastIsReloading
          ) {
            lastAmmoMag = weapon.state.mag;
            lastAmmoReserve = weapon.state.reserve;
            lastIsReloading = weapon.state.isReloading;
            callbacksRef.current.onAmmoChange({
              mag: lastAmmoMag,
              reserve: lastAmmoReserve,
              isReloading: lastIsReloading,
            });
          }

          interactionSystem.update();
          // Direct 60Hz imperative HUD updates (zero React re-renders!)
          callbacksRef.current.onCrosshairSpreadFrame(
            controller.state.crosshairSpread,
            weapon.state.adsBlend,
            weapon.visualState.hudRecoil,
          );
          callbacksRef.current.onReloadProgressFrame(
            weapon.visualState.reloadProgress,
            weapon.state.isReloading,
          );
        } else {
          controller.update(dt);
          built.ammoStation.update(
            dt,
            elapsedTime,
            false,
            weapon.state.reserve >= M4A1_CONFIG.MAX_RESERVE,
          );
          if (currentAmmoStationPrompt !== 'hidden') {
            currentAmmoStationPrompt = 'hidden';
            container.dataset.ammoStationState = 'hidden';
            callbacksRef.current.onAmmoStationPromptChange('hidden');
          }
        }

        characterRig.updateAnimation(
          dt,
          elapsedTime,
          controller.state,
          controller.getCustomizeTurnYaw(),
          controller.animState,
          weapon.visualState,
        );

        const nextStance: PlayerStance = !controller.state.isGrounded
          ? 'airborne'
          : controller.state.isCrouching
            ? 'crouching'
            : controller.state.isSprinting
              ? 'sprinting'
              : 'standing';
        if (nextStance !== lastStance) {
          lastStance = nextStance;
          callbacksRef.current.onStanceChange(nextStance);
        }

        // Throttled lightweight DOM dataset sync for automated verification
        if (now - lastTelemetryTime > 100) {
          lastTelemetryTime = now;
          container.dataset.playerX = controller.state.x.toFixed(2);
          container.dataset.playerY = controller.state.y.toFixed(2);
          container.dataset.playerZ = controller.state.z.toFixed(2);
          container.dataset.playerEye = controller.state.eyeHeight.toFixed(2);
          container.dataset.playerFov = controller.state.fov.toFixed(1);
          container.dataset.playerPitch = controller.state.pitch.toFixed(2);
          container.dataset.playerStance = nextStance;
          container.dataset.ammoMag = String(weapon.state.mag);
          container.dataset.ammoReserve = String(weapon.state.reserve);
          container.dataset.reloading = weapon.state.isReloading ? 'true' : 'false';
          container.dataset.ads = weapon.state.adsBlend.toFixed(2);
          container.dataset.shotsFired = String(weapon.state.shotsFired);
          container.dataset.targetsHit = String(weapon.state.targetsHit);
          container.dataset.recoilIntensity = weapon.visualState.hudRecoil.intensity.toFixed(2);
          container.dataset.ambientAudio = audio.isAmbientRunning() ? 'active' : 'idle';
          container.dataset.ambientWind = audio.getAmbientWindIntensity().toFixed(2);
          container.dataset.ambientVolume = audio.getAmbientVolume().toFixed(2);
          container.dataset.remotePlayers = String(remotePlayerManager.getRemotePlayerCount());
          container.dataset.animCadence = controller.animState.cadenceHz.toFixed(2);
          container.dataset.animTorsoRoll = controller.animState.torsoRollZ.toFixed(3);
          container.dataset.animArmSwing = controller.animState.leftArmSwingZ.toFixed(3);
        }
      }

      renderer.render(built.scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    if (gameStateRef.current === 'title') {
      updateTitleCamera(0);
    }
    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('keydown', onAmmoStationKeyDown, true);
      unsubFocus();
      unsubInteract();
      interactionSystem.dispose();
      interactionRef.current = null;
      networkManager.dispose();
      networkRef.current = null;
      remotePlayerManager.dispose();
      remotePlayersRef.current = null;
      controller.dispose();
      controllerRef.current = null;
      built.scene.remove(characterRig.root);
      camera.remove(characterRig.fpArmsRoot);
      built.scene.remove(camera);
      weapon.dispose();
      weaponRef.current = null;
      characterRig.dispose();
      characterRigRef.current = null;
      audio.dispose();
      audioRef.current = null;
      built.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
    };
    // Mount WebGL once; sensitivity/muted/gameState synchronize via refs and effects
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      ref={mountRef}
      data-testid="game-canvas-container"
      className="fixed inset-0 h-full w-full overflow-hidden bg-[#2b241d]"
    />
  );
});
