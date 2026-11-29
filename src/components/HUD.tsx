import { forwardRef, useImperativeHandle, useRef, useState } from 'react';
import type { AmmoStationPromptState } from '../game/AmmoStation';
import type { CameraViewMode } from '../game/characterConfig';
import type { InteractableMeta } from '../game/interactionBus';
import {
  MULTIPLAYER_CONFIG,
  type HitZone,
  type KillFeedEntry,
  type RoomPlayerSnapshot,
} from '../game/multiplayerProtocol';
import type { HudRecoilFeedback } from '../game/WeaponM4A1';
import type { AmmoSnapshot, GameState, PlayerStance } from './GameCanvas';

export interface HUDHandle {
  updateCrosshairSpread: (
    spread: number,
    adsBlend?: number,
    recoil?: Readonly<HudRecoilFeedback>,
  ) => void;
  updateReloadProgress: (progress: number, isReloading: boolean) => void;
  triggerHitmarker: (variant?: 'default' | 'body' | 'head') => void;
  triggerDamageFeedback: (relativeAngleRad: number, isHeadshot?: boolean) => void;
  triggerPvpDisabledHint: () => void;
}

export interface MultiplayerHudSnapshot {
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
  killFeed: KillFeedEntry[];
}

export interface HUDProps {
  gameState: GameState;
  cameraMode: CameraViewMode;
  fps: number;
  stance: PlayerStance;
  pointerLocked: boolean;
  sensitivity: number;
  ambientVolume: number;
  muted: boolean;
  ammo: AmmoSnapshot;
  ammoStationPrompt: AmmoStationPromptState;
  focusedInteractable: InteractableMeta | null;
  interactionFeedback: string | null;
  multiplayer: MultiplayerHudSnapshot;
  onStartOrResume: () => void;
  onOpenCustomizer: () => void;
  onToggleCameraMode: () => void;
  onPause: () => void;
  onResetPosition: () => void;
  onSensitivityChange: (value: number) => void;
  onAmbientVolumeChange: (value: number) => void;
  onCycleAmbientVolume: () => void;
  onToggleMute: () => void;
  onTogglePvp: () => void;
  onLeaveRoom: () => void;
}

const RELOAD_RING_RADIUS = 17;
const RELOAD_RING_CIRCUMFERENCE = 2 * Math.PI * RELOAD_RING_RADIUS;

