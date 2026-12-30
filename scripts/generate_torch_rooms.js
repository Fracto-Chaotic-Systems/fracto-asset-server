// Writes the fixed parts of the torch rooms as areas of the library:
//
//   node scripts/generate_torch_rooms.js [--note "what changed"] [torch ...]
//
// Without numbers it makes again the rooms that are in the library already. Form and measures come
// from the plan layouts through the SDK (`game/TorchRoomShell.js`); here are only the materials and
// the file. Do not edit the GLBs: change the layout or this script and run it again. The same input
// gives the same bytes. A new room gets its record and its line in catalog.json; of a known one only
// what follows from the model is written, so names, notes and folder can be edited in the app.
//
// With them come the eight torches over the door: the library's own wall torch (`fire-torch`), in the
// size of the one a docent carries. Their fires are effects of the room, for whoever draws it.
//
// Materials: granite (`generate_torch_room_stone.py`), the same in every room, each block with its own
// piece of it, darkening with height to black; the carpet in the hue of the world, as on the docents'
// stage.
//
// Made by Claude Opus 5.6 (claude-opus-5-6), after the rooms Mike Hall laid out.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";
import FractoColors from "@fracto/sdk/FractoColors.js";
import { MASONRY } from "@fracto/sdk/game/TorchRoomMasonry.js";
import { torch_room_shell } from "@fracto/sdk/game/TorchRoomShell.js";
import { WORLD_LAYOUTS } from "@fracto/sdk/game/WorldLayouts.js";
import { read_glb, write_glb } from "../components/optimize_glb.js";
import { environment_catalog_directory } from "../environment/catalog.js";

export const TORCH_ROOM_FOLDER = "torch rooms";
const STONE = path.join(import.meta.dirname, "torch-room-stone");
const STONE_TILE = 4; // metres to one width of the granite
const FRAME_TILE = 2; // the same of the pale granite of the doorway
const TORCH = "ingredients/fire-torch"; // the wall torch: as large as the hand torch times
const TORCH_SCALE = 2.77; // this, so it is made that much smaller here
const RELIEF_TILES = 2; // how often its relief repeats in that
// Stone glints, but not where it is dark: a sheen does not fade with the colour, so high courses have
// less of it, and the highest, like the bed of the joints, none. `above`: the light left on a course.
const SHEEN = [
  { name: "stone", sheen: 1, above: 0.6 },
  { name: "stone, dim", sheen: 0.4, above: 0.15 },
  { name: "stone, dark", sheen: 0, above: -1 },
];
const NO_SHEEN = { KHR_materials_specular: { specularFactor: 0 } };
const CARPET_TILE = 1 / 3; // the same of the carpet (ui StageFloor.js)
const DARKENS_FROM = 3; // metres; above this the stone fades, to black at `dark_height`
const GENERATOR = "generate_torch_rooms.js";

const linear = (value) =>
  value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
const screen = (value) =>
  value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
