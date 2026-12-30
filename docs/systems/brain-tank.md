# The Brain Tank (W-211, D-109)

Every zombie of the household has a tank. What it gets done fills it. A full tank is spent on a habit that the zombie keeps for good; then the
tank starts again, 100 points bigger than before. You find it in the zombie's panel under **Brain**.

Rules: `src/shared/brain.ts`. Simulation: `src/sim/systems/brain`. Screen: `src/ui/hud/agent/BrainTab.tsx`.

## What fills it

| What | Points | For whom |
|---|---:|---|
| A story mission | 40 | everybody in the household |
| The challenge of the week | 40 | everybody in the household |
| A neighbourhood quest, or a task of the day | 25 | everybody in the household |
| A skill level, a promotion, an aspiration milestone | 15 | the zombie itself |
| Something the **player ordered** and that was carried out: a repair or a bill 5; cooking, stitching, embalming, reading, painting, chess, practice 4; cleaning, exercise, plants 3; talking to somebody 2; other things 1 | 1 to 5 | the zombie itself |
| The first time it ever does such a thing | 5 more | the zombie itself |

Nothing: being mean, slamming doors, sitting around, switching lights; and whatever free will, a job or a habit does.

**It cannot be rushed.**
- 100 points a day of the zombie's life at most.
- Nothing counts in a house where no order of the player was carried out today or yesterday. A game left running fills no tank.
- The same thing again on the same day is worth half, then a quarter, then nothing.
- It stops when it is full and waits. Nothing is lost by staying away.
- It cannot be bought.

The first tank holds 100 points, the second 200, and so on, up to six habits (tank 6 is full on day 21 at the earliest).

## Habits

Ready to pick from the start: *freshens up in the morning* (6 to 11), *tidies up in the evening* (17 to 22), *practises something every day* (12 to 20).
Something the player ordered on three different days, with never more than a week between two of them, is offered as well, at about the hours it was asked for.

A zombie does a habit once a day, inside its hours, when it has nothing else to do, right before its free will takes over. It does not when

- free will is not on **Full**,
- a need is urgent (the same limits as for jobs), or it is not at home,
- the habit is switched off.

A habit never costs money, never needs another zombie, and never does what free will may not do.

## Saves and determinism

`WorldState.brain` is absent until the game starts it with the recorded command `brain begin`: in a new world at once, in an older save after its
journal was replayed. Until then the system does nothing, so older saves, their journals and the home-only reference worlds (AC-1) run exactly as before.
A zombie that lived before starts with points for its skills, job level and milestones, 600 at most. The save check
(`src/persistence/validation/brainSchema.ts`) cuts a forged brain down to what is possible.

Daily and weekly tasks belong to the profile, not to a world (`src/economy/daily.ts`). When one is done, the game tells the world it was done in with the
recorded command `brain task`; its key counts once per world.

## Tests

`npx vitest run tests/unit/brain` and `node tests/e2e/brain.mjs` (desktop and phone).
