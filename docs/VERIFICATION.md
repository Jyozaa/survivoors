# survivoors — Verification & Performance Report

## 1. Automated Verification

All checks ran cleanly on Node.js `v26.8.1` / macOS:

- **Typecheck (`npm run typecheck`):** Passed (`tsc --noEmit`, 0 errors).
- **Deterministic Simulation Tests (`npm run test`):** Passed (`11 / 11` tests in `src/tests/simulation.test.ts`, ~2.9s total):
  1. Deterministic seeded generation reproduces identical `128 × 96 × 64` voxel data, structures, water volume, and 16 villagers.
  2. Impact tool respects material resistance, protects bedrock anchor, and marks chunk-boundary neighbors dirty.
  3. Continuous interpolated carve stroke opens channels and redirects live surface water into previously dry cells (non-negative, finite depths).
  4. Bounded structural support detaches unsupported floating voxel clusters within the debris cap and settles rubble.
  5. Rain tool accumulates bounded water and stops cleanly upon release.
  6. Volcano progresses through `DORMANT` → `UNREST` → `ERUPTING` → `FLOWING` / `QUIESCENT`, rejects duplicate concurrent triggers, and permanently deposits `COOLED_LAVA` basalt voxels.
  7. Localized quake genuinely fractures terrain/structures and enforces cooldown.
  8. Baseline calm village sustains all 16 villagers (`Stable`); damaging `Old Mill Bridge` measurably degrades structure integrity/state.
  9. Civilization recovery & decline: losing all cottages with safe land/wood spawns a real voxel `Refuge Camp`; lethal lava engulfment reduces living population to `0` (`Abandoned`) with zero magic respawning.
  10. Fixed clock halts on pause, scales with speed, and clamps huge tab-resume deltas (`5.0s` → `<= 4` ticks).
  11. Save/load RLE roundtrip restores modified terrain, fluids, volcano phase, tick, and agents; malformed/wrong-version saves fail gracefully without overwriting active world state.
- **Production Build (`npm run build`):** Passed cleanly in `1.27s` (`dist/` bundle self-hosts all fonts & JS chunks).

## 2. Real Browser Playtest & Visual Inspection

Verified interactively against the live Vite app (`http://localhost:5173/`) in headless/webview Chromium on macOS:

- **Console Errors:** `0` across all test interactions, camera orbits, impacts, volcano eruptions, save/reload, and resizes.
- **Network Failures:** `0` (`49 / 49` requests succeeded with HTTP 200; zero external font/CDN fetches).
- **Measured Frame Rate:** `120 FPS` reported by live in-app frame telemetry in Settings during desktop `1280×720` playtest (steady responsive interaction during active eruption and chunk remeshing).
- **Viewports Tested:**
  - `1280×720` (Desktop standard): Full Sleeping Mountain diorama framed cleanly with crater, river, alpine lake, southern pond, village, and strata simultaneously readable. `144px` clearance between bottom hint bar and speed controls; Chronicle/Settings drawers sit `13.5px` above the tool dock with `104px` horizontal clearance from the `6 Volcano` button.
  - `1440×900` (Desktop wide): Zero scrollbars, zero overlapping HUD controls.
  - `430×932` (Narrow / Touch): Zero top-bar collision (`52.7px` clearance between `Touch` mode toggle and icon-only top-right buttons); status pill, speed bar, and 6-tool dock stack cleanly.
- **Interactive Flows Verified:**
  - Orbit (`RMB` drag) and Inspect (`Kael • Forager • Village Storehouse • Bringing wood to village reserves • Carrying 3 wood`).
  - Impact tool (`2`): Carved crater on hillside and launched tumbling micro-voxel cubes.
  - Volcano (`6`): Triggered unrest → active eruption at `5×` speed; lava poured down the western slope, collapsed `North Creek Crossing` and `Old Mill Bridge`, triggered villager `Evacuating` state, generated steam on river contact, and cooled into permanent dark basalt deposits (population shifted naturally from `16` → `15`).
  - Persistence: Saved world snapshot at Day 3, reloaded browser page, loaded snapshot from World Menu, and confirmed restored Day 3 timestamp, `15` population, cooled basalt landscape, and Chronicle entries.
  - Pause & Observation Mode (`H`): Pause froze simulation clock cleanly; Observation Mode hid all chrome leaving only a subtle `Show HUD` button.

### Representative Captures

- Calm diorama (`1280×720`): `docs/screenshots/calm.png`
- Active eruption (`1280×720`): `docs/screenshots/eruption.png`
- Narrow touch layout (`430×932`): `docs/screenshots/mobile.png`
