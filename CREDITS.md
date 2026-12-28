# Credits

Afterlife Lease is made by [rblake2320](https://github.com/rblake2320) ([aihangout.ai](https://aihangout.ai)) and its
contributors, with a lot of help from AI agents.

## What the MIT licence covers

The code, and the game's own art and audio that our scripts generate (`tools/blender/`, `src/audio/`), are under the
[MIT licence](LICENSE).

## Not covered by the MIT licence

These files ship so the game runs and can be modified. Do not reuse them anywhere else.

The owner confirmed on 2026-11-19 that every AI-generated file then listed below was made on a paid plan of the service named
(the sculpted yard props were added on 2026-12-23, made with that account's paid credits).
Under those services' published terms a paid plan gives the account holder ownership of, or full rights to, the
output, including the right to distribute it (Meshy: "if you are on a premium plan, you own all assets you create";
Tripo: paid users hold all rights to their outputs). This is the owner's statement and a reading of the public help
pages, not a legal opinion.

| What | Terms | Files |
|---|---|---|
| The five premium zombie bodies (The Sexton, Lowside, Night Shift, Bed Nine, The Drowned) | All rights reserved by the project owner. Made with generative AI services (concept images with Meshy, 3D models with Tripo) on paid plans, then processed by our scripts | `public/assets/models/characters/premium/` |
| The 25 original cast bodies | All rights reserved by the project owner, who confirmed on 2026-11-19 that he owns them outright; they come from his earlier game, Zombie Smash 2 | `public/assets/models/characters/cast/` (all but `crimson.glb`) |
| Crimson (boss) | All rights reserved by the project owner. His own design, made as a rigged Meshy model, then processed by our scripts (provenance: `tools/blender/cast/CRIMSON_PROVENANCE.md`) | `public/assets/models/characters/cast/crimson.glb`, `public/assets/ui/cast/crimson.webp` |
| The Rot Row jukebox | All rights reserved by the project owner. Adapted from a Meshy text-to-3D model made on a paid plan | `public/assets/models/levels/rotrow/jukebox_ghoul.glb`, `tools/blender/levels/l3_meshy/` |
| The sculpted yard props (trees, bush, gravestones, headstone and their `_lite` versions) | All rights reserved by the project owner. Made with generative AI services through Higgsfield (concept images with Nano Banana 3, 3D models with Tripo and Hyper3D) on a paid plan, then processed by our scripts (provenance: `tools/blender/objects/sources/sources.json`) | `tools/blender/objects/sources/`, and in `public/assets/models/objects/`: `env_tree_*`, `env_bush*`, `env_gravestones*`, `tree_gnarled*`, `headstone_decor*` |
| The loading-screen paintings (source art, in no build today) | All rights reserved by the project owner. Made with an image generator on a paid plan | `art/ui/loading/` |
| The **Afterlife Lease** name and logo | Not licensed. Please do not use them for your own game or in a way that suggests it is official | |

## Other people's work under open licences

Every third-party package, with its version, licence and copyright line, is listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). The game ships no third-party fonts, images or audio samples.

| What | Terms | Where |
|---|---|---|
| How a face moves: the blend shapes of **GNM Head** by Google LLC ([github.com/google/gnm](https://github.com/google/gnm), model `google/gnm-v4`) | Apache License 2.0 | We changed them: the movements are bent onto our own zombies' faces and mixed into the game's expressions (`tools/blender/cast/premium/add_face.py`). The result is in the bodies that have a `faces/<id>.json`; the list of 68 face points, `faces/head_sparse_68.txt`, is GNM's own file. The model itself is not in this repository |

## Contributors

Each playtest drop's release notes credit everyone whose work is in it.
