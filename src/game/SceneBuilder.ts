import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { AmmoStation } from './AmmoStation';
import { AmbientParticleSystem } from './AmbientParticles';
import type { SceneInteractable } from './InteractionSystem';
import { damp, type AABB, type RampVolume } from './physics';
import { createProceduralTextures, ProceduralTextureBundle } from './textures';
import type { ShootableTarget } from './WeaponM4A1';

export interface BuiltRangeScene {
  scene: THREE.Scene;
  colliders: AABB[];
  ramps: RampVolume[];
  interactables: SceneInteractable[];
  shootableTargets: ShootableTarget[];
  bulletBlockers: THREE.Object3D[];
  ammoStation: AmmoStation;
  particles: AmbientParticleSystem;
  spawnPoint: { x: number; y: number; z: number; yaw: number; pitch: number };
  updateAmbient: (elapsedTime: number, dt: number) => void;
  dispose: () => void;
}

function createSkyDome(): { mesh: THREE.Mesh; geometry: THREE.SphereGeometry; material: THREE.ShaderMaterial } {
  const geometry = new THREE.SphereGeometry(220, 32, 20);
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uZenithColor: { value: new THREE.Color(0x76a8d6) },
      uMidSkyColor: { value: new THREE.Color(0xc9dceb) },
      uHorizonColor: { value: new THREE.Color(0xf2d7b6) },
      uSunColor: { value: new THREE.Color(0xfff1d2) },
      uSunDir: { value: new THREE.Vector3(0.54, 0.56, 0.62).normalize() },
    },
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uZenithColor;
      uniform vec3 uMidSkyColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uSunColor;
      uniform vec3 uSunDir;
      varying vec3 vWorldDir;
      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = clamp(dir.y, 0.0, 1.0);
        vec3 col = mix(uHorizonColor, uMidSkyColor, smoothstep(0.0, 0.28, h));
        col = mix(col, uZenithColor, smoothstep(0.24, 0.85, h));

        float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
        float sunGlow = pow(sunDot, 10.0) * 0.34 + pow(sunDot, 160.0) * 0.9;
        col += uSunColor * sunGlow;

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return { mesh, geometry, material };
}

