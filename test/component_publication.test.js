import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
import express from "express";
import { create_component_document } from "@fracto/sdk/FractoComponentDocument.js";
import { empty_material_construction } from "@fracto/sdk/FractoMaterialMetadata.js";
import { validate_publication_log } from "@fracto/sdk/FractoComponentPublication.js";
import {
  publish_for_play,
  read_publication_log,
} from "../components/publications.js";
import { create_component_runtime_router } from "../components/routes.js";
import { create_component_publication_router } from "../components/publication_routes.js";

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "fracto-publication-"));
  t.after(async () => {
    if (
      path.dirname(root) !== os.tmpdir() ||
      !path.basename(root).startsWith("fracto-publication-")
    )
      throw Error("unsafe test cleanup");
    await fs.rm(root, { recursive: true, force: true });
  });
  const state = { revision: 17 };
  const document = create_component_document(randomUUID(), "Grass strip");
  const group = randomUUID();
  document.groups = [{ id: group, name: "Insects" }];
  const asset = { id: "bug", revision: "a".repeat(64) };
  document.objects = [
    {
      id: randomUUID(),
      asset,
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      group_id: group,
      motion: { algorithm: "facing-patrol-v1", distance_m: 0.04, speed_mps: 0.006 },
    },
  ];
  const variant = {
    key: "zoomies",
    name: "Zoomies",
    revision: 2,
    base: { component_id: document.id, scene_revision: 9 },
    role_groups: { walking_insects: group },
    overrides: [
      {
        target: { role: "walking_insects", property: "motion.speed_mps" },
        operation: "multiply",
        value: 8,
      },
    ],
  };
  const construction = {
    ...empty_material_construction(),
    kind: "model",
    placement: "ground",
    meters_per_unit: 1,
    dimensions_m: [1, 1, 1],
    up_axis: "y",
    forward_axis: "z",
    ground_anchor_m: [0, 0, 0],
    footprint_m: [1, 1],
  };
  const descriptor = {
    material: { ...asset, construction },
    runtime: { id: asset.id, model: "bug.glb", format: "glb", resources: ["bug.glb"], effects: [] },
  };
  const component_url = `http://data/component-documents/${document.id}`;
  const options = {
    component_id: document.id,
    message: "  First   release ",
    root,
    data_origin: "http://data",
    catalog_url: "http://catalog",
    now: () => new Date("2026-11-28T17:00:00Z"),
    request: async (url) => {
      if (url === component_url)
        return Response.json({ document, revision: state.revision });
      if (url === component_url + "/variants")
        return Response.json({ variants: [variant] });
      if (url.includes("/construction/runtime")) return Response.json(descriptor);
      if (url.endsWith("/files/bug.glb"))
        return new Response(Buffer.from("small-model"));
      if (url === "http://catalog/bug")
        return Response.json({
          revision: asset.revision,
          record: { attribution: { credit_text: "Bug", license_name: "CC0" } },
        });
      throw new Error("unexpected source request " + url);
    },
  };
  return { root, document, options, state, group };
}

test("publish records a chained decision log and carries variants forward", async (t) => {
  const { root, document, options, state } = await fixture(t);
  const first = await publish_for_play(options);
  assert.equal(first.key, "grass-strip");
  assert.equal(first.entry.message, "First release");
  assert.equal(first.entry.previous_release, null);
  assert.equal(first.entry.variants[0].base.scene_revision, 17);
  assert.deepEqual(first.optimized, []);
  await assert.rejects(publish_for_play(options), /already_published/);

  document.objects[0].position = [0.1, 0, 0];
  document.name = "Renamed strip";
  state.revision = 18;
  const second = await publish_for_play({ ...options, message: "Moved bug" });
  assert.equal(second.key, "grass-strip", "key stays with the component");
  assert.equal(second.entry.previous_release, first.entry.release);
  assert.equal(second.entry.variants[0].base.scene_revision, 18);
  const log = await read_publication_log("grass-strip", root);
  assert.deepEqual(
    log.entries.map((e) => e.message),
    ["Moved bug", "First release"],
  );
  validate_publication_log(log);
});

test("publish stops when a carried variant no longer applies", async (t) => {
  const { root, document, options } = await fixture(t);
  document.groups = [];
  document.objects[0].group_id = null;
  await assert.rejects(publish_for_play(options), (error) => {
    assert.equal(error.message, "variant_no_longer_applies");
    assert.equal(error.detail, "Zoomies");
    return true;
  });
  assert.equal(await read_publication_log("grass-strip", root), null);
});

test("game reads the log publicly; authoring route validates and reports errors", async (t) => {
  const { root, options } = await fixture(t);
  await publish_for_play(options);
  const app = express();
  app.use("/component-runtime", create_component_runtime_router({ root }));
  const calls = [];
  app.use(
    "/component-publications",
    create_component_publication_router({
      authorize: (req, res, next) => next(),
      publish: async (body) => {
        calls.push(body);
        throw Object.assign(new Error("already_published"), { status: 409 });
      },
      find: async () => null,
    }),
  );
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const response = await fetch(`${base}/component-runtime/grass-strip/publications.json`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-cache");
  assert.equal((await response.json()).entries[0].message, "First release");
  assert.equal(
    (await fetch(`${base}/component-runtime/missing/publications.json`)).status,
    404,
  );
  const ui = { origin: `http://localhost:${process.env.FRACTO_UI_PORT || 3006}` };
  const post = (body, origin = ui) =>
    fetch(`${base}/component-publications`, {
      method: "POST",
      headers: { "content-type": "application/json", ...origin },
      body: JSON.stringify(body),
    });
  const conflict = await post({ component_id: options.component_id, message: "x" });
  assert.equal(conflict.status, 409);
  assert.deepEqual(await conflict.json(), { error: "already_published" });
  assert.equal((await post({ component_id: "x", message: "y", extra: 1 })).status, 400);
  assert.equal((await post({ component_id: options.component_id, message: "x" }, {})).status, 403);
  assert.equal(calls.length, 1);
  const found = await fetch(
    `${base}/component-publications?component_id=${options.component_id}`,
  );
  assert.deepEqual(await found.json(), { log: null });
});
