import type { EventBus } from '@/core/eventBus';
import type { SeededRNG } from '@/core/rng';
import { getMaterial, MaterialId } from '@/world/materials';
import { VoxelWorld, WORLD_SIZE_X, WORLD_SIZE_Z } from '@/world/VoxelWorld';
import type { DebrisSystem } from './debris';

/**
 * Simplified 2.5D conservative surface-fluid (water & lava), wetness, and heat simulation
 * coupled directly to VoxelWorld's authoritative ground heightmap.
 *
 * Explicitly modeled as surface fluids (no multi-layer underground caves).
 * Water and lava respond immediately to terrain carving, impacts, and cooled deposits.
 */
export class FluidHeatSystem {
  readonly sizeX = WORLD_SIZE_X;
  readonly sizeZ = WORLD_SIZE_Z;
  readonly cellCount = WORLD_SIZE_X * WORLD_SIZE_Z;

  /** Cached solid ground elevation (excludes tree wood/foliage so rivers flow under canopy) */
  readonly groundY: Uint8Array;
  readonly waterDepth: Float32Array;
  readonly waterVelX: Float32Array;
  readonly waterVelZ: Float32Array;

  readonly lavaDepth: Float32Array;
  readonly lavaTemp: Float32Array; // 0..1 (solidifies below ~0.26)
  readonly cooledAccum: Float32Array; // accumulates fractional basalt until >= 1 voxel

  readonly heatField: Float32Array; // 0..1 ambient ground heat (drives ignition & hazard)
  readonly wetness: Float32Array; // 0..1 soil moisture from rain/water

  // Reusable conservative delta buffers
  private readonly waterDelta: Float32Array;
  private readonly lavaDelta: Float32Array;
  private readonly lavaTempNum: Float32Array;
  private readonly heatNext: Float32Array;

  springX = 46;
  springZ = 36;
  waterEdgeOutflow = 0;
  totalSolidifiedLavaVoxels = 0;

  /** Track baseline dry meadow points (normalized) to detect genuine river diversion */
  private initialDryChecks: Array<{ x: number; z: number }> = [];
  private riverDiversionLogged = false;

  private lastTerrainVersion = -1;
  private dirtyGroundBoxes: Array<{ minX: number; minZ: number; maxX: number; maxZ: number }> = [];
  /** Monotonic revision incremented only when fluid surfaces actually change (avoids per-frame mesh rebuilds!) */
  fluidRevision = 1;

  constructor() {
    const n = this.cellCount;
    this.groundY = new Uint8Array(n);
    this.waterDepth = new Float32Array(n);
    this.waterVelX = new Float32Array(n);
    this.waterVelZ = new Float32Array(n);

    this.lavaDepth = new Float32Array(n);
    this.lavaTemp = new Float32Array(n);
    this.cooledAccum = new Float32Array(n);

    this.heatField = new Float32Array(n);
    this.wetness = new Float32Array(n);

    this.waterDelta = new Float32Array(n);
    this.lavaDelta = new Float32Array(n);
    this.lavaTempNum = new Float32Array(n);
    this.heatNext = new Float32Array(n);
  }

  initFromGenerated(
    world: VoxelWorld,
    initialWater: Float32Array,
    spring: { x: number; z: number }
  ): void {
    this.waterDepth.set(initialWater);
    this.waterVelX.fill(0);
    this.waterVelZ.fill(0);
    this.lavaDepth.fill(0);
    this.lavaTemp.fill(0);
    this.cooledAccum.fill(0);
    this.heatField.fill(0);
    this.wetness.fill(0);
    this.springX = spring.x;
    this.springZ = spring.z;
    this.initialDryChecks = [
      { x: Math.round(this.sizeX * 0.72), z: Math.round(this.sizeZ * 0.56) },
      { x: Math.round(this.sizeX * 0.75), z: Math.round(this.sizeZ * 0.68) },
      { x: Math.round(this.sizeX * 0.34), z: Math.round(this.sizeZ * 0.58) },
    ];
    this.waterEdgeOutflow = 0;
    this.totalSolidifiedLavaVoxels = 0;
    this.riverDiversionLogged = false;
    this.syncGroundHeight(world, true);
    this.fluidRevision++;

    // Seed initial shoreline wetness
    for (let i = 0; i < this.cellCount; i++) {
      if (this.waterDepth[i] > 0.05) this.wetness[i] = 1.0;
    }
  }

