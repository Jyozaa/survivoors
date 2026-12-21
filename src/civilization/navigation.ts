import type { FluidHeatSystem } from '@/simulation/fluids';
import { MaterialId } from '@/world/materials';
import { VoxelWorld } from '@/world/VoxelWorld';
import { NAV_CELL_SIZE } from '@/world/worldConfig';

export const NAV_CELL = NAV_CELL_SIZE;
export const MIN_MOVE_COST = 0.72; // Strictly <= lowest cell cost (0.75) for admissible A* heuristic
export const MAX_STEP_HEIGHT = 2; // Max elevation delta between neighboring nav cells

export interface NavPoint {
  x: number; // voxel coordinates
  z: number;
}

export type PathStatus =
  | 'success'
  | 'unreachable'
  | 'budget_exceeded'
  | 'invalid_start'
  | 'invalid_target';

export interface PathResult {
  status: PathStatus;
  path: NavPoint[];
  cost: number;
  hazardExposure: number;
  nodesExpanded: number;
}

export interface SafeSiteCandidate {
  x: number;
  z: number;
  score: number;
  elevation: number;
  nearWater: boolean;
  regionId: number;
}

/**
 * Lightweight 2D spatial hash for O(1) nearby villager queries as population scales.
 */
export class SpatialHash<T extends { x: number; z: number }> {
  private buckets = new Map<number, T[]>();
  private cellSize: number;

  constructor(cellSize = 8) {
    this.cellSize = cellSize;
  }

  clear(): void {
    this.buckets.clear();
  }

  private key(cx: number, cz: number): number {
    return ((cx + 512) << 12) | (cz + 512);
  }

  insert(item: T): void {
    const cx = Math.floor(item.x / this.cellSize);
    const cz = Math.floor(item.z / this.cellSize);
    const k = this.key(cx, cz);
    let arr = this.buckets.get(k);
    if (!arr) {
      arr = [];
      this.buckets.set(k, arr);
    }
    arr.push(item);
  }

  queryRadius(x: number, z: number, radius: number, out: T[] = []): T[] {
    out.length = 0;
    const minX = Math.floor((x - radius) / this.cellSize);
    const maxX = Math.floor((x + radius) / this.cellSize);
    const minZ = Math.floor((z - radius) / this.cellSize);
    const maxZ = Math.floor((z + radius) / this.cellSize);
    const rSq = radius * radius;

    for (let cz = minZ; cz <= maxZ; cz++) {
      for (let cx = minX; cx <= maxX; cx++) {
        const arr = this.buckets.get(this.key(cx, cz));
        if (!arr) continue;
        for (let i = 0; i < arr.length; i++) {
          const item = arr[i];
          const dx = item.x - x;
          const dz = item.z - z;
          if (dx * dx + dz * dz <= rSq) {
            out.push(item);
          }
        }
      }
    }
    return out;
  }
}

/**
 * Dynamic, scalable grid navigation system derived directly from VoxelWorld & FluidHeatSystem.
 *
 * Features:
 * - Dynamic dimensions derived from world.sizeX / NAV_CELL x world.sizeZ / NAV_CELL (96x96 for 192x192).
 * - Dirty-region incremental updates + monotonic navRevision counter.
 * - Strict bridge continuity (requires >= 2 bridge deck voxels per cell, not a single stray plank).
 * - Connected-component region IDs for O(1) reachability filtering across rivers/islands.
 * - Admissible A* with diagonal corner-cutting prevention and adaptive distance-scaled search budgets.
 * - Terrain-validated continuous movement stepping so local avoidance never pushes agents into walls/lava/water.
 */
export class NavGrid {
  width = 96;
  height = 96;
  readonly cellSize = NAV_CELL;

  walkable = new Uint8Array(96 * 96);
  elevation = new Uint8Array(96 * 96);
  hazard = new Float32Array(96 * 96);
  cost = new Float32Array(96 * 96);
  hasWaterAccess = new Uint8Array(96 * 96);
  isBridgeCell = new Uint8Array(96 * 96);
  regionId = new Int32Array(96 * 96);

