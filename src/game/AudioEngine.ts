import {
  clampAmbientVolume,
  computeAmbientMasterGain,
  createAmbientSoundscapeFrame,
  createAmbientSoundscapeState,
  fillMetallicEchoPartials,
  stepAmbientSoundscape,
  type AmbientSoundscapeFrame,
  type AmbientSoundscapeState,
  type MetallicEchoPartial,
} from './ambientSoundscape';
import type { SurfaceKind } from './physics';

interface AmbientGraphNodes {
  masterGain: GainNode;
  windSubOsc: OscillatorNode;
  windBodyOsc: OscillatorNode;
  windOscGain: GainNode;
  windOscFilter: BiquadFilterNode;
  windLfoOsc: OscillatorNode;
  windLfoFilterGain: GainNode;
  windNoiseSrc: AudioBufferSourceNode;
  windNoiseFilter: BiquadFilterNode;
  windNoiseGain: GainNode;
}

/**
 * 100% procedural Web Audio API sound synthesizer (zero external audio files).
 * Generates a global courtyard ambient soundscape (low-frequency oscillator wind gusts
 * and distant metallic echoes), subtle movement foley, courtyard interactions, M4A1 gunfire,
 * dry-fire click, staged reload foley, metallic target pings, and ammo resupply cues.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private burstNoiseBuffer: AudioBuffer | null = null;
  private windNoiseBuffer: AudioBuffer | null = null;
  private ambientNodes: AmbientGraphNodes | null = null;
  private readonly ambientState: AmbientSoundscapeState = createAmbientSoundscapeState();
  private readonly ambientFrame: AmbientSoundscapeFrame = createAmbientSoundscapeFrame();
  private readonly echoPartials: [MetallicEchoPartial, MetallicEchoPartial, MetallicEchoPartial] = [
    { freqHz: 0, gainScale: 0, decayScale: 0 },
    { freqHz: 0, gainScale: 0, decayScale: 0 },
    { freqHz: 0, gainScale: 0, decayScale: 0 },
  ];
  private ambientDucked = false;
  private ambientVolume = 0.7;
  private muted = false;

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.syncAmbientMasterGain();
    if (!muted && this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setAmbientVolume(volume: number): void {
    this.ambientVolume = clampAmbientVolume(volume);
    this.syncAmbientMasterGain();
  }

  public getAmbientVolume(): number {
    return this.ambientVolume;
  }

  public setAmbientDucked(ducked: boolean): void {
    if (this.ambientDucked === ducked) return;
    this.ambientDucked = ducked;
    this.syncAmbientMasterGain();
  }

  public isAmbientRunning(): boolean {
    return (
      !this.muted &&
      this.ambientVolume > 0 &&
      this.ctx !== null &&
      this.ctx.state === 'running' &&
      this.ambientNodes !== null
    );
  }

  public getAmbientWindIntensity(): number {
    return this.ambientState.windIntensity;
  }

  public unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      try {
        this.ctx = new AudioCtx();
        this.noiseBuffer = this.createDecayingNoiseBuffer(this.ctx, 0.18, 0.35);
        this.burstNoiseBuffer = this.createFullNoiseBuffer(this.ctx, 0.28);
        this.windNoiseBuffer = this.createWarmWindBuffer(this.ctx, 3.2);
        this.initAmbientGraph(this.ctx);
      } catch {
        this.ctx = null;
      }
    }
    if (this.ctx && this.ctx.state === 'suspended' && !this.muted) {
      this.ctx.resume().catch(() => {});
    }
    this.syncAmbientMasterGain();
  }

  private createDecayingNoiseBuffer(
    ctx: AudioContext,
    durationSec: number,
    decayRatio: number,
  ): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (length * decayRatio));
    }
    return buffer;
  }

  private createFullNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  /**
   * Pre-computes a seamless brownian/pink-weighted looping noise buffer so wind gusts
   * carry warm low-frequency air motion without harsh high-frequency hiss.
   */
  private createWarmWindBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.035 * white) / 1.035;
      // Seamless fade at loop boundaries so looping produces zero clicks
      const fadeSamples = Math.min(2048, Math.floor(length * 0.08));
      let env = 1;
      if (i < fadeSamples) env = i / fadeSamples;
      else if (i > length - fadeSamples) env = (length - i) / fadeSamples;
      data[i] = last * 3.2 * env;
    }
    return buffer;
  }

  // ===========================================================================
  // GLOBAL COURTYARD AMBIENT SOUNDSCAPE (LOW-FREQ WIND GUSTS & METALLIC ECHOES)
  // ===========================================================================

  private initAmbientGraph(ctx: AudioContext): void {
    if (this.ambientNodes || !this.windNoiseBuffer) return;
    const now = ctx.currentTime;

    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(
      computeAmbientMasterGain(this.ambientVolume, this.muted, this.ambientDucked),
      now,
    );
    masterGain.connect(ctx.destination);

    // 1. Procedural low-frequency wind oscillators (sub-harmonic sine + warm fifth triangle)
    const windSubOsc = ctx.createOscillator();
    windSubOsc.type = 'sine';
    windSubOsc.frequency.setValueAtTime(52, now);

    const windBodyOsc = ctx.createOscillator();
    windBodyOsc.type = 'triangle';
    windBodyOsc.frequency.setValueAtTime(78, now);

    const windOscFilter = ctx.createBiquadFilter();
    windOscFilter.type = 'lowpass';
    windOscFilter.frequency.setValueAtTime(140, now);
    windOscFilter.Q.setValueAtTime(2.6, now);

    const windOscGain = ctx.createGain();
    windOscGain.gain.setValueAtTime(0.018, now);

    // Slow procedural LFO oscillator breathing organically across filter cutoff
    const windLfoOsc = ctx.createOscillator();
    windLfoOsc.type = 'sine';
    windLfoOsc.frequency.setValueAtTime(0.14, now);
    const windLfoFilterGain = ctx.createGain();
    windLfoFilterGain.gain.setValueAtTime(28, now);
    windLfoOsc.connect(windLfoFilterGain);
    windLfoFilterGain.connect(windOscFilter.frequency);

    windSubOsc.connect(windOscFilter);
    windBodyOsc.connect(windOscFilter);
    windOscFilter.connect(windOscGain);
    windOscGain.connect(masterGain);

    // 2. Soft low-frequency filtered breeze bed coupled to gust swell
    const windNoiseSrc = ctx.createBufferSource();
    windNoiseSrc.buffer = this.windNoiseBuffer;
    windNoiseSrc.loop = true;

    const windNoiseFilter = ctx.createBiquadFilter();
    windNoiseFilter.type = 'bandpass';
    windNoiseFilter.frequency.setValueAtTime(175, now);
    windNoiseFilter.Q.setValueAtTime(1.35, now);
    windLfoFilterGain.connect(windNoiseFilter.frequency);

    const windNoiseGain = ctx.createGain();
    windNoiseGain.gain.setValueAtTime(0.022, now);

    windNoiseSrc.connect(windNoiseFilter);
    windNoiseFilter.connect(windNoiseGain);
    windNoiseGain.connect(masterGain);

    windSubOsc.start(now);
    windBodyOsc.start(now);
    windLfoOsc.start(now);
    windNoiseSrc.start(now);

    this.ambientNodes = {
      masterGain,
      windSubOsc,
      windBodyOsc,
      windOscGain,
      windOscFilter,
      windLfoOsc,
      windLfoFilterGain,
      windNoiseSrc,
      windNoiseFilter,
      windNoiseGain,
    };
  }

  private syncAmbientMasterGain(): void {
    if (!this.ctx || !this.ambientNodes) return;
    const target = computeAmbientMasterGain(this.ambientVolume, this.muted, this.ambientDucked);
    this.ambientNodes.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.14);
  }

  /**
   * Advances the global ambient soundscape (zero allocations per frame):
   * smoothly modulates low-frequency wind gust oscillators and triggers
   * periodic distant metallic courtyard echoes.
   */
  public updateAmbient(dt: number): void {
    stepAmbientSoundscape(this.ambientState, dt, this.ambientFrame);

    if (
      this.muted ||
      this.ambientVolume <= 0 ||
      !this.ctx ||
      !this.ambientNodes ||
      this.ctx.state !== 'running'
    ) {
      return;
    }

    const now = this.ctx.currentTime;
    const f = this.ambientFrame;
    const nodes = this.ambientNodes;

    // Smoothly sweep low-frequency wind oscillators & filters with gust swell
    nodes.windSubOsc.frequency.setTargetAtTime(f.windOscFreqHz, now, 0.25);
    nodes.windBodyOsc.frequency.setTargetAtTime(f.windOscFreqHz * 1.498, now, 0.25);
    nodes.windOscFilter.frequency.setTargetAtTime(f.windFilterHz * 0.72, now, 0.25);
    nodes.windOscGain.gain.setTargetAtTime(f.windGain * 0.62, now, 0.25);

    nodes.windNoiseFilter.frequency.setTargetAtTime(f.windFilterHz, now, 0.22);
    nodes.windNoiseGain.gain.setTargetAtTime(f.windGain * 1.15, now, 0.22);

    if (f.triggerEcho) {
      this.playDistantMetallicEcho(
        f.echoBaseFreqHz,
        f.echoDetuneRatio,
        f.echoPan,
        f.echoGain,
        f.echoDecaySec,
        f.echoDelaySec,
      );
    }
  }

  /**
   * Synthesizes a subtle distant metallic shooting-range echo (far steel plate resonance
   * + delayed courtyard wall reflection) using inharmonic procedural oscillator nodes.
   */
  public playDistantMetallicEcho(
    baseFreqHz = 430,
    detuneRatio = 1.0,
    pan = 0,
    gainLevel = 0.017,
    decaySec = 1.5,
    slapbackDelaySec = 0.34,
  ): void {
    if (
      this.muted ||
      this.ambientVolume <= 0 ||
      !this.ctx ||
      !this.ambientNodes ||
      this.ctx.state !== 'running'
    ) {
      return;
    }

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const dest = this.ambientNodes.masterGain;
    fillMetallicEchoPartials(baseFreqHz, detuneRatio, this.echoPartials);

    // Optional stereo spatialization across the open courtyard
    let outputNode: AudioNode = dest;
    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(Math.max(-0.85, Math.min(0.85, pan)), now);
      panner.connect(dest);
      outputNode = panner;
    }

    // Warm low-pass air absorption filter so the metallic ring sounds genuinely distant
    const distanceFilter = ctx.createBiquadFilter();
    distanceFilter.type = 'lowpass';
    distanceFilter.frequency.setValueAtTime(1420, now);
    distanceFilter.Q.setValueAtTime(0.8, now);
    distanceFilter.connect(outputNode);

    // Primary distant metallic shimmer (3 inharmonic procedural oscillator partials)
    for (let i = 0; i < 3; i++) {
      const p = this.echoPartials[i];
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = i === 1 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(p.freqHz, now);
      osc.frequency.exponentialRampToValueAtTime(p.freqHz * 0.992, now + decaySec * p.decayScale);

      const peak = gainLevel * p.gainScale;
      const d = decaySec * p.decayScale;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.045);
      gain.gain.exponentialRampToValueAtTime(0.0004, now + d);

      osc.connect(gain);
      gain.connect(distanceFilter);
      osc.start(now);
      osc.stop(now + d + 0.04);
    }

    // Delayed courtyard slapback reflection (darker, softer second echo)
    const echoStart = now + slapbackDelaySec;
    const echoDecay = decaySec * 0.78;
    const slapFilter = ctx.createBiquadFilter();
    slapFilter.type = 'lowpass';
    slapFilter.frequency.setValueAtTime(860, echoStart);
    slapFilter.connect(outputNode);

    const echoOsc = ctx.createOscillator();
    const echoGain = ctx.createGain();
    echoOsc.type = 'sine';
    echoOsc.frequency.setValueAtTime(this.echoPartials[0].freqHz * 0.995, echoStart);
    echoGain.gain.setValueAtTime(0.0001, now);
    echoGain.gain.setValueAtTime(0.0001, echoStart);
    echoGain.gain.linearRampToValueAtTime(gainLevel * 0.44, echoStart + 0.06);
    echoGain.gain.exponentialRampToValueAtTime(0.0003, echoStart + echoDecay);

    echoOsc.connect(echoGain);
    echoGain.connect(slapFilter);
    echoOsc.start(echoStart);
    echoOsc.stop(echoStart + echoDecay + 0.04);
  }

  // ===========================================================================
  // MOVEMENT & COURTYARD INTERACTION CUES
  // ===========================================================================

  public playFootstep(surface: SurfaceKind, isSprinting: boolean, isCrouching: boolean): void {
    if (this.muted || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime;
    const pitchJitter = 0.92 + Math.random() * 0.16;
    const gainLevel = isCrouching ? 0.04 : isSprinting ? 0.12 : 0.08;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = (surface === 'wood' ? 320 : 620) * pitchJitter;
    filter.Q.value = surface === 'wood' ? 2.2 : 1.4;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(gainLevel, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(now);
    src.stop(now + 0.1);

    if (surface === 'wood') {
      const osc = this.ctx.createOscillator();
      const oscGain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(115 * pitchJitter, now);
      osc.frequency.exponentialRampToValueAtTime(62, now + 0.065);
      oscGain.gain.setValueAtTime(gainLevel * 0.6, now);
      oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
      osc.connect(oscGain);
      oscGain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.075);
    }
  }

  public playJump(): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(240, now + 0.09);
    gain.gain.setValueAtTime(0.065, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.12);
  }

  public playLand(surface: SurfaceKind, impactSpeed: number): void {
    if (this.muted || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const weight = Math.min(1, Math.max(0.25, impactSpeed / 9.5));

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(surface === 'wood' ? 105 : 88, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.11);
    gain.gain.setValueAtTime(0.11 * weight, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  public playBellChime(): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const partials = [
      { freq: 587.33, gain: 0.085, decay: 1.35 },
      { freq: 1174.66, gain: 0.042, decay: 0.85 },
      { freq: 1768.0, gain: 0.022, decay: 0.55 },
    ];
    for (const p of partials) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(p.freq, now);
      gain.gain.setValueAtTime(p.gain, now);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + p.decay);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + p.decay + 0.05);
    }
  }

  public playLeverClick(): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.exponentialRampToValueAtTime(110, now + 0.055);
    gain.gain.setValueAtTime(0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.07);
  }

  public playTargetFlip(): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 480;
    osc.frequency.setValueAtTime(175, now);
    osc.frequency.exponentialRampToValueAtTime(92, now + 0.09);
    gain.gain.setValueAtTime(0.07, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.12);
  }

  public playVaneWhoosh(): void {
    if (this.muted || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(420, now);
    filter.frequency.exponentialRampToValueAtTime(880, now + 0.14);
    filter.Q.value = 1.8;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(now);
    src.stop(now + 0.18);
  }

  // ===========================================================================
  // M4A1 COMBAT, RELOAD, TARGET & AMMO RESUPPLY SYNTHESIS
  // ===========================================================================

  /**
   * Punchy M4A1 rifle shot: filtered white-noise blast + sharp supersonic crack
   * + low-end chest thump + subtle pitch jitter so full-auto bursts feel organic.
   */
  public playGunshot(): void {
    if (this.muted || !this.ctx || !this.burstNoiseBuffer || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const jitter = 0.93 + Math.random() * 0.14;

    // 1. Mid-range propellant blast (bandpass filtered noise burst)
    const blastSrc = this.ctx.createBufferSource();
    blastSrc.buffer = this.burstNoiseBuffer;
    const blastFilter = this.ctx.createBiquadFilter();
    blastFilter.type = 'bandpass';
    blastFilter.frequency.setValueAtTime(1240 * jitter, now);
    blastFilter.frequency.exponentialRampToValueAtTime(340 * jitter, now + 0.11);
    blastFilter.Q.value = 0.85;
    const blastGain = this.ctx.createGain();
    blastGain.gain.setValueAtTime(0.26, now);
    blastGain.gain.exponentialRampToValueAtTime(0.001, now + 0.135);
    blastSrc.connect(blastFilter);
    blastFilter.connect(blastGain);
    blastGain.connect(this.ctx.destination);
    blastSrc.start(now);
    blastSrc.stop(now + 0.145);

    // 2. Crisp high-frequency muzzle snap/crack
    const crackSrc = this.ctx.createBufferSource();
    crackSrc.buffer = this.burstNoiseBuffer;
    const crackFilter = this.ctx.createBiquadFilter();
    crackFilter.type = 'highpass';
    crackFilter.frequency.value = 2300 * jitter;
    const crackGain = this.ctx.createGain();
    crackGain.gain.setValueAtTime(0.16, now);
    crackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.048);
    crackSrc.connect(crackFilter);
    crackFilter.connect(crackGain);
    crackGain.connect(this.ctx.destination);
    crackSrc.start(now);
    crackSrc.stop(now + 0.055);

    // 3. Low-end sub-bass thump
    const thumpOsc = this.ctx.createOscillator();
    const thumpGain = this.ctx.createGain();
    thumpOsc.type = 'triangle';
    thumpOsc.frequency.setValueAtTime(175 * jitter, now);
    thumpOsc.frequency.exponentialRampToValueAtTime(44, now + 0.078);
    thumpGain.gain.setValueAtTime(0.24, now);
    thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.088);
    thumpOsc.connect(thumpGain);
    thumpGain.connect(this.ctx.destination);
    thumpOsc.start(now);
    thumpOsc.stop(now + 0.095);

    // 4. Subtle mechanical bolt-carrier cycle ping
    const boltOsc = this.ctx.createOscillator();
    const boltGain = this.ctx.createGain();
    boltOsc.type = 'sine';
    boltOsc.frequency.setValueAtTime(2450 * jitter, now + 0.022);
    boltOsc.frequency.exponentialRampToValueAtTime(1180, now + 0.052);
    boltGain.gain.setValueAtTime(0.0001, now);
    boltGain.gain.setValueAtTime(0.032, now + 0.022);
    boltGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.058);
    boltOsc.connect(boltGain);
    boltGain.connect(this.ctx.destination);
    boltOsc.start(now + 0.02);
    boltOsc.stop(now + 0.062);
  }

  /**
   * Crisp metallic dry-fire firing-pin click when pulling trigger on an empty magazine.
   */
  public playDryFire(): void {
    if (this.muted || !this.ctx || !this.burstNoiseBuffer || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1820, now);
    osc.frequency.exponentialRampToValueAtTime(680, now + 0.026);
    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.032);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.036);

    const tickSrc = this.ctx.createBufferSource();
    tickSrc.buffer = this.burstNoiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 3100;
    const tickGain = this.ctx.createGain();
    tickGain.gain.setValueAtTime(0.08, now);
    tickGain.gain.exponentialRampToValueAtTime(0.001, now + 0.02);
    tickSrc.connect(hp);
    hp.connect(tickGain);
    tickGain.connect(this.ctx.destination);
    tickSrc.start(now);
    tickSrc.stop(now + 0.024);
  }

  /**
   * Reload Stage 1: Magazine release catch + metallic mag slide out.
   */
  public playMagOut(): void {
    if (this.muted || !this.ctx || !this.burstNoiseBuffer || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    // Catch button metallic click
    const clickOsc = this.ctx.createOscillator();
    const clickGain = this.ctx.createGain();
    clickOsc.type = 'square';
    clickOsc.frequency.setValueAtTime(1080, now);
    clickOsc.frequency.exponentialRampToValueAtTime(520, now + 0.028);
    clickGain.gain.setValueAtTime(0.055, now);
    clickGain.gain.exponentialRampToValueAtTime(0.001, now + 0.035);
    clickOsc.connect(clickGain);
    clickGain.connect(this.ctx.destination);
    clickOsc.start(now);
    clickOsc.stop(now + 0.04);

    // Downward magazine well friction slide
    const slideSrc = this.ctx.createBufferSource();
    slideSrc.buffer = this.burstNoiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1350, now + 0.02);
    bp.frequency.exponentialRampToValueAtTime(480, now + 0.16);
    bp.Q.value = 2.4;
    const slideGain = this.ctx.createGain();
    slideGain.gain.setValueAtTime(0.0001, now);
    slideGain.gain.linearRampToValueAtTime(0.085, now + 0.035);
    slideGain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
    slideSrc.connect(bp);
    bp.connect(slideGain);
    slideGain.connect(this.ctx.destination);
    slideSrc.start(now + 0.015);
    slideSrc.stop(now + 0.18);
  }

  /**
   * Reload Stage 2: Fresh magazine slides upward and locks into the magwell.
   */
  public playMagIn(): void {
    if (this.muted || !this.ctx || !this.burstNoiseBuffer || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    // Upward seating thump
    const thump = this.ctx.createOscillator();
    const thumpGain = this.ctx.createGain();
    thump.type = 'triangle';
    thump.frequency.setValueAtTime(210, now);
    thump.frequency.exponentialRampToValueAtTime(92, now + 0.07);
    thumpGain.gain.setValueAtTime(0.12, now);
    thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    thump.connect(thumpGain);
    thumpGain.connect(this.ctx.destination);
    thump.start(now);
    thump.stop(now + 0.085);

    // Crisp metallic latch snap (+35ms)
    const lockOsc = this.ctx.createOscillator();
    const lockGain = this.ctx.createGain();
    lockOsc.type = 'triangle';
    lockOsc.frequency.setValueAtTime(1680, now + 0.038);
    lockOsc.frequency.exponentialRampToValueAtTime(920, now + 0.075);
    lockGain.gain.setValueAtTime(0.0001, now);
    lockGain.gain.setValueAtTime(0.095, now + 0.038);
    lockGain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
    lockOsc.connect(lockGain);
    lockGain.connect(this.ctx.destination);
    lockOsc.start(now + 0.035);
    lockOsc.stop(now + 0.09);
  }

  /**
   * Reload Stage 3: Bolt release slap / charging handle rack back into battery.
   */
  public playBoltRack(): void {
    if (this.muted || !this.ctx || !this.burstNoiseBuffer || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    // Pull/release metallic slide
    const slideSrc = this.ctx.createBufferSource();
    slideSrc.buffer = this.burstNoiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1900, now);
    bp.frequency.exponentialRampToValueAtTime(2600, now + 0.065);
    bp.Q.value = 3.2;
    const slideGain = this.ctx.createGain();
    slideGain.gain.setValueAtTime(0.09, now);
    slideGain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
    slideSrc.connect(bp);
    bp.connect(slideGain);
    slideGain.connect(this.ctx.destination);
    slideSrc.start(now);
    slideSrc.stop(now + 0.085);

    // Heavy bolt home clack (+80ms)
    const clackOsc = this.ctx.createOscillator();
    const clackGain = this.ctx.createGain();
    clackOsc.type = 'square';
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1850;
    clackOsc.frequency.setValueAtTime(760, now + 0.078);
    clackOsc.frequency.exponentialRampToValueAtTime(210, now + 0.135);
    clackGain.gain.setValueAtTime(0.0001, now);
    clackGain.gain.setValueAtTime(0.095, now + 0.078);
    clackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.145);
    clackOsc.connect(lp);
    lp.connect(clackGain);
    clackGain.connect(this.ctx.destination);
    clackOsc.start(now + 0.075);
    clackOsc.stop(now + 0.155);
  }

  /**
   * Satisfying metallic range plate / target ping on hit.
   */
  public playTargetHit(): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const jitter = 0.96 + Math.random() * 0.08;

    const partials = [
      { freq: 1340 * jitter, gain: 0.095, decay: 0.28 },
      { freq: 2290 * jitter, gain: 0.055, decay: 0.2 },
      { freq: 3420 * jitter, gain: 0.028, decay: 0.12 },
    ];
    for (const p of partials) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(p.freq, now);
      gain.gain.setValueAtTime(p.gain, now);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + p.decay);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + p.decay + 0.02);
    }

    // Crisp wood/plate knock transient
    const impact = this.ctx.createOscillator();
    const impactGain = this.ctx.createGain();
    impact.type = 'triangle';
    impact.frequency.setValueAtTime(310 * jitter, now);
    impact.frequency.exponentialRampToValueAtTime(115, now + 0.055);
    impactGain.gain.setValueAtTime(0.1, now);
    impactGain.gain.exponentialRampToValueAtTime(0.001, now + 0.062);
    impact.connect(impactGain);
    impactGain.connect(this.ctx.destination);
    impact.start(now);
    impact.stop(now + 0.07);
  }

  /**
   * Tactical ammo crate latch + warm golden-hour confirmation chime on resupply.
   */
  public playAmmoRefill(): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    // 1. Solid metal crate latch click
    const latch = this.ctx.createOscillator();
    const latchGain = this.ctx.createGain();
    latch.type = 'triangle';
    latch.frequency.setValueAtTime(420, now);
    latch.frequency.exponentialRampToValueAtTime(160, now + 0.055);
    latchGain.gain.setValueAtTime(0.11, now);
    latchGain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    latch.connect(latchGain);
    latchGain.connect(this.ctx.destination);
    latch.start(now);
    latch.stop(now + 0.07);

    // 2. Warm two-tone brass confirmation chime (E5 -> A5)
    const notes = [
      { freq: 659.25, delay: 0.055, gain: 0.07, decay: 0.34 },
      { freq: 880.0, delay: 0.135, gain: 0.08, decay: 0.48 },
    ];
    for (const n of notes) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.freq, now + n.delay);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.setValueAtTime(n.gain, now + n.delay);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + n.delay + n.decay);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now + n.delay);
      osc.stop(now + n.delay + n.decay + 0.04);
    }
  }

  /**
   * Attacker feedback: crisp tactical tick for PvP body shots (20 dmg).
   */
  public playPvpBodyHit(): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1180, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.045);
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.052);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  /**
   * Attacker feedback: metallic double-ping for PvP headshots (45 dmg).
   */
  public playPvpHeadshotHit(): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    const pings = [
      { freq: 1760, delay: 0.0, gain: 0.14, decay: 0.16 },
      { freq: 2480, delay: 0.052, gain: 0.16, decay: 0.24 },
    ];
    for (const p of pings) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(p.freq, now + p.delay);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.setValueAtTime(p.gain, now + p.delay);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + p.delay + p.decay);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now + p.delay);
      osc.stop(now + p.delay + p.decay + 0.02);
    }
  }

  /**
   * Victim feedback: punchy low-mid impact thud when taking PvP hit damage.
   */
  public playDamageTaken(isHeadshot = false): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    const thud = this.ctx.createOscillator();
    const thudGain = this.ctx.createGain();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(isHeadshot ? 195 : 135, now);
    thud.frequency.exponentialRampToValueAtTime(48, now + 0.14);
    thudGain.gain.setValueAtTime(isHeadshot ? 0.24 : 0.18, now);
    thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    thud.connect(thudGain);
    thudGain.connect(this.ctx.destination);
    thud.start(now);
    thud.stop(now + 0.17);
  }

  /**
   * Remote player gunshot audio attenuated by distance and low-pass filtered across the courtyard.
   */
  public playRemoteGunshot(distanceMeters: number, pan = 0): void {
    if (this.muted || !this.ctx || !this.burstNoiseBuffer || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    const attenuation = Math.max(0.06, Math.min(0.85, 1 / (1 + distanceMeters * 0.055)));

    let dest: AudioNode = this.ctx.destination;
    if (typeof this.ctx.createStereoPanner === 'function') {
      const panner = this.ctx.createStereoPanner();
      panner.pan.setValueAtTime(Math.max(-0.9, Math.min(0.9, pan)), now);
      panner.connect(this.ctx.destination);
      dest = panner;
    }

    const noiseSrc = this.ctx.createBufferSource();
    noiseSrc.buffer = this.burstNoiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(Math.max(550, 2600 - distanceMeters * 35), now);
    const noiseGain = this.ctx.createGain();
    noiseGain.gain.setValueAtTime(0.18 * attenuation, now);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    noiseSrc.connect(lp);
    lp.connect(noiseGain);
    noiseGain.connect(dest);
    noiseSrc.start(now);
    noiseSrc.stop(now + 0.15);

    const punch = this.ctx.createOscillator();
    const punchGain = this.ctx.createGain();
    punch.type = 'triangle';
    punch.frequency.setValueAtTime(140, now);
    punch.frequency.exponentialRampToValueAtTime(52, now + 0.08);
    punchGain.gain.setValueAtTime(0.15 * attenuation, now);
    punchGain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    punch.connect(punchGain);
    punchGain.connect(dest);
    punch.start(now);
    punch.stop(now + 0.1);
  }

  public dispose(): void {
    if (this.ambientNodes) {
      try {
        this.ambientNodes.windSubOsc.stop();
        this.ambientNodes.windBodyOsc.stop();
        this.ambientNodes.windLfoOsc.stop();
        this.ambientNodes.windNoiseSrc.stop();
      } catch {
        // Nodes may already be stopped
      }
      this.ambientNodes.masterGain.disconnect();
      this.ambientNodes = null;
    }
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
      this.noiseBuffer = null;
      this.burstNoiseBuffer = null;
      this.windNoiseBuffer = null;
    }
  }
}

