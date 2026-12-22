import type { EventBus } from '@/core/eventBus';
import type { SeededRNG } from '@/core/rng';
import {
  type CampaignState,
  createEmptyInventory,
  type ConstructionProject,
  type EnvironmentMetrics,
  type EraId,
  type HistoricalPersonRecord,
  type HouseholdData,
  type InfrastructureMetrics,
  type KnowledgeEntry,
  type KnowledgePools,
  type LifeStage,
  type PopulationHistorySample,
  type ResourceKind,
  type SalvageDeposit,
  type ScenarioMode,
  type SettlementStatus,
  type StructureData,
  type StructureKind,
  type VillageStocks,
  type VillagerData,
  type VillagerRole,
  type WildlifeData,
} from '@/core/types';
import type { FluidHeatSystem } from '@/simulation/fluids';
import type { VolcanoController } from '@/simulation/volcano';
import { MaterialId } from '@/world/materials';
import { buildStructureVoxels, evaluateStructureIntegrity, STRUCTURE_SPECS } from '@/world/structures';
import { VoxelWorld } from '@/world/VoxelWorld';
import {
  chooseAdaptiveProfession,
  chooseAppearanceForEra,
  computeExpectedLifespanYears,
  computeLifeStage,
  createArchiveRecordFromVillager,
  createEmptySkills,
  DESCENDANT_FEMALE_NAMES,
  DESCENDANT_MALE_NAMES,
  ELDER_HAIR_PALETTE,
  FOUNDER_PROFILES,
  pickHouseholdSurname,
  syncArchiveRecord,
} from './demographics';
import { NavGrid, SpatialHash } from './navigation';
import {
  connectStructureWithRoad,
  pickStructureName,
  selectNextAutonomousStructureKind,
  selectSuitableSiteForStructure,
} from './planner';
import {
  ERA_DEFS,
  ERA_ORDER,
  PRODUCTION_RECIPES,
  TECH_BY_ID,
  TECH_GRAPH,
} from './technology';
import {
  evaluateUtilityDecision,
  isStorageStructure,
  needsEmergencyInterrupt,
  type PlannedAction,
  planEvacuationAction,
  rememberFailedTarget,
  type UtilityContext,
} from './utilityAI';

export const VICTORY_POPULATION_TARGET = 90;
export const VICTORY_SUSTAIN_YEARS = 10;
export const MAX_POPULATION_CAP = 360;

export interface CivilizationSnapshot {
  scenarioMode: ScenarioMode;
  campaignState: CampaignState;
  devAssisted: boolean;
  era: EraId;
  yearFloat: number;
  discoveredTechs: string[];
  activeResearchId: string | null;
  knowledge: KnowledgePools;
  environment: EnvironmentMetrics;
  infrastructure: InfrastructureMetrics;
  structures: StructureData[];
  projects: ConstructionProject[];
  deposits: SalvageDeposit[];
  knowledgeEntries: KnowledgeEntry[];
  villagers: VillagerData[];
  households: HouseholdData[];
  ancestryArchive: HistoricalPersonRecord[];
  populationHistory: PopulationHistorySample[];
  wildlife: WildlifeData[];
  villageCenter: { x: number; z: number };
  originalVillageCenter: { x: number; z: number };
  relocated: boolean;
  abandonedLogged: boolean;
  structureSeq: number;
  depositSeq: number;
  personSeq: number;
  householdSeq: number;
  initialPopulation: number;
  populationPeak: number;
  birthsTotal: number;
  deathsTotal: number;
  maxGeneration: number;
  initialTreeCount: number;
  victoryHoldYears: number;
}

function wrapAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

const ALL_RESOURCES: ResourceKind[] = [
  'food',
  'wood',
  'stone',
  'clay',
  'bricks',
  'ore',
  'metal',
  'fuel',
  'machinery',
  'electronics',
];

export class CivilizationSystem {
  scenarioMode: ScenarioMode = 'campaign';
  campaignState: CampaignState = 'intro';
  devAssisted = false;

  era: EraId = 'founding';
  yearFloat = 1.0;
  discoveredTechs = new Set<string>(['controlled_fire', 'primitive_tools']);
  activeResearchId: string | null = 'foraging_lore';
  knowledge: KnowledgePools = {
    survival: 0,
    agriculture: 0,
    engineering: 0,
    science: 0,
    institutional: 0,
  };

  environment: EnvironmentMetrics = {
    forestCover: 100,
    soilFertility: 84,
    pollution: 0,
    waterQuality: 96,
    ecologicalHealth: 94,
    droughtActive: false,
    diseaseActive: false,
  };

  infrastructure: InfrastructureMetrics = {
    powerProduced: 0,
    powerConsumed: 0,
    renewablePowerRatio: 1,
    waterCapacity: 28,
    waterDemand: 10,
    healthcareCapacity: 0,
    educationCapacity: 0,
    logisticsBonus: 1.0,
  };

  structures: StructureData[] = [];
  projects: ConstructionProject[] = [];
  deposits: SalvageDeposit[] = [];
  knowledgeEntries: KnowledgeEntry[] = [];
  villagers: VillagerData[] = [];
  households: HouseholdData[] = [];
  ancestryArchive = new Map<string, HistoricalPersonRecord>();
  populationHistory: PopulationHistorySample[] = [];
  wildlife: WildlifeData[] = [];

  readonly nav = new NavGrid();
  private readonly spatialHash = new SpatialHash<VillagerData>(8);

  villageCenter = { x: 134, z: 124 };
  originalVillageCenter = { x: 134, z: 124 };
  relocated = false;
  abandonedLogged = false;

  structureSeq = 0;
  depositSeq = 0;
  personSeq = 0;
  householdSeq = 0;

  initialPopulation = 10;
  populationPeak = 10;
  birthsTotal = 0;
  deathsTotal = 0;
  maxGeneration = 0;
  initialTreeCount = 180;
  victoryHoldYears = 0;

  private reservedResources = new Map<string, string>();
  private shelterOccupancy = new Map<string, number>();

  private structureCheckAccum = 0;
  private ecologyAccum = 0;
  private demographicAccum = 0;
  private productionAccum = 0;
  private plannerCooldown = 0;
  private lastHistorySampleYear = 0;
  private lastInteractionNavRev = -1;
  private pathSearchesThisTick = 0;
  private loggedMilestones = new Set<string>();
  private nearbyScratch: VillagerData[] = [];

  get year(): number {
    return Math.max(1, Math.floor(this.yearFloat));
  }

  /** Backward-compatible alias for `knowledgeEntries` */
  get knowledgeList(): KnowledgeEntry[] {
    return this.knowledgeEntries;
  }

  /** Derived aggregate view of ALL physical structure inventories */
  get stocks(): VillageStocks {
    const totals = createEmptyInventory();
    for (const s of this.structures) {
      if (s.state === 'ruined') continue;
      for (const k of ALL_RESOURCES) {
        totals[k] += Math.max(0, s.inventory[k]);
      }
    }
    let reservedWood = 0;
    let reservedStone = 0;
    for (const p of this.projects) {
      if (!p.active) continue;
      reservedWood += Math.max(0, p.woodRequired - p.woodDelivered);
      reservedStone += Math.max(0, p.stoneRequired - p.stoneDelivered);
    }
    return {
      ...totals,
      reservedWood,
      reservedStone,
    };
  }

  init(
    world: VoxelWorld,
    fluids: FluidHeatSystem,
    structures: StructureData[],
    villageCenter: { x: number; z: number },
    rng: SeededRNG,
    mode: ScenarioMode = 'campaign',
    initialTreeCount = 180
  ): void {
    this.scenarioMode = mode;
    this.campaignState = mode === 'campaign' ? 'intro' : 'developing';
    this.devAssisted = false;
    this.initialTreeCount = Math.max(1, initialTreeCount);

    this.era = mode === 'campaign' ? 'founding' : 'agricultural';
    this.yearFloat = 1.0;
    this.discoveredTechs =
      mode === 'campaign'
        ? new Set(['controlled_fire', 'primitive_tools'])
        : new Set([
            'controlled_fire',
            'primitive_tools',
            'woodworking',
            'foraging_lore',
            'crop_cultivation',
            'pottery_storage',
          ]);
    this.activeResearchId = mode === 'campaign' ? 'foraging_lore' : 'irrigation_wells';
    this.knowledge = {
      survival: mode === 'campaign' ? 2 : 25,
      agriculture: mode === 'campaign' ? 1 : 35,
      engineering: mode === 'campaign' ? 1 : 20,
      science: 0,
      institutional: 0,
    };

    this.environment = {
      forestCover: 100,
      soilFertility: 85,
      pollution: 0,
      waterQuality: 96,
      ecologicalHealth: 94,
      droughtActive: false,
      diseaseActive: false,
    };
    this.infrastructure = {
      powerProduced: 0,
      powerConsumed: 0,
      renewablePowerRatio: 1,
      waterCapacity: 32,
      waterDemand: mode === 'campaign' ? 10 : 32,
      healthcareCapacity: 0,
      educationCapacity: 0,
      logisticsBonus: 1.0,
    };

    this.structures = structures.map((s) => ({
      ...s,
      inventory: createEmptyInventory(s.inventory),
      reservedOut: createEmptyInventory(),
      interactionPoints: [],
      farm: s.farm ? { ...s.farm } : undefined,
    }));
    this.projects = [];
    this.deposits = [];
    this.knowledgeEntries = [];
    this.households = [];
    this.ancestryArchive.clear();
    this.populationHistory = [];
    this.reservedResources.clear();
    this.shelterOccupancy.clear();
    this.loggedMilestones.clear();

    this.villageCenter = { ...villageCenter };
    this.originalVillageCenter = { ...villageCenter };
    this.relocated = false;
    this.abandonedLogged = false;
    this.structureSeq = structures.length;
    this.depositSeq = 0;
    this.personSeq = 0;
    this.householdSeq = 0;
    this.birthsTotal = 0;
    this.deathsTotal = 0;
    this.maxGeneration = 0;
    this.victoryHoldYears = 0;

    this.structureCheckAccum = 0;
    this.ecologyAccum = 0;
    this.demographicAccum = 0;
    this.productionAccum = 0;
    this.plannerCooldown = 2.0;
    this.lastHistorySampleYear = 1;
    this.lastInteractionNavRev = -1;

    this.nav.sync(world, fluids, true);
    this.refreshInteractionPoints();

    const homes = this.structures.filter((s) => s.shelterCapacity > 0);

    if (mode === 'campaign') {
      // --- THE FIRST TEN: Exactly 5 male and 5 female persistent adult founders ---
      this.villagers = FOUNDER_PROFILES.map((fp, i) => {
        const id = `vil-${++this.personSeq}`;
        const home = homes[0] ?? null;
        const angle = (i / FOUNDER_PROFILES.length) * Math.PI * 2;
        const rawX = villageCenter.x + Math.cos(angle) * 4.5 + rng.range(-1, 1);
        const rawZ = villageCenter.z + Math.sin(angle) * 4.5 + rng.range(-1, 1);
        const snap = this.nav.snapToWalkable(rawX, rawZ, 0, false, 4);
        const sx = snap ? snap[0] * this.nav.cellSize + 1 : villageCenter.x;
        const sz = snap ? snap[1] * this.nav.cellSize + 1 : villageCenter.z;
        const sy = this.sampleWalkHeight(world, sx, sz);
        const facing = rng.range(0, Math.PI * 2);
        const appearance = chooseAppearanceForEra(rng, 'founding', fp.role, fp.sex);
        const birthYear = 1 - fp.age;

        const v: VillagerData = {
          id,
          name: fp.name,
          sex: fp.sex,
          ageYears: fp.age,
          birthYear,
          deathYear: null,
          deathCause: null,
          lifeStage: computeLifeStage(fp.age),
          isFounder: true,
          generation: 0,
          founderIds: [id],
          motherId: null,
          fatherId: null,
          partnerId: null,
          childIds: [],
          householdId: null,
          birthCooldownYears: rng.range(0.5, 2.0),
          education: 0.12,
          skills: createEmptySkills(rng, 0.14),
          role: fp.role,
          status: 'alive',
          x: sx,
          y: sy,
          z: sz,
          prevX: sx,
          prevY: sy,
          prevZ: sz,
          vy: 0,
          grounded: true,
          inWaterDepth: 0,
          insideStructureId: null,
          simLod: 'high',
          facing,
          targetFacing: facing,
          speed: 0,
          hunger: rng.range(8, 22),
          thirst: rng.range(8, 20),
          energy: rng.range(78, 96),
          health: 100,
          fear: 0,
          injured: false,
          diseased: false,
          homeId: home ? home.id : null,
          carryingKind: 'none',
          carryingAmount: 0,
          reservedStoreId: null,
          reservedStoreKind: 'none',
          reservedStoreAmount: 0,
          activity: 'idle',
          actionPhase: 'selecting',
          activeToolVisual: 'none',
          goalLabel: 'Awakening beneath Sleeping Mountain',
          reasonLabel: 'One of The First Ten',
          destinationLabel: "Founders' Hearth",
          targetKey: null,
          targetX: sx,
          targetZ: sz,
          targetStructureId: null,
          targetProjectId: null,
          targetDepositId: null,
          socialPartnerId: null,
          reservedResourceKey: null,
          path: [],
          pathIndex: 0,
          pathStatus: 'none',
          actionTimer: 0,
          actionDuration: 1,
          decisionCooldown: rng.range(0.1, 0.9),
          reconsiderTimer: rng.range(1.2, 2.4),
          commitmentUntilTick: 0,
          startleTimer: 0,
          stuckTicks: 0,
          lastProgressX: sx,
          lastProgressZ: sz,
          caution: rng.range(0.25, 0.85),
          curiosity: rng.range(0.30, 0.92),
          diligence: rng.range(0.50, 0.96),
          sociability: rng.range(0.35, 0.92),
          adaptability: rng.range(0.40, 0.92),
          cooperation: rng.range(0.45, 0.96),
          animPhase: rng.range(0, Math.PI * 2),
          appearance,
          lastHeardDangerTick: -999,
          failedTargets: [],
          lastUtilityScores: [],
          friendIds: [`vil-${((i + 1) % 10) + 1}`, `vil-${((i + 3) % 10) + 1}`],
          history: [{ day: 1, year: 1, text: 'Awakened among The First Ten beneath Sleeping Mountain' }],
        };
        this.ancestryArchive.set(v.id, createArchiveRecordFromVillager(v));
        return v;
      });
    } else {
      // --- SANDBOX MODE: 32 villagers ---
      const allNames = [
        ...FOUNDER_PROFILES.map((f) => ({ name: f.name, sex: f.sex })),
        ...DESCENDANT_MALE_NAMES.slice(0, 11).map((name) => ({ name, sex: 'male' as const })),
        ...DESCENDANT_FEMALE_NAMES.slice(0, 11).map((name) => ({ name, sex: 'female' as const })),
      ];
      const roles: VillagerRole[] = ['farmer', 'builder', 'forager', 'scout'];
      this.villagers = allNames.slice(0, 32).map((person, i) => {
        const id = `vil-${++this.personSeq}`;
        const role = roles[i % roles.length];
        const home = homes[i % Math.max(1, homes.length)] ?? null;
        const ip = home && home.interactionPoints.length > 0 ? home.interactionPoints[0] : null;
        const rawX = ip ? ip.x + rng.range(-1.5, 1.5) : villageCenter.x + rng.range(-8, 8);
        const rawZ = ip ? ip.z + rng.range(-1.5, 1.5) : villageCenter.z + rng.range(-8, 8);
        const snap = this.nav.snapToWalkable(rawX, rawZ, 0, false, 4);
        const sx = snap ? snap[0] * this.nav.cellSize + 1 : villageCenter.x;
        const sz = snap ? snap[1] * this.nav.cellSize + 1 : villageCenter.z;
        const sy = this.sampleWalkHeight(world, sx, sz);
        const age = rng.int(19, 44);
        const facing = rng.range(0, Math.PI * 2);
        const appearance = chooseAppearanceForEra(rng, 'agricultural', role, person.sex);

        const v: VillagerData = {
          id,
          name: person.name,
          sex: person.sex,
          ageYears: age,
          birthYear: 1 - age,
          deathYear: null,
          deathCause: null,
          lifeStage: computeLifeStage(age),
          isFounder: true,
          generation: 0,
          founderIds: [id],
          motherId: null,
          fatherId: null,
          partnerId: null,
          childIds: [],
          householdId: null,
          birthCooldownYears: rng.range(1, 3),
          education: 0.2,
          skills: createEmptySkills(rng, 0.2),
          role,
          status: 'alive',
          x: sx,
          y: sy,
          z: sz,
          prevX: sx,
          prevY: sy,
          prevZ: sz,
          vy: 0,
          grounded: true,
          inWaterDepth: 0,
          insideStructureId: null,
          simLod: 'high',
          facing,
          targetFacing: facing,
          speed: 0,
          hunger: rng.range(8, 26),
          thirst: rng.range(8, 24),
          energy: rng.range(72, 96),
          health: 100,
          fear: 0,
          injured: false,
          diseased: false,
          homeId: home ? home.id : null,
          carryingKind: 'none',
          carryingAmount: 0,
          reservedStoreId: null,
          reservedStoreKind: 'none',
          reservedStoreAmount: 0,
          activity: 'idle',
          actionPhase: 'selecting',
          activeToolVisual: 'none',
          goalLabel: 'Observing the valley',
          reasonLabel: 'Calm morning',
          destinationLabel: home ? home.name : 'Village green',
          targetKey: null,
          targetX: sx,
          targetZ: sz,
          targetStructureId: null,
          targetProjectId: null,
          targetDepositId: null,
          socialPartnerId: null,
          reservedResourceKey: null,
          path: [],
          pathIndex: 0,
          pathStatus: 'none',
          actionTimer: 0,
          actionDuration: 1,
          decisionCooldown: rng.range(0.1, 1.2),
          reconsiderTimer: rng.range(1.2, 2.5),
          commitmentUntilTick: 0,
          startleTimer: 0,
          stuckTicks: 0,
          lastProgressX: sx,
          lastProgressZ: sz,
          caution: rng.range(0.20, 0.88),
          curiosity: rng.range(0.20, 0.90),
          diligence: rng.range(0.45, 0.96),
          sociability: rng.range(0.25, 0.90),
          adaptability: rng.range(0.30, 0.90),
          cooperation: rng.range(0.35, 0.95),
          animPhase: rng.range(0, Math.PI * 2),
          appearance,
          lastHeardDangerTick: -999,
          failedTargets: [],
          lastUtilityScores: [],
          friendIds: [`vil-${((i + 1) % 32) + 1}`, `vil-${((i + 5) % 32) + 1}`],
          history: [{ day: 1, year: 1, text: `Settled at ${home ? home.name : 'Sleeping Mountain'}` }],
        };
        this.ancestryArchive.set(v.id, createArchiveRecordFromVillager(v));
        return v;
      });
    }

    this.initialPopulation = this.villagers.length;
    this.populationPeak = this.initialPopulation;
    this.populationHistory.push({
      year: 1,
      population: this.initialPopulation,
      era: this.era,
      births: 0,
      deaths: 0,
      ecologicalHealth: this.environment.ecologicalHealth,
    });

    // Wildlife
    this.wildlife = [];
    for (let i = 0; i < 14; i++) {
      const rx = rng.range(world.sizeX * 0.16, world.sizeX * 0.86);
      const rz = rng.range(world.sizeZ * 0.24, world.sizeZ * 0.86);
      if (fluids.getWaterAt(rx, rz) > 0.2 || !this.nav.isWalkableVoxel(rx, rz)) continue;
      const ry = world.getGroundHeight(rx, rz);
      this.wildlife.push({
        id: `wild-rabbit-${i + 1}`,
        species: 'rabbit',
        x: rx,
        y: ry,
        z: rz,
        prevX: rx,
        prevY: ry,
        prevZ: rz,
        facing: rng.range(0, Math.PI * 2),
        vx: 0,
        vz: 0,
        vy: 0,
        state: 'graze',
        timer: rng.range(1, 4),
        color: rng.pick(['#CFC5B6', '#B29B84', '#DFD8CC']),
        animPhase: rng.range(0, Math.PI * 2),
        alive: true,
      });
    }
    for (let i = 0; i < 12; i++) {
      const bx = rng.range(world.sizeX * 0.25, world.sizeX * 0.90);
      const bz = rng.range(world.sizeZ * 0.16, world.sizeZ * 0.82);
      const by = world.getGroundHeight(bx, bz);
      this.wildlife.push({
        id: `wild-bird-${i + 1}`,
        species: 'bird',
        x: bx,
        y: by,
        z: bz,
        prevX: bx,
        prevY: by,
        prevZ: bz,
        facing: rng.range(0, Math.PI * 2),
        vx: 0,
        vz: 0,
        vy: 0,
        state: 'idle',
        timer: rng.range(1, 3.5),
        color: rng.pick(['#DCE0DC', '#C99B6B', '#6A7B86']),
        animPhase: rng.range(0, Math.PI * 2),
        alive: true,
      });
    }
  }

