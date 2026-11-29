import * as THREE from 'three';

export type ClothTorsoProfile =
  | 'baggy-hoodie'
  | 'oversized-puffer'
  | 'vintage-bomber'
  | 'track-jacket'
  | 'boxy-tee';

export type ClothSleeveProfile =
  | 'baggy-hoodie'
  | 'oversized-puffer'
  | 'vintage-bomber'
  | 'track-jacket';

export type ClothLegProfile = 'baggy-jeans' | 'cargo-pants' | 'stacked-joggers';

export interface ClothOffsetResult {
  radialScale: number;
  radialAdd: number;
  yOffset: number;
  zOffset: number;
}

function gaussianWeight(t: number, center: number, width: number): number {
  const d = (t - center) / width;
  return Math.exp(-d * d);
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const u = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return u * u * (3 - 2 * u);
}

/**
 * Pure deterministic weighted vertex-offset evaluator for upper garments.
 * Combines gravity-draped vertical pleats, waist-hem blousing/bunching above the ribbed band,
 * diagonal underarm tension creases, and quilted down-baffle cushion weights.
 *
 * Strictly 2*PI-periodic in `angle` so the cylinder seam at angle=0 and angle=2*PI stays watertight.
 */
export function evalTorsoClothOffset(
  angle: number,
  t: number,
  profile: ClothTorsoProfile,
): ClothOffsetResult {
  // Spatial anatomical weights along height t in [0 (hem) .. 1 (neckline)]
  const wHemBunch = gaussianWeight(t, 0.14, 0.11);
  const wMidDrape = smoothstep(0.06, 0.25, t) * (1 - smoothstep(0.72, 0.94, t));
  const wArmscyeCrease = gaussianWeight(t, 0.66, 0.13) * Math.pow(Math.abs(Math.cos(angle)), 1.6);
  const wBackFullness = Math.max(0, -Math.sin(angle)) * gaussianWeight(t, 0.56, 0.26);
  const wFrontHang = Math.max(0, Math.sin(angle)) * gaussianWeight(t, 0.24, 0.18);

  // Multi-harmonic periodic fabric fold waves (strict integer angular frequencies!)
  const verticalPleats =
    Math.sin(angle * 3 + 0.55) * 0.45 +
    Math.sin(angle * 5 - 1.1 + t * 2.2) * 0.32 +
    Math.sin(angle * 7 + 0.35 - t * 3.1) * 0.23;

  const horizontalBunch =
    Math.sin(t * Math.PI * 10 + Math.cos(angle * 2) * 0.85) * 0.58 +
    Math.sin(t * Math.PI * 16 - Math.sin(angle * 3) * 0.65) * 0.42;

  const diagCrease = Math.sin(angle * 4 + t * 9.5) * wArmscyeCrease;

  if (profile === 'oversized-puffer') {
    // 5 plush quilted horizontal down chambers with stitched recessed baffle channels
    const baffleMask = smoothstep(0.02, 0.08, t) * (1 - smoothstep(0.84, 0.95, t));
    const chamberPhase = t * Math.PI * 5.0;
    const cushion = Math.pow(Math.abs(Math.sin(chamberPhase)), 0.52);
    const seamIndent = Math.pow(1 - Math.abs(Math.sin(chamberPhase)), 6.0);
    // Subtle soft crinkle along nylon baffle surface
    const nylonRipples = (Math.sin(angle * 6 + t * 14) * 0.5 + Math.cos(angle * 4 - t * 8) * 0.5) * 0.0026;
    return {
      radialScale: 1.0 + wBackFullness * 0.045,
      radialAdd: (cushion * 0.026 - seamIndent * 0.011) * baffleMask + wHemBunch * 0.009 + nylonRipples * baffleMask,
      yOffset: -cushion * 0.004 * baffleMask,
      zOffset: wFrontHang * 0.01,
    };
  }

  if (profile === 'vintage-bomber') {
    // Iconic bloused MA-1 bomber silhouette: generous gather over cinched knit waist + diagonal sleeve-seam tension
    const hemBlouse = gaussianWeight(t, 0.17, 0.14);
    const satinFolds = verticalPleats * 0.0068 * wMidDrape + horizontalBunch * 0.0075 * hemBlouse;
    return {
      radialScale: 1.0 + hemBlouse * 0.085 + wBackFullness * 0.055,
      radialAdd: satinFolds + diagCrease * 0.0072,
      yOffset: -hemBlouse * 0.011,
      zOffset: wFrontHang * 0.009 - wBackFullness * 0.006,
    };
  }

  if (profile === 'track-jacket') {
    // Lightweight retro crinkle-nylon athletic drape with sharper micro-folds and cleaner sporty taper
    const crinkle =
      (Math.sin(angle * 6 + t * 13.0) * 0.5 + Math.cos(angle * 8 - t * 17.0) * 0.5) *
      0.0042 *
      wMidDrape;
    const hemGather = gaussianWeight(t, 0.13, 0.1);
    return {
      radialScale: 1.0 + hemGather * 0.055 + wBackFullness * 0.03,
      radialAdd: verticalPleats * 0.005 * wMidDrape + horizontalBunch * 0.0058 * hemGather + crinkle + diagCrease * 0.006,
      yOffset: -hemGather * 0.006,
      zOffset: wFrontHang * 0.006,
    };
  }

  if (profile === 'boxy-tee') {
    // Heavyweight boxy cotton tee: straight hanging vertical folds flaring softly at bottom hem
    const bottomFlare = smoothstep(0.35, 0.0, t);
    return {
      radialScale: 1.0 + bottomFlare * 0.045,
      radialAdd: verticalPleats * 0.0085 * (0.45 + bottomFlare * 0.75) + diagCrease * 0.0055,
      yOffset: -bottomFlare * 0.004 * Math.sin(angle * 3 + 0.4),
      zOffset: wFrontHang * 0.006,
    };
  }

  // Default: Heavyweight Oversized Atlanta Hoodie — prominent waist blousing + rich gravity pleats!
  const pouchWeight = gaussianWeight(t, 0.24, 0.14) * Math.max(0, Math.sin(angle));
  const frontRipple =
    Math.sin(t * Math.PI * 8 + Math.cos(angle * 3) * 0.9) *
    0.0068 *
    wMidDrape *
    (0.45 + Math.max(0, Math.sin(angle)) * 0.55);
  return {
    radialScale: 1.0 + wHemBunch * 0.105 + wBackFullness * 0.055,
    radialAdd:
      verticalPleats * 0.0112 * wMidDrape +
      horizontalBunch * 0.0115 * wHemBunch +
      diagCrease * 0.0108 +
      frontRipple,
    yOffset: -wHemBunch * 0.014 - pouchWeight * 0.005,
    zOffset: wFrontHang * 0.012 - wBackFullness * 0.005,
  };
}

