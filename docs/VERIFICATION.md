# survivoors — Verification & Performance Report

## 1. Automated Verification

Verified on Node.js `v26.8.1` / macOS:

- **Typecheck (`npm run typecheck`):** Passed (`tsc --noEmit`, 0 errors).
- **Automated Regression Suite (`npm run test`):** Passed **`18 / 18` tests** across 2 suites (`5.23s` total):
  - `src/tests/simulation.test.ts` (`10 / 10`):
    - Deterministic `192 × 192 × 64` square Sleeping Mountain generation, matching `96 × 96` nav dimensions, 32 villagers, 4 bridges, 5 farms, `>= 40` shelter capacity.
    - Impact resistance, bedrock anchor protection, chunk-boundary dirty scheduling.
    - Interpolated continuous carve stroke redirecting live water into dry ground (non-negative, finite depths).
    - Bounded structural support detachment within debris caps.
    - Rain accumulation & clean stop on release.
    - Full volcano lifecycle (`DORMANT` → `UNREST` → `ERUPTING` → `FLOWING`/`QUIESCENT`), duplicate-trigger rejection, and permanent solidified basalt deposition (`2.94s` for 1,300 ticks across 36,864 columns & 32 evacuating villagers).
    - Localized quake fracturing & cooldown enforcement.
    - Idle baseline sustains all 32 villagers (`Stable`).
    - Clock pause, speed scaling, and delta clamping.
    - Save `v2` RLE roundtrip + graceful legacy `v1` rejection preserving existing state.
  - `src/tests/ai_navigation.test.ts` (`8 / 8`):
    - Immediate emergency interruption of active farming upon heat/fear spike (work timer cleared, zero remote harvest).
    - Strict arrival validation preventing remote drinking when mid-travel.
    - Long cross-island A* paths around lakes, explicitly distinguishing `budget_exceeded` from `unreachable`.
    - Diagonal corner-cutting prevention across blocked obstacle pinches.
    - Bridge deck continuity invalidation upon central span collapse.
    - Terrain-validated continuous movement rejecting steps into lava or off-world.
    - Multi-candidate reachable water selection bypassing lava-ringed closer puddles.
    - Recovery `ConstructionProject` creation + camp voxel placement vs. unrecoverable decline to `Abandoned` (zero magic respawning).
- **Production Build (`npm run build`):** Passed cleanly in `1.17s` with self-hosted fonts and chunks in `dist/`.

## 2. Interactive Browser Verification & Visual Review

Verified interactively against `http://localhost:5173/` in Chromium on macOS:

- **Console Errors:** `0` across all viewports and gameplay steps.
- **Failed Network Requests:** `0` (`50 / 50` requests succeeded).
- **Measured Performance (Settings Live Telemetry on `192 × 192 × 64`, 32 villagers, 576 chunks):**
  - **Frame Rate:** `120 FPS` at `1280×720` (15/15 intact shelters, `118F • 41W • 18S` initial reserves).
  - Smooth interactive zoom, orbit, eruption, evacuation, and `5×` speed progression without stutter.
- **Camera Centering & Responsive Viewports:**
  - `1920×1080`, `1440×900`, `1280×720`, and `430×932`: Square island mathematically centered horizontally & vertically with exposed geological strata, NW volcano, dual lakes, 4 bridges, and SE village cleanly visible and zero HUD overlap. `R` recenter and `Esc` follow-exit verified.
- **Close-Up Sculpted Villager Verification (`docs/screenshots/villagers_closeup.png`):**
  - Verified smooth `LatheGeometry` sculpted torsos, heads, straw hats, distinct hairstyles, cloaks, aprons, woven back-baskets, articulated 2-segment arms & legs, and grounded selection ring while following `Milo — Farmer`.
- **AI & Navigation Debug Overlay (`docs/screenshots/debug_ai.png`):**
  - Toggled via `D` key: verified live 3D nav grid (green walkable vs red water/building obstacles), accepted water-edge candidate marker, and live Context Inspector telemetry (`Path / Stuck: success (0 wp • s:0)`, `Top Utility Scores: seeking_water 0.32, socializing 0.31, exploring 0.19, eating 0.15`), confirming `Thirst` dropped from `63` → `2` strictly upon physical arrival at `Water's edge (149, 89)`.
- **Volcano Eruption & Persistence (`docs/screenshots/eruption.png`):**
  - Triggered eruption at `5×` speed (`Dormant` → `Erupting` → `Flowing` → `Dormant`), observed villagers evacuating, lava flowing down the crater saddle and cooling into basalt, and verified `v2` Save → page reload → Load restored Day 2 world state, terrain, and population cleanly.
