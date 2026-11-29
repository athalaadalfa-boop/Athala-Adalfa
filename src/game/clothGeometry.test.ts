import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createWeightedKangarooPouchGeometry,
  createWeightedPantLegGeometry,
  createWeightedSleeveGeometry,
  createWeightedTorsoGeometry,
  evalPantLegClothOffset,
  evalSleeveClothOffset,
  evalTorsoClothOffset,
} from './clothGeometry';

test('torso cloth offsets are watertight across the 0 / 2PI seam and show strong hem bunching', () => {
  const styles = [
    'baggy-hoodie',
    'oversized-puffer',
    'vintage-bomber',
    'track-jacket',
    'boxy-tee',
  ] as const;

  for (const style of styles) {
    const seam0 = evalTorsoClothOffset(0, 0.35, style);
    const seam2Pi = evalTorsoClothOffset(Math.PI * 2, 0.35, style);
    assert.ok(Math.abs(seam0.radialAdd - seam2Pi.radialAdd) < 1e-9);
    assert.ok(Math.abs(seam0.radialScale - seam2Pi.radialScale) < 1e-9);
    assert.ok(Math.abs(seam0.yOffset - seam2Pi.yOffset) < 1e-9);
    assert.ok(Math.abs(seam0.zOffset - seam2Pi.zOffset) < 1e-9);
  }

  // Baggy hoodie should exhibit significantly stronger hem blousing near t=0.14 than neckline t=0.95
  const hoodieHem = evalTorsoClothOffset(Math.PI / 2, 0.14, 'baggy-hoodie');
  const hoodieNeck = evalTorsoClothOffset(Math.PI / 2, 0.95, 'baggy-hoodie');
  assert.ok(hoodieHem.radialScale > hoodieNeck.radialScale + 0.05);

  // Oversized puffer produces positive cushion peaks and stitched seam troughs
  const pufferPeak = evalTorsoClothOffset(Math.PI / 2, 0.3, 'oversized-puffer');
  const pufferSeam = evalTorsoClothOffset(Math.PI / 2, 0.4, 'oversized-puffer');
  assert.ok(pufferPeak.radialAdd > pufferSeam.radialAdd + 0.015);
});

test('pant leg cloth offsets produce heavy ankle stacking and asymmetric left/right fold variation', () => {
  const leftAnkle = evalPantLegClothOffset(Math.PI / 2, 0.15, -1, 'baggy-jeans');
  const rightAnkle = evalPantLegClothOffset(Math.PI / 2, 0.15, 1, 'baggy-jeans');
  const leftHip = evalPantLegClothOffset(Math.PI / 2, 0.96, -1, 'baggy-jeans');

  // Heavy ankle stacking bulge near the boot top compared to hip seam
  assert.ok(leftAnkle.radialScale > leftHip.radialScale + 0.1);
  // Subtle organic left/right fold asymmetry (never identical plastic mirrored cylinders!)
  assert.notEqual(leftAnkle.radialAdd, rightAnkle.radialAdd);
});

test('sleeve cloth offsets simulate cuff bunching and puffer sleeve down baffles', () => {
  const hoodieCuff = evalSleeveClothOffset(1.0, 0.19, 'baggy-hoodie');
  const hoodieShoulder = evalSleeveClothOffset(1.0, 0.95, 'baggy-hoodie');
  assert.ok(hoodieCuff.radialScale > hoodieShoulder.radialScale + 0.08);

  const pufferMid = evalSleeveClothOffset(1.0, 0.5, 'oversized-puffer');
  const pufferSeam = evalSleeveClothOffset(1.0, 0.3333, 'oversized-puffer');
  assert.ok(pufferMid.radialAdd > pufferSeam.radialAdd + 0.008);
});

test('procedural BufferGeometry builders produce valid non-degenerate meshes with finite normals', () => {
  const geometries = [
    createWeightedTorsoGeometry('baggy-hoodie'),
    createWeightedTorsoGeometry('oversized-puffer'),
    createWeightedTorsoGeometry('vintage-bomber'),
    createWeightedTorsoGeometry('track-jacket'),
    createWeightedSleeveGeometry(0.082, 0.085, 0.094, 0.054, 0.23, 'oversized-puffer'),
    createWeightedPantLegGeometry('baggy-jeans', -1),
    createWeightedPantLegGeometry('cargo-pants', 1),
    createWeightedKangarooPouchGeometry(),
  ];

  for (const geo of geometries) {
    const pos = geo.attributes.position;
    const norm = geo.attributes.normal;
    assert.ok(pos.count > 100, 'Expected rich subdivided vertex mesh for cloth folds');
    assert.equal(pos.count, norm.count);
    for (let i = 0; i < pos.count; i++) {
      assert.ok(Number.isFinite(pos.getX(i)) && Number.isFinite(pos.getY(i)) && Number.isFinite(pos.getZ(i)));
      assert.ok(Number.isFinite(norm.getX(i)) && Number.isFinite(norm.getY(i)) && Number.isFinite(norm.getZ(i)));
    }
    geo.dispose();
  }
});