  markGroundDirty(minX: number, minZ: number, maxX: number, maxZ: number): void {
    this.dirtyGroundBoxes.push({
      minX: Math.max(0, minX),
      minZ: Math.max(0, minZ),
      maxX: Math.min(this.sizeX - 1, maxX),
      maxZ: Math.min(this.sizeZ - 1, maxZ),
    });
  }

  syncGroundHeight(world: VoxelWorld, force = false): void {
    if (force) {
      this.dirtyGroundBoxes.length = 0;
      this.lastTerrainVersion = world.terrainVersion;
      for (let z = 0; z < this.sizeZ; z++) {
        const row = z * this.sizeX;
        for (let x = 0; x < this.sizeX; x++) {
          this.groundY[row + x] = world.getGroundHeight(x, z);
        }
      }
      return;
    }

    if (this.dirtyGroundBoxes.length > 0) {
      for (const b of this.dirtyGroundBoxes) {
        for (let z = b.minZ; z <= b.maxZ; z++) {
          const row = z * this.sizeX;
          for (let x = b.minX; x <= b.maxX; x++) {
            this.groundY[row + x] = world.getGroundHeight(x, z);
          }
        }
      }
      this.dirtyGroundBoxes.length = 0;
      this.lastTerrainVersion = world.terrainVersion;
      return;
    }

    if (world.terrainVersion === this.lastTerrainVersion) return;
    this.lastTerrainVersion = world.terrainVersion;
    for (let z = 0; z < this.sizeZ; z++) {
      const row = z * this.sizeX;
      for (let x = 0; x < this.sizeX; x++) {
        this.groundY[row + x] = world.getGroundHeight(x, z);
      }
    }
  }

  getWaterAt(x: number, z: number): number {
    const xi = Math.max(0, Math.min(this.sizeX - 1, Math.floor(x)));
    const zi = Math.max(0, Math.min(this.sizeZ - 1, Math.floor(z)));
    return this.waterDepth[zi * this.sizeX + xi];
  }

  getLavaAt(x: number, z: number): number {
    const xi = Math.max(0, Math.min(this.sizeX - 1, Math.floor(x)));
    const zi = Math.max(0, Math.min(this.sizeZ - 1, Math.floor(z)));
    return this.lavaDepth[zi * this.sizeX + xi];
  }

  getHeatAt(x: number, z: number): number {
    const xi = Math.max(0, Math.min(this.sizeX - 1, Math.floor(x)));
    const zi = Math.max(0, Math.min(this.sizeZ - 1, Math.floor(z)));
    return this.heatField[zi * this.sizeX + xi];
  }

  getTotalWaterVolume(): number {
    let sum = 0;
    for (let i = 0; i < this.cellCount; i++) sum += this.waterDepth[i];
    return sum;
  }

  getTotalLavaVolume(): number {
    let sum = 0;
    for (let i = 0; i < this.cellCount; i++) sum += this.lavaDepth[i];
    return sum;
  }

