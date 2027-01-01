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
| Something the **player ordered** and that was carried out: a repair or a bill 12; cooking, cleaning, stitching, embalming, reading, painting, chess, practice, exercise, plants 8; talking to somebody 4; other things 4 | 4 to 12 | the zombie itself |
| The first time it ever does such a thing | 6 more | the zombie itself |

Nothing: being mean, slamming or knocking on doors, sitting around, switching lights; and anything free will, a job or a habit does, as a deed. A mission or a
skill level counts however it came about, on a day the house is played.

**It cannot be rushed.**
- 100 points a day of the zombie's life at most.
- Nothing counts in a house where the player did nothing today or yesterday: gave no order, built nothing, bought nothing, looked after no pet. A game left running fills no tank.
- The same thing again on the same day is worth half, then a quarter, then nothing.
- It stops when it is full and waits. Nothing is lost by staying away.
- It cannot be bought.

The first tank holds 100 points, the second 200, and so on, up to six habits (tank 6 is full on day 21 at the earliest).

## Habits

What a tank can buy is shown from the start. Ready to pick:

| Habit | Hours | What it does |
|---|---|---|
| Thinks ahead | 8 to 20 | looks for what the home will soon be missing, and asks you (see below) |
| Freshens up in the morning | 6 to 11 | a shower, or at least a wash at the sink |
| Tidies up in the evening | 17 to 22 | one mess: a dish, a grimy table or stove, a full bin, ash, the fridge |
| Practises something every day | 12 to 20 | reads, paints, plays chess, programs, practises a speech or a stitch: something else each day, from what the home has |

Something the player ordered on three different days, with never more than a week between two of them, is offered as well, at about the hours it was asked for, if
it is done at an object. When the home has nothing for a habit, the panel says so and what it needs.

A zombie does a habit once a day, inside its hours, when it has nothing else to do, right before its free will takes over. A brain in a bubble and "A learned habit" in
the queue show it. It does not when

- free will is not on **Full**,
- a need is urgent (the same limits as for jobs), or it is not at home,
- the habit is switched off.

Apart from the questions of "Thinks ahead", habits are free: cooking, bills, throwing away food, limbs, reanimation and fires can never be a habit: they cost money or cannot be undone. The engine also refuses every spending of a
habit, as it does for jobs.

## Thinks ahead (W-212, D-110)

Free will already pays bills on their last day, cooks when somebody is hungry and repairs what breaks. It cannot do any of that in a home that has no
stove. A zombie that thinks ahead looks around once a day and asks about the first thing that is missing, in this order:

| Missing | It proposes |
|---|---|
| A place to cook | a fridge and a stove |
| A way to stay fresh | an ice bath |
| An income: nobody in the household has a job | looking for work that fits its best skill |
| A way to pay bills | a mailbox |
| A place to sleep for everybody | a coffin |
| A shower | a shower |
| Something to do | a television |

- It asks with a letter that names the price. Nothing is bought without your yes, a yes covers only the things and the price in the letter, and "Not now" is what happens when you do not answer within 12 game hours.
- "Not now" asks again after 3 days. "Never ask this again" is kept for good.
- One question a day for the whole household, however many zombies have learned it.
- It keeps the unpaid bills and $50 aside, $400 for a shower or a television, when it asks and again when you answer. When that is not enough it says how much is missing.
- New things go next to what they belong with, back to a wall, where they can be used and block nobody's way. When there is no such place it says so.
- You can undo the purchase, or move or sell it, as if you had bought it yourself.

Rules: `src/shared/foresight.ts`. Simulation: `src/sim/systems/brain/ahead.ts`. The answers are remembered in `WorldState.brain.asked`, absent until the first one.

## Saves and determinism

`WorldState.brain` is absent until the game starts it with the recorded command `brain begin`: in a new world at once, in an older save after its
journal was replayed. Until then the system does nothing, so older saves, their journals and the home-only reference worlds (AC-1) run exactly as before.
A zombie that lived before starts with points for its skills, job level and milestones, 600 at most; if that fills a tank, the player is told. What is left over goes into the next tank. The save check
(`src/persistence/validation/brainSchema.ts`) cuts a forged brain down to what is possible.

Daily and weekly tasks belong to the profile, not to a world (`src/economy/daily.ts`). When one is done, the game tells the world it was done in with the
recorded command `brain task`; its key counts once per world.

## Tests

`npx vitest run tests/unit/brain` and `node tests/e2e/brain.mjs` (desktop and phone).
