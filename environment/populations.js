/**
 * Character populations: many individuals of one species, assembled in the game from
 * a shared kit (ADR-0027). Under populations/<species>/:
 *
 *   population.json  who there is: a genome for every place (generated, never edited here)
 *   edits.json       what a reviewer changed: genes, a verdict and a note per individual
 *   kit/             the species' shared body, genes and textures (built in Blender)
 *   movements/       one small file per movement, shared by all
 *   poses/           hands.json: shapes of the hand made in the app, such as letters (ADR-0041)
 *   scripts/         movements and other scripts in a row, to be played as one (ADR-0031)
 */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";

const SPECIES = /^[a-z][a-z0-9-]{0,31}$/;
const INDIVIDUAL = /^[A-Za-z][A-Za-z0-9-]{0,63}$/; // a docent has the code of its room: W5-N2b
const FILE = /^[A-Za-z][A-Za-z0-9_-]{0,63}\.(json|bin|jpg|png)$/;
const FOLDERS = ["kit", "movements", "scripts"];
export const VERDICTS = ["approved", "revise"];
const MAX_NOTE = 2000;
const EDITS_SCHEMA = "fracto-population-edits/1";
const HANDS_SCHEMA = "fracto-hand-shapes/1";
const HAND = /^[A-Za-z][A-Za-z0-9_]{0,31}$/; // the name of a shape: a letter, or a word
const DIGITS = ["thumb", "index", "middle", "ring", "pinky"];

const fail = (message, status = 400) => {
  throw Object.assign(new Error(message), { status });
};
const read_json = async (file) => JSON.parse(await readFile(file, "utf8"));
const revision_of = (edit) =>
  edit
    ? createHash("sha256").update(JSON.stringify(edit)).digest("hex").slice(0, 16)
    : "none";

export const populations_directory = () =>
  process.env.FRACTO_POPULATIONS_DIRECTORY ||
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
    "populations",
  );

/** Checks a reviewer's genes against what the kit says each gene can be. */
export function validate_genes(genes, known) {
  if (!genes || typeof genes !== "object" || Array.isArray(genes))
    fail("invalid_population_edit");
  const out = {};
  for (const [name, value] of Object.entries(genes)) {
    const gene = known.get(name);
    if (!gene) fail("invalid_population_edit");
    if (gene.choices) {
      if (!gene.choices.includes(value)) fail("invalid_population_edit");
    } else if (
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      value < gene.range[0] - 1e-6 ||
      value > gene.range[1] + 1e-6
    )
      fail("invalid_population_edit");
    out[name] = value;
  }
  return out;
}

const only = (value, keys) =>
  value &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  Object.keys(value).length === keys.length &&
  keys.every((key) => Object.hasOwn(value, key));
const angles = (value, count = 3) => {
  if (
    !Array.isArray(value) ||
    value.length !== count ||
    !value.every((x) => Number.isFinite(x) && Math.abs(x) <= 180)
  )
    fail("invalid_population_edit");
  return value.map((x) => Math.round(x * 10) / 10 || 0);
};
const MAX_POSITIONS = 16;
const MAX_SECONDS = 10;
/** Where wrist and arm go in a letter that moves, one position after the other. */
function validate_motion(motion) {
  if (
    !only(motion, ["finger", "positions"]) ||
    !DIGITS.includes(motion.finger) ||
    !Array.isArray(motion.positions) ||
    !motion.positions.length ||
    motion.positions.length > MAX_POSITIONS
  )
    fail("invalid_population_edit");
  let before = 0;
  const positions = motion.positions.map((each) => {
    if (
      !only(each, ["at", "wrist", "arm", "stop"]) ||
      typeof each.stop !== "boolean" ||
      !Number.isFinite(each.at)
    )
      fail("invalid_population_edit");
    const at = Math.round(each.at * 100) / 100;
    if (at <= before || at > MAX_SECONDS) fail("invalid_population_edit");
    before = at;
    return {
      at,
      wrist: angles(each.wrist),
      arm: angles(each.arm),
      stop: each.stop,
    };
  });
  return { finger: motion.finger, positions };
}
/**
 * A shape of the hand: degrees from rest, of the wrist and of the three joints of every finger; in tenths. `arm`: only if the
 * hand is not in its usual place, centimetres [out, up, ahead]; `motion`: only of what moves.
 */
