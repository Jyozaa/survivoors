import { CivilizationSystem, type CivilizationSnapshot } from '@/civilization/civilization';
import { EventBus } from '@/core/eventBus';
import { ChronicleJournal, formatSimTime } from '@/core/journal';
import { SeededRNG } from '@/core/rng';
import type { JournalEntry, SimSummary } from '@/core/types';
import { generateSleepingMountain, type GeneratedWorldResult } from '@/world/generator';
import { VoxelWorld } from '@/world/VoxelWorld';
import { DebrisSystem } from './debris';
import { applyCarveStroke, applyImpact, applyQuake, type DestructionResult } from './destruction';
import { FluidHeatSystem } from './fluids';
import { SupportSystem } from './support';
import { VolcanoController, type VolcanoSnapshot } from './volcano';

export const FIXED_DT = 1 / 20; // 20 Hz deterministic simulation step
export const DAY_DURATION_SECONDS = 180; // 3 minutes per simulated day at 1x speed
export const SAVE_SCHEMA_VERSION = 2;

export interface WorldSavePayload {
  version: number;
  savedAt: string;
  sizeX: number;
  sizeZ: number;
  sizeY: number;
  seed: number;
  rngState: number;
  tick: number;
  day: number;
  timeOfDay: number;
  voxelRLE: number[];
  waterDepth: number[];
  lavaDepth: number[];
  lavaTemp: number[];
  cooledAccum: number[];
  heatField: number[];
  wetness: number[];
  volcano: VolcanoSnapshot;
  civilization: CivilizationSnapshot;
  journal: JournalEntry[];
}

/**
 * Single authoritative simulation engine for survivoors.
 * Owns VoxelWorld, Fluids/Heat, Debris, Structural Support, Volcano, Civilization,
 * SeededRNG, EventBus, ChronicleJournal, and fixed-timestep clock.
 */
export class SimulationEngine {
  readonly world = new VoxelWorld();
  readonly fluids = new FluidHeatSystem();
  readonly debris = new DebrisSystem();
  readonly support = new SupportSystem();
  readonly volcano = new VolcanoController();
  readonly civ = new CivilizationSystem();
  readonly events = new EventBus();
  readonly journal = new ChronicleJournal();

  rng: SeededRNG;
  seed = 42071;

  tick = 0;
  day = 1;
  timeOfDay = 0.36; // Bright warm morning sunlight (~08:38)
  paused = false;
  speed = 1; // 0.25, 1, 2, 5, 10

  quakeCooldown = 0;
  private accumulator = 0;
  private activeRain: { x: number; z: number; radius: number } | null = null;
  private generatedMeta!: GeneratedWorldResult;

  /**Transient visual camera shake impulse (consumed by renderer only, never affects sim) */
  transientShake = 0;

  constructor(seed = 42071) {
    this.seed = seed;
    this.rng = new SeededRNG(seed);
    this.wireJournalListeners();
    this.reset(seed);
  }

