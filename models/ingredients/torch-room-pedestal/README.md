# Torch room pedestal

The raised disk every docent lands and stands on: 0.50 m across at the base, 0.10 m tall, wooden sloping sides, white metal deck. The same for every torch
room and world (root `game/ideas/I-0015-emblems-as-holograms.md`).

Generated, not imported: `runtime/pedestal.glb` is written by `scripts/generate_pedestal.py` (meters, Y up, grounded and centred, front toward +Z). Edit the
script and run it again instead of editing the GLB.

| Part | What it is |
| --- | --- |
| `wood` | The sides. |
| `metal` | Bare steel: the edge round the deck, two rings, four landing marks and rivets, let into the deck and 0.6 mm proud. |
| `platform` | The deck. Its top is at 0.10 m. It glows, bright white, always (`GLOW`). |
| `light` | A ring in the deck, glowing somewhat brighter than the deck. The torch's colour comes on top while a docent arrives. |
| `designation` | The brass nameplate, blank, in front (+Z), half way up the side: 200 x 48 mm. Its texture is the whole plate, once. Draw a room code on a copy and draw the ends in to fit it. |

The UI does both in `servers/fracto-ui/src/pages/games/pedestal/`.
