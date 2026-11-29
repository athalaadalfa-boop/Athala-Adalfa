import { clampDelta } from './physics';

export interface AmbientSoundscapeState {
  elapsed: number;
  gustPhase: number;
  nextEchoTimer: number;
  lastEchoPan: number;
  windIntensity: number;
  echoCount: number;
}

export interface AmbientSoundscapeFrame {
  windIntensity: number; // Normalized [0..1] gust swell
  windOscFreqHz: number; // Low-frequency fundamental oscillator pitch (46..74 Hz)
  windFilterHz: number; // Low-pass / band-pass cutoff (90..340 Hz)
  windGain: number; // Subtle bed gain (0.014..0.044)
  triggerEcho: boolean; // True on frames when a distant metallic echo fires
  echoBaseFreqHz: number; // Fundamental metallic frequency (310..620 Hz)
  echoDetuneRatio: number; // Slight inharmonic shimmer multiplier
  echoPan: number; // Stereo placement (-0.75..+0.75)
  echoGain: number; // Subtle distant echo gain (0.012..0.024)
  echoDecaySec: number; // Metallic ring decay duration (1.1..2.1s)
  echoDelaySec: number; // Slapback courtyard reflection delay (0.28..0.44s)
}

export interface MetallicEchoPartial {
  freqHz: number;
  gainScale: number;
  decayScale: number;
}

export const AMBIENT_CONFIG = {
  WIND_BASE_FREQ_HZ: 48,
  WIND_FREQ_RANGE_HZ: 24,
  WIND_FILTER_MIN_HZ: 95,
  WIND_FILTER_MAX_HZ: 330,
  WIND_GAIN_MIN: 0.014,
  WIND_GAIN_MAX: 0.042,
  ECHO_MIN_INTERVAL_SEC: 5.5,
  ECHO_MAX_INTERVAL_SEC: 12.5,
  ECHO_FIRST_MIN_SEC: 2.4,
  ECHO_FIRST_MAX_SEC: 4.8,
} as const;

export function createAmbientSoundscapeState(
  rng: () => number = Math.random,
): AmbientSoundscapeState {
  const firstDelay =
    AMBIENT_CONFIG.ECHO_FIRST_MIN_SEC +
    rng() * (AMBIENT_CONFIG.ECHO_FIRST_MAX_SEC - AMBIENT_CONFIG.ECHO_FIRST_MIN_SEC);
  return {
    elapsed: 0,
    gustPhase: rng() * Math.PI * 2,
    nextEchoTimer: firstDelay,
    lastEchoPan: 0,
    windIntensity: 0.25,
    echoCount: 0,
  };
}

export function createAmbientSoundscapeFrame(): AmbientSoundscapeFrame {
  return {
    windIntensity: 0.25,
    windOscFreqHz: AMBIENT_CONFIG.WIND_BASE_FREQ_HZ,
    windFilterHz: AMBIENT_CONFIG.WIND_FILTER_MIN_HZ,
    windGain: AMBIENT_CONFIG.WIND_GAIN_MIN,
    triggerEcho: false,
    echoBaseFreqHz: 420,
    echoDetuneRatio: 1.0,
    echoPan: 0,
    echoGain: 0.016,
    echoDecaySec: 1.5,
    echoDelaySec: 0.34,
  };
}

/**
 * Pure zero-GC step advancing the global courtyard ambient soundscape:
 * - Multi-harmonic incommensurate sine waves produce organic low-frequency wind gusts
 * - Organic countdown scheduler fires distant metallic range echoes across stereo space
 */
