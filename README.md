# ReplayStudio

Replay recording and browser-based cinematic editor for Paper 1.21.11.

## Current implementation
- Paper plugin with manual start/stop/pause/resume, player samples and selected gameplay event capture.
- Per-player replay manifests and NDJSON streams written through a bounded asynchronous storage queue.
- Optional token-protected ZIP download endpoint. It is disabled until the server owner configures an HTTPS reverse proxy.
- Responsive Three.js browser editor with replay import, 3D player/event preview, timeline, trim controls, camera keyframes and MP4 export.
- GitHub Actions build artifacts for the Paper plugin and browser editor, plus a GitHub Pages deployment workflow.

## Build
The workflow uses JDK 25 and Gradle 9.2.1 for the Paper plugin, and Node.js 22 for the browser editor.

## Commands
- `/replay start|stop|pause|resume|status|list|info|open|share|delete|rename`
- `/replaystudio version|reload|recordings|inspect|stop|purge`

## Enable mobile replay downloads
1. Configure a secure HTTPS reverse proxy to the plugin's download port.
2. In `plugins/ReplayStudio/config.yml`, set `download.enabled: true` and `download.public-base-url: 'https://your-replay-domain.example'`.
3. Restart the server.
4. Players use `/replay share <replay-id>`; the one-hour link downloads a ZIP that can be imported into the web editor.

Do not expose the plugin port directly to the public internet without a secure reverse proxy. The endpoint serves only token-authorized replay ZIPs.

## Accuracy and release status
This is an actively developed milestone, not yet a full Flashback-equivalent release. The recorder currently captures player movement and selected events. Complete chunk snapshots, richer entity/client capture, the full Fabric companion and exact world reconstruction remain unfinished. MP4 export is performed locally in the browser and depends on device/browser encoding support.
