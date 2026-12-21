import type { EventBus } from '@/core/eventBus';
import type { SeededRNG } from '@/core/rng';
import type { VolcanoPhase, VolcanoStatusSummary } from '@/core/types';
import { MaterialId } from '@/world/materials';
import { VoxelWorld } from '@/world/VoxelWorld';
import type { DebrisSystem } from './debris';
import { applyImpact } from './destruction';
import type { FluidHeatSystem } from './fluids';
import type { SupportSystem } from './support';

export interface VolcanoSnapshot {
  phase: VolcanoPhase;
  intensity: number;
  phaseTimer: number;
  craterHeat: number;
  eruptionCount: number;
  craterX: number;
  craterY: number;
  craterZ: number;
}

/**
 * Flagship Volcano Controller.
 * Explicit lifecycle: DORMANT -> UNREST -> ERUPTING -> FLOWING -> QUIESCENT.
 * Prevents duplicate concurrent emitters; emits real ballistic volcanic ejecta that crater terrain,
 * injects real molten lava that follows live topography, and cools permanently without resetting damage.
 */
export class VolcanoController {
  phase: VolcanoPhase = 'DORMANT';
  intensity = 0.72; // 0.3..1.0 player-controlled
  phaseTimer = 0;
  craterHeat = 0.05;
  eruptionCount = 0;

  craterX = 29;
  craterY = 40;
  craterZ = 27;

  private unrestDuration = 7.5; // sim seconds
  private eruptDuration = 18.0;
  private flowingDuration = 28.0;
  private quiescentDuration = 22.0;

  private emitAccum = 0;
  private steamAccum = 0;

  /** Camera shake envelope emitted during unrest/eruption (0..1) */
  shakeEnvelope = 0;

  init(crater: { x: number; y: number; z: number }): void {
    this.phase = 'DORMANT';
    this.phaseTimer = 0;
    this.craterHeat = 0.05;
    this.eruptionCount = 0;
    this.craterX = crater.x;
    this.craterY = crater.y;
    this.craterZ = crater.z;
    this.emitAccum = 0;
    this.steamAccum = 0;
    this.shakeEnvelope = 0;
  }

  canTrigger(): boolean {
    return this.phase === 'DORMANT' || this.phase === 'QUIESCENT';
  }

  setIntensity(val: number): void {
    this.intensity = Math.max(0.3, Math.min(1.0, val));
  }

  triggerEruption(events: EventBus, intensity?: number): boolean {
    if (!this.canTrigger()) return false;
    if (intensity !== undefined) this.setIntensity(intensity);

    const prev = this.phase;
    this.phase = 'UNREST';
    this.phaseTimer = 0;
    this.eruptionCount++;
    this.eruptDuration = 13 + this.intensity * 11;
    events.emit('volcano_phase_changed', {
      from: prev,
      to: 'UNREST',
      intensity: this.intensity,
    });
    return true;
  }

  getSummary(): VolcanoStatusSummary {
    const dur =
      this.phase === 'UNREST'
        ? this.unrestDuration
        : this.phase === 'ERUPTING'
        ? this.eruptDuration
        : this.phase === 'FLOWING'
        ? this.flowingDuration
        : this.phase === 'QUIESCENT'
        ? this.quiescentDuration
        : 1;
    return {
      phase: this.phase,
      intensity: this.intensity,
      craterHeat: this.craterHeat,
      eruptionCount: this.eruptionCount,
      phaseProgress: this.phase === 'DORMANT' ? 0 : Math.min(1, this.phaseTimer / dur),
    };
  }

