import * as THREE from 'three';
import type { FaceArchetypeId, HairStyleId } from './characterConfig';

function createSeededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function shadeRgb(rgb: [number, number, number], factor: number): string {
  const r = Math.min(255, Math.max(0, Math.round(rgb[0] * factor)));
  const g = Math.min(255, Math.max(0, Math.round(rgb[1] * factor)));
  const b = Math.min(255, Math.max(0, Math.round(rgb[2] * factor)));
  return `rgb(${r},${g},${b})`;
}

function mixRgb(a: [number, number, number], b: [number, number, number], t: number): string {
  const r = Math.round(a[0] + (b[0] - a[0]) * t);
  const g = Math.round(a[1] + (b[1] - a[1]) * t);
  const bl = Math.round(a[2] + (b[2] - a[2]) * t);
  return `rgb(${r},${g},${bl})`;
}

/**
 * Draws a high-resolution (512x512) graphic-novel / stylized hip-hop artist portrait
 * directly onto a reusable Canvas2D surface mapped to the sculpted 3D head UVs.
 *
 * UV convention for our sculpted head mesh (created from SphereGeometry rotated so +Z is center):
 *   u = 0.50 -> front center of face (+Z)
 *   u = 0.25 -> character's right side (-X), u = 0.75 -> character's left side (+X)
 *   v = 0.0  -> top of skull (canvas y = 0), v = 1.0 -> under chin (canvas y = 512)
 */
