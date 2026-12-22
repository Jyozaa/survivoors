# survivoors — Architecture Guide

## Core Principle: Single Authoritative World State

`SimulationEngine` (`src/simulation/SimulationEngine.ts`) owns all simulation truth. Three.js rendering (`DioramaScene`), Web Audio synthesis (`AudioEngine`), and the React HUD (`useGameStore`) are decoupled read-only projections.

- **Centralized World Configuration (`src/world/worldConfig.ts`):** Defines `WORLD_CONFIG = { sizeX: 192, sizeZ: 192, sizeY: 64, chunkSize: 16, voxelScale: 0.25, navCellSize: 2 }`. Chunks (`12 × 12 × 4 = 576`), fluids (`192 × 192 = 36,864` columns), navigation (`96 × 96 = 9,216` nodes), and camera framing all derive dynamically from this config.
- **Fixed-Timestep Clock & Interpolation:** 20 Hz (`FIXED_DT = 0.05s`) with clamped frame deltas (`<= 0.1s`), bounded catch-up ticks, exposed `getInterpolationAlpha()` for smooth 60–120 FPS character interpolation, and live `lastSimTickMs` / `effectiveSpeed` telemetry.

## Subsystems

### 1. Square Micro-Voxel World & Chunk Meshing (`src/world/`, `src/rendering/ChunkMesher.ts`)
- Packed `Uint8Array` voxel grid (`2,359,296` bytes), cached `heightMap`, and boundary-aware dirty chunk marking.
- `generateSleepingMountain()` places the volcano, dual lakes, river + brook, 4 bridges (with continuous diagonal rasterization and unique-voxel integrity accounting), 15 buildings with local physical inventories, 5 farms with staggered crop stages, 3 natural refuge highlands, and ~155 multi-species trees.
- Incremental chunk remeshing (`<= 16` dirty chunks/frame) with 6-neighbor face culling, baked 4-corner vertex AO, linear sRGB palette accuracy, wetness darkening, and custom micro-bevel GLSL edge shading.
- 3D Amanatides–Woo DDA raycasting operates directly on `VoxelWorld`.

### 2. Mathematically Framed Orthographic Camera & Lighting (`src/rendering/DioramaScene.ts`)
- True `THREE.OrthographicCamera` preserves architectural miniature proportions across desktop and portrait mobile (`430×932` uses tighter horizontal fill margin `1.04` vs desktop `1.14`).
- `computeMathematicalFraming()` projects the 8 corners of the stable world AABB into the default 3/4 camera basis (`yaw = 0.72 rad`, `pitch = 0.59 rad`) to center the island horizontally and vertically.
- Optional **Cinematic Observation Camera** gently orbits during Observation Mode (`H`) when enabled in Settings and cancels immediately on any manual orbit/pan/zoom input.
- Nighttime moonlight floor (`sunLight >= 0.76`, `fillLight >= 0.68`) keeps terrain, villagers, and village lanterns readable throughout the day/night cycle.
- Rolling 60-frame P95 frame-time tracker (`currentFrameTimeMsP95`) feeds live Settings diagnostics.

### 3. Sculpted Non-Blocky Characters, Grounded Props & Dirty-Tracked Fluids (`src/rendering/`)
- **`CharacterMesher.ts` & `CharacterRenderer.ts`:** Shared `LatheGeometry` anatomical meshes with articulated 2-segment arms/legs, 6 hairstyles, 4 garment types, role accessories, render-frame position interpolation (`prevX/Y/Z → x/y/z`), damped joint blending (`lerpAngle`), falling & wading animations, activity-driven tool visuals (`hoe`, `axe`, `hammer`, `basket`), physical `SalvageDeposit` piles, and grounded village props that drop or clear when terrain beneath them is destroyed.
- **`FluidRenderer.ts`:** Tracks `fluids.fluidRevision` so static/paused frames perform zero geometry rebuilds (throttled to ~12.5 Hz when actively flowing), and synthesizes vertical waterfall curtains + whitewater foam streaks at genuine elevation drops (`>= 1.15` voxels).
- **`DebrisRenderer.ts`:** Bounded cubic micro-voxel debris, smoke/ash/steam/ember/rain particles, and flat-bottomed stylized layered cloud banks.

