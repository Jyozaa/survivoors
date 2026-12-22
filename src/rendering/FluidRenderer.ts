import * as THREE from 'three';
import type { WaterRipple } from '@/simulation/debris';
import type { FluidHeatSystem } from '@/simulation/fluids';
import { VOXEL_SCALE } from '@/world/VoxelWorld';

const MAX_RIPPLES = 12;

/**
 * Renders live simulated surface water (with waterfalls & turbulence foam) and molten lava
 * directly from FluidHeatSystem.
 *
 * Performance optimization:
 * - Tracks `fluids.fluidRevision` so geometry is ONLY rebuilt when simulated fluids actually change!
 * - Zero geometry rebuilds while paused or calm; GLSL shaders continue animating smoothly at 0 CPU cost.
 */
export class FluidRenderer {
  readonly group = new THREE.Group();

  private waterMesh: THREE.Mesh;
  private waterGeo: THREE.BufferGeometry;
  private waterMat: THREE.ShaderMaterial;

  private lavaMesh: THREE.Mesh;
  private lavaGeo: THREE.BufferGeometry;
  private lavaMat: THREE.ShaderMaterial;

  private rippleCenters: THREE.Vector4[];
  private lastFluidRevision = -1;
  private rebuildCooldown = 0;

  constructor() {
    this.rippleCenters = Array.from({ length: MAX_RIPPLES }, () => new THREE.Vector4(0, 0, 0, -1));

    this.waterGeo = new THREE.BufferGeometry();
    this.waterMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: new THREE.Vector3(0.55, 0.78, 0.32).normalize() },
        uDayLight: { value: 1.0 },
        uRipples: { value: this.rippleCenters },
      },
      vertexShader: /* glsl */ `
        attribute float aDepth;
        attribute vec2 aFlow;
        attribute float aFoam;
        uniform float uTime;
        varying float vDepth;
        varying vec2 vFlow;
        varying float vFoam;
        varying vec3 vWorldPos;
        varying vec3 vNormal;

        void main() {
          vDepth = aDepth;
          vFlow = aFlow;
          vFoam = aFoam;
          vec3 pos = position;
          float wave = sin(pos.x * 2.8 + uTime * 2.1 + aFlow.x * 4.0) * 0.018
                     + cos(pos.z * 3.1 - uTime * 1.7 + aFlow.y * 4.0) * 0.015;
          pos.y += wave * min(1.0, aDepth * 1.4) * (1.0 - aFoam * 0.5);
          vec4 wp = modelMatrix * vec4(pos, 1.0);
          vWorldPos = wp.xyz;
          vNormal = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform float uDayLight;
        uniform vec4 uRipples[${MAX_RIPPLES}];

        varying float vDepth;
        varying vec2 vFlow;
        varying float vFoam;
        varying vec3 vWorldPos;
        varying vec3 vNormal;

        void main() {
          float depthT = clamp(vDepth / 3.6, 0.0, 1.0);
          vec3 shallowCol = vec3(0.54, 0.77, 0.83);
          vec3 midCol     = vec3(0.40, 0.65, 0.74);
          vec3 deepCol    = vec3(0.24, 0.46, 0.57);

          vec3 col = mix(shallowCol, midCol, smoothstep(0.0, 0.45, depthT));
          col = mix(col, deepCol, smoothstep(0.45, 1.0, depthT));

          // Animated directional river currents & waterfall streaks
          float flowMag = length(vFlow);
          vec2 uvFlow = vWorldPos.xz * 2.3 - vFlow * uTime * 1.3;
          float caustics = sin(uvFlow.x * 2.4 + uTime * 1.9) * cos(uvFlow.y * 2.1 - uTime * 1.5);
          col += vec3(0.06, 0.08, 0.09) * caustics * (0.45 + flowMag * 0.6);

          // Shoreline foam + fast-current & waterfall whitewater streaks
          float shoreFoam = (1.0 - smoothstep(0.04, 0.36, vDepth)) * 0.30;
          float currentFoam = smoothstep(0.16, 0.55, flowMag) * 0.18;
          float fallStreaks = vFoam * (0.48 + 0.32 * sin(vWorldPos.y * 9.0 + uTime * 7.5));
          col = mix(col, vec3(0.93, 0.96, 0.98), clamp(shoreFoam + currentFoam + fallStreaks, 0.0, 0.72));

          // Interactive concentric touch ripples
          float rippleGlow = 0.0;
          for (int i = 0; i < ${MAX_RIPPLES}; i++) {
            vec4 rp = uRipples[i];
            if (rp.w >= 0.0) {
              float dist = length(vWorldPos.xz - rp.xz);
              float radius = rp.w;
              float ring = exp(-pow((dist - radius) * 5.2, 2.0));
              float ring2 = exp(-pow((dist - radius * 0.62) * 6.0, 2.0)) * 0.6;
              float fade = clamp(1.0 - rp.y, 0.0, 1.0);
              rippleGlow += (ring + ring2) * fade * 0.55;
            }
          }
          col += vec3(0.32, 0.40, 0.44) * rippleGlow;

          float ndl = max(0.38, dot(normalize(vNormal), uSunDir));
          col *= mix(0.55, 1.06, uDayLight) * (0.82 + 0.24 * ndl);

          float alpha = mix(0.70, 0.91, depthT);
          alpha = clamp(alpha + rippleGlow * 0.25 + vFoam * 0.18, 0.0, 0.95);
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });

    this.waterMesh = new THREE.Mesh(this.waterGeo, this.waterMat);
    this.waterMesh.renderOrder = 2;
    this.group.add(this.waterMesh);

    this.lavaGeo = new THREE.BufferGeometry();
    this.lavaMat = new THREE.ShaderMaterial({
      transparent: false,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
      },
      vertexShader: /* glsl */ `
        attribute float aTemp;
        uniform float uTime;
        varying float vTemp;
        varying vec3 vWorldPos;

        void main() {
          vTemp = aTemp;
          vec3 pos = position;
          pos.y += sin(pos.x * 3.5 + uTime * 2.4) * cos(pos.z * 3.2 - uTime * 1.9) * 0.015 * aTemp;
          vec4 wp = modelMatrix * vec4(pos, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        varying float vTemp;
        varying vec3 vWorldPos;

        void main() {
          float n = sin(vWorldPos.x * 4.2 + uTime * 1.6) * cos(vWorldPos.z * 3.9 - uTime * 1.3);
          float pulse = 0.5 + 0.5 * n;
          float t = clamp(vTemp, 0.0, 1.0);

          vec3 crust = vec3(0.18, 0.16, 0.16);
          vec3 magma = vec3(0.92, 0.36, 0.15);
          vec3 hot   = vec3(0.99, 0.78, 0.35);

          vec3 col = mix(crust, magma, smoothstep(0.18, 0.62, t + pulse * 0.12));
          col = mix(col, hot, smoothstep(0.65, 1.0, t + pulse * 0.16));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    this.lavaMesh = new THREE.Mesh(this.lavaGeo, this.lavaMat);
    this.lavaMesh.renderOrder = 3;
    this.group.add(this.lavaMesh);
  }

  invalidate(): void {
    this.lastFluidRevision = -1;
  }

  update(
    fluids: FluidHeatSystem,
    ripples: WaterRipple[],
    timeSeconds: number,
    dayLight: number,
    realDt = 0.016,
    force = false
  ): void {
    this.waterMat.uniforms.uTime.value = timeSeconds;
    this.waterMat.uniforms.uDayLight.value = dayLight;
    this.lavaMat.uniforms.uTime.value = timeSeconds;

    const halfX = fluids.sizeX * 0.5;
    const halfZ = fluids.sizeZ * 0.5;

    for (let i = 0; i < MAX_RIPPLES; i++) {
      if (i < ripples.length) {
        const r = ripples[i];
        const progress = r.age / Math.max(0.01, r.maxAge);
        const wx = (r.x - halfX) * VOXEL_SCALE;
        const wz = (r.z - halfZ) * VOXEL_SCALE;
        this.rippleCenters[i].set(wx, progress, wz, progress * r.maxRadius * VOXEL_SCALE);
      } else {
        this.rippleCenters[i].set(0, 0, 0, -1);
      }
    }

    this.rebuildCooldown = Math.max(0, this.rebuildCooldown - realDt);
    // Rebuild GPU buffers ONLY when simulated fluid state actually changed (0 rebuilds when paused!)
    if (force || (fluids.fluidRevision !== this.lastFluidRevision && this.rebuildCooldown <= 0)) {
      this.lastFluidRevision = fluids.fluidRevision;
      this.rebuildCooldown = 0.08; // Cap mesh rebuild cadence to ~12.5 Hz even at 10x speed
      this.rebuildWaterMesh(fluids);
      this.rebuildLavaMesh(fluids);
    }
  }

  private rebuildWaterMesh(fluids: FluidHeatSystem): void {
    const sx = fluids.sizeX;
    const sz = fluids.sizeZ;
    const halfX = sx * 0.5;
    const halfZ = sz * 0.5;

    const positions: number[] = [];
    const normals: number[] = [];
    const depths: number[] = [];
    const flows: number[] = [];
    const foams: number[] = [];
    const indices: number[] = [];
    let vCount = 0;

    const pushQuad = (
      ax: number, ay: number, az: number,
      bx: number, by: number, bz: number,
      cx: number, cy: number, cz: number,
      dx: number, dy: number, dz: number,
      nx: number, ny: number, nz: number,
      d: number, vx: number, vz: number, foam: number
    ) => {
      positions.push(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz);
      normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
      depths.push(d, d, d, d);
      flows.push(vx, vz, vx, vz, vx, vz, vx, vz);
      foams.push(foam, foam, foam, foam);
      indices.push(vCount, vCount + 1, vCount + 2, vCount, vCount + 2, vCount + 3);
      vCount += 4;
    };

    for (let z = 0; z < sz; z++) {
      const row = z * sx;
      for (let x = 0; x < sx; x++) {
        const i = row + x;
        const d = fluids.waterDepth[i];
        if (d < 0.045) continue;

        const surfVox = fluids.groundY[i] + d;
        const surfY = surfVox * VOXEL_SCALE;
        const x0 = (x - halfX) * VOXEL_SCALE;
        const x1 = (x + 1 - halfX) * VOXEL_SCALE;
        const z0 = (z - halfZ) * VOXEL_SCALE;
        const z1 = (z + 1 - halfZ) * VOXEL_SCALE;
        const vx = fluids.waterVelX[i];
        const vz = fluids.waterVelZ[i];

        // Top water quad
        pushQuad(x0, surfY, z1, x1, surfY, z1, x1, surfY, z0, x0, surfY, z0, 0, 1, 0, d, vx, vz, 0);

        // Waterfall curtains & whitewater foam wherever water drops >= 1.15 voxels over a ledge!
        if (x + 1 < sx) {
          const nSurf = fluids.groundY[i + 1] + fluids.waterDepth[i + 1];
          if (surfVox - nSurf >= 1.15 && fluids.waterDepth[i + 1] > 0.02) {
            const dropY = nSurf * VOXEL_SCALE;
            pushQuad(x1, dropY, z1, x1, dropY, z0, x1, surfY, z0, x1, surfY, z1, 1, 0, 0, d, vx, vz, 1);
          }
        }
        if (z + 1 < sz) {
          const nSurf = fluids.groundY[i + sx] + fluids.waterDepth[i + sx];
          if (surfVox - nSurf >= 1.15 && fluids.waterDepth[i + sx] > 0.02) {
            const dropY = nSurf * VOXEL_SCALE;
            pushQuad(x0, dropY, z1, x1, dropY, z1, x1, surfY, z1, x0, surfY, z1, 0, 0, 1, d, vx, vz, 1);
          }
        }

        // Open cuboid border cross-section waterfall/skirt
        if (z === sz - 1 || x === sx - 1) {
          const botY = fluids.groundY[i] * VOXEL_SCALE;
          if (z === sz - 1) {
            pushQuad(x0, botY, z1, x1, botY, z1, x1, surfY, z1, x0, surfY, z1, 0, 0, 1, d, vx, vz, 0.35);
          }
          if (x === sx - 1) {
            pushQuad(x1, botY, z1, x1, botY, z0, x1, surfY, z0, x1, surfY, z1, 1, 0, 0, d, vx, vz, 0.35);
          }
        }
      }
    }

    this.waterGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    this.waterGeo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    this.waterGeo.setAttribute('aDepth', new THREE.Float32BufferAttribute(depths, 1));
    this.waterGeo.setAttribute('aFlow', new THREE.Float32BufferAttribute(flows, 2));
    this.waterGeo.setAttribute('aFoam', new THREE.Float32BufferAttribute(foams, 1));
    this.waterGeo.setIndex(indices);
    this.waterMesh.visible = vCount > 0;
  }

  private rebuildLavaMesh(fluids: FluidHeatSystem): void {
    const sx = fluids.sizeX;
    const sz = fluids.sizeZ;
    const halfX = sx * 0.5;
    const halfZ = sz * 0.5;

    const positions: number[] = [];
    const temps: number[] = [];
    const indices: number[] = [];
    let vCount = 0;

    for (let z = 0; z < sz; z++) {
      const row = z * sx;
      for (let x = 0; x < sx; x++) {
        const i = row + x;
        const d = fluids.lavaDepth[i];
        if (d < 0.03) continue;

        const surfY = (fluids.groundY[i] + Math.max(0.22, d)) * VOXEL_SCALE;
        const x0 = (x - halfX) * VOXEL_SCALE;
        const x1 = (x + 1 - halfX) * VOXEL_SCALE;
        const z0 = (z - halfZ) * VOXEL_SCALE;
        const z1 = (z + 1 - halfZ) * VOXEL_SCALE;
        const t = fluids.lavaTemp[i];

        positions.push(x0, surfY, z1, x1, surfY, z1, x1, surfY, z0, x0, surfY, z0);
        temps.push(t, t, t, t);
        indices.push(vCount, vCount + 1, vCount + 2, vCount, vCount + 2, vCount + 3);
        vCount += 4;
      }
    }

    if (vCount > 0) {
      this.lavaGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      this.lavaGeo.setAttribute('aTemp', new THREE.Float32BufferAttribute(temps, 1));
      this.lavaGeo.setIndex(indices);
      this.lavaMesh.visible = true;
    } else {
      this.lavaMesh.visible = false;
    }
  }

  dispose(): void {
    this.waterGeo.dispose();
    this.waterMat.dispose();
    this.lavaGeo.dispose();
    this.lavaMat.dispose();
  }
}
