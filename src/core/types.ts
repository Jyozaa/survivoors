export type ToolId = 'inspect' | 'impact' | 'carve' | 'rain' | 'quake' | 'volcano';

export type VolcanoPhase = 'DORMANT' | 'UNREST' | 'ERUPTING' | 'FLOWING' | 'QUIESCENT';

export type SettlementStatus =
  | 'Stable'
  | 'Growing'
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

export interface JournalEntry {
  id: string;
  tick: number;
  day: number;
  timeOfDay: string;
  type: string;
  title: string;
  detail: string;
  cause: JournalCause;
  worldX?: number;
  worldZ?: number;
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
};

export interface InteractionPoint {
  x: number;
  z: number;
  kind: 'entrance' | 'loading' | 'work' | 'access';
}

export interface LocalInventory {
  food: number;
  wood: number;
  stone: number;
}

export type CropStage = 'uncultivated' | 'planted' | 'growing' | 'mature' | 'damaged';

export interface FarmData {
  stage: CropStage;
  growthProgress: number; // 0..1
  yieldReady: number; // harvestable food units when mature
  moisture: number; // 0..1
  tendedBonus: number;
}

export type StructureKind = 'cottage' | 'storehouse' | 'barn' | 'bridge' | 'farm' | 'camp' | 'well';

export type StructureState = 'intact' | 'damaged' | 'ruined' | 'under_construction';

export interface StructureData {
  id: string;
  name: string;
  kind: StructureKind;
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
  variant: number;
  /** Physical local inventory (storehouses, barns, camps) */
  inventory: LocalInventory;
  /** Reserved outgoing withdrawals to prevent double-consumption */
  reservedOut: LocalInventory;
  /** Validated navigable perimeter interaction positions */
  interactionPoints: InteractionPoint[];
  /** Genuine agricultural lifecycle state for farms */
  farm?: FarmData;
}

export interface SalvageDeposit {
  id: string;
  x: number;
  y: number;
  z: number;
  kind: 'wood' | 'stone' | 'food';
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
  kind: 'camp' | 'cottage' | 'storehouse' | 'farm' | 'repair_structure' | 'repair_bridge' | 'rebuild_bridge';
  stage: ConstructionStage;
  x: number;
  z: number;
  originX: number;
  originY: number;
  originZ: number;
  width: number;
  depth: number;
  woodRequired: number;
  stoneRequired: number;
  woodDelivered: number;
  stoneDelivered: number;
  workRequired: number;
  workDone: number;
  assignedWorkerIds: string[];
  active: boolean;
  communityRegionId: number;
}

export interface KnowledgeEntry {
  key: string;
  kind: 'water' | 'forest' | 'stone' | 'refuge' | 'crossing' | 'hazard';
  x: number;
  z: number;
  discoveredTick: number;
  discoveredBy: string;
}

export type VillagerRole = 'forager' | 'builder' | 'farmer' | 'scout';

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
  | 'gathering_wood'
  | 'gathering_stone'
  | 'farming'
  | 'planting'
  | 'harvesting'
  | 'salvaging'
  | 'delivering'
  | 'fetching_material'
  | 'building'
  | 'repairing'
  | 'scouting'
  | 'regrouping'
  | 'socializing'
  | 'trapped';

export type HairStyle = 'crop' | 'bob' | 'bun' | 'braids' | 'wavy' | 'curly';
export type GarmentStyle = 'tunic' | 'apron' | 'cloak' | 'skirt';
export type HatStyle = 'none' | 'straw' | 'hood' | 'cap' | 'headband';

export interface VillagerAppearance {
  tunicColor: string;
  accentColor: string;
  trouserColor: string;
  hairColor: string;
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
  text: string;
}

export interface VillagerData {
  id: string;
  name: string;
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
  facing: number;
  targetFacing: number;
  speed: number;
  hunger: number; // 0 = full, 100 = starving
  thirst: number; // 0 = hydrated, 100 = dehydrated
  energy: number; // 0 = exhausted, 100 = rested
  health: number; // 0..100
  fear: number; // 0..100
  injured: boolean;
  homeId: string | null;
  carryingKind: 'none' | 'wood' | 'stone' | 'food';
  carryingAmount: number;
  /** Reserved withdrawal source (if fetching food/material from a storehouse) */
  reservedStoreId: string | null;
  reservedStoreKind: 'none' | 'wood' | 'stone' | 'food';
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
export interface VillageStocks {
  food: number;
  wood: number;
  stone: number;
  reservedWood: number;
  reservedStone: number;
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
  populationDeceased: number;
  wildlifeAlive: number;
  shelterCapacity: number;
  intactBuildings: number;
  totalBuildings: number;
  activeProjects: number;
  communityCount: number;
  settlementStatus: SettlementStatus;
  stocks: VillageStocks;
  weather: 'Clear' | 'Overcast' | 'Raining' | 'Ashfall';
  activeDebrisCount: number;
  quakeCooldown: number;
  fps: number;
  frameTimeMsP95: number;
  simTickMs: number;
  worldDims: { x: number; z: number; y: number };
}
