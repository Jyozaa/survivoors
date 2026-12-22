import type {
  EraId,
  KnowledgePools,
  ResourceKind,
  StructureData,
  StructureKind,
  TechStatus,
  VillagerRole,
} from '@/core/types';

export interface EraDefinition {
  id: EraId;
  index: number; // 1..7
  roman: string;
  name: string;
  shortName: string;
  summary: string;
  requiredTechs: string[];
  minPopulation: number;
  requiredStructureAny?: StructureKind[];
  minPowerProduced?: number;
}

export const ERA_ORDER: EraId[] = [
  'founding',
  'agricultural',
  'settlements',
  'kingdoms',
  'industrial',
  'modern',
  'tomorrow',
];

export const ERA_DEFS: Record<EraId, EraDefinition> = {
  founding: {
    id: 'founding',
    index: 1,
    roman: 'I',
    name: 'The Founding Age',
    shortName: 'Founding Age',
    summary: 'Ten founders forage, gather timber and stone, tend campfires, and build primitive huts.',
    requiredTechs: ['controlled_fire', 'primitive_tools'],
    minPopulation: 1,
  },
  agricultural: {
    id: 'agricultural',
    index: 2,
    roman: 'II',
    name: 'The Agricultural Age',
    shortName: 'Agricultural Age',
    summary: 'Intentional crop cultivation, pottery granaries, wells, and permanent homesteads take root.',
    requiredTechs: ['woodworking', 'foraging_lore', 'crop_cultivation'],
    minPopulation: 8,
    requiredStructureAny: ['hut', 'camp', 'cottage'],
  },
  settlements: {
    id: 'settlements',
    index: 3,
    roman: 'III',
    name: 'The Age of Settlements',
    shortName: 'Age of Settlements',
    summary: 'Masonry, brick kilns, copper smithing, bridges, and organized roadways bind growing towns.',
    requiredTechs: ['pottery_storage', 'masonry', 'copper_working'],
    minPopulation: 14,
    requiredStructureAny: ['farm'],
  },
  kingdoms: {
    id: 'kingdoms',
    index: 4,
    roman: 'IV',
    name: 'The Age of Kingdoms',
    shortName: 'Age of Kingdoms',
    summary: 'Iron metallurgy, mechanical watermills, formal academies, libraries, and civic sanitation flourish.',
    requiredTechs: ['organized_roads', 'iron_metallurgy', 'mechanical_power', 'formal_education'],
    minPopulation: 24,
    requiredStructureAny: ['workshop', 'smithy', 'stone_house'],
  },
  industrial: {
    id: 'industrial',
    index: 5,
    roman: 'V',
    name: 'The Industrial Age',
    shortName: 'Industrial Age',
    summary: 'Coal mines, steam power, brick manufactories, machinery, and rail transit transform production—at ecological cost.',
    requiredTechs: ['civic_sanitation', 'steam_power', 'industrial_manufacturing'],
    minPopulation: 38,
    requiredStructureAny: ['watermill', 'smithy', 'mine', 'workshop'],
  },
  modern: {
    id: 'modern',
    index: 6,
    roman: 'VI',
    name: 'The Modern Age',
    shortName: 'Modern Age',
    summary: 'Electrical grids, modern medicine, water purification, universities, computing, and mid-rise apartments rise.',
    requiredTechs: ['rail_logistics', 'electricity', 'modern_medicine', 'computing_education'],
    minPopulation: 58,
    requiredStructureAny: ['factory', 'power_plant'],
    minPowerProduced: 8,
  },
  tomorrow: {
    id: 'tomorrow',
    index: 7,
    roman: 'VII',
    name: 'The Age of Tomorrow',
    shortName: 'Age of Tomorrow',
    summary: 'Solar spires, vertical hydro-farms, and living bioceramic eco-towers achieve resilient planetary harmony.',
    requiredTechs: ['renewable_energy', 'automated_agriculture', 'arcology_engineering'],
    minPopulation: 85,
    requiredStructureAny: ['university', 'hospital', 'apartment'],
    minPowerProduced: 20,
  },
};