  navRevision = 0;
  private lastSyncTerrainVersion = -1;
  private hazardSyncTick = 0;
  private regionsDirty = true;
  private lastRegionRebuildTick = -999;
  private dirtyBoxes: Array<{ minNx: number; minNz: number; maxNx: number; maxNz: number }> = [];

  // Reusable A* typed buffers (zero per-search GC churn)
  private gScore = new Float32Array(96 * 96);
  private parent = new Int32Array(96 * 96);
  private closed = new Uint8Array(96 * 96);
  private openStamp = new Uint32Array(96 * 96);
  private searchStamp = 1;

  ensureSize(world: VoxelWorld): void {
    const w = Math.floor(world.sizeX / this.cellSize);
    const h = Math.floor(world.sizeZ / this.cellSize);
    if (w === this.width && h === this.height && this.walkable.length === w * h) return;

    this.width = w;
    this.height = h;
    const n = w * h;
    this.walkable = new Uint8Array(n);
    this.elevation = new Uint8Array(n);
    this.hazard = new Float32Array(n);
    this.cost = new Float32Array(n);
    this.hasWaterAccess = new Uint8Array(n);
    this.isBridgeCell = new Uint8Array(n);
    this.regionId = new Int32Array(n);
    this.gScore = new Float32Array(n);
    this.parent = new Int32Array(n);
    this.closed = new Uint8Array(n);
    this.openStamp = new Uint32Array(n);
    this.lastSyncTerrainVersion = -1;
    this.regionsDirty = true;
  }

  toNav(vx: number, vz: number): [number, number] {
    return [
      Math.max(0, Math.min(this.width - 1, Math.floor(vx / this.cellSize))),
      Math.max(0, Math.min(this.height - 1, Math.floor(vz / this.cellSize))),
    ];
  }

  markRegionDirty(minVx: number, minVz: number, maxVx: number, maxVz: number): void {
    const pad = 2;
    const minNx = Math.max(0, Math.floor(minVx / this.cellSize) - pad);
    const minNz = Math.max(0, Math.floor(minVz / this.cellSize) - pad);
    const maxNx = Math.min(this.width - 1, Math.ceil(maxVx / this.cellSize) + pad);
    const maxNz = Math.min(this.height - 1, Math.ceil(maxVz / this.cellSize) + pad);
    this.dirtyBoxes.push({ minNx, minNz, maxNx, maxNz });
    this.regionsDirty = true;
  }

  sync(world: VoxelWorld, fluids: FluidHeatSystem, force = false): void {
    this.ensureSize(world);
    this.hazardSyncTick++;

    const terrainChanged = force || world.terrainVersion !== this.lastSyncTerrainVersion;
    const periodicHazard = this.hazardSyncTick % 5 === 0;

    if (force) {
      this.dirtyBoxes.length = 0;
      this.updateCells(world, fluids, 0, 0, this.width - 1, this.height - 1);
      this.lastSyncTerrainVersion = world.terrainVersion;
      this.regionsDirty = true;
      this.navRevision++;
    } else if (this.dirtyBoxes.length > 0) {
      for (const box of this.dirtyBoxes) {
        this.updateCells(world, fluids, box.minNx, box.minNz, box.maxNx, box.maxNz);
      }
      this.dirtyBoxes.length = 0;
      this.lastSyncTerrainVersion = world.terrainVersion;
      this.regionsDirty = true;
      this.navRevision++;
    } else if (terrainChanged) {
      this.updateCells(world, fluids, 0, 0, this.width - 1, this.height - 1);
      this.lastSyncTerrainVersion = world.terrainVersion;
      this.regionsDirty = true;
      this.navRevision++;
    } else if (periodicHazard) {
      // Fast hazard & water-access update pass without recomputing static geometry
      this.updateHazardsAndWater(world, fluids);
    }

    if (this.regionsDirty && (force || this.hazardSyncTick - this.lastRegionRebuildTick >= 10)) {
      this.rebuildConnectedComponents();
      this.regionsDirty = false;
      this.lastRegionRebuildTick = this.hazardSyncTick;
    }
  }

