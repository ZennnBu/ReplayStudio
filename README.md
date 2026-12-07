# ReplayStudio

Replay recording and a mobile-friendly browser editor for Paper 1.21.11.

## Current implementation
- Manual recording controls: start, stop, pause, resume, status, list, info, rename, delete and share.
- Player position/rotation, health, hunger, movement state and equipped-item samples.
- Recording-origin coordinates in the manifest; the editor recenters replay data around the origin.
- Render-distance-bounded snapshots of already-sent chunks, refreshed as the player moves to discover newly visible chunks without force-loading, plus block place/break events with block-data strings.
- Nearby entity spawn/sample/removal events, including position, rotation, velocity and living-entity health.
- Configurable, throttled entity sampling to reduce server overhead.
- Event-driven inventory snapshots, held-slot changes, hand swaps, item use/consume/drop/pickup and entity interaction events.
- Bounded asynchronous storage queue and per-player NDJSON replay files.
- Optional token-protected ZIP download endpoint (disabled by default; requires HTTPS reverse proxy).
- `/replay open <id>` prints the configured HTTPS editor URL and prepares a one-hour ZIP download link.
- Three.js editor with playback, block-state-aware cube/slab/stair previews, procedural humanoid, animal, creeper, spider, slime and ghast entity models with movement-specific animation, trim controls, camera keyframe navigation/deletion and smooth spline interpolation, independent player/world/entity/camera tracks, and MP4 export.
- Browser replay library backed by IndexedDB: imported ZIPs are saved locally on the current device and can be reopened or deleted.
- Optional Fabric 1.21.11 client sidecar recorder with `/rsc start|stop|status` and a dedicated GitHub Actions JAR artifact.
- Browser editor can merge `client-events.ndjson` from a combined ZIP using wall-clock timestamps.
- GitHub Actions build artifacts for the Paper plugin, Fabric client companion and web editor.

## Build
GitHub Actions uses JDK 25 + Gradle 9.2.1 for the Paper plugin and Node.js 22 for the browser editor.

## Commands
- `/replay start|stop|pause|resume|status|list|info|open|share|delete|rename`
- `/replaystudio version|reload|recordings|inspect|stop|purge`

## Configure the browser editor and replay downloads
1. Enable GitHub Pages with **Settings → Pages → Build and deployment → GitHub Actions**.
2. Deploy the `Deploy ReplayStudio Web Editor` workflow and confirm the Pages URL is live.
3. In `plugins/ReplayStudio/config.yml`, set `editor.base-url` to that HTTPS Pages URL.
4. For replay ZIP downloads, configure an HTTPS reverse proxy to the plugin's download endpoint, then set `download.enabled: true` and `download.public-base-url` to the HTTPS base URL.
5. Restart the server.
6. Use `/replay open <replay-id>`, open the editor URL, download the replay ZIP, then import the ZIP in the browser.
7. For optional client samples, run `/rsc start` and `/rsc stop` in the Fabric client. Add the resulting sidecar file to the replay ZIP with the exact name `client-events.ndjson`, then import the combined ZIP.

Never expose the raw plugin download port directly to the public internet. Keep the endpoint behind a properly configured HTTPS reverse proxy and firewall.

## Current release limitations
This remains a development build, not a full Flashback-equivalent renderer. World snapshots are limited to chunks already sent to the player at recording start; chunks not yet sent or unloaded before capture may be absent, and chunks newly entered later are not guaranteed to be snapshotted. Block shapes are approximated from common block-state strings; textures, block entities, tile inventories, biome/lighting data, redstone state and complete world metadata are not reconstructed. Entity templates are articulated approximations, not the game's exact baked models, skins, equipment layers or complete animation controllers. The Fabric companion records local player metadata to a sidecar; it does not capture all client-rendered particles, sounds, shaders or entity animations. The browser library stores imported replay ZIPs only in that browser's IndexedDB on that device; it is not cloud sync or a server upload service. Browser MP4 export uses the phone/PC CPU and memory and may fail on lower-memory devices. Real-server and Android runtime testing is still required.
