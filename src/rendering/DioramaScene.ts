import * as THREE from 'three';
import type { GameSettings, SelectionTarget, ToolId } from '@/core/types';
import type { SimulationEngine } from '@/simulation/SimulationEngine';
import {
  CHUNKS_X,
  CHUNKS_Y,
  CHUNKS_Z,
  TOTAL_CHUNKS,
  VOXEL_SCALE,
  type VoxelRaycastHit,
  WORLD_SIZE_X,
  WORLD_SIZE_Z,
} from '@/world/VoxelWorld';
import { CharacterRenderer } from './CharacterRenderer';
import { buildChunkGeometry, createVoxelTerrainMaterial } from './ChunkMesher';
import { DebrisRenderer } from './DebrisRenderer';
import { FluidRenderer } from './FluidRenderer';

export interface BrushHoverState {
  visible: boolean;
  hit: VoxelRaycastHit | null;
  waterHit: { x: number; y: number; z: number } | null;
}

/**
 * Three.js WebGL 2 diorama scene manager.
 * Renders the 192-chunk micro-voxel cuboid, animated GLSL water & lava, pooled debris/particles,
 * smooth non-blocky villagers & wildlife, grounding shadow, brush forecast, and damped diorama camera.
 */
export class DioramaScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;

  private terrainGroup = new THREE.Group();
  private chunkMeshes: Array<THREE.Mesh | null> = new Array(TOTAL_CHUNKS).fill(null);
  private terrainMat: THREE.MeshStandardMaterial;

  private fluidRenderer = new FluidRenderer();
  private debrisRenderer = new DebrisRenderer();
  private characterRenderer = new CharacterRenderer();

  // Lighting
  private sunLight: THREE.DirectionalLight;
  private fillLight: THREE.HemisphereLight;
  private rimLight: THREE.DirectionalLight;
  private volcanoLight: THREE.PointLight;
  private shadowPlane: THREE.Mesh;

  // Brush forecast indicator
  private brushRing: THREE.Mesh;
  private brushRingMat: THREE.MeshBasicMaterial;
  private craterRing: THREE.Mesh;
  private craterRingMat: THREE.MeshBasicMaterial;

  // Damped diorama orbit camera state
  private target = new THREE.Vector3(0, 3.1, 0.4);
  private desiredTarget = new THREE.Vector3(0, 3.1, 0.4);
  private yaw = 0.54; // ~31° azimuth: NW volcano back-left, SE village front-right!
  private desiredYaw = 0.54;
  private pitch = 0.60; // ~34.5° elevation: museum three-quarter diorama angle
  private desiredPitch = 0.60;
  private distance = 66;
  private desiredDistance = 66;

  private introProgress = 0; // 0..1 smooth 1.2s reveal, cancelable
  private introActive = true;
  private followVillagerId: string | null = null;

  private raycaster = new THREE.Raycaster();
  private ndc = new THREE.Vector2();
  private waterPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -4.2);

  private clockTime = 0;
  private fpsSamples: number[] = [];
  currentFps = 60;

  private disposed = false;

  constructor(canvas: HTMLCanvasElement, engine: SimulationEngine, settings: GameSettings) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: settings.quality !== 'low',
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(settings.quality === 'high' ? 2 : 1.5, window.devicePixelRatio || 1));
    this.renderer.setSize(canvas.clientWidth || window.innerWidth, canvas.clientHeight || window.innerHeight, false);
    this.renderer.shadowMap.enabled = settings.quality !== 'low';
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#212621');

    // Low-FOV telephoto perspective camera (26°) for crisp miniature geological diorama look
    const aspect = (canvas.clientWidth || window.innerWidth) / Math.max(1, canvas.clientHeight || window.innerHeight);
    this.camera = new THREE.PerspectiveCamera(26, aspect, 0.5, 240);

    // Balanced warm daylight key + cool sky/ground fill + gentle rim
    this.fillLight = new THREE.HemisphereLight('#DCE7EE', '#534C42', 0.88);
    this.scene.add(this.fillLight);

    this.sunLight = new THREE.DirectionalLight('#FFF3DC', 2.05);
    this.sunLight.position.set(22, 34, 18);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(settings.quality === 'high' ? 2048 : 1024, settings.quality === 'high' ? 2048 : 1024);
    this.sunLight.shadow.camera.near = 6;
    this.sunLight.shadow.camera.far = 90;
    const d = 24;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0008;
    this.sunLight.shadow.normalBias = 0.04;
    this.scene.add(this.sunLight);

    this.rimLight = new THREE.DirectionalLight('#9EBBD0', 0.45);
    this.rimLight.position.set(-22, 16, -20);
    this.scene.add(this.rimLight);

    // Volcanic crater warm point light (intensifies during unrest/eruption)
    this.volcanoLight = new THREE.PointLight('#F27435', 0, 26, 1.4);
    this.scene.add(this.volcanoLight);

    // Subtle soft grounding contact shadow below the floating cuboid
    const shadowTex = this.createContactShadowTexture();
    const shadowGeo = new THREE.PlaneGeometry(WORLD_SIZE_X * VOXEL_SCALE * 1.28, WORLD_SIZE_Z * VOXEL_SCALE * 1.28);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    this.shadowPlane = new THREE.Mesh(shadowGeo, shadowMat);
    this.shadowPlane.position.y = -0.65;
    this.scene.add(this.shadowPlane);

    // Micro-voxel terrain group
    this.terrainMat = createVoxelTerrainMaterial();
    this.scene.add(this.terrainGroup);
    this.scene.add(this.fluidRenderer.group);
    this.scene.add(this.debrisRenderer.group);
    this.scene.add(this.characterRenderer.group);

    // World-aligned brush ring preview
    const ringGeo = new THREE.RingGeometry(0.86, 1.0, 32);
    ringGeo.rotateX(-Math.PI / 2);
    this.brushRingMat = new THREE.MeshBasicMaterial({
      color: '#E4BF7B',
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthTest: true,
      depthWrite: false,
    });
    this.brushRing = new THREE.Mesh(ringGeo, this.brushRingMat);
    this.brushRing.visible = false;
    this.brushRing.renderOrder = 10;
    this.scene.add(this.brushRing);

    // Volcano crater highlight ring (visible when Volcano tool is selected)
    const cGeo = new THREE.RingGeometry(1.75, 2.05, 36);
    cGeo.rotateX(-Math.PI / 2);
    this.craterRingMat = new THREE.MeshBasicMaterial({
      color: '#E96837',
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.craterRing = new THREE.Mesh(cGeo, this.craterRingMat);
    this.craterRing.visible = false;
    this.craterRing.renderOrder = 10;
    this.scene.add(this.craterRing);

    if (settings.reducedMotion) {
      this.introActive = false;
      this.introProgress = 1;
    } else {
      this.distance = 76;
      this.pitch = 0.70;
    }

    this.rebuildWorldVisuals(engine);
    this.applyCameraTransform(0, settings.reducedMotion);
  }

  private createContactShadowTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(128, 128, 30, 128, 128, 124);
    grad.addColorStop(0, 'rgba(8, 10, 8, 0.72)');
    grad.addColorStop(0.65, 'rgba(10, 12, 10, 0.36)');
    grad.addColorStop(1, 'rgba(10, 12, 10, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }

  applySettings(settings: GameSettings): void {
    this.renderer.setPixelRatio(Math.min(settings.quality === 'high' ? 2 : 1.5, window.devicePixelRatio || 1));
    this.renderer.shadowMap.enabled = settings.quality !== 'low';
    if (settings.reducedMotion) {
      this.introActive = false;
      this.introProgress = 1;
    }
  }

  resize(width: number, height: number): void {
    if (width <= 0 || height <= 0 || this.disposed) return;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  rebuildWorldVisuals(engine: SimulationEngine): void {
    // Remesh all chunks immediately on initial boot / reset / load
    this.remeshDirtyChunks(engine, TOTAL_CHUNKS);
    this.characterRenderer.rebuildForWorld(engine.civ, engine.getGeneratedMeta());
    this.fluidRenderer.update(engine.fluids, engine.debris.ripples, this.clockTime, 1.0);
  }

  private remeshDirtyChunks(engine: SimulationEngine, maxPerFrame: number): number {
    const world = engine.world;
    let built = 0;

    for (let cy = 0; cy < CHUNKS_Y && built < maxPerFrame; cy++) {
      for (let cz = 0; cz < CHUNKS_Z && built < maxPerFrame; cz++) {
        for (let cx = 0; cx < CHUNKS_X && built < maxPerFrame; cx++) {
          const idx = world.chunkIndex(cx, cy, cz);
          if (!world.dirtyChunks[idx]) continue;

          world.dirtyChunks[idx] = 0;
          const prev = this.chunkMeshes[idx];
          if (prev) {
            this.terrainGroup.remove(prev);
            prev.geometry.dispose();
            this.chunkMeshes[idx] = null;
          }

          const geo = buildChunkGeometry(world, cx, cy, cz, engine.fluids.wetness);
          if (geo) {
            const mesh = new THREE.Mesh(geo, this.terrainMat);
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            this.terrainGroup.add(mesh);
            this.chunkMeshes[idx] = mesh;
          }
          built++;
        }
      }
    }
    return built;
  }

  // --- Camera controls ---

  cancelIntro(): void {
    this.introActive = false;
    this.introProgress = 1;
  }

  orbit(deltaX: number, deltaY: number): void {
    this.cancelIntro();
    this.desiredYaw -= deltaX * 0.0068;
    this.desiredPitch = Math.max(0.24, Math.min(1.28, this.desiredPitch + deltaY * 0.0058));
  }

  pan(deltaX: number, deltaY: number): void {
    this.cancelIntro();
    this.followVillagerId = null;
    const scale = this.distance * 0.00085;
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const forward = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    this.desiredTarget.addScaledVector(right, -deltaX * scale);
    this.desiredTarget.addScaledVector(forward, deltaY * scale);
    this.clampCameraTarget();
  }

  zoom(delta: number): void {
    this.cancelIntro();
    const factor = 1 + Math.sign(delta) * Math.min(0.2, Math.abs(delta) * 0.0012);
    this.desiredDistance = Math.max(20, Math.min(95, this.desiredDistance * factor));
  }

  focusVoxelPoint(vx: number, vy: number, vz: number, zoomDist?: number): void {
    this.cancelIntro();
    const halfX = WORLD_SIZE_X * 0.5;
    const halfZ = WORLD_SIZE_Z * 0.5;
    this.desiredTarget.set(
      (vx - halfX) * VOXEL_SCALE,
      Math.max(2.0, vy * VOXEL_SCALE),
      (vz - halfZ) * VOXEL_SCALE
    );
    this.clampCameraTarget();
    if (zoomDist !== undefined) {
      this.desiredDistance = Math.max(20, Math.min(95, zoomDist));
    }
  }

  setFollowVillager(id: string | null): void {
    this.followVillagerId = id;
    if (id) {
      this.cancelIntro();
      this.desiredDistance = Math.min(this.desiredDistance, 34);
    }
  }

  getFollowVillagerId(): string | null {
    return this.followVillagerId;
  }

  resetCamera(): void {
    this.cancelIntro();
    this.followVillagerId = null;
    this.desiredTarget.set(0, 3.1, 0.4);
    this.desiredYaw = 0.54;
    this.desiredPitch = 0.60;
    this.desiredDistance = 66;
  }

  private clampCameraTarget(): void {
    this.desiredTarget.x = Math.max(-15, Math.min(15, this.desiredTarget.x));
    this.desiredTarget.y = Math.max(1.5, Math.min(12, this.desiredTarget.y));
    this.desiredTarget.z = Math.max(-12, Math.min(12, this.desiredTarget.z));
  }

  /**
   * Raycast pointer (clientX, clientY) against authoritative VoxelWorld & water surface.
   */
  pickWorld(
    clientX: number,
    clientY: number,
    engine: SimulationEngine
  ): {
    hit: VoxelRaycastHit | null;
    waterHit: { x: number; y: number; z: number } | null;
    villagerId: string | null;
    wildlifeId: string | null;
  } {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.ndc.x = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    this.ndc.y = -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;

    this.raycaster.setFromCamera(this.ndc, this.camera);
    const origin = this.raycaster.ray.origin;
    const dir = this.raycaster.ray.direction;

    // 1. Check ray proximity to living smooth villagers (for clean Inspect selection)
    let villagerId: string | null = null;
    let bestVDist = 0.55;
    const halfX = WORLD_SIZE_X * 0.5;
    const halfZ = WORLD_SIZE_Z * 0.5;
    const tmpPt = new THREE.Vector3();

    for (const v of engine.civ.villagers) {
      if (v.status === 'deceased') continue;
      tmpPt.set(
        (v.x - halfX) * VOXEL_SCALE,
        v.y * VOXEL_SCALE + 0.34,
        (v.z - halfZ) * VOXEL_SCALE
      );
      const d = this.raycaster.ray.distanceToPoint(tmpPt);
      if (d < bestVDist) {
        bestVDist = d;
        villagerId = v.id;
      }
    }

    let wildlifeId: string | null = null;
    if (!villagerId) {
      let bestWDist = 0.42;
      for (const w of engine.civ.wildlife) {
        if (!w.alive) continue;
        tmpPt.set(
          (w.x - halfX) * VOXEL_SCALE,
          w.y * VOXEL_SCALE + 0.14,
          (w.z - halfZ) * VOXEL_SCALE
        );
        const d = this.raycaster.ray.distanceToPoint(tmpPt);
        if (d < bestWDist) {
          bestWDist = d;
          wildlifeId = w.id;
        }
      }
    }

    // 2. Authoritative DDA voxel raycast
    const [voxOx, voxOy, voxOz] = engine.world.worldToVoxel(origin.x, origin.y, origin.z);
    const hit = engine.world.raycast(voxOx, voxOy, voxOz, dir.x, dir.y, dir.z, 320);

    // 3. Check if ray passes through a water surface closer than the solid bed
    let waterHit: { x: number; y: number; z: number } | null = null;
    const planePt = new THREE.Vector3();
    if (this.raycaster.ray.intersectPlane(this.waterPlane, planePt)) {
      const [wx, , wz] = engine.world.worldToVoxel(planePt.x, planePt.y, planePt.z);
      if (wx >= 0 && wx < WORLD_SIZE_X && wz >= 0 && wz < WORLD_SIZE_Z) {
        const wd = engine.fluids.getWaterAt(wx, wz);
        if (wd > 0.1) {
          const gy = engine.fluids.groundY[Math.floor(wz) * WORLD_SIZE_X + Math.floor(wx)];
          waterHit = { x: wx, y: gy + wd, z: wz };
        }
      }
    }

    return { hit, waterHit, villagerId, wildlifeId };
  }

  updateBrushPreview(
    tool: ToolId,
    radius: number,
    hover: BrushHoverState,
    engine: SimulationEngine
  ): void {
    const halfX = WORLD_SIZE_X * 0.5;
    const halfZ = WORLD_SIZE_Z * 0.5;

    // Show subtle crater highlight ring when Volcano tool is active
    if (tool === 'volcano') {
      const cx = (engine.volcano.craterX - halfX) * VOXEL_SCALE;
      const cy = (engine.volcano.craterY + 1.2) * VOXEL_SCALE;
      const cz = (engine.volcano.craterZ - halfZ) * VOXEL_SCALE;
      this.craterRing.position.set(cx, cy, cz);
      const pulse = 1 + Math.sin(this.clockTime * 3.5) * 0.05;
      this.craterRing.scale.set(pulse, 1, pulse);
      this.craterRing.visible = true;
      this.brushRing.visible = false;
      return;
    }
    this.craterRing.visible = false;

    if (!hover.visible || (!hover.hit && !hover.waterHit)) {
      this.brushRing.visible = false;
      return;
    }

    const pt = hover.waterHit && tool === 'inspect' ? hover.waterHit : hover.hit;
    if (!pt) {
      this.brushRing.visible = false;
      return;
    }

    const wx = (pt.x + 0.5 - halfX) * VOXEL_SCALE;
    const wy = (pt.y + 1.05) * VOXEL_SCALE;
    const wz = (pt.z + 0.5 - halfZ) * VOXEL_SCALE;

    this.brushRing.position.set(wx, wy, wz);
    const scale = Math.max(0.35, (tool === 'inspect' ? 1.4 : radius) * VOXEL_SCALE);
    this.brushRing.scale.set(scale, 1, scale);

    // Orient brush to hit normal for vertical cuboid faces
    if (hover.hit && tool !== 'rain' && tool !== 'quake') {
      const n = new THREE.Vector3(hover.hit.normalX, hover.hit.normalY, hover.hit.normalZ);
      if (n.lengthSq() > 0.5) {
        this.brushRing.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n);
        this.brushRing.position.addScaledVector(n, 0.06);
      }
    } else {
      this.brushRing.quaternion.identity();
    }

    const colorMap: Record<ToolId, string> = {
      inspect: '#E4BF7B',
      impact: '#E96837',
      carve: '#DFB668',
      rain: '#7DB4C7',
      quake: '#D89660',
      volcano: '#E96837',
    };
    this.brushRingMat.color.set(colorMap[tool]);
    this.brushRing.visible = true;
  }

  renderFrame(
    realDt: number,
    engine: SimulationEngine,
    selection: SelectionTarget | null,
    settings: GameSettings
  ): void {
    if (this.disposed) return;

    this.clockTime += realDt;

    // Rolling FPS measurement
    if (realDt > 0.0001) {
      this.fpsSamples.push(1 / realDt);
      if (this.fpsSamples.length > 24) this.fpsSamples.shift();
      let sum = 0;
      for (const f of this.fpsSamples) sum += f;
      this.currentFps = Math.round(sum / this.fpsSamples.length);
    }

    // Smooth camera follow if tracking a villager
    if (this.followVillagerId) {
      const v = engine.civ.villagers.find((c) => c.id === this.followVillagerId && c.status !== 'deceased');
      if (v) {
        const halfX = WORLD_SIZE_X * 0.5;
        const halfZ = WORLD_SIZE_Z * 0.5;
        this.desiredTarget.set(
          (v.x - halfX) * VOXEL_SCALE,
          v.y * VOXEL_SCALE + 0.5,
          (v.z - halfZ) * VOXEL_SCALE
        );
      } else {
        this.followVillagerId = null;
      }
    }

    // Intro reveal (1.2s gentle pull-in, cancelable)
    if (this.introActive) {
      this.introProgress = Math.min(1, this.introProgress + realDt / 1.25);
      const ease = 1 - Math.pow(1 - this.introProgress, 3);
      this.distance = 76 + (this.desiredDistance - 76) * ease;
      this.pitch = 0.70 + (this.desiredPitch - 0.70) * ease;
      if (this.introProgress >= 1) this.introActive = false;
    }

    // Dynamic lighting following day-night cycle + volcanic glow
    const sunAngle = (engine.timeOfDay - 0.25) * Math.PI * 2;
    const sunElev = Math.sin(sunAngle); // >0 daytime, <0 night
    const dayFactor = Math.max(0, Math.min(1, (sunElev + 0.22) / 0.85));
    const nightFactor = 1 - dayFactor;

    const volHeat = engine.volcano.craterHeat;
    const ashFactor = engine.volcano.phase === 'ERUPTING' ? 0.65 : engine.volcano.phase === 'FLOWING' ? 0.3 : 0;

    this.sunLight.position.set(
      Math.cos(sunAngle) * 26 + 8,
      Math.max(10, Math.sin(sunAngle) * 32 + 12),
      18
    );
    this.sunLight.intensity = (0.55 + dayFactor * 2.05) * (1 - ashFactor * 0.25);
    this.sunLight.color.setRGB(
      1.0,
      0.93 - (1 - dayFactor) * 0.14 - ashFactor * 0.08,
      0.84 - (1 - dayFactor) * 0.18 - ashFactor * 0.14
    );

    this.fillLight.intensity = 0.55 + dayFactor * 0.58;
    this.fillLight.color.setRGB(
      0.78 + ashFactor * 0.12,
      0.84 - nightFactor * 0.14 - ashFactor * 0.12,
      0.89 - ashFactor * 0.22
    );

    // Volcanic crater point light glow
    const halfX = WORLD_SIZE_X * 0.5;
    const halfZ = WORLD_SIZE_Z * 0.5;
    this.volcanoLight.position.set(
      (engine.volcano.craterX - halfX) * VOXEL_SCALE,
      (engine.volcano.craterY + 2.5) * VOXEL_SCALE,
      (engine.volcano.craterZ - halfZ) * VOXEL_SCALE
    );
    const flicker = 0.88 + Math.sin(this.clockTime * 11) * 0.12;
    this.volcanoLight.intensity = volHeat > 0.12 ? volHeat * 9.5 * flicker : 0;

    // Incremental dirty-chunk remeshing (bounded per frame for steady frame pacing)
    this.remeshDirtyChunks(engine, 14);

    // Update fluid surfaces, pooled debris/particles, smooth characters & props
    this.fluidRenderer.update(engine.fluids, engine.debris.ripples, this.clockTime, dayFactor);
    this.debrisRenderer.update(
      engine.debris,
      engine.getActiveRain(),
      realDt,
      this.clockTime,
      ashFactor
    );
    this.characterRenderer.update(engine.civ, selection, this.clockTime, nightFactor);

    // Apply damped camera transform + restrained shake (disabled in reducedMotion)
    const shakeMag = Math.max(engine.transientShake, engine.volcano.shakeEnvelope);
    this.applyCameraTransform(realDt, settings.reducedMotion, shakeMag);

    this.renderer.render(this.scene, this.camera);
  }

  private applyCameraTransform(realDt: number, reducedMotion: boolean, shakeMag = 0): void {
    const damp = realDt > 0 ? 1 - Math.exp(-realDt * 9.5) : 1;
    if (!this.introActive) {
      this.yaw += (this.desiredYaw - this.yaw) * damp;
      this.pitch += (this.desiredPitch - this.pitch) * damp;
      this.distance += (this.desiredDistance - this.distance) * damp;
    }
    this.target.lerp(this.desiredTarget, damp);

    const cosP = Math.cos(this.pitch);
    const camX = this.target.x + Math.sin(this.yaw) * cosP * this.distance;
    const camY = this.target.y + Math.sin(this.pitch) * this.distance;
    const camZ = this.target.z + Math.cos(this.yaw) * cosP * this.distance;

    this.camera.position.set(camX, camY, camZ);

    if (!reducedMotion && shakeMag > 0.01) {
      const s = shakeMag * 0.24;
      this.camera.position.x += Math.sin(this.clockTime * 47) * s;
      this.camera.position.y += Math.cos(this.clockTime * 53) * s * 0.8;
    }

    this.camera.lookAt(this.target);
  }

  dispose(): void {
    this.disposed = true;
    for (const m of this.chunkMeshes) {
      if (m) m.geometry.dispose();
    }
    this.terrainMat.dispose();
    this.fluidRenderer.dispose();
    this.debrisRenderer.dispose();
    this.characterRenderer.dispose();
    this.brushRing.geometry.dispose();
    this.brushRingMat.dispose();
    this.craterRing.geometry.dispose();
    this.craterRingMat.dispose();
    this.shadowPlane.geometry.dispose();
    (this.shadowPlane.material as THREE.Material).dispose();
    this.renderer.dispose();
  }
}
