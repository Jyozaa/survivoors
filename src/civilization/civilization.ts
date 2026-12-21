import type { EventBus } from '@/core/eventBus';
import type { SeededRNG } from '@/core/rng';
import type {
  SettlementStatus,
  StructureData,
  VillageStocks,
  VillagerAppearance,
  VillagerData,
  VillagerRole,
  WildlifeData,
} from '@/core/types';
import type { FluidHeatSystem } from '@/simulation/fluids';
import type { VolcanoController } from '@/simulation/volcano';
import { MaterialId } from '@/world/materials';
import { buildStructureVoxels, evaluateStructureIntegrity } from '@/world/structures';
import { VoxelWorld } from '@/world/VoxelWorld';
import { NavGrid } from './navigation';

const VILLAGER_NAMES = [
  'Alden',
  'Bram',
  'Cora',
  'Dalia',
  'Ewan',
  'Faye',
  'Garrick',
  'Hana',
  'Ivor',
  'Juno',
  'Kael',
  'Lina',
  'Milo',
  'Nora',
  'Orin',
  'Pia',
];

const TUNIC_PALETTE = ['#9E6B47', '#6C8466', '#677C8A', '#B58E58', '#8C5B4D', '#797163', '#A67C5E'];
const TROUSER_PALETTE = ['#4C463F', '#3F484D', '#5B4F43', '#495045'];
const HAIR_PALETTE = ['#3B2F27', '#5E4634', '#8A6B4A', '#2B2826', '#9C8E7D'];
const SKIN_PALETTE = ['#E3C2A3', '#D4AA87', '#BA8B67', '#ECCFB4'];
const HAT_STYLES: ReadonlyArray<VillagerAppearance['hatStyle']> = ['none', 'none', 'straw', 'hood', 'cap'];

export interface CivilizationSnapshot {
  structures: StructureData[];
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

/**
 * Authoritative autonomous miniature civilization + wildlife simulation.
 *
 * - Persistent unique villagers with deterministic seeded roles, traits, and appearance.
 * - Real unit-accounted village stocks (food, wood, stone) tied to farms, trees, and salvageable rubble.
 * - Local perception-based danger reaction (heat, lava, tremors, fleeing peers).
 * - Emergent recovery: stabilize, salvage rubble, repair damaged buildings, construct staged
 *   emergency shelters using real materials, relocate if original site fails, or decline/abandon.
 */
export class CivilizationSystem {
  readonly nav = new NavGrid();

  structures: StructureData[] = [];
  villagers: VillagerData[] = [];
  wildlife: WildlifeData[] = [];
  stocks: VillageStocks = { food: 48, wood: 14, stone: 8 };

  villageCenter = { x: 100, z: 65 };
  originalVillageCenter = { x: 100, z: 65 };
  relocated = false;
  abandonedLogged = false;
  campCount = 0;
  initialPopulation = 16;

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
    this.villageCenter = { ...villageCenter };
    this.originalVillageCenter = { ...villageCenter };
    this.relocated = false;
    this.abandonedLogged = false;
    this.campCount = 0;
    this.stocks = { food: 54, wood: 16, stone: 10 };
    this.structureCheckAccum = 0;
    this.economyAccum = 0;
    this.recoveryCooldown = 0;

    this.nav.sync(world, fluids, true);

    // Spawn 16 persistent villagers assigned to starting cottages
    const homes = this.structures.filter((s) => s.shelterCapacity > 0);
    const roles: VillagerRole[] = ['farmer', 'builder', 'forager', 'scout'];

