# survivoors

**survivoors** is a tactile 3D micro-voxel destruction sandbox, natural-disaster simulator, and autonomous miniature civilization simulation running directly in the browser.

Observe **Sleeping Mountain** — an expanded `192 × 192 × 64` square miniature island suspended against a quiet charcoal backdrop. Alter the terrain, carve waterways, trigger localized tremors, or awaken the dormant northwestern volcano. The world fractures into tumbling cubic micro-voxels, surface water and molten lava respond to the altered landscape, lava cools into permanent basalt deposits, and 32 sculpted, non-blocky villagers independently evaluate survival, evacuation, salvage, construction, relocation, or decline.

![survivoors — Expanded 192x192 Sleeping Mountain square island](docs/screenshots/calm.png)

![survivoors — Sculpted villagers close-up](docs/screenshots/villagers_closeup.png)

![survivoors — Active volcanic eruption](docs/screenshots/eruption.png)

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
| `npm run test` | Run deterministic Vitest simulation, AI, and navigation test suite |

## Controls

| Input | Action |
| --- | --- |
| `Left Click / Drag` | Use active tool (Inspect/Touch, Impact, Carve, Rain, Quake, Volcano) |
| `Right Drag` | Orbit camera smoothly around the island center (also exits character follow) |
| `Middle Drag` or `Shift + Right Drag` | Pan camera (bounded cleanly to keep island discoverable) |
| `Scroll Wheel` / Two-finger pinch | Zoom in and out (with gentle zoom-to-pointer) |
| `1` – `6` | Select tool directly (`1` Inspect, `2` Impact, `3` Carve, `4` Rain, `5` Quake, `6` Volcano) |
| `Space` | Pause / resume simulation |
| `H` | Toggle clean Observation Mode (hides HUD chrome) |
| `R` | Recenter mathematically framed orthographic island view |
| `D` | Toggle AI & Navigation Debug Overlay (live nav grid, active A* path, utility scores) |
| `Esc` | Close active modal/drawer, exit observation mode, stop camera follow, or clear selection |
| `Touch / Orbit` button (narrow screens) | Toggle 1-finger touch between tool interaction and safe camera orbit |

## Scenario: Sleeping Mountain (`192 × 192 × 64`)

- **Square Miniature Island:** `192 × 192` horizontal footprint (3× the area of v1) with `16³` chunks (`576` total chunks), layered exposed geological cross-section strata, and mathematically centered orthographic camera framing across `1920×1080`, `1440×900`, `1280×720`, and narrow touch viewports.
- **NW Volcanic Massif:** Stepped dark basalt slopes, flanking rocky spurs, and an eroded SE caldera saddle directing lava toward the central river valley.
- **Hydrology & 4 Bridges:** An upper mountain spring feeds a winding central river, an eastern alpine lake, a secondary eastern brook, and a southern reed lagoon draining off the southern edge, crossed by 4 destructible voxel bridges (`Old Mill Bridge`, `North Creek Crossing`, `East Brook Span`, `South Reed Bridge`).
- **Expanded Village & Natural Refuges:** 32 persistent sculpted villagers and 26 wildlife creatures inhabiting 12 residential cottages, 2 storehouses, 1 barn, and 5 cultivated farm plots, surrounded by ~155 multi-species trees and three undeveloped high-ground refuge regions (Northern Highland Ridge, Far-Eastern Lakefront Terrace, Southwestern Green Knoll).

## Key Systems

- **Sculpted Non-Blocky Villagers (`CharacterMesher.ts` / `CharacterRenderer.ts`):** Multi-segment `LatheGeometry` sculpted torsos, heads, facial features, 6 hairstyles, 4 garment silhouettes, role-specific accessories (farmer straw hats & rolled sleeves, builder aprons & mallets, forager woven back-baskets, scout cloaks & satchels), and 2-segment articulated arms/legs driven by movement speed and task-specific animations (walking, running, startled recoil, farming, chopping, hammering, salvaging, drinking, resting, carrying visible wood/stone/food).
- **Interruptible Utility AI (`utilityAI.ts` / `civilization.ts`):** Explicit action lifecycle (`selecting → navigating → performing → interrupted`), hard safety interrupts, strict physical-arrival & target validation (no remote completion, no resource duplication), multi-candidate reachable target evaluation, bounded failure memory, meaningful personality/role weights, explicit `ConstructionProject` recovery with material reservations, infrastructure repair, relocation, or honest decline to `Abandoned`.
- **Scalable `96 × 96` Dynamic Navigation (`navigation.ts`):** Derived directly from centralized `WORLD_CONFIG`, incremental dirty-region updates, O(1) connected-component reachability (`regionId`), strict bridge continuity (`>= 2` intact deck voxels), diagonal corner-cutting prevention, admissible A* heuristic with adaptive search budgets and structured `PathResult`, spatial-hash neighbor separation with terrain-validated movement stepping, and stuck detection.
- **Developer Observability (`DebugOverlay.ts`):** Press `D` (or enable in Settings) to inspect live 3D nav cells (walkable/blocked/hazard/bridge), the selected villager's exact active A* path and candidate markers, and their ranked utility action scores & path status.
- **Persistence (`v2` Schema):** RLE-compressed IndexedDB snapshots storing full `192 × 192 × 64` voxel state, fluids, volcano phase, projects, villagers, and journal. Legacy `v1` rectangular saves are preserved untouched and clearly reported as incompatible with the expanded square island format.

## Simulation Simplifications & Known Limitations

- **Surface Fluids Only:** Water and lava use a 2.5D column heightfield flux solver over top solid ground height; multi-layer subterranean caves and aquifers are not simulated.
- **Bounded Local Support:** Structural collapse evaluates bounded local connected components (`<= 340` voxels per pass) to maintain responsive real-time performance.
- **Coarse Navigation:** Villager pathfinding operates on a `2 × 2` voxel navigation grid (`96 × 96` nodes); single-voxel gaps are treated as impassable.
- **Persistence:** Active mid-air settleable debris is conservatively settled onto terrain when saving a snapshot; transient visual particles are not serialized.

## Documentation

- [Architecture & Extensibility Guide](docs/ARCHITECTURE.md)
- [Asset Manifest & Licenses](docs/ASSETS.md)
- [Verification & Performance Report](docs/VERIFICATION.md)
