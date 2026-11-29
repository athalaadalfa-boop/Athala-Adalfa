import * as THREE from 'three';
import type { CharacterCustomization } from './characterConfig';
import { CharacterRig } from './Customizer';
import {
  MULTIPLAYER_CONFIG,
  type HitZone,
  type PlayerTransformSnapshot,
  type RoomPlayerSnapshot,
} from './multiplayerProtocol';
import { clampDelta, createInitialPlayerState, damp, type PlayerState } from './physics';
import {
  createProceduralAnimState,
  stepProceduralAnimation,
  type ProceduralAnimState,
} from './proceduralAnimation';
import { buildProceduralM4A1, type M4A1ModelParts } from './WeaponM4A1';

export interface RemotePlayerHitboxMeta {
  playerId: string;
  username: string;
  hitbox: HitZone;
}

export interface RemotePlayerActor {
  id: string;
  username: string;
  customization: CharacterCustomization;
  hp: number;
  maxHp: number;
  isEliminated: boolean;
  isReloading: boolean;
  rig: CharacterRig;
  tpWeapon: M4A1ModelParts;
  muzzleFlashTimer: number;

  // Pre-allocated zero-GC interpolation state
  currentPos: THREE.Vector3;
  targetPos: THREE.Vector3;
  prevPos: THREE.Vector3;
  currentQuat: THREE.Quaternion;
  targetQuat: THREE.Quaternion;
  currentYaw: number;
  targetYaw: number;
  currentPitch: number;
  targetPitch: number;
  ragdollTiltX: number;
  ragdollTiltZ: number;

  // Pre-allocated locomotion state feeding CharacterRig.updateAnimation()
  synthPlayerState: PlayerState;
  synthAnimState: ProceduralAnimState;

  // 3D Floating Nametag Sprite + CanvasTexture
  nametagCanvas: HTMLCanvasElement;
  nametagCtx: CanvasRenderingContext2D | null;
  nametagTexture: THREE.CanvasTexture;
  nametagMaterial: THREE.SpriteMaterial;
  nametagSprite: THREE.Sprite;

  // Invisible explicit raycast hitbox meshes (`hitbox: "head"` and `hitbox: "body"`)
  headHitboxMesh: THREE.Mesh;
  bodyHitboxMesh: THREE.Mesh;
}

const _tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');

/**
 * Draws a crisp indie-styled 3D floating nametag (with optional compact HP bar when PvP is enabled)
 * onto the remote player's pre-allocated 256x80 canvas.
 */
function paintNametagCanvas(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D | null,
  username: string,
  hp: number,
  maxHp: number,
  pvpEnabled: boolean,
  isEliminated: boolean,
): void {
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  // Warm charcoal pill card with terracotta left accent bar
  const padX = 14;
  const boxY = pvpEnabled ? 8 : 18;
  const boxH = pvpEnabled ? 62 : 44;
  const boxW = w - padX * 2;

  ctx.fillStyle = isEliminated ? 'rgba(32, 22, 18, 0.65)' : 'rgba(42, 33, 26, 0.88)';
  ctx.fillRect(padX, boxY, boxW, boxH);

  ctx.strokeStyle = isEliminated ? 'rgba(239, 99, 81, 0.55)' : 'rgba(245, 231, 208, 0.25)';
  ctx.lineWidth = 2;
  ctx.strokeRect(padX, boxY, boxW, boxH);

  // Left accent bar
  ctx.fillStyle = isEliminated ? '#ef6351' : pvpEnabled ? '#d87c54' : '#8ea386';
  ctx.fillRect(padX, boxY, 5, boxH);

  // Username text
  ctx.font = '600 22px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = isEliminated ? '#bfa98e' : '#fbf5e8';
  const nameY = pvpEnabled ? boxY + 22 : boxY + boxH / 2;
  ctx.fillText(username.slice(0, 16), w / 2 + 2, nameY);

  // Compact HP bar when PvP is enabled
  if (pvpEnabled) {
    const barW = boxW - 28;
    const barH = 10;
    const barX = padX + 16;
    const barY = boxY + 42;
    const pct = Math.max(0, Math.min(1, hp / Math.max(1, maxHp)));

    ctx.fillStyle = 'rgba(20, 15, 11, 0.9)';
    ctx.fillRect(barX, barY, barW, barH);

    ctx.fillStyle =
      pct > 0.55 ? '#88b378' : pct > 0.25 ? '#f4b956' : '#ef6351';
    ctx.fillRect(barX, barY, Math.round(barW * pct), barH);

    ctx.strokeStyle = 'rgba(245, 231, 208, 0.22)';
    ctx.lineWidth = 1;
    ctx.strokeRect(barX, barY, barW, barH);
  }
}

