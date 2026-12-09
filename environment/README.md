# Environment asset ownership

Material search and manually curated placement facts are described in
[MATERIAL_SEARCH.md](MATERIAL_SEARCH.md). `material_search.js` owns bounded
snapshot loading; SDK contracts validate metadata/queries and rank results.
The existing catalog writer persists construction edits with revision checks.
The completed [vegetation and dirt calibration](CALIBRATION.md) documents measured
stage bounds, explicit game units, the extracted floor color image and a
source-preserving normalized tree runtime.

The asset service owns the environment library, folder import, Blender conversion,
catalog edits and registered preview delivery at `/environment-catalog`.
`routes.js` applies authentication, trusted UI mutation origins, bounded parsers
and sanitized errors. `catalog.js` owns revision checks, allowlisted attribution
edits, atomic JSON publication, per-asset edit queues and resource containment.
`import.js` preserves originals/checksums, validates ZIP expansion using the SDK,
serializes imports and publishes staged folders under the selected model tier.
Category directories are created after staged conversion succeeds, so a failed
conversion leaves the library's directories and catalog unchanged.
`library_paths.js` keeps that publication directory within the canonical library,
including when local symlinks/junctions are present. `blender_conversion.js` runs
Blender with auto-execution disabled and bounded time/output, producing a separate
GLB through this service's Python scripts. It never saves the original model.

`registry_client.js` uses the data service's internal API, never SQL or filesystem
access to another service. Only the SDK's explicit provenance contract crosses
the boundary. Production uses `FRACTO_INTERNAL_SERVICE_TOKEN` (inherited from the
supervisor); an unauthenticated lab permits loopback service traffic only.
`FRACTO_DATA_PORT` selects the loopback data service, default 3002. Registration
has a 15-second timeout. No provenance or credentials are logged.

The default library is `../models`; `FRACTO_ENVIRONMENT_CATALOG_DIR` overrides
it for existing installations. The service-owned library is named `models/`;
model and metadata contents are preserved when moving an existing library to
this location. `models/ingredients/` holds simple reusable pieces,
`models/composites/` holds combined macro-scale objects, and
`models/environments/` holds complete playable scenes, and `models/media/` holds
images, video and audio (category `media`, kind "media" in the SDK's
`CATALOG_CATEGORY_KINDS`). Media records share the layout, registry, folders,
listing, files route, attribution, history and deployment checklist; they carry a
`media` section (`FractoMediaMetadata.js`) instead of 3D construction metadata, and
the 3D import pipeline refuses them. `models/expressions/` holds facial expressions
(category `expression`, kind "expression"): recipes of ARKit blendshape weights in an
`expression` section (`FractoExpressionCatalog.js`), applied by name to any character
with ARKit morph targets. They are created with `POST /expressions` (JSON: `name`,
`expression`, optional `folder_path`, `description`, `parent_id` naming the expression
it is a variant of); equal weights are reported as a duplicate. `PATCH
/:id/expression` (`revision`, `expression`) changes the weights and `POST
/:id/expression/thumbnail?revision=` (raw PNG, at most 4 MB) sets the record's only
file, a thumbnail picture served as its runtime file. Listings include each record's
`expression` and `parent_id`; errors use `invalid_expression`
(`expression_catalog.js`). One root `catalog.json` indexes all tiers; record-relative paths and stable IDs preserve preview/save
URLs when an asset moves between tiers. Existing
deployments with external storage should keep the override pointing to that store;
do not initialize a second empty library. Compose mounts the service-owned library.

JSON remains the portable editable authority. Metadata reads/listing reconcile
the database registry; successful imports and edits include registration. A
database/service failure returns 503; already-published files remain intact and
the next read/list or `npm run environment:register` retries. Disk and MySQL do
not share a distributed transaction. Preview file requests do not touch MySQL.
Database rows are a queryable projection and should not be edited directly.

The UI retains `/api/environment-catalog` as a transport proxy for both Vite and
static hosting. It forwards to this service; it holds no catalog business logic.
The API routes and revision/error semantics are unchanged for browsers.

Shared contracts, ZIP validation and authorization helpers are imported through
`@fracto/sdk` package subpaths. There are no relative root or other-service imports
in these modules. The data service owns the registry's documented HTTP contract.