  private updateCells(
    world: VoxelWorld,
    fluids: FluidHeatSystem,
    minNx: number,
    minNz: number,
    maxNx: number,
    maxNz: number
  ): void {
    const cs = this.cellSize;
    for (let nz = minNz; nz <= maxNz; nz++) {
      for (let nx = minNx; nx <= maxNx; nx++) {
        const idx = nz * this.width + nx;
        const vx = nx * cs + 1;
        const vz = nz * cs + 1;

        let bridgeDeckCount = 0;
        let bridgeY = 0;
        let maxWater = 0;
        let maxLava = 0;
        let maxHeat = 0;
        let minGround = 64;
        let maxGround = 0;
        let hasPath = false;
        let hasRubble = false;
        let buildingWallCount = 0;

        for (let dz = 0; dz < cs; dz++) {
          for (let dx = 0; dx < cs; dx++) {
            const cx = nx * cs + dx;
            const cz = nz * cs + dz;
            if (cx >= world.sizeX || cz >= world.sizeZ) continue;
            const cIdx = cz * world.sizeX + cx;
            const gy = fluids.groundY[cIdx];
            minGround = Math.min(minGround, gy);
            maxGround = Math.max(maxGround, gy);
            maxWater = Math.max(maxWater, fluids.waterDepth[cIdx]);
            maxLava = Math.max(maxLava, fluids.lavaDepth[cIdx]);
            maxHeat = Math.max(maxHeat, fluids.heatField[cIdx]);

            const topY = world.heightMap[cIdx];
            if (topY > 0) {
              const topMat = world.getFast(cx, topY - 1, cz);
              if (topMat === MaterialId.BRIDGE_WOOD) {
                bridgeDeckCount++;
                bridgeY = Math.max(bridgeY, topY);
              } else if (topMat === MaterialId.PATH) {
                hasPath = true;
              } else if (topMat === MaterialId.RUBBLE) {
                hasRubble = true;
              } else if (
                topMat === MaterialId.ROOF ||
                topMat === MaterialId.BUILDING_STONE ||
                topMat === MaterialId.TIMBER
              ) {
                // Check if bridge deck exists directly under a timber railing or if this is a solid wall
                const below = topY >= 2 ? world.getFast(cx, topY - 2, cz) : MaterialId.AIR;
                if (below === MaterialId.BRIDGE_WOOD) {
                  bridgeDeckCount++;
                  bridgeY = Math.max(bridgeY, topY - 1);
                } else {
                  buildingWallCount++;
                }
              }
            }
          }
        }

        // Strict bridge continuity: requires >= 2 intact deck voxels in the 2x2 cell
        // and not deeply submerged under floodwater
        const isBridge = bridgeDeckCount >= 2 && maxWater < 3.2;
        this.isBridgeCell[idx] = isBridge ? 1 : 0;

        const elev = isBridge ? bridgeY : Math.round((minGround + maxGround) * 0.5);
        this.elevation[idx] = elev;

        const haz = Math.min(1, maxLava * 2.2 + maxHeat * 1.25);
        this.hazard[idx] = haz;

        let ok = true;
        if (nx <= 0 || nx >= this.width - 1 || nz <= 0 || nz >= this.height - 1) {
          ok = false; // Keep inside floating island edge
        } else if (elev < 4 || elev > world.sizeY - 6) {
          ok = false;
        } else if (!isBridge && maxWater > 0.68) {
          ok = false; // Deep water impassable without intact bridge!
        } else if (!isBridge && maxGround - minGround > 3) {
          ok = false; // Sheer vertical cliff inside cell
        } else if (!isBridge && buildingWallCount >= 2) {
          ok = false; // Solid building footprint
        } else if (maxLava > 0.14) {
          ok = false; // Active molten lava is strictly impassable
        }

        this.walkable[idx] = ok ? 1 : 0;

        let moveCost = 1.0;
        if (isBridge) moveCost = 0.80;
        else if (hasPath) moveCost = 0.75;
        else if (hasRubble) moveCost = 1.85;
        else if (maxWater > 0.18) moveCost = 2.35;
        this.cost[idx] = moveCost;

        this.hasWaterAccess[idx] = ok && haz < 0.22 && maxLava < 0.01 ? this.checkAdjacentDrinkableWater(world, fluids, vx, vz) : 0;
      }
    }
  }