    this.villagers = VILLAGER_NAMES.map((name, i) => {
      const home = homes[i % homes.length];
      const angle = (i / VILLAGER_NAMES.length) * Math.PI * 2;
      const sx = Math.max(4, Math.min(world.sizeX - 5, home.centerX + Math.cos(angle) * 4.5));
      const sz = Math.max(4, Math.min(world.sizeZ - 5, home.centerZ + Math.sin(angle) * 4.5));
      const sy = world.getGroundHeight(sx, sz);

      return {
        id: `vil-${i + 1}`,
        name,
        role: roles[i % roles.length],
        status: 'alive',
        x: sx,
        y: sy,
        z: sz,
        facing: rng.range(0, Math.PI * 2),
        speed: 0,
        hunger: rng.range(8, 24),
        thirst: rng.range(8, 22),
        energy: rng.range(72, 95),
        health: 100,
        fear: 0,
        homeId: home.id,
        carryingKind: 'none',
        carryingAmount: 0,
        activity: 'idle',
        goalLabel: 'Tending to village life',
        targetX: sx,
        targetZ: sz,
        targetStructureId: null,
        path: [],
        pathIndex: 0,
        actionTimer: rng.range(0.5, 2.5),
        decisionCooldown: rng.range(0.2, 1.4),
        stuckTicks: 0,
        caution: rng.range(0.25, 0.9),
        curiosity: rng.range(0.2, 0.85),
        diligence: rng.range(0.45, 0.95),
        animPhase: rng.range(0, Math.PI * 2),
        appearance: {
          tunicColor: rng.pick(TUNIC_PALETTE),
          trouserColor: rng.pick(TROUSER_PALETTE),
          hairColor: rng.pick(HAIR_PALETTE),
          skinColor: rng.pick(SKIN_PALETTE),
          hatStyle: rng.pick(HAT_STYLES),
          scale: rng.range(0.92, 1.08),
        },
        lastHeardDangerTick: -999,
      };
    });
    this.initialPopulation = this.villagers.length;

