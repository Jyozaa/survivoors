export type ScenarioMode = 'campaign' | 'sandbox';

export type ToolId =
  | 'inspect'
  | 'terraform'
  | 'carve'
  | 'rain'
  | 'nurture'
  | 'impact'
  | 'quake'
  | 'volcano';

export type EraId =
  | 'founding'
  | 'agricultural'
  | 'settlements'
  | 'kingdoms'
  | 'industrial'
  | 'modern'
  | 'tomorrow';

export type CampaignState =
  | 'intro'
  | 'developing'
  | 'struggling'
  | 'recovery'
  | 'victory'
  | 'post_victory'
  | 'extinction';

export type VolcanoPhase = 'DORMANT' | 'UNREST' | 'ERUPTING' | 'FLOWING' | 'QUIESCENT';

export type SettlementStatus =
  | 'Founding'
  | 'Stable'
  | 'Growing'
  | 'Prospering'
  | 'Golden Age'
  | 'Alert'
  | 'Evacuating'
  | 'Displaced'
  | 'Isolated'
  | 'Struggling'
  | 'Recovering'
  | 'Relocated'
  | 'Declining'
  | 'Abandoned';

export type JournalCause = 'player' | 'nature' | 'inhabitants';

export type JournalCategory =
  | 'founding'
  | 'birth'
  | 'death'
  | 'discovery'
  | 'era'
  | 'construction'
  | 'disaster'
  | 'society'
  | 'ending';

export interface JournalEntry {
  id: string;
  tick: number;
  day: number;
  year: number;
  era: EraId;
  timeOfDay: string;
  type: string;
  category?: JournalCategory;
  title: string;
  detail: string;
  cause: JournalCause;
  worldX?: number;
  worldZ?: number;
  personIds?: string[];
  structureId?: string;
}

export type GraphicsQuality = 'low' | 'medium' | 'high';

export interface GameSettings {
  quality: GraphicsQuality;
  masterVolume: number;
  ambientVolume: number;
  effectsVolume: number;
  muted: boolean;
  reducedMotion: boolean;
  showToolHints: boolean;
  cameraTouchMode: 'interact' | 'camera';
  debugOverlay: boolean;
  cinematicCamera: boolean;
  autoSlowOnDisaster: boolean;
  autonomousEvents: boolean;
}

export const DEFAULT_SETTINGS: GameSettings = {
  quality: 'high',
  masterVolume: 0.72,
  ambientVolume: 0.65,
  effectsVolume: 0.82,
  muted: false,
  reducedMotion: false,
  showToolHints: true,
  cameraTouchMode: 'interact',
  debugOverlay: false,
  cinematicCamera: false,
  autoSlowOnDisaster: true,
  autonomousEvents: true,
};

export interface InteractionPoint {
  x: number;
  z: number;
  kind: 'entrance' | 'loading' | 'work' | 'access';
}

export type ResourceKind =
  | 'food'
  | 'wood'
  | 'stone'
  | 'clay'
  | 'bricks'
  | 'ore'
  | 'metal'
  | 'fuel'
  | 'machinery'
  | 'electronics';

export type CarryKind = 'none' | ResourceKind;

export interface LocalInventory {
  food: number;
  wood: number;
  stone: number;
  clay: number;
  bricks: number;
  ore: number;
  metal: number;
  fuel: number;
  machinery: number;
  electronics: number;
}

export function createEmptyInventory(init?: Partial<LocalInventory>): LocalInventory {
  return {
    food: init?.food ?? 0,
    wood: init?.wood ?? 0,
    stone: init?.stone ?? 0,
    clay: init?.clay ?? 0,
    bricks: init?.bricks ?? 0,
    ore: init?.ore ?? 0,
    metal: init?.metal ?? 0,
    fuel: init?.fuel ?? 0,
    machinery: init?.machinery ?? 0,
    electronics: init?.electronics ?? 0,
  };
}

export type CropStage = 'uncultivated' | 'planted' | 'growing' | 'mature' | 'damaged';

export interface FarmData {
  stage: CropStage;
  growthProgress: number; // 0..1
  yieldReady: number; // harvestable food units when mature
  moisture: number; // 0..1
  tendedBonus: number;
  irrigated?: boolean;
}

