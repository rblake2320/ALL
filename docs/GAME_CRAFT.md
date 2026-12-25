# Game craft: what good looks like, and how this repo checks it

Read this before any work on how the game looks, moves, fights or sounds. It exists so that every new session, person or
agent, starts from what the field knows today and not from memory.

## How to use it

1. Read the rows that touch your work.
2. **Search before you build.** Look for newer methods and for how current games do it, even when a row looks complete.
   A row past its "re-check by" date must be searched again before you rely on it.
3. Write down what you learned: change the row, its source and both dates in the same pull request as the work.
4. What can be measured becomes a test. A rule with a test names it. A rule without one says "by eye", and the pull
   request shows pictures or footage of it from the real game.
5. Methods only. Nothing is copied from other games: no art, names, text, sounds or code (`docs/IP_NOTES.md`).

A source is a talk, paper, article or official page by people who built the thing. "It is commonly known" is not one:
rows without a published source are marked "measured here".

## Fighting

| Rule | Why | Checked by | Source | Checked | Re-check by |
|---|---|---|---|---|---|
| Two bodies never sink into each other. A fist stops on the skin, legs step past each other, a grabbing hand closes until its fingers touch the arm | The first thing that makes a fight look fake | `tests/unit/arcade/contact.test.ts`: depth measured on the drawn triangles, with a control that must fail | measured here | 2026-12-24 | 2027-06-24 |
| Correcting contact must not make a body jump. A fighter is moved aside at most 3.3 metres a second, trunks start to part before they touch, and the limbs take the rest | The first version kept bodies apart perfectly and threw them up to 271 mm in one frame: the depth looked right and the film did not | the jump limit in `tests/unit/arcade/contact.test.ts` | measured here | 2026-12-24 | 2027-06-24 |
| Blood and wounds start on the skin of the one who was hit, not where the fist flew on to | An uppercut is over the head by the time it counts | `blood starts on the skin` in the same file, fails without the fix | measured here | 2026-12-24 | 2027-06-24 |
| The ruler is not the solver. Contact is measured with an exact inside test on the real mesh, never with the simplified shapes that did the correcting | Otherwise the tool grades itself: the first version of this test read 0 mm where thighs crossed | `the ruler` in the same file | [Jacobson et al., generalized winding numbers](https://igl.ethz.ch/projects/winding-number/) | 2026-12-24 | 2027-12-24 |
| The struck fighter shakes more than the striker, sideways on the ground, fading, and stronger for stronger blows | Hit stop reads as weight | by eye | [Sakurai on hit stop](https://www.youtube.com/watch?v=tycbMSjDDLg) | 2026-12-24 | 2027-06-24 |
| Hit stop grows with the blow. Street Fighter V holds 8, 12 and 15 frames for light, medium and hard; this game holds 5 to 11 | The player feels the difference between blows | `src/arcade/moves.ts` (`hitstop`) | [De Heras on hit feel](https://www.jasondeheras.com/gamedesign/2021/4/23/how-do-3rd-person-melee-combat-games-communicate-game-and-hit-feel) | 2026-12-24 | 2027-06-24 |
| The picture never decides the fight | Same result on every device, and online play later | `tests/unit/arcade/contact.test.ts` and `fightRig.test.ts`: same fight with the picture on and off | measured here | 2026-12-24 | 2027-12-24 |

## Motion: how fluid is right

Fluid between blows, sharp inside one. A fight that is smooth everywhere looks like swimming; one that is sharp everywhere looks like a doll.

| Rule | Why | Checked by | Source | Checked | Re-check by |
|---|---|---|---|---|---|
| Few frames, strong poses. A jab takes 5 frames of 60 a second to land and a heavy blow 15; half of that or more is winding up | With no time for in-betweens, the wind-up and the key pose carry the power | `tests/unit/arcade/motion.test.ts`: the fist is on its target on the very frame the engine lands the blow | [Cartwright on Skullgirls, GDC 2014](https://www.gamedeveloper.com/production/video-creating-fluid-and-powerful-animations-for-i-skullgirls-i-) | 2026-12-24 | 2027-06-24 |
| The body arrives in order: hips, trunk, hand. The hand goes past the target and comes back | Everything arriving at once reads as a machine | the same file: hips go first, the hand carries on past the target | [notes from the same talk](https://80.lv/articles/tips-on-making-fluid-and-powerful-animations) (overshoot, follow-through) | 2026-12-24 | 2027-06-24 |
| A change of move keeps the speed the body already has. No cross-fade from one pose to the next | A cross-fade slides all limbs along together | a damped spring in every joint (`src/render/arcade/motion.ts`); the same file: the same motion at 30, 60 and 144 pictures a second | [Bollo on Gears of War 4, SIGGRAPH 2017](https://history.siggraph.org/?p=84136), which also dropped blended transitions | 2026-12-24 | 2027-06-24 |
| Nobody ever stands frozen, and every kind of blow throws the body its own way | A still body between moves is what makes a fighter a mannequin | the same file: nothing freezes for a tenth of a second | measured here | 2026-12-24 | 2027-06-24 |

## Light and picture

| Rule | Why | Checked by | Source | Checked | Re-check by |
|---|---|---|---|---|---|
| Key, fill and rim light on the fighters. No strong coloured rim in a realistic style | A bright coloured edge makes a body look cut out | by eye | [Capcom on Street Fighter 6 lighting](https://www.streetfighter.com/6/ja-jp/column/detail/lighting02) | 2026-12-24 | 2027-06-24 |
| Fighters have lights of their own that follow them; the background is darker and less colourful | They must be readable first | by eye | [Tekken 8 lighting talk](https://gamemakers.jp/article/2025_04_02_86939/) | 2026-12-24 | 2027-06-24 |
| Wounds have rough edges with blood round them, never a hard cut line | Hard cuts look stuck on | by eye | [Valve on wounds](https://alex.vlachos.com/graphics/Vlachos-GDC10-Left4Dead2Wounds.pdf) | 2026-12-24 | 2027-06-24 |

## Bodies

| Rule | Why | Checked by | Source | Checked | Re-check by |
|---|---|---|---|---|---|
| A character file is one solid, closed skin: no hollow shell, no hidden inner wall, no patchwork cut open along its texture seams | Cracks show as lines on the skin, and hidden walls take half the triangles | `tests/unit/premium-assets/bodyStandard.test.ts`, every body in the game | measured here | 2026-12-24 | 2027-06-24 |
| Join the vertices of a generated model before thinning it | Thinning a model that is cut open at its seams tears it there | the same test; `tools/blender/cast/premium/prep_source.py` | measured here | 2026-12-24 | 2027-06-24 |

New bodies must meet the standard before they go in. Twelve files from before it do not: the five true-to-life bodies (Fisherman, Lowside,
Patient, Sexton, Waitress; both versions of each) are cut open along their texture seams, the Bride is hollow at one thigh, and 7% of the classic zombie's
edges are open. The test lists them; the list can only get shorter. A player's own character is not held to it.

The body rule is the least a file must meet **before** it goes into the game, not something to put right later. Bodies made
before the rule that miss it are listed in the test with what is wrong; the list may only get shorter.

## What this page does not promise

It holds what has been looked up or measured, not everything there is to know. Areas without rows (sound, crowds, camera,
online play, controller feel) have not been researched for it yet: start there with a search and add the first rows.
