import { fbm2D, hash2, SeededRNG } from '@/core/rng';
import { createEmptyInventory, type ScenarioMode, type StructureData, type StructureKind } from '@/core/types';
import { MaterialId } from './materials';
import { buildStructureVoxels } from './structures';
import { VoxelWorld } from './VoxelWorld';
import { normToVoxelX, normToVoxelZ } from './worldConfig';

export interface GeneratedWorldResult {
  seed: number;
  mode: ScenarioMode;
  craterCenter: { x: number; y: number; z: number };
  springSource: { x: number; z: number };
  villageCenter: { x: number; z: number };
  maxTerrainY: number;
  initialTreeCount: number;
  structures: StructureData[];
  initialWaterDepth: Float32Array;
  treeAnchors: Array<{ x: number; y: number; z: number; kind: number }>;
  propAnchors: Array<{ x: number; y: number; z: number; kind: 'crate' | 'barrel' | 'lantern' | 'reed' | 'rock' | 'campfire' }>;
}

function distToSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const vx = bx - ax;
  const vz = bz - az;
  const wx = px - ax;
  const wz = pz - az;
  const c1 = vx * wx + vz * wz;
  if (c1 <= 0) return Math.hypot(px - ax, pz - az);
  const c2 = vx * vx + vz * vz;
  if (c2 <= c1) return Math.hypot(px - bx, pz - bz);
  const b = c1 / c2;
  return Math.hypot(px - (ax + b * vx), pz - (az + b * vz));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Generates the 192 x 192 x 64 square miniature world for survivoors.
 *
 * Supports two distinct modes:
 * - `'campaign'` ("The First Ten" — default): A rich, largely untouched natural world with
 *   NW volcano, mineral veins (copper, iron, coal), riverbank clay beds, shallow natural river fords,
 *   wild berry groves, dense western forests, fertile southern plains, and ONE humble Founders' Hearth.
 * - `'sandbox'` ("Classic Village"): Pre-established agricultural settlement with 12 cottages,
 *   storehouses, barn, 5 farms, and 4 bridges.
 */
