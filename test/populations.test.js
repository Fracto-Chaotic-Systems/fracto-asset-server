import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import {
  access,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { create_environment_catalog } from "../environment/catalog.js";
import {
  create_population_router,
  create_population_store,
  validate_hand,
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

const HAND = {
  wrist: [0, 0, 0],
  fingers: Object.fromEntries(
    ["thumb", "index", "middle", "ring", "pinky"].map((name) => [
      name,
      [
        [10.04, -3, 0],
        [50, 0, 0],
        [20, 0, 0],
      ],
    ]),
  ),
};

test("shapes of the hand are saved by name, and nobody's work is written over", async (t) => {
  const { store, folder } = await sample(t);
  assert.deepEqual(await store.hands("docent"), { shapes: {} });
  const [m, b] = await Promise.all([
    store.save_hand("docent", "M", { revision: "none", shape: HAND }),
    store.save_hand("docent", "B", { revision: "none", shape: HAND }),
  ]);
  assert.equal(m.hand.changed_on, "2026-12-24");
  assert.deepEqual(m.hand.fingers.thumb[0], [10, -3, 0]);
  const { shapes } = await store.hands("docent");
  assert.deepEqual(Object.keys(shapes), ["B", "M"]);
  assert.equal(shapes.B.revision, b.hand.revision);
  await assert.rejects(
    store.save_hand("docent", "M", { revision: "none", shape: HAND }),
    /file_conflict/,
  );
  await store.save_hand("docent", "M", {
    revision: m.hand.revision,
    shape: null,
  });
  assert.deepEqual(Object.keys((await store.hands("docent")).shapes), ["B"]);
  assert.deepEqual(await readdir(path.join(folder, "poses")), ["hands.json"]);
});

test("what is not a shape of the hand is refused", async (t) => {
  const { store } = await sample(t);
  const { thumb, ...four } = HAND.fingers;
  for (const shape of [
    {},
    [],
    { ...HAND, note: "x" },
    { ...HAND, wrist: [0, 0] },
    { ...HAND, wrist: [0, 0, 200] },
    { ...HAND, wrist: [0, 0, "1"] },
    { ...HAND, fingers: four },
    { ...HAND, fingers: { ...four, thumb: thumb.slice(1) } },
  ])
    await assert.rejects(
      store.save_hand("docent", "M", { revision: "none", shape }),
      /invalid_population_edit/,
    );
  for (const name of ["../M", "", "1"])
    await assert.rejects(
      store.save_hand("docent", name, { revision: "none", shape: HAND }),
      /invalid_population_edit/,
    );
  await assert.rejects(store.hands("nobody"), /population_not_found/);
});

test("a letter can have its arm held otherwise", async (t) => {
  const { store } = await sample(t);
  const { hand } = await store.save_hand("docent", "G", {
    revision: "none",
    shape: { ...HAND, arm: [-5.04, 2, 8] },
  });
  assert.deepEqual(hand.arm, [-5, 2, 8]);
  for (const arm of [null, [1, 2], [0, 0, 200], "out"])
    await assert.rejects(
      store.save_hand("docent", "H", {
        revision: "none",
        shape: { ...HAND, arm },
      }),
      /invalid_population_edit/,
    );
});

test("a letter can move: positions one after the other", async (t) => {
  const { store } = await sample(t);
  const place = (at) => ({ at, wrist: [10, 0, 0], arm: [-5, 0, 1], stop: false }),
    motion = { finger: "pinky", positions: [place(0.204), place(0.5)] };
  const { hand } = await store.save_hand("docent", "J", {
    revision: "none",
    shape: { ...HAND, motion },
  });
  assert.equal(hand.motion.positions[0].at, 0.2);
  const refused = [
    null,
    { ...motion, finger: "nose" },
    { ...motion, positions: [] },
    { ...motion, positions: [place(0)] },
    { ...motion, positions: [place(0.5), place(0.5)] },
    { ...motion, positions: [place(11)] },
    { ...motion, positions: [{ ...place(1), arm: [0, 0] }] },
    { ...motion, positions: [{ ...place(1), stop: "yes" }] },
    { ...motion, positions: Array.from({ length: 17 }, (_, i) => place(i / 2 + 1)) },
  ];
  for (const wrong of refused)
    await assert.rejects(
      store.save_hand("docent", "Z", {
        revision: "none",
        shape: { ...HAND, motion: wrong },
      }),
      /invalid_population_edit/,
    );
});

test("the letters of the docents are shapes of the hand", async () => {
  const { schema, credits, shapes } = JSON.parse(
    await readFile(
      new URL("../populations/docent/poses/hands.json", import.meta.url),
      "utf8",
    ),
  );
  assert.equal(schema, "fracto-hand-shapes/1");
  assert.ok(credits.length);
  for (const { changed_on, ...shape } of Object.values(shapes)) {
    assert.match(changed_on, /^\d{4}-\d\d-\d\d$/);
    assert.deepEqual(validate_hand(shape), shape);
  }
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
  assert.deepEqual(await (await get("docent/hands")).json(), { shapes: {} });
  const sent = await fetch(
    `http://127.0.0.1:${server.address().port}/populations/docent/hands/A`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ revision: "none", shape: HAND }),
    },
  );
  assert.equal(sent.status, 200);
  assert.equal((await sent.json()).name, "A");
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

test("every movement listed is there, and the eyes go every way", async () => {
  const folder = new URL("../populations/docent/movements/", import.meta.url),
    read = async (file) =>
      JSON.parse(await readFile(new URL(file, folder), "utf8"));
  const { movements, groups } = await read("index.json");
  // sorted for the page: each in one group
  assert.deepEqual(
    groups.flatMap((group) => group.movements).sort(),
    [...movements].sort(),
  );
  assert.ok(groups.some(({ title }) => title === "Eyes"));
  for (const name of movements) assert.equal((await read(`${name}.json`)).name, name);
  // where the thing is that both eyes look at: degrees to the docent's left and up
  const eyes = async (name) =>
    (await read(`${name}.json`)).rules.find(({ rule }) => rule === "eyes_on");
  for (const [name, axis, sign] of [
    ["look_left", 0, 1],
    ["look_right", 0, -1],
    ["look_up", 1, 1],
    ["look_down", 1, -1],
  ]) {
    const { path, distance } = await eyes(name);
    assert.equal(distance, 5);
    assert.ok(path[40][axis] * sign > 10, name);
    assert.equal(path[40][1 - axis], 0);
    assert.deepEqual([path[0], path.at(-1)], [[0, 0], [0, 0]]);
  }
  const { near } = await eyes("cross_eyed");
  assert.deepEqual([near[0], near[40], near.at(-1)], [0, 1, 0]);
  // a roll goes up and round by one side only
  const { path } = await eyes("eye_roll");
  const roll = path.slice(0, 48);
  assert.ok(roll.every(([left, up]) => left <= 0 && up >= 0));
  assert.deepEqual(path.at(-1), [0, 0]);
});

test("as its eyes shut after the roll, the head shakes, small and quick", async () => {
  const { turns, values, fps } = JSON.parse(
      await readFile(
        new URL(
          "../populations/docent/movements/eye_roll.json",
          import.meta.url,
        ),
        "utf8",
      ),
    ),
    numbers = (text) => {
      const data = Buffer.from(text, "base64");
      return Array.from({ length: data.length / 2 }, (_, i) =>
        data.readInt16LE(i * 2),
      );
    },
    shut = numbers(values.eyeBlinkLeft).findIndex((x) => x > 9000),
    // the joints of neck and head turn about their own length, which is y
    turned = ["neck_01", "head"].map((name) => {
      const list = numbers(turns[name]);
      return Array.from(
        { length: list.length / 4 },
        (_, f) =>
          (2 * Math.asin(list[f * 4 + 1] / 32767) * 180) / Math.PI,
      );
    }),
    sides = turned[0].map((x, f) => x + turned[1][f]),
    first = sides.findIndex((x) => Math.abs(x) > 0.2),
    crossings = sides.flatMap((x, f) =>
      x * (sides[f + 1] ?? 0) < 0 || (f > first && x === 0 && sides[f - 1])
        ? [f]
        : [],
    );
  assert.ok(first >= shut && first <= shut + 4, `${first} after ${shut}`);
  assert.ok(Math.max(...sides.map(Math.abs)) < 4, "small");
  assert.ok(crossings.length >= 4 && crossings.length <= 6);
  assert.ok((crossings[3] - crossings[0]) / 3 < fps * 0.15, "quick");
  const most = (list) => Math.max(...list.map(Math.abs));
  assert.ok(most(sides.slice(first + 12)) < most(sides) / 4, "dies away");
  assert.ok(Math.abs(sides.at(-1)) < 0.01);
});

test("in the eye roll the ears go slowly back, and quickly home as the head shakes", async () => {
  const read = async (name) =>
      JSON.parse(
        await readFile(
          new URL(
            `../populations/docent/movements/${name}.json`,
            import.meta.url,
          ),
          "utf8",
        ),
      ),
    // how far a joint has turned, in degrees, frame by frame
    turned = ({ turns }, joint) => {
      const data = Buffer.from(turns[joint], "base64");
      return Array.from({ length: data.length / 8 }, (_, f) => {
        const [x, y, z] = [0, 2, 4].map((k) => data.readInt16LE(f * 8 + k));
        return (2 * Math.asin(Math.hypot(x, y, z) / 32767) * 180) / Math.PI;
      });
    },
    roll = await read("eye_roll"),
    withdraw = await read("withdraw");
  for (const joint of ["ear_01_l", "ear_01_r"]) {
    const ear = turned(roll, joint),
      most = Math.max(...ear),
      back = ear.indexOf(most);
    assert.ok(
      Math.abs(most - turned(withdraw, joint)[withdraw.hold[0]]) < 0.2,
      joint,
    );
    // one motion there, without a wiggle, and one home
    ear.forEach((x, f) => {
      if (f && f <= back) assert.ok(x >= ear[f - 1] - 0.02, `${joint} ${f}`);
      if (f > back) assert.ok(x <= ear[f - 1] + 0.02, `${joint} ${f}`);
    });
    const home = ear.findIndex((x, f) => f > back && x < 0.1),
      begins = ear.findIndex((x) => x > 0.1);
    assert.ok(home - back < (back - begins) / 3, "quickly");
    assert.equal(Math.round(ear.at(-1)), 0);
  }
});

test("walking and running go round without a jump, on the carpet", async () => {
  const read = async (name) =>
      JSON.parse(
        await readFile(
          new URL(
            `../populations/docent/movements/${name}.json`,
            import.meta.url,
          ),
          "utf8",
        ),
      ),
    numbers = (text) => {
      const data = Buffer.from(text, "base64");
      return Array.from({ length: data.length / 2 }, (_, i) =>
        data.readInt16LE(i * 2),
      );
    },
    walk = await read("walk"),
    run = await read("run");
  for (const doc of [walk, run]) {
    assert.equal(doc.cycle, true);
    // the middle of the carpet, where the hop lands, and along it
    assert.deepEqual(doc.stage, { at: [0, -0.975, -0.1], turn: 90 });
    assert.ok(!("Root" in doc.places), "it does not travel");
    for (const [joint, text] of Object.entries(doc.turns)) {
      const list = numbers(text);
      if (list.length === 4) continue;
      assert.equal(list.length, doc.frames * 4, joint);
      assert.deepEqual(list.slice(0, 4), list.slice(-4), joint);
      for (let i = 4; i < list.length; i++) {
        const step = Math.abs(list[i] - list[i - 4]) / 32767;
        assert.ok(step < 0.3, `${doc.name} ${joint} ${step}`);
      }
    }
  }
  const high = ({ rules }) =>
    rules.find(({ rule }) => rule === "soles_on_floor").high;
  assert.ok(high(walk).every((x) => x === 0), "one foot is always down");
  assert.ok(high(run).some((x) => x > 0.01), "both are in the air");
  assert.ok(run.pace > 2 * walk.pace);
});

test("in contrapposto one leg carries, and shoulders and hips tilt against each other", async () => {
  const folder = new URL("../populations/docent/", import.meta.url),
    read = async (file) =>
      JSON.parse(await readFile(new URL(file, folder), "utf8")),
    doc = await read("movements/contrapposto.json"),
    { skeleton } = await read("kit/kit.json"),
    { under } = await read("movements/index.json");
  assert.ok(under.includes("contrapposto"), "gestures can lie on it");
  const times = ([ax, ay, az, aw], [bx, by, bz, bw]) => [
      aw * bx + ax * bw + ay * bz - az * by,
      aw * by - ax * bz + ay * bw + az * bx,
      aw * bz + ax * by - ay * bx + az * bw,
      aw * bw - ax * bx - ay * by - az * bz,
    ],
    back = ([x, y, z, w]) => [-x, -y, -z, w],
    names = skeleton.map(({ name }) => name);
  /** How a joint has turned from rest at a frame, in the character's axes. */
  const change = (name, frame) => {
    const i = names.indexOf(name),
      { parent, rest } = skeleton[i],
      data = doc.turns[name] && Buffer.from(doc.turns[name], "base64"),
      at = data && data.length > 8 ? frame * 8 : 0,
      own = data
        ? [0, 2, 4, 6].map((k) => data.readInt16LE(at + k) / 32767)
        : [0, 0, 0, 1],
      turned = times(times(rest, own), back(rest));
    return parent < 0 ? turned : times(change(names[parent], frame), turned);
  };
  // degrees by which a line from the docent's left to its right rises
  const tilt = (q) => {
    const [, , z] = times(times(q, [-1, 0, 0, 0]), back(q));
    return (Math.asin(z) * 180) / Math.PI;
  };
  const bend = (side, frame) => {
    const [, , , w] = times(
      back(change(`thigh_${side}`, frame)),
      change(`calf_${side}`, frame),
    );
    return (2 * Math.acos(Math.min(1, Math.abs(w))) * 180) / Math.PI;
  };
  for (const frame of [0, 45, 90, doc.frames - 1]) {
    assert.ok(tilt(change("pelvis", frame)) > 5);
    assert.ok(tilt(change("spine_03", frame)) < -3);
    assert.ok(bend("l", frame) > bend("r", frame) + 20, "the free knee bends");
  }
  assert.deepEqual(
    doc.rules.map(({ rule, side }) => [rule, side]),
    [
      ["hands_follow_arms", undefined],
      ["soles_on_floor", "r"],
      ["foot_on_floor", "l"],
    ],
  );
  // it goes on without a jump
  for (const [joint, text] of Object.entries(doc.turns)) {
    const data = Buffer.from(text, "base64");
    if (data.length === 8) continue;
    for (let k = 0; k < 4; k++) {
      const step = data.readInt16LE(data.length - 8 + k * 2) - data.readInt16LE(k * 2);
      assert.ok(Math.abs(step) / 32767 < 0.02, joint);
    }
  }
});

test("what is made from other movements is as new as they are", async () => {
  const folder = new URL("../populations/docent/movements/", import.meta.url),
    read = async (name) =>
      JSON.parse(await readFile(new URL(`${name}.json`, folder), "utf8"));
  // as fingerprint() in skills/character-archetype/scripts/motion.py
  const fingerprint = ({
    turns,
    places,
    values,
    much = {},
    expressions = {},
  }) =>
    createHash("sha256")
      .update(
        [
          ...Object.entries(turns).map(([n, t]) => `turns ${n} ${t}`),
          ...Object.entries(places).map(([n, p]) => `places ${n} ${p.data}`),
          ...Object.entries(values).map(([n, t]) => `values ${n} ${t}`),
          ...Object.entries(much).map(([n, t]) => `much ${n} ${t}`),
          ...Object.entries(expressions).map(
            ([n, t]) => `expressions ${n} ${t}`,
          ),
        ]
          .sort()
          .join("\n"),
      )
      .digest("hex")
      .slice(0, 12);
  const { movements, under, postures } = await read("index");
  let borrowed = 0;
  for (const name of movements) {
    const { uses = {}, over } = await read(name);
    for (const [source, was] of Object.entries(uses)) {
      borrowed++;
      assert.equal(
        fingerprint(await read(source)),
        was,
        `${source} has changed since ${name} was made from it: run motion.py`,
      );
    }
    if (!over) continue;
    // on something the page offers, or on another layer
    assert.ok(movements.includes(over), name);
    assert.ok(under.includes(over) || (await read(over)).over, name);
  }
  assert.ok(borrowed >= 10);
  for (const name of under) assert.ok(movements.includes(name), name);
  // postures are layers that only move joints from where they are, or are held as they are by what no gesture needs
  assert.ok(postures.length);
  for (const name of postures) {
    assert.ok(movements.includes(name), name);
    const { over, fits, steady, frames, turns, adds, values } =
      await read(name);
    assert.ok(under.includes(over), name);
    if (steady !== undefined) {
      assert.ok(0 < steady && steady < frames - 1, name);
      for (const joint of Object.keys(turns))
        assert.match(joint, /_l$|^(head|neck_01)$/, `${name} ${joint}`);
      continue;
    }
    assert.ok(0 < fits[0] && fits[0] < fits[1] && fits[1] < frames - 1, name);
    assert.deepEqual([Object.keys(turns), values], [adds, {}], name);
    for (const joint of adds) assert.match(joint, /^(head|neck|spine)/);
  }
});

test("what a smile is, is said in one place", async () => {
  const folder = new URL("../populations/docent/", import.meta.url),
    read = async (file) =>
      JSON.parse(await readFile(new URL(file, folder), "utf8"));
  const { schema, expressions } = await read("movements/expressions.json"),
    { movements } = await read("movements/index.json"),
    kit = await read("kit/kit.json"),
    shapes = Object.keys(kit.parts.body.morphs);
  assert.equal(schema, "fracto-expressions/1");
  for (const [name, { from = {}, values = {} }] of Object.entries(expressions)) {
    for (const other of Object.keys(from))
      assert.ok(expressions[other], `${name} is made from ${other}`);
    for (const [shape, amount] of Object.entries(values)) {
      assert.ok(shapes.includes(shape), `${name}: ${shape}`);
      assert.ok(amount >= 0 && amount <= 1, `${name}: ${shape}`);
    }
  }
  const worn = {};
  for (const name of movements) {
    const movement = await read(`movements/${name}.json`);
    // a smile of its own would miss the next change: name an expression instead (faces.py)
    assert.ok(
      !Object.keys(movement.values).some((n) => n.startsWith("mouthSmile")),
      `${name} has a smile of its own`,
    );
    for (const [expression, text] of Object.entries(movement.expressions ?? {})) {
      assert.ok(expressions[expression], `${name} wears ${expression}`);
      assert.equal(Buffer.from(text, "base64").length, movement.frames * 2);
      (worn[expression] ??= []).push(name);
    }
  }
  assert.deepEqual(worn.broad_smile, ["greet"]);
  assert.ok(worn.happy.includes("delight") && worn.happy.includes("drop"));
});

test("exertion rolls the hair: as delight does in a run, less in a walk, more than the air", async () => {
  const most = async (name) => {
    const { values, frames } = JSON.parse(
        await readFile(
          new URL(
            `../populations/docent/movements/${name}.json`,
            import.meta.url,
          ),
          "utf8",
        ),
      ),
      rows = Object.entries(values)
        .filter(([value]) => value.startsWith("hairRoll"))
        .map(([, text]) => {
          const data = Buffer.from(text, "base64");
          return Array.from(
            { length: data.length / 2 },
            (_, f) => data.readInt16LE(f * 2) / 10000,
          );
        });
    assert.equal(rows.length, 3, name);
    if (name !== "delight")
      for (const row of rows) {
        assert.equal(row.length, frames);
        assert.ok(Math.abs(row[0] - row.at(-1)) < 0.01); // it goes round
      }
    return Math.max(...rows.flat());
  };
  const [walk, run, delight] = await Promise.all(
    ["walk", "run", "delight"].map(most),
  );
  assert.ok(Math.abs(run - delight) < 0.02);
  assert.ok(walk > 0.4 * delight && walk < 0.75 * delight, `${walk}`);
});

test("a greeting raises one arm and holds nothing of what it lies on", async () => {
  const { over, turns, much, adds, places, rules, frames } = JSON.parse(
    await readFile(
      new URL("../populations/docent/movements/greet.json", import.meta.url),
      "utf8",
    ),
  );
  assert.equal(over, "idle");
  assert.deepEqual(places, {});
  for (const joint of Object.keys(turns))
    assert.ok(joint.endsWith("_r") || adds.includes(joint), joint);
  for (const [joint, text] of Object.entries(much)) {
    const data = Buffer.from(text, "base64"),
      list = Array.from({ length: data.length / 2 }, (_, i) =>
        data.readInt16LE(i * 2),
      );
    assert.deepEqual([list[0], list.at(-1)], [0, 0], joint);
    assert.equal(Math.max(...list), 10000, joint);
  }
  // the upper arm keeps still, once it is up
  for (const joint of ["clavicle_r", "upperarm_r"])
    assert.equal(Buffer.from(turns[joint], "base64").length, 8, joint);
  // the snap: at rest, out within a few frames, straight back, and at rest where it began
  const data = Buffer.from(turns.lowerarm_r, "base64"),
    rows = Array.from({ length: frames }, (_, f) =>
      [0, 2, 4, 6].map((k) => data.readInt16LE(f * 8 + k) / 32767),
    ),
    off = (f) => Math.hypot(...rows[f].map((x, k) => x - rows[0][k])),
    start = rows.findIndex((_, f) => off(f) > 0.001),
    farthest = rows.reduce((best, _, f) => (off(f) > off(best) ? f : best), 0);
  assert.ok(farthest - start <= 3, `${start} ${farthest}`);
  assert.ok(off(farthest + 3) < 0.4 * off(farthest));
  for (let f = farthest + 15; f < frames; f++)
    assert.ok(off(f) < 0.02 * off(farthest));
  // the hand of an "a" is one of the shapes that the kit's hands know, on both sides
  const { side, shape, much: far } = rules.find(({ rule }) => rule === "hand");
  assert.equal(side, "r");
  assert.equal(shape, "a");
  const { hands } = JSON.parse(
    await readFile(
      new URL("../populations/docent/kit/kit.json", import.meta.url),
      "utf8",
    ),
  );
  for (const name of ["a", "fist", "pinch", "point"])
    for (const hand of ["l", "r"])
      assert.equal(Object.keys(hands.shapes[name][hand]).length, 15, name);
  assert.equal(far.length, frames);
  assert.deepEqual([far[0], Math.max(...far), far.at(-1)], [0, 1, 0]);
});

test("a wave is a raised hand that rocks evenly, mostly from the wrist", async () => {
  const read = async (name) =>
      JSON.parse(
        await readFile(
          new URL(
            `../populations/docent/movements/${name}.json`,
            import.meta.url,
          ),
          "utf8",
        ),
      ),
    // degrees by which a joint is turned from where it is halfway through, to either side
    rocking = ({ turns, hold }, joint) => {
      const data = Buffer.from(turns[joint], "base64"),
        rows = Array.from({ length: data.length / 8 }, (_, f) =>
          [0, 2, 4, 6].map((k) => data.readInt16LE(f * 8 + k) / 32767),
        ),
        middle = rows[hold[0]];
      return rows.map((q) => {
        const same = q.reduce((sum, x, k) => sum + x * middle[k], 0);
        return (2 * Math.acos(Math.min(1, Math.abs(same))) * 180) / Math.PI;
      });
    },
    wave = await read("wave"),
    raised = await read("raise_hand");
  assert.equal(wave.over, "raise_hand");
  assert.equal(wave.frames, raised.frames + wave.waits.frames);
  assert.ok(raised.hold[0] < wave.waits.at && wave.waits.at < raised.hold[1]);
  const [hand, fore, upper] = ["hand_r", "lowerarm_r", "upperarm_r"].map(
      (joint) => rocking(wave, joint),
    ),
    most = (list) => Math.max(...list);
  assert.ok(most(hand) > 12 && most(hand) < 25, `${most(hand)}`);
  assert.ok(most(fore) > 1 && most(fore) < most(hand) / 3);
  assert.ok(most(upper) > 0.5 && most(upper) < most(fore));
  // there and back again, each time as long as the last
  const peaks = hand.flatMap((x, f) =>
    x > 10 && x > hand[f - 1] && x >= hand[f + 1] ? [f] : [],
  );
  assert.equal(peaks.length, 6);
  peaks
    .slice(1)
    .forEach((f, i) => assert.ok(Math.abs(f - peaks[i] - 14) <= 2, `${peaks}`));
});

test("flirting comes with quick blinks, two or three in a row", async () => {
  const { values, fps } = JSON.parse(
      await readFile(
        new URL("../populations/docent/movements/flirt.json", import.meta.url),
        "utf8",
      ),
    ),
    data = Buffer.from(values.eyeBlinkLeft, "base64"),
    shut = Array.from(
      { length: data.length / 2 },
      (_, f) => data.readInt16LE(f * 2) / 10000,
    );
  assert.equal(values.eyeBlinkLeft, values.eyeBlinkRight);
  assert.deepEqual([shut[0], shut.at(-1)], [0, 0]);
  const blinks = shut.flatMap((x, f) => (x > 0.9 ? [f] : [])),
    groups = [];
  blinks.forEach((f, i) => {
    if (i && f - blinks[i - 1] < fps * 0.3) {
      groups.at(-1).push(f);
      // the eyes open in between
      assert.ok(Math.min(...shut.slice(blinks[i - 1], f)) < 0.3);
    } else groups.push([f]);
  });
  assert.ok(groups.length >= 3);
  assert.ok(groups.every(({ length }) => length === 2 || length === 3));
});

test("in delight the eyes blink slowly, and stay half closed in between", async () => {
  const { values, fps } = JSON.parse(
      await readFile(
        new URL("../populations/docent/movements/delight.json", import.meta.url),
        "utf8",
      ),
    ),
    data = Buffer.from(values.eyeBlinkLeft, "base64"),
    lids = Array.from(
      { length: data.length / 2 },
      (_, f) => data.readInt16LE(f * 2) / 10000,
    );
  assert.equal(values.eyeBlinkLeft, values.eyeBlinkRight);
  assert.deepEqual([lids[0], lids.at(-1)], [0, 0]);
  const shut = lids.flatMap((x, f) =>
      x > 0.9 && !(lids[f - 1] > 0.9) ? [f] : [],
    );
  assert.ok(shut.length >= 3);
  shut.slice(1).forEach((f, i) => {
    assert.ok(f - shut[i] > fps * 0.6, "not a flutter");
    const least = Math.min(...lids.slice(shut[i], f));
    assert.ok(least > 0.2 && least < 0.6, `${least}`);
  });
});

test("the drop is in delight, and blinks as delight does", async () => {
  const lids_of = async (name) => {
    const { values } = JSON.parse(
        await readFile(
          new URL(
            `../populations/docent/movements/${name}.json`,
            import.meta.url,
          ),
          "utf8",
        ),
      ),
      data = Buffer.from(values.eyeBlinkLeft, "base64");
    assert.equal(values.eyeBlinkLeft, values.eyeBlinkRight);
    return Array.from(
      { length: data.length / 2 },
      (_, f) => data.readInt16LE(f * 2) / 10000,
    );
  };
  const drop = await lids_of("drop"),
    delight = await lids_of("delight"),
    first = (lids) => lids.findIndex((x) => x > 0.9),
    ahead = first(delight) - first(drop);
  // the same lids, until the delight of the drop begins to fade
  for (let f = 16; f < 48; f++)
    assert.ok(Math.abs(drop[f] - delight[f + ahead]) < 0.001, `frame ${f}`);
  assert.equal(drop[0], drop[16]); // under way from the beginning
  assert.equal(drop.at(-1), 0);
});

test("a docent looks where it hops, until it has landed", async () => {
  const hop = JSON.parse(
      await readFile(
        new URL("../populations/docent/movements/hop.json", import.meta.url),
        "utf8",
      ),
    ),
    { point, bow, much } = hop.rules.find(({ rule }) => rule === "look_at"),
    root = Buffer.from(hop.places.Root.data, "base64"),
    end = [0, 1, 2].map(
      (c) => root.readInt16LE(root.length - 6 + c * 2) * hop.places.Root.scale,
    );
  // as far as the movement takes it (that is kept in the root's own axes, so only the length)
  assert.ok(Math.abs(Math.hypot(...point) - Math.hypot(...end)) < 0.005);
  assert.ok(bow > 10 && bow < 35);
  assert.equal(much.length, hop.frames);
  assert.deepEqual([much[0], much[10], much[30], much.at(-1)], [0, 1, 1, 0]);
});

test("the torch is lit only in a closed hand, and held upright and high", async () => {
  const folder = new URL("../populations/docent/", import.meta.url),
    read = async (file) =>
      JSON.parse(await readFile(new URL(file, folder), "utf8"));
  const { over, rules, frames, steady, turns } = await read(
      "movements/carry_torch.json",
    ),
    { postures } = await read("movements/index.json"),
    { hands, skeleton } = await read("kit/kit.json");
  assert.equal(over, "idle");
  assert.ok(postures.includes("carry_torch"));
  const hand = rules.find(({ rule }) => rule === "hand"),
    { what, side, handle, there, burns } = rules.find(
      ({ rule }) => rule === "holds",
    );
  assert.deepEqual([what, hand.side, hand.shape], ["hand-torch", side, "grip"]);
  for (const list of [hand.much, there, burns]) {
    assert.equal(list.length, frames);
    assert.deepEqual([list[0], list[steady], list.at(-1)], [0, 1, 0]);
  }
  burns.forEach((x, f) => x > 0 && assert.equal(there[f], 1, `frame ${f}`));
  there.forEach((x, f) => x === 1 && assert.ok(hand.much[f] > 0.97, `frame ${f}`));
  // both hands close around the same handle
  const { l, r, radius } = hands.handles[handle],
    mirrored = ([x, ...rest]) => [-x, ...rest];
  assert.deepEqual([l.at, l.way], [mirrored(r.at), mirrored(r.way)]);
  assert.ok(radius > 0.012 && radius < 0.02);
  // where its upper end points: the hand as the arm has it, joint by joint from the shoulder
  const multiply = (a, b) => [
      a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
      a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
      a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
      a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
    ],
    back = ([x, y, z, w]) => [-x, -y, -z, w],
    rest = Object.fromEntries(skeleton.map((j) => [j.name, j.rest]));
  let now = [0, 0, 0, 1];
  for (const part of ["clavicle", "upperarm", "lowerarm", "hand"]) {
    const joint = `${part}_${side}`,
      data = Buffer.from(turns[joint], "base64"),
      at = data.length > 8 ? steady * 8 : 0,
      own = [0, 2, 4, 6].map((k) => data.readInt16LE(at + k) / 32767);
    now = multiply(now, multiply(rest[joint], multiply(own, back(rest[joint]))));
  }
  const [x, , z] = multiply(multiply(now, [...hands.handles[handle][side].way, 0]), back(now));
  assert.ok(z > 0.98, `upright: ${z}`);
  assert.ok(x > 0, "away from the head");
});

test("whatever a docent holds can be fetched from the library", async () => {
  const folder = new URL("../populations/docent/movements/", import.meta.url),
    read = async (url) => JSON.parse(await readFile(url, "utf8")),
    store = create_environment_catalog({ registry: null }),
    held = new Set();
  for (const name of (await readdir(folder)).filter((n) => n.endsWith(".json")))
    for (const { rule, what } of (await read(new URL(name, folder))).rules ?? [])
      if (rule === "holds") held.add(what);
  assert.ok(held.has("hand-torch"));
  // as the page asks for it: KitThings.js, thing_url
  for (const what of held)
    await access(
      await store.file(what, `runtime/${what.replaceAll("-", "_")}.glb`),
    );
});

test("the hand torch has no mount, and its grip is where it is held", async () => {
  const file = await readFile(
      new URL(
        "../models/ingredients/hand-torch/runtime/hand_torch.glb",
        import.meta.url,
      ),
    ),
    gltf = JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12))),
    record = JSON.parse(
      await readFile(
        new URL("../models/ingredients/hand-torch/asset.json", import.meta.url),
        "utf8",
      ),
    );
  assert.deepEqual(gltf.meshes.map(({ name }) => name), ["bronze", "iron", "cord"]);
  assert.deepEqual(gltf.asset.extras.effects, record.effects);
  const { min, max } = gltf.accessors[
    gltf.meshes[0].primitives[0].attributes.POSITION
  ];
  assert.ok(min[1] < -0.06 && max[1] > 0.2, "the origin is in the handle");
  assert.ok(Math.abs(min[0] + max[0]) < 0.002, "upright");
});
