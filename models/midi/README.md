# MIDI

MIDI files in the shared catalog (category `midi`). Each record folder holds
`asset.json` and its file, unchanged, in `files/`. Records use the same layout as the
other categories (attribution, sources with checksums, history, folders) plus a `midi`
section measured by the SDK's MIDI parser (`FractoMidiCatalog.js`); they have no 3D
construction metadata. `midi_text` keeps the text found in the file (copyright
notices, text, markers, cue points, track and instrument names; at most 500 entries),
shown on the MIDI page's **metadata** tab to help fill in attribution. `midi_warnings` keeps
the parser's findings about the file as `{code, count}` (for example
`trailing_bytes_ignored`); playback findings depend on instruments and are not stored. Import files with **import midi** on the UI's **MIDI** page,
which plays them with the All Music player. The same file imported again (by
checksum) is reported as its existing record. The import records the file's original name in its
source entry (`original_name`), shown in the MIDI page's right panel. Imported files start with unresolved
attribution: record composer, arranger and licence in the catalog panel.

The service's older `midi/` folder (source MIDIs and the twelve-note-fugue arrangement)
is not part of this catalog; import its files here to manage them.

## Source and working copy

Import keeps the file unchanged in `files/<id>.mid` (the record's source, with its
checksum) and makes a working copy in `working/<id>.mid`. The working copy is the
record's runtime file: it is what plays, what the download icon gives and the only
copy that will be published. Edits change only the working copy and are re-measured
(`midi`, `midi_text`, `midi_warnings`); `midi_working` records its checksum, size and
whether it differs from the source, and each edit adds a history entry. The source is
always kept (and working copies are tracked in Git), so there is no restore step. Records imported before 2026-11-28's working-copy change were given
working copies then.

The first edit is instruments: `POST /environment-catalog/<id>/midi/programs`
`{revision, programs: {channel: program}}` sets channel programs (0-based GM; not the
percussion channel), rewriting existing program changes in place and inserting one at
time 0 where a channel has none (`sdk/music/MidiProgramEdit.js`); timing and all other
bytes are unchanged. `POST .../midi/working?revision=&reason=undo|redo` with raw MIDI
bytes writes back an earlier working-copy content (the editor's undo and redo).
