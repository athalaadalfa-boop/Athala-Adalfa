import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CUSTOMIZATION,
  EYEWEAR_PRESETS,
  FACE_ARCHETYPE_PRESETS,
  FOOTWEAR_STYLE_PRESETS,
  HAIR_STYLE_PRESETS,
  LOWER_COLOR_PRESETS,
  LOWER_STYLE_PRESETS,
  SKIN_TONE_PRESETS,
  STREETWEAR_STYLE_PRESETS,
  UPPER_COLOR_PRESETS,
  UPPER_STYLE_PRESETS,
  computePovLimbPose,
  sanitizeCustomization,
  type PovLimbPose,
} from './characterConfig';

test('presets include all required artist faces, streetwear styles, and outfit options', () => {
  assert.equal(SKIN_TONE_PRESETS.length, 6);
  assert.ok(FACE_ARCHETYPE_PRESETS.length >= 4);
  assert.ok(HAIR_STYLE_PRESETS.some((h) => h.id === 'freeform-twists'));
  assert.ok(HAIR_STYLE_PRESETS.some((h) => h.id === 'atlanta-dreads'));
  assert.ok(HAIR_STYLE_PRESETS.some((h) => h.id === 'high-top-fade'));
  assert.ok(HAIR_STYLE_PRESETS.some((h) => h.id === 'cornrows'));
  assert.equal(STREETWEAR_STYLE_PRESETS.length, 3);
  assert.deepEqual(
    STREETWEAR_STYLE_PRESETS.map((s) => s.id),
    ['oversized-puffer', 'vintage-bomber', 'track-jacket'],
  );
  assert.ok(UPPER_STYLE_PRESETS.length >= 5);
  assert.ok(UPPER_COLOR_PRESETS.length >= 5);
  assert.ok(LOWER_STYLE_PRESETS.length >= 3);
  assert.ok(LOWER_COLOR_PRESETS.length >= 4);
  assert.ok(FOOTWEAR_STYLE_PRESETS.length >= 3);
  assert.ok(EYEWEAR_PRESETS.length >= 3);
});

test('sanitizeCustomization preserves valid fields, migrates legacy jacket IDs, and falls back on invalid values', () => {
  const valid = sanitizeCustomization({
    skinTone: 'deep-espresso',
    faceArchetype: '90s-legend',
    hairStyle: 'cornrows',
    hairColor: 'frosted-tips',
    upperStyle: 'track-jacket',
    upperColor: 'crimson',
    lowerStyle: 'cargo-pants',
    lowerColor: 'olive-drab',
    footwearStyle: 'retro-high-tops',
    bracelets: 'watch-and-ice',
    rings: 'iced-out',
    necklace: 'double-iced',
    eyewear: 'dark-shades',
  });
  assert.equal(valid.skinTone, 'deep-espresso');
  assert.equal(valid.faceArchetype, '90s-legend');
  assert.equal(valid.upperStyle, 'track-jacket');
  assert.equal(valid.lowerStyle, 'cargo-pants');
  assert.equal(valid.footwearStyle, 'retro-high-tops');
  assert.equal(valid.eyewear, 'dark-shades');

  // Backward compatibility for previously saved presets
  assert.equal(sanitizeCustomization({ upperStyle: 'puffer-vest' }).upperStyle, 'oversized-puffer');
  assert.equal(sanitizeCustomization({ upperStyle: 'varsity-jacket' }).upperStyle, 'vintage-bomber');

  const fallback = sanitizeCustomization({
    skinTone: 'invalid',
    faceArchetype: 99,
    upperStyle: 'tuxedo',
    footwearStyle: 'sandals',
  });
  assert.deepEqual(fallback, DEFAULT_CUSTOMIZATION);
});

test('computePovLimbPose produces expressive multi-joint arm swing while walking and sprinting', () => {
  const idle: PovLimbPose = {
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
    armSwayX: 0,
    armPitchLean: 0,
    leftLegSwingX: 0,
    rightLegSwingX: 0,
    torsoForwardLean: 0,
  };
  const sprint: PovLimbPose = { ...idle };

  computePovLimbPose(0, 0, false, false, true, 0.5, 0, idle);
  computePovLimbPose(Math.PI / 2, 1.0, true, false, true, 0.5, 0, sprint);

  assert.ok(Math.abs(sprint.leftArmSwingZ) > 0.12);
  assert.ok(sprint.leftArmSwingZ * sprint.rightArmSwingZ < 0);
  assert.ok(sprint.leftElbowFlex > idle.leftElbowFlex + 0.3);
  assert.ok(sprint.leftLegSwingX * sprint.rightLegSwingX < 0);
});