  private wireJournalListeners(): void {
    // Keep navigation and fluid ground-height dirty regions synchronized incrementally!
    this.events.on('terrain_changed', ({ minX, minZ, maxX, maxZ }) => {
      this.civ.nav.markRegionDirty(minX, minZ, maxX, maxZ);
      this.fluids.markGroundDirty(minX, minZ, maxX, maxZ);
    });

    this.events.on('volcano_phase_changed', ({ to, intensity }) => {
      if (to === 'UNREST') {
        this.journal.record({
          tick: this.tick,
          day: this.day,
          timeOfDay: this.timeOfDay,
          type: 'volcano_unrest',
          title: 'Tremors beneath Sleeping Mountain',
          detail: `Steam and deep rumbling rise from the western crater (intensity ${Math.round(intensity * 100)}%).`,
          cause: 'player',
          worldX: this.volcano.craterX,
          worldZ: this.volcano.craterZ,
          minIntervalTicks: 40,
        });
      } else if (to === 'ERUPTING') {
        this.journal.record({
          tick: this.tick,
          day: this.day,
          timeOfDay: this.timeOfDay,
          type: 'volcano_erupting',
          title: 'Volcanic eruption began',
          detail: 'Glowing ejecta and molten lava spill over the crater rim into the valley.',
          cause: 'nature',
          worldX: this.volcano.craterX,
          worldZ: this.volcano.craterZ,
          minIntervalTicks: 40,
        });
      } else if (to === 'QUIESCENT') {
        this.journal.record({
          tick: this.tick,
          day: this.day,
          timeOfDay: this.timeOfDay,
          type: 'volcano_quiescent',
          title: 'Eruption subsided',
          detail: 'The crater falls quieter as lava cools into dark basalt across the changed terrain.',
          cause: 'nature',
          worldX: this.volcano.craterX,
          worldZ: this.volcano.craterZ,
          minIntervalTicks: 40,
        });
      }
    });

    this.events.on('quake_triggered', ({ x, z, collapsed }) => {
      if (collapsed > 0) {
        this.journal.record({
          tick: this.tick,
          day: this.day,
          timeOfDay: this.timeOfDay,
          type: 'quake',
          title: 'Localized ground tremor',
          detail: `A tremor shook the diorama, fracturing ${collapsed} micro-voxels and unstable spans.`,
          cause: 'player',
          worldX: x,
          worldZ: z,
          minIntervalTicks: 80,
        });
      }
    });

    this.events.on('river_diverted', ({ x, z }) => {
      this.journal.record({
        tick: this.tick,
        day: this.day,
        timeOfDay: this.timeOfDay,
        type: 'river_diverted',
        title: 'Water carved a new channel',
        detail: 'Altered terrain redirected surface water across formerly dry meadow ground.',
        cause: 'nature',
        worldX: x,
        worldZ: z,
        minIntervalTicks: 300,
      });
    });

    this.events.on('structure_damaged', ({ name, kind, state, x, z }) => {
      if (kind === 'bridge' && state === 'ruined') {
        this.journal.record({
          tick: this.tick,
          day: this.day,
          timeOfDay: this.timeOfDay,
          type: `bridge_lost_${name}`,
          title: `${name} collapsed`,
          detail: 'The crossing is no longer passable; villagers must seek alternate routes.',
          cause: 'nature',
          worldX: x,
          worldZ: z,
          minIntervalTicks: 240,
        });
      } else if (state === 'ruined' && kind !== 'farm') {
        this.journal.record({
          tick: this.tick,
          day: this.day,
          timeOfDay: this.timeOfDay,
          type: 'structure_ruined',
          title: `${name} was ruined`,
          detail: 'Structural loss reduced available shelter for the settlement.',
          cause: 'nature',
          worldX: x,
          worldZ: z,
          minIntervalTicks: 140,
        });
      }
    });

    this.events.on('camp_established', ({ x, z }) => {
      this.journal.record({
        tick: this.tick,
        day: this.day,
        timeOfDay: this.timeOfDay,
        type: 'camp_established',
        title: 'Emergency camp staked',
        detail: 'Survivors selected dry, reachable ground and began laying timber foundations.',
        cause: 'inhabitants',
        worldX: x,
        worldZ: z,
        minIntervalTicks: 180,
      });
    });

    this.events.on('shelter_built', ({ name, x, z }) => {
      this.journal.record({
        tick: this.tick,
        day: this.day,
        timeOfDay: this.timeOfDay,
        type: 'shelter_built',
        title: `${name} completed`,
        detail: 'Inhabitants finished building shelter from salvaged and gathered materials.',
        cause: 'inhabitants',
        worldX: x,
        worldZ: z,
        minIntervalTicks: 120,
      });
    });

    this.events.on('settlement_relocated', ({ x, z }) => {
      this.journal.record({
        tick: this.tick,
        day: this.day,
        timeOfDay: this.timeOfDay,
        type: 'settlement_relocated',
        title: 'Settlement relocated',
        detail: 'Inhabitants shifted their hearth to safer ground, leaving the old ruins behind.',
        cause: 'inhabitants',
        worldX: x,
        worldZ: z,
        minIntervalTicks: 600,
      });
    });

    this.events.on('settlement_abandoned', () => {
      this.journal.record({
        tick: this.tick,
        day: this.day,
        timeOfDay: this.timeOfDay,
        type: 'settlement_abandoned',
        title: 'The valley fell quiet',
        detail: 'No inhabitants remain. Wind, water, and stone continue without the village.',
        cause: 'inhabitants',
        minIntervalTicks: 99999,
      });
    });
  }

