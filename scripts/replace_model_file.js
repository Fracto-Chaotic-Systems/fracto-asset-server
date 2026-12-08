// Replaces a catalog record's model file with a new export of the same model,
// keeping its id, name, folder and history:
//
//   node scripts/replace_model_file.js <id> <new file> ["note for the history"]
//
// The new file takes the place of the record's runtime model (same format).
// Its source entry gets the new checksum and size, and the history records the
// replacement. The service picks the change up on its next read or listing.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { create_environment_catalog } from "../environment/catalog.js";

const fail = (message) => {
  throw Object.assign(new Error(message), { status: 400 });
};

export async function replace_model_file(
  id,
  bytes,
  {
    file_name,
    note = "",
    store = create_environment_catalog(),
    now = () => new Date(),
  } = {},
) {
  if (!Buffer.isBuffer(bytes) || !bytes.length) fail("invalid_asset");
  const { revision } = await store.get(id);
  return store.edit(id, revision, async (record) => {
    const model = record.runtime?.path;
    if (!model) fail("no_model");
    const format = record.runtime.format;
    if (
      file_name &&
      path.extname(file_name).slice(1).toLowerCase() !== String(format)
    )
      fail("invalid_asset");
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const source = record.sources?.find((entry) => entry.path === model);
    if (source) Object.assign(source, { sha256, bytes: bytes.length });
    record.history.push({
      date: now().toISOString().slice(0, 10),
      action: "replace-model",
      description:
        `Replaced ${path.basename(model)} with a new export` +
        (file_name ? ` (${file_name})` : "") +
        (note ? `: ${note}` : "."),
    });
    return { record, files: [{ relative: model, bytes }] };
  });
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const [id, file, note = ""] = process.argv.slice(2);
  if (!id || !file) {
    console.error(
      'usage: node scripts/replace_model_file.js <id> <new file> ["note"]',
    );
    process.exit(2);
  }
  const result = await replace_model_file(id, await readFile(file), {
    file_name: path.basename(file),
    note,
  });
  console.log(`replaced the model of ${id}; revision ${result.revision}`);
}