export type StructureKind =
  | 'camp'
  | 'hut'
  | 'cottage'
  | 'stone_house'
  | 'manor'
  | 'tenement'
  | 'apartment'
  | 'arcology'
  | 'farm'
  | 'vertical_farm'
  | 'storehouse'
  | 'barn'
  | 'granary'
  | 'warehouse'
  | 'workshop'
  | 'smithy'
  | 'mine'
  | 'factory'
  | 'watermill'
  | 'power_plant'
  | 'solar_spire'
  | 'well'
  | 'water_treatment'
  | 'clinic'
  | 'hospital'
  | 'school'
  | 'library'
  | 'university'
  | 'transit_hub'
  | 'bridge';

export type StructureState = 'intact' | 'damaged' | 'ruined' | 'under_construction';

export interface StructureData {
  id: string;
  name: string;
  kind: StructureKind;
  era: EraId;
  builtYear: number;
  isLandmark?: boolean;
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  centerX: number;
  centerZ: number;
  initialVoxels: number;
  currentVoxels: number;
  integrity: number; // 0..1
  state: StructureState;
  shelterCapacity: number;
  buildProgress: number; // 0..1 for under_construction
  woodInvested: number;
  stoneInvested: number;
  woodRequired: number;
  stoneRequired: number;
  extraKindRequired?: ResourceKind;
  extraRequired?: number;
  extraInvested?: number;
  variant: number;
  /** Physical local inventory */
  inventory: LocalInventory;
  /** Reserved outgoing withdrawals to prevent double-consumption */
  reservedOut: LocalInventory;
  /** Validated navigable perimeter interaction positions */
  interactionPoints: InteractionPoint[];
  /** Genuine agricultural lifecycle state for farms & vertical farms */
  farm?: FarmData;
  /** Utility & production runtime state */
  powerDemand: number;
  powerOutput: number;
  powered: boolean;
  waterOutput: number;
  activeRecipeId?: string | null;
  recipeProgress?: number;
  occupantCount?: number;
}

export interface SalvageDeposit {
  id: string;
  x: number;
  y: number;
  z: number;
  kind: ResourceKind;
  amount: number;
  reservedBy: string | null;
  sourceLabel: string;
}

export type ConstructionStage =
  | 'proposed'
  | 'site_prep'
  | 'delivering'
  | 'foundation'
  | 'frame'
  | 'roof'
  | 'completed'
  | 'suspended'
  | 'abandoned';

export interface ConstructionProject {
  id: string;
  structureId: string;
  name: string;
  kind: StructureKind | 'repair_structure' | 'repair_bridge' | 'rebuild_bridge';
  targetEra: EraId;
  stage: ConstructionStage;
  x: number;
  z: number;
  originX: number;
  originY: number;
  originZ: number;
  width: number;
  depth: number;
  height: number;
  woodRequired: number;
  stoneRequired: number;
  woodDelivered: number;
  stoneDelivered: number;
  extraKind?: ResourceKind;
  extraRequired?: number;
  extraDelivered?: number;
  workRequired: number;
  workDone: number;
  assignedWorkerIds: string[];
  active: boolean;
  communityRegionId: number;
}

export interface KnowledgeEntry {
  key: string;
  kind: 'water' | 'forest' | 'stone' | 'ore' | 'clay' | 'berries' | 'refuge' | 'crossing' | 'hazard';
  x: number;
  z: number;
  discoveredTick: number;
  discoveredBy: string;
}

export interface KnowledgePools {
  survival: number;
  agriculture: number;
  engineering: number;
  science: number;
  institutional: number;
}

export type TechStatus = 'unknown' | 'discoverable' | 'researching' | 'discovered' | 'degraded';

export type BiologicalSex = 'male' | 'female';
export type LifeStage = 'infant' | 'child' | 'adolescent' | 'adult' | 'elder';

export type VillagerRole =
  | 'child_dependent'
  | 'forager'
  | 'builder'
  | 'farmer'
  | 'scout'
  | 'craftsman'
  | 'miner'
  | 'engineer'
  | 'researcher'
  | 'healer';

export interface VillagerSkills {
  farming: number;
  building: number;
  crafting: number;
  mining: number;
  research: number;
  medicine: number;
}

export type VillagerHealthStatus = 'alive' | 'incapacitated' | 'deceased';

export type ActionPhase = 'selecting' | 'navigating' | 'performing' | 'interrupted';