  /** Add rainfall water & moisture in a bounded disk, dampening local heat */
  applyRain(
    world: VoxelWorld,
    debris: DebrisSystem,
    rng: SeededRNG,
    cx: number,
    cz: number,
    radius: number,
    dt: number
  ): void {
    const r = Math.max(3, Math.min(18, radius));
    const minX = Math.max(1, Math.floor(cx - r));
    const maxX = Math.min(this.sizeX - 2, Math.ceil(cx + r));
    const minZ = Math.max(1, Math.floor(cz - r));
    const maxZ = Math.min(this.sizeZ - 2, Math.ceil(cz + r));

    for (let z = minZ; z <= maxZ; z++) {
      for (let x = minX; x <= maxX; x++) {
        const d = Math.hypot(x - cx, z - cz);
        if (d > r) continue;
        const falloff = 1 - d / r;
        const idx = z * this.sizeX + x;
        // Cap water addition to prevent unphysical flooding spikes
        const add = (0.36 + 0.55 * falloff) * dt;
        this.waterDepth[idx] = Math.min(14, this.waterDepth[idx] + add);
        this.wetness[idx] = Math.min(1, this.wetness[idx] + 0.9 * dt);
        if (this.heatField[idx] > 0) {
          this.heatField[idx] = Math.max(0, this.heatField[idx] - 0.5 * dt);
        }
        if (this.lavaDepth[idx] > 0.02) {
          this.lavaTemp[idx] = Math.max(0, this.lavaTemp[idx] - 0.22 * dt);
        }
      }
    }

    // Visual rain streaks descending from overhead cloud zone
    const drops = Math.min(14, Math.ceil(r * 0.9));
    for (let i = 0; i < drops; i++) {
      const rx = cx + rng.range(-r * 0.85, r * 0.85);
      const rz = cz + rng.range(-r * 0.85, r * 0.85);
      if (rx < 0 || rx >= this.sizeX || rz < 0 || rz >= this.sizeZ) continue;
      const topY = world.getSurfaceHeight(rx, rz);
      debris.spawnParticle(
        'rain',
        rx,
        Math.min(62, topY + rng.range(12, 22)),
        rz,
        rng.range(-0.6, 0.6),
        -34,
        rng.range(-0.6, 0.6),
        0.55,
        [0.65, 0.82, 0.92],
        0.65,
        0.72
      );
    }
    if (rng.chance(0.35)) {
      const rx = cx + rng.range(-r * 0.6, r * 0.6);
      const rz = cz + rng.range(-r * 0.6, r * 0.6);
      const wy = this.groundY[Math.max(0, Math.min(this.sizeZ - 1, Math.floor(rz))) * this.sizeX + Math.max(0, Math.min(this.sizeX - 1, Math.floor(rx)))];
      debris.addRipple(rx, wy + 0.25, rz, 2.2, 0.85);
    }
  }

  /** Inject molten lava into a cell (used by VolcanoController) */
  injectLava(x: number, z: number, amount: number, temp = 1.0): void {
    const xi = Math.floor(x);
    const zi = Math.floor(z);
    if (xi < 1 || xi >= this.sizeX - 1 || zi < 1 || zi >= this.sizeZ - 1) return;
    const idx = zi * this.sizeX + xi;
    const cur = this.lavaDepth[idx];
    const next = Math.min(10, cur + Math.max(0, amount));
    if (next > 0) {
      this.lavaTemp[idx] = Math.min(1, (cur * this.lavaTemp[idx] + amount * temp) / next);
      this.lavaDepth[idx] = next;
      this.heatField[idx] = Math.max(this.heatField[idx], temp);
      this.fluidRevision++;
    }
  }

