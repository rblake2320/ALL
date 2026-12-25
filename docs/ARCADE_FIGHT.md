# Game modes and Arcade Fight

Work items W-169 (modes, rules), W-193 (powers, levels, motion, blood), W-171 (classes, special powers, bosses, limits) and W-172 (beasts, wounds). What is built today, how it works, and how to change it.

## Game modes

**Game Modes** is in the main menu and in the pause menu. It lists only modes that can be played today:

- **Home Life**, the life simulation.
- **Arcade Fight**, one on one against the computer.

Opened from a running home, the home is saved and stops. It stays in memory and continues exactly where it was when the
player goes back. Leaving from there to the main menu, quitting or closing the tab saves it like leaving the game does.

**Who sees it.** Profiles of 15 and over (fixed rule 4 of [CORE_CONCEPT.md](CORE_CONCEPT.md)). A younger profile, an
unanswered age question or a missing profile sees no menu entry, and the controller refuses to open either screen
(`src/arcade/access.ts`, `src/game/modes.ts`).

## A fight

One arena (the Boneyard Ring), best of three rounds of 60 seconds. An even round counts for both sides, so a match never
has more than three rounds.

Fighters: the beasts, every body the profile may use, the player's own characters, and the zombies of the home being played.
**A body is only a look:** speed, reach and damage are the same for all. Strength comes from the chosen power and class and from
earned levels, never from a body or a purchase. The special power that goes with a body is a move, not extra strength. Very tall and very small bodies are
drawn closer to one size, because they share one reach.

| Key | Touch | Controller (Xbox / PlayStation) | Does |
|---|---|---|---|
| A, D or arrows | Left, Right | Pad or left stick | Walk |
| W or Up | Jump | Up | Jump; any strike in the air is a jump kick |
| S or Down | Duck | Down | Duck: punches and throws miss |
| Space | Block | LB, RB / L1, R1 | Stops strikes, not throws |
| J | Punch | X / Square | Press again as it lands: jab, cross, hook |
| K | Kick | A / Cross | While ducking: a sweep |
| L | Heavy | Y / Triangle | Slow and strong; while ducking: an uppercut |
| U | Throw | B / Circle | Beats a block |
| I | Power | RT / R2 | First power (300 of the bar); with a full bar (1000), the super |
| S and I | Duck and Power | Down and RT / R2 | Second power (350) |
| O, or Space and I | Special | LT / L2 | The fighter's special power (400) |

**Controllers.** Any pad the browser reports works, mapped by the standard button layout. In the main menu, the mode menu,
fighter choice and their windows the pad moves the focus, A / Cross presses and B / Circle goes back; Menu / Options
starts the fight from fighter choice and pauses a fight. A controller that disconnects pauses the fight. Typing (the first-run age question) and Home Life still
need a keyboard, mouse or touch. Tested with a simulated controller only.

Hits beat throws, throws beat blocks, blocks beat hits.

**A throw** holds before it hurls: the caught fighter is pulled in, held for 20 frames while the teeth go in, then thrown. One that
is beaten by the grab itself is hurled at once.

**Combos.** A strike that touches may be cut short only by a stronger one (`rank` in `src/arcade/moves.ts`), so a chain
always ends. Each further hit does 12% less (never under 30%), stun gets shorter, and the seventh hit knocks down
whatever it was. A fighter on the floor or getting up cannot be hit.

## Powers

The six rot powers of Create-a-Zombie, each with three moves (`src/arcade/powers.ts`). Any fighter may use any power; the
one suggested first is the zombie's own build, or one that suits the body. The bar starts at 300 and fills by hitting
and being hit.

