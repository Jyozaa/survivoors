import type { EventBus } from '@/core/eventBus';
import type { JournalCause } from '@/core/types';
import type { SeededRNG } from '@/core/rng';
import { getMaterial, isBuildingMaterial, MaterialId } from '@/world/materials';
import { VoxelWorld } from '@/world/VoxelWorld';
import type { DebrisSystem } from './debris';
import type { FluidHeatSystem } from './fluids';
import type { SupportSystem } from './support';

export interface DestructionResult {
  removedCount: number;
  dominantMaterial: MaterialId;
  hitBedrock: boolean;
}

/**
 * Applies a localized physical impact against the authoritative VoxelWorld.
 * Factors radius falloff and material resistance, launches tumbling micro-voxel debris,
 * queues bounded structural collapse, and emits terrain_changed.
 */
export function applyImpact(
  world: VoxelWorld,
  debris: DebrisSystem,
  support: SupportSystem,
  events: EventBus,
  rng: SeededRNG,
  cx: number,
  cy: number,
  cz: number,
  radius: number,
  strength: number, // 0.2..1.0
  cause: JournalCause = 'player'
): DestructionResult {
  const r = Math.max(1.2, Math.min(10, radius));
  const rCeil = Math.ceil(r);
  const power = 18 + strength * 68; // max ~86 (cannot break bedrock strength 100)

  const minX = Math.max(0, Math.floor(cx - rCeil));
  const maxX = Math.min(world.sizeX - 1, Math.ceil(cx + rCeil));
  const minY = Math.max(2, Math.floor(cy - rCeil));
  const maxY = Math.min(world.sizeY - 1, Math.ceil(cy + rCeil));
  const minZ = Math.max(0, Math.floor(cz - rCeil));
  const maxZ = Math.min(world.sizeZ - 1, Math.ceil(cz + rCeil));

  let removedCount = 0;
  let hitBedrock = false;
  let dominantMaterial: MaterialId = MaterialId.SOIL;
  const matCounts = new Map<MaterialId, number>();

  for (let y = minY; y <= maxY; y++) {
    for (let z = minZ; z <= maxZ; z++) {
      for (let x = minX; x <= maxX; x++) {
        const matId = world.getFast(x, y, z);
        if (matId === MaterialId.AIR) continue;

        const dx = x + 0.5 - cx;
        const dy = y + 0.5 - cy;
        const dz = z + 0.5 - cz;
        const dist = Math.hypot(dx, dy * 1.1, dz);
        if (dist > r) continue;

        const mat = getMaterial(matId);
        if (matId === MaterialId.BEDROCK || y <= 2) {
          hitBedrock = true;
          continue;
        }

        const falloff = 1 - dist / r;
        const effectivePower = power * (0.45 + 0.85 * falloff) * rng.range(0.84, 1.16);
        if (effectivePower < mat.strength) continue;

        world.set(x, y, z, MaterialId.AIR, true);
        removedCount++;
        matCounts.set(matId, (matCounts.get(matId) ?? 0) + 1);

        // Directional micro-voxel fragment ejection
        const len = Math.max(0.25, dist);
        const speed = (6.5 + strength * 12.5) * (0.45 + falloff * 0.7) / Math.max(0.75, Math.sqrt(mat.density));
        const spawnChance = removedCount > 90 ? 0.25 : removedCount > 35 ? 0.55 : 0.92;
        if (rng.chance(spawnChance)) {
          const canSettle =
            matId !== MaterialId.FOLIAGE &&
            matId !== MaterialId.GRASS &&
            rng.chance(0.24);
          debris.spawnDebris(
            x + 0.5,
            y + 0.5,
            z + 0.5,
            (dx / len) * speed + rng.range(-2.8, 2.8),
            Math.max(2.5, (dy / len) * speed + rng.range(4.0, 9.5)),
            (dz / len) * speed + rng.range(-2.8, 2.8),
            matId,
            rng,
            { canSettle }
          );
        }
      }
    }
  }

  let bestCount = 0;
  for (const [m, c] of matCounts) {
    if (c > bestCount) {
      bestCount = c;
      dominantMaterial = m;
    }
  }

  if (removedCount > 0) {
    // Dust burst scaled to impact size
    const domMat = getMaterial(dominantMaterial);
    const dustCount = Math.min(18, Math.max(4, Math.floor(removedCount / 5)));
    for (let i = 0; i < dustCount; i++) {
      debris.spawnParticle(
        dominantMaterial === MaterialId.FOLIAGE ? 'leaf' : 'dust',
        cx + rng.range(-r * 0.5, r * 0.5),
        cy + rng.range(0, r * 0.5),
        cz + rng.range(-r * 0.5, r * 0.5),
        rng.range(-3.2, 3.2),
        rng.range(1.2, 4.8),
        rng.range(-3.2, 3.2),
        rng.range(0.9, 1.8),
        domMat.color,
        rng.range(0.7, 1.4),
        0.6
      );
    }

    support.enqueueRegion(minX, minY, minZ, maxX, maxY, maxZ);
    events.emit('terrain_changed', { minX, minY, minZ, maxX, maxY, maxZ, cause });
    events.emit('impact_triggered', {
      x: cx,
      y: cy,
      z: cz,
      radius: r,
      materialId: dominantMaterial,
      removedCount,
    });
  }

  return { removedCount, dominantMaterial, hitBedrock };
}

