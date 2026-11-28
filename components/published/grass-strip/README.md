# Grass-strip release

Release `d8e227c70918a9be7a1db2ba1f7f759de1ae7d8a9e9cd0d9c79bbf7df326716c`
captures accepted component revision 17: 664 objects, 88 pinned materials and all
173 declared files, including attribution notices. It is a complete approximately
62 MB runtime package. The source description remains in the authoring service.
Resource blobs have short hash-based filenames for Windows Git compatibility;
the manifest retains the original logical paths, including relative textures.

Earlier, the Play UI selected optimized release
`bd9af53adc6de4a1be2b1bf8a789ef99fa5bd6399dcedf35b0db1d5a655caf69` in
`GamesPlayGrassRelease.js`. It preserves the exact revision-17 component and all
material calibration pins, applying lossless Meshopt compression to the two grass
GLBs. Sparse grass drops from 27,031,764 to 11,406,728 bytes, dense grass from
18,777,264 to 12,984,784 bytes. The full package drops from 62,396,535 to
40,979,491 bytes (34.3%); the grass downloads alone shrink 46.8%. Every decoded
buffer, including all morph frames, remains byte-identical, as do all PNG images.
`NOTICE.txt` records the derivation and retains source credits. The original
release above is retained for comparison and rollback. The viewer needs the
updated bundled decoder together with this new release.

The side-by-side WebGL comparison at component times 0, 1 and 2 seconds matched
all 13,824 visible morph weights and every framebuffer byte, including shadows.
The UI's HTTP regression additionally decodes every source buffer view of both
grass assets using its actual bundled Three.js decoder and requires byte equality.

The independent motion description is not embedded in the model package. Deploy this
directory with the updated asset service and UI. No component-table restore or
authoring registry synchronization is needed for game playback.

## Scene 19

Release `4f4771939f4259726b8bbb0eb563abef958ee2838044c7634a88cdbf436a8cab` captures
component revision 19, whose only content change is the ground: `ground_079s`
(ambientCG Ground079S soil) replaces `dry_dirt`. Same 88 materials and 173 files.
Its optimized form is
`d3c10f00d5b6585b4a4bc311b4c3ccf324ed2b8ecfb4106582886683414f74c4` (the same lossless
Meshopt step on both grass GLBs; 38,248,136 bytes). Both scene-17 releases above are
retained for rollback.

## Scene 20

Release `709558ccecb1361d9f5939e4cb4e7314f456eb573d8308f479e93b04e0dda4dd` captures
revision 20: explicit lighting {45°, 3, ambient 0.8} for darker shadows on the light
soil. Its optimized form
`c538d51e3634fdfed21e334b1ff90f7c131ddf18a9cd50b04980ca4eff323769` (38,248,136 bytes).

## Publication log

`publications.json` is the game's release pointer and history (newest first). It was
backfilled on 2026-11-28 for the three releases Play has used (scenes 17, 19 and 20,
optimized forms) with messages written from these notes; later entries come from
publish to game. The unoptimized releases are not listed.
