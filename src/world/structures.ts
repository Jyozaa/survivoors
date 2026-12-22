import type { EraId, ResourceKind, StructureData, StructureKind } from '@/core/types';
import { isBuildingMaterial, MaterialId } from './materials';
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

export interface StructureBlueprintSpec {
  kind: StructureKind;
  label: string;
  era: EraId;
  family:
    | 'housing'
    | 'agriculture'
    | 'storage'
    | 'production'
    | 'energy'
    | 'water'
    | 'health'
    | 'education'
    | 'transport';
  width: number;
  depth: number;
  height: number;
  shelterCapacity: number;
  woodCost: number;
  stoneCost: number;
  extraKind?: ResourceKind;
  extraCost?: number;
  workRequired: number;
  powerDemand: number;
  powerOutput: number;
  waterOutput: number;
}

export const STRUCTURE_SPECS: Record<StructureKind, StructureBlueprintSpec> = {
  camp: {
    kind: 'camp',
    label: 'Primitive Lean-To',
    era: 'founding',
    family: 'housing',
    width: 4,
    depth: 4,
    height: 4,
    shelterCapacity: 6,
    woodCost: 5,
    stoneCost: 2,
    workRequired: 2,
    powerDemand: 0,
    powerOutput: 0,
    waterOutput: 0,
  },
  hut: {
    kind: 'hut',
    label: 'Timber & Thatch Hut',
    era: 'founding',
    family: 'housing',
    width: 4,
    depth: 4,
    height: 5,
    shelterCapacity: 5,
    woodCost: 6,
    stoneCost: 2,
    workRequired: 2,
    powerDemand: 0,
    powerOutput: 0,
    waterOutput: 0,
  },
  cottage: {
    kind: 'cottage',
    label: 'Timber Homestead',
    era: 'agricultural',
    family: 'housing',
    width: 5,
    depth: 5,
    height: 7,
    shelterCapacity: 7,
    woodCost: 7,
    stoneCost: 4,
    workRequired: 3,
    powerDemand: 0,
    powerOutput: 0,
    waterOutput: 0,
  },
  stone_house: {
    kind: 'stone_house',
    label: 'Masonry Townhouse',
    era: 'settlements',
    family: 'housing',
    width: 5,
    depth: 5,
    height: 8,
    shelterCapacity: 11,
    woodCost: 5,
    stoneCost: 7,
    extraKind: 'bricks',
    extraCost: 3,
    workRequired: 3,
    powerDemand: 0,
    powerOutput: 0,
    waterOutput: 0,
  },
  manor: {
    kind: 'manor',
    label: 'Guild Manor House',
    era: 'kingdoms',
    family: 'housing',
    width: 6,
    depth: 6,
    height: 9,
    shelterCapacity: 18,
    woodCost: 6,
    stoneCost: 8,
    extraKind: 'bricks',
    extraCost: 5,
    workRequired: 4,
    powerDemand: 0,
    powerOutput: 0,
    waterOutput: 0,
  },
  tenement: {
    kind: 'tenement',
    label: 'Brick Residential Block',
    era: 'industrial',
    family: 'housing',
    width: 6,
    depth: 6,
    height: 11,
    shelterCapacity: 28,
    woodCost: 4,
    stoneCost: 6,
    extraKind: 'bricks',
    extraCost: 7,
    workRequired: 4,
    powerDemand: 1,
    powerOutput: 0,
    waterOutput: 0,
  },
  apartment: {
    kind: 'apartment',
    label: 'Modern Apartment Tower',
    era: 'modern',
    family: 'housing',
    width: 6,
    depth: 6,
    height: 14,
    shelterCapacity: 46,
    woodCost: 3,
    stoneCost: 8,
    extraKind: 'metal',
    extraCost: 6,
    workRequired: 5,
    powerDemand: 4,
    powerOutput: 0,
    waterOutput: 0,
  },
  arcology: {
    kind: 'arcology',
    label: 'Sustainable Eco-Tower',
    era: 'tomorrow',
    family: 'housing',
    width: 7,
    depth: 7,
    height: 17,
    shelterCapacity: 76,
    woodCost: 3,
    stoneCost: 8,
    extraKind: 'electronics',
    extraCost: 5,
    workRequired: 6,
    powerDemand: 5,
    powerOutput: 4, // Integrated solar roof
    waterOutput: 8,
  },
  farm: {
    kind: 'farm',
    label: 'Cultivated Farmland',
    era: 'agricultural',
    family: 'agriculture',
    width: 7,
    depth: 6,
    height: 2,
    shelterCapacity: 0,
    woodCost: 3,
    stoneCost: 1,
    workRequired: 2,
    powerDemand: 0,
    powerOutput: 0,
    waterOutput: 0,
  },
  vertical_farm: {
    kind: 'vertical_farm',
    label: 'Hydroponic Vertical Farm',
    era: 'tomorrow',
    family: 'agriculture',
    width: 5,
    depth: 5,
    height: 11,
    shelterCapacity: 0,
    woodCost: 2,
    stoneCost: 6,
    extraKind: 'electronics',
    extraCost: 4,
    workRequired: 4,
    powerDemand: 4,
    powerOutput: 0,
    waterOutput: 0,
  },
  granary: {
    kind: 'granary',
    label: 'Pottery Granary',
    era: 'agricultural',
    family: 'storage',
    width: 5,
    depth: 5,
    height: 6,
    shelterCapacity: 0,
    woodCost: 6,
    stoneCost: 4,
    workRequired: 3,
    powerDemand: 0,
    powerOutput: 0,
    waterOutput: 0,
  },
  storehouse: {
    kind: 'storehouse',
    label: 'Stone Storehouse',
    era: 'settlements',
    family: 'storage',
    width: 6,
    depth: 5,
    height: 7,
    shelterCapacity: 0,
    woodCost: 6,
    stoneCost: 6,
    workRequired: 3,
    powerDemand: 0,
    powerOutput: 0,
    waterOutput: 0,
  },
  barn: {
    kind: 'barn',
    label: 'Harvest Barn',
    era: 'agricultural',
    family: 'storage',
    width: 6,
    depth: 5,
    height: 6,
    shelterCapacity: 0,
    woodCost: 7,
    stoneCost: 3,
    workRequired: 3,
    powerDemand: 0,
    powerOutput: 0,
    waterOutput: 0,
  },
  warehouse: {
    kind: 'warehouse',
    label: 'Logistics Warehouse',
    era: 'industrial',
    family: 'storage',
    width: 7,
    depth: 6,
    height: 8,
    shelterCapacity: 0,
    woodCost: 5,
    stoneCost: 7,
    extraKind: 'bricks',
    extraCost: 5,
    workRequired: 4,
    powerDemand: 1,
    powerOutput: 0,
    waterOutput: 0,
  },
  workshop: {
    kind: 'workshop',
    label: 'Artisan Workshop & Kiln',
    era: 'settlements',
    family: 'production',
    width: 5,
    depth: 5,
    height: 7,
    shelterCapacity: 0,
    woodCost: 6,
    stoneCost: 5,
    workRequired: 3,
    powerDemand: 0,
    powerOutput: 0,
    waterOutput: 0,
  },
  smithy: {
    kind: 'smithy',
    label: 'Foundry & Smithy',
    era: 'settlements',
    family: 'production',
    width: 5,
    depth: 5,
    height: 7,
    shelterCapacity: 0,
    woodCost: 5,
    stoneCost: 7,
    workRequired: 3,
    powerDemand: 0,
    powerOutput: 0,
    waterOutput: 0,
  },
  mine: {
    kind: 'mine',
    label: 'Mineral Shaft & Headframe',
    era: 'kingdoms',
    family: 'production',
    width: 5,
    depth: 5,
    height: 7,
    shelterCapacity: 0,
    woodCost: 6,
    stoneCost: 5,
    extraKind: 'metal',
    extraCost: 2,
    workRequired: 3,
    powerDemand: 0,
    powerOutput: 0,
    waterOutput: 0,
  },
  factory: {
    kind: 'factory',
    label: 'Manufactory & Fab',
    era: 'industrial',
    family: 'production',
    width: 7,
    depth: 6,
    height: 10,
    shelterCapacity: 0,
    woodCost: 4,
    stoneCost: 7,
    extraKind: 'metal',
    extraCost: 5,
    workRequired: 4,
    powerDemand: 4,
    powerOutput: 0,
    waterOutput: 0,
  },
  watermill: {
    kind: 'watermill',
    label: 'Mechanical Watermill',
    era: 'kingdoms',
    family: 'energy',
    width: 5,
    depth: 5,
    height: 7,
    shelterCapacity: 0,
    woodCost: 7,
    stoneCost: 6,
    workRequired: 3,
    powerDemand: 0,
    powerOutput: 7,
    waterOutput: 4,
  },
  power_plant: {
    kind: 'power_plant',
    label: 'Steam & Turbine Station',
    era: 'industrial',
    family: 'energy',
    width: 7,
    depth: 6,
    height: 11,
    shelterCapacity: 0,
    woodCost: 3,
    stoneCost: 8,
    extraKind: 'metal',
    extraCost: 5,
    workRequired: 4,
    powerDemand: 0,
    powerOutput: 24,
    waterOutput: 0,
  },
  solar_spire: {
    kind: 'solar_spire',
    label: 'Solar & Wind Spire',
    era: 'tomorrow',
    family: 'energy',
    width: 5,
    depth: 5,
    height: 11,
    shelterCapacity: 0,
    woodCost: 2,
    stoneCost: 5,
    extraKind: 'electronics',
    extraCost: 4,
    workRequired: 4,
    powerDemand: 0,
    powerOutput: 38,
    waterOutput: 0,
  },
  well: {
    kind: 'well',
    label: 'Stone Well',
    era: 'agricultural',
    family: 'water',
    width: 3,
    depth: 3,
    height: 4,
    shelterCapacity: 0,
    woodCost: 3,
    stoneCost: 4,
    workRequired: 2,
    powerDemand: 0,
    powerOutput: 0,
    waterOutput: 18,
  },
  water_treatment: {
    kind: 'water_treatment',
    label: 'Water Purification Plant',
    era: 'modern',
    family: 'water',
    width: 6,
    depth: 5,
    height: 7,
    shelterCapacity: 0,
    woodCost: 2,
    stoneCost: 7,
    extraKind: 'machinery',
    extraCost: 4,
    workRequired: 4,
    powerDemand: 3,
    powerOutput: 0,
    waterOutput: 75,
  },
  clinic: {
    kind: 'clinic',
    label: 'Apothecary & Bathhouse',
    era: 'kingdoms',
    family: 'health',
    width: 5,
    depth: 5,
    height: 7,
    shelterCapacity: 0,
    woodCost: 5,
    stoneCost: 6,
    workRequired: 3,
    powerDemand: 0,
    powerOutput: 0,
    waterOutput: 0,
  },
  hospital: {
    kind: 'hospital',
    label: 'Medical Center',
    era: 'modern',
    family: 'health',
    width: 6,
    depth: 6,
    height: 10,
    shelterCapacity: 0,
    woodCost: 3,
    stoneCost: 8,
    extraKind: 'electronics',
    extraCost: 3,
    workRequired: 4,
    powerDemand: 4,
    powerOutput: 0,
    waterOutput: 0,
  },
  school: {
    kind: 'school',
    label: 'Academy & Schoolhouse',
    era: 'kingdoms',
    family: 'education',
    width: 5,
    depth: 5,
    height: 7,
    shelterCapacity: 0,
    woodCost: 6,
    stoneCost: 6,
    workRequired: 3,
    powerDemand: 0,
    powerOutput: 0,
    waterOutput: 0,
  },
  library: {
    kind: 'library',
    label: 'Archive & Library',
    era: 'settlements',
    family: 'education',
    width: 5,
    depth: 5,
    height: 7,
    shelterCapacity: 0,
    woodCost: 6,
    stoneCost: 6,
    workRequired: 3,
    powerDemand: 0,
    powerOutput: 0,
    waterOutput: 0,
  },
  university: {
    kind: 'university',
    label: 'University & Research Dome',
    era: 'modern',
    family: 'education',
    width: 7,
    depth: 6,
    height: 10,
    shelterCapacity: 0,
    woodCost: 3,
    stoneCost: 8,
    extraKind: 'electronics',
    extraCost: 4,
    workRequired: 5,
    powerDemand: 4,
    powerOutput: 0,
    waterOutput: 0,
  },
  transit_hub: {
    kind: 'transit_hub',
    label: 'Transit & Rail Station',
    era: 'industrial',
    family: 'transport',
    width: 7,
    depth: 5,
    height: 7,
    shelterCapacity: 0,
    woodCost: 4,
    stoneCost: 6,
    extraKind: 'metal',
    extraCost: 4,
    workRequired: 4,
    powerDemand: 2,
    powerOutput: 0,
    waterOutput: 0,
  },
  bridge: {
    kind: 'bridge',
    label: 'River Crossing Bridge',
    era: 'founding',
    family: 'transport',
    width: 4,
    depth: 10,
    height: 4,
    shelterCapacity: 0,
    woodCost: 8,
    stoneCost: 2,
    workRequired: 3,
    powerDemand: 0,
    powerOutput: 0,
    waterOutput: 0,
  },
};

