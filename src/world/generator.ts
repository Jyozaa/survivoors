import { fbm2D, hash2, SeededRNG } from '@/core/rng';
import type { StructureData } from '@/core/types';
import { MaterialId } from './materials';
import { buildStructureVoxels } from './structures';
import { VoxelWorld, WORLD_SIZE_X, WORLD_SIZE_Z } from './VoxelWorld';

export interface GeneratedWorldResult {
  seed: number;
  craterCenter: { x: number; y: number; z: number };
  springSource: { x: number; z: number };
  villageCenter: { x: number; z: number };
  structures: StructureData[];
  initialWaterDepth: Float32Array;
  treeAnchors: Array<{ x: number; y: number; z: number; kind: number }>;
  propAnchors: Array<{ x: number; y: number; z: number; kind: 'crate' | 'barrel' | 'lantern' | 'reed' | 'rock' }>;
}

/** Distance from point (px, pz) to line segment (ax, az)-(bx, bz) */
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
 * Generates the Sleeping Mountain diorama deterministically from a seed.
 *
 * Layout (128 x 96 x 64):
 * - Back-left (x=28, z=28): Dormant volcano rising to Y=53 with crater bowl & dark rock strata.
 * - Center-north-east (x=82, z=32): Larger alpine lake fed by mountain stream.
 * - Center-south (x=58, z=72): Smaller reed pond connected via winding creek toward edge.
 * - Front-right (x=96, z=66): Organic village with cottages, storehouse, barn, farms, paths & 2 bridges.
 * - Northern ridge (x=72, z=12) & eastern terrace (x=114, z=30): Accessible higher refuge areas.
 */
