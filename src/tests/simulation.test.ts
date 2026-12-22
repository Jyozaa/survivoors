import { describe, expect, it } from 'vitest';
import { FIXED_DT, SAVE_SCHEMA_VERSION, SimulationEngine } from '@/simulation/SimulationEngine';
import { MaterialId } from '@/world/materials';
import { CHUNK_SIZE, CHUNKS_X, CHUNKS_Z, NAV_GRID_H, NAV_GRID_W, WORLD_SIZE_X, WORLD_SIZE_Z } from '@/world/worldConfig';

describe('survivoors square world & core simulation', () => {
  it('generates deterministic 192x192 square Sleeping Mountain baseline with 32 villagers', () => {
    const a = new SimulationEngine(42071, 'sandbox');
    const b = new SimulationEngine(42071, 'sandbox');

    // Verify 1:1 square horizontal footprint and matching navigation dimensions
    expect(a.world.sizeX).toBe(WORLD_SIZE_X);
    expect(a.world.sizeZ).toBe(WORLD_SIZE_Z);
    expect(a.world.sizeX).toBe(a.world.sizeZ);
    expect(a.world.sizeX).toBe(192);
    expect(CHUNKS_X).toBe(12);
    expect(CHUNKS_Z).toBe(12);
    expect(a.civ.nav.width).toBe(NAV_GRID_W);
    expect(a.civ.nav.height).toBe(NAV_GRID_H);

    // Determinism check
    let diffs = 0;
    for (let i = 0; i < a.world.data.length; i++) {
      if (a.world.data[i] !== b.world.data[i]) diffs++;
    }
    expect(diffs).toBe(0);

    // Expanded population, shelter, farms, and bridges
    expect(a.civ.villagers.length).toBe(32);
    expect(a.civ.getTotalShelterCapacity()).toBeGreaterThanOrEqual(40);
    expect(a.civ.structures.filter((s) => s.kind === 'bridge').length).toBe(4);
    expect(a.civ.structures.filter((s) => s.kind === 'farm').length).toBe(5);
    expect(a.fluids.getTotalWaterVolume()).toBeGreaterThan(500);
    expect(Number.isFinite(a.fluids.getTotalWaterVolume())).toBe(true);
  });

  it('applies impact respecting material strength, bedrock anchor, and chunk-boundary dirty flags', () => {
    const engine = new SimulationEngine(42071, 'sandbox');
    engine.world.dirtyChunks.fill(0);

    // Strike right on a chunk boundary (x = 32, z = 96)
    const bx = CHUNK_SIZE * 2;
    const bz = CHUNK_SIZE * 6;
    const surfY = engine.world.getSurfaceHeight(bx, bz);
    const res = engine.triggerImpact(bx, surfY - 1, bz, 3.8, 0.85);

    expect(res.removedCount).toBeGreaterThan(15);
    const cy = Math.floor((surfY - 1) / CHUNK_SIZE);
    const cz = Math.floor(bz / CHUNK_SIZE);
    expect(engine.world.dirtyChunks[engine.world.chunkIndex(1, cy, cz)]).toBe(1);
    expect(engine.world.dirtyChunks[engine.world.chunkIndex(2, cy, cz)]).toBe(1);

    // Deep bedrock cannot be destroyed
    const bedrockRes = engine.triggerImpact(96, 1, 96, 2.5, 1.0);
    expect(bedrockRes.hitBedrock).toBe(true);
    expect(engine.world.get(96, 1, 96)).toBe(MaterialId.BEDROCK);
  });

  it('continuous carve stroke removes voxels along interpolated path and redirects water', () => {
    const engine = new SimulationEngine(42071, 'sandbox');
    // Find a water cell on the eastern shore of the alpine lake and an adjacent dry cell to the east
    const lakeZ = Math.round(engine.world.sizeZ * 0.30);
    let waterEdgeX = Math.round(engine.world.sizeX * 0.64);
    while (waterEdgeX < engine.world.sizeX - 15 && engine.fluids.getWaterAt(waterEdgeX + 1, lakeZ) > 0.25) {
      waterEdgeX++;
    }
    const lakeX = waterEdgeX - 4;
    const dryX = waterEdgeX + 8;

    expect(engine.fluids.getWaterAt(lakeX, lakeZ)).toBeGreaterThan(0.4);
    expect(engine.fluids.getWaterAt(dryX, lakeZ)).toBeLessThan(0.05);

    const res = engine.triggerCarve(
      { x: lakeX, y: 19, z: lakeZ },
      { x: dryX + 2, y: 18, z: lakeZ },
      3.5,
      1.0
    );
    expect(res.removedCount).toBeGreaterThan(35);
    engine.triggerCarve(
      { x: lakeX, y: 14.2, z: lakeZ },
      { x: dryX + 2, y: 13.8, z: lakeZ },
      3.5,
      1.0
    );

    for (let i = 0; i < 180; i++) {
      engine.stepFixed(FIXED_DT);
    }

    expect(engine.fluids.getWaterAt(dryX, lakeZ)).toBeGreaterThan(0.12);
    for (let i = 0; i < engine.fluids.cellCount; i++) {
      expect(engine.fluids.waterDepth[i]).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(engine.fluids.waterDepth[i])).toBe(true);
    }
  });

  it('detaches unsupported floating clusters with bounded debris budget', () => {
    const engine = new SimulationEngine(42071);
    const px = 110;
    const pz = 110;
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
    expect(engine.world.get(px, baseY, pz)).toBe(MaterialId.AIR);
  });

  it('rain tool accumulates bounded water and stops cleanly on release', () => {
    const engine = new SimulationEngine(42071);
    const tx = Math.round(engine.world.sizeX * 0.75);
    const tz = Math.round(engine.world.sizeZ * 0.68);
    const before = engine.fluids.getWaterAt(tx, tz);

    engine.setRainActive({ x: tx, z: tz, radius: 6 });
    for (let i = 0; i < 40; i++) engine.stepFixed(FIXED_DT);
    expect(engine.fluids.getWaterAt(tx, tz)).toBeGreaterThan(before + 0.2);

    engine.setRainActive(null);
    expect(engine.getActiveRain()).toBeNull();
  });

  it('volcano progresses through lifecycle, prevents duplicate triggers, and solidifies permanent basalt', () => {
    const engine = new SimulationEngine(42071);
    expect(engine.volcano.phase).toBe('DORMANT');

    expect(engine.triggerVolcano(0.9)).toBe(true);
    expect(engine.volcano.phase).toBe('UNREST');
    expect(engine.triggerVolcano(1.0)).toBe(false);

    const seenPhases = new Set<string>([engine.volcano.phase]);
    let sawLava = false;
    for (let i = 0; i < 1300; i++) {
      engine.stepFixed(FIXED_DT);
      seenPhases.add(engine.volcano.phase);
      if (engine.fluids.getTotalLavaVolume() > 5) sawLava = true;
    }

    expect(seenPhases.has('ERUPTING')).toBe(true);
    expect(seenPhases.has('FLOWING') || seenPhases.has('QUIESCENT')).toBe(true);
    expect(sawLava).toBe(true);
    expect(engine.fluids.totalSolidifiedLavaVoxels).toBeGreaterThan(0);
  });

  it('quake genuinely fractures terrain/structures and respects cooldown', () => {
    const engine = new SimulationEngine(42071, 'sandbox');
    const vc = engine.civ.villageCenter;
    const fractured = engine.triggerQuake(vc.x, vc.z, 16, 0.9);
    expect(fractured).toBeGreaterThan(10);
    expect(engine.quakeCooldown).toBeGreaterThan(0);
    expect(engine.triggerQuake(vc.x, vc.z, 16, 0.9)).toBe(0);
  });

  it('baseline calm settlement sustains all 32 villagers without intervention', () => {
    const engine = new SimulationEngine(42071, 'sandbox');
    for (let i = 0; i < 800; i++) {
      engine.stepFixed(FIXED_DT);
    }
    const status = engine.civ.getSettlementStatus(engine.volcano);
    if (status !== 'Stable') {
      const regions = new Map<number, string[]>();
      for (const v of engine.civ.villagers) {
        const r = engine.civ.nav.getRegionAtVoxel(v.x, v.z);
        const list = regions.get(r) ?? [];
        list.push(`${v.name}@(${v.x.toFixed(1)},${v.z.toFixed(1)})[${v.activity}]`);
        regions.set(r, list);
      }
      console.log('NON-STABLE REGIONS:', Object.fromEntries(regions));
      const [nx, nz] = engine.civ.nav.toNav(101, 113);
      for (let dz = -2; dz <= 2; dz++) {
        let row = '';
        for (let dx = -2; dx <= 2; dx++) {
          const idx = (nz + dz) * engine.civ.nav.width + (nx + dx);
          row += `${engine.civ.nav.walkable[idx]}:${engine.civ.nav.elevation[idx]}:r${engine.civ.nav.regionId[idx]}:b${engine.civ.nav.isBridgeCell[idx]} `;
        }
        console.log(`row ${nz + dz}:`, row);
      }
    }
    expect(engine.civ.getLivingCount()).toBe(32);
    expect(status).toBe('Stable');
  });

  it('clock respects pause, speed scaling, and clamps runaway deltas', () => {
    const engine = new SimulationEngine(42071);
    engine.setPaused(true);
    const t0 = engine.tick;
    expect(engine.advanceFrame(1.0)).toBe(0);
    expect(engine.tick).toBe(t0);

    engine.setPaused(false);
    engine.setSpeed(1);
    const steps1x = engine.advanceFrame(5.0);
    expect(steps1x).toBeLessThanOrEqual(4);
    expect(engine.tick).toBe(t0 + steps1x);
  });

  it('save v2 roundtrips accurately and rejects legacy v1 or malformed saves gracefully', () => {
    const engine = new SimulationEngine(42071, 'sandbox');
    const vc = engine.civ.villageCenter;
    const surfY = engine.world.getSurfaceHeight(vc.x, vc.z);
    engine.triggerImpact(vc.x, surfY - 1, vc.z, 4.0, 0.9);
    engine.triggerVolcano(0.75);
    for (let i = 0; i < 60; i++) engine.stepFixed(FIXED_DT);

    const savedTick = engine.tick;
    const savedVoxel = engine.world.get(vc.x, surfY - 1, vc.z);
    const payload = engine.exportSave();
    expect(payload.version).toBe(SAVE_SCHEMA_VERSION);
    expect(payload.sizeX).toBe(192);
    expect(payload.sizeZ).toBe(192);

    engine.reset(99999);
    expect(engine.tick).toBe(0);

    const ok = engine.importSave(payload);
    expect(ok.ok).toBe(true);
    expect(engine.tick).toBe(savedTick);
    expect(engine.world.get(vc.x, surfY - 1, vc.z)).toBe(savedVoxel);

    // Legacy v1 save fails cleanly with clear message without altering current world
    const legacy = engine.importSave({ version: 1, voxelRLE: [], waterDepth: [] });
    expect(legacy.ok).toBe(false);
    if (!legacy.ok) {
      expect(legacy.error).toContain('Legacy');
    }
    expect(engine.tick).toBe(savedTick);
  });
});