export function validate_hand(shape) {
  const moves = shape?.motion !== undefined,
    lifted = shape?.arm !== undefined;
  if (
    !only(shape, [
      "wrist",
      "fingers",
      ...(lifted ? ["arm"] : []),
      ...(moves ? ["motion"] : []),
    ]) ||
    !only(shape.fingers, DIGITS)
  )
    fail("invalid_population_edit");
  return {
    wrist: angles(shape.wrist),
    ...(lifted ? { arm: angles(shape.arm) } : {}),
    fingers: Object.fromEntries(
      DIGITS.map((name) => {
        const joints = shape.fingers[name];
        if (!Array.isArray(joints) || joints.length !== 3)
          fail("invalid_population_edit");
        return [name, joints.map((joint) => angles(joint))];
      }),
    ),
    ...(moves ? { motion: validate_motion(shape.motion) } : {}),
  };
}

export function create_population_store({
  directory = populations_directory(),
  now = () => new Date(),
} = {}) {
  let queue = Promise.resolve();
  const folder = (species) => {
    if (!SPECIES.test(species ?? "")) fail("population_not_found", 404);
    return path.join(directory, species);
  };
  const read = async (species, name) => {
    try {
      return await read_json(path.join(folder(species), name));
    } catch (error) {
      if (error.code === "ENOENT") fail("population_not_found", 404);
      throw error;
    }
  };
  const read_edits = async (species) => {
    try {
      const edits = await read_json(path.join(folder(species), "edits.json"));
      if (edits.schema !== EDITS_SCHEMA) throw new Error("edits_schema");
      return edits;
    } catch (error) {
      if (error.code === "ENOENT")
        return { schema: EDITS_SCHEMA, species, individuals: {} };
      throw error;
    }
  };
  const read_hands = async (species) => {
    try {
      const hands = await read_json(
        path.join(folder(species), "poses", "hands.json"),
      );
      if (hands.schema !== HANDS_SCHEMA) throw new Error("hands_schema");
      return hands;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      await read(species, "population.json"); // there is such a species
      return { schema: HANDS_SCHEMA, species, credits: [], shapes: {} };
    }
  };
  /** One change after the other, so that none is lost. */
  const in_turn = (run) => {
    const result = queue.then(run, run);
    queue = result.catch(() => {});
    return result;
  };
  const write = async (target, value) => {
    const stage = `${target}.${randomUUID()}.tmp`;
    await writeFile(stage, `${JSON.stringify(value, null, 1)}\n`, "utf8");
    await rename(stage, target);
  };
  const hand_with_revision = (hand) =>
    hand && { ...hand, revision: revision_of(hand) };
  const with_revision = (edit) => ({
    genes: {},
    verdict: null,
    note: "",
    ...edit,
    revision: revision_of(edit),
  });
  return {
    async get(species) {
      const population = await read(species, "population.json"),
        edits = await read_edits(species);
      return {
        ...population,
        edits: Object.fromEntries(
          Object.entries(edits.individuals).map(([id, edit]) => [
            id,
            with_revision(edit),
          ]),
        ),
      };
    },
    file(species, kind, name) {
      if (!FOLDERS.includes(kind) || !FILE.test(name ?? ""))
        fail("population_not_found", 404);
      return path.join(folder(species), kind, name);
    },
    /** Saves one individual's review. An individual back at its own genes, with no verdict or note, is forgotten. */
    edit(species, id, body) {
      return in_turn(async () => {
        if (
          !INDIVIDUAL.test(id ?? "") ||
          !body ||
          typeof body !== "object" ||
          Object.keys(body).some(
            (key) => !["revision", "genes", "verdict", "note"].includes(key),
          )
        )
          fail("invalid_population_edit");
        const population = await read(species, "population.json");
        if (!population.individuals.some((item) => item.id === id))
          fail("population_not_found", 404);
        const edits = await read_edits(species),
          was = edits.individuals[id];
        if (body.revision !== revision_of(was)) fail("file_conflict", 409);
        const kit = await read(species, "kit/kit.json");
        const genes = validate_genes(
          body.genes ?? was?.genes ?? {},
          new Map(kit.genes.map((gene) => [gene.name, gene])),
        );
        const verdict = body.verdict === undefined ? was?.verdict : body.verdict,
          note = body.note === undefined ? was?.note : body.note;
        if (verdict && !VERDICTS.includes(verdict))
          fail("invalid_population_edit");
        if (note && (typeof note !== "string" || note.length > MAX_NOTE))
          fail("invalid_population_edit");
        const next = {
          ...(Object.keys(genes).length ? { genes } : {}),
          ...(verdict ? { verdict } : {}),
          ...(note?.trim() ? { note: note.trim() } : {}),
        };
        if (Object.keys(next).length)
          edits.individuals[id] = {
            ...next,
            changed_on: now().toISOString().slice(0, 10),
          };
        else delete edits.individuals[id];
        edits.individuals = Object.fromEntries(
          Object.entries(edits.individuals).sort(([a], [b]) =>
            a < b ? -1 : 1,
          ),
        );
        await write(path.join(folder(species), "edits.json"), edits);
        return { id, edit: with_revision(edits.individuals[id]) };
      });
    },
    /** The shapes of the hand that were made in the app, by name, each with its revision. */
    async hands(species) {
      const { shapes } = await read_hands(species);
      return {
        shapes: Object.fromEntries(
          Object.entries(shapes).map(([name, hand]) => [
            name,
            hand_with_revision(hand),
          ]),
        ),
      };
    },
    /** Saves one shape of the hand: { revision, shape }. Without a shape it is forgotten. */
    save_hand(species, name, body) {
      return in_turn(async () => {
        if (!HAND.test(name ?? "") || !only(body, ["revision", "shape"]))
          fail("invalid_population_edit");
        const shape = body.shape === null ? null : validate_hand(body.shape),
          hands = await read_hands(species),
          was = Object.hasOwn(hands.shapes, name) ? hands.shapes[name] : null;
        if (body.revision !== revision_of(was)) fail("file_conflict", 409);
        const { [name]: _, ...others } = hands.shapes;
        const next = shape && {
          ...shape,
          changed_on: now().toISOString().slice(0, 10),
        };
        const shapes = Object.fromEntries(
          Object.entries(next ? { ...others, [name]: next } : others).sort(
            ([a], [b]) => (a < b ? -1 : 1),
          ),
        );
        await mkdir(path.join(folder(species), "poses"), { recursive: true });
        await write(path.join(folder(species), "poses", "hands.json"), {
          ...hands,
          shapes,
        });
        return { name, hand: hand_with_revision(next) };
      });
    },
  };
}