  reset(seed = this.seed): void {
    this.seed = seed;
    this.rng = new SeededRNG(seed);
    this.tick = 0;
    this.day = 1;
    this.timeOfDay = 0.36;
    this.accumulator = 0;
    this.quakeCooldown = 0;
    this.activeRain = null;
    this.transientShake = 0;

    this.debris.clear();
    this.support.clear();
    this.journal.clear();

    this.generatedMeta = generateSleepingMountain(this.world, seed);
    this.fluids.initFromGenerated(
      this.world,
      this.generatedMeta.initialWaterDepth,
      this.generatedMeta.springSource
    );
    this.volcano.init(this.generatedMeta.craterCenter);
    this.civ.init(
      this.world,
      this.fluids,
      this.generatedMeta.structures,
      this.generatedMeta.villageCenter,
      this.rng
    );

    this.journal.record({
      tick: 0,
      day: 1,
      timeOfDay: this.timeOfDay,
      type: 'world_start',
      title: 'Sleeping Mountain at peace',
      detail: `${this.civ.initialPopulation} villagers tend cottages, farms, and bridges across the valley beneath a quiet western crater.`,
      cause: 'nature',
      worldX: this.generatedMeta.villageCenter.x,
      worldZ: this.generatedMeta.villageCenter.z,
      minIntervalTicks: 0,
    });

    this.events.emit('world_reset', { seed });
  }

  getGeneratedMeta(): GeneratedWorldResult {
    return this.generatedMeta;
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
  }

  setSpeed(speed: number): void {
    this.speed = Math.max(0.25, Math.min(10, speed));
  }

  setRainActive(target: { x: number; z: number; radius: number } | null): void {
    const wasActive = this.activeRain !== null;
    this.activeRain = target;
    if (target) {
      this.events.emit('rain_active', { x: target.x, z: target.z, radius: target.radius, active: true });
    } else if (wasActive) {
      this.events.emit('rain_active', { x: 0, z: 0, radius: 0, active: false });
    }
  }

  getActiveRain(): { x: number; z: number; radius: number } | null {
    return this.activeRain;
  }

  /**
   * Frame advance with strict delta clamping and bounded catch-up ticks
   * so resuming an inactive tab never causes a runaway simulation explosion.
   */
  advanceFrame(realDtSeconds: number): number {
    this.transientShake = Math.max(0, this.transientShake - realDtSeconds * 2.2);
    if (this.paused) return 0;

    const clampedRealDt = Math.min(0.1, Math.max(0, realDtSeconds));
    this.accumulator += clampedRealDt * this.speed;

    // Max ticks per render frame keeps high speeds responsive without freezing UI
    const maxTicks = this.speed >= 5 ? 8 : 4;
    let steps = 0;

    while (this.accumulator >= FIXED_DT && steps < maxTicks) {
      this.stepFixed(FIXED_DT);
      this.accumulator -= FIXED_DT;
      steps++;
    }

    // Discard excess backlog if we hit the catch-up cap
    if (this.accumulator > FIXED_DT * maxTicks) {
      this.accumulator = 0;
    }

    return steps;
  }

  /** Single deterministic simulation tick (used both in runtime & unit tests) */
  stepFixed(dt = FIXED_DT): void {
    this.tick++;

    // Advance day & time of day
    this.timeOfDay += dt / DAY_DURATION_SECONDS;
    if (this.timeOfDay >= 1) {
      this.timeOfDay -= 1;
      this.day++;
    }

    if (this.quakeCooldown > 0) {
      this.quakeCooldown = Math.max(0, this.quakeCooldown - dt);
    }

    // Active rain source
    if (this.activeRain) {
      this.fluids.applyRain(
        this.world,
        this.debris,
        this.rng,
        this.activeRain.x,
        this.activeRain.z,
        this.activeRain.radius,
        dt
      );
    }

    // Step volcano lifecycle
    this.volcano.step(dt, this.world, this.fluids, this.debris, this.support, this.events, this.rng);

    // Step bounded structural support collapses
    this.support.step(this.world, this.debris, this.events, this.rng, 2);

    // Step colliding micro-voxel debris & visual particles
    this.debris.step(dt, this.world, this.events, this.rng, (bx, by, bz) => {
      this.volcano.handleBombImpact(
        bx,
        by,
        bz,
        this.world,
        this.fluids,
        this.debris,
        this.support,
        this.events,
        this.rng
      );
      this.civ.notifyLocalDisturbance(bx, bz, 22, this.tick, 55);
      this.transientShake = Math.min(1, this.transientShake + 0.25);
    });

    // Step surface water, lava, heat, and cooling deposits
    this.fluids.step(dt, this.world, this.debris, this.events, this.rng);

    // Step autonomous villagers & wildlife
    this.civ.step(dt, this.tick, this.timeOfDay, this.world, this.fluids, this.volcano, this.events, this.rng);
  }

