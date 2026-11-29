import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { import_midi_asset } from "../environment/midi_import.js";
import { create_environment_catalog } from "../environment/catalog.js";
import { create_environment_catalog_router } from "../environment/routes.js";

const robot = await readFile(new URL("../midi/theRobotSong.mid", import.meta.url));

async function library(t) {
  const directory = await mkdtemp(path.join(tmpdir(), "fracto-midi-import-"));
  t.after(async () => {
    assert.ok(path.basename(directory).startsWith("fracto-midi-import-"));
    await rm(directory, { recursive: true, force: true });
  });
  await writeFile(path.join(directory, "catalog.json"), JSON.stringify({ assets: [] }));
  return directory;
}

test("a MIDI file becomes a catalog record, kept unchanged and measured", async (t) => {
  const directory = await library(t);
  const result = await import_midi_asset(directory, {
    file_name: "theRobotSong.mid",
    bytes: robot,
    folder_path: "songs",
  });
  assert.deepEqual(result, { id: "therobotsong", duplicate: false });
  const record = JSON.parse(
    await readFile(path.join(directory, "midi/therobotsong/asset.json"), "utf8"),
  );
  assert.equal(record.model_category, "midi");
  assert.equal(record.folder_path, "songs");
  assert.equal(record.midi.notes, 477);
  assert.deepEqual(record.midi_text, [
    { kind: "track_name", track: 1, seconds: 0, text: "Piano" },
  ]);
  assert.equal(record.runtime.path, "working/therobotsong.mid");
  assert.equal(record.sources[0].path, "files/therobotsong.mid");
  assert.deepEqual(
    await readFile(path.join(directory, "midi/therobotsong/files/therobotsong.mid")),
    robot,
  );
  const index = JSON.parse(await readFile(path.join(directory, "catalog.json"), "utf8"));
  assert.deepEqual(index.assets, [
    { id: "therobotsong", record: "midi/therobotsong/asset.json" },
  ]);
  // The same file again is the existing record; a different file gets a new id.
  assert.deepEqual(
    await import_midi_asset(directory, { file_name: "copy.mid", bytes: robot }),
    { id: "therobotsong", duplicate: true },
  );
  const changed = Buffer.from(robot);
  changed[changed.length - 5] ^= 1;
  const second = await import_midi_asset(directory, {
    file_name: "theRobotSong.midi",
    bytes: changed,
  }).catch((error) => error);
  assert.ok(
    second.id === "therobotsong-2" || second.message === "invalid_midi",
    "a changed file is a new record (or rejected if the change breaks it)",
  );
  const store = create_environment_catalog({ directory });
  const listed = (await store.list("midi")).assets.find((a) => a.id === "therobotsong");
  assert.equal(listed.midi.notes, 477);
  assert.equal(listed.midi_text[0].text, "Piano");
  assert.deepEqual(listed.midi_warnings, []);
  assert.equal(listed.midi_file_name, "theRobotSong.mid");
  assert.equal(record.sources[0].original_name, "theRobotSong.mid");
  assert.deepEqual(record.midi_warnings, []);
  assert.equal(listed.media, null);
});

test("names and bytes that are not MIDI are refused before anything is written", async (t) => {
  const directory = await library(t);
  for (const [upload, code] of [
    [{ file_name: "song.txt", bytes: robot }, /invalid_midi_name/],
    [{ file_name: "../x.mid", bytes: robot }, /invalid_midi_name/],
    [{ file_name: "song.mid", bytes: Buffer.from("not midi") }, /invalid_midi/],
    [{ file_name: "song.mid", bytes: Buffer.alloc(0) }, /invalid_midi/],
  ])
    await assert.rejects(import_midi_asset(directory, upload), code);
  const index = JSON.parse(await readFile(path.join(directory, "catalog.json"), "utf8"));
  assert.deepEqual(index.assets, []);
});