  dismissIntro(): void {
    if (this.campaignState === 'intro') {
      this.campaignState = 'developing';
    }
  }

  continuePostVictorySandbox(): void {
    if (this.campaignState === 'victory') {
      this.campaignState = 'post_victory';
    }
  }

  refreshInteractionPoints(): void {
    this.lastInteractionNavRev = this.nav.navRevision;
    for (const s of this.structures) {
      if (s.state === 'ruined') {
        s.interactionPoints = [];
      } else {
        s.interactionPoints = this.nav.computeStructureInteractionPoints(s);
      }
    }
  }

  notifyLocalDisturbance(
    x: number,
    z: number,
    radius: number,
    tick: number,
    fearBoost = 55,
    impactDamage = 0,
    day = 1
  ): void {
    for (const v of this.villagers) {
      if (v.status !== 'alive') continue;
      const d = Math.hypot(v.x - x, v.z - z);
      if (d <= radius) {
        // Exit building occupancy immediately on nearby disaster!
        if (v.insideStructureId) {
          this.exitStructureOccupancy(v);
        }
        const factor = 1 - d / radius;
        v.fear = Math.min(100, v.fear + fearBoost * (0.4 + 0.6 * factor) * (0.65 + v.caution * 0.6));
        v.lastHeardDangerTick = tick;

        if (impactDamage > 0 && d < radius * 0.42) {
          // Arcologies provide seismic/impact resilience bonus nearby
          const dmg = impactDamage * (1 - d / (radius * 0.42));
          v.health = Math.max(0, v.health - dmg);
          v.vy = Math.max(v.vy, 4.5 * factor);
          v.grounded = false;
          if (v.health < 65 && !v.injured) {
            v.injured = true;
            this.pushHistory(v, day, 'Injured by disaster impact');
          }
        }

        if (v.fear >= 42 && v.activity !== 'evacuating') {
          this.interruptVillagerAction(v, 'Startled by nearby disturbance');
        }
      }
    }
    for (const w of this.wildlife) {
      if (!w.alive) continue;
      const d = Math.hypot(w.x - x, w.z - z);
      if (d <= radius * 1.15) {
        const ang = Math.atan2(w.z - z, w.x - x);
        w.state = w.species === 'bird' ? 'fly' : 'flee';
        w.facing = ang;
        w.vx = Math.cos(ang) * (w.species === 'bird' ? 9.5 : 5.8);
        w.vz = Math.sin(ang) * (w.species === 'bird' ? 9.5 : 5.8);
        w.timer = 3.0;
      }
    }
  }

  private exitStructureOccupancy(v: VillagerData): void {
    if (!v.insideStructureId) return;
    const st = this.structures.find((s) => s.id === v.insideStructureId);
    if (st && st.interactionPoints.length > 0) {
      const ip = st.interactionPoints[0];
      v.x = ip.x;
      v.z = ip.z;
      v.prevX = ip.x;
      v.prevZ = ip.z;
    }
    v.insideStructureId = null;
    v.simLod = 'high';
  }

  private pushHistory(v: VillagerData, day: number, text: string): void {
    if (v.history.length > 0 && v.history[0].text === text) return;
    v.history.unshift({ day, year: this.year, text });
    if (v.history.length > 8) v.history.length = 8;
    syncArchiveRecord(this.ancestryArchive, v);
  }

  interruptVillagerAction(v: VillagerData, reason: string): void {
    this.releaseVillagerReservations(v);
    if (v.insideStructureId) {
      this.exitStructureOccupancy(v);
    }
    v.actionPhase = 'interrupted';
    v.actionTimer = 0;
    v.path = [];
    v.pathIndex = 0;
    v.targetStructureId = null;
    v.targetProjectId = null;
    v.targetDepositId = null;
    v.socialPartnerId = null;
    v.activeToolVisual = 'none';
    v.decisionCooldown = 0;
    v.commitmentUntilTick = 0;
    v.reasonLabel = reason;
    if (v.activity !== 'evacuating' && v.activity !== 'startled') {
      v.activity = 'startled';
      v.startleTimer = 0.35;
      v.goalLabel = 'Startled — assessing danger';
    }
  }

  private releaseVillagerReservations(v: VillagerData): void {
    if (v.reservedResourceKey) {
      if (this.reservedResources.get(v.reservedResourceKey) === v.id) {
        this.reservedResources.delete(v.reservedResourceKey);
      }
      v.reservedResourceKey = null;
    }
    if (v.reservedStoreId && v.reservedStoreKind !== 'none' && v.reservedStoreAmount > 0) {
      const st = this.structures.find((s) => s.id === v.reservedStoreId);
      if (st) {
        st.reservedOut[v.reservedStoreKind] = Math.max(
          0,
          st.reservedOut[v.reservedStoreKind] - v.reservedStoreAmount
        );
      }
    }
    v.reservedStoreId = null;
    v.reservedStoreKind = 'none';
    v.reservedStoreAmount = 0;

    if (v.targetDepositId) {
      const dep = this.deposits.find((d) => d.id === v.targetDepositId);
      if (dep && dep.reservedBy === v.id) dep.reservedBy = null;
    }
    if (v.targetProjectId) {
      const proj = this.projects.find((p) => p.id === v.targetProjectId);
      if (proj) {
        proj.assignedWorkerIds = proj.assignedWorkerIds.filter((id) => id !== v.id);
      }
    }
  }

  spawnSalvageDeposit(
    x: number,
    y: number,
    z: number,
    kind: ResourceKind,
    amount: number,
    sourceLabel: string
  ): void {
    if (amount < 1) return;
    const rounded = Math.round(amount);
    const existing = this.deposits.find(
      (d) => d.kind === kind && Math.hypot(d.x - x, d.z - z) < 3.5 && !d.reservedBy
    );
    if (existing) {
      existing.amount += rounded;
      return;
    }
    this.deposits.push({
      id: `dep-${++this.depositSeq}`,
      x,
      y,
      z,
      kind,
      amount: rounded,
      reservedBy: null,
      sourceLabel,
    });
    if (this.deposits.length > 56) {
      this.deposits.shift();
    }
  }

  getLivingCount(): number {
    let c = 0;
    for (const v of this.villagers) if (v.status !== 'deceased') c++;
    return c;
  }

  getDeceasedCount(): number {
    return this.deathsTotal;
  }

  getAgeDistribution(): Record<LifeStage, number> {
    const dist: Record<LifeStage, number> = {
      infant: 0,
      child: 0,
      adolescent: 0,
      adult: 0,
      elder: 0,
    };
    for (const v of this.villagers) {
      if (v.status !== 'deceased') dist[v.lifeStage]++;
    }
    return dist;
  }

  getTotalShelterCapacity(): number {
    let cap = 0;
    for (const s of this.structures) {
      if (s.shelterCapacity > 0 && (s.state === 'intact' || s.state === 'damaged')) {
        const powerFactor = s.powerDemand > 0 && !s.powered ? 0.55 : 1.0;
        const damageFactor = s.state === 'intact' ? 1.0 : 0.5;
        cap += Math.max(1, Math.floor(s.shelterCapacity * damageFactor * powerFactor));
      }
    }
    return cap;
  }

  getActiveCommunityRegions(): number[] {
    const regions = new Set<number>();
    for (const v of this.villagers) {
      if (v.status === 'deceased') continue;
      const r = this.nav.getRegionAtVoxel(v.x, v.z);
      if (r !== 0) regions.add(r);
    }
    return Array.from(regions);
  }

  getActiveResearchProgress(): { name: string | null; progress: number } {
    if (!this.activeResearchId) return { name: null, progress: 1 };
    const tech = TECH_BY_ID.get(this.activeResearchId);
    if (!tech) return { name: null, progress: 0 };
    const pool = this.knowledge[tech.domain];
    const progress = tech.knowledgeCost <= 0 ? 1 : Math.max(0, Math.min(1, pool / tech.knowledgeCost));
    return { name: tech.name, progress };
  }

  getActiveWarning(): string | null {
    const alive = this.getLivingCount();
    if (alive === 0) return 'Humanity Extinct';
    if (this.environment.droughtActive) return 'Severe Drought';
    if (this.environment.diseaseActive) return 'Epidemic Outbreak';
    if (this.infrastructure.powerConsumed > this.infrastructure.powerProduced) return 'Power Grid Deficit';
    if (this.environment.pollution > 58) return 'Heavy Industrial Smog';
    if (this.stocks.food < alive * 0.8 && this.year > 3) return 'Food Shortage';
    if (this.getTotalShelterCapacity() < alive * 0.7 && this.year > 3) return 'Housing Shortage';
    return null;
  }

  getSettlementStatus(volcano: VolcanoController): SettlementStatus {
    const alive = this.getLivingCount();
    if (alive === 0) return 'Abandoned';

    if (this.campaignState === 'victory' || this.campaignState === 'post_victory') {
      if (volcano.phase === 'ERUPTING') return 'Evacuating';
      return 'Golden Age';
    }

    let evacCount = 0;
    let buildingCount = 0;
    let avgHealth = 0;
    let avgFear = 0;

    for (const v of this.villagers) {
      if (v.status === 'deceased') continue;
      if (v.activity === 'evacuating' || v.activity === 'startled' || v.activity === 'trapped') evacCount++;
      if (v.activity === 'building' || v.activity === 'repairing' || v.activity === 'salvaging') buildingCount++;
      avgHealth += v.health;
      avgFear += v.fear;
    }
    avgHealth /= alive;
    avgFear /= alive;

    if (evacCount >= Math.max(2, Math.floor(alive * 0.22)) || avgFear > 40) return 'Evacuating';
    if (volcano.phase === 'UNREST' || volcano.phase === 'ERUPTING' || avgFear > 18) return 'Alert';

    // Check catastrophic loss relative to peak or initial population
    const refPop = Math.max(this.initialPopulation, Math.min(32, this.populationPeak));
    if (alive < refPop * 0.45) {
      return avgHealth < 55 || this.stocks.food < alive * 0.5 ? 'Declining' : 'Struggling';
    }

    const communities = this.getActiveCommunityRegions();
    if (communities.length > 1) return 'Isolated';

    const shelterCap = this.getTotalShelterCapacity();
    const activeProjs = this.projects.some((p) => p.active);

    if (this.scenarioMode === 'campaign' && this.era === 'founding' && this.year <= 4 && avgHealth > 70) {
      return 'Founding';
    }

    if (shelterCap < alive * 0.5 && !activeProjs) return 'Displaced';
    if (this.relocated && !activeProjs && avgHealth > 68 && shelterCap >= alive) {
      return 'Relocated';
    }
    if (activeProjs || buildingCount > 0 || shelterCap < alive) {
      if (avgHealth < 55 || (this.stocks.food < alive * 0.4 && this.year > 3)) return 'Struggling';
      return this.scenarioMode === 'sandbox' ? 'Recovering' : alive > this.initialPopulation ? 'Growing' : 'Recovering';
    }
    if (avgHealth < 60 || (this.stocks.food < alive * 0.5 && this.year > 3)) return 'Struggling';
    if (this.scenarioMode === 'campaign' && alive >= 45 && avgHealth > 82 && this.environment.ecologicalHealth > 75) {
      return 'Prospering';
    }
    return 'Stable';
  }

  step(
    dt: number,
    yearsDelta: number,
    tick: number,
    day: number,
    timeOfDay: number,
    world: VoxelWorld,
    fluids: FluidHeatSystem,
    volcano: VolcanoController,
    events: EventBus,
    rng: SeededRNG,
    selectedVillagerId: string | null = null
  ): void {
    this.pathSearchesThisTick = 0;
    if (this.campaignState !== 'extinction') {
      this.yearFloat += yearsDelta;
    }

    this.nav.sync(world, fluids);
    if (this.nav.navRevision !== this.lastInteractionNavRev) {
      this.refreshInteractionPoints();
    }

    // Rebuild spatial hash & shelter occupancy O(N)
    this.spatialHash.clear();
    this.shelterOccupancy.clear();
    for (const s of this.structures) s.occupantCount = 0;

    let outdoorIndex = 0;
    const totalAlive = this.getLivingCount();

    for (const v of this.villagers) {
      if (v.status === 'deceased') continue;

      if (v.homeId) {
        this.shelterOccupancy.set(v.homeId, (this.shelterOccupancy.get(v.homeId) ?? 0) + 1);
      }

      // Assign scalable 3-tier simulation LOD (`high`, `reduced`, `occupied`)
      const isUrgent =
        v.id === selectedVillagerId ||
        v.fear > 25 ||
        v.health < 55 ||
        v.thirst > 74 ||
        v.hunger > 74 ||
        v.activity === 'evacuating' ||
        v.activity === 'building';

      if (isUrgent || totalAlive <= 64 || outdoorIndex < 64) {
        if (v.insideStructureId) this.exitStructureOccupancy(v);
        v.simLod = 'high';
        outdoorIndex++;
        this.spatialHash.insert(v);
      } else if (outdoorIndex < 150) {
        if (v.insideStructureId) this.exitStructureOccupancy(v);
        v.simLod = 'reduced';
        outdoorIndex++;
        this.spatialHash.insert(v);
      } else {
        // Tier 3: Urban building occupancy for large industrial/modern/tomorrow cities (150..360+ citizens!)
        const host = this.findUrbanHostStructure(v);
        if (host) {
          v.insideStructureId = host.id;
          v.simLod = 'occupied';
          v.x = host.centerX;
          v.z = host.centerZ;
          v.prevX = v.x;
          v.prevZ = v.z;
          host.occupantCount = (host.occupantCount ?? 0) + 1;
        } else {
          v.insideStructureId = null;
          v.simLod = 'reduced';
          outdoorIndex++;
          this.spatialHash.insert(v);
        }
      }
    }

    // 1. Periodic structure integrity, storage-loss drops, infrastructure grid & agriculture (0.8s)
    this.structureCheckAccum += dt;
    if (this.structureCheckAccum >= 0.8) {
      const stepDt = this.structureCheckAccum;
      this.structureCheckAccum = 0;
      this.stepStructuresAndFarms(stepDt, world, fluids, events);
      this.recomputeInfrastructure();
    }

    // 2. Production chains & technology research progression (1.2s)
    this.productionAccum += dt;
    if (this.productionAccum >= 1.2) {
      const pDt = this.productionAccum;
      this.productionAccum = 0;
      this.stepProductionAndResearch(pDt, tick, day, events);
    }

    // 3. Demographics: aging, life stages, households, births & natural mortality (1.5s)
    this.demographicAccum += dt;
    if (this.demographicAccum >= 1.5 && this.scenarioMode === 'campaign') {
      const dDt = this.demographicAccum;
      this.demographicAccum = 0;
      this.stepDemographics(dDt, day, world, fluids, events, rng);
    }

    // 4. Forest renewal, berry bush regrowth & environmental sustainability metrics (4.0s)
    this.ecologyAccum += dt;
    if (this.ecologyAccum >= 4.0) {
      const eDt = this.ecologyAccum;
      this.ecologyAccum = 0;
      this.stepEcologyAndSustainability(eDt, world, fluids, volcano, rng);
    }

    // 5. Autonomous Urban & Recovery Planner
    if (this.plannerCooldown > 0) this.plannerCooldown -= dt;
    if (this.plannerCooldown <= 0 && totalAlive > 0) {
      this.evaluateAutonomousUrbanPlanning(world, fluids, volcano, events);
    }

    // 6. Step individual human citizens across LOD tiers
    const isNight = timeOfDay < 0.23 || timeOfDay > 0.80;
    for (let i = 0; i < this.villagers.length; i++) {
      const v = this.villagers[i];
      if (v.status === 'deceased') continue;
      if (yearsDelta > 0) {
        v.ageYears += yearsDelta;
        if (v.birthCooldownYears > 0) {
          v.birthCooldownYears = Math.max(0, v.birthCooldownYears - yearsDelta);
        }
      }

      if (v.simLod === 'occupied') {
        this.stepOccupiedUrbanCitizen(v, dt, day, world, fluids, events);
      } else {
        this.stepVillager(v, i, dt, tick, day, isNight, world, fluids, volcano, events, rng);
      }
    }

    // 7. Campaign state, victory hold & extinction check
    this.updateCampaignOutcome(yearsDelta, volcano, events);

    // Sample historical population chart every 4 years
    if (this.year >= this.lastHistorySampleYear + 4) {
      this.lastHistorySampleYear = this.year;
      this.populationHistory.push({
        year: this.year,
        population: this.getLivingCount(),
        era: this.era,
        births: this.birthsTotal,
        deaths: this.deathsTotal,
        ecologicalHealth: Math.round(this.environment.ecologicalHealth),
      });
      if (this.populationHistory.length > 140) {
        this.populationHistory.shift();
      }
    }

    // Prune excess long-deceased bodies from live array while keeping 100% in ancestryArchive!
    let deadInArr = 0;
    for (const v of this.villagers) if (v.status === 'deceased') deadInArr++;
    if (deadInArr > 40) {
      let toDrop = deadInArr - 24;
      this.villagers = this.villagers.filter((v) => {
        if (v.status === 'deceased' && toDrop > 0) {
          syncArchiveRecord(this.ancestryArchive, v);
          toDrop--;
          return false;
        }
        return true;
      });
    }

    this.stepWildlife(dt, world, fluids, rng);
  }

  private findUrbanHostStructure(v: VillagerData): StructureData | null {
    if (v.homeId) {
      const home = this.structures.find(
        (s) =>
          s.id === v.homeId &&
          s.state === 'intact' &&
          (s.kind === 'tenement' || s.kind === 'apartment' || s.kind === 'arcology' || s.kind === 'manor')
      );
      if (home) return home;
    }
    return (
      this.structures.find(
        (s) =>
          s.state === 'intact' &&
          (s.kind === 'arcology' || s.kind === 'apartment' || s.kind === 'tenement' || s.kind === 'factory' || s.kind === 'university')
      ) ?? null
    );
  }

