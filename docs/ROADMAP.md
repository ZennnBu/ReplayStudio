# ReplayStudio Delivery Roadmap

## Implemented in the current repository
- Paper 1.21.11 recording controls and replay management.
- Player movement, rotation, health, food, movement flags and equipment samples.
- Render-distance-bounded snapshots of chunks already sent to the player; newly visible sent chunks are discovered periodically as the player moves without force-loading.
- Block placement/break events and block-state strings.
- Nearby entity spawn/sample/removal events with position, rotation, velocity and living-entity health.
- Event-driven inventory snapshots and item/hand/interaction events.
- Bounded asynchronous storage queue and per-player NDJSON replay format.
- Optional expiring token-protected ZIP download endpoint, disabled by default and intended to sit behind HTTPS reverse proxy.
- Fabric 1.21.11 client companion for local-player sidecar samples.
- Browser ZIP import, playback, local IndexedDB replay library, trim controls and video export pipeline.
- Independent player/world/entity/camera track offsets and in/out ranges; portable edit-project JSON export/import.
- Optional authenticated server-hosted replay library API (upload/list/download/delete) with configurable HTTPS-origin allowlist and upload-size cap.
- Expanded procedural entity rigs and species-specific movement animations for common mobs, including bats, bees, wardens, iron golems, guardians, blazes, ender dragons and phantoms; these are still approximations.
- Camera keyframes, smooth spline interpolation, track visibility controls, independent track timing/ranges, project import/export and mobile-friendly editor UI.
- Categorized event/effect lanes with clickable markers and exact-time seeking.
- Entity equipment, pose and movement metadata capture with approximate equipment rendering.
- Sign text and basic container item contents recorded from chunk tile entities and rendered as lightweight scene labels.
- GitHub Actions builds for Paper plugin, Fabric client companion and web editor.

## Remaining for a high-fidelity release
1. Exact Minecraft baked entity models, player skins, armor/equipment layers and per-entity animation controllers.
2. Full deterministic world reconstruction: block entities, inventories/sign text, exact collision/voxel shapes, textures/resource packs, biome and lighting reconstruction, and complete world metadata.
3. More complete client-side capture for particles, sounds, camera perspective, visual-only effects and accurate animation states.
4. The remote library API is implemented as optional server-hosted storage, but it still needs server configuration, an HTTPS reverse proxy and owner-supplied hosting; it is not an external managed cloud provider.
5. Timeline timing/trim editing, camera keyframe time editing and categorized event/effect marker lanes are implemented. Audio playback/mixing, transitions and full professional compositor remain future work.
6. Exact vanilla entity model/skin rendering, exact block voxel geometry and textures, biome/lighting/redstone reconstruction, fully interactive block entities, and client-side particle/sound capture remain unfinished. Captured mob equipment/pose metadata is visualized with approximate gear meshes.
7. Automated replay-schema tests, Paper integration tests, long-session load tests, and Android browser export/runtime tests remain necessary.
8. GitHub Pages activation by the repository owner (Settings → Pages → Build and deployment → GitHub Actions). The Actions token in this repository cannot enable Pages itself.

## Accuracy and performance notes
- Chunk snapshots are limited to chunks already sent to the recording player and are processed incrementally. Chunks never sent to that player cannot be reconstructed.
- The browser preview is a procedural approximation, not a pixel-perfect Minecraft renderer.
- Browser video rendering uses the phone/PC CPU and memory. Large replays or 1080p exports can fail on lower-memory devices.
- Real-server and Android-device runtime testing is still required.
