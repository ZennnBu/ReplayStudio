# ReplayStudio

Replay recording and a mobile-friendly browser editor for Paper 1.21.11, with an optional Fabric 1.21.11 client companion.

## Implemented in the current development build
- Manual recording controls: start, stop, pause, resume, status, list, info, rename, delete and share.
- Player position/rotation, health, hunger, movement state and equipped-item samples.
- Recording-origin coordinates in the manifest; the editor recenters replay data around the origin.
- Chunk snapshots limited to chunks already sent to the recording player, bounded by the player's client/server view distance. Newly visible sent chunks are discovered periodically as the player moves; no extra chunks are requested or force-loaded.
- Block place/break events and block-state strings.
- Nearby entity spawn/sample/removal events with position, rotation, velocity, custom name and living-entity health.
- Configurable entity sampling radius and interval.
- Event-driven inventory snapshots, held-slot changes, hand swaps, item use/consume/drop/pickup and entity interaction events.
- Bounded asynchronous storage queue and per-player NDJSON replay files.
- Optional token-protected ZIP download endpoint, disabled by default and intended to run behind an HTTPS reverse proxy.
- /replay open <id> prepares an editor URL and an expiring ZIP download link when configured.
- Three.js browser editor with playback, trim controls, camera keyframes with smooth spline interpolation, independent player/world/entity/camera visibility tracks, procedural mob previews with species-specific rigs and movement animation, and browser-side video export.
- Browser replay library backed by IndexedDB, plus edit-project JSON import/export and independently timed player/world/entity/camera tracks.
- Categorized replay event/effect lanes with clickable exact-time seek markers.
- Captured mob equipment (hand/offhand and armor slots), pose and movement flags, shown as approximate gear meshes in the 3D preview.
- Optional authenticated server-hosted cloud replay library with HTTPS API upload, list, download and delete. Cloud files are stored on the Paper server's disk; this is not a third-party hosted storage provider.
- Optional Fabric 1.21.11 client companion with /rsc start|stop|status that records local-player sidecar metadata.
- Browser editor can merge client-events.ndjson from a combined ZIP using wall-clock timestamps.
- GitHub Actions builds and publishes separate artifacts for the Paper plugin, Fabric client companion and web editor.

## Build artifacts
Open the latest successful ReplayStudio Build run in GitHub Actions and download:
- ReplayStudio-Paper-1.21.11
- ReplayStudio-Fabric-1.21.11
- ReplayStudio-Web-Editor

The Paper plugin is built with JDK 25 + Gradle 9.2.1. The Fabric companion uses JDK 21 + Gradle 9.2.1. The browser editor uses Node.js 22.

## Commands
- /replay start|stop|pause|resume|status|list|info|open|share|delete|rename
- /replaystudio version|reload|recordings|inspect|stop|purge

## One-time GitHub Pages setup
The repository owner must enable Pages once:
1. Open repository Settings → Pages.
2. Under Build and deployment, choose GitHub Actions as the source and save.
3. Run or re-run Deploy ReplayStudio Web Editor in Actions.
4. The editor will be published at https://zennnbu.github.io/ReplayStudio/.

The workflow cannot create the Pages site automatically because GitHub blocks that repository-level setup action for the workflow token. This is a one-time owner permission/setup step.

## Configure the server and replay downloads
1. Install the Paper plugin JAR in plugins/ and restart the server.
2. Set editor.base-url in plugins/ReplayStudio/config.yml to the HTTPS Pages URL.
3. To enable ZIP sharing, configure an HTTPS reverse proxy to the plugin's download endpoint, then set download.enabled: true and download.public-base-url to that HTTPS base URL.
4. Restart the server.
5. Use /replay start, record, then /replay stop.
6. Open a replay with /replay open <replay-id>; import the downloaded ZIP in the browser editor.
7. For optional client samples, run /rsc start and /rsc stop in the Fabric client. Add client-events.ndjson to the replay ZIP, then import the combined ZIP.

Never expose the raw plugin download port directly to the public internet. Keep it behind a properly configured HTTPS reverse proxy and firewall.

## Known limitations — not a full Flashback-equivalent renderer yet
- Chunk reconstruction only includes chunks Paper reports as already sent to the recording player during the recording. Chunks outside that sent set, or chunks the player never receives, cannot be reconstructed.
- Block state geometry is approximated from common block-state strings. Sign text and basic container item snapshots are recorded and shown as scene labels, not fully interactive block entities. Textures/resource packs, exact voxel collision shapes, biome/lighting data, redstone state and all world metadata are not fully reconstructed.
- Entity previews include species-specific procedural rigs and animation controllers, plus captured equipment/pose metadata. They remain approximations rather than Minecraft's exact baked models, player skins, texture layers or full vanilla animation controllers.
- The Fabric sidecar captures selected local-player metadata; it does not capture all client-rendered particles, sounds, shaders or exact entity animation states.
- The editor supports independent timing offsets and in/out ranges for player, world, entity and camera tracks, portable edit-project JSON, editable camera keyframe timing and categorized event/effect marker lanes. Dedicated audio playback/mixing, transitions and a full professional compositor remain future work.
- IndexedDB is local to one browser/device. An optional authenticated cloud API stores replays on the Paper server's disk; it requires server configuration, HTTPS reverse proxy and owner-provided hosting. It is not a managed third-party cloud service.
- Browser video export uses the device CPU and memory. Large replays and high-resolution exports may fail on lower-memory Android devices; try shorter clips and 720p.
- GitHub Actions build success confirms compilation and bundling only. Live Paper-server testing, Fabric client testing and Android browser runtime/export testing are still required before calling this production-ready.

## Optional server-hosted cloud replay library

This stores uploaded replay ZIPs on the same server disk as the Paper plugin. It is a remote library for the editor, not an external cloud-storage account.

1. In `plugins/ReplayStudio/config.yml`, set `cloud.enabled: true`.
2. Keep `cloud.api-token` blank on first enable to let the plugin generate a strong token, or set your own long random token.
3. Add the exact editor origin to `cloud.allowed-origins` (GitHub Pages default: `https://zennnbu.github.io`).
4. Put the plugin HTTP port behind an HTTPS reverse proxy. Do not expose the raw port directly.
5. Restart the server. Copy `cloud.api-token` from config.yml into the editor's Bearer token field. Enter the HTTPS server base URL (for example `https://replay-api.example.com`), then choose Load cloud library.
6. Import a replay ZIP and choose Upload current replay.

The editor expects the plugin API at `/api/replays`. Uploads use a raw `application/zip` request; the API supports listing, download and delete. Maximum upload size is controlled by `cloud.max-upload-mb`. Keep the token private: anyone with it can view, upload and delete items in this cloud library.
