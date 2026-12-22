import { describe, expect, it } from 'vitest';
import { computeLifeStage } from '@/civilization/demographics';
import { evaluateTechStatus, TECH_BY_ID } from '@/civilization/technology';
import { FIXED_DT, SAVE_SCHEMA_VERSION, SimulationEngine } from '@/simulation/SimulationEngine';
import { MaterialId } from '@/world/materials';

describe('survivoors — The Evolution of Civilization (The First Ten Campaign)', () => {
  it('initializes The First Ten campaign with 10 founders (5M/5F), primitive hearth, wild berries, fords, and mineral veins', () => {
    const engine = new SimulationEngine(42071); // default is 'campaign'
    const summary = engine.getSummary();

    expect(summary.scenarioMode).toBe('campaign');
    expect(summary.campaignState).toBe('intro');
    expect(summary.era).toBe('founding');
    expect(summary.eraIndex).toBe(1);
    expect(summary.year).toBe(1);
    expect(engine.world.sizeX).toBe(192);
    expect(engine.world.sizeZ).toBe(192);

    // Exactly 10 persistent founders: 5 male, 5 female, varied adult ages
    expect(engine.civ.villagers.length).toBe(10);
    const males = engine.civ.villagers.filter((v) => v.sex === 'male');
    const females = engine.civ.villagers.filter((v) => v.sex === 'female');
    expect(males.length).toBe(5);
    expect(females.length).toBe(5);
    const uniqueNames = new Set(engine.civ.villagers.map((v) => v.name));
    expect(uniqueNames.size).toBe(10);
    for (const v of engine.civ.villagers) {
      expect(v.isFounder).toBe(true);
      expect(v.generation).toBe(0);
      expect(v.lifeStage).toBe('adult');
      expect(engine.civ.ancestryArchive.has(v.id)).toBe(true);
    }

    // Only 1 primitive Founders' Hearth camp — NO pre-built cottages, farms, or bridges!
    expect(engine.civ.structures.length).toBe(1);
    expect(engine.civ.structures[0].kind).toBe('camp');
    expect(engine.civ.structures.filter((s) => s.kind === 'cottage').length).toBe(0);
    expect(engine.civ.structures.filter((s) => s.kind === 'farm').length).toBe(0);
    expect(engine.civ.structures.filter((s) => s.kind === 'bridge').length).toBe(0);

    // Scan world for genuine wild berry bushes and mineral deposits (clay, copper, iron, coal)
    let berries = 0;
    let clay = 0;
    let copper = 0;
    let iron = 0;
    let coal = 0;
    const data = engine.world.data;
    for (let i = 0; i < data.length; i++) {
      const m = data[i];
      if (m === MaterialId.BERRY_BUSH) berries++;
      else if (m === MaterialId.CLAY) clay++;
      else if (m === MaterialId.COPPER_ORE) copper++;
      else if (m === MaterialId.IRON_ORE) iron++;
      else if (m === MaterialId.COAL) coal++;
    }
    expect(berries).toBeGreaterThan(20);
    expect(clay).toBeGreaterThan(50);
    expect(copper).toBeGreaterThan(40);
    expect(iron).toBeGreaterThan(40);
    expect(coal).toBeGreaterThan(40);

    // Shallow river fords connect eastern founding valley to western forest even without bridges!
    expect(engine.civ.nav.areVoxelsConnected(134, 124, 48, 120)).toBe(true);
  });

  it('sustains The First Ten autonomously across early years: foraging, households, first births, huts, and discovering agriculture', async () => {
    const engine = new SimulationEngine(42071, 'campaign');
    engine.civ.dismissIntro();

    // Advance 8,000 ticks (400 sim-seconds ≈ 13.3 historical years) without player intervention
    for (let t = 1; t <= 8000; t++) {
      engine.stepFixed(FIXED_DT);
      if (t % 2000 === 0) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    expect(engine.civ.year).toBeGreaterThanOrEqual(13);
    expect(engine.civ.getLivingCount()).toBeGreaterThanOrEqual(10);
    expect(engine.civ.households.length).toBeGreaterThanOrEqual(3);
    expect(engine.civ.birthsTotal).toBeGreaterThanOrEqual(2);
    expect(engine.civ.maxGeneration).toBeGreaterThanOrEqual(1);

    // Founders autonomously planned & constructed additional structures beyond the initial hearth
    expect(engine.civ.structures.length).toBeGreaterThan(1);

    // Discovered early technologies through survival/foraging/woodworking knowledge
    expect(engine.civ.discoveredTechs.has('foraging_lore') || engine.civ.discoveredTechs.has('woodworking')).toBe(true);

    // Verify children never perform heavy adult mining/building roles
    for (const v of engine.civ.villagers) {
      if (v.status === 'alive' && (v.lifeStage === 'infant' || v.lifeStage === 'child')) {
        expect(v.role).toBe('child_dependent');
        expect(['building', 'mining_ore', 'mining_fuel']).not.toContain(v.activity);
      }
    }
  }, 45000);

  it('recovers demographically from a Two-Survivor bottleneck (1M + 1F) and preserves full family tree archive', async () => {
    const engine = new SimulationEngine(42071, 'campaign');
    engine.autonomousEventsEnabled = false; // test pure demographic recovery deterministically
    engine.devReduceToTwoSurvivors();

    expect(engine.civ.getLivingCount()).toBe(2);
    expect(engine.civ.deathsTotal).toBe(8);

    // Deceased founders remain permanently preserved in ancestryArchive
    expect(engine.civ.ancestryArchive.size).toBe(10);

    // Advance ~12 historical years (7,200 ticks = 360s) so the 2 survivors pair and raise children
    for (let t = 1; t <= 7200; t++) {
      engine.stepFixed(FIXED_DT);
      if (t % 2000 === 0) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    expect(engine.civ.households.length).toBeGreaterThanOrEqual(1);
    expect(engine.civ.birthsTotal).toBeGreaterThanOrEqual(1);
    expect(engine.civ.getLivingCount()).toBeGreaterThan(2);
    expect(engine.civ.maxGeneration).toBeGreaterThanOrEqual(1);

    // Verify newborn child links back to both surviving founders in ancestryArchive
    const gen1 = engine.civ.villagers.find((v) => v.generation === 1);
    expect(gen1).toBeDefined();
    expect(gen1!.motherId).not.toBeNull();
    expect(gen1!.fatherId).not.toBeNull();
    expect(gen1!.founderIds.length).toBe(2);
  }, 40000);

  it('never artificially spawns villagers when bottleneck is unviable (1 survivor) and reaches honest extinction on total loss', () => {
    const engine = new SimulationEngine(42071, 'campaign');
    engine.civ.dismissIntro();

    // Leave only 1 male survivor alive -> cannot reproduce!
    const survivors = engine.civ.villagers;
    for (let i = 1; i < survivors.length; i++) {
      survivors[i].status = 'deceased';
      survivors[i].health = 0;
    }
    expect(engine.civ.getLivingCount()).toBe(1);

    // Run 1,200 ticks (2 historical years): zero births, zero magic spawns
    for (let t = 0; t < 1200; t++) engine.stepFixed(FIXED_DT);
    expect(engine.civ.birthsTotal).toBe(0);
    expect(engine.civ.getLivingCount()).toBeLessThanOrEqual(1);

    // Lethal lava claims the final survivor -> honest campaign extinction!
    const lone = survivors[0];
    if (lone.status === 'alive') {
      engine.fluids.injectLava(Math.floor(lone.x), Math.floor(lone.z), 3.5, 1.0);
      lone.health = 4;
    }
    for (let t = 0; t < 80; t++) engine.stepFixed(FIXED_DT);

    expect(engine.civ.getLivingCount()).toBe(0);
    expect(engine.civ.campaignState).toBe('extinction');
    expect(engine.getSummary().settlementStatus).toBe('Abandoned');

    // Continued observation of abandoned world never respawns humans
    for (let t = 0; t < 200; t++) engine.stepFixed(FIXED_DT);
    expect(engine.civ.getLivingCount()).toBe(0);
  });

  it('enforces life-stage transitions, non-timer era advancement, and facility-loss tech degradation', () => {
    expect(computeLifeStage(1.0)).toBe('infant');
    expect(computeLifeStage(7.0)).toBe('child');
    expect(computeLifeStage(14.0)).toBe('adolescent');
    expect(computeLifeStage(30.0)).toBe('adult');
    expect(computeLifeStage(65.0)).toBe('elder');

    // Prove eras NEVER advance on a timer when prerequisites are missing!
    const engine = new SimulationEngine(42071, 'campaign');
    engine.civ.dismissIntro();
    engine.civ.yearFloat = 500; // jump clock to Year 500 without unlocking techs
    for (let i = 0; i < 40; i++) engine.stepFixed(FIXED_DT);
    expect(engine.civ.era).toBe('founding');

    // Operational facility degradation check:
    engine.devAdvanceToEra('modern');
    const elecTech = TECH_BY_ID.get('electricity')!;
    expect(
      evaluateTechStatus(elecTech, engine.civ.discoveredTechs, engine.civ.activeResearchId, engine.civ.structures)
    ).toBe('discovered');

    // Ruin all power plants & solar spires -> electricity tech reports 'degraded' (capacity lost, knowledge retained)
    for (const s of engine.civ.structures) {
      if (s.kind === 'power_plant' || s.kind === 'solar_spire') {
        s.state = 'ruined';
      }
    }
    expect(
      evaluateTechStatus(elecTech, engine.civ.discoveredTechs, engine.civ.activeResearchId, engine.civ.structures)
    ).toBe('degraded');
    expect(engine.civ.discoveredTechs.has('electricity')).toBe(true);
  });

  it('runs physical production chains, enforces electrical grid dependency, and keeps futuristic buildings micro-voxel destructible', () => {
    const engine = new SimulationEngine(42071, 'campaign');
    engine.autonomousEventsEnabled = false;
    engine.devAdvanceToEra('modern');

    const factory = engine.civ.structures.find((s) => s.kind === 'factory' && s.state === 'intact');
    const powerPlant = engine.civ.structures.find((s) => s.kind === 'power_plant' && s.state === 'intact');
    expect(factory).toBeDefined();
    expect(powerPlant).toBeDefined();

    // Ensure power grid powers the factory and allows electronics/machinery production
    engine.civ.recomputeInfrastructure();
    expect(engine.civ.infrastructure.powerProduced).toBeGreaterThan(0);

    const elecBefore = engine.civ.stocks.electronics + engine.civ.stocks.machinery;
    for (let i = 0; i < 320; i++) engine.stepFixed(FIXED_DT);
    const elecAfter = engine.civ.stocks.electronics + engine.civ.stocks.machinery;
    expect(elecAfter).toBeGreaterThan(elecBefore);

    // Destroy all power generators with real physical voxel removal -> power grid drops to 0 and factory unpowers!
    for (const p of engine.civ.projects) p.active = false;
    for (const gen of engine.civ.structures) {
      if (gen.powerOutput > 0) {
        for (let y = gen.minY; y <= gen.maxY; y++) {
          for (let z = gen.minZ; z <= gen.maxZ; z++) {
            for (let x = gen.minX; x <= gen.maxX; x++) {
              engine.world.set(x, y, z, MaterialId.AIR, true);
            }
          }
        }
      }
    }
    for (let i = 0; i < 30; i++) engine.stepFixed(FIXED_DT);
    expect(powerPlant!.state).toBe('ruined');
    expect(factory!.powered).toBe(false);

    // Advance to Age of Tomorrow and verify Arcology eco-tower is 100% physically destructible
    engine.devAdvanceToEra('tomorrow');
    const arcology = engine.civ.structures.find((s) => s.kind === 'arcology' && s.state === 'intact')!;
    expect(arcology).toBeDefined();
    const voxelsBefore = arcology.currentVoxels;
    const res = engine.triggerImpact(arcology.centerX, arcology.minY + 4, arcology.centerZ, 5.5, 1.0);
    expect(res.removedCount).toBeGreaterThan(15);
    for (let i = 0; i < 25; i++) engine.stepFixed(FIXED_DT);
    expect(arcology.currentVoxels).toBeLessThan(voxelsBefore);

    // Divine Terraform & Nurture tools modify authoritative voxels cleanly on open terrain
    let tx = 64;
    let tz = 152;
    while (tx < 150 && engine.world.getSurfaceHeight(tx, tz) > 28) tx += 4;
    const h0 = engine.world.getSurfaceHeight(tx, tz);
    const terra = engine.triggerTerraform(tx, tz, 4.0, 'raise', 0.8);
    expect(terra.changedCount).toBeGreaterThan(5);
    expect(engine.world.getSurfaceHeight(tx, tz)).toBeGreaterThan(h0);

    const polBefore = engine.civ.environment.pollution;
    engine.civ.environment.pollution = 40;
    engine.triggerNurture(tx, tz, 6.0);
    expect(engine.civ.environment.pollution).toBeLessThan(40);
    engine.civ.environment.pollution = polBefore;
  });

  it('achieves sustained Age of Tomorrow victory only after holding sustainability criteria and transitions to post-victory sandbox', async () => {
    const engine = new SimulationEngine(42071, 'campaign');
    engine.autonomousEventsEnabled = false;
    engine.devAdvanceToEra('tomorrow');

    // Remove dirty coal plant so power grid is >75% clean solar/arcology renewable energy
    for (const s of engine.civ.structures) {
      if (s.kind === 'power_plant') s.state = 'ruined';
    }
    engine.civ.environment.pollution = 4;
    engine.civ.environment.ecologicalHealth = 88;
    engine.civ.recomputeInfrastructure();

    // Single tick MUST NOT instantly grant victory (requires sustained historical years!)
    engine.stepFixed(FIXED_DT);
    expect(engine.civ.campaignState).not.toBe('victory');
    expect(engine.civ.victoryHoldYears).toBeGreaterThan(0);

    // Sustain flourishing Age of Tomorrow across 10+ historical years (6,400 ticks ≈ 320s ≈ 10.6 yrs)
    for (let i = 1; i <= 6400; i++) {
      engine.stepFixed(FIXED_DT);
      if (engine.civ.campaignState === 'victory') break;
      if (i % 2000 === 0) await new Promise((r) => setTimeout(r, 0));
    }

    expect(engine.civ.campaignState).toBe('victory');
    expect(engine.getSummary().settlementStatus).toBe('Golden Age');

    // Player can continue playing in Post-Victory Sandbox
    engine.civ.continuePostVictorySandbox();
    expect(engine.civ.campaignState).toBe('post_victory');
    engine.stepFixed(FIXED_DT);
    expect(engine.civ.campaignState).toBe('post_victory');
  }, 35000);

  it('roundtrips v4 generational saves with family trees, eras, techs, and inventories, and rejects legacy v3 saves cleanly', () => {
    const engine = new SimulationEngine(42071, 'campaign');
    engine.autonomousEventsEnabled = false;
    engine.devAdvanceToEra('industrial');
    for (let i = 0; i < 120; i++) engine.stepFixed(FIXED_DT);

    const expectedYear = engine.civ.year;
    const expectedPop = engine.civ.getLivingCount();
    const expectedTechs = engine.civ.discoveredTechs.size;
    const expectedArchiveSize = engine.civ.ancestryArchive.size;

    const payload = engine.exportSave();
    expect(payload.version).toBe(SAVE_SCHEMA_VERSION);
    expect(SAVE_SCHEMA_VERSION).toBe(4);

    // Reset to fresh seed & mode, then import v4 snapshot
    const restored = new SimulationEngine(99999, 'campaign');
    const res = restored.importSave(payload);
    expect(res.ok).toBe(true);
    expect(restored.civ.era).toBe('industrial');
    expect(restored.civ.year).toBe(expectedYear);
    expect(restored.civ.getLivingCount()).toBe(expectedPop);
    expect(restored.civ.discoveredTechs.size).toBe(expectedTechs);
    expect(restored.civ.ancestryArchive.size).toBe(expectedArchiveSize);

    // Legacy v3 rejected cleanly without corrupting live world
    const legacyV3 = restored.importSave({ ...payload, version: 3 });
    expect(legacyV3.ok).toBe(false);
    if (!legacyV3.ok) {
      expect(legacyV3.error).toContain('Legacy');
    }
    expect(restored.civ.era).toBe('industrial');
  });
});
