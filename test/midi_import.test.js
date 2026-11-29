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
  // The channels route takes revision, programs and mix only.
  const channels = url.replace("midi/import", "song/midi/channels");
  for (const body of [{ revision: "x", mix: { 0: { volume: 1 } }, extra: 1 }, { revision: "x" }]) {
    const refused = await fetch(channels, {
      method: "POST",
      headers: { "content-type": "application/json", ...origin },
      body: JSON.stringify(body),
    });
    assert.equal(refused.status, 400);
    assert.deepEqual(await refused.json(), { error: "invalid_midi_edit" });
  }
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

test("an edit made elsewhere replaces the working copy with its description in the history", async (t) => {
  const { replace_midi_working_copy } = await import("../environment/midi_edit.js");
  const { set_channel_programs } = await import("@fracto/sdk/music/MidiProgramEdit.js");
  const directory = await library(t);
  const { id } = await import_midi_asset(directory, { file_name: "theRobotSong.mid", bytes: robot });
  const folder = path.join(directory, "midi", id);
  const store = create_environment_catalog({ directory });
  let view = await store.get(id);
  const edited = Buffer.from(set_channel_programs(new Uint8Array(robot), { 0: 18 }).bytes);
  for (const description of [undefined, "", " ", "x".repeat(2001), "line\u0001break"])
    await assert.rejects(
      async () =>
        replace_midi_working_copy(store, id, { revision: view.revision, bytes: edited, reason: "edit", description }),
      /invalid_midi_edit/,
    );
  await assert.rejects(
    async () =>
      replace_midi_working_copy(store, id, { revision: view.revision, bytes: robot, reason: "undo", description: "x" }),
    /invalid_midi_edit/,
  );
  view = await replace_midi_working_copy(store, id, {
    revision: view.revision,
    bytes: edited,
    reason: "edit",
    description: "Applied the arrangement's mix.",
  });
  const record = JSON.parse(await readFile(path.join(folder, "asset.json"), "utf8"));
  assert.equal(record.midi_working.modified, true);
  assert.deepEqual(record.midi.programs, [18]);
  assert.deepEqual(record.history.at(-1), {
    date: record.history.at(-1).date,
    action: "edit-working-copy",
    description: "Applied the arrangement's mix. The imported file is unchanged.",
  });
  assert.deepEqual(await readFile(path.join(folder, `working/${id}.mid`)), edited);
  assert.deepEqual(await readFile(path.join(folder, `files/${id}.mid`)), robot, "source unchanged");
});

test("instruments and mixer settings are written to the working copy as one edit", async (t) => {
  const { set_midi_channels } = await import("../environment/midi_edit.js");
  const { events_from_midi } = await import("@fracto/sdk/music/MidiEvents.js");
  const directory = await library(t);
  const { id } = await import_midi_asset(directory, { file_name: "theRobotSong.mid", bytes: robot });
  const folder = path.join(directory, "midi", id);
  const store = create_environment_catalog({ directory });
  let view = await store.get(id);
  for (const body of [{}, { programs: {} }, { mix: [] }, { mix: { 0: { volume: 2 } } }, { mix: { 0: { mute: true } } }])
    await assert.rejects(
      async () => set_midi_channels(store, id, { revision: view.revision, ...body }),
      /invalid_midi_edit/,
    );
  view = await set_midi_channels(store, id, {
    revision: view.revision,
    programs: { 0: 6 },
    mix: { 0: { volume: 0.5, pan: -0.25 } },
  });
  const record = JSON.parse(await readFile(path.join(folder, "asset.json"), "utf8"));
  assert.equal(record.history.filter((entry) => entry.action === "edit-working-copy").length, 1);
  assert.equal(
    record.history.at(-1).description,
    "Set instruments and mix in the working copy: channel 1 → GM 7, channel 1 volume -6.0 dB pan 0.25 left. The imported file is unchanged.",
  );
  const before = events_from_midi(new Uint8Array(robot));
  const after = events_from_midi(new Uint8Array(await readFile(path.join(folder, `working/${id}.mid`))));
  assert.deepEqual([...new Set(after.notes.map((n) => n.program))], [6]);
  after.notes.forEach((note, index) => {
    assert.ok(Math.abs(note.channel_gain / before.notes[index].channel_gain - 0.5) < 0.03);
    assert.ok(Math.abs(note.channel_pan - (before.notes[index].channel_pan - 0.25)) < 0.02);
  });
  assert.deepEqual(await readFile(path.join(folder, `files/${id}.mid`)), robot, "source unchanged");
  view = await set_midi_channels(store, id, { revision: view.revision, mix: { 0: { pan: 0.25 } } });
  const mixed = JSON.parse(await readFile(path.join(folder, "asset.json"), "utf8"));
  assert.match(mixed.history.at(-1).description, /^Set mix in the working copy: channel 1 pan 0.25 right\./);
});
