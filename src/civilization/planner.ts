import type {
  ConstructionProject,
  EraId,
  InfrastructureMetrics,
  LocalInventory,
  StructureData,
  StructureKind,
} from '@/core/types';
import type { FluidHeatSystem } from '@/simulation/fluids';
import { MaterialId } from '@/world/materials';
import { STRUCTURE_SPECS } from '@/world/structures';
import type { VoxelWorld } from '@/world/VoxelWorld';
import type { NavGrid } from './navigation';
import { isStructureUnlocked } from './technology';

const STRUCTURE_NAMES: Partial<Record<StructureKind, string[]>> = {
  hut: ['Reedhearth Hut', 'Timber Shelter', 'Founders Cabin', 'Birchbark Hut', 'Riverbend Hut'],
  cottage: ['Meadow Homestead', 'Hearthstone Cottage', 'brookside Home', 'Sunfield Cottage', 'Orchard House'],
  stone_house: ['Masons Row House', 'Quarryside Home', 'Lantern Townhouse', 'Guildstone Residence'],
  manor: ['Highgate Manor', 'Courtyard Hall', 'Alder Hall', 'Stonebridge House'],
  tenement: ['Foundry Row Block', 'Redbrick Terrace', 'Ironworks Quarters', 'Millstreet Block'],
  apartment: ['Skyline Apartments', 'Parkview Residence', 'Terrace Mid-Rise', 'Lakefront Flats'],
  arcology: ['Solstice Eco-Tower', 'Verdant Spire', 'Horizon Arcology', 'Dawnspire Habitat'],
  farm: ['First Furrow Field', 'South Meadow Plot', 'Riverbend Grainfield', 'Sunslope Terrace', 'East Barley Plot'],
  vertical_farm: ['Skygarden Hydro-Spire', 'Demeter Vertical Farm', 'Biosphere Harvest Tower'],
  granary: ['Earthen Granary', 'Pottery Grain House'],
  storehouse: ['Central Stone Storehouse', 'Market Provision Hall'],
  warehouse: ['Central Rail Depot Warehouse', 'Industrial Supply Hall'],
  workshop: ['Kiln & Joinery Workshop', 'Potters Yard'],
  smithy: ['Copper & Iron Foundry', 'Anvil Smithy'],
  mine: ['Foothill Mineral Shaft', 'Highland Ore Works'],
  factory: ['Steam Manufactory', 'Precision Assembly Works'],
  watermill: ['Riverwheel Mill', 'Current Gearing Mill'],
  power_plant: ['Turbine Power Station', 'Valley Steam Generator'],
  solar_spire: ['Helios Solar Spire', 'Aether Clean Energy Array', 'Summit Wind-Solar Mast'],
  well: ['Village Stone Well', 'Commons Wellspring'],
  water_treatment: ['Clearwater Filtration Plant', 'Aquifer Purification Works'],
  clinic: ['Herbalist Bathhouse & Clinic', 'Commons Apothecary'],
  hospital: ['Valley Medical Center', 'Civic Sanctuary Hospital'],
  library: ['Founders Archive & Library', 'Hall of Chronicles'],
  school: ['Valley Academy', 'Scholars Schoolhouse'],
  university: ['Sleeping Mountain University', 'Institute of Tomorrow'],
  transit_hub: ['Central Transit Concourse', 'Valley Rail Exchange'],
  bridge: ['Founders Footbridge', 'Valley Crossing Span', 'East Lake Bridge'],
};

/**
 * Decides the highest-value unlocked building kind the community autonomously needs next.
 */