| Power | First | Second | Super |
|---|---|---|---|
| Pestilence | Fly Swarm: flies, poisons | Sick Cloud: stays, poisons, slows | Plague Parade |
| Bone | Rib Toss: fast and high | Bone Cage: a shield | Grave Slam: charge and slam |
| Bog | Mud Ball: slows | Sinkhole: opens at a distance, holds | Swamp Surge: jump it |
| Fungal | Spore Puff: close, poisons | Mushroom Snack: heals | Toadstool Burst: all around, heals |
| Grave Call | Grabby Hands: from the floor at a distance | Soul Sip: takes health | Rise and Shine: heals |
| Voltage | Zap: the fastest | Jump Start: a dash punch | Thunderhead: at a distance |

Every power that hurts can be blocked, and a blocked one never ends a round. Poison never takes the last health. Two
flying powers that meet use each other up; a super flies on. In 240 computer fights each of the six wins 35 to 65%.

**Power-ups** fall into the ring from second 9, every 13 seconds: in the middle, or as a pair at equal distances, so no
side is favoured. Brain Snack heals, Fury adds 30% damage for 6 seconds, Coffin Lid shields, Jolt fills 400 of the bar.

## Special powers

Every fighter has one special power of its own beside the three of its power set, for 400 of the bar. Each of the
game's bodies has a different one with its own name (`BODY_SIGNATURES` in `src/arcade/kit.ts`): Crimson's Red Carpet,
Granny's Handbag Hello. The plain body and characters a player brought choose theirs in fighter choice.

A special power is three words, never a number:

| | |
|---|---|
| Shape | bolt, wave, trap, burst, rush, grasp |
| Effect | plain, poison, slowing, draining, launching |
| Speed | quick, steady, heavy |

The game works out damage and timing of all 90 combinations: an effect is paid for with damage, and so is a fast start.
Every one can be blocked, and landing one never fills the bar enough for the next.

## Classes

The four roles of Create-a-Zombie. A home zombie starts with its own role; any class goes with any power. Each has three
abilities, opened at levels 3, 8 and 14.

| Class | Level 3 | Level 8 | Level 14 |
|---|---|---|---|
| Bruiser | Heavy blows +8% | Under 30% health, damage +12% | Landing the special gives 2.5 seconds of fury |
| Wall | A small shield each round | A blocked super does no damage | Once a round, a shield under 30% health |
| Wrangler | Throws slow | Slowness lasts 40% longer | The special costs 280 |
| Mender | Poison lasts half as long | Healing gives 20% more | Once a round, 60 health when under 25% |

## Limits: nobody can build absolute power

`LIMITS` in `src/arcade/kit.ts`: points and class together never add more than **20% damage, 20% health and 30% bar**.
The engine itself cuts off the rest, so with 10 points in Might a Bruiser's extra damage adds nothing more.
Fury from a power-up or an ability is a moment on top and comes to an end.

What a player, a creator's file or another machine can hand to a fight is only: a power, a class, how many abilities are
open, three words and three point counts (`cleanKit`, `cleanStats`). Anything else is dropped and any number out of range is cut
to it, inside `createFight`, so no screen or later server can forget the check. Creator packs refuse any field they do not know, and
none of the known ones is about fighting ([CREATOR_KIT](contributors/CREATOR_KIT.md)).

A changed copy of the game on a player's own machine can still do what it likes there. When fights go online, the server
must run the fight itself; the rules are built for that.

Measured with computer fights: each special power against 100 others from both sides wins 38 to 60%, each class with all abilities
against the same fighter without them 52 to 63%.

## Bosses

Six bosses in order, chosen under Your opponent: Big Lug, Strongman, Mascot, Fortune Teller, Ringmaster, Crimson. Each opens
when the one before is beaten. A boss sets its own computer skill, has 20 to 45% more health than a fighter and up to 10% more damage, and
gets angry once a round under half health: a shield and a time of fury. The first win pays 150 to 600 experience, later
ones 40% of it, a lost or drawn fight 25%.

Bosses are the only fighters past the limits, and only the computer can be one: the engine takes a boss by name, for the second
fighter only, and reads its numbers from `src/arcade/bosses.ts`. Fighting with Crimson's body gives a normal fighter.

## Levels

