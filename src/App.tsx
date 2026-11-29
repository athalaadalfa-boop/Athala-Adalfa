/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { CustomizeHUD } from './components/CustomizeHUD';
import {
  AmmoSnapshot,
  GameCanvas,
  GameCanvasHandle,
  GameState,
  PlayerStance,
} from './components/GameCanvas';
import { HUD, HUDHandle, type MultiplayerHudSnapshot } from './components/HUD';
import { MultiplayerLobby } from './components/MultiplayerLobby';
import type { AmmoStationPromptState } from './game/AmmoStation';
import { clampAmbientVolume, cycleAmbientVolumePreset } from './game/ambientSoundscape';
import {
  CameraViewMode,
  CharacterCustomization,
  CustomizerFocusPreset,
  loadCustomization,
  saveCustomization,
} from './game/characterConfig';
import type { InteractableMeta } from './game/interactionBus';
import {
  MULTIPLAYER_CONFIG,
  sanitizeUsername,
  type KillFeedEntry,
  type RoomPlayerSnapshot,
} from './game/multiplayerProtocol';
import type { ConnectionStatus } from './game/NetworkManager';
import { M4A1_CONFIG } from './game/WeaponM4A1';
import {
  auth,
  loadCloudOperativeProfile,
  onAuthStateChanged,
  saveCloudOperativeProfile,
  signInWithGooglePopup,
  signOutFirebaseUser,
  type User,
} from './firebase';

const SENSITIVITY_STORAGE_KEY = 'sunlit_range_mouse_sensitivity';
const AMBIENT_VOLUME_STORAGE_KEY = 'sunlit_range_ambient_volume';
const USERNAME_STORAGE_KEY = 'sunlit_range_username';

function readInitialSensitivity(): number {
  try {
    const raw = window.localStorage.getItem(SENSITIVITY_STORAGE_KEY);
    if (!raw) return 1.0;
    const parsed = parseFloat(raw);
    if (Number.isFinite(parsed) && parsed >= 0.2 && parsed <= 2.5) {
      return parsed;
    }
  } catch {
    // Ignore storage access restrictions
  }
  return 1.0;
}

function readInitialAmbientVolume(): number {
  try {
    const raw = window.localStorage.getItem(AMBIENT_VOLUME_STORAGE_KEY);
    if (!raw) return 0.7;
    const parsed = parseFloat(raw);
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 1) {
      return clampAmbientVolume(parsed);
    }
  } catch {
    // Ignore storage access restrictions
  }
  return 0.7;
}

function readInitialUsername(): string {
  try {
    const raw = window.localStorage.getItem(USERNAME_STORAGE_KEY);
    if (raw) {
      const check = sanitizeUsername(raw);
      if (check.valid) return check.username;
    }
  } catch {
    // Ignore
  }
  return 'Operative';
}

function getInitialRouteFlags(): { autostart: boolean; customize: boolean } {
  try {
    const params = new URLSearchParams(window.location.search);
    const customize = params.get('customize') === '1';
    const autostart = params.get('autostart') === '1' || customize;
    return { autostart, customize };
  } catch {
    return { autostart: false, customize: false };
  }
}