export type VillagerActivity =
  | 'idle'
  | 'walking'
  | 'evacuating'
  | 'startled'
  | 'seeking_water'
  | 'eating'
  | 'resting'
  | 'foraging_berries'
  | 'gathering_wood'
  | 'gathering_stone'
  | 'gathering_clay'
  | 'mining_ore'
  | 'mining_fuel'
  | 'farming'
  | 'planting'
  | 'harvesting'
  | 'crafting'
  | 'researching'
  | 'studying'
  | 'healing'
  | 'salvaging'
  | 'delivering'
  | 'fetching_material'
  | 'building'
  | 'repairing'
  | 'scouting'
  | 'regrouping'
  | 'socializing'
  | 'caring'
  | 'trapped';

export type HairStyle = 'crop' | 'bob' | 'bun' | 'braids' | 'wavy' | 'curly';
export type GarmentStyle = 'tunic' | 'apron' | 'cloak' | 'skirt' | 'workwear' | 'modern' | 'tomorrow';
export type HatStyle = 'none' | 'straw' | 'hood' | 'cap' | 'headband' | 'hardhat' | 'visor';

export interface VillagerAppearance {
  tunicColor: string;
  accentColor: string;
  trouserColor: string;
  hairColor: string;
  originalHairColor?: string;
  skinColor: string;
  hairStyle: HairStyle;
  garmentStyle: GarmentStyle;
  hatStyle: HatStyle;
  heightScale: number;
  buildWidth: number;
}

export interface UtilityScoreEntry {
  action: VillagerActivity;
  score: number;
  reason: string;
  status: 'chosen' | 'available' | 'rejected' | 'unreachable';
}

export interface FailedTargetMemory {
  key: string;
  x: number;
  z: number;
  reason: string;
  untilTick: number;
  navRevision: number;
}

export interface VillagerHistoryNote {
  day: number;
  year?: number;
  text: string;
}

export interface HouseholdData {
  id: string;
  name: string;
  headIds: string[];
  memberIds: string[];
  homeId: string | null;
  formedYear: number;
}

export interface HistoricalPersonRecord {
  id: string;
  name: string;
  sex: BiologicalSex;
  isFounder: boolean;
  generation: number;
  founderIds: string[];
  birthYear: number;
  deathYear: number | null;
  deathCause: string | null;
  motherId: string | null;
  fatherId: string | null;
  partnerId: string | null;
  childIds: string[];
  householdId: string | null;
  peakRole: VillagerRole;
  appearance: VillagerAppearance;
  notableEvents: string[];
}

export interface VillagerData {
  id: string;
  name: string;
  sex: BiologicalSex;
  ageYears: number;
  birthYear: number;
  deathYear: number | null;
  deathCause: string | null;
  lifeStage: LifeStage;
  isFounder: boolean;
  generation: number;
  founderIds: string[];
  motherId: string | null;
  fatherId: string | null;
  partnerId: string | null;
  childIds: string[];
  householdId: string | null;
  birthCooldownYears: number;
  education: number; // 0..1
  skills: VillagerSkills;
  role: VillagerRole;
  status: VillagerHealthStatus;
  x: number;
  y: number;
  z: number;
  /** Previous simulation-tick position for smooth high-FPS render interpolation */
  prevX: number;
  prevY: number;
  prevZ: number;
  /** Physical controller vertical state */
  vy: number;
  grounded: boolean;
  inWaterDepth: number;
  insideStructureId: string | null;
  simLod: 'high' | 'reduced' | 'occupied';
  facing: number;
  targetFacing: number;
  speed: number;
  hunger: number; // 0 = full, 100 = starving
  thirst: number; // 0 = hydrated, 100 = dehydrated
  energy: number; // 0 = exhausted, 100 = rested
  health: number; // 0..100
  fear: number; // 0..100
  injured: boolean;
  diseased: boolean;
  homeId: string | null;
  carryingKind: CarryKind;
  carryingAmount: number;
  /** Reserved withdrawal source */
  reservedStoreId: string | null;
  reservedStoreKind: CarryKind;
  reservedStoreAmount: number;
  activity: VillagerActivity;
  actionPhase: ActionPhase;
  activeToolVisual: 'none' | 'hoe' | 'axe' | 'hammer' | 'pick';
  goalLabel: string;
  reasonLabel: string;
  destinationLabel: string;
  targetKey: string | null;
  targetX: number;
  targetZ: number;
  targetStructureId: string | null;
  targetProjectId: string | null;
  targetDepositId: string | null;
  socialPartnerId: string | null;
  reservedResourceKey: string | null;
  path: Array<{ x: number; z: number }>;
  pathIndex: number;
  pathStatus: 'none' | 'success' | 'unreachable' | 'budget_exceeded' | 'invalid';
  actionTimer: number;
  actionDuration: number;
  decisionCooldown: number;
  reconsiderTimer: number;
  commitmentUntilTick: number;
  startleTimer: number;
  stuckTicks: number;
  lastProgressX: number;
  lastProgressZ: number;
  caution: number; // 0..1
  curiosity: number; // 0..1
  diligence: number; // 0..1
  sociability: number; // 0..1
  adaptability: number; // 0..1
  cooperation: number; // 0..1
  animPhase: number;
  appearance: VillagerAppearance;
  lastHeardDangerTick: number;
  failedTargets: FailedTargetMemory[];
  lastUtilityScores: UtilityScoreEntry[];
  candidatePoints?: Array<{ x: number; z: number; accepted: boolean }>;
  friendIds: string[];
  history: VillagerHistoryNote[];
}

