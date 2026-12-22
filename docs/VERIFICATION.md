# survivoors — Verification & Performance Report

## 1. Automated Verification (`38 / 38` Tests Passing)

Verified on macOS (`Node.js` + `TypeScript` + `Vitest` + `Vite`):

- **Typecheck (`npm run typecheck`):** Passed (`tsc --noEmit`, `0` errors).
- **Production Build (`npm run build`):** Passed cleanly in `~1.3s` with all fonts and chunks self-hosted in `dist/`.
- **Automated Test Suite (`npm run test`):** Passed **`38 / 38` tests** across 4 suites (`0` errors):
  1. **`src/tests/evolution_campaign.test.ts` (`8 / 8` — *The Evolution of Civilization*):**
     - **The First Ten Initialization:** Default `'campaign'` mode starts in Year 1 (`Era I — The Founding Age`) on a `192 × 192 × 64` square island with **10 persistent founders** (`5` male, `5` female, varied adult ages, unique names/appearances, `ancestryArchive` records), **1 primitive `Founders' Hearth` camp** (`0` pre-built cottages/farms/bridges), wild berry groves, clay/copper/iron/coal mineral veins, and fordable river crossings.
     - **Multi-Year Autonomous Founding (`8,000` ticks ≈ `13.3` historical years):** Founders forage, drink, form households (`>= 3`), give birth to Generation 1+ children (`birthsTotal >= 2`), construct huts/structures autonomously, and discover early technologies while children remain dependents (`child_dependent`, never assigned adult heavy labor).
     - **Two-Survivor Generational Recovery:** Reducing humanity to **1 male + 1 female adult** (`getLivingCount() === 2`) preserves deceased founders in `ancestryArchive` (`size === 10`); over ~12 simulated years the surviving pair autonomously forms a household and births Generation 1 descendants (`getLivingCount() > 2`) linking back to both founders.
     - **Unviable Bottleneck & Honest Extinction:** Reducing population to 1 lone survivor produces **zero artificial spawns** across multi-year simulation; losing the last human transitions cleanly to `campaignState === 'extinction'` (`Abandoned`) and remains empty on continued observation.
     - **Life Stages, Non-Timer Era Progression & Tech Degradation:** Verifies `infant → child → adolescent → adult → elder` life stages; proves jumping the clock to Year 500 without prerequisites **never** advances `era`; verifies ruining all power generators transitions `electricity` to `'degraded'` while preserving historical discovery.
     - **Production Chains, Electrical Grid Dependency & Futuristic Destructibility:** Powered factories consume physical inputs to produce `machinery` and `electronics`; destroying power generators drops grid output to `0` and unpowers `factory` (`factory.powered === false`); Era VII `arcology` Eco-Towers fracture into micro-voxels under `triggerImpact`; divine `triggerTerraform` and `triggerNurture` sculpt terrain and reduce pollution cleanly.
     - **Sustained Age of Tomorrow Victory & Post-Victory Sandbox:** Single tick never grants instant victory; sustaining `>= 90` sheltered/fed citizens, `>= 75%` clean renewable power, `>= 62%` ecological health, and powered `arcology` + `vertical_farm` + `solar_spire` across `10` historical years triggers `campaignState === 'victory'` (`Golden Age`), and `continuePostVictorySandbox()` transitions cleanly to `'post_victory'`.
     - **Transactional `v4` Save/Load:** Roundtrips `era`, `year`, population, `discoveredTechs`, and `ancestryArchive` accurately while rejecting legacy `v3` payloads without mutating live state.
  2. **`src/tests/long_term_overhaul.test.ts` (`12 / 12`):** 10-day (`36,000`-tick) peaceful survival on seed `42071` (`32/32` alive) + 3-day survival across 5 additional seeds (`10001`, `20002`, `30003`, `55555`, `77777` — `192/192` alive total), flood/drain dynamic walkability recovery, transactional malformed-save rejection, physical storage-loss drops, vertical gravity freefall, continuous thirst reconsideration, and honest post-disaster status.
  3. **`src/tests/ai_navigation.test.ts` (`8 / 8`):** Emergency hazard interruption, strict arrival validation, cross-island A* (`budget_exceeded` vs `unreachable`), diagonal corner-cutting prevention, bridge span invalidation, continuous step safety, reachable water fallback, and emergency camp recovery vs. abandonment.
  4. **`src/tests/simulation.test.ts` (`10 / 10`):** Deterministic `192×192` generation, bedrock protection, chunk-boundary dirtying, continuous water-diverting carve strokes, bounded structural collapse, rain accumulation, full volcano lifecycle & permanent basalt solidification, quake cooldowns, clock delta clamping, and RLE save roundtrip.