  private updateHazardsAndWater(world: VoxelWorld, fluids: FluidHeatSystem): void {
    const cs = this.cellSize;
    let walkabilityChanged = false;
    for (let nz = 1; nz < this.height - 1; nz++) {
      for (let nx = 1; nx < this.width - 1; nx++) {
        const idx = nz * this.width + nx;
        let maxWater = 0;
        let maxLava = 0;
        let maxHeat = 0;
        for (let dz = 0; dz < cs; dz++) {
          for (let dx = 0; dx < cs; dx++) {
            const cIdx = (nz * cs + dz) * world.sizeX + (nx * cs + dx);
            maxWater = Math.max(maxWater, fluids.waterDepth[cIdx]);
            maxLava = Math.max(maxLava, fluids.lavaDepth[cIdx]);
            maxHeat = Math.max(maxHeat, fluids.heatField[cIdx]);
          }
        }
        const haz = Math.min(1, maxLava * 2.2 + maxHeat * 1.25);
        this.hazard[idx] = haz;

        const isBridge = this.isBridgeCell[idx] === 1;
        const prevW = this.walkable[idx];
        if (maxLava > 0.14 || (!isBridge && maxWater > 0.68)) {
          if (prevW === 1) {
            this.walkable[idx] = 0;
            walkabilityChanged = true;
          }
        }
        this.hasWaterAccess[idx] =
          this.walkable[idx] === 1 && haz < 0.22 && maxLava < 0.01
            ? this.checkAdjacentDrinkableWater(world, fluids, nx * cs + 1, nz * cs + 1)
            : 0;
      }
    }
    if (walkabilityChanged) {
      this.regionsDirty = true;
      this.navRevision++;
    }
  }

  private checkAdjacentDrinkableWater(
    world: VoxelWorld,
    fluids: FluidHeatSystem,
    vx: number,
    vz: number
  ): number {
    for (let oz = -2; oz <= 2; oz++) {
      for (let ox = -2; ox <= 2; ox++) {
        const sx = Math.max(0, Math.min(world.sizeX - 1, vx + ox));
        const sz = Math.max(0, Math.min(world.sizeZ - 1, vz + oz));
        const si = sz * world.sizeX + sx;
        if (fluids.waterDepth[si] > 0.20 && fluids.lavaDepth[si] < 0.01 && fluids.heatField[si] < 0.28) {
          return 1;
        }
      }
    }
    return 0;
  }

  /**
   * Computes connected walkable regions (respecting step-height limits) so reachability
   * checks across severed rivers/islands execute in O(1) without wasting A* node budget.
   */
  private rebuildConnectedComponents(): void {
    this.regionId.fill(0);
    let nextRegion = 0;
    const queue = new Int32Array(this.width * this.height);

    for (let z = 1; z < this.height - 1; z++) {
      for (let x = 1; x < this.width - 1; x++) {
        const start = z * this.width + x;
        if (!this.walkable[start] || this.regionId[start] !== 0) continue;

        nextRegion++;
        let head = 0;
        let tail = 0;
        queue[tail++] = start;
        this.regionId[start] = nextRegion;

        while (head < tail) {
          const cur = queue[head++];
          const cx = cur % this.width;
          const cz = (cur / this.width) | 0;
          const cElev = this.elevation[cur];

          // 4-connected flood matches diagonal non-corner-cutting reachability
          const neighbors = [cur - 1, cur + 1, cur - this.width, cur + this.width];
          for (let i = 0; i < 4; i++) {
            const ni = neighbors[i];
            if (ni < 0 || ni >= this.walkable.length) continue;
            if (!this.walkable[ni] || this.regionId[ni] !== 0) continue;
            const nx = ni % this.width;
            const nz = (ni / this.width) | 0;
            if (Math.abs(nx - cx) + Math.abs(nz - cz) !== 1) continue;
            if (Math.abs(this.elevation[ni] - cElev) > MAX_STEP_HEIGHT) continue;
            this.regionId[ni] = nextRegion;
            queue[tail++] = ni;
          }
        }
      }
    }
  }

