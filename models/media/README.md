# Media

Images, video and audio in the shared catalog (category `media`). Each record folder
holds `asset.json` and its file, unchanged, in `files/`. Records use the same layout
as 3D records (attribution, sources with checksums, history, folders, deployment items)
plus a `media` section with measured facts; they have no 3D construction metadata.
Add files with `scripts/catalogue_media.py`; edit names, folders and attribution on the
UI's **media** page.

The `tv screens` folder holds the 17 Game Play TV files catalogued on 2026-11-28 from
`servers/fracto-ui/public/screens`. Two were generated for Fracto (`screen-pong`,
`screen-color-bars-chaos`); the sources of the other 15 are unknown and listed in the
deployment checklist. The TV still plays its copies in `public/screens` until its
playlist moves to published media.