export function selectNextAutonomousStructureKind(params: {
  era: EraId;
  discovered: Set<string>;
  populationAlive: number;
  shelterCapacity: number;
  localStocks: LocalInventory;
  structures: StructureData[];
  projects: ConstructionProject[];
  infra: InfrastructureMetrics;
  pollution: number;
}): StructureKind | null {
  const {
    discovered,
    populationAlive,
    shelterCapacity,
    localStocks,
    structures,
    projects,
    infra,
    pollution,
  } = params;

  const countKind = (kinds: StructureKind[]) => {
    let n = 0;
    for (const s of structures) {
      if (kinds.includes(s.kind) && s.state !== 'ruined') n++;
    }
    for (const p of projects) {
      if (p.active && kinds.includes(p.kind as StructureKind)) n++;
    }
    return n;
  };

  const canAfford = (kind: StructureKind): boolean => {
    const spec = STRUCTURE_SPECS[kind];
    // Allow planning when at least ~40% of materials exist or villagers can gather wood/stone locally
    if (spec.extraKind && spec.extraCost) {
      if (localStocks[spec.extraKind] < Math.ceil(spec.extraCost * 0.6)) return false;
    }
    return true;
  };

  // 1. Critical Shelter Demand — choose best unlocked era housing that we can supply!
  if (shelterCapacity < Math.ceil(populationAlive * 1.12)) {
    const housingOrder: StructureKind[] = [
      'arcology',
      'apartment',
      'tenement',
      'manor',
      'stone_house',
      'cottage',
      'hut',
    ];
    for (const hk of housingOrder) {
      if (isStructureUnlocked(hk, discovered) && canAfford(hk)) {
        return hk;
      }
    }
    return 'hut';
  }

  // 2. Early Agriculture & Food Security
  const farmCount = countKind(['farm']);
  const vFarmCount = countKind(['vertical_farm']);
  const effectiveFarmFeed = farmCount * 16 + vFarmCount * 55;
  if (
    isStructureUnlocked('vertical_farm', discovered) &&
    canAfford('vertical_farm') &&
    (vFarmCount < 2 || localStocks.food < populationAlive * 2.2)
  ) {
    return 'vertical_farm';
  }
  if (
    isStructureUnlocked('farm', discovered) &&
    (farmCount === 0 || (farmCount < 6 && (effectiveFarmFeed < populationAlive * 1.15 || localStocks.food < populationAlive * 1.8)))
  ) {
    return 'farm';
  }

  // 3. Energy Infrastructure when power deficit or Era unlocks clean energy!
  if (
    isStructureUnlocked('solar_spire', discovered) &&
    canAfford('solar_spire') &&
    (infra.powerProduced < infra.powerConsumed + 14 || infra.renewablePowerRatio < 0.85 || pollution > 22)
  ) {
    if (countKind(['solar_spire']) < 4) return 'solar_spire';
  }
  if (
    isStructureUnlocked('power_plant', discovered) &&
    canAfford('power_plant') &&
    countKind(['power_plant', 'solar_spire']) === 0
  ) {
    return 'power_plant';
  }
  if (
    isStructureUnlocked('watermill', discovered) &&
    countKind(['watermill']) === 0
  ) {
    return 'watermill';
  }

  // 4. Storage & Granaries
  if (isStructureUnlocked('granary', discovered) && countKind(['granary', 'storehouse', 'warehouse']) === 0) {
    return 'granary';
  }
  if (isStructureUnlocked('storehouse', discovered) && countKind(['storehouse', 'warehouse']) === 0) {
    return 'storehouse';
  }
  if (isStructureUnlocked('warehouse', discovered) && canAfford('warehouse') && countKind(['warehouse']) === 0) {
    return 'warehouse';
  }

  // 5. Production & Mining Facilities (essential for bricks, metal, machinery, electronics!)
  if (isStructureUnlocked('workshop', discovered) && countKind(['workshop']) === 0) {
    return 'workshop';
  }
  if (isStructureUnlocked('smithy', discovered) && countKind(['smithy']) === 0) {
    return 'smithy';
  }
  if (isStructureUnlocked('mine', discovered) && canAfford('mine') && countKind(['mine']) === 0) {
    return 'mine';
  }
  if (isStructureUnlocked('factory', discovered) && canAfford('factory') && countKind(['factory']) < (populationAlive > 70 ? 2 : 1)) {
    return 'factory';
  }

  // 6. Water, Sanitation & Healthcare
  if (isStructureUnlocked('well', discovered) && countKind(['well', 'water_treatment']) === 0) {
    return 'well';
  }
  if (isStructureUnlocked('water_treatment', discovered) && canAfford('water_treatment') && countKind(['water_treatment']) === 0) {
    return 'water_treatment';
  }
  if (isStructureUnlocked('clinic', discovered) && countKind(['clinic', 'hospital']) === 0) {
    return 'clinic';
  }
  if (isStructureUnlocked('hospital', discovered) && canAfford('hospital') && countKind(['hospital']) === 0) {
    return 'hospital';
  }

  // 7. Knowledge, Education & Transit
  if (isStructureUnlocked('library', discovered) && countKind(['library']) === 0) {
    return 'library';
  }
  if (isStructureUnlocked('school', discovered) && countKind(['school']) === 0) {
    return 'school';
  }
  if (isStructureUnlocked('university', discovered) && canAfford('university') && countKind(['university']) === 0) {
    return 'university';
  }
  if (isStructureUnlocked('transit_hub', discovered) && canAfford('transit_hub') && countKind(['transit_hub']) === 0) {
    return 'transit_hub';
  }

  // 8. Age of Tomorrow Landmark Culmination (ensure Eco-Tower, Vertical Farm & Solar Spire exist!)
  if (isStructureUnlocked('arcology', discovered) && canAfford('arcology') && countKind(['arcology']) < 2) {
    return 'arcology';
  }

  return null;
}

