# survivoors — Asset Manifest & Licenses

All runtime assets are original procedural 3D geometries, custom GLSL shaders, procedural Web Audio synthesis, or locally bundled open-source fonts and icons. Zero external runtime network requests are made.

| Asset Group | Location | Origin / Method | License | Runtime Asset? |
| --- | --- | --- | --- | --- |
| Square micro-voxel island, geological strata & mineral veins (`192 × 192 × 64`, 32 materials) | `src/world/materials.ts`, `src/world/generator.ts`, `src/rendering/ChunkMesher.ts` | Original procedural generator & vertex-AO mesher with linear sRGB palette and GLSL micro-bevel shader | Project MIT / Original | Yes |
| Multi-era modular voxel architecture (30 structure types across 7 eras) | `src/world/structures.ts`, `src/civilization/planner.ts` | Original procedural 3D voxel blueprints (primitive camps/huts, cottages, granaries, stone houses, workshops, smithies, watermills, mines, brick factories, coal power plants, tenements, modern apartments, hospitals, universities, solar spires, vertical hydro-farms, and tapered Age of Tomorrow Eco-Towers) | Project MIT / Original | Yes |
| Age- & era-evolving sculpted human characters + instanced crowd LOD | `src/rendering/CharacterMesher.ts`, `src/rendering/CharacterRenderer.ts` | Original procedural Three.js `LatheGeometry` articulated rigs (life-stage proportions from infant to elder, 6 hairstyles, era attire from founding tunics to industrial hardhats and futuristic visors, tools, resource cargo) + 2-draw-call `InstancedMesh` crowd figurines | Project MIT / Original | Yes |
| Campfire, power-aware window lights, chimney smoke, wildlife & deposits | `src/rendering/CharacterRenderer.ts` | Original procedural Three.js meshes (Founders' Hearth stone campfire ring & flickering flames, exterior wall window glow plates, active chimney smoke puffs, rabbits, birds, grounded props, 10-resource salvage crates) | Project MIT / Original | Yes |
| Animated water, waterfalls, foam & molten lava | `src/rendering/FluidRenderer.ts` | Original dirty-tracked dynamic heightfield meshes, waterfall curtains & custom GLSL shaders | Project MIT / Original | Yes |
| Micro-voxel debris, particles, clouds & AI debug overlay | `src/rendering/DebrisRenderer.ts`, `src/rendering/DebugOverlay.ts` | Original `InstancedMesh` debris cubes, point-sprite shaders, faceted layered clouds, and nav/interaction-point/A* debug geometry | Project MIT / Original | Yes |
| Procedural soundscape & tactile audio | `src/audio/AudioEngine.ts` | Original procedural Web Audio API synthesizer | Project MIT / Original | Yes |
| Typography: Space Grotesk, Inter, IBM Plex Mono | `@fontsource/space-grotesk`, `@fontsource/inter`, `@fontsource/ibm-plex-mono` | Self-hosted via Fontsource + Vite bundle | SIL Open Font License 1.1 (OFL-1.1) | Yes |
| UI Iconography | `lucide-react` | Stroked vector UI icons | ISC License | Yes |
| Verification Screenshots | `docs/screenshots/*.png` | Captured directly from live browser playtests | Project / Original | No (docs only) |

## Third-Party Runtime Dependencies

- `three` (MIT)
- `react`, `react-dom` (MIT)
- `zustand` (MIT)
- `lucide-react` (ISC)
- `@fontsource/space-grotesk`, `@fontsource/inter`, `@fontsource/ibm-plex-mono` (OFL-1.1)
