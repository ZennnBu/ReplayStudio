# ReplayStudio

Professional Minecraft replay recording and cinematic video editor for Paper 1.21.11.

## Project status

This repository is being developed in milestones. The first milestone establishes the Paper plugin foundation: manual recording controls, bounded event capture, asynchronous persistence, replay metadata, and GitHub Actions builds. The optional Fabric companion and browser-based 3D editor are separate components and will be integrated through a versioned replay format.

## Targets

- Server: Paper 1.21.11, Java 21 runtime compatible (compiled with JDK 25 / Java 21 bytecode).
- Optional companion: Fabric client mod (not required to record server-authoritative events).
- Editor: responsive browser application for Android and desktop.
- Export: actual MP4 encoding from rendered frames; export quality depends on browser/device capability.

## Performance principles

- No synchronous disk writes in gameplay event handlers.
- Hot event handlers perform minimal filtering and enqueue bounded work.
- Movement sampling is configurable and uses a low-frequency scheduler.
- Recording limits and queue back-pressure protect server tick time and memory.
- World access remains on the server thread; serialization and disk I/O run off-thread.

## Build

Run `./gradlew :plugin:build`. The plugin JAR is produced in `plugin/build/libs/`.

## Commands

- `/replay start|stop|pause|resume|status|list|info|open|delete|rename`
- `/replaystudio version|reload|recordings|inspect|stop|purge`

The browser editor and optional client mod are planned components; the first plugin milestone does not claim full Flashback-equivalent visual reconstruction or MP4 export yet.