/**
 * Interpolated continuous carve stroke between two points so fast pointer sweeps
 * never leave gaps. Removes voxels gently with modest dust/crumb debris.
 */
export function applyCarveStroke(
  world: VoxelWorld,
  debris: DebrisSystem,
  support: SupportSystem,
  events: EventBus,
  rng: SeededRNG,
  from: { x: number; y: number; z: number },
  to: { x: number; y: number; z: number },
  radius: number,
  strength: number
): DestructionResult {
  const dist = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
  const stepDist = Math.max(0.75, radius * 0.45);
  const steps = Math.max(1, Math.min(16, Math.ceil(dist / stepDist)));

  const r = Math.max(1.0, Math.min(8, radius));
  const rCeil = Math.ceil(r);
  const power = 26 + strength * 58;

  let removedCount = 0;
  let hitBedrock = false;
  let dominantMaterial: MaterialId = MaterialId.SOIL;
  let bMinX = 999,
    bMinY = 999,
    bMinZ = 999,
    bMaxX = 0,
    bMaxY = 0,
    bMaxZ = 0;

  for (let s = 0; s <= steps; s++) {
    const t = steps === 0 ? 1 : s / steps;
    const cx = from.x + (to.x - from.x) * t;
    const cy = from.y + (to.y - from.y) * t;
    const cz = from.z + (to.z - from.z) * t;

    const minX = Math.max(0, Math.floor(cx - rCeil));
    const maxX = Math.min(world.sizeX - 1, Math.ceil(cx + rCeil));
    const minY = Math.max(2, Math.floor(cy - rCeil));
    const maxY = Math.min(world.sizeY - 1, Math.ceil(cy + rCeil + 3));
    const minZ = Math.max(0, Math.floor(cz - rCeil));
    const maxZ = Math.min(world.sizeZ - 1, Math.ceil(cz + rCeil));

    for (let y = minY; y <= maxY; y++) {
      for (let z = minZ; z <= maxZ; z++) {
        for (let x = minX; x <= maxX; x++) {
          const matId = world.getFast(x, y, z);
          if (matId === MaterialId.AIR) continue;

          const horiz = Math.hypot(x + 0.5 - cx, z + 0.5 - cz);
          const d = Math.hypot(x + 0.5 - cx, (y + 0.5 - cy) * 1.15, z + 0.5 - cz);
          // Also clear thin surface crust directly above a carved trench (within cylinder radius)
          const isThinRoof = horiz <= r * 0.85 && y > cy && y <= cy + rCeil + 3 && world.getSurfaceHeight(x, z) <= cy + rCeil + 4;
          if (d > r && !isThinRoof) continue;

          if (matId === MaterialId.BEDROCK || y <= 2) {
            hitBedrock = true;
            continue;
          }

          const mat = getMaterial(matId);
          if (power < mat.strength * 0.92) continue;

          world.set(x, y, z, MaterialId.AIR, true);
          removedCount++;
          dominantMaterial = matId;
          bMinX = Math.min(bMinX, x);
          bMinY = Math.min(bMinY, y);
          bMinZ = Math.min(bMinZ, z);
          bMaxX = Math.max(bMaxX, x);
          bMaxY = Math.max(bMaxY, y);
          bMaxZ = Math.max(bMaxZ, z);

          if (rng.chance(removedCount > 40 ? 0.14 : 0.35)) {
            debris.spawnDebris(
              x + 0.5,
              y + 0.5,
              z + 0.5,
              rng.range(-2.2, 2.2),
              rng.range(1.5, 4.8),
              rng.range(-2.2, 2.2),
              matId,
              rng,
              { canSettle: false, scale: 0.7, maxLife: 2.2 }
            );
          }
        }
      }
    }
  }

  if (removedCount > 0) {
    const domMat = getMaterial(dominantMaterial);
    for (let i = 0; i < Math.min(8, Math.max(2, Math.floor(removedCount / 6))); i++) {
      debris.spawnParticle(
        'dust',
        to.x + rng.range(-r * 0.5, r * 0.5),
        to.y + 0.5,
        to.z + rng.range(-r * 0.5, r * 0.5),
        rng.range(-1.2, 1.2),
        rng.range(0.6, 2.2),
        rng.range(-1.2, 1.2),
        1.0,
        domMat.color,
        0.75,
        0.5
      );
    }
    support.enqueueRegion(bMinX, bMinY, bMinZ, bMaxX, bMaxY, bMaxZ);
    events.emit('terrain_changed', {
      minX: bMinX,
      minY: bMinY,
      minZ: bMinZ,
      maxX: bMaxX,
      maxY: bMaxY,
      maxZ: bMaxZ,
      cause: 'player',
    });
    events.emit('carve_triggered', {
      x: to.x,
      y: to.y,
      z: to.z,
      materialId: dominantMaterial,
      removedCount,
    });
  }

  return { removedCount, dominantMaterial, hitBedrock };
}

