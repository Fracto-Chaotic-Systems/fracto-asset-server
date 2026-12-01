import { randomUUID } from "node:crypto";
import {
  access,
  mkdir,
  open,
  readFile,
  realpath,
  rename,
  rm,
  unlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { model_directory } from "./library_paths.js";
import {
  MODEL_CATEGORY_DIRECTORIES,
  model_category_from_path,
  validate_model_category,
} from "@fracto/sdk/FractoEnvironmentCatalog.js";
import { asset_relative_path } from "@fracto/sdk/FractoAssetArchive.js";

const fail = (message, status = 400) => {
  throw Object.assign(new Error(message), { status });
};

/** Lowercase id from a display name: letters first, hyphens, at most 48 chars. */
export function library_id_from_name(name) {
  const slug =
    String(name)
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 48) || "asset";
  return /^[a-z]/.test(slug) ? slug : `asset-${slug}`;
}

/**
 * Adds one record to the catalog library, shared by every catalog category's
 * import: under the library lock, an active record of the same category with the
 * same `signature` is returned as a duplicate; otherwise a unique id is chosen
 * from `name`, `write(stage, id)` writes the record's files into a staging
 * folder and returns the record, which is saved as asset.json, moved into the
 * category's directory and appended to catalog.json atomically.
 */
export async function publish_library_record(
  directory,
  { category, name, signature, fingerprint_of, write },
) {
  validate_model_category(category);
  const root = await realpath(directory);
  const lock_path = path.join(root, ".catalog-import.lock");
  let lock;
  try {
    lock = await open(lock_path, "wx");
  } catch (error) {
    if (error.code === "EEXIST") fail("import_busy", 409);
    throw error;
  }
  const stage = path.join(root, `.import-${randomUUID()}`);
  let destination,
    published = false;
  try {
    const index_path = path.join(root, "catalog.json"),
      raw_index = await readFile(index_path, "utf8");
    const catalog = JSON.parse(raw_index);
    for (const entry of catalog.assets) {
      const relative = asset_relative_path(entry.record);
      const file = await realpath(path.join(root, relative));
      if (path.relative(root, file).startsWith("..")) fail("unsafe_path");
      const record = JSON.parse(await readFile(file, "utf8"));
      if (
        !record.archived &&
        (record.import_fingerprint || fingerprint_of(record)) === signature &&
        (record.model_category ?? model_category_from_path(entry.record)) ===
          category
      )
        return { id: entry.id, duplicate: true };
    }
    const base = library_id_from_name(name);
    let id = base,
      suffix = 2;
    const category_directory = await model_directory(root, category);
    const exists = async (name) => {
      try {
        await access(path.join(category_directory, name));
        return true;
      } catch (error) {
        if (error.code === "ENOENT") return false;
        throw error;
      }
    };
    while (
      catalog.assets.some((entry) => entry.id === id) ||
      (await exists(id))
    )
      id = `${base}-${suffix++}`;
    await mkdir(stage);
    const record = await write(stage, id);
    await writeFile(
      path.join(stage, "asset.json"),
      JSON.stringify(record, null, 2) + "\n",
    );
    if ((await readFile(index_path, "utf8")) !== raw_index)
      fail("file_conflict", 409);
    const publication_directory = await model_directory(root, category, {
      create: true,
    });
    if (publication_directory !== category_directory) fail("file_conflict", 409);
    destination = path.join(category_directory, id);
    await rename(stage, destination);
    published = true;
    catalog.assets.push({
      id,
      record: `${MODEL_CATEGORY_DIRECTORIES[category]}/${id}/asset.json`,
    });
    const temp_index = path.join(root, `.catalog-${randomUUID()}.tmp`);
    try {
      await writeFile(temp_index, JSON.stringify(catalog, null, 2) + "\n", {
        flag: "wx",
      });
      await rename(temp_index, index_path);
    } catch (error) {
      await rename(destination, stage);
      published = false;
      throw error;
    } finally {
      await unlink(temp_index).catch(() => {});
    }
    return { id, duplicate: false };
  } finally {
    // Only remove this import's generated staging directory, inside the library.
    try {
      if (
        !published &&
        path.dirname(path.resolve(stage)) === root &&
        path.basename(stage).startsWith(".import-")
      ) {
        await rm(stage, { recursive: true, force: true });
      }
    } finally {
      await lock.close();
      await unlink(lock_path);
    }
  }
}
