import type { FluidHeatSystem } from '@/simulation/fluids';
import { MaterialId } from '@/world/materials';
import { VoxelWorld, WORLD_SIZE_X, WORLD_SIZE_Z } from '@/world/VoxelWorld';

export const NAV_CELL = 2; // 2x2 voxels per nav node -> 64 x 48 graph
export const NAV_W = WORLD_SIZE_X / NAV_CELL; // 64
export const NAV_H = WORLD_SIZE_Z / NAV_CELL; // 48

export interface NavPoint {
  x: number; // voxel coords
  z: number;
}

/**
 * Coarse 2x2 voxel navigation grid derived directly from authoritative VoxelWorld
 * and FluidHeatSystem. Tracks passability, bridge decks, water depth, slope, rubble,
 * and heat/lava danger. Supports bounded A* and dynamic safe-site scoring.
 */
export class NavGrid {
  readonly width = NAV_W;
  readonly height = NAV_H;

  readonly walkable: Uint8Array;
  readonly elevation: Uint8Array;
  readonly hazard: Float32Array; // 0..1 danger level
  readonly cost: Float32Array;
  readonly hasWaterAccess: Uint8Array; // 1 if fresh drinkable water is adjacent

  private lastSyncTerrainVersion = -1;
  private hazardSyncTick = 0;

  constructor() {
    const n = this.width * this.height;
    this.walkable = new Uint8Array(n);
    this.elevation = new Uint8Array(n);
    this.hazard = new Float32Array(n);
    this.cost = new Float32Array(n);
    this.hasWaterAccess = new Uint8Array(n);
  }

  toNav(vx: number, vz: number): [number, number] {
    return [
      Math.max(0, Math.min(this.width - 1, Math.floor(vx / NAV_CELL))),
      Math.max(0, Math.min(this.height - 1, Math.floor(vz / NAV_CELL))),
    ];
  }