  step(
    dt: number,
    world: VoxelWorld,
    fluids: FluidHeatSystem,
    debris: DebrisSystem,
    support: SupportSystem,
    events: EventBus,
    rng: SeededRNG
  ): void {
    this.phaseTimer += dt;
    this.steamAccum += dt;
    const cx = this.craterX;
    const cz = this.craterZ;
    const cy = Math.max(30, world.getSurfaceHeight(cx, cz));
    this.craterY = cy;

    // Dormant: gentle occasional ambient steam
    if (this.phase === 'DORMANT') {
      this.craterHeat = Math.max(0.05, this.craterHeat - 0.04 * dt);
      this.shakeEnvelope = 0;
      if (this.steamAccum >= 0.95) {
        this.steamAccum = 0;
        if (rng.chance(0.6)) {
          debris.spawnParticle(
            'steam',
            cx + rng.range(-2.5, 2.5),
            cy + 1.2,
            cz + rng.range(-2.5, 2.5),
            rng.range(0.2, 0.8),
            rng.range(1.4, 2.5),
            rng.range(0.1, 0.6),
            rng.range(1.5, 2.6),
            [0.82, 0.84, 0.83],
            rng.range(2.8, 4.5),
            0.28
          );
        }
      }
      return;
    }

    if (this.phase === 'UNREST') {
      const t = Math.min(1, this.phaseTimer / this.unrestDuration);
      this.craterHeat = 0.15 + t * 0.65;
      this.shakeEnvelope = (0.12 + t * 0.25) * this.intensity;

      // Heat crater basin so nearby inhabitants can detect unrest locally
      for (let dz = -5; dz <= 5; dz++) {
        for (let dx = -5; dx <= 5; dx++) {
          if (dx * dx + dz * dz <= 25) {
            const idx = (cz + dz) * world.sizeX + (cx + dx);
            fluids.heatField[idx] = Math.max(fluids.heatField[idx], this.craterHeat * 0.7);
          }
        }
      }

      // Rising dense dark steam & small trembling pebbles
      if (this.steamAccum >= 0.18) {
        this.steamAccum = 0;
        debris.spawnParticle(
          'smoke',
          cx + rng.range(-3.5, 3.5),
          cy + 1.5,
          cz + rng.range(-3.5, 3.5),
          rng.range(-0.6, 1.4),
          rng.range(2.8, 5.2),
          rng.range(-0.6, 1.2),
          rng.range(1.8, 3.2),
          [0.44, 0.41, 0.39],
          rng.range(2.5, 4.2),
          0.55
        );
        if (rng.chance(0.45 * this.intensity)) {
          debris.spawnDebris(
            cx + rng.range(-4, 4),
            cy + 1.5,
            cz + rng.range(-4, 4),
            rng.range(-3, 3),
            rng.range(5, 10),
            rng.range(-3, 3),
            MaterialId.VOLCANIC_ROCK,
            rng,
            { emissive: 0.4, scale: 0.65, maxLife: 2.5 }
          );
        }
      }

      if (this.phaseTimer >= this.unrestDuration) {
        this.phase = 'ERUPTING';
        this.phaseTimer = 0;
        this.emitAccum = 0;
        // Initial crater vent blast (modifies real crater voxels!)
        applyImpact(
          world,
          debris,
          support,
          events,
          rng,
          cx + 1.5,
          cy,
          cz + 1.5,
          3.5 + this.intensity * 2.5,
          0.65 * this.intensity,
          'nature'
        );
        events.emit('volcano_phase_changed', {
          from: 'UNREST',
          to: 'ERUPTING',
          intensity: this.intensity,
        });
      }
      return;
    }

    if (this.phase === 'ERUPTING') {
      const t = Math.min(1, this.phaseTimer / this.eruptDuration);
      this.craterHeat = 1.0;
      this.shakeEnvelope = (0.45 + Math.sin(this.phaseTimer * 7) * 0.15) * this.intensity * (1 - t * 0.35);

      // Inject molten lava into crater & breach notch (capped conservative volume scaled for 192x192!)
      const lavaRate = (2.4 + this.intensity * 4.4) * dt;
      for (let dz = -3; dz <= 3; dz++) {
        for (let dx = -3; dx <= 3; dx++) {
          if (dx * dx + dz * dz <= 9) {
            fluids.injectLava(cx + dx, cz + dz, lavaRate * 0.22, 1.0);
          }
        }
      }
      // Also feed the SE crater breach lip so lava cascades down the valley slopes
      fluids.injectLava(cx + 7, cz + 6, lavaRate * 0.62, 0.98);
      fluids.injectLava(cx + 9, cz + 8, lavaRate * 0.48, 0.95);

      // Rhythmic ballistic volcanic bombs & dense ash plume
      this.emitAccum += dt;
      const bombInterval = Math.max(0.24, 0.66 - this.intensity * 0.36);
      if (this.emitAccum >= bombInterval) {
        this.emitAccum = 0;
        const count = this.intensity > 0.68 ? 2 : 1;
        for (let i = 0; i < count; i++) {
          // Bias trajectory slightly SE/E toward valley & foothills with wide natural scatter
          const angle = rng.range(-0.5, 2.0);
          const horizSpeed = rng.range(11.0, 23.0 + this.intensity * 15.0);
          const vy = rng.range(17.5, 26.5 + this.intensity * 5.5);
          debris.spawnDebris(
            cx + rng.range(-2.5, 2.5),
            cy + 2.2,
            cz + rng.range(-2.5, 2.5),
            Math.cos(angle) * horizSpeed,
            vy,
            Math.sin(angle) * horizSpeed,
            MaterialId.VOLCANIC_ROCK,
            rng,
            {
              emissive: 1.0,
              scale: rng.range(0.95, 1.35),
              canSettle: true,
              isVolcanicBomb: true,
              maxLife: 7.0,
            }
          );
        }

        // Non-bomb hot ember cubes for visual richness
        for (let j = 0; j < 3; j++) {
          debris.spawnDebris(
            cx + rng.range(-3, 3),
            cy + 2.0,
            cz + rng.range(-3, 3),
            rng.range(-9, 11),
            rng.range(10, 20),
            rng.range(-8, 11),
            MaterialId.VOLCANIC_ROCK,
            rng,
            { emissive: 0.85, scale: 0.65, canSettle: false, maxLife: 3.4 }
          );
        }
      }

      if (this.steamAccum >= 0.12) {
        this.steamAccum = 0;
        debris.spawnParticle(
          'smoke',
          cx + rng.range(-4, 4),
          cy + 2.5,
          cz + rng.range(-4, 4),
          rng.range(0.6, 2.6),
          rng.range(4.5, 8.2),
          rng.range(0.2, 1.8),
          rng.range(2.6, 4.8),
          [0.32, 0.30, 0.29],
          rng.range(3.2, 5.4),
          0.72
        );
        // Drifting ash flecks across valley
        debris.spawnParticle(
          'ash',
          cx + rng.range(0, 48),
          rng.range(36, 54),
          cz + rng.range(0, 42),
          rng.range(1.0, 2.5),
          rng.range(-1.8, -0.8),
          rng.range(0.4, 1.4),
          0.7,
          [0.64, 0.62, 0.59],
          rng.range(4.0, 7.0),
          0.62
        );
      }

      if (this.phaseTimer >= this.eruptDuration) {
        this.phase = 'FLOWING';
        this.phaseTimer = 0;
        events.emit('volcano_phase_changed', {
          from: 'ERUPTING',
          to: 'FLOWING',
          intensity: this.intensity,
        });
      }
      return;
    }

    if (this.phase === 'FLOWING') {
      this.craterHeat = Math.max(0.25, this.craterHeat - 0.025 * dt);
      this.shakeEnvelope = Math.max(0, this.shakeEnvelope - 0.25 * dt);

      if (this.steamAccum >= 0.35) {
        this.steamAccum = 0;
        debris.spawnParticle(
          'smoke',
          cx + rng.range(-3, 3),
          cy + 1.5,
          cz + rng.range(-3, 3),
          rng.range(0.4, 1.5),
          rng.range(2.2, 4.0),
          rng.range(0.2, 1.0),
          rng.range(2.0, 3.6),
          [0.48, 0.46, 0.44],
          rng.range(2.8, 4.5),
          0.46
        );
      }

      const remainingLava = fluids.getTotalLavaVolume();
      if (this.phaseTimer >= this.flowingDuration || (this.phaseTimer > 8 && remainingLava < 2.0)) {
        this.phase = 'QUIESCENT';
        this.phaseTimer = 0;
        events.emit('volcano_phase_changed', {
          from: 'FLOWING',
          to: 'QUIESCENT',
          intensity: this.intensity,
        });
      }
      return;
    }

    if (this.phase === 'QUIESCENT') {
      this.craterHeat = Math.max(0.06, this.craterHeat - 0.02 * dt);
      this.shakeEnvelope = 0;

      if (this.steamAccum >= 0.8) {
        this.steamAccum = 0;
        debris.spawnParticle(
          'steam',
          cx + rng.range(-2.5, 2.5),
          cy + 1.2,
          cz + rng.range(-2.5, 2.5),
          rng.range(0.2, 0.7),
          rng.range(1.6, 2.6),
          rng.range(0.1, 0.5),
          rng.range(1.6, 2.6),
          [0.78, 0.80, 0.79],
          3.2,
          0.32
        );
      }

      // Over long recovery time, occasional grass regrowth on cooled ash/soil far from heat
      if (rng.chance(0.25 * dt)) {
        const rx = rng.int(4, world.sizeX - 5);
        const rz = rng.int(4, world.sizeZ - 5);
        if (fluids.getHeatAt(rx, rz) < 0.04 && fluids.getLavaAt(rx, rz) < 0.02) {
          const topY = world.getSurfaceHeight(rx, rz);
          if (topY > 6 && topY < 28 && world.getFast(rx, topY - 1, rz) === MaterialId.ASH) {
            world.set(rx, topY - 1, rz, MaterialId.GRASS, true);
          }
        }
      }

      if (this.phaseTimer >= this.quiescentDuration) {
        this.phase = 'DORMANT';
        this.phaseTimer = 0;
        events.emit('volcano_phase_changed', {
          from: 'QUIESCENT',
          to: 'DORMANT',
          intensity: this.intensity,
        });
      }
    }
  }

