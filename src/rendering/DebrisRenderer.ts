import * as THREE from 'three';
import type { DebrisSystem } from '@/simulation/debris';
import { VOXEL_SCALE, WORLD_SIZE_X, WORLD_SIZE_Z } from '@/world/VoxelWorld';

/**
 * Renders pooled tumbling micro-voxel debris via a single InstancedMesh,
 * lightweight soft visual particles (dust, steam, smoke, embers, ash, rain),
 * drifting ambient miniature clouds, and the interactive rain-tool cloud.
 */
export class DebrisRenderer {
  readonly group = new THREE.Group();

  private debrisMesh: THREE.InstancedMesh;
  private debrisGeo: THREE.BoxGeometry;
  private debrisMat: THREE.MeshStandardMaterial;

  private particleGeo: THREE.BufferGeometry;
  private particleMat: THREE.ShaderMaterial;
  private particlePoints: THREE.Points;
  private pPos: Float32Array;
  private pCol: Float32Array;
  private pSize: Float32Array;
  private pAlpha: Float32Array;

  private clouds: Array<{ mesh: THREE.Group; speed: number; baseY: number }> = [];
  private rainCloud: THREE.Group;
  private rainCloudOpacity = 0;

  private dummy = new THREE.Object3D();
  private tmpColor = new THREE.Color();

