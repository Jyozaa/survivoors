import type { EventBus } from '@/core/eventBus';
import type { SeededRNG } from '@/core/rng';
import type {
  ConstructionProject,
  GarmentStyle,
  HairStyle,
  HatStyle,
  KnowledgeEntry,
  SalvageDeposit,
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
  deposits: SalvageDeposit[];
  knowledge: KnowledgeEntry[];
  villagers: VillagerData[];
  wildlife: WildlifeData[];
  villageCenter: { x: number; z: number };
  originalVillageCenter: { x: number; z: number };
  relocated: boolean;
  abandonedLogged: boolean;
  campCount: number;
  depositSeq: number;
  initialPopulation: number;
}

function wrapAngle(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

/**
 * Authoritative autonomous miniature civilization simulation.
 *
 * - Location-aware physical inventories per storehouse, barn, camp, deposit, and villager.
 * - Genuine agricultural crop lifecycle (uncultivated -> planted -> growing -> mature -> harvested) + forest regrowth.
 * - Explicit navigable perimeter interaction points for every structure.
 * - Interruptible utility AI with continuous survival reconsideration, partner-tracked socializing,
 *   meaningful scouting + shared community knowledge, and consistent failure memory.
 * - Lightweight physical character controller (gravity/falling into craters, wading, impact injury, smooth interpolation).
 * - Staged construction projects requiring physical delivery of ALL required materials (wood + stone).
 * - Multi-community support when terrain splits the island, and honest settlement status reporting.
 */
export class CivilizationSystem {
  readonly nav = new NavGrid();
  private readonly spatialHash = new SpatialHash<VillagerData>(10);

  structures: StructureData[] = [];
  projects: ConstructionProject[] = [];
  deposits: SalvageDeposit[] = [];
  knowledge: KnowledgeEntry[] = [];
  villagers: VillagerData[] = [];
  wildlife: WildlifeData[] = [];

  villageCenter = { x: 144, z: 130 };
  originalVillageCenter = { x: 144, z: 130 };
  relocated = false;
  abandonedLogged = false;
  campCount = 0;
  depositSeq = 0;
  initialPopulation = 32;

  private reservedResources = new Map<string, string>();
  private shelterOccupancy = new Map<string, number>();
  private nearbyScratch: VillagerData[] = [];
  private structureCheckAccum = 0;
  private ecologyAccum = 0;
  private recoveryCooldown = 0;
  private lastInteractionNavRev = -1;

  /** Derived aggregate view of physical storage inventories (never a magical global reserve!) */
  get stocks(): VillageStocks {
    let food = 0;
    let wood = 0;
    let stone = 0;
    let reservedWood = 0;
    let reservedStone = 0;
    for (const s of this.structures) {
      if (s.state === 'ruined') continue;
      food += s.inventory.food;
      wood += s.inventory.wood;
      stone += s.inventory.stone;
      reservedWood += s.reservedOut.wood;
      reservedStone += s.reservedOut.stone;
    }
    return { food, wood, stone, reservedWood, reservedStone };
  }

  init(
    world: VoxelWorld,
    fluids: FluidHeatSystem,
    structures: StructureData[],
    villageCenter: { x: number; z: number },
    rng: SeededRNG
  ): void {
    this.structures = structures.map((s) => ({
      ...s,
      inventory: { ...s.inventory },
      reservedOut: { food: 0, wood: 0, stone: 0 },
      interactionPoints: [],
      farm: s.farm ? { ...s.farm } : undefined,
    }));
    this.projects = [];
    this.deposits = [];
    this.knowledge = [];
    this.reservedResources.clear();
    this.shelterOccupancy.clear();
    this.villageCenter = { ...villageCenter };
    this.originalVillageCenter = { ...villageCenter };
    this.relocated = false;
    this.abandonedLogged = false;
    this.campCount = 0;
    this.depositSeq = 0;
    this.structureCheckAccum = 0;
    this.ecologyAccum = 0;
    this.recoveryCooldown = 0;
    this.lastInteractionNavRev = -1;

    this.nav.sync(world, fluids, true);
    this.refreshInteractionPoints();

    const homes = this.structures.filter((s) => s.shelterCapacity > 0);
    const roles: VillagerRole[] = ['farmer', 'builder', 'forager', 'scout'];

    this.villagers = VILLAGER_NAMES.map((name, i) => {
      const role = roles[i % roles.length];
      const home = homes[i % Math.max(1, homes.length)];
      const ip = home && home.interactionPoints.length > 0 ? home.interactionPoints[0] : null;
      const rawX = ip ? ip.x + rng.range(-1.5, 1.5) : villageCenter.x + rng.range(-8, 8);
      const rawZ = ip ? ip.z + rng.range(-1.5, 1.5) : villageCenter.z + rng.range(-8, 8);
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
      const friendA = `vil-${((i + 1) % VILLAGER_NAMES.length) + 1}`;
      const friendB = `vil-${((i + 5) % VILLAGER_NAMES.length) + 1}`;

      return {
        id: `vil-${i + 1}`,
        name,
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
        facing,
        targetFacing: facing,
        speed: 0,
        hunger: rng.range(8, 26),
        thirst: rng.range(8, 24),
        energy: rng.range(72, 96),
        health: 100,
        fear: 0,
        injured: false,
        homeId: home ? home.id : null,
        carryingKind: 'none',
        carryingAmount: 0,
        reservedStoreId: null,
        reservedStoreKind: 'none',
        reservedStoreAmount: 0,
        activity: 'idle',
        actionPhase: 'selecting',
        activeToolVisual: 'none',
        goalLabel: 'Beginning the morning routine',
        reasonLabel: 'Settled in the valley',
        destinationLabel: home ? home.name : 'Village',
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
        actionDuration: 1.5,
        decisionCooldown: rng.range(0.15, 2.4),
        reconsiderTimer: rng.range(1.5, 3.0),
        commitmentUntilTick: 0,
        startleTimer: 0,
        stuckTicks: 0,
        lastProgressX: sx,
        lastProgressZ: sz,
        caution: rng.range(0.22, 0.92),
        curiosity: rng.range(0.20, 0.90),
        diligence: rng.range(0.45, 0.96),
        sociability: rng.range(0.25, 0.90),
        adaptability: rng.range(0.30, 0.90),
        cooperation: rng.range(0.35, 0.95),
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
        friendIds: [friendA, friendB],
        history: [{ day: 1, text: `Settled at ${home ? home.name : 'Sleeping Mountain'}` }],
      };
    });
    this.initialPopulation = this.villagers.length;

    // Wildlife across expanded square island
    this.wildlife = [];
    for (let i = 0; i < 14; i++) {
      const rx = rng.range(world.sizeX * 0.24, world.sizeX * 0.86);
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
      const bx = rng.range(world.sizeX * 0.35, world.sizeX * 0.90);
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

  /** Notify nearby villagers & wildlife of physical impacts/quakes — applies fair local shock & injury */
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
        const factor = 1 - d / radius;
        v.fear = Math.min(100, v.fear + fearBoost * (0.4 + 0.6 * factor) * (0.65 + v.caution * 0.6));
        v.lastHeardDangerTick = tick;

        // Direct physical blast/collapse shock near epicenter causes fair injury & vertical knockback
        if (impactDamage > 0 && d < radius * 0.42) {
          const dmg = impactDamage * (1 - d / (radius * 0.42));
          v.health = Math.max(0, v.health - dmg);
          v.vy = Math.max(v.vy, 4.5 * factor);
          v.grounded = false;
          if (v.health < 65 && !v.injured) {
            v.injured = true;
            this.pushHistory(v, day, 'Injured by falling debris');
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

  private pushHistory(v: VillagerData, day: number, text: string): void {
    if (v.history.length > 0 && v.history[0].text === text) return;
    v.history.unshift({ day, text });
    if (v.history.length > 8) v.history.length = 8;
  }

  /** Immediately interrupts active work/navigation & releases ALL reservations cleanly */
  interruptVillagerAction(v: VillagerData, reason: string): void {
    this.releaseVillagerReservations(v);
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
      v.startleTimer = 0.4;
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
    kind: 'wood' | 'stone' | 'food',
    amount: number,
    sourceLabel: string
  ): void {
    if (amount < 1) return;
    const rounded = Math.round(amount);
    // Merge into an existing deposit of same kind nearby if possible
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
    if (this.deposits.length > 48) {
      this.deposits.shift();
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

  getActiveCommunityRegions(): number[] {
    const regions = new Set<number>();
    for (const v of this.villagers) {
      if (v.status === 'deceased') continue;
      const r = this.nav.getRegionAtVoxel(v.x, v.z);
      if (r !== 0) regions.add(r);
    }
    return Array.from(regions);
  }

  /**
   * Honest settlement classification derived from real population survival ratio,
   * health, physical food reserves, shelter capacity, isolation, hazards, and active projects.
   */
  getSettlementStatus(volcano: VolcanoController): SettlementStatus {
    const alive = this.getLivingCount();
    if (alive === 0) return 'Abandoned';

    const survivalRatio = alive / Math.max(1, this.initialPopulation);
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

    // Never report "Relocated" or "Stable" if the population suffered catastrophic losses!
    if (survivalRatio < 0.45) {
      return avgHealth < 55 || this.stocks.food < alive * 0.5 ? 'Declining' : 'Struggling';
    }

    const communities = this.getActiveCommunityRegions();
    if (communities.length > 1) return 'Isolated';

    const shelterCap = this.getTotalShelterCapacity();
    const activeProjs = this.projects.some((p) => p.active);

    if (shelterCap < alive * 0.5 && !activeProjs) return 'Displaced';
    if (this.relocated && !activeProjs && avgHealth > 68 && shelterCap >= alive && survivalRatio >= 0.6) {
      return 'Relocated';
    }
    if (activeProjs || buildingCount > 0 || shelterCap < alive) {
      return avgHealth < 55 || this.stocks.food < alive * 0.4 ? 'Struggling' : 'Recovering';
    }
    if (avgHealth < 60 || this.stocks.food < alive * 0.5) return 'Struggling';
    return 'Stable';
  }

  step(
    dt: number,
    tick: number,
    day: number,
    timeOfDay: number,
    world: VoxelWorld,
    fluids: FluidHeatSystem,
    volcano: VolcanoController,
    events: EventBus,
    rng: SeededRNG
  ): void {
    this.nav.sync(world, fluids);
    if (this.nav.navRevision !== this.lastInteractionNavRev) {
      this.refreshInteractionPoints();
    }

    // Rebuild spatial hash & shelter occupancy O(N)
    this.spatialHash.clear();
    this.shelterOccupancy.clear();
    for (const v of this.villagers) {
      if (v.status !== 'alive') continue;
      this.spatialHash.insert(v);
      if (v.activity === 'resting' && v.targetStructureId) {
        this.shelterOccupancy.set(v.targetStructureId, (this.shelterOccupancy.get(v.targetStructureId) ?? 0) + 1);
      }
    }

    // 1. Verify structure voxel integrity + handle storage destruction & project disruption
    this.structureCheckAccum += dt;
    if (this.structureCheckAccum >= 0.65) {
      this.structureCheckAccum = 0;
      for (const s of this.structures) {
        const changed = evaluateStructureIntegrity(world, s);
        if (changed && (s.state === 'damaged' || s.state === 'ruined')) {
          // Storage destruction: 40% lost, 60% spills as physical salvageable deposits!
          if (s.state === 'ruined') {
            const dropFood = Math.floor(s.inventory.food * 0.55);
            const dropWood = Math.floor(s.inventory.wood * 0.65);
            const dropStone = Math.floor(s.inventory.stone * 0.75);
            s.inventory.food = 0;
            s.inventory.wood = 0;
            s.inventory.stone = 0;
            s.reservedOut = { food: 0, wood: 0, stone: 0 };

            const dropY = world.getGroundHeight(s.centerX, s.centerZ);
            if (dropFood > 0) this.spawnSalvageDeposit(s.centerX, dropY, s.centerZ, 'food', dropFood, `${s.name} ruins`);
            if (dropWood > 0) this.spawnSalvageDeposit(s.centerX + 1.5, dropY, s.centerZ, 'wood', dropWood, `${s.name} ruins`);
            if (dropStone > 0) this.spawnSalvageDeposit(s.centerX - 1.5, dropY, s.centerZ, 'stone', dropStone, `${s.name} ruins`);

            // Invalidate active construction project if its foundation/structure was destroyed!
            const proj = this.projects.find((p) => p.structureId === s.id && p.active);
            if (proj) {
              proj.active = false;
              proj.stage = 'abandoned';
            }
          }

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

    // 2. Genuine Agricultural Crop Growth & Natural Forest Renewal (ZERO passive global food!)
    this.ecologyAccum += dt;
    if (this.ecologyAccum >= 1.5) {
      const ecoDt = this.ecologyAccum;
      this.ecologyAccum = 0;
      this.stepAgricultureAndForests(ecoDt, world, fluids, rng);
    }

    if (this.recoveryCooldown > 0) {
      this.recoveryCooldown = Math.max(0, this.recoveryCooldown - dt);
    }

    // 3. Multi-community recovery planning (shelters, storehouses, farms, bridge rebuilds!)
    this.maybePlanRecoveryProjects(world, fluids, volcano, events);

    const isNight = timeOfDay < 0.22 || timeOfDay > 0.80;

    // 4. Step each persistent villager with physical controller + interruptible utility AI
    let livingCount = 0;
    for (const v of this.villagers) {
      if (v.status === 'deceased') continue;
      livingCount++;
      this.stepVillager(v, dt, tick, day, isNight, world, fluids, volcano, events, rng);
    }

    if (livingCount === 0 && !this.abandonedLogged) {
      this.abandonedLogged = true;
      events.emit('settlement_abandoned', { tick });
    }

    // 5. Step smooth non-blocky wildlife
    this.stepWildlife(dt, world, fluids, rng);
  }

  /**
   * Advances real crop growth stages based on moisture, heat, and flooding,
   * and gradually regrows saplings near forest edges over simulated time.
   */
  private stepAgricultureAndForests(
    dt: number,
    world: VoxelWorld,
    fluids: FluidHeatSystem,
    rng: SeededRNG
  ): void {
    for (const s of this.structures) {
      if (s.kind !== 'farm' || !s.farm) continue;
      const heat = fluids.getHeatAt(s.centerX, s.centerZ);
      const water = fluids.getWaterAt(s.centerX, s.centerZ);
      const lava = fluids.getLavaAt(s.centerX, s.centerZ);

      if (s.state === 'ruined' || lava > 0.04 || heat > 0.45) {
        s.farm.stage = 'damaged';
        s.farm.yieldReady = 0;
        continue;
      }

      if (water > 0.55) {
        // Flooded fields stall and can become damaged
        s.farm.moisture = 1.0;
        if (water > 1.0) {
          s.farm.stage = 'damaged';
          s.farm.yieldReady = 0;
        }
        continue;
      }

      if (s.farm.stage === 'damaged' && s.state === 'intact' && heat < 0.15 && water < 0.25) {
        s.farm.stage = 'uncultivated';
        s.farm.growthProgress = 0;
      }

      // Moisture combines rain wetness + ambient valley soil moisture
      const wet = fluids.wetness[Math.floor(s.centerZ) * world.sizeX + Math.floor(s.centerX)];
      s.farm.moisture = Math.min(1, 0.58 + wet * 0.42);

      if (s.farm.stage === 'planted' || s.farm.stage === 'growing') {
        // Full crop cycle takes ~45–55 simulated seconds (~0.3 sim day) — responsive & genuinely harvested!
        const rate = (0.016 + s.farm.moisture * 0.012 + s.farm.tendedBonus * 0.015) * dt;
        s.farm.growthProgress = Math.min(1, s.farm.growthProgress + rate);
        s.farm.tendedBonus = Math.max(0, s.farm.tendedBonus - 0.05 * dt);

        if (s.farm.growthProgress >= 1.0) {
          s.farm.stage = 'mature';
          s.farm.yieldReady = 16;
        } else if (s.farm.growthProgress >= 0.35) {
          s.farm.stage = 'growing';
        }
      }
    }

    // Gradual ecological forest renewal: sprout a young sapling on cool moist grass occasionally
    if (rng.chance(0.055 * dt)) {
      const tx = rng.int(10, world.sizeX - 11);
      const tz = rng.int(10, world.sizeZ - 11);
      if (fluids.getHeatAt(tx, tz) < 0.05 && fluids.getWaterAt(tx, tz) < 0.05 && fluids.getLavaAt(tx, tz) < 0.01) {
        const occupied = this.structures.some(
          (s) => tx >= s.minX - 4 && tx <= s.maxX + 4 && tz >= s.minZ - 4 && tz <= s.maxZ + 4
        );
        const topY = world.getSurfaceHeight(tx, tz);
        if (
          !occupied &&
          topY >= 17 &&
          topY <= 30 &&
          world.getFast(tx, topY - 1, tz) === MaterialId.GRASS
        ) {
          // Only sprout if nearby forest seed source exists (or moderate meadow renewal)
          let nearTree = false;
          for (let oz = -8; oz <= 8 && !nearTree; oz += 4) {
            for (let ox = -8; ox <= 8; ox += 4) {
              const sy = world.getSurfaceHeight(tx + ox, tz + oz);
              if (sy > 4 && world.get(tx + ox, sy - 1, tz + oz) === MaterialId.FOLIAGE) {
                nearTree = true;
                break;
              }
            }
          }
          if (nearTree) {
            world.set(tx, topY, tz, MaterialId.WOOD, true);
            world.set(tx, topY + 1, tz, MaterialId.WOOD, true);
            world.set(tx, topY + 2, tz, MaterialId.WOOD, true);
            world.set(tx, topY + 3, tz, MaterialId.FOLIAGE, true);
            world.set(tx + 1, topY + 2, tz, MaterialId.FOLIAGE, true);
            world.set(tx - 1, topY + 2, tz, MaterialId.FOLIAGE, true);
            world.set(tx, topY + 2, tz + 1, MaterialId.FOLIAGE, true);
            world.set(tx, topY + 2, tz - 1, MaterialId.FOLIAGE, true);
          }
        }
      }
    }
  }

  /**
   * Plans staged construction projects per connected survivor community!
   * Supports camps (shelters + local storage), replacement storehouses, and ruined bridge rebuilds.
   * NEVER places physical foundation voxels before site prep & material delivery!
   */
  private maybePlanRecoveryProjects(
    world: VoxelWorld,
    fluids: FluidHeatSystem,
    volcano: VolcanoController,
    events: EventBus
  ): void {
    if (this.recoveryCooldown > 0 || volcano.phase === 'ERUPTING') return;
    const alive = this.getLivingCount();
    if (alive === 0) return;

    const activeProjects = this.projects.filter((p) => p.active);
    if (activeProjects.length >= 2) return;

    // Group calm survivors by connected navigation region so isolated groups can build independently!
    const regions = this.getActiveCommunityRegions();
    for (const regionId of regions) {
      const members = this.villagers.filter(
        (v) => v.status === 'alive' && v.fear < 36 && this.nav.getRegionAtVoxel(v.x, v.z) === regionId
      );
      if (members.length === 0) continue;

      const anchor = members[0];
      // Count shelter capacity & storage reachable by this community
      let regionShelterCap = 0;
      let regionHasStorage = false;
      for (const s of this.structures) {
        if (s.state === 'ruined') continue;
        if (!this.nav.pickBestInteractionPoint(anchor.x, anchor.z, s)) continue;
        if (s.shelterCapacity > 0 && (s.state === 'intact' || s.state === 'damaged')) {
          regionShelterCap += s.shelterCapacity;
        }
        if (s.kind === 'storehouse' || s.kind === 'barn' || s.kind === 'camp') {
          regionHasStorage = true;
        }
      }

      const regionActiveProj = activeProjects.some((p) => p.communityRegionId === regionId);
      if (regionActiveProj) continue;

      if (regionShelterCap >= members.length && regionHasStorage) {
        // Check if a ruined bridge borders this region and can be reconstructed
        const ruinedBridge = this.structures.find(
          (s) => s.kind === 'bridge' && s.state === 'ruined' && Math.hypot(s.centerX - anchor.x, s.centerZ - anchor.z) < 55
        );
        if (ruinedBridge && this.stocks.wood >= 10) {
          this.projects.push({
            id: `proj-bridge-${++this.campCount}`,
            structureId: ruinedBridge.id,
            name: `${ruinedBridge.name} Rebuild`,
            kind: 'rebuild_bridge',
            stage: 'delivering',
            x: ruinedBridge.centerX,
            z: ruinedBridge.centerZ,
            originX: ruinedBridge.minX,
            originY: ruinedBridge.minY,
            originZ: ruinedBridge.minZ,
            width: ruinedBridge.maxX - ruinedBridge.minX + 1,
            depth: ruinedBridge.maxZ - ruinedBridge.minZ + 1,
            woodRequired: 8,
            stoneRequired: 2,
            woodDelivered: 0,
            stoneDelivered: 0,
            workRequired: 2,
            workDone: 0,
            assignedWorkerIds: [],
            active: true,
            communityRegionId: regionId,
          });
          this.recoveryCooldown = 14;
          return;
        }
        continue;
      }

      // Verify timber & stone exist locally (either in reachable storage, deposits, or harvestable terrain)
      const hasWood = findResourceCandidates(world, this.nav, anchor.x, anchor.z, 'wood', 1).length > 0 || this.stocks.wood >= 4;
      const hasStone = findResourceCandidates(world, this.nav, anchor.x, anchor.z, 'stone', 1).length > 0 || this.stocks.stone >= 2;
      if (!hasWood || !hasStone) continue;

      const candidates = this.nav.findSafeSiteCandidates(anchor.x, anchor.z, true, 10, true);
      let chosenSite: { ox: number; oz: number; baseY: number } | null = null;

      for (const cand of candidates) {
        const ox = Math.max(6, Math.min(world.sizeX - 11, Math.floor(cand.x - 2)));
        const oz = Math.max(6, Math.min(world.sizeZ - 11, Math.floor(cand.z - 2)));
        const cx = ox + 2;
        const cz = oz + 2;

        const overlaps = this.structures.some(
          (s) => s.state !== 'ruined' && Math.hypot(s.centerX - cx, s.centerZ - cz) < 8.5
        );
        if (overlaps) continue;

        const baseY = world.getGroundHeight(cx, cz);
        if (baseY < 10 || baseY > 38) continue;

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

        const pathCheck = this.nav.findPath(anchor.x, anchor.z, cx, cz, { avoidHazard: true });
        if (pathCheck.status !== 'success') continue;

        chosenSite = { ox, oz, baseY };
        break;
      }

      if (!chosenSite) continue;

      this.campCount++;
      const structId = `bldg-camp-${this.campCount}`;
      const projId = `proj-camp-${this.campCount}`;
      const name = this.campCount === 1 ? 'Refuge Camp' : `Timber Shelter ${this.campCount}`;

      // Propose project WITHOUT placing completed/foundation voxels yet! (Stage starts at 'site_prep')
      const struct: StructureData = {
        id: structId,
        name,
        kind: 'camp',
        minX: chosenSite.ox,
        minY: chosenSite.baseY,
        minZ: chosenSite.oz,
        maxX: chosenSite.ox + 3,
        maxY: chosenSite.baseY + 3,
        maxZ: chosenSite.oz + 3,
        centerX: chosenSite.ox + 2,
        centerZ: chosenSite.oz + 2,
        initialVoxels: 36,
        currentVoxels: 0,
        integrity: 0,
        state: 'under_construction',
        shelterCapacity: 6,
        buildProgress: 0,
        woodInvested: 0,
        stoneInvested: 0,
        woodRequired: 6,
        stoneRequired: 2,
        variant: 0,
        inventory: { food: 0, wood: 0, stone: 0 },
        reservedOut: { food: 0, wood: 0, stone: 0 },
        interactionPoints: [],
      };
      struct.interactionPoints = this.nav.computeStructureInteractionPoints(struct);
      this.structures.push(struct);

      this.projects.push({
        id: projId,
        structureId: structId,
        name,
        kind: 'camp',
        stage: 'site_prep',
        x: chosenSite.ox + 2,
        z: chosenSite.oz + 2,
        originX: chosenSite.ox,
        originY: chosenSite.baseY,
        originZ: chosenSite.oz,
        width: 4,
        depth: 4,
        woodRequired: 6,
        stoneRequired: 2,
        woodDelivered: 0,
        stoneDelivered: 0,
        workRequired: 3,
        workDone: 0,
        assignedWorkerIds: [],
        active: true,
        communityRegionId: regionId,
      });

      this.recoveryCooldown = 14;
      events.emit('camp_established', { structureId: structId, x: chosenSite.ox + 2, z: chosenSite.oz + 2 });

      // Honest relocation check: only shift settlement center if majority of original homes are lost AND survival is viable!
      const intactOriginal = this.structures.filter(
        (s) => s.shelterCapacity > 0 && s.kind !== 'camp' && s.state === 'intact'
      ).length;
      const distFromOrig = Math.hypot(
        chosenSite.ox + 2 - this.originalVillageCenter.x,
        chosenSite.oz + 2 - this.originalVillageCenter.z
      );
      if (intactOriginal === 0 && distFromOrig > 24 && !this.relocated && alive >= this.initialPopulation * 0.5) {
        this.relocated = true;
        this.villageCenter = { x: chosenSite.ox + 2, z: chosenSite.oz + 2 };
        events.emit('settlement_relocated', { x: chosenSite.ox + 2, z: chosenSite.oz + 2 });
      }
      return;
    }
  }

  private stepVillager(
    v: VillagerData,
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
    // Record previous tick position for smooth render interpolation
    v.prevX = v.x;
    v.prevY = v.y;
    v.prevZ = v.z;

    // 1. Biological needs (tuned for balanced multi-day agricultural cycle)
    v.hunger = Math.min(100, v.hunger + 0.36 * dt);
    v.thirst = Math.min(100, v.thirst + 0.48 * dt);
    // Physical realism: if severely hungry while literally carrying harvested food, eat 1.5 units from own pack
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
      v.energy = Math.min(100, v.energy + 7.8 * dt);
    } else {
      const waterDrain = v.inWaterDepth > 1.2 ? 2.4 : 0;
      v.energy = Math.max(0, v.energy - ((v.activity === 'evacuating' ? 1.5 : 0.34) + waterDrain) * dt);
    }

    // 2. Physical Vertical Controller (gravity, falling into craters, landing impact injury!)
    const groundY = this.sampleWalkHeight(world, v.x, v.z);
    if (v.y > groundY + 0.25 || !v.grounded) {
      v.grounded = false;
      v.vy -= 26.0 * dt; // Gravity in voxels/s^2
      v.y += v.vy * dt;
      if (v.y <= groundY) {
        const impactVel = -v.vy;
        v.y = groundY;
        v.vy = 0;
        v.grounded = true;
        // Fall damage if plummeting into a deep newly blasted crater (> ~5 voxels)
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
      // Smoothly climb valid 1-2 voxel steps without teleporting vertically
      v.y += (groundY - v.y) * Math.min(1, dt * 16);
      v.vy = 0;
      v.grounded = true;
    }

    // 3. Local danger & water perception
    const localHeat = fluids.getHeatAt(v.x, v.z);
    const localLava = fluids.getLavaAt(v.x, v.z);
    const onBridge = this.nav.isBridgeCell[this.nav.toNav(v.x, v.z)[1] * this.nav.width + this.nav.toNav(v.x, v.z)[0]] === 1;
    const localWater = onBridge ? 0 : fluids.getWaterAt(v.x, v.z);
    v.inWaterDepth = localWater;
    const navHaz = this.nav.getHazardAt(v.x, v.z);

    const distCrater = Math.hypot(v.x - volcano.craterX, v.z - volcano.craterZ);
    const perceivesVolcano =
      (volcano.phase === 'ERUPTING' && distCrater < world.sizeX * 0.65) ||
      (volcano.phase === 'UNREST' && distCrater < world.sizeX * 0.38);

    let peerPanic = 0;
    const nearby = this.spatialHash.queryRadius(v.x, v.z, 12, this.nearbyScratch);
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

    // 4. Health & Injury consequences (genuine & non-graphic)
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
    if (v.hunger >= 98) {
      v.health -= 2.4 * dt;
      damageCause = damageCause || 'starvation';
    }
    if (v.thirst >= 98) {
      v.health -= 3.2 * dt;
      damageCause = damageCause || 'dehydration';
    }
    if (v.hunger < 68 && v.thirst < 68 && v.fear < 15 && localHeat < 0.15 && localWater < 0.4) {
      v.health = Math.min(100, v.health + 2.2 * dt);
      if (v.health > 80) v.injured = false;
    }

    if (v.health <= 0) {
      this.releaseVillagerReservations(v);
      // Drop carried physical resources so nothing vanishes or duplicates!
      if (v.carryingKind !== 'none' && v.carryingAmount > 0) {
        this.spawnSalvageDeposit(v.x, v.y, v.z, v.carryingKind, v.carryingAmount, `${v.name}'s pack`);
        v.carryingKind = 'none';
        v.carryingAmount = 0;
      }
      v.health = 0;
      v.status = 'deceased';
      v.speed = 0;
      v.activity = 'idle';
      v.actionPhase = 'interrupted';
      v.activeToolVisual = 'none';
      v.goalLabel = 'Lost to the aftermath';
      v.reasonLabel = damageCause || 'hardship';
      v.path = [];
      events.emit('villager_lost', { id: v.id, name: v.name, cause: damageCause || 'hardship' });
      return;
    }

    // Smooth yaw interpolation
    const angleDiff = wrapAngle(v.targetFacing - v.facing);
    v.facing = wrapAngle(v.facing + angleDiff * Math.min(1, dt * 11));

    // Pause navigation/work while mid-air falling!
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

    // Brief startled reaction before bolting into evacuation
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

    // 6. Continuous Survival Reconsideration while traveling or doing non-urgent tasks!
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

    // 7. Phase: NAVIGATING (work timers NEVER advance during navigation!)
    if (v.actionPhase === 'navigating') {
      // Live partner tracking for social interactions!
      if ((v.activity === 'socializing' || v.activity === 'regrouping') && v.socialPartnerId) {
        const partner = this.villagers.find((o) => o.id === v.socialPartnerId && o.status === 'alive');
        if (!partner) {
          this.cancelAction(v, tick, 'Social partner unavailable');
          return;
        }
        v.targetX = partner.x;
        v.targetZ = partner.z;
        if (Math.hypot(partner.x - v.x, partner.z - v.z) <= 3.0) {
          v.pathIndex = v.path.length; // Arrived beside actual partner!
        }
      }

      if (v.pathIndex >= v.path.length) {
        v.speed = 0;
        const distTarget = Math.hypot(v.targetX - v.x, v.targetZ - v.z);
        if (distTarget <= 5.2 && this.isTargetStillValid(v, world, fluids)) {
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
      const fatigueMul = v.energy < 22 && v.activity !== 'evacuating' ? 0.68 : 1.0;
      const injuryMul = v.injured ? 0.78 : 1.0;
      const waterMul = v.inWaterDepth > 0.25 ? Math.max(0.45, 1.0 - v.inWaterDepth * 0.35) : 1.0;
      const loadMul = v.carryingKind !== 'none' ? 0.88 : 1.0;
      const baseSpeed = (v.activity === 'evacuating' ? 7.2 : 4.2) * fatigueMul * injuryMul * waterMul * loadMul;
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
            // Smooth axis-aligned wall/corner slide when separation pushed agent near an edge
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

    // 8. Phase: PERFORMING (strictly after physical arrival!)
    if (v.actionPhase === 'performing') {
      v.speed = 0;
      v.animPhase += dt * 3.0;

      // Partner-tracked socializing: both face each other & abort if partner leaves!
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
        if (tdx * tdx + tdz * tdz > 0.2) {
          v.targetFacing = Math.atan2(tdx, tdz);
        }
      }

      if (!this.isTargetStillValid(v, world, fluids)) {
        this.cancelAction(v, tick, 'Target destroyed or became unsafe mid-task');
        return;
      }

      v.actionTimer -= dt;
      if (v.actionTimer <= 0) {
        this.completeValidatedActivity(v, tick, day, world, fluids, events, rng);
        this.releaseVillagerReservations(v);
        v.actionPhase = 'selecting';
        v.activity = 'idle';
        v.activeToolVisual = 'none';
        v.socialPartnerId = null;
        v.decisionCooldown = rng.range(0.3, 1.0);
      }
      return;
    }

    // 9. Phase: SELECTING / INTERRUPTED
    v.speed = 0;
    v.animPhase += dt * 2.0;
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
      v.decisionCooldown = rng.range(0.75, 1.8);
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
      deposits: this.deposits,
      knowledge: this.knowledge,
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
    v.pathStatus = plan.pathStatus;
    v.actionDuration = plan.duration;
    v.actionTimer = 0;
    v.stuckTicks = 0;
    v.lastProgressX = v.x;
    v.lastProgressZ = v.z;
    v.candidatePoints = plan.candidatePoints;
    v.commitmentUntilTick = tick + 80;

    if (plan.reservedResourceKey) {
      this.reservedResources.set(plan.reservedResourceKey, v.id);
      v.reservedResourceKey = plan.reservedResourceKey;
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
    if (v.activity !== 'idle' && v.activity !== 'trapped' && dist > 6.5) {
      return false;
    }
    if (fluids.getHeatAt(v.x, v.z) > 0.42 || fluids.getLavaAt(v.x, v.z) > 0.04) {
      return false;
    }

    switch (v.activity) {
      case 'seeking_water':
        return this.hasDrinkableWaterWithin(world, fluids, v.x, v.z, 5);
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
      case 'gathering_wood':
        return this.hasMaterialNearby(world, Math.floor(v.x), Math.floor(v.z), [MaterialId.WOOD, MaterialId.FOLIAGE], 5);
      case 'gathering_stone':
        return this.hasMaterialNearby(world, Math.floor(v.x), Math.floor(v.z), [MaterialId.RUBBLE, MaterialId.COOLED_LAVA, MaterialId.ROCK], 5);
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
    tick: number,
    day: number,
    world: VoxelWorld,
    _fluids: FluidHeatSystem,
    events: EventBus,
    _rng: SeededRNG
  ): void {
    switch (v.activity) {
      case 'seeking_water': {
        v.thirst = Math.max(0, v.thirst - 68);
        break;
      }
      case 'eating': {
        const st = this.structures.find((s) => s.id === v.targetStructureId);
        if (st && st.state !== 'ruined' && st.inventory.food >= 1.0) {
          const take = Math.min(1.5, st.inventory.food);
          st.inventory.food = Math.max(0, st.inventory.food - take);
          v.hunger = Math.max(0, v.hunger - 64);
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
      case 'harvesting': {
        const f = this.structures.find((s) => s.id === v.targetStructureId);
        if (f && f.state === 'intact' && f.farm && f.farm.stage === 'mature' && f.farm.yieldReady > 0) {
          const harvestAmt = Math.min(8, f.farm.yieldReady);
          f.farm.yieldReady -= harvestAmt;
          if (f.farm.yieldReady <= 0) {
            f.farm.stage = 'uncultivated';
            f.farm.growthProgress = 0;
          }
          // If severely hungry, eat a portion immediately and carry the rest to storage!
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
        }
        break;
      }
      case 'farming': {
        const f = this.structures.find((s) => s.id === v.targetStructureId);
        if (f && f.state === 'intact' && f.farm) {
          f.farm.tendedBonus = Math.min(1, f.farm.tendedBonus + 0.55);
        }
        break;
      }
      case 'gathering_wood': {
        // Strictly material-faithful: trees -> wood ONLY
        if (this.harvestVoxelNearby(world, Math.floor(v.x), Math.floor(v.z), [MaterialId.WOOD, MaterialId.FOLIAGE])) {
          v.carryingKind = 'wood';
          v.carryingAmount = 3;
        }
        break;
      }
      case 'gathering_stone': {
        // Strictly material-faithful: stone/rubble/basalt -> stone ONLY
        if (this.harvestVoxelNearby(world, Math.floor(v.x), Math.floor(v.z), [MaterialId.RUBBLE, MaterialId.COOLED_LAVA, MaterialId.ROCK])) {
          v.carryingKind = 'stone';
          v.carryingAmount = 3;
        }
        break;
      }
      case 'salvaging': {
        const idx = this.deposits.findIndex((d) => d.id === v.targetDepositId);
        if (idx !== -1) {
          const dep = this.deposits[idx];
          const take = Math.min(4, dep.amount);
          dep.amount -= take;
          v.carryingKind = dep.kind;
          v.carryingAmount = take;
          if (dep.amount <= 0) this.deposits.splice(idx, 1);
        }
        break;
      }
      case 'delivering': {
        if (v.carryingKind === 'none' || v.carryingAmount <= 0) break;

        // Deliver directly into an active project if targeted
        if (v.targetProjectId) {
          const proj = this.projects.find((p) => p.id === v.targetProjectId && p.active);
          if (proj) {
            if (v.carryingKind === 'wood') {
              const need = Math.max(0, proj.woodRequired - proj.woodDelivered);
              const give = Math.min(need, v.carryingAmount);
              proj.woodDelivered += give;
              v.carryingAmount -= give;
            } else if (v.carryingKind === 'stone') {
              const need = Math.max(0, proj.stoneRequired - proj.stoneDelivered);
              const give = Math.min(need, v.carryingAmount);
              proj.stoneDelivered += give;
              v.carryingAmount -= give;
            }
            if (v.carryingAmount <= 0) {
              v.carryingKind = 'none';
              v.carryingAmount = 0;
            }
            if (proj.stage === 'delivering' && proj.woodDelivered >= proj.woodRequired && proj.stoneDelivered >= proj.stoneRequired) {
              proj.stage = 'foundation';
            }
            break;
          }
        }

        // Otherwise deposit physically into the targeted storehouse / barn / camp!
        const st = this.structures.find((s) => s.id === v.targetStructureId && s.state !== 'ruined');
        if (st) {
          st.inventory[v.carryingKind] += v.carryingAmount;
          v.carryingKind = 'none';
          v.carryingAmount = 0;
        }
        break;
      }
      case 'building': {
        const proj = this.projects.find((p) => p.id === v.targetProjectId && p.active);
        const target = proj ? this.structures.find((s) => s.id === proj.structureId) : null;
        if (!proj || !target) break;

        if (proj.stage === 'site_prep') {
          // Site preparation complete -> move to 'delivering' (no voxels placed yet until materials arrive!)
          proj.stage =
            proj.woodDelivered >= proj.woodRequired && proj.stoneDelivered >= proj.stoneRequired
              ? 'foundation'
              : 'delivering';
          break;
        }

        // Strict material gate: CANNOT build foundation/frame/roof without BOTH required wood AND stone!
        if (proj.woodDelivered < proj.woodRequired || proj.stoneDelivered < proj.stoneRequired) {
          proj.stage = 'delivering';
          break;
        }

        proj.workDone++;
        const progress = Math.min(1, proj.workDone / Math.max(1, proj.workRequired));
        target.buildProgress = progress;
        target.woodInvested = proj.woodDelivered;
        target.stoneInvested = proj.stoneDelivered;

        if (proj.kind === 'rebuild_bridge') {
          const midY = Math.round((target.minY + target.maxY) * 0.5);
          for (let z = target.minZ; z <= target.maxZ; z++) {
            for (let x = target.minX; x <= target.maxX; x++) {
              if (world.get(x, midY, z) === MaterialId.AIR) {
                world.set(x, midY, z, MaterialId.BRIDGE_WOOD, true);
              }
            }
          }
          evaluateStructureIntegrity(world, target);
          this.nav.markRegionDirty(target.minX, target.minZ, target.maxX, target.maxZ);
          if (progress >= 1) {
            proj.stage = 'completed';
            proj.active = false;
            target.state = 'intact';
            this.pushHistory(v, day, `Rebuilt ${target.name}`);
            events.emit('shelter_built', { structureId: target.id, name: target.name, kind: target.kind, x: target.centerX, z: target.centerZ });
          }
          break;
        }

        // Staged camp/shelter voxel placement strictly tied to actual work stage!
        proj.stage = progress < 0.45 ? 'foundation' : progress < 0.85 ? 'frame' : progress < 1 ? 'roof' : 'completed';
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
            height: 4,
            variant: target.variant,
          },
          progress
        );
        target.currentVoxels = res.placed;
        target.integrity = progress;
        this.nav.markRegionDirty(target.minX, target.minZ, target.maxX, target.maxZ);

        if (progress >= 1) {
          target.state = 'intact';
          target.initialVoxels = res.placed;
          target.integrity = 1;
          proj.active = false;
          this.pushHistory(v, day, `Built ${target.name}`);
          events.emit('shelter_built', {
            structureId: target.id,
            name: target.name,
            kind: target.kind,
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
            this.pushHistory(v, day, `Repaired ${target.name}`);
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
        v.energy = Math.min(100, v.energy + 42);
        if (v.targetStructureId) v.homeId = v.targetStructureId;
        break;
      }
      case 'scouting': {
        // Record discovered refuge/crossing in shared community knowledge!
        const kKey = `refuge:${Math.round(v.x / 10)}:${Math.round(v.z / 10)}`;
        if (!this.knowledge.some((k) => k.key === kKey)) {
          this.knowledge.unshift({
            key: kKey,
            kind: 'refuge',
            x: v.x,
            z: v.z,
            discoveredTick: tick,
            discoveredBy: v.name,
          });
          if (this.knowledge.length > 24) this.knowledge.length = 24;
          this.pushHistory(v, day, `Scouted ${v.destinationLabel}`);
        }
        break;
      }
      case 'socializing':
      case 'regrouping': {
        // Mutual reassurance & friendship bond
        v.fear = Math.max(0, v.fear - 12);
        if (v.socialPartnerId) {
          const partner = this.villagers.find((o) => o.id === v.socialPartnerId && o.status === 'alive');
          if (partner) {
            partner.fear = Math.max(0, partner.fear - 10);
            if (!v.friendIds.includes(partner.id) && v.friendIds.length < 4) {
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

  private sampleWalkHeight(world: VoxelWorld, x: number, z: number): number {
    const xi = Math.max(0, Math.min(world.sizeX - 1, Math.floor(x)));
    const zi = Math.max(0, Math.min(world.sizeZ - 1, Math.floor(z)));
    const topY = world.heightMap[zi * world.sizeX + xi];
    if (topY > 0 && world.getFast(xi, topY - 1, zi) === MaterialId.BRIDGE_WOOD) {
      // Stand on deck surface rather than atop 1-voxel decorative bridge railing posts
      const isRailing = topY >= 2 && world.getFast(xi, topY - 2, zi) === MaterialId.BRIDGE_WOOD;
      return isRailing ? topY - 1 : topY;
    }
    // If standing on an intact bridge nav cell, sample bridge deck across the 2x2 cell footprint
    // so diagonal bridge seams do not drop the character's feet into the riverbed below.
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
          const spd = w.state === 'fly' ? rng.range(5.5, 8.2) : w.species === 'bird' ? rng.range(2.2, 3.8) : rng.range(1.8, 3.2);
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
      const targetY = w.species === 'bird' && w.state === 'fly' ? ground + 4.8 + Math.sin(w.animPhase * 0.35) * 1.2 : ground;
      w.y += (targetY - w.y) * Math.min(1, dt * 8);
    }
  }

  serialize(): CivilizationSnapshot {
    return {
      structures: this.structures.map((s) => ({
        ...s,
        inventory: { ...s.inventory },
        reservedOut: { food: 0, wood: 0, stone: 0 },
        interactionPoints: s.interactionPoints.map((p) => ({ ...p })),
        farm: s.farm ? { ...s.farm } : undefined,
      })),
      projects: this.projects.map((p) => ({ ...p, assignedWorkerIds: [] })),
      deposits: this.deposits.map((d) => ({ ...d, reservedBy: null })),
      knowledge: this.knowledge.map((k) => ({ ...k })),
      villagers: this.villagers.map((v) => ({
        ...v,
        reservedStoreId: null,
        reservedStoreKind: 'none',
        reservedStoreAmount: 0,
        reservedResourceKey: null,
        path: v.path.slice(v.pathIndex),
        pathIndex: 0,
        appearance: { ...v.appearance },
        failedTargets: v.failedTargets.map((f) => ({ ...f })),
        lastUtilityScores: v.lastUtilityScores.map((u) => ({ ...u })),
        friendIds: [...v.friendIds],
        history: v.history.map((h) => ({ ...h })),
      })),
      wildlife: this.wildlife.map((w) => ({ ...w })),
      villageCenter: { ...this.villageCenter },
      originalVillageCenter: { ...this.originalVillageCenter },
      relocated: this.relocated,
      abandonedLogged: this.abandonedLogged,
      campCount: this.campCount,
      depositSeq: this.depositSeq,
      initialPopulation: this.initialPopulation,
    };
  }

  restore(snap: CivilizationSnapshot, world: VoxelWorld, fluids: FluidHeatSystem): void {
    this.structures = snap.structures.map((s) => ({
      ...s,
      inventory: s.inventory ? { ...s.inventory } : { food: 0, wood: 0, stone: 0 },
      reservedOut: { food: 0, wood: 0, stone: 0 },
      interactionPoints: [],
      farm: s.farm ? { ...s.farm } : undefined,
    }));
    this.projects = (snap.projects ?? []).map((p) => ({
      ...p,
      assignedWorkerIds: [],
    }));
    this.deposits = (snap.deposits ?? []).map((d) => ({ ...d, reservedBy: null }));
    this.knowledge = (snap.knowledge ?? []).map((k) => ({ ...k }));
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
      appearance: { ...v.appearance },
      failedTargets: (v.failedTargets ?? []).map((f) => ({ ...f })),
      lastUtilityScores: (v.lastUtilityScores ?? []).map((u) => ({ ...u })),
      friendIds: [...(v.friendIds ?? [])],
      history: (v.history ?? []).map((h) => ({ ...h })),
    }));
    this.wildlife = snap.wildlife.map((w) => ({ ...w, prevX: w.x, prevY: w.y, prevZ: w.z }));
    this.villageCenter = { ...snap.villageCenter };
    this.originalVillageCenter = { ...snap.originalVillageCenter };
    this.relocated = snap.relocated;
    this.abandonedLogged = snap.abandonedLogged;
    this.campCount = snap.campCount;
    this.depositSeq = snap.depositSeq ?? 0;
    this.initialPopulation = snap.initialPopulation;
    this.reservedResources.clear();
    this.nav.sync(world, fluids, true);
    this.refreshInteractionPoints();
  }
}