  /** Called when a ballistic volcanic bomb lands on solid terrain */
  handleBombImpact(
    x: number,
    y: number,
    z: number,
    world: VoxelWorld,
    fluids: FluidHeatSystem,
    debris: DebrisSystem,
    support: SupportSystem,
    events: EventBus,
    rng: SeededRNG
  ): void {
    applyImpact(world, debris, support, events, rng, x, y, z, 2.2 + this.intensity * 1.4, 0.55, 'nature');
    // Deposit a localized splash of hot lava + ash
    fluids.injectLava(x, z, 0.45 + this.intensity * 0.45, 0.85);
    const topY = world.getSurfaceHeight(x, z);
    if (topY > 4 && topY < world.sizeY - 1 && world.get(x, topY - 1, z) !== MaterialId.BEDROCK) {
      if (rng.chance(0.55)) {
        world.set(x, topY - 1, z, MaterialId.ASH, true);
      }
    }
  }

  serialize(): VolcanoSnapshot {
    return {
      phase: this.phase,
      intensity: this.intensity,
      phaseTimer: this.phaseTimer,
      craterHeat: this.craterHeat,
      eruptionCount: this.eruptionCount,
      craterX: this.craterX,
      craterY: this.craterY,
      craterZ: this.craterZ,
    };
  }

  restore(snap: VolcanoSnapshot): void {
    this.phase = snap.phase;
    this.intensity = snap.intensity;
    this.phaseTimer = snap.phaseTimer;
    this.craterHeat = snap.craterHeat;
    this.eruptionCount = snap.eruptionCount;
    this.craterX = snap.craterX;
    this.craterY = snap.craterY;
    this.craterZ = snap.craterZ;
    this.shakeEnvelope = 0;
  }
}
