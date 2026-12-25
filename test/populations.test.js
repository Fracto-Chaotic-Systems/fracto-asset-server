import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import {
  create_population_router,
  create_population_store,
} from "../environment/populations.js";

async function sample(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "populations-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const folder = path.join(directory, "docent");
  await mkdir(path.join(folder, "kit"), { recursive: true });
  await writeFile(
    path.join(folder, "population.json"),
    JSON.stringify({
      schema: "fracto-population/1",
      species: "docent",
      individuals: [{ id: "docent-w05-01", world: 5, genes: { age: 0.7 } }],
    }),
  );
  await writeFile(
    path.join(folder, "kit", "kit.json"),
    JSON.stringify({
      genes: [
        { name: "age", range: [0.52, 0.96] },
        { name: "hair.style", choices: ["fern", "wings"] },
      ],
    }),
  );
  return {
    folder,
    store: create_population_store({
      directory,
      now: () => new Date("2026-12-24T12:00:00Z"),
    }),
  };
}

test("a review is saved beside the generated population and can be taken back", async (t) => {
  const { store, folder } = await sample(t);
  const original = await readFile(path.join(folder, "population.json"), "utf8");
  const saved = await store.edit("docent", "docent-w05-01", {
    revision: "none",
    genes: { age: 0.9, "hair.style": "wings" },
    verdict: "revise",
    note: " older ",
  });
  assert.equal(saved.edit.note, "older");
  const { edits, individuals } = await store.get("docent");
  assert.deepEqual(edits["docent-w05-01"].genes, {
    age: 0.9,
    "hair.style": "wings",
  });
  assert.equal(individuals[0].genes.age, 0.7);
  assert.equal(
    await readFile(path.join(folder, "population.json"), "utf8"),
    original,
  );
  await assert.rejects(
    store.edit("docent", "docent-w05-01", { revision: "none", genes: {} }),
    /file_conflict/,
  );
  await store.edit("docent", "docent-w05-01", {
    revision: saved.edit.revision,
    genes: {},
    verdict: null,
    note: "",
  });
  assert.deepEqual((await store.get("docent")).edits, {});
});

test("genes the kit does not have, or cannot be, are refused", async (t) => {
  const { store } = await sample(t);
  for (const genes of [{ age: 2 }, { age: "old" }, { wings: 1 }, { "hair.style": "x" }, []])
    await assert.rejects(
      store.edit("docent", "docent-w05-01", { revision: "none", genes }),
      /invalid_population_edit/,
    );
  await assert.rejects(
    store.edit("docent", "docent-w99-01", { revision: "none" }),
    /population_not_found/,
  );
});

test("only kit, movement and script files are served", async (t) => {
  const { store, folder } = await sample(t);
  await mkdir(path.join(folder, "scripts"));
  await writeFile(path.join(folder, "scripts", "intro.json"), "{}");
  const app = express();
  app.use("/populations", create_population_router(store));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.close());
  const get = (url) =>
    fetch(`http://127.0.0.1:${server.address().port}/populations/${url}`);
  const kit = await get("docent/kit/kit.json");
  assert.equal(kit.status, 200);
  assert.equal(kit.headers.get("cache-control"), "private, no-cache");
  assert.equal((await kit.json()).genes.length, 2);
  assert.equal((await get("docent/scripts/intro.json")).status, 200);
  for (const url of [
    "docent/kit/missing.jpg",
    "docent/other/kit.json",
    "docent/kit/..%2Fpopulation.json",
    "nobody",
  ])
    assert.equal((await get(url)).status, 404, url);
});

test("the docents' scripts name only what is there", async () => {
  const folder = new URL("../populations/docent/", import.meta.url),
    read = async (file) =>
      JSON.parse(await readFile(new URL(file, folder), "utf8"));
  const { scripts } = await read("scripts/index.json"),
    { movements } = await read("movements/index.json"),
    known = { movement: movements, script: scripts };
  for (const name of scripts) {
    const { schema, name: own, steps } = await read(`scripts/${name}.json`);
    assert.deepEqual([schema, own], ["fracto-script/1", name]);
    for (const step of steps) {
      const [[kind, what], ...more] = Object.entries(step);
      assert.ok(!more.length && known[kind]?.includes(what), `${name}: ${kind} ${what}`);
    }
  }
});
