// Adds built characters (or parts of them, such as hairstyles) to the catalog
// from a JSON list:
//
//   node scripts/import_characters.js <list.json> <directory of built files>
//   node scripts/import_characters.js --update "what changed" <list.json> <directory>
//
// The list: { "assets": [{ name, source, folder_path?, description?, tags? }] }.
// `source` is a folder inside the given directory, holding exactly one model
// file, its fracto-provenance.json (ADR-0012) and any recipe files. Everything
// goes through the ordinary library import, so records, checksums, credits and
// duplicate detection are the same as for an import from the app. An entry whose
// files are already catalogued is reported as a duplicate and left unchanged; a
// different asset of the same name stops the run, unless --update says that it is
// a new version: then its files are replaced together (model, recipe and
// provenance file), keeping id, folder and history. The service picks the records up on its next listing.
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CATALOG_FIELDS } from "@fracto/sdk/FractoEnvironmentCatalog.js";
import { strToU8, zipSync } from "fflate";
import {
  create_environment_catalog,
  environment_catalog_directory,
} from "../environment/catalog.js";
import { import_environment_asset } from "../environment/import.js";

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const MODEL = /\.(glb|gltf|fbx|obj)$/i;

async function envelope(folder, name) {
  const files = (await readdir(folder, { withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort();
  const models = files.filter((file) => MODEL.test(file));
  if (models.length !== 1) throw new Error(`${folder}: expected one model`);
  if (!files.includes("fracto-provenance.json"))
    throw new Error(`${folder}: fracto-provenance.json is missing`);
  const entries = {
    "manifest.json": strToU8(
      JSON.stringify({
        name,
        model: `source/files/${models[0]}`,
        model_category: "character",
      }),
    ),
  };
  for (const file of files)
    entries[`files/${file}`] = new Uint8Array(
      await readFile(path.join(folder, file)),
    );
  return {
    files,
    entries,
    bytes: Buffer.from(zipSync(entries, { level: 1 })),
    checksum: hash(entries[`files/${models[0]}`]),
  };
}

/** Replaces the files of a known asset with a new build of the same asset. */
async function new_version(store, id, revision, { files, entries }, note, now) {
  return store.edit(id, revision, async (record) => {
    const replaced = files.map((file) => {
      const relative = `source/files/${file}`;
      const bytes = Buffer.from(entries[`files/${file}`]);
      const source = record.sources?.find((item) => item.path === relative);
      if (!source) throw new Error(`${id}: ${file} is not part of this asset`);
      Object.assign(source, { sha256: hash(bytes), bytes: bytes.length });
      return { relative, bytes };
    });
    record.history.push({
      date: now().toISOString().slice(0, 10),
      action: "replace-model",
      description: `New version of ${files.join(", ")}: ${note}`,
    });
    return { record, files: replaced };
  });
}

async function read_record(directory, id) {
  const { assets } = JSON.parse(
    await readFile(path.join(directory, "catalog.json"), "utf8"),
  );
  const item = assets.find((entry) => entry.id === id);
  const raw = await readFile(path.join(directory, item.record), "utf8");
  return { record: JSON.parse(raw), revision: hash(raw) };
}

export async function import_characters(
  { assets },
  source_directory,
  {
    directory = environment_catalog_directory(),
    log = console.log,
    update = null,
    now = () => new Date(),
  } = {},
) {
  const store = create_environment_catalog({ directory });
  const root = path.resolve(source_directory);
  const { assets: existing } = await store.list();
  const results = [];
  const describe = async (id, entry) => {
    const { record, revision } = await read_record(directory, id);
    await store.update(id, {
      revision,
      attribution: Object.fromEntries(
        CATALOG_FIELDS.map((key) => [key, record.attribution?.[key] ?? null]),
      ),
      note: "",
      // Only a new asset is put in its folder; later the user may have moved it.
      ...(record.folder_path ? {} : { folder_path: entry.folder_path ?? "" }),
      ...(entry.description ? { description: entry.description } : {}),
      ...(entry.tags ? { tags: entry.tags } : {}),
    });
  };
  for (const entry of assets) {
    const folder = path.resolve(root, entry.source);
    if (!folder.startsWith(root + path.sep))
      throw new Error(`${entry.source}: outside the source directory`);
    const built = await envelope(folder, entry.name);
    const { bytes, checksum } = built;
    const same_name = existing.find((asset) => asset.name === entry.name);
    if (same_name) {
      const { record, revision } = await read_record(directory, same_name.id);
      const known = record.sources?.some((file) => file.sha256 === checksum);
      if (!known && update) {
        await new_version(store, same_name.id, revision, built, update, now);
        await describe(same_name.id, entry);
        log(`updated ${same_name.id}`);
        results.push({ name: entry.name, id: same_name.id, updated: true });
        continue;
      }
      if (!known)
        throw new Error(`${entry.name}: a different asset has this name`);
      log(`duplicate ${same_name.id}`);
      results.push({ name: entry.name, id: same_name.id, duplicate: true });
      continue;
    }
    const result = await import_environment_asset(directory, bytes);
    if (!result.duplicate) {
      await describe(result.id, entry);
    }
    log(`${result.duplicate ? "duplicate" : "created"} ${result.id}`);
    results.push({ name: entry.name, ...result });
  }
  return results;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const args = process.argv.slice(2);
  const update = args[0] === "--update" ? args.splice(0, 2)[1] : null;
  const [list, source_directory] = args;
  if (!list || !source_directory) {
    console.error(
      'usage: node scripts/import_characters.js [--update "what changed"] <list.json> <directory of built files>',
    );
    process.exit(2);
  }
  await import_characters(
    JSON.parse(await readFile(list, "utf8")),
    source_directory,
    { update },
  );
}
