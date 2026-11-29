import * as THREE from 'three';

export interface AmbientParticleOptions {
  count?: number;
  boundsX?: number;
  boundsZ?: number;
  minY?: number;
  maxY?: number;
  sunDirection: THREE.Vector3;
  sunColor: THREE.Color;
  skyColor: THREE.Color;
  groundColor: THREE.Color;
  fogColor: THREE.Color;
  fogDensity: number;
  pixelRatio: number;
}

/**
 * Procedural GPU-animated golden-hour dust & warm pollen particle system
 * built with a custom THREE.ShaderMaterial that integrates with the scene's
 * directional golden-hour lighting, hemisphere bounce, and FogExp2.
 */
export class AmbientParticleSystem {
  public readonly points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.ShaderMaterial;
  private breezeBoost = 0;

  constructor(options: AmbientParticleOptions) {
    const count = options.count ?? 320;
    const boundsX = options.boundsX ?? 36;
    const boundsZ = options.boundsZ ?? 44;
    const minY = options.minY ?? 0.45;
    const maxY = options.maxY ?? 7.4;

    const positions = new Float32Array(count * 3);
    const phases = new Float32Array(count);
    const scales = new Float32Array(count);
    const speeds = new Float32Array(count);
    const warmth = new Float32Array(count);

    // Deterministic LCG for crisp repeatable aesthetic distribution
    let seed = 7319;
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    for (let i = 0; i < count; i++) {
      positions[i * 3 + 0] = (rand() - 0.5) * boundsX;
      positions[i * 3 + 1] = minY + rand() * (maxY - minY);
      positions[i * 3 + 2] = (rand() - 0.5) * boundsZ;

      phases[i] = rand() * Math.PI * 2;
      // Mix of delicate fine dust specs and slightly larger soft sunlit pollen flecks
      scales[i] = 0.65 + Math.pow(rand(), 1.7) * 1.65;
      speeds[i] = 0.22 + rand() * 0.45;
      warmth[i] = rand();
    }

    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    this.geometry.setAttribute('aScale', new THREE.BufferAttribute(scales, 1));
    this.geometry.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
    this.geometry.setAttribute('aWarmth', new THREE.BufferAttribute(warmth, 1));

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: Math.min(options.pixelRatio, 2) },
        uMinY: { value: minY },
        uMaxY: { value: maxY },
        uBreezeBoost: { value: 0 },
        uSunDir: { value: options.sunDirection.clone().normalize() },
        uSunColor: { value: options.sunColor.clone() },
        uSkyColor: { value: options.skyColor.clone() },
        uGroundColor: { value: options.groundColor.clone() },
        uFogColor: { value: options.fogColor.clone() },
        uFogDensity: { value: options.fogDensity },
      },
      vertexShader: /* glsl */ `
        attribute float aPhase;
        attribute float aScale;
        attribute float aSpeed;
        attribute float aWarmth;

        uniform float uTime;
        uniform float uPixelRatio;
        uniform float uMinY;
        uniform float uMaxY;
        uniform float uBreezeBoost;
        uniform vec3 uSunDir;

        varying float vFogDepth;
        varying float vAlpha;
        varying float vWarmth;
        varying float vSunScatter;
        varying float vTwinkle;

        void main() {
          vec3 pos = position;
          float t = uTime * aSpeed + aPhase;

          // Gentle layered golden-hour thermal & courtyard breeze drift
          float breezeAmp = 1.0 + uBreezeBoost * 1.45;
          pos.x += (sin(t * 0.95 + pos.z * 0.14) * 0.65 + sin(t * 0.37) * 0.35) * breezeAmp;
          pos.z += (cos(t * 0.82 + pos.x * 0.12) * 0.6 + cos(t * 0.41) * 0.3) * breezeAmp;

          // Slow upward thermal drift wrapped smoothly inside [uMinY, uMaxY]
          float spanY = max(0.001, uMaxY - uMinY);
          float driftY = (uTime * (0.065 + aSpeed * 0.08) + aPhase * 0.6);
          pos.y = uMinY + mod((pos.y - uMinY) + driftY, spanY);
          pos.y += sin(t * 1.25) * 0.18;

          // Soft vertical boundary fade so wrapped motes never pop in/out
          float normY = clamp((pos.y - uMinY) / spanY, 0.0, 1.0);
          float edgeFade = smoothstep(0.0, 0.14, normY) * smoothstep(1.0, 0.84, normY);

          vec4 worldPosition = modelMatrix * vec4(pos, 1.0);
          vec4 mvPosition = viewMatrix * worldPosition;
          vFogDepth = -mvPosition.z;

          // Forward/side golden sunlight scattering (motes sparkle subtly when backlit by sun)
          vec3 viewToParticle = normalize(worldPosition.xyz - cameraPosition);
          float sunAlign = max(dot(viewToParticle, normalize(uSunDir)), 0.0);
          vSunScatter = pow(sunAlign, 3.0) * 0.7 + 0.3;

          // Gentle organic twinkle
          vTwinkle = 0.72 + 0.28 * sin(uTime * (1.3 + aSpeed * 1.4) + aPhase * 3.1);
          vWarmth = aWarmth;

          // Distance fade right in front of lens so motes never obscure the crosshair
          float nearFade = smoothstep(0.85, 2.6, vFogDepth);
          vAlpha = edgeFade * nearFade * vTwinkle;

          // Perspective-attenuated point size clamped for crisp cozy readability
          float pointSize = (46.0 * aScale * uPixelRatio) / max(1.2, vFogDepth);
          gl_PointSize = clamp(pointSize, 2.2, 16.0 * uPixelRatio);

          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uSunColor;
        uniform vec3 uSkyColor;
        uniform vec3 uGroundColor;
        uniform vec3 uFogColor;
        uniform float uFogDensity;

        varying float vFogDepth;
        varying float vAlpha;
        varying float vWarmth;
        varying float vSunScatter;
        varying float vTwinkle;

        void main() {
          // Soft circular bokeh dust disc with warm core & feathered outer halo
          vec2 c = gl_PointCoord - vec2(0.5);
          float distSq = dot(c, c);
          if (distSq > 0.25) discard;

          float dist = sqrt(distSq) * 2.0; // 0 at center -> 1 at edge
          float core = exp(-dist * dist * 5.2);
          float halo = smoothstep(1.0, 0.12, dist) * 0.42;
          float shape = clamp(core + halo, 0.0, 1.0);

          // Cozy golden-hour lighting color blend (sun key + pastel hemisphere bounce)
          vec3 hemiBounce = mix(uGroundColor, uSkyColor, 0.45);
          vec3 creamMote = vec3(1.0, 0.96, 0.87);
          vec3 goldenMote = mix(creamMote, uSunColor * 1.15, 0.45 + vWarmth * 0.45);
          vec3 litColor = mix(hemiBounce * 1.15, goldenMote, 0.58 + vSunScatter * 0.42);

          // Subtle bright warm glint in the exact center of the mote
          litColor += uSunColor * core * 0.28 * vSunScatter * vTwinkle;

          // Exact FogExp2 integration matching Three.js scene.fog
          float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
          fogFactor = clamp(fogFactor, 0.0, 1.0);
          vec3 finalColor = mix(litColor, uFogColor, fogFactor * 0.85);

          // Gracefully fade distant motes out into horizon fog
          float finalAlpha = shape * vAlpha * (0.48 + 0.26 * vSunScatter) * (1.0 - fogFactor * 0.82);
          if (finalAlpha < 0.01) discard;

          gl_FragColor = vec4(finalColor, finalAlpha);
        }
      `,
    });

    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 2;
  }

  /**
   * Triggers a gentle breeze/shimmer wave through the floating courtyard dust
   * (e.g., when ringing the range bell or spinning the courtyard weathervane).
   */
  public triggerBreezePulse(strength = 1.0): void {
    this.breezeBoost = Math.min(2.2, this.breezeBoost + strength);
  }

  public setPixelRatio(pixelRatio: number): void {
    this.material.uniforms.uPixelRatio.value = Math.min(pixelRatio, 2);
  }

  public syncFog(fog: THREE.FogExp2): void {
    this.material.uniforms.uFogColor.value.copy(fog.color);
    this.material.uniforms.uFogDensity.value = fog.density;
  }

  public update(elapsedTime: number, dt: number): void {
    this.material.uniforms.uTime.value = elapsedTime;
    if (this.breezeBoost > 0.001) {
      this.breezeBoost *= Math.exp(-1.15 * dt);
      if (this.breezeBoost < 0.001) this.breezeBoost = 0;
      this.material.uniforms.uBreezeBoost.value = this.breezeBoost;
    }
  }

  public dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