export function paintArtistFaceCanvas(
  canvas: HTMLCanvasElement,
  skinHex: string,
  hairHex: string,
  archetype: FaceArchetypeId,
  hairStyle: HairStyleId,
): void {
  const ctx = canvas.getContext('2d')!;
  const W = canvas.width;
  const H = canvas.height;

  const skin = hexToRgb(skinHex);
  const hair = hexToRgb(hairHex);

  // 1. Base warm skin tone
  ctx.fillStyle = skinHex;
  ctx.fillRect(0, 0, W, H);

  // 2. Clean Warm Graphic-Novel Facial Lighting (bright, even complexion — zero muddy cheeks!)
  const sideShadowL = ctx.createLinearGradient(W * 0.22, 0, W * 0.38, 0);
  sideShadowL.addColorStop(0, 'rgba(34, 16, 9, 0.13)');
  sideShadowL.addColorStop(1, 'rgba(34, 16, 9, 0.0)');
  ctx.fillStyle = sideShadowL;
  ctx.fillRect(W * 0.2, H * 0.24, W * 0.2, H * 0.62);

  const sideShadowR = ctx.createLinearGradient(W * 0.78, 0, W * 0.62, 0);
  sideShadowR.addColorStop(0, 'rgba(34, 16, 9, 0.13)');
  sideShadowR.addColorStop(1, 'rgba(34, 16, 9, 0.0)');
  ctx.fillStyle = sideShadowR;
  ctx.fillRect(W * 0.6, H * 0.24, W * 0.2, H * 0.62);

  // Forehead, nose bridge & mid-face warm golden-hour key highlight
  const centerGlow = ctx.createRadialGradient(W * 0.5, H * 0.45, 16, W * 0.5, H * 0.45, 118);
  centerGlow.addColorStop(0, 'rgba(255, 232, 204, 0.18)');
  centerGlow.addColorStop(0.65, 'rgba(255, 224, 192, 0.07)');
  centerGlow.addColorStop(1, 'rgba(255, 224, 192, 0.0)');
  ctx.fillStyle = centerGlow;
  ctx.fillRect(W * 0.26, H * 0.25, W * 0.48, H * 0.46);

  // Subtle cheekbone highlights & light sculpted contour
  for (const side of [-1, 1]) {
    const cx = W * (0.5 + side * 0.108);
    const cy = H * 0.59;
    const cheekGrad = ctx.createRadialGradient(cx, cy, 4, cx, cy, 28);
    cheekGrad.addColorStop(0, 'rgba(38, 18, 10, 0.08)');
    cheekGrad.addColorStop(1, 'rgba(38, 18, 10, 0)');
    ctx.fillStyle = cheekGrad;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 28, 16, side * -0.3, 0, Math.PI * 2);
    ctx.fill();

    // Warm upper cheekbone highlight
    const hiGrad = ctx.createRadialGradient(
      W * (0.5 + side * 0.086),
      H * 0.525,
      3,
      W * (0.5 + side * 0.086),
      H * 0.525,
      26,
    );
    hiGrad.addColorStop(0, 'rgba(255, 234, 206, 0.16)');
    hiGrad.addColorStop(1, 'rgba(255, 234, 206, 0)');
    ctx.fillStyle = hiGrad;
    ctx.fillRect(W * (0.5 + side * 0.086) - 26, H * 0.47, 52, 46);
  }

  // Subtle under-chin & neck shadow (cleanly below jawline)
  const jawShadow = ctx.createLinearGradient(0, H * 0.76, 0, H * 0.94);
  jawShadow.addColorStop(0, 'rgba(24, 12, 6, 0.0)');
  jawShadow.addColorStop(0.65, 'rgba(24, 12, 6, 0.16)');
  jawShadow.addColorStop(1, 'rgba(24, 12, 6, 0.28)');
  ctx.fillStyle = jawShadow;
  ctx.fillRect(0, H * 0.76, W, H * 0.24);

  // 3. Sharp Barber Taper Fade Hairline & Sideburns (except when bald!)
  if (hairStyle !== 'bald') {
    const hairTopGrad = ctx.createLinearGradient(0, H * 0.14, 0, H * 0.36);
    hairTopGrad.addColorStop(0, `rgba(${hair[0]},${hair[1]},${hair[2]},0.95)`);
    hairTopGrad.addColorStop(0.68, `rgba(${hair[0]},${hair[1]},${hair[2]},0.86)`);
    hairTopGrad.addColorStop(1, `rgba(${hair[0]},${hair[1]},${hair[2]},0.0)`);
    ctx.fillStyle = hairTopGrad;
    ctx.fillRect(0, 0, W, H * 0.33);

    // Crisp lined-up geometric forehead hairline + temple C-cup + tapered sideburns
    ctx.save();
    ctx.fillStyle = `rgba(${hair[0]},${hair[1]},${hair[2]},0.78)`;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(W, 0);
    ctx.lineTo(W, H * 0.56);
    // Right nape/side taper
    ctx.lineTo(W * 0.78, H * 0.56);
    ctx.quadraticCurveTo(W * 0.71, H * 0.49, W * 0.67, H * 0.42);
    // Sharp temple corner & crisp forehead line-up
    ctx.quadraticCurveTo(W * 0.65, H * 0.34, W * 0.625, H * 0.32);
    ctx.lineTo(W * 0.375, H * 0.32);
    ctx.quadraticCurveTo(W * 0.35, H * 0.34, W * 0.33, H * 0.42);
    ctx.quadraticCurveTo(W * 0.29, H * 0.49, W * 0.22, H * 0.56);
    ctx.lineTo(0, H * 0.56);
    ctx.closePath();
    ctx.fill();

    // Soft skin-fade blend along temples & back nape so the fade looks barber-fresh!
    const templeFadeL = ctx.createLinearGradient(W * 0.29, H * 0.48, W * 0.35, H * 0.36);
    templeFadeL.addColorStop(0, `rgba(${skin[0]},${skin[1]},${skin[2]},0.65)`);
    templeFadeL.addColorStop(1, `rgba(${skin[0]},${skin[1]},${skin[2]},0.0)`);
    ctx.fillStyle = templeFadeL;
    ctx.fillRect(W * 0.22, H * 0.36, W * 0.14, H * 0.22);

    const templeFadeR = ctx.createLinearGradient(W * 0.71, H * 0.48, W * 0.65, H * 0.36);
    templeFadeR.addColorStop(0, `rgba(${skin[0]},${skin[1]},${skin[2]},0.65)`);
    templeFadeR.addColorStop(1, `rgba(${skin[0]},${skin[1]},${skin[2]},0.0)`);
    ctx.fillStyle = templeFadeR;
    ctx.fillRect(W * 0.64, H * 0.36, W * 0.14, H * 0.22);
    ctx.restore();
  }

  // 4. Sculpted Expressive Graphic-Novel Eyes (crisp almond shape, warm bright sclera, deep iris!)
  const eyeY = H * 0.468;
  const eyeHalfGap = W * 0.062;
  const halfLidded = archetype === 'trap-king' || archetype === '90s-legend';

  for (const side of [-1, 1]) {
    const ex = W * 0.5 + side * eyeHalfGap;
    const eyeW = 22.0;
    const eyeH = halfLidded ? 7.6 : 9.3;

    // Gentle orbital depth contour (clean & youthful, zero tired dark rings!)
    const socketGrad = ctx.createRadialGradient(ex, eyeY - 2, 5, ex, eyeY - 2, 24);
    socketGrad.addColorStop(0, 'rgba(36, 16, 9, 0.18)');
    socketGrad.addColorStop(1, 'rgba(36, 16, 9, 0.0)');
    ctx.fillStyle = socketGrad;
    ctx.beginPath();
    ctx.ellipse(ex, eyeY - 2, 25, 13, 0, 0, Math.PI * 2);
    ctx.fill();

    // Almond sclera clipping region
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(ex - eyeW, eyeY + 1.2);
    ctx.quadraticCurveTo(ex, eyeY - eyeH * 1.48, ex + eyeW, eyeY + 0.6);
    ctx.quadraticCurveTo(ex, eyeY + eyeH * 1.12, ex - eyeW, eyeY + 1.2);
    ctx.closePath();

    // Bright warm ivory sclera with subtle upper-lid shadow
    const scleraGrad = ctx.createLinearGradient(0, eyeY - eyeH, 0, eyeY + eyeH);
    scleraGrad.addColorStop(0, '#dad0c4');
    scleraGrad.addColorStop(0.28, '#faf4ec');
    scleraGrad.addColorStop(1, '#eee4d8');
    ctx.fillStyle = scleraGrad;
    ctx.fill();

    // Clip iris inside almond eye shape
    ctx.clip();

    // Rich dark espresso/amber-ringed iris
    const irisR = 8.4;
    const irisGrad = ctx.createRadialGradient(ex, eyeY, 1.8, ex, eyeY, irisR);
    irisGrad.addColorStop(0, '#0e0907');
    irisGrad.addColorStop(0.42, '#2c1910');
    irisGrad.addColorStop(0.78, '#54331f');
    irisGrad.addColorStop(1, '#120b08');
    ctx.fillStyle = irisGrad;
    ctx.beginPath();
    ctx.arc(ex, eyeY + (halfLidded ? 0.8 : 0), irisR, 0, Math.PI * 2);
    ctx.fill();

    // Deep pupil
    ctx.fillStyle = '#080605';
    ctx.beginPath();
    ctx.arc(ex, eyeY + (halfLidded ? 0.8 : 0), 3.9, 0, Math.PI * 2);
    ctx.fill();

    // Crisp bright life-giving specular catchlights
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(ex + 2.9, eyeY - 2.2, 2.05, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,250,240,0.72)';
    ctx.beginPath();
    ctx.arc(ex - 2.6, eyeY + 2.4, 1.05, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Crisp dark graphic-novel upper lash line
    ctx.strokeStyle = '#140e0b';
    ctx.lineWidth = 3.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(ex - eyeW - 1, eyeY + 1.3);
    ctx.quadraticCurveTo(ex, eyeY - eyeH * 1.5, ex + eyeW + 1.5, eyeY + 0.7);
    ctx.stroke();

    // Crisp upper eyelid fold crease
    ctx.strokeStyle = 'rgba(30, 14, 8, 0.42)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(ex - eyeW + 2, eyeY - eyeH * 0.92);
    ctx.quadraticCurveTo(ex, eyeY - eyeH * 2.02, ex + eyeW - 1, eyeY - eyeH * 0.85);
    ctx.stroke();

    // Subtle lower lid rim
    ctx.strokeStyle = 'rgba(32, 16, 10, 0.3)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(ex - eyeW + 3, eyeY + 2.2);
    ctx.quadraticCurveTo(ex, eyeY + eyeH * 1.18, ex + eyeW - 3, eyeY + 1.6);
    ctx.stroke();
  }

  // 5. Bold Expressive Masculine Eyebrows (thick angled graphic-novel brows matching reference!)
  const browY = H * 0.418;
  const browColor = shadeRgb(hair, 0.86);
  for (const side of [-1, 1]) {
    const innerX = W * 0.5 + side * (W * 0.025);
    const archX = W * 0.5 + side * (W * 0.074);
    const outerX = W * 0.5 + side * (W * 0.104);
    const innerDrop = archetype === '90s-legend' ? 5.0 : archetype === 'atl-star' ? 2.8 : 1.2;

    ctx.fillStyle = browColor;
    ctx.beginPath();
    ctx.moveTo(innerX, browY + innerDrop - 4.2);
    ctx.quadraticCurveTo(archX, browY - 5.8, outerX, browY + 0.2);
    ctx.lineTo(outerX - side * 1.5, browY + 3.6);
    ctx.quadraticCurveTo(archX, browY + 1.6, innerX, browY + innerDrop + 4.0);
    ctx.closePath();
    ctx.fill();
  }

  // 6. Sculpted Nose Bridge Highlight + Subtle Side Edge + Nostril Wings
  const noseY = H * 0.556;
  // Clean sculpted bridge highlight down center of nose
  const noseHi = ctx.createLinearGradient(0, H * 0.44, 0, noseY + 2);
  noseHi.addColorStop(0, 'rgba(255,236,210,0.06)');
  noseHi.addColorStop(0.7, 'rgba(255,236,210,0.28)');
  noseHi.addColorStop(1, 'rgba(255,236,210,0.0)');
  ctx.fillStyle = noseHi;
  ctx.fillRect(W * 0.5 - 5.2, H * 0.44, 10.4, noseY - H * 0.44 + 2);

  // Subtle graphic-novel nose bridge side contour strokes
  ctx.strokeStyle = 'rgba(34, 16, 9, 0.18)';
  ctx.lineWidth = 2.0;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(W * 0.5 + side * 6.5, H * 0.465);
    ctx.lineTo(W * 0.5 + side * 9.5, noseY - 2);
    ctx.stroke();
  }

  // Soft tip highlight
  ctx.fillStyle = 'rgba(255, 236, 212, 0.24)';
  ctx.beginPath();
  ctx.ellipse(W * 0.5, noseY - 3, 6.5, 4.2, 0, 0, Math.PI * 2);
  ctx.fill();

  // Under-nose shadow & clean nostrils
  ctx.fillStyle = 'rgba(26, 12, 7, 0.28)';
  ctx.beginPath();
  ctx.ellipse(W * 0.5, noseY + 4, 14.5, 5.2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(20, 8, 5, 0.62)';
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(W * 0.5 + side * 8.4, noseY + 3, 4.0, 2.2, side * 0.25, 0, Math.PI * 2);
    ctx.fill();
  }

  // 7. Fuller Realistic Sculpted Lips (defined Cupid's bow + fuller highlighted lower lip!)
  const mouthY = H * 0.632;
  const mouthW = archetype === 'west-lyricist' ? 25.5 : 22.0;
  const smileLift = archetype === 'west-lyricist' ? -3.2 : archetype === 'atl-star' ? -1.0 : 0.4;
  const upperLipCol = mixRgb(skin, [78, 36, 30], 0.5);
  const lowerLipCol = mixRgb(skin, [146, 82, 68], 0.42);

  // Upper lip with Cupid's bow
  ctx.fillStyle = upperLipCol;
  ctx.beginPath();
  ctx.moveTo(W * 0.5 - mouthW, mouthY + smileLift);
  ctx.quadraticCurveTo(W * 0.5 - mouthW * 0.36, mouthY - 8.2, W * 0.5, mouthY - 4.8);
  ctx.quadraticCurveTo(W * 0.5 + mouthW * 0.36, mouthY - 8.2, W * 0.5 + mouthW, mouthY + smileLift);
  ctx.quadraticCurveTo(W * 0.5, mouthY + 2.2, W * 0.5 - mouthW, mouthY + smileLift);
  ctx.closePath();
  ctx.fill();

  // Fuller lower lip
  ctx.fillStyle = lowerLipCol;
  ctx.beginPath();
  ctx.moveTo(W * 0.5 - mouthW * 0.9, mouthY + smileLift + 0.5);
  ctx.quadraticCurveTo(W * 0.5, mouthY + 12.2, W * 0.5 + mouthW * 0.9, mouthY + smileLift + 0.5);
  ctx.quadraticCurveTo(W * 0.5, mouthY + 2.0, W * 0.5 - mouthW * 0.9, mouthY + smileLift + 0.5);
  ctx.closePath();
  ctx.fill();

  // Crisp lip parting line
  ctx.strokeStyle = 'rgba(26, 11, 8, 0.72)';
  ctx.lineWidth = 2.0;
  ctx.beginPath();
  ctx.moveTo(W * 0.5 - mouthW, mouthY + smileLift);
  ctx.quadraticCurveTo(W * 0.5, mouthY + 2.0, W * 0.5 + mouthW, mouthY + smileLift);
  ctx.stroke();

  // Subtle lower-lip catchlight
  ctx.fillStyle = 'rgba(255, 228, 206, 0.25)';
  ctx.beginPath();
  ctx.ellipse(W * 0.5, mouthY + 6.4, 9.5, 2.4, 0, 0, Math.PI * 2);
  ctx.fill();

  // 8. Hip-Hop Artist Facial Hair & Subtle Ink Details per Archetype
  ctx.save();
  if (archetype === 'atl-star') {
    // Clean subtle soul patch & sharp chin-tip goatee shadow (matches reference vibe!)
    ctx.fillStyle = `rgba(${hair[0]},${hair[1]},${hair[2]},0.36)`;
    ctx.beginPath();
    ctx.ellipse(W * 0.5, H * 0.675, 11, 5.5, 0, 0, Math.PI * 2);
    ctx.fill();
    // Subtle light mustache shadow
    ctx.fillStyle = `rgba(${hair[0]},${hair[1]},${hair[2]},0.22)`;
    ctx.beginPath();
    ctx.ellipse(W * 0.5, H * 0.602, 18, 3.6, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (archetype === '90s-legend') {
    // Classic sharp '90s hip-hop mustache + crisp chin goatee
    ctx.fillStyle = `rgba(${hair[0]},${hair[1]},${hair[2]},0.84)`;
    ctx.beginPath();
    ctx.moveTo(W * 0.5 - 24, H * 0.618);
    ctx.quadraticCurveTo(W * 0.5, H * 0.588, W * 0.5 + 24, H * 0.618);
    ctx.lineTo(W * 0.5 + 20, H * 0.628);
    ctx.quadraticCurveTo(W * 0.5, H * 0.606, W * 0.5 - 20, H * 0.628);
    ctx.closePath();
    ctx.fill();

    // Sculpted goatee framing chin
    ctx.beginPath();
    ctx.ellipse(W * 0.5, H * 0.695, 18, 12, 0, 0, Math.PI * 2);
    ctx.fill();
    // Soul patch
    ctx.fillRect(W * 0.5 - 4.5, H * 0.654, 9, 10);
  } else if (archetype === 'trap-king') {
    // Crisp trimmed full jawline fade beard + mustache + stylized micro cheek star ink
    ctx.fillStyle = `rgba(${hair[0]},${hair[1]},${hair[2]},0.62)`;
    ctx.beginPath();
    ctx.moveTo(W * 0.34, H * 0.53);
    ctx.quadraticCurveTo(W * 0.38, H * 0.72, W * 0.5, H * 0.75);
    ctx.quadraticCurveTo(W * 0.62, H * 0.72, W * 0.66, H * 0.53);
    ctx.lineTo(W * 0.635, H * 0.53);
    ctx.quadraticCurveTo(W * 0.59, H * 0.66, W * 0.5, H * 0.675);
    ctx.quadraticCurveTo(W * 0.41, H * 0.66, W * 0.365, H * 0.53);
    ctx.closePath();
    ctx.fill();

    // Crisp mustache connecting into beard
    ctx.fillStyle = `rgba(${hair[0]},${hair[1]},${hair[2]},0.72)`;
    ctx.beginPath();
    ctx.ellipse(W * 0.5, H * 0.606, 22, 4.2, 0, 0, Math.PI * 2);
    ctx.fill();

    // Minimal stylish graphic-novel cheek ink (tiny cross under right eye + tiny star on temple)
    ctx.strokeStyle = 'rgba(20, 24, 30, 0.76)';
    ctx.lineWidth = 1.6;
    const tx = W * 0.598;
    const ty = H * 0.512;
    ctx.beginPath();
    ctx.moveTo(tx, ty - 5);
    ctx.lineTo(tx, ty + 6);
    ctx.moveTo(tx - 4, ty - 1);
    ctx.lineTo(tx + 4, ty - 1);
    ctx.stroke();
  } else {
    // West Lyricist: smooth warm stubble shadow along jaw
    ctx.fillStyle = `rgba(${hair[0]},${hair[1]},${hair[2]},0.18)`;
    ctx.beginPath();
    ctx.ellipse(W * 0.5, H * 0.688, 36, 18, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/**
 * Vintage cursive "Atlanta" baseball-script chest print CanvasTexture
 * matching the classic retro serif/script look in the reference concept art!
 */
export function createAtlantaScriptTexture(
  inkColor: string,
  maxAnisotropy: number,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 512, 256);

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Classic arched vintage script / serif athletic lettering with cream outline & terracotta drop
  ctx.translate(256, 128);
  ctx.rotate(-0.045);

  ctx.font = 'italic 900 104px Georgia, "Times New Roman", serif';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 11;
  ctx.strokeStyle = inkColor;
  ctx.strokeText('Atlanta', 0, 0);

  // Rich vintage navy/crimson inner fill
  ctx.fillStyle = inkColor === '#25211e' ? '#7a3529' : '#263242';
  ctx.fillText('Atlanta', 0, 0);

  // Subtle retro swoosh underline beneath script
  ctx.strokeStyle = inkColor;
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-140, 54);
  ctx.quadraticCurveTo(0, 38, 152, 48);
  ctx.stroke();

  ctx.strokeStyle = '#d87c54';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(-115, 62);
  ctx.quadraticCurveTo(10, 48, 125, 56);
  ctx.stroke();

  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Chenille Varsity "A" chest patch texture for the Varsity Bomber jacket.
 */
export function createVarsityPatchTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 256);

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 185px Georgia, serif';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 20;
  ctx.strokeStyle = '#f2e6cf';
  ctx.strokeText('A', 128, 134);
  ctx.lineWidth = 8;
  ctx.strokeStyle = '#241b15';
  ctx.strokeText('A', 128, 134);
  ctx.fillStyle = '#c84b36';
  ctx.fillText('A', 128, 134);
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

/**
 * Bold '90s Boxy Street Tee chest graphic texture.
 */
export function createStreetTeeGraphicTexture(
  inkColor: string,
  maxAnisotropy: number,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 384;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 512, 384);

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Sunburst stylized geometric emblem
  ctx.strokeStyle = '#d87c54';
  ctx.lineWidth = 6;
  ctx.strokeRect(112, 54, 288, 252);

  ctx.fillStyle = '#d87c54';
  ctx.beginPath();
  ctx.arc(256, 152, 58, Math.PI, 0);
  ctx.fill();

  ctx.fillStyle = inkColor;
  ctx.font = '900 58px "Plus Jakarta Sans", "Arial Black", sans-serif';
  ctx.fillText('ATL · 96', 256, 224);

  ctx.font = '700 22px "JetBrains Mono", monospace';
  ctx.globalAlpha = 0.85;
  ctx.fillText('SOUTH SIDE STUDIO', 256, 270);
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

/**
 * Stylized graphic-novel cloth drape texture with subtle inked fold shadows
 * (gives hoodies, jackets, and sleeves rich illustrated depth like the reference image!).
 */
export function createFoldedClothTextures(maxAnisotropy: number): {
  map: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
} {
  const rand = createSeededRand(777);
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#eaeaea';
  ctx.fillRect(0, 0, 256, 256);

  // Soft vertical & diagonal gravity folds
  for (let i = 0; i < 14; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    const len = 60 + rand() * 110;
    const grad = ctx.createLinearGradient(x - 12, y, x + 12, y + len);
    grad.addColorStop(0, 'rgba(30,26,24,0.0)');
    grad.addColorStop(0.45, 'rgba(30,26,24,0.12)');
    grad.addColorStop(0.55, 'rgba(255,255,255,0.14)');
    grad.addColorStop(1, 'rgba(30,26,24,0.0)');
    ctx.strokeStyle = grad;
    ctx.lineWidth = 4 + rand() * 8;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + (rand() - 0.5) * 28, y + len * 0.5, x + (rand() - 0.5) * 18, y + len);
    ctx.stroke();
  }

  // Fine cotton micro-grain
  for (let i = 0; i < 900; i++) {
    const v = Math.floor(220 + rand() * 26);
    ctx.fillStyle = `rgba(${v},${v},${v},0.25)`;
    ctx.fillRect(rand() * 256, rand() * 256, 2, 2);
  }

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = 128;
  bumpCanvas.height = 128;
  const bCtx = bumpCanvas.getContext('2d')!;
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 850; i++) {
    const v = Math.floor(110 + rand() * 34);
    bCtx.fillStyle = `rgb(${v},${v},${v})`;
    bCtx.fillRect(rand() * 128, rand() * 128, 2, 2);
  }

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(1.5, 1.5);
  map.anisotropy = maxAnisotropy;

  const bump = new THREE.CanvasTexture(bumpCanvas);
  bump.colorSpace = THREE.NoColorSpace;
  bump.wrapS = THREE.RepeatWrapping;
  bump.wrapT = THREE.RepeatWrapping;
  bump.repeat.set(3, 3);
  bump.anisotropy = maxAnisotropy;

  return { map, bump };
}

