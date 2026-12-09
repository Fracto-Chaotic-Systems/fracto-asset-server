import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { zipSync, strToU8 } from "fflate";
import { import_environment_asset } from "../environment/import.js";
import { create_environment_catalog } from "../environment/catalog.js";
import {
  edited_attribution_status,
  fracto_credit_text,
  license_conflict,
  parse_provenance_file,
  provenance_gaps,
  validate_provenance,
} from "../environment/provenance.js";
import { apply_provenance } from "../scripts/apply_provenance.js";
import { provenance_report } from "../scripts/provenance_report.js";
import { generate_credits } from "../scripts/generate_credits.js";

const triangle = "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n";
const pack = (files, manifest = {}) =>
  zipSync({
    "manifest.json": strToU8(
      JSON.stringify({ name: "Stone block", model: "source/files/block.obj", ...manifest }),
    ),
    ...Object.fromEntries(
      Object.entries(files).map(([file, data]) => [`files/${file}`, strToU8(data)]),
    ),
  });
async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), "fracto-provenance-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(
    path.join(root, "catalog.json"),
    JSON.stringify({ schema_version: 1, assets: [] }),
  );
  return root;
}
const record_of = async (root, id) => {
  const index = JSON.parse(await readFile(path.join(root, "catalog.json"), "utf8"));
  const entry = index.assets.find((asset) => asset.id === id);
  return JSON.parse(await readFile(path.join(root, entry.record), "utf8"));
};
const mixed = {
  schema: "fracto-provenance/1",
  origin: "mixed",
  notes: "Shape from an open-source pack; marble texture made by Fracto.",
  parts: [
    {
      part: "block geometry",
      origin: "third-party",
      creator_name: "Example Creator",
      source_url: "https://example.com/stones",
      license_name: null,
    },
    { part: "marble texture", origin: "fracto-original" },
  ],
};

test("declarations are validated strictly", () => {
  assert.equal(validate_provenance(mixed).parts.length, 2);
  for (const bad of [
    { ...mixed, schema: "other" },
    { ...mixed, origin: "borrowed" },
    { ...mixed, extra: 1 },
    { ...mixed, parts: [{ part: "x", origin: "fracto-original" }] }, // mixed needs a third-party part
    { ...mixed, source_url: "file:///etc/passwd" },
    { ...mixed, parts: [{ origin: "third-party" }] },
  ])
    assert.throws(() => validate_provenance(bad), /invalid_provenance/);
  assert.throws(() => parse_provenance_file(strToU8("{")), /invalid_provenance/);
});

test("a provenance file in the folder registers a mixed Fracto creation with its parts", async (t) => {
  const root = await fixture(t);
  const { id } = await import_environment_asset(
    root,
    pack({ "block.obj": triangle, "fracto-provenance.json": JSON.stringify(mixed) }),
  );
  const record = await record_of(root, id);
  assert.equal(record.attribution.status, "mixed");
  assert.equal(record.attribution.creator_name, "Fracto");
  assert.equal(record.provenance.origin, "mixed");
  assert.equal(record.provenance.declared_by, "fracto-provenance.json");
  assert.equal(record.provenance.parts.length, 2);
  assert.equal(record.history.at(-1).action, "declare-provenance");
  // Missing details are flagged, not blocking.
  assert.equal(record.attribution.license_name, "CC BY 4.0");
  assert.match(
    record.attribution.credit_text,
    /^"Stone block" by Fracto, licensed under CC BY 4\.0 \(https:\/\/creativecommons\.org\/licenses\/by\/4\.0\/\)\. Includes block geometry by Example Creator \(licence not recorded, https:\/\/example\.com\/stones\); modified by Fracto\.$/,
  );
  assert.deepEqual(
    provenance_gaps(record).map((gap) => gap.id),
    ["part:block geometry:licence"],
  );
});

test("the import option registers a Fracto original without a file", async (t) => {
  const root = await fixture(t);
  const { id } = await import_environment_asset(
    root,
    pack({ "block.obj": triangle }, { fracto_original: true }),
  );
  const record = await record_of(root, id);
  assert.equal(record.attribution.status, "original");
  assert.equal(record.attribution.creator_name, "Fracto");
  assert.equal(record.provenance.declared_by, "import-option");
  assert.deepEqual(record.provenance.parts, []);
  assert.equal(record.attribution.license_name, "CC BY 4.0");
  assert.deepEqual(provenance_gaps(record), []);
});

test("without a declaration the import stays unresolved; bad declarations are refused", async (t) => {
  const root = await fixture(t);
  const { id } = await import_environment_asset(root, pack({ "block.obj": triangle }));
  const record = await record_of(root, id);
  assert.equal(record.attribution.status, "unresolved");
  assert.equal(record.provenance, undefined);
  assert.deepEqual(
    provenance_gaps(record).map((gap) => gap.id),
    ["creator", "license", "source"],
  );
  await assert.rejects(
    import_environment_asset(
      root,
      pack({ "block.obj": triangle, "fracto-provenance.json": "{}" }, { name: "Other" }),
    ),
    /invalid_provenance/,
  );
  await assert.rejects(
    import_environment_asset(
      root,
      pack({ "block.obj": triangle }, { name: "Third", fracto_original: "yes" }),
    ),
    /invalid_import/,
  );
});

