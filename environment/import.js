import { prepare_environment_import } from "./prepare_import.js";
import { publish_library_record } from "./library_publish.js";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { convert_blend_asset } from "./blender_conversion.js";
import {
  PROVENANCE_FILE,
  find_provenance_entry,
  parse_provenance_file,
  provenance_for_import,
} from "./provenance.js";
import {
  asset_relative_path,
  asset_format,
} from "@fracto/sdk/FractoAssetArchive.js";
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const fingerprint = (files) =>
  hash(
    JSON.stringify(
      files
        .map((file) => [
          file.path.replace(/^source\/(?:files\/)?/, ""),
          file.sha256,
        ])
        .sort((a, b) => a[0].localeCompare(b[0])),
    ),
  );
const fail = (message, status = 400) => {
  throw Object.assign(new Error(message), { status });
};

export async function import_environment_asset(
  directory,
  upload,
  { convert_blend = convert_blend_asset, expand_resources } = {},
) {
  const { manifest, category, entries, models } =
    await prepare_environment_import(upload, expand_resources);
  if (
    typeof manifest.name !== "string" ||
    !manifest.name.trim() ||
    manifest.name.length > 120 ||
    typeof manifest.model !== "string" ||
    !models.includes(manifest.model)
  )
    fail("invalid_import");
  if (
    manifest.fracto_original !== undefined &&
    typeof manifest.fracto_original !== "boolean"
  )
    fail("invalid_import");
  // Origin declared by a provenance file in the folder (preferred: it can list
  // third-party parts) or by the import dialog's "Fracto original" option.
  const provenance_entry = find_provenance_entry(entries);
  const declaration = provenance_entry
    ? parse_provenance_file(provenance_entry.data)
    : null;
  const sources = entries
    .filter((file) => file.original)
    .map((file) => ({
      path: file.path,
      format: asset_format(file.path),
      sha256: hash(file.data),
      bytes: file.data.length,
    }));
  const signature = fingerprint(sources);
  return publish_library_record(directory, {
    category,
    name: manifest.name,
    signature,
    fingerprint_of: (record) => fingerprint(record.sources),
    write: async (stage, id) => {
      for (const entry of entries) {
        const file = path.join(stage, asset_relative_path(entry.path));
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, entry.data, { flag: "wx" });
      }
      await mkdir(path.join(stage, "working"));
      await mkdir(path.join(stage, "runtime"));
      const converted =
        asset_format(manifest.model) === "blend"
          ? await convert_blend({ root: stage, source: manifest.model })
          : null;
      const preview_model = converted?.path || manifest.model;
      const day = new Date().toISOString().slice(0, 10);
      const record = {
        schema_version: 1,
        id,
        version: "1.0.0",
        name: manifest.name.trim(),
        description: "Imported environment asset.",
        category: "environment",
        model_category: category,
        tags: [],
        parent_id: null,
        imported_on: day,
        import_fingerprint: signature,
        attribution: {
          status: "unresolved",
          creator_name: null,
          creator_profile_url: null,
          source_url: null,
          license_name: null,
          license_file:
            entries.find((entry) =>
              /(?:^|\/)(?:licen[cs]e|copying)(?:\.|$)/i.test(entry.path),
            )?.path || null,
          credit_text: null,
          modification_conditions: null,
          redistribution_conditions: null,
          notes:
            "Imported from a selected local folder. Creator and license details need review.",
        },
        sources,
        working_files: [
          manifest.model,
          ...(converted ? [converted.report_file] : []),
        ],
        preview: null,
        runtime: {
          path: preview_model,
          format: asset_format(preview_model),
          status: "imported-awaiting-review",
          files: [
            ...entries.map((entry) => entry.path),
            ...(converted ? [converted.path] : []),
          ],
          units: ["glb", "gltf"].includes(asset_format(preview_model))
            ? "meters"
            : "unverified",
          source_scale: 1,
          scale_verified: false,
          texture_roles_verified: false,
        },
        history: [
          {
            date: day,
            action: "import",
            description:
              "Preserved selected folder files and extracted ZIP/RAR resources; registered a preview model. Attribution requires review.",
          },
        ],
      };
      const declared = provenance_for_import({
        declaration,
        fracto_original: manifest.fracto_original === true,
        declared_by: declaration ? PROVENANCE_FILE : "import-option",
        day,
        name: record.name,
        license_file: record.attribution.license_file,
      });
      if (declared) {
        record.attribution = declared.attribution;
        record.provenance = declared.provenance;
        record.history.push({
          date: day,
          action: "declare-provenance",
          description: `Origin ${declared.provenance.origin}, declared by ${declared.provenance.declared_by}. Missing details are listed by scripts/provenance_report.js and must be resolved before the final game publication.`,
        });
      }
      if (converted) {
        record.conversion = { source: manifest.model, ...converted };
        record.history.push({
          date: day,
          action: "derive-runtime",
          description:
            "Exported the Blender source to a separate GLB for Inventory. Evaluated modifiers for the static preview; original .blend and texture files are unchanged. Review procedural materials and scale. " +
            converted.report.warnings.join(" "),
        });
      }
      await writeFile(
        path.join(stage, "README.md"),
        `# ${record.name}\n\nOriginal files are preserved in source/files. ZIP/RAR contents are in source/extracted.\nPreview model: ${manifest.model}. ${record.provenance ? `Origin: ${record.provenance.origin} (declared by ${record.provenance.declared_by}). Scale requires review.` : "Attribution and scale require review."}\nworking/ and runtime/ are reserved for editable sources and future derivatives.\n`,
      );
      return record;
    },
  });
}