export function buildShootingRangeScene(
  renderer: THREE.WebGLRenderer,
  isSoftwareGl: boolean,
): BuiltRangeScene {
  const scene = new THREE.Scene();
  const horizonHex = 0xf0d6b8;
  scene.background = new THREE.Color(horizonHex);
  scene.fog = new THREE.FogExp2(horizonHex, 0.0078);

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  // Studio Environment Map (PMREM RoomEnvironment) on every device for cohesive PBR response
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  const envRenderTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = envRenderTarget.texture;
  scene.environmentIntensity = 0.42;
  pmremGenerator.dispose();

  // Procedural textures
  const maxAniso = isSoftwareGl ? 1 : Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const textures: ProceduralTextureBundle = createProceduralTextures(maxAniso);

  // Sky dome
  const sky = createSkyDome();
  trackGeo(sky.geometry);
  trackMat(sky.material);
  scene.add(sky.mesh);

  // =========================================================================
  // LIGHTING: Cozy Golden-Hour Directional + Pastel Sky/Terracotta Hemisphere
  // =========================================================================
  const hemiLight = new THREE.HemisphereLight(0x9fc6eb, 0xd4a47c, 0.84);
  hemiLight.position.set(0, 40, 0);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xffc082, 2.2);
  sunLight.position.set(32, 20, 24);
  sunLight.target.position.set(0, 0, -2);
  scene.add(sunLight.target);
  if (!isSoftwareGl) {
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(2048, 2048);
    sunLight.shadow.camera.near = 6;
    sunLight.shadow.camera.far = 104;
    const d = 35;
    sunLight.shadow.camera.left = -d;
    sunLight.shadow.camera.right = d;
    sunLight.shadow.camera.top = d;
    sunLight.shadow.camera.bottom = -d;
    sunLight.shadow.bias = -0.0005;
    sunLight.shadow.normalBias = 0.025;
    sunLight.shadow.radius = 3;
  }
  scene.add(sunLight);

  // Subtle cool opposite-side sky rim fill (unshadowed)
  const fillLight = new THREE.DirectionalLight(0x9ec1e6, 0.28);
  fillLight.position.set(-24, 15, -22);
  scene.add(fillLight);

  // =========================================================================
  // SHARED MATTE PBR MATERIALS (Warm Concrete, Light Wood, Sage, Terracotta)
  // =========================================================================
  const concreteFloorMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: textures.concreteMap,
      bumpMap: textures.concreteBump,
      bumpScale: 0.018,
      roughness: 0.9,
      metalness: 0.02,
    }),
  );

  const concreteTrimMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xd5cbb9,
      roughness: 0.88,
      metalness: 0.04,
    }),
  );

  const stuccoWallMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: textures.stuccoMap,
      roughness: 0.92,
      metalness: 0.0,
    }),
  );

  const woodDeckMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: textures.woodMap,
      bumpMap: textures.woodBump,
      bumpScale: 0.02,
      roughness: 0.78,
      metalness: 0.02,
    }),
  );

  const lightTimberMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xc99c6d,
      roughness: 0.76,
      metalness: 0.03,
    }),
  );

  const darkCedarMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x8f6644,
      roughness: 0.8,
      metalness: 0.04,
    }),
  );

  const terracottaMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: textures.terracottaMap,
      bumpMap: textures.terracottaBump,
      bumpScale: 0.015,
      roughness: 0.84,
      metalness: 0.02,
    }),
  );

  const terracottaAccentMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xc86d4a,
      roughness: 0.8,
      metalness: 0.03,
    }),
  );

  const sageMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x798f79,
      roughness: 0.84,
      metalness: 0.04,
    }),
  );

  const deepSageFoliageMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x5c755d,
      roughness: 0.88,
      metalness: 0.0,
    }),
  );

  const oliveLeafMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x849c79,
      roughness: 0.86,
      metalness: 0.0,
    }),
  );

  const brushedBronzeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x6c5e52,
      roughness: 0.36,
      metalness: 0.68,
    }),
  );

  const lanternGlowMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffe8bf,
      emissive: 0xffb96b,
      emissiveIntensity: 1.35,
      roughness: 0.35,
      metalness: 0.0,
    }),
  );

  const paintLineMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xf4ead7,
      roughness: 0.9,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );

  const firingLineMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xc96f4b,
      roughness: 0.86,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );

  const targetFaceMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: textures.bullseyeTargetMap,
      roughness: 0.85,
      metalness: 0.0,
    }),
  );

  const dummyBodyMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: textures.dummyBodyMap,
      roughness: 0.82,
      metalness: 0.0,
    }),
  );

  const contactShadowMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: textures.contactShadowMap,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
  );

  const sandbagMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xb9a88c,
      roughness: 0.94,
      metalness: 0.0,
    }),
  );

  const meadowMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x9aa57d,
      roughness: 0.94,
      metalness: 0.0,
    }),
  );

  const distantHillMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x8b9b7d,
      roughness: 0.95,
      metalness: 0.0,
    }),
  );

  const colliders: AABB[] = [];
  const ramps: RampVolume[] = [];
  const interactables: SceneInteractable[] = [];
  const shootableTargets: ShootableTarget[] = [];
  const bulletBlockers: THREE.Object3D[] = [];
  const swayProps: Array<{ obj: THREE.Object3D; baseRotZ: number; phase: number; amp: number }> = [];
  const animatedClosures: Array<(dt: number, elapsedTime: number) => void> = [];

  // Shared invisible raycast proxy material (never drawn, zero render cost)
  const hitProxyMat = trackMat(
    new THREE.MeshBasicMaterial({
      visible: false,
    }),
  );

  const createFocusHighlightRing = (radius: number): THREE.Mesh => {
    const mat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xffd79e,
        transparent: true,
        opacity: 0.0,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    const ring = new THREE.Mesh(
      trackGeo(new THREE.RingGeometry(radius * 0.78, radius, 24)),
      mat,
    );
    ring.rotation.x = -Math.PI / 2;
    return ring;
  };

  const addBoxCollider = (
    cx: number,
    cy: number,
    cz: number,
    w: number,
    h: number,
    d: number,
    surface: 'concrete' | 'wood' = 'concrete',
  ) => {
    colliders.push({
      minX: cx - w * 0.5,
      maxX: cx + w * 0.5,
      minY: cy - h * 0.5,
      maxY: cy + h * 0.5,
      minZ: cz - d * 0.5,
      maxZ: cz + d * 0.5,
      surface,
    });
  };

  const addStaticBox = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    options?: {
      collide?: boolean;
      surface?: 'concrete' | 'wood';
      castShadow?: boolean;
      receiveShadow?: boolean;
    },
  ): THREE.Mesh => {
    const geo = trackGeo(new THREE.BoxGeometry(w, h, d));
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = options?.castShadow ?? true;
    mesh.receiveShadow = options?.receiveShadow ?? true;
    scene.add(mesh);
    if (options?.collide) {
      addBoxCollider(x, y, z, w, h, d, options.surface ?? 'concrete');
      bulletBlockers.push(mesh);
    }
    return mesh;
  };

  const sharedShadowDiscGeo = trackGeo(new THREE.PlaneGeometry(1, 1));
  const addContactShadow = (x: number, y: number, z: number, scaleX: number, scaleZ = scaleX) => {
    const disc = new THREE.Mesh(sharedShadowDiscGeo, contactShadowMat);
    disc.rotation.x = -Math.PI / 2;
    disc.position.set(x, y + 0.015, z);
    disc.scale.set(scaleX, scaleZ, 1);
    scene.add(disc);
  };

  // =========================================================================
  // 1. COURTYARD FLOOR (40m x 50m) & SURROUNDING HILLSIDE HORIZON
  // =========================================================================
  const floorGeo = trackGeo(new THREE.PlaneGeometry(40, 50));
  const floorMesh = new THREE.Mesh(floorGeo, concreteFloorMat);
  floorMesh.rotation.x = -Math.PI / 2;
  floorMesh.position.set(0, 0, 0);
  floorMesh.receiveShadow = true;
  scene.add(floorMesh);

  // Subtle decorative terracotta inlay border framing the shooting range lanes
  const borderStripW = trackGeo(new THREE.PlaneGeometry(0.45, 42));
  for (const bx of [-16.5, 16.5]) {
    const strip = new THREE.Mesh(borderStripW, terracottaAccentMat);
    strip.rotation.x = -Math.PI / 2;
    strip.position.set(bx, 0.02, -3);
    strip.receiveShadow = true;
    scene.add(strip);
  }

  // Firing Line at Z = +12m
  const firingLineGeo = trackGeo(new THREE.PlaneGeometry(33.4, 0.36));
  const firingLine = new THREE.Mesh(firingLineGeo, firingLineMat);
  firingLine.rotation.x = -Math.PI / 2;
  firingLine.position.set(0, 0.022, 12.0);
  firingLine.receiveShadow = true;
  scene.add(firingLine);

  // Painted range lane dividers (4 clean aiming lanes)
  const laneLineGeo = trackGeo(new THREE.PlaneGeometry(0.1, 31));
  for (const lx of [-10, -3.33, 3.33, 10]) {
    const line = new THREE.Mesh(laneLineGeo, paintLineMat);
    line.rotation.x = -Math.PI / 2;
    line.position.set(lx, 0.02, -3.8);
    line.receiveShadow = true;
    scene.add(line);
  }

  // Surrounding sunlit meadow ground plane extending into fog
  const outerGroundGeo = trackGeo(new THREE.PlaneGeometry(280, 280));
  const outerGround = new THREE.Mesh(outerGroundGeo, meadowMat);
  outerGround.rotation.x = -Math.PI / 2;
  outerGround.position.set(0, -0.18, 0);
  outerGround.receiveShadow = true;
  scene.add(outerGround);

  // Gentle rolling sunlit hills outside the perimeter walls
  const hillGeo = trackGeo(new THREE.SphereGeometry(1, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.5));
  const hillPlacements: Array<[number, number, number, number, number]> = [
    [-62, -48, 38, 12, 26],
    [0, -72, 54, 15, 28],
    [66, -42, 42, 13, 30],
    [-68, 18, 32, 9.5, 36],
    [70, 20, 34, 10.5, 34],
    [-38, 66, 46, 11, 24],
    [40, 68, 44, 12, 26],
  ];
  for (const [hx, hz, sx, sy, sz] of hillPlacements) {
    const hill = new THREE.Mesh(hillGeo, distantHillMat);
    hill.position.set(hx, -0.5, hz);
    hill.scale.set(sx, sy, sz);
    scene.add(hill);
  }

  // Instanced stylized Mediterranean cypress trees outside the courtyard walls
  const cypressCount = 34;
  const trunkGeo = trackGeo(new THREE.CylinderGeometry(0.22, 0.34, 3.2, 8));
  const canopyGeo = trackGeo(new THREE.ConeGeometry(1.55, 7.6, 10));
  const trunkInst = new THREE.InstancedMesh(trunkGeo, darkCedarMat, cypressCount);
  const canopyInst = new THREE.InstancedMesh(canopyGeo, deepSageFoliageMat, cypressCount);
  const dummyObj = new THREE.Object3D();
  const tintColor = new THREE.Color();

  for (let i = 0; i < cypressCount; i++) {
    const angle = (i / cypressCount) * Math.PI * 2 + 0.14;
    const ringRadiusX = 30 + ((i * 19) % 24);
    const ringRadiusZ = 34 + ((i * 23) % 22);
    const tx = Math.cos(angle) * ringRadiusX;
    const tz = Math.sin(angle) * ringRadiusZ;
    const scale = 0.85 + ((i * 7) % 10) * 0.045;

    dummyObj.position.set(tx, 1.4 * scale, tz);
    dummyObj.rotation.set(0, i * 0.7, 0);
    dummyObj.scale.set(scale, scale, scale);
    dummyObj.updateMatrix();
    trunkInst.setMatrixAt(i, dummyObj.matrix);

    dummyObj.position.set(tx, 5.4 * scale, tz);
    dummyObj.scale.set(scale * (0.9 + (i % 3) * 0.08), scale * 1.08, scale * (0.9 + (i % 3) * 0.08));
    dummyObj.updateMatrix();
    canopyInst.setMatrixAt(i, dummyObj.matrix);

    tintColor.setHex(i % 2 === 0 ? 0x5c755d : 0x6b8466);
    canopyInst.setColorAt(i, tintColor);
  }
  trunkInst.instanceMatrix.needsUpdate = true;
  canopyInst.instanceMatrix.needsUpdate = true;
  if (canopyInst.instanceColor) canopyInst.instanceColor.needsUpdate = true;
  trunkInst.computeBoundingSphere();
  canopyInst.computeBoundingSphere();
  scene.add(trunkInst, canopyInst);

  // =========================================================================
  // 2. PERIMETER COURTYARD WALLS (40m x 50m) WITH PILASTERS, COPING & PERGOLAS
  // =========================================================================
  const wallH = 3.8;
  const wallT = 0.8;

  // North, South, West, East perimeter walls (collidable)
  addStaticBox(41.6, wallH, wallT, 0, wallH * 0.5, -25.4, stuccoWallMat, { collide: true });
  addStaticBox(41.6, wallH, wallT, 0, wallH * 0.5, 25.4, stuccoWallMat, { collide: true });
  addStaticBox(wallT, wallH, 50.8, -20.4, wallH * 0.5, 0, stuccoWallMat, { collide: true });
  addStaticBox(wallT, wallH, 50.8, 20.4, wallH * 0.5, 0, stuccoWallMat, { collide: true });

  // Terracotta wall coping caps on top of all perimeter walls
  addStaticBox(42.0, 0.24, 1.02, 0, wallH + 0.12, -25.4, terracottaMat);
  addStaticBox(42.0, 0.24, 1.02, 0, wallH + 0.12, 25.4, terracottaMat);
  addStaticBox(1.02, 0.24, 51.4, -20.4, wallH + 0.12, 0, terracottaMat);
  addStaticBox(1.02, 0.24, 51.4, 20.4, wallH + 0.12, 0, terracottaMat);

  // Architectural pilasters along West and East walls + cozy side pergolas
  const pilasterGeo = trackGeo(new THREE.BoxGeometry(0.45, wallH + 0.25, 0.55));
  const capGeo = trackGeo(new THREE.BoxGeometry(0.58, 0.18, 0.68));
  for (let z = -22; z <= 22; z += 5.5) {
    for (const side of [-1, 1]) {
      const pilaster = new THREE.Mesh(pilasterGeo, concreteTrimMat);
      pilaster.position.set(side * 19.9, (wallH + 0.25) * 0.5, z);
      pilaster.castShadow = true;
      pilaster.receiveShadow = true;
      scene.add(pilaster);

      const cap = new THREE.Mesh(capGeo, terracottaAccentMat);
      cap.position.set(side * 19.9, wallH + 0.32, z);
      cap.castShadow = true;
      scene.add(cap);
    }
  }

  // Side timber pergolas casting cozy slatted shadows along West and East edges (Z: -12 to +10)
  for (const side of [-1, 1]) {
    const outerX = side * 19.8;
    const innerX = side * 16.9;
    // Longitudinal support beam
    addStaticBox(0.24, 0.28, 24.4, innerX, 3.45, -1, darkCedarMat);
    // Support posts (with collisions)
    for (let pz = -12; pz <= 10; pz += 5.5) {
      addStaticBox(0.26, 3.4, 0.26, innerX, 1.7, pz, lightTimberMat, {
        collide: true,
        surface: 'wood',
      });
      // Concrete post plinth
      addStaticBox(0.44, 0.3, 0.44, innerX, 0.15, pz, concreteTrimMat);
    }
    // Cross-rafters for dappled golden-hour shadows
    const rafterGeo = trackGeo(new THREE.BoxGeometry(3.5, 0.16, 0.14));
    for (let rz = -12.6; rz <= 10.6; rz += 1.05) {
      const rafter = new THREE.Mesh(rafterGeo, lightTimberMat);
      rafter.position.set((outerX + innerX) * 0.5 - side * 0.15, 3.68, rz);
      rafter.castShadow = true;
      rafter.receiveShadow = true;
      scene.add(rafter);
    }
  }

  // =========================================================================
  // 3. TALL NORTH RANGE BACKSTOP PAVILION (Hero Landmark Framed at Spawn)
  // =========================================================================
  const backstopGroup = new THREE.Group();
  backstopGroup.position.set(0, 0, -23.4);

  // Concrete raised acoustic plinth
  const plinth = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(28, 0.9, 2.4)), concreteTrimMat);
  plinth.position.set(0, 0.45, 0);
  plinth.castShadow = true;
  plinth.receiveShadow = true;
  backstopGroup.add(plinth);
  addBoxCollider(0, 0.45, -23.4, 28, 0.9, 2.4, 'concrete');

  // Tall stucco center tower buttresses + angled cedar louver backdrop
  for (const bx of [-12.5, -5.2, 5.2, 12.5]) {
    const col = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.1, 6.2, 1.6)), stuccoWallMat);
    col.position.set(bx, 3.1, -0.2);
    col.castShadow = true;
    col.receiveShadow = true;
    backstopGroup.add(col);
    addBoxCollider(bx, 3.1, -23.6, 1.1, 6.2, 1.6, 'concrete');

    const cap = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.32, 0.25, 1.82)), terracottaMat);
    cap.position.set(bx, 6.32, -0.2);
    cap.castShadow = true;
    backstopGroup.add(cap);
  }

  // Acoustic horizontal cedar baffle wall
  const baffleGeo = trackGeo(new THREE.BoxGeometry(24.2, 0.26, 0.22));
  for (let i = 0; i < 11; i++) {
    const slat = new THREE.Mesh(baffleGeo, i % 2 === 0 ? lightTimberMat : darkCedarMat);
    slat.position.set(0, 1.3 + i * 0.42, -0.6);
    slat.rotation.x = 0.24;
    slat.castShadow = true;
    slat.receiveShadow = true;
    backstopGroup.add(slat);
  }
  addBoxCollider(0, 3.4, -24.1, 24.4, 5.2, 0.8, 'wood');

  // Pitched terracotta pavilion awning roof crowning the central range vista
  const awningLeft = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(14.5, 0.24, 3.8)), terracottaMat);
  awningLeft.position.set(-6.8, 6.55, 0.5);
  awningLeft.rotation.x = 0.24;
  awningLeft.castShadow = true;
  awningLeft.receiveShadow = true;
  backstopGroup.add(awningLeft);

  const awningRight = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(14.5, 0.24, 3.8)), terracottaMat);
  awningRight.position.set(6.8, 6.55, 0.5);
  awningRight.rotation.x = 0.24;
  awningRight.castShadow = true;
  awningRight.receiveShadow = true;
  backstopGroup.add(awningRight);

  // Center raised lantern gable landmark (visible from anywhere in courtyard)
  const gableBase = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(8.6, 1.6, 2.2)), stuccoWallMat);
  gableBase.position.set(0, 7.1, -0.1);
  gableBase.castShadow = true;
  backstopGroup.add(gableBase);

  const gableTrim = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(9.2, 0.26, 2.6)), terracottaAccentMat);
  gableTrim.position.set(0, 8.0, -0.1);
  gableTrim.castShadow = true;
  backstopGroup.add(gableTrim);

  // Warm bronze sundial/range emblem medallion on gable
  const medallionRing = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(0.55, 0.08, 12, 24)),
    brushedBronzeMat,
  );
  medallionRing.position.set(0, 7.15, 1.04);
  backstopGroup.add(medallionRing);

  const medallionCore = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.32, 0.32, 0.08, 18)),
    terracottaAccentMat,
  );
  medallionCore.rotation.x = Math.PI / 2;
  medallionCore.position.set(0, 7.15, 1.03);
  backstopGroup.add(medallionCore);

  scene.add(backstopGroup);

  // =========================================================================
  // 4. ELEVATED SPAWN DECK / CATWALK (South End, Y = 1.8m) + DUAL RAMPS
  // =========================================================================
  const deckY = 1.8;
  // Main elevated wooden deck platform: X [-16, 16], Z [16, 24.8]
  addStaticBox(32, deckY, 8.8, 0, deckY * 0.5, 20.4, woodDeckMat, {
    collide: true,
    surface: 'wood',
  });
  // Architectural concrete fascia skirt along the front of the deck
  addStaticBox(32.2, 0.34, 0.3, 0, deckY - 0.18, 15.95, concreteTrimMat);
  addStaticBox(32.2, 0.22, 0.22, 0, 0.11, 15.95, concreteTrimMat);

  // Deck underside decorative concrete piers
  for (const px of [-14.5, -5.5, 0, 5.5, 14.5]) {
    addStaticBox(0.65, deckY - 0.2, 0.65, px, (deckY - 0.2) * 0.5, 16.05, concreteTrimMat);
  }

  // Build railings cleanly with open vertical balusters (visually airy) + clean collider bars
  // Twin wide 4.2m ramp openings at X = -6.2 (-8.3..-4.1) and X = +6.2 (+4.1..+8.3)
  const buildOpenRailing = (xMin: number, xMax: number, z: number) => {
    const len = xMax - xMin;
    const cx = (xMin + xMax) * 0.5;
    addStaticBox(len, 0.1, 0.16, cx, deckY + 1.02, z, darkCedarMat);
    addStaticBox(len, 0.06, 0.08, cx, deckY + 0.54, z, lightTimberMat);
    addStaticBox(len, 0.14, 0.14, cx, deckY + 0.07, z, concreteTrimMat);
    const postCount = Math.max(2, Math.round(len / 1.25));
    for (let i = 0; i <= postCount; i++) {
      const px = xMin + (len * i) / postCount;
      addStaticBox(0.1, 1.0, 0.1, px, deckY + 0.5, z, lightTimberMat);
      // Bronze bracket at base
      addStaticBox(0.14, 0.08, 0.14, px, deckY + 0.16, z, brushedBronzeMat);
    }
    // Single clean collision barrier for the balustrade so player cannot walk off the railing
    addBoxCollider(cx, deckY + 0.55, z, len, 1.1, 0.24, 'wood');
  };

  buildOpenRailing(-15.8, -8.35, 16.08);
  buildOpenRailing(-4.05, 4.05, 16.08);
  buildOpenRailing(8.35, 15.8, 16.08);

  // Side railings for the deck
  for (const sx of [-15.9, 15.9]) {
    addStaticBox(0.16, 0.1, 8.6, sx, deckY + 1.02, 20.4, darkCedarMat);
    addStaticBox(0.14, 0.14, 8.6, sx, deckY + 0.07, 20.4, concreteTrimMat);
    for (let rz = 16.4; rz <= 24.4; rz += 1.6) {
      addStaticBox(0.1, 1.0, 0.1, sx, deckY + 0.5, rz, lightTimberMat);
    }
    addBoxCollider(sx, deckY + 0.55, 20.4, 0.24, 1.1, 8.6, 'wood');
  }

  // Dual smooth wooden ramps descending from deck (Z=16.0, Y=1.8) to courtyard floor (Z=11.0, Y=0.0)
  // NOTE: In Three.js right-handed coordinates, negative X rotation tilts the -Z end DOWN!
  const buildRamp = (centerX: number) => {
    const rampW = 4.2;
    const zTop = 16.0;
    const zBot = 11.0;
    const horizLen = zTop - zBot; // 5.0m
    const slopeLen = Math.sqrt(horizLen * horizLen + deckY * deckY);
    const slopeAngle = Math.atan2(deckY, horizLen);
    const pitchDown = -slopeAngle;

    const rampGroup = new THREE.Group();
    // Sloped wooden deck surface
    const rampBoard = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(rampW, 0.18, slopeLen)),
      woodDeckMat,
    );
    rampBoard.position.set(centerX, deckY * 0.5 - 0.08, (zTop + zBot) * 0.5);
    rampBoard.rotation.x = pitchDown;
    rampBoard.castShadow = true;
    rampBoard.receiveShadow = true;
    rampGroup.add(rampBoard);

    // Subtle non-slip cleat slats across the ramp
    const cleatGeo = trackGeo(new THREE.BoxGeometry(rampW - 0.3, 0.03, 0.08));
    for (let s = 1; s < 10; s++) {
      const t = s / 10;
      const cz = zBot + horizLen * t;
      const cy = deckY * t + 0.015;
      const cleat = new THREE.Mesh(cleatGeo, darkCedarMat);
      cleat.position.set(centerX, cy, cz);
      cleat.rotation.x = pitchDown;
      cleat.receiveShadow = true;
      rampGroup.add(cleat);
    }

    // Side ramp stringers & handrails
    for (const side of [-1, 1]) {
      const sx = centerX + side * (rampW * 0.5 + 0.08);
      const stringer = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.16, 0.34, slopeLen + 0.15)),
        darkCedarMat,
      );
      stringer.position.set(sx, deckY * 0.5, (zTop + zBot) * 0.5);
      stringer.rotation.x = pitchDown;
      stringer.castShadow = true;
      rampGroup.add(stringer);

      const handrail = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.1, 0.09, slopeLen + 0.2)),
        darkCedarMat,
      );
      handrail.position.set(sx, deckY * 0.5 + 0.96, (zTop + zBot) * 0.5);
      handrail.rotation.x = pitchDown;
      handrail.castShadow = true;
      rampGroup.add(handrail);

      for (const frac of [0.12, 0.5, 0.88]) {
        const postZ = zBot + horizLen * frac;
        const postY = deckY * frac;
        const post = new THREE.Mesh(
          trackGeo(new THREE.BoxGeometry(0.09, 0.98, 0.09)),
          lightTimberMat,
        );
        post.position.set(sx, postY + 0.48, postZ);
        post.castShadow = true;
        rampGroup.add(post);
      }

      // Low side curb collider keeps player neatly on the ramp without clipping under it
      addBoxCollider(sx, deckY * 0.5 + 0.3, (zTop + zBot) * 0.5, 0.22, deckY + 0.9, horizLen, 'wood');
    }

    scene.add(rampGroup);

    // Register smooth RampVolume in physics
    ramps.push({
      minX: centerX - rampW * 0.5,
      maxX: centerX + rampW * 0.5,
      minZ: zBot,
      maxZ: zTop,
      yMin: 0,
      yMax: deckY,
      axis: 'z',
      surface: 'wood',
    });
  };

  buildRamp(-6.2);
  buildRamp(6.2);

  // Cozy timber pergola awning over the Spawn Deck (raised higher for open sightline)
  const canopyY = deckY + 3.95;
  for (const cx of [-13.5, -4.0, 4.0, 13.5]) {
    addStaticBox(0.28, 3.95, 0.28, cx, deckY + 1.97, 16.35, darkCedarMat, {
      collide: true,
      surface: 'wood',
    });
    addStaticBox(0.28, 3.95, 0.28, cx, deckY + 1.97, 24.3, darkCedarMat, {
      collide: true,
      surface: 'wood',
    });
  }
  addStaticBox(28.2, 0.28, 0.3, 0, canopyY, 16.35, darkCedarMat);
  addStaticBox(28.2, 0.28, 0.3, 0, canopyY, 24.3, darkCedarMat);
  const deckSlatGeo = trackGeo(new THREE.BoxGeometry(0.15, 0.18, 8.6));
  for (let sx = -13.6; sx <= 13.6; sx += 1.13) {
    const slat = new THREE.Mesh(deckSlatGeo, lightTimberMat);
    slat.position.set(sx, canopyY + 0.2, 20.32);
    slat.castShadow = true;
    scene.add(slat);
  }

  // Hanging warm brass lanterns flanking the sightline (keeping center vista completely clear)
  const buildHangingLantern = (x: number, topY: number, z: number) => {
    const group = new THREE.Group();
    group.position.set(x, topY, z);
    const rod = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.02, 0.02, 0.55, 8)), brushedBronzeMat);
    rod.position.y = -0.275;
    const cap = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.24, 0.14, 8)), brushedBronzeMat);
    cap.position.y = -0.58;
    const glass = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.14, 0.12, 0.28, 10)), lanternGlowMat);
    glass.position.y = -0.76;
    const base = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.16, 0.12, 0.06, 10)), brushedBronzeMat);
    base.position.y = -0.92;
    group.add(rod, cap, glass, base);
    scene.add(group);
  };
  buildHangingLantern(-9.2, canopyY - 0.08, 17.6);
  buildHangingLantern(-3.4, canopyY - 0.08, 17.6);
  buildHangingLantern(3.4, canopyY - 0.08, 17.6);
  buildHangingLantern(9.2, canopyY - 0.08, 17.6);

  // =========================================================================
  // 5. LOW COVER BLOCKS, WOODEN/STONE DIVIDERS & JUMP TRAINING CRATES
  // =========================================================================
  // Composite low concrete + oak-capped cover barrier (1.08m high -> crouch cover!)
  const buildLowCoverBlock = (x: number, z: number, width: number, rotY = 0) => {
    const depth = 0.72;
    const height = 1.08;
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    group.rotation.y = rotY;

    // Concrete base plinth
    const base = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(width + 0.14, 0.22, depth + 0.14)), concreteTrimMat);
    base.position.y = 0.11;
    base.castShadow = true;
    base.receiveShadow = true;
    // Main stucco/concrete core
    const body = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(width, 0.72, depth)), stuccoWallMat);
    body.position.y = 0.58;
    body.castShadow = true;
    body.receiveShadow = true;
    // Terracotta center accent stripe
    const band = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(width - 0.24, 0.14, depth + 0.04)), terracottaAccentMat);
    band.position.y = 0.58;
    // Warm timber top coping ledge
    const topCap = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(width + 0.12, 0.14, depth + 0.12)), lightTimberMat);
    topCap.position.y = height - 0.07;
    topCap.castShadow = true;
    topCap.receiveShadow = true;
    // Brushed bronze corner brackets
    const cornerGeo = trackGeo(new THREE.BoxGeometry(0.16, 0.16, depth + 0.16));
    const leftBr = new THREE.Mesh(cornerGeo, brushedBronzeMat);
    leftBr.position.set(-width * 0.5 + 0.05, height - 0.08, 0);
    const rightBr = new THREE.Mesh(cornerGeo, brushedBronzeMat);
    rightBr.position.set(width * 0.5 - 0.05, height - 0.08, 0);

    group.add(base, body, band, topCap, leftBr, rightBr);
    scene.add(group);
    bulletBlockers.push(body);
    addContactShadow(x, 0, z, width + 0.9, depth + 0.9);

    // Axis-aligned collider
    const isRotated90 = Math.abs(Math.sin(rotY)) > 0.7;
    const colW = isRotated90 ? depth + 0.12 : width + 0.12;
    const colD = isRotated90 ? width + 0.12 : depth + 0.12;
    addBoxCollider(x, height * 0.5, z, colW, height, colD, 'wood');
  };

  // Composite taller stone + slatted sage/wood divider (2.15m high -> test wall-sliding!)
  const buildArchitecturalDivider = (x: number, z: number, width: number, rotY = 0) => {
    const depth = 0.58;
    const height = 2.15;
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    group.rotation.y = rotY;

    // Lower stone wall half
    const stoneBase = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(width, 1.05, depth)), concreteTrimMat);
    stoneBase.position.y = 0.525;
    stoneBase.castShadow = true;
    stoneBase.receiveShadow = true;
    // Upper sage painted frame posts
    const frameL = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.16, 1.1, depth * 0.85)), sageMat);
    frameL.position.set(-width * 0.5 + 0.08, 1.6, 0);
    frameL.castShadow = true;
    const frameR = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.16, 1.1, depth * 0.85)), sageMat);
    frameR.position.set(width * 0.5 - 0.08, 1.6, 0);
    frameR.castShadow = true;
    // Top timber lintel beam
    const topBeam = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(width + 0.16, 0.16, depth + 0.08)), darkCedarMat);
    topBeam.position.y = height - 0.08;
    topBeam.castShadow = true;
    // Vertical timber louvers
    const slatCount = Math.max(4, Math.floor((width - 0.4) / 0.34));
    const slatGeo = trackGeo(new THREE.BoxGeometry(0.1, 0.96, 0.24));
    for (let i = 0; i < slatCount; i++) {
      const lx = -width * 0.5 + 0.3 + (i / Math.max(1, slatCount - 1)) * (width - 0.6);
      const slat = new THREE.Mesh(slatGeo, lightTimberMat);
      slat.position.set(lx, 1.56, 0);
      slat.rotation.y = 0.35;
      slat.castShadow = true;
      group.add(slat);
    }

    group.add(stoneBase, frameL, frameR, topBeam);
    scene.add(group);
    bulletBlockers.push(stoneBase);
    addContactShadow(x, 0, z, width + 0.8, depth + 0.8);

    const isRotated90 = Math.abs(Math.sin(rotY)) > 0.7;
    const colW = isRotated90 ? depth + 0.06 : width + 0.06;
    const colD = isRotated90 ? width + 0.06 : depth + 0.06;
    addBoxCollider(x, height * 0.5, z, colW, height, colD, 'concrete');
  };

  // Composite jumpable wooden training crate (with bronze corner trim)
  const buildWoodenCrate = (x: number, z: number, sizeX: number, sizeY: number, sizeZ: number) => {
    const group = new THREE.Group();
    group.position.set(x, 0, z);

    const core = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(sizeX - 0.08, sizeY - 0.08, sizeZ - 0.08)),
      woodDeckMat,
    );
    core.position.y = sizeY * 0.5;
    core.castShadow = true;
    core.receiveShadow = true;

    const rimTop = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(sizeX, 0.1, sizeZ)),
      darkCedarMat,
    );
    rimTop.position.y = sizeY - 0.05;
    rimTop.castShadow = true;
    rimTop.receiveShadow = true;

    const rimBot = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(sizeX, 0.1, sizeZ)),
      darkCedarMat,
    );
    rimBot.position.y = 0.05;
    rimBot.castShadow = true;

    // 4 vertical corner bronze strips
    const cornerGeo = trackGeo(new THREE.BoxGeometry(0.11, sizeY + 0.01, 0.11));
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const corner = new THREE.Mesh(cornerGeo, brushedBronzeMat);
        corner.position.set(sx * (sizeX * 0.5 - 0.04), sizeY * 0.5, sz * (sizeZ * 0.5 - 0.04));
        group.add(corner);
      }
    }

    group.add(core, rimTop, rimBot);
    scene.add(group);
    bulletBlockers.push(core);
    addContactShadow(x, 0, z, sizeX + 0.55, sizeZ + 0.55);
    addBoxCollider(x, sizeY * 0.5, z, sizeX, sizeY, sizeZ, 'wood');
  };

  // Place low cover blocks in clean, open movement-testing lanes
  buildLowCoverBlock(-6.8, 7.6, 3.2, 0);
  buildLowCoverBlock(6.8, 7.6, 3.2, 0);
  buildLowCoverBlock(0.0, 5.4, 3.6, 0);
  buildLowCoverBlock(-12.2, -2.5, 3.0, Math.PI / 2);
  buildLowCoverBlock(12.2, -2.5, 3.0, Math.PI / 2);

  // Place architectural dividers for wall-sliding & sightline testing
  buildArchitecturalDivider(-11.8, 5.2, 3.8, 0);
  buildArchitecturalDivider(11.8, 5.2, 3.8, 0);
  buildArchitecturalDivider(-5.4, -3.2, 3.2, Math.PI / 2);
  buildArchitecturalDivider(5.4, -3.2, 3.2, Math.PI / 2);

  // Tiered jump-test wooden crates (0.62m step -> 1.18m high crate) near the west & east training alcoves
  buildWoodenCrate(-14.6, 9.6, 1.35, 0.62, 1.35);
  buildWoodenCrate(-14.6, 8.15, 1.45, 1.18, 1.45);
  buildWoodenCrate(14.6, 9.2, 1.35, 0.66, 1.35);
  buildWoodenCrate(14.5, 1.8, 1.4, 0.85, 1.4);

  // =========================================================================
  // 6. PROCEDURAL DISTANCE MARKERS & STATIC TARGET BOARDS/DUMMIES (10m, 20m, 30m)
  // =========================================================================
  const buildDistanceLineAndMarkers = (label: '10M' | '20M' | '30M', z: number) => {
    // Crisp painted range line across the courtyard
    const line = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(32.6, 0.16)), paintLineMat);
    line.rotation.x = -Math.PI / 2;
    line.position.set(0, 0.022, z);
    line.receiveShadow = true;
    scene.add(line);

    const plaqueMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: textures.distanceMarkers[label],
        roughness: 0.72,
        metalness: 0.08,
      }),
    );

    // Flank distance signposts on both left and right edges of the lane
    for (const side of [-1, 1]) {
      const sx = side * 15.6;
      const postGroup = new THREE.Group();
      postGroup.position.set(sx, 0, z);
      postGroup.rotation.y = side === -1 ? 0.24 : -0.24;

      const base = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.24, 0.28, 0.14, 10)), concreteTrimMat);
      base.position.y = 0.07;
      const pole = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.045, 0.055, 1.45, 10)), brushedBronzeMat);
      pole.position.y = 0.8;
      pole.castShadow = true;
      const signBack = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.92, 0.48, 0.07)), darkCedarMat);
      signBack.position.y = 1.42;
      signBack.castShadow = true;
      const signFront = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(0.84, 0.42)), plaqueMat);
      signFront.position.set(0, 1.42, 0.04);

      postGroup.add(base, pole, signBack, signFront);
      scene.add(postGroup);
      addContactShadow(sx, 0, z, 0.75);
      addBoxCollider(sx, 0.8, z, 0.5, 1.6, 0.5, 'concrete');
    }
  };

  // Composite 7-part Wooden A-Frame Bullseye Target Board (shootable knockback + 2s pop-up + optional E-key fold)
  const buildBullseyeTarget = (
    x: number,
    z: number,
    elevatedPlinth = false,
    targetId: string,
    targetLabel: string,
    enableCloseInteract = false,
  ) => {
    const group = new THREE.Group();
    const baseOffsetY = elevatedPlinth ? 0.55 : 0;
    group.position.set(x, 0, z);

    if (elevatedPlinth) {
      const plinthMesh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.75, 0.55, 1.15)), concreteTrimMat);
      plinthMesh.position.y = 0.275;
      plinthMesh.castShadow = true;
      plinthMesh.receiveShadow = true;
      group.add(plinthMesh);

      const trim = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.82, 0.1, 1.22)), terracottaAccentMat);
      trim.position.y = 0.52;
      group.add(trim);
    } else {
      const bagGeo = trackGeo(new THREE.CapsuleGeometry(0.14, 0.42, 4, 8));
      const bag1 = new THREE.Mesh(bagGeo, sandbagMat);
      bag1.rotation.z = Math.PI / 2;
      bag1.position.set(0, 0.13, -0.34);
      bag1.castShadow = true;
      const bag2 = new THREE.Mesh(bagGeo, sandbagMat);
      bag2.rotation.z = Math.PI / 2;
      bag2.position.set(0.05, 0.28, -0.38);
      bag2.castShadow = true;
      group.add(bag1, bag2);
    }

    const legGeo = trackGeo(new THREE.BoxGeometry(0.09, 1.95, 0.09));
    for (const lx of [-0.58, 0.58]) {
      const leg = new THREE.Mesh(legGeo, lightTimberMat);
      leg.position.set(lx, baseOffsetY + 0.98, 0);
      leg.castShadow = true;
      group.add(leg);

      const brace = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.07, 1.55, 0.07)), darkCedarMat);
      brace.position.set(lx, baseOffsetY + 0.72, -0.36);
      brace.rotation.x = -0.45;
      brace.castShadow = true;
      group.add(brace);
    }

    // Hinged pivot holding the board face so hit targets snap back & pop up cleanly after 2.0s
    const boardPivot = new THREE.Group();
    boardPivot.position.set(0, baseOffsetY + 0.85, 0.04);

    const boardBacking = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.36, 1.36, 0.09)), darkCedarMat);
    boardBacking.position.set(0, 0.63, 0);
    boardBacking.castShadow = true;
    boardBacking.receiveShadow = true;

    const perTargetFaceMat = trackMat(targetFaceMat.clone());
    const faceMesh = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(1.22, 1.22)), perTargetFaceMat);
    faceMesh.position.set(0, 0.63, 0.052);
    faceMesh.receiveShadow = true;

    const clipGeo = trackGeo(new THREE.BoxGeometry(0.12, 0.12, 0.13));
    for (const cx of [-0.62, 0.62]) {
      const clip = new THREE.Mesh(clipGeo, brushedBronzeMat);
      clip.position.set(cx, 1.25, 0);
      boardPivot.add(clip);
    }

    boardPivot.add(boardBacking, faceMesh);
    group.add(boardPivot);

    if (elevatedPlinth) {
      const hood = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.56, 0.09, 0.56)), terracottaMat);
      hood.position.set(0, baseOffsetY + 2.24, 0.16);
      hood.rotation.x = 0.2;
      hood.castShadow = true;
      group.add(hood);
    }

    // Shootable hit proxy matching the bullseye board silhouette
    const shootProxy = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(1.42, 1.42, 0.24)),
      hitProxyMat,
    );
    shootProxy.position.set(x, baseOffsetY + 1.48, z + 0.04);
    scene.add(shootProxy);

    let manuallyFolded = false;
    let knockedDown = false;
    let recoverTimer = 0;
    let currentTilt = 0;
    let tiltVel = 0;
    let hitFlash = 0;
    let focusAlpha = 0;
    let targetFocusAlpha = 0;
    let ring: THREE.Mesh | null = null;

    if (enableCloseInteract) {
      ring = createFocusHighlightRing(0.95);
      ring.position.set(0, 0.03, 0.02);
      group.add(ring);

      const interactProxy = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(1.55, 2.2, 0.85)),
        hitProxyMat,
      );
      interactProxy.position.set(x, baseOffsetY + 1.1, z);
      scene.add(interactProxy);

      interactables.push({
        meta: {
          id: targetId,
          label: targetLabel,
          actionVerb: 'Fold',
          maxDistance: 6.5,
          category: 'target',
        },
        hitObject: interactProxy,
        getPromptMeta: () => ({
          id: targetId,
          label: targetLabel,
          actionVerb: manuallyFolded || knockedDown ? 'Raise' : 'Fold',
          maxDistance: 6.5,
          category: 'target',
        }),
        onFocusChange: (focused) => {
          targetFocusAlpha = focused ? 0.85 : 0;
        },
        onInteract: () => {
          if (knockedDown) {
            knockedDown = false;
            recoverTimer = 0;
            manuallyFolded = false;
            return `${targetLabel} Raised`;
          }
          manuallyFolded = !manuallyFolded;
          return manuallyFolded ? `${targetLabel} Folded` : `${targetLabel} Raised`;
        },
      });
    }

    animatedClosures.push((dt) => {
      if (knockedDown) {
        recoverTimer -= dt;
        if (recoverTimer <= 0) {
          knockedDown = false;
          recoverTimer = 0;
          tiltVel = 6.5; // crisp spring pop-up!
        }
      }

      const targetTilt = manuallyFolded || knockedDown ? -1.36 : 0;
      const stiffness = knockedDown ? 95.0 : 62.0;
      const damping = knockedDown ? 13.0 : 10.5;
      tiltVel += (stiffness * (targetTilt - currentTilt) - damping * tiltVel) * dt;
      currentTilt += tiltVel * dt;
      if (currentTilt < -1.48) {
        currentTilt = -1.48;
        tiltVel *= -0.25;
      } else if (currentTilt > 0.14) {
        currentTilt = 0.14;
        tiltVel *= -0.25;
      }
      boardPivot.rotation.x = currentTilt;

      if (hitFlash > 0.002) {
        hitFlash = damp(hitFlash, 0, 14.0, dt);
        perTargetFaceMat.emissive.setHex(0xd87c54);
        perTargetFaceMat.emissiveIntensity = hitFlash * 0.85;
      } else if (perTargetFaceMat.emissiveIntensity !== 0) {
        perTargetFaceMat.emissiveIntensity = 0;
      }

      if (ring) {
        focusAlpha = damp(focusAlpha, targetFocusAlpha, 14.0, dt);
        (ring.material as THREE.MeshBasicMaterial).opacity = focusAlpha;
      }
    });

    shootableTargets.push({
      id: targetId,
      label: targetLabel,
      hitObject: shootProxy,
      isKnockedDown: () => knockedDown || manuallyFolded,
      registerHit: () => {
        if (knockedDown || manuallyFolded) return false;
        knockedDown = true;
        recoverTimer = 2.0;
        tiltVel = -14.5;
        hitFlash = 1.0;
        return true;
      },
    });

    scene.add(group);
    addContactShadow(x, 0, z, 2.0, 1.4);
    addBoxCollider(x, (baseOffsetY + 2.15) * 0.5, z, 1.5, baseOffsetY + 2.15, 0.9, 'wood');
  };

  // Composite 8-part Procedural Wooden Target Dummy (Human-scale reference at 20m — knocks back & pops up in 2.0s!)
  const buildTargetDummy = (x: number, z: number, targetId: string, targetLabel: string) => {
    const group = new THREE.Group();
    group.position.set(x, 0, z);

    const baseFoot = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.42, 0.48, 0.12, 12)), concreteTrimMat);
    baseFoot.position.y = 0.06;
    baseFoot.castShadow = true;
    baseFoot.receiveShadow = true;

    const ironCollar = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.12, 0.18, 0.16, 10)), brushedBronzeMat);
    ironCollar.position.y = 0.18;

    // Hinged upper dummy pivot mounted directly atop the iron collar (y = 0.22)
    const dummyPivot = new THREE.Group();
    dummyPivot.position.set(0, 0.22, 0);

    const spinePost = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.055, 0.065, 1.65, 10)), darkCedarMat);
    spinePost.position.y = 0.7;
    spinePost.castShadow = true;

    const perDummyMat = trackMat(dummyBodyMat.clone());
    const torso = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.56, 0.84, 0.12)), perDummyMat);
    torso.position.set(0, 0.94, 0.04);
    torso.castShadow = true;
    torso.receiveShadow = true;

    const shoulders = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.84, 0.1, 0.1)), lightTimberMat);
    shoulders.position.set(0, 1.24, 0);
    shoulders.castShadow = true;

    const neck = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.055, 0.06, 0.16, 8)), brushedBronzeMat);
    neck.position.y = 1.42;

    const head = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.15, 0.15, 0.24, 14)), lightTimberMat);
    head.rotation.x = Math.PI / 2;
    head.position.set(0, 1.6, 0.03);
    head.castShadow = true;

    const headDot = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.065, 0.065, 0.255, 12)), terracottaAccentMat);
    headDot.rotation.x = Math.PI / 2;
    headDot.position.set(0, 1.6, 0.032);

    dummyPivot.add(spinePost, torso, shoulders, neck, head, headDot);
    group.add(baseFoot, ironCollar, dummyPivot);
    scene.add(group);
    addContactShadow(x, 0, z, 1.15);
    addBoxCollider(x, 0.98, z, 0.82, 1.96, 0.56, 'wood');

    const shootProxy = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.86, 1.45, 0.34)),
      hitProxyMat,
    );
    shootProxy.position.set(x, 1.32, z + 0.03);
    scene.add(shootProxy);

    let knockedDown = false;
    let recoverTimer = 0;
    let currentTilt = 0;
    let tiltVel = 0;
    let hitFlash = 0;

    animatedClosures.push((dt) => {
      if (knockedDown) {
        recoverTimer -= dt;
        if (recoverTimer <= 0) {
          knockedDown = false;
          recoverTimer = 0;
          tiltVel = 6.8;
        }
      }

      const targetTilt = knockedDown ? -1.36 : 0;
      const stiffness = knockedDown ? 92.0 : 58.0;
      const damping = knockedDown ? 12.5 : 10.0;
      tiltVel += (stiffness * (targetTilt - currentTilt) - damping * tiltVel) * dt;
      currentTilt += tiltVel * dt;
      if (currentTilt < -1.48) {
        currentTilt = -1.48;
        tiltVel *= -0.25;
      } else if (currentTilt > 0.14) {
        currentTilt = 0.14;
        tiltVel *= -0.25;
      }
      dummyPivot.rotation.x = currentTilt;

      if (hitFlash > 0.002) {
        hitFlash = damp(hitFlash, 0, 14.0, dt);
        perDummyMat.emissive.setHex(0xd87c54);
        perDummyMat.emissiveIntensity = hitFlash * 0.85;
      } else if (perDummyMat.emissiveIntensity !== 0) {
        perDummyMat.emissiveIntensity = 0;
      }
    });

    shootableTargets.push({
      id: targetId,
      label: targetLabel,
      hitObject: shootProxy,
      isKnockedDown: () => knockedDown,
      registerHit: () => {
        if (knockedDown) return false;
        knockedDown = true;
        recoverTimer = 2.0;
        tiltVel = -14.8;
        hitFlash = 1.0;
        return true;
      },
    });
  };

  // 10m Range Line (Z = +2m -> 10m from Firing Line at Z = +12m) — Shootable + E-key folding boards
  buildDistanceLineAndMarkers('10M', 2.0);
  buildBullseyeTarget(-8.6, 2.0, false, 'target-10m-west', '10m West Target', true);
  buildBullseyeTarget(0.0, 2.0, false, 'target-10m-center', '10m Center Target', true);
  buildBullseyeTarget(8.6, 2.0, false, 'target-10m-east', '10m East Target', true);

  // 20m Range Line (Z = -8m -> 20m from Firing Line) — Shootable knockback dummies
  buildDistanceLineAndMarkers('20M', -8.0);
  buildTargetDummy(-10.2, -8.0, 'dummy-20m-1', '20m Far-West Dummy');
  buildTargetDummy(-3.4, -8.0, 'dummy-20m-2', '20m West Dummy');
  buildTargetDummy(3.4, -8.0, 'dummy-20m-3', '20m East Dummy');
  buildTargetDummy(10.2, -8.0, 'dummy-20m-4', '20m Far-East Dummy');

  // 30m Range Line (Z = -18m -> 30m from Firing Line) — Shootable elevated boards
  buildDistanceLineAndMarkers('30M', -18.0);
  buildBullseyeTarget(-8.8, -18.0, true, 'target-30m-west', '30m West Target', false);
  buildBullseyeTarget(0.0, -18.0, true, 'target-30m-center', '30m Center Target', false);
  buildBullseyeTarget(8.8, -18.0, true, 'target-30m-east', '30m East Target', false);

  // =========================================================================
  // 7. COZY COURTYARD PLANTERS, OLIVE SHRUBS & BREEZE BANNERS
  // =========================================================================
  const buildTerracottaPlanter = (x: number, z: number, phaseOffset: number) => {
    const group = new THREE.Group();
    group.position.set(x, 0, z);

    // Tapered terracotta planter pot (3 parts: base, body, rim)
    const potBody = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.56, 0.42, 0.64, 12)), terracottaMat);
    potBody.position.y = 0.32;
    potBody.castShadow = true;
    potBody.receiveShadow = true;

    const potRim = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.62, 0.58, 0.1, 12)), terracottaAccentMat);
    potRim.position.y = 0.64;
    potRim.castShadow = true;

    const soil = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.52, 0.52, 0.05, 10)), darkCedarMat);
    soil.position.y = 0.61;

    // Swaying composite olive shrub crown
    const shrubPivot = new THREE.Group();
    shrubPivot.position.y = 0.62;
    const stem = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.05, 0.08, 0.52, 6)), darkCedarMat);
    stem.position.y = 0.25;
    shrubPivot.add(stem);

    const puffGeo = trackGeo(new THREE.IcosahedronGeometry(0.38, 1));
    const puffs: Array<[number, number, number, number, THREE.Material]> = [
      [0, 0.68, 0, 1.05, deepSageFoliageMat],
      [-0.24, 0.54, 0.16, 0.78, oliveLeafMat],
      [0.24, 0.56, -0.14, 0.82, sageMat],
      [0.06, 0.88, 0.08, 0.72, oliveLeafMat],
    ];
    for (const [px, py, pz, s, mat] of puffs) {
      const puff = new THREE.Mesh(puffGeo, mat);
      puff.position.set(px, py, pz);
      puff.scale.setScalar(s);
      puff.castShadow = true;
      shrubPivot.add(puff);
    }

    group.add(potBody, potRim, soil, shrubPivot);
    scene.add(group);
    addContactShadow(x, 0, z, 1.35);
    addBoxCollider(x, 0.42, z, 1.08, 0.84, 1.08, 'concrete');
    swayProps.push({ obj: shrubPivot, baseRotZ: 0, phase: phaseOffset, amp: 0.028 });
  };

  buildTerracottaPlanter(-18.2, 13.5, 0.2);
  buildTerracottaPlanter(18.2, 13.5, 1.5);
  buildTerracottaPlanter(-18.2, -13.5, 2.8);
  buildTerracottaPlanter(18.2, -13.5, 4.1);
  buildTerracottaPlanter(-18.2, -21.0, 0.9);
  buildTerracottaPlanter(18.2, -21.0, 3.4);

  // Subtle sage range banners hanging from the North backstop pavilion
  const bannerGeo = trackGeo(new THREE.PlaneGeometry(0.85, 2.2));
  const bannerMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x6f8771,
      roughness: 0.9,
      metalness: 0.0,
      side: THREE.DoubleSide,
    }),
  );
  for (const [idx, bx] of ([-9.2, 9.2] as const).entries()) {
    const pivot = new THREE.Group();
    pivot.position.set(bx, 5.75, -22.2);
    const rod = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.03, 0.03, 1.05, 8)), brushedBronzeMat);
    rod.rotation.z = Math.PI / 2;
    const cloth = new THREE.Mesh(bannerGeo, bannerMat);
    cloth.position.y = -1.12;
    cloth.castShadow = true;
    pivot.add(rod, cloth);
    scene.add(pivot);
    swayProps.push({ obj: pivot, baseRotZ: 0, phase: idx * 1.9, amp: 0.045 });
  }

  // =========================================================================
  // 8. PROCEDURAL SHADER PARTICLE SYSTEM (Golden-Hour Dust + FogExp2)
  // =========================================================================
  const sunDirection = sunLight.position.clone().sub(sunLight.target.position).normalize();
  const particles = new AmbientParticleSystem({
    count: 340,
    boundsX: 36,
    boundsZ: 44,
    minY: 0.45,
    maxY: 7.4,
    sunDirection,
    sunColor: sunLight.color,
    skyColor: hemiLight.color,
    groundColor: hemiLight.groundColor,
    fogColor: (scene.fog as THREE.FogExp2).color,
    fogDensity: (scene.fog as THREE.FogExp2).density,
    pixelRatio: renderer.getPixelRatio(),
  });
  scene.add(particles.points);

  // =========================================================================
  // 9. INTERACTIVE COURTYARD PROPS (Decoupled Raycast Targets for 'E' Key)
  // =========================================================================
  // A. Spawn Deck Bronze Range Bell (right-front of spawn deck, immediately accessible!)
  {
    const bx = 1.65;
    const by = deckY;
    const bz = 16.55;
    const bellStand = new THREE.Group();
    bellStand.position.set(bx, by, bz);

    const plinthBase = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.56, 0.14, 0.46)), concreteTrimMat);
    plinthBase.position.y = 0.07;
    plinthBase.castShadow = true;
    plinthBase.receiveShadow = true;

    const postL = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.09, 1.24, 0.09)), darkCedarMat);
    postL.position.set(-0.2, 0.72, 0);
    postL.castShadow = true;
    const postR = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.09, 1.24, 0.09)), darkCedarMat);
    postR.position.set(0.2, 0.72, 0);
    postR.castShadow = true;
    const crossBeam = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.62, 0.11, 0.14)), lightTimberMat);
    crossBeam.position.set(0, 1.36, 0);
    crossBeam.castShadow = true;
    const roofCap = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.68, 0.06, 0.34)), terracottaAccentMat);
    roofCap.position.set(0, 1.44, 0);

    // LatheGeometry bronze range bell pivoted from yoke
    const bellProfile = [
      new THREE.Vector2(0.01, 0.0),
      new THREE.Vector2(0.07, 0.02),
      new THREE.Vector2(0.09, 0.12),
      new THREE.Vector2(0.14, 0.25),
      new THREE.Vector2(0.19, 0.31),
      new THREE.Vector2(0.17, 0.32),
    ];
    const bellMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xb98d56,
        emissive: 0x000000,
        roughness: 0.32,
        metalness: 0.76,
      }),
    );
    const bellPivot = new THREE.Group();
    bellPivot.position.set(0, 1.28, 0);
    const bellBody = new THREE.Mesh(trackGeo(new THREE.LatheGeometry(bellProfile, 18)), bellMat);
    bellBody.rotation.x = Math.PI;
    bellBody.position.y = -0.02;
    bellBody.castShadow = true;
    const clapper = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.04, 10, 8)), brushedBronzeMat);
    clapper.position.y = -0.34;
    bellPivot.add(bellBody, clapper);

    const ring = createFocusHighlightRing(0.42);
    ring.position.y = 0.025;

    bellStand.add(plinthBase, postL, postR, crossBeam, roofCap, bellPivot, ring);
    scene.add(bellStand);
    addBoxCollider(bx, by + 0.72, bz, 0.56, 1.45, 0.46, 'wood');

    const hitProxy = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.86, 1.55, 0.78)), hitProxyMat);
    hitProxy.position.set(bx, by + 0.78, bz);
    scene.add(hitProxy);

    let swingAngle = 0;
    let swingVel = 0;
    let focusAlpha = 0;
    let targetFocus = 0;
    let chimeCount = 0;

    animatedClosures.push((dt) => {
      // Damped spring pendulum for the bronze bell
      const springForce = -28.0 * swingAngle - 2.6 * swingVel;
      swingVel += springForce * dt;
      swingAngle += swingVel * dt;
      bellPivot.rotation.z = swingAngle;

      focusAlpha = damp(focusAlpha, targetFocus, 14.0, dt);
      (ring.material as THREE.MeshBasicMaterial).opacity = focusAlpha;
      bellMat.emissive.setHex(targetFocus > 0.1 ? 0x5c3715 : 0x000000);
      bellMat.emissiveIntensity = focusAlpha * 0.75;
    });

    interactables.push({
      meta: {
        id: 'deck-bell',
        label: 'Range Bell',
        actionVerb: 'Ring',
        maxDistance: 5.5,
        category: 'bell',
      },
      hitObject: hitProxy,
      onFocusChange: (focused) => {
        targetFocus = focused ? 0.9 : 0;
      },
      onInteract: () => {
        chimeCount++;
        swingVel = chimeCount % 2 === 0 ? -5.8 : 5.8;
        particles.triggerBreezePulse(1.1);
        return 'Range Bell Rung';
      },
    });
  }

  // B. Spawn Deck Courtyard Lantern Dimmer Lever (left-front of spawn deck)
  {
    const lx = -1.75;
    const ly = deckY;
    const lz = 16.55;
    const switchPedestal = new THREE.Group();
    switchPedestal.position.set(lx, ly, lz);

    const base = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.46, 0.92, 0.4)), concreteTrimMat);
    base.position.y = 0.46;
    base.castShadow = true;
    base.receiveShadow = true;

    const topPlate = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.52, 0.08, 0.46)), darkCedarMat);
    topPlate.position.y = 0.96;
    topPlate.castShadow = true;

    const housing = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.24, 0.14, 0.28)), brushedBronzeMat);
    housing.position.y = 1.06;

    const leverPivot = new THREE.Group();
    leverPivot.position.set(0, 1.08, 0);
    const leverRod = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.022, 0.026, 0.36, 10)), brushedBronzeMat);
    leverRod.position.y = 0.18;
    const knobMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc96f4b,
        emissive: 0x000000,
        roughness: 0.45,
        metalness: 0.12,
      }),
    );
    const knob = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.068, 12, 10)), knobMat);
    knob.position.y = 0.38;
    leverPivot.add(leverRod, knob);

    const ring = createFocusHighlightRing(0.38);
    ring.position.y = 0.025;

    switchPedestal.add(base, topPlate, housing, leverPivot, ring);
    scene.add(switchPedestal);
    addBoxCollider(lx, ly + 0.52, lz, 0.48, 1.08, 0.44, 'concrete');

    const hitProxy = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.76, 1.48, 0.74)), hitProxyMat);
    hitProxy.position.set(lx, ly + 0.74, lz);
    scene.add(hitProxy);

    let lanternsBright = true;
    let leverAngle = -0.48;
    let focusAlpha = 0;
    let targetFocus = 0;

    animatedClosures.push((dt) => {
      const desiredAngle = lanternsBright ? -0.48 : 0.48;
      leverAngle = damp(leverAngle, desiredAngle, 13.0, dt);
      leverPivot.rotation.x = leverAngle;

      const targetEmissive = lanternsBright ? 1.35 : 0.25;
      lanternGlowMat.emissiveIntensity = damp(lanternGlowMat.emissiveIntensity, targetEmissive, 8.0, dt);

      focusAlpha = damp(focusAlpha, targetFocus, 14.0, dt);
      (ring.material as THREE.MeshBasicMaterial).opacity = focusAlpha;
      knobMat.emissive.setHex(targetFocus > 0.1 ? 0x6b2f15 : 0x000000);
      knobMat.emissiveIntensity = focusAlpha * 0.7;
    });

    interactables.push({
      meta: {
        id: 'deck-lantern-switch',
        label: 'Deck Lanterns',
        actionVerb: 'Dim',
        maxDistance: 5.5,
        category: 'switch',
      },
      hitObject: hitProxy,
      getPromptMeta: () => ({
        id: 'deck-lantern-switch',
        label: 'Deck Lanterns',
        actionVerb: lanternsBright ? 'Dim' : 'Brighten',
        maxDistance: 5.5,
        category: 'switch',
      }),
      onFocusChange: (focused) => {
        targetFocus = focused ? 0.9 : 0;
      },
      onInteract: () => {
        lanternsBright = !lanternsBright;
        return lanternsBright ? 'Deck Lanterns: Warm Glow' : 'Deck Lanterns: Soft Ember';
      },
    });
  }

  // C. Courtyard Wind Vane (west walkway — spins briskly & stirs golden dust particles)
  {
    const vx = -13.2;
    const vz = 11.4;
    const vaneGroup = new THREE.Group();
    vaneGroup.position.set(vx, 0, vz);

    const stoneFoot = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.32, 0.4, 0.26, 10)), concreteTrimMat);
    stoneFoot.position.y = 0.13;
    stoneFoot.castShadow = true;
    const pole = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.04, 0.055, 2.05, 10)), brushedBronzeMat);
    pole.position.y = 1.15;
    pole.castShadow = true;

    const spinner = new THREE.Group();
    spinner.position.y = 2.18;
    const hub = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.08, 0.08, 0.14, 12)), terracottaAccentMat);
    spinner.add(hub);
    const bladeGeo = trackGeo(new THREE.BoxGeometry(0.68, 0.12, 0.03));
    for (let i = 0; i < 4; i++) {
      const arm = new THREE.Group();
      arm.rotation.y = (i * Math.PI) / 2;
      const blade = new THREE.Mesh(bladeGeo, lightTimberMat);
      blade.position.set(0.38, 0, 0);
      blade.rotation.x = 0.35;
      blade.castShadow = true;
      arm.add(blade);
      spinner.add(arm);
    }

    const ring = createFocusHighlightRing(0.52);
    ring.position.y = 0.025;

    vaneGroup.add(stoneFoot, pole, spinner, ring);
    scene.add(vaneGroup);
    addContactShadow(vx, 0, vz, 1.05);
    addBoxCollider(vx, 1.1, vz, 0.65, 2.2, 0.65, 'concrete');

    const hitProxy = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.1, 2.4, 1.1)), hitProxyMat);
    hitProxy.position.set(vx, 1.2, vz);
    scene.add(hitProxy);

    let spinVel = 0.65;
    let focusAlpha = 0;
    let targetFocus = 0;

    animatedClosures.push((dt) => {
      spinVel = damp(spinVel, 0.65, 0.85, dt);
      spinner.rotation.y += spinVel * dt;
      focusAlpha = damp(focusAlpha, targetFocus, 14.0, dt);
      (ring.material as THREE.MeshBasicMaterial).opacity = focusAlpha;
    });

    interactables.push({
      meta: {
        id: 'courtyard-vane',
        label: 'Courtyard Wind Vane',
        actionVerb: 'Spin',
        maxDistance: 5.5,
        category: 'vane',
      },
      hitObject: hitProxy,
      onFocusChange: (focused) => {
        targetFocus = focused ? 0.9 : 0;
      },
      onInteract: () => {
        spinVel = 14.0;
        particles.triggerBreezePulse(1.6);
        return 'Golden Breeze Stirred';
      },
    });
  }

  // =========================================================================
  // 10. PHYSICAL AMMO REFILL STATION ON SPAWN DECK (Right of spawn, ~3.3m away)
  // =========================================================================
  const ammoStation = new AmmoStation(
    3.15,
    deckY,
    18.6,
    -0.52,
    woodDeckMat,
    darkCedarMat,
    brushedBronzeMat,
    isSoftwareGl,
  );
  scene.add(ammoStation.group);
  colliders.push(ammoStation.collider);
  addContactShadow(3.15, deckY, 18.6, 1.85, 1.25);

  // Zero-GC ambient updater (GPU shader dust + gentle shrub/banner sway + interactive prop springs)
  const updateAmbient = (elapsedTime: number, dt: number): void => {
    particles.update(elapsedTime, dt);

    for (let i = 0; i < swayProps.length; i++) {
      const p = swayProps[i];
      p.obj.rotation.z = p.baseRotZ + Math.sin(elapsedTime * 1.35 + p.phase) * p.amp;
      p.obj.rotation.x = Math.cos(elapsedTime * 1.05 + p.phase) * (p.amp * 0.65);
    }

    for (let i = 0; i < animatedClosures.length; i++) {
      animatedClosures[i](dt, elapsedTime);
    }
  };

  const dispose = (): void => {
    ammoStation.dispose();
    particles.dispose();
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
    textures.dispose();
    envRenderTarget.dispose();
  };

  return {
    scene,
    colliders,
    ramps,
    interactables,
    shootableTargets,
    bulletBlockers,
    ammoStation,
    particles,
    spawnPoint: {
      x: 0,
      y: deckY,
      z: 19.6,
      yaw: 0,
      pitch: -0.105,
    },
    updateAmbient,
    dispose,
  };
}