  constructor() {
    // 1. Pooled instanced micro-voxel cubes
    this.debrisGeo = new THREE.BoxGeometry(VOXEL_SCALE, VOXEL_SCALE, VOXEL_SCALE);
    this.debrisMat = new THREE.MeshStandardMaterial({
      roughness: 0.85,
      metalness: 0.04,
    });
    this.debrisMesh = new THREE.InstancedMesh(this.debrisGeo, this.debrisMat, 800);
    this.debrisMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.debrisMesh.castShadow = true;
    this.debrisMesh.receiveShadow = true;
    this.debrisMesh.count = 0;
    this.debrisMesh.frustumCulled = false;
    this.group.add(this.debrisMesh);

    // 2. Pooled soft procedural particles
    const maxP = 1200;
    this.pPos = new Float32Array(maxP * 3);
    this.pCol = new Float32Array(maxP * 3);
    this.pSize = new Float32Array(maxP);
    this.pAlpha = new Float32Array(maxP);

    this.particleGeo = new THREE.BufferGeometry();
    this.particleGeo.setAttribute('position', new THREE.BufferAttribute(this.pPos, 3));
    this.particleGeo.setAttribute('aColor', new THREE.BufferAttribute(this.pCol, 3));
    this.particleGeo.setAttribute('aSize', new THREE.BufferAttribute(this.pSize, 1));
    this.particleGeo.setAttribute('aAlpha', new THREE.BufferAttribute(this.pAlpha, 1));

    this.particleMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uPixelRatio: { value: Math.min(2, window.devicePixelRatio || 1) },
      },
      vertexShader: /* glsl */ `
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        uniform float uPixelRatio;
        varying vec3 vColor;
        varying float vAlpha;

        void main() {
          vColor = aColor;
          vAlpha = aAlpha;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPos;
          gl_PointSize = clamp(aSize * uPixelRatio * (185.0 / max(1.0, -mvPos.z)), 2.0, 56.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vAlpha;

        void main() {
          vec2 c = gl_PointCoord - vec2(0.5);
          float r = length(c);
          if (r > 0.5) discard;
          float soft = smoothstep(0.5, 0.08, r);
          gl_FragColor = vec4(vColor, vAlpha * soft);
        }
      `,
    });

    this.particlePoints = new THREE.Points(this.particleGeo, this.particleMat);
    this.particlePoints.frustumCulled = false;
    this.particlePoints.renderOrder = 5;
    this.group.add(this.particlePoints);

    // 3. Stylized handcrafted flat-bottomed layered cloud banks (avoiding crude plain spheres!)
    const cloudMat = new THREE.MeshStandardMaterial({
      color: '#EAE7DE',
      roughness: 0.96,
      metalness: 0.0,
      flatShading: true,
      transparent: true,
      opacity: 0.62,
    });
    const puffGeo = new THREE.DodecahedronGeometry(1, 1);
    const slabGeo = new THREE.CylinderGeometry(1.4, 1.65, 0.36, 7);
    const cloudConfigs = [
      { x: -16, y: 18.2, z: -12, s: 1.35, speed: 0.28 },
      { x: 6, y: 19.2, z: -15, s: 1.55, speed: 0.22 },
      { x: 17, y: 17.6, z: 10, s: 1.15, speed: 0.34 },
      { x: -9, y: 18.4, z: 15, s: 1.25, speed: 0.25 },
    ];
    for (const cfg of cloudConfigs) {
      const g = new THREE.Group();
      const base = new THREE.Mesh(slabGeo, cloudMat);
      base.scale.set(1.35 * cfg.s, 0.85 * cfg.s, 0.82 * cfg.s);
      g.add(base);
      const puffs: Array<[number, number, number, number, number]> = [
        [-0.35, 0.28, 0.05, 1.05, 0.48],
        [0.55, 0.22, -0.1, 0.92, 0.42],
        [-1.15, 0.12, 0.12, 0.72, 0.34],
        [1.25, 0.10, 0.08, 0.68, 0.32],
      ];
      for (const [px, py, pz, rx, ry] of puffs) {
        const m = new THREE.Mesh(puffGeo, cloudMat);
        m.position.set(px * cfg.s, py * cfg.s, pz * cfg.s);
        m.scale.set(rx * cfg.s, ry * cfg.s, rx * 0.72 * cfg.s);
        g.add(m);
      }
      g.position.set(cfg.x, cfg.y, cfg.z);
      this.group.add(g);
      this.clouds.push({ mesh: g, speed: cfg.speed, baseY: cfg.y });
    }

    // 4. Localized rain cloud for Rain tool
    const rainMat = new THREE.MeshStandardMaterial({
      color: '#6E7A82',
      roughness: 0.95,
      transparent: true,
      opacity: 0.86,
    });
    this.rainCloud = new THREE.Group();
    const rPuffs: Array<[number, number, number, number]> = [
      [0, 0, 0, 1.35],
      [-1.0, -0.1, 0.25, 0.95],
      [1.0, -0.1, -0.2, 1.0],
      [0.15, 0.22, -0.55, 0.9],
      [-0.25, 0.15, 0.65, 0.88],
    ];
    for (const [px, py, pz, s] of rPuffs) {
      const m = new THREE.Mesh(puffGeo, rainMat);
      m.position.set(px, py, pz);
      m.scale.set(s * 1.15, s * 0.56, s * 1.0);
      this.rainCloud.add(m);
    }
    this.rainCloud.visible = false;
    this.group.add(this.rainCloud);
  }

  update(
    debris: DebrisSystem,
    activeRain: { x: number; z: number; radius: number } | null,
    realDt: number,
    timeSec: number,
    volcanoAshFactor: number
  ): void {
    const halfX = WORLD_SIZE_X * 0.5;
    const halfZ = WORLD_SIZE_Z * 0.5;

    // Update instanced debris cubes
    let count = 0;
    for (let i = 0; i < debris.debris.length; i++) {
      const d = debris.debris[i];
      if (!d.active) continue;

      this.dummy.position.set(
        (d.x - halfX) * VOXEL_SCALE,
        d.y * VOXEL_SCALE,
        (d.z - halfZ) * VOXEL_SCALE
      );
      this.dummy.rotation.set(d.rx, d.ry, d.rz);
      const fadeOut = d.life > d.maxLife - 0.45 ? Math.max(0.05, (d.maxLife - d.life) / 0.45) : 1;
      const s = d.scale * fadeOut;
      this.dummy.scale.set(s, s, s);
      this.dummy.updateMatrix();
      this.debrisMesh.setMatrixAt(count, this.dummy.matrix);

      if (d.emissive > 0.1) {
        this.tmpColor.setRGB(
          Math.min(1, d.r + d.emissive * 0.95),
          Math.min(1, d.g + d.emissive * 0.42),
          Math.max(0, d.b * 0.5)
        );
      } else {
        this.tmpColor.setRGB(d.r, d.g, d.b);
      }
      this.debrisMesh.setColorAt(count, this.tmpColor);
      count++;
    }
    this.debrisMesh.count = count;
    this.debrisMesh.instanceMatrix.needsUpdate = true;
    if (this.debrisMesh.instanceColor) this.debrisMesh.instanceColor.needsUpdate = true;

    // Update soft visual particles
    let pCount = 0;
    for (let i = 0; i < debris.particles.length; i++) {
      const p = debris.particles[i];
      if (!p.active) continue;
      const t = p.life / Math.max(0.01, p.maxLife);
      const fade = t < 0.15 ? t / 0.15 : 1 - (t - 0.15) / 0.85;

      const idx3 = pCount * 3;
      this.pPos[idx3] = (p.x - halfX) * VOXEL_SCALE;
      this.pPos[idx3 + 1] = p.y * VOXEL_SCALE;
      this.pPos[idx3 + 2] = (p.z - halfZ) * VOXEL_SCALE;

      this.pCol[idx3] = p.r;
      this.pCol[idx3 + 1] = p.g;
      this.pCol[idx3 + 2] = p.b;

      this.pSize[pCount] = p.size * (p.kind === 'rain' ? 0.55 : 1.0);
      this.pAlpha[pCount] = Math.max(0, p.alpha * fade);
      pCount++;
    }
    this.particleGeo.setDrawRange(0, pCount);
    this.particleGeo.attributes.position.needsUpdate = true;
    this.particleGeo.attributes.aColor.needsUpdate = true;
    this.particleGeo.attributes.aSize.needsUpdate = true;
    this.particleGeo.attributes.aAlpha.needsUpdate = true;

    // Drift ambient clouds gently across diorama
    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i];
      c.mesh.position.x += c.speed * realDt;
      c.mesh.position.y = c.baseY + Math.sin(timeSec * 0.4 + i * 2.1) * 0.14;
      if (c.mesh.position.x > 27) c.mesh.position.x = -27;
      // Darken clouds subtly during ashfall/eruption
      const firstMesh = c.mesh.children[0] as THREE.Mesh;
      const mat = firstMesh.material as THREE.MeshStandardMaterial;
      const tone = 0.91 - volcanoAshFactor * 0.35;
      mat.color.setRGB(tone, tone * 0.99, tone * 0.95);
    }

    // Rain tool localized cloud
    if (activeRain) {
      this.rainCloudOpacity = Math.min(1, this.rainCloudOpacity + realDt * 4.5);
      const wx = (activeRain.x - halfX) * VOXEL_SCALE;
      const wz = (activeRain.z - halfZ) * VOXEL_SCALE;
      const s = Math.max(0.75, activeRain.radius * VOXEL_SCALE * 0.48);
      this.rainCloud.position.lerp(new THREE.Vector3(wx, 11.4, wz), Math.min(1, realDt * 12));
      this.rainCloud.scale.set(s, 0.85, s);
      this.rainCloud.visible = true;
    } else {
      this.rainCloudOpacity = Math.max(0, this.rainCloudOpacity - realDt * 3.0);
      if (this.rainCloudOpacity <= 0.02) {
        this.rainCloud.visible = false;
      }
    }
  }

  dispose(): void {
    this.debrisGeo.dispose();
    this.debrisMat.dispose();
    this.particleGeo.dispose();
    this.particleMat.dispose();
  }
}