/**
 * Pure deterministic weighted vertex-offset evaluator for sleeves (3P and 1P POV).
 * Simulates accordion fabric stacking above the wrist cuff, elbow fold compression,
 * and puffer down baffles for the Oversized Puffer jacket.
 */
export function evalSleeveClothOffset(
  angle: number,
  t: number,
  profile: ClothSleeveProfile,
): ClothOffsetResult {
  // t = 0 at wrist cuff -> t = 1 at shoulder/elbow top
  const wCuffStack = gaussianWeight(t, 0.19, 0.14);
  const wMidRelax = smoothstep(0.08, 0.3, t) * (1 - smoothstep(0.78, 0.96, t));
  const wElbowCrease = gaussianWeight(t, 0.52, 0.16);

  const stackRipples =
    Math.sin(t * Math.PI * 11 + Math.cos(angle * 2) * 0.75) * 0.62 +
    Math.sin(t * Math.PI * 17 - Math.sin(angle * 3) * 0.55) * 0.38;
  const lengthwiseDrape =
    Math.sin(angle * 3 + 0.4) * 0.55 + Math.cos(angle * 5 - t * 2.4) * 0.45;

  if (profile === 'oversized-puffer') {
    const mask = smoothstep(0.04, 0.12, t) * (1 - smoothstep(0.88, 0.98, t));
    const phase = t * Math.PI * 3.0;
    const cushion = Math.pow(Math.abs(Math.sin(phase)), 0.55);
    const seamIndent = Math.pow(1 - Math.abs(Math.sin(phase)), 5.5);
    return {
      radialScale: 1.0 + wCuffStack * 0.07,
      radialAdd: (cushion * 0.015 - seamIndent * 0.0065) * mask + lengthwiseDrape * 0.0018 * mask,
      yOffset: -cushion * 0.0025 * mask,
      zOffset: 0,
    };
  }

  if (profile === 'vintage-bomber') {
    // Classic ruched bomber sleeve seam bunching + hefty cuff gather
    const ruching = Math.sin(t * Math.PI * 16) * 0.0036 * Math.pow(Math.max(0, -Math.sin(angle)), 1.5);
    return {
      radialScale: 1.0 + wCuffStack * 0.12 + wElbowCrease * 0.04,
      radialAdd: stackRipples * 0.0068 * wCuffStack + lengthwiseDrape * 0.0042 * wMidRelax + ruching,
      yOffset: -wCuffStack * 0.006,
      zOffset: 0,
    };
  }

  if (profile === 'track-jacket') {
    // Crisp retro nylon sleeve folds
    const crinkle = Math.sin(angle * 6 + t * 15) * 0.0026 * wMidRelax;
    return {
      radialScale: 1.0 + wCuffStack * 0.085,
      radialAdd: stackRipples * 0.0052 * wCuffStack + lengthwiseDrape * 0.0034 * wMidRelax + crinkle,
      yOffset: -wCuffStack * 0.004,
      zOffset: 0,
    };
  }

  // Heavyweight Baggy Hoodie Sleeve — iconic bunched fabric pooling over the ribbed cuff!
  return {
    radialScale: 1.0 + wCuffStack * 0.135 + wElbowCrease * 0.045,
    radialAdd:
      stackRipples * 0.0078 * wCuffStack +
      lengthwiseDrape * 0.0048 * wMidRelax +
      Math.sin(angle * 4 + t * 9) * 0.0032 * wElbowCrease,
    yOffset: -wCuffStack * 0.007,
    zOffset: 0,
  };
}