A finished match gives experience: 60, 110 or 180 for a win on Easy, Normal or Hard, 60% of it for a draw and 35% for
a loss. There are 20 levels and each gives one point: **Might** (+2% damage), **Grit** (+2% health) or **Spirit** (bar
fills 3% faster), at most 10 in one. Points can be taken back at any time. On Hard the computer has as many points and
abilities as the player, on Normal half, on Easy none.

Level, points, chosen power, class and special powers, beaten bosses and the two violence switches are stored on the device with the settings (profile key `arcade`),
never in a home's save. Nothing is sent, and nothing here can be bought (fixed rule 5).

## Beasts

Slab, Gnash, Hollow Maw and Old Keys are living-dead bodies with bite wounds, free, and **only in Arcade Fight** (D-094). The home and
the town stay E10+ (D-085), so saves, Create-a-Zombie, town visitors and the renderer outside the ring all refuse them. The bites on
their skin are part of the body and stay with Blood off; the switch rules what a fight adds.

Every beast file must pass the body standard first (`docs/GAME_CRAFT.md`, "Bodies"): one solid, closed skin.

To add one: a row in `src/shared/beastBodies.ts` and the same in `tools/blender/cast/premium/beasts.json`, a special power in
`src/arcade/kit.ts`, its name in `src/i18n/en.ts`, then `prep_source.py` (takes Mixamo and Meshy rigs) and
`build_premium.py -- --set beasts`. How the four were made: `tools/blender/cast/premium/BEASTS_PROVENANCE.md`.

## Motion

`poses.ts` holds the marks a move passes through (wound up, landed, carried through, brought back) and `motion.ts` how
the body gets there: every joint is a damped spring with its own weight. Hips start a blow, the trunk follows, the hand
arrives on the frame the rules land it and carries on. A hit throws the head, trunk or legs its own way. Each power has
its own stance, footwork and three casts. All of it is picture only; the rules never read it.

## Contact

Two bodies touch; they do not sink into each other (`src/render/arcade/contact.ts`). After both fighters are posed, about a thousand
points of each one's own skin are tested against the other body, and what is inside comes out:

- hands, forearms, shins and feet move back to the surface; limb against limb, both give way;
- legs step past each other on slightly different lines through the ring, trunks part along it;
- a blow that counts is drawn on to the skin it hit, and its blood, stars and wound start there;
- in a grab both palms are set on the other's upper arms and the fingers close until they touch.

The bodies have one bone per hand. `hands.ts` gives every fighter two knuckle joints per hand when the fight loads, a player's own
character included, so hands make fists, guard and grip. The files stay as they are.

How a body is measured: `bodyShape.ts`. All of it is picture only; the rules place the fighters.

Nobody jumps: a body is moved aside at most 3.3 metres a second (1.7 times that while somebody flies), and trunks start to part before
they touch. In a grab the holder pulls the other in until both hands arrive.

`tests/unit/arcade/contact.test.ts` runs jab, kick, sweep, heavy, uppercut and grab through the real stage with three pairs of shipped bodies and
measures on their triangles, every second frame, how deep one is inside the other. It fails above 36 mm (without the step the same blows go 70 to
180 mm deep), when a gripping hand is more than 12 mm off the arm, and when a body jumps more than 70 mm in a frame. Low quality takes
fewer steps and may be half as deep again. Not measured: a player's own characters, other bodies, cross and hook, jump kicks and power moves.

A blow stops at the first skin in its way instead of going through, and holds there without flickering while the pose holds still.
A fighter's own arms are kept out of its own trunk and in front of its own back (`inFront` in `fightRig.ts`, `own` in `contact.ts`):
`ownArms.test.ts` checks every blow on six bodies; no hand is behind the line of the shoulders, no arm more than 80 mm inside
the own trunk (the upper end of a forearm on the ribs; without the step 110 mm). Skirts count as body.

**Characters that players bring** go through the same steps. `uploads.test.ts` converts person-shaped models with two naming
styles, three sizes and facing backwards, and runs every blow and grab with each of them on both sides.

