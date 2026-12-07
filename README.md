# ReplayStudio

Replay recording and a mobile-friendly browser editor for Paper 1.21.11.

## Current implementation
- Manual recording controls: start, stop, pause, resume, status, list, info, rename, delete and share.
- Player position/rotation, health, hunger, movement state and equipped-item samples.
- Bounded nearby block snapshot at recording start, plus block place/break events.
- Nearby entity spawn/sample/removal events, including position, rotation, velocity and living-entity health.
- Event-driven inventory snapshots, held-slot changes, hand swaps, item use/consume/drop/pickup and entity interaction events.
- Bounded asynchronous storage queue and per-player NDJSON replay files.
- Optional token-protected ZIP download endpoint (disabled by default; requires HTTPS reverse proxy).
- Three.js editor with player playback, snapshot/place/break block preview, interpolated entity movement, trim controls, camera keyframes and MP4 export.
- GitHub Actions build artifacts for the plugin and web editor.

## Build
GitHub Actions uses JDK 25 + Gradle 9.2.1 for the Paper plugin and Node.js 22 for the browser editor.

## Commands
- `/replay start|stop|pause|resume|status|list|info|share|delete|rename`
- `/replaystudio version|reload|recordings|inspect|stop|purge`

## Enable replay downloads
1. Configure an HTTPS reverse proxy to the plugin's download endpoint.
2. In `plugins/ReplayStudio/config.yml`, set `download.enabled: true` and `download.public-base-url` to the HTTPS base URL.
3. Restart the server.
4. Use `/replay share <replay-id>`. The generated token link expires after one hour.

Never expose the raw plugin download port directly to the public internet. Keep the endpoint behind a properly configured HTTPS reverse proxy and firewall.

## Release status and limitations
This is a development milestone, not a full Flashback-equivalent release. The block snapshot is a bounded area around the recording player, not a complete world/chunk snapshot. The editor uses simplified geometric representations, not Minecraft's complete block-state and entity model renderer. The optional Fabric companion is planned but not implemented. Client-only particles, sounds, exact animations and pixel-perfect reconstruction are not captured. Browser MP4 export uses the phone/PC CPU and memory and may fail on lower-memory devices. Real-server and Android runtime testing is still required.
