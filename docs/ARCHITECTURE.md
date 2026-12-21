# survivoors — Architecture Guide

## Core Design Principle: Single Authoritative State

`SimulationEngine` (`src/simulation/SimulationEngine.ts`) is the sole owner of world truth. Rendering (`DioramaScene`), audio (`AudioEngine`), and React UI (`useGameStore`) are strictly downstream projections.

- **Fixed-timestep simulation:** 20 Hz (`FIXED_DT = 0.05s`) with an accumulator clamped to `0.1s` real delta and bounded catch-up ticks (`4` ticks at `1×–2×`, `8` ticks at `5×–10×`) so tab switching never causes a runaway update spiral.
- **Deterministic PRNG:** `SeededRNG` (Mulberry32) with serializable integer state (`rngState`) drives terrain generation, fracture impulses, tree/character variants, and AI cooldowns.
- **UI Decoupling:** Voxels, fluids, and per-tick debris never live in React state. `GameController` pushes throttled `SimSummary` snapshots (~8 Hz) and discrete journal entries to Zustand.

## Module Breakdown

### 1. Voxel World & Chunk Meshing (`src/world/`, `src/rendering/ChunkMesher.ts`)
- **Volume:** `128 × 96 × 64` cells (`786,432` bytes in a single packed `Uint8Array`), divided into `8 × 6 × 4 = 192` chunks of `16³` voxels (`VOXEL_SCALE = 0.25`).
- **Cached Heightmap:** `heightMap: Uint8Array` tracks top solid `Y + 1` per `(x, z)` column, updated incrementally on every `set()`.
- **Dirty Chunk Scheduling:** Mutating a voxel marks its chunk and any edge-adjacent chunks dirty (ensuring seamless face culling and vertex AO across chunk seams). `DioramaScene` remeshes up to `14` dirty chunks per frame.
- **Micro-Voxel Naturalism:** `buildChunkGeometry` performs 6-neighbor face culling, 4-corner ambient occlusion with AO-aware diagonal flipping, linear sRGB color conversion, subtle geological strata modulation, soil wetness darkening, and custom `onBeforeCompile` micro-bevel edge shading.
- **Authoritative Raycasting:** `VoxelWorld.raycast()` implements 3D Amanatides–Woo DDA directly against the voxel array, eliminating mesh-collider drift.

### 2. Destruction, Structural Support & Debris (`src/simulation/destruction.ts`, `support.ts`, `debris.ts`)
- **Material Registry (`src/world/materials.ts`):** Defines linear color, strength (`0–100`, with `BEDROCK = 100`), density, friction, flammability, sound class, structural flag, and resource yield.
- **Support Solver (`SupportSystem`):** Disturbed bounding boxes are pushed into a capped queue (`max 24`). Each step performs bounded local BFS (`max 340` voxels per component). Disconnected components detach into real tumbling debris cubes.
- **Debris & Particle Pools (`DebrisSystem`):** Fixed-capacity pools (`maxDebris` adjustable `280 / 480 / 720` by quality preset; `maxParticles` up to `1100`). Gameplay-critical fragments (volcanic bombs and settleable rubble) take priority over decorative flecks. Physical debris collides against `VoxelWorld`, accounts for edge outflow, and settles conservatively into persistent `RUBBLE` or `COOLED_LAVA` voxels.

### 3. Surface Fluids, Heat & Volcano (`src/simulation/fluids.ts`, `volcano.ts`)
- **Water & Lava Flux:** Column heightfield arrays (`waterDepth`, `lavaDepth`, `lavaTemp`, `cooledAccum`, `heatField`, `wetness`) coupled to live `groundY` (solid ground excluding tree trunks/canopies). Conservative delta buffers enforce `outflow <= available depth`, preventing negative depths and NaN instability.
- **Cooling & Quenching:** Water-lava contact produces bounded steam bursts and accelerates cooling while consuming both fluids conservatively. Lava below `temp < 0.27` transfers volume into `cooledAccum`; each accumulated unit deposits a permanent `COOLED_LAVA` solid voxel and raises `groundY`.
- **Volcano State Machine:** Explicit phases (`DORMANT` → `UNREST` → `ERUPTING` → `FLOWING` → `QUIESCENT` → `DORMANT`) prevent concurrent duplicate emitters and retain all terrain/lava aftermath across cycles.

### 4. Civilization, Navigation & Recovery (`src/civilization/`)
- **Navigation (`NavGrid`):** `64 × 48` grid (`2×2` voxel cells) synchronized lazily when `terrainVersion` changes and periodically for heat/lava hazards. Deep water (`> 0.72`) is impassable unless bridged by intact `BRIDGE_WOOD`. Bounded A* (`maxExpanded = 480`) returns `null` when routes are severed.
- **Utility AI (`CivilizationSystem`):** Persistent villagers evaluate local hazards (heat, lava, tremors, nearby alarmed peers), biological needs (thirst, hunger, energy), community recovery (salvage rubble, repair damaged structures, construct staged emergency camps from real wood/stone stocks), and baseline jobs (farming, timber gathering, scouting).
- **Structure Integrity (`src/world/structures.ts`):** Every building, bridge, and farm computes integrity directly from remaining live voxels inside its footprint. Progressive construction/repair places actual voxel layers (`foundation → frame → roof`).

### 5. Event Bus, Journal & Persistence (`src/core/`, `src/persistence/`)
- **Event Bus:** Typed events (`terrain_changed`, `volcano_phase_changed`, `structure_damaged`, `camp_established`, `shelter_built`, `settlement_relocated`, `settlement_abandoned`, `river_diverted`, etc.) decouple simulation, audio, and UI notifications.
- **Persistence:** `exportSave()` settles pending settleable debris, RLE-encodes the `Uint8Array` voxel buffer, and stores full world/fluid/volcano/civilization/RNG/journal state in IndexedDB (`survivoors_storage_v1`, schema `version: 1`) with `localStorage` fallback. Settings persist separately.

## Extending the Game

- **Add a Material:** Add an entry to `MaterialId` and `MATERIALS` in `src/world/materials.ts`. Meshing, debris color, flammability, and impact sound automatically inherit its properties.
- **Add a Disaster / Tool:** Implement the authoritative world-mutation function in `src/simulation/`, expose a `SimulationEngine` method + typed event in `EventBus`, add a `ToolId` entry in `src/core/types.ts`, wire pointer handling in `GameController.ts`, and add its button & contextual sliders in `HudOverlay.tsx`.
- **Add a Wildlife Species or Structure Blueprint:** Extend `buildStructureVoxels` in `src/world/structures.ts` or add a new smooth procedural mesh builder in `src/rendering/CharacterRenderer.ts`.
