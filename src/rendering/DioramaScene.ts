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
import { DebugOverlay } from './DebugOverlay';
import { FluidRenderer } from './FluidRenderer';

export interface BrushHoverState {
  visible: boolean;
  hit: VoxelRaycastHit | null;
  waterHit: { x: number; y: number; z: number } | null;
}

/**
 * Three.js WebGL 2 diorama scene manager for the expanded 192x192 square island.
 *
 * Camera architecture:
 * - True OrthographicCamera preserving architectural miniature appearance.
 * - Mathematically frames and centers the 8 stable world AABB corners in camera space
 *   across all aspect ratios (1920x1080, 1440x900, 1280x720, mobile), accounting for
 *   square footprint, volcano height, exposed strata depth, and HUD safety margins.
 */
export class DioramaScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.OrthographicCamera;

  private terrainGroup = new THREE.Group();
  private chunkMeshes: Array<THREE.Mesh | null> = new Array(TOTAL_CHUNKS).fill(null);
  private terrainMat: THREE.MeshStandardMaterial;

  private fluidRenderer = new FluidRenderer();
  private debrisRenderer = new DebrisRenderer();
  private characterRenderer = new CharacterRenderer();
  private debugOverlay = new DebugOverlay();

  // Lighting
  private sunLight: THREE.DirectionalLight;
  private fillLight: THREE.HemisphereLight;
  private rimLight: THREE.DirectionalLight;
  private volcanoLight: THREE.PointLight;
  private shadowPlane: THREE.Mesh;

  // Brush forecast indicators
  private brushRing: THREE.Mesh;
  private brushRingMat: THREE.MeshBasicMaterial;
  private craterRing: THREE.Mesh;
  private craterRingMat: THREE.MeshBasicMaterial;

  // Stable world bounds for mathematical framing (updated on world generate/load, never from debris)
  private stableMaxTerrainY = 56;
  private viewportWidth = 1280;
  private viewportHeight = 720;

  // Mathematically derived default camera state
  private defaultTarget = new THREE.Vector3(0, 5.2, 0);
  private readonly defaultYaw = 0.72; // ~41.2 deg classic 3/4 square diamond view (NW volcano back-left, SE village front-right)
  private readonly defaultPitch = 0.59; // ~33.8 deg elevation showing exposed geological cross-section + full valley
  private baseHalfFrustumHeight = 22;

  // Live damped camera state
  private target = new THREE.Vector3(0, 5.2, 0);
  private desiredTarget = new THREE.Vector3(0, 5.2, 0);
  private yaw = 0.72;
  private desiredYaw = 0.72;
  private pitch = 0.59;
  private desiredPitch = 0.59;
  private zoomLevel = 1.0;
  private desiredZoomLevel = 1.0;
  private readonly orthoDistance = 110;

  private introProgress = 0;
  private introActive = true;
  private followVillagerId: string | null = null;

  private raycaster = new THREE.Raycaster();
  private ndc = new THREE.Vector2();
  private waterPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -4.2);

  private clockTime = 0;
  private fpsSamples: number[] = [];
  private frameTimeSamples: number[] = [];
  currentFps = 60;
  currentFrameTimeMsP95 = 16.6;
  private cinematicManualOverride = false;

  private disposed = false;

  constructor(canvas: HTMLCanvasElement, engine: SimulationEngine, settings: GameSettings) {
    this.viewportWidth = canvas.clientWidth || window.innerWidth;
    this.viewportHeight = canvas.clientHeight || window.innerHeight;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: settings.quality !== 'low',
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(settings.quality === 'high' ? 2 : 1.5, window.devicePixelRatio || 1));
    this.renderer.setSize(this.viewportWidth, this.viewportHeight, false);
    this.renderer.shadowMap.enabled = settings.quality !== 'low';
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#212621');

    this.camera = new THREE.OrthographicCamera(-20, 20, 15, -15, 0.5, 320);

    // Balanced warm daylight key + cool sky/ground fill + gentle rim covering full 48x48 square island
    this.fillLight = new THREE.HemisphereLight('#DCE7EE', '#534C42', 0.92);
    this.scene.add(this.fillLight);

    this.sunLight = new THREE.DirectionalLight('#FFF3DC', 2.2);
    this.sunLight.position.set(34, 48, 28);
    this.sunLight.castShadow = true;
    const shadowSize = settings.quality === 'high' ? 2048 : 1024;
    this.sunLight.shadow.mapSize.set(shadowSize, shadowSize);
    this.sunLight.shadow.camera.near = 8;
    this.sunLight.shadow.camera.far = 140;
    const sd = 38;
    this.sunLight.shadow.camera.left = -sd;
    this.sunLight.shadow.camera.right = sd;
    this.sunLight.shadow.camera.top = sd;
    this.sunLight.shadow.camera.bottom = -sd;
    this.sunLight.shadow.bias = -0.0007;
    this.sunLight.shadow.normalBias = 0.045;
    this.scene.add(this.sunLight);

    this.rimLight = new THREE.DirectionalLight('#9EBBD0', 0.48);
    this.rimLight.position.set(-34, 24, -30);
    this.scene.add(this.rimLight);

    this.volcanoLight = new THREE.PointLight('#F27435', 0, 34, 1.4);
    this.scene.add(this.volcanoLight);

    // Subtle soft grounding shadow below the floating square island
    const shadowTex = this.createContactShadowTexture();
    const shadowGeo = new THREE.PlaneGeometry(
      WORLD_SIZE_X * VOXEL_SCALE * 1.24,
      WORLD_SIZE_Z * VOXEL_SCALE * 1.24
    );
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0.54,
      depthWrite: false,
    });
    this.shadowPlane = new THREE.Mesh(shadowGeo, shadowMat);
    this.shadowPlane.position.y = -0.7;
    this.scene.add(this.shadowPlane);

    this.terrainMat = createVoxelTerrainMaterial();
    this.scene.add(this.terrainGroup);
    this.scene.add(this.fluidRenderer.group);
    this.scene.add(this.debrisRenderer.group);
    this.scene.add(this.characterRenderer.group);
    this.scene.add(this.debugOverlay.group);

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

    // Volcano crater highlight ring
    const cGeo = new THREE.RingGeometry(2.4, 2.75, 36);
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

    this.rebuildWorldVisuals(engine);
    this.computeMathematicalFraming(engine);
    this.resetCameraImmediate();

    if (settings.reducedMotion) {
      this.introActive = false;
      this.introProgress = 1;
    } else {
      this.zoomLevel = 0.88;
      this.desiredZoomLevel = 1.0;
    }

    this.applyCameraTransform(0, settings.reducedMotion);
  }

  /**
   * Mathematically projects all 8 corners of the stable square island AABB into the default
   * camera basis to derive exact horizontal & vertical centering and orthographic frustum fit.
   */
  computeMathematicalFraming(engine: SimulationEngine): void {
    const meta = engine.getGeneratedMeta();
    this.stableMaxTerrainY = Math.max(46, Math.min(engine.world.sizeY, meta.maxTerrainY + 2));

    const halfW = engine.world.sizeX * 0.5 * VOXEL_SCALE;
    const halfD = engine.world.sizeZ * 0.5 * VOXEL_SCALE;
    const minY = 0;
    const maxY = this.stableMaxTerrainY * VOXEL_SCALE;

    // Camera basis vectors for default orientation (yaw, pitch)
    const cosP = Math.cos(this.defaultPitch);
    const sinP = Math.sin(this.defaultPitch);
    const sinY = Math.sin(this.defaultYaw);
    const cosY = Math.cos(this.defaultYaw);

    // Forward points from camera toward origin; right & up span screen plane
    const camPosDir = new THREE.Vector3(sinY * cosP, sinP, cosY * cosP).normalize();
    const worldUp = new THREE.Vector3(0, 1, 0);
    const right = new THREE.Vector3().crossVectors(worldUp, camPosDir).normalize();
    const up = new THREE.Vector3().crossVectors(camPosDir, right).normalize();

    const corners = [
      new THREE.Vector3(-halfW, minY, -halfD),
      new THREE.Vector3(halfW, minY, -halfD),
      new THREE.Vector3(-halfW, minY, halfD),
      new THREE.Vector3(halfW, minY, halfD),
      new THREE.Vector3(-halfW, maxY, -halfD),
      new THREE.Vector3(halfW, maxY, -halfD),
      new THREE.Vector3(-halfW, maxY, halfD),
      new THREE.Vector3(halfW, maxY, halfD),
    ];

    let minRx = Infinity,
      maxRx = -Infinity,
      minRy = Infinity,
      maxRy = -Infinity;

    for (const c of corners) {
      const rx = c.dot(right);
      const ry = c.dot(up);
      if (rx < minRx) minRx = rx;
      if (rx > maxRx) maxRx = rx;
      if (ry < minRy) minRy = ry;
      if (ry > maxRy) maxRy = ry;
    }

    const projW = maxRx - minRx;
    const projH = maxRy - minRy;
    const centerRx = (minRx + maxRx) * 0.5;
    const centerRy = (minRy + maxRy) * 0.5;

    // Exact world-space lookAt target that centers the projected island silhouette 50/50 in viewport!
    // Shift slightly downward by 0.65 world units so top HUD & bottom tool dock leave balanced breathing room
    this.defaultTarget
      .set(0, 0, 0)
      .addScaledVector(right, centerRx)
      .addScaledVector(up, centerRy - 0.55);

    const aspect = Math.max(0.4, this.viewportWidth / Math.max(1, this.viewportHeight));
    // Margin factor ~1.14 on desktop; tighter 1.04 on narrow portrait viewports so the island fills width cleanly
    const margin = aspect < 0.85 ? 1.04 : 1.14;
    const halfHForHeight = (projH * 0.5) * margin;
    const halfHForWidth = ((projW * 0.5) / aspect) * margin;

    this.baseHalfFrustumHeight = Math.max(halfHForHeight, halfHForWidth);
    this.updateCameraFrustum();
  }

  private updateCameraFrustum(): void {
    const aspect = Math.max(0.4, this.viewportWidth / Math.max(1, this.viewportHeight));
    const halfH = this.baseHalfFrustumHeight / Math.max(0.45, this.zoomLevel);
    const halfW = halfH * aspect;

    this.camera.left = -halfW;
    this.camera.right = halfW;
    this.camera.top = halfH;
    this.camera.bottom = -halfH;
    this.camera.updateProjectionMatrix();
  }

  private createContactShadowTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(128, 128, 32, 128, 128, 124);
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
      this.zoomLevel = this.desiredZoomLevel;
    }
  }

  resize(width: number, height: number, engine?: SimulationEngine): void {
    if (width <= 0 || height <= 0 || this.disposed) return;
    this.viewportWidth = width;
    this.viewportHeight = height;
    this.renderer.setSize(width, height, false);
    if (engine) {
      this.computeMathematicalFraming(engine);
    } else {
      this.updateCameraFrustum();
    }
  }

  rebuildWorldVisuals(engine: SimulationEngine): void {
    this.remeshDirtyChunks(engine, TOTAL_CHUNKS);
    this.characterRenderer.rebuildForWorld(engine.civ, engine.getGeneratedMeta(), engine.world);
    this.fluidRenderer.invalidate();
    this.fluidRenderer.update(engine.fluids, engine.debris.ripples, this.clockTime, 1.0, 0.016, true);
    this.computeMathematicalFraming(engine);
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
    this.cinematicManualOverride = true;
    this.followVillagerId = null;
    this.desiredYaw -= deltaX * 0.0068;
    this.desiredPitch = Math.max(0.24, Math.min(1.28, this.desiredPitch + deltaY * 0.0058));
  }

  pan(deltaX: number, deltaY: number): void {
    this.cancelIntro();
    this.cinematicManualOverride = true;
    this.followVillagerId = null;
    const worldPerPixel = (this.baseHalfFrustumHeight * 2) / (this.zoomLevel * Math.max(1, this.viewportHeight));
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const forward = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    this.desiredTarget.addScaledVector(right, -deltaX * worldPerPixel);
    this.desiredTarget.addScaledVector(forward, deltaY * worldPerPixel * 1.15);
    this.clampCameraTarget();
  }

  zoom(delta: number, pointerClientX?: number, pointerClientY?: number): void {
    this.cancelIntro();
    this.cinematicManualOverride = true;
    const prevZoom = this.desiredZoomLevel;
    const factor = 1 - Math.sign(delta) * Math.min(0.18, Math.abs(delta) * 0.0014);
    const nextZoom = Math.max(0.58, Math.min(4.8, prevZoom * factor));
    this.desiredZoomLevel = nextZoom;

    // Gentle zoom-to-pointer when not following a villager
    if (
      pointerClientX !== undefined &&
      pointerClientY !== undefined &&
      !this.followVillagerId &&
      Math.abs(nextZoom - prevZoom) > 0.001
    ) {
      const rect = this.renderer.domElement.getBoundingClientRect();
      const nx = ((pointerClientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      const ny = -((pointerClientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
      const zoomGain = 1 - prevZoom / nextZoom;
      const halfH = this.baseHalfFrustumHeight / prevZoom;
      const aspect = Math.max(0.4, this.viewportWidth / Math.max(1, this.viewportHeight));
      const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
      const forward = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
      this.desiredTarget.addScaledVector(right, nx * halfH * aspect * zoomGain * 0.45);
      this.desiredTarget.addScaledVector(forward, -ny * halfH * zoomGain * 0.55);
      this.clampCameraTarget();
    }
  }

  focusVoxelPoint(vx: number, vy: number, vz: number, targetZoom?: number): void {
    this.cancelIntro();
    const halfX = WORLD_SIZE_X * 0.5;
    const halfZ = WORLD_SIZE_Z * 0.5;
    this.desiredTarget.set(
      (vx - halfX) * VOXEL_SCALE,
      Math.max(2.0, vy * VOXEL_SCALE),
      (vz - halfZ) * VOXEL_SCALE
    );
    this.clampCameraTarget();
    if (targetZoom !== undefined) {
      this.desiredZoomLevel = Math.max(0.65, Math.min(4.8, targetZoom));
    }
  }

  setFollowVillager(id: string | null): void {
    this.followVillagerId = id;
    if (id) {
      this.cancelIntro();
      this.desiredZoomLevel = Math.max(this.desiredZoomLevel, 2.75);
    }
  }

  getFollowVillagerId(): string | null {
    return this.followVillagerId;
  }

  resetCamera(): void {
    this.cancelIntro();
    this.cinematicManualOverride = false;
    this.followVillagerId = null;
    this.desiredTarget.copy(this.defaultTarget);
    this.desiredYaw = this.defaultYaw;
    this.desiredPitch = this.defaultPitch;
    this.desiredZoomLevel = 1.0;
  }

  private resetCameraImmediate(): void {
    this.target.copy(this.defaultTarget);
    this.desiredTarget.copy(this.defaultTarget);
    this.yaw = this.defaultYaw;
    this.desiredYaw = this.defaultYaw;
    this.pitch = this.defaultPitch;
    this.desiredPitch = this.defaultPitch;
    this.zoomLevel = 1.0;
    this.desiredZoomLevel = 1.0;
    this.updateCameraFrustum();
  }

  private clampCameraTarget(): void {
    const maxPanX = WORLD_SIZE_X * 0.5 * VOXEL_SCALE * 0.92;
    const maxPanZ = WORLD_SIZE_Z * 0.5 * VOXEL_SCALE * 0.92;
    this.desiredTarget.x = Math.max(-maxPanX, Math.min(maxPanX, this.desiredTarget.x));
    this.desiredTarget.y = Math.max(1.5, Math.min(16, this.desiredTarget.y));
    this.desiredTarget.z = Math.max(-maxPanZ, Math.min(maxPanZ, this.desiredTarget.z));
  }

  /**
   * Raycast pointer (clientX, clientY) against smooth villagers, wildlife, authoritative VoxelWorld & water.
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

    let villagerId: string | null = null;
    let bestVDist = 0.65 / Math.sqrt(Math.max(0.7, this.zoomLevel));
    const halfX = engine.world.sizeX * 0.5;
    const halfZ = engine.world.sizeZ * 0.5;
    const tmpPt = new THREE.Vector3();

    for (const v of engine.civ.villagers) {
      if (v.status === 'deceased') continue;
      tmpPt.set(
        (v.x - halfX) * VOXEL_SCALE,
        v.y * VOXEL_SCALE + 0.42,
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
      let bestWDist = 0.48;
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

    const [voxOx, voxOy, voxOz] = engine.world.worldToVoxel(origin.x, origin.y, origin.z);
    const hit = engine.world.raycast(voxOx, voxOy, voxOz, dir.x, dir.y, dir.z, 620);

    let waterHit: { x: number; y: number; z: number } | null = null;
    const planePt = new THREE.Vector3();
    if (this.raycaster.ray.intersectPlane(this.waterPlane, planePt)) {
      const [wx, , wz] = engine.world.worldToVoxel(planePt.x, planePt.y, planePt.z);
      if (wx >= 0 && wx < engine.world.sizeX && wz >= 0 && wz < engine.world.sizeZ) {
        const wd = engine.fluids.getWaterAt(wx, wz);
        if (wd > 0.1) {
          const gy = engine.fluids.groundY[Math.floor(wz) * engine.world.sizeX + Math.floor(wx)];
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
    const halfX = engine.world.sizeX * 0.5;
    const halfZ = engine.world.sizeZ * 0.5;

    if (tool === 'volcano') {
      const cx = (engine.volcano.craterX - halfX) * VOXEL_SCALE;
      const cy = (engine.volcano.craterY + 1.4) * VOXEL_SCALE;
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
    const scale = Math.max(0.35, (tool === 'inspect' ? 1.5 : radius) * VOXEL_SCALE);
    this.brushRing.scale.set(scale, 1, scale);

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
      terraform: '#B9975B',
      impact: '#E96837',
      carve: '#DFB668',
      rain: '#7DB4C7',
      nurture: '#7CC46E',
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
    settings: GameSettings,
    observationMode = false
  ): void {
    if (this.disposed) return;

    this.clockTime += realDt;

    if (realDt > 0.0001) {
      this.fpsSamples.push(1 / realDt);
      if (this.fpsSamples.length > 24) this.fpsSamples.shift();
      let sum = 0;
      for (const f of this.fpsSamples) sum += f;
      this.currentFps = Math.round(sum / this.fpsSamples.length);

      this.frameTimeSamples.push(realDt * 1000);
      if (this.frameTimeSamples.length > 60) this.frameTimeSamples.shift();
      const sorted = [...this.frameTimeSamples].sort((a, b) => a - b);
      const p95Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
      this.currentFrameTimeMsP95 = Math.round(sorted[p95Idx] * 10) / 10;
    }

    // Optional gentle cinematic observation orbit (cancels immediately on manual camera input)
    if (
      observationMode &&
      settings.cinematicCamera &&
      !settings.reducedMotion &&
      !this.followVillagerId &&
      !this.cinematicManualOverride
    ) {
      this.desiredYaw += realDt * 0.045;
    } else if (!observationMode) {
      this.cinematicManualOverride = false;
    }

    // Smooth camera follow if tracking a villager
    if (this.followVillagerId) {
      const v = engine.civ.villagers.find((c) => c.id === this.followVillagerId && c.status !== 'deceased');
      if (v) {
        const halfX = engine.world.sizeX * 0.5;
        const halfZ = engine.world.sizeZ * 0.5;
        this.desiredTarget.set(
          (v.x - halfX) * VOXEL_SCALE,
          v.y * VOXEL_SCALE + 0.5,
          (v.z - halfZ) * VOXEL_SCALE
        );
      } else {
        this.followVillagerId = null;
      }
    }

    if (this.introActive) {
      this.introProgress = Math.min(1, this.introProgress + realDt / 1.15);
      const ease = 1 - Math.pow(1 - this.introProgress, 3);
      this.zoomLevel = 0.88 + (this.desiredZoomLevel - 0.88) * ease;
      if (this.introProgress >= 1) this.introActive = false;
    }

    // Dynamic lighting following day-night cycle + volcanic glow (readable moonlight floor at night)
    const sunAngle = (engine.timeOfDay - 0.25) * Math.PI * 2;
    const sunElev = Math.sin(sunAngle);
    const dayFactor = Math.max(0, Math.min(1, (sunElev + 0.24) / 0.82));
    const nightFactor = 1 - dayFactor;

    const volHeat = engine.volcano.craterHeat;
    const ashFactor = engine.volcano.phase === 'ERUPTING' ? 0.65 : engine.volcano.phase === 'FLOWING' ? 0.3 : 0;

    this.sunLight.position.set(
      Math.cos(sunAngle) * 38 + 12,
      Math.max(15, Math.sin(sunAngle) * 44 + 18),
      28
    );
    this.sunLight.intensity = (0.76 + dayFactor * 1.92) * (1 - ashFactor * 0.22);
    this.sunLight.color.setRGB(
      0.92 + dayFactor * 0.08,
      0.92 - (1 - dayFactor) * 0.08 - ashFactor * 0.08,
      0.96 - (1 - dayFactor) * 0.04 - ashFactor * 0.14
    );

    this.fillLight.intensity = 0.68 + dayFactor * 0.48;
    this.fillLight.color.setRGB(
      0.76 + ashFactor * 0.12,
      0.83 - nightFactor * 0.08 - ashFactor * 0.12,
      0.92 - ashFactor * 0.2
    );

    const halfX = engine.world.sizeX * 0.5;
    const halfZ = engine.world.sizeZ * 0.5;
    this.volcanoLight.position.set(
      (engine.volcano.craterX - halfX) * VOXEL_SCALE,
      (engine.volcano.craterY + 3.0) * VOXEL_SCALE,
      (engine.volcano.craterZ - halfZ) * VOXEL_SCALE
    );
    const flicker = 0.88 + Math.sin(this.clockTime * 11) * 0.12;
    this.volcanoLight.intensity = volHeat > 0.12 ? volHeat * 11.5 * flicker : 0;

    // Bounded dirty-chunk remeshing for smooth FPS on 576-chunk square island
    this.remeshDirtyChunks(engine, 16);

    this.fluidRenderer.update(
      engine.fluids,
      engine.debris.ripples,
      this.clockTime,
      dayFactor,
      realDt,
      false
    );
    this.debrisRenderer.update(
      engine.debris,
      engine.getActiveRain(),
      realDt,
      this.clockTime,
      ashFactor
    );
    this.characterRenderer.update(
      engine.civ,
      engine.world,
      engine.fluids,
      selection,
      this.clockTime,
      realDt,
      nightFactor,
      engine.getInterpolationAlpha()
    );
    this.debugOverlay.update(engine, selection, settings.debugOverlay, realDt);

    const shakeMag = Math.max(engine.transientShake, engine.volcano.shakeEnvelope);
    this.applyCameraTransform(realDt, settings.reducedMotion, shakeMag);

    this.renderer.render(this.scene, this.camera);
  }

  private applyCameraTransform(realDt: number, reducedMotion: boolean, shakeMag = 0): void {
    const damp = realDt > 0 ? 1 - Math.exp(-realDt * 9.5) : 1;
    if (!this.introActive) {
      this.yaw += (this.desiredYaw - this.yaw) * damp;
      this.pitch += (this.desiredPitch - this.pitch) * damp;
      const prevZ = this.zoomLevel;
      this.zoomLevel += (this.desiredZoomLevel - this.zoomLevel) * damp;
      if (Math.abs(this.zoomLevel - prevZ) > 0.0002) {
        this.updateCameraFrustum();
      }
    } else {
      this.updateCameraFrustum();
    }
    this.target.lerp(this.desiredTarget, damp);

    const cosP = Math.cos(this.pitch);
    const camX = this.target.x + Math.sin(this.yaw) * cosP * this.orthoDistance;
    const camY = this.target.y + Math.sin(this.pitch) * this.orthoDistance;
    const camZ = this.target.z + Math.cos(this.yaw) * cosP * this.orthoDistance;

    // Restrained shake offsets ONLY render position without displacing persistent target!
    let sx = 0;
    let sy = 0;
    if (!reducedMotion && shakeMag > 0.01) {
      const s = shakeMag * 0.22;
      sx = Math.sin(this.clockTime * 47) * s;
      sy = Math.cos(this.clockTime * 53) * s * 0.8;
    }

    this.camera.position.set(camX + sx, camY + sy, camZ);
    this.camera.lookAt(this.target.x + sx, this.target.y + sy, this.target.z);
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
    this.debugOverlay.dispose();
    this.brushRing.geometry.dispose();
    this.brushRingMat.dispose();
    this.craterRing.geometry.dispose();
    this.craterRingMat.dispose();
    this.shadowPlane.geometry.dispose();
    (this.shadowPlane.material as THREE.Material).dispose();
    this.renderer.dispose();
  }
}
