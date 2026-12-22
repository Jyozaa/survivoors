import { fbm2D, hash2, SeededRNG } from '@/core/rng';
import type { StructureData } from '@/core/types';
import { MaterialId } from './materials';
import { buildStructureVoxels } from './structures';
import { VoxelWorld } from './VoxelWorld';
import { normToVoxelX, normToVoxelZ } from './worldConfig';

export interface GeneratedWorldResult {
  seed: number;
  craterCenter: { x: number; y: number; z: number };
  springSource: { x: number; z: number };
  villageCenter: { x: number; z: number };
  maxTerrainY: number;
  structures: StructureData[];
  initialWaterDepth: Float32Array;
  treeAnchors: Array<{ x: number; y: number; z: number; kind: number }>;
  propAnchors: Array<{ x: number; y: number; z: number; kind: 'crate' | 'barrel' | 'lantern' | 'reed' | 'rock' }>;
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
 * Generates the expanded square Sleeping Mountain island (192 x 192 x 64 default)
 * using normalized regional coordinates so composition scales cleanly.
 *
 * Regions:
 * - NW (0.24, 0.24): Imposing dormant volcano + volcanic highland ridge + rocky spurs
 * - NE-Center (0.64, 0.30): Larger alpine lake fed by mountain spring river
 * - S-Center (0.43, 0.72): Smaller reed lagoon linked via winding valley river & southern outflow
 * - SE Valley (0.65..0.88, 0.54..0.86): Expanded organic village (12 cottages, 2 storehouses, barn, 5 farms, 4 bridges)
 * - N Ridge (0.54, 0.11), Far-E Terrace (0.88, 0.24), SW Knoll (0.19, 0.76): Undeveloped high-ground refuges
 */
export function generateSleepingMountain(world: VoxelWorld, seed = 42071): GeneratedWorldResult {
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
  const villageCenterX = nx2x(0.75);
  const villageCenterZ = nz2z(0.68);

  const lakeX = nx2x(0.64);
  const lakeZ = nz2z(0.30);
  const lakeRx = sizeX * 0.108;
  const lakeRz = sizeZ * 0.085;

  const pondX = nx2x(0.43);
  const pondZ = nz2z(0.72);
  const pondRx = sizeX * 0.072;
  const pondRz = sizeZ * 0.058;

  // River polyline in normalized coordinates -> scaled cleanly to world size
  const rawRiverSegments: Array<[number, number, number, number, number]> = [
    // Upper mountain creek -> alpine lake
    [0.37, 0.35, 0.45, 0.37, 2.7],
    [0.45, 0.37, 0.53, 0.34, 3.0],
    [0.53, 0.34, 0.59, 0.31, 3.4],
    // Lake southern outlet -> central meandering valley -> southern pond
    [0.62, 0.37, 0.57, 0.48, 3.2],
    [0.57, 0.48, 0.51, 0.59, 3.3],
    [0.51, 0.59, 0.45, 0.68, 3.4],
    // Pond outflow -> southern cuboid edge
    [0.44, 0.77, 0.47, 0.89, 2.9],
    [0.47, 0.89, 0.49, 0.995, 3.1],
    // Secondary eastern creek looping gently from lake south-east toward village edge & joining central river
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

  const waterSurfaceY = 17.6;
  const pondSurfaceY = 16.3;
  let maxTerrainY = 20;

  // 1. Sculpt expanded square terrain + geological cross-section strata
  for (let z = 0; z < sizeZ; z++) {
    const nz = z / (sizeZ - 1);
    for (let x = 0; x < sizeX; x++) {
      const nx = x / (sizeX - 1);

      const nBroad = fbm2D(x * 0.016, z * 0.016, seed + 11, 4);
      const nMed = fbm2D(x * 0.048, z * 0.048, seed + 29, 3);
      const nFine = fbm2D(x * 0.12, z * 0.12, seed + 47, 2);

      // Base rolling meadows around Y = 20..24
      let h = 20.6 + (nBroad - 0.5) * 5.2 + (nMed - 0.5) * 2.1;
      // Gentle continental tilt NW -> SE
      h += (1 - nx) * 2.4 + (1 - nz) * 1.8;

      // Imposing NW Dormant Volcano & surrounding volcanic massif
      const vx = x - craterX;
      const vz = z - craterZ;
      const vDist = Math.hypot(vx * 0.95, vz * 1.04);
      const ridgeNoise = (fbm2D(x * 0.065, z * 0.065, seed + 83, 3) - 0.5) * 7.2;
      const vDistMod = vDist + ridgeNoise * smoothstep(7, 34, vDist);

      const coneRadius = sizeX * 0.245; // ~47 voxels radius -> majestic mountain massif
      if (vDistMod < coneRadius) {
        const cone = Math.pow(1 - smoothstep(0, coneRadius, vDistMod), 1.44) * 37.5;
        h += cone;
      }

      // Secondary NW & W volcanic shoulder ridges for natural silhouette
      const spur1 = Math.hypot((nx - 0.13) * 1.2, (nz - 0.39) * 0.9);
      if (spur1 < 0.16) {
        h += (1 - smoothstep(0.02, 0.16, spur1)) * 9.5;
      }
      const spur2 = Math.hypot((nx - 0.39) * 1.1, (nz - 0.13) * 1.2);
      if (spur2 < 0.15) {
        h += (1 - smoothstep(0.02, 0.15, spur2)) * 8.2;
      }

      // Smooth crater bowl + eroded SE caldera saddle directing lava naturally down-valley
      const angleToValley = Math.atan2(vz, vx);
      const notchAlign = smoothstep(0.56, 0.96, Math.cos(angleToValley - 0.62));
      const craterRad = sizeX * 0.066; // ~12.6 voxels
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

      // Natural high-ground refuge regions (never hard-coded safe zones; genuine topography)
      // A) Northern Highland Ridge
      const northDist = Math.hypot((nx - 0.54) * 0.95, (nz - 0.11) * 1.65);
      if (northDist < 0.16) {
        h += (1 - smoothstep(0.04, 0.16, northDist)) * 6.8;
      }
      // B) Far-Eastern Lakefront Terrace
      const eastDist = Math.hypot((nx - 0.89) * 1.45, (nz - 0.26) * 0.95);
      if (eastDist < 0.16) {
        h += (1 - smoothstep(0.04, 0.16, eastDist)) * 5.8;
      }
      // C) Southwestern Green Knoll (undeveloped expansion meadow)
      const swDist = Math.hypot((nx - 0.19) * 1.1, (nz - 0.77) * 1.1);
      if (swDist < 0.18) {
        h += (1 - smoothstep(0.05, 0.18, swDist)) * 5.4;
      }

      // Gently terrace the expanded SE village valley so 12 cottages & 5 farms sit organically
      const villDist = Math.hypot((nx - 0.76) * 0.95, (nz - 0.71) * 0.95);
      if (villDist < 0.21) {
        const t = 1 - smoothstep(0.11, 0.21, villDist);
        const targetVillageY = 20.6 + (nMed - 0.5) * 1.1;
        h = h * (1 - t * 0.84) + targetVillageY * (t * 0.84);
      }

      // Carve Large Eastern Alpine Lake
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

      // Carve Southern Valley Pond / Lagoon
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

      // Carve Winding River & Secondary Eastern Creek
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
        const riverBed = baseBed + (1 - bankT) * 4.8;
        h = Math.min(h, riverBed);
        if (minRiverDist < 0.96) {
          isWaterBasin = true;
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
          targetWaterY = Math.max(targetWaterY, localSurf);
        }
      }

      const intH = Math.max(6, Math.min(world.sizeY - 4, Math.round(h)));
      if (intH > maxTerrainY) maxTerrainY = intH;

      // Geological strata exposed cleanly along all 4 square cross-section edges
      const strataWave = Math.sin(x * 0.048 + z * 0.036) * 2.4 + (nBroad - 0.5) * 3.4;
      const bedrockTop = Math.round(4 + (nFine - 0.5) * 1.4);
      const deepRockTop = Math.round(11 + strataWave * 0.7);
      const rockTop = Math.max(deepRockTop + 2, intH - (vDist < coneRadius * 0.72 ? 1 : 4));

      const isVolcanoSlope = vDist < coneRadius * 0.82 && intH >= 27;
      const isCraterInterior = vDist < craterRad * 0.95;
      const isShore = isWaterBasin || (intH <= 18 && (lakeR < 1.28 || pondR < 1.28 || minRiverDist < 1.6));

      for (let y = 0; y < intH; y++) {
        let mat: MaterialId;
        if (y <= bedrockTop) {
          mat = MaterialId.BEDROCK;
        } else if (y <= deepRockTop) {
          mat = hash2(x >> 1, (z >> 1) + y * 13, seed) > 0.85 ? MaterialId.ROCK : MaterialId.DEEP_ROCK;
        } else if (y <= rockTop) {
          if (isVolcanoSlope || isCraterInterior || (vDist < coneRadius * 0.88 && y > 18)) {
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
          if (isCraterInterior) {
            mat = vDist < craterRad * 0.42 ? MaterialId.ASH : MaterialId.VOLCANIC_ROCK;
          } else if (isVolcanoSlope) {
            mat = intH > 35 || nFine > 0.46 ? MaterialId.VOLCANIC_ROCK : MaterialId.ROCK;
          } else if (isShore) {
            mat = MaterialId.SAND;
          } else if (intH > 30) {
            mat = MaterialId.ROCK;
          } else {
            mat = hash2(x, z, seed + 555) > 0.86 ? MaterialId.FLOWER_GRASS : MaterialId.GRASS;
          }
        }
        world.set(x, y, z, mat, false);
      }

      if (isWaterBasin && targetWaterY > intH) {
        waterDepth[z * sizeX + x] = Math.max(0.28, targetWaterY - intH);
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

  // 2. Expanded organic village: 12 residential cottages, 2 storehouses, 1 barn (capacity ~56 for 32 villagers)
  const buildingSpecs: Array<{
    id: string;
    name: string;
    kind: 'cottage' | 'storehouse' | 'barn';
    nx: number;
    nz: number;
    w: number;
    d: number;
    cap: number;
    variant: number;
  }> = [
    // Inner village cluster around central square
    { id: 'bldg-storehouse-1', name: 'Central Storehouse', kind: 'storehouse', nx: 0.74, nz: 0.67, w: 7, d: 6, cap: 4, variant: 1 },
    { id: 'bldg-storehouse-2', name: 'Lakeside Granary', kind: 'storehouse', nx: 0.80, nz: 0.56, w: 6, d: 6, cap: 4, variant: 2 },
    { id: 'bldg-cottage-1', name: 'Alder Cottage', kind: 'cottage', nx: 0.66, nz: 0.63, w: 6, d: 5, cap: 4, variant: 0 },
    { id: 'bldg-cottage-2', name: 'Brookside Home', kind: 'cottage', nx: 0.71, nz: 0.59, w: 5, d: 6, cap: 4, variant: 1 },
    { id: 'bldg-cottage-3', name: 'Hearthstone Cottage', kind: 'cottage', nx: 0.81, nz: 0.65, w: 6, d: 5, cap: 4, variant: 2 },
    { id: 'bldg-cottage-4', name: 'Meadow Cottage', kind: 'cottage', nx: 0.68, nz: 0.72, w: 5, d: 5, cap: 4, variant: 0 },
    { id: 'bldg-cottage-5', name: 'Willow House', kind: 'cottage', nx: 0.75, nz: 0.75, w: 6, d: 5, cap: 4, variant: 1 },
    { id: 'bldg-cottage-6', name: 'Cedar Cottage', kind: 'cottage', nx: 0.84, nz: 0.72, w: 5, d: 6, cap: 4, variant: 2 },
    { id: 'bldg-cottage-7', name: 'Sunridge Cottage', kind: 'cottage', nx: 0.86, nz: 0.60, w: 6, d: 5, cap: 4, variant: 0 },
    { id: 'bldg-cottage-8', name: 'Bramble Home', kind: 'cottage', nx: 0.62, nz: 0.70, w: 5, d: 5, cap: 4, variant: 1 },
    { id: 'bldg-cottage-9', name: 'Orchard Cottage', kind: 'cottage', nx: 0.70, nz: 0.81, w: 6, d: 5, cap: 4, variant: 2 },
    { id: 'bldg-cottage-10', name: 'Linden Home', kind: 'cottage', nx: 0.79, nz: 0.81, w: 5, d: 5, cap: 4, variant: 0 },
    { id: 'bldg-cottage-11', name: 'Northbank Cottage', kind: 'cottage', nx: 0.77, nz: 0.49, w: 5, d: 5, cap: 4, variant: 1 },
    { id: 'bldg-cottage-12', name: 'Eastgate Home', kind: 'cottage', nx: 0.88, nz: 0.68, w: 5, d: 5, cap: 4, variant: 2 },
    { id: 'bldg-barn-1', name: 'South Field Barn', kind: 'barn', nx: 0.86, nz: 0.81, w: 6, d: 5, cap: 2, variant: 2 },
  ];

  for (const spec of buildingSpecs) {
    const bx = Math.max(8, Math.min(sizeX - spec.w - 8, nx2x(spec.nx)));
    const bz = Math.max(8, Math.min(sizeZ - spec.d - 8, nz2z(spec.nz)));

    let sumY = 0;
    let cnt = 0;
    let waterOverlap = false;
    for (let dx = 0; dx < spec.w; dx++) {
      for (let dz = 0; dz < spec.d; dz++) {
        if (waterDepth[(bz + dz) * sizeX + (bx + dx)] > 0.3) waterOverlap = true;
        sumY += world.getSurfaceHeight(bx + dx, bz + dz);
        cnt++;
      }
    }
    if (waterOverlap) continue;
    const baseY = Math.max(19, Math.round(sumY / cnt));

    // Gently level building pad
    for (let dx = -1; dx <= spec.w; dx++) {
      for (let dz = -1; dz <= spec.d; dz++) {
        const gx = bx + dx;
        const gz = bz + dz;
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
        originX: bx,
        originY: baseY,
        originZ: bz,
        width: spec.w,
        depth: spec.d,
        height: 7,
        variant: spec.variant,
      },
      1
    );

    const initialInv =
      spec.id === 'bldg-storehouse-1'
        ? { food: 78, wood: 26, stone: 14 }
        : spec.id === 'bldg-storehouse-2'
        ? { food: 54, wood: 16, stone: 10 }
        : spec.kind === 'barn'
        ? { food: 34, wood: 10, stone: 6 }
        : { food: 0, wood: 0, stone: 0 };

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
      centerX: bx + spec.w * 0.5,
      centerZ: bz + spec.d * 0.5,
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
      inventory: initialInv,
      reservedOut: { food: 0, wood: 0, stone: 0 },
      interactionPoints: [],
    });
    occupiedFootprints.push({ minX: bx - 1, minZ: bz - 1, maxX: bx + spec.w, maxZ: bz + spec.d });
  }

  // 3. Build 4 real voxel timber bridges spanning multiple river & creek crossings!
  const buildBridge = (
    id: string,
    name: string,
    nx1: number,
    nz1: number,
    nx2: number,
    nz2: number,
    width: number
  ) => {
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
        // Ensure continuous double-wide deck support without double-counting overlapping voxels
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
      inventory: { food: 0, wood: 0, stone: 0 },
      reservedOut: { food: 0, wood: 0, stone: 0 },
      interactionPoints: [],
    });
    occupiedFootprints.push({ minX: minX - 1, minZ: minZ - 1, maxX: maxX + 1, maxZ: maxZ + 1 });
  };

  buildBridge('bldg-bridge-1', 'Old Mill Bridge', 0.46, 0.58, 0.55, 0.61, 4);
  buildBridge('bldg-bridge-2', 'North Creek Crossing', 0.48, 0.30, 0.51, 0.40, 4);
  buildBridge('bldg-bridge-3', 'East Brook Span', 0.66, 0.50, 0.72, 0.57, 4);
  buildBridge('bldg-bridge-4', 'South Reed Bridge', 0.41, 0.83, 0.52, 0.85, 4);

  // 4. Five cultivated farm plots separated cleanly from core cottages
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
      inventory: { food: 0, wood: 0, stone: 0 },
      reservedOut: { food: 0, wood: 0, stone: 0 },
      interactionPoints: [],
      farm: {
        stage: f.id === 'bldg-farm-1' || f.id === 'bldg-farm-2' ? 'mature' : 'growing',
        growthProgress: f.id === 'bldg-farm-1' || f.id === 'bldg-farm-2' ? 1.0 : 0.62,
        yieldReady: f.id === 'bldg-farm-1' || f.id === 'bldg-farm-2' ? 16 : 0,
        moisture: 0.78,
        tendedBonus: 0,
      },
    });
    occupiedFootprints.push({ minX: fx0 - 1, minZ: fz0 - 1, maxX: fx0 + f.w, maxZ: fz0 + f.d });
  }

  // 5. Winding dirt road network linking cottages, storehouses, bridges, farms & refuges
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
  paintPath(0.67, 0.65, 0.55, 0.61); // To Old Mill Bridge
  paintPath(0.46, 0.58, 0.34, 0.64); // West meadow trail
  paintPath(0.46, 0.58, 0.50, 0.40); // Northbound trail to North Creek Crossing
  paintPath(0.72, 0.57, 0.79, 0.50); // Over East Brook Span toward lake shore
  paintPath(0.62, 0.75, 0.52, 0.85); // Southbound to South Reed Bridge
  paintPath(0.41, 0.83, 0.24, 0.79); // Toward SW Green Knoll refuge

  // 6. Clustered natural multi-species forests (~155 trees across clearings & foothills)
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
      // Tall alpine pine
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
      // Broad meadow oak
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
      // Slender birch / cypress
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

  for (let attempt = 0; attempt < 640 && treePositions.length < 155; attempt++) {
    const tx = rng.int(6, sizeX - 7);
    const tz = rng.int(6, sizeZ - 7);
    if (waterDepth[tz * sizeX + tx] > 0.05) continue;
    if (isOccupied(tx, tz, 4)) continue;

    // Keep crater bowl & village plaza open
    const dVolc = Math.hypot(tx - craterX, tz - craterZ);
    if (dVolc < sizeX * 0.16) continue;
    const dVill = Math.hypot(tx - villageCenterX, tz - villageCenterZ);
    if (dVill < sizeX * 0.13 && rng.chance(0.88)) continue;

    const cluster = fbm2D(tx * 0.042, tz * 0.042, seed + 301, 2);
    if (cluster < 0.44 && rng.chance(0.8)) continue;

    let tooClose = false;
    for (const p of treePositions) {
      if (Math.hypot(p.x - tx, p.z - tz) < 5.4) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;

    const kind = dVolc < sizeX * 0.28 || tz < sizeZ * 0.24 ? 0 : rng.chance(0.55) ? 1 : 2;
    plantTree(tx, tz, kind);
  }

  // 7. Grounded props (village lanterns, crates, barrels, shoreline reeds, mountain rocks)
  const propAnchors: GeneratedWorldResult['propAnchors'] = [];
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
    craterCenter: { x: craterX, y: craterFloorY, z: craterZ },
    springSource: { x: springX, z: springZ },
    villageCenter: { x: villageCenterX, z: villageCenterZ },
    maxTerrainY,
    structures,
    initialWaterDepth: waterDepth,
    treeAnchors,
    propAnchors,
  };
}
