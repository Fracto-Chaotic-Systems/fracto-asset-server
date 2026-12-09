# Asset licence

This file covers the asset library in `models/` (3D models, textures, media, MIDI,
characters and expressions). The service's source code is licensed separately
(see `LICENSE`).

## Fracto creations: CC BY 4.0

Assets created by Fracto are licensed under the
[Creative Commons Attribution 4.0 International licence (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/),
unless their record says otherwise. They are the assets whose `asset.json` has
`provenance.origin` `fracto-original` or `mixed`, with `attribution.creator_name`
"Fracto". You may share and adapt them, including commercially, as long as you give
credit. The recommended credit is the asset's `attribution.credit_text`, for example:

> "Concierge" by Fracto, licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/).

If you change an asset, say so in the credit.

## Third-party works

Assets and parts made by others keep their own licences and credits, recorded in
each `asset.json` (`attribution`, and `provenance.parts` for third-party parts of
Fracto creations). A `mixed` asset's CC BY 4.0 licence covers Fracto's contribution
only; its third-party parts stay under their own terms. `CREDITS.md` lists all
credits and is generated from the records by `scripts/generate_credits.js`.

## Not licensed

The Fracto name and logos are not licensed under CC BY 4.0. Creative Commons
licences cover copyright only, not trademarks.

The policy behind this file is ADR-0012 in the root repository's `docs/decisions/`.
