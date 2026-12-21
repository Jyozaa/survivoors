# survivoors

**survivoors** is a tactile 3D micro-voxel destruction sandbox, natural-disaster simulator, and autonomous miniature civilization simulation running directly in the browser.

Observe **Sleeping Mountain** — a floating rectangular cuboid diorama suspended against a quiet charcoal backdrop. Alter the terrain, carve waterways, trigger localized tremors, or awaken the dormant western volcano. The world fractures into tumbling cubic micro-voxels, surface water and molten lava respond to the altered landscape, lava cools into permanent basalt deposits, and smooth non-blocky villagers independently attempt to survive, evacuate, salvage, rebuild, relocate, or decline.

![survivoors — Sleeping Mountain calm diorama](docs/screenshots/calm.png)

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
| `npm run test` | Run deterministic Vitest simulation and persistence test suite |

## Controls

| Input | Action |
| --- | --- |
| `Left Click / Drag` | Use active tool (Inspect/Touch, Impact, Carve, Rain, Quake, Volcano) |
| `Right Drag` | Orbit camera smoothly around the diorama |
| `Middle Drag` or `Shift + Right Drag` | Pan camera (bounded to keep diorama discoverable) |
| `Scroll Wheel` / Two-finger pinch | Zoom in and out |
| `1` – `6` | Select tool directly (`1` Inspect, `2` Impact, `3` Carve, `4` Rain, `5` Quake, `6` Volcano) |
| `Space` | Pause / resume simulation |
| `H` | Toggle clean Observation Mode (hides HUD chrome) |
| `R` | Recenter camera view |
| `Esc` | Close active modal/drawer, exit observation mode, stop camera follow, or clear selection |
| `Touch / Orbit` button (narrow screens) | Toggle 1-finger touch between tool interaction and safe camera orbit |

## Scenario: Sleeping Mountain

- **Western Dormant Volcano:** Stepped dark volcanic basalt slopes, an eroded crater bowl with ambient steam, and layered geological strata visible across the cuboid cross-section.
- **Alpine River & Two Water Bodies:** A mountain spring feeds a winding stream into an eastern alpine lake and a southern reed pond, draining cleanly off the southern cuboid edge.
- **Eastern Valley Village:** 16 persistent, named villagers and wildlife (meadow rabbits & birds) inhabiting 6 destructible voxel structures (4 varied cottages, a village storehouse, and a barn), 3 cultivated farm plots, dirt paths, lanterns, props, and 2 functional timber bridges (`Old Mill Bridge` and `North Creek Crossing`).
- **Accessible High Ground:** Natural northern and eastern terraces that inhabitants can dynamically evaluate for evacuation or relocation — never hard-coded as magic safe zones.

## Implemented v1 Features

- **Authoritative Micro-Voxel World (`128 × 96 × 64`):** Packed `Uint8Array` voxel grid partitioned into `16³` chunks (192 chunks), hidden-face culled with baked vertex ambient occlusion, subtle micro-bevel shading, and incremental dirty-chunk remeshing.
- **Granular Destruction & Support:** 20 distinct materials with resistance/fracture classes, world-aligned brush forecast, directional impact fracturing, interpolated continuous carve strokes, bounded local structural support/collapse detection, pooled colliding micro-voxel debris (`InstancedMesh`) settling conservatively into persistent `RUBBLE` voxels, and Bedrock anchor protection.
- **Surface Fluids, Heat & Disasters:**
  - Conservative 2.5D heightfield water flux coupled to live terrain heights (carving a bank drains or redirects water in real time; open cuboid edges drain cleanly).
  - Localized **Rain** clouds adding bounded surface water, soil wetting, and cooling.
  - Localized **Quake** tremors that fracture steep ledges, overhangs, bridges, and structures with cooldown limits.
  - Flagship **Volcano** lifecycle (`DORMANT` → `UNREST` → `ERUPTING` → `FLOWING` → `QUIESCENT`) launching ballistic volcanic ejecta that crater real terrain, injecting molten lava that follows live topography, charring flammable vegetation/timber, steaming conservatively on water contact, and solidifying into permanent `COOLED_LAVA` basalt voxels.
- **Autonomous Non-Blocky Civilization & Recovery:** Smooth articulated figurines with procedural walk/run/work/carry animations, coarse A* navigation derived from live terrain/bridges/hazards, local perception danger detection, unit-accounted reserves (`food`, `wood`, `stone`), salvage of rubble, progressive staged shelter construction/repair, relocation when the original site fails, and honest decline to `Abandoned` (no magic respawning).
- **Interface, Audio & Persistence:** Matte charcoal/warm-gold HUD, Context Inspector with smooth villager camera follow, truthful Chronicle Journal, time speeds (`0.25×` to `10×` + Pause), Settings (quality presets, audio mixer, reduced motion), procedural Web Audio soundscape (unlocked after user gesture), and IndexedDB RLE-compressed save/load with schema versioning and reset confirmation.

## Simulation Simplifications & Known Limitations

- **Surface Fluids Only:** Water and lava use a 2.5D column heightfield flux solver over the top solid ground height; multi-layer underground caverns and subterranean aquifers are not simulated in v1.
- **Bounded Local Support:** Structural collapse evaluates bounded local connected components (~340 voxels per pass) rather than full finite-element physics, ensuring stable real-time performance while still collapsing undermined buildings, severed bridges, floating tree crowns, and steep overhangs.
- **Coarse Navigation:** Villager pathfinding operates on a `2×2` voxel navigation grid (`64×48`) rather than per-voxel sub-cell steering.
- **Touch Controls:** 1-finger interaction vs orbit is explicitly toggled via the `Touch / Orbit` button on narrow viewports alongside 2-finger pinch/orbit; complex continuous strokes remain most comfortable with mouse/trackpad.
- **Persistence:** Active mid-air settleable debris is conservatively settled onto the surface when saving a snapshot; transient decorative particles are not serialized.

## Verification & Documentation

- [Architecture & Extensibility Guide](docs/ARCHITECTURE.md)
- [Asset Manifest & Licenses](docs/ASSETS.md)
- [Verification & Performance Report](docs/VERIFICATION.md)
