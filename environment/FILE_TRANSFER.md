# Asset file synchronization

Admin → Servers → This server → Asset file synchronization sends this server's
catalogued library to a selected trusted peer. Import the associated SQL tables
separately, then preview and explicitly apply the file transfer. SQL engines are
irrelevant to this byte-preserving protocol. It does not change table IDs or
execute SQL, converters, import scripts or remote URL downloads.

The package includes `models/catalog.json`, each registered `asset.json`, and
all non-hidden files in its registered ingredient, composite, environment, media
or MIDI folder: runtime models, adjacent textures/buffers, working copies,
original archives, previews and license/provenance files. Unregistered folders,
hidden files, rendered fractal image/video caches and immutable published game
component releases are excluded. Component publication remains a separate step.
Source metadata's original absolute location is retained as provenance only;
runtime resources resolve inside the transferred folders.

Use `npm run asset-files:preview` here for a read-only inventory summary. A
missing declared runtime/source/working/preview/license file, changed original
checksum, unsafe path or symlink stops export. This checks file completeness and
integrity, not model rendering, media decoding or release/license approval.

The destination uses source-authoritative replacement. Its registered asset IDs
must be a subset of the source catalog: destination-only IDs produce
`instrument_transfer_manual_merge_required` and require a deliberate manual
catalog merge before transfer. Differing files and metadata for shared IDs are
replaced after preview; source catalog metadata wins. Unrelated disk files stay
in place. This is a whole-library operation, not a selected-table dependency
resolver, and does not attempt complicated metadata merging.

`AssetFileTransferStore` supplies catalog validation, package construction and
publication hooks to the existing streaming/publication engine. That engine's
strict instrument defaults are unchanged. Asset profiles additionally permit
portable filenames with spaces and zero-byte sidecars. Limits remain 512 MiB
per file, 32 GiB/package, 10,000 files, 2,000 catalog entries and two concurrent
streams. Previews expire in 30 minutes; apply has a six-hour absolute limit.

Verified staging, durable journals, candidates, receipts and replaced-file
backups live in `models/.instrument-transfer/` (the shared engine's existing
internal directory name). They must persist with the library. Files are verified
before publication; resources precede per-asset metadata and root catalog is
published last. Publication is per-file rather than a transaction across the
entire tree: interruption may leave a partial operation. Preview again to reuse
verified files; retained backups allow recovery of replaced content. Restart
recovery runs before asset routes start; completed receipts survive restart.
New catalog mutations are refused during a transfer reservation. Existing folder
imports must finish first; stop offline writers during a transfer. Concurrent
changes detected by snapshot/file checks stop the transfer rather than merge.

## Internal HTTP contract

`/internal/asset-file-transfer` requires the internal service token and a hashed
`x-fracto-transfer-owner` before parsing. It exposes the version-1 instrument
streaming protocol with `package_kind: "asset-library"` capabilities:

- `GET /capabilities`; `POST /exports`; `GET /exports/:id` and its `/manifest`
  and `/catalog`; `POST /exports/:id/reserve` and `/release`;
  `GET /exports/:id/files/:file_id`.
- `POST /sessions` accepts `{protocol_version:1,manifest,catalog_text,
  replacement_policy:"source"}`; `GET /sessions/:id`; `POST` its `/prepare`,
  `/stage`, `/finalize`, `/cancel`; `PUT /sessions/:id/files/:file_id` streams
  exact `Content-Length` bytes with SHA-256 verification.

Control/manifest bodies use the same bounded schemas, plan/snapshot identity,
owner isolation, no redirects, deadlines, status/error envelopes and retry rules
as the admin service's `INSTRUMENT_TRANSFER.md`. Errors retain the shared engine's
`instrument_transfer_*` codes. Preview/apply return 202 and are polled; checksums
use 422, invalid requests 400, unavailable authorization 403, conflicts/stale
state 409 and expired sessions 410. Capabilities require persistent writable
storage with free space. Set `FRACTO_ASSET_FILE_TRANSFER_PERSISTENT=true` only
when the configured `FRACTO_ENVIRONMENT_CATALOG_DIR` (default `models`) really
survives container replacement. Root Compose enables it for the mounted models
directory; a custom directory requires a matching persistent mount.
