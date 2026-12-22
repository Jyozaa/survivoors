# survivoors — Asset Manifest & Licenses

All runtime assets are original procedural 3D meshes, custom GLSL shaders, procedural Web Audio synthesis, or locally bundled open-source typography and icon libraries. Zero external runtime network requests are made.

| Asset Group | Location | Origin / Method | License | Runtime Asset? |
| --- | --- | --- | --- | --- |
| Square micro-voxel terrain & geological strata (`192 × 192 × 64`) | `src/world/generator.ts`, `src/rendering/ChunkMesher.ts` | Original procedural generator & vertex-AO mesher with linear sRGB palette and GLSL micro-bevel shader | Project MIT / Original | Yes |
| Modular voxel buildings, bridges, farms & renewable forests | `src/world/structures.ts`, `src/world/generator.ts` | Original procedural voxel blueprints & progressive construction stages | Project MIT / Original | Yes |
| Sculpted articulated villagers, role accessories & tools | `src/rendering/CharacterMesher.ts`, `src/rendering/CharacterRenderer.ts` | Original procedural Three.js `LatheGeometry` & articulated multi-segment meshes (6 hairstyles, 4 garment types, straw hats, aprons, cloaks, baskets, satchels, hoes, axes, hammers, carried resources, blended joint animations) | Project MIT / Original | Yes |
| Wildlife, grounded props & salvage deposits | `src/rendering/CharacterRenderer.ts` | Original procedural Three.js meshes (rabbits, birds, grounded lanterns/crates/barrels/reeds, physical timber/stone/food salvage piles) | Project MIT / Original | Yes |
| Animated water, waterfalls, foam & molten lava | `src/rendering/FluidRenderer.ts` | Original dirty-tracked dynamic heightfield meshes, vertical waterfall curtains & custom GLSL shaders | Project MIT / Original | Yes |
| Micro-voxel debris, particles, stylized clouds & AI debug overlay | `src/rendering/DebrisRenderer.ts`, `src/rendering/DebugOverlay.ts` | Original `InstancedMesh` cubes, point-sprite shaders, flat-bottomed faceted layered clouds, and nav/interaction-point/predicted-hazard/A* debug geometry | Project MIT / Original | Yes |
| Soundscape & tactile effects | `src/audio/AudioEngine.ts` | Original procedural Web Audio API synthesizer | Project MIT / Original | Yes |
| Typography: Space Grotesk, Inter, IBM Plex Mono | `@fontsource/space-grotesk`, `@fontsource/inter`, `@fontsource/ibm-plex-mono` | Self-hosted via Fontsource + Vite bundle | SIL Open Font License 1.1 (OFL-1.1) | Yes |
| UI Iconography | `lucide-react` | Stroked vector UI icons | ISC License | Yes |
| Verification Screenshots | `docs/screenshots/*.png` | Captured directly from live browser playtests | Project / Original | No (docs only) |

## Third-Party Runtime Dependencies

- `three` (MIT)
- `react`, `react-dom` (MIT)
- `zustand` (MIT)
- `lucide-react` (ISC)
- `@fontsource/space-grotesk`, `@fontsource/inter`, `@fontsource/ibm-plex-mono` (OFL-1.1)