Model lists now use database membership and names via the private paginated GET
registry contract. `/environment-catalog?category=material|component|area` filters
the shared table; omitting category lists all entries for compatibility. Before
querying, portable records reconcile their registry rows. File records supply
preview resource allowlists, not list membership. Missing DB access fails with
503 rather than returning the filesystem list. Standalone stores without a
registry are retained for offline maintenance/tests.

Imports accept manifest `model_category`, default material for older clients.
They publish under ingredients/composites/environments respectively, with global
IDs but category-specific duplicate detection. Legacy records infer construction
category from their indexed folder; existing grass imports are materials.

Logical folder_path metadata is independent of physical library paths. The SDK
projects it to catalog views and registry registrations; listing summaries use
the database column. PATCH accepts an optional folder_path alongside the existing
attribution/note payload and expected revision. A folder edit atomically updates
asset.json, appends a move-folder history entry and synchronizes the database.
Omitting folder_path preserves it; an explicit empty string moves the asset to
its category root. Invalid paths fail with 400 invalid_folder. No model resources
or directories move, and file-serving allowlists are unchanged.

## Asset provenance (root ADR-0012)

`provenance.js` records where an imported 3D asset came from. An import declares
its origin with a `fracto-provenance.json` file anywhere in the selected folder
(the shallowest one wins; Fracto's own export pipelines write it) or with the
import dialog's "Fracto original" option (`fracto_original: true` in the import
manifest). The file format, schema `fracto-provenance/1`:

```json
{
  "schema": "fracto-provenance/1",
  "origin": "mixed",
  "creator_name": null,
  "license_name": null,
  "notes": "Basic shape from an open-source pack, retextured by Fracto.",
  "parts": [
    { "part": "block geometry", "origin": "third-party", "creator_name": "…",
      "source_url": "https://…", "license_name": "CC0", "credit_text": null, "notes": null },
    { "part": "marble texture", "origin": "fracto-original" }
  ]
}
```

`origin` is `fracto-original` (made from scratch), `mixed` (a Fracto creation that
uses at least one third-party part) or `third-party`. Top-level and part fields
`creator_name`, `creator_profile_url`, `source_url`, `license_name`, `credit_text`
and `notes` are optional. Unknown keys, non-http(s) URLs or a malformed file
refuse the import with `invalid_provenance`; missing details never do.