/**
 * Places any structure from Era I (Founding) through Era VII (Age of Tomorrow)
 * progressively into VoxelWorld at `progress` (0..1).
 * Every voxel placed is 100% destructible and materially authentic!
 */
export function buildStructureVoxels(
  world: VoxelWorld,
  fp: StructureFootprint,
  progress = 1
): { placed: number; minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number } {
  const { originX: ox, originY: oy, originZ: oz, width: w, depth: d, kind, variant } = fp;
  let minX = ox;
  let minY = oy;
  let minZ = oz;
  let maxX = ox + w - 1;
  let maxY = oy + 2;
  let maxZ = oz + d - 1;

  const setVox = (x: number, y: number, z: number, mat: MaterialId) => {
    if (world.inBounds(x, y, z)) {
      world.set(x, y, z, mat, true);
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
  };

  const fillFoundationPiers = (mat: MaterialId) => {
    for (let dx = 0; dx < w; dx++) {
      for (let dz = 0; dz < d; dz++) {
        for (let fy = oy - 3; fy < oy; fy++) {
          if (fy >= 1 && world.get(ox + dx, fy, oz + dz) === MaterialId.AIR) {
            world.set(ox + dx, fy, oz + dz, mat, true);
          }
        }
      }
    }
  };

  const countPlacedInBounds = (): number => {
    let c = 0;
    for (let y = minY; y <= maxY; y++) {
      for (let z = minZ; z <= maxZ; z++) {
        for (let x = minX; x <= maxX; x++) {
          const m = world.get(x, y, z);
          if (kind === 'farm') {
            if (m === MaterialId.FARM) c++;
          } else if (
            isBuildingMaterial(m) ||
            ((kind === 'arcology' || kind === 'vertical_farm') && m === MaterialId.FOLIAGE)
          ) {
            c++;
          }
        }
      }
    }
    return Math.max(1, c);
  };

  // --- 1. Cultivated Farmland ---
  if (kind === 'farm') {
    const rows = Math.max(1, Math.round(d * Math.min(1, progress)));
    for (let dz = 0; dz < rows; dz++) {
      for (let dx = 0; dx < w; dx++) {
        const fx = ox + dx;
        const fz = oz + dz;
        if (!world.inBounds(fx, oy, fz)) continue;
        const surfY = Math.max(6, world.getGroundHeight(fx, fz) - 1);
        setVox(fx, surfY, fz, MaterialId.FARM);
      }
    }
    maxY = Math.max(maxY, minY + 1);
    return { placed: countPlacedInBounds(), minX, minY, minZ, maxX, maxY, maxZ };
  }

  // --- 2. Stone Well ---
  if (kind === 'well') {
    fillFoundationPiers(MaterialId.BUILDING_STONE);
    for (let dx = 0; dx < w; dx++) {
      for (let dz = 0; dz < d; dz++) {
        setVox(ox + dx, oy, oz + dz, MaterialId.BUILDING_STONE);
        const rim = dx === 0 || dx === w - 1 || dz === 0 || dz === d - 1;
        if (progress >= 0.4 && rim) {
          setVox(ox + dx, oy + 1, oz + dz, MaterialId.BUILDING_STONE);
        }
      }
    }
    if (progress >= 0.8) {
      setVox(ox, oy + 2, oz + 1, MaterialId.TIMBER);
      setVox(ox + w - 1, oy + 2, oz + 1, MaterialId.TIMBER);
      for (let dx = 0; dx < w; dx++) {
        setVox(ox + dx, oy + 3, oz + 1, MaterialId.THATCH);
      }
    }
    return { placed: countPlacedInBounds(), minX, minY, minZ, maxX, maxY, maxZ };
  }

  // --- 3. Founding Camp / Timber & Thatch Hut ---
  if (kind === 'camp' || kind === 'hut') {
    fillFoundationPiers(MaterialId.SOIL);
    for (let dx = 0; dx < w; dx++) {
      for (let dz = 0; dz < d; dz++) {
        setVox(ox + dx, oy, oz + dz, MaterialId.TIMBER);
      }
    }
    if (progress >= 0.36) {
      for (let y = 1; y <= 2; y++) {
        for (let dx = 0; dx < w; dx++) {
          for (let dz = 0; dz < d; dz++) {
            const isEdge = dx === 0 || dx === w - 1 || dz === 0 || dz === d - 1;
            if (!isEdge) continue;
            // Open front hearth entrance on south side (+Z)
            if (dz === d - 1 && dx >= 1 && dx <= w - 2) continue;
            const mat = kind === 'camp' && y === 2 && dx > 0 && dx < w - 1 ? MaterialId.THATCH : MaterialId.TIMBER;
            setVox(ox + dx, oy + y, oz + dz, mat);
          }
        }
      }
    }
    if (progress >= 0.75) {
      for (let dx = 0; dx < w; dx++) {
        for (let dz = 0; dz < d; dz++) {
          setVox(ox + dx, oy + 3, oz + dz, MaterialId.THATCH);
        }
      }
      if (kind === 'hut' && progress >= 0.95) {
        for (let dx = 1; dx < w - 1; dx++) {
          for (let dz = 1; dz < d - 1; dz++) {
            setVox(ox + dx, oy + 4, oz + dz, MaterialId.THATCH);
          }
        }
      }
    }
    return { placed: countPlacedInBounds(), minX, minY, minZ, maxX, maxY, maxZ };
  }

  // --- 4. Mineral Mine Shaft & Headframe ---
  if (kind === 'mine') {
    fillFoundationPiers(MaterialId.BUILDING_STONE);
    for (let dx = 0; dx < w; dx++) {
      for (let dz = 0; dz < d; dz++) {
        const isPit = dx >= 1 && dx <= w - 2 && dz >= 1 && dz <= d - 2;
        setVox(ox + dx, oy, oz + dz, isPit ? MaterialId.IRON_BLOCK : MaterialId.BUILDING_STONE);
      }
    }
    if (progress >= 0.36) {
      const hMax = progress >= 0.75 ? 4 : 2;
      for (let y = 1; y <= hMax; y++) {
        setVox(ox + 1, oy + y, oz + 1, MaterialId.TIMBER);
        setVox(ox + w - 2, oy + y, oz + 1, MaterialId.TIMBER);
        setVox(ox + 1, oy + y, oz + d - 2, MaterialId.TIMBER);
        setVox(ox + w - 2, oy + y, oz + d - 2, MaterialId.TIMBER);
      }
    }
    if (progress >= 0.8) {
      for (let dx = 1; dx <= w - 2; dx++) {
        setVox(ox + dx, oy + 5, oz + 1, MaterialId.IRON_BLOCK);
        setVox(ox + dx, oy + 5, oz + d - 2, MaterialId.IRON_BLOCK);
      }
      setVox(ox + Math.floor(w / 2), oy + 6, oz + Math.floor(d / 2), MaterialId.IRON_BLOCK);
    }
    return { placed: countPlacedInBounds(), minX, minY, minZ, maxX, maxY, maxZ };
  }

  // --- 5. Age of Tomorrow: Solar & Wind Spire ---
  if (kind === 'solar_spire') {
    fillFoundationPiers(MaterialId.CONCRETE);
    for (let dx = 0; dx < w; dx++) {
      for (let dz = 0; dz < d; dz++) {
        setVox(ox + dx, oy, oz + dz, MaterialId.FUTURE_COMPOSITE);
      }
    }
    const cx = ox + Math.floor(w / 2);
    const cz = oz + Math.floor(d / 2);
    if (progress >= 0.34) {
      const mastH = Math.max(2, Math.round(8 * Math.min(1, (progress - 0.34) / 0.45)));
      for (let y = 1; y <= mastH; y++) {
        setVox(cx, oy + y, cz, MaterialId.FUTURE_COMPOSITE);
        if (y === 2 || y === 5) {
          setVox(cx - 1, oy + y, cz, MaterialId.SOLAR_GLASS);
          setVox(cx + 1, oy + y, cz, MaterialId.SOLAR_GLASS);
        }
      }
    }
    if (progress >= 0.78) {
      // Sweeping angled solar collector wings + clean turbine crown
      for (let dx = -2; dx <= 2; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          const wingY = oy + 6 + (dx < 0 ? 0 : dx > 0 ? 1 : 0);
          setVox(cx + dx, wingY, cz + dz, MaterialId.SOLAR_GLASS);
        }
      }
      setVox(cx, oy + 9, cz, MaterialId.FUTURE_COMPOSITE);
      setVox(cx, oy + 10, cz, MaterialId.GLASS);
    }
    return { placed: countPlacedInBounds(), minX, minY, minZ, maxX, maxY, maxZ };
  }

  // --- 6. Age of Tomorrow: Hydroponic Vertical Farm ---
  if (kind === 'vertical_farm') {
    fillFoundationPiers(MaterialId.CONCRETE);
    for (let dx = 0; dx < w; dx++) {
      for (let dz = 0; dz < d; dz++) {
        setVox(ox + dx, oy, oz + dz, MaterialId.FUTURE_COMPOSITE);
      }
    }
    if (progress >= 0.34) {
      const towerH = Math.max(2, Math.round(8 * Math.min(1, (progress - 0.34) / 0.46)));
      for (let y = 1; y <= towerH; y++) {
        for (let dx = 0; dx < w; dx++) {
          for (let dz = 0; dz < d; dz++) {
            const isCorner = (dx === 0 || dx === w - 1) && (dz === 0 || dz === d - 1);
            const isEdge = dx === 0 || dx === w - 1 || dz === 0 || dz === d - 1;
            if (isCorner) {
              setVox(ox + dx, oy + y, oz + dz, MaterialId.FUTURE_COMPOSITE);
            } else if (isEdge) {
              if (dz === d - 1 && dx === Math.floor(w / 2) && y <= 2) continue;
              setVox(ox + dx, oy + y, oz + dz, y % 3 === 0 ? MaterialId.FUTURE_COMPOSITE : MaterialId.GLASS);
            } else if (y % 2 === 1) {
              // Lush illuminated indoor hydroponic crop tiers!
              setVox(ox + dx, oy + y, oz + dz, MaterialId.FOLIAGE);
            }
          }
        }
      }
    }
    if (progress >= 0.82) {
      for (let dx = 0; dx < w; dx++) {
        for (let dz = 0; dz < d; dz++) {
          setVox(ox + dx, oy + 9, oz + dz, MaterialId.SOLAR_GLASS);
        }
      }
    }
    return { placed: countPlacedInBounds(), minX, minY, minZ, maxX, maxY, maxZ };
  }

  // --- 7. Modern & Tomorrow High-Density Towers (Apartment & Sustainable Eco-Tower Arcology) ---
  if (kind === 'apartment' || kind === 'arcology') {
    const isTomorrow = kind === 'arcology';
    const totalWallH = isTomorrow ? 14 : 11;
    const frameMat = isTomorrow ? MaterialId.FUTURE_COMPOSITE : MaterialId.CONCRETE;

    fillFoundationPiers(MaterialId.CONCRETE);
    for (let dx = 0; dx < w; dx++) {
      for (let dz = 0; dz < d; dz++) {
        setVox(ox + dx, oy, oz + dz, frameMat);
      }
    }

    if (progress >= 0.32) {
      const builtH = Math.max(2, Math.round(totalWallH * Math.min(1, (progress - 0.32) / 0.48)));
      for (let y = 1; y <= builtH; y++) {
        // Taper upper floors of Eco-Tower gracefully for an iconic hopeful silhouette!
        const inset = isTomorrow && y >= 10 ? 1 : 0;
        for (let dx = inset; dx < w - inset; dx++) {
          for (let dz = inset; dz < d - inset; dz++) {
            const isEdge = dx === inset || dx === w - 1 - inset || dz === inset || dz === d - 1 - inset;
            if (!isEdge) continue;
            // Lobby entrance
            if (y <= 2 && dz === d - 1 && dx === Math.floor(w / 2)) continue;

            const isCorner =
              (dx === inset || dx === w - 1 - inset) && (dz === inset || dz === d - 1 - inset);
            const isFloorSlab = y % 3 === 0;
            const mat = isCorner || isFloorSlab ? frameMat : MaterialId.GLASS;
            setVox(ox + dx, oy + y, oz + dz, mat);
          }
        }
        // Living green sky-garden terrace at setback level y === 10 on Eco-Towers!
        if (isTomorrow && y === 10) {
          for (let dx = 0; dx < w; dx++) {
            for (let dz = 0; dz < d; dz++) {
              const onTerraceRim = dx === 0 || dx === w - 1 || dz === 0 || dz === d - 1;
              if (onTerraceRim) {
                setVox(ox + dx, oy + y, oz + dz, MaterialId.FOLIAGE);
              }
            }
          }
        }
      }
    }

    if (progress >= 0.82) {
      const inset = isTomorrow ? 1 : 0;
      const topY = oy + totalWallH + 1;
      for (let dx = inset; dx < w - inset; dx++) {
        for (let dz = inset; dz < d - inset; dz++) {
          setVox(ox + dx, topY, oz + dz, isTomorrow ? MaterialId.SOLAR_GLASS : MaterialId.CONCRETE);
        }
      }
      if (isTomorrow && progress >= 0.95) {
        // Crown garden & clean solar spire beacon
        setVox(ox + Math.floor(w / 2), topY + 1, oz + Math.floor(d / 2), MaterialId.FUTURE_COMPOSITE);
        setVox(ox + Math.floor(w / 2), topY + 2, oz + Math.floor(d / 2), MaterialId.SOLAR_GLASS);
      }
    }

    return { placed: countPlacedInBounds(), minX, minY, minZ, maxX, maxY, maxZ };
  }

  // --- 8. Industrial, Modern Civic & Classical/Agricultural Buildings ---
  const isIndustrial =
    kind === 'tenement' ||
    kind === 'factory' ||
    kind === 'power_plant' ||
    kind === 'warehouse' ||
    kind === 'transit_hub';
  const isModernCivic = kind === 'hospital' || kind === 'university' || kind === 'water_treatment';
  const isMasonryEra =
    kind === 'stone_house' ||
    kind === 'manor' ||
    kind === 'smithy' ||
    kind === 'school' ||
    kind === 'library' ||
    kind === 'clinic' ||
    kind === 'storehouse' ||
    kind === 'watermill';

  const wallH =
    kind === 'tenement'
      ? 8
      : kind === 'hospital' || kind === 'university'
      ? 7
      : kind === 'manor' || kind === 'factory' || kind === 'power_plant'
      ? 6
      : kind === 'stone_house' || kind === 'warehouse'
      ? 5
      : kind === 'storehouse' || kind === 'watermill' || kind === 'school' || kind === 'library'
      ? 4
      : 3;

  const baseMat = isModernCivic
    ? MaterialId.CONCRETE
    : isIndustrial
    ? MaterialId.BRICK
    : MaterialId.BUILDING_STONE;

  fillFoundationPiers(baseMat);
  for (let dx = 0; dx < w; dx++) {
    for (let dz = 0; dz < d; dz++) {
      setVox(ox + dx, oy, oz + dz, baseMat);
    }
  }

  if (progress >= 0.33) {
    const wallFrac = Math.min(1, (progress - 0.33) / 0.40);
    const maxWallY = Math.max(1, Math.round(wallH * wallFrac));
    const doorSide = variant % 2;
    const doorPos = Math.floor((doorSide === 0 ? w : d) / 2);

    for (let y = 1; y <= maxWallY; y++) {
      for (let dx = 0; dx < w; dx++) {
        for (let dz = 0; dz < d; dz++) {
          const isEdge = dx === 0 || dx === w - 1 || dz === 0 || dz === d - 1;
          if (!isEdge) continue;

          if (doorSide === 0 && dz === d - 1 && dx === doorPos && y <= 2) continue;
          if (doorSide === 1 && dx === 0 && dz === doorPos && y <= 2) continue;

          // Windows: open air in early eras, architectural GLASS in industrial/modern!
          const isWindowPos =
            y >= 2 &&
            y % 2 === 0 &&
            (((dz === 0 || dz === d - 1) && dx % 2 === 1 && !(doorSide === 0 && dz === d - 1 && dx === doorPos)) ||
              ((dx === 0 || dx === w - 1) && dz % 2 === 1 && !(doorSide === 1 && dx === 0 && dz === doorPos)));

          if (isWindowPos) {
            if (isModernCivic || isIndustrial) {
              setVox(ox + dx, oy + y, oz + dz, MaterialId.GLASS);
            }
            continue;
          }

          const isCorner = (dx === 0 || dx === w - 1) && (dz === 0 || dz === d - 1);
          let mat: MaterialId;
          if (isModernCivic) {
            mat = kind === 'hospital' && y === wallH - 1 && dx === Math.floor(w / 2)
              ? MaterialId.BRICK // Red medical emblem accent!
              : MaterialId.CONCRETE;
          } else if (isIndustrial) {
            mat = isCorner || y === wallH ? MaterialId.IRON_BLOCK : MaterialId.BRICK;
          } else if (isMasonryEra) {
            mat = isCorner && kind !== 'smithy' ? MaterialId.TIMBER : y === 1 ? MaterialId.BUILDING_STONE : kind === 'manor' && y >= 4 ? MaterialId.TIMBER : MaterialId.BUILDING_STONE;
          } else {
            mat = isCorner ? MaterialId.TIMBER : y === 1 && kind !== 'barn' ? MaterialId.BUILDING_STONE : MaterialId.TIMBER;
          }
          setVox(ox + dx, oy + y, oz + dz, mat);
        }
      }
    }

    // Watermill side paddle-wheel feature
    if (kind === 'watermill' && progress >= 0.6) {
      const wx = ox - 1;
      for (let dz = 1; dz <= d - 2; dz++) {
        for (let wy = 1; wy <= 3; wy++) {
          setVox(wx, oy + wy, oz + dz, MaterialId.BRIDGE_WOOD);
        }
      }
    }
  }

  // Stage 3 (0.73..1.0): Era-specific roofs, domes, sawtooth skylights & smokestacks!
  if (progress >= 0.73) {
    if (isModernCivic) {
      // Flat concrete roof + research dome (university) or helipad/cross (hospital) or basin (water_treatment)
      const topY = oy + wallH + 1;
      for (let dx = 0; dx < w; dx++) {
        for (let dz = 0; dz < d; dz++) {
          const mat =
            kind === 'water_treatment' && dx >= 1 && dx <= w - 2 && dz >= 1 && dz <= d - 2
              ? MaterialId.GLASS
              : MaterialId.CONCRETE;
          setVox(ox + dx, topY, oz + dz, mat);
        }
      }
      if (kind === 'university' && progress >= 0.92) {
        for (let dx = 1; dx <= w - 2; dx++) {
          for (let dz = 1; dz <= d - 2; dz++) {
            setVox(ox + dx, topY + 1, oz + dz, MaterialId.GLASS);
          }
        }
        setVox(ox + Math.floor(w / 2), topY + 2, oz + Math.floor(d / 2), MaterialId.FUTURE_COMPOSITE);
      }
    } else if (isIndustrial) {
      // Sawtooth / flat iron-framed industrial roof + tall brick smokestacks on factory & power_plant
      const topY = oy + wallH + 1;
      for (let dx = 0; dx < w; dx++) {
        for (let dz = 0; dz < d; dz++) {
          const ridge = (kind === 'factory' || kind === 'warehouse') && dx % 2 === 0;
          setVox(ox + dx, topY, oz + dz, MaterialId.IRON_BLOCK);
          if (ridge && progress >= 0.88) {
            setVox(ox + dx, topY + 1, oz + dz, dz % 2 === 0 ? MaterialId.IRON_BLOCK : MaterialId.GLASS);
          }
        }
      }
      if ((kind === 'factory' || kind === 'power_plant') && progress >= 0.9) {
        const stackH = kind === 'power_plant' ? 4 : 3;
        for (let sy = 1; sy <= stackH; sy++) {
          setVox(ox + 1, topY + sy, oz + 1, MaterialId.BRICK);
          if (kind === 'power_plant') {
            setVox(ox + w - 2, topY + sy, oz + 1, MaterialId.BRICK);
          }
        }
      }
    } else {
      // Pitched gable roof (THATCH in Agricultural cottages/granaries, terracotta ROOF in Settlements/Kingdoms)
      const roofMat =
        kind === 'cottage' || kind === 'granary' || kind === 'barn'
          ? variant % 2 === 0
            ? MaterialId.THATCH
            : MaterialId.ROOF
          : MaterialId.ROOF;
      const roofH = Math.ceil(Math.min(w, d) / 2);
      const roofFrac = Math.min(1, (progress - 0.73) / 0.27);
      const layers = Math.max(1, Math.round(roofH * roofFrac));
      const ridgeAlongX = w >= d;

      for (let ry = 0; ry < layers; ry++) {
        const y = oy + wallH + 1 + ry;
        for (let dx = -1; dx <= w; dx++) {
          for (let dz = -1; dz <= d; dz++) {
            if (ridgeAlongX) {
              if (dx < 0 || dx >= w) continue;
              if (dz < ry - 1 || dz > d - ry) continue;
              const isGable = (dx === 0 || dx === w - 1) && dz > ry - 1 && dz < d - ry;
              setVox(ox + dx, y, oz + dz, isGable ? MaterialId.TIMBER : roofMat);
            } else {
              if (dz < 0 || dz >= d) continue;
              if (dx < ry - 1 || dx > w - ry) continue;
              const isGable = (dz === 0 || dz === d - 1) && dx > ry - 1 && dx < w - ry;
              setVox(ox + dx, y, oz + dz, isGable ? MaterialId.TIMBER : roofMat);
            }
          }
        }
      }

      if (progress >= 0.96 && (kind === 'cottage' || kind === 'stone_house' || kind === 'manor' || kind === 'smithy' || kind === 'workshop')) {
        const cx = ox + w - 2;
        const cz = oz + 1;
        const topY = oy + wallH + roofH + 1;
        const chimMat = kind === 'smithy' || kind === 'workshop' ? MaterialId.BRICK : MaterialId.BUILDING_STONE;
        setVox(cx, topY, cz, chimMat);
        setVox(cx, topY + 1, cz, chimMat);
      }
    }
  }

  return { placed: countPlacedInBounds(), minX, minY, minZ, maxX, maxY, maxZ };
}

/**
 * Recomputes a structure's true voxel count, integrity, and functional state directly from VoxelWorld.
 * Every structure from primitive thatch hut to Age of Tomorrow Eco-Tower is 100% physically destructible.
 */
export function evaluateStructureIntegrity(world: VoxelWorld, s: StructureData): boolean {
  let count = 0;
  const isBridge = s.kind === 'bridge';
  const isFarm = s.kind === 'farm';
  const isEcoFoliage = s.kind === 'arcology' || s.kind === 'vertical_farm';

  for (let y = s.minY; y <= s.maxY; y++) {
    for (let z = s.minZ; z <= s.maxZ; z++) {
      for (let x = s.minX; x <= s.maxX; x++) {
        const m = world.get(x, y, z);
        if (isBridge) {
          if (
            m === MaterialId.BRIDGE_WOOD ||
            m === MaterialId.TIMBER ||
            m === MaterialId.BUILDING_STONE ||
            m === MaterialId.IRON_BLOCK ||
            m === MaterialId.CONCRETE
          ) {
            count++;
          }
        } else if (isFarm) {
          if (m === MaterialId.FARM) count++;
        } else {
          if (isBuildingMaterial(m) || (isEcoFoliage && m === MaterialId.FOLIAGE)) {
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