/**
 * Localized earthquake / ground disturbance: genuinely destabilizes steep slopes,
 * bridges, buildings, trees, and loose surface material within radius.
 */
export function applyQuake(
  world: VoxelWorld,
  debris: DebrisSystem,
  support: SupportSystem,
  events: EventBus,
  rng: SeededRNG,
  cx: number,
  cz: number,
  radius: number,
  intensity: number // 0.3..1.0
): number {
  const r = Math.max(5, Math.min(22, radius));
  const minX = Math.max(1, Math.floor(cx - r));
  const maxX = Math.min(world.sizeX - 2, Math.ceil(cx + r));
  const minZ = Math.max(1, Math.floor(cz - r));
  const maxZ = Math.min(world.sizeZ - 2, Math.ceil(cz + r));

  let fractured = 0;
  let minY = 63;
  let maxY = 0;

  for (let z = minZ; z <= maxZ; z++) {
    for (let x = minX; x <= maxX; x++) {
      const dist = Math.hypot(x - cx, z - cz);
      if (dist > r) continue;
      const falloff = 1 - dist / r;
      const topY = world.getSurfaceHeight(x, z);
      if (topY <= 4) continue;

      // Measure local steepness (cliffs/ridges fracture more readily!)
      const hL = world.getSurfaceHeight(x - 1, z);
      const hR = world.getSurfaceHeight(x + 1, z);
      const hU = world.getSurfaceHeight(x, z - 1);
      const hD = world.getSurfaceHeight(x, z + 1);
      const slope = Math.max(Math.abs(topY - hL), Math.abs(topY - hR), Math.abs(topY - hU), Math.abs(topY - hD));

      // Scan top few voxels in column for structures, trees, or steep rock ledges
      const scanDepth = Math.min(topY - 3, 6);
      for (let dy = 0; dy < scanDepth; dy++) {
        const y = topY - 1 - dy;
        const matId = world.getFast(x, y, z);
        if (matId === MaterialId.AIR || matId === MaterialId.BEDROCK) continue;

        const mat = getMaterial(matId);
        let shakeChance = 0;

        if (mat.structural) {
          // Buildings, bridges, trees suffer real seismic damage scaled by intensity & falloff
          shakeChance = (0.18 + intensity * 0.48) * falloff;
        } else if (slope >= 2) {
          // Steep ledges/crater rims shed rockslides & landslides
          shakeChance = (0.14 + intensity * 0.36) * falloff;
        } else if (dy === 0 && falloff > 0.45) {
          // Fissure cracks near epicenter
          const fissureLine = Math.abs(Math.sin((x - cx) * 0.35 + (z - cz) * 0.25));
          if (fissureLine < 0.22) {
            shakeChance = (0.2 + intensity * 0.4) * falloff;
          }
        }

        if (shakeChance > 0 && rng.chance(shakeChance)) {
          world.set(x, y, z, MaterialId.AIR, true);
          fractured++;
          minY = Math.min(minY, y);
          maxY = Math.max(maxY, y);

          if (rng.chance(fractured > 120 ? 0.22 : 0.65)) {
            const canSettle = matId !== MaterialId.FOLIAGE && rng.chance(0.28);
            debris.spawnDebris(
              x + 0.5,
              y + 0.5,
              z + 0.5,
              rng.range(-3.0, 3.0),
              rng.range(2.2, 6.5 * intensity + 2.5),
              rng.range(-3.0, 3.0),
              matId,
              rng,
              { canSettle }
            );
          }
        }
      }
    }
  }

  if (fractured > 0) {
    support.enqueueRegion(minX, Math.max(2, minY - 1), minZ, maxX, Math.min(63, maxY + 4), maxZ);
    events.emit('terrain_changed', {
      minX,
      minY: Math.max(2, minY),
      minZ,
      maxX,
      maxY: Math.min(63, maxY),
      maxZ,
      cause: 'player',
    });
  }

  for (let i = 0; i < 16; i++) {
    const px = cx + rng.range(-r * 0.65, r * 0.65);
    const pz = cz + rng.range(-r * 0.65, r * 0.65);
    const py = world.getSurfaceHeight(px, pz);
    debris.spawnParticle(
      'dust',
      px,
      py + 0.5,
      pz,
      rng.range(-1.5, 1.5),
      rng.range(0.8, 3.0),
      rng.range(-1.5, 1.5),
      rng.range(1.2, 2.2),
      [0.64, 0.58, 0.50],
      rng.range(0.8, 1.6),
      0.55
    );
  }

  events.emit('quake_triggered', { x: cx, z: cz, radius: r, intensity, collapsed: fractured });
  return fractured;
}