/**
 * Manages all remote players in the 3D scene:
 * - Builds matching customized `CharacterRig` avatars with the M4A1 equipped
 * - Pre-allocates `THREE.Vector3` and `THREE.Quaternion` targets per remote player for zero-GC 60 Hz interpolation
 * - Renders 3D floating nametag `THREE.Sprite`s with live health bars when `pvpEnabled === true`
 * - Exposes tagged `hitbox: "head"` and `hitbox: "body"` meshes for zero-GC hitscan raycasting
 */
export class RemotePlayerManager {
  private readonly scene: THREE.Scene;
  private readonly maxAnisotropy: number;
  private readonly isSoftwareGl: boolean;
  private readonly actors = new Map<string, RemotePlayerActor>();
  private pvpEnabled = false;

  // Shared materials and geometries for remote M4A1s & invisible hitboxes
  private readonly sharedGeometries: THREE.BufferGeometry[] = [];
  private readonly sharedMaterials: THREE.Material[] = [];
  private readonly headHitboxGeo: THREE.BufferGeometry;
  private readonly bodyHitboxGeo: THREE.BufferGeometry;
  private readonly hitboxMat: THREE.MeshBasicMaterial;
  private readonly weaponMats: {
    gunmetalMat: THREE.MeshStandardMaterial;
    polymerMat: THREE.MeshStandardMaterial;
    wearMetalMat: THREE.MeshStandardMaterial;
    magMat: THREE.MeshStandardMaterial;
    brassMat: THREE.MeshStandardMaterial;
    opticGlassMat: THREE.MeshStandardMaterial;
    reticleMat: THREE.MeshBasicMaterial;
    muzzleFlashMat: THREE.MeshBasicMaterial;
  };

  // Flat pre-allocated array of active remote player hitbox meshes for zero-GC raycaster
  private readonly hitboxObjects: THREE.Object3D[] = [];
  private readonly hitboxMetaMap = new Map<THREE.Object3D, RemotePlayerHitboxMeta>();

  constructor(scene: THREE.Scene, maxAnisotropy: number, isSoftwareGl: boolean) {
    this.scene = scene;
    this.maxAnisotropy = maxAnisotropy;
    this.isSoftwareGl = isSoftwareGl;

    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      this.sharedGeometries.push(g);
      return g;
    };
    const trackMat = <T extends THREE.Material>(m: T): T => {
      this.sharedMaterials.push(m);
      return m;
    };

