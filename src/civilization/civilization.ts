import type { EventBus } from '@/core/eventBus';
import type { SeededRNG } from '@/core/rng';
import type {
  ConstructionProject,
  GarmentStyle,
  HairStyle,
  HatStyle,
  SettlementStatus,
  StructureData,
  VillageStocks,
  VillagerData,
  VillagerRole,
  WildlifeData,
} from '@/core/types';
import type { FluidHeatSystem } from '@/simulation/fluids';
import type { VolcanoController } from '@/simulation/volcano';
import { MaterialId } from '@/world/materials';
import { buildStructureVoxels, evaluateStructureIntegrity } from '@/world/structures';
import { VoxelWorld } from '@/world/VoxelWorld';
import { NavGrid, SpatialHash } from './navigation';
import {
  evaluateUtilityDecision,
  findResourceCandidates,
  needsEmergencyInterrupt,
  planEvacuationAction,
  rememberFailedTarget,
  type PlannedAction,
} from './utilityAI';

const VILLAGER_NAMES = [
  'Alden', 'Bram', 'Cora', 'Dalia', 'Ewan', 'Faye', 'Garrick', 'Hana',
  'Ivor', 'Juno', 'Kael', 'Lina', 'Milo', 'Nora', 'Orin', 'Pia',
  'Quinn', 'Rowan', 'Sera', 'Toren', 'Una', 'Vane', 'Wren', 'Yara',
  'Zane', 'Bryn', 'Cael', 'Elin', 'Finn', 'Greta', 'Hal', 'Iris',
];

const TUNIC_PALETTE = ['#9E6B47', '#6C8466', '#5F7889', '#B88F54', '#8F584A', '#797163', '#A67A5B', '#5E725E', '#8E7355'];
const ACCENT_PALETTE = ['#D8C49E', '#584B3E', '#C9895B', '#7C8F7C', '#6A5B4E', '#B79C6F'];
const TROUSER_PALETTE = ['#4C463F', '#3E474C', '#5B4F43', '#495045', '#524942'];
const HAIR_PALETTE = ['#3B2E26', '#5E4533', '#8E6B47', '#2A2725', '#A39482', '#704431'];
const SKIN_PALETTE = ['#E5C4A5', '#D6AC88', '#BC8D69', '#EED1B7', '#A57856'];
const HAIR_STYLES: ReadonlyArray<HairStyle> = ['crop', 'bob', 'bun', 'braids', 'wavy', 'curly'];

export interface CivilizationSnapshot {
  structures: StructureData[];
  projects: ConstructionProject[];
  villagers: VillagerData[];
  wildlife: WildlifeData[];
  stocks: VillageStocks;
  villageCenter: { x: number; z: number };
  originalVillageCenter: { x: number; z: number };
  relocated: boolean;
  abandonedLogged: boolean;
  campCount: number;
  initialPopulation: number;
}

