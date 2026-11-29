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

/**
 * Sets channel instruments (GM programs) in a MIDI record's working copy. The
 * imported source file is never changed. `programs` maps channel index (0–15,
 * not 9) to program (0–127).
 */
export function set_midi_programs(
  store,
  id,
  { revision, programs },
  { parse = parse_midi, now = () => new Date() } = {},
) {
  if (
    !programs ||
    typeof programs !== "object" ||
    Array.isArray(programs) ||
    !Object.keys(programs).length ||
    Object.keys(programs).length > 16
  )
    fail("invalid_midi_edit");
  return store.edit(id, revision, async (record, folder) => {
    const { working } = midi_paths(record);
    const { set_channel_programs } = await import(
      "@fracto/sdk/music/MidiProgramEdit.js"
    );
    let result;
    try {
      result = set_channel_programs(
        new Uint8Array(await readFile(path.join(folder, working))),
        programs,
      );
    } catch {
      fail("invalid_midi_edit");
    }
    const bytes = Buffer.from(result.bytes);
    const next = await with_working_copy(record, bytes, parse);
    const changes = Object.entries(programs)
      .map(([channel, program]) => `channel ${Number(channel) + 1} → GM ${program + 1}`)
      .join(", ");
    next.history = [
      ...next.history,
      {
        date: day(now),
        action: "edit-working-copy",
        description: `Set instruments in the working copy: ${changes}. The imported file is unchanged.`,
      },
    ];
    return { record: next, files: [{ relative: working, bytes }] };
  });
}

/**
 * Replaces a MIDI record's working copy with given MIDI bytes: used to undo or
 * redo an edit (the editor sends the exact earlier content). The bytes must be
 * a readable MIDI file; the imported source never changes.
 */
export function replace_midi_working_copy(
  store,
  id,
  { revision, bytes, reason },
  { parse = parse_midi, now = () => new Date() } = {},
) {
  if (!Buffer.isBuffer(bytes) || !bytes.length) fail("invalid_midi_edit");
  if (!["undo", "redo"].includes(reason)) fail("invalid_midi_edit");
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
            : "Redid an edit in the working copy.",
      },
    ];
    return { record: next, files: [{ relative: working, bytes }] };
  });
}
