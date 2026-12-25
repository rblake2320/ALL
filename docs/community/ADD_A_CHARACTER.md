# Add your own character

> Only want to **play** as your own character? No tools or pull request needed: open Create-a-Zombie, Body tab, *Add a
> character*. See [OWN_CHARACTERS.md](OWN_CHARACTERS.md). This page is for adding a character to the game for everybody.

Any rigged humanoid can become a playable zombie, a townie or a boss. Crimson, the boss added on 2026-12-13, came in
this way from a Meshy model with a Mixamo-style skeleton, and this page is the path he took. Bring your own design:
nothing here limits the look, the proportions, the extra bones or the story. The few rules below exist only so
your character can sit on the game's chairs, sleep in its beds and play its 45 animations without breaking anything
else.

## What you need
- A **rigged model** (`.glb`) with a Mixamo-named skeleton (`mixamorig:Hips`, `mixamorig:Spine`, ... as Mixamo,
  Meshy and Tripo export them). Extra bones are fine: crests, tails, capes, jaws, accessories. Their skin follows the
  nearest standard bone above them (Crimson's crest follows his head).
- Facial or corrective shape keys are fine too. The game drives bones only, so they are set aside for the game
  build and stay in your original file.
- Your own work, or work you have the rights to (see [ASSETS.md](ASSETS.md)).
- Blender 5.2.3 as a Python module (`pip install bpy==5.2.3`), the version the character models are built with.

## Hands
Model both hands open and **empty**, with the fingers separate and nearly straight. The game finds the fingers in the shape and bends them:
fists, a fork, a broom, a wave. A thing sculpted into a hand can never be put down again, and the hand round it stays stiff. If the
character should own something, build it as an object of its own (`src/render/characters/belongings.ts`).

## Steps
1. **Convert the skeleton** to the game's 22-bone rig:
   ```bash
   python tools/blender/cast/premium/prep_source.py -- --id <id> --master <your.glb> --out <src dir>
   ```
   It prints `PREP-OK` and a report: height, which extra bones it folded into which bone, which shape keys it set
   aside. It stops with a reason if the skeleton is not one it knows.
2. **Add one row** to `src/shared/cast.ts`: the id in `CAST_BODY_IDS`, and a row in `CAST_BODIES` with a name, a
   category (`zombie`, `boss` or `turned`), a height in metres and a one-line blurb. Add the two text lines
   (`cast.<id>` and `cast.<id>.blurb`) to `src/i18n/en.ts`, and raise `CAST_KIT_SIZE` in
   `tools/blender/cast/lib/config.py` by one.
3. **Build** the game model, thumbnail and preview sheet:
   ```bash
   python tools/blender/cast/build_cast.py --only <id> --src <src dir> --preview
   ```
   Look at `tools/blender/out/cast/sheet_<id>.png`: standing, walking, sitting, eating, sleeping, cooking, hugging,
   dancing, from the front and the side. Anything stretched or floating shows up here.
4. **Update the generated tables and counts:**
   ```bash
   UPDATE_REACH_FIT=1 npx vitest run tests/unit/clip-audit/reachFit.test.ts
   CLIP_GATE_FULL=1 CRAWL_ONLY=<id> npx vitest run tests/unit/clip-audit/crawlFloor.test.ts -t "every look"
   ```
   The second prints your character's crawl hand heights; add them as its row in `HANDS_BEFORE_MM` in that test.
   Then raise the body counts the tests pin (search `tests/unit` for the old number of cast bodies).
   Also regenerate the seat table: `UPDATE_SEAT_FIT=1 npx vitest run tests/unit/seating/seatFit.test.ts`. If the
   seating test reports feet off the floor or through it, long legs usually need a per-clip knee lift: add
   `'<id>': {'lift_per_clip': True}` to `tools/blender/cast/lib/profiles.py` and build again.
5. `npm run typecheck`, `npm test`, then open a pull request with the preview sheet attached.

A new character is chosen by players in Create-a-Zombie. It is **not** dealt to random townies: that list
(`DEALT_BODY_IDS` in `src/shared/cast.ts`) is frozen, because every saved world picks from it by position, and
changing it would change households that already exist.

## The rules, and why each exists
| Rule | Why |
|---|---|
| A Mixamo-style skeleton | Every animation in the game is authored for one rig; the converter maps your bones onto it |
| Ids are lower-case and never renamed | Saves store the id |
| The build budget (about 8,800 triangles, 1024 px texture) | Every character in a room is drawn at once; the build reduces your model automatically, your original stays full detail |
| E10+ | The game's rating: cartoon gore yes, realistic gore no |

Everything else is open: size (Crimson is 2.06 m), body shape, clothing, extra bones, colours, the category you
choose.

## What the build does not do yet
- Boss-only moves (attacks, roars) are not in the shared animation set; a character gets the same 45 clips as
  everyone. New clips are a separate contribution.
- Shape-key expressions are not played in the game.
- Characters built on Linux differ from the Windows builds in the last bits of some numbers; the asset checks compare
  them by content.
