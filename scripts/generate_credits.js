// Writes the asset credits for the game from the catalog's asset records
// (root docs/decisions ADR-0012):
//
//   node scripts/generate_credits.js            writes CREDITS.md in this repository
//   node scripts/generate_credits.js <file>     writes to <file>
//   node scripts/generate_credits.js -          prints to standard output
//
// Credits follow the Title, Author, Source, Licence form. Fracto creations use
// their recorded credit line (CC BY 4.0 by default, see ASSETS-LICENSE.md).
// Assets whose provenance is incomplete are listed by id at the end; resolve
// them with scripts/provenance_report.js before the final game publication.
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { environment_catalog_directory } from "../environment/catalog.js";
import {
  fracto_credit_text,
  provenance_gaps,
} from "../environment/provenance.js";

const third_party_credit = (record) => {
  const a = record.attribution;
  return (
    `"${record.name}" by ${a.creator_name}` +
    (a.source_url ? ` (${a.source_url})` : "") +
    `, ${a.license_name}.` +
    (a.credit_text && !a.credit_text.includes(a.creator_name)
      ? ` ${a.credit_text}`
      : "")
  );
};

export async function generate_credits(directory = environment_catalog_directory()) {
  const catalog = JSON.parse(
    await readFile(path.join(directory, "catalog.json"), "utf8"),
  );
  const fracto = [],
    third_party = [],
    incomplete = [];
  for (const { id, record } of catalog.assets) {
    const data = JSON.parse(await readFile(path.join(directory, record), "utf8"));
    if (data.archived === true) continue;
    const origin = data.provenance?.origin;
    const a = data.attribution || {};
    if (origin === "fracto-original" || origin === "mixed")
      fracto.push(
        a.credit_text ||
          fracto_credit_text({
            name: data.name,
            parts: data.provenance.parts,
            license_name: a.license_name || undefined,
          }),
      );
    else if (a.creator_name && a.license_name) third_party.push(third_party_credit(data));
    if (provenance_gaps(data).length) incomplete.push(id);
  }
  const sorted = (list) => [...list].sort((x, y) => x.localeCompare(y));
  return [
    "# Asset credits",
    "",
    "Generated from the asset records by `scripts/generate_credits.js`; do not edit by hand.",
    "Fracto's own creations are licensed under CC BY 4.0 unless their entry says otherwise",
    "(see `ASSETS-LICENSE.md`). Third-party works keep their own licences.",
    "",
    "## Fracto creations",
    "",
    ...(fracto.length ? sorted(fracto).map((line) => `- ${line}`) : ["_None declared yet._"]),
    "",
    "## Third-party works",
    "",
    ...(third_party.length
      ? sorted(third_party).map((line) => `- ${line}`)
      : ["_None recorded yet._"]),
    "",
    "## Provenance still incomplete",
    "",
    `${incomplete.length} asset(s) still have provenance gaps and must be resolved before the`,
    "final game publication (`node scripts/provenance_report.js --final`):",
    "",
    sorted(incomplete).join(", ") || "_None._",
    "",
  ].join("\n");
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const target = process.argv[2] || path.resolve(import.meta.dirname, "..", "CREDITS.md");
  const text = await generate_credits();
  if (target === "-") process.stdout.write(text);
  else {
    await writeFile(target, text);
    console.log(`wrote ${target}`);
  }
}
