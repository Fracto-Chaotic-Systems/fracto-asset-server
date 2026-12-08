// Adds facial expressions to the catalog from a JSON list, for example renders
// made in Blender:
//
//   node scripts/import_expressions.js <list.json> [thumbnail directory]
//
// Each entry: { key, name, expression, folder_path?, description?, parent?,
// thumbnail? }. `parent` names another entry's key (or an existing expression
// id); parents are created first. `thumbnail` is a PNG file name in the
// thumbnail directory (default: the list's directory). Entries whose weights
// are already catalogued are reported as duplicates and left unchanged.
// Run while no other import is running; the service picks the records up on
// its next listing.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  create_environment_catalog,
  environment_catalog_directory,
} from "../environment/catalog.js";
import {
  create_expression_asset,
  set_expression_thumbnail,
} from "../environment/expression_catalog.js";

export async function import_expressions(
  entries,
  {
    directory = environment_catalog_directory(),
    thumbnails = null,
    log = console.log,
  } = {},
) {
  const store = create_environment_catalog({ directory });
  const ids = new Map();
  const pending = [...entries];
  const results = [];
  while (pending.length) {
    const index = pending.findIndex(
      (entry) =>
        !entry.parent ||
        ids.has(entry.parent) ||
        !entries.some((other) => other.key === entry.parent),
    );
    if (index < 0) throw new Error("expression parents form a cycle");
    const [entry] = pending.splice(index, 1);
    const parent_id = entry.parent
      ? (ids.get(entry.parent) ?? entry.parent)
      : null;
    const result = await create_expression_asset(
      directory,
      {
        name: entry.name,
        expression: entry.expression,
        folder_path: entry.folder_path ?? "",
        ...(entry.description ? { description: entry.description } : {}),
        ...(parent_id ? { parent_id } : {}),
      },
      { read_parent: (id) => store.get_expression(id) },
    );
    ids.set(entry.key, result.id);
    if (!result.duplicate && entry.thumbnail && thumbnails) {
      const bytes = await readFile(path.join(thumbnails, entry.thumbnail));
      const { revision } = await store.get(result.id);
      await set_expression_thumbnail(store, result.id, { revision, bytes });
    }
    log(
      `${result.duplicate ? "duplicate" : "created"} ${result.id} (${entry.name})`,
    );
    results.push({ key: entry.key, ...result });
  }
  return results;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const [list, thumbnails] = process.argv.slice(2);
  if (!list) {
    console.error(
      "usage: node scripts/import_expressions.js <list.json> [thumbnail directory]",
    );
    process.exit(2);
  }
  const entries = JSON.parse(await readFile(list, "utf8"));
  await import_expressions(entries, {
    thumbnails: thumbnails ?? path.dirname(path.resolve(list)),
  });
}
