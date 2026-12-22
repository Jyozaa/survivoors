# survivoors

**survivoors** is a tactile 3D micro-voxel destruction sandbox, natural-disaster simulator, and autonomous miniature civilization simulation running directly in the browser.

Observe **Sleeping Mountain** — a `192 × 192 × 64` square miniature island suspended against a quiet charcoal backdrop. Alter the terrain, carve waterways, trigger localized tremors, or awaken the dormant northwestern volcano. The world fractures into tumbling cubic micro-voxels, surface water and molten lava respond to the altered landscape, lava cools into permanent basalt deposits, and 32 sculpted, non-blocky villagers independently farm, transport physical supplies, socialize, scout, evacuate, rebuild, relocate, or decline.

![survivoors — 192x192 Sleeping Mountain square island](docs/screenshots/01_desktop_1920.png)

![survivoors — Sculpted villagers close-up & personal history](docs/screenshots/02_villager_closeup.png)

![survivoors — AI, interaction points & navigation debug overlay](docs/screenshots/03_debug_overlay.png)

![survivoors — Active volcanic eruption & evacuation](docs/screenshots/05_eruption_evacuation.png)

## Requirements & Setup

- **Node.js** 18+ and **npm** 9+
- A browser supporting **WebGL 2**
- Zero backend servers, API keys, remote fonts, or external asset CDNs required at runtime.

```bash
npm ci
npm run dev
```

Open `http://localhost:5173/` in your browser.

### Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start Vite local development server |
| `npm run build` | Typecheck (`tsc --noEmit`) and build production bundle to `dist/` |
| `npm run preview` | Preview the built production bundle locally |
| `npm run typecheck` | Run strict TypeScript typecheck |
| `npm run test` | Run deterministic Vitest simulation, AI, navigation, economy & 10-day peaceful survival test suites |

## Controls

| Input | Action |
| --- | --- |
| `Left Click / Drag` | Use active tool (Inspect/Touch, Impact, Carve, Rain, Quake, Volcano) |
| `Right Drag` | Orbit camera smoothly around the island center (also exits character follow & cinematic drift) |
| `Middle Drag` or `Shift + Right Drag` | Pan camera (bounded cleanly to keep island discoverable) |
| `Scroll Wheel` / Two-finger pinch | Zoom in and out (with gentle zoom-to-pointer) |
| `1` – `6` | Select tool directly (`1` Inspect, `2` Impact, `3` Carve, `4` Rain, `5` Quake, `6` Volcano) |
| `Space` | Pause / resume simulation |
| `H` | Toggle clean Observation Mode (hides HUD chrome; optional Cinematic Observation Camera in Settings) |
| `R` | Recenter mathematically framed orthographic island view |
| `D` | Toggle AI & Navigation Debug Overlay (live nav grid, interaction points, predicted hazard, A* path, utility scores) |
| `Esc` | Close active modal/drawer, exit observation mode, stop camera follow, or clear selection |
| `Touch / Orbit` button (narrow screens) | Toggle 1-finger touch between tool interaction and safe camera orbit |

## Scenario: Sleeping Mountain (`192 × 192 × 64`)

- **Square Miniature Island:** `192 × 192` horizontal footprint (`576` chunks of `16³` voxels), exposed geological cross-section strata, stylized faceted clouds, waterfalls & whitewater foam at elevation drops, and mathematically centered orthographic camera framing across `1920×1080`, `1440×900`, `1280×720`, and `430×932` portrait mobile.
- **NW Volcanic Massif:** Stepped dark basalt slopes, flanking rocky spurs, and an eroded SE caldera saddle directing lava toward the central river valley.
- **Hydrology & 4 Bridges:** An upper mountain spring feeds a winding central river, an eastern alpine lake, a secondary eastern brook, and a southern reed lagoon draining off the southern edge, crossed by 4 destructible voxel bridges (`Old Mill Bridge`, `North Creek Crossing`, `East Brook Span`, `South Reed Bridge`).
- **Expanded Village & Natural Refuges:** 32 persistent sculpted villagers and 26 wildlife creatures inhabiting 12 residential cottages, 2 storehouses, 1 barn, and 5 genuine-lifecycle farm plots, surrounded by ~155 multi-species trees (with gradual sapling renewal) and three undeveloped high-ground refuge regions.