export function generateSleepingMountain(world: VoxelWorld, seed = 42071): GeneratedWorldResult {
  const rng = new SeededRNG(seed);
  world.data.fill(MaterialId.AIR);

  const sizeX = WORLD_SIZE_X;
  const sizeZ = WORLD_SIZE_Z;
  const waterDepth = new Float32Array(sizeX * sizeZ);

  const craterX = 29;
  const craterZ = 27;

  // River polyline control points: mountain spring -> meadow bend -> large lake -> southern pond -> south/east outlet
  const riverSegments: Array<[number, number, number, number, number]> = [
    // [x1, z1, x2, z2, halfWidth]
    [45, 36, 56, 39, 2.3],
    [56, 39, 68, 35, 2.6],
    [68, 35, 76, 33, 3.0],
    // Lake outlet heading southwest to southern pond
    [82, 43, 74, 54, 2.7],
    [74, 54, 65, 64, 2.7],
    [65, 64, 59, 71, 2.8],
    // Pond outflow to southern edge
    [59, 77, 63, 86, 2.4],
    [63, 86, 66, 95, 2.6],
  ];

  const surfaceHeights = new Int16Array(sizeX * sizeZ);
  const waterSurfaceY = 17.6; // Base lake/river water elevation
  const pondSurfaceY = 16.4;

  // 1. Sculpt continuous terrain elevation & geological strata
  for (let z = 0; z < sizeZ; z++) {
    for (let x = 0; x < sizeX; x++) {
      const nLarge = fbm2D(x * 0.022, z * 0.022, seed + 11, 4);
      const nMed = fbm2D(x * 0.065, z * 0.065, seed + 29, 3);
      const nFine = fbm2D(x * 0.14, z * 0.14, seed + 47, 2);

      // Gentle base meadow height around Y = 20..23
      let h = 20.5 + (nLarge - 0.5) * 4.2 + (nMed - 0.5) * 1.8;

      // Subtle slope descending slightly from NW to SE
      h += (1 - x / sizeX) * 2.4 + (1 - z / sizeZ) * 1.6;

      // Dormant volcano in back-left (NW)
      const vx = x - craterX;
      const vz = z - craterZ;
      const vDist = Math.hypot(vx * 0.94, vz * 1.06);
      const ridgeNoise = (fbm2D(x * 0.09, z * 0.09, seed + 83, 3) - 0.5) * 5.2;
      const vDistMod = vDist + ridgeNoise * smoothstep(5, 22, vDist);

      if (vDistMod < 33) {
        const cone = Math.pow(1 - smoothstep(0, 33, vDistMod), 1.48) * 33.5;
        h += cone;
      }

      // Volcano crater bowl carving (with smooth eroded SE breach saddle so lava favors the valley naturally)
      const angleToValley = Math.atan2(vz, vx); // SE is ~+0.78 rad
      const notchAlign = smoothstep(0.58, 0.96, Math.cos(angleToValley - 0.55));
      if (vDist < 9.8) {
        const bowl = (1 - smoothstep(1.5, 9.5, vDist)) * 13.5;
        h -= bowl;
      }
      if (vDist >= 4.5 && vDist <= 16.5 && notchAlign > 0.01) {
        const radialEnv = smoothstep(4.5, 9.0, vDist) * (1 - smoothstep(11.0, 16.5, vDist));
        h -= notchAlign * radialEnv * 5.4;
      }

      // Northern refuge highland ridge
      const northDist = Math.hypot((x - 74) * 0.72, (z - 11) * 1.25);
      if (northDist < 17) {
        h += (1 - smoothstep(4, 17, northDist)) * 5.2;
      }

      // Far-eastern scenic terrace above the lake
      const eastDist = Math.hypot((x - 116) * 0.9, (z - 26) * 0.72);
      if (eastDist < 18) {
        h += (1 - smoothstep(5, 18, eastDist)) * 4.5;
      }

      // Flatten eastern village meadow gently for livable organic layout
      const villDist = Math.hypot((x - 99) * 0.85, (z - 67) * 0.95);
      if (villDist < 22) {
        const t = 1 - smoothstep(9, 22, villDist);
        const targetVillageY = 20.5 + (nMed - 0.5) * 0.8;
        h = h * (1 - t * 0.85) + targetVillageY * (t * 0.85);
      }

      // Carve larger eastern alpine lake (x=84, z=32)
      const lakeDx = (x - 86) / 15.5;
      const lakeDz = (z - 32) / 11.8;
      const lakeR = Math.hypot(lakeDx, lakeDz) + (nMed - 0.5) * 0.22;
      let isWaterBasin = false;
      let targetWaterY = 0;

      if (lakeR < 1.15) {
        const depthT = 1 - smoothstep(0.32, 1.12, lakeR);
        const bedY = 12.6 + (1 - depthT) * 6.5;
        h = Math.min(h, bedY);
        if (lakeR < 0.96) {
          isWaterBasin = true;
          targetWaterY = waterSurfaceY;
        }
      }

      // Carve smaller southern reed pond (x=59, z=72)
      const pondDx = (x - 58) / 9.2;
      const pondDz = (z - 72) / 7.4;
      const pondR = Math.hypot(pondDx, pondDz) + (nFine - 0.5) * 0.2;
      if (pondR < 1.15) {
        const depthT = 1 - smoothstep(0.25, 1.1, pondR);
        const bedY = 12.8 + (1 - depthT) * 5.2;
        h = Math.min(h, bedY);
        if (pondR < 0.94) {
          isWaterBasin = true;
          targetWaterY = Math.max(targetWaterY, pondSurfaceY);
        }
      }

      // Carve winding river channel connecting spring -> lake -> pond -> southern edge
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
      if (minRiverDist < 1.65) {
        const bankT = 1 - smoothstep(0.45, 1.65, minRiverDist);
        // Channel bed gently descends from mountain spring (22 -> 15.5 -> 14.2)
        const baseBed =
          segIdx === 0
            ? 17.5
            : segIdx <= 2
            ? 15.6
            : segIdx <= 5
            ? 14.8
            : 14.0;
        const riverBed = baseBed + (1 - bankT) * 4.5;
        h = Math.min(h, riverBed);
        if (minRiverDist < 0.95) {
          isWaterBasin = true;
          const localSurf = segIdx === 0 ? 19.2 : segIdx <= 2 ? waterSurfaceY + 0.1 : segIdx <= 5 ? 16.9 : 15.5;
          targetWaterY = Math.max(targetWaterY, localSurf);
        }
      }

      // Stepped geological micro-terracing on steep volcano slopes for handcrafted silhouette
      const intH = Math.max(6, Math.min(58, Math.round(h)));
      surfaceHeights[z * sizeX + x] = intH;

      // Strata tilt wave visible cleanly on all 4 cuboid side faces!
      const strataWave = Math.sin(x * 0.065 + z * 0.04) * 2.2 + (nLarge - 0.5) * 3.0;
      const bedrockTop = Math.round(4 + (nFine - 0.5) * 1.4);
      const deepRockTop = Math.round(11 + strataWave * 0.65);
      const rockTop = Math.max(deepRockTop + 2, intH - (vDist < 22 ? 1 : 4));

      const isVolcanoSlope = vDist < 25 && intH >= 26;
      const isCraterInterior = vDist < 9.5;
      const isShore = isWaterBasin || (intH <= 18 && (lakeR < 1.25 || pondR < 1.25 || minRiverDist < 1.5));

      for (let y = 0; y < intH; y++) {
        let mat: MaterialId;
        if (y <= bedrockTop) {
          mat = MaterialId.BEDROCK;
        } else if (y <= deepRockTop) {
          // Subtle sedimentary rock pockets in cross-section
          mat = hash2(x >> 1, (z >> 1) + y * 13, seed) > 0.86 ? MaterialId.ROCK : MaterialId.DEEP_ROCK;
        } else if (y <= rockTop) {
          if (isVolcanoSlope || isCraterInterior || (vDist < 28 && y > 18)) {
            mat = MaterialId.VOLCANIC_ROCK;
          } else {
            mat = MaterialId.ROCK;
          }
        } else if (y < intH - 1) {
          if (isVolcanoSlope || isCraterInterior) {
            mat = MaterialId.VOLCANIC_ROCK;
          } else if (isShore) {
            mat = MaterialId.SAND;
          } else {
            mat = y === intH - 2 ? MaterialId.TOPSOIL : MaterialId.SOIL;
          }
        } else {
          // Surface cap
          if (isCraterInterior) {
            mat = vDist < 4.5 ? MaterialId.ASH : MaterialId.VOLCANIC_ROCK;
          } else if (isVolcanoSlope) {
            mat = intH > 34 || nFine > 0.45 ? MaterialId.VOLCANIC_ROCK : MaterialId.ROCK;
          } else if (isShore) {
            mat = MaterialId.SAND;
          } else if (intH > 29) {
            mat = MaterialId.ROCK;
          } else {
            mat = hash2(x, z, seed + 555) > 0.88 ? MaterialId.FLOWER_GRASS : MaterialId.GRASS;
          }
        }
        world.set(x, y, z, mat, false);
      }

      if (isWaterBasin && targetWaterY > intH) {
        waterDepth[z * sizeX + x] = Math.max(0.25, targetWaterY - intH);
      }
    }
  }

  world.recomputeHeightMap();

  const structures: StructureData[] = [];
  const occupiedFootprints: Array<{ minX: number; minZ: number; maxX: number; maxZ: number }> = [];

  const isOccupied = (x: number, z: number, pad = 2): boolean => {
    for (const r of occupiedFootprints) {
      if (x >= r.minX - pad && x <= r.maxX + pad && z >= r.minZ - pad && z <= r.maxZ + pad) {
        return true;
      }
    }
    return false;
  };

  // 2. Place organic village structures in the eastern meadow
  const buildingSpecs: Array<{
    id: string;
    name: string;
    kind: 'cottage' | 'storehouse' | 'barn';
    x: number;
    z: number;
    w: number;
    d: number;
    cap: number;
    variant: number;
  }> = [
    { id: 'bldg-cottage-1', name: 'Alder Cottage', kind: 'cottage', x: 89, z: 58, w: 6, d: 5, cap: 4, variant: 0 },
    { id: 'bldg-cottage-2', name: 'Brookside Home', kind: 'cottage', x: 99, z: 54, w: 5, d: 6, cap: 4, variant: 1 },
    { id: 'bldg-cottage-3', name: 'Hearthstone Cottage', kind: 'cottage', x: 109, z: 61, w: 6, d: 5, cap: 4, variant: 2 },
    { id: 'bldg-cottage-4', name: 'Meadow Cottage', kind: 'cottage', x: 92, z: 73, w: 5, d: 5, cap: 4, variant: 0 },
    { id: 'bldg-storehouse', name: 'Village Storehouse', kind: 'storehouse', x: 101, z: 64, w: 7, d: 6, cap: 4, variant: 1 },
    { id: 'bldg-barn', name: 'East Field Barn', kind: 'barn', x: 112, z: 73, w: 6, d: 5, cap: 2, variant: 2 },
  ];

  for (const spec of buildingSpecs) {
    // Sample average ground height under footprint & gently level pad
    let sumY = 0;
    let cnt = 0;
    for (let dx = 0; dx < spec.w; dx++) {
      for (let dz = 0; dz < spec.d; dz++) {
        sumY += world.getSurfaceHeight(spec.x + dx, spec.z + dz);
        cnt++;
      }
    }
    const baseY = Math.round(sumY / cnt);

    // Clear slight bumps on footprint
    for (let dx = -1; dx <= spec.w; dx++) {
      for (let dz = -1; dz <= spec.d; dz++) {
        const gx = spec.x + dx;
        const gz = spec.z + dz;
        const curH = world.getSurfaceHeight(gx, gz);
        if (curH > baseY) {
          for (let y = baseY; y < curH; y++) world.set(gx, y, gz, MaterialId.AIR, false);
        } else if (curH < baseY) {
          for (let y = curH; y < baseY; y++) world.set(gx, y, gz, MaterialId.TOPSOIL, false);
        }
        waterDepth[gz * sizeX + gx] = 0;
      }
    }

    const res = buildStructureVoxels(
      world,
      {
        id: spec.id,
        name: spec.name,
        kind: spec.kind,
        originX: spec.x,
        originY: baseY,
        originZ: spec.z,
        width: spec.w,
        depth: spec.d,
        height: 7,
        variant: spec.variant,
      },
      1
    );

    structures.push({
      id: spec.id,
      name: spec.name,
      kind: spec.kind,
      minX: res.minX,
      minY: res.minY,
      minZ: res.minZ,
      maxX: res.maxX,
      maxY: res.maxY,
      maxZ: res.maxZ,
      centerX: spec.x + spec.w * 0.5,
      centerZ: spec.z + spec.d * 0.5,
      initialVoxels: res.placed,
      currentVoxels: res.placed,
      integrity: 1,
      state: 'intact',
      shelterCapacity: spec.cap,
      buildProgress: 1,
      woodInvested: 12,
      stoneInvested: 8,
      woodRequired: 12,
      stoneRequired: 8,
      variant: spec.variant,
    });
    occupiedFootprints.push({ minX: spec.x - 1, minZ: spec.z - 1, maxX: spec.x + spec.w, maxZ: spec.z + spec.d });
  }

  // 3. Place 2 real voxel timber bridges spanning the river!
  const buildBridge = (
    id: string,
    name: string,
    x1: number,
    z1: number,
    x2: number,
    z2: number,
    width: number
  ) => {
    const steps = Math.max(Math.abs(x2 - x1), Math.abs(z2 - z1));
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
        world.set(vx, y, vz, MaterialId.BRIDGE_WOOD, false);
        placed++;
        minX = Math.min(minX, vx);
        minY = Math.min(minY, y);
        minZ = Math.min(minZ, vz);
        maxX = Math.max(maxX, vx);
        maxY = Math.max(maxY, y);
        maxZ = Math.max(maxZ, vz);

        // Bridge railings on outer edge every 2 steps
        if (Math.abs(w) === Math.floor(width / 2) && i % 2 === 0 && y + 1 < 63) {
          world.set(vx, y + 1, vz, MaterialId.BRIDGE_WOOD, false);
          placed++;
          maxY = Math.max(maxY, y + 1);
        }
        // Support pilings at ends
        if (i === 1 || i === steps - 1) {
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
      minX,
      minY,
      minZ,
      maxX,
      maxY,
      maxZ,
      centerX: (x1 + x2) * 0.5,
      centerZ: (z1 + z2) * 0.5,
      initialVoxels: placed,
      currentVoxels: placed,
      integrity: 1,
      state: 'intact',
      shelterCapacity: 0,
      buildProgress: 1,
      woodInvested: 8,
      stoneInvested: 0,
      woodRequired: 8,
      stoneRequired: 0,
      variant: 0,
    });
    occupiedFootprints.push({ minX: minX - 1, minZ: minZ - 1, maxX: maxX + 1, maxZ: maxZ + 1 });
  };

  // Bridge 1: East-West crossing over the stream between village and western meadow
  buildBridge('bldg-bridge-1', 'Old Mill Bridge', 67, 56, 78, 59, 3);
  // Bridge 2: Northern crossing over the upper stream toward the northern ridge
  buildBridge('bldg-bridge-2', 'North Creek Crossing', 62, 32, 65, 42, 3);

  // 4. Cultivated farmland plots with low timber fence borders
  const farmSpecs = [
    { id: 'bldg-farm-1', name: 'South Barley Plot', x: 102, z: 76, w: 8, d: 6 },
    { id: 'bldg-farm-2', name: 'East Wheat Field', x: 112, z: 67, w: 7, d: 5 },
    { id: 'bldg-farm-3', name: 'Riverside Garden', x: 84, z: 68, w: 6, d: 5 },
  ];

  for (const f of farmSpecs) {
    let placed = 0;
    let minY = 999;
    let maxY = 0;
    for (let dx = 0; dx < f.w; dx++) {
      for (let dz = 0; dz < f.d; dz++) {
        const fx = f.x + dx;
        const fz = f.z + dz;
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
      minX: f.x,
      minY,
      minZ: f.z,
      maxX: f.x + f.w - 1,
      maxY: maxY + 1,
      maxZ: f.z + f.d - 1,
      centerX: f.x + f.w * 0.5,
      centerZ: f.z + f.d * 0.5,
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
    });
    occupiedFootprints.push({ minX: f.x - 1, minZ: f.z - 1, maxX: f.x + f.w, maxZ: f.z + f.d });
  }

  // 5. Winding village dirt paths connecting cottages, storehouse, bridges, and lake shore
  const paintPath = (x1: number, z1: number, x2: number, z2: number) => {
    const steps = Math.ceil(Math.hypot(x2 - x1, z2 - z1) * 1.5);
    for (let i = 0; i <= steps; i++) {
      const t = i / Math.max(1, steps);
      const px = Math.round(x1 + (x2 - x1) * t + Math.sin(t * Math.PI) * 1.1);
      const pz = Math.round(z1 + (z2 - z1) * t);
      for (let ox = -1; ox <= 0; ox++) {
        for (let oz = -1; oz <= 0; oz++) {
          const x = px + ox;
          const z = pz + oz;
          if (x < 2 || x >= sizeX - 2 || z < 2 || z >= sizeZ - 2) continue;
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

  paintPath(101, 67, 92, 62);
  paintPath(101, 67, 100, 58);
  paintPath(101, 67, 110, 64);
  paintPath(101, 67, 95, 74);
  paintPath(101, 67, 105, 76);
  paintPath(92, 62, 78, 59);
  paintPath(67, 56, 64, 42);
  paintPath(99, 54, 92, 43);

  // 6. Plant organic multi-species voxel trees (pine, oak, birch, highland spruce)
  const treeAnchors: Array<{ x: number; y: number; z: number; kind: number }> = [];
  const treePositions: Array<{ x: number; z: number }> = [];

  const plantTree = (tx: number, tz: number, kind: number) => {
    const baseY = world.getSurfaceHeight(tx, tz);
    if (baseY < 16 || baseY > 31) return;
    const ground = world.get(tx, baseY - 1, tz);
    if (ground !== MaterialId.GRASS && ground !== MaterialId.FLOWER_GRASS && ground !== MaterialId.TOPSOIL) return;

    const trunkH = kind === 0 ? rng.int(4, 6) : kind === 1 ? rng.int(3, 5) : rng.int(4, 5);
    for (let y = 0; y < trunkH; y++) {
      world.set(tx, baseY + y, tz, MaterialId.WOOD, false);
    }

    if (kind === 0) {
      // Conical highland pine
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
      // Rounded broad oak canopy
      const cy = baseY + trunkH;
      for (let dy = -1; dy <= 2; dy++) {
        const rad = dy === 2 ? 1.2 : dy === -1 ? 1.8 : 2.25;
        for (let dx = -2; dx <= 2; dx++) {
          for (let dz = -2; dz <= 2; dz++) {
            const dist = Math.hypot(dx, dz, dy * 1.15);
            if (dist <= rad && (dx !== 0 || dz !== 0 || dy >= 0)) {
              if (dist > rad - 0.35 && rng.chance(0.3)) continue;
              world.set(tx + dx, cy + dy, tz + dz, MaterialId.FOLIAGE, false);
            }
          }
        }
      }
    } else {
      // Compact meadow birch/cypress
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

  // Forest groves: western foothills, southwest woods, northern ridge, eastern edge
  for (let attempt = 0; attempt < 260 && treePositions.length < 78; attempt++) {
    const tx = rng.int(5, sizeX - 6);
    const tz = rng.int(5, sizeZ - 6);
    if (waterDepth[tz * sizeX + tx] > 0.05) continue;
    if (isOccupied(tx, tz, 4)) continue;

    // Keep immediate crater and village plaza clear
    const dVolc = Math.hypot(tx - craterX, tz - craterZ);
    if (dVolc < 20) continue;
    const dVill = Math.hypot(tx - 100, tz - 65);
    if (dVill < 14 && rng.chance(0.85)) continue;

    // Forest clustering noise
    const cluster = fbm2D(tx * 0.055, tz * 0.055, seed + 301, 2);
    if (cluster < 0.42 && rng.chance(0.75)) continue;

    // Minimum tree spacing
    let tooClose = false;
    for (const p of treePositions) {
      if (Math.hypot(p.x - tx, p.z - tz) < 4.8) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;

    const kind = dVolc < 34 || tz < 25 ? 0 : rng.chance(0.55) ? 1 : 2;
    plantTree(tx, tz, kind);
  }

  // 7. Decorative grounded props (reeds along lake/pond, crates/barrels near village, loose boulders)
  const propAnchors: GeneratedWorldResult['propAnchors'] = [];
  // Village crates, barrels, warm lanterns
  const villageProps: Array<{ x: number; z: number; kind: 'crate' | 'barrel' | 'lantern' }> = [
    { x: 99, z: 69, kind: 'crate' },
    { x: 100, z: 70, kind: 'barrel' },
    { x: 106, z: 63, kind: 'crate' },
    { x: 107, z: 64, kind: 'barrel' },
    { x: 96, z: 62, kind: 'lantern' },
    { x: 104, z: 69, kind: 'lantern' },
    { x: 89, z: 64, kind: 'lantern' },
    { x: 111, z: 70, kind: 'barrel' },
    { x: 78, z: 60, kind: 'lantern' },
  ];
  for (const vp of villageProps) {
    const y = world.getSurfaceHeight(vp.x, vp.z);
    if (y > 0) propAnchors.push({ x: vp.x, y, z: vp.z, kind: vp.kind });
  }

  // Shoreline reeds & scattered pebbles/rocks
  for (let i = 0; i < 65; i++) {
    const rx = rng.int(12, sizeX - 8);
    const rz = rng.int(12, sizeZ - 8);
    if (waterDepth[rz * sizeX + rx] > 0.1) continue;
    // Check if adjacent to water for reeds
    const nearWater =
      waterDepth[rz * sizeX + Math.min(sizeX - 1, rx + 2)] > 0.2 ||
      waterDepth[rz * sizeX + Math.max(0, rx - 2)] > 0.2 ||
      waterDepth[Math.min(sizeZ - 1, rz + 2) * sizeX + rx] > 0.2 ||
      waterDepth[Math.max(0, rz - 2) * sizeX + rx] > 0.2;
    const y = world.getSurfaceHeight(rx, rz);
    if (nearWater && y >= 15 && y <= 19) {
      propAnchors.push({ x: rx, y, z: rz, kind: 'reed' });
    } else if (!isOccupied(rx, rz, 2) && y >= 18 && y <= 34 && rng.chance(0.4)) {
      propAnchors.push({ x: rx, y, z: rz, kind: 'rock' });
    }
  }

  world.recomputeHeightMap();
  world.markAllDirty();

  const craterFloorY = world.getSurfaceHeight(craterX, craterZ);

  return {
    seed,
    craterCenter: { x: craterX, y: craterFloorY, z: craterZ },
    springSource: { x: 46, z: 36 },
    villageCenter: { x: 100, z: 65 },
    structures,
    initialWaterDepth: waterDepth,
    treeAnchors,
    propAnchors,
  };
}