export function stepAmbientSoundscape(
  state: AmbientSoundscapeState,
  rawDt: number,
  out: AmbientSoundscapeFrame,
  rng: () => number = Math.random,
): void {
  out.triggerEcho = false;

  const dt = clampDelta(rawDt);
  if (dt <= 0) return;

  state.elapsed += dt;
  state.gustPhase += dt;

  // Combine three incommensurate slow oscillators for non-repeating wind gusts
  const t = state.gustPhase;
  const waveA = 0.5 + 0.5 * Math.sin(t * 0.27);
  const waveB = 0.5 + 0.5 * Math.sin(t * 0.61 + 1.4);
  const waveC = 0.5 + 0.5 * Math.sin(t * 0.13 + 3.1);
  // Shaped swell so gusts rise gently above a quiet breeze floor
  const rawWind = waveA * 0.45 + waveB * 0.25 + waveC * 0.3;
  const wind = Math.max(0, Math.min(1, rawWind * rawWind * 1.15));

  state.windIntensity = wind;
  out.windIntensity = wind;
  out.windOscFreqHz =
    AMBIENT_CONFIG.WIND_BASE_FREQ_HZ + wind * AMBIENT_CONFIG.WIND_FREQ_RANGE_HZ;
  out.windFilterHz =
    AMBIENT_CONFIG.WIND_FILTER_MIN_HZ +
    wind * (AMBIENT_CONFIG.WIND_FILTER_MAX_HZ - AMBIENT_CONFIG.WIND_FILTER_MIN_HZ);
  out.windGain =
    AMBIENT_CONFIG.WIND_GAIN_MIN +
    wind * (AMBIENT_CONFIG.WIND_GAIN_MAX - AMBIENT_CONFIG.WIND_GAIN_MIN);

  // Distant metallic echo countdown
  state.nextEchoTimer -= dt;
  if (state.nextEchoTimer <= 0) {
    state.echoCount += 1;
    state.nextEchoTimer =
      AMBIENT_CONFIG.ECHO_MIN_INTERVAL_SEC +
      rng() * (AMBIENT_CONFIG.ECHO_MAX_INTERVAL_SEC - AMBIENT_CONFIG.ECHO_MIN_INTERVAL_SEC);

    // Pick a fresh stereo hemisphere opposite the previous distant echo for spatial breadth
    const side = state.lastEchoPan >= 0 ? -1 : 1;
    const pan = side * (0.28 + rng() * 0.46);
    state.lastEchoPan = pan;

    out.triggerEcho = true;
    out.echoBaseFreqHz = 310 + rng() * 290;
    out.echoDetuneRatio = 0.985 + rng() * 0.03;
    out.echoPan = pan;
    out.echoGain = 0.013 + rng() * 0.011;
    out.echoDecaySec = 1.15 + rng() * 0.9;
    out.echoDelaySec = 0.28 + rng() * 0.16;
  }
}

/**
 * Populates 3 pre-allocated inharmonic metallic plate partials (fundamental + plate overtones)
 * for procedural distant steel-target / courtyard metallic echoes without heap allocations.
 */
export function fillMetallicEchoPartials(
  baseFreqHz: number,
  detuneRatio: number,
  out: [MetallicEchoPartial, MetallicEchoPartial, MetallicEchoPartial],
): void {
  out[0].freqHz = baseFreqHz;
  out[0].gainScale = 1.0;
  out[0].decayScale = 1.0;

  out[1].freqHz = baseFreqHz * 1.618 * detuneRatio;
  out[1].gainScale = 0.56;
  out[1].decayScale = 0.72;

  out[2].freqHz = baseFreqHz * 2.473 / detuneRatio;
  out[2].gainScale = 0.28;
  out[2].decayScale = 0.48;
}

export const AMBIENT_VOLUME_PRESETS = [0, 0.35, 0.7, 1.0] as const;

export function clampAmbientVolume(volume: number): number {
  if (!Number.isFinite(volume)) return 0.7;
  return Math.max(0, Math.min(1, Math.round(volume * 100) / 100));
}

/**
 * Cycles through distinct environmental volume presets (Off -> 35% -> 70% -> 100% -> Off)
 * for quick one-click HUD toggling while supporting arbitrary fine slider values.
 */
export function cycleAmbientVolumePreset(currentVolume: number): number {
  const v = clampAmbientVolume(currentVolume);
  for (let i = 0; i < AMBIENT_VOLUME_PRESETS.length; i++) {
    if (AMBIENT_VOLUME_PRESETS[i] > v + 0.04) {
      return AMBIENT_VOLUME_PRESETS[i];
    }
  }
  return AMBIENT_VOLUME_PRESETS[0];
}

/**
 * Computes effective ambient master gain taking mute state, pause ducking, and user environmental volume into account.
 */
export function computeAmbientMasterGain(
  ambientVolume: number,
  muted: boolean,
  ducked: boolean,
): number {
  if (muted) return 0;
  const clamped = clampAmbientVolume(ambientVolume);
  if (clamped <= 0) return 0;
  return clamped * (ducked ? 0.35 : 1);
}

