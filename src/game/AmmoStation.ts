import * as THREE from 'three';
import { damp, type AABB } from './physics';

export const AMMO_STATION_RADIUS = 2.5;
export const AMMO_STATION_RADIUS_SQ = AMMO_STATION_RADIUS * AMMO_STATION_RADIUS;

export type AmmoStationPromptState = 'hidden' | 'refill' | 'full';

export interface AmmoStationProximityResult {
  inRange: boolean;
  promptState: AmmoStationPromptState;
  distSq: number;
}

/**
 * Pure, zero-GC squared-distance proximity check for the in-world Ammo Refill Station.
 * Compares 3D player torso center against station center using exact `distSq <= 2.5^2`.
 */
export function evaluateAmmoStationProximity(
  px: number,
  py: number,
  pz: number,
  sx: number,
  sy: number,
  sz: number,
  reserveAmmo: number,
  maxReserve: number,
): AmmoStationProximityResult {
  const dx = px - sx;
  const dy = py - sy;
  const dz = pz - sz;
  const distSq = dx * dx + dy * dy + dz * dz;
  const inRange = distSq <= AMMO_STATION_RADIUS_SQ;
  const promptState: AmmoStationPromptState = !inRange
    ? 'hidden'
    : reserveAmmo < maxReserve
      ? 'refill'
      : 'full';
  return { inRange, promptState, distSq };
}

/**
 * Procedural golden-hour tactical Ammo Refill Station:
 * Warm slatted cedar supply table, stacked olive/gunmetal 5.56mm ammo cans,
 * spare curved STANAG magazine tray, brushed bronze corner hardware,
 * soft proximity floor ring, and a cozy amber emissive status lamp + unshadowed PointLight.
 */
export class AmmoStation {
  public readonly group = new THREE.Group();
  public readonly interactionCenter = new THREE.Vector3();
  public readonly collider: AABB;

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  private readonly lampMat: THREE.MeshStandardMaterial;
  private readonly lampLight: THREE.PointLight;
  private readonly ringMat: THREE.MeshBasicMaterial;
  private readonly lidPivot = new THREE.Group();

  private refillPulse = 0;
  private ringAlpha = 0;
  private lidLift = 0;

  constructor(
    x: number,
    y: number,
    z: number,
    rotationY: number,
    woodDeckMat: THREE.Material,
    darkCedarMat: THREE.Material,
    brushedBronzeMat: THREE.Material,
    isSoftwareGl: boolean,
  ) {
    this.group.position.set(x, y, z);
    this.group.rotation.y = rotationY;
    // Measure proximity at player waist/chest height on the same floor elevation
    this.interactionCenter.set(x, y + 0.85, z);

    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      this.geometries.push(g);
      return g;
    };
    const trackMat = <T extends THREE.Material>(m: T): T => {
      this.materials.push(m);
      return m;
    };