export const HUD = forwardRef<HUDHandle, HUDProps>(function HUD(
  {
    gameState,
    cameraMode,
    fps,
    stance,
    pointerLocked,
    sensitivity,
    ambientVolume,
    muted,
    ammo,
    ammoStationPrompt,
    focusedInteractable,
    interactionFeedback,
    multiplayer,
    onStartOrResume,
    onOpenCustomizer,
    onToggleCameraMode,
    onPause,
    onResetPosition,
    onSensitivityChange,
    onAmbientVolumeChange,
    onCycleAmbientVolume,
    onToggleMute,
    onTogglePvp,
    onLeaveRoom,
  },
  ref,
) {
  const [copiedCode, setCopiedCode] = useState(false);

  const crosshairClusterRef = useRef<HTMLDivElement | null>(null);
  const topTickRef = useRef<HTMLDivElement | null>(null);
  const bottomTickRef = useRef<HTMLDivElement | null>(null);
  const leftTickRef = useRef<HTMLDivElement | null>(null);
  const rightTickRef = useRef<HTMLDivElement | null>(null);
  const dotRef = useRef<HTMLDivElement | null>(null);
  const recoilSwayWrapRef = useRef<HTMLDivElement | null>(null);
  const recoilArcLeftRef = useRef<SVGSVGElement | null>(null);
  const recoilArcRightRef = useRef<SVGSVGElement | null>(null);
  const ammoHudPanelRef = useRef<HTMLDivElement | null>(null);
  const bottomLeftClusterRef = useRef<HTMLDivElement | null>(null);
  const recoilBarFillRef = useRef<HTMLDivElement | null>(null);
  const recoilSwayPipRef = useRef<HTMLDivElement | null>(null);

  const hitmarkerRef = useRef<SVGSVGElement | null>(null);
  const hitmarkerInnerGroupRef = useRef<SVGGElement | null>(null);
  const hitmarkerTimerRef = useRef<number | null>(null);

  const pvpDisabledHintRef = useRef<HTMLDivElement | null>(null);
  const pvpDisabledTimerRef = useRef<number | null>(null);

  const damageVignetteRef = useRef<HTMLDivElement | null>(null);
  const damageDirArcRef = useRef<HTMLDivElement | null>(null);
  const damageFeedbackTimerRef = useRef<number | null>(null);

  const reloadRingWrapRef = useRef<SVGSVGElement | null>(null);
  const reloadRingArcRef = useRef<SVGCircleElement | null>(null);

  // Direct imperative DOM mutations keep 60fps crosshair, recoil screen-shake/sway, hitmarker, damage vignette & reload ring at zero React churn
  useImperativeHandle(ref, () => ({
    updateCrosshairSpread: (spread: number, adsBlend = 0, recoil) => {
      const clamped = spread < 0 ? 0 : spread > 1 ? 1 : spread;
      const recIntensity = recoil ? recoil.intensity : 0;
      const recShakeX = recoil ? recoil.shakeX : 0;
      const recShakeY = recoil ? recoil.shakeY : 0;
      const recBloomPx = recoil ? recoil.crosshairBloomPx : 0;
      const recRollDeg = recoil ? recoil.rollDeg : 0;

      const adsFade = Math.max(0, 1 - adsBlend * 1.35);
      const offsetPx = 6 + clamped * 11 + recBloomPx;
      const tickOpacity = String(
        Math.min(1, (0.36 + clamped * 0.58 + recIntensity * 0.45) * Math.max(adsFade, recIntensity * 0.55)),
      );

      // 1. Subtle screen-shake & recoil kick on crosshair reticle cluster
      if (crosshairClusterRef.current) {
        if (recIntensity > 0.005) {
          const cx = (recShakeX * 0.65).toFixed(2);
          const cy = (-recShakeY * 0.85).toFixed(2);
          const cRot = (recRollDeg * 0.75).toFixed(2);
          crosshairClusterRef.current.style.transform = `translate3d(${cx}px, ${cy}px, 0) rotate(${cRot}deg)`;
        } else {
          crosshairClusterRef.current.style.transform = 'translate3d(0px, 0px, 0) rotate(0deg)';
        }
      }

      if (topTickRef.current) {
        topTickRef.current.style.transform = `translate3d(-50%, ${(-offsetPx - 6).toFixed(2)}px, 0)`;
        topTickRef.current.style.opacity = tickOpacity;
      }
      if (bottomTickRef.current) {
        bottomTickRef.current.style.transform = `translate3d(-50%, ${offsetPx.toFixed(2)}px, 0)`;
        bottomTickRef.current.style.opacity = tickOpacity;
      }
      if (leftTickRef.current) {
        leftTickRef.current.style.transform = `translate3d(${(-offsetPx - 6).toFixed(2)}px, -50%, 0)`;
        leftTickRef.current.style.opacity = tickOpacity;
      }
      if (rightTickRef.current) {
        rightTickRef.current.style.transform = `translate3d(${offsetPx.toFixed(2)}px, -50%, 0)`;
        rightTickRef.current.style.opacity = tickOpacity;
      }
      if (dotRef.current) {
        const dotScale = 1 + clamped * 0.2 + recIntensity * 0.28;
        dotRef.current.style.transform = `translate3d(-50%, -50%, 0) scale(${dotScale.toFixed(3)})`;
        dotRef.current.style.opacity = String(Math.max(0.14, 1 - adsBlend * 0.86));
      }

      // 2. Visual Recoil Sway Indicator Brackets flanking crosshair
      const isRecoilActive = recIntensity > 0.02;
      if (recoilSwayWrapRef.current) {
        recoilSwayWrapRef.current.dataset.recoilActive = isRecoilActive ? 'true' : 'false';
        recoilSwayWrapRef.current.dataset.recoilIntensity = recIntensity.toFixed(2);
      }
      const bracketRadius = 15 + recIntensity * 14 + clamped * 4;
      const bracketOpacity = isRecoilActive
        ? Math.min(0.94, 0.16 + recIntensity * 0.88).toFixed(3)
        : '0';
      const bracketScaleY = (0.88 + recIntensity * 0.34).toFixed(3);
      if (recoilArcLeftRef.current) {
        recoilArcLeftRef.current.style.opacity = bracketOpacity;
        recoilArcLeftRef.current.style.transform = `translate3d(calc(-50% - ${bracketRadius.toFixed(1)}px), -50%, 0) scaleY(${bracketScaleY}) rotate(${(recRollDeg * 1.35).toFixed(2)}deg)`;
      }
      if (recoilArcRightRef.current) {
        recoilArcRightRef.current.style.opacity = bracketOpacity;
        recoilArcRightRef.current.style.transform = `translate3d(calc(-50% + ${bracketRadius.toFixed(1)}px), -50%, 0) scaleY(${bracketScaleY}) rotate(${(recRollDeg * 1.35).toFixed(2)}deg)`;
      }

      // 3. Subtle HUD Perimeter Screen-Shake & Live Recoil Impact/Sway Meter on Ammo Panel
      if (ammoHudPanelRef.current) {
        if (recIntensity > 0.005) {
          const ax = (recShakeX * 0.65).toFixed(2);
          const ay = (recShakeY * 0.92).toFixed(2);
          const aRot = (recRollDeg * 0.55).toFixed(2);
          ammoHudPanelRef.current.style.transform = `translate3d(${ax}px, ${ay}px, 0) rotate(${aRot}deg)`;
        } else {
          ammoHudPanelRef.current.style.transform = 'translate3d(0px, 0px, 0) rotate(0deg)';
        }
      }
      if (bottomLeftClusterRef.current) {
        if (recIntensity > 0.005) {
          const lx = (recShakeX * 0.4).toFixed(2);
          const ly = (recShakeY * 0.55).toFixed(2);
          bottomLeftClusterRef.current.style.transform = `translate3d(${lx}px, ${ly}px, 0)`;
        } else {
          bottomLeftClusterRef.current.style.transform = 'translate3d(0px, 0px, 0)';
        }
      }
      if (recoilBarFillRef.current) {
        const pct = Math.min(100, Math.round(recIntensity * 100));
        recoilBarFillRef.current.style.width = `${pct}%`;
        recoilBarFillRef.current.style.opacity = isRecoilActive ? '1' : '0.28';
        recoilBarFillRef.current.style.backgroundColor =
          recIntensity > 0.65 ? '#ef6351' : recIntensity > 0.25 ? '#f4b956' : '#d87c54';
      }
      if (recoilSwayPipRef.current) {
        const pipOffsetPx = Math.max(-22, Math.min(22, recShakeX * 3.6));
        recoilSwayPipRef.current.style.transform = `translate3d(calc(-50% + ${pipOffsetPx.toFixed(1)}px), -50%, 0) scaleY(${(1 + recIntensity * 0.55).toFixed(2)})`;
        recoilSwayPipRef.current.style.opacity = isRecoilActive ? '1' : '0.4';
      }
    },

    updateReloadProgress: (progress: number, isReloading: boolean) => {
      if (reloadRingWrapRef.current) {
        reloadRingWrapRef.current.style.opacity = isReloading ? '1' : '0';
      }
      if (reloadRingArcRef.current) {
        const clamped = progress < 0 ? 0 : progress > 1 ? 1 : progress;
        const offset = RELOAD_RING_CIRCUMFERENCE * (1 - clamped);
        reloadRingArcRef.current.style.strokeDashoffset = offset.toFixed(2);
      }
    },

    triggerHitmarker: (variant = 'default') => {
      if (!hitmarkerRef.current) return;
      // White hitmarker for body shots; crimson/amber for headshots; warm amber for range targets
      const strokeColor =
        variant === 'head'
          ? '#ef5241'
          : variant === 'body'
            ? '#fffdf8'
            : '#ff9d5c';
      if (hitmarkerInnerGroupRef.current) {
        hitmarkerInnerGroupRef.current.setAttribute('stroke', strokeColor);
      }
      hitmarkerRef.current.dataset.variant = variant;
      hitmarkerRef.current.style.opacity = '1';
      hitmarkerRef.current.style.transform =
        variant === 'head'
          ? 'translate3d(-50%, -50%, 0) scale(1.26)'
          : 'translate3d(-50%, -50%, 0) scale(1.12)';
      if (hitmarkerTimerRef.current !== null) {
        window.clearTimeout(hitmarkerTimerRef.current);
      }
      hitmarkerTimerRef.current = window.setTimeout(() => {
        if (hitmarkerRef.current) {
          hitmarkerRef.current.style.opacity = '0';
          hitmarkerRef.current.style.transform = 'translate3d(-50%, -50%, 0) scale(0.92)';
        }
        hitmarkerTimerRef.current = null;
      }, variant === 'head' ? 210 : 145);
    },

    triggerDamageFeedback: (relativeAngleRad: number, isHeadshot = false) => {
      if (damageVignetteRef.current) {
        damageVignetteRef.current.style.opacity = isHeadshot ? '0.88' : '0.62';
      }
      if (damageDirArcRef.current) {
        const deg = (relativeAngleRad * 180) / Math.PI;
        damageDirArcRef.current.style.opacity = '0.96';
        damageDirArcRef.current.style.transform = `translate3d(-50%, -50%, 0) rotate(${deg.toFixed(1)}deg)`;
      }
      if (damageFeedbackTimerRef.current !== null) {
        window.clearTimeout(damageFeedbackTimerRef.current);
      }
      damageFeedbackTimerRef.current = window.setTimeout(() => {
        if (damageVignetteRef.current) {
          damageVignetteRef.current.style.opacity = '0';
        }
        if (damageDirArcRef.current) {
          damageDirArcRef.current.style.opacity = '0';
        }
        damageFeedbackTimerRef.current = null;
      }, 480);
    },

    triggerPvpDisabledHint: () => {
      if (!pvpDisabledHintRef.current) return;
      pvpDisabledHintRef.current.style.opacity = '1';
      if (pvpDisabledTimerRef.current !== null) {
        window.clearTimeout(pvpDisabledTimerRef.current);
      }
      pvpDisabledTimerRef.current = window.setTimeout(() => {
        if (pvpDisabledHintRef.current) {
          pvpDisabledHintRef.current.style.opacity = '0';
        }
        pvpDisabledTimerRef.current = null;
      }, 950);
    },
  }));

  const handleCopyRoomCode = () => {
    if (!multiplayer.roomCode) return;
    try {
      navigator.clipboard?.writeText(multiplayer.roomCode);
    } catch {
      // Ignore clipboard permission restrictions
    }
    setCopiedCode(true);
    window.setTimeout(() => setCopiedCode(false), 1600);
  };

  const stanceLabel =
    stance === 'crouching'
      ? 'CROUCH'
      : stance === 'sprinting'
        ? 'SPRINT'
        : stance === 'airborne'
          ? 'AIR'
          : null;

  const magColorClass =
    ammo.mag === 0
      ? 'text-[#ef6351]'
      : ammo.mag <= 8
        ? 'text-[#f4b956]'
        : 'text-[#fbf5e8]';

  const hpPct = Math.max(
    0,
    Math.min(100, Math.round((multiplayer.localHp / MULTIPLAYER_CONFIG.MAX_HP) * 100)),
  );
  const hpColorClass =
    hpPct > 55 ? 'bg-[#88b378]' : hpPct > 25 ? 'bg-[#f4b956]' : 'bg-[#ef6351]';

  return (
    <div className="pointer-events-none fixed inset-0 z-10 select-none">
      {/* Victim Red Screen-Edge Damage Vignette */}
      <div
        ref={damageVignetteRef}
        data-testid="damage-vignette"
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 transition-opacity duration-200"
        style={{
          opacity: 0,
          background:
            'radial-gradient(circle at 50% 50%, rgba(239, 82, 65, 0) 48%, rgba(205, 42, 28, 0.56) 100%)',
        }}
      />

      {/* Top-Left: Lightweight FPS Counter */}
      <div
        aria-label="Frames per second"
        className="fixed top-4 left-4 flex items-baseline gap-2 border-l-[3px] border-[#d87c54] bg-[#2a211a]/82 px-3 py-1.5 shadow-[0_4px_14px_rgba(20,14,10,0.32)]"
      >
        <span className="font-mono-num text-[17px] font-semibold leading-none text-[#fbf5e8]">
          {fps > 0 ? fps : '--'}
        </span>
        <span className="font-mono-num text-[10px] font-medium tracking-[0.14em] text-[#d9c7ae]">
          FPS
        </span>
      </div>

      {/* Top-Center: Multiplayer Room Code Badge (Click to Copy), Player Count & PvP Status */}
      {gameState !== 'title' && multiplayer.inRoom && multiplayer.roomCode && (
        <div
          data-testid="room-status-pill"
          className="pointer-events-auto fixed top-4 left-1/2 flex -translate-x-1/2 items-center gap-3 border-b-2 border-[#d87c54] bg-[#2a211a]/88 px-3.5 py-1.5 shadow-[0_6px_20px_rgba(16,11,7,0.42)]"
        >
          <button
            type="button"
            tabIndex={-1}
            data-testid="copy-room-code-btn"
            onClick={(e) => {
              e.currentTarget.blur();
              handleCopyRoomCode();
            }}
            title="Click to copy Room Code"
            className="flex cursor-pointer items-center gap-1.5 text-left transition-colors hover:text-[#f2b591]"
          >
            <span className="font-mono-num text-[10px] tracking-[0.14em] text-[#bfa98e]">
              ROOM
            </span>
            <span
              data-testid="hud-room-code"
              className="font-mono-num text-[13.5px] font-bold tracking-[0.14em] text-[#fbf5e8]"
            >
              {copiedCode ? 'COPIED' : multiplayer.roomCode}
            </span>
          </button>

          <span className="h-3.5 w-[1px] bg-[#f5e7d0]/18" />

          <div
            data-testid="hud-player-count"
            className="font-mono-num flex items-center gap-1 text-[11.5px] font-semibold text-[#e7d8c1]"
          >
            <svg viewBox="0 0 20 20" className="h-3.5 w-3.5 text-[#d87c54]" fill="currentColor">
              <path d="M9 6a3 3 0 11-6 0 3 3 0 016 0zM17 6a3 3 0 11-6 0 3 3 0 016 0zM12.93 17c.046-.327.07-.66.07-1a6.97 6.97 0 00-1.5-4.33A5 5 0 0119 16v1h-6.07zM6 11a5 5 0 015 5v1H1v-1a5 5 0 015-5z" />
            </svg>
            <span>{multiplayer.players.length}</span>
          </div>

          <span className="h-3.5 w-[1px] bg-[#f5e7d0]/18" />

          {multiplayer.isHost ? (
            <button
              type="button"
              tabIndex={-1}
              data-testid="hud-pvp-badge"
              onClick={(e) => {
                e.currentTarget.blur();
                onTogglePvp();
              }}
              title="Host: Click to toggle PvP"
              className={`font-mono-num cursor-pointer px-2 py-0.5 text-[10.5px] font-bold tracking-[0.12em] transition-colors ${
                multiplayer.pvpEnabled
                  ? 'bg-[#c94234] text-[#fffaf2] hover:bg-[#dc5142]'
                  : 'bg-[#5c7858] text-[#f4f9f2] hover:bg-[#6c8b68]'
              }`}
            >
              {multiplayer.pvpEnabled ? 'PvP: ON' : 'PvP: OFF'}
            </button>
          ) : (
            <span
              data-testid="hud-pvp-badge"
              className={`font-mono-num px-2 py-0.5 text-[10.5px] font-bold tracking-[0.12em] ${
                multiplayer.pvpEnabled
                  ? 'bg-[#c94234] text-[#fffaf2]'
                  : 'bg-[#5c7858] text-[#f4f9f2]'
              }`}
            >
              {multiplayer.pvpEnabled ? 'PvP: ON' : 'PvP: OFF'}
            </span>
          )}
        </div>
      )}

      {/* Top-Right Utility Controls + Auto-Fading Kill Feed (Playing Only) */}
      {gameState === 'playing' && (
        <div className="fixed top-4 right-4 flex flex-col items-end gap-2.5">
          <div className="pointer-events-auto flex items-center gap-2">
            <button
              type="button"
              tabIndex={-1}
              data-testid="toggle-camera-btn"
              aria-label={cameraMode === 'pov' ? 'Open Character Customizer (T)' : 'Return to POV (T)'}
              title={cameraMode === 'pov' ? 'Customize Operative (T)' : 'Back to First-Person POV (T)'}
              onClick={(e) => {
                e.currentTarget.blur();
                onToggleCameraMode();
              }}
              className={`flex h-9 cursor-pointer items-center gap-2 border px-3 text-[12px] font-medium tracking-[0.03em] transition-colors ${
                cameraMode === 'customize'
                  ? 'border-[#d87c54] bg-[#d87c54] text-[#fffaf2] hover:bg-[#e38a62]'
                  : 'border-[#f5e7d0]/20 bg-[#2a211a]/82 text-[#fbf5e8] hover:border-[#d87c54] hover:text-[#f2b591]'
              }`}
            >
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="7" r="4" />
                <path d="M5.5 21a6.5 6.5 0 0 1 13 0" />
              </svg>
              <span>{cameraMode === 'pov' ? 'Customize' : 'Play POV'}</span>
              <kbd className="font-mono-num bg-[#1e1712]/45 px-1.5 py-0.5 text-[10px]">T</kbd>
            </button>

            <button
              type="button"
              tabIndex={-1}
              data-testid="toggle-ambient-btn"
              aria-label={`Environmental volume ${ambientVolume <= 0 ? 'Off' : `${Math.round(ambientVolume * 100)}%`} (V)`}
              title="Cycle Environmental Volume (V)"
              onClick={(e) => {
                e.currentTarget.blur();
                onCycleAmbientVolume();
              }}
              className={`flex h-9 cursor-pointer items-center gap-1.5 border px-2.5 text-[11.5px] font-medium tracking-[0.03em] transition-colors ${
                ambientVolume > 0 && !muted
                  ? 'border-[#f5e7d0]/20 bg-[#2a211a]/82 text-[#fbf5e8] hover:border-[#d87c54] hover:text-[#f2b591]'
                  : 'border-[#f5e7d0]/14 bg-[#2a211a]/65 text-[#b5a28c] hover:border-[#d87c54] hover:text-[#fbf5e8]'
              }`}
            >
              <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M9.59 4.59A2 2 0 1 1 11 8H2" />
                <path d="M12.59 19.41A2 2 0 1 0 14 16H2" />
                <path d="M17.73 7.73A2.5 2.5 0 1 1 19.5 12H2" />
              </svg>
              <span className="font-mono-num text-[11px]">
                {ambientVolume <= 0 ? 'OFF' : `${Math.round(ambientVolume * 100)}%`}
              </span>
            </button>

            <button
              type="button"
              tabIndex={-1}
              aria-label={muted ? 'Unmute audio' : 'Mute audio'}
              title="Toggle Audio (M)"
              onClick={(e) => {
                e.currentTarget.blur();
                onToggleMute();
              }}
              className="flex h-9 w-9 cursor-pointer items-center justify-center border border-[#f5e7d0]/20 bg-[#2a211a]/82 text-[#fbf5e8] transition-colors hover:border-[#d87c54] hover:text-[#f2b591]"
            >
              {muted ? (
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M11 5L6 9H2v6h4l5 4V5z" />
                  <line x1="23" y1="9" x2="17" y2="15" />
                  <line x1="17" y1="9" x2="23" y2="15" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M11 5L6 9H2v6h4l5 4V5z" />
                  <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                  <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                </svg>
              )}
            </button>

            <button
              type="button"
              tabIndex={-1}
              aria-label="Pause"
              title="Room & Pause Menu (Esc / Tab)"
              onClick={(e) => {
                e.currentTarget.blur();
                onPause();
              }}
              className="flex h-9 w-9 cursor-pointer items-center justify-center border border-[#f5e7d0]/20 bg-[#2a211a]/82 text-[#fbf5e8] transition-colors hover:border-[#d87c54] hover:text-[#f2b591]"
            >
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor">
                <rect x="6" y="5" width="4" height="14" rx="1" />
                <rect x="14" y="5" width="4" height="14" rx="1" />
              </svg>
            </button>
          </div>

          {/* Minimalist Top-Right Auto-Fading Kill Feed */}
          {multiplayer.killFeed.length > 0 && (
            <div
              data-testid="kill-feed"
              className="pointer-events-none flex flex-col items-end gap-1.5"
            >
              {multiplayer.killFeed.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center gap-2 border-r-[3px] border-[#ef6351] bg-[#2a211a]/90 px-3 py-1 text-[12px] shadow-[0_4px_12px_rgba(14,9,6,0.42)]"
                >
                  <span className="font-semibold text-[#ffd399]">{item.attackerName}</span>
                  <span className="font-mono-num text-[10.5px] tracking-[0.08em] text-[#cfc0aa]">
                    {item.hitZone === 'head' ? 'HEADSHOT' : 'eliminated'}
                  </span>
                  <span className="font-semibold text-[#fbf5e8]">{item.victimName}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Centered Minimalist Crosshair + Hitmarker + Directional Damage Arc + Reload Ring (Playing POV Only) */}
      {gameState === 'playing' && cameraMode === 'pov' && (
        <>
          <div
            ref={crosshairClusterRef}
            data-testid="crosshair"
            aria-hidden="true"
            className="pointer-events-none fixed top-1/2 left-1/2 h-0 w-0 will-change-transform"
          >
            {/* Central crisp dot */}
            <div
              ref={dotRef}
              className={`absolute top-0 left-0 h-[4px] w-[4px] rounded-full shadow-[0_0_0_1.5px_rgba(24,18,13,0.82)] transition-colors duration-150 ${
                focusedInteractable ? 'bg-[#ffd399] ring-2 ring-[#d87c54]/80' : 'bg-[#fffdf8]'
              }`}
              style={{ transform: 'translate3d(-50%, -50%, 0)' }}
            />

            {/* Dynamic expansion ticks */}
            <div
              ref={topTickRef}
              className="absolute top-0 left-0 h-[6px] w-[2px] bg-[#fffdf8] shadow-[0_0_0_1px_rgba(24,18,13,0.72)]"
              style={{ transform: 'translate3d(-50%, -12px, 0)', opacity: 0.36 }}
            />
            <div
              ref={bottomTickRef}
              className="absolute top-0 left-0 h-[6px] w-[2px] bg-[#fffdf8] shadow-[0_0_0_1px_rgba(24,18,13,0.72)]"
              style={{ transform: 'translate3d(-50%, 6px, 0)', opacity: 0.36 }}
            />
            <div
              ref={leftTickRef}
              className="absolute top-0 left-0 h-[2px] w-[6px] bg-[#fffdf8] shadow-[0_0_0_1px_rgba(24,18,13,0.72)]"
              style={{ transform: 'translate3d(-12px, -50%, 0)', opacity: 0.36 }}
            />
            <div
              ref={rightTickRef}
              className="absolute top-0 left-0 h-[2px] w-[6px] bg-[#fffdf8] shadow-[0_0_0_1px_rgba(24,18,13,0.72)]"
              style={{ transform: 'translate3d(6px, -50%, 0)', opacity: 0.36 }}
            />

            {/* Visual Recoil Sway Indicator Brackets flanking crosshair */}
            <div
              ref={recoilSwayWrapRef}
              data-testid="recoil-sway-indicator"
              data-recoil-active="false"
              data-recoil-intensity="0.00"
              className="absolute top-0 left-0 h-0 w-0"
            >
              <svg
                ref={recoilArcLeftRef}
                viewBox="0 0 14 34"
                className="absolute top-0 left-0 h-[32px] w-[13px] will-change-transform"
                style={{
                  opacity: 0,
                  transform: 'translate3d(calc(-50% - 15px), -50%, 0)',
                }}
              >
                <path
                  d="M 10 4 C 3 10, 3 24, 10 30"
                  fill="none"
                  stroke="#2a211a"
                  strokeWidth="3.6"
                  strokeLinecap="round"
                />
                <path
                  d="M 10 4 C 3 10, 3 24, 10 30"
                  fill="none"
                  stroke="#f4b956"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                />
              </svg>
              <svg
                ref={recoilArcRightRef}
                viewBox="0 0 14 34"
                className="absolute top-0 left-0 h-[32px] w-[13px] will-change-transform"
                style={{
                  opacity: 0,
                  transform: 'translate3d(calc(-50% + 15px), -50%, 0)',
                }}
              >
                <path
                  d="M 4 4 C 11 10, 11 24, 4 30"
                  fill="none"
                  stroke="#2a211a"
                  strokeWidth="3.6"
                  strokeLinecap="round"
                />
                <path
                  d="M 4 4 C 11 10, 11 24, 4 30"
                  fill="none"
                  stroke="#f4b956"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                />
              </svg>
            </div>

            {/* Directional Damage Indicator Arc pointing toward shooter */}
            <div
              ref={damageDirArcRef}
              data-testid="directional-damage-indicator"
              className="pointer-events-none absolute top-0 left-0 h-28 w-28 transition-opacity duration-150"
              style={{
                opacity: 0,
                transform: 'translate3d(-50%, -50%, 0) rotate(0deg)',
              }}
            >
              <svg viewBox="0 0 100 100" className="h-full w-full">
                <path
                  d="M 32 10 A 42 42 0 0 1 68 10"
                  fill="none"
                  stroke="#ef5241"
                  strokeWidth="5.5"
                  strokeLinecap="round"
                />
                <polygon points="50,2 44,12 56,12" fill="#ef5241" />
              </svg>
            </div>

            {/* Crisp diagonal X hitmarker (white for body, crimson for headshots, amber for range targets) */}
            <svg
              ref={hitmarkerRef}
              data-testid="hitmarker"
              data-variant="default"
              viewBox="0 0 36 36"
              className="absolute top-0 left-0 h-9 w-9 transition-opacity duration-100"
              style={{
                opacity: 0,
                transform: 'translate3d(-50%, -50%, 0) scale(0.92)',
              }}
            >
              <g stroke="#2a211a" strokeWidth="4.2" strokeLinecap="round">
                <line x1="7" y1="7" x2="13.5" y2="13.5" />
                <line x1="29" y1="7" x2="22.5" y2="13.5" />
                <line x1="7" y1="29" x2="13.5" y2="22.5" />
                <line x1="29" y1="29" x2="22.5" y2="22.5" />
              </g>
              <g ref={hitmarkerInnerGroupRef} stroke="#ff9d5c" strokeWidth="2.2" strokeLinecap="round">
                <line x1="7" y1="7" x2="13.5" y2="13.5" />
                <line x1="29" y1="7" x2="22.5" y2="13.5" />
                <line x1="7" y1="29" x2="13.5" y2="22.5" />
                <line x1="29" y1="29" x2="22.5" y2="22.5" />
              </g>
            </svg>

            {/* Subtle circular SVG reload progress indicator centered around crosshair */}
            <svg
              ref={reloadRingWrapRef}
              data-testid="reload-progress-ring"
              viewBox="0 0 44 44"
              className="absolute top-0 left-0 h-11 w-11 transition-opacity duration-100"
              style={{
                opacity: 0,
                transform: 'translate3d(-50%, -50%, 0) rotate(-90deg)',
              }}
            >
              <circle
                cx="22"
                cy="22"
                r={RELOAD_RING_RADIUS}
                fill="none"
                stroke="#2a211a"
                strokeOpacity="0.65"
                strokeWidth="3.5"
              />
              <circle
                ref={reloadRingArcRef}
                cx="22"
                cy="22"
                r={RELOAD_RING_RADIUS}
                fill="none"
                stroke="#f2b578"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeDasharray={RELOAD_RING_CIRCUMFERENCE}
                strokeDashoffset={RELOAD_RING_CIRCUMFERENCE}
              />
            </svg>

            {/* Subtle "PvP Disabled" hint near crosshair when shooting a player while PvP is OFF */}
            <div
              ref={pvpDisabledHintRef}
              data-testid="pvp-disabled-hint"
              className="font-mono-num pointer-events-none absolute top-7 left-1/2 -translate-x-1/2 whitespace-nowrap border border-[#8ea386]/50 bg-[#2a211a]/88 px-2.5 py-0.5 text-[10.5px] font-semibold tracking-[0.12em] text-[#c8d8be] transition-opacity duration-150"
              style={{ opacity: 0 }}
            >
              PvP Disabled
            </div>
          </div>

          {/* Eliminated / Respawn Countdown Banner */}
          {multiplayer.isEliminated && (
            <div
              role="status"
              aria-live="assertive"
              data-testid="eliminated-banner"
              className="pointer-events-none fixed top-1/3 left-1/2 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center border-t-[3px] border-[#ef6351] bg-[#2a211a]/94 px-6 py-3.5 shadow-[0_14px_40px_rgba(12,8,5,0.62)]"
            >
              <span className="font-mono-num text-[11px] font-bold tracking-[0.2em] text-[#ef6351]">
                ELIMINATED
              </span>
              <span className="mt-1 text-[15px] font-semibold text-[#fbf5e8]">
                {multiplayer.eliminatedBy
                  ? `Eliminated by ${multiplayer.eliminatedBy}`
                  : 'Downed on the range'}
              </span>
              <span className="font-mono-num mt-1 text-[11px] text-[#d9c7ae]">
                Respawning with full ammo in 3s...
              </span>
            </div>
          )}

          {/* World-matched [E] interaction prompt positioned cleanly beneath crosshair */}
          {focusedInteractable && ammoStationPrompt === 'hidden' && !multiplayer.isEliminated && (
            <div
              role="status"
              aria-live="polite"
              data-testid="interact-prompt"
              className="pointer-events-none fixed left-1/2 flex -translate-x-1/2 items-center gap-2.5 border-l-[3px] border-[#d87c54] bg-[#2a211a]/88 px-3.5 py-1.5 shadow-[0_8px_22px_rgba(16,11,7,0.42)]"
              style={{ top: 'calc(50% + 28px)' }}
            >
              <kbd className="font-mono-num inline-flex h-[22px] min-w-[22px] items-center justify-center bg-[#d87c54] px-1.5 text-[11px] font-bold text-[#fffaf2]">
                E
              </kbd>
              <span className="text-[13px] font-medium tracking-[0.02em] text-[#fbf5e8]">
                {focusedInteractable.actionVerb}{' '}
                <span className="text-[#f2c49b]">{focusedInteractable.label}</span>
              </span>
            </div>
          )}

          {/* Centered Lower-Screen Ammo Refill Station Prompt (within 2.5m) */}
          {ammoStationPrompt !== 'hidden' && !multiplayer.isEliminated && (
            <div
              role="status"
              aria-live="polite"
              data-testid="ammo-station-prompt"
              className={`pointer-events-none fixed bottom-20 left-1/2 flex -translate-x-1/2 items-center gap-2.5 border-l-[3px] bg-[#2a211a]/90 px-4 py-2 shadow-[0_8px_22px_rgba(16,11,7,0.44)] ${
                ammoStationPrompt === 'refill' ? 'border-[#d87c54]' : 'border-[#8ea386]'
              }`}
            >
              {ammoStationPrompt === 'refill' ? (
                <>
                  <kbd className="font-mono-num inline-flex h-[22px] min-w-[22px] items-center justify-center bg-[#d87c54] px-1.5 text-[11px] font-bold text-[#fffaf2]">
                    E
                  </kbd>
                  <span className="text-[13px] font-medium tracking-[0.03em] text-[#fbf5e8]">
                    Refill Ammo
                  </span>
                </>
              ) : (
                <span className="font-mono-num text-[12px] font-semibold tracking-[0.12em] text-[#c8d8be]">
                  AMMO FULL
                </span>
              )}
            </div>
          )}

          {/* Quiet interaction / resupply feedback whisper */}
          {interactionFeedback && (
            <div
              role="status"
              aria-live="polite"
              data-testid="interact-feedback"
              className="pointer-events-none fixed bottom-10 left-1/2 -translate-x-1/2 border border-[#d87c54]/55 bg-[#2a211a]/88 px-3.5 py-1 text-[12px] font-medium tracking-[0.04em] text-[#f7ebd6]"
            >
              {interactionFeedback}
            </div>
          )}
        </>
      )}

      {/* Bottom Perimeter: Health Bar & Stance (Bottom-Left) + Minimalist Ammo Counter & Recoil Sway Gauge (Bottom-Right) */}
      {gameState === 'playing' && cameraMode === 'pov' && (
        <div className="fixed right-5 bottom-4 left-5 flex items-end justify-between">
          <div
            ref={bottomLeftClusterRef}
            className="flex flex-col items-start gap-2 will-change-transform"
          >
            {stanceLabel && (
              <span
                data-testid="stance-indicator"
                className="font-mono-num inline-block border-l-2 border-[#d87c54] bg-[#2a211a]/78 px-2.5 py-1 text-[11px] font-semibold tracking-[0.16em] text-[#f5ead7]"
              >
                {stanceLabel}
              </span>
            )}

            {/* Bottom-Left Health Bar (100 HP) */}
            <div
              data-testid="health-hud"
              aria-label={`Health ${multiplayer.localHp} of ${MULTIPLAYER_CONFIG.MAX_HP} HP`}
              className="flex min-w-[164px] flex-col gap-1.5 border-l-[3px] border-[#d87c54] bg-[#2a211a]/86 px-3.5 py-2 shadow-[0_6px_18px_rgba(18,12,8,0.4)]"
            >
              <div className="flex items-baseline justify-between gap-3">
                <span className="font-mono-num text-[10px] font-semibold tracking-[0.16em] text-[#d9c7ae]">
                  OPERATIVE HP
                </span>
                <div className="flex items-baseline gap-1">
                  <span
                    data-testid="health-value"
                    className="font-mono-num text-[22px] font-bold leading-none text-[#fbf5e8]"
                  >
                    {multiplayer.localHp}
                  </span>
                  <span className="font-mono-num text-[11px] text-[#9b8a74]">
                    /{MULTIPLAYER_CONFIG.MAX_HP}
                  </span>
                </div>
              </div>
              <div className="h-[5px] w-full bg-[#18120e]/90">
                <div
                  data-testid="health-bar-fill"
                  className={`h-full transition-all duration-150 ${hpColorClass}`}
                  style={{ width: `${hpPct}%` }}
                />
              </div>
            </div>

            {!pointerLocked && (
              <span className="font-mono-num bg-[#2a211a]/72 px-2.5 py-1 text-[11px] tracking-[0.06em] text-[#e7d8c1]">
                LMB Fire · RMB Aim · R Reload · T Customize · Tab / Esc Room Menu
              </span>
            )}
          </div>

          {/* Minimalist World-Matched Bottom-Right M4A1 Ammo Readout + Recoil Sway Indicator */}
          <div
            ref={ammoHudPanelRef}
            data-testid="ammo-hud"
            aria-label={`Ammunition ${ammo.mag} of ${ammo.reserve} reserve`}
            className="flex min-w-[132px] flex-col items-end border-r-[3px] border-[#d87c54] bg-[#2a211a]/86 px-4 py-2 shadow-[0_6px_18px_rgba(18,12,8,0.4)] will-change-transform"
          >
            <span
              className={`font-mono-num text-[10px] font-semibold tracking-[0.18em] ${
                ammo.isReloading
                  ? 'text-[#f4b956]'
                  : ammo.mag === 0
                    ? 'text-[#ef6351]'
                    : 'text-[#d9c7ae]'
              }`}
            >
              {ammo.isReloading ? 'RELOADING' : 'M4A1 · 5.56'}
            </span>
            <div className="mt-0.5 flex items-baseline gap-1.5 leading-none">
              <span
                data-testid="ammo-mag"
                className={`font-mono-num text-[30px] font-bold tracking-tight ${magColorClass}`}
              >
                {ammo.mag}
              </span>
              <span className="font-mono-num text-[16px] text-[#9b8a74]">/</span>
              <span
                data-testid="ammo-reserve"
                className="font-mono-num text-[18px] font-semibold text-[#dfd0ba]"
              >
                {ammo.reserve}
              </span>
            </div>

            {/* Live Recoil Impact & Lateral Sway Meter */}
            <div
              data-testid="recoil-impact-meter"
              aria-hidden="true"
              className="mt-2 flex w-full flex-col gap-1 border-t border-[#f5e7d0]/12 pt-1.5"
            >
              <div className="flex items-center justify-between text-[8.5px] tracking-[0.16em] text-[#bfa98e]">
                <span className="font-mono-num">SWAY</span>
                <span className="font-mono-num">IMPULSE</span>
              </div>
              <div className="relative h-[4px] w-full overflow-visible bg-[#18120e]/85">
                <div
                  ref={recoilBarFillRef}
                  className="h-full bg-[#d87c54]"
                  style={{ width: '0%', opacity: 0.28 }}
                />
                <div className="absolute top-1/2 left-1/2 h-[6px] w-[1px] -translate-x-1/2 -translate-y-1/2 bg-[#f5ead7]/30" />
                <div
                  ref={recoilSwayPipRef}
                  className="absolute top-1/2 left-1/2 h-[8px] w-[2.5px] bg-[#ffd399] shadow-[0_0_4px_rgba(244,185,86,0.75)]"
                  style={{
                    opacity: 0.4,
                    transform: 'translate3d(-50%, -50%, 0)',
                  }}
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* PAUSE / ROOM MENU OVERLAY (Esc or Tab) */}
      {gameState === 'paused' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Range & Room Menu"
          className="pointer-events-auto fixed inset-0 flex items-center justify-center bg-[#1e1712]/62 p-5"
        >
          <div className="max-h-[90vh] w-full max-w-[460px] overflow-y-auto border-t-[3px] border-[#d87c54] bg-[#2a211a]/96 p-6 shadow-[0_24px_60px_rgba(12,8,5,0.58)]">
            <div className="flex items-baseline justify-between border-b border-[#f5e7d0]/14 pb-3">
              <h2 className="font-display text-[32px] leading-none text-[#fbf5e8]">
                {multiplayer.inRoom ? `Room ${multiplayer.roomCode}` : 'Range Paused'}
              </h2>
              <span className="font-mono-num text-[11px] tracking-[0.16em] text-[#c7b398]">
                {multiplayer.inRoom
                  ? `${multiplayer.players.length} CONNECTED`
                  : 'SOLO PRACTICE'}
              </span>
            </div>

            {/* Multiplayer Connected Players Roster & Host PvP Toggle */}
            {multiplayer.inRoom && (
              <div className="mt-4 border border-[#f5e7d0]/14 bg-[#201914] p-3.5">
                <div className="mb-2.5 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="font-mono-num text-[10.5px] font-semibold tracking-[0.14em] text-[#d9c7ae]">
                      ROOM COMBAT MODE
                    </span>
                    <span
                      className={`font-mono-num px-2 py-0.5 text-[10px] font-bold tracking-[0.12em] ${
                        multiplayer.pvpEnabled
                          ? 'bg-[#c94234] text-[#fffaf2]'
                          : 'bg-[#5c7858] text-[#f4f9f2]'
                      }`}
                    >
                      {multiplayer.pvpEnabled ? 'PvP: ON' : 'PvP: OFF'}
                    </span>
                  </div>

                  {multiplayer.isHost ? (
                    <button
                      type="button"
                      data-testid="menu-toggle-pvp-btn"
                      onClick={(e) => {
                        e.currentTarget.blur();
                        onTogglePvp();
                      }}
                      className="font-mono-num cursor-pointer border border-[#d87c54] bg-[#36281e] px-2.5 py-1 text-[11px] font-semibold text-[#fbf5e8] transition-colors hover:bg-[#d87c54] hover:text-[#fffaf2]"
                    >
                      Toggle PvP (P)
                    </button>
                  ) : (
                    <span className="font-mono-num text-[10.5px] text-[#9b8a74]">
                      Host Controlled
                    </span>
                  )}
                </div>

                {/* Connected Players List */}
                <div
                  data-testid="room-player-list"
                  className="flex max-h-[136px] flex-col gap-1.5 overflow-y-auto border-t border-[#f5e7d0]/10 pt-2"
                >
                  {multiplayer.players.map((p) => {
                    const isSelf = p.id === multiplayer.selfId;
                    const isRoomHost = p.id === multiplayer.hostId;
                    return (
                      <div
                        key={p.id}
                        className="flex items-center justify-between bg-[#2a211a]/75 px-2.5 py-1.5 text-[12px]"
                      >
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-[#fbf5e8]">
                            {p.username}
                            {isSelf ? ' (You)' : ''}
                          </span>
                          {isRoomHost && (
                            <span className="font-mono-num bg-[#d87c54]/25 px-1.5 py-0.5 text-[9.5px] font-bold tracking-[0.12em] text-[#f2b591]">
                              HOST
                            </span>
                          )}
                        </div>
                        <div className="font-mono-num flex items-center gap-3 text-[11px] text-[#cfc0aa]">
                          <span>{p.hp} HP</span>
                          <span>
                            {p.kills}K / {p.deaths}D
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-1.5 text-[12px]">
              <div className="flex items-center justify-between border-b border-[#f5e7d0]/8 pb-1">
                <span className="text-[#cfc0aa]">Move / Sprint</span>
                <kbd className="font-mono-num text-[11px] font-semibold text-[#fbf5e8]">WASD / Shift</kbd>
              </div>
              <div className="flex items-center justify-between border-b border-[#f5e7d0]/8 pb-1">
                <span className="text-[#cfc0aa]">Fire / Aim</span>
                <kbd className="font-mono-num text-[11px] font-semibold text-[#fbf5e8]">LMB / RMB</kbd>
              </div>
              <div className="flex items-center justify-between border-b border-[#f5e7d0]/8 pb-1">
                <span className="text-[#cfc0aa]">Reload / Refill</span>
                <kbd className="font-mono-num text-[11px] font-semibold text-[#fbf5e8]">R / E</kbd>
              </div>
              <div className="flex items-center justify-between border-b border-[#f5e7d0]/8 pb-1">
                <span className="text-[#cfc0aa]">Customize</span>
                <kbd className="font-mono-num text-[11px] font-semibold text-[#fbf5e8]">T</kbd>
              </div>
              <div className="flex items-center justify-between border-b border-[#f5e7d0]/8 pb-1">
                <span className="text-[#cfc0aa]">Host PvP Toggle</span>
                <kbd className="font-mono-num text-[11px] font-semibold text-[#fbf5e8]">P</kbd>
              </div>
              <div className="flex items-center justify-between border-b border-[#f5e7d0]/8 pb-1">
                <span className="text-[#cfc0aa]">Room Menu</span>
                <kbd className="font-mono-num text-[11px] font-semibold text-[#fbf5e8]">Esc / Tab</kbd>
              </div>
            </div>

            <div className="mt-4 flex flex-col gap-2.5 bg-[#201914] p-3.5">
              <div>
                <div className="mb-1 flex items-center justify-between text-[12px]">
                  <label
                    htmlFor="pause-sensitivity"
                    className="font-medium tracking-[0.03em] text-[#e7d8c1]"
                  >
                    Mouse Sensitivity
                  </label>
                  <span className="font-mono-num text-[12px] font-semibold text-[#f2b591]">
                    {sensitivity.toFixed(2)}x
                  </span>
                </div>
                <input
                  id="pause-sensitivity"
                  type="range"
                  min={0.2}
                  max={2.5}
                  step={0.05}
                  value={sensitivity}
                  onChange={(e) => onSensitivityChange(parseFloat(e.target.value))}
                  className="range-slider"
                />
              </div>

              <div className="border-t border-[#f5e7d0]/10 pt-2">
                <div className="mb-1 flex items-center justify-between text-[12px]">
                  <label
                    htmlFor="pause-ambient-volume"
                    className="font-medium tracking-[0.03em] text-[#e7d8c1]"
                  >
                    Environmental Volume
                  </label>
                  <button
                    type="button"
                    data-testid="pause-ambient-toggle"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onCycleAmbientVolume();
                    }}
                    className="font-mono-num cursor-pointer text-[12px] font-semibold text-[#f2b591] hover:text-[#fffaf2]"
                  >
                    {ambientVolume <= 0 ? 'OFF' : `${Math.round(ambientVolume * 100)}%`}
                  </button>
                </div>
                <input
                  id="pause-ambient-volume"
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={ambientVolume}
                  onChange={(e) => onAmbientVolumeChange(parseFloat(e.target.value))}
                  className="range-slider"
                />
              </div>
            </div>

            <div className="mt-4 flex flex-col gap-2">
              <button
                type="button"
                data-start="true"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onStartOrResume();
                }}
                className="w-full cursor-pointer bg-[#d87c54] px-5 py-2.5 text-[14px] font-semibold tracking-[0.04em] text-[#fffaf2] transition-colors hover:bg-[#e38a62] active:bg-[#c56c46]"
              >
                Resume Range
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onOpenCustomizer();
                  }}
                  className="cursor-pointer border border-[#f5e7d0]/20 bg-[#352a21] px-3 py-2 text-[12.5px] font-medium text-[#f5ead7] transition-colors hover:border-[#d87c54] hover:text-[#fffaf2]"
                >
                  Customize (T)
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onResetPosition();
                  }}
                  className="cursor-pointer border border-[#f5e7d0]/20 bg-[#352a21] px-3 py-2 text-[12.5px] font-medium text-[#f5ead7] transition-colors hover:border-[#d87c54] hover:text-[#fffaf2]"
                >
                  Return to Deck
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onToggleMute();
                  }}
                  className="cursor-pointer border border-[#f5e7d0]/20 bg-[#352a21] px-3 py-2 text-[12.5px] font-medium text-[#f5ead7] transition-colors hover:border-[#d87c54] hover:text-[#fffaf2]"
                >
                  {muted ? 'Audio: Muted' : 'Audio: On'}
                </button>
                <button
                  type="button"
                  data-testid="leave-room-btn"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onLeaveRoom();
                  }}
                  className="cursor-pointer border border-[#ef6351]/35 bg-[#36201c] px-3 py-2 text-[12.5px] font-medium text-[#f6c4bc] transition-colors hover:border-[#ef6351] hover:text-[#fffaf2]"
                >
                  {multiplayer.inRoom ? 'Leave Room' : 'Lobby Menu'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});
export type { HitZone };
