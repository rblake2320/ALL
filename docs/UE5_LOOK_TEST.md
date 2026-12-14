# Unreal Engine 5 look test

The owner wants Afterlife Lease to look AAA. Owner request of 2026-12-13: keep the simulation (TypeScript, its saves
and its tests) and test whether an Unreal Engine 5 desktop client that draws it, with the browser version kept as the
light edition, is worth it. This is an experiment, not a decision: D-001 and D-058 in [DECISIONS.md](DECISIONS.md)
still stand, and a decision row is added only if the owner adopts the result. This page is step 1 only: does the
**same room** look much better lit by Unreal?

Nothing here ships. No Unreal file is committed and the game does not depend on Unreal.

## What you need
- The Windows PC with the RTX 5090.
- Unreal Engine 5 (any 5.4 or later) from the Epic Games Launcher, and a new **Blank** project (Games, no starter
  content). Epic's licence: free until a game passes US$1 million lifetime revenue, then 5% above that
  (https://www.unrealengine.com/en-US/license). Accepting it is your decision.
- In the project: Edit > Plugins, turn on **Python Editor Script Plugin** and **Interchange** (on by default in 5.4+),
  restart the editor.

## Steps
1. Make the room file, from this repository (Windows or Linux):
   ```powershell
   npm ci
   npm run build
   node scripts/ue/export-room.mjs --out=C:\afterlife\ue
   ```
   It writes `room.glb` (about 12 MB: lot, floors, walls, furniture, the zombie in its pose, the game's camera and
   sun), `view.json` and `browser.png` (the same frame in the browser). Walls are exported as the game draws them in
   its default cutaway view, so the camera-side walls are missing and Unreal's sunlight reaches into the room through
   that side. That keeps the same view as `browser.png`; judge interior light with that in mind.
2. In Unreal: File > New Level > **Empty Level**, save it.
3. Tools > Execute Python Script > pick `scripts/ue/import_room.py` (edit `ROOM` at its top if the file is not in
   `C:\afterlife\ue`). It imports the room, adds the Lumen lighting and takes a 3200x1800 picture through the game's
   camera into the project's `Saved/Screenshots` folder.
4. Put `browser.png` and the Unreal picture side by side.

If the automatic import fails on your engine version: File > Import Into Level > `room.glb`, then set
`IMPORT = False` at the top of the script and run it again.

## What the first result will and will not show
- It shows what Unreal's lighting (bounced light, soft shadows, sky) does to **today's** models.
- Materials arrive as plain glTF materials. The models are the same simple ones as in the browser, so detail will
  not appear by itself: hero assets are a separate step.
- No lawn yet (the browser's ground is not exported); add a plane or a Landscape for the picture.
- One frame, no animation, no game logic. The live link (simulation driving Unreal) is step 2, only if step 1 is
  convincing.

## Known gaps in the export
- Only the home and its yard (18 m around the camera's focus, `--radius=` changes it).
- Zombies are baked in their current pose; their rigs are not exported.
- The first export written in the cloud session had no zombie in view and no ground; check `browser.png` against the
  Unreal picture before judging.