/**
 * Pure deterministic weighted vertex-offset evaluator for baggy streetwear pants.
 * Simulates heavy ankle stacking above boots/sneakers, knee-back fold creases,
 * roomy front knee drape, and organic asymmetric thigh pleats (different per left/right leg!).
 */
export function evalPantLegClothOffset(
  angle: number,
  t: number,
  side: -1 | 1,
  style: ClothLegProfile,
): ClothOffsetResult {
  // t = 0 at ankle cuff -> t = 1 at hip/pelvis seam
  const phaseShift = side === -1 ? 0.0 : 1.18;
  const wAnkleStack = gaussianWeight(t, 0.15, 0.13);
  const wLowerStack = gaussianWeight(t, 0.06, 0.065);
  const wKneeZone = gaussianWeight(t, 0.44, 0.13);
  const wThighDrape = smoothstep(0.45, 0.72, t) * (1 - smoothstep(0.88, 1.0, t));

  const frontMask = Math.max(0, Math.sin(angle));
  const backMask = Math.max(0, -Math.sin(angle));

  // Accordion ankle stacking ripples (pooling over boots/high-tops!)
  const stackWave =
    Math.sin(t * Math.PI * 13 + Math.cos(angle * 2 + phaseShift) * 0.9) * 0.58 +
    Math.sin(t * Math.PI * 21 - Math.sin(angle * 3 - phaseShift) * 0.65) * 0.42;

  // Vertical hanging drape pleats along thigh & shin
  const verticalDrape =
    Math.sin(angle * 3 + phaseShift + t * 2.6) * 0.52 +
    Math.sin(angle * 5 - phaseShift * 0.7 - t * 3.8) * 0.3 +
    Math.cos(angle * 4 + phaseShift * 0.5 + t * 5.2) * 0.18;

  // Back-of-knee horizontal fold troughs + subtle front knee slouch
  const kneeCrease =
    Math.sin(t * Math.PI * 14 + phaseShift) * backMask * wKneeZone;

  const isBaggy = style === 'baggy-jeans';
  const isCargo = style === 'cargo-pants';

  const stackAmp = isBaggy ? 0.0165 : isCargo ? 0.0125 : 0.011;
  const drapeAmp = isBaggy ? 0.0112 : isCargo ? 0.0085 : 0.0072;
  const bunchBulge = isBaggy ? 0.165 : isCargo ? 0.12 : 0.108;

  // Front knee/shin diagonal fold creases so baggy denim reads as rich bunched fabric from front view
  const frontKneeFold =
    Math.sin(t * Math.PI * 10 + Math.cos(angle * 2 + phaseShift) * 1.1) *
    frontMask *
    (wKneeZone * 0.85 + gaussianWeight(t, 0.28, 0.12) * 0.7);

  const radialScale =
    1.0 +
    wAnkleStack * bunchBulge +
    wKneeZone * (frontMask * (isBaggy ? 0.088 : 0.058) - backMask * 0.045);

  const radialAdd =
    stackWave * stackAmp * (wAnkleStack + wLowerStack * 0.7) +
    verticalDrape * drapeAmp * (0.5 + wThighDrape * 0.75) +
    kneeCrease * (isBaggy ? 0.0105 : 0.0078) +
    frontKneeFold * (isBaggy ? 0.0095 : 0.0062);

  // Subtle gravity sag at the stacked ankle pools & forward drape over the boot vamp
  const yOffset = -wAnkleStack * (isBaggy ? 0.013 : 0.0085) * (0.5 + frontMask * 0.5);
  const zOffset =
    (1 - t) * (isBaggy ? 0.022 : 0.016) +
    wAnkleStack * frontMask * (isBaggy ? 0.014 : 0.009) -
    wKneeZone * backMask * 0.006;

  return { radialScale, radialAdd, yOffset, zOffset };
}