### 4. Hybrid Dynamic Navigation (`src/civilization/navigation.ts`)
- **Strict Static vs. Dynamic Walkability:** `staticWalkable` (terrain geometry, slopes, walls, bridge continuity) is stored separately from `dynamicBlocked` (floodwater, lava). `updateDynamicFluidsAndHazards()` triggers on `fluids.fluidRevision` changes and automatically restores `walkable = 1` when floodwater drains or lava clears — without requiring terrain edits.
- **Bridge Physics & Continuity:** Bridge deck elevation ignores decorative 1-voxel railing posts (`bridgeMinY`) and checks water surface height (`groundY + waterDepth`) against bridge deck height (`elev - 0.35`) rather than raw riverbed depth. Multi-pass 8-neighbor continuity validation invalidates broken spans immediately.
- **Explicit Perimeter Interaction Points:** `computeStructureInteractionPoints()` and `pickBestInteractionPoint()` expose up to 6 walkable exterior/edge points (`entrance`, `loading`, `work`, `access`) per structure, eliminating blocked-center pathing failures.
- **Predictive Hazard Field (`predictedHazard`):** Downhill gradient diffusion from active lava/heat cells warns evacuating villagers away from low valleys in the path of oncoming lava.
- **Scalable A* & Continuous Movement Validation:** Admissible heuristic (`Euclidean * 0.72`), O(1) connected components (`regionId`), adaptive search budgets (`1,200–6,400` nodes), diagonal corner-cutting prevention, island-rim margin parity (`nx/nz` inset inside `validateContinuousStep` bounds), axis-aligned wall/corner sliding, and region-preserving `validateContinuousStep()`.

### 5. Authoritative Physical Economy, Agriculture, Utility AI & Recovery (`src/civilization/`)
- **Physical Local Inventories:** `StructureData.inventory` (`food`, `wood`, `stone`) and `reservedOut` provide transactional storage per storehouse, barn, and camp. Aggregate `civ.stocks` is a derived getter. Destroyed storehouses zero their inventory and drop physical `SalvageDeposit` piles.
- **Genuine Crop Lifecycle & Forest Renewal:** Farms advance through `uncultivated → planted → growing → mature → damaged` based on moisture, heat, and farmer tending; food enters storage only via physical harvesting and transport. Mature forests periodically sprout saplings on viable grassy clearings.
- **Interruptible Utility AI & Continuous Reconsideration:** Joint action + reachable-target evaluation with role and personality weights (`caution`, `curiosity`, `diligence`, `sociability`, `adaptability`, `cooperation`), unified `targetKey` failure memory, hard safety interrupts (`needsEmergencyInterrupt`), continuous survival reconsideration during routine tasks, partner-tracked socializing (live proximity + mutual facing), meaningful scouting into `CommunityKnowledge`, and personal `history` logs.
- **Physical Character Controller:** Vertical gravity (`-26 vox/s²`) when ground is carved beneath a villager, landing fall injury, impact blast shock injury, and deep-water wading slowdown/drowning.
- **Staged Construction & Multi-Community Recovery:** `ConstructionProject` tracks `site_prep → delivering → foundation → frame → roof → completed` per connected `communityRegionId`, strictly requiring physical delivery of **both** wood and stone before advancing construction voxels. `getSettlementStatus()` evaluates true survival ratio, health, physical reserves, shelter capacity, community fragmentation (`Isolated`), and hazards.

### 6. Transactional Persistence (`src/simulation/SimulationEngine.ts`, `src/persistence/saveSystem.ts`)
- `SAVE_SCHEMA_VERSION = 3` stored under `sleeping_mountain_slot_v3` (preserving legacy `v1` and `v2` slots untouched).
- `exportSave()` is strictly non-mutating (never settles or alters live debris/voxels).
- `importSave()` decodes and validates the full RLE voxel volume, all 6 float arrays (finite, non-negative, exact length), volcano state, and civilization schema into staging buffers before mutating any live state.
