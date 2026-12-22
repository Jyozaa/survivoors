import { describe, expect, it } from 'vitest';
import { FIXED_DT, SimulationEngine } from '@/simulation/SimulationEngine';
import { MaterialId } from '@/world/materials';

describe('survivoors utility AI, action lifecycle & navigation regressions', () => {
  it('immediately interrupts farming/work upon danger and prevents remote task completion', () => {
    const engine = new SimulationEngine(42071, 'sandbox');
    const v = engine.civ.villagers[0];
    const foodBefore = engine.civ.stocks.food;

    // Place villager actively performing farming
    const farm = engine.civ.structures.find((s) => s.kind === 'farm')!;
    v.x = farm.centerX;
    v.z = farm.centerZ;
    v.targetX = farm.centerX;
    v.targetZ = farm.centerZ;
    v.targetStructureId = farm.id;
    v.activity = 'farming';
    v.actionPhase = 'performing';
    v.actionTimer = 0.25;

    // Inject immediate heat/lava threat right beside them
    engine.fluids.heatField[Math.floor(v.z) * engine.world.sizeX + Math.floor(v.x)] = 0.7;
    v.fear = 65;

    engine.stepFixed(FIXED_DT);

    // Action must be immediately interrupted — work timer cleared & no farming completion!
    const act: string = v.activity;
    expect(['startled', 'evacuating']).toContain(act);
    expect(v.actionTimer).toBe(0);
    expect(engine.civ.stocks.food).toBeLessThanOrEqual(foodBefore + 0.01);
  });

  it('never completes drinking or harvesting remotely when route is cancelled mid-travel', () => {
    const engine = new SimulationEngine(42071, 'sandbox');
    const v = engine.civ.villagers[1];

    // Put villager far from water in the dry SE meadow, navigating toward distant water
    const dryX = Math.round(engine.world.sizeX * 0.84);
    const dryZ = Math.round(engine.world.sizeZ * 0.72);
    v.x = dryX;
    v.z = dryZ;
    v.thirst = 85;
    v.activity = 'seeking_water';
    v.actionPhase = 'navigating';
    v.targetX = dryX - 30;
    v.targetZ = dryZ - 30;
    v.path = [{ x: dryX - 2, z: dryZ }];
    v.pathIndex = 0;
    v.actionTimer = 0;
    v.actionDuration = 1.5;

    // Step 10 ticks (still navigating / never reaches water) -> thirst must NOT decrease!
    for (let i = 0; i < 10; i++) {
      engine.stepFixed(FIXED_DT);
    }
    expect(v.thirst).toBeGreaterThanOrEqual(84);
  });

  it('finds long cross-island paths and distinguishes budget_exceeded from unreachable', () => {
    const engine = new SimulationEngine(42071, 'sandbox');
    const nav = engine.civ.nav;

    // Long cross-island path from SE village (~144, 130) to Northern Ridge (~104, 24)
    const longRes = nav.findPath(144, 130, 104, 24, { avoidHazard: true });
    expect(longRes.status).toBe('success');
    expect(longRes.path.length).toBeGreaterThan(25);

    // Same valid long path with artificially tiny budget must report budget_exceeded (NOT unreachable!)
    const tinyBudgetRes = nav.findPath(144, 130, 104, 24, { avoidHazard: true, maxExpanded: 10 });
    expect(tinyBudgetRes.status).toBe('budget_exceeded');

    // Carve an impassable deep moat isolating a tiny 4x4 island around (160, 160) -> must report unreachable!
    for (let z = 152; z <= 168; z++) {
      for (let x = 152; x <= 168; x++) {
        const ring = x <= 155 || x >= 165 || z <= 155 || z >= 165;
        if (ring) {
          engine.fluids.waterDepth[z * engine.world.sizeX + x] = 3.0;
        }
      }
    }
    nav.sync(engine.world, engine.fluids, true);

    const isolatedRes = nav.findPath(144, 130, 160, 160, { avoidHazard: true });
    expect(isolatedRes.status).toBe('unreachable');
  });

  it('strictly prevents diagonal corner cutting through blocked obstacle pinch', () => {
    const engine = new SimulationEngine(42071, 'sandbox');
    const nav = engine.civ.nav;

    // Clear a flat local test patch in the nav grid directly
    const cx = 70;
    const cz = 70;
    for (let dz = -3; dz <= 3; dz++) {
      for (let dx = -3; dx <= 3; dx++) {
        const idx = (cz + dz) * nav.width + (cx + dx);
        nav.walkable[idx] = 1;
        nav.elevation[idx] = 20;
        nav.hazard[idx] = 0;
        nav.cost[idx] = 1;
        nav.regionId[idx] = 999;
      }
    }
    // Block diagonal wall pinch: (cx+1, cz) and (cx, cz+1) are solid obstacles!
    nav.walkable[cz * nav.width + (cx + 1)] = 0;
    nav.walkable[(cz + 1) * nav.width + cx] = 0;

    // Path from (cx, cz) to (cx+1, cz+1) MUST route around, never step diagonally in 1 hop!
    const res = nav.findPath(cx * 2 + 1, cz * 2 + 1, (cx + 1) * 2 + 1, (cz + 1) * 2 + 1, { avoidHazard: true });
    expect(res.status).toBe('success');
    expect(res.path.length).toBeGreaterThan(2);
  });

  it('invalidates bridge crossing when bridge deck continuity is destroyed', () => {
    const engine = new SimulationEngine(42071, 'sandbox');
    const bridge = engine.civ.structures.find((s) => s.id === 'bldg-bridge-1')!;
    const midY = Math.round((bridge.minY + bridge.maxY) * 0.5);

    // Destroy central span of Old Mill Bridge
    engine.triggerImpact(bridge.centerX, midY, bridge.centerZ, 5.5, 1.0);
    for (let i = 0; i < 30; i++) engine.stepFixed(FIXED_DT);

    expect(bridge.state === 'damaged' || bridge.state === 'ruined').toBe(true);
    const [bnx, bnz] = engine.civ.nav.toNav(bridge.centerX, bridge.centerZ);
    expect(engine.civ.nav.isBridgeCell[bnz * engine.civ.nav.width + bnx]).toBe(0);
  });

  it('validates continuous movement so local avoidance cannot push villagers into lava or deep water', () => {
    const engine = new SimulationEngine(42071, 'sandbox');
    const nav = engine.civ.nav;
    const sx = 140;
    const sz = 130;

    // Inject lethal lava right next to (sx, sz)
    engine.fluids.injectLava(sx + 2, sz, 2.0, 1.0);
    nav.sync(engine.world, engine.fluids, true);

    expect(nav.validateContinuousStep(sx, sz, sx + 2, sz, engine.world, engine.fluids, false)).toBe(false);
    // Out-of-bounds edge is rejected
    expect(nav.validateContinuousStep(sx, sz, -2, sz, engine.world, engine.fluids, false)).toBe(false);
  });

  it('selects reachable alternative water source when closest cove is blocked', () => {
    const engine = new SimulationEngine(42071, 'sandbox');
    // Isolate a fake water puddle inside a lava ring right next to villager, leaving real lakes reachable
    const v = engine.civ.villagers[2];
    const px = Math.floor(v.x) + 4;
    const pz = Math.floor(v.z);
    engine.fluids.waterDepth[pz * engine.world.sizeX + px] = 1.0;
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        if (Math.abs(dx) === 2 || Math.abs(dz) === 2) {
          engine.fluids.injectLava(px + dx, pz + dz, 1.5, 1.0);
        }
      }
    }
    engine.civ.nav.sync(engine.world, engine.fluids, true);

    const candidates = engine.civ.nav.findWaterCandidates(v.x, v.z, 6);
    expect(candidates.length).toBeGreaterThan(0);
    // None of the returned reachable candidates should be inside the lava-ringed puddle!
    for (const c of candidates) {
      expect(Math.hypot(c.x - px, c.z - pz)).toBeGreaterThan(4);
    }
  });

  it('recovery establishes valid ConstructionProjects when cottages are ruined, and allows honest abandonment', () => {
    // Case 1: Ruin all cottages while leaving safe terrain & timber -> establishes ConstructionProject & camp voxels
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
    // Run 1200 ticks (60s) so villagers genuinely stake, fetch wood+stone, deliver, and construct real foundation/frame voxels
    for (let i = 0; i < 1200; i++) rec.stepFixed(FIXED_DT);
    expect(rec.civ.projects.length).toBeGreaterThan(0);
    const camp = rec.civ.structures.find((s) => s.kind === 'camp');
    expect(camp).toBeDefined();
    expect(camp!.currentVoxels).toBeGreaterThan(0);

    // Case 2: Unrecoverable lethal lava engulfing everyone -> Abandoned with zero magic respawning
    const doom = new SimulationEngine(42071, 'sandbox');
    for (const v of doom.civ.villagers) {
      doom.fluids.injectLava(Math.floor(v.x), Math.floor(v.z), 4.0, 1.0);
      v.health = 8;
    }
    for (let i = 0; i < 80; i++) doom.stepFixed(FIXED_DT);
    expect(doom.civ.getLivingCount()).toBe(0);
    expect(doom.civ.getSettlementStatus(doom.volcano)).toBe('Abandoned');

    for (let i = 0; i < 80; i++) doom.stepFixed(FIXED_DT);
    expect(doom.civ.getLivingCount()).toBe(0);
  });
});
