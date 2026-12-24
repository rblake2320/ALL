# Game modes and Arcade Fight

Work item W-169. What is built today, how it works, and how to change it.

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
**A body is only a look:** health, speed, reach and damage are the same for all. Very tall and very small bodies are
drawn closer to one size, because they share one reach.

| Key | Touch | Does |
|---|---|---|
| A, D or arrows | Left, Right | Walk |
| W or Up | Jump | Jump; any strike in the air is a jump kick |
| S or Down | Duck | Duck: punches and throws miss |
| Space | Block | Stops strikes, not throws |
| J | Punch | Press again as it lands: jab, cross, hook |
| K | Kick | While ducking: a sweep |
| L | Heavy | Slow and strong; while ducking: an uppercut |
| U | Throw | Beats a block |
| I | Power | Grave Slam, when the power bar is full |

Hits beat throws, throws beat blocks, blocks beat hits.

**Combos.** A strike that touches may be cut short only by a stronger one (`rank` in `src/arcade/moves.ts`), so a chain
always ends. Each further hit does 12% less (never under 30%), stun gets shorter, and the seventh hit knocks down
whatever it was. A fighter on the floor or getting up cannot be hit.

**The computer** holds the same buttons as a player, with the same health and moves. It sees only where the fighters are
and what they are doing, 15 to 34 frames late depending on the level. It never sees the player's buttons.

**Nothing is stored or sent.** A result is not saved and earns nothing yet.

## How it is built

| Part | Where |
|---|---|
| Rules: 60 whole-number steps a second, no clock, no randomness | `src/arcade/engine.ts`, `moves.ts` |
| Computer opponent, with its own seeded generator | `src/arcade/ai.ts` |
| Real time to steps, knock-out slow motion | `src/arcade/match.ts` |
| Arena, camera, effects | `src/render/arcade/` |
| Poses: one table for every body, hands and feet placed by two-bone reach | `src/render/arcade/poses.ts`, `fightRig.ts` |
| Screens | `src/ui/arcade/` |

The rules import nothing from the home simulation, so a fight cannot change a save. The same buttons and seed give the
same fight on every machine, at any frame rate.

Reduce motion turns off camera shake, slow motion, camera zoom and banner movement.

## Checks

- `npx vitest run tests/unit/arcade`: rules, fairness between the sides, computer, age limit, waiting home, and the
  poses on every shipped character file.
- `npm run e2e:arcade`: the built game in a browser, keyboard and touch, from 360 to 1920 pixels wide.

## Not built

A second player, gamepads, rewards, more arenas and online fights.
