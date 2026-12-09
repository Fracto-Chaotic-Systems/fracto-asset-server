// Asset provenance: where an asset came from, declared at import and checked
// before the game's final publication (ADR-0012 in the root docs/decisions/).
//
// An import declares its origin in one of two ways:
//   - a `fracto-provenance.json` file in the imported folder (written by Fracto's
//     own export pipelines, or by hand), which can also list third-party parts;
//   - the import dialog's "Fracto original" option (`fracto_original: true` in
//     the import manifest) for an asset made entirely from scratch.
// Without either, the import keeps the old behaviour: attribution `unresolved`.
//
// Missing details never block an import. `provenance_gaps` lists what is still
// missing so `scripts/provenance_report.js --final` can refuse a final publish
// until everything is resolved.
import path from "node:path";

export const PROVENANCE_FILE = "fracto-provenance.json";
export const PROVENANCE_SCHEMA = "fracto-provenance/1";
export const ORIGINS = ["fracto-original", "mixed", "third-party"];
export const PART_ORIGINS = ["fracto-original", "third-party"];
export const FRACTO_CREATOR = "Fracto";
// Licence for Fracto's own creations (ADR-0012): attribution required.
export const FRACTO_LICENSE = "CC BY 4.0";
export const FRACTO_LICENSE_URL = "https://creativecommons.org/licenses/by/4.0/";
const DETAIL_FIELDS = [
  "creator_name",
  "creator_profile_url",
  "source_url",
  "license_name",
  "credit_text",
  "notes",
];
const MAX_PARTS = 200;
const MAX_FILE_BYTES = 64 * 1024;

const fail = (message = "invalid_provenance") => {
  throw Object.assign(new Error(message), { status: 400 });
};
const optional_text = (value, max) => {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || value.length > max) fail();
  return value.trim() || null;
};
const optional_url = (value) => {
  const url = optional_text(value, 2048);
  if (url) {
    let protocol;
    try {
      protocol = new URL(url).protocol;
    } catch {
      fail();
    }
    if (!["http:", "https:"].includes(protocol)) fail();
  }
  return url;
};
const only_keys = (object, allowed) => {
  if (!object || typeof object !== "object" || Array.isArray(object)) fail();
  if (Object.keys(object).some((key) => !allowed.includes(key))) fail();
};
const details = (object) => ({
  creator_name: optional_text(object.creator_name, 255),
  creator_profile_url: optional_url(object.creator_profile_url),
  source_url: optional_url(object.source_url),
  license_name: optional_text(object.license_name, 255),
  credit_text: optional_text(object.credit_text, 2000),
  notes: optional_text(object.notes, 4000),
});

/** Validates a provenance declaration (parsed JSON) and returns a clean copy. */
export function validate_provenance(value) {
  only_keys(value, ["schema", "origin", "parts", ...DETAIL_FIELDS]);
  if (value.schema !== PROVENANCE_SCHEMA) fail();
  if (!ORIGINS.includes(value.origin)) fail();
  const parts = value.parts ?? [];
  if (!Array.isArray(parts) || parts.length > MAX_PARTS) fail();
  const clean_parts = parts.map((part) => {
    only_keys(part, ["part", "origin", ...DETAIL_FIELDS]);
    const name = optional_text(part.part, 200);
    if (!name || !PART_ORIGINS.includes(part.origin)) fail();
    return { part: name, origin: part.origin, ...details(part) };
  });
  // A "mixed" asset is a Fracto creation that uses third-party parts, so it
  // must name at least one third-party part.
  if (
    value.origin === "mixed" &&
    !clean_parts.some((part) => part.origin === "third-party")
  )
    fail();
  return {
    schema: PROVENANCE_SCHEMA,
    origin: value.origin,
    ...details(value),
    parts: clean_parts,
  };
}

/** Parses the bytes of a provenance file. */
export function parse_provenance_file(bytes) {
  if (!bytes || bytes.length > MAX_FILE_BYTES) fail();
  let value;
  try {
    value = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    fail();
  }
  return validate_provenance(value);
}

/** The provenance file among imported entries (the shallowest one), if any. */
export function find_provenance_entry(entries) {
  return entries
    .filter(
      (entry) => path.posix.basename(entry.path).toLowerCase() === PROVENANCE_FILE,
    )
    .sort((a, b) => a.path.split("/").length - b.path.split("/").length)[0];
}

/**
 * How a third-party part's licence fits a CC BY 4.0 release of the whole asset:
 * null (fits: CC0, CC BY, public domain, other permissive terms), "share-alike"
 * (the whole adaptation would have to be CC BY-SA) or "incompatible"
 * (NonCommercial or NoDerivatives terms).
 */
export function license_conflict(license_name) {
  if (!license_name) return null;
  if (/\bN[CD]\b|non-?commercial|no-?deriv/i.test(license_name))
    return "incompatible";
  if (/\bSA\b|share-?alike/i.test(license_name)) return "share-alike";
  return null;
}

/**
 * Credit line for a Fracto creation in the recommended Title, Author, Source,
 * Licence form, naming each third-party part and noting the modification.
 */
