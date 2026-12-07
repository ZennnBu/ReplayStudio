# ReplayStudio Fabric Client Companion

**Target:** Minecraft 1.21.11, Fabric Loader 0.18.1, Fabric API 0.141.7+1.21.11, Java 21.

This optional client-only mod records higher-frequency local player samples into a sidecar NDJSON file. It is separate from the Paper plugin and does not change server gameplay.

## Commands
- `/rsc start` — start a local client sidecar capture.
- `/rsc stop` — flush and close the sidecar.
- `/rsc status` — show whether local capture is active.

Files are saved under:
`<minecraft-game-directory>/replaystudio/client-captures/`

## Pairing with a server replay
1. Start the Paper replay with `/replay start`.
2. Start the client sidecar with `/rsc start` at approximately the same time.
3. Stop both recordings when finished.
4. Download the Paper replay ZIP.
5. Add the sidecar file to the ZIP using the exact filename `client-events.ndjson`.
6. Import the combined ZIP in the ReplayStudio browser editor.

The editor aligns client samples to the server replay using wall-clock timestamps. Client-side samples supplement server samples; they do not provide a complete visual capture of particles, sounds, skin models or every rendered animation yet.

## Important
The mod writes locally on the Minecraft device. It is optional and is not required for the Paper plugin to record server-visible events. A sidecar file is not automatically uploaded to the server.
