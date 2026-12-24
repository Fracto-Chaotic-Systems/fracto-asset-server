import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { import_characters } from "../scripts/import_characters.js";

const quiet = { log: () => {} };
const list = {
  assets: [
    {
      name: "Docent test",
      source: "one",
      folder_path: "docents",
      description: "A test docent.",
      tags: ["docent"],
    },
  ],
};
async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), "fracto-characters-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = path.join(root, "models");
  const built = path.join(root, "built");
  await mkdir(directory);
  await mkdir(path.join(built, "one"), { recursive: true });
  await writeFile(
    path.join(directory, "catalog.json"),
    JSON.stringify({ schema_version: 1, assets: [] }),
  );
  const put = (file, text) => writeFile(path.join(built, "one", file), text);
  await put("one.obj", "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n");
  await put("genome.json", "{}");
  await put(
    "fracto-provenance.json",
    JSON.stringify({
      schema: "fracto-provenance/1",
      origin: "fracto-original",
      creator_name: "Fracto",
    }),
  );
  const index = async () =>
    JSON.parse(await readFile(path.join(directory, "catalog.json"), "utf8"))
      .assets;
  return { directory, built, put, index };
}

test("imports a listed character with folder, tags, recipe and provenance", async (t) => {
  const { directory, built, index } = await fixture(t);
  const [result] = await import_characters(list, built, {
    directory,
    ...quiet,
  });
  assert.equal(result.duplicate, false);
  const [item] = await index();
  const record = JSON.parse(
    await readFile(path.join(directory, item.record), "utf8"),
  );
  assert.equal(record.model_category, "character");
  assert.equal(record.folder_path, "docents");
  assert.equal(record.description, "A test docent.");
  assert.deepEqual(record.tags, ["docent"]);
  assert.equal(record.attribution.creator_name, "Fracto");
  assert.ok(record.sources.some((file) => file.path.endsWith("genome.json")));
});

test("a second run changes nothing; a changed model is refused before writing", async (t) => {
  const { directory, built, put, index } = await fixture(t);
  await import_characters(list, built, { directory, ...quiet });
  const [again] = await import_characters(list, built, {
    directory,
    ...quiet,
  });
  assert.equal(again.duplicate, true);
  await put("one.obj", "v 0 0 0\nv 2 0 0\nv 0 1 0\nf 1 2 3\n");
  await assert.rejects(
    import_characters(list, built, { directory, ...quiet }),
    /different asset/,
  );
  assert.equal((await index()).length, 1);
});

test("an update replaces model and recipe together and keeps id, folder and history", async (t) => {
  const { directory, built, put, index } = await fixture(t);
  await import_characters(list, built, { directory, ...quiet });
  const read = async () => {
    const [item] = await index();
    const file = path.join(directory, item.record);
    return { folder: path.dirname(file), record: JSON.parse(await readFile(file, "utf8")) };
  };
  const before = (await read()).record;
  await put("one.obj", "v 0 0 0\nv 2 0 0\nv 0 1 0\nf 1 2 3\n");
  await put("genome.json", '{"ear.scale":1.2}');
  const [result] = await import_characters(list, built, {
    directory,
    update: "smaller ears",
    ...quiet,
  });
  assert.equal(result.updated, true);
  const { folder, record } = await read();
  assert.equal(record.id, before.id);
  assert.equal(record.folder_path, "docents");
  assert.ok(record.history.length > before.history.length);
  assert.ok(record.history.some((item) => /smaller ears/.test(item.description)));
  for (const source of record.sources) {
    const bytes = await readFile(path.join(folder, source.path));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), source.sha256);
  }
  assert.match(
    await readFile(path.join(folder, "source/files/genome.json"), "utf8"),
    /1\.2/,
  );
  assert.equal((await index()).length, 1);
});

test("refuses sources outside the directory and missing provenance", async (t) => {
  const { directory, built, index } = await fixture(t);
  await assert.rejects(
    import_characters(
      { assets: [{ name: "x", source: "../models" }] },
      built,
      { directory, ...quiet },
    ),
    /outside/,
  );
  await rm(path.join(built, "one", "fracto-provenance.json"));
  await assert.rejects(
    import_characters(list, built, { directory, ...quiet }),
    /missing/,
  );
  assert.equal((await index()).length, 0);
});
