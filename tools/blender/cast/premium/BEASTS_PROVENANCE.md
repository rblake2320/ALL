# Beasts of Arcade Fight: provenance record (W-172, D-094)

How each source was made. Everything after the rigged Meshy model is our own code (`prep_source.py`, `build_premium.py --set beasts`,
`../lib`) in Blender 5.2.3. Masters and concept images are kept in the owner's private asset bank, not in this repository.

| Step | Tool | Settings |
|---|---|---|
| 1. Concept, front view | Higgsfield, image model `seedream_5_5`, 2026-12-24 | prompt below, 3:4; no reference image in; no real person, brand or other game named |
| 2. Model, textures and rig | Higgsfield, `meshy_v7_image_to_3d`, 2026-12-24 | input = the concept; ultra mode, PBR, rigging on, A-pose, 100,000 triangles |
| 3. Clean skin | `prep_source.py` | vertices joined before anything is thinned; a hidden second wall inside the body and loose scraps removed, the rims closed; Meshy's bone names mapped to the cast rig |
| 4. Light version | `prep_source.py` | thinned to 8,800 triangles (wrapped in a new closed skin first where the shape has open rims or tunnels: `gnash`, `maw`, `oldkeys`), new UV layout, colour, roughness and normal maps baked from the detailed one |
| 5. Game files | `build_premium.py --set beasts` | as the premium bodies; checked by `tests/unit/premium-assets/bodyStandard.test.ts` |

A Tripo H3.1 model was also ordered for each concept (`tripo_h3_1_image_to_3d`). The one for Old Keys failed at the service; none is used in a shipped file.

| id | Concept job | Meshy job | Master SHA-256 | Tripo job (not used) |
|---|---|---|---|---|
| `slab` | `36da345e-15ef-4031-95a6-7579ed605e66` | `2f237b79-35b4-442d-b31d-edde4efdbb03` | `a1697f9c9fb0c9fbb59faff7f54c83053673ebd2467a0b31762d4da70e6af2f6` | `65f4b66a-f295-4ede-85d3-2e78f71b49a4` |
| `gnash` | `b5c40349-8c3a-474b-bfbc-81e1b854e077` | `0b894fcc-de1f-4863-90ed-9434626c20f7` | `811e8ef2d0c759ec4893ca39038500e6db68526e455f02e9a2f9e1fbf9883752` | `8061fe73-43db-435b-a40a-6cf8041ae310` |
| `maw` | `17f59b69-0b2b-4cea-8b31-a62e04674fd5` | `571e867d-748f-4696-a295-794075a0b8c1` | `fe747a7f95158cc90fadd0443fbd5defe38f7810baf1bc6781f0c8b1bfcd2ac0` | `cacd293f-cc71-48e8-a7ad-6aa292331e07` |
| `oldkeys` | `b7537ae8-6f5e-4dc1-8509-83df6876cddd` | `6a861f49-63c7-4130-ae61-bc0ac1fb95df` | `51516eec90e15b621f131c849b182f53e2f78491a9bf93a5d1788f1d9e80efb5` | `59710311-077c-4f14-9546-6201d6be05bf` |

## Prompts

`slab`: "Original video game character, full body, front view, symmetrical relaxed A-pose with arms held 40 degrees away from the body, legs slightly apart, hands open, whole figure from head to feet in frame. A hulking undead brute: huge sloped shoulders, thick neck, small sunken glowing pale-yellow eyes, heavy underbite jaw, mottled grey-green rotting skin with dark veins, crescent-shaped bite wounds with dark red raw torn flesh on the left shoulder and right forearm, dried blood, patches of peeling skin. Wears ripped mud-stained work trousers with a rope belt, a torn heavy canvas butcher apron over a shredded shirt, worn boots. Slightly stylized AAA game sculpt, strong readable silhouette, detailed skin, even soft studio light, plain flat light grey background, no weapon, no text. No exposed bones, no organs, all limbs intact."

`gnash`: "Original video game character, full body, front view, symmetrical relaxed A-pose with arms held 40 degrees away from the body, legs slightly apart, hands open, whole figure from head to feet in frame. A feral undead runner: lean wiry build, hunched neck, wide torn grin with jagged teeth, milky white eyes in dark sockets, sparse matted dark hair, pale blue-grey decaying skin with purple bruising, deep crescent bite wounds with raw red torn flesh on the side of the neck and the left upper arm, blood-stained chin, long dirty claw-like nails. Wears a shredded bloodied hooded jacket with one sleeve ripped off, torn dark trousers, wrapped feet. Slightly stylized AAA game sculpt, strong readable silhouette, detailed skin, even soft studio light, plain flat light grey background, no weapon, no text. No exposed bones, no organs, all limbs intact."

`maw`: "Original video game character, full body, front view, symmetrical relaxed A-pose with arms held 40 degrees away from the body, legs slightly apart, hands open, whole figure from head to feet in frame. A beast-like undead ghoul standing upright on two human-shaped legs: broad powerful chest, long muscular arms with big clawed hands, bat-like torn ears, flattened snarling muzzle with fangs, burning amber eyes, a ridge of coarse black fur along shoulders and upper back, ash-brown leathery decaying skin with split scars, crescent bite wounds with raw red torn flesh on the chest side and thigh. Wears torn leather trousers with a wide buckled belt and ragged arm wraps. Slightly stylized AAA game sculpt, strong readable silhouette, detailed skin, even soft studio light, plain flat light grey background, no weapon, no text, no tail. No exposed bones, no organs, all limbs intact."

`oldkeys`: "Original video game character, full body, front view, symmetrical relaxed A-pose with arms held 40 degrees away from the body, legs slightly apart, hands open, whole figure from head to feet in frame. A menacing undead gravekeeper woman: tall, strong shoulders, gaunt snarling face, glowing pale green eyes, long tangled grey-white hair pulled back close to the head, ashen cracked decaying skin with black veins, crescent bite wounds with raw red torn flesh on the right cheek edge and the left forearm, bloodied hands. Wears a torn high-collared long-sleeved dark coat cut at the hips, heavy ragged trousers, tall mud-caked boots, a wide belt with old keys. Slightly stylized AAA game sculpt, strong readable silhouette, detailed skin and cloth, even soft studio light, plain flat light grey background, no weapon, no text. No exposed bones, no organs, all limbs intact."

## Licence terms: OPEN (owner and counsel)

Not read against the plan on the account. Before a public release, counsel records for Higgsfield, Meshy and the image model: the plan,
commercial use and ownership of the output, and any duty to credit or disclose. The same item is open for the premium bodies
(`PROVENANCE.md`).
