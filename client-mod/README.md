# Optional Fabric Companion

**Status: planned — not implemented or buildable yet.**

The Paper plugin currently records server-visible events. A separate Fabric client mod is needed to capture client-only visual information and provide the highest-fidelity replay experience.

Planned responsibilities:
- Client-side camera and perspective metadata.
- Client-only particles, sounds and visual animation events where supported.
- Versioned handshake and replay-schema compatibility with the Paper plugin.
- Optional client installation; server-side recording remains available without it.

The Fabric module will be added only with a pinned Minecraft, Fabric Loader, Fabric API and Loom toolchain so its build can be reproducible. Do not treat this folder as an installable mod.