## 2. Interactive Browser Playtests (Playtests A–G) & Performance Measurements

Executed interactively against `http://localhost:5173/` in Chromium on macOS:

- **Console & Network Hygiene:** **`0` console errors** across 133 browser interaction steps; **`0` external non-localhost network requests** (`50 / 50` requests served locally).
- **Playtest A — Opening Narrative & The First Ten (`docs/screenshots/01_first_ten_intro.png`, `02_founding_hearth.png`):** Verified centered `192×192` square wilderness, exact *The First Ten* opening narrative, Year 1 campfire glow, 10 founders foraging & forming households, first child born (`Greta`), autonomous progression into Agricultural/Settlements/Kingdoms eras, and divine `Earth` (raise terrain) & `Nurture` (sprout vegetation) tools.
- **Playtest B — Two-Survivor Recovery & Family Tree (`docs/screenshots/03_family_tree.png`):** Verified 2 opposite-sex survivors (`Mara` & `Kael`) formed a household, welcomed Generation 1 children (`Torin`), and exposed full clickable lineage in the **Family Tree** modal.
- **Playtest C — 7-Era Tech Graph & Society Dashboard (`docs/screenshots/04_industrial_tech_society.png`):** Verified **Eras & Technology** drawer (`24` technologies across 7 eras, knowledge pools, next-era checklist) and **Society & Ecology** drawer (age stage bars, SVG population/ecology sparkline, 10 physical resources, MW grid readout, planetary balance).
- **Playtest D — Catastrophic Infrastructure Disruption (`docs/screenshots/05_power_grid_destruction.png`):** Destroyed the industrial power station via `Impact` into a micro-voxel crater; verified citizen evacuation, `Power Grid Deficit` warning pill, and factories switching to `Unpowered (4 MW)`.
- **Playtest E — Age of Tomorrow Victory & Post-Victory Sandbox (`docs/screenshots/06_age_of_tomorrow_victory.png`):** Verified Era VII tapered Eco-Towers, Solar Spires, and Hydroponic Vertical Farms achieving `100%` renewable power and `99%` ecological health across sustained years to trigger **The Age of Tomorrow** ceremonial victory modal, followed by seamless **Continue in Post-Victory Sandbox** gameplay.
- **Playtest F — Extinction Outcome (`docs/screenshots/07_extinction_memorial.png`):** Verified catastrophic volcanic & impact devastation reducing population to `0` triggers **The Valley Fell Quiet** extinction summary (`Observe Abandoned World` / `Begin Anew: The First Ten`) with zero artificial respawning.
- **Playtest G — Responsive Layout & Live Performance Telemetry (`docs/screenshots/08_mobile_portrait.png`):** Verified zero HUD overlap or clipping across `1440×900` desktop, `1000×820` split-pane, and `390×844` mobile portrait viewports.

### Measured Browser Performance Telemetry (`192 × 192 × 64` Square World, 576 Chunks)

| Scenario | Speed | FPS | Frame Time P95 (ms) | Sim Tick (ms) | Effective Speed | Living Population |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Founding Age (10 Founders, Year 1) | `1×` | `120–121` | `9.0` | `0.80–1.00` | `1.0×` | `10` |
| Era V Industrial City (20 Buildings) | `4×` | `111` | `16.7` | `0.80` | `4.0×` | `50` |
| Era VII Age of Tomorrow City (29 Buildings) | `1×` | `88–103` | `16.7–16.8` | `1.10–1.50` | `1.0×` | `120` |
| Era VII Active Impact on Eco-Tower (Debris + Evacuation) | `1×` | `93` | `24.9` | `1.30` | `1.0×` | `129` |
| Era VII Historical Acceleration Stress (`30×` Target) | `30×` | `43` | `33.4` | `3.42` | `18.3×` | `129` |
