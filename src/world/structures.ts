import type { StructureData, StructureKind } from '@/core/types';
import { MaterialId } from './materials';
import { VoxelWorld } from './VoxelWorld';

export interface StructureFootprint {
  id: string;
  name: string;
  kind: StructureKind;
  originX: number;
  originY: number;
  originZ: number;
  width: number;
  depth: number;
  height: number;
  variant: number;
}

/**
 * Places a cottage, storehouse, barn, or emergency camp into VoxelWorld at progress (0..1).
 * Returns total solid structure voxels placed and bounding box.
 */
export function buildStructureVoxels(
  world: VoxelWorld,
  fp: StructureFootprint,
  progress = 1
): { placed: number; minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number } {
  const { originX: ox, originY: oy, originZ: oz, width: w, depth: d, kind, variant } = fp;
  let placed = 0;

  const setVox = (x: number, y: number, z: number, mat: MaterialId) => {
    if (world.inBounds(x, y, z)) {
      world.set(x, y, z, mat, true);
      placed++;
    }
  };

  if (kind === 'camp') {
    // Simple emergency timber/canvas-roof shelter: 4x4 footprint, 3 high
    const baseY = oy;
    // Level pad
    for (let dx = 0; dx < w; dx++) {
      for (let dz = 0; dz < d; dz++) {
        // Fill small air gaps below foundation
        for (let fy = baseY - 2; fy < baseY; fy++) {
          if (fy >= 1 && world.get(ox + dx, fy, oz + dz) === MaterialId.AIR) {
            world.set(ox + dx, fy, oz + dz, MaterialId.SOIL, true);
          }
        }
        setVox(ox + dx, baseY, oz + dz, MaterialId.TIMBER);
      }
    }
    if (progress >= 0.4) {
      // Corner posts
      setVox(ox, baseY + 1, oz, MaterialId.TIMBER);
      setVox(ox + w - 1, baseY + 1, oz, MaterialId.TIMBER);
      setVox(ox, baseY + 1, oz + d - 1, MaterialId.TIMBER);
      setVox(ox + w - 1, baseY + 1, oz + d - 1, MaterialId.TIMBER);
      setVox(ox, baseY + 2, oz, MaterialId.TIMBER);
      setVox(ox + w - 1, baseY + 2, oz, MaterialId.TIMBER);
      setVox(ox, baseY + 2, oz + d - 1, MaterialId.TIMBER);
      setVox(ox + w - 1, baseY + 2, oz + d - 1, MaterialId.TIMBER);
    }
    if (progress >= 0.8) {
      for (let dx = 0; dx < w; dx++) {
        for (let dz = 0; dz < d; dz++) {
          setVox(ox + dx, baseY + 3, oz + dz, MaterialId.ROOF);
        }
      }
    }
    return {
      placed,
      minX: ox,
      minY: baseY,
      minZ: oz,
      maxX: ox + w - 1,
      maxY: baseY + 3,
      maxZ: oz + d - 1,
    };
  }

  // Cottage, storehouse, barn
  const wallH = kind === 'storehouse' ? 4 : 3;
  const roofH = Math.ceil(Math.min(w, d) / 2);

  // Stage 1 (0..0.33): Foundation & floor
  for (let dx = 0; dx < w; dx++) {
    for (let dz = 0; dz < d; dz++) {
      // Ground foundation piers underneath if sloped
      for (let fy = oy - 3; fy < oy; fy++) {
        if (fy >= 1 && world.get(ox + dx, fy, oz + dz) === MaterialId.AIR) {
          world.set(ox + dx, fy, oz + dz, MaterialId.BUILDING_STONE, true);
        }
      }
      setVox(ox + dx, oy, oz + dz, MaterialId.BUILDING_STONE);
    }
  }

  // Stage 2 (0.33..0.72): Walls with door & windows
  if (progress >= 0.33) {
    const wallFrac = Math.min(1, (progress - 0.33) / 0.39);
    const maxWallY = Math.max(1, Math.round(wallH * wallFrac));
    const doorSide = variant % 2; // 0 = south (+Z), 1 = west (-X)
    const doorPos = Math.floor((doorSide === 0 ? w : d) / 2);

    for (let y = 1; y <= maxWallY; y++) {
      for (let dx = 0; dx < w; dx++) {
        for (let dz = 0; dz < d; dz++) {
          const isEdge = dx === 0 || dx === w - 1 || dz === 0 || dz === d - 1;
          if (!isEdge) continue;

          // Door opening (2 voxels tall)
          if (doorSide === 0 && dz === d - 1 && dx === doorPos && y <= 2) continue;
          if (doorSide === 1 && dx === 0 && dz === doorPos && y <= 2) continue;

          // Window openings (middle height)
          if (y === 2) {
            if ((dz === 0 || dz === d - 1) && dx === Math.floor(w / 2) && !(doorSide === 0 && dz === d - 1)) continue;
            if ((dx === 0 || dx === w - 1) && dz === Math.floor(d / 2) && !(doorSide === 1 && dx === 0)) continue;
          }

          const isCorner = (dx === 0 || dx === w - 1) && (dz === 0 || dz === d - 1);
          const mat =
            isCorner
              ? MaterialId.TIMBER
              : y === 1 && kind !== 'barn'
              ? MaterialId.BUILDING_STONE
              : kind === 'barn'
              ? MaterialId.TIMBER
              : variant === 2
              ? MaterialId.BUILDING_STONE
              : MaterialId.TIMBER;
          setVox(ox + dx, oy + y, oz + dz, mat);
        }
      }
    }
  }

  // Stage 3 (0.72..1.0): Pitched roof + optional chimney
  if (progress >= 0.72) {
    const roofFrac = Math.min(1, (progress - 0.72) / 0.28);
    const layers = Math.max(1, Math.round(roofH * roofFrac));
    const ridgeAlongX = w >= d;
    for (let ry = 0; ry < layers; ry++) {
      const y = oy + wallH + 1 + ry;
      for (let dx = -1; dx <= w; dx++) {
        for (let dz = -1; dz <= d; dz++) {
          if (ridgeAlongX) {
            if (dx < 0 || dx >= w) continue;
            if (dz < ry - 1 || dz > d - ry) continue;
            // Gable ends fill with timber inside
            const isGable = (dx === 0 || dx === w - 1) && dz > ry - 1 && dz < d - ry;
            setVox(ox + dx, y, oz + dz, isGable ? MaterialId.TIMBER : MaterialId.ROOF);
          } else {
            if (dz < 0 || dz >= d) continue;
            if (dx < ry - 1 || dx > w - ry) continue;
            const isGable = (dz === 0 || dz === d - 1) && dx > ry - 1 && dx < w - ry;
            setVox(ox + dx, y, oz + dz, isGable ? MaterialId.TIMBER : MaterialId.ROOF);
          }
        }
      }
    }
    // Small stone chimney on cottages when complete
    if (progress >= 0.99 && kind === 'cottage') {
      const cx = ox + w - 2;
      const cz = oz + 1;
      const topY = oy + wallH + roofH + 1;
      setVox(cx, topY, cz, MaterialId.BUILDING_STONE);
      setVox(cx, topY + 1, cz, MaterialId.BUILDING_STONE);
    }
  }

  return {
    placed,
    minX: ox - 1,
    minY: oy,
    minZ: oz - 1,
    maxX: ox + w,
    maxY: oy + wallH + roofH + 2,
    maxZ: oz + d,
  };
}