export default function App() {
  const initialFlags = getInitialRouteFlags();
  const [gameState, setGameState] = useState<GameState>(() =>
    initialFlags.autostart ? 'playing' : 'title',
  );
  const [cameraMode, setCameraMode] = useState<CameraViewMode>(() =>
    initialFlags.customize ? 'customize' : 'pov',
  );
  const [customizerPreset, setCustomizerPreset] = useState<CustomizerFocusPreset>('full');
  const [customization, setCustomization] = useState<CharacterCustomization>(loadCustomization);
  const [fps, setFps] = useState<number>(60);
  const [stance, setStance] = useState<PlayerStance>('standing');
  const [pointerLocked, setPointerLocked] = useState<boolean>(false);
  const [sensitivity, setSensitivity] = useState<number>(readInitialSensitivity);
  const [ambientVolume, setAmbientVolume] = useState<number>(readInitialAmbientVolume);
  const [muted, setMuted] = useState<boolean>(false);
  const [focusedInteractable, setFocusedInteractable] = useState<InteractableMeta | null>(null);
  const [interactionFeedback, setInteractionFeedback] = useState<string | null>(null);
  const [ammo, setAmmo] = useState<AmmoSnapshot>({
    mag: M4A1_CONFIG.MAG_SIZE,
    reserve: M4A1_CONFIG.MAX_RESERVE,
    isReloading: false,
  });
  const [ammoStationPrompt, setAmmoStationPrompt] = useState<AmmoStationPromptState>('hidden');

  // Multiplayer UI state (event-driven only: room join/leave, HP hit, PvP toggle, kill feed)
  const [username, setUsername] = useState<string>(readInitialUsername);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [cloudSyncStatus, setCloudSyncStatus] = useState<'idle' | 'syncing' | 'synced' | 'error'>(
    'idle',
  );
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('disconnected');
  const [lobbyError, setLobbyError] = useState<string | null>(null);
  const [killFeed, setKillFeed] = useState<KillFeedEntry[]>([]);
  const [roomState, setRoomState] = useState<{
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
  }>({
    inRoom: false,
    roomCode: null,
    selfId: null,
    hostId: null,
    isHost: false,
    pvpEnabled: false,
    players: [],
    localHp: MULTIPLAYER_CONFIG.MAX_HP,
    isEliminated: false,
    eliminatedBy: null,
  });

  const canvasHandleRef = useRef<GameCanvasHandle | null>(null);
  const hudHandleRef = useRef<HUDHandle | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
      }
    };
  }, []);

  // Mirror state machine to document.body.dataset
  useEffect(() => {
    document.body.dataset.state = gameState;
    document.body.dataset.cameraMode = cameraMode;
  }, [gameState, cameraMode]);

  // Listen for Firebase Auth state and load/sync operative profile from Firestore
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (!user) {
        setCloudSyncStatus('idle');
        return;
      }
      setCloudSyncStatus('syncing');
      try {
        const cloudProfile = await loadCloudOperativeProfile(user.uid);
        if (cloudProfile) {
          setUsername(cloudProfile.callsign);
          setCustomization(cloudProfile.customization);
          saveCustomization(cloudProfile.customization);
          try {
            window.localStorage.setItem(USERNAME_STORAGE_KEY, cloudProfile.callsign);
          } catch {
            // Ignore
          }
        } else {
          await saveCloudOperativeProfile(user.uid, username, customization);
        }
        setCloudSyncStatus('synced');
      } catch {
        setCloudSyncStatus('error');
      }
    });
    return () => unsub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const saveUsername = (cleanName: string) => {
    setUsername(cleanName);
    try {
      window.localStorage.setItem(USERNAME_STORAGE_KEY, cleanName);
    } catch {
      // Ignore
    }
    if (auth.currentUser) {
      setCloudSyncStatus('syncing');
      void saveCloudOperativeProfile(auth.currentUser.uid, cleanName, customization)
        .then(() => setCloudSyncStatus('synced'))
        .catch(() => setCloudSyncStatus('error'));
    }
  };

  const handleSensitivityChange = useCallback((next: number) => {
    const clamped = Math.min(2.5, Math.max(0.2, Math.round(next * 20) / 20));
    setSensitivity(clamped);
    try {
      window.localStorage.setItem(SENSITIVITY_STORAGE_KEY, String(clamped));
    } catch {
      // Ignore storage failures
    }
  }, []);

  const handleAmbientVolumeChange = useCallback((next: number) => {
    const clamped = clampAmbientVolume(next);
    setAmbientVolume(clamped);
    try {
      window.localStorage.setItem(AMBIENT_VOLUME_STORAGE_KEY, String(clamped));
    } catch {
      // Ignore storage failures
    }
  }, []);

  const handleCycleAmbientVolume = useCallback(() => {
    setAmbientVolume((prev) => {
      const next = cycleAmbientVolumePreset(prev);
      try {
        window.localStorage.setItem(AMBIENT_VOLUME_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage failures
      }
      return next;
    });
  }, []);

  const handleCustomizationChange = useCallback(
    (next: CharacterCustomization) => {
      setCustomization(next);
      saveCustomization(next);
      if (auth.currentUser) {
        setCloudSyncStatus('syncing');
        void saveCloudOperativeProfile(auth.currentUser.uid, username, next)
          .then(() => setCloudSyncStatus('synced'))
          .catch(() => setCloudSyncStatus('error'));
      }
    },
    [username],
  );

  const handleGoogleSignIn = useCallback(async () => {
    setLobbyError(null);
    try {
      await signInWithGooglePopup();
    } catch (err) {
      setLobbyError(err instanceof Error ? err.message : 'Google Sign-In failed.');
    }
  }, []);

  const handleGoogleSignOut = useCallback(async () => {
    try {
      await signOutFirebaseUser();
    } catch {
      // Ignore
    }
  }, []);

  const handleStartOrResume = useCallback(() => {
    document.body.dataset.state = 'playing';
    document.body.dataset.cameraMode = 'pov';
    setCameraMode('pov');
    setGameState('playing');
    canvasHandleRef.current?.unlockAudio();
    canvasHandleRef.current?.requestPointerLock();
  }, []);

  const handleSoloPractice = useCallback(
    (chosenUsername: string) => {
      saveUsername(chosenUsername);
      setLobbyError(null);
      handleStartOrResume();
    },
    [handleStartOrResume],
  );

  const handleCreateRoom = useCallback((chosenUsername: string) => {
    saveUsername(chosenUsername);
    setLobbyError(null);
    canvasHandleRef.current?.unlockAudio();
    canvasHandleRef.current?.createRoom(chosenUsername);
  }, []);

  const handleJoinRoom = useCallback((roomCode: string, chosenUsername: string) => {
    saveUsername(chosenUsername);
    setLobbyError(null);
    canvasHandleRef.current?.unlockAudio();
    canvasHandleRef.current?.joinRoom(roomCode, chosenUsername);
  }, []);

  const handleLeaveRoom = useCallback(() => {
    canvasHandleRef.current?.exitPointerLock();
    canvasHandleRef.current?.leaveRoom();
    setKillFeed([]);
    setLobbyError(null);
    document.body.dataset.state = 'title';
    document.body.dataset.cameraMode = 'pov';
    setCameraMode('pov');
    setGameState('title');
  }, []);

  const handleTogglePvp = useCallback(() => {
    canvasHandleRef.current?.togglePvp();
  }, []);

  const handleOpenCustomizer = useCallback(() => {
    canvasHandleRef.current?.exitPointerLock();
    canvasHandleRef.current?.unlockAudio();
    setFocusedInteractable(null);
    document.body.dataset.state = 'playing';
    document.body.dataset.cameraMode = 'customize';
    setCameraMode('customize');
    setGameState('playing');
  }, []);

  const handleToggleCameraMode = useCallback(() => {
    setCameraMode((prev) => {
      const next: CameraViewMode = prev === 'pov' ? 'customize' : 'pov';
      document.body.dataset.cameraMode = next;
      if (next === 'customize') {
        canvasHandleRef.current?.exitPointerLock();
        setFocusedInteractable(null);
      } else {
        canvasHandleRef.current?.requestPointerLock();
      }
      return next;
    });
  }, []);

  const handlePause = useCallback(() => {
    canvasHandleRef.current?.exitPointerLock();
    document.body.dataset.state = 'paused';
    setGameState('paused');
  }, []);

  const handleResetPosition = useCallback(() => {
    canvasHandleRef.current?.resetPlayer();
    document.body.dataset.state = 'playing';
    document.body.dataset.cameraMode = 'pov';
    setCameraMode('pov');
    setGameState('playing');
    canvasHandleRef.current?.requestPointerLock();
  }, []);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => !prev);
  }, []);

  const handleCrosshairSpreadFrame = useCallback(
    (
      spread: number,
      adsBlend: number,
      recoil: Readonly<import('./game/WeaponM4A1').HudRecoilFeedback>,
    ) => {
      hudHandleRef.current?.updateCrosshairSpread(spread, adsBlend, recoil);
    },
    [],
  );

  const handleReloadProgressFrame = useCallback((progress: number, isReloading: boolean) => {
    hudHandleRef.current?.updateReloadProgress(progress, isReloading);
  }, []);

  const handleTargetHit = useCallback((variant: 'default' | 'body' | 'head' = 'default') => {
    hudHandleRef.current?.triggerHitmarker(variant);
  }, []);

  const handleDamageFeedback = useCallback((relativeAngleRad: number, isHeadshot = false) => {
    hudHandleRef.current?.triggerDamageFeedback(relativeAngleRad, isHeadshot);
  }, []);

  const handlePvpDisabledHint = useCallback(() => {
    hudHandleRef.current?.triggerPvpDisabledHint();
  }, []);

  const handlePauseRequested = useCallback(() => {
    setGameState((current) => (current === 'playing' ? 'paused' : current));
  }, []);

  const handleInteractionTriggered = useCallback((feedback: string) => {
    setInteractionFeedback(feedback);
    if (feedbackTimerRef.current !== null) {
      window.clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = window.setTimeout(() => {
      setInteractionFeedback(null);
      feedbackTimerRef.current = null;
    }, 2200);
  }, []);

  const handleNetworkStatusChange = useCallback((status: ConnectionStatus, errorMsg?: string) => {
    setConnectionStatus(status);
    if (status === 'error' && errorMsg) {
      setLobbyError(errorMsg);
    }
  }, []);

  const handleRoomError = useCallback((_code: string, message: string) => {
    setLobbyError(message);
  }, []);

  const handleRoomStateSync = useCallback(
    (snapshot: {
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
    }) => {
      setRoomState((prev) => {
        // When a player first enters an online room from the lobby, switch seamlessly into playing mode
        if (!prev.inRoom && snapshot.inRoom) {
          document.body.dataset.state = 'playing';
          document.body.dataset.cameraMode = 'pov';
          setCameraMode('pov');
          setGameState('playing');
          canvasHandleRef.current?.requestPointerLock();
        }
        return snapshot;
      });
    },
    [],
  );

  const handleKillFeedEntry = useCallback((entry: KillFeedEntry) => {
    setKillFeed((prev) => [entry, ...prev].slice(0, 4));
    window.setTimeout(() => {
      setKillFeed((prev) => prev.filter((item) => item.id !== entry.id));
    }, 4800);
  }, []);

  // Keyboard shortcuts for Customize Toggle (T), Room Menu (Esc / Tab), Host PvP Toggle (P), Mute (M), and Ambient Volume (V)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const activeTag = document.activeElement?.tagName;
      const isFormControl =
        activeTag === 'INPUT' || activeTag === 'SELECT' || activeTag === 'TEXTAREA';

      if (gameState === 'title') {
        if (isFormControl) return;
        if (e.code === 'KeyT' && !e.repeat) {
          e.preventDefault();
          handleOpenCustomizer();
        }
        return;
      }

      if (e.code === 'KeyT' && !e.repeat && !isFormControl) {
        e.preventDefault();
        if (gameState === 'paused') {
          handleOpenCustomizer();
        } else {
          handleToggleCameraMode();
        }
        return;
      }

      // Host PvP Toggle hotkey ('P') when unlocked or in Room/Pause menu
      if (e.code === 'KeyP' && !e.repeat && !isFormControl) {
        if (roomState.inRoom && roomState.isHost && (gameState === 'paused' || !pointerLocked)) {
          e.preventDefault();
          handleTogglePvp();
          return;
        }
        e.preventDefault();
        if (gameState === 'playing') {
          handlePause();
        } else if (gameState === 'paused') {
          handleStartOrResume();
        }
        return;
      }

      if ((e.code === 'Escape' || e.code === 'Tab') && !e.repeat && !isFormControl) {
        if (e.code === 'Tab') {
          e.preventDefault();
        }
        if (gameState === 'playing' && cameraMode === 'customize') {
          handleStartOrResume();
        } else if (gameState === 'playing') {
          handlePause();
        } else if (gameState === 'paused') {
          handleStartOrResume();
        }
        return;
      }

      if (e.code === 'KeyM' && !e.repeat && !isFormControl) {
        handleToggleMute();
      }

      if (e.code === 'KeyV' && !e.repeat && !isFormControl) {
        handleCycleAmbientVolume();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    gameState,
    cameraMode,
    pointerLocked,
    roomState.inRoom,
    roomState.isHost,
    handleOpenCustomizer,
    handlePause,
    handleStartOrResume,
    handleToggleCameraMode,
    handleToggleMute,
    handleCycleAmbientVolume,
    handleTogglePvp,
  ]);

  const multiplayerHud: MultiplayerHudSnapshot = {
    ...roomState,
    killFeed,
  };

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[#2b241d]">
      <GameCanvas
        ref={canvasHandleRef}
        gameState={gameState}
        cameraMode={cameraMode}
        customization={customization}
        customizerPreset={customizerPreset}
        sensitivity={sensitivity}
        ambientVolume={ambientVolume}
        muted={muted}
        onFpsChange={setFps}
        onStanceChange={setStance}
        onPointerLockChange={setPointerLocked}
        onPauseRequested={handlePauseRequested}
        onCrosshairSpreadFrame={handleCrosshairSpreadFrame}
        onReloadProgressFrame={handleReloadProgressFrame}
        onTargetHit={handleTargetHit}
        onDamageFeedback={handleDamageFeedback}
        onPvpDisabledHint={handlePvpDisabledHint}
        onAmmoChange={setAmmo}
        onAmmoStationPromptChange={setAmmoStationPrompt}
        onFocusedInteractableChange={setFocusedInteractable}
        onInteractionTriggered={handleInteractionTriggered}
        onNetworkStatusChange={handleNetworkStatusChange}
        onRoomError={handleRoomError}
        onRoomStateSync={handleRoomStateSync}
        onKillFeedEntry={handleKillFeedEntry}
      />
      {gameState === 'title' && (
        <MultiplayerLobby
          initialUsername={username}
          connectionStatus={connectionStatus}
          errorMessage={lobbyError}
          sensitivity={sensitivity}
          ambientVolume={ambientVolume}
          firebaseUserEmail={firebaseUser?.email ?? null}
          cloudSyncStatus={cloudSyncStatus}
          onGoogleSignIn={handleGoogleSignIn}
          onGoogleSignOut={handleGoogleSignOut}
          onCreateRoom={handleCreateRoom}
          onJoinRoom={handleJoinRoom}
          onSoloPractice={handleSoloPractice}
          onOpenCustomizer={handleOpenCustomizer}
          onSensitivityChange={handleSensitivityChange}
          onAmbientVolumeChange={handleAmbientVolumeChange}
          onCycleAmbientVolume={handleCycleAmbientVolume}
        />
      )}
      <HUD
        ref={hudHandleRef}
        gameState={gameState}
        cameraMode={cameraMode}
        fps={fps}
        stance={stance}
        pointerLocked={pointerLocked}
        sensitivity={sensitivity}
        ambientVolume={ambientVolume}
        muted={muted}
        ammo={ammo}
        ammoStationPrompt={ammoStationPrompt}
        focusedInteractable={focusedInteractable}
        interactionFeedback={interactionFeedback}
        multiplayer={multiplayerHud}
        onStartOrResume={handleStartOrResume}
        onOpenCustomizer={handleOpenCustomizer}
        onToggleCameraMode={handleToggleCameraMode}
        onPause={handlePause}
        onResetPosition={handleResetPosition}
        onSensitivityChange={handleSensitivityChange}
        onAmbientVolumeChange={handleAmbientVolumeChange}
        onCycleAmbientVolume={handleCycleAmbientVolume}
        onToggleMute={handleToggleMute}
        onTogglePvp={handleTogglePvp}
        onLeaveRoom={handleLeaveRoom}
      />
      {gameState === 'playing' && cameraMode === 'customize' && (
        <CustomizeHUD
          customization={customization}
          focusPreset={customizerPreset}
          onChange={handleCustomizationChange}
          onFocusPresetChange={setCustomizerPreset}
          onPlayPov={handleStartOrResume}
        />
      )}
    </main>
  );
}
