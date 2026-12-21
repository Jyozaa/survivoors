import type { EventBus } from '@/core/eventBus';
import type { SeededRNG } from '@/core/rng';
import { getMaterial, MaterialId } from '@/world/materials';
import { VoxelWorld } from '@/world/VoxelWorld';
import type { DebrisSystem } from './debris';

interface SupportCheckRegion {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

const NEIGHBORS_6: ReadonlyArray<[number, number, number]> = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

/**
 * Bounded local structural support and collapse solver.
 * Never performs unbounded global flood-fills. Inspects disturbed regions incrementally:
 * any small disconnected cluster (floating tree crown, undermined building roof/wall,
 * severed bridge span, overhanging soil) detaches into real tumbling debris cubes.
 */
export class SupportSystem {
  private queue: SupportCheckRegion[] = [];
  private maxQueue = 24;

  enqueueRegion(minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number): void {
    if (this.queue.length >= this.maxQueue) {
      // Merge into last queued region
      const last = this.queue[this.queue.length - 1];
      last.minX = Math.min(last.minX, minX);
      last.minY = Math.min(last.minY, minY);
      last.minZ = Math.min(last.minZ, minZ);
      last.maxX = Math.max(last.maxX, maxX);
      last.maxY = Math.max(last.maxY, maxY);
      last.maxZ = Math.max(last.maxZ, maxZ);
      return;
    }
    this.queue.push({ minX, minY, minZ, maxX, maxY, maxZ });
  }

  get pendingCount(): number {
    return this.queue.length;
  }

  /**
   * Process up to maxRegions disturbed volumes per tick.
   * Returns total collapsed voxels.
   */
  step(
    world: VoxelWorld,
    debris: DebrisSystem,
    events: EventBus,
    rng: SeededRNG,
    maxRegions = 2
  ): number {
    let totalCollapsed = 0;

    for (let r = 0; r < maxRegions && this.queue.length > 0; r++) {
      const region = this.queue.shift()!;
      totalCollapsed += this.resolveRegion(world, debris, events, rng, region);
    }

    return totalCollapsed;
  }

  private resolveRegion(
    world: VoxelWorld,
    debris: DebrisSystem,
    events: EventBus,
    rng: SeededRNG,
    region: SupportCheckRegion
  ): number {
    const pad = 2;
    const minX = Math.max(0, region.minX - pad);
    const minY = Math.max(2, region.minY - 1);
    const minZ = Math.max(0, region.minZ - pad);
    const maxX = Math.min(world.sizeX - 1, region.maxX + pad);
    const maxY = Math.min(world.sizeY - 1, region.maxY + 8); // include overhanging trees/roofs above!
    const maxZ = Math.min(world.sizeZ - 1, region.maxZ + pad);

    const visited = new Set<number>();
    const maxSearchPerComponent = 340;
    let collapsed = 0;

    // Scan voxels in the disturbed box that lack immediate support directly beneath them
    for (let y = minY; y <= maxY; y++) {
      for (let z = minZ; z <= maxZ; z++) {
        for (let x = minX; x <= maxX; x++) {
          const mat = world.get(x, y, z);
          if (mat === MaterialId.AIR || mat === MaterialId.BEDROCK) continue;

          // Quick check: if supported directly underneath, skip unless part of an upper cluster
          const below = world.get(x, y - 1, z);
          if (below !== MaterialId.AIR && y <= minY + 1) continue;

          const startKey = world.index(x, y, z);
          if (visited.has(startKey)) continue;

          // Bounded BFS: if it reaches bedrock, y <= minY with solid below, or exceeds maxSearchPerComponent,
          // treat as anchored/grounded. Otherwise detach the whole floating component!
          const comp: Array<[number, number, number, MaterialId]> = [];
          const stack: Array<[number, number, number]> = [[x, y, z]];
          visited.add(startKey);
          let grounded = false;

          while (stack.length > 0) {
            const [cx, cy, cz] = stack.pop()!;
            const cm = world.get(cx, cy, cz);
            if (cm === MaterialId.AIR) continue;
            comp.push([cx, cy, cz, cm]);

            if (cy <= 2 || cm === MaterialId.BEDROCK) {
              grounded = true;
              break;
            }
            // Anchored if it extends beyond our local check floor onto solid terrain
            if (
              cy < minY ||
              cx < minX - 4 ||
              cx > maxX + 4 ||
              cz < minZ - 4 ||
              cz > maxZ + 4
            ) {
              grounded = true;
              break;
            }
            if (comp.length >= maxSearchPerComponent) {
              grounded = true;
              break;
            }

            for (const [dx, dy, dz] of NEIGHBORS_6) {
              const nx = cx + dx;
              const ny = cy + dy;
              const nz = cz + dz;
              if (!world.inBounds(nx, ny, nz)) continue;
              const nm = world.getFast(nx, ny, nz);
              if (nm === MaterialId.AIR) continue;
              const nk = world.index(nx, ny, nz);
              if (!visited.has(nk)) {
                visited.add(nk);
                stack.push([nx, ny, nz]);
              }
            }
          }

          if (!grounded && comp.length > 0) {
            let cMinX = 999,
              cMinY = 999,
              cMinZ = 999,
              cMaxX = 0,
              cMaxY = 0,
              cMaxZ = 0;

            for (let i = 0; i < comp.length; i++) {
              const [vx, vy, vz, vm] = comp[i];
              world.set(vx, vy, vz, MaterialId.AIR, true);
              cMinX = Math.min(cMinX, vx);
              cMinY = Math.min(cMinY, vy);
              cMinZ = Math.min(cMinZ, vz);
              cMaxX = Math.max(cMaxX, vx);
              cMaxY = Math.max(cMaxY, vy);
              cMaxZ = Math.max(cMaxZ, vz);

              // Budgeted physical debris + conservative settling ratio (~1 in 3 solid blocks settles as rubble)
              const matDef = getMaterial(vm);
              const spawnProb = comp.length > 60 ? 0.45 : 0.85;
              if (rng.chance(spawnProb)) {
                const canSettle =
                  vm !== MaterialId.FOLIAGE && rng.chance(comp.length > 50 ? 0.22 : 0.36);
                debris.spawnDebris(
                  vx + 0.5,
                  vy + 0.5,
                  vz + 0.5,
                  rng.range(-2.2, 2.2),
                  rng.range(-0.5, 2.5),
                  rng.range(-2.2, 2.2),
                  vm,
                  rng,
                  { canSettle, scale: matDef.density < 0.8 ? 0.72 : 0.92 }
                );
              }
              collapsed++;
            }

            // Dust puff at collapse center
            const mx = (cMinX + cMaxX) * 0.5;
            const my = (cMinY + cMaxY) * 0.5;
            const mz = (cMinZ + cMaxZ) * 0.5;
            for (let p = 0; p < Math.min(8, Math.ceil(comp.length / 8)); p++) {
              debris.spawnParticle(
                'dust',
                mx + rng.range(-2, 2),
                my + rng.range(-1, 1),
                mz + rng.range(-2, 2),
                rng.range(-1.5, 1.5),
                rng.range(0.5, 2.5),
                rng.range(-1.5, 1.5),
                1.2,
                [0.62, 0.56, 0.48],
                1.1,
                0.55
              );
            }

            events.emit('terrain_changed', {
              minX: cMinX,
              minY: cMinY,
              minZ: cMinZ,
              maxX: cMaxX,
              maxY: cMaxY,
              maxZ: cMaxZ,
              cause: 'nature',
            });
          }
        }
      }
    }

    return collapsed;
  }

  clear(): void {
    this.queue.length = 0;
  }
}