export interface TechDefinition {
  id: string;
  name: string;
  era: EraId;
  description: string;
  prereqs: string[];
  domain: keyof Omit<KnowledgePools, 'institutional'>;
  knowledgeCost: number;
  requiredResource?: { kind: ResourceKind; minAmount: number };
  operationalFacilities?: StructureKind[];
  unlockedStructures: StructureKind[];
  unlockedRecipes: string[];
  unlockedRoles: VillagerRole[];
}

export const TECH_GRAPH: TechDefinition[] = [
  // --- Era I: Founding Age ---
  {
    id: 'controlled_fire',
    name: 'Controlled Fire',
    era: 'founding',
    description: 'Hearth fires provide warmth, safety at night, and basic cooked rations.',
    prereqs: [],
    domain: 'survival',
    knowledgeCost: 0,
    unlockedStructures: ['camp'],
    unlockedRecipes: [],
    unlockedRoles: ['forager'],
  },
  {
    id: 'primitive_tools',
    name: 'Flaked Stone Tools',
    era: 'founding',
    description: 'Hand axes and scrapers allow timber felling and basic stone gathering.',
    prereqs: [],
    domain: 'survival',
    knowledgeCost: 0,
    unlockedStructures: ['hut'],
    unlockedRecipes: [],
    unlockedRoles: ['builder', 'scout'],
  },
  {
    id: 'woodworking',
    name: 'Joinery & Woodworking',
    era: 'founding',
    description: 'Framed timber joints enable sturdier huts and wooden river footbridges.',
    prereqs: ['primitive_tools'],
    domain: 'engineering',
    knowledgeCost: 14,
    requiredResource: { kind: 'wood', minAmount: 6 },
    unlockedStructures: ['bridge'],
    unlockedRecipes: [],
    unlockedRoles: [],
  },
  {
    id: 'foraging_lore',
    name: 'Botanical Observation',
    era: 'founding',
    description: 'Tracking wild berry cycles reveals how seeds sprout in fertile valley topsoil.',
    prereqs: ['controlled_fire'],
    domain: 'survival',
    knowledgeCost: 12,
    unlockedStructures: [],
    unlockedRecipes: [],
    unlockedRoles: [],
  },

  // --- Era II: Agricultural Age ---
  {
    id: 'crop_cultivation',
    name: 'Crop Cultivation',
    era: 'agricultural',
    description: 'Intentional sowing and harvesting of grain fields unlocks reliable food production.',
    prereqs: ['foraging_lore'],
    domain: 'agriculture',
    knowledgeCost: 22,
    unlockedStructures: ['farm', 'cottage', 'barn'],
    unlockedRecipes: [],
    unlockedRoles: ['farmer'],
  },
  {
    id: 'pottery_storage',
    name: 'Pottery & Granaries',
    era: 'agricultural',
    description: 'Fired riverbank clay vessels preserve grain harvests in raised granaries.',
    prereqs: ['controlled_fire', 'crop_cultivation'],
    domain: 'agriculture',
    knowledgeCost: 30,
    unlockedStructures: ['granary'],
    unlockedRecipes: [],
    unlockedRoles: [],
  },
  {
    id: 'irrigation_wells',
    name: 'Wells & Irrigation',
    era: 'agricultural',
    description: 'Stone-lined wells draw clean groundwater and boost nearby crop resilience.',
    prereqs: ['crop_cultivation', 'woodworking'],
    domain: 'agriculture',
    knowledgeCost: 36,
    unlockedStructures: ['well'],
    unlockedRecipes: [],
    unlockedRoles: [],
  },

  // --- Era III: Age of Settlements ---
  {
    id: 'masonry',
    name: 'Dressed Masonry & Kilns',
    era: 'settlements',
    description: 'Shaped stone and kiln-fired clay bricks build durable townhouses and storehouses.',
    prereqs: ['woodworking', 'pottery_storage'],
    domain: 'engineering',
    knowledgeCost: 48,
    operationalFacilities: ['workshop'],
    unlockedStructures: ['workshop', 'storehouse', 'stone_house'],
    unlockedRecipes: ['kiln_bricks'],
    unlockedRoles: ['craftsman'],
  },
  {
    id: 'copper_working',
    name: 'Copper Smelting',
    era: 'settlements',
    description: 'Smelting volcanic foothill copper ore yields durable metal tools and fittings.',
    prereqs: ['primitive_tools', 'pottery_storage'],
    domain: 'engineering',
    knowledgeCost: 54,
    operationalFacilities: ['smithy', 'workshop'],
    unlockedStructures: ['smithy'],
    unlockedRecipes: ['smelt_metal'],
    unlockedRoles: ['miner'],
  },
  {
    id: 'organized_roads',
    name: 'Paved Roads & Archives',
    era: 'settlements',
    description: 'Graded roadways and written archives accelerate cart transport and preserve lore.',
    prereqs: ['masonry'],
    domain: 'survival',
    knowledgeCost: 58,
    operationalFacilities: ['library'],
    unlockedStructures: ['library'],
    unlockedRecipes: [],
    unlockedRoles: [],
  },

  // --- Era IV: Age of Kingdoms ---
  {
    id: 'iron_metallurgy',
    name: 'Iron & Steel Metallurgy',
    era: 'kingdoms',
    description: 'High-heat blast forging unlocks highland iron veins and deep mineral shafts.',
    prereqs: ['copper_working', 'masonry'],
    domain: 'engineering',
    knowledgeCost: 76,
    operationalFacilities: ['smithy', 'mine'],
    unlockedStructures: ['mine', 'manor'],
    unlockedRecipes: [],
    unlockedRoles: [],
  },
  {
    id: 'mechanical_power',
    name: 'Watermills & Gearing',
    era: 'kingdoms',
    description: 'River-driven waterwheels harness clean mechanical energy and early machinery.',
    prereqs: ['iron_metallurgy', 'irrigation_wells'],
    domain: 'engineering',
    knowledgeCost: 86,
    operationalFacilities: ['watermill'],
    unlockedStructures: ['watermill'],
    unlockedRecipes: ['craft_machinery'],
    unlockedRoles: [],
  },
  {
    id: 'formal_education',
    name: 'Formal Academies',
    era: 'kingdoms',
    description: 'Schools educate children and apprentices, accelerating discovery across generations.',
    prereqs: ['organized_roads', 'pottery_storage'],
    domain: 'science',
    knowledgeCost: 72,
    operationalFacilities: ['school', 'library'],
    unlockedStructures: ['school'],
    unlockedRecipes: [],
    unlockedRoles: ['researcher'],
  },
  {
    id: 'civic_sanitation',
    name: 'Sanitation & Herbalism',
    era: 'kingdoms',
    description: 'Public bathhouses, drainage, and apothecaries curb crowding disease and extend life.',
    prereqs: ['masonry', 'irrigation_wells'],
    domain: 'science',
    knowledgeCost: 80,
    operationalFacilities: ['clinic'],
    unlockedStructures: ['clinic'],
    unlockedRecipes: [],
    unlockedRoles: ['healer'],
  },

  // --- Era V: Industrial Age ---
  {
    id: 'steam_power',
    name: 'Coal & Steam Engines',
    era: 'industrial',
    description: 'Burning coal seams drives high-output steam turbines—at the cost of industrial smoke.',
    prereqs: ['mechanical_power', 'iron_metallurgy'],
    domain: 'engineering',
    knowledgeCost: 112,
    operationalFacilities: ['power_plant'],
    unlockedStructures: ['power_plant'],
    unlockedRecipes: [],
    unlockedRoles: ['engineer'],
  },
  {
    id: 'industrial_manufacturing',
    name: 'Mechanized Manufactories',
    era: 'industrial',
    description: 'Brick factories mass-produce precision machinery while brick blocks house factory workers.',
    prereqs: ['steam_power'],
    domain: 'engineering',
    knowledgeCost: 126,
    operationalFacilities: ['factory'],
    unlockedStructures: ['factory', 'tenement', 'warehouse'],
    unlockedRecipes: [],
    unlockedRoles: [],
  },
  {
    id: 'rail_logistics',
    name: 'Rail & Transit Networks',
    era: 'industrial',
    description: 'Transit stations link distant mines, warehouses, and districts into a unified economy.',
    prereqs: ['steam_power', 'organized_roads'],
    domain: 'engineering',
    knowledgeCost: 134,
    operationalFacilities: ['transit_hub'],
    unlockedStructures: ['transit_hub'],
    unlockedRecipes: [],
    unlockedRoles: [],
  },

  // --- Era VI: Modern Age ---
  {
    id: 'electricity',
    name: 'Electrical Power Grid',
    era: 'modern',
    description: 'Alternating-current distribution illuminates cities and powers precision electronics.',
    prereqs: ['industrial_manufacturing'],
    domain: 'science',
    knowledgeCost: 162,
    operationalFacilities: ['power_plant', 'solar_spire'],
    unlockedStructures: [],
    unlockedRecipes: ['fabricate_electronics'],
    unlockedRoles: [],
  },
  {
    id: 'modern_medicine',
    name: 'Modern Medicine & Filtration',
    era: 'modern',
    description: 'Hospitals and water purification plants dramatically raise public health and longevity.',
    prereqs: ['civic_sanitation', 'formal_education', 'electricity'],
    domain: 'science',
    knowledgeCost: 176,
    operationalFacilities: ['hospital', 'water_treatment'],
    unlockedStructures: ['hospital', 'water_treatment'],
    unlockedRecipes: [],
    unlockedRoles: [],
  },
  {
    id: 'computing_education',
    name: 'Computing & Universities',
    era: 'modern',
    description: 'Digital computation, research universities, and reinforced concrete apartment towers.',
    prereqs: ['electricity', 'formal_education'],
    domain: 'science',
    knowledgeCost: 190,
    operationalFacilities: ['university'],
    unlockedStructures: ['university', 'apartment'],
    unlockedRecipes: [],
    unlockedRoles: [],
  },

  // --- Era VII: The Age of Tomorrow ---
  {
    id: 'renewable_energy',
    name: 'Photovoltaic & Wind Spires',
    era: 'tomorrow',
    description: 'High-efficiency solar-wind spires replace fossil combustion with clean abundant energy.',
    prereqs: ['electricity', 'computing_education'],
    domain: 'science',
    knowledgeCost: 230,
    operationalFacilities: ['solar_spire'],
    unlockedStructures: ['solar_spire'],
    unlockedRecipes: [],
    unlockedRoles: [],
  },
  {
    id: 'automated_agriculture',
    name: 'Automated Vertical Hydroponics',
    era: 'tomorrow',
    description: 'Closed-loop vertical farms produce abundant nutrition on a fraction of the land footprint.',
    prereqs: ['computing_education', 'irrigation_wells'],
    domain: 'agriculture',
    knowledgeCost: 240,
    operationalFacilities: ['vertical_farm'],
    unlockedStructures: ['vertical_farm'],
    unlockedRecipes: [],
    unlockedRoles: [],
  },
  {
    id: 'arcology_engineering',
    name: 'Bioceramic Eco-Arcologies',
    era: 'tomorrow',
    description: 'Seismically resilient living towers weave sky-gardens, solar canopies, and high-density homes.',
    prereqs: ['renewable_energy', 'modern_medicine'],
    domain: 'engineering',
    knowledgeCost: 255,
    operationalFacilities: ['arcology'],
    unlockedStructures: ['arcology'],
    unlockedRecipes: [],
    unlockedRoles: [],
  },
  {
    id: 'planetary_harmony',
    name: 'Planetary Stewardship',
    era: 'tomorrow',
    description: 'Intelligent ecological restoration harmonizes advanced human civilization with the living mountain.',
    prereqs: ['renewable_energy', 'automated_agriculture', 'arcology_engineering'],
    domain: 'science',
    knowledgeCost: 280,
    unlockedStructures: [],
    unlockedRecipes: [],
    unlockedRoles: [],
  },
];

