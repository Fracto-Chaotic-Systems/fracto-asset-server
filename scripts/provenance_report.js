// Lists what is still missing from asset provenance (ADR-0012).
//
//   node scripts/provenance_report.js            summary + gaps per asset; always exits 0
//   node scripts/provenance_report.js --final    same, but exits 1 if any gap remains
//   node scripts/provenance_report.js --json     machine-readable report
//
// Gaps never block imports or lab work; `--final` is the gate before the
// game's final publication (see the root deploy/DEPLOYMENT_CHECKLIST.md).
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { environment_catalog_directory } from "../environment/catalog.js";
import { provenance_gaps } from "../environment/provenance.js";

export async function provenance_report(directory = environment_catalog_directory()) {
  const catalog = JSON.parse(
    await readFile(path.join(directory, "catalog.json"), "utf8"),
  );
  const assets = [];
  for (const { id, record } of catalog.assets) {
    const data = JSON.parse(await readFile(path.join(directory, record), "utf8"));
    if (data.archived === true) continue;
    assets.push({
      id,
      name: data.name,
      category: data.model_category || "material",
      status: data.attribution?.status || "unresolved",
      origin: data.provenance?.origin || null,
      gaps: provenance_gaps(data),
    });
  }
  const by_status = {};
  for (const asset of assets)
    by_status[asset.status] = (by_status[asset.status] || 0) + 1;
  return {
    assets: assets.length,
    by_status,
    with_gaps: assets.filter((asset) => asset.gaps.length),
  };
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const flags = new Set(process.argv.slice(2));
  const report = await provenance_report();
  if (flags.has("--json")) console.log(JSON.stringify(report, null, 2));
  else {
    console.log(
      `Asset provenance: ${report.assets} active asset(s); ${report.with_gaps.length} with gaps.`,
    );
    console.log(
      "By attribution status: " +
        Object.entries(report.by_status)
          .map(([status, count]) => `${status} ${count}`)
          .join(", "),
    );
    for (const asset of report.with_gaps)
      console.log(
        `- ${asset.id} (${asset.category}${asset.origin ? `, ${asset.origin}` : ""}): ` +
          asset.gaps.map((gap) => gap.item).join(" "),
      );
  }
  if (flags.has("--final") && report.with_gaps.length) {
    console.error(
      "Final publication blocked: resolve the provenance gaps above first.",
    );
    process.exitCode = 1;
  }
}
