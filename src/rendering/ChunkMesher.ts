import * as THREE from 'three';
import { hash3 } from '@/core/rng';
import { getMaterial, MaterialId } from '@/world/materials';
import { CHUNK_SIZE, VOXEL_SCALE, VoxelWorld } from '@/world/VoxelWorld';

interface FaceDef {
  dir: [number, number, number];
  corners: Array<[number, number, number]>;
  uvs: Array<[number, number]>;
  isTop: boolean;
  isBottom: boolean;
  shade: number;
}

const FACES: FaceDef[] = [
  // +Y (top)
  {
    dir: [0, 1, 0],
    corners: [
      [0, 1, 1],
      [1, 1, 1],
      [1, 1, 0],
      [0, 1, 0],
    ],
    uvs: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    isTop: true,
    isBottom: false,
    shade: 1.04,
  },
  // -Y (bottom)
  {
    dir: [0, -1, 0],
    corners: [
      [0, 0, 0],
      [1, 0, 0],
      [1, 0, 1],
      [0, 0, 1],
    ],
    uvs: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    isTop: false,
    isBottom: true,
    shade: 0.56,
  },
  // +X (east)
  {
    dir: [1, 0, 0],
    corners: [
      [1, 0, 1],
      [1, 0, 0],
      [1, 1, 0],
      [1, 1, 1],
    ],
    uvs: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    isTop: false,
    isBottom: false,
    shade: 0.90,
  },
  // -X (west)
  {
    dir: [-1, 0, 0],
    corners: [
      [0, 0, 0],
      [0, 0, 1],
      [0, 1, 1],
      [0, 1, 0],
    ],
    uvs: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    isTop: false,
    isBottom: false,
    shade: 0.78,
  },
  // +Z (south / front)
  {
    dir: [0, 0, 1],
    corners: [
      [0, 0, 1],
      [1, 0, 1],
      [1, 1, 1],
      [0, 1, 1],
    ],
    uvs: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    isTop: false,
    isBottom: false,
    shade: 0.94,
  },
  // -Z (north / back)
  {
    dir: [0, 0, -1],
    corners: [
      [1, 0, 0],
      [0, 0, 0],
      [0, 1, 0],
      [1, 1, 0],
    ],
    uvs: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    isTop: false,
    isBottom: false,
    shade: 0.82,
  },
];

const AO_TABLE = [0.60, 0.76, 0.89, 1.0];

function computeVertexAO(
  world: VoxelWorld,
  x: number,
  y: number,
  z: number,
  nx: number,
  ny: number,
  nz: number,
  cx: number,
  cy: number,
  cz: number
): number {
  // Determine tangent offsets pointing outward from voxel center along this face corner
  const ox = cx === 0 ? -1 : 1;
  const oy = cy === 0 ? -1 : 1;
  const oz = cz === 0 ? -1 : 1;

  let s1 = 0;
  let s2 = 0;
  let c = 0;

  if (nx !== 0) {
    const px = x + nx;
    s1 = world.get(px, y + oy, z) !== MaterialId.AIR ? 1 : 0;
    s2 = world.get(px, y, z + oz) !== MaterialId.AIR ? 1 : 0;
    c = s1 && s2 ? 1 : world.get(px, y + oy, z + oz) !== MaterialId.AIR ? 1 : 0;
  } else if (ny !== 0) {
    const py = y + ny;
    s1 = world.get(x + ox, py, z) !== MaterialId.AIR ? 1 : 0;
    s2 = world.get(x, py, z + oz) !== MaterialId.AIR ? 1 : 0;
    c = s1 && s2 ? 1 : world.get(x + ox, py, z + oz) !== MaterialId.AIR ? 1 : 0;
  } else {
    const pz = z + nz;
    s1 = world.get(x + ox, y, pz) !== MaterialId.AIR ? 1 : 0;
    s2 = world.get(x, y + oy, pz) !== MaterialId.AIR ? 1 : 0;
    c = s1 && s2 ? 1 : world.get(x + ox, y + oy, pz) !== MaterialId.AIR ? 1 : 0;
  }

  return AO_TABLE[3 - (s1 + s2 + c)];
}

/**
 * Builds an optimized, face-culled, vertex-AO micro-voxel BufferGeometry for a single 16^3 chunk.
 * Returns null if the chunk has no exposed faces.
 */
