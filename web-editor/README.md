# ReplayStudio Web Editor

Responsive browser-based replay preview and clip editor for Android phones, tablets and desktop browsers.

## Features
- Import a ReplayStudio ZIP containing `manifest.json` and `events.ndjson`.
- Touch/mouse 3D viewer with orbit and zoom.
- Timeline playback, playback speed and clip in/out trimming.
- Reconstructed player movement and recorded block-place/break events.
- Camera keyframe capture and playback interpolation.
- Browser-side canvas recording and MP4 conversion using FFmpeg WebAssembly.
- Replay files are processed locally in the browser; no upload service is used.

## Run and build
```sh
npm install
npm run dev
npm run build
```

## Publish with GitHub Pages
In the repository, open **Settings → Pages** and set the build/deployment source to **GitHub Actions**. The `Deploy ReplayStudio Web Editor` workflow then publishes the site at:

`https://zennnbu.github.io/ReplayStudio/`

## Server download links
The plugin's download endpoint is disabled by default. To enable player ZIP downloads, the server owner must configure a public HTTPS reverse proxy to the configured plugin port, set `download.enabled: true` and `download.public-base-url`, and permit that port through the hosting firewall. Then a player can use `/replay share <id>` to receive a one-hour, token-protected ZIP link. Do not expose the raw plugin port publicly without a secure reverse proxy.

## Mobile MP4 export
MP4 export uses canvas capture and FFmpeg WebAssembly. It is CPU- and memory-intensive, especially at 1080p. 720p is recommended on phones. Keep the browser tab active. Device/browser limits may cause export to fail.

## Reconstruction scope
The current Paper recorder captures player movement samples and selected gameplay events. The editor visualizes the data present in that recording; it is not yet a full deterministic reconstruction of all chunks, entities, particles, sounds, inventory animations or client-side effects. Full Flashback-level fidelity still requires initial world snapshots, expanded event capture and the optional Fabric companion.