    // Spawn wildlife: 8 meadow rabbits + 7 village/lakeside birds
    this.wildlife = [];
    for (let i = 0; i < 8; i++) {
      const rx = rng.range(48, 92);
      const rz = rng.range(42, 82);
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
    for (let i = 0; i < 7; i++) {
      const bx = rng.range(76, 114);
      const bz = rng.range(24, 78);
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

  /** Notify nearby villagers & wildlife of a loud local shock (impact, quake, crater blast) */
  notifyLocalDisturbance(x: number, z: number, radius: number, tick: number, fearBoost = 55): void {
    for (const v of this.villagers) {
      if (v.status !== 'alive') continue;
      const d = Math.hypot(v.x - x, v.z - z);
      if (d <= radius) {
        const factor = 1 - d / radius;
        v.fear = Math.min(100, v.fear + fearBoost * (0.4 + 0.6 * factor) * (0.65 + v.caution * 0.6));
        v.lastHeardDangerTick = tick;
        if (v.fear > 35 && v.activity !== 'evacuating') {
          v.decisionCooldown = 0; // Interrupt current task immediately!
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
      if (v.activity === 'evacuating') evacCount++;
      if (v.activity === 'building' || v.activity === 'repairing' || v.activity === 'salvaging') {
        buildingCount++;
      }
      avgHealth += v.health;
      avgFear += v.fear;
    }
    avgHealth /= alive;
    avgFear /= alive;

    if (evacCount >= Math.max(2, Math.floor(alive * 0.25)) || avgFear > 42) {
      return 'Evacuating';
    }
    if (volcano.phase === 'UNREST' || volcano.phase === 'ERUPTING' || avgFear > 18) {
      return 'Alert';
    }
    if (this.relocated && buildingCount === 0 && avgHealth > 65) {
      return 'Relocated';
    }
    const damagedOrBuilding = this.structures.some(
      (s) => s.state === 'damaged' || s.state === 'under_construction' || s.state === 'ruined'
    );
    if (buildingCount > 0 || (damagedOrBuilding && this.getTotalShelterCapacity() < alive)) {
      return avgHealth < 55 || this.stocks.food < 4 ? 'Struggling' : 'Recovering';
    }
    if (avgHealth < 58 || this.stocks.food < 5) {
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

    // 1. Periodically verify real voxel integrity of every building, bridge & farm
    this.structureCheckAccum += dt;
    if (this.structureCheckAccum >= 0.6) {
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

    // 2. Natural farm passive crop growth (only on intact farms with moisture/non-burned ground)
    this.economyAccum += dt;
    if (this.economyAccum >= 4.0) {
      this.economyAccum = 0;
      let intactFarms = 0;
      for (const s of this.structures) {
        if (s.kind === 'farm' && s.state === 'intact') {
          const heat = fluids.getHeatAt(s.centerX, s.centerZ);
          if (heat < 0.25) intactFarms++;
        }
      }
      if (intactFarms > 0 && this.getLivingCount() > 0) {
        // Gentle baseline crop yield capped reasonably
        this.stocks.food = Math.min(120, this.stocks.food + intactFarms * 0.6);
      }
    }

    if (this.recoveryCooldown > 0) {
      this.recoveryCooldown = Math.max(0, this.recoveryCooldown - dt);
    }

    // 3. Check if community should plan an emergency shelter / relocation site
    this.maybePlanRecoverySite(world, fluids, volcano, events);

    const isNight = timeOfDay < 0.22 || timeOfDay > 0.80;

    // 4. Step each persistent villager
    let livingCount = 0;
    for (const v of this.villagers) {
      if (v.status === 'deceased') continue;
      livingCount++;
      this.stepVillager(v, dt, tick, isNight, world, fluids, volcano, events, rng);
    }

    // 5. Honest abandonment check
    if (livingCount === 0 && !this.abandonedLogged) {
      this.abandonedLogged = true;
      events.emit('settlement_abandoned', { tick });
    }

    // 6. Step smooth non-blocky wildlife
    this.stepWildlife(dt, world, fluids, rng);
  }

  private maybePlanRecoverySite(
    world: VoxelWorld,
    fluids: FluidHeatSystem,
    volcano: VolcanoController,
    events: EventBus
  ): void {
    if (this.recoveryCooldown > 0) return;
    if (volcano.phase === 'ERUPTING') return; // Wait until active bombardment stops
    const alive = this.getLivingCount();
    if (alive === 0) return;

    const shelterCap = this.getTotalShelterCapacity();
    const alreadyBuilding = this.structures.some((s) => s.state === 'under_construction');
    if (alreadyBuilding || shelterCap >= alive) return;

    // Need real materials or nearby salvage/trees to start a camp
    if (this.stocks.wood < 4 && !this.findNearestResourceVoxel(world, this.villageCenter.x, this.villageCenter.z, 'wood')) {
      return;
    }

    // Evaluate whether original village center is still safe & dry
    const origHaz = this.nav.getHazardAt(this.originalVillageCenter.x, this.originalVillageCenter.z);
    const needRelocate = origHaz > 0.15 || this.structures.filter((s) => s.shelterCapacity > 0 && s.state === 'intact').length === 0;

    const candidate = this.nav.findBestSafeSite(
      this.villageCenter.x,
      this.villageCenter.z,
      true
    );
    if (!candidate) return;

    // Ensure site doesn't overlap an existing intact/constructing building
    for (const s of this.structures) {
      if (s.state !== 'ruined' && Math.hypot(s.centerX - candidate.x, s.centerZ - candidate.z) < 9) {
        return;
      }
    }

    const ox = Math.max(5, Math.min(world.sizeX - 10, Math.floor(candidate.x - 2)));
    const oz = Math.max(5, Math.min(world.sizeZ - 10, Math.floor(candidate.z - 2)));
    const baseY = world.getGroundHeight(ox + 2, oz + 2);
    if (baseY < 10 || baseY > 36) return;
    if (fluids.getWaterAt(ox + 2, oz + 2) > 0.1 || fluids.getLavaAt(ox + 2, oz + 2) > 0.02) return;

    this.campCount++;
    const id = `bldg-camp-${this.campCount}`;
    const name = this.campCount === 1 ? 'Refuge Camp' : `Timber Shelter ${this.campCount}`;
    const fp = {
      id,
      name,
      kind: 'camp' as const,
      originX: ox,
      originY: baseY,
      originZ: oz,
      width: 4,
      depth: 4,
      height: 4,
      variant: 0,
    };

    // Place initial foundation pad (stage 0.25) so players immediately see construction staking!
    const res = buildStructureVoxels(world, fp, 0.25);

    this.structures.push({
      id,
      name,
      kind: 'camp',
      minX: res.minX,
      minY: res.minY,
      minZ: res.minZ,
      maxX: res.maxX,
      maxY: res.maxY,
      maxZ: res.maxZ,
      centerX: ox + 2,
      centerZ: oz + 2,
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

    this.recoveryCooldown = 14;
    events.emit('camp_established', { structureId: id, x: ox + 2, z: oz + 2 });

    // If established significantly away from the damaged original village, update settlement center!
    const distFromOrig = Math.hypot(ox + 2 - this.originalVillageCenter.x, oz + 2 - this.originalVillageCenter.z);
    if (needRelocate && distFromOrig > 20 && !this.relocated) {
      this.relocated = true;
      this.villageCenter = { x: ox + 2, z: oz + 2 };
      events.emit('settlement_relocated', { x: ox + 2, z: oz + 2 });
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
    // 1. Update biological needs (tuned so ordinary idle village sustains itself cleanly)
    v.hunger = Math.min(100, v.hunger + 0.55 * dt);
    v.thirst = Math.min(100, v.thirst + 0.72 * dt);
    if (v.activity === 'resting') {
      v.energy = Math.min(100, v.energy + 6.5 * dt);
    } else {
      v.energy = Math.max(0, v.energy - (v.activity === 'evacuating' ? 1.8 : 0.42) * dt);
    }

    // 2. Local environmental danger perception (not omniscient!)
    const localHeat = fluids.getHeatAt(v.x, v.z);
    const localLava = fluids.getLavaAt(v.x, v.z);
    const localWater = fluids.getWaterAt(v.x, v.z);
    const navHaz = this.nav.getHazardAt(v.x, v.z);

    // Perceive nearby lava/heat or volcano unrest/eruption within vision radius
    const distCrater = Math.hypot(v.x - volcano.craterX, v.z - volcano.craterZ);
    const perceivesVolcano =
      (volcano.phase === 'ERUPTING' && distCrater < 85) ||
      (volcano.phase === 'UNREST' && distCrater < 46);

    // Social contagion: notice frightened neighbors within 10 voxels
    let peerPanic = 0;
    for (const other of this.villagers) {
      if (other === v || other.status !== 'alive') continue;
      if (other.fear > 55 && Math.hypot(other.x - v.x, other.z - v.z) < 10) {
        peerPanic = Math.max(peerPanic, other.fear * 0.55);
      }
    }

    const immediateThreat =
      localLava > 0.05 || localHeat > 0.25 || navHaz > 0.35 || perceivesVolcano;

    if (immediateThreat) {
      const boost = (localLava > 0.05 ? 95 : localHeat * 80 + (perceivesVolcano ? 38 : 20)) * dt;
      v.fear = Math.min(100, v.fear + boost * (0.7 + v.caution * 0.5));
      if (v.activity !== 'evacuating' && v.fear > 34) {
        v.decisionCooldown = 0;
      }
    } else if (peerPanic > v.fear) {
      v.fear = Math.min(100, v.fear + 18 * dt);
    } else {
      v.fear = Math.max(0, v.fear - 6.5 * dt);
    }

    // 3. Health consequences from lava, severe heat, drowning, or prolonged starvation/dehydration
    let damageCause = '';
    if (localLava > 0.06) {
      v.health -= 34 * dt;
      damageCause = 'lava flow';
    } else if (localHeat > 0.55) {
      v.health -= 11 * dt;
      damageCause = 'extreme heat';
    } else if (localWater > 2.2 && world.get(Math.floor(v.x), Math.floor(v.y) - 1, Math.floor(v.z)) !== MaterialId.BRIDGE_WOOD) {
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

    // Gentle health recovery when well-fed, hydrated, safe, and sheltered
    if (v.hunger < 65 && v.thirst < 65 && v.fear < 15 && localHeat < 0.15) {
      v.health = Math.min(100, v.health + 1.8 * dt);
    }

    if (v.health <= 0) {
      v.health = 0;
      v.status = 'deceased';
      v.speed = 0;
      v.activity = 'idle';
      v.goalLabel = 'Lost to the aftermath';
      v.path = [];
      events.emit('villager_lost', { id: v.id, name: v.name, cause: damageCause || 'hardship' });
      return;
    }

    // 4. Check if upcoming path cells became unsafe or impassable -> immediate replan!
    if (v.path.length > 0 && v.pathIndex < v.path.length) {
      const nextWp = v.path[v.pathIndex];
      if (!this.nav.isWalkableVoxel(nextWp.x, nextWp.z) || (v.activity !== 'evacuating' && this.nav.getHazardAt(nextWp.x, nextWp.z) > 0.45)) {
        v.path = [];
        v.pathIndex = 0;
        v.decisionCooldown = 0;
      }
    }

    // 5. Move along current path or perform task at destination
    if (v.path.length > 0 && v.pathIndex < v.path.length) {
      const wp = v.path[v.pathIndex];
      const dx = wp.x - v.x;
      const dz = wp.z - v.z;
      const dist = Math.hypot(dx, dz);

      const baseSpeed = v.activity === 'evacuating' ? 6.6 : 3.7;
      const moveStep = baseSpeed * dt;

      if (dist <= moveStep + 0.15) {
        v.x = wp.x;
        v.z = wp.z;
        v.pathIndex++;
        v.stuckTicks = 0;
      } else {
        let vx = (dx / dist) * baseSpeed;
        let vz = (dz / dist) * baseSpeed;

        // Lightweight local avoidance against immediate neighbors
        for (const other of this.villagers) {
          if (other === v || other.status !== 'alive') continue;
          const ox = v.x - other.x;
          const oz = v.z - other.z;
          const odSq = ox * ox + oz * oz;
          if (odSq > 0.001 && odSq < 1.35) {
            const od = Math.sqrt(odSq);
            vx += (ox / od) * 1.4;
            vz += (oz / od) * 1.4;
          }
        }

        const nx = Math.max(2, Math.min(world.sizeX - 3, v.x + vx * dt));
        const nz = Math.max(2, Math.min(world.sizeZ - 3, v.z + vz * dt));
        v.x = nx;
        v.z = nz;
        v.facing = Math.atan2(vx, vz);
        v.speed = Math.hypot(vx, vz);
        v.animPhase += dt * (v.activity === 'evacuating' ? 13 : 8.2);
      }

      // Ground villager vertically on solid terrain or bridge deck
      v.y = this.sampleWalkHeight(world, v.x, v.z);
      return;
    }

    // Reached destination (or idle): perform active action
    v.speed = 0;
    v.y = this.sampleWalkHeight(world, v.x, v.z);
    v.animPhase += dt * 2.2;

    if (v.actionTimer > 0) {
      v.actionTimer -= dt;
      if (v.actionTimer <= 0) {
        this.completeActivity(v, world, fluids, events, rng);
      }
      return;
    }

    // 6. Utility decision reevaluation
    v.decisionCooldown -= dt;
    if (v.decisionCooldown <= 0) {
      v.decisionCooldown = rng.range(1.2, 2.8);
      this.chooseNextGoal(v, tick, isNight, world, fluids, rng);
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

  private chooseNextGoal(
    v: VillagerData,
    _tick: number,
    isNight: boolean,
    world: VoxelWorld,
    fluids: FluidHeatSystem,
    rng: SeededRNG
  ): void {
    // Priority 1: Evacuate immediately if frightened or standing in danger!
    if (v.fear > 34 || this.nav.getHazardAt(v.x, v.z) > 0.25) {
      const safe = this.nav.findBestSafeSite(v.x, v.z, false);
      if (safe) {
        const path = this.nav.findPath(v.x, v.z, safe.x, safe.z, true, 520);
        if (path && path.length > 0) {
          v.activity = 'evacuating';
          v.goalLabel = 'Evacuating to safer ground';
          v.targetX = safe.x;
          v.targetZ = safe.z;
          v.path = path;
          v.pathIndex = 0;
          v.actionTimer = 1.4;
          return;
        }
      }
      // If no clean safe path found, try non-avoiding escape step away from heat
      v.activity = 'evacuating';
      v.goalLabel = 'Searching for an escape route';
      v.actionTimer = 1.2;
      return;
    }

    // Priority 2: Deliver carried materials to construction / repair / storehouse
    if (v.carryingKind !== 'none' && v.carryingAmount > 0) {
      const buildTarget = this.structures.find(
        (s) => s.state === 'under_construction' || (s.state === 'damaged' && s.kind !== 'farm')
      );
      if (buildTarget && (v.carryingKind === 'wood' || v.carryingKind === 'stone')) {
        const path = this.nav.findPath(v.x, v.z, buildTarget.centerX, buildTarget.centerZ, true);
        if (path) {
          v.activity = buildTarget.state === 'under_construction' ? 'building' : 'repairing';
          v.targetStructureId = buildTarget.id;
          v.goalLabel =
            buildTarget.state === 'under_construction'
              ? `Carrying ${v.carryingKind} to ${buildTarget.name}`
              : `Hauling ${v.carryingKind} to repair ${buildTarget.name}`;
          v.path = path;
          v.pathIndex = 0;
          v.actionTimer = 2.6;
          return;
        }
      }
      // Otherwise deposit at village center / storehouse
      const store = this.structures.find((s) => s.kind === 'storehouse' && s.state !== 'ruined');
      const dx = store ? store.centerX : this.villageCenter.x;
      const dz = store ? store.centerZ : this.villageCenter.z;
      const path = this.nav.findPath(v.x, v.z, dx, dz, true);
      if (path) {
        v.activity = 'walking';
        v.goalLabel = `Bringing ${v.carryingKind} to village reserves`;
        v.path = path;
        v.pathIndex = 0;
        v.actionTimer = 0.9;
        return;
      }
    }

    // Priority 3: Thirst -> walk to real accessible water edge
    if (v.thirst > 58) {
      const waterPt = this.nav.findNearestWaterAccess(v.x, v.z);
      if (waterPt) {
        const path = this.nav.findPath(v.x, v.z, waterPt.x, waterPt.z, true);
        if (path) {
          v.activity = 'seeking_water';
          v.goalLabel = 'Fetching fresh water';
          v.path = path;
          v.pathIndex = 0;
          v.actionTimer = 2.0;
          return;
        }
      }
      v.goalLabel = 'No reachable water source';
    }

    // Priority 4: Hunger -> eat from village reserves or forage near intact farm
    if (v.hunger > 56) {
      if (this.stocks.food >= 1) {
        const store = this.structures.find((s) => (s.kind === 'storehouse' || s.kind === 'camp') && s.state !== 'ruined');
        const gx = store ? store.centerX : this.villageCenter.x;
        const gz = store ? store.centerZ : this.villageCenter.z;
        const path = this.nav.findPath(v.x, v.z, gx, gz, true);
        if (path) {
          v.activity = 'eating';
          v.goalLabel = 'Heading to share a meal';
          v.path = path;
          v.pathIndex = 0;
          v.actionTimer = 2.2;
          return;
        }
      }
      // Try harvesting an intact farm directly if stocks are low
      const farm = this.structures.find((s) => s.kind === 'farm' && s.state === 'intact');
      if (farm) {
        const path = this.nav.findPath(v.x, v.z, farm.centerX, farm.centerZ, true);
        if (path) {
          v.activity = 'farming';
          v.targetStructureId = farm.id;
          v.goalLabel = `Harvesting food at ${farm.name}`;
          v.path = path;
          v.pathIndex = 0;
          v.actionTimer = 3.2;
          return;
        }
      }
    }

    // Priority 5: Rest at night or when exhausted at reachable intact/damaged shelter
    if (v.energy < 28 || (isNight && v.energy < 78)) {
      const shelter = this.findReachableShelter(v);
      if (shelter) {
        const path = this.nav.findPath(v.x, v.z, shelter.centerX, shelter.centerZ, true);
        if (path) {
          v.homeId = shelter.id;
          v.activity = 'resting';
          v.targetStructureId = shelter.id;
          v.goalLabel = `Resting inside ${shelter.name}`;
          v.path = path;
          v.pathIndex = 0;
          v.actionTimer = 5.5;
          return;
        }
      }
    }

    // Priority 6: Community Recovery — build camp, repair damaged structure, or salvage rubble!
    const needBuild = this.structures.find(
      (s) => s.state === 'under_construction' || (s.state === 'damaged' && s.kind !== 'farm')
    );
    if (needBuild && (v.role === 'builder' || rng.chance(0.55))) {
      if (this.stocks.wood >= 2) {
        const path = this.nav.findPath(v.x, v.z, needBuild.centerX, needBuild.centerZ, true);
        if (path) {
          v.activity = needBuild.state === 'under_construction' ? 'building' : 'repairing';
          v.targetStructureId = needBuild.id;
          v.goalLabel =
            needBuild.state === 'under_construction'
              ? `Constructing ${needBuild.name}`
              : `Repairing ${needBuild.name}`;
          v.path = path;
          v.pathIndex = 0;
          v.actionTimer = 3.2;
          return;
        }
      } else {
        // Go salvage rubble or gather real timber first!
        const rubble = this.findNearestResourceVoxel(world, v.x, v.z, 'rubble');
        if (rubble) {
          const path = this.nav.findPath(v.x, v.z, rubble.x, rubble.z, true);
          if (path) {
            v.activity = 'salvaging';
            v.targetX = rubble.x;
            v.targetZ = rubble.z;
            v.goalLabel = 'Salvaging materials from rubble';
            v.path = path;
            v.pathIndex = 0;
            v.actionTimer = 2.8;
            return;
          }
        }
        const tree = this.findNearestResourceVoxel(world, v.x, v.z, 'wood');
        if (tree) {
          const path = this.nav.findPath(v.x, v.z, tree.x, tree.z, true);
          if (path) {
            v.activity = 'gathering_wood';
            v.targetX = tree.x;
            v.targetZ = tree.z;
            v.goalLabel = 'Gathering timber for shelter';
            v.path = path;
            v.pathIndex = 0;
            v.actionTimer = 3.0;
            return;
          }
        }
      }
    }

    // Priority 7: Ordinary productive roles (farming, wood gathering, rubble clearing, scouting)
    if (v.role === 'farmer' || (this.stocks.food < 35 && rng.chance(0.6))) {
      const intactFarms = this.structures.filter(
        (s) => s.kind === 'farm' && s.state === 'intact' && fluids.getHeatAt(s.centerX, s.centerZ) < 0.2
      );
      if (intactFarms.length > 0) {
        const farm = rng.pick(intactFarms);
        const path = this.nav.findPath(v.x, v.z, farm.centerX, farm.centerZ, true);
        if (path) {
          v.activity = 'farming';
          v.targetStructureId = farm.id;
          v.goalLabel = `Tending ${farm.name}`;
          v.path = path;
          v.pathIndex = 0;
          v.actionTimer = 3.5;
          return;
        }
      }
    }

    if ((v.role === 'forager' || v.role === 'builder') && this.stocks.wood < 28) {
      const tree = this.findNearestResourceVoxel(world, v.x, v.z, 'wood');
      if (tree) {
        const path = this.nav.findPath(v.x, v.z, tree.x, tree.z, true);
        if (path) {
          v.activity = 'gathering_wood';
          v.targetX = tree.x;
          v.targetZ = tree.z;
          v.goalLabel = 'Gathering timber at forest edge';
          v.path = path;
          v.pathIndex = 0;
          v.actionTimer = 3.2;
          return;
        }
      }
    }

    // Otherwise stroll/socialize around the village or explore safely
    const wanderRadius = v.role === 'scout' ? 18 : 11;
    const tx = Math.max(4, Math.min(world.sizeX - 5, this.villageCenter.x + rng.range(-wanderRadius, wanderRadius)));
    const tz = Math.max(4, Math.min(world.sizeZ - 5, this.villageCenter.z + rng.range(-wanderRadius, wanderRadius)));
    const path = this.nav.findPath(v.x, v.z, tx, tz, true);
    if (path) {
      v.activity = 'socializing';
      v.goalLabel = v.role === 'scout' ? 'Surveying the valley' : 'Strolling through the village';
      v.path = path;
      v.pathIndex = 0;
      v.actionTimer = rng.range(1.8, 3.8);
    } else {
      v.activity = 'idle';
      v.goalLabel = 'Looking for an open path';
      v.actionTimer = 1.6;
    }
  }

  private completeActivity(
    v: VillagerData,
    world: VoxelWorld,
    fluids: FluidHeatSystem,
    events: EventBus,
    rng: SeededRNG
  ): void {
    switch (v.activity) {
      case 'seeking_water': {
        if (this.nav.findNearestWaterAccess(v.x, v.z)) {
          v.thirst = Math.max(0, v.thirst - 62);
        }
        break;
      }
      case 'eating': {
        if (this.stocks.food >= 1) {
          this.stocks.food = Math.max(0, this.stocks.food - 1.5);
          v.hunger = Math.max(0, v.hunger - 58);
        }
        break;
      }
      case 'farming': {
        const farm = this.structures.find((s) => s.id === v.targetStructureId);
        if (farm && farm.state === 'intact') {
          this.stocks.food = Math.min(120, this.stocks.food + 3.2);
          v.hunger = Math.max(0, v.hunger - 12);
        }
        break;
      }
      case 'gathering_wood': {
        // Consume 1-2 wood voxels from nearby tree if available, yield real timber
        const found = this.harvestVoxelNearby(world, Math.floor(v.x), Math.floor(v.z), [MaterialId.WOOD, MaterialId.FOLIAGE]);
        if (found) {
          v.carryingKind = 'wood';
          v.carryingAmount = 3;
        }
        break;
      }
      case 'salvaging': {
        const salvaged = this.harvestVoxelNearby(world, Math.floor(v.x), Math.floor(v.z), [MaterialId.RUBBLE, MaterialId.COOLED_LAVA]);
        if (salvaged) {
          v.carryingKind = rng.chance(0.65) ? 'wood' : 'stone';
          v.carryingAmount = 3;
        }
        break;
      }
      case 'walking': {
        if (v.carryingKind === 'wood') this.stocks.wood = Math.min(100, this.stocks.wood + v.carryingAmount);
        if (v.carryingKind === 'stone') this.stocks.stone = Math.min(100, this.stocks.stone + v.carryingAmount);
        v.carryingKind = 'none';
        v.carryingAmount = 0;
        break;
      }
      case 'building':
      case 'repairing': {
        const target = this.structures.find((s) => s.id === v.targetStructureId);
        if (target && fluids.getHeatAt(target.centerX, target.centerZ) < 0.25) {
          // Deposit carried resources first
          if (v.carryingKind === 'wood') {
            this.stocks.wood = Math.min(100, this.stocks.wood + v.carryingAmount);
          } else if (v.carryingKind === 'stone') {
            this.stocks.stone = Math.min(100, this.stocks.stone + v.carryingAmount);
          }
          v.carryingKind = 'none';
          v.carryingAmount = 0;

          if (target.state === 'under_construction' && this.stocks.wood >= 2) {
            this.stocks.wood -= 2;
            target.woodInvested += 2;
            target.buildProgress = Math.min(1, target.buildProgress + 0.26);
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

            if (target.buildProgress >= 0.99) {
              target.state = 'intact';
              target.initialVoxels = res.placed;
              target.integrity = 1;
              events.emit('shelter_built', {
                structureId: target.id,
                name: target.name,
                kind: target.kind,
                x: target.centerX,
                z: target.centerZ,
              });
            }
          } else if (target.state === 'damaged' && this.stocks.wood >= 2) {
            this.stocks.wood -= 2;
            if (target.kind === 'bridge') {
              // Repair missing bridge deck planks directly in VoxelWorld
              let repaired = 0;
              for (let z = target.minZ; z <= target.maxZ && repaired < 10; z++) {
                for (let x = target.minX; x <= target.maxX && repaired < 10; x++) {
                  const midY = Math.round((target.minY + target.maxY) * 0.5);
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
        }
        break;
      }
      case 'resting': {
        v.energy = Math.min(100, v.energy + 35);
        break;
      }
      default:
        break;
    }

    v.activity = 'idle';
    v.targetStructureId = null;
    v.decisionCooldown = rng.range(0.4, 1.4);
  }

  private findReachableShelter(v: VillagerData): StructureData | null {
    // Prefer assigned home if intact/damaged and safe
    if (v.homeId) {
      const home = this.structures.find(
        (s) => s.id === v.homeId && s.shelterCapacity > 0 && (s.state === 'intact' || s.state === 'damaged')
      );
      if (home && this.nav.getHazardAt(home.centerX, home.centerZ) < 0.25) {
        return home;
      }
    }
    let best: StructureData | null = null;
    let bestDist = 9999;
    for (const s of this.structures) {
      if (s.shelterCapacity <= 0 || (s.state !== 'intact' && s.state !== 'damaged')) continue;
      if (this.nav.getHazardAt(s.centerX, s.centerZ) > 0.25) continue;
      const d = Math.hypot(s.centerX - v.x, s.centerZ - v.z);
      if (d < bestDist) {
        bestDist = d;
        best = s;
      }
    }
    return best;
  }

  private findNearestResourceVoxel(
    world: VoxelWorld,
    fromX: number,
    fromZ: number,
    kind: 'wood' | 'rubble'
  ): { x: number; z: number } | null {
    let best: { x: number; z: number } | null = null;
    let bestDist = 52;
    const step = 3;
    const minX = Math.max(3, Math.floor(fromX - 46));
    const maxX = Math.min(world.sizeX - 4, Math.ceil(fromX + 46));
    const minZ = Math.max(3, Math.floor(fromZ - 46));
    const maxZ = Math.min(world.sizeZ - 4, Math.ceil(fromZ + 46));

    for (let z = minZ; z <= maxZ; z += step) {
      for (let x = minX; x <= maxX; x += step) {
        if (this.nav.getHazardAt(x, z) > 0.25) continue;
        const topY = world.heightMap[z * world.sizeX + x];
        if (topY <= 3) continue;
        const m = world.getFast(x, topY - 1, z);
        const match =
          kind === 'wood'
            ? m === MaterialId.FOLIAGE || m === MaterialId.WOOD
            : m === MaterialId.RUBBLE;
        if (!match) continue;
        const d = Math.hypot(x - fromX, z - fromZ);
        if (d < bestDist) {
          bestDist = d;
          best = { x, z };
        }
      }
    }
    return best;
  }

  private harvestVoxelNearby(
    world: VoxelWorld,
    cx: number,
    cz: number,
    mats: MaterialId[]
  ): boolean {
    for (let r = 0; r <= 4; r++) {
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
      villagers: this.villagers.map((v) => ({
        ...v,
        path: v.path.slice(v.pathIndex),
        pathIndex: 0,
        appearance: { ...v.appearance },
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
    this.villagers = snap.villagers.map((v) => ({
      ...v,
      path: v.path.map((p) => ({ ...p })),
      appearance: { ...v.appearance },
    }));
    this.wildlife = snap.wildlife.map((w) => ({ ...w }));
    this.stocks = { ...snap.stocks };
    this.villageCenter = { ...snap.villageCenter };
    this.originalVillageCenter = { ...snap.originalVillageCenter };
    this.relocated = snap.relocated;
    this.abandonedLogged = snap.abandonedLogged;
    this.campCount = snap.campCount;
    this.initialPopulation = snap.initialPopulation;
    this.nav.sync(world, fluids, true);
  }
}