A declared import gets attribution status `original` or `mixed` with creator
"Fracto" (unless named), licence CC BY 4.0 and a generated credit line in the
Title, Author, Source, Licence form that names each third-party part
(`fracto_credit_text`; the repository's `ASSETS-LICENSE.md` states the licence), or `recorded-unverified`/`unresolved` for third-party
assets, plus a `provenance` section in `asset.json` (`origin`, `declared_by`,
`declared_on`, `parts`) and a `declare-provenance` history entry. Without a
declaration an import stays `unresolved` as before. Catalog attribution edits keep
the status of declared originals (`edited_attribution_status`). The `provenance`
section stays in `asset.json`: it is not part of the SDK catalog view, so it is
neither listed nor sent to the data service.

`provenance_gaps(record)` lists what is still missing (creator/licence/source of
third-party assets and parts; a hand-set `original` without a declaration) and
licence conflicts: a third-party part under NonCommercial or NoDerivatives terms
cannot ship in a CC BY 4.0 asset, and a ShareAlike part would make the whole asset
CC BY-SA (`license_conflict`). `scripts/provenance_report.js` reports them
and, with `--final`, fails while any remain: the gate before the game's final
publication. `scripts/apply_provenance.js` declares an asset already in the
catalog. MIDI imports do not read declarations yet.

## Persistent logical folders

The data service owns model_folders (migration 022), keyed by model_category and
folder_path. Empty folders are independent of asset rows and survive moves and
reloads. Asset folder assignments remain in environment_assets and asset.json;
these logical paths never relocate model resources.

Contract v1: authenticated internal GET /internal/environment-assets/folders
requires category=material|component|area and returns {folders: [path, ...]}, up
to 1,000 entries, including folders referenced by existing assets. POST to the
same endpoint accepts only {category, folder_path}, with a nonempty SDK-normalized
path (eight levels, 64 characters per level, 512 overall), and returns
{folder_path}. Creation is idempotent; retries do not duplicate records. Invalid
input is 400, unavailable persistence is 503; normal internal authentication
applies before parsing. The asset service exposes matching GET/POST
/environment-catalog/folders endpoints under its existing user/origin policy,
and forwards via the registry client with a 15-second timeout. UI same-origin
/api/environment-catalog/folders is a thin proxy. Folder names are case-sensitive.
Move uses the existing revision-checked asset PATCH contract, preserving
attribution and appending move-folder history. Conflicts return 409 and leave
the editor's selection intact for review.

## Model tree management (additive v1)

Public POST /environment-catalog/manage uses the existing enabled-user and trusted
mutation-origin policy and 128 KiB JSON limit. The UI uses the thin same-origin
/api/environment-catalog/manage proxy. SDK FractoModelManagement.js validates:

- rename-model: {action,id,revision,name}; name is trimmed, nonempty, at most 255
  characters, without controls. IDs remain stable; geometry/source paths do not move.
- delete-model: {action,id,revision}; revision is the current 64-hex catalog digest.
  Deletion is a retained-file archive (asset.json archived:true), recorded in history.
  Deleted models are excluded from inventory and resource/metadata GET returns 404.
- rename-folder: {action,category,folder_path,name}; name is one valid folder segment.
  All active descendants in that category receive the new prefix. Definition
  collisions and paths exceeding SDK depth/length bounds are rejected before writes.
- move-folder: {action,category,folder_path,parent}; parent is an existing folder
  path or "" (category root). The folder keeps its name under the new parent, and
  everything under it moves with it, exactly like rename-folder. Moving a folder
  into itself or one of its subfolders is rejected (invalid_folder); the same
  parent is a no-op.
- delete-folder: {action,category,folder_path}; only empty folders can be deleted,
  including no nested folder definitions. No contained model is implicitly deleted.

Unknown fields fail 400 invalid_record; invalid folder paths are 400 invalid_folder.
Stale model revisions are 409 file_conflict. Folder conflicts, missing folders and
nonempty deletion are 409 folder_conflict/folder_not_found/folder_not_empty. Success
is 200 {id} for models or {folder_path,target?} for folders; unavailable services
return 503 catalog_unavailable. Tree operations are queued in the asset process;
normal catalog edits retain per-model revision checks. There is no automatic
mutation retry. Refresh and review after a timeout or conflict.

The asset service owns portable record changes and compensates completed folder
edits on failure without overwriting newer revisions. Files and SQL are not one
distributed transaction: external edits or an uncertain final database response
may require reviewing both folder definitions and assignments after refreshing.
Reads reconcile registry projections from the authoritative catalogs. Provenance
and resources remain intact, including during compensation.

The private POST /internal/environment-assets/folders/manage accepts only the two
folder actions under existing internal authorization and the 8 MiB parser limit.
It updates definitions transactionally, rechecks nonempty deletion and collisions,
and returns the same folder success/error shape. The asset service first saves
model assignments and then requests this definition operation. SQL, transactions
and migration 023 belong to the data service; no service imports another's code.

Registration PUT adds optional boolean record.archived. The shared SDK registration
projects it from asset.json. The data service persists it as environment_assets.archived
(migration 023). Listings query active rows only. Legacy registration bodies that
omit archived preserve an existing value on upsert and default false on insert.
Operators can recover a deleted model by clearing archived in its retained catalog
and allowing a subsequent list/read to reconcile the registry. IDs stay reserved;
reimporting archived source files creates a new identity rather than reviving it.

RAR texture resources are decoded in memory by rar_resources.js using the pinned
node-unrar-js dependency. Original archives and source hashes are preserved.
Validated relative names and advertised sizes are checked before extraction;
expanded totals share the 2,000-file/100-MiB import limits. Encrypted, multipart,
malformed, duplicate/traversal and excessive-depth archives are rejected. Nested
RAR contents are retained, not recursively unpacked. No archive codec writes
filesystem paths. Invalid codecs return invalid_archive through the import API.

For existing imports, the service-owned environment:repair-archives <asset-id>
command extracts missing resources and atomically updates runtime.files and history
with an expected-file check. It preserves attribution, names, category, folder
assignments, model files and original checksums, then synchronizes the registry.
It is idempotent; conflicting files or concurrent catalog edits stop the repair.

RAR-only folders now use the same extraction and publication path as RAR texture
resources. prepare_import.js owns bounded envelope decoding, codec expansion and
post-extraction model discovery for both inspection and publication. FBX, OBJ,
GLB/glTF, 3DS and Blender files found inside a RAR become selectable preview models.
The original RAR remains the source descriptor/checksum; unpacked models, textures
and attribution files remain declared resources under source/extracted.

Contract v1: POST /environment-catalog/import/inspect accepts application/zip,
using the import envelope (manifest.json with optional model_category, files/*
with selected relative filenames). It authenticates and checks trusted mutation
origins before parsing the bounded body (128 MiB transport, 100 MiB combined
original/expanded files, 2,000 files). It returns only {models:[relative paths]},
ordered by shared format preference, at most 2,000 paths of at most 500 characters.
Inspection is stateless and repeatable: it writes no files, takes no library lock
and publishes no asset or database row. Invalid archives/paths, missing models
and size/depth limits return the same bounded 400 error codes as import; transport
oversize is 413, unavailable service is 503. Publication independently rechecks
all bytes and selected model; model paths from inspection convey no authority.
No attribution/configuration fields are returned by inspection. UI proxies relay
this contract, and the browser keeps its original files until import is confirmed.

## Separating the 84-rock array

`environment/split_glb_meshes.js` isolates one original static mesh per GLB,
retaining its ancestor transforms, material, UV/normal/tangent data and embedded
image bytes. A new root centres XZ, grounds minimum Y and normalizes the maximum
XZ extent to one metre. Calibration describes this derived coordinate frame;
component scale supplies the intended pebble size. The original array is intact.
Animated, skinned, compressed and repeated-instance collections are rejected.

`node scripts/extract_rocks.js` prepares the registered `rocks` array at its pinned
revision in `runtime/rock-extraction/`. `--publish` publishes its 84 distinct pieces
through the existing import/catalog APIs, under `terrain/rocks/individual-rocks`,
with construction facts and original embedded creator/license credits. The source
array revision is checked before and after; each source mesh is extracted once.
Stable binary fingerprints let the importer reuse existing pieces on a rerun.
The script records a manifest of source identities, calibration, hashes and pins.
`test/split_glb_meshes.test.js` covers transforms, unique extraction and preserved
image/material references, plus rejection of unsupported inputs.

Catalog listing reconciles portable records in batches of four and shares that
work across simultaneous category-list requests. This avoids overflowing the data
service's bounded provenance pool when large collections are imported. Only
in-flight work is shared: each later listing rechecks records, so edits and
archives remain visible. Database failures still fail closed rather than serving
an offline or partial catalog. The 108-record concurrent-list regression covers
completeness, concurrency, resources and a fresh subsequent rename.

## Material effects

A record may carry `effects` (see `@fracto/sdk/FractoMaterialEffects.js`; v1 `fire`).
Listings and the material construction runtime include the normalized list as
`effects`; an invalid list is returned as `[]` so one bad record never breaks a listing.

`media_feed.js` serves read-only media feeds at `/media-runtime` (public, GET only):
`/feeds/<feed>` lists the current media of the feed's folder (`models/media/feeds.json`)
with `no-cache`, and `/feeds/<feed>/files/<id>/<sha256>.<ext>` serves a current item's file
with immutable caching after verifying its checksum. It reads catalog files only, with no
registry or database, so feeds work like published runtime content.

`library_publish.js` adds one record to the library for every category's import: under
the library lock it reports an active record of the same category with the same
fingerprint as a duplicate, chooses a unique id from the name, stages the files and
`asset.json`, moves them into the category directory and appends `catalog.json`
atomically. The 3D folder import (`import.js`) and the MIDI import use it.

`midi_import.js` imports one MIDI file (`POST /environment-catalog/midi/import`, raw
bytes up to 8 MiB, `file_name` and optional `folder_path` query parameters): the file is
kept unchanged as `files/<id>.mid`, measured with the SDK parser (loaded only when
importing) and registered like any record. Non-MIDI names and unreadable bytes are
refused before anything is written; the 3D import refuses the `midi` category.

`midi_edit.js` edits MIDI working copies through the catalog store's shared `edit(id,
revision, mutate)` (serialized per record, refused on a stale revision; files are staged,
the record saved, then the files moved into place): set channel programs, or write back
earlier working-copy bytes for undo/redo, or bytes edited elsewhere (`reason` "edit" with a
`description` for the history, up to 2,000 characters; for example an arrangement's mix
written into the file by its render scripts). `set_midi_channels` writes instruments and
mixer volume/pan (`{ revision, programs, mix }`, see the SDK's `MidiMixEdit.js`) as one
edit with one history entry; `set_midi_programs` is its instruments-only form. Routes:
`POST /:id/midi/channels` (JSON), `POST /:id/midi/programs` (JSON) and
`POST /:id/midi/working` (raw MIDI; `revision`, `reason` and, for "edit", `description` query).
