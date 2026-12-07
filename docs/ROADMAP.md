# ReplayStudio Delivery Roadmap

## Implemented in the current repository
- Paper 1.21.11 recording controls and replay management.
- Player movement, rotation, health, food, movement flags and equipment samples.
- Render-distance-bounded snapshots of chunks already sent to the player; newly visible sent chunks are discovered periodically as the player moves. ReplayStudio never requests extra chunks or force-loads them.
- Block placement/break events and block-state strings.
- Nearby entity spawn/sample/removal events with position, rotation, velocity and living-entity health.
- Event-driven inventory snapshots and item/hand/interaction events.
- Bounded asynchronous storage queue and per-player NDJSON replay format.
- Optional expiring token-protected ZIP download endpoint, disabled by default and intended to sit behind HTTPS reverse proxy.
- Fabric 1.21.11 client companion for local-player sidecar samples.
- Browser ZIP import, playback, local IndexedDB replay library, trim controls and MP4/WebM export pipeline.
- Procedural entity previews for common humanoids, animals, creepers, spiders, slimes and ghasts, with movement-driven limb/tentacle/pulse animation.
- Camera keyframes, smooth spline interpolation, track visibility controls and mobile-friendly editor UI.
- GitHub Actions builds for Paper plugin, Fabric client companion and web editor.

## Remaining for a high-fidelity release
1. Exact Minecraft baked entity models, player skins, armor/equipment layers and per-entity animation controllers. Current procedural meshes are approximations.
2. Full deterministic world reconstruction: block entities, inventories/sign text, exact collision/voxel shapes, textures/resource packs, biome and lighting reconstruction, and complete world metadata.
3. More complete client-side capture for particles, sounds, camera perspective, visual-only effects and accurate animation states.
4. A remote authenticated upload/cloud library service. The current replay library is browser-local IndexedDB; the optional plugin endpoint only provides expiring replay downloads.
5. Advanced timeline editing with independently editable clip timing, track keyframes, audio and transitions.
6. Automated replay-schema tests, Paper integration tests, long-session load tests, and Android browser export/runtime tests.
7. GitHub Pages activation by the repository owner (Settings → Pages → Build and deployment → GitHub Actions); the Actions token in this repository cannot enable Pages itself.

## Accuracy and performance notes
- Chunk snapshots are limited to chunks already sent to the recording player and are processed incrementally. Newly visible chunks are discovered during recording, but chunks never sent to that player cannot be reconstructed.
- The browser preview is a procedural approximation, not a pixel-perfect Minecraft renderer.
- Browser video rendering uses the phone/PC CPU and memory. Large replays or 1080p exports can fail on lower-memory devices.
- Real-server and Android-device runtime testing is still required.
