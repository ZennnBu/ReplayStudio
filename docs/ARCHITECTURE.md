# ReplayStudio Architecture

ReplayStudio is split into three independently built parts:

1. Paper plugin — records player state, selected gameplay events, nearby entity samples, and bounded snapshots of chunks already sent to the recording player. It writes replay data to per-player NDJSON files and can expose expiring token-protected ZIP downloads when explicitly enabled behind HTTPS.
2. Fabric client companion — records selected local-player metadata to a sidecar file. It does not currently capture every client-rendered effect or exact entity animation.
3. Web editor — imports replay ZIPs, renders the captured data as a Three.js scene, provides playback/trimming/camera keyframes/track visibility, and stores imported ZIPs in browser-local IndexedDB.

## Data and threading
- Bukkit/Paper API access and ChunkSnapshot creation occur on the server thread.
- Chunk snapshot scanning and replay file writes are delegated to a bounded single-thread storage worker.
- Replay events are serialized as newline-delimited JSON.
- The browser editor reads the manifest and event stream locally; no replay upload is required for local editing.

## Important boundaries
- Chunk snapshots are restricted to chunks already sent to the recording player. ReplayStudio does not force-load chunks.
- Block-state geometry and entity meshes are procedural approximations.
- This is not a deterministic, pixel-perfect reconstruction engine for every Minecraft client-visible state.
- The current library is local to one browser/device; cloud upload and multi-user sync are not implemented.
- A successful GitHub Actions build verifies compilation/bundling, not runtime behavior on a live Paper server, Fabric client or Android browser.