export type WildlifeSpecies = 'rabbit' | 'bird';

export interface WildlifeData {
  id: string;
  species: WildlifeSpecies;
  x: number;
  y: number;
  z: number;
  prevX: number;
  prevY: number;
  prevZ: number;
  facing: number;
  vx: number;
  vz: number;
  vy: number;
  state: 'idle' | 'move' | 'flee' | 'graze' | 'fly';
  timer: number;
  color: string;
  animPhase: number;
  alive: boolean;
}

/** Derived aggregate view of physical local inventories across reachable/intact storage */
export interface VillageStocks extends LocalInventory {
  reservedWood: number;
  reservedStone: number;
}

export interface EnvironmentMetrics {
  forestCover: number; // 0..100
  soilFertility: number; // 0..100
  pollution: number; // 0..100
  waterQuality: number; // 0..100
  ecologicalHealth: number; // 0..100
  droughtActive: boolean;
  diseaseActive: boolean;
}

export interface InfrastructureMetrics {
  powerProduced: number;
  powerConsumed: number;
  renewablePowerRatio: number; // 0..1
  waterCapacity: number;
  waterDemand: number;
  healthcareCapacity: number;
  educationCapacity: number;
  logisticsBonus: number; // >= 1.0
}

export interface PopulationHistorySample {
  year: number;
  population: number;
  era: EraId;
  births: number;
  deaths: number;
  ecologicalHealth: number;
}

export interface SelectionTarget {
  kind: 'villager' | 'structure' | 'terrain' | 'wildlife' | 'deposit';
  id?: string;
  x: number;
  y: number;
  z: number;
}

export interface VolcanoStatusSummary {
  phase: VolcanoPhase;
  intensity: number;
  craterHeat: number;
  eruptionCount: number;
  phaseProgress: number;
}

export interface SimSummary {
  scenarioMode: ScenarioMode;
  campaignState: CampaignState;
  era: EraId;
  eraName: string;
  eraIndex: number; // 1..7
  year: number;
  tick: number;
  day: number;
  timeOfDay: number;
  timeString: string;
  paused: boolean;
  speed: number;
  effectiveSpeed: number;
  volcano: VolcanoStatusSummary;
  populationAlive: number;
  populationInitial: number;
  populationPeak: number;
  populationDeceased: number;
  birthsTotal: number;
  deathsTotal: number;
  householdsCount: number;
  maxGeneration: number;
  ageDistribution: Record<LifeStage, number>;
  discoveredTechCount: number;
  totalTechCount: number;
  activeResearchName: string | null;
  activeResearchProgress: number; // 0..1
  wildlifeAlive: number;
  shelterCapacity: number;
  intactBuildings: number;
  totalBuildings: number;
  activeProjects: number;
  communityCount: number;
  settlementStatus: SettlementStatus;
  stocks: VillageStocks;
  environment: EnvironmentMetrics;
  infrastructure: InfrastructureMetrics;
  victoryHoldProgress: number; // 0..1 sustained Age of Tomorrow stability
  activeWarning: string | null;
  weather: 'Clear' | 'Overcast' | 'Raining' | 'Ashfall' | 'Drought' | 'Smog';
  activeDebrisCount: number;
  quakeCooldown: number;
  fps: number;
  frameTimeMsP95: number;
  simTickMs: number;
  worldDims: { x: number; z: number; y: number };
}
