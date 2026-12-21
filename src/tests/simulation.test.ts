import { describe, expect, it } from 'vitest';
import { FIXED_DT, SimulationEngine } from '@/simulation/SimulationEngine';
import { MaterialId } from '@/world/materials';
import { CHUNK_SIZE, CHUNKS_X } from '@/world/VoxelWorld';

describe('survivoors simulation engine', () => {
  it('generates deterministic identical Sleeping Mountain baseline from same seed', () => {
    const a = new SimulationEngine(42071);
    const b = new SimulationEngine(42071);

    expect(a.world.data.length).toBe(b.world.data.length);
    let diffs = 0;
    for (let i = 0; i < a.world.data.length; i++) {
      if (a.world.data[i] !== b.world.data[i]) diffs++;
    }
    expect(diffs).toBe(0);
    expect(a.civ.villagers.length).toBe(16);
    expect(a.civ.villagers.map((v) => v.name)).toEqual(b.civ.villagers.map((v) => v.name));
    expect(a.civ.structures.length).toBeGreaterThanOrEqual(9); // cottages + storehouse + barn + bridges + farms
    expect(a.fluids.getTotalWaterVolume()).toBeGreaterThan(200);
    expect(Number.isFinite(a.fluids.getTotalWaterVolume())).toBe(true);
  });

  it('applies impact respecting material strength, bedrock anchor, and chunk-boundary dirty flags', () => {
    const engine = new SimulationEngine(42071);
    engine.world.dirtyChunks.fill(0);

    // Strike right on a chunk boundary (x = 16, z = 48)
    const surfY = engine.world.getSurfaceHeight(CHUNK_SIZE, 48);
    const res = engine.triggerImpact(CHUNK_SIZE, surfY - 1, 48, 3.8, 0.85);

    expect(res.removedCount).toBeGreaterThan(15);
    // Both chunk cx=0 and cx=1 should be marked dirty because impact crosses x=16 boundary
    const cy = Math.floor((surfY - 1) / CHUNK_SIZE);
    const cz = Math.floor(48 / CHUNK_SIZE);
    expect(engine.world.dirtyChunks[engine.world.chunkIndex(0, cy, cz)]).toBe(1);
    expect(engine.world.dirtyChunks[engine.world.chunkIndex(1, cy, cz)]).toBe(1);
    expect(CHUNKS_X).toBe(8);

    // Deep bedrock cannot be destroyed
    const bedrockRes = engine.triggerImpact(64, 1, 48, 2.5, 1.0);
    expect(bedrockRes.hitBedrock).toBe(true);
    expect(engine.world.get(64, 1, 48)).toBe(MaterialId.BEDROCK);
  });

  it('continuous carve stroke removes voxels along interpolated path and redirects water', () => {
    const engine = new SimulationEngine(42071);
    // Pick a dry cell adjacent to the eastern lake shore (around x=101, z=32) and carve a trench from the lake into it
    const lakeX = 92;
    const lakeZ = 32;
    const dryX = 104;
    const dryZ = 32;

    expect(engine.fluids.getWaterAt(lakeX, lakeZ)).toBeGreaterThan(0.5);
    const beforeDryWater = engine.fluids.getWaterAt(dryX, dryZ);
    expect(beforeDryWater).toBeLessThan(0.05);

    // Carve an open channel from lake shore to dryX, lowering bed below lake water surface (~17.6)
    const res = engine.triggerCarve(
      { x: lakeX, y: 19, z: lakeZ },
      { x: dryX + 2, y: 18, z: dryZ },
      3.5,
      1.0
    );
    expect(res.removedCount).toBeGreaterThan(40);
    engine.triggerCarve(
      { x: lakeX, y: 14.5, z: lakeZ },
      { x: dryX + 2, y: 14.0, z: dryZ },
      3.5,
      1.0
    );

    // Advance simulation so conservative water flux flows through newly carved channel
    for (let i = 0; i < 160; i++) {
      engine.stepFixed(FIXED_DT);
    }

    const afterDryWater = engine.fluids.getWaterAt(dryX, dryZ);
    expect(afterDryWater).toBeGreaterThan(0.15);
    expect(Number.isFinite(engine.fluids.getTotalWaterVolume())).toBe(true);
    for (let i = 0; i < engine.fluids.cellCount; i++) {
      expect(engine.fluids.waterDepth[i]).toBeGreaterThanOrEqual(0);
    }
  });

  it('detaches unsupported floating clusters with bounded debris budget and settles rubble', () => {
    const engine = new SimulationEngine(42071);
    // Construct an artificial floating stone pillar 8 blocks in the air
    const px = 70;
    const pz = 50;
    const baseY = engine.world.getSurfaceHeight(px, pz) + 6;
    for (let dy = 0; dy < 3; dy++) {
      for (let dx = 0; dx < 2; dx++) {
        engine.world.set(px + dx, baseY + dy, pz, MaterialId.ROCK, true);
      }
    }
    engine.support.enqueueRegion(px, baseY, pz, px + 1, baseY + 2, pz);

    for (let i = 0; i < 120; i++) {
      engine.stepFixed(FIXED_DT);
      expect(engine.debris.activeDebrisCount).toBeLessThanOrEqual(engine.debris.maxDebris);
    }

    // Floating block must no longer remain suspended in midair
    expect(engine.world.get(px, baseY, pz)).toBe(MaterialId.AIR);
    expect(engine.world.get(px, baseY + 2, pz)).toBe(MaterialId.AIR);
  });

  it('rain tool accumulates bounded water and stops cleanly on release', () => {
    const engine = new SimulationEngine(42071);
    const tx = 100;
    const tz = 65;
    const before = engine.fluids.getWaterAt(tx, tz);

    engine.setRainActive({ x: tx, z: tz, radius: 6 });
    for (let i = 0; i < 40; i++) engine.stepFixed(FIXED_DT);
    const during = engine.fluids.getWaterAt(tx, tz);
    expect(during).toBeGreaterThan(before + 0.2);

    engine.setRainActive(null);
    expect(engine.getActiveRain()).toBeNull();
  });

  it('volcano progresses through full lifecycle, prevents duplicate triggers, and solidifies permanent basalt', () => {
    const engine = new SimulationEngine(42071);
    expect(engine.volcano.phase).toBe('DORMANT');

    const started = engine.triggerVolcano(0.9);
    expect(started).toBe(true);
    expect(engine.volcano.phase).toBe('UNREST');

    // Duplicate trigger while active must be rejected
    expect(engine.triggerVolcano(1.0)).toBe(false);

    const seenPhases = new Set<string>([engine.volcano.phase]);
    let sawLava = false;

    // Run ~65 simulated seconds (1300 ticks at 20Hz)
    for (let i = 0; i < 1300; i++) {
      engine.stepFixed(FIXED_DT);
      seenPhases.add(engine.volcano.phase);
      if (engine.fluids.getTotalLavaVolume() > 5) sawLava = true;
    }

    expect(seenPhases.has('UNREST')).toBe(true);
    expect(seenPhases.has('ERUPTING')).toBe(true);
    expect(seenPhases.has('FLOWING') || seenPhases.has('QUIESCENT')).toBe(true);
    expect(sawLava).toBe(true);
    // Cooling lava must permanently deposit real COOLED_LAVA voxels into VoxelWorld
    expect(engine.fluids.totalSolidifiedLavaVoxels).toBeGreaterThan(0);

    for (let i = 0; i < engine.fluids.cellCount; i++) {
      expect(Number.isFinite(engine.fluids.lavaDepth[i])).toBe(true);
      expect(engine.fluids.lavaDepth[i]).toBeGreaterThanOrEqual(0);
    }
  });

  it('quake genuinely fractures terrain/structures and respects cooldown', () => {
    const engine = new SimulationEngine(42071);
    // Trigger quake near village structures
    const fractured = engine.triggerQuake(100, 64, 15, 0.9);
    expect(fractured).toBeGreaterThan(10);
    expect(engine.quakeCooldown).toBeGreaterThan(0);
    // Immediate second quake blocked by cooldown
    expect(engine.triggerQuake(100, 64, 15, 0.9)).toBe(0);
  });

  it('baseline calm settlement remains viable and bridge damage affects real structure state', () => {
    const engine = new SimulationEngine(42071);
    // Idle 40 simulated seconds (800 ticks)
    for (let i = 0; i < 800; i++) {
      engine.stepFixed(FIXED_DT);
    }
    expect(engine.civ.getLivingCount()).toBe(16);
    expect(engine.civ.getSettlementStatus(engine.volcano)).toBe('Stable');

    // Destroy Old Mill Bridge with impacts
    const bridge = engine.civ.structures.find((s) => s.id === 'bldg-bridge-1')!;
    expect(bridge.state).toBe('intact');
    const midY = Math.round((bridge.minY + bridge.maxY) * 0.5);
    engine.triggerImpact(bridge.centerX, midY, bridge.centerZ, 5.5, 1.0);
    engine.triggerImpact(bridge.centerX - 2, midY, bridge.centerZ, 4.5, 1.0);
    for (let i = 0; i < 30; i++) engine.stepFixed(FIXED_DT);

    expect(bridge.state === 'damaged' || bridge.state === 'ruined').toBe(true);
    expect(bridge.currentVoxels).toBeLessThan(bridge.initialVoxels);
  });

  it('villagers evacuate local danger, build recovery camp when shelters are lost, and can decline to abandonment', () => {
    // Scenario A: Ruin all cottages while leaving resources/safe ground -> survivors establish a real camp
    const rec = new SimulationEngine(42071);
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
    for (let i = 0; i < 400; i++) rec.stepFixed(FIXED_DT);
    const camp = rec.civ.structures.find((s) => s.kind === 'camp');
    expect(camp).toBeDefined();
    expect(camp!.currentVoxels).toBeGreaterThan(0);

    // Scenario B: Severe lethal lava engulfing villagers -> honest decline to Abandoned, no magic respawn
    const doom = new SimulationEngine(42071);
    for (const v of doom.civ.villagers) {
      doom.fluids.injectLava(Math.floor(v.x), Math.floor(v.z), 4.0, 1.0);
      v.health = 8;
    }
    for (let i = 0; i < 80; i++) doom.stepFixed(FIXED_DT);
    expect(doom.civ.getLivingCount()).toBe(0);
    expect(doom.civ.getSettlementStatus(doom.volcano)).toBe('Abandoned');

    // Run additional ticks to prove deceased villagers NEVER magically respawn
    for (let i = 0; i < 100; i++) doom.stepFixed(FIXED_DT);
    expect(doom.civ.getLivingCount()).toBe(0);
  });

  it('clock respects pause, speed scaling, and clamps runaway deltas', () => {
    const engine = new SimulationEngine(42071);
    engine.setPaused(true);
    const t0 = engine.tick;
    expect(engine.advanceFrame(1.0)).toBe(0);
    expect(engine.tick).toBe(t0);

    engine.setPaused(false);
    engine.setSpeed(1);
    const steps1x = engine.advanceFrame(5.0); // huge tab-resume delta must be clamped!
    expect(steps1x).toBeLessThanOrEqual(4);
    expect(engine.tick).toBe(t0 + steps1x);
  });

  it('save and load roundtrip restores mutated world, fluids, volcano, agents, and rejects corrupt data', () => {
    const engine = new SimulationEngine(42071);
    const surfY = engine.world.getSurfaceHeight(90, 62);
    engine.triggerImpact(90, surfY - 1, 62, 4.0, 0.9);
    engine.triggerVolcano(0.75);
    for (let i = 0; i < 60; i++) engine.stepFixed(FIXED_DT);

    const savedTick = engine.tick;
    const savedVoxel = engine.world.get(90, surfY - 1, 62);
    const savedPhase = engine.volcano.phase;
    const payload = engine.exportSave();

    // Mutate or reset engine completely, then restore
    engine.reset(99999);
    expect(engine.tick).toBe(0);

    const ok = engine.importSave(payload);
    expect(ok.ok).toBe(true);
    expect(engine.tick).toBe(savedTick);
    expect(engine.world.get(90, surfY - 1, 62)).toBe(savedVoxel);
    expect(engine.volcano.phase).toBe(savedPhase);

    // Corrupt/unsupported save fails cleanly without throwing or wiping world
    const bad = engine.importSave({ version: 999, voxelRLE: [] });
    expect(bad.ok).toBe(false);
    expect(engine.tick).toBe(savedTick);
  });
});