/**
 * Evaluates land suitability and selects a reachable, non-overlapping construction footprint
 * tailored to the building's functional role (watermills near rivers, mines near foothills,
 * farms on fertile plains, houses/civic buildings clustered along walkable streets).
 */
export function selectSuitableSiteForStructure(params: {
  kind: StructureKind;
  anchorX: number;
  anchorZ: number;
  regionId: number;
  world: VoxelWorld;
  fluids: FluidHeatSystem;
  nav: NavGrid;
  structures: StructureData[];
  projects: ConstructionProject[];
}): { ox: number; oz: number; baseY: number } | null {
  const { kind, anchorX, anchorZ, regionId, world, fluids, nav, structures, projects } = params;
  const spec = STRUCTURE_SPECS[kind];
  const w = spec.width;
  const d = spec.depth;

  let bestSite: { ox: number; oz: number; baseY: number } | null = null;
  let bestScore = -Infinity;

  // Scan candidate grid around settlement & geographic zones
  const step = 4;
  for (let oz = 8; oz < world.sizeZ - d - 8; oz += step) {
    for (let ox = 8; ox < world.sizeX - w - 8; ox += step) {
      const cx = ox + Math.floor(w * 0.5);
      const cz = oz + Math.floor(d * 0.5);

      const distAnchor = Math.hypot(cx - anchorX, cz - anchorZ);
      const maxSearchDist = kind === 'mine' || kind === 'solar_spire' ? 88 : 66;
      if (distAnchor > maxSearchDist) continue;

      if (regionId !== 0 && nav.getRegionAtVoxel(cx, cz) !== regionId) continue;
      if (nav.getPredictedHazardAt(cx, cz) > 0.16) continue;

      // Footprint collision check with 2-voxel street setback so districts breathe cleanly!
      const pad = kind === 'farm' ? 1 : 2;
      let overlaps = false;
      for (const s of structures) {
        if (s.state === 'ruined') continue;
        if (ox - pad <= s.maxX && ox + w - 1 + pad >= s.minX && oz - pad <= s.maxZ && oz + d - 1 + pad >= s.minZ) {
          overlaps = true;
          break;
        }
      }
      if (overlaps) continue;

      for (const p of projects) {
        if (!p.active) continue;
        if (
          ox - pad <= p.originX + p.width &&
          ox + w - 1 + pad >= p.originX &&
          oz - pad <= p.originZ + p.depth &&
          oz + d - 1 + pad >= p.originZ
        ) {
          overlaps = true;
          break;
        }
      }
      if (overlaps) continue;

      // Footprint terrain flatness, dryness & material check
      let minH = 99;
      let maxH = 0;
      let validGround = true;
      let nearOre = false;
      let fertileCount = 0;

      for (let dz = 0; dz < d && validGround; dz++) {
        for (let dx = 0; dx < w; dx++) {
          const tx = ox + dx;
          const tz = oz + dz;
          if (fluids.getWaterAt(tx, tz) > 0.08 || fluids.getLavaAt(tx, tz) > 0.02 || fluids.getHeatAt(tx, tz) > 0.16) {
            validGround = false;
            break;
          }
          const gh = world.getGroundHeight(tx, tz);
          if (gh < 16 || gh > 34) {
            validGround = false;
            break;
          }
          if (gh < minH) minH = gh;
          if (gh > maxH) maxH = gh;
          const topMat = world.get(tx, gh - 1, tz);
          if (topMat === MaterialId.GRASS || topMat === MaterialId.FLOWER_GRASS || topMat === MaterialId.TOPSOIL) {
            fertileCount++;
          }
          if (topMat === MaterialId.COPPER_ORE || topMat === MaterialId.IRON_ORE || topMat === MaterialId.COAL || topMat === MaterialId.ROCK) {
            nearOre = true;
          }
        }
      }
      if (!validGround) continue;
      const slope = maxH - minH;
      if (slope > (kind === 'mine' ? 3 : 2)) continue;

      // Check water adjacency for watermills & water treatment
      let nearWater = false;
      for (let wz = Math.max(2, oz - 4); wz <= Math.min(world.sizeZ - 3, oz + d + 3) && !nearWater; wz += 2) {
        for (let wx = Math.max(2, ox - 4); wx <= Math.min(world.sizeX - 3, ox + w + 3); wx += 2) {
          if (fluids.getWaterAt(wx, wz) > 0.25) {
            nearWater = true;
            break;
          }
        }
      }

      if (kind === 'watermill' && !nearWater) continue;

      // Score site according to urban land-use suitability!
      let score = 60 - slope * 8;
      if (kind === 'watermill' || kind === 'water_treatment' || kind === 'well') {
        score += nearWater ? 28 : -5;
        score -= distAnchor * 0.32;
      } else if (kind === 'mine') {
        score += nearOre ? 36 : 0;
        score += minH >= 21 ? 14 : 0;
        score -= distAnchor * 0.22;
      } else if (kind === 'solar_spire') {
        score += minH >= 22 ? 20 : 4;
        score -= Math.abs(distAnchor - 20) * 0.35;
      } else if (kind === 'farm') {
        score += (fertileCount / (w * d)) * 26;
        score += nearWater ? 8 : 0;
        // Prefer outer ring around residential core (12..34 voxels)
        score -= Math.abs(distAnchor - 20) * 0.55;
      } else if (kind === 'factory' || kind === 'power_plant') {
        // Place industrial facilities on settlement edge rather than right inside Founders' Hearth
        score -= Math.abs(distAnchor - 22) * 0.5;
      } else {
        // Coherent street clustering near settlement core (8..26 voxels)
        score -= Math.abs(distAnchor - 13) * 0.65;
      }

      if (score > bestScore) {
        bestScore = score;
        bestSite = { ox, oz, baseY: Math.round((minH + maxH) * 0.5) };
      }
    }
  }

  if (!bestSite) return null;

  // Final reachability verification via A* so workers can genuinely walk to the site!
  const check = nav.findPath(anchorX, anchorZ, bestSite.ox + Math.floor(w * 0.5), bestSite.oz + Math.floor(d * 0.5), {
    avoidHazard: true,
  });
  if (check.status !== 'success') return null;

  return bestSite;
}