export function fracto_credit_text({ name, parts = [], license_name = FRACTO_LICENSE }) {
  const licence =
    license_name === FRACTO_LICENSE
      ? `${FRACTO_LICENSE} (${FRACTO_LICENSE_URL})`
      : license_name;
  let text = `"${name}" by ${FRACTO_CREATOR}, licensed under ${licence}.`;
  const third_party = parts.filter((part) => part.origin === "third-party");
  if (third_party.length)
    text +=
      " Includes " +
      third_party
        .map(
          (part) =>
            `${part.part} by ${part.creator_name || "an unrecorded creator"}` +
            ` (${part.license_name || "licence not recorded"}` +
            `${part.source_url ? `, ${part.source_url}` : ""})`,
        )
        .join("; ") +
      "; modified by Fracto.";
  return text.length > 2000 ? `${text.slice(0, 1997)}...` : text;
}

/**
 * The attribution and provenance sections for a new record.
 * `declaration` is a validated provenance file, or null; `fracto_original` is
 * the import option. Returns null when neither was given.
 */
export function provenance_for_import({
  declaration = null,
  fracto_original = false,
  declared_by,
  day,
  name,
  license_file = null,
}) {
  if (!declaration && !fracto_original) return null;
  const provenance = declaration || {
    schema: PROVENANCE_SCHEMA,
    origin: "fracto-original",
    creator_name: null,
    creator_profile_url: null,
    source_url: null,
    license_name: null,
    credit_text: null,
    notes: null,
    parts: [],
  };
  const fracto_made = provenance.origin !== "third-party";
  const creator =
    provenance.creator_name || (fracto_made ? FRACTO_CREATOR : null);
  const status = fracto_made
    ? provenance.origin === "mixed"
      ? "mixed"
      : "original"
    : creator
      ? "recorded-unverified"
      : "unresolved";
  const third_party_parts = provenance.parts.filter(
    (part) => part.origin === "third-party",
  ).length;
  const summary = {
    "fracto-original": "Fracto original creation.",
    mixed: `Fracto creation using ${third_party_parts} third-party part(s); see provenance.parts.`,
    "third-party": "Third-party asset.",
  }[provenance.origin];
  // Fracto creations default to CC BY 4.0 with a generated credit line.
  const license_name =
    provenance.license_name || (fracto_made ? FRACTO_LICENSE : null);
  const credit_text =
    provenance.credit_text ||
    (fracto_made
      ? fracto_credit_text({ name, parts: provenance.parts, license_name })
      : null);
  return {
    attribution: {
      status,
      creator_name: creator,
      creator_profile_url: provenance.creator_profile_url,
      source_url: provenance.source_url,
      license_name,
      license_file,
      credit_text,
      modification_conditions: null,
      redistribution_conditions: null,
      notes: [summary, provenance.notes].filter(Boolean).join(" "),
    },
    provenance: {
      origin: provenance.origin,
      declared_by,
      declared_on: day,
      parts: provenance.parts,
    },
  };
}

/**
 * What is still missing before the asset may ship in the final game.
 * Returns [{ id, item }]; an empty list means nothing is missing.
 */
export function provenance_gaps(record) {
  const gaps = [];
  const attribution = record.attribution || {};
  const origin = record.provenance?.origin;
  const add = (id, item) => gaps.push({ id, item });
  if (origin === "fracto-original" || origin === "mixed") {
    if (!attribution.license_name)
      add("license", "Licence for this Fracto creation is not decided.");
  } else if (attribution.status === "original") {
    // Marked original by hand before declarations existed.
    add("declaration", "Marked original without a provenance declaration; confirm its origin.");
    if (!attribution.license_name)
      add("license", "Licence for this Fracto creation is not decided.");
  } else {
    if (attribution.status === "unresolved" || !attribution.creator_name)
      add("creator", "Creator is unknown.");
    if (!attribution.license_name) add("license", "Licence is not recorded.");
    if (!attribution.source_url) add("source", "Source URL is not recorded.");
  }
  for (const part of record.provenance?.parts || []) {
    if (part.origin !== "third-party") continue;
    for (const [field, label] of [
      ["creator_name", "creator"],
      ["license_name", "licence"],
      ["source_url", "source URL"],
    ])
      if (!part[field])
        add(`part:${part.part}:${label.replace(/ /g, "-")}`, `Part "${part.part}": ${label} is not recorded.`);
    const conflict = license_conflict(part.license_name);
    if (conflict === "incompatible")
      add(
        `part:${part.part}:licence-conflict`,
        `Part "${part.part}": licence ${part.license_name} (NonCommercial/NoDerivatives) does not allow release under ${FRACTO_LICENSE}; replace the part.`,
      );
    else if (conflict === "share-alike")
      add(
        `part:${part.part}:share-alike`,
        `Part "${part.part}": licence ${part.license_name} requires the whole asset to be shared under CC BY-SA; replace the part or relicense the asset.`,
      );
  }
  return gaps;
}

/**
 * Attribution status after a catalog edit. Declared Fracto creations keep
 * their status; other records are `recorded-unverified` once the main fields
 * are filled, else `unresolved` (the rule the catalog editor always used).
 */
export function edited_attribution_status(record, attribution) {
  const origin = record.provenance?.origin;
  if (origin === "fracto-original") return "original";
  if (origin === "mixed") return "mixed";
  return ["creator_name", "source_url", "license_name", "credit_text"].every(
    (key) => attribution[key],
  )
    ? "recorded-unverified"
    : "unresolved";
}