export function generateSleepingMountain(
  world: VoxelWorld,
  seed = 42071,
  mode: ScenarioMode = 'campaign'
): GeneratedWorldResult {
  const rng = new SeededRNG(seed);
  world.data.fill(MaterialId.AIR);

  const sizeX = world.sizeX;
  const sizeZ = world.sizeZ;
  const waterDepth = new Float32Array(sizeX * sizeZ);

  const nx2x = (nx: number) => normToVoxelX(nx, sizeX);
  const nz2z = (nz: number) => normToVoxelZ(nz, sizeZ);

  const craterX = nx2x(0.24);
  const craterZ = nz2z(0.24);
  const springX = nx2x(0.37);
  const springZ = nz2z(0.35);
  const villageCenterX = nx2x(mode === 'campaign' ? 0.70 : 0.75);
  const villageCenterZ = nz2z(mode === 'campaign' ? 0.65 : 0.68);

  const lakeX = nx2x(0.64);
  const lakeZ = nz2z(0.30);
  const lakeRx = sizeX * 0.108;
  const lakeRz = sizeZ * 0.085;

  const pondX = nx2x(0.43);
  const pondZ = nz2z(0.72);
  const pondRx = sizeX * 0.072;
  const pondRz = sizeZ * 0.058;

  const rawRiverSegments: Array<[number, number, number, number, number]> = [
    [0.37, 0.35, 0.45, 0.37, 2.7],
    [0.45, 0.37, 0.53, 0.34, 3.0],
    [0.53, 0.34, 0.59, 0.31, 3.4],
    [0.62, 0.37, 0.57, 0.48, 3.2],
    [0.57, 0.48, 0.51, 0.59, 3.3],
    [0.51, 0.59, 0.45, 0.68, 3.4],
    [0.44, 0.77, 0.47, 0.89, 2.9],
    [0.47, 0.89, 0.49, 0.995, 3.1],
    [0.72, 0.36, 0.76, 0.46, 2.2],
    [0.76, 0.46, 0.66, 0.54, 2.2],
    [0.66, 0.54, 0.55, 0.57, 2.3],
  ];

  const riverSegments = rawRiverSegments.map(([ax, az, bx, bz, hw]) => [
    ax * (sizeX - 1),
    az * (sizeZ - 1),
    bx * (sizeX - 1),
    bz * (sizeZ - 1),
    hw,
  ] as [number, number, number, number, number]);

  // Natural shallow river fords in campaign mode so early founders & scouts can wade across before building bridges
  const naturalFords = [
    { x: nx2x(0.51), z: nz2z(0.59), r: 3.6 },
    { x: nx2x(0.69), z: nz2z(0.53), r: 3.2 },
    { x: nx2x(0.46), z: nz2z(0.84), r: 3.5 },
  ];

  const waterSurfaceY = 17.6;
  const pondSurfaceY = 16.3;
  let maxTerrainY = 20;

  // 1. Sculpt square terrain, geological strata & mineral deposits
  for (let z = 0; z < sizeZ; z++) {
    const nz = z / (sizeZ - 1);
    for (let x = 0; x < sizeX; x++) {
      const nx = x / (sizeX - 1);

      const nBroad = fbm2D(x * 0.016, z * 0.016, seed + 11, 4);
      const nMed = fbm2D(x * 0.048, z * 0.048, seed + 29, 3);
      const nFine = fbm2D(x * 0.12, z * 0.12, seed + 47, 2);

      let h = 20.6 + (nBroad - 0.5) * 5.0 + (nMed - 0.5) * 2.0;
      h += (1 - nx) * 2.4 + (1 - nz) * 1.8;

      // Imposing NW Dormant Volcano
      const vx = x - craterX;
      const vz = z - craterZ;
      const vDist = Math.hypot(vx * 0.95, vz * 1.04);
      const ridgeNoise = (fbm2D(x * 0.065, z * 0.065, seed + 83, 3) - 0.5) * 7.2;
      const vDistMod = vDist + ridgeNoise * smoothstep(7, 34, vDist);

      const coneRadius = sizeX * 0.245;
      if (vDistMod < coneRadius) {
        const cone = Math.pow(1 - smoothstep(0, coneRadius, vDistMod), 1.44) * 37.5;
        h += cone;
      }

      const spur1 = Math.hypot((nx - 0.13) * 1.2, (nz - 0.39) * 0.9);
      if (spur1 < 0.16) {
        h += (1 - smoothstep(0.02, 0.16, spur1)) * 9.5;
      }
      const spur2 = Math.hypot((nx - 0.39) * 1.1, (nz - 0.13) * 1.2);
      if (spur2 < 0.15) {
        h += (1 - smoothstep(0.02, 0.15, spur2)) * 8.2;
      }

      const angleToValley = Math.atan2(vz, vx);
      const notchAlign = smoothstep(0.56, 0.96, Math.cos(angleToValley - 0.62));
      const craterRad = sizeX * 0.066;
      if (vDist < craterRad) {
        const bowl = (1 - smoothstep(2.0, craterRad, vDist)) * 15.0;
        h -= bowl;
      }
      if (vDist >= craterRad * 0.45 && vDist <= craterRad * 1.7 && notchAlign > 0.01) {
        const radialEnv =
          smoothstep(craterRad * 0.45, craterRad * 0.9, vDist) *
          (1 - smoothstep(craterRad * 1.1, craterRad * 1.7, vDist));
        h -= notchAlign * radialEnv * 6.8;
      }

      // Highland terraces
      const northDist = Math.hypot((nx - 0.54) * 0.95, (nz - 0.11) * 1.65);
      if (northDist < 0.16) {
        h += (1 - smoothstep(0.04, 0.16, northDist)) * 6.6;
      }
      const eastDist = Math.hypot((nx - 0.89) * 1.45, (nz - 0.26) * 0.95);
      if (eastDist < 0.16) {
        h += (1 - smoothstep(0.04, 0.16, eastDist)) * 5.6;
      }
      const swDist = Math.hypot((nx - 0.19) * 1.1, (nz - 0.77) * 1.1);
      if (swDist < 0.18) {
        h += (1 - smoothstep(0.05, 0.18, swDist)) * 5.2;
      }

      // Broad fertile Southern & Southeastern Plains suitable for future urban districts
      const plainDist = Math.hypot((nx - 0.74) * 0.82, (nz - 0.73) * 0.82);
      if (plainDist < 0.26) {
        const t = 1 - smoothstep(0.10, 0.26, plainDist);
        const targetPlainY = 20.6 + (nMed - 0.5) * 1.0;
        h = h * (1 - t * 0.86) + targetPlainY * (t * 0.86);
      }

      // Eastern Freshwater Lake
      const lakeR = Math.hypot((x - lakeX) / lakeRx, (z - lakeZ) / lakeRz) + (nMed - 0.5) * 0.22;
      let isWaterBasin = false;
      let targetWaterY = 0;

      if (lakeR < 1.18) {
        const depthT = 1 - smoothstep(0.30, 1.14, lakeR);
        const bedY = 12.2 + (1 - depthT) * 7.0;
        h = Math.min(h, bedY);
        if (lakeR < 0.95) {
          isWaterBasin = true;
          targetWaterY = waterSurfaceY;
        }
      }

      // Southern Lagoon
      const pondR = Math.hypot((x - pondX) / pondRx, (z - pondZ) / pondRz) + (nFine - 0.5) * 0.2;
      if (pondR < 1.18) {
        const depthT = 1 - smoothstep(0.26, 1.12, pondR);
        const bedY = 12.5 + (1 - depthT) * 5.5;
        h = Math.min(h, bedY);
        if (pondR < 0.94) {
          isWaterBasin = true;
          targetWaterY = Math.max(targetWaterY, pondSurfaceY);
        }
      }

      // Winding River & Brook
      let minRiverDist = 999;
      let segIdx = 0;
      for (let i = 0; i < riverSegments.length; i++) {
        const [ax, az, bx, bz, hw] = riverSegments[i];
        const d = distToSegment(x, z, ax, az, bx, bz) / hw;
        if (d < minRiverDist) {
          minRiverDist = d;
          segIdx = i;
        }
      }
      if (minRiverDist < 1.7) {
        const bankT = 1 - smoothstep(0.42, 1.7, minRiverDist);
        const baseBed =
          segIdx === 0
            ? 17.4
            : segIdx <= 2
            ? 15.4
            : segIdx <= 5
            ? 14.6
            : segIdx <= 7
            ? 13.8
            : 15.2;
        let riverBed = baseBed + (1 - bankT) * 4.8;

        const localSurf =
          segIdx === 0
            ? 19.0
            : segIdx <= 2
            ? waterSurfaceY + 0.1
            : segIdx <= 5
            ? 16.9
            : segIdx <= 7
            ? 15.4
            : 17.1;

        // Shallow natural gravel ford crossings in campaign mode (waterDepth ~ 0.35 -> walkable!)
        if (mode === 'campaign') {
          for (const ford of naturalFords) {
            const fd = Math.hypot(x - ford.x, z - ford.z);
            if (fd < ford.r) {
              const ft = 1 - smoothstep(0, ford.r, fd);
              const fordBed = Math.floor(localSurf - 0.35);
              riverBed = riverBed * (1 - ft) + fordBed * ft;
            }
          }
        }

        h = Math.min(h, riverBed);
        if (minRiverDist < 0.96) {
          isWaterBasin = true;
          targetWaterY = Math.max(targetWaterY, localSurf);
        }
      }

      const intH = Math.max(6, Math.min(world.sizeY - 4, Math.round(h)));
      if (intH > maxTerrainY) maxTerrainY = intH;

      const strataWave = Math.sin(x * 0.048 + z * 0.036) * 2.4 + (nBroad - 0.5) * 3.4;
      const bedrockTop = Math.round(4 + (nFine - 0.5) * 1.4);
      const deepRockTop = Math.round(11 + strataWave * 0.7);
      const rockTop = Math.round(16 + strataWave * 0.85);

      const isVolcanoCone = vDistMod < coneRadius * 0.82 && intH > 26;
      const isCraterInterior = vDist < craterRad * 0.94;
      const isShoreOrBed =
        isWaterBasin ||
        (lakeR < 1.13 && intH <= 19) ||
        (pondR < 1.12 && intH <= 18) ||
        (minRiverDist < 1.32 && intH <= 19);

      // Mineral deposit fields (copper, iron, coal, riverbank clay)
      const mineralNoise = fbm2D(x * 0.09, z * 0.09, seed + 509, 2);
      const isClayBank =
        isShoreOrBed &&
        !isWaterBasin &&
        ((nx > 0.52 && nx < 0.78 && nz > 0.32 && nz < 0.62 && mineralNoise > 0.52) ||
          (minRiverDist < 1.42 && mineralNoise > 0.62));

      const isCopperZone =
        !isWaterBasin &&
        intH >= 22 &&
        intH <= 32 &&
        Math.hypot(nx - 0.43, nz - 0.30) < 0.11 &&
        mineralNoise > 0.53;

      const isIronZone =
        !isWaterBasin &&
        intH >= 23 &&
        intH <= 34 &&
        (Math.hypot(nx - 0.52, nz - 0.14) < 0.11 || Math.hypot(nx - 0.21, nz - 0.47) < 0.10) &&
        mineralNoise > 0.52;

      const isCoalZone =
        !isWaterBasin &&
        intH >= 21 &&
        intH <= 30 &&
        (Math.hypot(nx - 0.36, nz - 0.49) < 0.09 || Math.hypot(nx - 0.88, nz - 0.26) < 0.09) &&
        mineralNoise > 0.54;

      for (let y = 0; y < intH; y++) {
        let mat: MaterialId;
        if (y < bedrockTop) {
          mat = MaterialId.BEDROCK;
        } else if (isVolcanoCone) {
          if (y >= intH - 2 && isCraterInterior) {
            mat = y === intH - 1 && nFine > 0.52 ? MaterialId.ASH : MaterialId.VOLCANIC_ROCK;
          } else if (y >= intH - 3) {
            mat = nFine > 0.72 && intH > 38 ? MaterialId.ASH : MaterialId.VOLCANIC_ROCK;
          } else {
            mat = y < deepRockTop + 4 ? MaterialId.DEEP_ROCK : MaterialId.VOLCANIC_ROCK;
          }
        } else if (y === intH - 1) {
          if (isClayBank) {
            mat = MaterialId.CLAY;
          } else if (isCopperZone) {
            mat = MaterialId.COPPER_ORE;
          } else if (isIronZone) {
            mat = MaterialId.IRON_ORE;
          } else if (isCoalZone) {
            mat = MaterialId.COAL;
          } else if (isShoreOrBed) {
            mat = MaterialId.SAND;
          } else if (intH >= 30) {
            mat = nFine > 0.42 ? MaterialId.ROCK : MaterialId.GRASS;
          } else {
            const flowerPatch = hash2(Math.floor(x / 3), Math.floor(z / 3), seed + 99) > 0.78 && nMed > 0.48;
            mat = flowerPatch ? MaterialId.FLOWER_GRASS : MaterialId.GRASS;
          }
        } else if (y >= intH - 2) {
          if (isClayBank) mat = MaterialId.CLAY;
          else if (isCopperZone) mat = MaterialId.COPPER_ORE;
          else if (isIronZone) mat = MaterialId.IRON_ORE;
          else if (isCoalZone) mat = MaterialId.COAL;
          else mat = isShoreOrBed ? MaterialId.SAND : intH >= 31 ? MaterialId.ROCK : MaterialId.TOPSOIL;
        } else if (y >= intH - 4) {
          mat = intH >= 30 ? MaterialId.ROCK : MaterialId.SOIL;
        } else if (y < deepRockTop) {
          mat = MaterialId.DEEP_ROCK;
        } else if (y < rockTop) {
          mat = MaterialId.ROCK;
        } else {
          mat = MaterialId.SOIL;
        }

        world.set(x, y, z, mat, false);
      }

      if (isWaterBasin && targetWaterY > intH) {
        waterDepth[z * sizeX + x] = Math.max(0, targetWaterY - intH);
      }
    }
  }

  // Prominent rocky outcrops + mineral boulders so copper/iron/coal/stone are visually readable on the surface!
  const rockClusters = [
    { nx: 0.42, nz: 0.29, r: 3.2, h: 3, mat: MaterialId.COPPER_ORE },
    { nx: 0.45, nz: 0.32, r: 2.6, h: 2, mat: MaterialId.COPPER_ORE },
    { nx: 0.52, nz: 0.14, r: 3.4, h: 3, mat: MaterialId.IRON_ORE },
    { nx: 0.21, nz: 0.47, r: 3.0, h: 3, mat: MaterialId.IRON_ORE },
    { nx: 0.36, nz: 0.49, r: 2.8, h: 2, mat: MaterialId.COAL },
    { nx: 0.88, nz: 0.26, r: 2.8, h: 2, mat: MaterialId.COAL },
    { nx: 0.34, nz: 0.16, r: 3.2, h: 4, mat: MaterialId.VOLCANIC_ROCK },
    { nx: 0.15, nz: 0.35, r: 3.4, h: 4, mat: MaterialId.VOLCANIC_ROCK },
    { nx: 0.59, nz: 0.13, r: 2.8, h: 3, mat: MaterialId.ROCK },
  ];
  for (const rc of rockClusters) {
    const cx = nx2x(rc.nx);
    const cz = nz2z(rc.nz);
    const rad = Math.ceil(rc.r);
    for (let dz = -rad; dz <= rad; dz++) {
      for (let dx = -rad; dx <= rad; dx++) {
        const d = Math.hypot(dx, dz);
        if (d > rc.r) continue;
        const rx = cx + dx;
        const rz = cz + dz;
        if (rx < 3 || rx >= sizeX - 3 || rz < 3 || rz >= sizeZ - 3) continue;
        if (waterDepth[rz * sizeX + rx] > 0.05) continue;
        const base = world.getSurfaceHeight(rx, rz);
        const addH = Math.max(1, Math.round((1 - d / rc.r) * rc.h));
        for (let y = 0; y < addH; y++) {
          world.set(rx, base + y, rz, rc.mat, false);
        }
      }
    }
  }

  world.recomputeHeightMap();

  const structures: StructureData[] = [];
  const occupiedFootprints: Array<{ minX: number; minZ: number; maxX: number; maxZ: number }> = [];

  const isOccupied = (x: number, z: number, pad = 2) => {
    for (const f of occupiedFootprints) {
      if (x >= f.minX - pad && x <= f.maxX + pad && z >= f.minZ - pad && z <= f.maxZ + pad) {
        return true;
      }
    }
    return false;
  };

  if (mode === 'campaign') {
    // --- CAMPAIGN MODE ("The First Ten"): One humble primitive survival camp in an untouched wild landscape ---
    const ox = Math.max(6, Math.min(sizeX - 10, villageCenterX - 2));
    const oz = Math.max(6, Math.min(sizeZ - 10, villageCenterZ - 2));
    let sumY = 0;
    for (let dx = 0; dx < 4; dx++) {
      for (let dz = 0; dz < 4; dz++) {
        sumY += world.getSurfaceHeight(ox + dx, oz + dz);
      }
    }
    const baseY = Math.max(18, Math.round(sumY / 16));
    const built = buildStructureVoxels(
      world,
      {
        id: 'bldg-founders-hearth',
        name: "Founders' Hearth",
        kind: 'camp',
        originX: ox,
        originY: baseY,
        originZ: oz,
        width: 4,
        depth: 4,
        height: 4,
        variant: 0,
      },
      1
    );
    structures.push({
      id: 'bldg-founders-hearth',
      name: "Founders' Hearth",
      kind: 'camp',
      era: 'founding',
      builtYear: 1,
      isLandmark: true,
      minX: built.minX,
      minY: built.minY,
      minZ: built.minZ,
      maxX: built.maxX,
      maxY: built.maxY,
      maxZ: built.maxZ,
      centerX: ox + 2,
      centerZ: oz + 2,
      initialVoxels: built.placed,
      currentVoxels: built.placed,
      integrity: 1,
      state: 'intact',
      shelterCapacity: 6,
      buildProgress: 1,
      woodInvested: 5,
      stoneInvested: 2,
      woodRequired: 5,
      stoneRequired: 2,
      variant: 0,
      inventory: createEmptyInventory({ food: 48, wood: 20, stone: 12, clay: 4 }),
      reservedOut: createEmptyInventory(),
      interactionPoints: [],
      powerDemand: 0,
      powerOutput: 0,
      powered: true,
      waterOutput: 0,
    });
    occupiedFootprints.push({ minX: built.minX - 2, minZ: built.minZ - 2, maxX: built.maxX + 2, maxZ: built.maxZ + 2 });
  } else {
    // --- CLASSIC SANDBOX MODE: Pre-established 32-villager agricultural settlement ---
    const bldgSpecs: Array<{
      id: string;
      name: string;
      kind: StructureKind;
      nx: number;
      nz: number;
      w: number;
      d: number;
      cap: number;
      variant: number;
    }> = [
      { id: 'bldg-storehouse-1', name: 'Central Storehouse', kind: 'storehouse', nx: 0.75, nz: 0.67, w: 6, d: 5, cap: 0, variant: 2 },
      { id: 'bldg-storehouse-2', name: 'Lakeside Granary', kind: 'storehouse', nx: 0.81, nz: 0.58, w: 6, d: 5, cap: 0, variant: 1 },
      { id: 'bldg-barn-1', name: 'South Field Barn', kind: 'barn', nx: 0.78, nz: 0.80, w: 6, d: 5, cap: 0, variant: 0 },
      { id: 'bldg-cottage-1', name: 'brookside Cottage', kind: 'cottage', nx: 0.67, nz: 0.64, w: 5, d: 5, cap: 4, variant: 0 },
      { id: 'bldg-cottage-2', name: 'Weaver House', kind: 'cottage', nx: 0.71, nz: 0.62, w: 5, d: 4, cap: 3, variant: 1 },
      { id: 'bldg-cottage-3', name: 'Eastgate Cottage', kind: 'cottage', nx: 0.85, nz: 0.66, w: 5, d: 5, cap: 4, variant: 2 },
      { id: 'bldg-cottage-4', name: 'Orchard House', kind: 'cottage', nx: 0.84, nz: 0.73, w: 5, d: 5, cap: 4, variant: 0 },
      { id: 'bldg-cottage-5', name: 'South Meadow Home', kind: 'cottage', nx: 0.71, nz: 0.75, w: 5, d: 4, cap: 3, variant: 1 },
      { id: 'bldg-cottage-6', name: 'Hillcrest Lodge', kind: 'cottage', nx: 0.88, nz: 0.59, w: 5, d: 5, cap: 4, variant: 2 },
      { id: 'bldg-cottage-7', name: 'Millers Rest', kind: 'cottage', nx: 0.63, nz: 0.68, w: 5, d: 4, cap: 3, variant: 0 },
      { id: 'bldg-cottage-8', name: 'Lantern Cottage', kind: 'cottage', nx: 0.75, nz: 0.73, w: 5, d: 5, cap: 4, variant: 1 },
      { id: 'bldg-cottage-9', name: 'Lakeshore Cabin', kind: 'cottage', nx: 0.76, nz: 0.54, w: 5, d: 4, cap: 3, variant: 0 },
      { id: 'bldg-cottage-10', name: 'Stonehearth Home', kind: 'cottage', nx: 0.67, nz: 0.72, w: 5, d: 5, cap: 4, variant: 2 },
      { id: 'bldg-cottage-11', name: 'Furrow Cottage', kind: 'cottage', nx: 0.84, nz: 0.80, w: 5, d: 4, cap: 3, variant: 1 },
      { id: 'bldg-cottage-12', name: 'Pineview House', kind: 'cottage', nx: 0.90, nz: 0.69, w: 5, d: 5, cap: 4, variant: 0 },
    ];

    for (const spec of bldgSpecs) {
      const ox = Math.max(4, Math.min(sizeX - spec.w - 4, nx2x(spec.nx)));
      const oz = Math.max(4, Math.min(sizeZ - spec.d - 4, nz2z(spec.nz)));
      let sumY = 0;
      let count = 0;
      for (let dx = 0; dx < spec.w; dx++) {
        for (let dz = 0; dz < spec.d; dz++) {
          sumY += world.getSurfaceHeight(ox + dx, oz + dz);
          count++;
        }
      }
      const baseY = Math.max(18, Math.round(sumY / Math.max(1, count)));
      const built = buildStructureVoxels(
        world,
        {
          id: spec.id,
          name: spec.name,
          kind: spec.kind,
          originX: ox,
          originY: baseY,
          originZ: oz,
          width: spec.w,
          depth: spec.d,
          height: 7,
          variant: spec.variant,
        },
        1
      );

      const woodCost = spec.kind === 'storehouse' ? 14 : 8;
      const stoneCost = spec.kind === 'barn' ? 2 : 6;

      structures.push({
        id: spec.id,
        name: spec.name,
        kind: spec.kind,
        era: 'agricultural',
        builtYear: 1,
        minX: built.minX,
        minY: built.minY,
        minZ: built.minZ,
        maxX: built.maxX,
        maxY: built.maxY,
        maxZ: built.maxZ,
        centerX: ox + spec.w * 0.5,
        centerZ: oz + spec.d * 0.5,
        initialVoxels: built.placed,
        currentVoxels: built.placed,
        integrity: 1,
        state: 'intact',
        shelterCapacity: spec.cap,
        buildProgress: 1,
        woodInvested: woodCost,
        stoneInvested: stoneCost,
        woodRequired: woodCost,
        stoneRequired: stoneCost,
        variant: spec.variant,
        inventory:
          spec.id === 'bldg-storehouse-1'
            ? createEmptyInventory({ food: 78, wood: 26, stone: 14 })
            : spec.id === 'bldg-storehouse-2'
            ? createEmptyInventory({ food: 54, wood: 16, stone: 10 })
            : spec.id === 'bldg-barn-1'
            ? createEmptyInventory({ food: 34, wood: 10, stone: 6 })
            : createEmptyInventory(),
        reservedOut: createEmptyInventory(),
        interactionPoints: [],
        powerDemand: 0,
        powerOutput: 0,
        powered: true,
        waterOutput: 0,
      });
      occupiedFootprints.push({ minX: built.minX - 1, minZ: built.minZ - 1, maxX: built.maxX + 1, maxZ: built.maxZ + 1 });
    }

    const buildBridge = (id: string, name: string, nx1: number, nz1: number, nx2: number, nz2: number, width: number) => {
      const x1 = nx2x(nx1);
      const z1 = nz2z(nz1);
      const x2 = nx2x(nx2);
      const z2 = nz2z(nz2);
      const steps = Math.max(1, Math.ceil(Math.hypot(x2 - x1, z2 - z1) * 1.6));
      const h1 = world.getSurfaceHeight(x1, z1);
      const h2 = world.getSurfaceHeight(x2, z2);
      const deckY = Math.max(Math.ceil(waterSurfaceY) + 1, Math.round((h1 + h2) * 0.5));
      let placed = 0;
      let minX = 999,
        minY = 999,
        minZ = 999,
        maxX = 0,
        maxY = 0,
        maxZ = 0;

      const dxDir = (x2 - x1) / Math.max(1, steps);
      const dzDir = (z2 - z1) / Math.max(1, steps);
      const perpX = -dzDir;
      const perpZ = dxDir;

      for (let i = 0; i <= steps; i++) {
        const cx = x1 + dxDir * i;
        const cz = z1 + dzDir * i;
        const arch = Math.round(Math.sin((i / Math.max(1, steps)) * Math.PI) * 1.1);
        const y = deckY + arch;

        for (let w = -Math.floor(width / 2); w <= Math.floor(width / 2); w++) {
          const vx = Math.round(cx + perpX * w);
          const vz = Math.round(cz + perpZ * w);
          if (!world.inBounds(vx, y, vz)) continue;
          if (world.get(vx, y, vz) !== MaterialId.BRIDGE_WOOD) {
            world.set(vx, y, vz, MaterialId.BRIDGE_WOOD, false);
            placed++;
          }
          minX = Math.min(minX, vx);
          minY = Math.min(minY, y);
          minZ = Math.min(minZ, vz);
          maxX = Math.max(maxX, vx);
          maxY = Math.max(maxY, y);
          maxZ = Math.max(maxZ, vz);

          if (Math.abs(w) === Math.floor(width / 2) && i % 2 === 0 && y + 1 < world.sizeY - 1) {
            if (world.get(vx, y + 1, vz) !== MaterialId.BRIDGE_WOOD) {
              world.set(vx, y + 1, vz, MaterialId.BRIDGE_WOOD, false);
              placed++;
            }
            maxY = Math.max(maxY, y + 1);
          }
          if (i === 1 || i === steps - 1 || i === Math.floor(steps / 2)) {
            for (let py = y - 1; py >= 12; py--) {
              if (world.get(vx, py, vz) !== MaterialId.AIR) break;
              world.set(vx, py, vz, MaterialId.TIMBER, false);
              placed++;
              minY = Math.min(minY, py);
            }
          }
        }
      }

      structures.push({
        id,
        name,
        kind: 'bridge',
        era: 'agricultural',
        builtYear: 1,
        minX,
        minY,
        minZ,
        maxX,
        maxY,
        maxZ,
        centerX: (x1 + x2) * 0.5,
        centerZ: (z1 + z2) * 0.5,
        initialVoxels: Math.max(1, placed),
        currentVoxels: placed,
        integrity: 1,
        state: 'intact',
        shelterCapacity: 0,
        buildProgress: 1,
        woodInvested: 10,
        stoneInvested: 0,
        woodRequired: 10,
        stoneRequired: 0,
        variant: 0,
        inventory: createEmptyInventory(),
        reservedOut: createEmptyInventory(),
        interactionPoints: [],
        powerDemand: 0,
        powerOutput: 0,
        powered: true,
        waterOutput: 0,
      });
      occupiedFootprints.push({ minX: minX - 1, minZ: minZ - 1, maxX: maxX + 1, maxZ: maxZ + 1 });
    };

    buildBridge('bldg-bridge-1', 'Old Mill Bridge', 0.46, 0.58, 0.55, 0.61, 4);
    buildBridge('bldg-bridge-2', 'North Creek Crossing', 0.48, 0.30, 0.51, 0.40, 4);
    buildBridge('bldg-bridge-3', 'East Brook Span', 0.66, 0.50, 0.72, 0.57, 4);
    buildBridge('bldg-bridge-4', 'South Reed Bridge', 0.41, 0.83, 0.52, 0.85, 4);

    const farmSpecs = [
      { id: 'bldg-farm-1', name: 'South Barley Plot', nx: 0.72, nz: 0.88, w: 10, d: 7 },
      { id: 'bldg-farm-2', name: 'East Wheat Field', nx: 0.84, nz: 0.88, w: 9, d: 7 },
      { id: 'bldg-farm-3', name: 'Meadow Terrace Farm', nx: 0.60, nz: 0.79, w: 9, d: 7 },
      { id: 'bldg-farm-4', name: 'Eastgate Orchard', nx: 0.90, nz: 0.75, w: 8, d: 7 },
      { id: 'bldg-farm-5', name: 'Lakeside Garden', nx: 0.84, nz: 0.48, w: 8, d: 6 },
    ];

    for (const f of farmSpecs) {
      const fx0 = Math.max(4, Math.min(sizeX - f.w - 4, nx2x(f.nx)));
      const fz0 = Math.max(4, Math.min(sizeZ - f.d - 4, nz2z(f.nz)));
      let placed = 0;
      let minY = 999;
      let maxY = 0;
      for (let dx = 0; dx < f.w; dx++) {
        for (let dz = 0; dz < f.d; dz++) {
          const fx = fx0 + dx;
          const fz = fz0 + dz;
          if (waterDepth[fz * sizeX + fx] > 0.1) continue;
          const y = world.getSurfaceHeight(fx, fz) - 1;
          if (y >= 6) {
            world.set(fx, y, fz, MaterialId.FARM, false);
            placed++;
            minY = Math.min(minY, y);
            maxY = Math.max(maxY, y);
          }
        }
      }
      structures.push({
        id: f.id,
        name: f.name,
        kind: 'farm',
        era: 'agricultural',
        builtYear: 1,
        minX: fx0,
        minY,
        minZ: fz0,
        maxX: fx0 + f.w - 1,
        maxY: maxY + 1,
        maxZ: fz0 + f.d - 1,
        centerX: fx0 + f.w * 0.5,
        centerZ: fz0 + f.d * 0.5,
        initialVoxels: Math.max(1, placed),
        currentVoxels: placed,
        integrity: 1,
        state: 'intact',
        shelterCapacity: 0,
        buildProgress: 1,
        woodInvested: 0,
        stoneInvested: 0,
        woodRequired: 4,
        stoneRequired: 0,
        variant: 0,
        inventory: createEmptyInventory(),
        reservedOut: createEmptyInventory(),
        interactionPoints: [],
        farm: {
          stage: f.id === 'bldg-farm-1' || f.id === 'bldg-farm-2' ? 'mature' : 'growing',
          growthProgress: f.id === 'bldg-farm-1' || f.id === 'bldg-farm-2' ? 1.0 : 0.62,
          yieldReady: f.id === 'bldg-farm-1' || f.id === 'bldg-farm-2' ? 16 : 0,
          moisture: 0.78,
          tendedBonus: 0,
        },
        powerDemand: 0,
        powerOutput: 0,
        powered: true,
        waterOutput: 0,
      });
      occupiedFootprints.push({ minX: fx0 - 1, minZ: fz0 - 1, maxX: fx0 + f.w, maxZ: fz0 + f.d });
    }

    const paintPath = (nx1: number, nz1: number, nx2: number, nz2: number) => {
      const x1 = nx2x(nx1);
      const z1 = nz2z(nz1);
      const x2 = nx2x(nx2);
      const z2 = nz2z(nz2);
      const steps = Math.ceil(Math.hypot(x2 - x1, z2 - z1) * 1.5);
      for (let i = 0; i <= steps; i++) {
        const t = i / Math.max(1, steps);
        const px = Math.round(x1 + (x2 - x1) * t + Math.sin(t * Math.PI) * 1.4);
        const pz = Math.round(z1 + (z2 - z1) * t);
        for (let ox = -1; ox <= 0; ox++) {
          for (let oz = -1; oz <= 0; oz++) {
            const x = px + ox;
            const z = pz + oz;
            if (x < 3 || x >= sizeX - 3 || z < 3 || z >= sizeZ - 3) continue;
            if (waterDepth[z * sizeX + x] > 0.1) continue;
            const y = world.getSurfaceHeight(x, z) - 1;
            const cur = world.get(x, y, z);
            if (cur === MaterialId.GRASS || cur === MaterialId.FLOWER_GRASS || cur === MaterialId.TOPSOIL) {
              world.set(x, y, z, MaterialId.PATH, false);
            }
          }
        }
      }
    };

    paintPath(0.75, 0.70, 0.67, 0.65);
    paintPath(0.75, 0.70, 0.81, 0.59);
    paintPath(0.75, 0.70, 0.85, 0.71);
    paintPath(0.75, 0.70, 0.73, 0.84);
    paintPath(0.75, 0.70, 0.85, 0.84);
    paintPath(0.67, 0.65, 0.55, 0.61);
    paintPath(0.46, 0.58, 0.34, 0.64);
    paintPath(0.46, 0.58, 0.50, 0.40);
    paintPath(0.72, 0.57, 0.79, 0.50);
    paintPath(0.62, 0.75, 0.52, 0.85);
    paintPath(0.41, 0.83, 0.24, 0.79);
  }

  // Clustered natural multi-species forests (~180 in campaign, ~155 in sandbox)
  const treeAnchors: Array<{ x: number; y: number; z: number; kind: number }> = [];
  const treePositions: Array<{ x: number; z: number }> = [];

  const plantTree = (tx: number, tz: number, kind: number) => {
    const baseY = world.getSurfaceHeight(tx, tz);
    if (baseY < 16 || baseY > 33) return;
    const ground = world.get(tx, baseY - 1, tz);
    if (ground !== MaterialId.GRASS && ground !== MaterialId.FLOWER_GRASS && ground !== MaterialId.TOPSOIL) return;

    const trunkH = kind === 0 ? rng.int(4, 7) : kind === 1 ? rng.int(3, 5) : rng.int(4, 6);
    for (let y = 0; y < trunkH; y++) {
      world.set(tx, baseY + y, tz, MaterialId.WOOD, false);
    }

    if (kind === 0) {
      const top = baseY + trunkH;
      for (let ly = -2; ly <= 3; ly++) {
        const r = ly <= -1 ? 2 : ly <= 1 ? 1 : 0;
        for (let dx = -r; dx <= r; dx++) {
          for (let dz = -r; dz <= r; dz++) {
            if (Math.abs(dx) + Math.abs(dz) > r + 1) continue;
            if (dx === 0 && dz === 0 && ly < 1) continue;
            world.set(tx + dx, top + ly, tz + dz, MaterialId.FOLIAGE, false);
          }
        }
      }
    } else if (kind === 1) {
      const cy = baseY + trunkH;
      for (let dy = -1; dy <= 2; dy++) {
        const rad = dy === 2 ? 1.25 : dy === -1 ? 1.85 : 2.35;
        for (let dx = -2; dx <= 2; dx++) {
          for (let dz = -2; dz <= 2; dz++) {
            const dist = Math.hypot(dx, dz, dy * 1.15);
            if (dist <= rad && (dx !== 0 || dz !== 0 || dy >= 0)) {
              if (dist > rad - 0.35 && rng.chance(0.28)) continue;
              world.set(tx + dx, cy + dy, tz + dz, MaterialId.FOLIAGE, false);
            }
          }
        }
      }
    } else {
      const cy = baseY + trunkH;
      for (let dy = -1; dy <= 2; dy++) {
        const r = dy === 2 ? 0 : 1;
        for (let dx = -r; dx <= r; dx++) {
          for (let dz = -r; dz <= r; dz++) {
            if (dx === 0 && dz === 0 && dy < 0) continue;
            world.set(tx + dx, cy + dy, tz + dz, MaterialId.FOLIAGE, false);
          }
        }
      }
    }

    treeAnchors.push({ x: tx, y: baseY, z: tz, kind });
    treePositions.push({ x: tx, z: tz });
  };

  const targetTrees = mode === 'campaign' ? 182 : 155;
  for (let attempt = 0; attempt < 820 && treePositions.length < targetTrees; attempt++) {
    const tx = rng.int(6, sizeX - 7);
    const tz = rng.int(6, sizeZ - 7);
    if (waterDepth[tz * sizeX + tx] > 0.05) continue;
    if (isOccupied(tx, tz, 4)) continue;

    const dVolc = Math.hypot(tx - craterX, tz - craterZ);
    if (dVolc < sizeX * 0.16) continue;
    const dVill = Math.hypot(tx - villageCenterX, tz - villageCenterZ);
    // Keep a natural clearing around Founders' Hearth while favoring dense Western Forest (tx < 0.45 * sizeX)
    if (dVill < sizeX * (mode === 'campaign' ? 0.075 : 0.13) && rng.chance(0.9)) continue;

    const isWestForest = tx < sizeX * 0.44 && tz > sizeZ * 0.42;
    const cluster = fbm2D(tx * 0.042, tz * 0.042, seed + 301, 2);
    if (!isWestForest && cluster < 0.44 && rng.chance(0.78)) continue;

    let tooClose = false;
    for (const p of treePositions) {
      if (Math.hypot(p.x - tx, p.z - tz) < (isWestForest ? 4.6 : 5.4)) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;

    const kind = dVolc < sizeX * 0.28 || tz < sizeZ * 0.24 ? 0 : rng.chance(0.55) ? 1 : 2;
    plantTree(tx, tz, kind);
  }

  // Wild Edible Berry Shrubs (crucial natural food source for The First Ten before Crop Cultivation!)
  let berryClusters = 0;
  // Place guaranteed accessible berry groves within foraging range of Founders' Hearth + Western Forest
  const guaranteedBerries = [
    { nx: 0.64, nz: 0.61 },
    { nx: 0.75, nz: 0.61 },
    { nx: 0.66, nz: 0.70 },
    { nx: 0.74, nz: 0.71 },
    { nx: 0.61, nz: 0.66 },
    { nx: 0.79, nz: 0.66 },
  ];
  const placeBerryShrub = (bx: number, bz: number): boolean => {
    if (bx < 6 || bx >= sizeX - 6 || bz < 6 || bz >= sizeZ - 6) return false;
    if (waterDepth[bz * sizeX + bx] > 0.05 || isOccupied(bx, bz, 2)) return false;
    const by = world.getSurfaceHeight(bx, bz);
    if (by < 17 || by > 29) return false;
    const g = world.get(bx, by - 1, bz);
    if (g !== MaterialId.GRASS && g !== MaterialId.FLOWER_GRASS) return false;
    world.set(bx, by, bz, MaterialId.BERRY_BUSH, false);
    if (world.get(bx + 1, world.getSurfaceHeight(bx + 1, bz) - 1, bz) === MaterialId.GRASS && waterDepth[bz * sizeX + (bx + 1)] < 0.05) {
      world.set(bx + 1, world.getSurfaceHeight(bx + 1, bz), bz, MaterialId.BERRY_BUSH, false);
    }
    return true;
  };
  for (const gb of guaranteedBerries) {
    if (placeBerryShrub(nx2x(gb.nx), nz2z(gb.nz))) berryClusters++;
  }
  for (let attempt = 0; attempt < 320 && berryClusters < 46; attempt++) {
    const bx = rng.int(8, sizeX - 9);
    const bz = rng.int(8, sizeZ - 9);
    if (placeBerryShrub(bx, bz)) berryClusters++;
  }

  // Grounded props
  const propAnchors: GeneratedWorldResult['propAnchors'] = [];
  if (mode === 'campaign') {
    // Warm flickering campfire & supply bundle right outside Founders' Hearth!
    const fx = villageCenterX;
    const fz = villageCenterZ + 3;
    const fy = world.getSurfaceHeight(fx, fz);
    if (fy > 0) propAnchors.push({ x: fx, y: fy, z: fz, kind: 'campfire' });
    const cx = villageCenterX - 3;
    const cz = villageCenterZ + 2;
    const cy = world.getSurfaceHeight(cx, cz);
    if (cy > 0) propAnchors.push({ x: cx, y: cy, z: cz, kind: 'crate' });
  } else {
    const normProps: Array<{ nx: number; nz: number; kind: 'crate' | 'barrel' | 'lantern' }> = [
      { nx: 0.74, nz: 0.71, kind: 'crate' },
      { nx: 0.75, nz: 0.72, kind: 'barrel' },
      { nx: 0.80, nz: 0.60, kind: 'crate' },
      { nx: 0.81, nz: 0.61, kind: 'barrel' },
      { nx: 0.71, nz: 0.67, kind: 'lantern' },
      { nx: 0.78, nz: 0.69, kind: 'lantern' },
      { nx: 0.66, nz: 0.69, kind: 'lantern' },
      { nx: 0.84, nz: 0.78, kind: 'lantern' },
      { nx: 0.56, nz: 0.61, kind: 'lantern' },
      { nx: 0.73, nz: 0.55, kind: 'lantern' },
      { nx: 0.85, nz: 0.64, kind: 'barrel' },
      { nx: 0.68, nz: 0.79, kind: 'crate' },
    ];
    for (const vp of normProps) {
      const px = nx2x(vp.nx);
      const pz = nz2z(vp.nz);
      const y = world.getSurfaceHeight(px, pz);
      if (y > 0) propAnchors.push({ x: px, y, z: pz, kind: vp.kind });
    }
  }

  for (let i = 0; i < 110; i++) {
    const rx = rng.int(10, sizeX - 10);
    const rz = rng.int(10, sizeZ - 10);
    if (waterDepth[rz * sizeX + rx] > 0.1) continue;
    const nearWater =
      waterDepth[rz * sizeX + Math.min(sizeX - 1, rx + 2)] > 0.2 ||
      waterDepth[rz * sizeX + Math.max(0, rx - 2)] > 0.2 ||
      waterDepth[Math.min(sizeZ - 1, rz + 2) * sizeX + rx] > 0.2 ||
      waterDepth[Math.max(0, rz - 2) * sizeX + rx] > 0.2;
    const y = world.getSurfaceHeight(rx, rz);
    if (nearWater && y >= 15 && y <= 19) {
      propAnchors.push({ x: rx, y, z: rz, kind: 'reed' });
    } else if (!isOccupied(rx, rz, 2) && y >= 19 && y <= 36 && rng.chance(0.42)) {
      propAnchors.push({ x: rx, y, z: rz, kind: 'rock' });
    }
  }

  world.recomputeHeightMap();
  world.markAllDirty();

  const craterFloorY = world.getSurfaceHeight(craterX, craterZ);

  return {
    seed,
    mode,
    craterCenter: { x: craterX, y: craterFloorY, z: craterZ },
    springSource: { x: springX, z: springZ },
    villageCenter: { x: villageCenterX, z: villageCenterZ },
    maxTerrainY,
    initialTreeCount: Math.max(1, treePositions.length),
    structures,
    initialWaterDepth: waterDepth,
    treeAnchors,
    propAnchors,
  };
}
