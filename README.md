# survivoors — The Evolution of Civilization

**survivoors** is a browser-based 3D micro-voxel civilization evolution and environmental destruction simulator.

In the primary campaign, **The First Ten**, ten persistent human founders awaken around a single campfire beneath a dormant volcano inside a destructible `192 × 192 × 64` square miniature world. You do not micromanage individual citizens, manually place completed buildings, or click research buttons. Instead, you act as a god shaping the physical and ecological conditions of the landscape while an autonomous humanity forages, forms households, raises generations of descendants, discovers 24 technologies across **seven historical eras**, builds villages, factories, electrical grids, and eco-towers, and strives toward a flourishing, renewable **Age of Tomorrow** — or faces decline and extinction.

> *"Ten souls awaken beneath a sleeping mountain. They possess little more than primitive tools, shelter, and the will to survive. Their descendants may build a civilization beyond imagination, or their story may end before it truly begins. Their future lies in your hands."*

![survivoors — The First Ten opening campaign over the 192x192 square world](docs/screenshots/01_first_ten_intro.png)

![survivoors — Founders' Hearth campfire, household formation & citizen inspector](docs/screenshots/02_founding_hearth.png)

![survivoors — Multi-generation Family Tree & two-survivor recovery](docs/screenshots/03_family_tree.png)

![survivoors — Industrial Age city, Society & Demographics dashboard](docs/screenshots/04_industrial_tech_society.png)

![survivoors — Micro-voxel destruction, night lighting & power grid disruption](docs/screenshots/05_power_grid_destruction.png)

![survivoors — Era VII Age of Tomorrow Eco-Towers, Solar Spires & Victory](docs/screenshots/06_age_of_tomorrow_victory.png)

## Requirements & Setup

- **Node.js** 18+ and **npm** 9+
- A modern browser supporting **WebGL 2**
- 100% offline-capable at runtime: zero backend servers, API keys, LLM calls, remote fonts, or external asset CDNs.

```bash
npm ci
npm run dev
```

Open `http://localhost:5173/` in your browser.

### Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start Vite local development server |
| `npm run build` | Run strict TypeScript check (`tsc --noEmit`) and build production bundle to `dist/` |
| `npm run preview` | Preview the built production bundle locally |
| `npm run typecheck` | Run strict TypeScript typecheck |
| `npm run test` | Run all 38 deterministic Vitest tests across core physics, AI/navigation, 10-day multi-seed survival, and *The First Ten* generational campaign |

## Controls & Divine Interventions

| Input | Action |
| --- | --- |
| `Left Click / Drag` | Apply active divine tool (`1` Inspect, `2` Shape Earth, `3` Carve, `4` Rain, `5` Nurture, `6` Impact, `7` Quake, `8` Volcano) |
| `Right Drag` | Smoothly orbit camera around the island center (exits citizen follow & cinematic drift) |
| `Middle Drag` or `Shift + Right Drag` | Pan camera across the square diorama |
| `Scroll Wheel` / Two-finger pinch | Zoom in and out (orthographic zoom-to-pointer) |
| `1` – `8` | Select divine tool directly |
| `T` | Toggle **Eras & Technology** progression drawer |
| `P` | Toggle **Society & Ecology** demographics, economy, and infrastructure drawer |
| `J` | Toggle **Historical Chronicle** drawer |
| `Space` | Pause / resume multi-timescale simulation (`0.5×`, `1×`, `4×`, `12×`, `30×` Historical Acceleration) |
| `H` | Toggle clean Observation Mode (hides HUD chrome; optional Cinematic Observation Camera in Settings) |
| `R` | Recenter mathematically framed orthographic island view |
| `D` | Toggle 3D AI & Navigation Debug Overlay (live nav grid, perimeter interaction points, predicted hazard, A* path) |
| `Esc` | Close active modal/drawer, exit observation mode, stop camera follow, or clear selection |

## Campaign Systems Overview

### 1. The First Ten & Generational Demographics (`src/civilization/demographics.ts`, `civilization.ts`)
- Begins in Year 1 with **10 founders** (5 male, 5 female, varied adult ages, distinct appearances, personalities, and founder lineages) beside `Founders' Hearth` in an untouched wilderness with wild berry groves, forests, shallow river fords, freshwater lakes, and mineral veins (`Clay`, `Copper Ore`, `Iron Ore`, `Coal`).
- **Five Life Stages:** `Infant (0–3)`, `Child (4–11)`, `Adolescent (12–17)`, `Adult (18–57)`, and `Elder (58+)` with visibly scaled non-blocky silhouettes, silvering hair, elder posture stoop, age-appropriate metabolism, and dependency rules (children attend schools or stay near home rather than performing adult heavy labor; elders accelerate community knowledge).
- **Autonomous Households, Bottleneck Recovery & Family Trees:** Eligible adults autonomously form households and welcome children when nutrition, shelter, and safety permit — explicitly supporting multi-generational recovery even from **two surviving opposite-sex adults** after a catastrophe, while allowing honest extinction (`The Valley Fell Quiet`) with zero artificial respawning when demographic recovery is impossible. Every ancestor is preserved in `ancestryArchive` for interactive multi-generation **Family Tree** exploration.
- **Classic Sandbox Mode:** The 32-villager pre-built valley village remains selectable at any time via the World Menu (`Classic Village Sandbox (32)`).

### 2. Seven Technological Eras & Data-Driven Discovery (`src/civilization/technology.ts`)
Civilization advances only when genuine technological, demographic, architectural, and energy prerequisites are met (never on a timer):
1. **Era I — The Founding Age:** Controlled fire, stone tools, woodworking, botanical observation; campfires, lean-tos, timber huts, wild foraging.
2. **Era II — The Agricultural Age:** Crop cultivation, pottery granaries, wells & irrigation; cultivated farms, cottages, harvest barns.
3. **Era III — The Age of Settlements:** Masonry brick kilns, copper smithing, organized roadways & river bridges; stone houses, workshops, smithies, storehouses.
4. **Era IV — The Age of Kingdoms:** Iron metallurgy, mechanical watermills, formal academies, civic sanitation; guild manors, mines, libraries, schools, clinics.
5. **Era V — The Industrial Age:** Steam & coal power, industrial manufacturing, rail logistics; coal power plants, brick factories, tenements, warehouses, transit hubs (introducing industrial pollution challenges).
6. **Era VI — The Modern Age:** Electrical power grids, modern medicine & water filtration, computing & universities; mid-rise apartments, water treatment plants, hospitals, universities.
7. **Era VII — The Age of Tomorrow:** High-efficiency solar spires, automated vertical hydroponics, arcology engineering, and planetary stewardship; luminous tapered Eco-Towers with living sky-gardens. Sustaining a thriving, sheltered, 75%+ clean-powered, ecologically healthy Era VII city across historical years achieves **The Age of Tomorrow** victory (with optional **Post-Victory Sandbox** continuation).

### 3. Physical Production Chains, Infrastructure & Destructibility (`src/world/structures.ts`, `planner.ts`)
- **10 Physical Resources & Recipes:** `Food`, `Wood`, `Stone`, `Clay`, `Bricks`, `Ore`, `Metal`, `Fuel`, `Machinery`, and `Electronics` stored in physical per-building inventories (`LocalInventory`) and processed via connected workshops, smithies, watermills, and powered factories.
- **Live Power, Water & Ecology Grids:** Destroying a power plant or severing bridges causes immediate physical consequences — electrical grids enter `Power Grid Deficit`, powered factories and vertical farms lose power, nighttime building windows go dark, chimney smoke halts on idle facilities, and survivors evacuate and rebuild.
- **100% Micro-Voxel Destructibility:** All 30 structure blueprints across all 7 eras are built voxel-by-voxel into `VoxelWorld` and fracture into physical debris under impacts, earthquakes, floods, and volcanic eruptions.

## Simulation Simplifications & Known Limitations

- **Multi-Timescale Pacing:** Physical simulation runs at a deterministic 20 Hz (`FIXED_DT = 0.05s`), while historical time maps `60` sim-seconds per day and `30` sim-seconds per historical year (`1` year/second at `30×` Historical Acceleration) so centuries of generational evolution are playable in a single browser session.
- **3-Tier Population LOD:** Up to `84` priority outdoor citizens (selected citizen, founders, active workers, evacuees) animate with full articulated multi-joint rigs; additional outdoor citizens (`85..200+`) render via a 2-draw-call `InstancedMesh` figurine crowd; high-density urban residents (`150..360`) can occupy intact apartments/eco-towers while still consuming real food/water and evacuating outdoors immediately upon danger.
- **Surface Fluids & Bounded Support:** Water and lava use a 2.5D heightfield flux solver; structural collapse evaluates bounded local voxel clusters (`<= 340` voxels/pass) to preserve high frame rates.

## Documentation

- [Architecture & Extensibility Guide](docs/ARCHITECTURE.md)
- [Asset Manifest & Licenses](docs/ASSETS.md)
- [Verification & Performance Report](docs/VERIFICATION.md)
