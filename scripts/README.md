# Asset-service maintenance scripts

`npm run models:verify-checkout` verifies every regular file under `models/`
tracked by the current release commit, including binary models, textures, media,
original archives and catalog metadata. It checks presence and Git blob hashes
with checkout attributes, catching missing sparse/skip-worktree files and modified
assume-unchanged files that a normal clean-tree check can miss. It is read-only;
restore a complete checkout or commit authored changes when verification fails.
The EC2 workflow invokes this after fast-forwarding all repositories to `main`
and before building or stopping services. Model files ship through Git releases;
there is no separate asset-file synchronization API or UI. SQL table bundles,
instrument export and mesh synchronization remain independent tools.

`publish_component.js` captures an explicitly selected accepted component through
authoring APIs into a validated immutable runtime release. It includes all pinned
model/texture dependencies and notices. See `../components/README.md`; publication
is separate from authoring saves and does not write component/database records.

`environment_catalog.py list [query]` and `validate` search the service-owned
`models` library across ingredients, composites and environments and check
source hashes/file references. The root catalog supplies the tier-relative paths. Set
`FRACTO_ENVIRONMENT_CATALOG_DIR` for another canonical store.
`register_environment_assets.js` reconciles all registered library records through
the data-service API. Run `npm run environment:register`; this changes no library
files. Set the data port and internal token when running outside the supervisor.

`export_blend_asset.py` runs in Blender with embedded scripts disabled.
`blend_preview_scene.py` evaluates static meshes and bounded particle instances.
The separate GLB/report record conversion warnings; original files are unchanged.
Blender and NumPy are supplied by the combined Docker image or a native install.

`instruments.js` maintains and verifies the instrument library.
`probe_instruments_http.js` checks registered instrument HTTP resources.

repair_environment_archives.js <asset-id> repairs imported RAR resource lists.
Run via npm run environment:repair-archives -- <asset-id>, or inside the running
asset service container. This command owns catalog/filesystem changes; it uses
the private registry endpoint for database synchronization.

`extract_surface.js <id>` extracts a GLB's unambiguous embedded base-color image
and registers it as a derived construction-floor resource. It preserves the GLB,
attribution and source checksums; repeated extraction preserves the revision.
`normalize_fbx_runtime.js <id>` creates a separate meter-scale GLB through Blender,
retains the FBX/resources and invalidates calibration until reviewed. It refuses
to replace existing derived output. A previously normalized asset may publish
one separate calibrated runtime after reviewed material-binding repairs.
`working/construction-material-bindings.json` optionally maps exact FBX material
names to reviewed source image paths; the converter restores color and PNG alpha
cutouts and records that decision in its report. It never executes model scripts.

`inspect_construction_models.py` measures default-pose mesh bounds, declared FBX
unit conversion and GLB color-image references using Blender with auto-execution
disabled. It writes only an explicit report, never source models or calibration
metadata. Use the actual stage-loader verification to account for importer pose
differences. See environment/CALIBRATION.md for commands and measured evidence.

## Published grass optimization

`optimize_component.js --key KEY --release SHA256 --materials ID,ID` derives a new
immutable runtime release using verified lossless GLB buffer compression. It
changes no authoring records, calibration or original files. The owning code and
accepted input limits are documented in `components/README.md`.

`generate_torch.py` makes the torch of the walls (`fire-torch`) and of the docents' hands
(`hand-torch`) from nothing, form and textures (root ADR-0040).

`generate_torch_rooms.js [--note "what changed"] [torch ...]` writes the torch rooms as areas
(`models/environments/torch-room-NN`) from the plan layouts in the SDK. With numbers it makes those
rooms, without it makes again the ones that are there; unchanged rooms are not written. Names,
notes and folder edited in the app are kept. The granite is
`torch-room-stone/`, seamless pictures (colour, hewn relief, roughness with glints, pale stone for the doorway) made by `generate_torch_room_stone.py` (NumPy + Pillow);
the blocks themselves come from the SDK (`game/TorchRoomMasonry.js`). Run it again when `fire-torch`
has changed: the rooms hold a copy of its model and fires.

`generate_stone_materials.py [--only ID ...]` regenerates the original stone
doorway materials (stone-pillar, stone-lintel, stone-wall-block-large/-medium/-small)
into each asset's `runtime/`. NumPy + Pillow only; deterministic. Geometry is in
meters (Y up, grounded, centred) with rounded, chipped edges. Two tileable JPEG sets
(base color, normal, roughness): generated weathered granite for the wall blocks;
the pillar and lintel use the ambientCG Granite003A scan (CC0) preserved in their
source/files, with roughness remapped from polished to honed and a 1 m tile (`STYLES`).
Re-running rewrites the GLBs, so record a new version in each asset.json when the
output changes.

`package_surface_archive.py <id> <archive> <prefix> [--meters N]` packages a preserved PBR
texture archive (ambientCG layout) in an asset folder as a floor surface: the color map
unchanged as the floor texture and a one-tile preview GLB. Used for `ground-079s`.

`catalogue_media.py FILE --id ID --name NAME --description TEXT [--folder PATH]
[--tags a,b] [--provenance TEXT] [--todo TEXT] [--creator NAME]` copies an image, video or
audio file unchanged into `models/media/<id>/files/`, measures it (Pillow, ffprobe), writes
its record with provenance notes and an optional `provenance` deployment item, and indexes
it in `catalog.json`. It refuses to overwrite a record. List a new item in
`deploy/DEPLOYMENT_CHECKLIST.md`.

## Characters

`node scripts/import_characters.js <list.json> <directory>` adds built characters, or parts of them
such as hairstyles, to the `character` category from a JSON list of names, source folders, logical
folders, descriptions and tags. Each source folder holds one model, its `fracto-provenance.json` and
any recipe files, all kept in `source/files/`. Repeat runs report duplicates and change nothing; a
changed model under a known name is refused unless `--update "what changed"` comes first: then model, recipe and
provenance are replaced together, keeping id, folder and history.

## Asset provenance

`node scripts/provenance_report.js` lists every active asset whose provenance is
incomplete (see `environment/README.md`, "Asset provenance"); it always exits 0.
`--final` exits 1 while any gap remains and is the check before the game's final
publication; `--json` prints the report as JSON.

`node scripts/generate_credits.js [file|-]` writes `CREDITS.md` (or the given file,
or standard output) from the asset records: Fracto creations with their credit
lines, attributed third-party works, and the ids of assets whose provenance is
still incomplete. Regenerate it after provenance changes and before a release.

`node scripts/apply_provenance.js <id> <fracto-provenance.json> ["note"]` applies a
provenance declaration to an asset already in the catalog (for example once its
origin has been confirmed with the user). For third-party assets, recorded
attribution details are kept where the declaration leaves them empty; a Fracto
creation keeps a licence already chosen for it, else gets CC BY 4.0 and a generated
credit line. The edit is revision-checked and recorded in the history.