  private stepOccupiedUrbanCitizen(
    v: VillagerData,
    dt: number,
    day: number,
    world: VoxelWorld,
    fluids: FluidHeatSystem,
    events: EventBus
  ): void {
    const host = v.insideStructureId ? this.structures.find((s) => s.id === v.insideStructureId) : null;
    if (
      !host ||
      host.state !== 'intact' ||
      fluids.getHeatAt(host.centerX, host.centerZ) > 0.22 ||
      fluids.getWaterAt(host.centerX, host.centerZ) > 0.9
    ) {
      this.exitStructureOccupancy(v);
      return;
    }

    // Consume real physical food & water from reachable connected storage!
    v.hunger = Math.min(100, v.hunger + 0.22 * dt);
    v.thirst = Math.min(100, v.thirst + 0.28 * dt);
    v.energy = Math.min(100, v.energy + 1.5 * dt);

    if (v.thirst > 58) {
      if (this.infrastructure.waterCapacity >= 8 || fluids.getTotalWaterVolume() > 100) {
        v.thirst = Math.max(0, v.thirst - 52);
      }
    }
    if (v.hunger > 58) {
      const store = this.structures.find(
        (s) => s.state !== 'ruined' && s.inventory.food >= 1.2 && this.areStructuresConnected(host, s)
      );
      if (store) {
        store.inventory.food = Math.max(0, store.inventory.food - 1.2);
        v.hunger = Math.max(0, v.hunger - 56);
      } else {
        // Exit building to forage or seek food if city stores run dry!
        this.exitStructureOccupancy(v);
        return;
      }
    }

    // Contribute real knowledge/skills according to profession
    if (v.role === 'researcher') {
      this.knowledge.science += 0.35 * dt;
      v.skills.research = Math.min(1, v.skills.research + 0.004 * dt);
    } else if (v.role === 'engineer' || v.role === 'craftsman') {
      this.knowledge.engineering += 0.25 * dt;
    }

    if (v.hunger >= 98 || v.thirst >= 98) {
      v.health -= 2.5 * dt;
      if (v.health <= 0) {
        this.recordCitizenDeath(v, v.thirst >= 98 ? 'dehydration' : 'starvation', day, events);
      }
    } else {
      v.health = Math.min(100, v.health + 1.5 * dt);
    }
    void world;
  }

  private stepStructuresAndFarms(
    stepDt: number,
    world: VoxelWorld,
    fluids: FluidHeatSystem,
    events: EventBus
  ): void {
    let anyStructChanged = false;

    for (const s of this.structures) {
      const prevState = s.state;
      const changed = evaluateStructureIntegrity(world, s);
      if (changed) {
        anyStructChanged = true;
        events.emit('structure_damaged', {
          structureId: s.id,
          name: s.name,
          kind: s.kind,
          state: s.state,
          x: s.centerX,
          z: s.centerZ,
        });

        if (s.state === 'ruined' && prevState !== 'ruined') {
          for (const rk of ALL_RESOURCES) {
            const amt = s.inventory[rk];
            if (amt >= 2) {
              this.spawnSalvageDeposit(
                s.centerX + (rk === 'wood' ? -1.5 : 1.5),
                s.minY,
                s.centerZ,
                rk,
                Math.floor(amt * 0.55),
                `Ruined ${s.name}`
              );
            }
            s.inventory[rk] = 0;
            s.reservedOut[rk] = 0;
          }
          if (s.woodInvested >= 3) {
            this.spawnSalvageDeposit(s.centerX, s.minY, s.centerZ + 1.5, 'wood', Math.floor(s.woodInvested * 0.4), `${s.name} timbers`);
          }
          // Eject any occupants safely outside
          for (const v of this.villagers) {
            if (v.insideStructureId === s.id) this.exitStructureOccupancy(v);
          }
        }
      }

      // Genuine crop lifecycle for Farms & Vertical Farms
      if ((s.kind === 'farm' || s.kind === 'vertical_farm') && s.farm) {
        const isVert = s.kind === 'vertical_farm';
        const heat = fluids.getHeatAt(s.centerX, s.centerZ);
        const lava = fluids.getLavaAt(s.centerX, s.centerZ);
        const flood = fluids.getWaterAt(s.centerX, s.centerZ);

        if (s.state === 'ruined' || lava > 0.04 || heat > 0.42 || (!isVert && flood > 0.95)) {
          s.farm.stage = 'damaged';
          s.farm.growthProgress = 0;
          s.farm.yieldReady = 0;
        } else {
          if (s.farm.stage === 'damaged' && s.state === 'intact' && heat < 0.15 && flood < 0.35) {
            s.farm.stage = 'uncultivated';
          }

          if (isVert && s.powered && s.farm.stage === 'uncultivated') {
            // Automated vertical hydroponics self-seeds when powered!
            s.farm.stage = 'planted';
            s.farm.growthProgress = 0.15;
          }

          let nearWater = isVert || this.infrastructure.waterCapacity > 35;
          if (!nearWater) {
            for (let wz = Math.max(2, s.minZ - 10); wz <= Math.min(world.sizeZ - 3, s.maxZ + 10); wz += 4) {
              for (let wx = Math.max(2, s.minX - 10); wx <= Math.min(world.sizeX - 3, s.maxX + 10); wx += 4) {
                if (fluids.getWaterAt(wx, wz) > 0.18) {
                  nearWater = true;
                  break;
                }
              }
              if (nearWater) break;
            }
          }
          const droughtMul = this.environment.droughtActive && !isVert ? 0.38 : 1.0;
          const fertMul = isVert ? (s.powered ? 1.85 : 0.45) : (this.environment.soilFertility / 85);
          s.farm.moisture = (nearWater ? 0.88 : 0.55) * droughtMul;

          if (s.farm.stage === 'planted' || s.farm.stage === 'growing') {
            const rate = (0.022 + s.farm.moisture * 0.018 + s.farm.tendedBonus * 0.022) * fertMul;
            s.farm.growthProgress = Math.min(1, s.farm.growthProgress + rate * stepDt);
            s.farm.tendedBonus = Math.max(0, s.farm.tendedBonus - 0.03 * stepDt);
            if (s.farm.growthProgress >= 0.35 && s.farm.stage === 'planted') {
              s.farm.stage = 'growing';
            }
            if (s.farm.growthProgress >= 1) {
              s.farm.stage = 'mature';
              s.farm.yieldReady = isVert ? (s.powered ? 34 : 10) : 18;
            }
          }
        }
      }
    }

    // Reassess active construction projects if site becomes dangerous
    for (const p of this.projects) {
      if (!p.active) continue;
      if (fluids.getLavaAt(p.x, p.z) > 0.04 || fluids.getHeatAt(p.x, p.z) > 0.36) {
        p.stage = 'abandoned';
        p.active = false;
      }
    }

    if (anyStructChanged) {
      this.refreshInteractionPoints();
    }
  }

  recomputeInfrastructure(): void {
    let powerProduced = 0;
    let cleanPower = 0;
    let powerConsumed = 0;
    let waterCap = this.environment.droughtActive ? 14 : 30;
    let healthCap = 0;
    let eduCap = 0;
    let hasTransit = false;
    let bridgeCount = 0;

    // First sum power generators (only completed intact/damaged generators produce power!)
    for (const s of this.structures) {
      if (s.state === 'ruined' || s.state === 'under_construction') {
        s.powered = false;
        continue;
      }
      const dmgMul = s.state === 'intact' ? 1.0 : 0.5;
      if (s.kind === 'watermill') {
        const out = Math.round(7 * dmgMul);
        powerProduced += out;
        cleanPower += out;
      } else if (s.kind === 'power_plant') {
        // Requires fuel (coal) or wood fallback!
        const fuelStore = this.structures.find((st) => st.state !== 'ruined' && st.inventory.fuel >= 0.3);
        const woodStore = !fuelStore ? this.structures.find((st) => st.state !== 'ruined' && st.inventory.wood >= 0.6) : null;
        s.activeRecipeId = fuelStore ? 'burn_coal' : woodStore ? 'burn_wood' : null;
        if (fuelStore) {
          fuelStore.inventory.fuel = Math.max(0, fuelStore.inventory.fuel - 0.18);
          powerProduced += Math.round(24 * dmgMul);
          this.environment.pollution = Math.min(100, this.environment.pollution + 0.22);
        } else if (woodStore) {
          woodStore.inventory.wood = Math.max(0, woodStore.inventory.wood - 0.3);
          powerProduced += Math.round(10 * dmgMul);
          this.environment.pollution = Math.min(100, this.environment.pollution + 0.12);
        }
      } else if (s.kind === 'solar_spire') {
        const out = Math.round(38 * dmgMul);
        powerProduced += out;
        cleanPower += out;
      } else if (s.kind === 'arcology') {
        const out = Math.round(5 * dmgMul);
        powerProduced += out;
        cleanPower += out;
      }
    }

    // Allocate power across demanding facilities (prioritizing hospitals, water treatment, vertical farms, factories, towers)
    let remainingPower = powerProduced;
    const priorityOrder: StructureKind[] = [
      'water_treatment',
      'hospital',
      'vertical_farm',
      'factory',
      'university',
      'arcology',
      'apartment',
      'transit_hub',
      'tenement',
      'warehouse',
    ];

    const sorted = [...this.structures].sort(
      (a, b) => priorityOrder.indexOf(a.kind) - priorityOrder.indexOf(b.kind)
    );

    for (const s of sorted) {
      if (s.state === 'ruined' || s.state === 'under_construction') {
        s.powered = false;
        continue;
      }
      if (s.powerDemand <= 0) {
        s.powered = true;
      } else {
        powerConsumed += s.powerDemand;
        if (remainingPower >= s.powerDemand) {
          remainingPower -= s.powerDemand;
          s.powered = true;
        } else {
          s.powered = false;
        }
      }

      const effMul = (s.state === 'intact' ? 1.0 : 0.5) * (s.powerDemand > 0 && !s.powered ? 0.2 : 1.0);
      if (s.kind === 'well') waterCap += Math.round(18 * effMul);
      else if (s.kind === 'water_treatment') waterCap += Math.round(75 * effMul);
      else if (s.kind === 'arcology') waterCap += Math.round(10 * effMul);
      else if (s.kind === 'clinic') healthCap += Math.round(26 * effMul);
      else if (s.kind === 'hospital') healthCap += Math.round(95 * effMul);
      else if (s.kind === 'library') eduCap += Math.round(18 * effMul);
      else if (s.kind === 'school') eduCap += Math.round(36 * effMul);
      else if (s.kind === 'university') eduCap += Math.round(105 * effMul);
      else if (s.kind === 'transit_hub' && s.powered) hasTransit = true;
      else if (s.kind === 'bridge' && s.state === 'intact') bridgeCount++;
    }

    const alive = this.getLivingCount();
    this.infrastructure = {
      powerProduced,
      powerConsumed,
      renewablePowerRatio: powerProduced > 0 ? cleanPower / powerProduced : 1,
      waterCapacity: waterCap,
      waterDemand: alive,
      healthcareCapacity: healthCap,
      educationCapacity: eduCap,
      logisticsBonus: 1.0 + (this.discoveredTechs.has('organized_roads') ? 0.18 : 0) + Math.min(0.2, bridgeCount * 0.05) + (hasTransit ? 0.32 : 0),
    };
  }

  private stepProductionAndResearch(
    pDt: number,
    tick: number,
    _day: number,
    events: EventBus
  ): void {
    const alive = this.getLivingCount();
    if (alive === 0) return;

    // 1. Institutional & demographic baseline knowledge accumulation
    let elders = 0;
    let researchers = 0;
    let farmers = 0;
    let buildersAndCrafts = 0;
    for (const v of this.villagers) {
      if (v.status !== 'alive') continue;
      if (v.lifeStage === 'elder') elders++;
      if (v.role === 'researcher') researchers++;
      if (v.role === 'farmer') farmers++;
      if (v.role === 'builder' || v.role === 'craftsman' || v.role === 'engineer' || v.role === 'miner') {
        buildersAndCrafts++;
      }
    }

    const instMul = 1 + Math.min(2.6, this.infrastructure.educationCapacity / 35) + elders * 0.05;
    this.knowledge.survival += (0.16 + alive * 0.014) * pDt;
    this.knowledge.agriculture += (0.14 + farmers * 0.09 + (this.discoveredTechs.has('foraging_lore') ? 0.18 : 0)) * pDt;
    this.knowledge.engineering += (0.14 + buildersAndCrafts * 0.08) * instMul * pDt;
    this.knowledge.science += (0.08 + researchers * 0.26 + this.infrastructure.educationCapacity * 0.012) * instMul * pDt;
    this.knowledge.institutional = Math.min(500, this.infrastructure.educationCapacity * 2.5);

    // 2. Facility production chains (consume REAL physical inputs from connected storage -> deposit REAL outputs!)
    for (const s of this.structures) {
      if (s.state !== 'intact' || (s.powerDemand > 0 && !s.powered)) {
        if (s.kind !== 'power_plant') s.activeRecipeId = null;
        continue;
      }

      // Mine passive shaft extraction when miners exist in the settlement
      if (s.kind === 'mine') {
        const hasMiner = this.villagers.some((v) => v.status === 'alive' && (v.role === 'miner' || v.role === 'engineer'));
        if (hasMiner) {
          const dest = this.findNearestStorageForStructure(s) ?? s;
          dest.inventory.ore += 0.9 * pDt;
          if (this.discoveredTechs.has('steam_power')) {
            dest.inventory.fuel += 0.8 * pDt;
          }
        }
        continue;
      }

      // Automated / worker-operated Vertical Farm harvest transfer to connected granary/warehouse
      if (s.kind === 'vertical_farm' && s.powered && s.farm && s.farm.stage === 'mature' && s.farm.yieldReady > 0) {
        const dest = this.findNearestStorageForStructure(s) ?? s;
        dest.inventory.food += s.farm.yieldReady;
        s.farm.yieldReady = 0;
        s.farm.stage = 'planted';
        s.farm.growthProgress = 0.15;
        continue;
      }

      // Run matching unlocked recipe if physical inputs exist in connected storage!
      const matchingRecipes = PRODUCTION_RECIPES.filter(
        (r) => r.facilityKinds.includes(s.kind) && this.discoveredTechs.has(r.requiredTech) && (!r.requiresPower || s.powered)
      );
      if (matchingRecipes.length === 0) {
        s.activeRecipeId = null;
        continue;
      }

      // Pick the recipe whose output is currently lowest in settlement stocks
      const curStocks = this.stocks;
      matchingRecipes.sort((a, b) => curStocks[a.output.kind] - curStocks[b.output.kind]);

      let executed = false;
      for (const recipe of matchingRecipes) {
        if (this.tryExecuteRecipeStep(s, recipe, pDt)) {
          executed = true;
          break;
        }
      }
      // Idle facilities (missing inputs) visibly stop producing — no chimney smoke, no output
      if (!executed) s.activeRecipeId = null;
    }

    // 3. Technology Discovery & Era Progression!
    if (!this.activeResearchId || this.discoveredTechs.has(this.activeResearchId)) {
      this.activeResearchId = this.pickNextDiscoverableTech();
    }

    if (this.activeResearchId) {
      const tech = TECH_BY_ID.get(this.activeResearchId);
      if (tech) {
        const resourceOk =
          !tech.requiredResource || this.stocks[tech.requiredResource.kind] >= tech.requiredResource.minAmount;
        if (resourceOk && this.knowledge[tech.domain] >= tech.knowledgeCost) {
          this.knowledge[tech.domain] = Math.max(0, this.knowledge[tech.domain] - tech.knowledgeCost * 0.55);
          this.discoveredTechs.add(tech.id);
          events.emit('tech_discovered', {
            techId: tech.id,
            name: tech.name,
            era: tech.era,
            year: this.year,
            description: tech.description,
          });
          this.activeResearchId = this.pickNextDiscoverableTech();
          // Trigger planner quickly when a new tech unlocks buildings!
          this.plannerCooldown = Math.min(this.plannerCooldown, 1.0);
        }
      }
    }

    this.evaluateEraAdvancement(tick, events);
  }

  private getStructureRegion(s: StructureData): number {
    for (const ip of s.interactionPoints) {
      const r = this.nav.getRegionAtVoxel(ip.x, ip.z);
      if (r !== 0) return r;
    }
    return this.nav.getRegionAtVoxel(s.centerX, s.centerZ);
  }

  private areStructuresConnected(a: StructureData, b: StructureData): boolean {
    const rA = this.getStructureRegion(a);
    const rB = this.getStructureRegion(b);
    return rA !== 0 && rA === rB;
  }

  private isVoxelConnectedToStructure(vx: number, vz: number, s: StructureData): boolean {
    const rV = this.nav.getRegionAtVoxel(vx, vz);
    const rS = this.getStructureRegion(s);
    if (rV !== 0 && rS !== 0) return rV === rS;
    return s.interactionPoints.some((ip) => this.nav.areVoxelsConnected(vx, vz, ip.x, ip.z));
  }

  private findNearestStorageForStructure(facility: StructureData): StructureData | null {
    let best: StructureData | null = null;
    let bestDist = Infinity;
    for (const s of this.structures) {
      if (s.state === 'ruined' || !isStorageStructure(s.kind)) continue;
      if (!this.areStructuresConnected(facility, s)) continue;
      const d = Math.hypot(s.centerX - facility.centerX, s.centerZ - facility.centerZ);
      if (d < bestDist) {
        bestDist = d;
        best = s;
      }
    }
    return best;
  }

  private tryExecuteRecipeStep(
    facility: StructureData,
    recipe: (typeof PRODUCTION_RECIPES)[number],
    pDt: number
  ): boolean {
    const regionStores = this.structures.filter(
      (st) => st.state !== 'ruined' && this.areStructuresConnected(facility, st)
    );
    if (regionStores.length === 0) return false;

    const getAvail = (k: ResourceKind) =>
      regionStores.reduce((acc, st) => acc + Math.max(0, st.inventory[k] - st.reservedOut[k]), 0);

    // Check inputs (supporting altInput fallback e.g. wood instead of coal fuel in early smithies!)
    const resolvedInputs: Array<{ kind: ResourceKind; amount: number }> = [];
    for (const inp of recipe.inputs) {
      if (getAvail(inp.kind) >= inp.amount) {
        resolvedInputs.push(inp);
      } else if (
        recipe.altInput &&
        recipe.altInput.replaceKind === inp.kind &&
        getAvail(recipe.altInput.withKind) >= recipe.altInput.amount
      ) {
        resolvedInputs.push({ kind: recipe.altInput.withKind, amount: recipe.altInput.amount });
      } else {
        return false;
      }
    }

    facility.activeRecipeId = recipe.id;
    facility.recipeProgress = (facility.recipeProgress ?? 0) + (pDt / recipe.durationSeconds) * this.infrastructure.logisticsBonus;

    if (facility.recipeProgress >= 1.0) {
      facility.recipeProgress = 0;
      // Transactional withdrawal of inputs
      for (const inp of resolvedInputs) {
        let rem = inp.amount;
        for (const st of regionStores) {
          const take = Math.min(rem, Math.max(0, st.inventory[inp.kind] - st.reservedOut[inp.kind]));
          if (take > 0) {
            st.inventory[inp.kind] -= take;
            rem -= take;
          }
          if (rem <= 0.001) break;
        }
      }
      // Deposit real output into nearest warehouse/storehouse
      const dest = this.findNearestStorageForStructure(facility) ?? facility;
      dest.inventory[recipe.output.kind] += recipe.output.amount;
      this.environment.pollution = Math.min(100, this.environment.pollution + recipe.pollutionDelta);
    }

    return true;
  }