export function pickStructureName(kind: StructureKind, index: number): string {
  const pool = STRUCTURE_NAMES[kind];
  if (!pool || pool.length === 0) {
    return `${STRUCTURE_SPECS[kind].label} ${index}`;
  }
  const base = pool[(index - 1) % pool.length];
  return index > pool.length ? `${base} ${Math.ceil(index / pool.length)}` : base;
}

/**
 * Autonomously paints a walkable roadway linking a newly completed structure to the nearest hub,
 * evolving visually from dirt paths (Era I–III) to stone streets (Era IV–V) to concrete avenues (Era VI–VII).
 */
export function connectStructureWithRoad(
  world: VoxelWorld,
  fluids: FluidHeatSystem,
  nav: NavGrid,
  fromX: number,
  fromZ: number,
  toX: number,
  toZ: number,
  era: EraId
): void {
  const dist = Math.hypot(toX - fromX, toZ - fromZ);
  if (dist < 3 || dist > 48) return;

  const roadMat =
    era === 'modern' || era === 'tomorrow'
      ? MaterialId.CONCRETE
      : era === 'kingdoms' || era === 'industrial'
      ? MaterialId.BUILDING_STONE
      : MaterialId.PATH;

  const steps = Math.ceil(dist * 1.5);
  let minX = world.sizeX,
    minZ = world.sizeZ,
    maxX = 0,
    maxZ = 0;
  let changed = false;

  for (let i = 0; i <= steps; i++) {
    const t = i / Math.max(1, steps);
    const px = Math.round(fromX + (toX - fromX) * t);
    const pz = Math.round(fromZ + (toZ - fromZ) * t);
    for (let oz = 0; oz <= 1; oz++) {
      for (let ox = 0; ox <= 1; ox++) {
        const x = px + ox;
        const z = pz + oz;
        if (x < 4 || x >= world.sizeX - 4 || z < 4 || z >= world.sizeZ - 4) continue;
        if (fluids.getWaterAt(x, z) > 0.08 || fluids.getLavaAt(x, z) > 0.02) continue;
        const topY = world.getSurfaceHeight(x, z) - 1;
        if (topY < 8) continue;
        const cur = world.get(x, topY, z);
        if (cur === MaterialId.GRASS || cur === MaterialId.FLOWER_GRASS || cur === MaterialId.TOPSOIL || (cur === MaterialId.PATH && roadMat !== MaterialId.PATH)) {
          world.set(x, topY, z, roadMat, true);
          changed = true;
          if (x < minX) minX = x;
          if (z < minZ) minZ = z;
          if (x > maxX) maxX = x;
          if (z > maxZ) maxZ = z;
        }
      }
    }
  }

  if (changed) {
    nav.markRegionDirty(minX, minZ, maxX, maxZ);
  }
}