  // --- Player Tool Actions ---

  triggerImpact(x: number, y: number, z: number, radius: number, strength: number): DestructionResult {
    const res = applyImpact(
      this.world,
      this.debris,
      this.support,
      this.events,
      this.rng,
      x,
      y,
      z,
      radius,
      strength,
      'player'
    );
    if (res.removedCount > 0) {
      this.transientShake = Math.min(1, this.transientShake + 0.22 + strength * 0.35);
      this.civ.notifyLocalDisturbance(x, z, radius * 3.8 + 8, this.tick, 45 * strength + 15);
    }
    return res;
  }

  triggerCarve(
    from: { x: number; y: number; z: number },
    to: { x: number; y: number; z: number },
    radius: number,
    strength: number
  ): DestructionResult {
    const res = applyCarveStroke(
      this.world,
      this.debris,
      this.support,
      this.events,
      this.rng,
      from,
      to,
      radius,
      strength
    );
    if (res.removedCount > 0) {
      this.civ.notifyLocalDisturbance(to.x, to.z, radius * 2.5 + 6, this.tick, 22);
    }
    return res;
  }

  triggerQuake(x: number, z: number, radius: number, intensity: number): number {
    if (this.quakeCooldown > 0) return 0;
    this.quakeCooldown = 4.5;
    const fractured = applyQuake(
      this.world,
      this.debris,
      this.support,
      this.events,
      this.rng,
      x,
      z,
      radius,
      intensity
    );
    this.transientShake = Math.min(1, 0.45 + intensity * 0.55);
    this.civ.notifyLocalDisturbance(x, z, radius * 2.2 + 16, this.tick, 68 * intensity);
    return fractured;
  }

  triggerVolcano(intensity?: number): boolean {
    const ok = this.volcano.triggerEruption(this.events, intensity);
    if (ok) {
      this.civ.notifyLocalDisturbance(this.volcano.craterX, this.volcano.craterZ, 44, this.tick, 40);
    }
    return ok;
  }

  touchWater(x: number, z: number): void {
    const wy = this.fluids.groundY[Math.max(0, Math.min(this.world.sizeZ - 1, Math.floor(z))) * this.world.sizeX + Math.max(0, Math.min(this.world.sizeX - 1, Math.floor(x)))] + this.fluids.getWaterAt(x, z);
    this.debris.addRipple(x, wy + 0.08, z, 4.2, 1.35);
    this.events.emit('water_ripple', { x, y: wy, z, strength: 1.0 });
  }

  getSummary(fps = 60): SimSummary {
    const vol = this.volcano.getSummary();
    const weather: SimSummary['weather'] =
      vol.phase === 'ERUPTING'
        ? 'Ashfall'
        : this.activeRain
        ? 'Raining'
        : vol.phase === 'UNREST' || vol.phase === 'FLOWING'
        ? 'Overcast'
        : 'Clear';

    const buildings = this.civ.structures.filter((s) => s.shelterCapacity > 0);
    const intactBuildings = buildings.filter((s) => s.state === 'intact').length;

    return {
      tick: this.tick,
      day: this.day,
      timeOfDay: this.timeOfDay,
      timeString: formatSimTime(this.timeOfDay),
      paused: this.paused,
      speed: this.speed,
      volcano: vol,
      populationAlive: this.civ.getLivingCount(),
      populationInitial: this.civ.initialPopulation,
      populationDeceased: this.civ.getDeceasedCount(),
      wildlifeAlive: this.civ.wildlife.filter((w) => w.alive).length,
      shelterCapacity: this.civ.getTotalShelterCapacity(),
      intactBuildings,
      totalBuildings: buildings.length,
      activeProjects: this.civ.projects.filter((p) => p.active).length,
      settlementStatus: this.civ.getSettlementStatus(this.volcano),
      stocks: { ...this.civ.stocks },
      weather,
      activeDebrisCount: this.debris.activeDebrisCount,
      quakeCooldown: this.quakeCooldown,
      fps,
      worldDims: { x: this.world.sizeX, z: this.world.sizeZ, y: this.world.sizeY },
    };
  }