  private findNearestStorageInRegion(x: number, z: number): StructureData | null {
    let best: StructureData | null = null;
    let bestDist = Infinity;
    for (const s of this.structures) {
      if (s.state === 'ruined' || !isStorageStructure(s.kind)) continue;
      if (!this.isVoxelConnectedToStructure(x, z, s)) continue;
      const d = Math.hypot(s.centerX - x, s.centerZ - z);
      if (d < bestDist) {
        bestDist = d;
        best = s;
      }
    }
    return best;
  }

  private pickNextDiscoverableTech(): string | null {
    const discoverable = TECH_GRAPH.filter(
      (t) => !this.discoveredTechs.has(t.id) && t.prereqs.every((p) => this.discoveredTechs.has(p))
    );
    if (discoverable.length === 0) return null;
    // Sort by era order then lowest remaining ratio so parallel paths progress naturally!
    discoverable.sort((a, b) => {
      const ea = ERA_ORDER.indexOf(a.era);
      const eb = ERA_ORDER.indexOf(b.era);
      if (ea !== eb) return ea - eb;
      const remA = Math.max(0, a.knowledgeCost - this.knowledge[a.domain]);
      const remB = Math.max(0, b.knowledgeCost - this.knowledge[b.domain]);
      return remA - remB;
    });
    return discoverable[0].id;
  }

  private evaluateEraAdvancement(_tick: number, events: EventBus): void {
    const curIdx = ERA_ORDER.indexOf(this.era);
    if (curIdx < 0 || curIdx >= ERA_ORDER.length - 1) return;

    const nextEraId = ERA_ORDER[curIdx + 1];
    const nextDef = ERA_DEFS[nextEraId];

    // Enforce EVERY genuine prerequisite (techs + real population + built structures + power)!
    if (!nextDef.requiredTechs.every((t) => this.discoveredTechs.has(t))) return;
    if (this.getLivingCount() < nextDef.minPopulation) return;
    if (
      nextDef.requiredStructureAny &&
      !this.structures.some((s) => nextDef.requiredStructureAny!.includes(s.kind) && s.state === 'intact')
    ) {
      return;
    }
    if (nextDef.minPowerProduced && this.infrastructure.powerProduced < nextDef.minPowerProduced) {
      return;
    }

    this.era = nextEraId;
    this.plannerCooldown = 0.5;
    events.emit('era_advanced', {
      era: nextEraId,
      eraName: nextDef.name,
      roman: nextDef.roman,
      year: this.year,
      population: this.getLivingCount(),
    });
  }

  private stepDemographics(
    _dDt: number,
    day: number,
    world: VoxelWorld,
    fluids: FluidHeatSystem,
    events: EventBus,
    rng: SeededRNG
  ): void {
    const aliveList = this.villagers.filter((v) => v.status === 'alive');
    const aliveCount = aliveList.length;
    if (aliveCount === 0) return;

    if (aliveCount > this.populationPeak) {
      this.populationPeak = aliveCount;
    }

    //Population milestones
    for (const m of [25, 50, 100, 200, 300]) {
      const key = `pop_${m}`;
      if (aliveCount >= m && !this.loggedMilestones.has(key)) {
        this.loggedMilestones.add(key);
        events.emit('population_milestone', { population: m, year: this.year, era: this.era });
      }
    }

    const hasClinic = this.structures.some((s) => s.kind === 'clinic' && s.state === 'intact');
    const hasHospital = this.structures.some((s) => s.kind === 'hospital' && s.state === 'intact' && s.powered);
    const expectedSpan = computeExpectedLifespanYears(
      this.discoveredTechs,
      hasClinic,
      hasHospital,
      this.environment.waterQuality,
      this.environment.pollution
    );

    const livingAdults = aliveList.filter((v) => v.lifeStage === 'adult' || v.lifeStage === 'elder');

    // 1. Life-stage transitions, adaptive profession updates & natural old-age mortality
    for (const v of aliveList) {
      const nextStage = computeLifeStage(v.ageYears);
      if (nextStage !== v.lifeStage) {
        const prevStage = v.lifeStage;
        v.lifeStage = nextStage;
        if (nextStage === 'adult' && (prevStage === 'adolescent' || v.role === 'child_dependent')) {
          v.role = chooseAdaptiveProfession(v, this.discoveredTechs, this.structures, livingAdults, this.stocks.food, rng);
          // Evolve adult attire toward current era
          v.appearance = {
            ...chooseAppearanceForEra(rng, this.era, v.role, v.sex, v.appearance, v.appearance),
            skinColor: v.appearance.skinColor,
            hairColor: v.appearance.originalHairColor ?? v.appearance.hairColor,
            originalHairColor: v.appearance.originalHairColor ?? v.appearance.hairColor,
            hairStyle: v.appearance.hairStyle,
          };
          this.pushHistory(v, day, `Came of age as ${v.role}`);
        } else if (nextStage === 'elder') {
          v.appearance.hairColor = rng.pick(ELDER_HAIR_PALETTE);
          this.pushHistory(v, day, 'Became a revered village elder');
        }
      } else if (
        v.lifeStage === 'adult' &&
        rng.chance(0.06) &&
        v.carryingKind === 'none' &&
        v.activity !== 'building'
      ) {
        // Gradually adapt adult professions as new eras/facilities open!
        const adapted = chooseAdaptiveProfession(v, this.discoveredTechs, this.structures, livingAdults, this.stocks.food, rng);
        if (adapted !== v.role && rng.chance(v.adaptability * 0.5)) {
          v.role = adapted;
        }
      }

      // Natural aging mortality past expected lifespan
      if (v.ageYears > expectedSpan) {
        const overYears = v.ageYears - expectedSpan;
        const annualHazard = 0.04 + Math.pow(overYears / 16, 2.0) * 0.35;
        if (rng.chance(annualHazard * 0.08)) {
          this.recordCitizenDeath(v, 'old age', day, events);
          continue;
        }
      }
    }

    // 2. Autonomous Household Formation
    const singleFemales = aliveList.filter(
      (v) => v.lifeStage === 'adult' && v.sex === 'female' && !v.partnerId && v.health > 50 && v.fear < 30
    );
    const singleMales = aliveList.filter(
      (v) => (v.lifeStage === 'adult' || (v.lifeStage === 'elder' && v.ageYears < 62)) && v.sex === 'male' && !v.partnerId && v.health > 50 && v.fear < 30
    );

    for (const fem of singleFemales) {
      const partner = singleMales.find(
        (m) =>
          !m.partnerId &&
          (!m.motherId || m.motherId !== fem.motherId || aliveCount <= 6) &&
          this.nav.areVoxelsConnected(fem.x, fem.z, m.x, m.z)
      );
      if (!partner) continue;

      fem.partnerId = partner.id;
      partner.partnerId = fem.id;

      const shelter =
        this.structures.find(
          (s) =>
            s.shelterCapacity > 0 &&
            s.state === 'intact' &&
            (this.shelterOccupancy.get(s.id) ?? 0) < s.shelterCapacity
        ) ?? (fem.homeId ? this.structures.find((s) => s.id === fem.homeId) : null);

      const hhId = `hh-${++this.householdSeq}`;
      const hh: HouseholdData = {
        id: hhId,
        name: `Household of ${pickHouseholdSurname(fem, partner)}`,
        headIds: [fem.id, partner.id],
        memberIds: [fem.id, partner.id],
        homeId: shelter ? shelter.id : null,
        formedYear: this.year,
      };
      this.households.push(hh);
      fem.householdId = hhId;
      partner.householdId = hhId;
      if (shelter) {
        fem.homeId = shelter.id;
        partner.homeId = shelter.id;
      }

      this.pushHistory(fem, day, `Formed a household with ${partner.name}`);
      this.pushHistory(partner, day, `Formed a household with ${fem.name}`);

      if (this.households.length === 1) {
        events.emit('first_household', { names: `${fem.name} and ${partner.name}`, year: this.year, x: fem.x, z: fem.z });
      }
    }

    // 3. Condition-Driven Births (including 2-Survivor Bottleneck Recovery!)
    if (aliveCount >= MAX_POPULATION_CAP) return;

    const shelterCap = this.getTotalShelterCapacity();
    const totalFood = this.stocks.food;
    const isBottleneck = aliveCount <= 8;

    const housingRatio = shelterCap / Math.max(1, aliveCount);
    const foodPerCapita = totalFood / Math.max(1, aliveCount);

    // Require viable food & shelter (with fair bottleneck tolerance when rebuilding from 2+ survivors!)
    const canSupportBirth = isBottleneck
      ? shelterCap >= 2 && (totalFood >= 2 || this.hasWildBerriesNearby(world, this.villageCenter.x, this.villageCenter.z, 45))
      : housingRatio >= 0.72 && foodPerCapita >= 0.9;

    if (!canSupportBirth) return;

    const eligibleMothers = aliveList.filter(
      (v) =>
        v.status === 'alive' &&
        v.sex === 'female' &&
        v.ageYears >= 18 &&
        v.ageYears <= 45 &&
        v.birthCooldownYears <= 0 &&
        v.health >= 52 &&
        v.hunger <= 68 &&
        v.thirst <= 68 &&
        v.fear <= 26 &&
        v.partnerId !== null
    );

    for (const mother of eligibleMothers) {
      if (this.getLivingCount() >= MAX_POPULATION_CAP) break;
      const father = aliveList.find(
        (m) =>
          m.id === mother.partnerId &&
          m.status === 'alive' &&
          m.health >= 48 &&
          m.fear <= 30 &&
          this.nav.areVoxelsConnected(mother.x, mother.z, m.x, m.z)
      );
      if (!father) continue;

      // Prosperity & era healthcare increase birth likelihood; crowding tapers it smoothly
      const prosperityBoost = Math.min(1.6, 0.75 + housingRatio * 0.4 + Math.min(0.45, foodPerCapita * 0.12));
      const bottleneckBoost = isBottleneck ? 2.2 : 1.0;
      const birthProb = 0.20 * prosperityBoost * bottleneckBoost;

      if (!rng.chance(birthProb)) continue;

      this.spawnNewbornChild(mother, father, day, world, fluids, events, rng, isBottleneck);
    }
  }

  private hasWildBerriesNearby(world: VoxelWorld, cx: number, cz: number, rad: number): boolean {
    const x0 = Math.max(4, Math.floor(cx - rad));
    const x1 = Math.min(world.sizeX - 5, Math.ceil(cx + rad));
    const z0 = Math.max(4, Math.floor(cz - rad));
    const z1 = Math.min(world.sizeZ - 5, Math.ceil(cz + rad));
    for (let z = z0; z <= z1; z += 3) {
      for (let x = x0; x <= x1; x += 3) {
        const ty = world.heightMap[z * world.sizeX + x];
        if (ty > 4 && world.getFast(x, ty - 1, z) === MaterialId.BERRY_BUSH) return true;
      }
    }
    return false;
  }

  private spawnNewbornChild(
    mother: VillagerData,
    father: VillagerData,
    day: number,
    world: VoxelWorld,
    _fluids: FluidHeatSystem,
    events: EventBus,
    rng: SeededRNG,
    wasBottleneck: boolean
  ): VillagerData {
    const childSex = rng.chance(0.5) ? 'female' : 'male';
    const pool = childSex === 'female' ? DESCENDANT_FEMALE_NAMES : DESCENDANT_MALE_NAMES;
    const baseName = pool[this.personSeq % pool.length];
    const id = `vil-${++this.personSeq}`;
    const generation = Math.max(mother.generation, father.generation) + 1;
    if (generation > this.maxGeneration) this.maxGeneration = generation;

    const founderSet = new Set<string>([...mother.founderIds, ...father.founderIds]);
    const snap = this.nav.snapToWalkable(mother.x + rng.range(-1, 1), mother.z + rng.range(-1, 1), 0, true, 2);
    const cx = snap ? snap[0] * this.nav.cellSize + 1 : mother.x;
    const cz = snap ? snap[1] * this.nav.cellSize + 1 : mother.z;
    const cy = this.sampleWalkHeight(world, cx, cz);

    const appearance = chooseAppearanceForEra(
      rng,
      this.era,
      'child_dependent',
      childSex,
      mother.appearance,
      father.appearance
    );

    const child: VillagerData = {
      id,
      name: baseName,
      sex: childSex,
      ageYears: 0,
      birthYear: this.year,
      deathYear: null,
      deathCause: null,
      lifeStage: 'infant',
      isFounder: false,
      generation,
      founderIds: Array.from(founderSet),
      motherId: mother.id,
      fatherId: father.id,
      partnerId: null,
      childIds: [],
      householdId: mother.householdId,
      birthCooldownYears: 0,
      education: Math.min(0.45, (mother.education + father.education) * 0.35),
      skills: createEmptySkills(rng, 0.04),
      role: 'child_dependent',
      status: 'alive',
      x: cx,
      y: cy,
      z: cz,
      prevX: cx,
      prevY: cy,
      prevZ: cz,
      vy: 0,
      grounded: true,
      inWaterDepth: 0,
      insideStructureId: null,
      simLod: 'high',
      facing: mother.facing,
      targetFacing: mother.facing,
      speed: 0,
      hunger: 12,
      thirst: 12,
      energy: 92,
      health: 100,
      fear: 0,
      injured: false,
      diseased: false,
      homeId: mother.homeId ?? father.homeId,
      carryingKind: 'none',
      carryingAmount: 0,
      reservedStoreId: null,
      reservedStoreKind: 'none',
      reservedStoreAmount: 0,
      activity: 'caring',
      actionPhase: 'selecting',
      activeToolVisual: 'none',
      goalLabel: `Cared for by ${mother.name} & ${father.name}`,
      reasonLabel: `Born in Year ${this.year}`,
      destinationLabel: 'Household hearth',
      targetKey: null,
      targetX: cx,
      targetZ: cz,
      targetStructureId: null,
      targetProjectId: null,
      targetDepositId: null,
      socialPartnerId: null,
      reservedResourceKey: null,
      path: [],
      pathIndex: 0,
      pathStatus: 'none',
      actionTimer: 0,
      actionDuration: 1.5,
      decisionCooldown: 0.5,
      reconsiderTimer: 2.0,
      commitmentUntilTick: 0,
      startleTimer: 0,
      stuckTicks: 0,
      lastProgressX: cx,
      lastProgressZ: cz,
      caution: Math.min(0.95, Math.max(0.15, (mother.caution + father.caution) * 0.5 + rng.range(-0.12, 0.12))),
      curiosity: Math.min(0.95, Math.max(0.15, (mother.curiosity + father.curiosity) * 0.5 + rng.range(-0.12, 0.12))),
      diligence: Math.min(0.96, Math.max(0.3, (mother.diligence + father.diligence) * 0.5 + rng.range(-0.1, 0.1))),
      sociability: Math.min(0.95, Math.max(0.2, (mother.sociability + father.sociability) * 0.5 + rng.range(-0.12, 0.12))),
      adaptability: Math.min(0.95, Math.max(0.25, (mother.adaptability + father.adaptability) * 0.5 + rng.range(-0.1, 0.1))),
      cooperation: Math.min(0.96, Math.max(0.3, (mother.cooperation + father.cooperation) * 0.5 + rng.range(-0.1, 0.1))),
      animPhase: rng.range(0, Math.PI * 2),
      appearance,
      lastHeardDangerTick: -999,
      failedTargets: [],
      lastUtilityScores: [],
      friendIds: [mother.id, father.id],
      history: [{ day, year: this.year, text: `Born to ${mother.name} and ${father.name} (Generation ${generation})` }],
    };

    mother.childIds.push(child.id);
    father.childIds.push(child.id);
    mother.birthCooldownYears = 4.2;

    const hh = mother.householdId ? this.households.find((h) => h.id === mother.householdId) : null;
    if (hh && !hh.memberIds.includes(child.id)) {
      hh.memberIds.push(child.id);
    }

    this.villagers.push(child);
    this.birthsTotal++;
    this.ancestryArchive.set(child.id, createArchiveRecordFromVillager(child));
    this.pushHistory(mother, day, `Welcomed child ${child.name}`);
    this.pushHistory(father, day, `Welcomed child ${child.name}`);

    events.emit('child_born', {
      childId: child.id,
      name: child.name,
      motherName: mother.name,
      fatherName: father.name,
      generation,
      birthsTotal: this.birthsTotal,
      wasBottleneck,
      year: this.year,
      x: cx,
      z: cz,
    });

    return child;
  }

  private recordCitizenDeath(
    v: VillagerData,
    cause: string,
    day: number,
    events: EventBus
  ): void {
    if (v.status === 'deceased') return;
    this.releaseVillagerReservations(v);
    if (v.insideStructureId) this.exitStructureOccupancy(v);
    if (v.carryingKind !== 'none' && v.carryingAmount > 0) {
      this.spawnSalvageDeposit(v.x, v.y, v.z, v.carryingKind, v.carryingAmount, `${v.name}'s pack`);
      v.carryingKind = 'none';
      v.carryingAmount = 0;
    }

    // Clear living partner reference so surviving partner can grieve and eventually rebuild household if young
    if (v.partnerId) {
      const partner = this.villagers.find((o) => o.id === v.partnerId && o.status === 'alive');
      if (partner) {
        partner.partnerId = null;
        this.pushHistory(partner, day, `Mourned the loss of ${v.name}`);
      }
    }

    v.health = 0;
    v.status = 'deceased';
    v.deathYear = this.year;
    v.deathCause = cause;
    v.speed = 0;
    v.activity = 'idle';
    v.actionPhase = 'interrupted';
    v.activeToolVisual = 'none';
    v.goalLabel = 'Passed into memory';
    v.reasonLabel = cause;
    v.path = [];
    this.deathsTotal++;

    this.pushHistory(v, day, `Died at age ${Math.floor(v.ageYears)} (${cause})`);
    syncArchiveRecord(this.ancestryArchive, v);

    events.emit('villager_lost', {
      id: v.id,
      name: v.name,
      age: Math.floor(v.ageYears),
      isFounder: v.isFounder,
      cause,
      deathsTotal: this.deathsTotal,
      livingRemaining: this.getLivingCount(),
      year: this.year,
      x: v.x,
      z: v.z,
    });
  }

