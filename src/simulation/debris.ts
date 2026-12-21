import type { EventBus } from '@/core/eventBus';
import type { SeededRNG } from '@/core/rng';
import { getMaterial, MaterialId } from '@/world/materials';
import { VoxelWorld } from '@/world/VoxelWorld';

export interface DebrisItem {
  active: boolean;
  x: number; // voxel coordinates
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  vrx: number;
  vry: number;
  vrz: number;
  scale: number;
  materialId: MaterialId;
  r: number;
  g: number;
  b: number;
  emissive: number; // 0..1 for volcanic ejecta
  life: number;
  maxLife: number;
  bounces: number;
  canSettle: boolean;
  isVolcanicBomb: boolean;
}

export type ParticleKind = 'dust' | 'smoke' | 'ember' | 'steam' | 'splash' | 'rain' | 'ash' | 'leaf';

export interface VisualParticle {
  active: boolean;
  kind: ParticleKind;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  size: number;
  r: number;
  g: number;
  b: number;
  alpha: number;
  life: number;
  maxLife: number;
}

export interface WaterRipple {
  x: number;
  y: number;
  z: number;
  age: number;
  maxAge: number;
  maxRadius: number;
}

export interface BombImpactCallback {
  (x: number, y: number, z: number): void;
}

export class DebrisSystem {
  readonly debris: DebrisItem[];
  readonly particles: VisualParticle[];
  readonly ripples: WaterRipple[] = [];

  maxDebris: number;
  maxParticles: number;
  activeDebrisCount = 0;
  activeParticleCount = 0;
  settledRubbleCount = 0;
  edgeOutflowCount = 0;

  private debrisCursor = 0;
  private particleCursor = 0;

  constructor(maxDebris = 650, maxParticles = 1000) {
    this.maxDebris = maxDebris;
    this.maxParticles = maxParticles;

    this.debris = Array.from({ length: 800 }, () => ({
      active: false,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      rx: 0,
      ry: 0,
      rz: 0,
      vrx: 0,
      vry: 0,
      vrz: 0,
      scale: 1,
      materialId: MaterialId.ROCK,
      r: 0.5,
      g: 0.5,
      b: 0.5,
      emissive: 0,
      life: 0,
      maxLife: 4,
      bounces: 0,
      canSettle: false,
      isVolcanicBomb: false,
    }));

    this.particles = Array.from({ length: 1200 }, () => ({
      active: false,
      kind: 'dust',
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      size: 1,
      r: 0.8,
      g: 0.8,
      b: 0.8,
      alpha: 1,
      life: 0,
      maxLife: 1,
    }));
  }

  setQualityCap(quality: 'low' | 'medium' | 'high'): void {
    if (quality === 'low') {
      this.maxDebris = 280;
      this.maxParticles = 420;
    } else if (quality === 'medium') {
      this.maxDebris = 480;
      this.maxParticles = 750;
    } else {
      this.maxDebris = 720;
      this.maxParticles = 1100;
    }
  }

  spawnDebris(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    materialId: MaterialId,
    rng: SeededRNG,
    opts?: {
      scale?: number;
      canSettle?: boolean;
      emissive?: number;
      isVolcanicBomb?: boolean;
      maxLife?: number;
    }
  ): boolean {
    const cap = Math.min(this.maxDebris, this.debris.length);
    // Gameplay-important debris (volcanic bombs / settling rubble) can overwrite oldest decorative debris
    let slot = -1;
    for (let i = 0; i < cap; i++) {
      const idx = (this.debrisCursor + i) % cap;
      if (!this.debris[idx].active) {
        slot = idx;
        this.debrisCursor = (idx + 1) % cap;
        break;
      }
    }
    if (slot === -1) {
      if (opts?.isVolcanicBomb || opts?.canSettle) {
        for (let i = 0; i < cap; i++) {
          const idx = (this.debrisCursor + i) % cap;
          if (!this.debris[idx].isVolcanicBomb && !this.debris[idx].canSettle) {
            slot = idx;
            this.debrisCursor = (idx + 1) % cap;
            break;
          }
        }
      }
      if (slot === -1) return false;
    }

    const mat = getMaterial(materialId);
    const d = this.debris[slot];
    const tint = (rng.next() - 0.5) * 0.14;
    d.active = true;
    d.x = x;
    d.y = y;
    d.z = z;
    d.vx = vx;
    d.vy = vy;
    d.vz = vz;
    d.rx = rng.range(0, Math.PI * 2);
    d.ry = rng.range(0, Math.PI * 2);
    d.rz = rng.range(0, Math.PI * 2);
    d.vrx = rng.range(-7, 7);
    d.vry = rng.range(-7, 7);
    d.vrz = rng.range(-7, 7);
    d.scale = opts?.scale ?? rng.range(0.62, 1.08);
    d.materialId = materialId;
    d.r = Math.max(0, Math.min(1, mat.color[0] + tint));
    d.g = Math.max(0, Math.min(1, mat.color[1] + tint));
    d.b = Math.max(0, Math.min(1, mat.color[2] + tint));
    d.emissive = opts?.emissive ?? 0;
    d.life = 0;
    d.maxLife = opts?.maxLife ?? rng.range(3.2, 6.0);
    d.bounces = 0;
    d.canSettle = opts?.canSettle ?? false;
    d.isVolcanicBomb = opts?.isVolcanicBomb ?? false;
    return true;
  }