export const TECH_BY_ID = new Map<string, TechDefinition>(TECH_GRAPH.map((t) => [t.id, t]));

export interface ProductionRecipe {
  id: string;
  name: string;
  requiredTech: string;
  facilityKinds: StructureKind[];
  inputs: Array<{ kind: ResourceKind; amount: number }>;
  altInput?: { replaceKind: ResourceKind; withKind: ResourceKind; amount: number };
  output: { kind: ResourceKind; amount: number };
  durationSeconds: number;
  requiresPower: boolean;
  pollutionDelta: number;
}

export const PRODUCTION_RECIPES: ProductionRecipe[] = [
  {
    id: 'kiln_bricks',
    name: 'Fire Clay Bricks',
    requiredTech: 'masonry',
    facilityKinds: ['workshop'],
    inputs: [
      { kind: 'clay', amount: 2 },
      { kind: 'wood', amount: 1 },
    ],
    output: { kind: 'bricks', amount: 4 },
    durationSeconds: 4.0,
    requiresPower: false,
    pollutionDelta: 0.08,
  },
  {
    id: 'smelt_metal',
    name: 'Smelt Refined Metal',
    requiredTech: 'copper_working',
    facilityKinds: ['smithy', 'workshop', 'factory'],
    inputs: [
      { kind: 'ore', amount: 2 },
      { kind: 'fuel', amount: 1 },
    ],
    altInput: { replaceKind: 'fuel', withKind: 'wood', amount: 1 },
    output: { kind: 'metal', amount: 3 },
    durationSeconds: 4.5,
    requiresPower: false,
    pollutionDelta: 0.16,
  },
  {
    id: 'craft_machinery',
    name: 'Machine Precision Parts',
    requiredTech: 'mechanical_power',
    facilityKinds: ['watermill', 'factory', 'smithy'],
    inputs: [
      { kind: 'metal', amount: 2 },
      { kind: 'wood', amount: 1 },
    ],
    altInput: { replaceKind: 'wood', withKind: 'fuel', amount: 1 },
    output: { kind: 'machinery', amount: 3 },
    durationSeconds: 5.0,
    requiresPower: false,
    pollutionDelta: 0.22,
  },
  {
    id: 'fabricate_electronics',
    name: 'Fabricate Electronics',
    requiredTech: 'electricity',
    facilityKinds: ['factory', 'university'],
    inputs: [
      { kind: 'metal', amount: 1 },
      { kind: 'machinery', amount: 1 },
    ],
    output: { kind: 'electronics', amount: 3 },
    durationSeconds: 5.2,
    requiresPower: true,
    pollutionDelta: 0.1,
  },
];

