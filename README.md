# ReplayStudio

Professional Minecraft replay recording and cinematic video editor for Paper 1.21.11.

## Current milestone

The first committed milestone provides the Paper plugin foundation: manual recording controls, configurable player-position sampling, selected player-originated event capture, per-player replay storage, replay metadata, and a GitHub Actions build workflow.

The optional Fabric companion and browser-based 3D editor are separate components. They will be integrated through a versioned replay format after the server recording schema stabilizes.

## Targets

- Server: Paper 1.21.11.
- Build JDK: 25; plugin bytecode target: Java 21 for server runtime compatibility.
- Optional companion: Fabric client mod; not required for server-side recording.
- Editor: responsive browser application for Android and desktop.
- Export: actual MP4 rendering/encoding; quality depends on device/browser capability.

## Performance principles

- No synchronous disk writes in gameplay event handlers.
- World/player API access stays on the server thread.
- Replay persistence runs on a dedicated bounded background queue.
- Movement sampling is configurable (default: every 2 ticks / 10 samples per second).
- Recording duration and writer queue are bounded to protect server performance.

## Build

The GitHub Actions workflow builds the Paper plugin using Gradle 8.14.3 and JDK 25. To build in an environment with Gradle installed, run:

`gradle --no-daemon :plugin:build`

The plugin JAR is generated at `plugin/build/libs/ReplayStudio-0.1.0.jar` and uploaded as a workflow artifact.

## Commands

- `/replay start|stop|pause|resume|status|list|info|open|delete|rename`
- `/replaystudio version|reload|recordings|inspect|stop|purge`

## Current limitations

This milestone is an event recorder, not yet a complete Flashback-equivalent replay reconstruction engine. Initial chunk snapshots, complete entity/client visual state, optional Fabric capture, the 3D web editor, authenticated replay delivery, camera editing, and real MP4 export remain future milestones. The editor command will clearly report that the editor is not deployed until that integration exists.
