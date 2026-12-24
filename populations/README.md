# Character populations

Many individuals of one species, assembled in the game from a shared kit (root
[ADR-0027](../../../docs/decisions/0027-characters-assembled-from-a-shared-kit.md)). One folder per species.

| In `docent/` | What it is | Who writes it |
| --- | --- | --- |
| `population.json` | Who there is: one genome for every emblem of the world layouts. | `skills/character-archetype/scripts/population.py` (root repository). Do not edit by hand. |
| `edits.json` | Reviews from the app: changed genes, verdict and note per docent. Appears with the first review. | The app's page "docents". Commit it to keep the reviews. |
| `kit/` | The shared body, what every gene does to it, colour and hair rules, textures, provenance. | `character_kit.py`, in Blender. |
| `movements/` | One file per movement, shared by all, and `index.json`, their order. | `character_moves.py`, in Blender. |

Served by `environment/populations.js` under `/environment-catalog/populations`:
`GET /docent` (population with its edits), `GET /docent/kit/<file>`, `GET /docent/movements/<file>`,
`PATCH /docent/individuals/<id>` with `{ revision, genes, verdict, note }`. Genes are checked against the kit. A docent's id is
its room code, `W5-N2b` (root ADR-0030).
