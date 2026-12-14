# Crimson (boss cast body): provenance record

Crimson is the 26th cast body (`src/shared/cast.ts`, category `boss`). Unlike the 25 original cast bodies, he does not
come from Zombie Smash 2.

| Step | What is recorded | Source |
|---|---|---|
| Design | The owner's own design: a towering red demon in a suit, with a head crest | commit 2f8a179 (PR #11), `CHANGELOG.md` |
| Model and rig | A rigged Meshy model with a Mixamo-style skeleton plus 13 extra crest bones and shape keys | commit 2f8a179; `docs/community/ADD_A_CHARACTER.md` |
| Game files | Our scripts in Blender: `premium/prep_source.py` (extra bones folded into the nearest kept ancestor, shape keys set aside, decimate, bake, rig names), then the cast build onto the shared 22-bone rig | `tools/blender/cast/`, `public/assets/manifest.cast.json` (file and source SHA-256) |

## Still open (owner)

These are not in the repository or the PR, so they are not recorded here yet. Fill them in from the owner's Meshy
account before any public release, as `premium/PROVENANCE.md` does for the premium bodies (D-084):

- the Meshy task id(s) for the model and the rig, the model version, and the prompt or reference images sent;
- where the master and the service outputs are kept;
- the Meshy plan the model was made on.

## Licence terms: OPEN (owner + counsel)

Same open item as the premium bodies and the Rot Row jukebox: counsel has not recorded the Meshy plan's terms
(commercial use, ownership of output, attribution, training use). Until then Crimson is not cleared for a public
build (`docs/IP_NOTES.md`, `THIRD_PARTY_NOTICES.md`).
