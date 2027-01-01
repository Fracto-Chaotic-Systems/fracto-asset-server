# Character populations

Many individuals of one species, assembled in the game from a shared kit (root
[ADR-0027](../../../docs/decisions/0027-characters-assembled-from-a-shared-kit.md)). One folder per species.

| In `docent/` | What it is | Who writes it |
| --- | --- | --- |
| `population.json` | Who there is: one genome for every emblem of the world layouts, and `rank`, the docent's place among those of the same number (`place.number`) from youngest (1) to oldest; age follows it (root ADR-0033). | `skills/character-archetype/scripts/population.py` (root repository). Do not edit by hand. |
| `edits.json` | Reviews from the app: changed genes, verdict and note per docent. Appears with the first review. | The app's page "docents". Commit it to keep the reviews. |
| `kit/` | The shared body, what every gene does to it, colour and hair rules, textures, provenance. | `character_kit.py`, in Blender. |
| `movements/` | One file per movement, shared by all, and `index.json`: their order, and in `groups` how the page "docents" sorts them (by hand; a movement in no group is shown as "not sorted yet"). Scripts can have `groups` too. | `character_moves.py`, in Blender; the eyes alone (`look_...`, `cross_eyed`, `eye_roll`) by `gaze.py`, `walk` and `run` by `gait.py`, `contrapposto` by `stance.py`, turns of the torso by `torso.py`, gestures of the arms by `arms.py`, without it: `python skills/character-archetype/scripts/motion.py populations/docent` makes them all. |
| `poses/hands.json` | Shapes of the hand by name, such as the letters of fingerspelling: degrees of the hand against an upright one (`wrist`) and of three joints of each finger (`[bend, aside, roll]`; root ADR-0041). `arm`: how far the hand is from its usual place in front of the shoulder, if not there (centimetres out, up, ahead). A letter that moves has `motion`: the `finger` that draws and `positions` (`at` in seconds, `wrist`, `arm`, `stop`). Drafts, not checked by a signer. The game does not use them yet. | The app's page "expressions", tab "hands". Commit it to keep them. |
| `scripts/` | What to do, one direction after the other, and `index.json`, their order. | By hand. |

**Hands** are the same for all, set on each docent in its own size (`hands` in `kit/kit.json`, root ADR-0037). They come from Meta's MHR (Apache License 2.0; `kit/MHR-LICENSE.txt`, `kit/fracto-provenance.json`), by
`skills/character-archetype/scripts/mhr_hands/`. A movement names a shape of the hand: `fist`, `pinch`, `point`, `a`, `grip` (rule `hand`).
`hands.handles`: how a handle lies in such a hand, and how thick it is. A movement with the rule `holds` puts a thing there (`what`: a model of the library made for it, such as `hand-torch`; `there` and `burns`: how much, frame by frame; root ADR-0039).

**Expressions of the face** are said once, in `movements/expressions.json` (by hand): `values` are face shapes from 0 to 1, `from` other expressions it is made from, for each side its own measure if wanted. A movement only says which
one it wears and how much, frame by frame (`expressions`). Change an expression there and reload the page: every movement and script that wears it shows the change, and nothing has to be made anew. A movement must not have a smile of
its own (a test sees to it). Shapes of the mouth for speech can be added in the same way.

`walk` and `run` go on the spot. `cycle`: the last frame is the first again. `stage`: where the page stands a docent to show it, from the pedestal (here on the carpet, along
it); scripts and rooms take no notice of it. `pace`: metres a second at which the feet go back under the body, for when a docent is to travel.

Movements are built from one another (root ADR-0036). `over`: this one is a layer; it holds only its own joints (`much`: how far each is taken over, frame by frame; `adds`: those that are only moved
from where they are; `waits`: the layer beneath is held at the frame `at` for so many `frames`; `fits`: between these two frames it is stretched, to last as long as all that lies over it; `steady`: beneath another layer it stays at this frame, as a torch is held whatever else one does) and is played over that movement, or over any other the page or a room asks for. `under` in `index.json`: what the page offers for that; `postures`: layers it offers between the two, such as a turned torso. `uses`: what a movement was made
from, with fingerprints; the tests fail when a source has changed since. Then run `motion.py`.

A movement can have another one in it, at the same time, without being a script: `hop` looks down at the carpet, `drop` is in delight. What the
two share has one definition (`gaze.py`: `WITHIN`, `look_at`; `gestures.json` for face, ears and hair), so that a change to delight reaches the drop too.

Served by `environment/populations.js` under `/environment-catalog/populations`:
`GET /docent` (population with its edits), `GET /docent/kit/<file>`, `GET /docent/movements/<file>`, `GET /docent/scripts/<file>`,
`GET /docent/hands` and `PATCH /docent/hands/<name>` with `{ revision, shape }` (`shape: null` forgets it),
`PATCH /docent/individuals/<id>` with `{ revision, genes, verdict, note }`. Genes are checked against the kit. A docent's id is
its room code, `W5-N2b` (root ADR-0030).

## Scripts

A script (root [ADR-0031](../../../docs/decisions/0031-scripts-for-characters.md)) is a list of steps, each with exactly one direction:

```json
{
  "schema": "fracto-script/1",
  "name": "intro",
  "about": "What it is for, for whoever reads it.",
  "steps": [{ "movement": "drop" }, { "movement": "hop" }, { "movement": "attend" }]
}
```

- `{ "movement": "hop" }`: one of `movements/`, from beginning to end.
- `{ "script": "intro" }`: all steps of another script. A script cannot call itself, directly or through others.

Every step begins where the one before it ended, in place and direction; only a drop comes down on the pedestal again. To add a script, write its
file and add its name to `index.json`; it then appears on the page "docents". Nothing needs to be built. An unknown direction makes the whole script
refuse to play.
