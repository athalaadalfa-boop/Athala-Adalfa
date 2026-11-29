import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AMBIENT_CONFIG,
  clampAmbientVolume,
  computeAmbientMasterGain,
  createAmbientSoundscapeFrame,
  createAmbientSoundscapeState,
  cycleAmbientVolumePreset,
  fillMetallicEchoPartials,
  stepAmbientSoundscape,
  type MetallicEchoPartial,
} from './ambientSoundscape';

test('Ambient soundscape wind gust modulation stays smoothly bounded in low-frequency range', () => {
  const state = createAmbientSoundscapeState(() => 0.5);
  const frame = createAmbientSoundscapeFrame();

  let minWind = Infinity;
  let maxWind = -Infinity;

  for (let i = 0; i < 600; i++) {
    stepAmbientSoundscape(state, 0.05, frame, () => 0.5);
    assert.ok(frame.windIntensity >= 0 && frame.windIntensity <= 1);
    assert.ok(
      frame.windOscFreqHz >= AMBIENT_CONFIG.WIND_BASE_FREQ_HZ &&
        frame.windOscFreqHz <=
          AMBIENT_CONFIG.WIND_BASE_FREQ_HZ + AMBIENT_CONFIG.WIND_FREQ_RANGE_HZ + 1e-6,
    );
    assert.ok(
      frame.windFilterHz >= AMBIENT_CONFIG.WIND_FILTER_MIN_HZ &&
        frame.windFilterHz <= AMBIENT_CONFIG.WIND_FILTER_MAX_HZ + 1e-6,
    );
    assert.ok(
      frame.windGain >= AMBIENT_CONFIG.WIND_GAIN_MIN &&
        frame.windGain <= AMBIENT_CONFIG.WIND_GAIN_MAX + 1e-6,
    );
    minWind = Math.min(minWind, frame.windIntensity);
    maxWind = Math.max(maxWind, frame.windIntensity);
  }

  assert.ok(
    maxWind - minWind > 0.35,
    `Expected dynamic wind gust variation > 0.35, got ${(maxWind - minWind).toFixed(3)}`,
  );
});

test('Distant metallic echoes schedule organically and alternate stereo hemispheres', () => {
  const state = createAmbientSoundscapeState(() => 0.2);
  const frame = createAmbientSoundscapeFrame();

  const pans: number[] = [];
  for (let i = 0; i < 600; i++) {
    stepAmbientSoundscape(state, 0.05, frame, () => 0.3);
    if (frame.triggerEcho) {
      pans.push(frame.echoPan);
      assert.ok(frame.echoBaseFreqHz >= 310 && frame.echoBaseFreqHz <= 600);
      assert.ok(frame.echoGain > 0 && frame.echoGain <= 0.03);
      assert.ok(frame.echoDecaySec >= 1.0 && frame.echoDecaySec <= 2.2);
      assert.ok(frame.echoDelaySec >= 0.25 && frame.echoDelaySec <= 0.45);
    }
  }

  assert.ok(pans.length >= 3, `Expected at least 3 distant echoes in 30s, got ${pans.length}`);
  for (let i = 1; i < pans.length; i++) {
    assert.ok(
      Math.sign(pans[i]) !== Math.sign(pans[i - 1]),
      'Consecutive distant metallic echoes should alternate left/right stereo space',
    );
  }
});

test('fillMetallicEchoPartials produces ascending inharmonic metallic overtones with decaying amplitude', () => {
  const partials: [MetallicEchoPartial, MetallicEchoPartial, MetallicEchoPartial] = [
    { freqHz: 0, gainScale: 0, decayScale: 0 },
    { freqHz: 0, gainScale: 0, decayScale: 0 },
    { freqHz: 0, gainScale: 0, decayScale: 0 },
  ];

  fillMetallicEchoPartials(440, 1.01, partials);
  assert.equal(partials[0].freqHz, 440);
  assert.ok(partials[1].freqHz > partials[0].freqHz);
  assert.ok(partials[2].freqHz > partials[1].freqHz);
  assert.ok(partials[0].gainScale > partials[1].gainScale);
  assert.ok(partials[1].gainScale > partials[2].gainScale);
  assert.ok(partials[0].decayScale > partials[1].decayScale);
  assert.ok(partials[1].decayScale > partials[2].decayScale);
});

test('Environmental volume presets cycle cleanly and scale master ambient gain with ducking and mute', () => {
  assert.equal(clampAmbientVolume(-0.4), 0);
  assert.equal(clampAmbientVolume(1.5), 1);
  assert.equal(clampAmbientVolume(0.7), 0.7);

  // Cycle: 0.7 -> 1.0 -> 0 -> 0.35 -> 0.7
  const p1 = cycleAmbientVolumePreset(0.7);
  assert.equal(p1, 1.0);
  const p2 = cycleAmbientVolumePreset(p1);
  assert.equal(p2, 0);
  const p3 = cycleAmbientVolumePreset(p2);
  assert.equal(p3, 0.35);
  const p4 = cycleAmbientVolumePreset(p3);
  assert.equal(p4, 0.7);

  assert.equal(computeAmbientMasterGain(0.8, true, false), 0);
  assert.equal(computeAmbientMasterGain(0, false, false), 0);
  assert.equal(computeAmbientMasterGain(0.8, false, false), 0.8);
  assert.ok(Math.abs(computeAmbientMasterGain(1.0, false, true) - 0.35) < 1e-6);
});

