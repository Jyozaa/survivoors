import { MaterialId } from './materials';
import {
  CHUNK_SIZE,
  CHUNKS_X,
  CHUNKS_Y,
  CHUNKS_Z,
  TOTAL_CHUNKS,
  VOXEL_SCALE,
  WORLD_CONFIG,
  WORLD_SIZE_X,
  WORLD_SIZE_Y,
  WORLD_SIZE_Z,
} from './worldConfig';

export {
  CHUNK_SIZE,
  CHUNKS_X,
  CHUNKS_Y,
  CHUNKS_Z,
  TOTAL_CHUNKS,
  VOXEL_SCALE,
  WORLD_CONFIG,
  WORLD_SIZE_X,
  WORLD_SIZE_Y,
  WORLD_SIZE_Z,
};

export interface VoxelRaycastHit {
  x: number;
  y: number;
  z: number;
  normalX: number;
  normalY: number;
  normalZ: number;
  materialId: MaterialId;
  distance: number;
}

/**
 * Single authoritative voxel grid for the entire square miniature island.
 * Packed Uint8Array storage, cached column heightmap, and dirty-chunk tracking.
 */
export class VoxelWorld {
  readonly sizeX: number;
  readonly sizeZ: number;
  readonly sizeY: number;
  readonly chunkSize: number;
  readonly chunksX: number;
  readonly chunksZ: number;
  readonly chunksY: number;
  readonly totalChunks: number;

  /** Indexed as (y * sizeZ + z) * sizeX + x */
  readonly data: Uint8Array;
  /** Top solid voxel Y + 1 (0 if column is empty). Indexed as z * sizeX + x */
  readonly heightMap: Uint8Array;
  /** Dirty chunk flags. Indexed as (cy * chunksZ + cz) * chunksX + cx */
  readonly dirtyChunks: Uint8Array;
  /** Monotonic counter incremented on every voxel edit */
  terrainVersion = 0;

  constructor(
    sizeX = WORLD_CONFIG.sizeX,
    sizeZ = WORLD_CONFIG.sizeZ,
    sizeY = WORLD_CONFIG.sizeY,
    chunkSize = WORLD_CONFIG.chunkSize
  ) {
    this.sizeX = sizeX;
    this.sizeZ = sizeZ;
    this.sizeY = sizeY;
    this.chunkSize = chunkSize;
    this.chunksX = Math.ceil(sizeX / chunkSize);
    this.chunksZ = Math.ceil(sizeZ / chunkSize);
    this.chunksY = Math.ceil(sizeY / chunkSize);
    this.totalChunks = this.chunksX * this.chunksZ * this.chunksY;

    this.data = new Uint8Array(this.sizeX * this.sizeZ * this.sizeY);
    this.heightMap = new Uint8Array(this.sizeX * this.sizeZ);
    this.dirtyChunks = new Uint8Array(this.totalChunks);
    this.dirtyChunks.fill(1);
  }

  inBounds(x: number, y: number, z: number): boolean {
    return x >= 0 && x < this.sizeX && y >= 0 && y < this.sizeY && z >= 0 && z < this.sizeZ;
  }

  index(x: number, y: number, z: number): number {
    return (y * this.sizeZ + z) * this.sizeX + x;
  }

  colIndex(x: number, z: number): number {
    return z * this.sizeX + x;
  }

  chunkIndex(cx: number, cy: number, cz: number): number {
    return (cy * this.chunksZ + cz) * this.chunksX + cx;
  }

  get(x: number, y: number, z: number): MaterialId {
    if (x < 0 || x >= this.sizeX || y < 0 || y >= this.sizeY || z < 0 || z >= this.sizeZ) {
      return MaterialId.AIR;
    }
    return this.data[(y * this.sizeZ + z) * this.sizeX + x] as MaterialId;
  }

  /** Fast unchecked get when caller already verified bounds */
  getFast(x: number, y: number, z: number): MaterialId {
    return this.data[(y * this.sizeZ + z) * this.sizeX + x] as MaterialId;
  }

  set(x: number, y: number, z: number, mat: MaterialId, markDirty = true): boolean {
    if (x < 0 || x >= this.sizeX || y < 0 || y >= this.sizeY || z < 0 || z >= this.sizeZ) {
      return false;
    }
    const idx = (y * this.sizeZ + z) * this.sizeX + x;
    if (this.data[idx] === mat) return false;
    this.data[idx] = mat;

    // Update column heightMap
    const cIdx = z * this.sizeX + x;
    const prevTop = this.heightMap[cIdx];
    if (mat !== MaterialId.AIR) {
      if (y + 1 > prevTop) {
        this.heightMap[cIdx] = y + 1;
      }
    } else if (y + 1 === prevTop) {
      let ny = y - 1;
      while (ny >= 0 && this.data[(ny * this.sizeZ + z) * this.sizeX + x] === MaterialId.AIR) {
        ny--;
      }
      this.heightMap[cIdx] = ny + 1;
    }

    if (markDirty) {
      this.markVoxelDirty(x, y, z);
      this.terrainVersion++;
    }
    return true;
  }