  sync(world: VoxelWorld, fluids: FluidHeatSystem, force = false): void {
    this.hazardSyncTick++;
    const terrainDirty = force || world.terrainVersion !== this.lastSyncTerrainVersion;
    const hazardDirty = terrainDirty || this.hazardSyncTick % 4 === 0;
    if (!hazardDirty) return;

    if (terrainDirty) {
      this.lastSyncTerrainVersion = world.terrainVersion;
    }

    for (let nz = 0; nz < this.height; nz++) {
      for (let nx = 0; nx < this.width; nx++) {
        const idx = nz * this.width + nx;
        const vx = nx * NAV_CELL + 1;
        const vz = nz * NAV_CELL + 1;

        // Check if a real bridge deck spans this cell
        let isBridge = false;
        let bridgeY = 0;
        let maxWater = 0;
        let maxLava = 0;
        let maxHeat = 0;
        let minGround = 64;
        let maxGround = 0;
        let hasPath = false;
        let hasRubble = false;
        let hasBuildingWall = false;

        for (let dz = 0; dz < NAV_CELL; dz++) {
          for (let dx = 0; dx < NAV_CELL; dx++) {
            const cx = nx * NAV_CELL + dx;
            const cz = nz * NAV_CELL + dz;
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
                isBridge = true;
                bridgeY = Math.max(bridgeY, topY);
              } else if (topMat === MaterialId.PATH) {
                hasPath = true;
              } else if (topMat === MaterialId.RUBBLE) {
                hasRubble = true;
              } else if (
                topMat === MaterialId.ROOF ||
                topMat === MaterialId.BUILDING_STONE
              ) {
                hasBuildingWall = true;
              }
            }
          }
        }

        const elev = isBridge ? bridgeY : Math.round((minGround + maxGround) * 0.5);
        this.elevation[idx] = elev;

        // Hazard combines lava + ground heat
        const haz = Math.min(1, maxLava * 1.8 + maxHeat * 1.15);
        this.hazard[idx] = haz;

        // Walkability rules derived strictly from live world state
        let ok = true;
        if (nx === 0 || nx === this.width - 1 || nz === 0 || nz === this.height - 1) {
          ok = false; // Don't walk off the floating cuboid edge
        } else if (elev < 4 || elev > 46) {
          ok = false;
        } else if (!isBridge && maxWater > 0.72) {
          // Deep water requires an intact bridge!
          ok = false;
        } else if (!isBridge && maxGround - minGround > 3) {
          // Too steep/cliff inside cell
          ok = false;
        } else if (hasBuildingWall && !isBridge) {
          // Walk around solid cottage walls/roofs
          ok = false;
        }

        this.walkable[idx] = ok ? 1 : 0;
        let moveCost = 1.0;
        if (isBridge) moveCost = 0.82;
        else if (hasPath) moveCost = 0.75;
        else if (hasRubble) moveCost = 1.9;
        else if (maxWater > 0.18) moveCost = 2.4;
        this.cost[idx] = moveCost;

        // Fresh water access if walkable cell is dry/shallow & neighbors drinkable cool water
        let waterAdj = 0;
        if (ok && haz < 0.25 && maxLava < 0.01) {
          for (let oy = -2; oy <= 2 && !waterAdj; oy++) {
            for (let ox = -2; ox <= 2; ox++) {
              const sx = Math.max(0, Math.min(world.sizeX - 1, vx + ox));
              const sz = Math.max(0, Math.min(world.sizeZ - 1, vz + oy));
              const si = sz * world.sizeX + sx;
              if (fluids.waterDepth[si] > 0.22 && fluids.lavaDepth[si] < 0.01 && fluids.heatField[si] < 0.3) {
                waterAdj = 1;
                break;
              }
            }
          }
        }
        this.hasWaterAccess[idx] = waterAdj;
      }
    }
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
   * Bounded A* pathfinding on the live navigation grid.
   * Returns an array of voxel-space waypoints, or null if no viable route exists.
   * Never teleports across broken bridges or deep water.
   */
  findPath(
    startVx: number,
    startVz: number,
    goalVx: number,
    goalVz: number,
    avoidHazard = true,
    maxExpanded = 480
  ): NavPoint[] | null {
    const [sx, sz] = this.toNav(startVx, startVz);
    let [gx, gz] = this.toNav(goalVx, goalVz);

    // If goal cell is inside a structure wall or water edge, snap to nearest walkable neighbor within 2 cells
    if (!this.walkable[gz * this.width + gx]) {
      let bestDist = 999;
      let foundX = -1;
      let foundZ = -1;
      for (let dz = -2; dz <= 2; dz++) {
        for (let dx = -2; dx <= 2; dx++) {
          const cx = gx + dx;
          const cz = gz + dz;
          if (cx < 1 || cx >= this.width - 1 || cz < 1 || cz >= this.height - 1) continue;
          if (!this.walkable[cz * this.width + cx]) continue;
          if (avoidHazard && this.hazard[cz * this.width + cx] > 0.45) continue;
          const d = dx * dx + dz * dz;
          if (d < bestDist) {
            bestDist = d;
            foundX = cx;
            foundZ = cz;
          }
        }
      }
      if (foundX === -1) return null;
      gx = foundX;
      gz = foundZ;
    }

    if (sx === gx && sz === gz) {
      return [{ x: gx * NAV_CELL + 1, z: gz * NAV_CELL + 1 }];
    }

    const total = this.width * this.height;
    const gScore = new Float32Array(total);
    gScore.fill(1e9);
    const parent = new Int32Array(total);
    parent.fill(-1);
    const closed = new Uint8Array(total);

    const startIdx = sz * this.width + sx;
    const goalIdx = gz * this.width + gx;
    gScore[startIdx] = 0;

    // Simple binary-free small open list (maxExpanded <= 480 keeps this fast & allocation-light)
    const openIdx: number[] = [startIdx];
    const openF: number[] = [Math.hypot(gx - sx, gz - sz)];

    const dirs: ReadonlyArray<[number, number, number]> = [
      [1, 0, 1],
      [-1, 0, 1],
      [0, 1, 1],
      [0, -1, 1],
      [1, 1, 1.414],
      [-1, 1, 1.414],
      [1, -1, 1.414],
      [-1, -1, 1.414],
    ];

    let expanded = 0;
    while (openIdx.length > 0 && expanded < maxExpanded) {
      // Pop min F
      let bestPos = 0;
      let bestF = openF[0];
      for (let i = 1; i < openF.length; i++) {
        if (openF[i] < bestF) {
          bestF = openF[i];
          bestPos = i;
        }
      }
      const cur = openIdx[bestPos];
      openIdx[bestPos] = openIdx[openIdx.length - 1];
      openIdx.pop();
      openF[bestPos] = openF[openF.length - 1];
      openF.pop();

      if (closed[cur]) continue;
      closed[cur] = 1;
      expanded++;

      if (cur === goalIdx) {
        // Reconstruct waypoints
        const rev: NavPoint[] = [];
        let c = cur;
        while (c !== -1 && c !== startIdx) {
          const cx = c % this.width;
          const cz = Math.floor(c / this.width);
          rev.push({ x: cx * NAV_CELL + 1, z: cz * NAV_CELL + 1 });
          c = parent[c];
        }
        rev.reverse();
        return rev;
      }

      const cx = cur % this.width;
      const cz = Math.floor(cur / this.width);
      const cElev = this.elevation[cur];
      const cG = gScore[cur];

      for (let d = 0; d < dirs.length; d++) {
        const [dx, dz, baseStep] = dirs[d];
        const nx = cx + dx;
        const nz = cz + dz;
        if (nx < 1 || nx >= this.width - 1 || nz < 1 || nz >= this.height - 1) continue;
        const nIdx = nz * this.width + nx;
        if (closed[nIdx] || !this.walkable[nIdx]) continue;

        const elevDiff = Math.abs(this.elevation[nIdx] - cElev);
        if (elevDiff > 3) continue; // Cannot climb sheer cliff

        const haz = this.hazard[nIdx];
        if (avoidHazard && haz > 0.55) continue;

        const stepCost = baseStep * (this.cost[nIdx] + elevDiff * 0.45 + (avoidHazard ? haz * 14 : haz * 3));
        const tentativeG = cG + stepCost;
        if (tentativeG < gScore[nIdx]) {
          gScore[nIdx] = tentativeG;
          parent[nIdx] = cur;
          const h = Math.hypot(gx - nx, gz - nz);
          openIdx.push(nIdx);
          openF.push(tentativeG + h);
        }
      }
    }

    return null;
  }

  /**
   * Dynamically evaluates candidate safe/buildable locations across the cuboid.
   * Considers low hazard, gentle flatness, dry ground, elevation, and proximity to water.
   */
  findBestSafeSite(
    fromX: number,
    fromZ: number,
    preferBuildSite = false
  ): { x: number; z: number; score: number } | null {
    let best: { x: number; z: number; score: number } | null = null;

    for (let nz = 4; nz < this.height - 4; nz += 2) {
      for (let nx = 4; nx < this.width - 4; nx += 2) {
        const idx = nz * this.width + nx;
        if (!this.walkable[idx]) continue;
        const haz = this.hazard[idx];
        if (haz > 0.12) continue;

        // Check 3x3 neighborhood hazard & flatness
        let safeNeighbors = 0;
        let flatDiff = 0;
        const cElev = this.elevation[idx];
        let nearWater = false;

        for (let dz = -2; dz <= 2; dz++) {
          for (let dx = -2; dx <= 2; dx++) {
            const ni = (nz + dz) * this.width + (nx + dx);
            if (this.hazard[ni] > 0.15) {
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
        if (safeNeighbors < (preferBuildSite ? 14 : 9)) continue;
        if (preferBuildSite && flatDiff > 5) continue;

        const vx = nx * NAV_CELL + 1;
        const vz = nz * NAV_CELL + 1;
        const dist = Math.hypot(vx - fromX, vz - fromZ);

        // Score favors safe elevated ground, nearby water, reasonable distance
        let score = 40 - haz * 120 + (cElev >= 20 && cElev <= 30 ? 14 : 0) - flatDiff * 2.2;
        if (nearWater) score += 16;
        score -= dist * 0.25;
        if (preferBuildSite && dist < 8) score -= 10;

        if (!best || score > best.score) {
          best = { x: vx, z: vz, score };
        }
      }
    }

    return best;
  }

  /** Find nearest safe walkable fresh-water drinking point */
  findNearestWaterAccess(fromX: number, fromZ: number): NavPoint | null {
    let bestDist = 9999;
    let best: NavPoint | null = null;
    for (let nz = 2; nz < this.height - 2; nz++) {
      for (let nx = 2; nx < this.width - 2; nx++) {
        const idx = nz * this.width + nx;
        if (!this.hasWaterAccess[idx] || !this.walkable[idx] || this.hazard[idx] > 0.2) continue;
        const vx = nx * NAV_CELL + 1;
        const vz = nz * NAV_CELL + 1;
        const d = Math.hypot(vx - fromX, vz - fromZ);
        if (d < bestDist) {
          bestDist = d;
          best = { x: vx, z: vz };
        }
      }
    }
    return best;
  }
}