export function buildChunkGeometry(
  world: VoxelWorld,
  cx: number,
  cy: number,
  cz: number,
  wetnessField?: Float32Array
): THREE.BufferGeometry | null {
  const startX = cx * CHUNK_SIZE;
  const startY = cy * CHUNK_SIZE;
  const startZ = cz * CHUNK_SIZE;

  const endX = Math.min(world.sizeX, startX + CHUNK_SIZE);
  const endY = Math.min(world.sizeY, startY + CHUNK_SIZE);
  const endZ = Math.min(world.sizeZ, startZ + CHUNK_SIZE);

  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const halfX = world.sizeX * 0.5;
  const halfZ = world.sizeZ * 0.5;
  let vertCount = 0;

  for (let y = startY; y < endY; y++) {
    for (let z = startZ; z < endZ; z++) {
      for (let x = startX; x < endX; x++) {
        const matId = world.getFast(x, y, z);
        if (matId === MaterialId.AIR) continue;

        const mat = getMaterial(matId);
        // Deterministic subtle handcrafted variation (multiplicative for linear color fidelity)
        const vHash = hash3(x, y, z, 919);
        const toneMul = 1.0 + (vHash - 0.5) * 2 * mat.variation * 1.35;

        // Subtle geological horizontal strata banding on rock layers
        const strataMul =
          matId === MaterialId.DEEP_ROCK || matId === MaterialId.ROCK || matId === MaterialId.VOLCANIC_ROCK
            ? 1.0 + Math.sin(y * 0.85 + x * 0.08 + z * 0.06) * 0.08
            : 1.0;

        // Wet soil/sand darkening if rainfall/water soaked
        let wetDarken = 1.0;
        if (wetnessField && (matId === MaterialId.GRASS || matId === MaterialId.SOIL || matId === MaterialId.TOPSOIL || matId === MaterialId.SAND || matId === MaterialId.FARM)) {
          const w = wetnessField[z * world.sizeX + x];
          if (w > 0.02) {
            wetDarken = 1.0 - Math.min(0.28, w * 0.28);
          }
        }

        // Exposed cuboid outer border face gets slightly cleaner geological sheen
        const isCuboidSide = x === 0 || x === world.sizeX - 1 || z === 0 || z === world.sizeZ - 1;

        for (let f = 0; f < 6; f++) {
          const face = FACES[f];
          const [nx, ny, nz] = face.dir;
          const neighbor = world.get(x + nx, y + ny, z + nz);
          if (neighbor !== MaterialId.AIR) continue;

          // Base color: use sideColor on non-top faces for grass/farm
          const baseRGB = !face.isTop && mat.sideColor ? mat.sideColor : mat.color;
          let r = baseRGB[0] * toneMul * strataMul;
          let g = baseRGB[1] * toneMul * strataMul;
          let b = baseRGB[2] * toneMul * strataMul;

          // Occasional wildflower warm/cream accents on FLOWER_GRASS tops (linear RGB)
          if (face.isTop && matId === MaterialId.FLOWER_GRASS && vHash > 0.78) {
            if (vHash > 0.90) {
              r = 0.68;
              g = 0.50;
              b = 0.16; // muted gold buttercup
            } else {
              r = 0.66;
              g = 0.62;
              b = 0.52; // soft cream daisy
            }
          }

          // Subtle darker rows on cultivated farm plots
          if (face.isTop && matId === MaterialId.FARM && (x + z) % 2 === 0) {
            r *= 0.88;
            g *= 0.90;
            b *= 0.86;
          }

          const aoVals: [number, number, number, number] = [1, 1, 1, 1];
          for (let c = 0; c < 4; c++) {
            const [vx, vy, vz] = face.corners[c];
            const wx = (x + vx - halfX) * VOXEL_SCALE;
            const wy = (y + vy) * VOXEL_SCALE;
            const wz = (z + vz - halfZ) * VOXEL_SCALE;
            positions.push(wx, wy, wz);
            normals.push(nx, ny, nz);
            uvs.push(face.uvs[c][0], face.uvs[c][1]);

            const ao = isCuboidSide && ((nx !== 0 && (x === 0 || x === world.sizeX - 1)) || (nz !== 0 && (z === 0 || z === world.sizeZ - 1)))
              ? 0.98
              : computeVertexAO(world, x, y, z, nx, ny, nz, vx, vy, vz);
            aoVals[c] = ao;

            const shade = face.shade * ao * wetDarken;
            colors.push(
              Math.max(0, Math.min(1, r * shade)),
              Math.max(0, Math.min(1, g * shade)),
              Math.max(0, Math.min(1, b * shade))
            );
          }

          // Flip quad diagonal according to AO to prevent shading anisotropy artifacts
          if (aoVals[0] + aoVals[2] > aoVals[1] + aoVals[3]) {
            indices.push(vertCount, vertCount + 1, vertCount + 2, vertCount, vertCount + 2, vertCount + 3);
          } else {
            indices.push(vertCount + 1, vertCount + 2, vertCount + 3, vertCount + 1, vertCount + 3, vertCount);
          }
          vertCount += 4;
        }
      }
    }
  }

  if (vertCount === 0) return null;

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Shared handcrafted micro-voxel material with subtle per-voxel edge bevel/grout shading
 * via onBeforeCompile so the diorama reads clearly as tiny cubic blocks up close
 * without noisy textures or plastic glare.
 */
export function createVoxelTerrainMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.02,
    flatShading: false,
  });

  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vVoxelUv;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vVoxelUv = uv;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vVoxelUv;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // Subtle tactile micro-block bevel/grout along outer 7% of each voxel face
        vec2 edgeDist = min(vVoxelUv, 1.0 - vVoxelUv);
        float minEdge = min(edgeDist.x, edgeDist.y);
        float microEdge = smoothstep(0.0, 0.085, minEdge);
        diffuseColor.rgb *= mix(0.91, 1.015, microEdge);`
      );
  };

  return mat;
}
