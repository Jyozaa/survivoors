# survivoors — Architecture Guide

## Core Principle: Single Authoritative World State

`SimulationEngine` (`src/simulation/SimulationEngine.ts`) owns all simulation truth. Three.js rendering (`DioramaScene`), Web Audio synthesis (`AudioEngine`), and the React HUD (`useGameStore`) are decoupled read-only projections.

- **Centralized World Configuration (`src/world/worldConfig.ts`):** Defines `WORLD_CONFIG = { sizeX: 192, sizeZ: 192, sizeY: 64, chunkSize: 16, voxelScale: 0.25, navCellSize: 2 }`. Chunks (`12 × 12 × 4 = 576`), fluids (`192 × 192 = 36,864` columns), navigation (`96 × 96 = 9,216` nodes), and world bounds all derive dynamically from this config.
- **Fixed-Timestep Clock:** 20 Hz (`FIXED_DT = 0.05s`) with clamped frame deltas (`<= 0.1s`) and bounded catch-up ticks (`4` ticks at `1×–2×`, `8` ticks at `5×–10×`).

## Subsystems

### 1. Square Micro-Voxel World & Chunk Meshing (`src/world/`, `src/rendering/ChunkMesher.ts`)
- Packed `Uint8Array` voxel grid (`2,359,296` bytes), cached `heightMap`, and boundary-aware dirty chunk marking.
- `generateSleepingMountain()` places the volcano, dual lakes, river + brook, 4 bridges, 15 buildings, 5 farms, 3 natural refuge highlands, and ~155 trees using normalized regional coordinates.
- Incremental chunk remeshing (`<= 16` dirty chunks/frame) with 6-neighbor face culling, baked 4-corner vertex AO, linear sRGB palette accuracy, wetness darkening, and custom micro-bevel GLSL edge shading.
- 3D Amanatides–Woo DDA raycasting operates directly on `VoxelWorld`.

### 2. Mathematically Framed Orthographic Camera (`src/rendering/DioramaScene.ts`)
- True `THREE.OrthographicCamera` avoids perspective warping and preserves architectural miniature proportions.
- `computeMathematicalFraming()` projects the 8 corners of the stable world AABB (`[-halfW, +halfW] × [0, maxTerrainY] × [-halfD, +halfD]`) into the default 3/4 camera basis (`yaw = 0.72 rad`, `pitch = 0.59 rad`) to compute the exact world-space target centering the island horizontally and vertically, plus aspect-ratio-safe orthographic frustum dimensions.
- Resize recomputes framing cleanly; zoom-to-pointer, orbit, pan, `R` recenter, and villager follow (exited automatically by orbit/pan/`Esc`) keep composition intentional. Disaster camera shake offsets only render position and respects `reducedMotion`.

### 3. Sculpted Non-Blocky Characters (`src/rendering/CharacterMesher.ts`, `CharacterRenderer.ts`)
- Shared `LatheGeometry` anatomical meshes (tapered cranium, neck, belted tunic & flared skirt torsos, draped scout cloak, straw sunhats) paired with contoured 2-segment arms (`shoulder → elbow → forearm → hand`), 2-segment legs (`hip → knee → calf → boot`), subtle facial features, 6 hairstyles, and role props (builder aprons & mallets, farmer hoes & rolled sleeves, forager wicker baskets, scout satchels).
- Velocity-driven stride, smooth yaw interpolation (`wrapAngle`), startled jump recoil, carrying attachment (`wood` logs / `stone` block / `food` sack), and task-specific performing poses (`farming`, `building`, `repairing`, `gathering_wood`, `salvaging`, `seeking_water`, `eating`, `resting`, `socializing`, `trapped`).

### 4. Scalable Navigation & Movement (`src/civilization/navigation.ts`)
- **`96 × 96` Dynamic Grid:** Updates incrementally via `markRegionDirty()` on every `terrain_changed` event plus periodic hazard/water refresh.
- **Connected Components (`regionId`):** Recomputed lazily (throttled during rapid lava deposition) so unreachable targets across severed rivers or moats reject in **O(1)** without burning A* node budget.
- **Strict Rules:**
  - Bridge cells require `>= 2` intact `BRIDGE_WOOD` deck voxels and non-submerged depth.
  - Diagonal movement strictly checks both adjacent cardinal cells for walkability and step-height (`<= 2` voxels), preventing corner cutting.
  - Admissible A* heuristic (`Euclidean * 0.72`, strictly `<=` road cost `0.75`) with binary min-heap and adaptive distance-scaled budgets (`1,000–4,200` nodes), returning structured `PathResult` (`success | unreachable | budget_exceeded | invalid_start | invalid_target`).
- **Validated Continuous Movement & Spatial Hash:** `SpatialHash` provides O(1) nearby-villager separation, and `validateContinuousStep()` rejects any avoidance vector that would step into walls, cliffs, deep water, lava, or off-world. Rolling progress tracking detects stuck villagers and triggers replanning + failure memory.

### 5. Interruptible Utility AI & Recovery Projects (`src/civilization/utilityAI.ts`, `civilization.ts`)
- **Action Lifecycle:** Explicit `actionPhase` (`selecting → navigating → performing → interrupted`). Work timers never advance while navigating.
- **Emergency Overrides:** `needsEmergencyInterrupt()` runs prior to utility scoring and immediately interrupts active work, releases resource/project reservations, zeroes timers, triggers a brief `startled` reaction, and plans multi-candidate reachable evacuation. Evacuating villagers who reach a safe refuge hold safely instead of re-startling, while mid-route lava encroachment immediately triggers dynamic rerouting.
- **Arrival & Target Validation:** `isTargetStillValid()` verifies physical proximity, target existence, and safety before entering and before completing `performing` (preventing remote drinking, harvesting ruined farms, or building from afar).
- **Utility Scoring & Failure Memory:** Normalized curves weighted by role (`farmer`, `builder`, `forager`, `scout`) and personality (`caution`, `curiosity`, `diligence`, `sociability`) rank eligible actions and store `lastUtilityScores` for the inspector and `D` debug overlay. Failed destinations enter bounded `failedTargets` cleared on `navRevision` changes or expiry.
- **Recovery Projects:** `ConstructionProject` tracks material delivery, work progress, and worker assignment across multiple evaluated candidate sites, progressively building real voxel stages (`foundation → frame → roof`), repairing damaged bridges/cottages, supporting secondary camps/relocation, or declining honestly to `Abandoned`.

### 6. Fluids, Heat, Support & Persistence (`src/simulation/`, `src/persistence/`)
- `FluidHeatSystem` uses incremental `markGroundDirty()` updates on `terrain_changed` to avoid full 36,864-column scans during lava solidification, keeping 20 Hz updates fast on the `192 × 192` island.
- `SAVE_SCHEMA_VERSION = 2` persists dimensions (`sizeX`, `sizeZ`, `sizeY`), RLE voxels, fluids, heat, volcano state, projects, villagers, RNG state, and journal under `sleeping_mountain_slot_v2`, preserving legacy `v1` saves untouched with an informative error message if loaded.