export interface TerraformResult {
  changedCount: number;
}

/**
 * Divine Shape-Earth ability (`raise` or `lower`): sculpts earthen flood levees,
 * agricultural terraces, land bridges, or drainage basins without overwriting intact buildings
 * or breaking the island's bedrock foundation.
 */
export function applyTerraform(
  world: VoxelWorld,
  debris: DebrisSystem,
  support: SupportSystem,
  events: EventBus,
  rng: SeededRNG,
  cx: number,
  cz: number,
  radius: number,
  mode: 'raise' | 'lower',
  strength = 0.7
): TerraformResult {
  const r = Math.max(1.5, Math.min(9.5, radius));
  const minX = Math.max(3, Math.floor(cx - r));
  const maxX = Math.min(world.sizeX - 4, Math.ceil(cx + r));
  const minZ = Math.max(3, Math.floor(cz - r));
  const maxZ = Math.min(world.sizeZ - 4, Math.ceil(cz + r));

  let changedCount = 0;
  let bMinY = world.sizeY - 1;
  let bMaxY = 2;

  for (let z = minZ; z <= maxZ; z++) {
    for (let x = minX; x <= maxX; x++) {
      const dist = Math.hypot(x + 0.5 - cx, z + 0.5 - cz);
      if (dist > r) continue;

      const falloff = 1 - dist / r;
      const topY = world.getSurfaceHeight(x, z);
      if (topY <= 3) continue;
      const topMat = world.getFast(x, topY - 1, z);

      // Protect built architecture from accidental overwrite
      if (isBuildingMaterial(topMat)) continue;

      const layers = Math.max(1, Math.round((0.8 + strength * 1.4) * (0.4 + 0.6 * falloff)));

      if (mode === 'raise') {
        // Clear light vegetation cap before raising terrain
        let writeBase = topY;
        if (topMat === MaterialId.FOLIAGE || topMat === MaterialId.BERRY_BUSH) {
          world.set(x, topY - 1, z, MaterialId.AIR, true);
          writeBase = world.getSurfaceHeight(x, z);
        }
        if (writeBase >= world.sizeY - 8) continue;

        const prevCap = world.getFast(x, writeBase - 1, z);
        if (prevCap === MaterialId.GRASS || prevCap === MaterialId.FLOWER_GRASS) {
          world.set(x, writeBase - 1, z, MaterialId.SOIL, true);
        }

        for (let dy = 0; dy < layers; dy++) {
          const y = writeBase + dy;
          if (y >= world.sizeY - 7) break;
          const isTop = dy === layers - 1;
          const fillMat =
            y >= 38
              ? MaterialId.ROCK
              : isTop
              ? MaterialId.GRASS
              : y >= 32
              ? MaterialId.ROCK
              : MaterialId.SOIL;
          world.set(x, y, z, fillMat, true);
          changedCount++;
          bMinY = Math.min(bMinY, Math.max(2, writeBase - 1));
          bMaxY = Math.max(bMaxY, y);
        }
      } else {
        // Lower Earth gently above bedrock
        let curTop = topY;
        for (let dy = 0; dy < layers; dy++) {
          if (curTop <= 5) break;
          const m = world.getFast(x, curTop - 1, z);
          if (m === MaterialId.BEDROCK || isBuildingMaterial(m)) break;
          world.set(x, curTop - 1, z, MaterialId.AIR, true);
          changedCount++;
          bMinY = Math.min(bMinY, curTop - 1);
          bMaxY = Math.max(bMaxY, curTop);
          curTop--;
        }
        if (curTop > 5) {
          const exposed = world.getFast(x, curTop - 1, z);
          if (exposed === MaterialId.SOIL && curTop >= 15 && curTop <= 34) {
            world.set(x, curTop - 1, z, MaterialId.GRASS, true);
          }
        }
      }
    }
  }

  if (changedCount > 0) {
    const py = world.getSurfaceHeight(cx, cz);
    for (let i = 0; i < 8; i++) {
      debris.spawnParticle(
        'dust',
        cx + rng.range(-r * 0.5, r * 0.5),
        py + 0.6,
        cz + rng.range(-r * 0.5, r * 0.5),
        rng.range(-1.4, 1.4),
        rng.range(0.7, 2.4),
        rng.range(-1.4, 1.4),
        1.1,
        mode === 'raise' ? [0.56, 0.66, 0.42] : [0.58, 0.49, 0.38],
        0.8,
        0.48
      );
    }
    support.enqueueRegion(minX, Math.max(2, bMinY), minZ, maxX, Math.min(world.sizeY - 1, bMaxY + 2), maxZ);
    events.emit('terrain_changed', {
      minX,
      minY: Math.max(2, bMinY),
      minZ,
      maxX,
      maxY: Math.min(world.sizeY - 1, bMaxY),
      maxZ,
      cause: 'player',
    });
    events.emit('terraform_triggered', {
      x: cx,
      y: py,
      z: cz,
      mode,
      changedCount,
    });
  }

  return { changedCount };
}

