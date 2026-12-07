# ReplayStudio Delivery Roadmap

## Available in the current repository milestone
- Paper 1.21.11 manual recording foundation.
- Per-player replay manifests and NDJSON event streams.
- Dedicated bounded asynchronous storage writer.
- Responsive browser 3D preview, timeline, playback speed, clip trim, camera keyframe capture and MP4 render pipeline.
- GitHub Actions build artifacts for plugin and web editor.

## Remaining before a Flashback-equivalent release
1. Capture initial chunk/block snapshots and world metadata.
2. Expand entity lifecycle, equipment, inventory, pose, projectile, vehicle, sound and particle event capture.
3. Implement authenticated replay transfer from the game server to the browser.
4. Implement optional Fabric companion for client-only state and richer reconstruction.
5. Reconstruct the full world in the browser, including block states and entity models.
6. Add robust camera spline/keyframe editing, clip tracks, audio tracks and export settings.
7. Run integration/performance tests on real Paper 1.21.11 servers and Android browsers.

## Accuracy statement
A server plugin alone cannot capture every visual detail rendered only by a Minecraft client. The optional client mod is needed for the highest-fidelity experience. Current editor exports the replay preview it can reconstruct from the captured event data, not a pixel-perfect copy of the original gameplay.
