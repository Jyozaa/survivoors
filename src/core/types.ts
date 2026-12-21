export type ToolId = 'inspect' | 'impact' | 'carve' | 'rain' | 'quake' | 'volcano';

export type VolcanoPhase = 'DORMANT' | 'UNREST' | 'ERUPTING' | 'FLOWING' | 'QUIESCENT';

export type SettlementStatus =
  | 'Stable'
  | 'Alert'
  | 'Evacuating'
  | 'Recovering'
  | 'Relocated'
  | 'Struggling'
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
};

export type StructureKind = 'cottage' | 'storehouse' | 'barn' | 'bridge' | 'farm' | 'camp';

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
}

export interface ConstructionProject {
  id: string;
  structureId: string;
  name: string;
  kind: 'camp' | 'cottage' | 'repair_structure' | 'repair_bridge';
  x: number;
  z: number;
  woodRequired: number;
  stoneRequired: number;
  woodDelivered: number;
  stoneDelivered: number;
  workRequired: number;
  workDone: number;
  assignedWorkerIds: string[];
  active: boolean;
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
  | 'salvaging'
  | 'delivering'
  | 'building'
  | 'repairing'
  | 'exploring'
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
}

export interface FailedTargetMemory {
  key: string;
  x: number;
  z: number;
  untilTick: number;
  navRevision: number;
}

export interface VillagerData {
  id: string;
  name: string;
  role: VillagerRole;
  status: VillagerHealthStatus;
  x: number; // voxel coordinates (float)
  y: number;
  z: number;
  facing: number; // current smooth facing radians
  targetFacing: number;
  speed: number;
  hunger: number; // 0 = full, 100 = starving
  thirst: number; // 0 = hydrated, 100 = dehydrated
  energy: number; // 0 = exhausted, 100 = rested
  health: number; // 0..100
  fear: number; // 0..100
  homeId: string | null;
  carryingKind: 'none' | 'wood' | 'stone' | 'food' | 'water';
  carryingAmount: number;
  activity: VillagerActivity;
  actionPhase: ActionPhase;
  goalLabel: string;
  reasonLabel: string;
  destinationLabel: string;
  targetX: number;
  targetZ: number;
  targetStructureId: string | null;
  targetProjectId: string | null;
  reservedResourceKey: string | null;
  path: Array<{ x: number; z: number }>;
  pathIndex: number;
  pathStatus: 'none' | 'success' | 'unreachable' | 'budget_exceeded' | 'invalid';
  actionTimer: number;
  actionDuration: number;
  decisionCooldown: number;
  commitmentUntilTick: number;
  startleTimer: number;
  stuckTicks: number;
  lastProgressX: number;
  lastProgressZ: number;
  caution: number; // 0..1
  curiosity: number; // 0..1
  diligence: number; // 0..1
  sociability: number; // 0..1
  animPhase: number;
  appearance: VillagerAppearance;
  lastHeardDangerTick: number;
  failedTargets: FailedTargetMemory[];
  lastUtilityScores: UtilityScoreEntry[];
  candidatePoints?: Array<{ x: number; z: number; accepted: boolean }>;
}

export type WildlifeSpecies = 'rabbit' | 'bird';

export interface WildlifeData {
  id: string;
  species: WildlifeSpecies;
  x: number;
  y: number;
  z: number;
  facing: number;
  vx: number;
  vz: number;
  state: 'idle' | 'move' | 'flee' | 'graze';
  timer: number;
  color: string;
  animPhase: number;
  alive: boolean;
}

export interface VillageStocks {
  food: number;
  wood: number;
  stone: number;
  reservedWood: number;
  reservedStone: number;
}

export interface SelectionTarget {
  kind: 'villager' | 'structure' | 'terrain' | 'wildlife';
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
  volcano: VolcanoStatusSummary;
  populationAlive: number;
  populationInitial: number;
  populationDeceased: number;
  wildlifeAlive: number;
  shelterCapacity: number;
  intactBuildings: number;
  totalBuildings: number;
  activeProjects: number;
  settlementStatus: SettlementStatus;
  stocks: VillageStocks;
  weather: 'Clear' | 'Overcast' | 'Raining' | 'Ashfall';
  activeDebrisCount: number;
  quakeCooldown: number;
  fps: number;
  worldDims: { x: number; z: number; y: number };
}
