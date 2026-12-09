// Applies a provenance declaration (a fracto-provenance.json file, see
// environment/provenance.js) to an asset already in the catalog:
//
//   node scripts/apply_provenance.js <id> <fracto-provenance.json> ["note"]
//
// Use it when an asset's origin becomes known after import (for example after
// asking the user). For third-party assets, attribution details already
// recorded are kept where the declaration leaves them empty; a Fracto creation
// keeps a licence already recorded, else gets CC BY 4.0 and a generated credit. The change is revision-checked and recorded
// in the history; the service picks it up on its next read or listing.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { create_environment_catalog } from "../environment/catalog.js";
import {
  edited_attribution_status,
  parse_provenance_file,
  provenance_for_import,
} from "../environment/provenance.js";

export async function apply_provenance(
  id,
  bytes,
  { note = "", store = create_environment_catalog(), now = () => new Date() } = {},
) {
  const declaration = parse_provenance_file(bytes);
  const { revision } = await store.get(id);
  return store.edit(id, revision, async (record) => {
    const day = now().toISOString().slice(0, 10);
    const previous = record.attribution || {};
    const fracto_made = declaration.origin !== "third-party";
    // A licence already recorded on a record that was a Fracto creation is
    // kept unless the declaration names one; otherwise CC BY 4.0 applies. (On a
    // third-party record the licence belonged to the third party.)
    const kept_license =
      fracto_made &&
      !declaration.license_name &&
      ["original", "mixed"].includes(previous.status)
        ? previous.license_name
        : null;
    const declared = provenance_for_import({
      declaration: kept_license
        ? { ...declaration, license_name: kept_license }
        : declaration,
      declared_by: "apply_provenance.js",
      day,
      name: record.name,
      license_file: previous.license_file ?? null,
    });
    const attribution = { ...declared.attribution };
    // For third-party assets, details already recorded fill what the
    // declaration leaves empty. A Fracto creation's own fields describe Fracto,
    // so earlier third-party details are not carried over (they belong in parts).
    if (!fracto_made)
      for (const [key, value] of Object.entries(previous))
        if (key !== "status" && key !== "notes" && attribution[key] == null && value)
          attribution[key] = value;
    record.provenance = declared.provenance;
    attribution.status = edited_attribution_status(record, attribution);
    record.attribution = attribution;
    record.history.push({
      date: day,
      action: "declare-provenance",
      description:
        `Origin ${declared.provenance.origin}, declared with apply_provenance.js` +
        (note ? `: ${note}` : "."),
    });
    return { record };
  });
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const [id, file, note = ""] = process.argv.slice(2);
  if (!id || !file) {
    console.error(
      'usage: node scripts/apply_provenance.js <id> <fracto-provenance.json> ["note"]',
    );
    process.exit(2);
  }
  const result = await apply_provenance(id, await readFile(file), { note });
  console.log(`declared the provenance of ${id}; revision ${result.revision}`);
}
