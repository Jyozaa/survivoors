# survivoors — Asset Manifest & Licenses

All runtime assets are either procedurally generated in-engine (3D geometry, shaders, and Web Audio synthesis) or bundled local open-source font and icon packages with zero external runtime network requests.

| Asset Group | Location | Origin / Method | License | Runtime Asset? |
| --- | --- | --- | --- | --- |
| Micro-voxel terrain & geological strata | `src/world/generator.ts`, `src/rendering/ChunkMesher.ts` | Original procedural voxel generator & vertex-AO mesher with custom GLSL micro-bevel shader | Project MIT / Original | Yes |
| Structures, bridges, farms & trees | `src/world/structures.ts`, `src/world/generator.ts` | Original procedural modular voxel blueprints | Project MIT / Original | Yes |
| Animated water & molten lava surfaces | `src/rendering/FluidRenderer.ts` | Original procedural heightfield geometry & GLSL shaders | Project MIT / Original | Yes |
| Smooth articulated villagers & wildlife | `src/rendering/CharacterRenderer.ts` | Original Three.js procedural geometry rigs (capsule/sphere humanoids, rabbits, birds, village props) | Project MIT / Original | Yes |
| Micro-voxel debris, particles & clouds | `src/rendering/DebrisRenderer.ts` | Original `InstancedMesh` cubes, procedural radial point-sprite shader, soft cloud meshes | Project MIT / Original | Yes |
| Soundscape & tactile effects | `src/audio/AudioEngine.ts` | Original procedural Web Audio API synthesizer (filtered pink-noise wind/rain/impacts/steam, oscillators for thuds/quakes/plops/UI taps) | Project MIT / Original | Yes |
| Typography: Space Grotesk | `@fontsource/space-grotesk` (bundled by Vite) | Self-hosted Google Font via Fontsource | SIL Open Font License 1.1 (OFL-1.1) | Yes |
| Typography: Inter | `@fontsource/inter` (bundled by Vite) | Self-hosted Google Font via Fontsource | SIL Open Font License 1.1 (OFL-1.1) | Yes |
| Typography: IBM Plex Mono | `@fontsource/ibm-plex-mono` (bundled by Vite) | Self-hosted IBM Font via Fontsource | SIL Open Font License 1.1 (OFL-1.1) | Yes |
| UI Iconography | `lucide-react` | Stroked vector UI icons | ISC License | Yes |
| Verification Screenshots | `docs/screenshots/*.png` | Captured directly from live running browser playtests | Project / Original | No (docs only) |

## Third-Party Runtime Dependencies

- `three` (MIT)
- `react`, `react-dom` (MIT)
- `zustand` (MIT)
- `lucide-react` (ISC)
- `@fontsource/space-grotesk`, `@fontsource/inter`, `@fontsource/ibm-plex-mono` (OFL-1.1)

No proprietary assets, external image URLs, or unlicensed audio/models are included.