/**
 * Helper: builds an indexed watertight tubular cloth BufferGeometry from a base height/radius curve
 * and a weighted vertex-offset evaluator. Guarantees matching positions across the UV seam and
 * freshly computed smooth vertex normals.
 */
function buildWeightedTubularClothGeometry(
  basePoints: readonly [number, number][], // [radius, y] ordered from bottom (t=0) to top (t=1)
  scaleX: number,
  scaleZ: number,
  radialSegments: number,
  heightSegments: number,
  evalOffset: (angle: number, t: number) => ClothOffsetResult,
  openBottom = false,
): THREE.BufferGeometry {
  const sampleBase = (t: number): [number, number] => {
    const f = t * (basePoints.length - 1);
    const i0 = Math.min(basePoints.length - 2, Math.floor(f));
    const local = f - i0;
    const [r0, y0] = basePoints[i0];
    const [r1, y1] = basePoints[i0 + 1];
    return [r0 + (r1 - r0) * local, y0 + (y1 - y0) * local];
  };

  const cols = radialSegments + 1;
  const rows = heightSegments + 1;
  const positions = new Float32Array(rows * cols * 3);
  const uvs = new Float32Array(rows * cols * 2);
  const indices: number[] = [];

  for (let iy = 0; iy < rows; iy++) {
    const t = iy / heightSegments;
    const [baseR, baseY] = sampleBase(t);

    for (let ix = 0; ix < cols; ix++) {
      const u = ix / radialSegments;
      // Use exact angle=0 for seam column ix===radialSegments so positions match bit-for-bit!
      const angle = ix === radialSegments ? 0 : u * Math.PI * 2;
      const off = evalOffset(angle, t);

      const finalR = Math.max(0.015, baseR * off.radialScale + off.radialAdd);
      // Convention: angle = PI/2 -> +Z (front center), angle = 0 -> +X (right), angle = 3PI/2 -> -Z (back)
      const x = Math.cos(angle) * finalR * scaleX;
      const z = Math.sin(angle) * finalR * scaleZ + off.zOffset;
      const y = baseY + off.yOffset;

      const vIdx = iy * cols + ix;
      positions[vIdx * 3] = x;
      positions[vIdx * 3 + 1] = y;
      positions[vIdx * 3 + 2] = z;

      uvs[vIdx * 2] = u;
      uvs[vIdx * 2 + 1] = t;
    }
  }

  for (let iy = 0; iy < heightSegments; iy++) {
    for (let ix = 0; ix < radialSegments; ix++) {
      const a = iy * cols + ix;
      const b = iy * cols + (ix + 1);
      const c = (iy + 1) * cols + ix;
      const d = (iy + 1) * cols + (ix + 1);
      // Outward-facing CCW winding (since angle increases from +X toward +Z, which is clockwise from +Y!)
      indices.push(a, d, b);
      indices.push(a, c, d);
    }
  }

  // Optional clean bottom hem rim tuck so garment doesn't look paper-thin from below
  if (!openBottom) {
    // Keep clean open cuff for seamless join over pelvis/wrist while avoiding flat caps blocking POV look-down
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Generates a realistic weighted-vertex-offset upper garment torso mesh for any style.
 */
export function createWeightedTorsoGeometry(profile: ClothTorsoProfile): THREE.BufferGeometry {
  const baseProfile: [number, number][] =
    profile === 'oversized-puffer'
      ? [
          [0.188, 0.01],
          [0.218, 0.08],
          [0.232, 0.21],
          [0.238, 0.36],
          [0.236, 0.47],
          [0.208, 0.535],
          [0.15, 0.57],
          [0.106, 0.59],
        ]
      : profile === 'vintage-bomber'
        ? [
            [0.172, 0.015],
            [0.198, 0.08],
            [0.218, 0.19],
            [0.224, 0.34],
            [0.228, 0.455],
            [0.204, 0.525],
            [0.148, 0.564],
            [0.102, 0.586],
          ]
        : profile === 'track-jacket'
          ? [
              [0.174, 0.012],
              [0.192, 0.075],
              [0.206, 0.2],
              [0.214, 0.35],
              [0.222, 0.46],
              [0.198, 0.528],
              [0.144, 0.566],
              [0.102, 0.59],
            ]
          : profile === 'boxy-tee'
            ? [
                [0.196, 0.0],
                [0.202, 0.09],
                [0.21, 0.22],
                [0.218, 0.36],
                [0.224, 0.46],
                [0.2, 0.526],
                [0.146, 0.564],
                [0.102, 0.585],
              ]
            : [
                // Baggy Atlanta Hoodie: cinched hem -> lush bloused mid-body -> dropped shoulders
                [0.174, 0.015],
                [0.196, 0.075],
                [0.216, 0.18],
                [0.222, 0.32],
                [0.228, 0.455],
                [0.205, 0.525],
                [0.148, 0.565],
                [0.102, 0.588],
              ];

  const scaleX = profile === 'oversized-puffer' ? 1.09 : 1.08;
  const scaleZ = profile === 'oversized-puffer' ? 0.79 : 0.74;

  return buildWeightedTubularClothGeometry(
    baseProfile,
    scaleX,
    scaleZ,
    34,
    30,
    (angle, t) => evalTorsoClothOffset(angle, t, profile),
  );
}

/**
 * Generates a realistic weighted-vertex-offset sleeve segment with cuff bunching,
 * elbow creases, or puffy down baffles.
 */
export function createWeightedSleeveGeometry(
  topR: number,
  midR: number,
  cuffBulgeR: number,
  cuffR: number,
  length: number,
  profile: ClothSleeveProfile,
): THREE.BufferGeometry {
  const baseProfile: [number, number][] = [
    [cuffR, -length],
    [cuffR * 1.14, -length * 0.88],
    [cuffBulgeR, -length * 0.72],
    [midR * 1.02, -length * 0.5],
    [midR * 1.04, -length * 0.25],
    [topR, 0],
  ];

  return buildWeightedTubularClothGeometry(
    baseProfile,
    1.0,
    1.0,
    24,
    20,
    (angle, t) => evalSleeveClothOffset(angle, t, profile),
  );
}

/**
 * Generates a realistic weighted-vertex-offset streetwear pant leg with ankle stacking,
 * knee creases, and asymmetric hanging thigh folds.
 */
export function createWeightedPantLegGeometry(
  style: ClothLegProfile,
  side: -1 | 1,
): THREE.BufferGeometry {
  const baseProfile: [number, number][] =
    style === 'stacked-joggers'
      ? [
          [0.068, -0.695],
          [0.092, -0.63],
          [0.098, -0.5],
          [0.108, -0.34],
          [0.114, -0.15],
          [0.105, 0.02],
        ]
      : style === 'cargo-pants'
        ? [
            [0.095, -0.682],
            [0.122, -0.59],
            [0.118, -0.44],
            [0.125, -0.29],
            [0.118, -0.14],
            [0.107, 0.02],
          ]
        : [
            // '90s Baggy Jeans: heavy stacked cuff pooling right above the tall laced boot!
            [0.095, -0.66],
            [0.13, -0.575],
            [0.12, -0.455],
            [0.13, -0.31],
            [0.122, -0.15],
            [0.11, 0.02],
          ];

  return buildWeightedTubularClothGeometry(
    baseProfile,
    1.02,
    1.0,
    28,
    28,
    (angle, t) => evalPantLegClothOffset(angle, t, side, style),
  );
}

/**
 * Generates a curved, softly sagging weighted kangaroo pouch that wraps around the
 * bloused hoodie belly with realistic fabric drape (replaces flat extruded box!).
 */
export function createWeightedKangarooPouchGeometry(): THREE.BufferGeometry {
  const segX = 16;
  const segY = 10;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iy = 0; iy <= segY; iy++) {
    const v = iy / segY; // 0 = bottom edge, 1 = top edge
    // Trapezoidal kangaroo pocket silhouette (narrower at top, wider at hand openings)
    const halfW = THREE.MathUtils.lerp(0.142, 0.098, Math.pow(v, 1.15));
    const y = THREE.MathUtils.lerp(-0.078, 0.072, v);

    for (let ix = 0; ix <= segX; ix++) {
      const u = ix / segX; // 0 .. 1
      const nx = (u - 0.5) * 2; // -1 .. +1
      const x = nx * halfW;

      // Soft outward pillow bulge in center + clean edge tuck into hoodie torso
      const edgeTuck = Math.max(0, 1 - nx * nx) * Math.sin(v * Math.PI);
      const clothSag = Math.sin(v * Math.PI) * 0.008 * (1 - Math.abs(nx) * 0.4);
      const microFold = Math.sin(nx * Math.PI * 3 + v * 2.4) * 0.0028 * edgeTuck;

      // Wrap around torso front curvature (-x^2 * 1.48)
      const z = -x * x * 1.48 + edgeTuck * 0.022 + microFold;
      positions.push(x, y - clothSag, z);
      uvs.push(u, v);
    }
  }

  const cols = segX + 1;
  for (let iy = 0; iy < segY; iy++) {
    for (let ix = 0; ix < segX; ix++) {
      const a = iy * cols + ix;
      const b = a + 1;
      const c = (iy + 1) * cols + ix;
      const d = c + 1;
      indices.push(a, b, d);
      indices.push(a, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}
