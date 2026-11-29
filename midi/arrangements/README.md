# arrangements

Each subfolder is one arrangement project: a composition's MIDI plus the parts, dynamics and
mix decisions added to turn it into a finished sound track. The folder is the unit of version
control: commit the arranged MIDI, `arrangement.json` and render scripts together so any
revision can be reproduced.

| Folder | Piece | State |
| --- | --- | --- |
| [twelve-note-fugue/](twelve-note-fugue/README.md) | Twelve Note Fugue | v8, work in progress |

Layout of a project folder: `README.md` (index), `source/` (original MIDI, unchanged),
`<Name>.arranged.mid`, `arrangement.json` (schema_version 1), `render/` (offline scripts),
and `variants/` reserved for alternative versions.

These folders are not read by any service. An arrangement's arranged MIDI is imported into
the asset catalog's MIDI category (the MIDI page) to be played and catalogued; the folder
stays the record of how it was made. Twelve Note Fugue v8 is catalogued as
`models/midi/twelvenotefugue-arranged/` ("Twelve Note Fugue"). After re-exporting the arranged
MIDI, import it again (a new record) or replace the record's working copy.