export interface NurtureResult {
  restoredSoil: number;
  sproutedPlants: number;
}

/**
 * Divine Nurture ability: heals ash/scorched soil into living grass and encourages
 * wild berry shrubs and young trees on fertile open land.
 */
export function applyNurture(
  world: VoxelWorld,
  fluids: FluidHeatSystem,
  debris: DebrisSystem,
  events: EventBus,
  rng: SeededRNG,
  cx: number,
  cz: number,
  radius: number
): NurtureResult {
  const r = Math.max(2, Math.min(12, radius));
  const minX = Math.max(4, Math.floor(cx - r));
  const maxX = Math.min(world.sizeX - 5, Math.ceil(cx + r));
  const minZ = Math.max(4, Math.floor(cz - r));
  const maxZ = Math.min(world.sizeZ - 5, Math.ceil(cz + r));

  let restoredSoil = 0;
  let sproutedPlants = 0;
  let bMinY = world.sizeY - 1;
  let bMaxY = 2;

  for (let z = minZ; z <= maxZ; z++) {
    for (let x = minX; x <= maxX; x++) {
      const dist = Math.hypot(x + 0.5 - cx, z + 0.5 - cz);
      if (dist > r) continue;
      if (fluids.getWaterAt(x, z) > 0.12 || fluids.getLavaAt(x, z) > 0.02 || fluids.getHeatAt(x, z) > 0.18) {
        continue;
      }

      const topY = world.getSurfaceHeight(x, z);
      if (topY < 13 || topY > 36) continue;
      const topMat = world.getFast(x, topY - 1, z);
      if (isBuildingMaterial(topMat)) continue;

      // Restore ash, rubble, bare soil, or cooled lava crust into fertile meadow grass
      if (
        topMat === MaterialId.SOIL ||
        topMat === MaterialId.ASH ||
        topMat === MaterialId.RUBBLE ||
        (topMat === MaterialId.COOLED_LAVA && rng.chance(0.45))
      ) {
        const grassMat = rng.chance(0.28) ? MaterialId.FLOWER_GRASS : MaterialId.GRASS;
        world.set(x, topY - 1, z, grassMat, true);
        restoredSoil++;
        bMinY = Math.min(bMinY, topY - 1);
        bMaxY = Math.max(bMaxY, topY);
      }

      const curMat = world.getFast(x, topY - 1, z);
      if ((curMat === MaterialId.GRASS || curMat === MaterialId.FLOWER_GRASS) && sproutedPlants < 5) {
        // Check local clearance so we don't crowd buildings or existing trunks
        let clear = true;
        for (let dz = -2; dz <= 2 && clear; dz++) {
          for (let dx = -2; dx <= 2; dx++) {
            const ny = world.getSurfaceHeight(x + dx, z + dz);
            const nm = ny > 0 ? world.getFast(x + dx, ny - 1, z + dz) : MaterialId.AIR;
            if (
              isBuildingMaterial(nm) ||
              nm === MaterialId.WOOD ||
              nm === MaterialId.FOLIAGE ||
              nm === MaterialId.BERRY_BUSH ||
              nm === MaterialId.FARM ||
              nm === MaterialId.PATH
            ) {
              clear = false;
              break;
            }
          }
        }
        if (clear && rng.chance(0.14)) {
          if (rng.chance(0.5)) {
            world.set(x, topY, z, MaterialId.BERRY_BUSH, true);
            bMinY = Math.min(bMinY, topY);
            bMaxY = Math.max(bMaxY, topY + 1);
          } else {
            const trunkH = rng.int(2, 3);
            for (let ty = 0; ty < trunkH; ty++) {
              world.set(x, topY + ty, z, MaterialId.WOOD, true);
            }
            const cy = topY + trunkH;
            for (let dz = -1; dz <= 1; dz++) {
              for (let dx = -1; dx <= 1; dx++) {
                if (Math.abs(dx) + Math.abs(dz) <= 2) {
                  world.set(x + dx, cy, z + dz, MaterialId.FOLIAGE, true);
                }
              }
            }
            world.set(x, cy + 1, z, MaterialId.FOLIAGE, true);
            bMinY = Math.min(bMinY, topY);
            bMaxY = Math.max(bMaxY, cy + 2);
          }
          sproutedPlants++;
        }
      }
    }
  }

  const py = world.getSurfaceHeight(cx, cz);
  for (let i = 0; i < 10; i++) {
    debris.spawnParticle(
      'leaf',
      cx + rng.range(-r * 0.6, r * 0.6),
      py + rng.range(0.4, 2.2),
      cz + rng.range(-r * 0.6, r * 0.6),
      rng.range(-0.9, 0.9),
      rng.range(0.6, 2.0),
      rng.range(-0.9, 0.9),
      1.3,
      [0.46, 0.78, 0.42],
      0.85,
      0.7
    );
  }

  if (restoredSoil > 0 || sproutedPlants > 0) {
    events.emit('terrain_changed', {
      minX,
      minY: Math.max(2, bMinY),
      minZ,
      maxX,
      maxY: Math.min(world.sizeY - 1, bMaxY),
      maxZ,
      cause: 'player',
    });
  }
  events.emit('nurture_triggered', {
    x: cx,
    y: py,
    z: cz,
    sproutedCount: sproutedPlants + restoredSoil,
  });

  return { restoredSoil, sproutedPlants };
}