  private stepEcologyAndSustainability(
    _eDt: number,
    world: VoxelWorld,
    fluids: FluidHeatSystem,
    volcano: VolcanoController,
    rng: SeededRNG
  ): void {
    // 1. Sample living trees & wild berry bushes + natural regrowth
    let sampledTrees = 0;
    const stride = 4;
    for (let z = 6; z < world.sizeZ - 6; z += stride) {
      for (let x = 6; x < world.sizeX - 6; x += stride) {
        const ty = world.heightMap[z * world.sizeX + x];
        if (ty > 6) {
          const topM = world.getFast(x, ty - 1, z);
          if (topM === MaterialId.FOLIAGE || topM === MaterialId.WOOD) sampledTrees++;
        }
      }
    }
    // Scale sample to full forest cover percentage
    const estTrees = sampledTrees * 1.45;
    this.environment.forestCover = Math.max(5, Math.min(100, Math.round((estTrees / Math.max(40, this.initialTreeCount)) * 100)));

    // Gradual sapling & berry regrowth on fertile untouched grass
    if (!this.environment.droughtActive && this.environment.pollution < 65) {
      for (let attempt = 0; attempt < 4; attempt++) {
        const rx = rng.int(10, world.sizeX - 11);
        const rz = rng.int(10, world.sizeZ - 11);
        if (fluids.getWaterAt(rx, rz) > 0.05 || fluids.getLavaAt(rx, rz) > 0.01 || fluids.getHeatAt(rx, rz) > 0.1) continue;
        const surfY = world.getSurfaceHeight(rx, rz);
        if (surfY < 17 || surfY > 30) continue;
        const ground = world.get(rx, surfY - 1, rz);
        if (ground !== MaterialId.GRASS && ground !== MaterialId.FLOWER_GRASS) continue;
        if (this.structures.some((s) => Math.hypot(s.centerX - rx, s.centerZ - rz) < 9)) continue;

        if (rng.chance(0.42)) {
          // Wild berry shrub renewal
          world.set(rx, surfY, rz, MaterialId.BERRY_BUSH, true);
        } else if (this.environment.forestCover < 95) {
          // Young tree sapling
          world.set(rx, surfY, rz, MaterialId.WOOD, true);
          world.set(rx, surfY + 1, rz, MaterialId.WOOD, true);
          world.set(rx, surfY + 2, rz, MaterialId.FOLIAGE, true);
          world.set(rx - 1, surfY + 2, rz, MaterialId.FOLIAGE, true);
          world.set(rx + 1, surfY + 2, rz, MaterialId.FOLIAGE, true);
          world.set(rx, surfY + 2, rz - 1, MaterialId.FOLIAGE, true);
          world.set(rx, surfY + 2, rz + 1, MaterialId.FOLIAGE, true);
          world.set(rx, surfY + 3, rz, MaterialId.FOLIAGE, true);
        }
        break;
      }
    }

    // 2. Natural pollution absorption by forests, water purification plants & planetary harmony
    const hasWaterTreatment = this.structures.some((s) => s.kind === 'water_treatment' && s.state === 'intact' && s.powered);
    const naturalCleanse =
      (this.environment.forestCover / 100) * 1.4 +
      (hasWaterTreatment ? 1.8 : 0) +
      (this.discoveredTechs.has('planetary_harmony') ? 2.2 : 0);
    this.environment.pollution = Math.max(0, this.environment.pollution - naturalCleanse);

    const ashPenalty = volcano.phase === 'ERUPTING' ? 18 : volcano.phase === 'FLOWING' ? 8 : 0;
    this.environment.waterQuality = Math.max(
      15,
      Math.min(
        100,
        96 - this.environment.pollution * 0.55 - ashPenalty + (hasWaterTreatment ? 18 : 0)
      )
    );

    const farmLoad = this.structures.filter((s) => s.kind === 'farm' && s.state === 'intact').length;
    const targetFert = Math.max(
      35,
      Math.min(
        100,
        86 - farmLoad * 1.5 - this.environment.pollution * 0.35 + (this.discoveredTechs.has('automated_agriculture') ? 12 : 0)
      )
    );
    this.environment.soilFertility += (targetFert - this.environment.soilFertility) * 0.25;

    this.environment.ecologicalHealth = Math.max(
      0,
      Math.min(
        100,
        this.environment.forestCover * 0.28 +
          this.environment.waterQuality * 0.30 +
          this.environment.soilFertility * 0.18 +
          (100 - this.environment.pollution) * 0.24
      )
    );
  }

  private evaluateAutonomousUrbanPlanning(
    world: VoxelWorld,
    fluids: FluidHeatSystem,
    volcano: VolcanoController,
    events: EventBus
  ): void {
    this.plannerCooldown = 3.2;
    if (volcano.phase === 'ERUPTING') return;

    const alive = this.getLivingCount();
    if (alive === 0) return;

    // Limit concurrent active projects so builders finish buildings cleanly rather than scattering 10 half-dug foundations!
    const maxConcurrent = alive >= 60 ? 3 : alive >= 22 ? 2 : 1;
    const activeProjs = this.projects.filter((p) => p.active);
    if (activeProjs.length >= maxConcurrent) return;

    // Evaluate per connected community region!
    const regionGroups = new Map<number, VillagerData[]>();
    for (const v of this.villagers) {
      if (v.status === 'deceased' || v.fear > 38) continue;
      const r = this.nav.getRegionAtVoxel(v.x, v.z);
      if (r === 0) continue;
      let arr = regionGroups.get(r);
      if (!arr) {
        arr = [];
        regionGroups.set(r, arr);
      }
      arr.push(v);
    }

    for (const [regionId, members] of regionGroups) {
      if (this.projects.some((p) => p.active && p.communityRegionId === regionId && activeProjs.length >= maxConcurrent)) {
        continue;
      }

      let regionCap = 0;
      const localStocks = createEmptyInventory();
      for (const s of this.structures) {
        if (s.state === 'ruined') continue;
        const ip = this.nav.pickBestInteractionPoint(members[0].x, members[0].z, s);
        if (!ip) continue;
        if (s.shelterCapacity > 0 && (s.state === 'intact' || s.state === 'damaged')) {
          regionCap += s.state === 'intact' ? s.shelterCapacity : Math.max(1, Math.floor(s.shelterCapacity * 0.5));
        }
        for (const rk of ALL_RESOURCES) {
          localStocks[rk] += s.inventory[rk];
        }
      }

      let nextKind: StructureKind | null = null;
      if (this.scenarioMode === 'sandbox') {
        if (regionCap < members.length) nextKind = 'camp';
      } else {
        nextKind = selectNextAutonomousStructureKind({
          era: this.era,
          discovered: this.discoveredTechs,
          populationAlive: members.length,
          shelterCapacity: regionCap,
          localStocks,
          structures: this.structures,
          projects: this.projects,
          infra: this.infrastructure,
          pollution: this.environment.pollution,
        });
      }

      if (!nextKind) continue;

      // Anchor around the community's intact structures or members' centroid
      const intactCore = this.structures.find(
        (s) => s.state === 'intact' && this.getStructureRegion(s) === regionId
      );
      const anchorX = intactCore ? intactCore.centerX : members[0].x;
      const anchorZ = intactCore ? intactCore.centerZ : members[0].z;

      const site = selectSuitableSiteForStructure({
        kind: nextKind,
        anchorX,
        anchorZ,
        regionId,
        world,
        fluids,
        nav: this.nav,
        structures: this.structures,
        projects: this.projects,
      });

      if (!site) continue;

      const spec = STRUCTURE_SPECS[nextKind];
      const idx = ++this.structureSeq;
      const structId = `bldg-${nextKind}-${idx}`;
      const projId = `proj-${nextKind}-${idx}`;
      const name = pickStructureName(nextKind, idx);
      const isFirstOfKind = !this.structures.some((s) => s.kind === nextKind);

      const struct: StructureData = {
        id: structId,
        name,
        kind: nextKind,
        era: this.era,
        builtYear: this.year,
        isLandmark: isFirstOfKind && (nextKind === 'cottage' || nextKind === 'granary' || nextKind === 'library' || nextKind === 'university' || nextKind === 'arcology'),
        minX: site.ox,
        minY: site.baseY,
        minZ: site.oz,
        maxX: site.ox + spec.width - 1,
        maxY: site.baseY + spec.height,
        maxZ: site.oz + spec.depth - 1,
        centerX: site.ox + spec.width * 0.5,
        centerZ: site.oz + spec.depth * 0.5,
        initialVoxels: Math.max(12, spec.width * spec.depth * 2),
        currentVoxels: 0,
        integrity: 0,
        state: 'under_construction',
        shelterCapacity: spec.shelterCapacity,
        buildProgress: 0,
        woodInvested: 0,
        stoneInvested: 0,
        woodRequired: spec.woodCost,
        stoneRequired: spec.stoneCost,
        extraKindRequired: spec.extraKind,
        extraRequired: spec.extraCost ?? 0,
        extraInvested: 0,
        variant: idx % 3,
        inventory: createEmptyInventory(),
        reservedOut: createEmptyInventory(),
        interactionPoints: [],
        farm:
          nextKind === 'farm' || nextKind === 'vertical_farm'
            ? {
                stage: 'uncultivated',
                growthProgress: 0,
                yieldReady: 0,
                moisture: 0.75,
                tendedBonus: 0,
              }
            : undefined,
        powerDemand: spec.powerDemand,
        powerOutput: spec.powerOutput,
        powered: spec.powerDemand === 0,
        waterOutput: spec.waterOutput,
      };
      struct.interactionPoints = this.nav.computeStructureInteractionPoints(struct);
      this.structures.push(struct);

      this.projects.push({
        id: projId,
        structureId: structId,
        name,
        kind: nextKind,
        targetEra: this.era,
        stage: 'site_prep',
        x: struct.centerX,
        z: struct.centerZ,
        originX: site.ox,
        originY: site.baseY,
        originZ: site.oz,
        width: spec.width,
        depth: spec.depth,
        height: spec.height,
        woodRequired: spec.woodCost,
        stoneRequired: spec.stoneCost,
        woodDelivered: 0,
        stoneDelivered: 0,
        extraKind: spec.extraKind,
        extraRequired: spec.extraCost ?? 0,
        extraDelivered: 0,
        workRequired: spec.workRequired,
        workDone: 0,
        assignedWorkerIds: [],
        active: true,
        communityRegionId: regionId,
      });

      this.plannerCooldown = 5.0;
      if (nextKind === 'camp') {
        events.emit('camp_established', { structureId: structId, x: struct.centerX, z: struct.centerZ });
      }

      // Honest relocation check
      const intactOriginal = this.structures.filter(
        (s) => s.builtYear === 1 && s.shelterCapacity > 0 && s.state === 'intact'
      ).length;
      const distFromOrig = Math.hypot(
        struct.centerX - this.originalVillageCenter.x,
        struct.centerZ - this.originalVillageCenter.z
      );
      if (intactOriginal === 0 && distFromOrig > 24 && !this.relocated && alive >= Math.max(2, this.initialPopulation * 0.45)) {
        this.relocated = true;
        this.villageCenter = { x: struct.centerX, z: struct.centerZ };
        events.emit('settlement_relocated', { x: struct.centerX, z: struct.centerZ, year: this.year });
      }
      return;
    }
  }

  private stepVillager(
    v: VillagerData,
    index: number,
    dt: number,
    tick: number,
    day: number,
    isNight: boolean,
    world: VoxelWorld,
    fluids: FluidHeatSystem,
    volcano: VolcanoController,
    events: EventBus,
    rng: SeededRNG
  ): void {
    v.prevX = v.x;
    v.prevY = v.y;
    v.prevZ = v.z;

    const metabMul = v.lifeStage === 'infant' ? 0.42 : v.lifeStage === 'child' ? 0.68 : 1.0;

    // 1. Biological needs
    v.hunger = Math.min(100, v.hunger + 0.32 * metabMul * dt);
    v.thirst = Math.min(100, v.thirst + 0.44 * metabMul * dt);

    // Infants & young children living near stored food/parents are fed by their household automatically when hungry!
    if ((v.lifeStage === 'infant' || v.lifeStage === 'child') && (v.hunger > 62 || v.thirst > 62)) {
      if (v.thirst > 62 && (this.infrastructure.waterCapacity >= 6 || fluids.getTotalWaterVolume() > 50)) {
        v.thirst = Math.max(0, v.thirst - 50);
      }
      if (v.hunger > 62) {
        const st = this.structures.find(
          (s) => s.state !== 'ruined' && s.inventory.food >= 0.8 && this.isVoxelConnectedToStructure(v.x, v.z, s)
        );
        if (st) {
          st.inventory.food = Math.max(0, st.inventory.food - 0.8);
          v.hunger = Math.max(0, v.hunger - 52);
        } else if (this.hasWildBerriesNearby(world, v.x, v.z, 40)) {
          v.hunger = Math.max(0, v.hunger - 46);
        }
      }
    }

    if (v.hunger >= 74 && v.carryingKind === 'food' && v.carryingAmount >= 1) {
      const eatAmt = Math.min(1.5, v.carryingAmount);
      v.carryingAmount = Math.max(0, v.carryingAmount - eatAmt);
      if (v.carryingAmount < 0.5) {
        v.carryingAmount = 0;
        v.carryingKind = 'none';
      }
      v.hunger = Math.max(0, v.hunger - 58);
    }

    if (v.activity === 'resting' && v.actionPhase === 'performing') {
      v.energy = Math.min(100, v.energy + 8.2 * dt);
    } else {
      const waterDrain = v.inWaterDepth > 1.2 ? 2.4 : 0;
      v.energy = Math.max(0, v.energy - ((v.activity === 'evacuating' ? 1.5 : 0.30) + waterDrain) * dt);
    }

    // 2. Physical Vertical Controller & Anti-Entombment Safeguard
    if (
      !this.nav.isWalkableVoxel(v.x, v.z) &&
      fluids.getWaterAt(v.x, v.z) < 0.6 &&
      fluids.getLavaAt(v.x, v.z) < 0.04
    ) {
      const escapeSnap = this.nav.snapToWalkable(v.x, v.z, 0, true, 4);
      if (escapeSnap) {
        v.x = escapeSnap[0] * this.nav.cellSize + 1;
        v.z = escapeSnap[1] * this.nav.cellSize + 1;
      }
    }
    const groundY = this.sampleWalkHeight(world, v.x, v.z);
    if (v.y > groundY + 0.25 || !v.grounded) {
      v.grounded = false;
      v.vy -= 26.0 * dt;
      v.y += v.vy * dt;
      if (v.y <= groundY) {
        const impactVel = -v.vy;
        v.y = groundY;
        v.vy = 0;
        v.grounded = true;
        if (impactVel > 16.5) {
          const fallDmg = Math.min(45, (impactVel - 15) * 3.2);
          v.health = Math.max(0, v.health - fallDmg);
          if (v.health < 65 && !v.injured) {
            v.injured = true;
            this.pushHistory(v, day, 'Injured in a fall');
          }
        }
      }
    } else {
      v.y += (groundY - v.y) * Math.min(1, dt * 16);
      v.vy = 0;
      v.grounded = true;
    }

    // 3. Local danger & water perception
    const localHeat = fluids.getHeatAt(v.x, v.z);
    const localLava = fluids.getLavaAt(v.x, v.z);
    const [vnx, vnz] = this.nav.toNav(v.x, v.z);
    const onBridge = this.nav.isBridgeCell[vnz * this.nav.width + vnx] === 1;
    const localWater = onBridge ? 0 : fluids.getWaterAt(v.x, v.z);
    v.inWaterDepth = localWater;
    const navHaz = this.nav.getHazardAt(v.x, v.z);

    const distCrater = Math.hypot(v.x - volcano.craterX, v.z - volcano.craterZ);
    const perceivesVolcano =
      (volcano.phase === 'ERUPTING' && distCrater < world.sizeX * 0.65) ||
      (volcano.phase === 'UNREST' && distCrater < world.sizeX * 0.38);

    let peerPanic = 0;
    const nearby =
      v.simLod === 'high' ? this.spatialHash.queryRadius(v.x, v.z, 10, this.nearbyScratch) : [];
    for (let i = 0; i < nearby.length; i++) {
      const other = nearby[i];
      if (other === v) continue;
      if (other.fear > 52) peerPanic = Math.max(peerPanic, other.fear * 0.6);
    }

    if (localLava > 0.04 || localHeat > 0.24 || navHaz > 0.34 || perceivesVolcano || localWater > 1.4) {
      const boost = (localLava > 0.04 ? 95 : localHeat * 85 + (perceivesVolcano ? 40 : 22)) * dt;
      v.fear = Math.min(100, v.fear + boost * (0.7 + v.caution * 0.55));
    } else if (peerPanic > v.fear) {
      v.fear = Math.min(100, v.fear + 20 * dt);
    } else {
      v.fear = Math.max(0, v.fear - 6.8 * dt);
    }

    // 4. Health, Disease & Injury
    let damageCause = '';
    if (localLava > 0.06) {
      v.health -= 34 * dt;
      damageCause = 'lava flow';
    } else if (localHeat > 0.55) {
      v.health -= 11 * dt;
      damageCause = 'extreme heat';
    } else if (localWater > 1.8) {
      v.health -= 9 * dt;
      damageCause = 'deep floodwater';
    }
    if (v.diseased) {
      const medMitigation = this.infrastructure.healthcareCapacity > 0 ? 0.35 : 1.0;
      v.health -= 1.6 * medMitigation * dt;
      damageCause = damageCause || 'epidemic illness';
      if (this.infrastructure.healthcareCapacity >= 20 && rng.chance(0.06 * dt)) {
        v.diseased = false;
      }
    }
    if (v.hunger >= 98) {
      v.health -= 2.4 * dt;
      damageCause = damageCause || 'starvation';
    }
    if (v.thirst >= 98) {
      v.health -= 3.2 * dt;
      damageCause = damageCause || 'dehydration';
    }
    if (v.hunger < 68 && v.thirst < 68 && v.fear < 15 && !v.diseased && localHeat < 0.15 && localWater < 0.4) {
      const healRate = 2.2 + (this.infrastructure.healthcareCapacity > 0 ? 1.4 : 0);
      v.health = Math.min(100, v.health + healRate * dt);
      if (v.health > 80) v.injured = false;
    }

    if (v.health <= 0) {
      this.recordCitizenDeath(v, damageCause || 'hardship', day, events);
      return;
    }

    const angleDiff = wrapAngle(v.targetFacing - v.facing);
    v.facing = wrapAngle(v.facing + angleDiff * Math.min(1, dt * 11));

    if (!v.grounded) {
      v.speed = 0;
      v.animPhase += dt * 10;
      return;
    }

    // 5. Hard Emergency Safety Interrupt
    const emerg = needsEmergencyInterrupt(v, fluids, this.nav);
    if (emerg.triggered) {
      const currentlySafe = localLava < 0.02 && localHeat < 0.18 && navHaz < 0.22 && localWater < 1.2;
      const alreadyEvacuatingSafely =
        (v.activity === 'evacuating' && (v.actionPhase === 'navigating' || currentlySafe) && !emerg.reason.includes('route')) ||
        (v.activity === 'trapped' && v.actionPhase === 'performing');

      if (!alreadyEvacuatingSafely && v.activity !== 'startled') {
        this.interruptVillagerAction(v, emerg.reason);
      }
    }

    if (v.activity === 'startled') {
      v.speed = 0;
      v.animPhase += dt * 9;
      v.startleTimer -= dt;
      if (v.startleTimer <= 0) {
        const plan = planEvacuationAction(
          v,
          this.buildUtilityContext(tick, isNight, world, fluids, rng),
          v.reasonLabel || 'Immediate danger detected'
        );
        this.applyPlannedAction(v, plan, tick);
      }
      return;
    }

    // 6. Continuous Survival Reconsideration
    v.reconsiderTimer -= dt;
    if (
      v.reconsiderTimer <= 0 &&
      v.activity !== 'evacuating' &&
      v.activity !== 'seeking_water' &&
      v.activity !== 'eating' &&
      v.activity !== 'resting'
    ) {
      v.reconsiderTimer = 2.0;
      if (v.thirst >= 70 || v.hunger >= 70 || v.energy <= 16) {
        this.cancelAction(v, tick, 'Urgent personal need interrupted routine work');
        return;
      }
    }

    // 7. Phase: NAVIGATING
    if (v.actionPhase === 'navigating') {
      if ((v.activity === 'socializing' || v.activity === 'regrouping') && v.socialPartnerId) {
        const partner = this.villagers.find((o) => o.id === v.socialPartnerId && o.status === 'alive');
        if (!partner) {
          this.cancelAction(v, tick, 'Social partner unavailable');
          return;
        }
        v.targetX = partner.x;
        v.targetZ = partner.z;
        if (Math.hypot(partner.x - v.x, partner.z - v.z) <= 3.0) {
          v.pathIndex = v.path.length;
        }
      }

      if (v.pathIndex >= v.path.length) {
        v.speed = 0;
        const distTarget = Math.hypot(v.targetX - v.x, v.targetZ - v.z);
        if (distTarget <= 5.5 && this.isTargetStillValid(v, world, fluids)) {
          v.actionPhase = 'performing';
          v.actionTimer = v.actionDuration;
          v.stuckTicks = 0;
        } else {
          this.cancelAction(v, tick, 'Target no longer valid upon arrival');
        }
        return;
      }

      const wp = v.path[v.pathIndex];
      if (
        !this.nav.isWalkableVoxel(wp.x, wp.z) ||
        (v.activity !== 'evacuating' && this.nav.getHazardAt(wp.x, wp.z) > 0.48) ||
        (v.activity === 'evacuating' && this.nav.getHazardAt(wp.x, wp.z) > 0.62)
      ) {
        if (v.targetKey) {
          rememberFailedTarget(v, v.targetKey, v.targetX, v.targetZ, 'route_blocked', tick, this.nav.navRevision, 140);
        }
        this.cancelAction(v, tick, 'Route invalidated by terrain or hazard change');
        return;
      }

      const dx = wp.x - v.x;
      const dz = wp.z - v.z;
      const dist = Math.hypot(dx, dz);
      const ageSpeedMul =
        v.lifeStage === 'infant'
          ? 0.48
          : v.lifeStage === 'child'
          ? 0.80
          : v.lifeStage === 'elder'
          ? 0.76
          : 1.0;
      const fatigueMul = v.energy < 22 && v.activity !== 'evacuating' ? 0.68 : 1.0;
      const injuryMul = v.injured ? 0.78 : 1.0;
      const waterMul = v.inWaterDepth > 0.25 ? Math.max(0.45, 1.0 - v.inWaterDepth * 0.35) : 1.0;
      const loadMul = v.carryingKind !== 'none' ? 0.90 : 1.0;
      const roadMul = Math.min(1.32, this.infrastructure.logisticsBonus);
      const baseSpeed =
        (v.activity === 'evacuating' ? 7.2 : 4.2 * roadMul) *
        ageSpeedMul *
        fatigueMul *
        injuryMul *
        waterMul *
        loadMul;
      const moveStep = baseSpeed * dt;

      if (dist <= moveStep + 0.22) {
        if (this.nav.validateContinuousStep(v.x, v.z, wp.x, wp.z, world, fluids, v.activity === 'evacuating')) {
          v.x = wp.x;
          v.z = wp.z;
          v.pathIndex++;
          v.stuckTicks = 0;
        } else {
          this.cancelAction(v, tick, 'Waypoint became impassable');
          return;
        }
      } else {
        let vx = (dx / dist) * baseSpeed;
        let vz = (dz / dist) * baseSpeed;

        for (let i = 0; i < nearby.length; i++) {
          const other = nearby[i];
          if (other === v) continue;
          const ox = v.x - other.x;
          const oz = v.z - other.z;
          const odSq = ox * ox + oz * oz;
          if (odSq > 0.0005 && odSq < 1.55) {
            const od = Math.sqrt(odSq);
            vx += (ox / od) * 1.4;
            vz += (oz / od) * 1.4;
          }
        }

        const candX = v.x + vx * dt;
        const candZ = v.z + vz * dt;
        const allowEscape = v.activity === 'evacuating';

        if (this.nav.validateContinuousStep(v.x, v.z, candX, candZ, world, fluids, allowEscape)) {
          v.x = candX;
          v.z = candZ;
        } else {
          const pureX = v.x + (dx / dist) * moveStep;
          const pureZ = v.z + (dz / dist) * moveStep;
          if (this.nav.validateContinuousStep(v.x, v.z, pureX, pureZ, world, fluids, allowEscape)) {
            v.x = pureX;
            v.z = pureZ;
          } else if (this.nav.validateContinuousStep(v.x, v.z, pureX, v.z, world, fluids, allowEscape)) {
            v.x = pureX;
          } else if (this.nav.validateContinuousStep(v.x, v.z, v.x, pureZ, world, fluids, allowEscape)) {
            v.z = pureZ;
          } else {
            v.stuckTicks += 2;
          }
        }

        const actualDisp = Math.hypot(v.x - v.prevX, v.z - v.prevZ) / Math.max(0.001, dt);
        v.targetFacing = Math.atan2(vx, vz);
        v.speed = actualDisp;
        v.animPhase += dt * Math.max(1.0, actualDisp * 2.1);
      }

      if (tick % 10 === 0) {
        const progressed = Math.hypot(v.x - v.lastProgressX, v.z - v.lastProgressZ);
        v.lastProgressX = v.x;
        v.lastProgressZ = v.z;
        if (progressed < 0.45) v.stuckTicks += 5;
        else v.stuckTicks = Math.max(0, v.stuckTicks - 3);
      }

      if (v.stuckTicks >= 16) {
        if (v.targetKey) {
          rememberFailedTarget(v, v.targetKey, v.targetX, v.targetZ, 'stuck', tick, this.nav.navRevision, 160);
        }
        this.cancelAction(v, tick, 'Stuck — replanning alternative route');
      }
      return;
    }

    // 8. Phase: PERFORMING
    if (v.actionPhase === 'performing') {
      v.speed = 0;
      v.animPhase += dt * 3.0;

      if ((v.activity === 'socializing' || v.activity === 'regrouping') && v.socialPartnerId) {
        const partner = this.villagers.find((o) => o.id === v.socialPartnerId && o.status === 'alive');
        if (!partner || Math.hypot(partner.x - v.x, partner.z - v.z) > 4.8) {
          this.cancelAction(v, tick, 'Conversation partner walked away');
          return;
        }
        v.targetFacing = Math.atan2(partner.x - v.x, partner.z - v.z);
        if (partner.actionPhase !== 'navigating' && partner.activity !== 'evacuating') {
          partner.targetFacing = Math.atan2(v.x - partner.x, v.z - partner.z);
        }
      } else {
        const tdx = v.targetX - v.x;
        const tdz = v.targetZ - v.z;
        if (Math.hypot(tdx, tdz) > 0.2) {
          v.targetFacing = Math.atan2(tdx, tdz);
        }
      }

      if (!this.isTargetStillValid(v, world, fluids)) {
        this.cancelAction(v, tick, 'Target destroyed or exhausted while working');
        return;
      }

      v.actionTimer -= dt;
      if (v.actionTimer <= 0) {
        this.completeValidatedActivity(v, tick, day, world, fluids, events, rng);
        this.releaseVillagerReservations(v);
        v.actionPhase = 'selecting';
        v.activeToolVisual = 'none';
        v.decisionCooldown = rng.range(0.3, 0.9);
      }
      return;
    }

    // 9. Phase: SELECTING (throttled per tick for 100+ citizen scalability!)
    v.speed = 0;
    v.animPhase += dt * 1.6;
    v.decisionCooldown -= dt;

    const urgentNeed = v.thirst > 72 || v.hunger > 72 || v.fear > 35;
    if (v.decisionCooldown <= 0) {
      if (!urgentNeed && v.simLod === 'reduced' && (tick + index) % 4 !== 0) {
        return;
      }
      if (!urgentNeed && this.pathSearchesThisTick >= 6) {
        v.decisionCooldown = 0.15;
        return;
      }
      this.pathSearchesThisTick++;
      const ctx = this.buildUtilityContext(tick, isNight, world, fluids, rng);
      const { chosen, ranked } = evaluateUtilityDecision(v, ctx);
      v.lastUtilityScores = ranked;
      this.applyPlannedAction(v, chosen, tick);
    }
  }

