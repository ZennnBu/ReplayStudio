# ReplayStudio Web Editor

Responsive browser-based replay preview and clip editor for Android phones, tablets and desktop browsers.

## Current features
- Import a ReplayStudio ZIP containing manifest.json and events.ndjson.
- Touch/mouse 3D viewer with orbit and zoom.
- Timeline playback, playback speed and clip in/out trimming.
- Reconstructed player movement, recorded block snapshots and block-place/break events where present in the recording.
- Procedural previews for common entity families and movement-driven animation approximations.
- Camera keyframe capture and smooth spline interpolation.
- Independent player/world/entity/camera track visibility.
- Browser-side canvas recording and video export pipeline.
- Replay library stored locally in the current browser with IndexedDB.

## Run and build
    npm install
    npm run dev
    npm run build

## Publish with GitHub Pages
The repository owner must complete this one-time setup:
1. Open repository Settings → Pages.
2. Set Build and deployment → Source to GitHub Actions.
3. Save, then run the Deploy ReplayStudio Web Editor workflow.

The intended URL is:
https://zennnbu.github.io/ReplayStudio/

The workflow cannot create a Pages site automatically because GitHub does not allow the workflow token to perform that repository-level setup action.

## Server download links
The plugin download endpoint is disabled by default. To enable player ZIP downloads, the server owner must configure a public HTTPS reverse proxy to the configured plugin port, set download.enabled: true and download.public-base-url, and permit the port through the hosting firewall. The endpoint uses expiring token-protected links. Do not expose the raw plugin port publicly without a secure reverse proxy.

## Mobile video export
Video export uses browser canvas capture and encoding libraries. It is CPU- and memory-intensive, especially at 1080p. Shorter clips and 720p are safer starting points on phones. Keep the browser tab active. Device/browser limits may cause export to fail.

## Reconstruction and sync limitations
The editor reconstructs only the information present in the imported replay. Chunk snapshots are limited to chunks already sent to the recording player; newly visible sent chunks are discovered during recording without force-loading. Block shapes and entity models are approximations. Exact Minecraft textures, baked models, skins, equipment layers, block entities, biome/lighting data, complete entity animation states, particles and sounds are not fully captured/reconstructed.

Imported replay ZIPs are stored in IndexedDB on the current browser/device. There is no remote cloud upload, account-based sync or shared online library in this build.