test("catalog edits keep a declared original's status", () => {
  const filled = {
    creator_name: "A",
    source_url: "https://example.com",
    license_name: "CC0",
    credit_text: "A",
  };
  assert.equal(
    edited_attribution_status({ provenance: { origin: "fracto-original" } }, {}),
    "original",
  );
  assert.equal(edited_attribution_status({ provenance: { origin: "mixed" } }, {}), "mixed");
  assert.equal(edited_attribution_status({}, filled), "recorded-unverified");
  assert.equal(edited_attribution_status({}, { ...filled, credit_text: null }), "unresolved");
});

test("apply_provenance declares an existing asset and keeps recorded details", async (t) => {
  const root = await fixture(t);
  const { id } = await import_environment_asset(root, pack({ "block.obj": triangle }));
  const store = create_environment_catalog({ directory: root });
  const { revision } = await store.get(id);
  await store.edit(id, revision, async (record) => {
    record.attribution.license_name = "Fracto internal";
    return { record };
  });
  await apply_provenance(
    id,
    strToU8(JSON.stringify({ schema: "fracto-provenance/1", origin: "fracto-original" })),
    { store, note: "User confirmed it was made from scratch." },
  );
  const record = await record_of(root, id);
  assert.equal(record.attribution.status, "original");
  // The licence on a third-party-style record belonged to someone else.
  assert.equal(record.attribution.license_name, "CC BY 4.0");
  assert.match(record.history.at(-1).description, /made from scratch/);
  assert.deepEqual(provenance_gaps(record), []);
  const report = await provenance_report(root);
  assert.equal(report.assets, 1);
  assert.equal(report.with_gaps.length, 0);
  // Re-declaring a Fracto creation keeps a licence chosen for it.
  const again = await store.get(id);
  await store.edit(id, again.revision, async (current) => {
    current.attribution.license_name = "CC BY-SA 4.0";
    return { record: current };
  });
  await apply_provenance(
    id,
    strToU8(JSON.stringify({ schema: "fracto-provenance/1", origin: "fracto-original" })),
    { store },
  );
  assert.equal((await record_of(root, id)).attribution.license_name, "CC BY-SA 4.0");
});

test("licence conflicts in third-party parts are flagged", () => {
  assert.equal(license_conflict("CC0"), null);
  assert.equal(license_conflict("CC BY 4.0"), null);
  assert.equal(license_conflict("CC BY-SA 4.0"), "share-alike");
  assert.equal(license_conflict("CC BY-NC 4.0"), "incompatible");
  assert.equal(license_conflict("CC BY-ND 4.0"), "incompatible");
  const record = {
    name: "Lamp",
    attribution: { status: "mixed", license_name: "CC BY 4.0" },
    provenance: {
      origin: "mixed",
      parts: [
        {
          part: "shade",
          origin: "third-party",
          creator_name: "A",
          source_url: "https://example.com/a",
          license_name: "CC BY-NC 4.0",
        },
        {
          part: "base",
          origin: "third-party",
          creator_name: "B",
          source_url: "https://example.com/b",
          license_name: "CC BY-SA 4.0",
        },
      ],
    },
  };
  assert.deepEqual(
    provenance_gaps(record).map((gap) => gap.id),
    ["part:shade:licence-conflict", "part:base:share-alike"],
  );
  assert.equal(
    fracto_credit_text({ name: "Lamp", parts: [] }),
    '"Lamp" by Fracto, licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/).',
  );
});

test("credits list Fracto creations, attributed third-party works and incomplete assets", async (t) => {
  const root = await fixture(t);
  const original = await import_environment_asset(
    root,
    pack({ "block.obj": triangle }, { fracto_original: true }),
  );
  const third = await import_environment_asset(
    root,
    pack({ "block.obj": triangle + "\n" }, { name: "Bought rock" }),
  );
  const unknown = await import_environment_asset(
    root,
    pack({ "block.obj": triangle + "\n\n" }, { name: "Mystery" }),
  );
  const store = create_environment_catalog({ directory: root });
  const { revision } = await store.get(third.id);
  await store.edit(third.id, revision, async (record) => {
    Object.assign(record.attribution, {
      status: "recorded-unverified",
      creator_name: "Rock Maker",
      source_url: "https://example.com/rock",
      license_name: "CC0",
    });
    return { record };
  });
  const text = await generate_credits(root);
  assert.match(text, /- "Stone block" by Fracto, licensed under CC BY 4\.0/);
  assert.match(text, /- "Bought rock" by Rock Maker \(https:\/\/example\.com\/rock\), CC0\./);
  assert.match(text, new RegExp(`^${unknown.id}$`, "m"));
  assert.doesNotMatch(text, new RegExp(`^.*${original.id}.*$`, "m"));
});