  /** Serialize full authoritative world state (conservatively settles active debris) */
  exportSave(): WorldSavePayload {
    this.debris.settlePendingForSave(this.world);
    this.fluids.syncGroundHeight(this.world, true);

    return {
      version: SAVE_SCHEMA_VERSION,
      savedAt: new Date().toISOString(),
      sizeX: this.world.sizeX,
      sizeZ: this.world.sizeZ,
      sizeY: this.world.sizeY,
      seed: this.seed,
      rngState: this.rng.getState(),
      tick: this.tick,
      day: this.day,
      timeOfDay: this.timeOfDay,
      voxelRLE: this.world.encodeRLE(),
      waterDepth: Array.from(this.fluids.waterDepth, (v) => Math.round(v * 1000) / 1000),
      lavaDepth: Array.from(this.fluids.lavaDepth, (v) => Math.round(v * 1000) / 1000),
      lavaTemp: Array.from(this.fluids.lavaTemp, (v) => Math.round(v * 1000) / 1000),
      cooledAccum: Array.from(this.fluids.cooledAccum, (v) => Math.round(v * 1000) / 1000),
      heatField: Array.from(this.fluids.heatField, (v) => Math.round(v * 1000) / 1000),
      wetness: Array.from(this.fluids.wetness, (v) => Math.round(v * 1000) / 1000),
      volcano: this.volcano.serialize(),
      civilization: this.civ.serialize(),
      journal: this.journal.serialize(),
    };
  }

  /** Validate and restore full authoritative world state */
  importSave(payload: unknown): { ok: true } | { ok: false; error: string } {
    if (!payload || typeof payload !== 'object') {
      return { ok: false, error: 'Save file is empty or malformed.' };
    }
    const p = payload as Partial<WorldSavePayload>;
    if (p.version === 1) {
      return {
        ok: false,
        error:
          'Legacy rectangular world save (v1) detected. The expanded 192×192 square island requires a new world; your legacy save has been preserved untouched.',
      };
    }
    if (p.version !== SAVE_SCHEMA_VERSION) {
      return {
        ok: false,
        error: `Unsupported save version (${String(p.version)}). Expected version ${SAVE_SCHEMA_VERSION}.`,
      };
    }
    if (p.sizeX !== this.world.sizeX || p.sizeZ !== this.world.sizeZ || p.sizeY !== this.world.sizeY) {
      return {
        ok: false,
        error: `Save dimensions (${p.sizeX}×${p.sizeZ}×${p.sizeY}) do not match current world (${this.world.sizeX}×${this.world.sizeZ}×${this.world.sizeY}).`,
      };
    }
    if (
      !Array.isArray(p.voxelRLE) ||
      !Array.isArray(p.waterDepth) ||
      p.waterDepth.length !== this.fluids.cellCount ||
      !p.volcano ||
      !p.civilization
    ) {
      return { ok: false, error: 'Save data is missing required world arrays or entity state.' };
    }

    this.debris.clear();
    this.support.clear();
    this.activeRain = null;
    this.seed = typeof p.seed === 'number' ? p.seed : 42071;
    this.rng = new SeededRNG(this.seed);
    if (typeof p.rngState === 'number') this.rng.setState(p.rngState);
    this.tick = typeof p.tick === 'number' ? p.tick : 0;
    this.day = typeof p.day === 'number' ? p.day : 1;
    this.timeOfDay = typeof p.timeOfDay === 'number' ? p.timeOfDay : 0.36;

    this.world.decodeRLE(p.voxelRLE);
    this.fluids.waterDepth.set(p.waterDepth);
    if (Array.isArray(p.lavaDepth) && p.lavaDepth.length === this.fluids.cellCount) {
      this.fluids.lavaDepth.set(p.lavaDepth);
    }
    if (Array.isArray(p.lavaTemp) && p.lavaTemp.length === this.fluids.cellCount) {
      this.fluids.lavaTemp.set(p.lavaTemp);
    }
    if (Array.isArray(p.cooledAccum) && p.cooledAccum.length === this.fluids.cellCount) {
      this.fluids.cooledAccum.set(p.cooledAccum);
    }
    if (Array.isArray(p.heatField) && p.heatField.length === this.fluids.cellCount) {
      this.fluids.heatField.set(p.heatField);
    }
    if (Array.isArray(p.wetness) && p.wetness.length === this.fluids.cellCount) {
      this.fluids.wetness.set(p.wetness);
    }
    this.fluids.syncGroundHeight(this.world, true);

    this.volcano.restore(p.volcano);
    this.civ.restore(p.civilization, this.world, this.fluids);
    if (Array.isArray(p.journal)) {
      this.journal.restore(p.journal);
    }

    this.events.emit('world_loaded', { tick: this.tick });
    return { ok: true };
  }
}