export function evaluateTechStatus(
  tech: TechDefinition,
  discovered: Set<string>,
  activeResearchId: string | null,
  structures: StructureData[]
): TechStatus {
  if (discovered.has(tech.id)) {
    // If a late-era technology requires operational facilities and ALL of them were destroyed after once existing,
    // mark as 'degraded' only if at least one ruined one exists and zero intact ones remain.
    if (tech.operationalFacilities && tech.operationalFacilities.length > 0) {
      const anyIntact = structures.some(
        (s) => tech.operationalFacilities!.includes(s.kind) && (s.state === 'intact' || s.state === 'damaged')
      );
      const anyRuined = structures.some(
        (s) => tech.operationalFacilities!.includes(s.kind) && s.state === 'ruined'
      );
      if (!anyIntact && anyRuined) {
        return 'degraded';
      }
    }
    return 'discovered';
  }
  if (activeResearchId === tech.id) return 'researching';
  const prereqsMet = tech.prereqs.every((p) => discovered.has(p));
  return prereqsMet ? 'discoverable' : 'unknown';
}

export function isStructureUnlocked(kind: StructureKind, discovered: Set<string>): boolean {
  if (kind === 'camp' || kind === 'hut') return true;
  for (const tech of TECH_GRAPH) {
    if (discovered.has(tech.id) && tech.unlockedStructures.includes(kind)) {
      return true;
    }
  }
  return false;
}
