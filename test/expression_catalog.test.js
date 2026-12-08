import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { create_environment_catalog } from "../environment/catalog.js";
import { create_environment_catalog_router } from "../environment/routes.js";
import {
  create_expression_asset,
  set_expression_thumbnail,
  update_expression,
  validate_expression_create,
} from "../environment/expression_catalog.js";

const smile = {
  schema_version: 1,
  rig: "arkit52",
  family: "smile",
  weights: { mouthSmileLeft: 0.585, mouthSmileRight: 0.585, cheekSquintLeft: 0.7 },
};
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(120, 7),
]);
const now = () => new Date("2026-12-08T00:00:00Z");

async function library(t) {
  const directory = await mkdtemp(path.join(tmpdir(), "expressions-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(
    path.join(directory, "catalog.json"),
    JSON.stringify({ assets: [] }),
  );
  return { directory, store: create_environment_catalog({ directory, now }) };
}

test("create requests are validated", () => {
  assert.equal(
    validate_expression_create({ name: " Smile ", expression: smile }).name,
    "Smile",
  );
  for (const body of [
    null,
    { expression: smile },
    { name: "x", expression: { ...smile, rig: "other" } },
    { name: "x", expression: smile, extra: 1 },
    { name: "x", expression: smile, parent_id: "Bad Id" },
    { name: "x", expression: smile, folder_path: "../up" },
  ])
    assert.throws(() => validate_expression_create(body));
});

test("expressions are published under models/expressions and listed with their recipe", async (t) => {
  const { directory, store } = await library(t);
  const created = await create_expression_asset(
    directory,
    { name: "Smile", folder_path: "smiles", expression: smile },
    { now },
  );
  assert.deepEqual(created, { id: "smile", duplicate: false });
  const record = JSON.parse(
    await readFile(
      path.join(directory, "expressions", "smile", "asset.json"),
      "utf8",
    ),
  );
  assert.equal(record.model_category, "expression");
  assert.deepEqual(Object.keys(record.expression.weights), [
    "cheekSquintLeft",
    "mouthSmileLeft",
    "mouthSmileRight",
  ]);
  const { assets } = await store.list("expression");
  assert.equal(assets.length, 1);
  assert.equal(assets[0].category, "expression");
  assert.equal(assets[0].folder_path, "smiles");
  assert.equal(assets[0].expression.weights.mouthSmileLeft, 0.585);
  assert.equal(assets[0].model, null);
  // The same weights again are a duplicate, whatever the name.
  assert.deepEqual(
    await create_expression_asset(
      directory,
      { name: "Grin", expression: { ...smile, family: "emotion" } },
      { now },
    ),
    { id: "smile", duplicate: true },
  );
});

test("variants name an expression parent; other parents are refused", async (t) => {
  const { directory, store } = await library(t);
  await create_expression_asset(directory, { name: "Smile", expression: smile }, { now });
  const read_parent = (id) => store.get_expression(id);
  const variant = await create_expression_asset(
    directory,
    {
      name: "Smile, soft",
      parent_id: "smile",
      expression: { ...smile, weights: { mouthSmileLeft: 0.4, mouthSmileRight: 0.4 } },
    },
    { read_parent, now },
  );
  const record = await store.get_expression(variant.id);
  assert.equal(record.parent_id, "smile");
  assert.match(record.history[0].description, /variant of Smile/);
  await assert.rejects(
    create_expression_asset(
      directory,
      { name: "Orphan", parent_id: "missing", expression: { ...smile, weights: { jawOpen: 1 } } },
      { read_parent, now },
    ),
    /invalid_expression/,
  );
});

test("weights and thumbnails are revision-checked edits", async (t) => {
  const { directory, store } = await library(t);
  await create_expression_asset(directory, { name: "Smile", expression: smile }, { now });
  let { revision } = await store.get("smile");
  const updated = await update_expression(store, "smile", {
    revision,
    expression: { ...smile, weights: { mouthSmileLeft: 0.5, mouthSmileRight: 0.5 } },
  });
  await assert.rejects(
    update_expression(store, "smile", { revision, expression: smile }),
    /file_conflict/,
  );
  revision = updated.revision;
  await assert.rejects(
    set_expression_thumbnail(store, "smile", { revision, bytes: Buffer.from("not a png") }),
    /invalid_expression/,
  );
  await set_expression_thumbnail(store, "smile", { revision, bytes: png });
  const { assets } = await store.list("expression");
  assert.match(assets[0].model, /^files\/thumbnail-[a-f0-9]{12}\.png$/);
  assert.equal(assets[0].format, "png");
  assert.deepEqual(await readFile(await store.file("smile", assets[0].model)), png);
  const record = await store.get_expression("smile");
  assert.deepEqual(
    record.history.map((entry) => entry.action),
    ["create-expression", "update-expression", "set-thumbnail"],
  );
});

test("the router creates, edits and serves expressions", async (t) => {
  const { directory, store } = await library(t);
  const app = express();
  app.use(
    create_environment_catalog_router({
      store,
      authorize: (req, res, next) => next(),
      expression_creator: (body, read_parent) =>
        create_expression_asset(directory, body, { read_parent, now }),
    }),
  );
  const server = app.listen(0);
  t.after(
    () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  );
  const base = `http://127.0.0.1:${server.address().port}`;
  const origin =
    process.env.FRACTO_UI_ORIGIN ||
    `http://localhost:${process.env.FRACTO_UI_PORT || 3006}`;
  const post = (url, body) =>
    fetch(base + url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify(body),
    });
  let response = await post("/expressions", { name: "Smile", expression: smile });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { id: "smile", duplicate: false });
  response = await post("/expressions", {
    name: "Bad",
    expression: { ...smile, weights: { notAShape: 1 } },
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "invalid_expression" });
  const { revision } = await (await fetch(`${base}/smile`)).json();
  response = await fetch(
    `${base}/smile/expression/thumbnail?revision=${revision}`,
    {
      method: "POST",
      headers: { "Content-Type": "image/png", Origin: origin },
      body: png,
    },
  );
  assert.equal(response.status, 200);
  const listed = await (await fetch(`${base}/?category=expression`)).json();
  assert.equal(listed.assets[0].expression.family, "smile");
  response = await fetch(`${base}/smile/files/${listed.assets[0].model}`);
  assert.equal(response.status, 200);
});