/**
 * Distressed '90s Baggy Denim texture with realistic front thigh fade,
 * white-thread distressed knee rips, double outseam stitching, and graphic-novel folds!
 */
export function createDistressedDenimTextures(maxAnisotropy: number): {
  map: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
} {
  const rand = createSeededRand(909);
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#dfdfdf';
  ctx.fillRect(0, 0, 256, 256);

  // Diagonal denim twill weave
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 1;
  for (let i = -256; i < 512; i += 3) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 256, 256);
    ctx.stroke();
  }

  // Soft vertical washed thigh fade
  const fadeGrad = ctx.createLinearGradient(0, 0, 256, 0);
  fadeGrad.addColorStop(0.0, 'rgba(38,44,56,0.22)');
  fadeGrad.addColorStop(0.24, 'rgba(255,255,255,0.2)');
  fadeGrad.addColorStop(0.5, 'rgba(38,44,56,0.12)');
  fadeGrad.addColorStop(0.76, 'rgba(255,255,255,0.2)');
  fadeGrad.addColorStop(1.0, 'rgba(38,44,56,0.22)');
  ctx.fillStyle = fadeGrad;
  ctx.fillRect(0, 0, 256, 256);

  // Distressed white-thread streetwear knee/thigh scuff patches (matching reference!)
  const drawDistressPatch = (px: number, py: number, pw: number, ph: number) => {
    ctx.save();
    ctx.fillStyle = 'rgba(50, 56, 68, 0.25)';
    ctx.fillRect(px - 2, py - 2, pw + 4, ph + 4);
    ctx.strokeStyle = 'rgba(246, 244, 238, 0.85)';
    ctx.lineWidth = 1.4;
    for (let y = py; y <= py + ph; y += 3) {
      ctx.beginPath();
      ctx.moveTo(px + (rand() - 0.5) * 4, y);
      ctx.lineTo(px + pw + (rand() - 0.5) * 4, y);
      ctx.stroke();
    }
    ctx.restore();
  };
  drawDistressPatch(46, 118, 28, 12);
  drawDistressPatch(172, 134, 24, 10);
  drawDistressPatch(58, 74, 16, 7);

  // Stylized ankle stacking creases near bottom cuff
  ctx.strokeStyle = 'rgba(30, 35, 44, 0.24)';
  ctx.lineWidth = 2.4;
  for (let i = 0; i < 4; i++) {
    const y = 204 + i * 11;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.quadraticCurveTo(64, y + (i % 2 === 0 ? 5 : -4), 128, y);
    ctx.quadraticCurveTo(192, y + (i % 2 === 0 ? -4 : 5), 256, y);
    ctx.stroke();
  }

  // Goldenrod contrast double outseam & cuff hem stitch
  ctx.strokeStyle = 'rgba(232, 190, 124, 0.55)';
  ctx.setLineDash([4, 3]);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(125, 0);
  ctx.lineTo(125, 256);
  ctx.moveTo(130, 0);
  ctx.lineTo(130, 256);
  ctx.moveTo(0, 246);
  ctx.lineTo(256, 246);
  ctx.stroke();

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = 256;
  bumpCanvas.height = 256;
  const bCtx = bumpCanvas.getContext('2d')!;
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 28; i++) {
    const x = rand() * 256;
    const shade = Math.floor(110 + rand() * 36);
    bCtx.strokeStyle = `rgb(${shade},${shade},${shade})`;
    bCtx.lineWidth = 2.5 + rand() * 5;
    bCtx.beginPath();
    bCtx.moveTo(x, 0);
    bCtx.lineTo(x + (rand() - 0.5) * 14, 256);
    bCtx.stroke();
  }

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = maxAnisotropy;

  const bump = new THREE.CanvasTexture(bumpCanvas);
  bump.colorSpace = THREE.NoColorSpace;
  bump.wrapS = THREE.RepeatWrapping;
  bump.wrapT = THREE.RepeatWrapping;
  bump.anisotropy = maxAnisotropy;

  return { map, bump };
}