/** Hue, saturation and lightness as the linear colour a glTF material wants. */
export function linear_colour(hue, saturation, lightness) {
  const reach = saturation * Math.min(lightness, 1 - lightness);
  return [0, 8, 4].map((n) => {
    const k = (n + hue / 30) % 12;
    return linear(lightness - reach * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  });
}

/** How much of the stone's light is left at a height: 1 near the floor, 0 in the dark. */
export function stone_light(y, dark_height) {
  const t = Math.min(
    1,
    Math.max(0, (y - DARKENS_FROM) / (dark_height - DARKENS_FROM)),
  );
  return 1 - t * t * (3 - 2 * t);
}

/** Fine tufts, as light and dark: a grey PNG. */
function tufts(size = 128) {
  const rows = Buffer.alloc(size * (size + 1));
  let seed = 7;
  for (let i = 0; i < size * size; i++) {
    seed = (seed * 16807) % 2147483647;
    rows[i + Math.floor(i / size) + 1] = Math.round(
      255 * screen((205 + (seed % 51)) / 255),
    );
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]),
      out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head[8] = 8; // bits; the rest 0: grey, no filter, no interlace
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", head),
    // Not compressed, so that every version of zlib gives the same bytes.
    chunk("IDAT", deflateSync(rows, { level: 0 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const read_granite = async () => ({
  colour: await readFile(path.join(STONE, "granite.jpg")),
  relief: await readFile(path.join(STONE, "granite_normal.jpg")),
  roughness: await readFile(path.join(STONE, "granite_roughness.jpg")),
  pale: await readFile(path.join(STONE, "pale_granite.jpg")),
});

/** The wall torch of the library: its model and its fires. */
async function read_torch(directory) {
  const folder = path.join(directory, TORCH),
    record = JSON.parse(await readFile(path.join(folder, "asset.json"), "utf8"));
  return {
    ...read_glb(await readFile(path.join(folder, record.runtime.path))),
    effects: record.effects,
  };
}

/** Turned about X, Y and Z of a torch on the wall: first by its tilt, then to face the centre. */
function on_wall([x, y, z], { turn, tilt }) {
  const [a, b] = [
    x * Math.cos(tilt) - y * Math.sin(tilt),
    x * Math.sin(tilt) + y * Math.cos(tilt),
  ];
  return [
    a * Math.cos(turn) + z * Math.sin(turn),
    b,
    z * Math.cos(turn) - a * Math.sin(turn),
  ];
}

const tidy = (value) => Math.round(value * 1e5) / 1e5;
/** The fires of the arc, as effects of the room: each torch's own, in the colour of its number. */
export function torch_fires(torches, effects) {
  return torches.flatMap((torch) =>
    effects.map((fire) => ({
      ...fire,
      cardinality: torch.number,
      anchor: on_wall(fire.anchor, torch).map((value, k) =>
        tidy(torch.position[k] + value / TORCH_SCALE),
      ),
      size: tidy(fire.size / TORCH_SCALE),
      width: tidy(fire.width / TORCH_SCALE),
      // Eight lights that cast shadows would draw the room dozens of times for each picture.
      shadows: false,
      light_offset: [
        ...on_wall([fire.light_offset[0], 0, fire.light_offset[2]], {
          ...torch,
          tilt: 0,
        }),
      ].map((value, k) =>
        tidy((k === 1 ? fire.light_offset[1] : value) / TORCH_SCALE),
      ),
    })),
  );
}

/** Adds the torch's model to a file being made, once, and a node for each place it hangs. */
function hang_torches({ json, view, torch, torches }) {
  const { json: from, binary } = torch,
    first = Object.fromEntries(
      ["accessors", "images", "textures", "materials", "meshes", "samplers"].map(
        (key) => [key, json[key].length],
      ),
    ),
    views = from.bufferViews.map(({ byteOffset = 0, byteLength, target }) =>
      view(binary.subarray(byteOffset, byteOffset + byteLength), target),
    ),
    texture = (info) => info && { ...info, index: info.index + first.textures };
  json.accessors.push(
    ...from.accessors.map((one) => ({
      ...one,
      bufferView: views[one.bufferView],
    })),
  );
  json.images.push(
    ...from.images.map((one) => ({ ...one, bufferView: views[one.bufferView] })),
  );
  json.samplers.push(...from.samplers);
  json.textures.push(
    ...from.textures.map((one) => ({
      source: one.source + first.images,
      sampler: (one.sampler ?? 0) + first.samplers,
    })),
  );
  json.materials.push(
    ...from.materials.map((one) => ({
      ...one,
      pbrMetallicRoughness: {
        ...one.pbrMetallicRoughness,
        baseColorTexture: texture(one.pbrMetallicRoughness.baseColorTexture),
        metallicRoughnessTexture: texture(
          one.pbrMetallicRoughness.metallicRoughnessTexture,
        ),
      },
      normalTexture: texture(one.normalTexture),
    })),
  );
  json.meshes.push(
    ...from.meshes.map(({ name, primitives }) => ({
      name,
      primitives: primitives.map((one) => ({
        attributes: Object.fromEntries(
          Object.entries(one.attributes).map(([key, index]) => [
            key,
            index + first.accessors,
          ]),
        ),
        indices: one.indices + first.accessors,
        material: one.material + first.materials,
      })),
    })),
  );
  const add = (node) => json.nodes.push(node) - 1;
  const hung = torches.map(({ number, position, turn, tilt }) => {
    const [sy, cy] = [Math.sin(turn / 2), Math.cos(turn / 2)],
      [sz, cz] = [Math.sin(tilt / 2), Math.cos(tilt / 2)];
    return add({
      name: `torch-${number}`,
      translation: position,
      rotation: [sy * sz, sy * cz, cy * sz, cy * cz], // tilt first, then turn
      scale: Array(3).fill(1 / TORCH_SCALE),
      children: from.meshes.map(({ name }, i) =>
        add({ name: `torch-${number} ${name}`, mesh: first.meshes + i }),
      ),
    });
  });
  return add({ name: "torches", children: hung });
}

const material_of = (part) =>
  part === "disk" || part === "carpet"
    ? part
    : part === "carpet-edge"
      ? "carpet edge"
      : part === "mortar"
        ? "mortar"
        : part === "frame"
          ? "frame stone"
          : part === "doorway"
            ? "dark"
            : "stone";

/** A part's triangles by material, [[name, indices]]: those of the wall by the light on their course. */
function by_sheen(part, { wall }) {
  if (part.name !== "wall") return [[material_of(part.name), part.indices]];
  const groups = SHEEN.map(({ name }) => [name, []]);
  for (let i = 0; i < part.indices.length; i += 3) {
    const corners = part.indices.slice(i, i + 3),
      low = Math.min(...corners.map((k) => part.positions[3 * k + 1])),
      course = Math.floor(low / MASONRY.course + 1e-6),
      left = stone_light((course + 0.5) * MASONRY.course, wall.dark_height);
    groups[SHEEN.findIndex(({ above }) => left > above)][1].push(...corners);
  }
  return groups.filter(([, indices]) => indices.length);
}

/** { bytes, size, triangles, effects } of one layout's room as a GLB. */
export function torch_room_glb(layout, granite, torch) {
  const { parts, measures } = torch_room_shell(layout),
    hue = FractoColors.pattern_hue(layout.world),
    chunks = [],
    bufferViews = [],
    accessors = [];
  let offset = 0;
  const view = (bytes, target) => {
    const padding = Buffer.alloc((4 - (offset % 4)) % 4);
    chunks.push(padding, bytes);
    offset += padding.length;
    bufferViews.push({
      buffer: 0,
      byteOffset: offset,
      byteLength: bytes.length,
      ...(target && { target }),
    });
    offset += bytes.length;
    return bufferViews.length - 1;
  };
  const numbers = (list, type, bounds) => {
    const array = Float32Array.from(list),
      width = { VEC2: 2, VEC3: 3 }[type],
      of = (choose) =>
        Array.from({ length: width }, (_, k) =>
          array.reduce(
            (best, value, i) => (i % width === k ? choose(best, value) : best),
            array[k],
          ),
        );
    accessors.push({
      bufferView: view(Buffer.from(array.buffer), 34962),
      componentType: 5126,
      count: array.length / width,
      type,
      ...(bounds && { min: of(Math.min), max: of(Math.max) }),
    });
    return accessors.length - 1;
  };
  /** Colours of the points as 16-bit numbers: 8 bits show as bands where the wall gets dark. */
  const colours = (list, points, light) => {
    const array = new Uint16Array(4 * points);
    for (let i = 0; i < points; i++) {
      for (let k = 0; k < 3; k++)
        array[4 * i + k] = Math.round(
          65535 * light(i) * (list ? list[3 * i + k] : 1),
        );
      array[4 * i + 3] = 65535;
    }
    accessors.push({
      bufferView: view(Buffer.from(array.buffer), 34962),
      componentType: 5123,
      normalized: true,
      count: points,
      type: "VEC4",
    });
    return accessors.length - 1;
  };
  const triangles = (list, points) => {
    const array =
      points < 65536 ? Uint16Array.from(list) : Uint32Array.from(list);
    accessors.push({
      bufferView: view(Buffer.from(array.buffer), 34963),
      componentType: points < 65536 ? 5123 : 5125,
      count: array.length,
      type: "SCALAR",
    });
    return accessors.length - 1;
  };

  const cloth = (colour) => ({
    pbrMetallicRoughness: {
      baseColorFactor: [...colour, 1],
      baseColorTexture: { index: 2 },
      metallicFactor: 0,
      roughnessFactor: 1,
    },
  });
  const relief_scale = {
    KHR_texture_transform: { scale: [RELIEF_TILES, RELIEF_TILES] },
  };
  const materials = [
    ...SHEEN.map(({ name, sheen }) => ({
      name,
      ...(sheen < 1 && {
        extensions: { KHR_materials_specular: { specularFactor: sheen } },
      }),
      pbrMetallicRoughness: {
        baseColorTexture: { index: 0 },
        metallicFactor: 0,
        roughnessFactor: 1,
        metallicRoughnessTexture: { index: 3, extensions: relief_scale },
      },
      normalTexture: { index: 1, extensions: relief_scale },
    })),
    {
      name: "mortar",
      extensions: NO_SHEEN,
      pbrMetallicRoughness: {
        baseColorFactor: [0.035, 0.032, 0.027, 1],
        metallicFactor: 0,
        roughnessFactor: 1,
      },
    },
    {
      name: "frame stone",
      pbrMetallicRoughness: {
        baseColorTexture: { index: 4 },
        metallicFactor: 0,
        roughnessFactor: 0.95,
        metallicRoughnessTexture: { index: 3 },
      },
      // Dressed, not hewn: the same relief, but shallow.
      normalTexture: { index: 1, scale: 0.45 },
    },
    {
      name: "dark",
      extensions: NO_SHEEN,
      pbrMetallicRoughness: {
        baseColorFactor: [0, 0, 0, 1],
        metallicFactor: 0,
        roughnessFactor: 1,
      },
    },
    { name: "carpet", ...cloth(linear_colour(hue, 0.62, 0.27)) },
    { name: "carpet edge", ...cloth(linear_colour(hue, 0.65, 0.12)) },
    {
      name: "disk",
      pbrMetallicRoughness: {
        baseColorFactor: [0.62, 0.64, 0.66, 1],
        metallicFactor: 0.12,
        roughnessFactor: 0.42,
      },
    },
  ];

  const meshes = parts.map((part) => {
    const points = part.positions.length / 3,
      tile = part.name.startsWith("carpet")
        ? CARPET_TILE
        : part.name === "frame"
          ? FRAME_TILE
          : STONE_TILE,
      light = (i) =>
        stone_light(part.positions[3 * i + 1], measures.wall.dark_height);
    const attributes = {
      POSITION: numbers(part.positions, "VEC3", true),
      NORMAL: numbers(part.normals, "VEC3"),
      TEXCOORD_0: numbers(
        part.uvs.map((value) => value / tile),
        "VEC2",
      ),
      ...((part.colors || part.name === "mortar") && {
        COLOR_0: colours(part.colors, points, light),
      }),
    };
    return {
      name: part.name,
      primitives: by_sheen(part, measures).map(([name, indices]) => ({
        attributes,
        indices: triangles(indices, points),
        material: materials.findIndex((one) => one.name === name),
      })),
    };
  });
  const pictures = [
    ["granite", { mimeType: "image/jpeg", bytes: granite.colour }],
    ["granite relief", { mimeType: "image/jpeg", bytes: granite.relief }],
    ["tufts", { mimeType: "image/png", bytes: tufts() }],
    [
      "granite roughness",
      { mimeType: "image/jpeg", bytes: granite.roughness },
    ],
    ["pale granite", { mimeType: "image/jpeg", bytes: granite.pale }],
  ].map(([name, { mimeType, bytes }]) => ({
    name,
    mimeType,
    bufferView: view(bytes),
  }));
  const room = `torch-room-${String(layout.world).padStart(2, "0")}`,
    json = {
      asset: { version: "2.0", generator: GENERATOR },
      extensionsUsed: ["KHR_materials_specular", "KHR_texture_transform"],
      scene: 0,
      scenes: [{ name: room, nodes: [] }],
      nodes: parts.map(({ name }, mesh) => ({ name, mesh })),
      meshes,
      materials,
      samplers: [
        { magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 },
      ],
      textures: pictures.map((_, source) => ({ source, sampler: 0 })),
      images: pictures,
      accessors,
      bufferViews,
    };
  const arc = hang_torches({ json, view, torch, torches: measures.torches });
  json.scenes[0].nodes.push(
    json.nodes.push({ name: room, children: [...parts.map((_, i) => i), arc] }) -
      1,
  );
  json.buffers = [{ byteLength: offset }];
  const count = (list, each) => list.reduce((sum, one) => sum + each(one), 0);
  const across = 2 * measures.wall.radius;
  return {
    bytes: write_glb(json, Buffer.concat(chunks)),
    size: [across, measures.wall.height, across].map(
      (metres) => Math.round(metres * 1000) / 1000,
    ),
    effects: torch_fires(measures.torches, torch.effects),
    // As drawn: the torch is in the file once, but hangs there eight times.
    triangles:
      count(parts, ({ indices }) => indices.length / 3) +
      measures.torches.length *
        count(torch.json.meshes, ({ primitives }) =>
          count(
            primitives,
            ({ indices }) => torch.json.accessors[indices].count / 3,
          ),
        ),
  };
}

function new_record(layout, id, date) {
  const { world, numbers, rooms } = layout,
    rings = layout.rings.map(({ number }) => number).join(", ");
  const name = `Torch room ${world}`;
  return {
    schema_version: 1,
    id,
    version: "1.0.0",
    name,
    description: `The fixed parts of every torch room of torch ${world} (numbers ${numbers.join(", ")}; ${rooms} rooms): floor and tiers of rough stone blocks in circles round the transport disk, carpet in the world's hue, and the wall of curved stone blocks with its doorway, open at the top and black from 10 m up. ${layout.rings.length === 1 ? "One ring of emblems" : `${layout.rings.length} rings of emblems`} (${rings}). The doorway has a frame of pale stone, and over it the arc of eight torches, 1 to 15, burning in the colours of their numbers. Pedestals, docents and emblems are not part of it. The door is at +X; positive i is at -Z.`,
    category: "environment",
    model_category: "area",
    tags: ["torch room", "docent", "area", "stone", "carpet"],
    parent_id: null,
    imported_on: date,
    import_fingerprint: null,
    attribution: {
      status: "verified",
      creator_name: "Fracto",
      creator_profile_url: null,
      source_url: null,
      license_name: "CC BY 4.0",
      license_file: null,
      credit_text: `"${name}" by Fracto, licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/).`,
      modification_conditions: null,
      redistribution_conditions: null,
      notes: `Fracto creation. Layout by Mike Hall; geometry generated by scripts/${GENERATOR} from the plan layouts (Claude Opus 5.6, claude-opus-5-6). Granite made by generate_torch_room_stone.py; no third-party parts.`,
    },
    sources: [],
    working_files: [],
    preview: null,
    runtime: null,
    history: [],
    construction: null,
    folder_path: TORCH_ROOM_FOLDER,
    deployment_todo: [
      {
        id: "authentic-texture",
        added: date,
        item: `The granite is generated, as that of the stone wall blocks. Replace scripts/torch-room-stone by an authentic one or accept it, then run scripts/${GENERATOR} again.`,
      },
    ],
    provenance: {
      origin: "fracto-original",
      declared_by: GENERATOR,
      declared_on: date,
      parts: [],
    },
  };
}

const text = (value) => `${JSON.stringify(value, null, 2)}\n`;
const read_or = async (file, otherwise) =>
  readFile(file).catch((error) => {
    if (error.code === "ENOENT") return otherwise;
    throw error;
  });

/** Writes the rooms of these torches; returns [{ id, status, bytes, triangles }]. */
export async function generate_torch_rooms(
  torches,
  { directory = environment_catalog_directory(), note, now = new Date() } = {},
) {
  const layouts = torches.map((torch) => {
    const layout = WORLD_LAYOUTS.find(({ world }) => world === torch);
    if (!layout) throw new Error(`There is no torch ${torch}`);
    return layout;
  });
  const granite = await read_granite(),
    torch = await read_torch(directory),
    index_file = path.join(directory, "catalog.json"),
    index = JSON.parse(await readFile(index_file, "utf8")),
    date = now.toISOString().slice(0, 10),
    results = [];
  let added = false;
  for (const layout of layouts) {
    const id = `torch-room-${String(layout.world).padStart(2, "0")}`,
      folder = path.join(directory, "environments", id),
      model = `runtime/${id}.glb`,
      made = torch_room_glb(layout, granite, torch),
      known = await read_or(path.join(folder, "asset.json"), null),
      before = await read_or(path.join(folder, model), null),
      record = known ? JSON.parse(known) : new_record(layout, id, date),
      same =
        known &&
        before?.equals(made.bytes) &&
        JSON.stringify(record.effects) === JSON.stringify(made.effects);
    if (!same) {
      if (known) {
        const [major, minor] = record.version.split(".").map(Number);
        record.version = `${major}.${minor + 1}.0`;
      }
      record.runtime = {
        path: model,
        format: "glb",
        status: "generated-awaiting-review",
        files: [model],
        units: "meters",
        source_scale: 1,
        scale_verified: true,
        texture_roles_verified: true,
      };
      record.effects = made.effects;
      record.construction = {
        schema_version: 1,
        kind: "model",
        source_units: "m",
        meters_per_unit: 1,
        dimensions_m: made.size,
        up_axis: "y",
        forward_axis: "x",
        ground_anchor_m: [0, 0, 0],
        footprint_m: [made.size[0], made.size[2]],
        texture_size_m: null,
        placement: "ground",
      };
      record.history.push({
        date,
        action: "generate",
        description:
          note ?? `Generated from the plan layout with ${GENERATOR}.`,
      });
      await mkdir(path.join(folder, "runtime"), { recursive: true });
      await writeFile(path.join(folder, model), made.bytes);
      await writeFile(path.join(folder, "asset.json"), text(record));
    }
    if (!index.assets.some((asset) => asset.id === id)) {
      index.assets.push({ id, record: `environments/${id}/asset.json` });
      added = true;
    }
    results.push({
      id,
      status: same ? "unchanged" : known ? "updated" : "created",
      bytes: made.bytes.length,
      triangles: made.triangles,
    });
  }
  if (added) await writeFile(index_file, text(index));
  return results;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const args = process.argv.slice(2),
    at = args.indexOf("--note"),
    note = at < 0 ? undefined : args.splice(at, 2)[1];
  let torches = args.map(Number);
  if (!torches.length) {
    const { assets } = JSON.parse(
      await readFile(
        path.join(environment_catalog_directory(), "catalog.json"),
        "utf8",
      ),
    );
    torches = assets.flatMap(({ id }) =>
      /^torch-room-\d\d$/.test(id) ? [Number(id.slice(-2))] : [],
    );
  }
  for (const { id, status, bytes, triangles } of await generate_torch_rooms(
    torches,
    { note },
  ))
    console.log(`${status} ${id}: ${triangles} triangles, ${bytes} bytes`);
}