    // Generous, forgiving head & body hitbox volumes aligned with the 3P character rig
    this.headHitboxGeo = trackGeo(new THREE.SphereGeometry(0.21, 12, 10));
    this.bodyHitboxGeo = trackGeo(new THREE.CylinderGeometry(0.28, 0.27, 1.36, 12));
    this.hitboxMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xff0000,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      }),
    );

    this.weaponMats = {
      gunmetalMat: trackMat(
        new THREE.MeshStandardMaterial({ color: 0x333840, roughness: 0.46, metalness: 0.64 }),
      ),
      polymerMat: trackMat(
        new THREE.MeshStandardMaterial({ color: 0x1e2024, roughness: 0.78, metalness: 0.1 }),
      ),
      wearMetalMat: trackMat(
        new THREE.MeshStandardMaterial({ color: 0x555c66, roughness: 0.34, metalness: 0.78 }),
      ),
      magMat: trackMat(
        new THREE.MeshStandardMaterial({ color: 0x2b2f35, roughness: 0.58, metalness: 0.46 }),
      ),
      brassMat: trackMat(
        new THREE.MeshStandardMaterial({ color: 0xd4a652, roughness: 0.32, metalness: 0.85 }),
      ),
      opticGlassMat: trackMat(
        new THREE.MeshStandardMaterial({
          color: 0x99cbe8,
          roughness: 0.08,
          metalness: 0.2,
          transparent: true,
          opacity: 0.18,
          side: THREE.DoubleSide,
        }),
      ),
      reticleMat: trackMat(new THREE.MeshBasicMaterial({ color: 0xff3b2f })),
      muzzleFlashMat: trackMat(
        new THREE.MeshBasicMaterial({
          color: 0xffd27a,
          transparent: true,
          opacity: 0.92,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      ),
    };
  }

  public getHitboxObjects(): readonly THREE.Object3D[] {
    return this.hitboxObjects;
  }

  public getHitboxMeta(obj: THREE.Object3D): RemotePlayerHitboxMeta | undefined {
    return this.hitboxMetaMap.get(obj);
  }

  public getRemotePlayerCount(): number {
    return this.actors.size;
  }

  public setPvpEnabled(enabled: boolean): void {
    if (this.pvpEnabled === enabled) return;
    this.pvpEnabled = enabled;
    for (const actor of this.actors.values()) {
      this.refreshNametag(actor);
    }
  }

  public syncRoomPlayers(players: readonly RoomPlayerSnapshot[], selfId: string): void {
    const incomingIds = new Set<string>();
    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      if (p.id === selfId) continue;
      incomingIds.add(p.id);
      this.addOrUpdatePlayer(p);
    }

    for (const existingId of Array.from(this.actors.keys())) {
      if (!incomingIds.has(existingId)) {
        this.removePlayer(existingId);
      }
    }
  }

  public addOrUpdatePlayer(snapshot: RoomPlayerSnapshot): RemotePlayerActor {
    const existing = this.actors.get(snapshot.id);
    if (existing) {
      existing.username = snapshot.username;
      existing.hp = snapshot.hp;
      existing.maxHp = snapshot.maxHp;
      existing.isEliminated = snapshot.isEliminated;
      existing.isReloading = snapshot.transform.isReloading;
      existing.targetPos.set(snapshot.transform.x, snapshot.transform.y, snapshot.transform.z);
      existing.targetYaw = snapshot.transform.yaw;
      existing.targetPitch = snapshot.transform.pitch;
      _tmpEuler.set(0, snapshot.transform.yaw + Math.PI, 0, 'YXZ');
      existing.targetQuat.setFromEuler(_tmpEuler);
      existing.rig.applyCustomization(snapshot.customization);
      this.refreshNametag(existing);
      return existing;
    }

    const rig = new CharacterRig(snapshot.customization, this.maxAnisotropy);
    // Remote players always display their full 3rd-person body mesh (`upperBody3POnly = true`, `fpArmsRoot = false`)
    rig.setCameraMode('customize');
    rig.setVisible(true);

    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      this.sharedGeometries.push(g);
      return g;
    };
    const dummyPov = new THREE.Group();
    const tpWeapon = buildProceduralM4A1(this.weaponMats, trackGeo, false, !this.isSoftwareGl);
    rig.attachWeapon(dummyPov, tpWeapon.root);

    // 3D Floating Nametag Sprite above head
    const nametagCanvas = document.createElement('canvas');
    nametagCanvas.width = 256;
    nametagCanvas.height = 80;
    const nametagCtx = nametagCanvas.getContext('2d');
    const nametagTexture = new THREE.CanvasTexture(nametagCanvas);
    nametagTexture.colorSpace = THREE.SRGBColorSpace;
    const nametagMaterial = new THREE.SpriteMaterial({
      map: nametagTexture,
      transparent: true,
      depthTest: false,
    });
    const nametagSprite = new THREE.Sprite(nametagMaterial);
    nametagSprite.position.set(0, 2.08, 0);
    nametagSprite.scale.set(1.18, 0.37, 1);
    nametagSprite.renderOrder = 10;
    rig.root.add(nametagSprite);

    // Explicit invisible Head (`hitbox: "head"`) and Body (`hitbox: "body"`) raycast meshes
    const headHitboxMesh = new THREE.Mesh(this.headHitboxGeo, this.hitboxMat);
    headHitboxMesh.position.set(0, 1.62, 0);
    headHitboxMesh.userData.hitbox = 'head';
    headHitboxMesh.userData.playerId = snapshot.id;
    rig.root.add(headHitboxMesh);

    const bodyHitboxMesh = new THREE.Mesh(this.bodyHitboxGeo, this.hitboxMat);
    bodyHitboxMesh.position.set(0, 0.76, 0);
    bodyHitboxMesh.userData.hitbox = 'body';
    bodyHitboxMesh.userData.playerId = snapshot.id;
    rig.root.add(bodyHitboxMesh);

    const currentPos = new THREE.Vector3(
      snapshot.transform.x,
      snapshot.transform.y,
      snapshot.transform.z,
    );
    const targetPos = currentPos.clone();
    const prevPos = currentPos.clone();

    _tmpEuler.set(0, snapshot.transform.yaw + Math.PI, 0, 'YXZ');
    const currentQuat = new THREE.Quaternion().setFromEuler(_tmpEuler);
    const targetQuat = currentQuat.clone();

    const synthPlayerState = createInitialPlayerState(
      snapshot.transform.x,
      snapshot.transform.y,
      snapshot.transform.z,
      snapshot.transform.yaw,
      snapshot.transform.pitch,
    );
    const synthAnimState = createProceduralAnimState();

    const actor: RemotePlayerActor = {
      id: snapshot.id,
      username: snapshot.username,
      customization: snapshot.customization,
      hp: snapshot.hp,
      maxHp: snapshot.maxHp,
      isEliminated: snapshot.isEliminated,
      isReloading: snapshot.transform.isReloading,
      rig,
      tpWeapon,
      muzzleFlashTimer: 0,
      currentPos,
      targetPos,
      prevPos,
      currentQuat,
      targetQuat,
      currentYaw: snapshot.transform.yaw,
      targetYaw: snapshot.transform.yaw,
      currentPitch: snapshot.transform.pitch,
      targetPitch: snapshot.transform.pitch,
      ragdollTiltX: 0,
      ragdollTiltZ: 0,
      synthPlayerState,
      synthAnimState,
      nametagCanvas,
      nametagCtx,
      nametagTexture,
      nametagMaterial,
      nametagSprite,
      headHitboxMesh,
      bodyHitboxMesh,
    };

    this.refreshNametag(actor);
    this.scene.add(rig.root);
    this.actors.set(snapshot.id, actor);

    this.hitboxObjects.push(headHitboxMesh, bodyHitboxMesh);
    this.hitboxMetaMap.set(headHitboxMesh, {
      playerId: snapshot.id,
      username: snapshot.username,
      hitbox: 'head',
    });
    this.hitboxMetaMap.set(bodyHitboxMesh, {
      playerId: snapshot.id,
      username: snapshot.username,
      hitbox: 'body',
    });

    return actor;
  }

  public removePlayer(playerId: string): void {
    const actor = this.actors.get(playerId);
    if (!actor) return;

    this.scene.remove(actor.rig.root);
    this.hitboxMetaMap.delete(actor.headHitboxMesh);
    this.hitboxMetaMap.delete(actor.bodyHitboxMesh);

    const hIdx = this.hitboxObjects.indexOf(actor.headHitboxMesh);
    if (hIdx !== -1) this.hitboxObjects.splice(hIdx, 1);
    const bIdx = this.hitboxObjects.indexOf(actor.bodyHitboxMesh);
    if (bIdx !== -1) this.hitboxObjects.splice(bIdx, 1);

    actor.nametagTexture.dispose();
    actor.nametagMaterial.dispose();
    actor.rig.dispose();
    this.actors.delete(playerId);
  }

  public clearAll(): void {
    for (const id of Array.from(this.actors.keys())) {
      this.removePlayer(id);
    }
  }

  public updateRemoteTransform(playerId: string, transform: PlayerTransformSnapshot): void {
    const actor = this.actors.get(playerId);
    if (!actor) return;

    actor.targetPos.set(transform.x, transform.y, transform.z);
    actor.targetYaw = transform.yaw;
    actor.targetPitch = transform.pitch;
    actor.isReloading = transform.isReloading;
    actor.synthPlayerState.isCrouching = transform.isCrouching;
    _tmpEuler.set(0, transform.yaw + Math.PI, 0, 'YXZ');
    actor.targetQuat.setFromEuler(_tmpEuler);
  }

  public updateRemoteCustomization(
    playerId: string,
    customization: CharacterCustomization,
  ): void {
    const actor = this.actors.get(playerId);
    if (!actor) return;
    actor.customization = customization;
    actor.rig.applyCustomization(customization);
  }

  public triggerRemoteShoot(playerId: string): RemotePlayerActor | undefined {
    const actor = this.actors.get(playerId);
    if (!actor || actor.isEliminated) return undefined;
    actor.muzzleFlashTimer = 0.055;
    actor.tpWeapon.muzzleFlashGroup.visible = true;
    actor.tpWeapon.muzzleFlashGroup.rotation.z = Math.random() * Math.PI * 2;
    return actor;
  }

  public updateRemoteHealth(
    playerId: string,
    hp: number,
    isEliminated: boolean,
    respawnTransform?: PlayerTransformSnapshot,
  ): void {
    const actor = this.actors.get(playerId);
    if (!actor) return;
    actor.hp = Math.max(0, Math.min(MULTIPLAYER_CONFIG.MAX_HP, hp));
    actor.isEliminated = isEliminated;

    if (respawnTransform) {
      actor.currentPos.set(respawnTransform.x, respawnTransform.y, respawnTransform.z);
      actor.targetPos.copy(actor.currentPos);
      actor.prevPos.copy(actor.currentPos);
      actor.currentYaw = respawnTransform.yaw;
      actor.targetYaw = respawnTransform.yaw;
      actor.ragdollTiltX = 0;
      actor.ragdollTiltZ = 0;
    }

    this.refreshNametag(actor);
  }

  private refreshNametag(actor: RemotePlayerActor): void {
    paintNametagCanvas(
      actor.nametagCanvas,
      actor.nametagCtx,
      actor.username,
      actor.hp,
      actor.maxHp,
      this.pvpEnabled,
      actor.isEliminated,
    );
    actor.nametagTexture.needsUpdate = true;
  }

  /**
   * Zero-GC 60 Hz update loop smoothly interpolating remote positions, quaternions,
   * locomotion stride animations, crouch posture, muzzle flashes, and elimination ragdoll tilt.
   */
  public update(rawDt: number, elapsedTime: number): void {
    const dt = clampDelta(rawDt);
    if (dt <= 0) return;

    const posAlpha = 1 - Math.exp(-14.0 * dt);
    const rotAlpha = 1 - Math.exp(-16.0 * dt);

    for (const actor of this.actors.values()) {
      actor.prevPos.copy(actor.currentPos);
      actor.currentPos.lerp(actor.targetPos, posAlpha);
      actor.currentQuat.slerp(actor.targetQuat, rotAlpha);
      actor.currentYaw = damp(actor.currentYaw, actor.targetYaw, 15.0, dt);
      actor.currentPitch = damp(actor.currentPitch, actor.targetPitch, 15.0, dt);

      // Estimate horizontal velocity for procedural leg/arm stride oscillators
      const vx = (actor.currentPos.x - actor.prevPos.x) / dt;
      const vz = (actor.currentPos.z - actor.prevPos.z) / dt;
      const speed = Math.hypot(vx, vz);

      const ps = actor.synthPlayerState;
      ps.x = actor.currentPos.x;
      ps.y = actor.currentPos.y;
      ps.z = actor.currentPos.z;
      ps.vx = vx;
      ps.vz = vz;
      ps.yaw = actor.currentYaw;
      ps.pitch = actor.currentPitch;
      ps.isSprinting = speed > 5.8;
      ps.isGrounded = true;

      stepProceduralAnimation(actor.synthAnimState, ps, dt, false, false, 0);

      // Advance base 3rd-person character rig pose & M4A1 IK
      actor.rig.updateAnimation(dt, elapsedTime, ps, 0, actor.synthAnimState);

      // Apply smooth interpolated position & quaternion + remote leg stride
      actor.rig.root.position.copy(actor.currentPos);
      actor.rig.root.quaternion.copy(actor.currentQuat);

      // Crouch lowers nametag & hitboxes cleanly
      const crouchOffset = ps.isCrouching ? -0.26 : 0;
      actor.nametagSprite.position.y = 2.08 + crouchOffset;
      actor.headHitboxMesh.position.y = 1.62 + crouchOffset;
      actor.bodyHitboxMesh.position.y = 0.76 + crouchOffset * 0.5;

      // Elimination ragdoll tilt & sink
      if (actor.isEliminated) {
        actor.ragdollTiltX = damp(actor.ragdollTiltX, -1.32, 9.0, dt);
        actor.ragdollTiltZ = damp(actor.ragdollTiltZ, 0.25, 9.0, dt);
        actor.rig.root.rotation.x = actor.ragdollTiltX;
        actor.rig.root.rotation.z = actor.ragdollTiltZ;
        actor.rig.root.position.y = actor.currentPos.y - 0.35;
      } else {
        actor.ragdollTiltX = damp(actor.ragdollTiltX, 0, 12.0, dt);
        actor.ragdollTiltZ = damp(actor.ragdollTiltZ, 0, 12.0, dt);
      }

      // Remote muzzle flash timer
      if (actor.muzzleFlashTimer > 0) {
        actor.muzzleFlashTimer = Math.max(0, actor.muzzleFlashTimer - dt);
        actor.tpWeapon.muzzleFlashGroup.visible = actor.muzzleFlashTimer > 0;
      } else if (actor.tpWeapon.muzzleFlashGroup.visible) {
        actor.tpWeapon.muzzleFlashGroup.visible = false;
      }
    }
  }

  public dispose(): void {
    this.clearAll();
    for (const g of this.sharedGeometries) g.dispose();
    for (const m of this.sharedMaterials) m.dispose();
  }
}
