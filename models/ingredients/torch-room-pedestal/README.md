# Torch room pedestal

The raised disk every docent lands and stands on: 0.50 m across at the base, 0.10 m tall, wooden sloping sides, white metal deck. The same for every torch
room and world (root `game/ideas/I-0015-emblems-as-holograms.md`).

Generated, not imported: `runtime/pedestal.glb` is written by `scripts/generate_pedestal.py` (meters, Y up, grounded and centred, front toward +Z). Edit the
script and run it again instead of editing the GLB.

| Part | What it is |
| --- | --- |
| `wood`, `collar` | The sides, and the dark metal edge round the deck. |
| `platform` | The deck. Its top is at 0.10 m. |
| `light` | A ring in the deck, unlit. It takes the torch's colour while a docent arrives. |
| `designation` | The brass band, blank. Its texture (1024 x 128) runs round four times, the first centred on the front; draw a room code on a copy of it. |

The UI does both in `servers/fracto-ui/src/pages/games/pedestal/`.
