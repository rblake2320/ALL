# Game modes and Arcade Fight

Work items W-169 (modes, rules) and W-170 (powers, levels, motion, blood). What is built today, how it works, and how to change it.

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

Fighters: every body the profile may use, the player's own characters, and the zombies of the home being played.
**A body is only a look:** speed, reach and damage are the same for all. Strength comes from the chosen power and from
earned points, never from a body or a purchase. Very tall and very small bodies are
drawn closer to one size, because they share one reach.

| Key | Touch | Controller (Xbox / PlayStation) | Does |
|---|---|---|---|
| A, D or arrows | Left, Right | Pad or left stick | Walk |
| W or Up | Jump | Up | Jump; any strike in the air is a jump kick |
| S or Down | Duck | Down | Duck: punches and throws miss |
| Space | Block | LB, RB, LT / L1, R1, L2 | Stops strikes, not throws |
| J | Punch | X / Square | Press again as it lands: jab, cross, hook |
| K | Kick | A / Cross | While ducking: a sweep |
| L | Heavy | Y / Triangle | Slow and strong; while ducking: an uppercut |
| U | Throw | B / Circle | Beats a block |
| I | Power | RT / R2 | First power (300 of the bar); with a full bar (1000), the super |
| S and I | Duck and Power | Down and RT / R2 | Second power (350) |

**Controllers.** Any pad the browser reports works, mapped by the standard button layout. In the main menu, the mode menu,
fighter choice and their windows the pad moves the focus, A / Cross presses and B / Circle goes back; Menu / Options
starts the fight from fighter choice and pauses a fight. A controller that disconnects pauses the fight. Typing (the first-run age question) and Home Life still
need a keyboard, mouse or touch. Tested with a simulated controller only.

Hits beat throws, throws beat blocks, blocks beat hits.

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

## Levels

A finished match gives experience: 60, 110 or 180 for a win on Easy, Normal or Hard, 60% of it for a draw and 35% for
a loss. There are 20 levels and each gives one point: **Might** (+2% damage), **Grit** (+2% health) or **Spirit** (bar
fills 3% faster), at most 10 in one. Points can be taken back at any time. On Hard the computer has as many points as
the player, on Normal half, on Easy none.

Level, points, chosen power and the two violence switches are stored on the device with the settings (profile key `arcade`),
never in a home's save. Nothing is sent, and nothing here can be bought (fixed rule 5).

## Motion

`poses.ts` holds the marks a move passes through (wound up, landed, carried through, brought back) and `motion.ts` how
the body gets there: every joint is a damped spring with its own weight. Hips start a blow, the trunk follows, the hand
arrives on the frame the rules land it and carries on. A hit throws the head, trunk or legs its own way. Each power has
its own stance, footwork and three casts. All of it is picture only; the rules never read it.

## Blood and extreme violence

Two switches, in fighter choice and in the pause window. Each stands alone, works at once in a running fight, and
changes the picture only: the same buttons give the same fight either way.

**Blood** is on by default, in the ring and nowhere else in the game. Sprays, stains and pools on the floor, wounds that build up as
health falls, and splashes on the lens at a knock-out. Off removes all
of it and brings back comic stars and stuffing.

**Extreme violence** is off by default. Bodies are thrown about harder and the camera shakes and jumps more on every
blow. With Blood on, sprays are about twice as heavy, a knock-out bursts with more than twice the drops, heavy blows
reach the lens, pools are larger and wounds show sooner. With Blood off it shows no blood. Reduce motion still stops
the shake, the camera jump and the lens splashes.

Whatever is on, no limbs come off and no bone or organs are shown.

These are owner decisions (D-091, D-092) and go past the E10+ target of D-085. A switch does not lower a rating (D-077), so
the rating must be settled again before a release that contains it.

## The computer

**It** holds the same buttons as a player, with the same moves. It sees only where the fighters, flying
powers and power-ups are and what the fighters are doing, 15 to 34 frames late depending on the level. It never sees the player's buttons.

## How it is built

| Part | Where |
|---|---|
| Rules: 60 whole-number steps a second, no clock; power-ups come from the match's own seed | `src/arcade/engine.ts`, `moves.ts`, `powers.ts` |
| Levels and points | `src/arcade/progress.ts` |
| Computer opponent, with its own seeded generator | `src/arcade/ai.ts` |
| Real time to steps, knock-out slow motion | `src/arcade/match.ts` |
| Arena, camera, effects | `src/render/arcade/` |
| Poses, joint springs, and hands and feet placed by two-bone reach, for every body | `src/render/arcade/poses.ts`, `motion.ts`, `fightRig.ts` |
| Powers and power-ups, arcs of blows, blood | `src/render/arcade/show.ts`, `trails.ts`, `gore.ts` |
| Screens, keys, touch, controllers | `src/ui/arcade/` |

The rules import nothing from the home simulation, so a fight cannot change a save. The same buttons and seed give the
same fight on every machine, at any frame rate.

Reduce motion turns off camera shake, slow motion, camera zoom, banner movement, the ring going dark for a super, lens
splashes and most idle movement. Power light fades in and out; nothing flashes.

## Checks

- `npx vitest run tests/unit/arcade`: rules, fairness between the sides, powers, levels, motion, computer, age limit, waiting home, and the
  poses on every shipped character file.
- `npm run e2e:arcade`: the built game in a browser, keyboard, touch and a simulated controller, from 360 to 1920 pixels wide.

## Not built

A second player, more arenas and online fights.
