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
| I | Power | RT / R2 | Grave Slam, when the power bar is full |

**Controllers.** Any pad the browser reports works, mapped by the standard button layout. In the main menu, the mode menu,
fighter choice and their windows the pad moves the focus, A / Cross presses and B / Circle goes back; Menu / Options
starts the fight from fighter choice and pauses a fight. A controller that disconnects pauses the fight. Typing (the first-run age question) and Home Life still
need a keyboard, mouse or touch. Tested with a simulated controller only.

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
| Screens, keys, touch, controllers | `src/ui/arcade/` |

The rules import nothing from the home simulation, so a fight cannot change a save. The same buttons and seed give the
same fight on every machine, at any frame rate.

Reduce motion turns off camera shake, slow motion, camera zoom and banner movement.

## Checks

- `npx vitest run tests/unit/arcade`: rules, fairness between the sides, computer, age limit, waiting home, and the
  poses on every shipped character file.
- `npm run e2e:arcade`: the built game in a browser, keyboard, touch and a simulated controller, from 360 to 1920 pixels wide.

## Not built

A second player, rewards, more arenas and online fights.