const KNOWN = [
  "population_not_found",
  "invalid_population_edit",
  "file_conflict",
];

/** Mounted inside the environment catalog's router, behind its origin and sign-in checks. */
export function create_population_router(store = create_population_store()) {
  const router = express.Router();
  const respond = (operation) => async (req, res) => {
    try {
      res.json(await operation(req));
    } catch (error) {
      const known = KNOWN.includes(error.message);
      res
        .status(known ? error.status || 400 : 503)
        .json({ error: known ? error.message : "population_unavailable" });
    }
  };
  router.get(
    "/:species",
    respond((req) => store.get(req.params.species)),
  );
  router.get("/:species/:kind/:file", (req, res) => {
    let file;
    try {
      file = store.file(req.params.species, req.params.kind, req.params.file);
    } catch {
      return res.status(404).json({ error: "population_not_found" });
    }
    // Large and rarely changed: the browser keeps it and asks whether it is current.
    res.sendFile(
      file,
      {
        cacheControl: false,
        headers: {
          "Cache-Control": "private, no-cache",
          "X-Content-Type-Options": "nosniff",
        },
      },
      (error) => {
        if (error && !res.headersSent)
          res.status(404).json({ error: "population_not_found" });
      },
    );
  });
  router.patch(
    "/:species/individuals/:id",
    express.json({ limit: "64kb", strict: true }),
    respond((req) => store.edit(req.params.species, req.params.id, req.body)),
  );
  router.get(
    "/:species/hands",
    respond((req) => store.hands(req.params.species)),
  );
  router.patch(
    "/:species/hands/:name",
    express.json({ limit: "16kb", strict: true }),
    respond((req) =>
      store.save_hand(req.params.species, req.params.name, req.body),
    ),
  );
  router.use((error, req, res, next) =>
    error
      ? res.status(400).json({ error: "invalid_population_edit" })
      : next(),
  );
  return router;
}
