# survivoors — Architecture Guide

## Core Principle: Single Authoritative World State

`SimulationEngine` (`src/simulation/SimulationEngine.ts`) owns all simulation truth. Three.js WebGL 2 rendering (`DioramaScene`), Web Audio synthesis (`AudioEngine`), and the React/Zustand UI (`useGameStore`) are decoupled read-only projections.

- **Centralized World Configuration (`src/world/worldConfig.ts`):** Defines `WORLD_CONFIG = { sizeX: 192, sizeZ: 192, sizeY: 64, chunkSize: 16, voxelScale: 0.25, navCellSize: 2 }`. Chunks (`12 × 12 × 4 = 576`), fluids (`192 × 192 = 36,864` columns), navigation (`96 × 96 = 9,216` nodes), and orthographic camera bounds all derive from this config.
- **Multi-Timescale Deterministic Clock:** Steps at 20 Hz (`FIXED_DT = 0.05s`), mapping `DAY_DURATION_SECONDS = 60` and `YEARS_PER_DAY = 2.0` (`30` sim-seconds per historical year). Supports `Pause`, `0.5×`, `1×`, `4×`, `12×`, and `30×` Historical Acceleration with a strict `13.5 ms` per-frame wall-clock simulation budget so rendering and camera controls remain responsive even in 130+ citizen cities, plus optional **Auto-Slow on Major Disasters**.

## Subsystems

### 1. Micro-Voxel Geography, Mineral Seams & Era Architecture (`src/world/`)
- **`materials.ts` (32 Voxel Materials):** Geological layers (`BEDROCK`, `DEEP_ROCK`, `ROCK`, `VOLCANIC_ROCK`, `SOIL`, `TOPSOIL`, `GRASS`, `FLOWER_GRASS`, `SAND`), functional natural resources (`WOOD`, `FOLIAGE`, `BERRY_BUSH`, `CLAY`, `COPPER_ORE`, `IRON_ORE`, `COAL`), hazard deposits (`ASH`, `COOLED_LAVA`, `RUBBLE`), and era construction materials (`THATCH`, `TIMBER`, `BUILDING_STONE`, `ROOF`, `BRICK`, `IRON_BLOCK`, `CONCRETE`, `GLASS`, `SOLAR_GLASS`, `FUTURE_COMPOSITE`).
- **`generator.ts`:** Supports `'campaign'` (*The First Ten*: wild landscape with NW dormant volcano, central meandering river with 3 shallow fordable gravel crossings, eastern freshwater lake, southern fertile plains, western forest with ~46 wild berry clusters, mineral veins, and a single `Founders' Hearth` camp + campfire) and `'sandbox'` (classic 32-villager village).
- **`structures.ts` (30 Structure Blueprints across 7 Eras):** Progressive 3D voxel construction (`progress: 0..1`) and live voxel integrity evaluation (`evaluateStructureIntegrity`) from primitive thatch huts to tapered glass-and-bioceramic Age of Tomorrow Eco-Towers (`arcology`), Solar Spires (`solar_spire`), and Hydroponic Vertical Farms (`vertical_farm`).

### 2. Generational Demographics & Ancestry Archive (`src/civilization/demographics.ts`, `civilization.ts`)
- Persistent per-human identity (`id`, `name`, `sex`, `ageYears`, `birthYear`, `lifeStage`, `isFounder`, `generation`, `founderIds`, `motherId`, `fatherId`, `partnerId`, `childIds`, `householdId`, `education`, `skills`, `role`, `appearance`, `history`).
- Autonomous household pairing, condition-gated births (supporting recovery from a 2-survivor opposite-sex bottleneck without artificial spawning), age- and healthcare-dependent natural mortality, and a permanent `ancestryArchive` (`Map<string, HistoricalPersonRecord>`) retaining deceased ancestors so multi-generation family trees remain intact across centuries.

### 3. Data-Driven 7-Era Technology Graph & Production Chains (`src/civilization/technology.ts`)
- **`TECH_GRAPH` (24 Technologies) & `ERA_DEFS` (7 Eras):** Non-linear prerequisite graph driven by 4 accumulated knowledge domains (`survival`, `agriculture`, `engineering`, `science`) plus `institutional` preservation. Technologies requiring specialized infrastructure (`power_plant`, `solar_spire`, `factory`, `hospital`, `university`) degrade to `'degraded'` status if all operational facilities are ruined, temporarily halting dependent capabilities without erasing historical discovery.
- **`PRODUCTION_RECIPES` & Physical Economy:** Per-structure `LocalInventory` across 10 resources. Workshops, smithies, watermills, and powered factories execute transactional recipes (`kiln_bricks`, `smelt_metal`, `craft_machinery`, `fabricate_electronics`) across connected community structures (`areStructuresConnected` via validated perimeter interaction points) and emit pollution mitigated by forests, water purification plants, divine `Nurture`, and `planetary_harmony`.

### 4. Autonomous Urban District Planner (`src/civilization/planner.ts`)
- `selectNextAutonomousStructureKind()` prioritizes community needs organically (shelter deficit, food reserves, storage, wells/water treatment, workshops/smithies/mines, energy deficits, clean solar conversion under smog, clinics/hospitals, libraries/schools/universities, high-density housing upgrades).
- `selectSuitableSiteForStructure()` scores walkable terrain candidates by slope, flood/lava safety, water proximity (for farms/watermills/wells), mineral proximity (for mines), and residential vs. industrial district separation, then links completed buildings with era-evolving roadways (`PATH` → `BUILDING_STONE` → `CONCRETE`) and steps builders clear of newly erected walls (`stepCitizensClearOfFootprint`).

### 5. Hybrid Dynamic Navigation & Interruptible Utility AI (`src/civilization/navigation.ts`, `utilityAI.ts`)
- Separates `staticWalkable` (terrain slope, building walls/overhangs, continuous bridge spans, single-layer paved road cost bonuses `0.64`) from reversible `dynamicBlocked` (floods, lava), with downhill `predictedHazard` diffusion, O(1) connected regions, and explicit perimeter interaction points.
- Joint action-and-destination utility scoring across all 10 roles and 5 life stages, hard emergency hazard overrides, continuous survival reconsideration, and 3-tier simulation LOD (`high`, `reduced`, `occupied`).

### 6. Scalable Crowd, Window & Smoke Renderer (`src/rendering/`)
- **`CharacterMesher.ts` & `CharacterRenderer.ts`:** Pooled articulated rigs (`MAX_DETAILED_RIGS = 84`) scaled dynamically by life stage (`getLifeStageScale`) with elder posture stoop, era headwear (`straw`, `hood`, `cap`, `headband`, `hardhat`, `visor`), and tinted resource cargo, paired with a 2-draw-call `InstancedMesh` figurine crowd for outdoor citizens `85..360`, flickering campfire point light, exterior voxel-face window lighting gated on grid power (`s.powered`), and chimney smoke emitted strictly while `s.activeRecipeId` is producing.

### 7. Divine Tools, Autonomous Events & Transactional `v4` Persistence (`src/simulation/`)
- Eight divine tools (`inspect`, `terraform` raise/lower earth, `carve`, `rain`, `nurture`, `impact`, `quake`, `volcano`) plus seeded cooldown-gated autonomous world events (`monsoon`, `drought`, `tremor`, `volcanic_unrest`, `epidemic`, `bountiful_harvest`, `insight`).
- `SAVE_SCHEMA_VERSION = 4` (`sleeping_mountain_slot_v4`, preserving legacy `v1`–`v3` slots untouched) with non-mutating `exportSave()` and staging-validated atomic `importSave()`.
