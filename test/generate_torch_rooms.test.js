import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { torch_room_shell } from "@fracto/sdk/game/TorchRoomShell.js";
import { WORLD_LAYOUTS } from "@fracto/sdk/game/WorldLayouts.js";
import { read_glb } from "../components/optimize_glb.js";
import { create_environment_catalog } from "../environment/catalog.js";
import {
  generate_torch_rooms,
  linear_colour,
  stone_light,
} from "../scripts/generate_torch_rooms.js";

const json_of = async (file) => JSON.parse(await readFile(file, "utf8"));

/** An empty library; removed after the test. */
async function library(t) {
  const directory = await mkdtemp(path.join(tmpdir(), "fracto-rooms-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(
    path.join(directory, "catalog.json"),
    JSON.stringify({ schema_version: 1, assets: [] }),
  );
  return directory;
}

test("rooms become areas in their folder, with the shell's parts and measures", async (t) => {
  const directory = await library(t);
  const made = await generate_torch_rooms([9, 5], { directory });
  assert.deepEqual(
    made.map(({ id, status }) => [id, status]),
    [
      ["torch-room-09", "created"],
      ["torch-room-05", "created"],
    ],
  );
  const listed = await create_environment_catalog({ directory }).list();
  assert.deepEqual(
    listed.assets.map(({ category, folder_path }) => [category, folder_path]),
    [
      ["area", "torch rooms"],
      ["area", "torch rooms"],
    ],
  );

  const file = path.join(
      directory,
      "environments/torch-room-05/runtime/torch-room-05.glb",
    ),
    { json, binary } = read_glb(await readFile(file)),
    { parts, measures } = torch_room_shell(
      WORLD_LAYOUTS.find(({ world }) => world === 5),
    );
  assert.deepEqual(
    json.meshes.map(({ name }) => name),
    parts.map(({ name }) => name),
  );
  json.meshes.forEach(({ primitives }, i) => {
    const [{ attributes }] = primitives,
      points = json.accessors[attributes.POSITION],
      { byteOffset } = json.bufferViews[points.bufferView];
    assert.equal(points.count, parts[i].positions.length / 3);
    assert.equal(
      primitives.reduce((sum, one) => sum + json.accessors[one.indices].count, 0),
      parts[i].indices.length,
    );
    // Stone loses its sheen on the way up into the dark.
    const sheens = primitives.map(
      ({ material }) =>
        json.materials[material].extensions?.KHR_materials_specular
          ?.specularFactor ?? 1,
    );
    if (parts[i].name === "wall") assert.deepEqual(sheens, [1, 0.4, 0]);
    for (const k of [0, 1, points.count * 3 - 1])
      assert.equal(
        binary.readFloatLE(byteOffset + 4 * k),
        Math.fround(parts[i].positions[k]),
      );
    for (let axis = 0; axis < 3; axis++) {
      const values = parts[i].positions.filter((_, k) => k % 3 === axis);
      assert.equal(points.min[axis], Math.fround(Math.min(...values)));
      assert.equal(points.max[axis], Math.fround(Math.max(...values)));
    }
  });
  for (const { bufferView } of json.accessors)
    assert.equal(json.bufferViews[bufferView].byteOffset % 4, 0);
  const { construction } = await json_of(
    path.join(directory, "environments/torch-room-05/asset.json"),
  );
  assert.ok(
    Math.abs(construction.dimensions_m[0] - 2 * measures.wall.radius) < 0.001,
  );
});

test("made again, a room keeps what was edited, and nothing is written without a change", async (t) => {
  const directory = await library(t),
    folder = path.join(directory, "environments/torch-room-09"),
    record_file = path.join(folder, "asset.json"),
    model = path.join(folder, "runtime/torch-room-09.glb");
  await generate_torch_rooms([9], { directory });
  const first = await json_of(record_file),
    bytes = await readFile(model);
  await writeFile(
    record_file,
    JSON.stringify({ ...first, name: "The ninth", folder_path: "elsewhere" }),
  );
  const [again] = await generate_torch_rooms([9], { directory });
  assert.equal(again.status, "unchanged");

  await writeFile(model, "an older room");
  const [updated] = await generate_torch_rooms([9], {
    directory,
    note: "A wider door.",
  });
  assert.equal(updated.status, "updated");
  assert.deepEqual(await readFile(model), bytes);
  const record = await json_of(record_file);
  assert.equal(record.name, "The ninth");
  assert.equal(record.folder_path, "elsewhere");
  assert.equal(record.version, "1.1.0");
  assert.equal(record.history.at(-1).description, "A wider door.");
  const { assets } = await json_of(path.join(directory, "catalog.json"));
  assert.equal(assets.length, 1);
});

test("a torch that does not exist writes nothing", async (t) => {
  const directory = await library(t);
  await assert.rejects(generate_torch_rooms([9, 4], { directory }), /torch 4/);
  const { assets } = await json_of(path.join(directory, "catalog.json"));
  assert.deepEqual(assets, []);
});

test("the stone is whole near the floor and black in the dark; colours are linear", () => {
  assert.equal(stone_light(0, 10), 1);
  assert.equal(stone_light(3, 10), 1);
  assert.ok(stone_light(6, 10) > stone_light(8, 10));
  assert.equal(stone_light(10, 10), 0);
  assert.equal(stone_light(12, 10), 0);
  assert.deepEqual(linear_colour(0, 1, 0.5), [1, 0, 0]);
  assert.deepEqual(linear_colour(120, 1, 0.5), [0, 1, 0]);
});