  private buildUtilityContext(
    tick: number,
    isNight: boolean,
    world: VoxelWorld,
    fluids: FluidHeatSystem,
    rng: SeededRNG
  ): UtilityContext {
    return {
      tick,
      isNight,
      world,
      fluids,
      nav: this.nav,
      structures: this.structures,
      projects: this.projects,
      deposits: this.deposits,
      knowledge: this.knowledgeEntries,
      villagers: this.villagers,
      reservedResources: this.reservedResources,
      shelterOccupancy: this.shelterOccupancy,
      discoveredTechs: this.discoveredTechs,
      activeResearchId: this.activeResearchId,
      rng,
    };
  }

  private applyPlannedAction(v: VillagerData, plan: PlannedAction, tick: number): void {
    this.releaseVillagerReservations(v);

    v.activity = plan.activity;
    v.goalLabel = plan.goalLabel;
    v.reasonLabel = plan.reason;
    v.destinationLabel = plan.destinationLabel;
    v.targetKey = plan.targetKey;
    v.targetX = plan.targetX;
    v.targetZ = plan.targetZ;
    v.targetStructureId = plan.targetStructureId;
    v.targetProjectId = plan.targetProjectId;
    v.targetDepositId = plan.targetDepositId;
    v.socialPartnerId = plan.socialPartnerId;
    v.activeToolVisual = plan.activeToolVisual;
    v.path = plan.path;
    v.pathIndex = 0;
    v.pathStatus = plan.pathStatus === 'invalid_start' || plan.pathStatus === 'invalid_target' ? 'invalid' : plan.pathStatus;
    v.actionDuration = plan.duration;
    v.actionTimer = 0;
    v.stuckTicks = 0;
    v.lastProgressX = v.x;
    v.lastProgressZ = v.z;
    v.candidatePoints = plan.candidatePoints;
    v.commitmentUntilTick = tick + 70;

    if (plan.reservedResourceKey) {
      v.reservedResourceKey = plan.reservedResourceKey;
      this.reservedResources.set(plan.reservedResourceKey, v.id);
    }
    if (plan.reserveStore) {
      const st = this.structures.find((s) => s.id === plan.reserveStore!.structureId);
      if (st) {
        st.reservedOut[plan.reserveStore.kind] += plan.reserveStore.amount;
        v.reservedStoreId = st.id;
        v.reservedStoreKind = plan.reserveStore.kind;
        v.reservedStoreAmount = plan.reserveStore.amount;
      }
    }
    if (plan.targetDepositId) {
      const dep = this.deposits.find((d) => d.id === plan.targetDepositId);
      if (dep) dep.reservedBy = v.id;
    }
    if (plan.targetProjectId) {
      const proj = this.projects.find((p) => p.id === plan.targetProjectId);
      if (proj && !proj.assignedWorkerIds.includes(v.id)) {
        proj.assignedWorkerIds.push(v.id);
      }
    }

    if (plan.path.length > 0) {
      v.actionPhase = 'navigating';
    } else {
      v.actionPhase = 'performing';
      v.actionTimer = plan.duration;
    }
  }

  private cancelAction(v: VillagerData, _tick: number, reason: string): void {
    this.releaseVillagerReservations(v);
    v.actionPhase = 'selecting';
    v.activity = 'idle';
    v.activeToolVisual = 'none';
    v.actionTimer = 0;
    v.path = [];
    v.pathIndex = 0;
    v.targetStructureId = null;
    v.targetProjectId = null;
    v.targetDepositId = null;
    v.socialPartnerId = null;
    v.reasonLabel = reason;
    v.goalLabel = 'Reassessing options';
    v.decisionCooldown = 0.25;
    v.stuckTicks = 0;
  }

  private isTargetStillValid(v: VillagerData, world: VoxelWorld, fluids: FluidHeatSystem): boolean {
    const dist = Math.hypot(v.targetX - v.x, v.targetZ - v.z);
    if (v.activity !== 'idle' && v.activity !== 'trapped' && v.activity !== 'resting' && dist > 6.8) {
      return false;
    }
    if (fluids.getHeatAt(v.x, v.z) > 0.42 || fluids.getLavaAt(v.x, v.z) > 0.04) {
      return false;
    }

    switch (v.activity) {
      case 'seeking_water': {
        if (v.targetStructureId) {
          const w = this.structures.find((s) => s.id === v.targetStructureId);
          return Boolean(w && w.state === 'intact');
        }
        return this.hasDrinkableWaterWithin(world, fluids, v.x, v.z, 5);
      }
      case 'eating': {
        const st = this.structures.find((s) => s.id === v.targetStructureId);
        return Boolean(st && st.state !== 'ruined' && st.inventory.food >= 1.0);
      }
      case 'fetching_material': {
        const st = this.structures.find((s) => s.id === v.targetStructureId);
        const kind = v.reservedStoreKind;
        return Boolean(st && st.state !== 'ruined' && kind !== 'none' && st.inventory[kind] >= 1);
      }
      case 'harvesting': {
        const f = this.structures.find((s) => s.id === v.targetStructureId);
        return Boolean(f && f.state === 'intact' && f.farm && f.farm.stage === 'mature' && f.farm.yieldReady > 0);
      }
      case 'planting':
      case 'farming': {
        const f = this.structures.find((s) => s.id === v.targetStructureId);
        return Boolean(f && f.state === 'intact' && f.farm && f.farm.stage !== 'damaged');
      }
      case 'foraging_berries':
        return this.hasMaterialNearby(world, Math.floor(v.x), Math.floor(v.z), [MaterialId.BERRY_BUSH], 5);
      case 'gathering_wood':
        return this.hasMaterialNearby(world, Math.floor(v.x), Math.floor(v.z), [MaterialId.WOOD, MaterialId.FOLIAGE], 5);
      case 'gathering_stone':
        return this.hasMaterialNearby(world, Math.floor(v.x), Math.floor(v.z), [MaterialId.RUBBLE, MaterialId.COOLED_LAVA, MaterialId.ROCK, MaterialId.VOLCANIC_ROCK], 5);
      case 'gathering_clay':
        return this.hasMaterialNearby(world, Math.floor(v.x), Math.floor(v.z), [MaterialId.CLAY], 5);
      case 'mining_ore': {
        if (v.targetStructureId) {
          const m = this.structures.find((s) => s.id === v.targetStructureId);
          return Boolean(m && m.state === 'intact');
        }
        return this.hasMaterialNearby(world, Math.floor(v.x), Math.floor(v.z), [MaterialId.COPPER_ORE, MaterialId.IRON_ORE, MaterialId.ROCK], 5);
      }
      case 'mining_fuel': {
        if (v.targetStructureId) {
          const m = this.structures.find((s) => s.id === v.targetStructureId);
          return Boolean(m && m.state === 'intact');
        }
        return this.hasMaterialNearby(world, Math.floor(v.x), Math.floor(v.z), [MaterialId.COAL], 5);
      }
      case 'salvaging': {
        const dep = this.deposits.find((d) => d.id === v.targetDepositId);
        return Boolean(dep && dep.amount > 0);
      }
      case 'building': {
        const proj = this.projects.find((p) => p.id === v.targetProjectId);
        return Boolean(proj && proj.active && fluids.getHeatAt(proj.x, proj.z) < 0.30);
      }
      case 'repairing': {
        const st = this.structures.find((s) => s.id === v.targetStructureId);
        return Boolean(st && st.state === 'damaged' && v.carryingKind === 'wood' && v.carryingAmount >= 2);
      }
      case 'resting': {
        if (!v.targetStructureId) return true;
        const st = this.structures.find((s) => s.id === v.targetStructureId);
        return Boolean(st && (st.state === 'intact' || st.state === 'damaged'));
      }
      default:
        return true;
    }
  }

  private hasDrinkableWaterWithin(
    world: VoxelWorld,
    fluids: FluidHeatSystem,
    vx: number,
    vz: number,
    rad: number
  ): boolean {
    const cx = Math.floor(vx);
    const cz = Math.floor(vz);
    for (let dz = -rad; dz <= rad; dz++) {
      for (let dx = -rad; dx <= rad; dx++) {
        const x = cx + dx;
        const z = cz + dz;
        if (x < 0 || x >= world.sizeX || z < 0 || z >= world.sizeZ) continue;
        const idx = z * world.sizeX + x;
        if (fluids.waterDepth[idx] > 0.18 && fluids.lavaDepth[idx] < 0.01 && fluids.heatField[idx] < 0.30) {
          return true;
        }
      }
    }
    return false;
  }

  private hasMaterialNearby(
    world: VoxelWorld,
    cx: number,
    cz: number,
    mats: MaterialId[],
    rad: number
  ): boolean {
    for (let dz = -rad; dz <= rad; dz++) {
      for (let dx = -rad; dx <= rad; dx++) {
        const x = cx + dx;
        const z = cz + dz;
        if (x < 1 || x >= world.sizeX - 1 || z < 1 || z >= world.sizeZ - 1) continue;
        const topY = world.heightMap[z * world.sizeX + x];
        if (topY <= 3) continue;
        for (let y = topY - 1; y >= Math.max(3, topY - 5); y--) {
          if (mats.includes(world.getFast(x, y, z))) return true;
        }
      }
    }
    return false;
  }

  private stepCitizensClearOfFootprint(target: StructureData, world: VoxelWorld, fluids: FluidHeatSystem): void {
    this.nav.sync(world, fluids);
    target.interactionPoints = this.nav.computeStructureInteractionPoints(target);
    for (const other of this.villagers) {
      if (other.status === 'deceased' || other.insideStructureId) continue;
      const insideBox =
        other.x >= target.minX - 0.9 &&
        other.x <= target.maxX + 0.9 &&
        other.z >= target.minZ - 0.9 &&
        other.z <= target.maxZ + 0.9;
      if (insideBox || !this.nav.isWalkableVoxel(other.x, other.z)) {
        const ip = target.interactionPoints[0];
        if (ip) {
          other.x = ip.x;
          other.z = ip.z;
          other.y = this.sampleWalkHeight(world, ip.x, ip.z);
        } else {
          const snap = this.nav.snapToWalkable(other.x, other.z, 0, true, 5);
          if (snap) {
            other.x = snap[0] * this.nav.cellSize + 1;
            other.z = snap[1] * this.nav.cellSize + 1;
            other.y = this.sampleWalkHeight(world, other.x, other.z);
          }
        }
      }
    }
  }

