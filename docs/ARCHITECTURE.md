# ReplayStudio Architecture

## Milestone 1: server recording foundation

The Paper plugin records a player's position at a configurable tick interval and captures supported player-originated events: block placement, block breaking, entity damage, and player death. Each replay is stored in a UUID-owned directory with a JSON manifest and newline-delimited JSON event stream.

## Threading model

- Bukkit/Paper world and player APIs are accessed on the server thread only.
- Event handlers create small immutable event payloads.
- File creation, event appends, flushing, and final manifest writes run on one dedicated storage worker.
- The storage queue is bounded. On saturation, new events are counted as dropped instead of moving disk I/O onto the server thread.
- Sampling defaults to once every two ticks (10 samples per second).

## Data format

Each replay contains manifest.json and events.ndjson. Event timestamps are milliseconds from the start. schema_version starts at 1 for future client-mod and web-editor compatibility.

## Known limitations of milestone 1

This is an event recorder with bounded snapshots of already-sent chunks, not a deterministic or pixel-perfect Minecraft world reconstruction engine. It does not capture every chunk's initial block state, all entity metadata, particles, sounds, inventory animations, shader output, or client-only effects. The optional Fabric companion, procedural 3D replay preview, camera editor, protected replay download endpoint, and browser video export are implemented in the current development build; high-fidelity rendering and cloud upload remain later milestones. MP4 export must render actual frames and encode them; replay data must never be renamed to .mp4.

## Performance priorities

- Keep high-frequency listeners cheap.
- Never access Bukkit world state from the storage worker.
- Bound the writer queue and per-recording duration.
- Use per-owner storage paths and validate replay IDs before file access.
- Flush periodically and finalize manifests on stop/shutdown.