  /** Returns top solid Y + 1 (surface height in voxel units, 0 if empty) */
  getSurfaceHeight(x: number, z: number): number {
    const xi = Math.max(0, Math.min(this.sizeX - 1, Math.floor(x)));
    const zi = Math.max(0, Math.min(this.sizeZ - 1, Math.floor(z)));
    return this.heightMap[zi * this.sizeX + xi];
  }

  /** Returns solid terrain height excluding tree canopies/trunks (for fluids & walking) */
  getGroundHeight(x: number, z: number): number {
    const xi = Math.max(0, Math.min(this.sizeX - 1, Math.floor(x)));
    const zi = Math.max(0, Math.min(this.sizeZ - 1, Math.floor(z)));
    let y = this.heightMap[zi * this.sizeX + xi] - 1;
    while (y >= 0) {
      const m = this.data[(y * this.sizeZ + zi) * this.sizeX + xi] as MaterialId;
      if (m !== MaterialId.AIR && m !== MaterialId.FOLIAGE && m !== MaterialId.WOOD) {
        return y + 1;
      }
      y--;
    }
    return 0;
  }

  recomputeHeightMap(): void {
    for (let z = 0; z < this.sizeZ; z++) {
      for (let x = 0; x < this.sizeX; x++) {
        let top = 0;
        for (let y = this.sizeY - 1; y >= 0; y--) {
          if (this.data[(y * this.sizeZ + z) * this.sizeX + x] !== MaterialId.AIR) {
            top = y + 1;
            break;
          }
        }
        this.heightMap[z * this.sizeX + x] = top;
      }
    }
  }

  markAllDirty(): void {
    this.dirtyChunks.fill(1);
    this.terrainVersion++;
  }

  markVoxelDirty(x: number, y: number, z: number): void {
    const cs = this.chunkSize;
    const cx = Math.floor(x / cs);
    const cy = Math.floor(y / cs);
    const cz = Math.floor(z / cs);
    this.dirtyChunks[this.chunkIndex(cx, cy, cz)] = 1;

    const lx = x % cs;
    const ly = y % cs;
    const lz = z % cs;
    const last = cs - 1;

    if (lx === 0 && cx > 0) this.dirtyChunks[this.chunkIndex(cx - 1, cy, cz)] = 1;
    if (lx === last && cx < this.chunksX - 1) this.dirtyChunks[this.chunkIndex(cx + 1, cy, cz)] = 1;
    if (ly === 0 && cy > 0) this.dirtyChunks[this.chunkIndex(cx, cy - 1, cz)] = 1;
    if (ly === last && cy < this.chunksY - 1) this.dirtyChunks[this.chunkIndex(cx, cy + 1, cz)] = 1;
    if (lz === 0 && cz > 0) this.dirtyChunks[this.chunkIndex(cx, cy, cz - 1)] = 1;
    if (lz === last && cz < this.chunksZ - 1) this.dirtyChunks[this.chunkIndex(cx, cy, cz + 1)] = 1;

    if (lx === 0 && lz === 0 && cx > 0 && cz > 0) this.dirtyChunks[this.chunkIndex(cx - 1, cy, cz - 1)] = 1;
    if (lx === last && lz === 0 && cx < this.chunksX - 1 && cz > 0) this.dirtyChunks[this.chunkIndex(cx + 1, cy, cz - 1)] = 1;
    if (lx === 0 && lz === last && cx > 0 && cz < this.chunksZ - 1) this.dirtyChunks[this.chunkIndex(cx - 1, cy, cz + 1)] = 1;
    if (lx === last && lz === last && cx < this.chunksX - 1 && cz < this.chunksZ - 1) this.dirtyChunks[this.chunkIndex(cx + 1, cy, cz + 1)] = 1;
  }

  worldToVoxel(wx: number, wy: number, wz: number): [number, number, number] {
    return [
      wx / VOXEL_SCALE + this.sizeX * 0.5,
      wy / VOXEL_SCALE,
      wz / VOXEL_SCALE + this.sizeZ * 0.5,
    ];
  }

  voxelToWorld(vx: number, vy: number, vz: number): [number, number, number] {
    return [
      (vx - this.sizeX * 0.5) * VOXEL_SCALE,
      vy * VOXEL_SCALE,
      (vz - this.sizeZ * 0.5) * VOXEL_SCALE,
    ];
  }