  spawnParticle(
    kind: ParticleKind,
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    size: number,
    color: [number, number, number],
    maxLife: number,
    alpha = 0.78
  ): void {
    const cap = Math.min(this.maxParticles, this.particles.length);
    let slot = -1;
    for (let i = 0; i < cap; i++) {
      const idx = (this.particleCursor + i) % cap;
      if (!this.particles[idx].active) {
        slot = idx;
        this.particleCursor = (idx + 1) % cap;
        break;
      }
    }
    if (slot === -1) {
      slot = this.particleCursor;
      this.particleCursor = (this.particleCursor + 1) % cap;
    }

    const p = this.particles[slot];
    p.active = true;
    p.kind = kind;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.size = size;
    p.r = color[0];
    p.g = color[1];
    p.b = color[2];
    p.alpha = alpha;
    p.life = 0;
    p.maxLife = maxLife;
  }

  addRipple(x: number, y: number, z: number, maxRadius = 3.5, maxAge = 1.4): void {
    if (this.ripples.length > 24) {
      this.ripples.shift();
    }
    this.ripples.push({ x, y, z, age: 0, maxAge, maxRadius });
  }

  step(
    dt: number,
    world: VoxelWorld,
    events: EventBus,
    rng: SeededRNG,
    onBombImpact?: BombImpactCallback
  ): void {
    const gravity = 34.0;
    let activeD = 0;

    for (let i = 0; i < this.debris.length; i++) {
      const d = this.debris[i];
      if (!d.active) continue;

      d.life += dt;
      if (d.life >= d.maxLife) {
        d.active = false;
        continue;
      }

      d.vy -= gravity * dt;
      const nx = d.x + d.vx * dt;
      const ny = d.y + d.vy * dt;
      const nz = d.z + d.vz * dt;

      d.rx += d.vrx * dt;
      d.ry += d.vry * dt;
      d.rz += d.vrz * dt;

      // Edge outflow outside diorama bounds
      if (nx < -2 || nx > world.sizeX + 2 || nz < -2 || nz > world.sizeZ + 2 || ny < -10) {
        d.active = false;
        this.edgeOutflowCount++;
        continue;
      }

      const gx = Math.floor(nx);
      const gy = Math.floor(ny);
      const gz = Math.floor(nz);

      if (world.inBounds(gx, gy, gz) && world.getFast(gx, gy, gz) !== MaterialId.AIR) {
        // Collision with authoritative terrain!
        if (d.isVolcanicBomb) {
          d.active = false;
          onBombImpact?.(gx, gy + 1, gz);
          continue;
        }

        const mat = getMaterial(d.materialId);
        d.bounces++;

        // Reflect vertical velocity with material damping
        if (d.vy < 0) {
          d.y = gy + 1.02;
          d.vy = -d.vy * (0.28 / Math.max(0.7, mat.density * 0.5));
          d.vx *= 1 - mat.friction * 0.55;
          d.vz *= 1 - mat.friction * 0.55;
          d.vrx *= 0.55;
          d.vry *= 0.55;
          d.vrz *= 0.55;
        } else {
          d.vx = -d.vx * 0.35;
          d.vz = -d.vz * 0.35;
        }

        const speedSq = d.vx * d.vx + d.vy * d.vy + d.vz * d.vz;
        if (d.bounces >= 2 && speedSq < 7.5) {
          // Settle into persistent rubble if eligible and space is open & supported
          if (d.canSettle) {
            const sx = Math.max(1, Math.min(world.sizeX - 2, Math.floor(d.x)));
            const sz = Math.max(1, Math.min(world.sizeZ - 2, Math.floor(d.z)));
            const sy = world.getSurfaceHeight(sx, sz);
            if (sy > 2 && sy < world.sizeY - 2) {
              const settleMat =
                d.emissive > 0.3
                  ? MaterialId.COOLED_LAVA
                  : d.materialId === MaterialId.ASH
                  ? MaterialId.ASH
                  : d.materialId === MaterialId.SOIL || d.materialId === MaterialId.TOPSOIL
                  ? MaterialId.SOIL
                  : MaterialId.RUBBLE;
              world.set(sx, sy, sz, settleMat, true);
              this.settledRubbleCount++;
              events.emit('debris_settled', { x: sx, y: sy, z: sz, materialId: settleMat });
            }
          } else if (rng.chance(0.25)) {
            this.spawnParticle('dust', d.x, d.y + 0.3, d.z, 0, 1.2, 0, 0.7, [d.r, d.g, d.b], 0.5, 0.45);
          }
          d.active = false;
          continue;
        }
      } else {
        d.x = nx;
        d.y = ny;
        d.z = nz;
      }

      // Volcanic bomb smoke/ember trail
      if (d.isVolcanicBomb && rng.chance(0.55)) {
        this.spawnParticle(
          'ember',
          d.x,
          d.y,
          d.z,
          rng.range(-1, 1),
          rng.range(0.5, 2.2),
          rng.range(-1, 1),
          0.65,
          [0.96, 0.62, 0.22],
          0.55,
          0.9
        );
      }

      activeD++;
    }
    this.activeDebrisCount = activeD;

    // Step lightweight visual particles
    let activeP = 0;
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        continue;
      }

