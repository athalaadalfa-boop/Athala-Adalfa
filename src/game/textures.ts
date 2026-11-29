import * as THREE from 'three';

function createSeededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  maxAnisotropy: number,
  isColor: boolean,
  repeatX = 1,
  repeatY = 1,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = Math.max(1, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

export interface ProceduralTextureBundle {
  concreteMap: THREE.CanvasTexture;
  concreteBump: THREE.CanvasTexture;
  woodMap: THREE.CanvasTexture;
  woodBump: THREE.CanvasTexture;
  terracottaMap: THREE.CanvasTexture;
  terracottaBump: THREE.CanvasTexture;
  stuccoMap: THREE.CanvasTexture;
  bullseyeTargetMap: THREE.CanvasTexture;
  dummyBodyMap: THREE.CanvasTexture;
  contactShadowMap: THREE.CanvasTexture;
  distanceMarkers: Record<'10M' | '20M' | '30M', THREE.CanvasTexture>;
  dispose: () => void;
}

export function createProceduralTextures(maxAnisotropy: number): ProceduralTextureBundle {
  const allTextures: THREE.CanvasTexture[] = [];
  const register = (tex: THREE.CanvasTexture): THREE.CanvasTexture => {
    allTextures.push(tex);
    return tex;
  };

  // 1. Warm architectural concrete courtyard tiles (albedo + bump)
  const concreteCanvas = document.createElement('canvas');
  concreteCanvas.width = 512;
  concreteCanvas.height = 512;
  const cCtx = concreteCanvas.getContext('2d')!;
  const randC = createSeededRandom(101);

  cCtx.fillStyle = '#c8baa4';
  cCtx.fillRect(0, 0, 512, 512);

  // Subtle tile variation (2x2 warm sunlit poured concrete slabs)
  const slabTints = ['#ccc0ab', '#c3b59e', '#c9bca6', '#cfc3af'];
  for (let ty = 0; ty < 2; ty++) {
    for (let tx = 0; tx < 2; tx++) {
      cCtx.fillStyle = slabTints[ty * 2 + tx];
      cCtx.fillRect(tx * 256 + 3, ty * 256 + 3, 250, 250);
    }
  }
  // Fine mineral grain speckles
  for (let i = 0; i < 6500; i++) {
    const x = randC() * 512;
    const y = randC() * 512;
    const v = randC() > 0.5 ? 245 : 108;
    cCtx.fillStyle = `rgba(${v}, ${v - 14}, ${v - 28}, ${0.03 + randC() * 0.05})`;
    cCtx.fillRect(x, y, 2, 2);
  }
  // Warm expansion joints
  cCtx.strokeStyle = 'rgba(112, 95, 76, 0.48)';
  cCtx.lineWidth = 4;
  cCtx.strokeRect(2, 2, 508, 508);
  cCtx.beginPath();
  cCtx.moveTo(256, 0);
  cCtx.lineTo(256, 512);
  cCtx.moveTo(0, 256);
  cCtx.lineTo(512, 256);
  cCtx.stroke();

  const concreteBumpCanvas = document.createElement('canvas');
  concreteBumpCanvas.width = 256;
  concreteBumpCanvas.height = 256;
  const cbCtx = concreteBumpCanvas.getContext('2d')!;
  cbCtx.fillStyle = '#808080';
  cbCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 3200; i++) {
    const shade = Math.floor(110 + randC() * 36);
    cbCtx.fillStyle = `rgb(${shade},${shade},${shade})`;
    cbCtx.fillRect(randC() * 256, randC() * 256, 2, 2);
  }
  cbCtx.strokeStyle = '#383838';
  cbCtx.lineWidth = 2;
  cbCtx.beginPath();
  cbCtx.moveTo(128, 0);
  cbCtx.lineTo(128, 256);
  cbCtx.moveTo(0, 128);
  cbCtx.lineTo(256, 128);
  cbCtx.stroke();

  const concreteMap = register(finalizeTexture(concreteCanvas, maxAnisotropy, true, 10, 12));
  const concreteBump = register(finalizeTexture(concreteBumpCanvas, maxAnisotropy, false, 10, 12));

  // 2. Natural light oak wood planks (albedo + bump)
  const woodCanvas = document.createElement('canvas');
  woodCanvas.width = 512;
  woodCanvas.height = 512;
  const wCtx = woodCanvas.getContext('2d')!;
  const randW = createSeededRandom(202);
  const plankCount = 8;
  const plankH = 512 / plankCount;

  for (let p = 0; p < plankCount; p++) {
    const y0 = p * plankH;
    const toneShift = (randW() - 0.5) * 18;
    const r = Math.round(196 + toneShift);
    const g = Math.round(150 + toneShift * 0.85);
    const b = Math.round(102 + toneShift * 0.7);
    wCtx.fillStyle = `rgb(${r},${g},${b})`;
    wCtx.fillRect(0, y0, 512, plankH);

    // Subtle organic wood grain streaks
    for (let s = 0; s < 22; s++) {
      const sy = y0 + randW() * plankH;
      wCtx.strokeStyle =
        randW() > 0.5 ? 'rgba(116, 76, 40, 0.17)' : 'rgba(236, 204, 162, 0.13)';
      wCtx.lineWidth = 1 + randW() * 2;
      wCtx.beginPath();
      wCtx.moveTo(0, sy);
      wCtx.bezierCurveTo(
        170,
        sy + (randW() - 0.5) * 6,
        340,
        sy + (randW() - 0.5) * 6,
        512,
        sy,
      );
      wCtx.stroke();
    }

    // Plank seam
    wCtx.fillStyle = 'rgba(84, 54, 30, 0.48)';
    wCtx.fillRect(0, y0, 512, 2);

    // Cross-joint staggered
    const jointX = Math.floor(((p * 173 + 90) % 440) + 36);
    wCtx.fillRect(jointX, y0, 2, plankH);
  }

  const woodBumpCanvas = document.createElement('canvas');
  woodBumpCanvas.width = 256;
  woodBumpCanvas.height = 256;
  const wbCtx = woodBumpCanvas.getContext('2d')!;
  wbCtx.fillStyle = '#848484';
  wbCtx.fillRect(0, 0, 256, 256);
  for (let p = 0; p < plankCount; p++) {
    const y0 = p * (256 / plankCount);
    wbCtx.fillStyle = '#383838';
    wbCtx.fillRect(0, y0, 256, 1.5);
    for (let s = 0; s < 14; s++) {
      const shade = Math.floor(118 + randW() * 28);
      wbCtx.fillStyle = `rgb(${shade},${shade},${shade})`;
      wbCtx.fillRect(0, y0 + randW() * (256 / plankCount), 256, 1);
    }
  }

  const woodMap = register(finalizeTexture(woodCanvas, maxAnisotropy, true, 3, 3));
  const woodBump = register(finalizeTexture(woodBumpCanvas, maxAnisotropy, false, 3, 3));

  // 3. Soft terracotta plaster / brickwork (albedo + bump)
  const terraCanvas = document.createElement('canvas');
  terraCanvas.width = 512;
  terraCanvas.height = 512;
  const tCtx = terraCanvas.getContext('2d')!;
  const randT = createSeededRandom(303);
  tCtx.fillStyle = '#bf6440';
  tCtx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 4800; i++) {
    const warm = randT() > 0.5;
    tCtx.fillStyle = warm
      ? `rgba(235, 154, 114, ${0.04 + randT() * 0.06})`
      : `rgba(116, 48, 28, ${0.05 + randT() * 0.06})`;
    tCtx.fillRect(randT() * 512, randT() * 512, 3, 3);
  }
  const terraBumpCanvas = document.createElement('canvas');
  terraBumpCanvas.width = 256;
  terraBumpCanvas.height = 256;
  const tbCtx = terraBumpCanvas.getContext('2d')!;
  tbCtx.fillStyle = '#808080';
  tbCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 3200; i++) {
    const shade = Math.floor(104 + randT() * 48);
    tbCtx.fillStyle = `rgb(${shade},${shade},${shade})`;
    tbCtx.fillRect(randT() * 256, randT() * 256, 2, 2);
  }

  const terracottaMap = register(finalizeTexture(terraCanvas, maxAnisotropy, true, 2, 2));
  const terracottaBump = register(finalizeTexture(terraBumpCanvas, maxAnisotropy, false, 2, 2));

  // 4. Warm cream stucco for perimeter walls
  const stuccoCanvas = document.createElement('canvas');
  stuccoCanvas.width = 512;
  stuccoCanvas.height = 512;
  const sCtx = stuccoCanvas.getContext('2d')!;
  const randS = createSeededRandom(404);
  sCtx.fillStyle = '#e0d3bd';
  sCtx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 5500; i++) {
    const light = randS() > 0.5;
    sCtx.fillStyle = light
      ? `rgba(255, 250, 240, ${0.04 + randS() * 0.05})`
      : `rgba(176, 152, 122, ${0.04 + randS() * 0.05})`;
    sCtx.fillRect(randS() * 512, randS() * 512, 4, 4);
  }
  // Subtle horizontal plaster reveal lines
  sCtx.fillStyle = 'rgba(165, 146, 120, 0.22)';
  sCtx.fillRect(0, 170, 512, 2);
  sCtx.fillRect(0, 340, 512, 2);
  const stuccoMap = register(finalizeTexture(stuccoCanvas, maxAnisotropy, true, 4, 1));

  // 5. Concentric bullseye target board face
  const targetCanvas = document.createElement('canvas');
  targetCanvas.width = 512;
  targetCanvas.height = 512;
  const tgCtx = targetCanvas.getContext('2d')!;
  tgCtx.fillStyle = '#f5ecd9';
  tgCtx.fillRect(0, 0, 512, 512);

  // Subtle kraft paper frame
  tgCtx.strokeStyle = '#bfa685';
  tgCtx.lineWidth = 14;
  tgCtx.strokeRect(18, 18, 476, 476);

  const cx = 256;
  const cy = 256;
  const rings: Array<{ r: number; color: string }> = [
    { r: 196, color: '#6b806d' }, // muted sage outer ring
    { r: 152, color: '#f5ecd9' },
    { r: 110, color: '#c96f4b' }, // terracotta ring
    { r: 68, color: '#f5ecd9' },
    { r: 34, color: '#c96f4b' }, // terracotta bullseye
  ];
  for (const ring of rings) {
    tgCtx.beginPath();
    tgCtx.arc(cx, cy, ring.r, 0, Math.PI * 2);
    tgCtx.fillStyle = ring.color;
    tgCtx.fill();
  }
  // Crisp thin crosshair guide lines on paper target
  tgCtx.strokeStyle = 'rgba(54, 44, 34, 0.26)';
  tgCtx.lineWidth = 2;
  tgCtx.beginPath();
  tgCtx.moveTo(cx - 210, cy);
  tgCtx.lineTo(cx + 210, cy);
  tgCtx.moveTo(cx, cy - 210);
  tgCtx.lineTo(cx, cy + 210);
  tgCtx.stroke();

  const bullseyeTargetMap = register(finalizeTexture(targetCanvas, maxAnisotropy, true, 1, 1));
  bullseyeTargetMap.wrapS = THREE.ClampToEdgeWrapping;
  bullseyeTargetMap.wrapT = THREE.ClampToEdgeWrapping;

  // 6. Painted wooden silhouette dummy chest markings
  const dummyCanvas = document.createElement('canvas');
  dummyCanvas.width = 256;
  dummyCanvas.height = 512;
  const dCtx = dummyCanvas.getContext('2d')!;
  dCtx.fillStyle = '#e7d8be';
  dCtx.fillRect(0, 0, 256, 512);
  // Subtle wood vertical lines
  dCtx.strokeStyle = 'rgba(130, 96, 62, 0.2)';
  dCtx.lineWidth = 2;
  for (let x = 32; x < 256; x += 32) {
    dCtx.beginPath();
    dCtx.moveTo(x, 0);
    dCtx.lineTo(x, 512);
    dCtx.stroke();
  }
  // Scoring zones (cozy sage & terracotta)
  dCtx.strokeStyle = '#627864';
  dCtx.lineWidth = 8;
  dCtx.strokeRect(28, 36, 200, 440);
  dCtx.beginPath();
  dCtx.arc(128, 175, 62, 0, Math.PI * 2);
  dCtx.strokeStyle = '#627864';
  dCtx.lineWidth = 7;
  dCtx.stroke();
  dCtx.beginPath();
  dCtx.arc(128, 175, 28, 0, Math.PI * 2);
  dCtx.fillStyle = '#c96f4b';
  dCtx.fill();

  const dummyBodyMap = register(finalizeTexture(dummyCanvas, maxAnisotropy, true, 1, 1));
  dummyBodyMap.wrapS = THREE.ClampToEdgeWrapping;
  dummyBodyMap.wrapT = THREE.ClampToEdgeWrapping;

  // 7. Soft radial contact shadow texture
  const shadowCanvas = document.createElement('canvas');
  shadowCanvas.width = 128;
  shadowCanvas.height = 128;
  const shCtx = shadowCanvas.getContext('2d')!;
  const grad = shCtx.createRadialGradient(64, 64, 8, 64, 64, 60);
  grad.addColorStop(0, 'rgba(38, 28, 20, 0.55)');
  grad.addColorStop(0.55, 'rgba(38, 28, 20, 0.24)');
  grad.addColorStop(1, 'rgba(38, 28, 20, 0.0)');
  shCtx.fillStyle = grad;
  shCtx.fillRect(0, 0, 128, 128);
  const contactShadowMap = register(finalizeTexture(shadowCanvas, maxAnisotropy, true, 1, 1));
  contactShadowMap.wrapS = THREE.ClampToEdgeWrapping;
  contactShadowMap.wrapT = THREE.ClampToEdgeWrapping;

  // 8. Distance lane stencil plaques (10M, 20M, 30M)
  const makeDistanceMarker = (label: '10M' | '20M' | '30M'): THREE.CanvasTexture => {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#3b3229';
    ctx.fillRect(0, 0, 256, 128);
    ctx.strokeStyle = '#c96f4b';
    ctx.lineWidth = 8;
    ctx.strokeRect(8, 8, 240, 112);

    ctx.fillStyle = '#f5ecd9';
    ctx.font = '700 62px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 128, 67);

    const tex = register(finalizeTexture(canvas, maxAnisotropy, true, 1, 1));
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    return tex;
  };

  const distanceMarkers: Record<'10M' | '20M' | '30M', THREE.CanvasTexture> = {
    '10M': makeDistanceMarker('10M'),
    '20M': makeDistanceMarker('20M'),
    '30M': makeDistanceMarker('30M'),
  };

  return {
    concreteMap,
    concreteBump,
    woodMap,
    woodBump,
    terracottaMap,
    terracottaBump,
    stuccoMap,
    bullseyeTargetMap,
    dummyBodyMap,
    contactShadowMap,
    distanceMarkers,
    dispose: () => {
      for (const tex of allTextures) {
        tex.dispose();
      }
    },
  };
}
