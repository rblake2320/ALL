# Bring your own character

Play as a character you made. In **Create-a-Zombie → Body → Add a character**, pick a 3D model from your device. The
game fits it to its own skeleton, and it walks, sits, eats, sleeps and dances like everybody else.

## What works

| Needed | Detail |
|---|---|
| A `.glb` or `.vrm` file | glTF 2.0 binary, everything inside the one file, up to 64 MB |
| A skeleton | Head, hips, two arms, two legs, with ordinary English bone names (`LeftUpLeg`, `thigh_l`, `upperarm.R`, ...) or the VRM humanoid table. Extra bones (hair, tails, capes, fingers) are fine: they move with the nearest main bone |
| A person's shape | Any proportions, style or outfit. The file's scale and direction do not matter |
| Your right to use it | Your own work, or work whose licence allows it |

The game makes its own lighter copy; your file is never changed.

- At most 500,000 triangles in the file. The copy is brought down to about 12,000 (never over 30,000), so a room full of
  zombies still runs on a phone.
- The base-colour picture is kept, up to 1024 pixels a side (512 when there are more than three). Shine, bump and glow
  maps are not used.
- Hands: separate fingers are found by their shape, whatever bones the file has, and move: a fist, a fork, a wave. Hands
  made as mittens, as fists or round something stay in one piece.
- Height: as made when that is 1.3 to 2.06 m, else 1.75 m. **Size** offers Short, Average, Tall and As made, and the
  height slider below it still works.
- At most 24 characters on a device.

## What does not

- **A model without a skeleton.** Add one in a 3D program or an auto-rigging tool first.
- Animals, vehicles and other shapes that are not a person.
- FBX, OBJ and `.gltf` with separate files; Draco, meshopt or KTX2 compression. Save as a plain `.glb`.
- The model's own animations, face shapes and swinging hair or cloth. The game's 45 animations are used; hair, outfit,
  eye and skin choices do not apply to it, as with the other sculpted bodies.

## Privacy

- **Nothing is uploaded.** The file is read and converted in the page and kept in the same storage as your saves: the
  browser's, or the save folder of the desktop app. Clearing the site's data removes it.
- Pictures are drawn again before they are kept, so text, camera or place data inside them is dropped. The model's
  author, copyright and other notes are not kept either.
- **Other players do not see it.** In the shared town your zombie appears in the classic body. Sharing characters needs
  the review pipeline first (W-101).
- A save, and a save file you export, holds only an id made from the file's fingerprint: not the model, picture or name.
  Opened on a device without the character, the zombie wears the classic body and keeps the choice. Add the same file
  there and it comes back.

## Troubleshooting

| Message | What to do |
|---|---|
| "could not find these parts of the skeleton" | Rename those bones to ordinary names, or run the model through an auto-rigging tool |
| "too big" | Make the pictures smaller (2048 pixels is plenty) |
| "kind of compression" | Export again with compression switched off |
| "needs other files beside it" | Export as one `.glb`, not `.gltf` |
| Skin stretches at a joint | The model's own skin weights do that; fix the weights in a 3D program |
| It holds things a little off | Hand positions are worked out from arm length. Unusual hands can be a few centimetres out |

## For developers

| Part | Where |
|---|---|
| Reading and checking the file, writing the copy | `src/render/characters/import/glb.ts` |
| Bone names | `src/render/characters/import/skeleton.ts` |
| The conversion, step by step | `src/render/characters/import/convert.ts` |
| Fit to seats and beds | `src/render/characters/import/fit.ts` |
| Fingers | `src/render/characters/fingers.ts` |
| Movements fitted to the body | `src/render/characters/clipFit.ts` |
| Storage and its crash rules | `src/ownCharacters/store.ts` |
| The id and the list the screens use | `src/shared/ownBodies.ts` |
| The panel | `src/ui/shell/screens/caz/OwnCharactersPanel.tsx` |

The id is `own-` and the first 32 hex digits of the file's SHA-256. The simulation, saves and look rules check only that
form, never whether the character is installed, so a world plays the same on every device.

Tests: `npx vitest run tests/unit/own-characters` (conversion, hostile files, crash points, saves, town, renderer) and
`npm run e2e:own-character` (the built game in a browser). The tests build their own small character
(`tests/lib/makeCharacter.mjs`); no real model is in the repository.
