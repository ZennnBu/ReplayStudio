# ReplayStudio Web Editor

Responsive browser-based replay preview and clip editor. Designed for Android phones, tablets and desktop browsers.

## Features in this milestone

- Import a ReplayStudio replay ZIP containing `manifest.json` and `events.ndjson`.
- 3D viewer with touch/mouse orbit and zoom.
- Timeline playback with speed controls.
- Reconstructed player movement and recorded block-place/break events.
- Clip in/out trimming.
- Camera keyframe capture and interpolation.
- Browser-side video rendering followed by MP4 conversion using FFmpeg WebAssembly.
- Replay files are processed locally in the browser; no upload service is required.

## Run locally

```sh
npm install
npm run dev
```

## Build

```sh
npm run build
```

## Mobile MP4 export notes

MP4 export uses browser canvas capture and FFmpeg WebAssembly. It is CPU- and memory-intensive, especially at 1080p. 720p is the recommended starting point on phones. Keep the browser tab active during rendering. Device/browser limits may cause an export to fail; this editor does not upload user recordings to a remote conversion service.

## Current reconstruction scope

The current Paper recorder records player movement samples and selected events. This editor renders the data that is present. It is not yet a full deterministic reconstruction of every Minecraft chunk, entity animation, particle, sound, inventory state or client-side effect. Those require additional capture coverage and the optional Fabric companion.