      if (p.kind === 'rain') {
        p.vy = -34;
      } else if (p.kind === 'smoke' || p.kind === 'steam') {
        p.vy += 1.4 * dt;
        p.vx *= 0.98;
        p.vz *= 0.98;
        p.size += 1.2 * dt;
      } else if (p.kind === 'dust') {
        p.vy -= 2.0 * dt;
        p.vx *= 0.94;
        p.vz *= 0.94;
        p.size += 0.6 * dt;
      } else if (p.kind === 'ash' || p.kind === 'leaf') {
        p.vy = Math.max(-2.6, p.vy - 1.5 * dt);
        p.vx += Math.sin(p.life * 4 + i) * 1.2 * dt;
      } else if (p.kind === 'splash' || p.kind === 'ember') {
        p.vy -= 14 * dt;
      }

      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;

      if (p.kind === 'rain') {
        const surfY = world.getSurfaceHeight(p.x, p.z);
        if (p.y <= surfY) {
          p.active = false;
          continue;
        }
      }

      activeP++;
    }
    this.activeParticleCount = activeP;

    // Step water ripples
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const r = this.ripples[i];
      r.age += dt;
      if (r.age >= r.maxAge) {
        this.ripples.splice(i, 1);
      }
    }
  }

  /** Conservatively settle remaining settleable debris (used during save) */
  settlePendingForSave(world: VoxelWorld): void {
    for (const d of this.debris) {
      if (d.active && d.canSettle) {
        const sx = Math.max(1, Math.min(world.sizeX - 2, Math.floor(d.x)));
        const sz = Math.max(1, Math.min(world.sizeZ - 2, Math.floor(d.z)));
        const sy = world.getSurfaceHeight(sx, sz);
        if (sy > 2 && sy < world.sizeY - 2) {
          world.set(sx, sy, sz, d.emissive > 0.3 ? MaterialId.COOLED_LAVA : MaterialId.RUBBLE, true);
        }
      }
      d.active = false;
    }
    for (const p of this.particles) p.active = false;
    this.ripples.length = 0;
    this.activeDebrisCount = 0;
    this.activeParticleCount = 0;
  }

  clear(): void {
    for (const d of this.debris) d.active = false;
    for (const p of this.particles) p.active = false;
    this.ripples.length = 0;
    this.activeDebrisCount = 0;
    this.activeParticleCount = 0;
    this.settledRubbleCount = 0;
    this.edgeOutflowCount = 0;
  }
}