    const oliveCanMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x526149,
        roughness: 0.72,
        metalness: 0.34,
      }),
    );

    const charcoalCanMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x32373c,
        roughness: 0.64,
        metalness: 0.48,
      }),
    );

    const stencilStripeMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd99b52,
        roughness: 0.78,
        metalness: 0.08,
      }),
    );

    const brassMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xcfa356,
        roughness: 0.34,
        metalness: 0.82,
      }),
    );

    const terracottaTrimMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc86d4a,
        roughness: 0.76,
        metalness: 0.04,
      }),
    );

    this.lampMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffe4b3,
        emissive: 0xffa84c,
        emissiveIntensity: 1.5,
        roughness: 0.25,
        metalness: 0.05,
      }),
    );

    // 1. Sturdy Timber Supply Crate / Workbench (1.36m W x 0.84m H x 0.76m D)
    const tableW = 1.36;
    const tableH = 0.82;
    const tableD = 0.74;

    const crateCore = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(tableW - 0.08, tableH - 0.1, tableD - 0.08)),
      woodDeckMat,
    );
    crateCore.position.y = tableH * 0.5;
    crateCore.castShadow = !isSoftwareGl;
    crateCore.receiveShadow = true;
    this.group.add(crateCore);

    // Top plank slab + terracotta supply stripe
    const topSlab = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(tableW + 0.06, 0.08, tableD + 0.06)),
      darkCedarMat,
    );
    topSlab.position.y = tableH;
    topSlab.castShadow = !isSoftwareGl;
    topSlab.receiveShadow = true;
    this.group.add(topSlab);

    const frontBanner = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(tableW - 0.22, 0.14, 0.03)),
      terracottaTrimMat,
    );
    frontBanner.position.set(0, tableH * 0.52, tableD * 0.5 - 0.02);
    this.group.add(frontBanner);

    // Bottom plinth & 4 corner bronze reinforcements + front crate latches
    const bottomSkirt = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(tableW + 0.02, 0.09, tableD + 0.02)),
      darkCedarMat,
    );
    bottomSkirt.position.y = 0.045;
    bottomSkirt.receiveShadow = true;
    this.group.add(bottomSkirt);

    const cornerGeo = trackGeo(new THREE.BoxGeometry(0.11, tableH + 0.02, 0.11));
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const corner = new THREE.Mesh(cornerGeo, brushedBronzeMat);
        corner.position.set(sx * (tableW * 0.5 - 0.03), tableH * 0.5, sz * (tableD * 0.5 - 0.03));
        corner.castShadow = !isSoftwareGl;
        this.group.add(corner);
      }
    }

    const latchGeo = trackGeo(new THREE.BoxGeometry(0.08, 0.14, 0.035));
    for (const lx of [-0.38, 0.38]) {
      const latch = new THREE.Mesh(latchGeo, brushedBronzeMat);
      latch.position.set(lx, tableH - 0.08, tableD * 0.5);
      this.group.add(latch);
    }

    // 2. Stacked Matte Olive & Charcoal 5.56mm Steel Ammo Cans
    const buildAmmoCan = (
      cx: number,
      cy: number,
      cz: number,
      ry: number,
      mat: THREE.Material,
      hinged = false,
    ) => {
      const can = new THREE.Group();
      can.position.set(cx, cy, cz);
      can.rotation.y = ry;

      const body = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.36, 0.22, 0.19)), mat);
      body.position.y = 0.11;
      body.castShadow = !isSoftwareGl;
      body.receiveShadow = true;
      can.add(body);

      const stripe = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.24, 0.045, 0.196)),
        stencilStripeMat,
      );
      stripe.position.y = 0.12;
      can.add(stripe);

      const lid = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.38, 0.038, 0.21)), mat);
      const handle = new THREE.Mesh(
        trackGeo(new THREE.TorusGeometry(0.045, 0.008, 6, 12, Math.PI)),
        brushedBronzeMat,
      );
      handle.position.set(0, 0.02, 0);

      if (hinged) {
        this.lidPivot.position.set(0, 0.22, -0.095);
        lid.position.set(0, 0.015, 0.095);
        handle.position.set(0, 0.035, 0.095);
        this.lidPivot.add(lid, handle);
        can.add(this.lidPivot);

        // Gleaming brass rounds visible inside when lid lifts on resupply
        const roundGeo = trackGeo(new THREE.CylinderGeometry(0.011, 0.011, 0.07, 8));
        for (let r = -2; r <= 2; r++) {
          const round = new THREE.Mesh(roundGeo, brassMat);
          round.position.set(r * 0.045, 0.2, 0);
          can.add(round);
        }
      } else {
        lid.position.y = 0.23;
        handle.position.y = 0.25;
        can.add(lid, handle);
      }

      this.group.add(can);
    };

    const topY = tableH + 0.04;
    buildAmmoCan(-0.34, topY, -0.08, 0.08, oliveCanMat, false);
    buildAmmoCan(-0.32, topY + 0.245, -0.09, -0.14, charcoalCanMat, false);
    buildAmmoCan(0.06, topY, 0.06, -0.06, oliveCanMat, true);

    // 3. Spare Curved STANAG Magazine Tray on Right Side of Table
    const trayBase = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.34, 0.04, 0.3)),
      darkCedarMat,
    );
    trayBase.position.set(0.42, topY + 0.02, 0.04);
    this.group.add(trayBase);

    const magGeo = trackGeo(new THREE.BoxGeometry(0.032, 0.145, 0.068));
    const roundStripGeo = trackGeo(new THREE.BoxGeometry(0.022, 0.016, 0.056));
    for (let i = 0; i < 3; i++) {
      const mag = new THREE.Mesh(magGeo, charcoalCanMat);
      mag.position.set(0.33 + i * 0.09, topY + 0.06, 0.04);
      mag.rotation.set(0.18, 0.15 - i * 0.08, 1.38);
      mag.castShadow = !isSoftwareGl;
      this.group.add(mag);

      const brassTip = new THREE.Mesh(roundStripGeo, brassMat);
      brassTip.position.set(0.33 + i * 0.09 - 0.068, topY + 0.072, 0.04);
      brassTip.rotation.copy(mag.rotation);
      this.group.add(brassTip);
    }

    // 4. Warm Golden-Amber Emissive Status Beacon Lamp + Soft Unshadowed PointLight
    const lampPost = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.028, 0.042, 0.24, 10)),
      brushedBronzeMat,
    );
    lampPost.position.set(-0.56, topY + 0.12, 0.22);
    this.group.add(lampPost);

    const lampGlobe = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.056, 0.056, 0.13, 14)),
      this.lampMat,
    );
    lampGlobe.position.set(-0.56, topY + 0.28, 0.22);
    this.group.add(lampGlobe);

    const lampCap = new THREE.Mesh(
      trackGeo(new THREE.ConeGeometry(0.075, 0.065, 12)),
      brushedBronzeMat,
    );
    lampCap.position.set(-0.56, topY + 0.37, 0.22);
    this.group.add(lampCap);

    this.lampLight = new THREE.PointLight(0xffb45c, isSoftwareGl ? 0.65 : 1.05, 4.6, 2.0);
    this.lampLight.position.set(-0.56, topY + 0.32, 0.22);
    this.group.add(this.lampLight);

    // 5. Subtle Warm Floor Proximity Ring (only glows softly when player approaches within 2.5m)
    this.ringMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xf2b578,
        transparent: true,
        opacity: 0.0,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    const floorRing = new THREE.Mesh(
      trackGeo(new THREE.RingGeometry(0.95, 1.04, 32)),
      this.ringMat,
    );
    floorRing.rotation.x = -Math.PI / 2;
    floorRing.position.set(0, 0.022, 0);
    this.group.add(floorRing);

    // Conservative axis-aligned bounding box covering the rotated crate footprint
    const cosR = Math.abs(Math.cos(rotationY));
    const sinR = Math.abs(Math.sin(rotationY));
    const halfW = (tableW * cosR + tableD * sinR) * 0.5 + 0.05;
    const halfD = (tableW * sinR + tableD * cosR) * 0.5 + 0.05;
    this.collider = {
      minX: x - halfW,
      maxX: x + halfW,
      minY: y,
      maxY: y + tableH + 0.32,
      minZ: z - halfD,
      maxZ: z + halfD,
      surface: 'wood',
    };
  }

  public triggerRefillPulse(): void {
    this.refillPulse = 1.0;
    this.lidLift = 0.72;
  }

  public update(dt: number, elapsedTime: number, isNear: boolean, reserveFull: boolean): void {
    this.refillPulse = damp(this.refillPulse, 0, 4.2, dt);
    this.lidLift = damp(this.lidLift, 0, 5.5, dt);
    this.lidPivot.rotation.x = -this.lidLift;

    const targetRingAlpha = isNear ? (reserveFull ? 0.28 : 0.62) : 0.0;
    this.ringAlpha = damp(this.ringAlpha, targetRingAlpha, 9.0, dt);
    this.ringMat.opacity = this.ringAlpha;

    const breathe = Math.sin(elapsedTime * 2.6) * 0.14;
    const baseEmissive = reserveFull ? 0.9 : 1.55 + breathe;
    const totalEmissive = baseEmissive + this.refillPulse * 2.2;
    this.lampMat.emissiveIntensity = totalEmissive;
    this.lampLight.intensity = 0.75 + (totalEmissive - 0.9) * 0.55;
  }

  public dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
  }
}