  private completeValidatedActivity(
    v: VillagerData,
    tick: number,
    day: number,
    world: VoxelWorld,
    fluids: FluidHeatSystem,
    events: EventBus,
    _rng: SeededRNG
  ): void {
    switch (v.activity) {
      case 'seeking_water': {
        v.thirst = Math.max(0, v.thirst - 70);
        break;
      }
      case 'eating': {
        const st = this.structures.find((s) => s.id === v.targetStructureId);
        if (st && st.state !== 'ruined' && st.inventory.food >= 1.0) {
          const take = Math.min(1.5, st.inventory.food);
          st.inventory.food = Math.max(0, st.inventory.food - take);
          v.hunger = Math.max(0, v.hunger - 66);
        }
        break;
      }
      case 'fetching_material': {
        const st = this.structures.find((s) => s.id === v.targetStructureId);
        const kind = v.reservedStoreKind;
        if (st && st.state !== 'ruined' && kind !== 'none') {
          const take = Math.min(v.reservedStoreAmount, Math.floor(st.inventory[kind]));
          if (take > 0) {
            st.inventory[kind] -= take;
            v.carryingKind = kind;
            v.carryingAmount = take;
          }
        }
        break;
      }
      case 'foraging_berries': {
        const harvested = this.harvestVoxelNearby(world, Math.floor(v.x), Math.floor(v.z), [MaterialId.BERRY_BUSH]);
        if (harvested) {
          this.knowledge.survival += 2.2;
          this.knowledge.agriculture += 2.6;
          v.skills.farming = Math.min(1, v.skills.farming + 0.03);
          if (v.hunger > 45) {
            v.hunger = Math.max(0, v.hunger - 52);
            v.carryingKind = 'food';
            v.carryingAmount = 4;
          } else {
            v.carryingKind = 'food';
            v.carryingAmount = 6;
          }
        }
        break;
      }
      case 'harvesting': {
        const f = this.structures.find((s) => s.id === v.targetStructureId);
        if (f && f.state === 'intact' && f.farm && f.farm.stage === 'mature' && f.farm.yieldReady > 0) {
          const harvestAmt = Math.min(10, f.farm.yieldReady);
          f.farm.yieldReady -= harvestAmt;
          if (f.farm.yieldReady <= 0) {
            f.farm.stage = 'uncultivated';
            f.farm.growthProgress = 0;
          }
          this.knowledge.agriculture += 2.0;
          v.skills.farming = Math.min(1, v.skills.farming + 0.04);
          if (v.hunger > 55) {
            v.hunger = Math.max(0, v.hunger - 52);
            const carry = Math.max(0, harvestAmt - 2);
            if (carry > 0) {
              v.carryingKind = 'food';
              v.carryingAmount = carry;
            }
          } else {
            v.carryingKind = 'food';
            v.carryingAmount = harvestAmt;
          }
        }
        break;
      }
      case 'planting': {
        const f = this.structures.find((s) => s.id === v.targetStructureId);
        if (f && f.state === 'intact' && f.farm && f.farm.stage === 'uncultivated') {
          f.farm.stage = 'planted';
          f.farm.growthProgress = 0.08;
          this.knowledge.agriculture += 1.5;
          v.skills.farming = Math.min(1, v.skills.farming + 0.03);
        }
        break;
      }
      case 'farming': {
        const f = this.structures.find((s) => s.id === v.targetStructureId);
        if (f && f.state === 'intact' && f.farm) {
          f.farm.tendedBonus = Math.min(1, f.farm.tendedBonus + 0.45);
          this.knowledge.agriculture += 1.4;
          v.skills.farming = Math.min(1, v.skills.farming + 0.03);
        }
        break;
      }
      case 'gathering_wood': {
        const harvested = this.harvestVoxelNearby(world, Math.floor(v.x), Math.floor(v.z), [MaterialId.WOOD, MaterialId.FOLIAGE]);
        if (harvested) {
          v.carryingKind = 'wood';
          v.carryingAmount = 4;
          this.knowledge.engineering += 1.6;
          v.skills.building = Math.min(1, v.skills.building + 0.025);
        }
        break;
      }
      case 'gathering_stone': {
        const harvested = this.harvestVoxelNearby(world, Math.floor(v.x), Math.floor(v.z), [
          MaterialId.RUBBLE,
          MaterialId.COOLED_LAVA,
          MaterialId.ROCK,
          MaterialId.VOLCANIC_ROCK,
        ]);
        if (harvested) {
          v.carryingKind = 'stone';
          v.carryingAmount = 3;
          this.knowledge.engineering += 1.8;
          v.skills.mining = Math.min(1, v.skills.mining + 0.03);
        }
        break;
      }
      case 'gathering_clay': {
        const harvested = this.harvestVoxelNearby(world, Math.floor(v.x), Math.floor(v.z), [MaterialId.CLAY]);
        if (harvested) {
          v.carryingKind = 'clay';
          v.carryingAmount = 4;
          this.knowledge.engineering += 1.8;
          v.skills.crafting = Math.min(1, v.skills.crafting + 0.03);
        }
        break;
      }
      case 'mining_ore': {
        const fromMine = v.targetStructureId ? this.structures.find((s) => s.id === v.targetStructureId && s.state === 'intact') : null;
        const harvested = fromMine
          ? true
          : this.harvestVoxelNearby(world, Math.floor(v.x), Math.floor(v.z), [MaterialId.COPPER_ORE, MaterialId.IRON_ORE, MaterialId.ROCK]);
        if (harvested) {
          v.carryingKind = 'ore';
          v.carryingAmount = fromMine ? 5 : 4;
          this.knowledge.engineering += 2.4;
          v.skills.mining = Math.min(1, v.skills.mining + 0.04);
        }
        break;
      }
      case 'mining_fuel': {
        const fromMine = v.targetStructureId ? this.structures.find((s) => s.id === v.targetStructureId && s.state === 'intact') : null;
        const harvested = fromMine
          ? true
          : this.harvestVoxelNearby(world, Math.floor(v.x), Math.floor(v.z), [MaterialId.COAL]);
        if (harvested) {
          v.carryingKind = 'fuel';
          v.carryingAmount = fromMine ? 5 : 4;
          this.knowledge.engineering += 2.2;
          v.skills.mining = Math.min(1, v.skills.mining + 0.04);
        }
        break;
      }
      case 'crafting': {
        const fac = v.targetStructureId ? this.structures.find((s) => s.id === v.targetStructureId && s.state === 'intact') : null;
        if (fac) {
          const matching = PRODUCTION_RECIPES.filter(
            (r) => r.facilityKinds.includes(fac.kind) && this.discoveredTechs.has(r.requiredTech) && (!r.requiresPower || fac.powered)
          );
          for (const rec of matching) {
            if (this.tryExecuteRecipeStep(fac, rec, rec.durationSeconds)) {
              v.skills.crafting = Math.min(1, v.skills.crafting + 0.05);
              this.knowledge.engineering += 2.5;
              break;
            }
          }
        }
        break;
      }
      case 'researching': {
        const gain = (3.2 + v.education * 2.5 + v.skills.research * 3.0) * (v.lifeStage === 'elder' ? 1.3 : 1.0);
        if (this.activeResearchId) {
          const tech = TECH_BY_ID.get(this.activeResearchId);
          if (tech) this.knowledge[tech.domain] += gain;
        } else {
          this.knowledge.science += gain;
        }
        v.skills.research = Math.min(1, v.skills.research + 0.04);
        v.education = Math.min(1, v.education + 0.03);
        break;
      }
      case 'studying': {
        v.education = Math.min(1, v.education + 0.08);
        this.knowledge.science += 1.6;
        break;
      }
      case 'healing': {
        v.skills.medicine = Math.min(1, v.skills.medicine + 0.05);
        this.knowledge.science += 1.8;
        for (const patient of this.villagers) {
          if (patient.status === 'alive' && (patient.injured || patient.diseased)) {
            patient.injured = false;
            patient.diseased = false;
            patient.health = Math.min(100, patient.health + 28);
            break;
          }
        }
        break;
      }
      case 'salvaging': {
        const dep = this.deposits.find((d) => d.id === v.targetDepositId);
        if (dep && dep.amount > 0) {
          const take = Math.min(4, dep.amount);
          dep.amount -= take;
          v.carryingKind = dep.kind;
          v.carryingAmount = take;
          if (dep.amount <= 0) {
            this.deposits = this.deposits.filter((d) => d.id !== dep.id);
          }
        }
        break;
      }
      case 'delivering': {
        if (v.carryingKind === 'none' || v.carryingAmount <= 0) break;
        const proj = v.targetProjectId ? this.projects.find((p) => p.id === v.targetProjectId && p.active) : null;
        if (proj) {
          const targetStruct = this.structures.find((s) => s.id === proj.structureId);
          if (v.carryingKind === 'wood' && proj.woodDelivered < proj.woodRequired) {
            const add = Math.min(v.carryingAmount, proj.woodRequired - proj.woodDelivered);
            proj.woodDelivered += add;
            if (targetStruct) targetStruct.woodInvested += add;
            v.carryingAmount -= add;
          } else if (v.carryingKind === 'stone' && proj.stoneDelivered < proj.stoneRequired) {
            const add = Math.min(v.carryingAmount, proj.stoneRequired - proj.stoneDelivered);
            proj.stoneDelivered += add;
            if (targetStruct) targetStruct.stoneInvested += add;
            v.carryingAmount -= add;
          } else if (
            proj.extraKind &&
            v.carryingKind === proj.extraKind &&
            (proj.extraDelivered ?? 0) < (proj.extraRequired ?? 0)
          ) {
            const add = Math.min(v.carryingAmount, (proj.extraRequired ?? 0) - (proj.extraDelivered ?? 0));
            proj.extraDelivered = (proj.extraDelivered ?? 0) + add;
            if (targetStruct) targetStruct.extraInvested = (targetStruct.extraInvested ?? 0) + add;
            v.carryingAmount -= add;
          }
          if (
            proj.stage === 'delivering' &&
            proj.woodDelivered >= proj.woodRequired &&
            proj.stoneDelivered >= proj.stoneRequired &&
            (proj.extraDelivered ?? 0) >= (proj.extraRequired ?? 0)
          ) {
            proj.stage = 'foundation';
          }
        }

        if (v.carryingAmount > 0) {
          const st =
            (v.targetStructureId ? this.structures.find((s) => s.id === v.targetStructureId && s.state === 'intact') : null) ??
            this.findNearestStorageInRegion(v.x, v.z);
          if (st) {
            st.inventory[v.carryingKind] += v.carryingAmount;
            v.carryingAmount = 0;
          }
        }
        if (v.carryingAmount <= 0) {
          v.carryingKind = 'none';
          v.carryingAmount = 0;
        }
        break;
      }
      case 'building': {
        const proj = this.projects.find((p) => p.id === v.targetProjectId && p.active);
        const target = proj ? this.structures.find((s) => s.id === proj.structureId) : null;
        if (!proj || !target) break;

        this.knowledge.engineering += 2.2;
        v.skills.building = Math.min(1, v.skills.building + 0.04);

        if (proj.stage === 'site_prep') {
          const prepRes = buildStructureVoxels(
            world,
            {
              id: target.id,
              name: target.name,
              kind: target.kind,
              originX: proj.originX,
              originY: proj.originY,
              originZ: proj.originZ,
              width: proj.width,
              depth: proj.depth,
              height: proj.height,
              variant: target.variant,
            },
            0.14
          );
          target.currentVoxels = prepRes.placed;
          target.buildProgress = 0.14;
          this.nav.markRegionDirty(target.minX, target.minZ, target.maxX, target.maxZ);
          this.stepCitizensClearOfFootprint(target, world, fluids);
          proj.stage =
            proj.woodDelivered >= proj.woodRequired &&
            proj.stoneDelivered >= proj.stoneRequired &&
            (proj.extraDelivered ?? 0) >= (proj.extraRequired ?? 0)
              ? 'foundation'
              : 'delivering';
          break;
        }

        if (
          proj.woodDelivered < proj.woodRequired ||
          proj.stoneDelivered < proj.stoneRequired ||
          (proj.extraDelivered ?? 0) < (proj.extraRequired ?? 0)
        ) {
          proj.stage = 'delivering';
          break;
        }

        proj.workDone = Math.min(proj.workRequired, proj.workDone + 1);
        const progress = proj.workDone / Math.max(1, proj.workRequired);
        target.buildProgress = progress;

        if (progress < 0.45) proj.stage = 'foundation';
        else if (progress < 0.85) proj.stage = 'frame';
        else if (progress < 1.0) proj.stage = 'roof';
        else proj.stage = 'completed';

        const res = buildStructureVoxels(
          world,
          {
            id: target.id,
            name: target.name,
            kind: target.kind,
            originX: proj.originX,
            originY: proj.originY,
            originZ: proj.originZ,
            width: proj.width,
            depth: proj.depth,
            height: proj.height,
            variant: target.variant,
          },
          progress
        );
        target.currentVoxels = res.placed;
        target.minX = res.minX;
        target.minY = res.minY;
        target.minZ = res.minZ;
        target.maxX = res.maxX;
        target.maxY = res.maxY;
        target.maxZ = res.maxZ;
        target.integrity = progress;
        this.nav.markRegionDirty(target.minX, target.minZ, target.maxX, target.maxZ);
        this.stepCitizensClearOfFootprint(target, world, fluids);

        if (progress >= 1) {
          target.state = 'intact';
          target.initialVoxels = res.placed;
          target.integrity = 1;
          target.builtYear = this.year;
          proj.active = false;
          this.pushHistory(v, day, `Built ${target.name}`);

          // Autonomously connect completed non-farm structures to the nearest road/hearth!
          if (target.kind !== 'farm') {
            connectStructureWithRoad(
              world,
              fluids,
              this.nav,
              this.villageCenter.x,
              this.villageCenter.z,
              target.centerX,
              target.centerZ,
              this.era
            );
          }
          this.recomputeInfrastructure();

          events.emit('shelter_built', {
            structureId: target.id,
            name: target.name,
            kind: target.kind,
            era: this.era,
            isLandmark: Boolean(target.isLandmark),
            year: this.year,
            x: target.centerX,
            z: target.centerZ,
          });
        }
        break;
      }
      case 'repairing': {
        const target = this.structures.find((s) => s.id === v.targetStructureId);
        if (target && target.state === 'damaged' && v.carryingKind === 'wood' && v.carryingAmount >= 2) {
          v.carryingAmount -= 2;
          if (v.carryingAmount <= 0) {
            v.carryingKind = 'none';
            v.carryingAmount = 0;
          }
          if (target.kind === 'bridge') {
            let repaired = 0;
            const midY = Math.round((target.minY + target.maxY) * 0.5);
            for (let z = target.minZ; z <= target.maxZ && repaired < 14; z++) {
              for (let x = target.minX; x <= target.maxX && repaired < 14; x++) {
                if (world.get(x, midY, z) === MaterialId.AIR) {
                  world.set(x, midY, z, MaterialId.BRIDGE_WOOD, true);
                  repaired++;
                }
              }
            }
          } else {
            const spec = STRUCTURE_SPECS[target.kind];
            buildStructureVoxels(
              world,
              {
                id: target.id,
                name: target.name,
                kind: target.kind,
                originX: target.minX,
                originY: target.minY,
                originZ: target.minZ,
                width: spec.width,
                depth: spec.depth,
                height: spec.height,
                variant: target.variant,
              },
              1
            );
          }
          this.nav.markRegionDirty(target.minX, target.minZ, target.maxX, target.maxZ);
          this.stepCitizensClearOfFootprint(target, world, fluids);
          evaluateStructureIntegrity(world, target);
          if ((target.state as string) === 'intact') {
            this.pushHistory(v, day, `Repaired ${target.name}`);
            events.emit('shelter_built', {
              structureId: target.id,
              name: target.name,
              kind: target.kind,
              era: this.era,
              isLandmark: false,
              year: this.year,
              x: target.centerX,
              z: target.centerZ,
            });
          }
        }
        break;
      }
      case 'resting': {
        v.energy = Math.min(100, v.energy + 44);
        if (v.targetStructureId) v.homeId = v.targetStructureId;
        break;
      }
      case 'scouting': {
        this.knowledge.survival += 2.0;
        const kKey = `refuge:${Math.round(v.x / 10)}:${Math.round(v.z / 10)}`;
        if (!this.knowledgeEntries.some((k) => k.key === kKey)) {
          this.knowledgeEntries.unshift({
            key: kKey,
            kind: 'refuge',
            x: v.x,
            z: v.z,
            discoveredTick: tick,
            discoveredBy: v.name,
          });
          if (this.knowledgeEntries.length > 28) this.knowledgeEntries.length = 28;
          this.pushHistory(v, day, `Scouted ${v.destinationLabel}`);
        }
        break;
      }
      case 'socializing':
      case 'regrouping': {
        v.fear = Math.max(0, v.fear - 12);
        if (v.socialPartnerId) {
          const partner = this.villagers.find((o) => o.id === v.socialPartnerId && o.status === 'alive');
          if (partner) {
            partner.fear = Math.max(0, partner.fear - 12);
            if (!v.friendIds.includes(partner.id) && v.friendIds.length < 5) {
              v.friendIds.push(partner.id);
            }
          }
        }
        break;
      }
      default:
        break;
    }
  }

  private updateCampaignOutcome(
    yearsDelta: number,
    volcano: VolcanoController,
    events: EventBus
  ): void {
    const alive = this.getLivingCount();

    // 1. Extinction
    if (alive === 0) {
      if (!this.abandonedLogged) {
        this.abandonedLogged = true;
        if (this.scenarioMode === 'campaign') {
          this.campaignState = 'extinction';
        }
        events.emit('settlement_abandoned', {
          year: this.year,
          era: this.era,
          peakPopulation: this.populationPeak,
        });
      }
      return;
    }

    if (this.scenarioMode !== 'campaign') return;
    if (this.campaignState === 'post_victory' || this.campaignState === 'victory') return;

    // 2. Active struggling / recovery / developing state
    const status = this.getSettlementStatus(volcano);
    if (status === 'Struggling' || status === 'Declining' || status === 'Evacuating') {
      if (this.campaignState !== 'intro') this.campaignState = 'struggling';
    } else if (status === 'Recovering' || status === 'Displaced') {
      if (this.campaignState !== 'intro') this.campaignState = 'recovery';
    } else if (this.campaignState === 'struggling' || this.campaignState === 'recovery') {
      this.campaignState = 'developing';
    }

    // 3. Age of Tomorrow Victory Requirements (sustained over historical years, never single-tick!)
    const hasArcology = this.structures.some((s) => s.kind === 'arcology' && s.state === 'intact' && s.powered);
    const hasVertFarm = this.structures.some((s) => s.kind === 'vertical_farm' && s.state === 'intact' && s.powered);
    const hasSolar = this.structures.some((s) => s.kind === 'solar_spire' && s.state === 'intact');

    const meetsVictoryNow =
      this.era === 'tomorrow' &&
      this.discoveredTechs.has('planetary_harmony') &&
      alive >= VICTORY_POPULATION_TARGET &&
      this.getTotalShelterCapacity() >= alive &&
      this.stocks.food >= alive * 1.0 &&
      this.infrastructure.powerProduced >= this.infrastructure.powerConsumed &&
      this.infrastructure.renewablePowerRatio >= 0.75 &&
      this.environment.ecologicalHealth >= 62 &&
      hasArcology &&
      hasVertFarm &&
      hasSolar &&
      volcano.phase !== 'ERUPTING';

    if (meetsVictoryNow) {
      this.victoryHoldYears = Math.min(VICTORY_SUSTAIN_YEARS, this.victoryHoldYears + Math.max(0.05, yearsDelta));
      if (this.victoryHoldYears >= VICTORY_SUSTAIN_YEARS) {
        this.campaignState = 'victory';
        events.emit('campaign_victory', {
          year: this.year,
          population: alive,
          generations: this.maxGeneration,
          discoveredCount: this.discoveredTechs.size,
          devAssisted: this.devAssisted,
        });
      }
    } else {
      this.victoryHoldYears = Math.max(0, this.victoryHoldYears - Math.max(0.02, yearsDelta * 0.5));
    }
  }

  // --- Developer Controlled Scenario Tools ([DEV] — explicitly flags devAssisted = true) ---

  devReduceToTwoSurvivors(day: number, events: EventBus): void {
    this.devAssisted = true;
    this.dismissIntro();
    const alive = this.villagers.filter((v) => v.status === 'alive');
    const adultFem = alive.find((v) => v.sex === 'female' && v.lifeStage === 'adult') ?? alive.find((v) => v.sex === 'female');
    const adultMale = alive.find((v) => v.sex === 'male' && v.lifeStage === 'adult' && v.id !== adultFem?.id) ?? alive.find((v) => v.sex === 'male');

    const keepIds = new Set<string>();
    if (adultFem) {
      adultFem.ageYears = 23;
      adultFem.lifeStage = 'adult';
      adultFem.birthCooldownYears = 0;
      adultFem.health = 100;
      adultFem.hunger = 15;
      adultFem.thirst = 15;
      keepIds.add(adultFem.id);
    }
    if (adultMale) {
      adultMale.ageYears = 25;
      adultMale.lifeStage = 'adult';
      adultMale.health = 100;
      adultMale.hunger = 15;
      adultMale.thirst = 15;
      keepIds.add(adultMale.id);
    }

    for (const v of alive) {
      if (!keepIds.has(v.id)) {
        this.recordCitizenDeath(v, 'cataclysmic bottleneck [DEV]', day, events);
      }
    }
  }

