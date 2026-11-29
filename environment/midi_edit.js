import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  midi_facts,
  midi_text,
  midi_warnings,
} from "@fracto/sdk/FractoMidiCatalog.js";
import { parse_midi } from "./midi_import.js";

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const fail = (message, status = 400) => {
  throw Object.assign(new Error(message), { status });
};
const day = (now) => now().toISOString().slice(0, 10);

// Re-measures the working copy and records whether it still equals the source.
async function with_working_copy(record, bytes, parse) {
  const song = await parse(new Uint8Array(bytes));
  return {
    ...record,
    midi: midi_facts(song),
    midi_text: midi_text(song),
    midi_warnings: midi_warnings(song),
    midi_working: {
      sha256: sha(bytes),
      bytes: bytes.length,
      modified: sha(bytes) !== record.sources[0].sha256,
    },
  };
}
const midi_paths = (record) => {
  const working = record.working_files?.[0];
  if (
    record.model_category !== "midi" ||
    typeof working !== "string" ||
    record.runtime?.path !== working ||
    !record.sources?.[0]?.path
  )
    fail("invalid_midi_record", 409);
  return { working, source: record.sources[0].path };
};

const db = (volume) =>
  volume === 0 ? "silent" : `${(20 * Math.log10(volume)).toFixed(1)} dB`;
const side = (pan) =>
  Math.abs(pan) < 0.005
    ? "centre"
    : `${Math.abs(pan).toFixed(2)} ${pan < 0 ? "left" : "right"}`;

/**
 * Sets channel instruments and mix in a MIDI record's working copy, as one
 * edit (one history entry, one undo step). The imported source file is never
 * changed. `programs` maps channel index (0–15, not 9) to a GM program
 * (0–127); `mix` maps channel index (0–15) to `{ volume, pan }` from the
 * player's mixer (volume 0–1 scales the channel volume events, pan -1–1 moves
 * the pan events; see the SDK's MidiMixEdit.js). Either may be left out, not
 * both.
 */
export function set_midi_channels(
  store,
  id,
  { revision, programs, mix },
  { parse = parse_midi, now = () => new Date() } = {},
) {
  const map = (value) =>
    value === undefined ||
    (value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.keys(value).length > 0 &&
      Object.keys(value).length <= 16);
  if (!map(programs) || !map(mix) || (!programs && !mix))
    fail("invalid_midi_edit");
  return store.edit(id, revision, async (record, folder) => {
    const { working } = midi_paths(record);
    const [{ set_channel_programs }, { set_channel_mix }] = await Promise.all([
      import("@fracto/sdk/music/MidiProgramEdit.js"),
      import("@fracto/sdk/music/MidiMixEdit.js"),
    ]);
    let edited = new Uint8Array(await readFile(path.join(folder, working)));
    try {
      if (programs) edited = set_channel_programs(edited, programs).bytes;
      if (mix) edited = set_channel_mix(edited, mix).bytes;
    } catch {
      fail("invalid_midi_edit");
    }
    const bytes = Buffer.from(edited);
    const next = await with_working_copy(record, bytes, parse);
    const changes = [
      ...Object.entries(programs ?? {}).map(
        ([channel, program]) =>
          `channel ${Number(channel) + 1} → GM ${program + 1}`,
      ),
      ...Object.entries(mix ?? {}).map(([channel, { volume, pan }]) =>
        [
          `channel ${Number(channel) + 1}`,
          volume !== undefined && `volume ${db(volume)}`,
          pan !== undefined && `pan ${side(pan)}`,
        ]
          .filter(Boolean)
          .join(" "),
      ),
    ].join(", ");
    const what =
      programs && mix ? "instruments and mix" : programs ? "instruments" : "mix";
    next.history = [
      ...next.history,
      {
        date: day(now),
        action: "edit-working-copy",
        description: `Set ${what} in the working copy: ${changes}. The imported file is unchanged.`,
      },
    ];
    return { record: next, files: [{ relative: working, bytes }] };
  });
}

/** Sets channel instruments only (the earlier route's edit). */
export const set_midi_programs = (store, id, { revision, programs }, options) =>
  set_midi_channels(store, id, { revision, programs: programs ?? null }, options);

/**
 * Replaces a MIDI record's working copy with given MIDI bytes. `reason` is
 * "undo" or "redo" (the editor sends the exact earlier content) or "edit" for
 * content edited elsewhere (for example an arrangement's mix written into the
 * file), with a `description` of the change for the record's history. The
 * bytes must be a readable MIDI file; the imported source never changes.
 */
export function replace_midi_working_copy(
  store,
  id,
  { revision, bytes, reason, description },
  { parse = parse_midi, now = () => new Date() } = {},
) {
  if (!Buffer.isBuffer(bytes) || !bytes.length) fail("invalid_midi_edit");
  if (!["undo", "redo", "edit"].includes(reason)) fail("invalid_midi_edit");
  const described =
    typeof description === "string" &&
    description.trim().length > 0 &&
    description.length <= 2000 &&
    !/[\u0000-\u0008\u000b-\u001f\u007f]/.test(description);
  if (reason === "edit" ? !described : description !== undefined)
    fail("invalid_midi_edit");
  return store.edit(id, revision, async (record) => {
    const { working } = midi_paths(record);
    let next;
    try {
      next = await with_working_copy(record, bytes, parse);
    } catch {
      fail("invalid_midi_edit");
    }
    next.history = [
      ...next.history,
      {
        date: day(now),
        action: "edit-working-copy",
        description:
          reason === "undo"
            ? "Undid an edit: the working copy has its previous content again."
            : reason === "redo"
              ? "Redid an edit in the working copy."
              : `${description.trim()} The imported file is unchanged.`,
      },
    ];
    return { record: next, files: [{ relative: working, bytes }] };
  });
}