function wrapAngle(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

/**
 * Authoritative autonomous civilization + wildlife simulation for the 192x192 square island.
 *
 * - 32 persistent villagers with distinct sculpted appearances, roles, and personality traits.
 * - Interruptible utility AI with explicit action phases (selecting -> navigating -> performing -> interrupted).
 * - Strict arrival & target validation: zero remote task completion, zero resource duplication.
 * - Explicit ConstructionProject system with material reservations and multi-site fallback.
 * - Terrain-validated continuous movement with spatial-hash neighbor separation and stuck recovery.
 */
export class CivilizationSystem {
  readonly nav = new NavGrid();
  private readonly spatialHash = new SpatialHash<VillagerData>(10);

  structures: StructureData[] = [];
  projects: ConstructionProject[] = [];
  villagers: VillagerData[] = [];
  wildlife: WildlifeData[] = [];
  stocks: VillageStocks = { food: 96, wood: 28, stone: 16, reservedWood: 0, reservedStone: 0 };

  villageCenter = { x: 144, z: 130 };
  originalVillageCenter = { x: 144, z: 130 };
  relocated = false;
  abandonedLogged = false;
  campCount = 0;
  initialPopulation = 32;

  private reservedResources = new Map<string, string>();
  private shelterOccupancy = new Map<string, number>();
  private nearbyScratch: VillagerData[] = [];
  private structureCheckAccum = 0;
  private economyAccum = 0;
  private recoveryCooldown = 0;

  init(
    world: VoxelWorld,
    fluids: FluidHeatSystem,
    structures: StructureData[],
    villageCenter: { x: number; z: number },
    rng: SeededRNG
  ): void {
    this.structures = structures.map((s) => ({ ...s }));
    this.projects = [];
    this.reservedResources.clear();
    this.shelterOccupancy.clear();
    this.villageCenter = { ...villageCenter };
    this.originalVillageCenter = { ...villageCenter };
    this.relocated = false;
    this.abandonedLogged = false;
    this.campCount = 0;
    this.stocks = { food: 108, wood: 32, stone: 18, reservedWood: 0, reservedStone: 0 };
    this.structureCheckAccum = 0;
    this.economyAccum = 0;
    this.recoveryCooldown = 0;

    this.nav.sync(world, fluids, true);

    const homes = this.structures.filter((s) => s.shelterCapacity > 0);
    const roles: VillagerRole[] = ['farmer', 'builder', 'forager', 'scout'];

    this.villagers = VILLAGER_NAMES.map((name, i) => {
      const role = roles[i % roles.length];
      const home = homes[i % Math.max(1, homes.length)];
      const angle = (i / VILLAGER_NAMES.length) * Math.PI * 2;
      const rawX = (home ? home.centerX : villageCenter.x) + Math.cos(angle) * 5.2;
      const rawZ = (home ? home.centerZ : villageCenter.z) + Math.sin(angle) * 5.2;
      const snap = this.nav.snapToWalkable(rawX, rawZ, 0, false, 4);
      const sx = snap ? snap[0] * this.nav.cellSize + 1 : Math.max(6, Math.min(world.sizeX - 7, rawX));
      const sz = snap ? snap[1] * this.nav.cellSize + 1 : Math.max(6, Math.min(world.sizeZ - 7, rawZ));
      const sy = this.sampleWalkHeight(world, sx, sz);

      const garmentStyle: GarmentStyle =
        role === 'builder' ? 'apron' : role === 'scout' ? 'cloak' : rng.chance(0.42) ? 'skirt' : 'tunic';
      const hatStyle: HatStyle =
        role === 'farmer'
          ? 'straw'
          : role === 'scout'
          ? rng.chance(0.65)
            ? 'hood'
            : 'cap'
          : role === 'builder'
          ? rng.chance(0.5)
            ? 'cap'
            : 'headband'
          : rng.chance(0.35)
          ? 'straw'
          : 'none';

      const facing = rng.range(0, Math.PI * 2);
      return {
        id: `vil-${i + 1}`,
        name,
        role,
        status: 'alive',
        x: sx,
        y: sy,
        z: sz,
        facing,
        targetFacing: facing,
        speed: 0,
        hunger: rng.range(8, 24),
        thirst: rng.range(8, 22),
        energy: rng.range(72, 96),
        health: 100,
        fear: 0,
        homeId: home ? home.id : null,
        carryingKind: 'none',
        carryingAmount: 0,
        activity: 'idle',
        actionPhase: 'selecting',
        goalLabel: 'Tending to village life',
        reasonLabel: 'Beginning the morning routine',
        destinationLabel: home ? home.name : 'Village',
        targetX: sx,
        targetZ: sz,
        targetStructureId: null,
        targetProjectId: null,
        reservedResourceKey: null,
        path: [],
        pathIndex: 0,
        pathStatus: 'none',
        actionTimer: 0,
        actionDuration: 1.5,
        decisionCooldown: rng.range(0.15, 2.2),
        commitmentUntilTick: 0,
        startleTimer: 0,
        stuckTicks: 0,
        lastProgressX: sx,
        lastProgressZ: sz,
        caution: rng.range(0.22, 0.92),
        curiosity: rng.range(0.20, 0.90),
        diligence: rng.range(0.45, 0.96),
        sociability: rng.range(0.25, 0.90),
        animPhase: rng.range(0, Math.PI * 2),
        appearance: {
          tunicColor: rng.pick(TUNIC_PALETTE),
          accentColor: rng.pick(ACCENT_PALETTE),
          trouserColor: rng.pick(TROUSER_PALETTE),
          hairColor: rng.pick(HAIR_PALETTE),
          skinColor: rng.pick(SKIN_PALETTE),
          hairStyle: rng.pick(HAIR_STYLES),
          garmentStyle,
          hatStyle,
          heightScale: rng.range(0.92, 1.10),
          buildWidth: rng.range(0.92, 1.08),
        },
        lastHeardDangerTick: -999,
        failedTargets: [],
        lastUtilityScores: [],
      };
    });
    this.initialPopulation = this.villagers.length;

    // Spawn wildlife across expanded square meadows, woods & lakeshores
    this.wildlife = [];
    for (let i = 0; i < 14; i++) {
      const rx = rng.range(world.sizeX * 0.24, world.sizeX * 0.86);
      const rz = rng.range(world.sizeZ * 0.24, world.sizeZ * 0.86);
      if (fluids.getWaterAt(rx, rz) > 0.2) continue;
      const ry = world.getGroundHeight(rx, rz);
      this.wildlife.push({
        id: `wild-rabbit-${i + 1}`,
        species: 'rabbit',
        x: rx,
        y: ry,
        z: rz,
        facing: rng.range(0, Math.PI * 2),
        vx: 0,
        vz: 0,
        state: 'graze',
        timer: rng.range(1, 4),
        color: rng.pick(['#CFC5B6', '#B29B84', '#DFD8CC']),
        animPhase: rng.range(0, Math.PI * 2),
        alive: true,
      });
    }
    for (let i = 0; i < 12; i++) {
      const bx = rng.range(world.sizeX * 0.35, world.sizeX * 0.90);
      const bz = rng.range(world.sizeZ * 0.16, world.sizeZ * 0.82);
      const by = world.getGroundHeight(bx, bz);
      this.wildlife.push({
        id: `wild-bird-${i + 1}`,
        species: 'bird',
        x: bx,
        y: by,
        z: bz,
        facing: rng.range(0, Math.PI * 2),
        vx: 0,
        vz: 0,
        state: 'idle',
        timer: rng.range(1, 3.5),
        color: rng.pick(['#DCE0DC', '#C99B6B', '#6A7B86']),
        animPhase: rng.range(0, Math.PI * 2),
        alive: true,
      });
    }
  }

  /** Notify nearby villagers & wildlife of a local disturbance (impact, quake, crater blast) */
  notifyLocalDisturbance(x: number, z: number, radius: number, tick: number, fearBoost = 55): void {
    for (const v of this.villagers) {
      if (v.status !== 'alive') continue;
      const d = Math.hypot(v.x - x, v.z - z);
      if (d <= radius) {
        const factor = 1 - d / radius;
        v.fear = Math.min(100, v.fear + fearBoost * (0.4 + 0.6 * factor) * (0.65 + v.caution * 0.6));
        v.lastHeardDangerTick = tick;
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
        w.state = 'flee';
        w.facing = ang;
        w.vx = Math.cos(ang) * (w.species === 'bird' ? 8.5 : 5.5);
        w.vz = Math.sin(ang) * (w.species === 'bird' ? 8.5 : 5.5);
        w.timer = 2.8;
      }
    }
  }

  /**
   * Immediately interrupts a villager's active task or navigation, releasing reservations
   * and clearing work timers so interrupted tasks NEVER complete remotely.
   */
  interruptVillagerAction(v: VillagerData, reason: string): void {
    this.releaseVillagerReservations(v);
    v.actionPhase = 'interrupted';
    v.actionTimer = 0;
    v.path = [];
    v.pathIndex = 0;
    v.targetStructureId = null;
    v.targetProjectId = null;
    v.decisionCooldown = 0;
    v.commitmentUntilTick = 0;
    v.reasonLabel = reason;
    if (v.activity !== 'evacuating' && v.activity !== 'startled') {
      v.activity = 'startled';
      v.startleTimer = 0.45;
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
    if (v.targetProjectId) {
      const proj = this.projects.find((p) => p.id === v.targetProjectId);
      if (proj) {
        proj.assignedWorkerIds = proj.assignedWorkerIds.filter((id) => id !== v.id);
      }
    }
  }

  getLivingCount(): number {
    let c = 0;
    for (const v of this.villagers) if (v.status !== 'deceased') c++;
    return c;
  }

  getDeceasedCount(): number {
    let c = 0;
    for (const v of this.villagers) if (v.status === 'deceased') c++;
    return c;
  }

  getTotalShelterCapacity(): number {
    let cap = 0;
    for (const s of this.structures) {
      if (s.shelterCapacity > 0 && (s.state === 'intact' || s.state === 'damaged')) {
        cap += s.state === 'intact' ? s.shelterCapacity : Math.max(1, Math.floor(s.shelterCapacity * 0.5));
      }
    }
    return cap;
  }

  getSettlementStatus(volcano: VolcanoController): SettlementStatus {
    const alive = this.getLivingCount();
    if (alive === 0) return 'Abandoned';

    let evacCount = 0;
    let buildingCount = 0;
    let avgHealth = 0;
    let avgFear = 0;
    for (const v of this.villagers) {
      if (v.status === 'deceased') continue;
      if (v.activity === 'evacuating' || v.activity === 'startled' || v.activity === 'trapped') evacCount++;
      if (v.activity === 'building' || v.activity === 'repairing' || v.activity === 'salvaging') {
        buildingCount++;
      }
      avgHealth += v.health;
      avgFear += v.fear;
    }
    avgHealth /= alive;
    avgFear /= alive;

    if (evacCount >= Math.max(2, Math.floor(alive * 0.22)) || avgFear > 40) {
      return 'Evacuating';
    }
    if (volcano.phase === 'UNREST' || volcano.phase === 'ERUPTING' || avgFear > 18) {
      return 'Alert';
    }
    if (this.relocated && buildingCount === 0 && avgHealth > 65 && this.getTotalShelterCapacity() >= alive * 0.7) {
      return 'Relocated';
    }
    const activeRecovery = this.projects.some((p) => p.active) || buildingCount > 0;
    if (activeRecovery || this.getTotalShelterCapacity() < alive) {
      return avgHealth < 55 || this.stocks.food < 6 ? 'Struggling' : 'Recovering';
    }
    if (avgHealth < 58 || this.stocks.food < 8) {
      return 'Struggling';
    }
    return 'Stable';
  }

  step(
    dt: number,
    tick: number,
    timeOfDay: number,
    world: VoxelWorld,
    fluids: FluidHeatSystem,
    volcano: VolcanoController,
    events: EventBus,
    rng: SeededRNG
  ): void {
    this.nav.sync(world, fluids);

    // Rebuild spatial hash & shelter occupancy once per tick (O(N))
    this.spatialHash.clear();
    this.shelterOccupancy.clear();
    for (const v of this.villagers) {
      if (v.status !== 'alive') continue;
      this.spatialHash.insert(v);
      if (v.activity === 'resting' && v.targetStructureId) {
        this.shelterOccupancy.set(v.targetStructureId, (this.shelterOccupancy.get(v.targetStructureId) ?? 0) + 1);
      }
    }

    // 1. Periodically verify real voxel integrity of every building, bridge & farm
    this.structureCheckAccum += dt;
    if (this.structureCheckAccum >= 0.65) {
      this.structureCheckAccum = 0;
      for (const s of this.structures) {
        const changed = evaluateStructureIntegrity(world, s);
        if (changed && (s.state === 'damaged' || s.state === 'ruined')) {
          events.emit('structure_damaged', {
            structureId: s.id,
            name: s.name,
            kind: s.kind,
            state: s.state,
            x: s.centerX,
            z: s.centerZ,
          });
        }
      }
    }

    // 2. Natural farm passive crop growth on intact cool farms
    this.economyAccum += dt;
    if (this.economyAccum >= 4.0) {
      this.economyAccum = 0;
      let intactFarms = 0;
      for (const s of this.structures) {
        if (s.kind === 'farm' && s.state === 'intact' && fluids.getHeatAt(s.centerX, s.centerZ) < 0.25) {
          intactFarms++;
        }
      }
      if (intactFarms > 0 && this.getLivingCount() > 0) {
        this.stocks.food = Math.min(220, this.stocks.food + intactFarms * 0.72);
      }
    }

    if (this.recoveryCooldown > 0) {
      this.recoveryCooldown = Math.max(0, this.recoveryCooldown - dt);
    }

    // 3. Community recovery planning (evaluates multiple reachable candidate sites!)
    this.maybePlanRecoveryProject(world, fluids, volcano, events);

    const isNight = timeOfDay < 0.22 || timeOfDay > 0.80;

    // 4. Step each persistent villager
    let livingCount = 0;
    for (const v of this.villagers) {
      if (v.status === 'deceased') continue;
      livingCount++;
      this.stepVillager(v, dt, tick, isNight, world, fluids, volcano, events, rng);
    }

    if (livingCount === 0 && !this.abandonedLogged) {
      this.abandonedLogged = true;
      events.emit('settlement_abandoned', { tick });
    }

    // 5. Step smooth non-blocky wildlife
    this.stepWildlife(dt, world, fluids, rng);
  }

  /**
   * Evaluates multiple candidate sites for temporary camps / new shelters when capacity drops
   * below living population. Supports relocation and secondary isolated survivor camps.
   */
  private maybePlanRecoveryProject(
    world: VoxelWorld,
    fluids: FluidHeatSystem,
    volcano: VolcanoController,
    events: EventBus
  ): void {
    if (this.recoveryCooldown > 0) return;
    if (volcano.phase === 'ERUPTING') return;
    const alive = this.getLivingCount();
    if (alive === 0) return;

    const shelterCap = this.getTotalShelterCapacity();
    const activeBuildProjects = this.projects.filter((p) => p.active);
    if (activeBuildProjects.length >= 2 || shelterCap >= alive) return;

    // Pick a living survivor anchor (allows isolated groups to establish a secondary camp!)
    const homeless = this.villagers.find((v) => {
      if (v.status !== 'alive' || v.fear > 35) return false;
      const home = v.homeId ? this.structures.find((s) => s.id === v.homeId) : null;
      return !home || home.state === 'ruined';
    });
    const anchor = homeless ?? this.villagers.find((v) => v.status === 'alive' && v.fear < 35);
    if (!anchor) return;

    // Require either existing stock wood OR reachable harvestable timber/rubble in anchor's region
    const hasWoodStock = this.stocks.wood - this.stocks.reservedWood >= 4;
    const hasWorldResource =
      findResourceCandidates(world, this.nav, anchor.x, anchor.z, 'wood', 2).length > 0 ||
      findResourceCandidates(world, this.nav, anchor.x, anchor.z, 'rubble', 2).length > 0;
    if (!hasWoodStock && !hasWorldResource) return;

    // Evaluate MULTIPLE candidate sites instead of giving up on the first overlapping one!
    const candidates = this.nav.findSafeSiteCandidates(anchor.x, anchor.z, true, 10, true);
    let chosenSite: { ox: number; oz: number; baseY: number } | null = null;

    for (const cand of candidates) {
      const ox = Math.max(6, Math.min(world.sizeX - 11, Math.floor(cand.x - 2)));
      const oz = Math.max(6, Math.min(world.sizeZ - 11, Math.floor(cand.z - 2)));
      const cx = ox + 2;
      const cz = oz + 2;

      // Reject sites overlapping existing non-ruined buildings or active projects
      const overlaps = this.structures.some(
        (s) => s.state !== 'ruined' && Math.hypot(s.centerX - cx, s.centerZ - cz) < 8.5
      );
      if (overlaps) continue;

      const baseY = world.getGroundHeight(cx, cz);
      if (baseY < 10 || baseY > 38) continue;

      // Verify flatness & dryness across 4x4 footprint
      let validFootprint = true;
      for (let dz = 0; dz < 4 && validFootprint; dz++) {
        for (let dx = 0; dx < 4; dx++) {
          const gy = world.getGroundHeight(ox + dx, oz + dz);
          if (Math.abs(gy - baseY) > 2) validFootprint = false;
          if (fluids.getWaterAt(ox + dx, oz + dz) > 0.1 || fluids.getLavaAt(ox + dx, oz + dz) > 0.02) {
            validFootprint = false;
          }
        }
      }
      if (!validFootprint) continue;

      // Verify anchor can actually path to this site!
      const checkPath = this.nav.findPath(anchor.x, anchor.z, cx, cz, { avoidHazard: true });
      if (checkPath.status !== 'success') continue;

      chosenSite = { ox, oz, baseY };
      break;
    }

    if (!chosenSite) return;

    this.campCount++;
    const structId = `bldg-camp-${this.campCount}`;
    const projId = `proj-camp-${this.campCount}`;
    const name = this.campCount === 1 ? 'Refuge Camp' : `Timber Shelter ${this.campCount}`;

    const res = buildStructureVoxels(
      world,
      {
        id: structId,
        name,
        kind: 'camp',
        originX: chosenSite.ox,
        originY: chosenSite.baseY,
        originZ: chosenSite.oz,
        width: 4,
        depth: 4,
        height: 4,
        variant: 0,
      },
      0.25
    );

    this.structures.push({
      id: structId,
      name,
      kind: 'camp',
      minX: res.minX,
      minY: res.minY,
      minZ: res.minZ,
      maxX: res.maxX,
      maxY: res.maxY,
      maxZ: res.maxZ,
      centerX: chosenSite.ox + 2,
      centerZ: chosenSite.oz + 2,
      initialVoxels: 36,
      currentVoxels: res.placed,
      integrity: 0.25,
      state: 'under_construction',
      shelterCapacity: 6,
      buildProgress: 0.25,
      woodInvested: 0,
      stoneInvested: 0,
      woodRequired: 8,
      stoneRequired: 2,
      variant: 0,
    });

    this.projects.push({
      id: projId,
      structureId: structId,
      name,
      kind: 'camp',
      x: chosenSite.ox + 2,
      z: chosenSite.oz + 2,
      woodRequired: 8,
      stoneRequired: 2,
      woodDelivered: 0,
      stoneDelivered: 0,
      workRequired: 3,
      workDone: 0,
      assignedWorkerIds: [],
      active: true,
    });

    this.recoveryCooldown = 12;
    this.nav.markRegionDirty(res.minX, res.minZ, res.maxX, res.maxZ);
    events.emit('camp_established', { structureId: structId, x: chosenSite.ox + 2, z: chosenSite.oz + 2 });

    // Check if village genuinely relocated away from ruined original center
    const origHaz = this.nav.getHazardAt(this.originalVillageCenter.x, this.originalVillageCenter.z);
    const intactOriginal = this.structures.filter(
      (s) => s.shelterCapacity > 0 && s.kind !== 'camp' && s.state === 'intact'
    ).length;
    const distFromOrig = Math.hypot(
      chosenSite.ox + 2 - this.originalVillageCenter.x,
      chosenSite.oz + 2 - this.originalVillageCenter.z
    );
    if ((origHaz > 0.15 || intactOriginal === 0) && distFromOrig > 24 && !this.relocated) {
      this.relocated = true;
      this.villageCenter = { x: chosenSite.ox + 2, z: chosenSite.oz + 2 };
      events.emit('settlement_relocated', { x: chosenSite.ox + 2, z: chosenSite.oz + 2 });
    }
  }

  private stepVillager(
    v: VillagerData,
    dt: number,
    tick: number,
    isNight: boolean,
    world: VoxelWorld,
    fluids: FluidHeatSystem,
    volcano: VolcanoController,
    events: EventBus,
    rng: SeededRNG
  ): void {
    // 1. Update biological needs
    v.hunger = Math.min(100, v.hunger + 0.48 * dt);
    v.thirst = Math.min(100, v.thirst + 0.62 * dt);
    if (v.activity === 'resting' && v.actionPhase === 'performing') {
      v.energy = Math.min(100, v.energy + 7.2 * dt);
    } else {
      v.energy = Math.max(0, v.energy - (v.activity === 'evacuating' ? 1.65 : 0.38) * dt);
    }

    // 2. Local perception-based danger assessment (not omniscient)
    const localHeat = fluids.getHeatAt(v.x, v.z);
    const localLava = fluids.getLavaAt(v.x, v.z);
    const localWater = fluids.getWaterAt(v.x, v.z);
    const navHaz = this.nav.getHazardAt(v.x, v.z);

    const distCrater = Math.hypot(v.x - volcano.craterX, v.z - volcano.craterZ);
    const perceivesVolcano =
      (volcano.phase === 'ERUPTING' && distCrater < world.sizeX * 0.65) ||
      (volcano.phase === 'UNREST' && distCrater < world.sizeX * 0.38);

    // Spatial-hash peer fear propagation (O(1) nearby query!)
    let peerPanic = 0;
    const nearby = this.spatialHash.queryRadius(v.x, v.z, 12, this.nearbyScratch);
    for (let i = 0; i < nearby.length; i++) {
      const other = nearby[i];
      if (other === v) continue;
      if (other.fear > 52) {
        peerPanic = Math.max(peerPanic, other.fear * 0.6);
      }
    }

    if (localLava > 0.04 || localHeat > 0.24 || navHaz > 0.34 || perceivesVolcano) {
      const boost = (localLava > 0.04 ? 95 : localHeat * 85 + (perceivesVolcano ? 40 : 22)) * dt;
      v.fear = Math.min(100, v.fear + boost * (0.7 + v.caution * 0.55));
    } else if (peerPanic > v.fear) {
      v.fear = Math.min(100, v.fear + 20 * dt);
    } else {
      v.fear = Math.max(0, v.fear - 6.8 * dt);
    }

    // 3. Health consequences from real hazards / deprivation
    let damageCause = '';
    if (localLava > 0.06) {
      v.health -= 34 * dt;
      damageCause = 'lava flow';
    } else if (localHeat > 0.55) {
      v.health -= 11 * dt;
      damageCause = 'extreme heat';
    } else if (
      localWater > 2.2 &&
      world.get(Math.floor(v.x), Math.floor(v.y) - 1, Math.floor(v.z)) !== MaterialId.BRIDGE_WOOD
    ) {
      v.health -= 8 * dt;
      damageCause = 'deep floodwater';
    }
    if (v.hunger >= 98) {
      v.health -= 2.4 * dt;
      damageCause = damageCause || 'lack of food';
    }
    if (v.thirst >= 98) {
      v.health -= 3.2 * dt;
      damageCause = damageCause || 'lack of water';
    }
    if (v.hunger < 65 && v.thirst < 65 && v.fear < 15 && localHeat < 0.15) {
      v.health = Math.min(100, v.health + 1.8 * dt);
    }

    if (v.health <= 0) {
      this.releaseVillagerReservations(v);
      v.health = 0;
      v.status = 'deceased';
      v.speed = 0;
      v.activity = 'idle';
      v.actionPhase = 'interrupted';
      v.goalLabel = 'Lost to the aftermath';
      v.reasonLabel = damageCause || 'hardship';
      v.path = [];
      events.emit('villager_lost', { id: v.id, name: v.name, cause: damageCause || 'hardship' });
      return;
    }

    // Smooth yaw facing interpolation (never snaps abruptly)
    const angleDiff = wrapAngle(v.targetFacing - v.facing);
    v.facing = wrapAngle(v.facing + angleDiff * Math.min(1, dt * 11));

    // 4. Hard Emergency Override check (can interrupt ANY task or unsafe evacuation immediately!)
    // If villager already reached a safe evacuation refuge (low local hazard), keep them calmly
    // holding position instead of endlessly re-triggering startle + full-map A*!
    const emerg = needsEmergencyInterrupt(v, fluids, this.nav);
    if (emerg.triggered) {
      const currentlySafe = localLava < 0.02 && localHeat < 0.18 && navHaz < 0.22;
      const alreadyEvacuatingSafely =
        (v.activity === 'evacuating' && (v.actionPhase === 'navigating' || currentlySafe) && !emerg.reason.includes('route')) ||
        (v.activity === 'trapped' && v.actionPhase === 'performing');

      if (!alreadyEvacuatingSafely && v.activity !== 'startled') {
        this.interruptVillagerAction(v, emerg.reason);
      }
    }

    // Brief startled reaction before bolting into evacuation
    if (v.activity === 'startled') {
      v.speed = 0;
      v.y = this.sampleWalkHeight(world, v.x, v.z);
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

    // 5. Phase: NAVIGATING — move along path with validated steering & stuck detection
    // NOTE: Work timers NEVER run during navigation!
    if (v.actionPhase === 'navigating') {
      if (v.pathIndex >= v.path.length) {
        // Arrived at final waypoint -> verify arrival proximity & target validity before entering 'performing'!
        v.speed = 0;
        const distTarget = Math.hypot(v.targetX - v.x, v.targetZ - v.z);
        if (distTarget <= 5.2 && this.isTargetStillValid(v, world, fluids)) {
          v.actionPhase = 'performing';
          v.actionTimer = v.actionDuration;
          v.stuckTicks = 0;
        } else {
          // Target vanished or moved away before arrival -> cancel cleanly, NEVER complete remotely!
          this.cancelAction(v, tick, 'Target no longer valid upon arrival');
        }
        v.y = this.sampleWalkHeight(world, v.x, v.z);
        return;
      }

      const wp = v.path[v.pathIndex];
      // Dynamic mid-journey path invalidation check (applies to ALL activities including evacuation!)
      if (
        !this.nav.isWalkableVoxel(wp.x, wp.z) ||
        (v.activity !== 'evacuating' && this.nav.getHazardAt(wp.x, wp.z) > 0.48) ||
        (v.activity === 'evacuating' && this.nav.getHazardAt(wp.x, wp.z) > 0.62)
      ) {
        const failKey = `${v.activity}:${Math.round(v.targetX / 4)}:${Math.round(v.targetZ / 4)}`;
        rememberFailedTarget(v, failKey, v.targetX, v.targetZ, tick, this.nav.navRevision, 140);
        this.cancelAction(v, tick, 'Route invalidated by terrain or hazard change');
        return;
      }

      const dx = wp.x - v.x;
      const dz = wp.z - v.z;
      const dist = Math.hypot(dx, dz);
      const fatigueMul = v.energy < 22 && v.activity !== 'evacuating' ? 0.68 : 1.0;
      const baseSpeed = (v.activity === 'evacuating' ? 7.2 : 4.0) * fatigueMul;
      const moveStep = baseSpeed * dt;

      if (dist <= moveStep + 0.2) {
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

        // Spatial-hash local separation (bounded & terrain-validated!)
        for (let i = 0; i < nearby.length; i++) {
          const other = nearby[i];
          if (other === v) continue;
          const ox = v.x - other.x;
          const oz = v.z - other.z;
          const odSq = ox * ox + oz * oz;
          if (odSq > 0.0005 && odSq < 1.55) {
            const od = Math.sqrt(odSq);
            vx += (ox / od) * 1.45;
            vz += (oz / od) * 1.45;
          }
        }

        const candX = v.x + vx * dt;
        const candZ = v.z + vz * dt;
        const allowEscape = v.activity === 'evacuating';

        // STRICT terrain validation before committing avoidance step!
        if (this.nav.validateContinuousStep(v.x, v.z, candX, candZ, world, fluids, allowEscape)) {
          v.x = candX;
          v.z = candZ;
        } else {
          // Fallback: try pure waypoint vector without avoidance repulsion
          const pureX = v.x + (dx / dist) * moveStep;
          const pureZ = v.z + (dz / dist) * moveStep;
          if (this.nav.validateContinuousStep(v.x, v.z, pureX, pureZ, world, fluids, allowEscape)) {
            v.x = pureX;
            v.z = pureZ;
          } else {
            v.stuckTicks += 2;
          }
        }

        v.targetFacing = Math.atan2(vx, vz);
        v.speed = Math.hypot(vx, vz);
        v.animPhase += dt * (v.activity === 'evacuating' ? 14 : 8.5 * fatigueMul);
      }

      // Rolling stuck detection
      if (tick % 10 === 0) {
        const progressed = Math.hypot(v.x - v.lastProgressX, v.z - v.lastProgressZ);
        v.lastProgressX = v.x;
        v.lastProgressZ = v.z;
        if (progressed < 0.45) {
          v.stuckTicks += 5;
        } else {
          v.stuckTicks = Math.max(0, v.stuckTicks - 3);
        }
      }

      if (v.stuckTicks >= 16) {
        const failKey = `${v.activity}:${Math.round(v.targetX / 4)}:${Math.round(v.targetZ / 4)}`;
        rememberFailedTarget(v, failKey, v.targetX, v.targetZ, tick, this.nav.navRevision, 160);
        this.cancelAction(v, tick, 'Stuck — replanning alternative route');
        return;
      }

      v.y = this.sampleWalkHeight(world, v.x, v.z);
      return;
    }

    // 6. Phase: PERFORMING — strictly only executes after physical arrival!
    if (v.actionPhase === 'performing') {
      v.speed = 0;
      v.y = this.sampleWalkHeight(world, v.x, v.z);
      v.animPhase += dt * 3.0;

      // Face target gently while working
      const tdx = v.targetX - v.x;
      const tdz = v.targetZ - v.z;
      if (tdx * tdx + tdz * tdz > 0.2) {
        v.targetFacing = Math.atan2(tdx, tdz);
      }

      // Continuously verify target still exists & remains safe during work
      if (!this.isTargetStillValid(v, world, fluids)) {
        this.cancelAction(v, tick, 'Target destroyed or became unsafe mid-task');
        return;
      }

      v.actionTimer -= dt;
      if (v.actionTimer <= 0) {
        this.completeValidatedActivity(v, world, fluids, events, rng);
        this.releaseVillagerReservations(v);
        v.actionPhase = 'selecting';
        v.activity = 'idle';
        v.decisionCooldown = rng.range(0.35, 1.1);
      }
      return;
    }

    // 7. Phase: SELECTING / INTERRUPTED — evaluate utility AI (distributed cadence)
    v.speed = 0;
    v.y = this.sampleWalkHeight(world, v.x, v.z);
    v.animPhase += dt * 2.1;

    v.decisionCooldown -= dt;
    if (v.decisionCooldown <= 0) {
      const ctx = this.buildUtilityContext(tick, isNight, world, fluids, rng);
      if (emerg.triggered || v.fear >= 42) {
        const plan = planEvacuationAction(v, ctx, emerg.reason || 'High fear — seeking safety');
        this.applyPlannedAction(v, plan, tick);
      } else {
        const { chosen, ranked } = evaluateUtilityDecision(v, ctx);
        v.lastUtilityScores = ranked;
        this.applyPlannedAction(v, chosen, tick);
      }
      v.decisionCooldown = rng.range(0.85, 2.0);
    }
  }

  private buildUtilityContext(
    tick: number,
    isNight: boolean,
    world: VoxelWorld,
    fluids: FluidHeatSystem,
    rng: SeededRNG
  ) {
    return {
      tick,
      isNight,
      world,
      fluids,
      nav: this.nav,
      structures: this.structures,
      projects: this.projects,
      stocks: this.stocks,
      villageCenter: this.villageCenter,
      villagers: this.villagers,
      reservedResources: this.reservedResources,
      shelterOccupancy: this.shelterOccupancy,
      rng,
    };
  }

  private applyPlannedAction(v: VillagerData, plan: PlannedAction, tick: number): void {
    this.releaseVillagerReservations(v);

    v.activity = plan.activity;
    v.goalLabel = plan.goalLabel;
    v.reasonLabel = plan.reason;
    v.destinationLabel = plan.destinationLabel;
    v.targetX = plan.targetX;
    v.targetZ = plan.targetZ;
    v.targetStructureId = plan.targetStructureId;
    v.targetProjectId = plan.targetProjectId;
    v.path = plan.path;
    v.pathIndex = 0;
    v.pathStatus = plan.pathStatus;
    v.actionDuration = plan.duration;
    v.actionTimer = 0; // Work timer ONLY starts upon arrival!
    v.stuckTicks = 0;
    v.lastProgressX = v.x;
    v.lastProgressZ = v.z;
    v.candidatePoints = plan.candidatePoints;
    v.commitmentUntilTick = tick + 80; // 4s hysteresis against indecision (overridden by safety!)

    if (plan.reservedResourceKey) {
      this.reservedResources.set(plan.reservedResourceKey, v.id);
      v.reservedResourceKey = plan.reservedResourceKey;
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
    v.actionTimer = 0;
    v.path = [];
    v.pathIndex = 0;
    v.targetStructureId = null;
    v.targetProjectId = null;
    v.reasonLabel = reason;
    v.goalLabel = 'Reassessing options';
    v.decisionCooldown = 0.25;
    v.stuckTicks = 0;
  }

  /**
   * Non-negotiable target & physical-proximity validator.
   * Ensures villagers NEVER drink remotely, harvest ruined farms, gather destroyed trees,
   * or build/repair structures they never physically reached.
   */
  private isTargetStillValid(v: VillagerData, world: VoxelWorld, fluids: FluidHeatSystem): boolean {
    const dist = Math.hypot(v.targetX - v.x, v.targetZ - v.z);
    if (v.activity !== 'idle' && v.activity !== 'trapped' && dist > 6.5) {
      return false;
    }
    if (fluids.getHeatAt(v.x, v.z) > 0.42 || fluids.getLavaAt(v.x, v.z) > 0.04) {
      return false;
    }

    switch (v.activity) {
      case 'seeking_water': {
        // Must physically stand near actual cool drinkable water!
        return this.hasDrinkableWaterWithin(world, fluids, v.x, v.z, 5);
      }
      case 'eating': {
        if (this.stocks.food < 0.8) return false;
        if (v.targetStructureId) {
          const st = this.structures.find((s) => s.id === v.targetStructureId);
          return Boolean(st && st.state !== 'ruined');
        }
        return true;
      }
      case 'farming': {
        const f = this.structures.find((s) => s.id === v.targetStructureId);
        return Boolean(f && f.state === 'intact' && fluids.getHeatAt(f.centerX, f.centerZ) < 0.30);
      }
      case 'gathering_wood': {
        return this.hasMaterialNearby(world, Math.floor(v.x), Math.floor(v.z), [MaterialId.WOOD, MaterialId.FOLIAGE], 5);
      }
      case 'salvaging': {
        return this.hasMaterialNearby(world, Math.floor(v.x), Math.floor(v.z), [MaterialId.RUBBLE, MaterialId.COOLED_LAVA], 5);
      }
      case 'building': {
        const proj = this.projects.find((p) => p.id === v.targetProjectId);
        return Boolean(proj && proj.active && fluids.getHeatAt(proj.x, proj.z) < 0.30);
      }
      case 'repairing': {
        const st = this.structures.find((s) => s.id === v.targetStructureId);
        return Boolean(st && st.state === 'damaged' && fluids.getHeatAt(st.centerX, st.centerZ) < 0.30);
      }
      case 'resting': {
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

  private completeValidatedActivity(
    v: VillagerData,
    world: VoxelWorld,
    fluids: FluidHeatSystem,
    events: EventBus,
    rng: SeededRNG
  ): void {
    switch (v.activity) {
      case 'seeking_water': {
        if (this.hasDrinkableWaterWithin(world, fluids, v.x, v.z, 5)) {
          v.thirst = Math.max(0, v.thirst - 66);
        }
        break;
      }
      case 'eating': {
        if (this.stocks.food >= 1) {
          this.stocks.food = Math.max(0, this.stocks.food - 1.4);
          v.hunger = Math.max(0, v.hunger - 60);
        }
        break;
      }
      case 'farming': {
        const farm = this.structures.find((s) => s.id === v.targetStructureId);
        if (farm && farm.state === 'intact') {
          this.stocks.food = Math.min(220, this.stocks.food + 4.2);
          v.hunger = Math.max(0, v.hunger - 14);
        }
        break;
      }
      case 'gathering_wood': {
        if (this.harvestVoxelNearby(world, Math.floor(v.x), Math.floor(v.z), [MaterialId.WOOD, MaterialId.FOLIAGE])) {
          v.carryingKind = 'wood';
          v.carryingAmount = 3;
        }
        break;
      }
      case 'salvaging': {
        if (this.harvestVoxelNearby(world, Math.floor(v.x), Math.floor(v.z), [MaterialId.RUBBLE, MaterialId.COOLED_LAVA])) {
          v.carryingKind = rng.chance(0.65) ? 'wood' : 'stone';
          v.carryingAmount = 3;
        }
        break;
      }
      case 'delivering': {
        if (v.carryingKind === 'wood') this.stocks.wood = Math.min(180, this.stocks.wood + v.carryingAmount);
        if (v.carryingKind === 'stone') this.stocks.stone = Math.min(180, this.stocks.stone + v.carryingAmount);
        v.carryingKind = 'none';
        v.carryingAmount = 0;
        break;
      }
      case 'building': {
        const proj = this.projects.find((p) => p.id === v.targetProjectId && p.active);
        const target = proj ? this.structures.find((s) => s.id === proj.structureId) : null;
        if (proj && target) {
          // Deposit any carried wood/stone straight into project
          if (v.carryingKind === 'wood' && v.carryingAmount > 0) {
            proj.woodDelivered += v.carryingAmount;
            v.carryingKind = 'none';
            v.carryingAmount = 0;
          } else if (v.carryingKind === 'stone' && v.carryingAmount > 0) {
            proj.stoneDelivered += v.carryingAmount;
            v.carryingKind = 'none';
            v.carryingAmount = 0;
          } else if (proj.woodDelivered < proj.woodRequired && this.stocks.wood - this.stocks.reservedWood >= 2) {
            const draw = Math.min(2, proj.woodRequired - proj.woodDelivered);
            this.stocks.wood -= draw;
            proj.woodDelivered += draw;
          }

          // Advance staged construction only if real materials have been delivered!
          if (proj.woodDelivered >= 2) {
            proj.workDone++;
            const matProgress = Math.min(1, proj.woodDelivered / Math.max(1, proj.woodRequired));
            const workProgress = Math.min(1, proj.workDone / Math.max(1, proj.workRequired));
            target.buildProgress = Math.max(target.buildProgress, Math.min(1, 0.25 + 0.75 * Math.min(matProgress, workProgress)));
            target.woodInvested = proj.woodDelivered;
            target.stoneInvested = proj.stoneDelivered;

            const res = buildStructureVoxels(
              world,
              {
                id: target.id,
                name: target.name,
                kind: target.kind,
                originX: target.minX,
                originY: target.minY,
                originZ: target.minZ,
                width: Math.max(4, target.maxX - target.minX + 1),
                depth: Math.max(4, target.maxZ - target.minZ + 1),
                height: 4,
                variant: target.variant,
              },
              target.buildProgress
            );
            target.currentVoxels = res.placed;
            target.integrity = target.buildProgress;
            this.nav.markRegionDirty(target.minX, target.minZ, target.maxX, target.maxZ);

            if (target.buildProgress >= 0.99) {
              target.state = 'intact';
              target.initialVoxels = res.placed;
              target.integrity = 1;
              proj.active = false;
              events.emit('shelter_built', {
                structureId: target.id,
                name: target.name,
                kind: target.kind,
                x: target.centerX,
                z: target.centerZ,
              });
            }
          }
        }
        break;
      }
      case 'repairing': {
        const target = this.structures.find((s) => s.id === v.targetStructureId);
        if (target && target.state === 'damaged' && this.stocks.wood - this.stocks.reservedWood >= 2) {
          this.stocks.wood -= 2;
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
            const w = Math.max(4, target.maxX - target.minX - 1);
            const d = Math.max(4, target.maxZ - target.minZ - 1);
            buildStructureVoxels(
              world,
              {
                id: target.id,
                name: target.name,
                kind: target.kind,
                originX: target.minX + 1,
                originY: target.minY,
                originZ: target.minZ + 1,
                width: w,
                depth: d,
                height: 7,
                variant: target.variant,
              },
              1
            );
          }
          this.nav.markRegionDirty(target.minX, target.minZ, target.maxX, target.maxZ);
          evaluateStructureIntegrity(world, target);
          if ((target.state as string) === 'intact') {
            events.emit('shelter_built', {
              structureId: target.id,
              name: target.name,
              kind: target.kind,
              x: target.centerX,
              z: target.centerZ,
            });
          }
        }
        break;
      }
      case 'resting': {
        v.energy = Math.min(100, v.energy + 38);
        if (v.targetStructureId) v.homeId = v.targetStructureId;
        break;
      }
      default:
        break;
    }
  }

  private sampleWalkHeight(world: VoxelWorld, x: number, z: number): number {
    const xi = Math.max(0, Math.min(world.sizeX - 1, Math.floor(x)));
    const zi = Math.max(0, Math.min(world.sizeZ - 1, Math.floor(z)));
    const topY = world.heightMap[zi * world.sizeX + xi];
    if (topY > 0 && world.getFast(xi, topY - 1, zi) === MaterialId.BRIDGE_WOOD) {
      return topY;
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
              world.set(x, y, z, MaterialId.AIR, true);
              this.nav.markRegionDirty(x - 1, z - 1, x + 1, z + 1);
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

      const heat = fluids.getHeatAt(w.x, w.z);
      const lava = fluids.getLavaAt(w.x, w.z);
      if (lava > 0.06 || heat > 0.72) {
        w.alive = false;
        continue;
      }

      if (heat > 0.2 && w.state !== 'flee') {
        const ang = rng.range(0, Math.PI * 2);
        w.state = 'flee';
        w.facing = ang;
        w.vx = Math.cos(ang) * 6;
        w.vz = Math.sin(ang) * 6;
        w.timer = 2.4;
      }

      w.timer -= dt;
      if (w.timer <= 0) {
        if (w.state === 'move' || w.state === 'flee') {
          w.state = rng.chance(0.6) ? 'graze' : 'idle';
          w.vx = 0;
          w.vz = 0;
          w.timer = rng.range(1.6, 4.2);
        } else {
          w.state = 'move';
          w.facing = rng.range(0, Math.PI * 2);
          const spd = w.species === 'bird' ? rng.range(2.8, 5.2) : rng.range(1.8, 3.2);
          w.vx = Math.cos(w.facing) * spd;
          w.vz = Math.sin(w.facing) * spd;
          w.timer = rng.range(1.4, 3.2);
        }
      }

      if (w.state === 'move' || w.state === 'flee') {
        const nx = w.x + w.vx * dt;
        const nz = w.z + w.vz * dt;
        if (nx > 5 && nx < world.sizeX - 6 && nz > 5 && nz < world.sizeZ - 6) {
          const water = fluids.getWaterAt(nx, nz);
          if (w.species === 'bird' || water < 0.35) {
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
        w.animPhase += dt * (w.species === 'rabbit' ? 11 : 14);
      } else {
        w.animPhase += dt * 3.0;
      }

      const ground = world.getGroundHeight(w.x, w.z);
      w.y = w.species === 'bird' && w.state === 'flee' ? ground + 2.8 : ground;
    }
  }

  serialize(): CivilizationSnapshot {
    return {
      structures: this.structures.map((s) => ({ ...s })),
      projects: this.projects.map((p) => ({ ...p, assignedWorkerIds: [...p.assignedWorkerIds] })),
      villagers: this.villagers.map((v) => ({
        ...v,
        path: v.path.slice(v.pathIndex),
        pathIndex: 0,
        appearance: { ...v.appearance },
        failedTargets: v.failedTargets.map((f) => ({ ...f })),
        lastUtilityScores: v.lastUtilityScores.map((u) => ({ ...u })),
      })),
      wildlife: this.wildlife.map((w) => ({ ...w })),
      stocks: { ...this.stocks },
      villageCenter: { ...this.villageCenter },
      originalVillageCenter: { ...this.originalVillageCenter },
      relocated: this.relocated,
      abandonedLogged: this.abandonedLogged,
      campCount: this.campCount,
      initialPopulation: this.initialPopulation,
    };
  }

  restore(snap: CivilizationSnapshot, world: VoxelWorld, fluids: FluidHeatSystem): void {
    this.structures = snap.structures.map((s) => ({ ...s }));
    this.projects = (snap.projects ?? []).map((p) => ({
      ...p,
      assignedWorkerIds: [...(p.assignedWorkerIds ?? [])],
    }));
    this.villagers = snap.villagers.map((v) => ({
      ...v,
      path: v.path.map((p) => ({ ...p })),
      appearance: { ...v.appearance },
      failedTargets: (v.failedTargets ?? []).map((f) => ({ ...f })),
      lastUtilityScores: (v.lastUtilityScores ?? []).map((u) => ({ ...u })),
    }));
    this.wildlife = snap.wildlife.map((w) => ({ ...w }));
    this.stocks = { ...snap.stocks };
    this.villageCenter = { ...snap.villageCenter };
    this.originalVillageCenter = { ...snap.originalVillageCenter };
    this.relocated = snap.relocated;
    this.abandonedLogged = snap.abandonedLogged;
    this.campCount = snap.campCount;
    this.initialPopulation = snap.initialPopulation;
    this.reservedResources.clear();
    this.nav.sync(world, fluids, true);
  }
}
