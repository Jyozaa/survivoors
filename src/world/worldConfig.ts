/**
 * Centralized world geometry and navigation configuration.
 * All terrain, chunking, fluid, physics, navigation, and camera systems derive from this config.
 */
export interface WorldDimensions {
  readonly sizeX: number;
  readonly sizeZ: number;
  readonly sizeY: number;
  readonly chunkSize: number;
  readonly voxelScale: number;
  readonly navCellSize: number;
}

export const WORLD_CONFIG: WorldDimensions = {
  sizeX: 192,
  sizeZ: 192,
  sizeY: 64,
  chunkSize: 16,
  voxelScale: 0.25,
  navCellSize: 2,
} as const;

export const WORLD_SIZE_X = WORLD_CONFIG.sizeX;
export const WORLD_SIZE_Z = WORLD_CONFIG.sizeZ;
export const WORLD_SIZE_Y = WORLD_CONFIG.sizeY;
export const CHUNK_SIZE = WORLD_CONFIG.chunkSize;
export const VOXEL_SCALE = WORLD_CONFIG.voxelScale;
export const NAV_CELL_SIZE = WORLD_CONFIG.navCellSize;

export const CHUNKS_X = WORLD_SIZE_X / CHUNK_SIZE; // 12
export const CHUNKS_Z = WORLD_SIZE_Z / CHUNK_SIZE; // 12
export const CHUNKS_Y = WORLD_SIZE_Y / CHUNK_SIZE; // 4
export const TOTAL_CHUNKS = CHUNKS_X * CHUNKS_Z * CHUNKS_Y; // 576

export const NAV_GRID_W = WORLD_SIZE_X / NAV_CELL_SIZE; // 96
export const NAV_GRID_H = WORLD_SIZE_Z / NAV_CELL_SIZE; // 96

/** Helper for converting normalized [0, 1] island coordinates to integer voxel coords */
export function normToVoxelX(nx: number, sizeX = WORLD_SIZE_X): number {
  return Math.max(0, Math.min(sizeX - 1, Math.round(nx * (sizeX - 1))));
}

export function normToVoxelZ(nz: number, sizeZ = WORLD_SIZE_Z): number {
  return Math.max(0, Math.min(sizeZ - 1, Math.round(nz * (sizeZ - 1))));
}
