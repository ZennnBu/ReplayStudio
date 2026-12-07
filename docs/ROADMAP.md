# ReplayStudio Delivery Roadmap

## Implemented in the current repository
- Paper 1.21.11 manual recording and management commands.
- Player movement, rotation, health, food, movement flags and equipment samples.
- Bounded block-area snapshot around the player at recording start; block placement and break events.
- Nearby entity spawn/sample/removal, position, rotation, velocity and living-entity health capture.
- Event-driven inventory snapshots and item/hand/interact events.
- Bounded asynchronous writer and per-player NDJSON replay format.
- Optional tokenized ZIP transfer endpoint (off by default; HTTPS reverse proxy required).
- Browser editor import, playback, trim, simplified block/entity preview, camera keyframe capture and MP4 export.

## Remaining before a high-fidelity release
1. Chunk-aware snapshots with complete block states, block entities and world metadata.
2. Optional Fabric client companion and versioned server/client protocol.
3. Client-side particles, sounds, animation states, camera/player perspective and other visual-only capture.
4. Real Minecraft entity models and accurate block-state rendering in the editor.
5. Camera spline/keyframe editing, independent tracks and richer clip tools.
6. Safer authenticated editor upload/download integration and replay library management.
7. Automated schema tests, Paper integration tests, long-session load tests and Android browser export tests.

## Accuracy statement
A server plugin cannot observe every visual detail rendered only by a Minecraft client. The current editor reconstructs a simplified preview from recorded data; it is not a pixel-perfect recording of the original gameplay. A Fabric companion is required for the highest-fidelity capture goal.