What does not work yet, measured on five converted models with big heads and arms of 27 to 30 cm (the game's own have 65):

- In the heavy blow the head goes up to 17 cm into the other's head or shoulder for about two frames.
- When such a character grabs, one or both hands stay 6 to 46 cm short of the other's arms.

Pushing the bodies apart faster cured part of this and made them jump up to 34 cm in a frame, so it was not kept. The lunge and the
hold have to fit the length of the arms.

## Blood and extreme violence

Two switches, in fighter choice and in the pause window. Each stands alone, works at once in a running fight, and
changes the picture only: the same buttons give the same fight either way.

**Blood** is on by default, in the ring and nowhere else in the game. Sprays, stains and pools on the floor, wounds that build up as
the match goes on, and splashes on the lens at a knock-out. Off removes all
of it and brings back comic stars and stuffing.

**Extreme violence** is off by default. Bodies are thrown about harder and the camera shakes and jumps more on every
blow. With Blood on, sprays are about twice as heavy, a knock-out bursts with more than twice the drops, heavy blows
reach the lens, pools and wounds are larger. With Blood off it shows no blood. Reduce motion still stops
the shake, the camera jump and the lens splashes.

**Wounds** open where a blow lands: a light blow bruises until the skin gives, a heavy one splits it, a special one tears it, and
a grab ends in a bite. Each is a piece of the body's own skin with a drawn mark on it, so it bends with the body. Marks spread
out, stay for the whole match, and the oldest makes room after 18. The marks are drawn in code; there are no image files.

Whatever is on, no limbs come off and no bone or organs are shown.

These are owner decisions (D-101, D-092) and go past the E10+ target of D-085. A switch does not lower a rating (D-077), so
the rating must be settled again before a release that contains it.

## The computer

**It** holds the same buttons as a player, with the same moves. It sees only where the fighters, flying
powers and power-ups are and what the fighters are doing, 15 to 34 frames late depending on the level. It never sees the player's buttons.

## How it is built

| Part | Where |
|---|---|
| Rules: 60 whole-number steps a second, no clock; power-ups come from the match's own seed | `src/arcade/engine.ts`, `moves.ts`, `powers.ts` |
| Classes, special powers, limits | `src/arcade/kit.ts` |
| Bosses | `src/arcade/bosses.ts` |
| Levels, points, what is kept | `src/arcade/progress.ts` |
| Computer opponent, with its own seeded generator | `src/arcade/ai.ts` |
| Real time to steps, knock-out slow motion | `src/arcade/match.ts` |
| Arena, camera, effects | `src/render/arcade/` |
| Poses, joint springs, and hands and feet placed by two-bone reach, for every body | `src/render/arcade/poses.ts`, `motion.ts`, `fightRig.ts` |
| Powers and power-ups, arcs of blows, blood, wounds | `src/render/arcade/show.ts`, `trails.ts`, `gore.ts`, `wounds.ts` |
| Contact, knuckles, body measuring | `src/render/arcade/contact.ts`, `hands.ts`, `bodyShape.ts` |
| Pictures drawn in code: sky, planks, glow, mist | `src/render/arcade/surfaces.ts` |
| Beasts | `src/shared/beastBodies.ts` |
| Screens, keys, touch, controllers | `src/ui/arcade/` |

The rules import nothing from the home simulation, so a fight cannot change a save. The same buttons and seed give the
same fight on every machine, at any frame rate.

Reduce motion turns off camera shake, slow motion, camera zoom, banner movement, the ring going dark for a super, lens
splashes and most idle movement. Power light fades in and out; nothing flashes.

## Checks

- `npx vitest run tests/unit/arcade`: rules, fairness between the sides, powers, classes, all 90 special powers, limits, bosses, levels, motion, computer, age limit, waiting home, and the
  poses on every shipped character file.
- `npm run e2e:arcade`: the built game in a browser, keyboard, touch and a simulated controller, from 360 to 1920 pixels wide.

## Not built

A second player, more arenas and online fights.
