# Media

Images, video and audio in the shared catalog (category `media`). Each record folder
holds `asset.json` and its file, unchanged, in `files/`. Records use the same layout
as 3D records (attribution, sources with checksums, history, folders, deployment items)
plus a `media` section with measured facts; they have no 3D construction metadata.
Add files with `scripts/catalogue_media.py`; edit names, folders and attribution on the
UI's **media** page.

The `tv screens` folder holds the 17 Game Play TV files catalogued on 2026-11-28 from
`servers/fracto-ui/public/screens` (since removed). Two were generated for Fracto
(`screen-pong`, `screen-color-bars-chaos`); the sources of the other 15 are unknown and
listed in the deployment checklist.

## Feeds

`feeds.json` names read-only playback feeds over media folders. `tv-screens` is the
`tv screens` folder and its subfolders: the Game Play TV plays whatever images and
MP4s are there, so catalogue a file into that folder (or move a record there on the
media page) to add it to the TV, with no code change. Per-record `hints` are display
data (`zoom_out` reveals an image from a focal region). The asset service serves feeds
at `/media-runtime/feeds/<feed>` and their files at content-hashed URLs
(`environment/media_feed.js`); archived records drop out.