## Key Systems

- **Authoritative Physical Economy & Agriculture (`civilization.ts`, `utilityAI.ts`):** Every storehouse, barn, emergency camp, villager pack, and salvage deposit holds a physical local inventory (`food`, `wood`, `stone`) with transactional transfers and reservations — global village reserves are purely derived aggregates. Farms progress through real crop stages (`uncultivated → planted → growing → mature → damaged`) requiring villagers to plant, tend, harvest, and haul food to reachable storage. Harvesting is material-faithful (trees → wood; rock/rubble/basalt → stone; never timber from volcanic rock), and destroyed storehouses drop physical salvage deposits.
- **Explicit Interaction Points & Separated Static/Dynamic Navigation (`navigation.ts`):** Structures expose navigable perimeter interaction points (`entrance`, `loading`, `work`, `access`) rather than blocked centers. Static terrain walkability is strictly separated from dynamic flood/lava obstruction (`fluidRevision`-tracked), so drained floodplains recover walkability automatically without full terrain edits. Bridge continuity checks deck elevation against actual water surface height (not riverbed depth), diagonal corner-cutting is blocked, and a downhill `predictedHazard` field guides evacuation away from oncoming lava channels.
- **Interruptible Utility AI, Social Life & Staged Recovery (`utilityAI.ts`, `civilization.ts`):** Villagers evaluate actions & reachable targets jointly, continuously reconsider routine tasks under critical thirst/hunger/fatigue, track live social partners (canceling if a partner walks away), scout meaningful refuges into shared `CommunityKnowledge`, record personal histories, and run a lightweight physical vertical controller (gravity/falling into newly carved craters, fall injury, water wading slowdown). Recovery projects progress through honest physical stages (`site_prep → delivering → foundation → frame → roof → completed`) requiring physical delivery of **both** wood and stone, supporting multiple disconnected communities and honest settlement statuses (`Stable`, `Alert`, `Evacuating`, `Displaced`, `Isolated`, `Struggling`, `Recovering`, `Relocated`, `Declining`, `Abandoned`).
- **Sculpted Characters & Grounded Visuals (`CharacterMesher.ts`, `CharacterRenderer.ts`, `FluidRenderer.ts`):** Smooth `LatheGeometry` articulated characters with render-frame interpolation, blended joint transitions, activity-driven tool visuals, physically grounded village props that drop/clear when terrain beneath is destroyed, and dirty-tracked fluid rendering with zero rebuilds while paused or static.
- **Transactional Persistence (`v3` Schema):** Non-mutating `exportSave()` and fully transactional `importSave()` (validates RLE voxel volume, fluid/heat arrays, volcano, and civilization structures into staging buffers before committing — malformed or legacy `v1`/`v2` payloads never corrupt or overwrite the live world).

## Simulation Simplifications & Known Limitations

- **Surface Fluids Only:** Water and lava use a 2.5D column heightfield flux solver over top solid ground height; subterranean caves and aquifers are not simulated.
- **Bounded Local Support:** Structural collapse evaluates bounded local connected components (`<= 340` voxels per pass) to maintain smooth interactive frame rates.
- **Hybrid Navigation:** Long-range pathfinding uses a `2 × 2` voxel coarse grid (`96 × 96` nodes) paired with fine-resolution continuous movement validation and explicit perimeter interaction points.
- **Persistence:** Transient mid-air debris particles are not serialized; live world state is never mutated during save export.

## Documentation

- [Architecture & Extensibility Guide](docs/ARCHITECTURE.md)
- [Asset Manifest & Licenses](docs/ASSETS.md)
- [Verification & Performance Report](docs/VERIFICATION.md)