/**
 * Recomputes a structure's true voxel count, integrity, and functional state from VoxelWorld.
 */
export function evaluateStructureIntegrity(world: VoxelWorld, s: StructureData): boolean {
  let count = 0;
  const isBridge = s.kind === 'bridge';
  const isFarm = s.kind === 'farm';

  for (let y = s.minY; y <= s.maxY; y++) {
    for (let z = s.minZ; z <= s.maxZ; z++) {
      for (let x = s.minX; x <= s.maxX; x++) {
        const m = world.get(x, y, z);
        if (isBridge) {
          if (m === MaterialId.BRIDGE_WOOD || m === MaterialId.TIMBER) count++;
        } else if (isFarm) {
          if (m === MaterialId.FARM) count++;
        } else {
          if (
            m === MaterialId.BUILDING_STONE ||
            m === MaterialId.TIMBER ||
            m === MaterialId.ROOF
          ) {
            count++;
          }
        }
      }
    }
  }

  s.currentVoxels = count;
  const prevState = s.state;

  if (s.state === 'under_construction') {
    s.integrity = Math.min(1, s.buildProgress);
    return false;
  }

  const ratio = s.initialVoxels > 0 ? Math.min(1, count / s.initialVoxels) : 0;
  s.integrity = ratio;

  if (ratio >= 0.72) {
    s.state = 'intact';
  } else if (ratio >= 0.35) {
    s.state = 'damaged';
  } else {
    s.state = 'ruined';
  }

  return s.state !== prevState;
}
