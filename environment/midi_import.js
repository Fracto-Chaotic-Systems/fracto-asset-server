import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { normalize_model_folder } from "@fracto/sdk/FractoEnvironmentCatalog.js";
import {
  midi_facts,
  midi_text,
  midi_warnings,
} from "@fracto/sdk/FractoMidiCatalog.js";
import { MAX_MIDI_BYTES } from "@fracto/sdk/music/MidiValidation.js";
import { publish_library_record } from "./library_publish.js";

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const fail = (message, status = 400) => {
  throw Object.assign(new Error(message), { status });
};
// The parser (and its midi-parser-js dependency) loads only when a MIDI file is
// imported, so the rest of the service does not depend on it at startup.
export const parse_midi = async (bytes) =>
  (await import("@fracto/sdk/music/MidiEvents.js")).events_from_midi(bytes);

/**
 * Imports one MIDI file into the catalog's `midi` category: the file is kept
 * unchanged, measured with the SDK parser and indexed like any other record.
 * The same file (by checksum) is reported as a duplicate of its existing record.
 */
export async function import_midi_asset(
  directory,
  { file_name, bytes, folder_path = "" },
  { parse = parse_midi, now = () => new Date() } = {},
) {
  if (
    typeof file_name !== "string" ||
    file_name.length > 255 ||
    /[\u0000-\u001f\u007f/\\]/.test(file_name) ||
    !/\.midi?$/i.test(file_name)
  )
    fail("invalid_midi_name");
  if (!Buffer.isBuffer(bytes) || !bytes.length) fail("invalid_midi");
  if (bytes.length > MAX_MIDI_BYTES) fail("import_too_large", 413);
  const folder = normalize_model_folder(folder_path);
  let facts, text, warnings;
  try {
    const song = await parse(new Uint8Array(bytes));
    facts = midi_facts(song);
    text = midi_text(song);
    warnings = midi_warnings(song);
  } catch {
    fail("invalid_midi");
  }
  const name = file_name.replace(/\.midi?$/i, "").trim() || "midi";
  const signature = sha(bytes);
  return publish_library_record(directory, {
    category: "midi",
    name,
    signature,
    fingerprint_of: (record) => record.sources?.[0]?.sha256,
    write: async (stage, id) => {
      // The imported file stays untouched in files/; edits go to the working
      // copy in working/, which is what plays and what gets published.
      const relative = `files/${id}.mid`,
        working = `working/${id}.mid`;
      await mkdir(path.join(stage, "files"));
      await mkdir(path.join(stage, "working"));
      await writeFile(path.join(stage, relative), bytes, { flag: "wx" });
      await writeFile(path.join(stage, working), bytes, { flag: "wx" });
      const day = now().toISOString().slice(0, 10);
      return {
        schema_version: 1,
        id,
        version: "1.0.0",
        name,
        description: facts.title ?? "Imported MIDI file.",
        category: "music",
        model_category: "midi",
        tags: [],
        parent_id: null,
        imported_on: day,
        import_fingerprint: signature,
        attribution: {
          status: "unresolved",
          creator_name: null,
          creator_profile_url: null,
          source_url: null,
          license_name: null,
          license_file: null,
          credit_text: null,
          modification_conditions: null,
          redistribution_conditions: null,
          notes:
            "Imported on the MIDI page. Composer, arranger and licence need review.",
        },
        sources: [
{
            path: relative,
            format: "mid",
            sha256: signature,
            bytes: bytes.length,
            // The name the file had when imported (shown on the MIDI page).
            original_name: file_name,
          }
        ],
        working_files: [working],
        preview: null,
        runtime: {
          path: working,
          format: "mid",
          status: "catalogued",
          files: [working, relative],
        },
        midi: facts,
        midi_text: text,
        midi_warnings: warnings,
        midi_working: { sha256: signature, bytes: bytes.length, modified: false },
        construction: null,
        history: [
          {
            date: day,
            action: "import",
            description: `Imported ${file_name} unchanged and measured it with the MIDI parser; made a working copy for edits.`,
          },
        ],
        folder_path: folder,
      };
    },
  });
}
