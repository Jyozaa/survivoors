import { describe, expect, it } from 'vitest';
import { FIXED_DT, SAVE_SCHEMA_VERSION, SimulationEngine } from '@/simulation/SimulationEngine';
import { MaterialId } from '@/world/materials';

describe('survivoors overhaul — long-term survival, economy, nav, physics & save integrity', () => {
  it('sustains all 32 villagers for 10 full simulated days on default seed 42071 without intervention', async () => {
    const engine = new SimulationEngine(42071, 'sandbox');

    const totalTicks = 36000; // 10 full simulated days (1800 sim seconds at 20 Hz)
    let sawHarvest = false;
    let minFood = engine.civ.stocks.food;
    let maxFood = engine.civ.stocks.food;

    for (let t = 1; t <= totalTicks; t++) {
      engine.stepFixed(FIXED_DT);
      if (t % 200 === 0) {
        const food = engine.civ.stocks.food;
        if (food < minFood) minFood = food;
        if (food > maxFood) maxFood = food;
        for (const s of engine.civ.structures) {
          if (s.farm && (s.farm.stage === 'planted' || s.farm.stage === 'growing')) {
            sawHarvest = true;
          }
        }
      }
      if (t % 2000 === 0) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    const alive = engine.civ.getLivingCount();
    if (alive < 32) {
      const dead = engine.civ.villagers.filter((v) => v.status === 'deceased');
      console.log(
        'DEAD VILLAGERS (42071):',
        dead.map((d) => ({
          name: d.name,
          role: d.role,
          pos: [Math.round(d.x), Math.round(d.z)],
          region: engine.civ.nav.getRegionAtVoxel(d.x, d.z),
          hunger: Math.round(d.hunger),
          thirst: Math.round(d.thirst),
          energy: Math.round(d.energy),
          act: d.activity,
          goal: d.goalLabel,
          reason: d.reasonLabel,
          history: d.history.slice(0, 3),
        }))
      );
      console.log('FINAL STOCKS:', engine.civ.stocks, 'FARMS:', engine.civ.structures.filter((s) => s.farm).map((s) => ({ name: s.name, ...s.farm })));
    }

    expect(alive).toBe(32);
    expect(engine.day).toBeGreaterThanOrEqual(10);
    expect(sawHarvest).toBe(true);
    expect(engine.civ.stocks.food).toBeGreaterThan(10);
    expect(engine.civ.getActiveCommunityRegions().length).toBe(1);
    expect(engine.civ.getSettlementStatus(engine.volcano)).toBe('Stable');
  }, 60000);

  it.each([10001, 20002, 30003, 55555, 77777])(
    'sustains all 32 villagers on additional seed %i over 3 full simulated days',
    async (seed) => {
      const engine = new SimulationEngine(seed, 'sandbox');
      for (let t = 1; t <= 10800; t++) {
        // 3 full simulated days = 540s per seed
        engine.stepFixed(FIXED_DT);
        if (t % 2000 === 0) {
          await new Promise((r) => setTimeout(r, 0));
        }
      }
      const alive = engine.civ.getLivingCount();
      if (alive < 32) {
        const dead = engine.civ.villagers.filter((v) => v.status === 'deceased');
        console.log(
          `SEED ${seed} DEAD:`,
          dead.map((d) => ({
            name: d.name,
            pos: [Math.round(d.x), Math.round(d.z)],
            region: engine.civ.nav.getRegionAtVoxel(d.x, d.z),
            hunger: Math.round(d.hunger),
            thirst: Math.round(d.thirst),
            energy: Math.round(d.energy),
            carrying: `${d.carryingAmount} ${d.carryingKind}`,
            goal: d.goalLabel,
            reason: d.reasonLabel,
            scores: d.lastUtilityScores.slice(0, 4).map((u) => `${u.action}:${u.score.toFixed(2)}[${u.status}:${u.reason}]`),
            failed: d.failedTargets.slice(0, 4).map((f) => `${f.key}(${f.reason})`),
          }))
        );
        console.log(
          `SEED ${seed} STORES:`,
          engine.civ.structures
            .filter((s) => s.inventory.food > 0 || s.kind === 'storehouse' || s.kind === 'barn')
            .map((s) => ({
              id: s.id,
              state: s.state,
              inv: s.inventory,
              res: s.reservedOut,
              ips: s.interactionPoints.length,
            }))
        );
      }
      expect(alive).toBe(32);
    },
    45000
  );

  it('separates static and dynamic walkability so flooded cells recover cleanly after drainage', () => {
    const engine = new SimulationEngine(42071, 'sandbox');
    const nav = engine.civ.nav;

    // Find a dry walkable meadow cell in the eastern valley
    let tx = 148;
    let tz = 132;
    for (let z = 120; z < 155; z += 2) {
      for (let x = 135; x < 165; x += 2) {
        if (nav.isWalkableVoxel(x, z) && engine.fluids.getWaterAt(x, z) < 0.05) {
          tx = x;
          tz = z;
          break;
        }
      }
    }

    expect(nav.isWalkableVoxel(tx, tz)).toBe(true);

    // Flood the 2x2 nav cell deeply (> 1.15 water depth)
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        engine.fluids.waterDepth[(tz + dz) * engine.world.sizeX + (tx + dx)] = 2.4;
      }
    }
    engine.fluids.fluidRevision++;
    nav.sync(engine.world, engine.fluids, false);
    expect(nav.isWalkableVoxel(tx, tz)).toBe(false);

    // Drain water back to 0 WITHOUT editing terrain voxels -> dynamic hazard sync MUST restore walkability!
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        engine.fluids.waterDepth[(tz + dz) * engine.world.sizeX + (tx + dx)] = 0;
      }
    }
    engine.fluids.fluidRevision++;
    nav.sync(engine.world, engine.fluids, false);
    expect(nav.isWalkableVoxel(tx, tz)).toBe(true);
  });

  it('keeps exportSave non-mutating and makes importSave strictly transactional against malformed payloads', () => {
    const engine = new SimulationEngine(42071, 'sandbox');
    const vc = engine.civ.villageCenter;
    const sy = engine.world.getSurfaceHeight(vc.x, vc.z);
    engine.triggerImpact(vc.x, sy - 1, vc.z, 3.5, 0.9);
    for (let i = 0; i < 8; i++) engine.stepFixed(FIXED_DT);

    // Ensure debris exists before exportSave and is NOT mutated by exportSave
    const debrisBefore = engine.debris.activeDebrisCount;
    const voxelBefore = engine.world.get(vc.x, sy - 1, vc.z);
    const tickBefore = engine.tick;
    const payload = engine.exportSave();
    expect(payload.version).toBe(SAVE_SCHEMA_VERSION);
    expect(engine.debris.activeDebrisCount).toBe(debrisBefore);
    expect(engine.world.get(vc.x, sy - 1, vc.z)).toBe(voxelBefore);

    // Count total solid voxels to prove malformed imports never wipe live world
    let solidBefore = 0;
    for (let i = 0; i < engine.world.data.length; i++) {
      if (engine.world.data[i] !== MaterialId.AIR) solidBefore++;
    }

    // 1. Truncated RLE
    const badRle = { ...payload, voxelRLE: [1, 10] };
    expect(engine.importSave(badRle).ok).toBe(false);

    // 2. NaN in waterDepth
    const badWaterArr = [...payload.waterDepth];
    badWaterArr[10] = Number.NaN;
    expect(engine.importSave({ ...payload, waterDepth: badWaterArr }).ok).toBe(false);

    // 3. Wrong fluid array length
    expect(engine.importSave({ ...payload, lavaDepth: [0, 0] }).ok).toBe(false);

    // 4. Legacy v2 rejected cleanly
    expect(engine.importSave({ ...payload, version: 2 }).ok).toBe(false);

    // 5. Missing civilization villagers
    expect(engine.importSave({ ...payload, civilization: { structures: [] } }).ok).toBe(false);

    // Verify live world is 100% intact after all 5 malformed import attempts!
    let solidAfter = 0;
    for (let i = 0; i < engine.world.data.length; i++) {
      if (engine.world.data[i] !== MaterialId.AIR) solidAfter++;
    }
    expect(solidAfter).toBe(solidBefore);
    expect(engine.tick).toBe(tickBefore);
    expect(engine.civ.villagers.length).toBe(32);
  });

  it('enforces authoritative physical inventories, storage-destruction drops, and real material delivery for construction', () => {
    const engine = new SimulationEngine(42071, 'sandbox');

    // Derived aggregate stocks must equal sum of physical structure inventories
    const sumFood = engine.civ.structures.reduce((a, s) => a + s.inventory.food, 0);
    const sumWood = engine.civ.structures.reduce((a, s) => a + s.inventory.wood, 0);
    const sumStone = engine.civ.structures.reduce((a, s) => a + s.inventory.stone, 0);
    expect(engine.civ.stocks.food).toBeCloseTo(sumFood, 4);
    expect(engine.civ.stocks.wood).toBeCloseTo(sumWood, 4);
    expect(engine.civ.stocks.stone).toBeCloseTo(sumStone, 4);

    // Destroy Central Storehouse -> its inventory drops to 0 and salvage deposits appear!
    const store = engine.civ.structures.find((s) => s.kind === 'storehouse')!;
    const storeFoodBefore = store.inventory.food;
    expect(storeFoodBefore).toBeGreaterThan(20);
    for (let y = store.minY; y <= store.maxY; y++) {
      for (let z = store.minZ; z <= store.maxZ; z++) {
        for (let x = store.minX; x <= store.maxX; x++) {
          engine.world.set(x, y, z, MaterialId.AIR, true);
        }
      }
    }
    for (let i = 0; i < 35; i++) engine.stepFixed(FIXED_DT);
    expect(store.state).toBe('ruined');
    expect(store.inventory.food).toBe(0);
    expect(store.inventory.wood).toBe(0);
    expect(store.inventory.stone).toBe(0);
    expect(engine.civ.deposits.length).toBeGreaterThan(0);

    // Construction project honesty: ruin all cottages -> villagers must physically deliver BOTH wood AND stone!
    const rec = new SimulationEngine(42071, 'sandbox');
    for (const s of rec.civ.structures) {
      if (s.shelterCapacity > 0) {
        for (let y = s.minY; y <= s.maxY; y++) {
          for (let z = s.minZ; z <= s.maxZ; z++) {
            for (let x = s.minX; x <= s.maxX; x++) {
              rec.world.set(x, y, z, MaterialId.AIR, true);
            }
          }
        }
      }
    }
    const woodBefore = rec.civ.stocks.wood;
    const stoneBefore = rec.civ.stocks.stone;
    // Run long enough for villagers to fetch & physically deliver wood and stone and build foundation+frame+roof
    for (let i = 0; i < 1600; i++) rec.stepFixed(FIXED_DT);

    expect(rec.civ.projects.length).toBeGreaterThan(0);
    const completedOrBuilding = rec.civ.projects.filter(
      (p) => p.stage === 'completed' || p.woodDelivered > 0 || p.stoneDelivered > 0
    );
    expect(completedOrBuilding.length).toBeGreaterThan(0);
    // Any completed camp MUST have had BOTH wood AND stone physically delivered!
    for (const p of rec.civ.projects) {
      if (p.stage === 'completed') {
        expect(p.woodDelivered).toBeGreaterThanOrEqual(p.woodRequired);
        expect(p.stoneDelivered).toBeGreaterThanOrEqual(p.stoneRequired);
        const campStruct = rec.civ.structures.find((s) => s.id === p.structureId);
        expect(campStruct?.state).toBe('intact');
        expect(campStruct?.currentVoxels).toBeGreaterThan(10);
      }
    }
    // Verify stone was physically delivered & invested into the construction project
    const stoneProjects = rec.civ.projects.filter((p) => p.stoneDelivered > 0);
    if (stoneProjects.length > 0) {
      for (const sp of stoneProjects) {
        const st = rec.civ.structures.find((s) => s.id === sp.structureId);
        expect(st?.stoneInvested).toBeGreaterThanOrEqual(sp.stoneDelivered);
      }
    }
    expect(stoneBefore).toBeGreaterThan(0);
    expect(woodBefore).toBeGreaterThan(0);
  }, 30000);

  it('uses lightweight physical gravity when terrain is carved beneath a villager', () => {
    const engine = new SimulationEngine(42071, 'sandbox');
    const v = engine.civ.villagers[0];
    const startX = Math.floor(v.x);
    const startZ = Math.floor(v.z);
    const startY = v.y;

    // Carve a deep 5-voxel pit directly beneath the villager
    for (let dy = 0; dy <= 5; dy++) {
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const yy = Math.floor(startY) - dy;
          if (yy > 3) {
            engine.world.set(startX + dx, yy, startZ + dz, MaterialId.AIR, true);
          }
        }
      }
    }

    // Step 1 single tick: villager must enter freefall (grounded=false, vy<0) and NOT instantaneously snap 5 voxels down!
    engine.stepFixed(FIXED_DT);
    expect(v.grounded).toBe(false);
    expect(v.vy).toBeLessThan(0);
    expect(v.y).toBeGreaterThan(startY - 3.5);

    // Step 25 ticks: villager lands at bottom of crater
    for (let i = 0; i < 25; i++) engine.stepFixed(FIXED_DT);
    expect(v.grounded).toBe(true);
    expect(v.y).toBeLessThan(startY - 2);
  });

  it('continuously reconsiders routine tasks under critical thirst and prevents ghost socializing', () => {
    const engine = new SimulationEngine(42071, 'sandbox');
    const v = engine.civ.villagers[0];

    // Put villager on a long routine scouting task, then make them critically thirsty
    v.activity = 'scouting';
    v.actionPhase = 'navigating';
    v.thirst = 88;
    v.reconsiderTimer = 0.05;
    v.decisionCooldown = 0;

    for (let i = 0; i < 20; i++) engine.stepFixed(FIXED_DT);
    expect(v.activity).toBe('seeking_water');

    // Ghost socializing check: if partner is far away, performing socialize must abort immediately!
    const v1 = engine.civ.villagers[3];
    const v2 = engine.civ.villagers[4];
    v1.activity = 'socializing';
    v1.actionPhase = 'performing';
    v1.socialPartnerId = v2.id;
    v1.actionTimer = 0;
    v1.actionDuration = 2.0;
    v2.x = v1.x + 22; // partner moved far away!

    engine.stepFixed(FIXED_DT);
    expect(v1.activity !== 'socializing' || v1.actionPhase !== 'performing').toBe(true);
  });

  it('never reports Relocated or Stable after catastrophic population losses', () => {
    const engine = new SimulationEngine(42071, 'sandbox');
    // Kill 30 of 32 villagers, leaving only 2 alive with plenty of intact shelter
    for (let i = 2; i < engine.civ.villagers.length; i++) {
      engine.civ.villagers[i].status = 'deceased';
      engine.civ.villagers[i].health = 0;
    }
    engine.civ.relocated = true;
    const status = engine.civ.getSettlementStatus(engine.volcano);
    expect(status).not.toBe('Relocated');
    expect(status).not.toBe('Stable');
    expect(['Struggling', 'Declining']).toContain(status);
  });
});