/**
 * Fine vertical ribbed knit bump texture for authentic hoodie/bomber cuffs and hems.
 */
export function createRibbedKnitBump(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  for (let x = 0; x < 128; x++) {
    const wave = Math.sin((x / 128) * Math.PI * 2 * 24) * 0.5 + 0.5;
    const v = Math.floor(92 + wave * 72);
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(x, 0, 1, 64);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 1);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

/**
 * Organic twisted loc / coiled hair grain bump texture.
 */
export function createHairGrainBump(maxAnisotropy: number): THREE.CanvasTexture {
  const rand = createSeededRand(404);
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 720; i++) {
    const v = Math.floor(94 + rand() * 68);
    ctx.strokeStyle = `rgb(${v},${v},${v})`;
    ctx.lineWidth = 1.5;
    const x = rand() * 128;
    const y = rand() * 128;
    ctx.beginPath();
    ctx.arc(x, y, 2.0 + rand() * 2.4, 0, Math.PI * 1.45);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2.5, 2.5);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

/**
 * Soft radial ground contact shadow disc beneath footwear.
 */
export function createFootShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 10, 64, 64, 58);
  grad.addColorStop(0, 'rgba(26, 18, 12, 0.58)');
  grad.addColorStop(0.55, 'rgba(26, 18, 12, 0.24)');
  grad.addColorStop(1, 'rgba(26, 18, 12, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