  step(
    dt: number,
    world: VoxelWorld,
    debris: DebrisSystem,
    events: EventBus,
    rng: SeededRNG
  ): void {
    this.syncGroundHeight(world);

    const sx = this.sizeX;
    const sz = this.sizeZ;

    // 1. Mountain spring feeds river steadily (scaled cleanly for expanded square island)
    const springIdx = this.springZ * sx + this.springX;
    if (this.waterDepth[springIdx] < 2.2) {
      this.waterDepth[springIdx] = Math.min(2.4, this.waterDepth[springIdx] + 1.15 * dt);
    }

    // 2. Conservative Water Heightfield Flux Step (strictly <= 0.24 CFL stability)
    const wDt = dt;
    const wFlowRate = Math.min(0.24, 3.8 * wDt);

    for (let sub = 0; sub < 1; sub++) {
      this.waterDelta.fill(0);

      for (let z = 0; z < sz; z++) {
        const row = z * sx;
        for (let x = 0; x < sx; x++) {
          const i = row + x;
          const depth = this.waterDepth[i];
          if (depth < 0.001) continue;

          // Edge drainage at open cuboid borders
          if (x === 0 || x === sx - 1 || z === 0 || z === sz - 1) {
            const drain = Math.min(depth, depth * 0.35 + 0.08 * wDt);
            this.waterDelta[i] -= drain;
            this.waterEdgeOutflow += drain;
            continue;
          }

          const surf = this.groundY[i] + depth;
          let totalOut = 0;
          let fL = 0,
            fR = 0,
            fU = 0,
            fD = 0;

          const sL = this.groundY[i - 1] + this.waterDepth[i - 1];
          const sR = this.groundY[i + 1] + this.waterDepth[i + 1];
          const sU = this.groundY[i - sx] + this.waterDepth[i - sx];
          const sD = this.groundY[i + sx] + this.waterDepth[i + sx];

          if (surf > sL) fL = (surf - sL) * wFlowRate;
          if (surf > sR) fR = (surf - sR) * wFlowRate;
          if (surf > sU) fU = (surf - sU) * wFlowRate;
          if (surf > sD) fD = (surf - sD) * wFlowRate;

          totalOut = fL + fR + fU + fD;
          if (totalOut > 0) {
            // Strictly cap outflow <= available cell depth (prevents negative depth & oscillation)
            const maxOut = depth * 0.92;
            const scale = totalOut > maxOut ? maxOut / totalOut : 1;
            fL *= scale;
            fR *= scale;
            fU *= scale;
            fD *= scale;

            this.waterDelta[i] -= fL + fR + fU + fD;
            this.waterDelta[i - 1] += fL;
            this.waterDelta[i + 1] += fR;
            this.waterDelta[i - sx] += fU;
            this.waterDelta[i + sx] += fD;

            this.waterVelX[i] = this.waterVelX[i] * 0.7 + (fR - fL) * 4.5;
            this.waterVelZ[i] = this.waterVelZ[i] * 0.7 + (fD - fU) * 4.5;
          } else {
            this.waterVelX[i] *= 0.85;
            this.waterVelZ[i] *= 0.85;
          }
        }
      }

      let maxWaterChange = 0;
      for (let i = 0; i < this.cellCount; i++) {
        const delta = this.waterDelta[i];
        if (Math.abs(delta) > maxWaterChange) maxWaterChange = Math.abs(delta);
        let next = this.waterDepth[i] + delta;
        if (!Number.isFinite(next) || next < 0.0005) {
          next = 0;
        } else {
          // Mild evaporation on very thin films so puddles dry naturally over time
          if (next < 0.14) {
            next = Math.max(0, next - 0.012 * wDt);
          }
          // Update soil wetness
          this.wetness[i] = Math.min(1, this.wetness[i] + 0.5 * wDt);
        }
        this.waterDepth[i] = next;
      }
      if (maxWaterChange > 0.0012) {
        this.fluidRevision++;
      }
    }

    // 3. Conservative Lava Flux, Water-Lava Quenching, Cooling & Permanent Deposition
    let anyLava = false;
    for (let i = 0; i < this.cellCount; i++) {
      if (this.lavaDepth[i] > 0.002) {
        anyLava = true;
        break;
      }
    }
    if (anyLava) {
      this.fluidRevision++;
    }

    let cooledThisTick = 0;
    let cooledSampleX = 0;
    let cooledSampleY = 0;
    let cooledSampleZ = 0;

    if (anyLava) {
      this.lavaDelta.fill(0);
      this.lavaTempNum.fill(0);

      for (let z = 1; z < sz - 1; z++) {
        const row = z * sx;
        for (let x = 1; x < sx - 1; x++) {
          const i = row + x;
          const depth = this.lavaDepth[i];
          if (depth < 0.004) continue;
          const temp = this.lavaTemp[i];
          // Hot lava flows faster; cooling lava becomes viscous
          const fluidity = Math.max(0.015, temp * temp) * Math.min(0.16, 1.35 * dt);
          const surf = this.groundY[i] + depth;

          let fL = 0,
            fR = 0,
            fU = 0,
            fD = 0;
          const sL = this.groundY[i - 1] + this.lavaDepth[i - 1];
          const sR = this.groundY[i + 1] + this.lavaDepth[i + 1];
          const sU = this.groundY[i - sx] + this.lavaDepth[i - sx];
          const sD = this.groundY[i + sx] + this.lavaDepth[i + sx];

          if (surf > sL + 0.06) fL = (surf - sL) * fluidity;
          if (surf > sR + 0.06) fR = (surf - sR) * fluidity;
          if (surf > sU + 0.06) fU = (surf - sU) * fluidity;
          if (surf > sD + 0.06) fD = (surf - sD) * fluidity;

          const totalOut = fL + fR + fU + fD;
          if (totalOut > 0) {
            const maxOut = depth * 0.72;
            const scale = totalOut > maxOut ? maxOut / totalOut : 1;
            fL *= scale;
            fR *= scale;
            fU *= scale;
            fD *= scale;

            this.lavaDelta[i] -= fL + fR + fU + fD;
            this.lavaDelta[i - 1] += fL;
            this.lavaDelta[i + 1] += fR;
            this.lavaDelta[i - sx] += fU;
            this.lavaDelta[i + sx] += fD;

            this.lavaTempNum[i - 1] += fL * temp;
            this.lavaTempNum[i + 1] += fR * temp;
            this.lavaTempNum[i - sx] += fU * temp;
            this.lavaTempNum[i + sx] += fD * temp;
          }
        }
      }

      for (let z = 0; z < sz; z++) {
        const row = z * sx;
        for (let x = 0; x < sx; x++) {
          const i = row + x;
          const prevDepth = this.lavaDepth[i];
          const delta = this.lavaDelta[i];
          let nextDepth = prevDepth + delta;

          if (!Number.isFinite(nextDepth) || nextDepth < 0.002) {
            this.lavaDepth[i] = 0;
            this.lavaTemp[i] = 0;
            continue;
          }

          // Edge outflow
          if (x === 0 || x === sx - 1 || z === 0 || z === sz - 1) {
            nextDepth *= 0.7;
          }

          // Mix temperature conservatively from remaining + incoming lava
          const retained = Math.max(0, prevDepth + Math.min(0, delta));
          let nextTemp = (retained * this.lavaTemp[i] + this.lavaTempNum[i]) / nextDepth;
          nextTemp = Math.max(0, Math.min(1, Number.isFinite(nextTemp) ? nextTemp : 0));

          // Conservative water-lava quenching interaction
          if (this.waterDepth[i] > 0.03) {
            const reaction = Math.min(this.waterDepth[i], nextDepth) * Math.min(1, 1.8 * dt);
            this.waterDepth[i] = Math.max(0, this.waterDepth[i] - reaction * 1.4);
            nextTemp = Math.max(0.05, nextTemp - reaction * 2.4 - 0.35 * dt);
            if (rng.chance(0.28)) {
              debris.spawnParticle(
                'steam',
                x + 0.5,
                this.groundY[i] + 1.0,
                z + 0.5,
                rng.range(-0.8, 0.8),
                rng.range(2.2, 4.4),
                rng.range(-0.8, 0.8),
                1.4,
                [0.92, 0.94, 0.95],
                1.6,
                0.62
              );
              events.emit('water_lava_steam', { x, y: this.groundY[i], z });
            }
          }

          // Radiative cooling (faster on shallow edges)
          const coolRate = (0.022 + (nextDepth < 0.35 ? 0.045 : 0.008)) * dt;
          nextTemp = Math.max(0, nextTemp - coolRate);

          // Update ambient heat field
          this.heatField[i] = Math.max(this.heatField[i], nextTemp);

          // Solidify into permanent COOLED_LAVA voxel when cool enough!
          if (nextTemp < 0.27) {
            const solidifyAmount = Math.min(nextDepth, (0.35 + (0.27 - nextTemp) * 2.0) * dt);
            nextDepth -= solidifyAmount;
            this.cooledAccum[i] += solidifyAmount;

            if (this.cooledAccum[i] >= 0.72) {
              const gy = world.getGroundHeight(x, z);
              if (gy > 2 && gy < world.sizeY - 2) {
                world.set(x, gy, z, MaterialId.COOLED_LAVA, true);
                this.groundY[i] = gy + 1;
                this.cooledAccum[i] = Math.max(0, this.cooledAccum[i] - 1.0);
                this.totalSolidifiedLavaVoxels++;
                cooledThisTick++;
                cooledSampleX = x;
                cooledSampleY = gy;
                cooledSampleZ = z;
              } else {
                this.cooledAccum[i] = 0;
              }
            }
          }

          this.lavaDepth[i] = Math.max(0, nextDepth);
          this.lavaTemp[i] = nextTemp;
        }
      }

      if (cooledThisTick > 0) {
        events.emit('lava_cooled', {
          x: cooledSampleX,
          y: cooledSampleY,
          z: cooledSampleZ,
          count: cooledThisTick,
        });
      }
    }

    // 4. Heat diffusion, drying, and flammability/charring of vegetation & structures
    let heatActive = false;
    for (let i = 0; i < this.cellCount; i++) {
      if (this.heatField[i] > 0.01) {
        heatActive = true;
        break;
      }
    }

    if (heatActive) {
      for (let z = 1; z < sz - 1; z++) {
        const row = z * sx;
        for (let x = 1; x < sx - 1; x++) {
          const i = row + x;
          const h = this.heatField[i];
          const avgNeighbor =
            (this.heatField[i - 1] +
              this.heatField[i + 1] +
              this.heatField[i - sx] +
              this.heatField[i + sx]) *
            0.25;
          let nh = h + (avgNeighbor - h) * Math.min(0.4, 1.4 * dt);
          nh -= (0.045 + this.wetness[i] * 0.08) * dt;
          if (this.lavaDepth[i] > 0.05) {
            nh = Math.max(nh, this.lavaTemp[i]);
          }
          this.heatNext[i] = Math.max(0, Math.min(1, nh));

          // Burn / char flammable surface voxels & trees in hot zones!
          if (nh > 0.42 && rng.chance(0.18 * dt * 8)) {
            const topY = world.getSurfaceHeight(x, z);
            if (topY > 3) {
              const m = world.getFast(x, topY - 1, z);
              const def = getMaterial(m);
              if (def.flammable && def.canBurnToAsh) {
                if (m === MaterialId.FOLIAGE || m === MaterialId.WOOD) {
                  world.set(x, topY - 1, z, MaterialId.AIR, true);
                } else {
                  world.set(x, topY - 1, z, MaterialId.ASH, true);
                }
                if (rng.chance(0.45)) {
                  debris.spawnParticle(
                    'ember',
                    x + 0.5,
                    topY + 0.4,
                    z + 0.5,
                    rng.range(-0.8, 0.8),
                    rng.range(1.6, 3.8),
                    rng.range(-0.8, 0.8),
                    0.55,
                    [0.95, 0.48, 0.18],
                    0.9,
                    0.85
                  );
                }
              }
            }
          }
        }
      }
      this.heatField.set(this.heatNext);
    }

    // Slow soil drying
    for (let i = 0; i < this.cellCount; i++) {
      if (this.wetness[i] > 0 && this.waterDepth[i] < 0.02) {
        this.wetness[i] = Math.max(0, this.wetness[i] - 0.015 * dt);
      }
    }

    // Detect meaningful river diversion into formerly dry meadow areas
    if (!this.riverDiversionLogged) {
      for (const p of this.initialDryChecks) {
        if (this.waterDepth[p.z * sx + p.x] > 0.42) {
          this.riverDiversionLogged = true;
          events.emit('river_diverted', { x: p.x, z: p.z });
          break;
        }
      }
    }
  }
}
