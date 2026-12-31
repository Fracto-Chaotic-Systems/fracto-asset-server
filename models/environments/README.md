# Environments

Complete environments for play, built mostly from composites and supplemented
with ingredients as needed. Environment assets describe reusable scene geometry
and the arrangement of their constituent objects.

Give each environment a permanent asset ID and the same per-asset layout described
in `../README.md`. Document its component IDs/versions, scene arrangement, edits
and combined attribution/license requirements. Register its record in
`../catalog.json` as `environments/<asset-id>/asset.json`.

## Torch rooms

`torch-room-01`, `-03` ... `-15` (page "areas", folder "torch rooms") are the fixed parts of
every torch room of that torch: floor, tiers, transport disk, carpet and wall. They are generated
from the plan layouts by `scripts/generate_torch_rooms.js`; do not edit the GLBs. Nodes are named
`floor`, `tier-<number>`, `disk`, `carpet`, `carpet-edge`, `wall`, `mortar` (the bed in the joints),
`frame` (the doorway, a lowercase pi in proportions for docents), `doorway` (the dark in it) and `torches`, with
`torch-1` ... `torch-15`: the library's `fire-torch`, once in the file, hung eight times in the size a
docent carries. Their fires are in `effects` of the record; torches and frame are marked `casts_shadow` (glTF extras).
`pedestals` holds `pedestal-<room code>`, the library's `torch-room-pedestal` at every emblem of the layout, front to the
centre; its blank nameplate says in `extras.nameplate` what to etch into it.
`wall` has three materials, with less sheen the higher the course, so that the top stays black.
Every stone block is modelled, no two alike; its grime and shade are in the colors of its points. Meters, Y up, the origin on the
floor under the disk, the door at +X, positive i at -Z. Plan of work: root
`game/experiences/torch-room/AREA-PLAN.md`.