  getRegionAtVoxel(vx: number, vz: number): number {
    const [nx, nz] = this.toNav(vx, vz);
    const id = this.regionId[nz * this.width + nx];
    if (id !== 0) return id;
    // Check immediate 1-cell ring if standing on a structure edge
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const cx = nx + dx;
        const cz = nz + dz;
        if (cx > 0 && cx < this.width - 1 && cz > 0 && cz < this.height - 1) {
          const rid = this.regionId[cz * this.width + cx];
          if (rid !== 0) return rid;
        }
      }
    }
    return 0;
  }

  areVoxelsConnected(ax: number, az: number, bx: number, bz: number): boolean {
    const ra = this.getRegionAtVoxel(ax, az);
    if (ra === 0) return false;
    const rb = this.getRegionAtVoxel(bx, bz);
    return ra === rb;
  }

  getHazardAt(vx: number, vz: number): number {
    const [nx, nz] = this.toNav(vx, vz);
    return this.hazard[nz * this.width + nx];
  }

  isWalkableVoxel(vx: number, vz: number): boolean {
    const [nx, nz] = this.toNav(vx, vz);
    return this.walkable[nz * this.width + nx] === 1;
  }

  /**
   * Validates continuous movement from (fromX, fromZ) to (toX, toZ) so local steering
   * and collision avoidance NEVER push a villager into walls, cliffs, deep water, lava, or off-world.
   */
  validateContinuousStep(
    fromX: number,
    fromZ: number,
    toX: number,
    toZ: number,
    world: VoxelWorld,
    fluids: FluidHeatSystem,
    allowHazardEscape = false
  ): boolean {
    if (toX < 2.5 || toX > world.sizeX - 3.5 || toZ < 2.5 || toZ > world.sizeZ - 3.5) {
      return false;
    }

    const [fnx, fnz] = this.toNav(fromX, fromZ);
    const [tnx, tnz] = this.toNav(toX, toZ);
    const fIdx = fnz * this.width + fnx;
    const tIdx = tnz * this.width + tnx;

    if (!this.walkable[tIdx]) {
      return false;
    }

    // Check step height between current and proposed cells
    if (Math.abs(this.elevation[tIdx] - this.elevation[fIdx]) > MAX_STEP_HEIGHT + 1) {
      return false;
    }

    // Prevent diagonal corner cutting at continuous level
    if (tnx !== fnx && tnz !== fnz) {
      const c1 = fnz * this.width + tnx;
      const c2 = tnz * this.width + fnx;
      if (!this.walkable[c1] || !this.walkable[c2]) {
        return false;
      }
    }

    // Never walk into active molten lava
    const lava = fluids.getLavaAt(toX, toZ);
    if (lava > 0.08) return false;

    // If not actively escaping hazard, avoid stepping into severe heat
    if (!allowHazardEscape && fluids.getHeatAt(toX, toZ) > 0.55) {
      return false;
    }

    return true;
  }

  /**
   * Snap an arbitrary coordinate (e.g., center of a cottage or lake edge) to nearest walkable cell
   * preferably within the caller's connected region.
   */
  snapToWalkable(
    vx: number,
    vz: number,
    preferredRegion = 0,
    avoidHazard = true,
    maxRing = 3
  ): [number, number] | null {
    const [gx, gz] = this.toNav(vx, vz);
    const gIdx = gz * this.width + gx;
    if (
      this.walkable[gIdx] &&
      (preferredRegion === 0 || this.regionId[gIdx] === preferredRegion) &&
      (!avoidHazard || this.hazard[gIdx] < 0.5)
    ) {
      return [gx, gz];
    }

    let bestDist = 9999;
    let best: [number, number] | null = null;
    for (let dz = -maxRing; dz <= maxRing; dz++) {
      for (let dx = -maxRing; dx <= maxRing; dx++) {
        const cx = gx + dx;
        const cz = gz + dz;
        if (cx < 1 || cx >= this.width - 1 || cz < 1 || cz >= this.height - 1) continue;
        const idx = cz * this.width + cx;
        if (!this.walkable[idx]) continue;
        if (preferredRegion !== 0 && this.regionId[idx] !== preferredRegion) continue;
        if (avoidHazard && this.hazard[idx] > 0.5) continue;
        const d = dx * dx + dz * dz;
        if (d < bestDist) {
          bestDist = d;
          best = [cx, cz];
        }
      }
    }
    return best;
  }

  /**
   * Scalable, admissible A* pathfinding with:
   * - O(1) connected-component unreachable short-circuit.
   * - Strict diagonal corner-cutting prevention.
   * - Adaptive distance-scaled node expansion budget.
   * - Structured PathResult distinguishing 'unreachable' from 'budget_exceeded'.
   */
  findPath(
    startVx: number,
    startVz: number,
    goalVx: number,
    goalVz: number,
    opts?: {
      avoidHazard?: boolean;
      caution?: number;
      maxExpanded?: number;
      urgent?: boolean;
    }
  ): PathResult {
    const avoidHazard = opts?.avoidHazard ?? true;
    const caution = opts?.caution ?? 0.5;

    const startSnap = this.snapToWalkable(startVx, startVz, 0, false, 2);
    if (!startSnap) {
      return { status: 'invalid_start', path: [], cost: Infinity, hazardExposure: 0, nodesExpanded: 0 };
    }
    const [sx, sz] = startSnap;
    const startIdx = sz * this.width + sx;
    const startRegion = this.regionId[startIdx];

    const goalSnap = this.snapToWalkable(goalVx, goalVz, startRegion, avoidHazard, 3);
    if (!goalSnap) {
      // Check if target exists in a DIFFERENT disconnected region vs completely invalid
      const anyGoal = this.snapToWalkable(goalVx, goalVz, 0, false, 3);
      return {
        status: anyGoal ? 'unreachable' : 'invalid_target',
        path: [],
        cost: Infinity,
        hazardExposure: 0,
        nodesExpanded: 0,
      };
    }

    const [gx, gz] = goalSnap;
    const goalIdx = gz * this.width + gx;

    if (startIdx === goalIdx) {
      return {
        status: 'success',
        path: [{ x: gx * this.cellSize + 1, z: gz * this.cellSize + 1 }],
        cost: 0,
        hazardExposure: this.hazard[goalIdx],
        nodesExpanded: 1,
      };
    }

    // O(1) connected-component reachability short-circuit!
    if (startRegion !== 0 && this.regionId[goalIdx] !== startRegion) {
      return { status: 'unreachable', path: [], cost: Infinity, hazardExposure: 0, nodesExpanded: 0 };
    }

    // Adaptive search budget scales cleanly with straight-line distance & map size.
    // Because unreachable targets are rejected in O(1) via connected components,
    // connected detours around lakes/rivers get plenty of room to succeed cleanly.
    const distCells = Math.hypot(gx - sx, gz - sz);
    const adaptiveBudget = Math.min(
      4200,
      Math.max(1000, Math.round(distCells * 42 + (opts?.urgent ? 900 : 850)))
    );
    const maxExpanded = opts?.maxExpanded ?? adaptiveBudget;

    // Stamp-based lazy reset (avoids zeroing entire 9,216-node arrays on every search)
    this.searchStamp++;
    if (this.searchStamp >= 0xfffffffe) {
      this.openStamp.fill(0);
      this.searchStamp = 1;
    }
    const stamp = this.searchStamp;

    this.gScore[startIdx] = 0;
    this.parent[startIdx] = -1;
    this.closed[startIdx] = 0;
    this.openStamp[startIdx] = stamp;

    // Binary min-heap for fast O(log N) A* pops across 96x96 grids
    const heapIdx: number[] = [startIdx];
    const heapF: number[] = [distCells * MIN_MOVE_COST];

    const pushHeap = (idx: number, f: number) => {
      let i = heapIdx.length;
      heapIdx.push(idx);
      heapF.push(f);
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heapF[p] <= f) break;
        heapIdx[i] = heapIdx[p];
        heapF[i] = heapF[p];
        i = p;
      }
      heapIdx[i] = idx;
      heapF[i] = f;
    };

    const popHeap = (): number => {
      const top = heapIdx[0];
      const lastIdx = heapIdx.pop()!;
      const lastF = heapF.pop()!;
      const len = heapIdx.length;
      if (len > 0) {
        let i = 0;
        while (true) {
          const l = (i << 1) + 1;
          const r = l + 1;
          let smallest = i;
          if (l < len && heapF[l] < (smallest === i ? lastF : heapF[smallest])) smallest = l;
          if (r < len && heapF[r] < (smallest === i ? lastF : heapF[smallest])) smallest = r;
          if (smallest === i) break;
          heapIdx[i] = heapIdx[smallest];
          heapF[i] = heapF[smallest];
          i = smallest;
        }
        heapIdx[i] = lastIdx;
        heapF[i] = lastF;
      }
      return top;
    };

    const dirs: ReadonlyArray<[number, number, number]> = [
      [1, 0, 1],
      [-1, 0, 1],
      [0, 1, 1],
      [0, -1, 1],
      [1, 1, 1.4142],
      [-1, 1, 1.4142],
      [1, -1, 1.4142],
      [-1, -1, 1.4142],
    ];

    const hazardWeight = avoidHazard ? 12 + caution * 18 : 3.5;
    let expanded = 0;

    while (heapIdx.length > 0 && expanded < maxExpanded) {
      const cur = popHeap();
      if (this.closed[cur] === 1 && this.openStamp[cur] === stamp) continue;
      this.closed[cur] = 1;
      this.openStamp[cur] = stamp;
      expanded++;

      if (cur === goalIdx) {
        const rev: NavPoint[] = [];
        let hazardExposure = 0;
        let c = cur;
        while (c !== -1 && c !== startIdx) {
          const cx = c % this.width;
          const cz = (c / this.width) | 0;
          rev.push({ x: cx * this.cellSize + 1, z: cz * this.cellSize + 1 });
          hazardExposure += this.hazard[c];
          c = this.parent[c];
        }
        rev.reverse();
        return {
          status: 'success',
          path: rev,
          cost: this.gScore[cur],
          hazardExposure,
          nodesExpanded: expanded,
        };
      }

      const cx = cur % this.width;
      const cz = (cur / this.width) | 0;
      const cElev = this.elevation[cur];
      const cG = this.gScore[cur];

      for (let d = 0; d < 8; d++) {
        const [dx, dz, baseStep] = dirs[d];
        const nx = cx + dx;
        const nz = cz + dz;
        if (nx < 1 || nx >= this.width - 1 || nz < 1 || nz >= this.height - 1) continue;
        const nIdx = nz * this.width + nx;
        if (!this.walkable[nIdx]) continue;
        if (this.openStamp[nIdx] === stamp && this.closed[nIdx] === 1) continue;

        const elevDiff = Math.abs(this.elevation[nIdx] - cElev);
        if (elevDiff > MAX_STEP_HEIGHT) continue;

        // STRICT diagonal corner-cutting prevention: both adjacent cardinal cells must be walkable & valid step height!
        if (dx !== 0 && dz !== 0) {
          const adj1 = cz * this.width + nx;
          const adj2 = nz * this.width + cx;
          if (!this.walkable[adj1] || !this.walkable[adj2]) continue;
          if (
            Math.abs(this.elevation[adj1] - cElev) > MAX_STEP_HEIGHT ||
            Math.abs(this.elevation[adj2] - cElev) > MAX_STEP_HEIGHT
          ) {
            continue;
          }
        }

        const haz = this.hazard[nIdx];
        if (avoidHazard && haz > 0.58) continue;

        const stepCost = baseStep * (this.cost[nIdx] + elevDiff * 0.42 + haz * hazardWeight);
        const tentativeG = cG + stepCost;

        const seen = this.openStamp[nIdx] === stamp;
        if (!seen || tentativeG < this.gScore[nIdx]) {
          this.gScore[nIdx] = tentativeG;
          this.parent[nIdx] = cur;
          this.closed[nIdx] = 0;
          this.openStamp[nIdx] = stamp;
          // Admissible heuristic: Euclidean distance * MIN_MOVE_COST
          const h = Math.hypot(gx - nx, gz - nz) * MIN_MOVE_COST;
          pushHeap(nIdx, tentativeG + h);
        }
      }
    }

    return {
      status: heapIdx.length > 0 ? 'budget_exceeded' : 'unreachable',
      path: [],
      cost: Infinity,
      hazardExposure: 0,
      nodesExpanded: expanded,
    };
  }

  /**
   * Returns multiple reachable fresh-water access points sorted by distance + safety,
   * filtered by O(1) connected-component reachability from (fromX, fromZ).
   */
  findWaterCandidates(fromX: number, fromZ: number, maxCount = 6): NavPoint[] {
    const startRegion = this.getRegionAtVoxel(fromX, fromZ);
    const list: Array<{ x: number; z: number; score: number }> = [];

    for (let nz = 2; nz < this.height - 2; nz += 2) {
      for (let nx = 2; nx < this.width - 2; nx += 2) {
        const idx = nz * this.width + nx;
        if (!this.hasWaterAccess[idx] || !this.walkable[idx]) continue;
        if (startRegion !== 0 && this.regionId[idx] !== startRegion) continue;
        const haz = this.hazard[idx];
        if (haz > 0.22) continue;

        const vx = nx * this.cellSize + 1;
        const vz = nz * this.cellSize + 1;
        const d = Math.hypot(vx - fromX, vz - fromZ);
        list.push({ x: vx, z: vz, score: d + haz * 60 });
      }
    }

    list.sort((a, b) => a.score - b.score);
    // Keep spatially diverse candidates (at least 6 voxels apart) so if one cove is blocked we try another
    const picked: NavPoint[] = [];
    for (const c of list) {
      if (picked.every((p) => Math.hypot(p.x - c.x, p.z - c.z) >= 7)) {
        picked.push({ x: c.x, z: c.z });
        if (picked.length >= maxCount) break;
      }
    }
    return picked;
  }

  /**
   * Returns multiple dynamically scored, connected safe-site candidates for evacuation,
   * camp placement, or village relocation. Never relies on hardcoded safe zones.
   */
  findSafeSiteCandidates(
    fromX: number,
    fromZ: number,
    preferBuildSite = false,
    maxCount = 8,
    requireConnected = true
  ): SafeSiteCandidate[] {
    const startRegion = requireConnected ? this.getRegionAtVoxel(fromX, fromZ) : 0;
    const raw: SafeSiteCandidate[] = [];
    const stride = preferBuildSite ? 3 : 4;

    for (let nz = 4; nz < this.height - 4; nz += stride) {
      for (let nx = 4; nx < this.width - 4; nx += stride) {
        const idx = nz * this.width + nx;
        if (!this.walkable[idx]) continue;
        if (startRegion !== 0 && this.regionId[idx] !== startRegion) continue;
        const haz = this.hazard[idx];
        if (haz > 0.10) continue;

        let safeNeighbors = 0;
        let flatDiff = 0;
        const cElev = this.elevation[idx];
        let nearWater = false;

        for (let dz = -2; dz <= 2; dz++) {
          for (let dx = -2; dx <= 2; dx++) {
            const ni = (nz + dz) * this.width + (nx + dx);
            if (this.hazard[ni] > 0.14) {
              safeNeighbors = -99;
              break;
            }
            if (this.walkable[ni]) safeNeighbors++;
            if (Math.abs(dx) <= 1 && Math.abs(dz) <= 1) {
              flatDiff += Math.abs(this.elevation[ni] - cElev);
            }
            if (this.hasWaterAccess[ni]) nearWater = true;
          }
          if (safeNeighbors < 0) break;
        }

        if (safeNeighbors < (preferBuildSite ? 16 : 10)) continue;
        if (preferBuildSite && flatDiff > 5) continue;

        const vx = nx * this.cellSize + 1;
        const vz = nz * this.cellSize + 1;
        const dist = Math.hypot(vx - fromX, vz - fromZ);

        let score =
          50 -
          haz * 140 +
          (cElev >= 20 && cElev <= 32 ? 15 : 0) +
          (cElev >= 24 ? 6 : 0) -
          flatDiff * 2.4;
        if (nearWater) score += 14;
        score -= dist * (preferBuildSite ? 0.16 : 0.24);
        if (preferBuildSite && dist < 10) score -= 8;

        raw.push({
          x: vx,
          z: vz,
          score,
          elevation: cElev,
          nearWater,
          regionId: this.regionId[idx],
        });
      }
    }

    raw.sort((a, b) => b.score - a.score);
    const diverse: SafeSiteCandidate[] = [];
    for (const c of raw) {
      if (diverse.every((p) => Math.hypot(p.x - c.x, p.z - c.z) >= 12)) {
        diverse.push(c);
        if (diverse.length >= maxCount) break;
      }
    }
    return diverse;
  }
}
