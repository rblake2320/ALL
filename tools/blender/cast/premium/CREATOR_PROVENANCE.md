# Rebuilt bodies of Create-a-Zombie: provenance record (W-190, D-103)

How each source was made. Everything after the rigged Meshy model is our own code (`prep_source.py`, `touch.py`, `build_premium.py --set creator`,
`../lib`) in Blender 5.2.3. Masters and concept images are kept in the owner's private asset bank, not in this repository.

| Step | Tool | Settings |
|---|---|---|
| 1. Concept, front view | Higgsfield, image model `seedream_5_5` | prompt below, 3:4, 2k; reference in: our own front view of the body it replaces; no real person, brand or other game named |
| 2. Model and textures | Higgsfield, `meshy_v7_image_to_3d` | input = the concept; ultra mode, PBR, A-pose, 300,000 triangles, texture prompt below |
| 3. Skeleton | Higgsfield, `3d_rigging` | the finished model at its height in the game |
| 4. Clean skin, light version | `prep_source.py --low-tris 8800` | as the beasts and premium bodies; texture repairs listed per body in `touch_ups/<id>.json` |
| 5. Game files | `build_premium.py --set creator` | palms turned to the thighs (`palm_turn`), soles flat (`flat_feet`); light file in the old file's place, detailed file `<id>_high.glb` |

| id | Made | Concept job | Meshy job | Skeleton job | Rigged master SHA-256 |
|---|---|---|---|---|---|
| `walker` | 2026-12-25 | `8289c3a9-aea5-4e05-b4de-54724f990adb` | `fd11dd83-2afb-4af2-84e2-551f6a32361c` | `002607b2-ae19-4af0-ac68-4d9c92896d99` | `30ed50ecceff2a7af96d70d33905e590d4116ba436ebf77f60e82c509e605cef` |

## Prompts

`walker`: "Original video game character, full body, front view, symmetrical relaxed A-pose with arms held 40 degrees away from the body, legs slightly apart, both hands empty and open with all five fingers long, straight and clearly separated, whole figure from head to feet in frame. The grown-up zombie man of the reference picture, redesigned as a high-end stylized game character: believable adult anatomy, head about one sixth of the body height, lean wiry build with visible collarbones, forearm tendons and knuckles. Same trucker cap with white front, blue sides, purple brim and one stitched purple star patch, now real worn fabric with seams and stains; messy dark brown hair under it; big round startled pale-yellow eyes with heavy lids and dark rings; crooked jaw, open mouth with a few missing teeth, a funny bewildered expression. Grey-green undead skin with pores, fine wrinkles, faint veins, mottled blotches and neat thread stitches on one cheek and one forearm. Faded beige cotton t-shirt with frayed hems, seams, creases and a sewn-on patch; worn blue jeans with denim weave, deep folds, faded thighs and a torn left knee; scuffed brown leather work boots with laces. Stylized AAA game sculpt with rich surface detail, strong readable silhouette, even soft studio light, plain flat light grey background, nothing in the hands, no text, no logo. No open wounds, no blood, no exposed bones, all limbs intact."

`walker`, textures: "Stylized game character with real materials: mottled grey-green skin with pores, veins and neat thread stitches, worn trucker cap with white front, blue mesh sides, purple brim and a plastic strap at the back, faded beige cotton t-shirt with frayed hems and a plain back, blue denim jeans with two back pockets and faded thighs, scuffed brown leather boots with rubber soles. No text, no logo, no blood."

## Licence terms: OPEN (owner and counsel)

Not read against the plan on the account. Before a public release, counsel records for Higgsfield, Meshy and the image model: the plan,
commercial use and ownership of the output, and any duty to credit or disclose. The same item is open for the premium bodies (`PROVENANCE.md`).
