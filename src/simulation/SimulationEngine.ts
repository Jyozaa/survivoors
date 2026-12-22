import { CivilizationSystem, type CivilizationSnapshot, VICTORY_SUSTAIN_YEARS } from '@/civilization/civilization';
import { ERA_DEFS, ERA_ORDER, TECH_GRAPH } from '@/civilization/technology';
import { EventBus } from '@/core/eventBus';
import { ChronicleJournal, formatSimTime } from '@/core/journal';
import { SeededRNG } from '@/core/rng';
import type { EraId, JournalEntry, ScenarioMode, SimSummary } from '@/core/types';
import { generateSleepingMountain, type GeneratedWorldResult } from '@/world/generator';
import { VoxelWorld } from '@/world/VoxelWorld';
import { DebrisSystem } from './debris';
import {
  applyCarveStroke,
  applyImpact,
  applyNurture,
  applyQuake,
  applyTerraform,
  type DestructionResult,
  type NurtureResult,
  type TerraformResult,
} from './destruction';
import { FluidHeatSystem } from './fluids';
import { SupportSystem } from './support';
import { VolcanoController, type VolcanoSnapshot } from './volcano';

export const FIXED_DT = 1 / 20; // 20 Hz deterministic simulation step
export const DAY_DURATION_SECONDS = 60; // 60 sim-seconds per day at 1x speed
export const YEARS_PER_DAY = 2.0; // 1 historical year = 30 sim-seconds (1s/year at 30x Historical Acceleration!)
export const SAVE_SCHEMA_VERSION = 4;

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
 * Single authoritative simulation engine for survivoors — The Evolution of Civilization.
 * Coordinates VoxelWorld, Fluids/Heat, Debris, Structural Support, Volcano, Generational
 * Civilization, Autonomous World Events, Multi-Timescale Clock, and v4 Persistence.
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
  timeOfDay = 0.36; // Warm morning light (~08:38)
  paused = false;
  speed = 1; // 0.5, 1, 4, 12, 30

  autoSlowOnDisaster = true;
  autonomousEventsEnabled = true;
  selectedVillagerId: string | null = null;

  quakeCooldown = 0;
  private accumulator = 0;
  private activeRain: { x: number; z: number; radius: number } | null = null;
  private generatedMeta!: GeneratedWorldResult;

  /** Autonomous world event state */
  private nextEventCooldown = 95;
  private droughtTimer = 0;
  private diseaseTimer = 0;
  private stormRainTimer = 0;
  private stormRainTarget: { x: number; z: number; radius: number } | null = null;
  private loggedGenerations = new Set<number>();
  private loggedBuildingKinds = new Set<string>();

  /** Performance & effective-speed telemetry */
  effectiveSpeed = 1;
  lastSimTickMs = 0;
  private recentStepsWindow = 0;
  private recentRealTimeWindow = 0;

  /** Transient visual camera shake impulse (consumed by renderer only, never affects sim) */
  transientShake = 0;

  constructor(seed = 42071, mode: ScenarioMode = 'campaign') {
    this.seed = seed;
    this.rng = new SeededRNG(seed);
    this.wireJournalListeners();
    this.reset(seed, mode);
  }

  private maybeAutoSlow(reason: string): void {
    if (this.autoSlowOnDisaster && this.speed > 4) {
      const prev = this.speed;
      this.speed = 2;
      this.events.emit('auto_slow_triggered', {
        reason,
        previousSpeed: prev,
        newSpeed: 2,
      });
    }
  }

  private wireJournalListeners(): void {
    // Keep navigation and fluid ground-height dirty regions synchronized incrementally!
    this.events.on('terrain_changed', ({ minX, minZ, maxX, maxZ }) => {
      this.civ.nav.markRegionDirty(minX, minZ, maxX, maxZ);
      this.fluids.markGroundDirty(minX, minZ, maxX, maxZ);
    });

    this.events.on('volcano_phase_changed', ({ to, intensity }) => {
      if (to === 'UNREST') {
        this.maybeAutoSlow('Volcanic tremors');
        this.journal.record({
          tick: this.tick,
          day: this.day,
          year: this.civ.year,
          era: this.civ.era,
          category: 'disaster',
          timeOfDay: this.timeOfDay,
          type: 'volcano_unrest',
          title: 'Tremors beneath Sleeping Mountain',
          detail: `Steam and deep rumbling rise from the northwestern crater (intensity ${Math.round(intensity * 100)}%).`,
          cause: 'nature',
          worldX: this.volcano.craterX,
          worldZ: this.volcano.craterZ,
          minIntervalTicks: 40,
        });
      } else if (to === 'ERUPTING') {
        this.maybeAutoSlow('Volcanic eruption');
        this.journal.record({
          tick: this.tick,
          day: this.day,
          year: this.civ.year,
          era: this.civ.era,
          category: 'disaster',
          timeOfDay: this.timeOfDay,
          type: 'volcano_erupting',
          title: 'Volcanic eruption began',
          detail: 'Glowing ejecta and molten lava spill over the crater rim toward the river valley.',
          cause: 'nature',
          worldX: this.volcano.craterX,
          worldZ: this.volcano.craterZ,
          minIntervalTicks: 40,
        });
      } else if (to === 'QUIESCENT') {
        this.journal.record({
          tick: this.tick,
          day: this.day,
          year: this.civ.year,
          era: this.civ.era,
          category: 'disaster',
          timeOfDay: this.timeOfDay,
          type: 'volcano_quiescent',
          title: 'Eruption subsided',
          detail: 'The crater falls quieter as lava cools into dark basalt across the changed landscape.',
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
          year: this.civ.year,
          era: this.civ.era,
          category: 'disaster',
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
        year: this.civ.year,
        era: this.civ.era,
        category: 'disaster',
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

    this.events.on('structure_damaged', ({ name, kind, state, x, z, structureId }) => {
      if (kind === 'bridge' && state === 'ruined') {
        this.journal.record({
          tick: this.tick,
          day: this.day,
          year: this.civ.year,
          era: this.civ.era,
          category: 'disaster',
          timeOfDay: this.timeOfDay,
          type: `bridge_lost_${name}`,
          title: `${name} collapsed`,
          detail: 'The crossing is no longer passable; citizens must wade shallow fords or rebuild.',
          cause: 'nature',
          worldX: x,
          worldZ: z,
          structureId,
          minIntervalTicks: 240,
        });
      } else if (state === 'ruined' && kind !== 'farm') {
        this.journal.record({
          tick: this.tick,
          day: this.day,
          year: this.civ.year,
          era: this.civ.era,
          category: 'disaster',
          timeOfDay: this.timeOfDay,
          type: 'structure_ruined',
          title: `${name} was ruined`,
          detail: 'Structural collapse damaged shelter or civic infrastructure.',
          cause: 'nature',
          worldX: x,
          worldZ: z,
          structureId,
          minIntervalTicks: 120,
        });
      }
    });

    this.events.on('camp_established', ({ x, z, structureId }) => {
      this.journal.record({
        tick: this.tick,
        day: this.day,
        year: this.civ.year,
        era: this.civ.era,
        category: 'construction',
        timeOfDay: this.timeOfDay,
        type: 'camp_established',
        title: 'Primitive shelter staked',
        detail: 'Inhabitants selected dry, reachable ground and began laying timber frames.',
        cause: 'inhabitants',
        worldX: x,
        worldZ: z,
        structureId,
        minIntervalTicks: 180,
      });
    });

    this.events.on('shelter_built', ({ name, kind, x, z, structureId }) => {
      const firstOfKind = !this.loggedBuildingKinds.has(kind);
      this.loggedBuildingKinds.add(kind);
      this.journal.record({
        tick: this.tick,
        day: this.day,
        year: this.civ.year,
        era: this.civ.era,
        category: 'construction',
        timeOfDay: this.timeOfDay,
        type: firstOfKind ? `first_bldg_${kind}` : 'shelter_built',
        title: firstOfKind ? `First ${kind.replace(/_/g, ' ')}: ${name}` : `${name} completed`,
        detail: firstOfKind
          ? `A milestone in ${ERA_DEFS[this.civ.era].name}: citizens constructed ${name}.`
          : 'Citizens completed construction from gathered and processed materials.',
        cause: 'inhabitants',
        worldX: x,
        worldZ: z,
        structureId,
        minIntervalTicks: firstOfKind ? 0 : 160,
      });
    });

    this.events.on('first_household', ({ names, year, x, z }) => {
      this.journal.record({
        tick: this.tick,
        day: this.day,
        year,
        era: this.civ.era,
        category: 'society',
        timeOfDay: this.timeOfDay,
        type: 'first_household',
        title: 'First household formed',
        detail: `${names} established the settlement's first enduring family hearth.`,
        cause: 'inhabitants',
        worldX: x,
        worldZ: z,
        minIntervalTicks: 0,
      });
    });

    this.events.on('child_born', ({ childId, name, motherName, fatherName, generation, birthsTotal, wasBottleneck, year, x, z }) => {
      const isNewGen = generation >= 2 && !this.loggedGenerations.has(generation);
      if (isNewGen) this.loggedGenerations.add(generation);

      if (birthsTotal === 1 || wasBottleneck || isNewGen) {
        this.journal.record({
          tick: this.tick,
          day: this.day,
          year,
          era: this.civ.era,
          category: 'birth',
          timeOfDay: this.timeOfDay,
          type: birthsTotal === 1 ? 'first_child' : wasBottleneck ? `bottleneck_child_${birthsTotal}` : `gen_${generation}`,
          title:
            birthsTotal === 1
              ? `First child born: ${name}`
              : wasBottleneck
              ? `New hope after calamity: ${name}`
              : `Generation ${generation} begins (${name})`,
          detail: `${name} was born to ${motherName} and ${fatherName}, extending humanity's lineage.`,
          cause: 'inhabitants',
          worldX: x,
          worldZ: z,
          personIds: [childId],
          minIntervalTicks: 0,
        });
      }
    });

    this.events.on('villager_lost', ({ id, name, cause, age, isFounder, deathsTotal, livingRemaining, year, x, z }) => {
      if (isFounder || deathsTotal === 1 || (livingRemaining !== undefined && livingRemaining <= 4 && livingRemaining > 0)) {
        this.journal.record({
          tick: this.tick,
          day: this.day,
          year: year ?? this.civ.year,
          era: this.civ.era,
          category: 'death',
          timeOfDay: this.timeOfDay,
          type: isFounder ? `founder_lost_${id}` : `notable_death_${deathsTotal}`,
          title: isFounder ? `Founder ${name} passed away` : `${name} perished`,
          detail: `${name} died${age ? ` at age ${age}` : ''} (${cause}). ${livingRemaining ?? this.civ.getLivingCount()} living inhabitants remain.`,
          cause: cause === 'old age' ? 'inhabitants' : 'nature',
          worldX: x,
          worldZ: z,
          personIds: [id],
          minIntervalTicks: isFounder ? 0 : 80,
        });
      }
    });

    this.events.on('tech_discovered', ({ techId, name, era, year, description }) => {
      this.journal.record({
        tick: this.tick,
        day: this.day,
        year,
        era,
        category: 'discovery',
        timeOfDay: this.timeOfDay,
        type: `tech_${techId}`,
        title: `Discovery: ${name}`,
        detail: description,
        cause: 'inhabitants',
        worldX: this.civ.villageCenter.x,
        worldZ: this.civ.villageCenter.z,
        minIntervalTicks: 0,
      });
    });

    this.events.on('era_advanced', ({ era, eraName, roman, year, population }) => {
      this.journal.record({
        tick: this.tick,
        day: this.day,
        year,
        era,
        category: 'era',
        timeOfDay: this.timeOfDay,
        type: `era_${era}`,
        title: `${roman} — ${eraName}`,
        detail: `In Year ${year}, a community of ${population} citizens crossed into ${eraName}.`,
        cause: 'inhabitants',
        worldX: this.civ.villageCenter.x,
        worldZ: this.civ.villageCenter.z,
        minIntervalTicks: 0,
      });
    });

    this.events.on('population_milestone', ({ population, year, era }) => {
      this.journal.record({
        tick: this.tick,
        day: this.day,
        year,
        era,
        category: 'society',
        timeOfDay: this.timeOfDay,
        type: `pop_milestone_${population}`,
        title: `Population reached ${population}`,
        detail: `Generations of families expanded the civilization to ${population} living citizens.`,
        cause: 'inhabitants',
        worldX: this.civ.villageCenter.x,
        worldZ: this.civ.villageCenter.z,
        minIntervalTicks: 0,
      });
    });

    this.events.on('settlement_relocated', ({ x, z, year }) => {
      this.journal.record({
        tick: this.tick,
        day: this.day,
        year: year ?? this.civ.year,
        era: this.civ.era,
        category: 'society',
        timeOfDay: this.timeOfDay,
        type: 'settlement_relocated',
        title: 'Settlement relocated',
        detail: 'Survivors shifted their civic heart to safer ground, leaving old ruins to history.',
        cause: 'inhabitants',
        worldX: x,
        worldZ: z,
        minIntervalTicks: 600,
      });
    });

    this.events.on('campaign_victory', ({ year, population, generations }) => {
      this.maybeAutoSlow('The Age of Tomorrow achieved');
      this.journal.record({
        tick: this.tick,
        day: this.day,
        year,
        era: 'tomorrow',
        category: 'ending',
        timeOfDay: this.timeOfDay,
        type: 'campaign_victory',
        title: 'The Age of Tomorrow flourished',
        detail: `In Year ${year}, ${generations} generations after The First Ten, ${population} citizens achieved a self-sustaining, renewable civilization.`,
        cause: 'inhabitants',
        worldX: this.civ.villageCenter.x,
        worldZ: this.civ.villageCenter.z,
        minIntervalTicks: 0,
      });
    });

    this.events.on('settlement_abandoned', ({ year, peakPopulation }) => {
      this.maybeAutoSlow('Extinction of humanity');
      this.journal.record({
        tick: this.tick,
        day: this.day,
        year: year ?? this.civ.year,
        era: this.civ.era,
        category: 'ending',
        timeOfDay: this.timeOfDay,
        type: 'settlement_abandoned',
        title: 'The valley fell quiet',
        detail: `No humans remain (peak population ${peakPopulation ?? this.civ.populationPeak}). Wind, river, and stone endure alone.`,
        cause: 'inhabitants',
        minIntervalTicks: 0,
      });
    });

    this.events.on('autonomous_event', ({ kind, title, detail, isDisaster, x, z }) => {
      if (isDisaster) this.maybeAutoSlow(title);
      this.journal.record({
        tick: this.tick,
        day: this.day,
        year: this.civ.year,
        era: this.civ.era,
        category: isDisaster ? 'disaster' : 'society',
        timeOfDay: this.timeOfDay,
        type: `auto_${kind}`,
        title,
        detail,
        cause: 'nature',
        worldX: x,
        worldZ: z,
        minIntervalTicks: 120,
      });
    });
  }

  reset(seed = this.seed, mode: ScenarioMode = this.civ.scenarioMode): void {
    this.seed = seed;
    this.rng = new SeededRNG(seed);
    this.tick = 0;
    this.day = 1;
    this.timeOfDay = 0.36;
    this.accumulator = 0;
    this.quakeCooldown = 0;
    this.activeRain = null;
    this.transientShake = 0;

    this.nextEventCooldown = 95;
    this.droughtTimer = 0;
    this.diseaseTimer = 0;
    this.stormRainTimer = 0;
    this.stormRainTarget = null;
    this.loggedGenerations.clear();
    this.loggedBuildingKinds.clear();

    this.debris.clear();
    this.support.clear();
    this.journal.clear();

    this.generatedMeta = generateSleepingMountain(this.world, seed, mode);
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
      this.rng,
      mode,
      mode === 'campaign' ? 182 : 210
    );

    this.journal.record({
      tick: 0,
      day: 1,
      year: 1,
      era: this.civ.era,
      category: 'founding',
      timeOfDay: this.timeOfDay,
      type: 'world_start',
      title: mode === 'campaign' ? 'The First Ten awaken' : 'Sleeping Mountain at peace',
      detail:
        mode === 'campaign'
          ? 'Ten founders gather beside a single campfire beneath Sleeping Mountain, surrounded by wild forest, river fords, and untouched mineral seams.'
          : `${this.civ.initialPopulation} villagers tend cottages, farms, and bridges across the valley beneath a quiet northwestern crater.`,
      cause: 'nature',
      worldX: this.generatedMeta.villageCenter.x,
      worldZ: this.generatedMeta.villageCenter.z,
      minIntervalTicks: 0,
    });

    this.events.emit('world_reset', { seed, mode });
  }

  getGeneratedMeta(): GeneratedWorldResult {
    return this.generatedMeta;
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
  }

  setSpeed(speed: number): void {
    this.speed = Math.max(0.25, Math.min(30, speed));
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
    return this.activeRain ?? this.stormRainTarget;
  }

  getInterpolationAlpha(): number {
    return this.paused ? 1 : Math.max(0, Math.min(1, this.accumulator / FIXED_DT));
  }

  /**
   * Frame advance with multi-timescale support (up to 30x Historical Acceleration)
   * and a strict per-frame wall-clock budget (13.5 ms) so rendering & camera remain responsive!
   */
  advanceFrame(realDtSeconds: number): number {
    this.transientShake = Math.max(0, this.transientShake - realDtSeconds * 2.2);
    if (this.paused) {
      this.effectiveSpeed = 0;
      return 0;
    }

    const clampedRealDt = Math.min(0.1, Math.max(0, realDtSeconds));
    this.accumulator += clampedRealDt * this.speed;

    const maxTicks = this.speed >= 20 ? 32 : this.speed >= 10 ? 16 : this.speed >= 4 ? 8 : 4;
    let steps = 0;

    const tStart = typeof performance !== 'undefined' ? performance.now() : 0;
    while (this.accumulator >= FIXED_DT && steps < maxTicks) {
      this.stepFixed(FIXED_DT);
      this.accumulator -= FIXED_DT;
      steps++;
      if (steps >= 2 && typeof performance !== 'undefined' && performance.now() - tStart > 13.5) {
        break;
      }
    }
    if (steps > 0 && typeof performance !== 'undefined') {
      this.lastSimTickMs = (performance.now() - tStart) / steps;
    }

    if (this.accumulator > FIXED_DT * maxTicks) {
      this.accumulator = 0;
    }

    this.recentStepsWindow += steps;
    this.recentRealTimeWindow += clampedRealDt;
    if (this.recentRealTimeWindow >= 0.5) {
      this.effectiveSpeed = Math.round(((this.recentStepsWindow * FIXED_DT) / this.recentRealTimeWindow) * 10) / 10;
      this.recentStepsWindow = 0;
      this.recentRealTimeWindow = 0;
    }

    return steps;
  }

  /** Single deterministic simulation tick (used both in runtime & automated tests) */
  stepFixed(dt = FIXED_DT): void {
    this.tick++;

    const dayDelta = dt / DAY_DURATION_SECONDS;
    const yearsDelta = dayDelta * YEARS_PER_DAY;
    this.timeOfDay += dayDelta;
    if (this.timeOfDay >= 1) {
      this.timeOfDay -= 1;
      this.day++;
    }

    if (this.quakeCooldown > 0) {
      this.quakeCooldown = Math.max(0, this.quakeCooldown - dt);
    }

    // Autonomous world & societal events
    this.stepAutonomousEvents(dt);

    // Active rain source (player rain or natural monsoon storm)
    const rainSrc = this.activeRain ?? this.stormRainTarget;
    if (rainSrc) {
      this.fluids.applyRain(
        this.world,
        this.debris,
        this.rng,
        rainSrc.x,
        rainSrc.z,
        rainSrc.radius,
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
      this.civ.notifyLocalDisturbance(bx, bz, 24, this.tick, 55, 28, this.day);
      this.transientShake = Math.min(1, this.transientShake + 0.25);
    });

    // Step surface water, lava, heat, and cooling deposits
    this.fluids.step(dt, this.world, this.debris, this.events, this.rng);

    // Step autonomous civilization, demographics, research & infrastructure
    this.civ.step(
      dt,
      yearsDelta,
      this.tick,
      this.day,
      this.timeOfDay,
      this.world,
      this.fluids,
      this.volcano,
      this.events,
      this.rng,
      this.selectedVillagerId
    );
  }

  private stepAutonomousEvents(dt: number): void {
    if (this.droughtTimer > 0) {
      this.droughtTimer -= dt;
      if (this.droughtTimer <= 0) {
        this.civ.environment.droughtActive = false;
      }
    }
    if (this.diseaseTimer > 0) {
      this.diseaseTimer -= dt;
      if (this.diseaseTimer <= 0) {
        this.civ.environment.diseaseActive = false;
      }
    }
    if (this.stormRainTimer > 0) {
      this.stormRainTimer -= dt;
      if (this.stormRainTimer <= 0) {
        this.stormRainTarget = null;
      }
    }

    if (!this.autonomousEventsEnabled) return;
    if (this.civ.scenarioMode !== 'campaign') return;
    if (this.civ.campaignState === 'intro' || this.civ.campaignState === 'extinction') return;

    const alive = this.civ.getLivingCount();
    if (alive === 0) return;

    this.nextEventCooldown -= dt;
    if (this.nextEventCooldown > 0) return;
    this.nextEventCooldown = this.rng.range(90, 155); // ~3–5 historical years between events

    const year = this.civ.year;
    const roll = this.rng.next();

    // 1. Crowding / poor sanitation epidemic in mid-late settlements lacking healthcare
    if (
      year >= 22 &&
      alive >= 36 &&
      this.civ.infrastructure.healthcareCapacity < alive * 0.4 &&
      roll < 0.20
    ) {
      this.civ.environment.diseaseActive = true;
      this.diseaseTimer = 24;
      let infected = 0;
      for (const v of this.civ.villagers) {
        if (v.status === 'alive' && this.rng.chance(0.14) && infected < Math.max(3, Math.floor(alive * 0.14))) {
          v.diseased = true;
          infected++;
        }
      }
      this.events.emit('autonomous_event', {
        kind: 'epidemic',
        title: 'Crowding illness spread',
        detail: `${infected} citizens fell ill in dense quarters; clinics, clean water, and hospitals aid recovery.`,
        isDisaster: true,
        x: this.civ.villageCenter.x,
        z: this.civ.villageCenter.z,
      });
      return;
    }

    // 2. Rare natural volcanic awakening after civilization has had decades to grow
    if (year >= 36 && this.volcano.phase === 'DORMANT' && roll >= 0.20 && roll < 0.33) {
      const hasResilience = this.civ.discoveredTechs.has('resilient_architecture');
      const intensity = hasResilience ? 0.55 : this.rng.range(0.55, 0.78);
      if (this.volcano.triggerEruption(this.events, intensity)) {
        this.civ.notifyLocalDisturbance(this.volcano.craterX, this.volcano.craterZ, 54, this.tick, 40, 0, this.day);
      }
      return;
    }

    // 3. Dry spell / drought testing wells and granaries
    if (year >= 12 && !this.civ.environment.droughtActive && roll >= 0.33 && roll < 0.52) {
      this.civ.environment.droughtActive = true;
      this.droughtTimer = 26;
      this.events.emit('autonomous_event', {
        kind: 'drought',
        title: 'Dry season descended',
        detail: 'Rainfall faltered across the plains; unirrigated crops slow until wells or rain replenish moisture.',
        isDisaster: false,
        x: this.civ.villageCenter.x,
        z: this.civ.villageCenter.z,
      });
      return;
    }

    // 4. Monsoon cloudburst replenishing river and lake basins
    if (year >= 6 && roll >= 0.52 && roll < 0.72) {
      const rx = this.rng.range(72, 138);
      const rz = this.rng.range(64, 128);
      this.stormRainTarget = { x: rx, z: rz, radius: 13 };
      this.stormRainTimer = 11;
      this.civ.environment.droughtActive = false;
      this.events.emit('autonomous_event', {
        kind: 'monsoon',
        title: 'Monsoon rains swept the valley',
        detail: 'Heavy rain swelled the river watershed and nourished valley soils.',
        isDisaster: false,
        x: rx,
        z: rz,
      });
      return;
    }

    // 5. Natural foothill tremor
    if (year >= 20 && roll >= 0.72 && roll < 0.85) {
      const qx = this.rng.range(38, 92);
      const qz = this.rng.range(38, 96);
      const collapsed = applyQuake(this.world, this.debris, this.support, this.events, this.rng, qx, qz, 10, 0.42);
      this.transientShake = Math.min(1, this.transientShake + 0.35);
      this.events.emit('autonomous_event', {
        kind: 'tremor',
        title: 'Foothill tremor rumbled',
        detail: `Natural tectonic shifting loosened ${collapsed} mountain voxels along the northwestern ridge.`,
        isDisaster: collapsed > 25,
        x: qx,
        z: qz,
      });
      return;
    }

    // 6. Bountiful season / scholarly inspiration
    if (this.rng.chance(0.5)) {
      this.civ.environment.soilFertility = Math.min(100, this.civ.environment.soilFertility + 6);
      for (const s of this.civ.structures) {
        if (s.farm && (s.farm.stage === 'planted' || s.farm.stage === 'growing')) {
          s.farm.growthProgress = Math.min(1, s.farm.growthProgress + 0.35);
        }
      }
      this.events.emit('autonomous_event', {
        kind: 'bountiful_harvest',
        title: 'Warm growing season',
        detail: 'Mild sun and rich river silt accelerated crop growth across the settlement.',
        isDisaster: false,
        x: this.civ.villageCenter.x,
        z: this.civ.villageCenter.z,
      });
    } else {
      this.civ.knowledge.science += 10;
      this.civ.knowledge.engineering += 10;
      this.civ.knowledge.agriculture += 8;
      this.events.emit('autonomous_event', {
        kind: 'insight',
        title: 'Generational insight shared',
        detail: 'Elders and artisans passed down new observations around the community hearth.',
        isDisaster: false,
        x: this.civ.villageCenter.x,
        z: this.civ.villageCenter.z,
      });
    }
  }

  // --- Divine Tool Actions ---

  triggerTerraform(
    x: number,
    z: number,
    radius: number,
    mode: 'raise' | 'lower',
    strength = 0.7
  ): TerraformResult {
    return applyTerraform(
      this.world,
      this.debris,
      this.support,
      this.events,
      this.rng,
      x,
      z,
      radius,
      mode,
      strength
    );
  }

  triggerNurture(x: number, z: number, radius: number): NurtureResult {
    const res = applyNurture(this.world, this.fluids, this.debris, this.events, this.rng, x, z, radius);
    this.civ.environment.soilFertility = Math.min(100, this.civ.environment.soilFertility + 5);
    this.civ.environment.pollution = Math.max(0, this.civ.environment.pollution - 7);
    this.civ.environment.droughtActive = false;
    return res;
  }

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
      this.civ.notifyLocalDisturbance(x, z, radius * 3.8 + 8, this.tick, 45 * strength + 15, 36 * strength, this.day);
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
      this.civ.notifyLocalDisturbance(to.x, to.z, radius * 2.5 + 6, this.tick, 22, 0, this.day);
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
    this.civ.notifyLocalDisturbance(x, z, radius * 2.2 + 16, this.tick, 68 * intensity, 22 * intensity, this.day);
    return fractured;
  }

  triggerVolcano(intensity?: number): boolean {
    const ok = this.volcano.triggerEruption(this.events, intensity);
    if (ok) {
      this.civ.notifyLocalDisturbance(this.volcano.craterX, this.volcano.craterZ, 54, this.tick, 40, 0, this.day);
    }
    return ok;
  }

  touchWater(x: number, z: number): void {
    const wy =
      this.fluids.groundY[
        Math.max(0, Math.min(this.world.sizeZ - 1, Math.floor(z))) * this.world.sizeX +
          Math.max(0, Math.min(this.world.sizeX - 1, Math.floor(x)))
      ] + this.fluids.getWaterAt(x, z);
    this.debris.addRipple(x, wy + 0.08, z, 4.2, 1.35);
    this.events.emit('water_ripple', { x, y: wy, z, strength: 1.0 });
  }

  // --- Developer Scenario Helpers ([DEV] explicitly badged) ---

  devReduceToTwoSurvivors(): void {
    this.civ.devReduceToTwoSurvivors(this.day, this.events);
  }

  devAdvanceToEra(era: EraId): void {
    this.civ.devAdvanceToEra(era, this.world, this.fluids, this.rng, this.events);
    this.world.markAllDirty();
  }

  getSummary(fps = 60, frameTimeMsP95 = 16.6): SimSummary {
    const vol = this.volcano.getSummary();
    const weather: SimSummary['weather'] =
      vol.phase === 'ERUPTING'
        ? 'Ashfall'
        : this.activeRain || this.stormRainTarget
        ? 'Raining'
        : this.civ.environment.droughtActive
        ? 'Drought'
        : this.civ.environment.pollution > 58
        ? 'Smog'
        : vol.phase === 'UNREST' || vol.phase === 'FLOWING'
        ? 'Overcast'
        : 'Clear';

    const buildings = this.civ.structures.filter((s) => s.kind !== 'bridge' && s.kind !== 'farm');
    const intactBuildings = buildings.filter((s) => s.state === 'intact').length;
    const eraDef = ERA_DEFS[this.civ.era];
    const eraIndex = ERA_ORDER.indexOf(this.civ.era) + 1;
    const resProg = this.civ.getActiveResearchProgress();

    return {
      scenarioMode: this.civ.scenarioMode,
      campaignState: this.civ.campaignState,
      era: this.civ.era,
      eraName: eraDef.name,
      eraIndex,
      year: this.civ.year,
      tick: this.tick,
      day: this.day,
      timeOfDay: this.timeOfDay,
      timeString: formatSimTime(this.timeOfDay),
      paused: this.paused,
      speed: this.speed,
      effectiveSpeed: this.effectiveSpeed,
      volcano: vol,
      populationAlive: this.civ.getLivingCount(),
      populationInitial: this.civ.initialPopulation,
      populationPeak: this.civ.populationPeak,
      populationDeceased: this.civ.getDeceasedCount(),
      birthsTotal: this.civ.birthsTotal,
      deathsTotal: this.civ.deathsTotal,
      householdsCount: this.civ.households.length,
      maxGeneration: this.civ.maxGeneration,
      ageDistribution: this.civ.getAgeDistribution(),
      discoveredTechCount: this.civ.discoveredTechs.size,
      totalTechCount: TECH_GRAPH.length,
      activeResearchName: resProg.name,
      activeResearchProgress: resProg.progress,
      wildlifeAlive: this.civ.wildlife.filter((w) => w.alive).length,
      shelterCapacity: this.civ.getTotalShelterCapacity(),
      intactBuildings,
      totalBuildings: buildings.length,
      activeProjects: this.civ.projects.filter((p) => p.active).length,
      communityCount: this.civ.getActiveCommunityRegions().length,
      settlementStatus: this.civ.getSettlementStatus(this.volcano),
      stocks: this.civ.stocks,
      environment: { ...this.civ.environment },
      infrastructure: { ...this.civ.infrastructure },
      victoryHoldProgress: Math.min(1, this.civ.victoryHoldYears / VICTORY_SUSTAIN_YEARS),
      activeWarning: this.civ.getActiveWarning(),
      weather,
      activeDebrisCount: this.debris.activeDebrisCount,
      quakeCooldown: this.quakeCooldown,
      fps,
      frameTimeMsP95,
      simTickMs: Math.round(this.lastSimTickMs * 100) / 100,
      worldDims: { x: this.world.sizeX, z: this.world.sizeZ, y: this.world.sizeY },
    };
  }

  /**
   * Non-mutating authoritative snapshot export!
   */
  exportSave(): WorldSavePayload {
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

  /**
   * 100% Transactional save validation and restoration.
   * Validates schema, dimensions, RLE integrity & exact decoded length, all fluid arrays,
   * and entity records into staging buffers BEFORE modifying any live simulation state!
   */
  importSave(payload: unknown): { ok: true } | { ok: false; error: string } {
    if (!payload || typeof payload !== 'object') {
      return { ok: false, error: 'Save file is empty or malformed.' };
    }
    const p = payload as Partial<WorldSavePayload>;

    if (p.version === 1 || p.version === 2 || p.version === 3) {
      return {
        ok: false,
        error: `Legacy save format (v${p.version}) detected. This version uses the generational civilization format (v${SAVE_SCHEMA_VERSION}); your legacy save has been preserved untouched.`,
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
        error: `Save dimensions (${String(p.sizeX)}×${String(p.sizeZ)}×${String(p.sizeY)}) do not match current world (${this.world.sizeX}×${this.world.sizeZ}×${this.world.sizeY}).`,
      };
    }

    if (
      typeof p.seed !== 'number' ||
      !Number.isFinite(p.seed) ||
      typeof p.tick !== 'number' ||
      !Number.isFinite(p.tick) ||
      p.tick < 0 ||
      typeof p.day !== 'number' ||
      !Number.isFinite(p.day) ||
      p.day < 1 ||
      typeof p.timeOfDay !== 'number' ||
      !Number.isFinite(p.timeOfDay)
    ) {
      return { ok: false, error: 'Save header contains invalid clock or seed values.' };
    }

    if (!Array.isArray(p.voxelRLE) || p.voxelRLE.length === 0 || p.voxelRLE.length % 2 !== 0) {
      return { ok: false, error: 'Save voxel RLE stream is missing or misaligned.' };
    }
    const expectedVoxels = this.world.data.length;
    const stagedVoxels = new Uint8Array(expectedVoxels);
    let offset = 0;
    for (let i = 0; i < p.voxelRLE.length; i += 2) {
      const val = p.voxelRLE[i];
      const run = p.voxelRLE[i + 1];
      if (
        typeof val !== 'number' ||
        !Number.isInteger(val) ||
        val < 0 ||
        val > 255 ||
        typeof run !== 'number' ||
        !Number.isInteger(run) ||
        run <= 0 ||
        offset + run > expectedVoxels
      ) {
        return { ok: false, error: 'Save voxel RLE data is corrupted or out of bounds.' };
      }
      stagedVoxels.fill(val, offset, offset + run);
      offset += run;
    }
    if (offset !== expectedVoxels) {
      return {
        ok: false,
        error: `Save voxel RLE decoded to ${offset} cells (expected ${expectedVoxels}).`,
      };
    }

    const validateFloatArray = (arr: unknown): Float32Array | null => {
      if (!Array.isArray(arr) || arr.length !== this.fluids.cellCount) return null;
      const out = new Float32Array(this.fluids.cellCount);
      for (let i = 0; i < arr.length; i++) {
        const v = arr[i];
        if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return null;
        out[i] = v;
      }
      return out;
    };

    const stagedWater = validateFloatArray(p.waterDepth);
    const stagedLava = validateFloatArray(p.lavaDepth);
    const stagedLavaTemp = validateFloatArray(p.lavaTemp);
    const stagedCooled = validateFloatArray(p.cooledAccum);
    const stagedHeat = validateFloatArray(p.heatField);
    const stagedWet = validateFloatArray(p.wetness);

    if (!stagedWater || !stagedLava || !stagedLavaTemp || !stagedCooled || !stagedHeat || !stagedWet) {
      return { ok: false, error: 'Save fluid or heat arrays are missing, mismatched, or contain non-finite values.' };
    }

    if (
      !p.volcano ||
      typeof p.volcano !== 'object' ||
      typeof p.volcano.phase !== 'string' ||
      typeof p.volcano.intensity !== 'number' ||
      !Number.isFinite(p.volcano.intensity)
    ) {
      return { ok: false, error: 'Save volcano snapshot is malformed.' };
    }

    if (
      !p.civilization ||
      typeof p.civilization !== 'object' ||
      !Array.isArray(p.civilization.structures) ||
      !Array.isArray(p.civilization.villagers) ||
      !Array.isArray(p.civilization.wildlife)
    ) {
      return { ok: false, error: 'Save civilization records are missing or malformed.' };
    }

    for (const v of p.civilization.villagers) {
      if (
        !v ||
        typeof v !== 'object' ||
        typeof v.id !== 'string' ||
        typeof v.x !== 'number' ||
        !Number.isFinite(v.x) ||
        typeof v.z !== 'number' ||
        !Number.isFinite(v.z)
      ) {
        return { ok: false, error: 'Save contains a malformed villager record.' };
      }
    }

    // --- ALL VALIDATION SUCCEEDED: ATOMIC COMMIT TO LIVE ENGINE ---
    this.debris.clear();
    this.support.clear();
    this.activeRain = null;
    this.stormRainTarget = null;
    this.stormRainTimer = 0;
    this.seed = p.seed;
    this.rng = new SeededRNG(this.seed);
    if (typeof p.rngState === 'number' && Number.isFinite(p.rngState)) {
      this.rng.setState(p.rngState);
    }
    this.tick = p.tick;
    this.day = p.day;
    this.timeOfDay = p.timeOfDay;

    this.world.data.set(stagedVoxels);
    this.world.recomputeHeightMap();
    this.world.markAllDirty();

    this.fluids.waterDepth.set(stagedWater);
    this.fluids.lavaDepth.set(stagedLava);
    this.fluids.lavaTemp.set(stagedLavaTemp);
    this.fluids.cooledAccum.set(stagedCooled);
    this.fluids.heatField.set(stagedHeat);
    this.fluids.wetness.set(stagedWet);
    this.fluids.syncGroundHeight(this.world, true);
    this.fluids.fluidRevision++;

    this.volcano.restore(p.volcano);
    this.civ.restore(p.civilization, this.world, this.fluids);
    if (Array.isArray(p.journal)) {
      this.journal.restore(p.journal);
    }

    this.events.emit('world_loaded', { tick: this.tick });
    return { ok: true };
  }
}
