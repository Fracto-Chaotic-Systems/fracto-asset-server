import fsp from "node:fs/promises";
import path from "node:path";
import {
  asset_catalog,
  asset_file_path,
  validate_asset_package,
} from "@fracto/sdk/utils/AssetFileTransfer.js";
import {
  transfer_hash,
  transfer_error,
  TRANSFER_LIMITS,
} from "@fracto/sdk/utils/InstrumentTransfer.js";
import {
  safe_transfer_path,
  observe_transfer_file,
} from "../instruments/transfer_files.js";

const incomplete = () => {
  throw transfer_error("source_incomplete");
};

export function record_dependencies(record, id) {
  if (
    record?.schema_version !== 1 ||
    record.id !== id ||
    !record.runtime ||
    typeof record.runtime.path !== "string"
  )
    incomplete();
  const paths = [
    record.runtime.path,
    ...(record.runtime.files || []),
    ...(record.working_files || []),
    ...(record.sources || []).map((source) => source.path),
  ];
  if (record.preview?.path) paths.push(record.preview.path);
  if (record.attribution?.license_file)
    paths.push(record.attribution.license_file);
  return [...new Set(paths.map(asset_file_path))];
}

/** Read-only inventory of registered asset roots only, never a whole-tree export. */
export async function build_asset_file_package(
  root,
  { signal, on_progress = () => {} } = {},
) {
  const observed_catalog = await observe_transfer_file(root, "catalog.json", {
    signal,
    max_bytes: TRANSFER_LIMITS.manifest_bytes,
    text: true,
  });
  if (!observed_catalog) incomplete();
  const catalog = asset_catalog(observed_catalog.text),
    files = [],
    observations = new Map();
  let total = 0;
  const add = async (relative, kind) => {
    signal?.throwIfAborted();
    asset_file_path(relative);
    const observed = await observe_transfer_file(root, relative, {
      signal,
      max_bytes: TRANSFER_LIMITS.file_bytes,
    });
    if (!observed) incomplete();
    if (
      files.length >= TRANSFER_LIMITS.manifest_files ||
      (total += observed.bytes) > TRANSFER_LIMITS.package_bytes
    )
      throw transfer_error("limit_exceeded", 413);
    observations.set(relative, observed);
    files.push({
      file_id: transfer_hash(relative),
      kind,
      relative_path: relative,
      bytes: observed.bytes,
      sha256: observed.sha256,
    });
    on_progress(files.length);
  };
  await add("catalog.json", "catalog");
  if (files[0].sha256 !== observed_catalog.sha256)
    throw transfer_error("snapshot_changed");
  for (const item of catalog.assets) {
    const folder = path.posix.dirname(item.record);
    const record_file = await observe_transfer_file(root, item.record, {
      signal,
      max_bytes: TRANSFER_LIMITS.manifest_bytes,
      text: true,
    });
    if (!record_file) incomplete();
    let record;
    try {
      record = JSON.parse(record_file.text);
    } catch {
      incomplete();
    }
    const dependencies = record_dependencies(record, item.id);
    async function walk(relative, depth = 0) {
      if (depth > 24) throw transfer_error("limit_exceeded", 413);
      for (const child of await fsp.readdir(
        await safe_transfer_path(root, relative),
        { withFileTypes: true },
      )) {
        if (child.name.startsWith(".")) continue;
        const next = relative + "/" + child.name;
        asset_file_path(next);
        if (child.isDirectory()) await walk(next, depth + 1);
        else if (child.isFile())
          await add(next, next === item.record ? "index" : "original");
        else throw transfer_error("invalid_path", 400);
      }
    }
    await walk(folder);
    if (observations.get(item.record)?.sha256 !== record_file.sha256)
      throw transfer_error("snapshot_changed");
    for (const reference of dependencies)
      if (!observations.has(folder + "/" + reference)) incomplete();
    for (const source of record.sources || []) {
      const observed = observations.get(folder + "/" + source.path);
      if (
        (source.sha256 && observed.sha256 !== source.sha256) ||
        (source.bytes != null && observed.bytes !== source.bytes)
      )
        incomplete();
    }
  }
  return {
    manifest: validate_asset_package(
      { protocol_version: 1, catalog_sha256: observed_catalog.sha256, files },
      observed_catalog.text,
    ),
    catalog_text: observed_catalog.text,
  };
}

/** Candidate and live checks never call importers, converters, SQL or remote URLs. */
export async function validate_asset_directory(root, { signal } = {}) {
  const catalog_file = await observe_transfer_file(root, "catalog.json", {
    signal,
    max_bytes: TRANSFER_LIMITS.manifest_bytes,
    text: true,
  });
  if (!catalog_file) incomplete();
  for (const item of asset_catalog(catalog_file.text).assets) {
    const record_file = await observe_transfer_file(root, item.record, {
      signal,
      max_bytes: TRANSFER_LIMITS.manifest_bytes,
      text: true,
    });
    if (!record_file) incomplete();
    let record;
    try {
      record = JSON.parse(record_file.text);
    } catch {
      incomplete();
    }
    const folder = path.posix.dirname(item.record);
    for (const relative of record_dependencies(record, item.id))
      if (
        !(await observe_transfer_file(root, folder + "/" + relative, {
          signal,
          max_bytes: TRANSFER_LIMITS.file_bytes,
        }))
      )
        incomplete();
    for (const source of record.sources || []) {
      const observed = await observe_transfer_file(
        root,
        folder + "/" + source.path,
        { signal, max_bytes: TRANSFER_LIMITS.file_bytes },
      );
      if (
        (source.sha256 && observed.sha256 !== source.sha256) ||
        (source.bytes != null && observed.bytes !== source.bytes)
      )
        incomplete();
    }
  }
}
