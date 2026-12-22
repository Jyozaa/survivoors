# survivoors — Verification & Performance Report

## 1. Automated Verification

Verified on Node.js `v26.8.1` / macOS:

- **Typecheck (`npm run typecheck`):** Passed (`tsc --noEmit`, 0 errors).
- **Automated Test Suite (`npm run test`):** Passed **`30 / 30` tests** across 3 suites (`0` errors, `0` warnings):
  - `src/tests/simulation.test.ts` (`10 / 10`):
    - Deterministic `192 × 192 × 64` square Sleeping Mountain generation, matching `96 × 96` nav dimensions, 32 villagers, 4 bridges, 5 farms, `>= 40` shelter capacity.
    - Impact resistance, bedrock anchor protection, chunk-boundary dirty scheduling.
    - Interpolated continuous carve stroke redirecting live water into dry ground (non-negative, finite depths).
    - Bounded structural support detachment within debris caps.
    - Rain accumulation & clean stop on release.
    - Full volcano lifecycle (`DORMANT` → `UNREST` → `ERUPTING` → `FLOWING`/`QUIESCENT`), duplicate-trigger rejection, and permanent solidified basalt deposition.
    - Localized quake fracturing & cooldown enforcement.
    - Baseline calm settlement sustains all 32 villagers (`Stable`).
    - Clock pause, speed scaling, and delta clamping.
    - Save `v3` RLE roundtrip + graceful legacy `v1` rejection preserving live world state.
  - `src/tests/ai_navigation.test.ts` (`8 / 8`):
    - Immediate emergency interruption of active farming upon heat/fear spike (work timer cleared, zero remote harvest).
    - Strict arrival validation preventing remote drinking when mid-travel.
    - Long cross-island A* paths around lakes, explicitly distinguishing `budget_exceeded` from `unreachable`.
    - Diagonal corner-cutting prevention across blocked obstacle pinches.
    - Bridge deck continuity invalidation upon central span collapse.
    - Terrain-validated continuous movement rejecting steps into lava or off-world.
    - Multi-candidate reachable water selection bypassing lava-ringed closer puddles.
    - Recovery `ConstructionProject` creation + staged physical delivery & camp voxel construction vs. unrecoverable decline to `Abandoned` (zero magic respawning).
  - `src/tests/long_term_overhaul.test.ts` (`12 / 12`):
    - **10-Day Peaceful Survival (`seed 42071`, `36,000` ticks = `1,800` sim seconds):** **32 / 32 villagers alive**, single connected community (`Stable`), verified active crop planting/growth/harvesting/transport cycles and healthy physical food reserves.
    - **Multi-Seed Peaceful Survival (`5` additional seeds: `10001`, `20002`, `30003`, `55555`, `77777`, `10,800` ticks / 3 full simulated days each):** **32 / 32 villagers alive on every seed** (`160 / 160` surviving villagers; `192 / 192` across all 6 seeds).
    - **Flood Navigation Recovery:** Flooding a walkable meadow cell marks it impassable; draining it back to `0` automatically restores walkability via separated `staticWalkable` / `dynamicBlocked` without any terrain edit.
    - **Transactional Save Integrity & Non-Mutating Export:** `exportSave()` does not mutate live debris or voxels; `importSave()` rejects truncated RLE, `NaN` water depth, mismatched array lengths, legacy `v2`, and malformed civilization payloads while leaving live voxels, tick, and villagers 100% untouched.
    - **Physical Inventories & Honest Construction Materials:** Derived `civ.stocks` equals the exact sum of structure inventories; destroying a storehouse zeroes its inventory and drops physical `SalvageDeposit` piles; recovery camps consume **both** wood and stone physically delivered to the site before completing.
    - **Physical Vertical Controller:** Carving a 5-voxel crater beneath a villager puts them in gravity freefall (`grounded = false`, `vy < 0`) over multiple ticks rather than instant snapping.
    - **Continuous Survival Reconsideration & Partner-Tracked Socializing:** Critically thirsty villagers cancel routine scouting to seek water; performing `socializing` aborts immediately if the social partner walks away.
    - **Honest Settlement Status:** Losing 30 of 32 villagers never reports `Relocated` or `Stable` (reports `Struggling` / `Declining`).
- **Production Build (`npm run build`):** Passed cleanly in `1.35s` with self-hosted fonts and chunks in `dist/`.

## 2. Interactive Browser Verification & Visual Review

Verified interactively against `http://localhost:5173/` in Chromium on macOS:

- **Console Errors:** `0` across all viewports and gameplay steps.
- **Failed Network Requests:** `0` (`50 / 50` requests succeeded on initial load and after reload).
- **Measured Performance (Settings Live Telemetry on `192 × 192 × 64`, 32 villagers, 576 chunks):**
  - **Frame Rate / P95:** `109 FPS • 16.8 ms`
  - **Sim Tick / Effective Speed:** `1.00 ms • 1.0×`
  - **Intact Shelters:** `15 / 15` | **Communities / Projects:** `1 • 0` | **Village Reserves:** `278F • 79W • 60S`
- **Camera Centering & Responsive Viewports:**
  - `1920×1080` (`docs/screenshots/01_desktop_1920.png`), `1440×900` (`docs/screenshots/02_villager_closeup.png`), `1280×720` (`docs/screenshots/05_eruption_evacuation.png`), and `430×932` (`docs/screenshots/06_mobile_portrait.png`): Square island centered cleanly with exposed strata, NW volcano, dual lakes, waterfalls, stylized layered clouds, 4 bridges, and SE village. Intermediate-width (`~1015px`) bottom toolbar overlap and Settings input accent color caught during playtesting were fixed in `src/styles/theme.css`.
- **Close-Up Villager, Dusk Lighting & Debug Overlay (`docs/screenshots/02_villager_closeup.png`, `03_debug_overlay.png`, `04_settings_telemetry.png`):**
  - Verified readable dusk lighting (`18:59`–`20:47`), warm cottage window glow, sculpted character silhouettes, Personal History in Context Inspector, and `D` Debug Overlay rendering nav cells, explicit perimeter interaction point markers, active A* path (`Path / Stuck: success (20 wp • s:0)`), and live `Utility Evaluation` scores.
- **Volcano Eruption, Evacuation & `v3` Save/Reload (`docs/screenshots/05_eruption_evacuation.png`):**
  - Triggered Impact craters on central bridge and Volcano eruption at `5×` speed (`Day 2 • 04:48 · Flowing · 32 · Evacuating`), observed glowing lava flowing downslope, steam rising where lava hit the river, villagers evacuating, and verified local `v3` Save → full page reload → Load restored Day 2 terrain, lava state, and population cleanly with zero errors.