test("the import route takes raw bytes with the file name and folder in the query", async (t) => {
  const calls = [];
  const app = express();
  app.use(
    "/environment-catalog",
    create_environment_catalog_router({
      store: { get: async () => ({}) },
      authorize: (req, res, next) => next(),
      midi_importer: async (upload) => {
        calls.push(upload);
        return { id: "song", duplicate: false };
      },
    }),
  );
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/environment-catalog/midi/import`;
  const origin = { origin: `http://localhost:${process.env.FRACTO_UI_PORT || 3006}` };
  const response = await fetch(`${url}?file_name=song.mid&folder_path=songs`, {
    method: "POST",
    headers: { "content-type": "audio/midi", ...origin },
    body: robot,
  });
  assert.deepEqual(await response.json(), { id: "song", duplicate: false });
  assert.equal(calls[0].file_name, "song.mid");
  assert.equal(calls[0].folder_path, "songs");
  assert.deepEqual(calls[0].bytes, robot);
  assert.equal(
    (await fetch(`${url}?file_name=song.mid&extra=1`, { method: "POST", headers: origin, body: robot })).status,
    400,
  );
});

test("edits change only the working copy; undo writes back its exact earlier content", async (t) => {
  const { set_midi_programs, replace_midi_working_copy } = await import(
    "../environment/midi_edit.js"
  );
  const directory = await library(t);
  const { id } = await import_midi_asset(directory, {
    file_name: "theRobotSong.mid",
    bytes: robot,
  });
  const folder = path.join(directory, "midi", id);
  const store = create_environment_catalog({ directory });
  let view = await store.get(id);
  const imported = JSON.parse(await readFile(path.join(folder, "asset.json"), "utf8"));
  assert.equal(imported.runtime.path, `working/${id}.mid`);
  assert.deepEqual(imported.runtime.files, [`working/${id}.mid`, `files/${id}.mid`]);
  assert.deepEqual(imported.midi_working.modified, false);
  assert.deepEqual(await readFile(path.join(folder, `working/${id}.mid`)), robot);

  view = await set_midi_programs(store, id, {
    revision: view.revision,
    programs: { 0: 6 },
  });
  const edited = JSON.parse(await readFile(path.join(folder, "asset.json"), "utf8"));
  assert.deepEqual(edited.midi.programs, [6]);
  assert.equal(edited.midi_working.modified, true);
  assert.equal(edited.history.at(-1).action, "edit-working-copy");
  assert.match(edited.history.at(-1).description, /channel 1 → GM 7/);
  assert.deepEqual(await readFile(path.join(folder, `files/${id}.mid`)), robot, "source unchanged");
  assert.notDeepEqual(await readFile(path.join(folder, `working/${id}.mid`)), robot);
  const listed = (await store.list("midi")).assets.find((a) => a.id === id);
  assert.deepEqual(listed.midi_source, {
    path: `files/${id}.mid`,
    modified: true,
    working_sha256: edited.midi_working.sha256,
  });
  assert.equal(listed.model, `working/${id}.mid`);

  await assert.rejects(
    set_midi_programs(store, id, { revision: "a".repeat(64), programs: { 0: 1 } }),
    /file_conflict/,
  );
  await assert.rejects(
    set_midi_programs(store, id, { revision: view.revision, programs: { 9: 1 } }),
    /invalid_midi_edit/,
  );
  view = await replace_midi_working_copy(store, id, {
    revision: view.revision,
    bytes: robot,
    reason: "undo",
  });
  const restored = JSON.parse(await readFile(path.join(folder, "asset.json"), "utf8"));
  assert.equal(restored.midi_working.modified, false);
  assert.deepEqual(restored.midi.programs, [0]);
  assert.match(restored.history.at(-1).description, /^Undid an edit/);
  await assert.rejects(
    replace_midi_working_copy(store, id, {
      revision: view.revision,
      bytes: Buffer.from("not midi"),
      reason: "undo",
    }),
    /invalid_midi_edit/,
  );
  assert.deepEqual(await readFile(path.join(folder, `working/${id}.mid`)), robot);
});