  devAdvanceToEra(
    targetEra: EraId,
    world: VoxelWorld,
    fluids: FluidHeatSystem,
    rng: SeededRNG,
    events: EventBus
  ): void {
    this.devAssisted = true;
    this.dismissIntro();
    const targetIdx = ERA_ORDER.indexOf(targetEra);
    if (targetIdx < 0) return;

    // Unlock all technologies up through targetEra
    for (const t of TECH_GRAPH) {
      if (ERA_ORDER.indexOf(t.era) <= targetIdx) {
        this.discoveredTechs.add(t.id);
      }
    }
    this.era = targetEra;
    this.activeResearchId = this.pickNextDiscoverableTech();

    // Build representative operational era structures so the city visually & functionally embodies the era!
    const neededStructures: StructureKind[] = [];
    if (targetIdx >= 1) neededStructures.push('farm', 'farm', 'granary', 'cottage', 'cottage', 'well');
    if (targetIdx >= 2) neededStructures.push('workshop', 'smithy', 'storehouse', 'stone_house', 'library');
    if (targetIdx >= 3) neededStructures.push('watermill', 'mine', 'school', 'clinic', 'manor');
    if (targetIdx >= 4) neededStructures.push('power_plant', 'factory', 'tenement', 'warehouse', 'transit_hub');
    if (targetIdx >= 5) neededStructures.push('power_plant', 'water_treatment', 'hospital', 'university', 'apartment');
    if (targetIdx >= 6) neededStructures.push('solar_spire', 'solar_spire', 'solar_spire', 'vertical_farm', 'vertical_farm', 'arcology', 'arcology');

    const regionId = this.nav.getRegionAtVoxel(this.villageCenter.x, this.villageCenter.z);
    for (const kind of neededStructures) {
      const existingCount = this.structures.filter((s) => s.kind === kind && s.state !== 'ruined').length;
      const wantedCount = neededStructures.filter((k) => k === kind).length;
      if (existingCount >= wantedCount) continue;

      const site = selectSuitableSiteForStructure({
        kind,
        anchorX: this.villageCenter.x,
        anchorZ: this.villageCenter.z,
        regionId,
        world,
        fluids,
        nav: this.nav,
        structures: this.structures,
        projects: this.projects,
      });
      if (!site) continue;

      const spec = STRUCTURE_SPECS[kind];
      const idx = ++this.structureSeq;
      const id = `bldg-${kind}-${idx}`;
      const name = pickStructureName(kind, idx);
      const built = buildStructureVoxels(
        world,
        {
          id,
          name,
          kind,
          originX: site.ox,
          originY: site.baseY,
          originZ: site.oz,
          width: spec.width,
          depth: spec.depth,
          height: spec.height,
          variant: idx % 3,
        },
        1
      );

      const st: StructureData = {
        id,
        name,
        kind,
        era: spec.era,
        builtYear: this.year,
        minX: built.minX,
        minY: built.minY,
        minZ: built.minZ,
        maxX: built.maxX,
        maxY: built.maxY,
        maxZ: built.maxZ,
        centerX: site.ox + spec.width * 0.5,
        centerZ: site.oz + spec.depth * 0.5,
        initialVoxels: built.placed,
        currentVoxels: built.placed,
        integrity: 1,
        state: 'intact',
        shelterCapacity: spec.shelterCapacity,
        buildProgress: 1,
        woodInvested: spec.woodCost,
        stoneInvested: spec.stoneCost,
        woodRequired: spec.woodCost,
        stoneRequired: spec.stoneCost,
        variant: idx % 3,
        inventory: isStorageStructure(kind)
          ? createEmptyInventory({
              food: 160,
              wood: 45,
              stone: 35,
              clay: 16,
              bricks: 24,
              ore: 20,
              metal: 28,
              fuel: 32,
              machinery: 20,
              electronics: 18,
            })
          : createEmptyInventory(),
        reservedOut: createEmptyInventory(),
        interactionPoints: [],
        farm:
          kind === 'farm' || kind === 'vertical_farm'
            ? { stage: 'mature', growthProgress: 1, yieldReady: 24, moisture: 0.85, tendedBonus: 0.5 }
            : undefined,
        powerDemand: spec.powerDemand,
        powerOutput: spec.powerOutput,
        powered: true,
        waterOutput: spec.waterOutput,
      };
      this.structures.push(st);
      if (kind !== 'farm') {
        connectStructureWithRoad(
          world,
          fluids,
          this.nav,
          this.villageCenter.x,
          this.villageCenter.z,
          st.centerX,
          st.centerZ,
          targetEra
        );
      }
    }

    this.nav.sync(world, fluids, true);
    this.refreshInteractionPoints();
    this.recomputeInfrastructure();

    // Grow population to match target era if needed
    const targetPop = Math.max(ERA_DEFS[targetEra].minPopulation + 12, targetEra === 'tomorrow' ? 120 : 16);
    const founders = this.villagers.filter((v) => v.status === 'alive');
    while (this.getLivingCount() < targetPop && founders.length >= 2) {
      const m = founders.find((f) => f.sex === 'female') ?? founders[0];
      const f = founders.find((p) => p.sex === 'male' && p.id !== m.id) ?? founders[1];
      const c = this.spawnNewbornChild(m, f, 1, world, fluids, events, rng, false);
      c.ageYears = rng.range(18, 48);
      c.lifeStage = computeLifeStage(c.ageYears);
      c.role = chooseAdaptiveProfession(c, this.discoveredTechs, this.structures, this.villagers, 300, rng);
      c.appearance = chooseAppearanceForEra(rng, targetEra, c.role, c.sex, m.appearance, f.appearance);
    }
    this.populationPeak = Math.max(this.populationPeak, this.getLivingCount());
  }

  private sampleWalkHeight(world: VoxelWorld, x: number, z: number): number {
    const xi = Math.max(0, Math.min(world.sizeX - 1, Math.floor(x)));
    const zi = Math.max(0, Math.min(world.sizeZ - 1, Math.floor(z)));
    const topY = world.heightMap[zi * world.sizeX + xi];
    if (topY > 0 && world.getFast(xi, topY - 1, zi) === MaterialId.BRIDGE_WOOD) {
      const isRailing = topY >= 2 && world.getFast(xi, topY - 2, zi) === MaterialId.BRIDGE_WOOD;
      return isRailing ? topY - 1 : topY;
    }
    const [nx, nz] = this.nav.toNav(x, z);
    const nIdx = nz * this.nav.width + nx;
    if (this.nav.isBridgeCell[nIdx] === 1 && this.nav.walkable[nIdx] === 1) {
      const bx0 = nx * this.nav.cellSize;
      const bz0 = nz * this.nav.cellSize;
      for (let dz = 0; dz < this.nav.cellSize; dz++) {
        for (let dx = 0; dx < this.nav.cellSize; dx++) {
          const cx = bx0 + dx;
          const cz = bz0 + dz;
          const cy = world.heightMap[cz * world.sizeX + cx];
          if (cy > 0 && world.getFast(cx, cy - 1, cz) === MaterialId.BRIDGE_WOOD) {
            const isRail = cy >= 2 && world.getFast(cx, cy - 2, cz) === MaterialId.BRIDGE_WOOD;
            return isRail ? cy - 1 : cy;
          }
        }
      }
    }
    return world.getGroundHeight(xi, zi);
  }

  private harvestVoxelNearby(
    world: VoxelWorld,
    cx: number,
    cz: number,
    mats: MaterialId[]
  ): boolean {
    for (let r = 0; r <= 5; r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          const x = cx + dx;
          const z = cz + dz;
          if (x < 1 || x >= world.sizeX - 1 || z < 1 || z >= world.sizeZ - 1) continue;
          const topY = world.heightMap[z * world.sizeX + x];
          if (topY <= 4) continue;
          for (let y = topY - 1; y >= Math.max(3, topY - 5); y--) {
            const m = world.getFast(x, y, z);
            if (mats.includes(m)) {
              // Mineral veins & clay beds are deep seams: 75% chance the seam persists while yielding physical cargo!
              const isDeepMineral =
                m === MaterialId.COPPER_ORE ||
                m === MaterialId.IRON_ORE ||
                m === MaterialId.COAL ||
                m === MaterialId.CLAY ||
                m === MaterialId.ROCK;
              if (!isDeepMineral || y > 22) {
                world.set(x, y, z, MaterialId.AIR, true);
                this.nav.markRegionDirty(x - 1, z - 1, x + 1, z + 1);
              }
              return true;
            }
          }
        }
      }
    }
    return false;
  }

  private stepWildlife(
    dt: number,
    world: VoxelWorld,
    fluids: FluidHeatSystem,
    rng: SeededRNG
  ): void {
    for (const w of this.wildlife) {
      if (!w.alive) continue;
      w.prevX = w.x;
      w.prevY = w.y;
      w.prevZ = w.z;

      const heat = fluids.getHeatAt(w.x, w.z);
      const lava = fluids.getLavaAt(w.x, w.z);
      if (lava > 0.06 || heat > 0.72) {
        w.alive = false;
        continue;
      }

      if (heat > 0.2 && w.state !== 'flee' && w.state !== 'fly') {
        const ang = rng.range(0, Math.PI * 2);
        w.state = w.species === 'bird' ? 'fly' : 'flee';
        w.facing = ang;
        w.vx = Math.cos(ang) * (w.species === 'bird' ? 8.5 : 5.5);
        w.vz = Math.sin(ang) * (w.species === 'bird' ? 8.5 : 5.5);
        w.timer = 2.8;
      }

      w.timer -= dt;
      if (w.timer <= 0) {
        if (w.state === 'move' || w.state === 'flee' || w.state === 'fly') {
          w.state = rng.chance(0.6) ? 'graze' : 'idle';
          w.vx = 0;
          w.vz = 0;
          w.timer = rng.range(1.6, 4.4);
        } else {
          w.state = w.species === 'bird' && rng.chance(0.45) ? 'fly' : 'move';
          w.facing = rng.range(0, Math.PI * 2);
          const spd =
            w.state === 'fly'
              ? rng.range(5.5, 8.2)
              : w.species === 'bird'
              ? rng.range(2.2, 3.8)
              : rng.range(1.8, 3.2);
          w.vx = Math.cos(w.facing) * spd;
          w.vz = Math.sin(w.facing) * spd;
          w.timer = rng.range(1.6, 3.8);
        }
      }

      if (w.state === 'move' || w.state === 'flee' || w.state === 'fly') {
        const nx = w.x + w.vx * dt;
        const nz = w.z + w.vz * dt;
        if (nx > 5 && nx < world.sizeX - 6 && nz > 5 && nz < world.sizeZ - 6) {
          const water = fluids.getWaterAt(nx, nz);
          const groundOk = w.species === 'bird' || (water < 0.35 && this.nav.isWalkableVoxel(nx, nz));
          if (groundOk) {
            w.x = nx;
            w.z = nz;
          } else {
            w.facing += Math.PI * 0.75;
            w.vx = Math.cos(w.facing) * 2.2;
            w.vz = Math.sin(w.facing) * 2.2;
          }
        } else {
          w.facing += Math.PI;
          w.vx = -w.vx;
          w.vz = -w.vz;
        }
        w.animPhase += dt * (w.species === 'rabbit' ? 11 : 15);
      } else {
        w.animPhase += dt * 3.0;
      }

      const ground = world.getGroundHeight(w.x, w.z);
      const targetY =
        w.species === 'bird' && w.state === 'fly'
          ? ground + 4.8 + Math.sin(w.animPhase * 0.35) * 1.2
          : ground;
      w.y += (targetY - w.y) * Math.min(1, dt * 8);
    }
  }

  serialize(): CivilizationSnapshot {
    for (const v of this.villagers) {
      syncArchiveRecord(this.ancestryArchive, v);
    }
    return {
      scenarioMode: this.scenarioMode,
      campaignState: this.campaignState,
      devAssisted: this.devAssisted,
      era: this.era,
      yearFloat: this.yearFloat,
      discoveredTechs: Array.from(this.discoveredTechs),
      activeResearchId: this.activeResearchId,
      knowledge: { ...this.knowledge },
      environment: { ...this.environment },
      infrastructure: { ...this.infrastructure },
      structures: this.structures.map((s) => ({
        ...s,
        inventory: createEmptyInventory(s.inventory),
        reservedOut: createEmptyInventory(),
        interactionPoints: s.interactionPoints.map((p) => ({ ...p })),
        farm: s.farm ? { ...s.farm } : undefined,
      })),
      projects: this.projects.map((p) => ({ ...p, assignedWorkerIds: [] })),
      deposits: this.deposits.map((d) => ({ ...d, reservedBy: null })),
      knowledgeEntries: this.knowledgeEntries.map((k) => ({ ...k })),
      villagers: this.villagers.map((v) => ({
        ...v,
        reservedStoreId: null,
        reservedStoreKind: 'none',
        reservedStoreAmount: 0,
        reservedResourceKey: null,
        path: v.path.slice(v.pathIndex),
        pathIndex: 0,
        skills: { ...v.skills },
        childIds: [...v.childIds],
        founderIds: [...v.founderIds],
        appearance: { ...v.appearance },
        failedTargets: v.failedTargets.map((f) => ({ ...f })),
        lastUtilityScores: v.lastUtilityScores.map((u) => ({ ...u })),
        friendIds: [...v.friendIds],
        history: v.history.map((h) => ({ ...h })),
      })),
      households: this.households.map((h) => ({
        ...h,
        headIds: [...h.headIds],
        memberIds: [...h.memberIds],
      })),
      ancestryArchive: Array.from(this.ancestryArchive.values()).map((a) => ({
        ...a,
        founderIds: [...a.founderIds],
        childIds: [...a.childIds],
        appearance: { ...a.appearance },
        notableEvents: [...a.notableEvents],
      })),
      populationHistory: this.populationHistory.map((p) => ({ ...p })),
      wildlife: this.wildlife.map((w) => ({ ...w })),
      villageCenter: { ...this.villageCenter },
      originalVillageCenter: { ...this.originalVillageCenter },
      relocated: this.relocated,
      abandonedLogged: this.abandonedLogged,
      structureSeq: this.structureSeq,
      depositSeq: this.depositSeq,
      personSeq: this.personSeq,
      householdSeq: this.householdSeq,
      initialPopulation: this.initialPopulation,
      populationPeak: this.populationPeak,
      birthsTotal: this.birthsTotal,
      deathsTotal: this.deathsTotal,
      maxGeneration: this.maxGeneration,
      initialTreeCount: this.initialTreeCount,
      victoryHoldYears: this.victoryHoldYears,
    };
  }

  restore(snap: CivilizationSnapshot, world: VoxelWorld, fluids: FluidHeatSystem): void {
    this.scenarioMode = snap.scenarioMode ?? 'campaign';
    this.campaignState = snap.campaignState ?? 'developing';
    this.devAssisted = Boolean(snap.devAssisted);
    this.era = snap.era ?? 'founding';
    this.yearFloat = snap.yearFloat ?? 1;
    this.discoveredTechs = new Set(snap.discoveredTechs ?? ['controlled_fire', 'primitive_tools']);
    this.activeResearchId = snap.activeResearchId ?? null;
    this.knowledge = { ...(snap.knowledge ?? { survival: 0, agriculture: 0, engineering: 0, science: 0, institutional: 0 }) };
    this.environment = {
      ...(snap.environment ?? {
        forestCover: 100,
        soilFertility: 85,
        pollution: 0,
        waterQuality: 95,
        ecologicalHealth: 90,
        droughtActive: false,
        diseaseActive: false,
      }),
    };
    this.infrastructure = {
      ...(snap.infrastructure ?? {
        powerProduced: 0,
        powerConsumed: 0,
        renewablePowerRatio: 1,
        waterCapacity: 30,
        waterDemand: 10,
        healthcareCapacity: 0,
        educationCapacity: 0,
        logisticsBonus: 1,
      }),
    };
    this.structures = snap.structures.map((s) => ({
      ...s,
      inventory: createEmptyInventory(s.inventory),
      reservedOut: createEmptyInventory(),
      interactionPoints: [],
      farm: s.farm ? { ...s.farm } : undefined,
    }));
    this.projects = (snap.projects ?? []).map((p) => ({ ...p, assignedWorkerIds: [] }));
    this.deposits = (snap.deposits ?? []).map((d) => ({ ...d, reservedBy: null }));
    this.knowledgeEntries = (snap.knowledgeEntries ?? []).map((k) => ({ ...k }));
    this.villagers = snap.villagers.map((v) => ({
      ...v,
      prevX: v.x,
      prevY: v.y,
      prevZ: v.z,
      reservedStoreId: null,
      reservedStoreKind: 'none',
      reservedStoreAmount: 0,
      reservedResourceKey: null,
      path: v.path.map((p) => ({ ...p })),
      skills: { ...(v.skills ?? createEmptySkills()) },
      childIds: [...(v.childIds ?? [])],
      founderIds: [...(v.founderIds ?? [v.id])],
      appearance: { ...v.appearance },
      failedTargets: (v.failedTargets ?? []).map((f) => ({ ...f })),
      lastUtilityScores: (v.lastUtilityScores ?? []).map((u) => ({ ...u })),
      friendIds: [...(v.friendIds ?? [])],
      history: (v.history ?? []).map((h) => ({ ...h })),
    }));
    this.households = (snap.households ?? []).map((h) => ({
      ...h,
      headIds: [...h.headIds],
      memberIds: [...h.memberIds],
    }));
    this.ancestryArchive.clear();
    for (const a of snap.ancestryArchive ?? []) {
      this.ancestryArchive.set(a.id, {
        ...a,
        founderIds: [...a.founderIds],
        childIds: [...a.childIds],
        appearance: { ...a.appearance },
        notableEvents: [...a.notableEvents],
      });
    }
    for (const v of this.villagers) {
      if (!this.ancestryArchive.has(v.id)) {
        this.ancestryArchive.set(v.id, createArchiveRecordFromVillager(v));
      }
    }
    this.populationHistory = (snap.populationHistory ?? []).map((p) => ({ ...p }));
    this.wildlife = snap.wildlife.map((w) => ({ ...w, prevX: w.x, prevY: w.y, prevZ: w.z }));
    this.villageCenter = { ...snap.villageCenter };
    this.originalVillageCenter = { ...snap.originalVillageCenter };
    this.relocated = snap.relocated;
    this.abandonedLogged = snap.abandonedLogged;
    this.structureSeq = snap.structureSeq ?? this.structures.length;
    this.depositSeq = snap.depositSeq ?? 0;
    this.personSeq = snap.personSeq ?? this.villagers.length;
    this.householdSeq = snap.householdSeq ?? this.households.length;
    this.initialPopulation = snap.initialPopulation;
    this.populationPeak = snap.populationPeak ?? snap.initialPopulation;
    this.birthsTotal = snap.birthsTotal ?? 0;
    this.deathsTotal = snap.deathsTotal ?? 0;
    this.maxGeneration = snap.maxGeneration ?? 0;
    this.initialTreeCount = snap.initialTreeCount ?? 180;
    this.victoryHoldYears = snap.victoryHoldYears ?? 0;
    this.reservedResources.clear();
    this.nav.sync(world, fluids, true);
    this.refreshInteractionPoints();
    this.recomputeInfrastructure();
  }
}