  /**
   * 3D Amanatides-Woo DDA raycast directly against the authoritative voxel volume.
   * Origin and direction are in voxel coordinates.
   */
  raycast(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxDist = 520
  ): VoxelRaycastHit | null {
    let tMin = 0;
    let tMax = maxDist;

    const invDx = dx !== 0 ? 1 / dx : Infinity;
    const invDy = dy !== 0 ? 1 / dy : Infinity;
    const invDz = dz !== 0 ? 1 / dz : Infinity;

    const tx1 = (0 - ox) * invDx;
    const tx2 = (this.sizeX - ox) * invDx;
    tMin = Math.max(tMin, Math.min(tx1, tx2));
    tMax = Math.min(tMax, Math.max(tx1, tx2));

    const ty1 = (0 - oy) * invDy;
    const ty2 = (this.sizeY - oy) * invDy;
    tMin = Math.max(tMin, Math.min(ty1, ty2));
    tMax = Math.min(tMax, Math.max(ty1, ty2));

    const tz1 = (0 - oz) * invDz;
    const tz2 = (this.sizeZ - oz) * invDz;
    tMin = Math.max(tMin, Math.min(tz1, tz2));
    tMax = Math.min(tMax, Math.max(tz1, tz2));

    if (tMax < tMin || tMax < 0) return null;

    const startT = Math.max(0, tMin - 0.001);
    const px = ox + dx * startT;
    const py = oy + dy * startT;
    const pz = oz + dz * startT;

    let x = Math.floor(px);
    let y = Math.floor(py);
    let z = Math.floor(pz);

    const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
    const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0;
    const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;

    const tDeltaX = stepX !== 0 ? Math.abs(1 / dx) : Infinity;
    const tDeltaY = stepY !== 0 ? Math.abs(1 / dy) : Infinity;
    const tDeltaZ = stepZ !== 0 ? Math.abs(1 / dz) : Infinity;

    let tMaxX = stepX > 0 ? (x + 1 - px) * tDeltaX : stepX < 0 ? (px - x) * tDeltaX : Infinity;
    let tMaxY = stepY > 0 ? (y + 1 - py) * tDeltaY : stepY < 0 ? (py - y) * tDeltaY : Infinity;
    let tMaxZ = stepZ > 0 ? (z + 1 - pz) * tDeltaZ : stepZ < 0 ? (pz - z) * tDeltaZ : Infinity;

    let normalX = 0;
    let normalY = 1;
    let normalZ = 0;
    let t = startT;

    const maxSteps = this.sizeX + this.sizeZ + this.sizeY + 120;
    for (let i = 0; i < maxSteps; i++) {
      if (this.inBounds(x, y, z)) {
        const mat = this.getFast(x, y, z);
        if (mat !== MaterialId.AIR) {
          return { x, y, z, normalX, normalY, normalZ, materialId: mat, distance: t };
        }
      }

      if (tMaxX < tMaxY) {
        if (tMaxX < tMaxZ) {
          x += stepX;
          t = startT + tMaxX;
          tMaxX += tDeltaX;
          normalX = -stepX;
          normalY = 0;
          normalZ = 0;
        } else {
          z += stepZ;
          t = startT + tMaxZ;
          tMaxZ += tDeltaZ;
          normalX = 0;
          normalY = 0;
          normalZ = -stepZ;
        }
      } else {
        if (tMaxY < tMaxZ) {
          y += stepY;
          t = startT + tMaxY;
          tMaxY += tDeltaY;
          normalX = 0;
          normalY = -stepY;
          normalZ = 0;
        } else {
          z += stepZ;
          t = startT + tMaxZ;
          tMaxZ += tDeltaZ;
          normalX = 0;
          normalY = 0;
          normalZ = -stepZ;
        }
      }

      if (t > tMax + 1) break;
    }

    return null;
  }

  /** Compact run-length encoding for IndexedDB persistence */
  encodeRLE(): number[] {
    const out: number[] = [];
    const data = this.data;
    let i = 0;
    const len = data.length;
    while (i < len) {
      const val = data[i];
      let run = 1;
      while (i + run < len && data[i + run] === val && run < 65535) {
        run++;
      }
      out.push(val, run);
      i += run;
    }
    return out;
  }

  decodeRLE(encoded: number[]): void {
    const data = this.data;
    data.fill(0);
    let offset = 0;
    for (let i = 0; i + 1 < encoded.length; i += 2) {
      const val = encoded[i] & 255;
      const run = encoded[i + 1];
      const end = Math.min(data.length, offset + run);
      for (let j = offset; j < end; j++) {
        data[j] = val;
      }
      offset = end;
      if (offset >= data.length) break;
    }
    this.recomputeHeightMap();
    this.markAllDirty();
  }
}
