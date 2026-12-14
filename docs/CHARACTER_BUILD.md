# Character build: how a zombie is made at the start

The owner asked for character creation built the way DC Universe Online builds a character, adapted to zombies.
This page says how the reference game does it, how ours maps onto it, what is built, and what comes next. The
choices themselves (five causes, six rot powers, eight weapon styles, five movement modes) are the owner-approved
lists of [`contract-requests/zombie-build-system.md`](contract-requests/zombie-build-system.md) §3 (decided
2026-11-12). We copy structure only: no names, characters or content of the reference game.

## 1. The reference game's order of choices

Sources: the [DC Universe Online fan wiki](https://dcuniverseonline.fandom.com/wiki/Character_Creation),
[Wikipedia](https://en.wikipedia.org/wiki/DC_Universe_Online), and [dcuobloguide.com](https://dcuobloguide.com/)
(traits, styles, armories).

1. **Side** (hero or villain).
2. **Mentor**, which sets the **origin** (physical, mystical or technological) and the gear families on offer.
3. **Personality**: posture, emotes and expressions.
4. **Body**: gender and body type (short, medium, tall, spry, athletic, large).
5. **Movement mode** (flight, acrobatics, speed, later more).
6. **Power set** (one of about fifteen elements); each set has a damage role and one alternate role.
7. **Weapon** (about a dozen), which sets the combo strings.
8. **Appearance**: style slots (head, face, chest, hands, legs, feet, back, waist, shoulders), colours, saved looks.
9. A shortcut: start from scratch or from an **"inspired by" template** that pre-fills every step, then change
   anything.

Later, **armories** save whole builds (role, gear, styles, colours, loadout) and swap them in one click.

## 2. Ours

| Reference step | Afterlife Lease | Where |
|---|---|---|
| Side | not used: everyone is a zombie lodger; the fight side is Frontier opt-in (`combat-power.md`) | n/a |
| Mentor and origin | **Cause of death**: Plague, Graveyard, Swamp, Lab, Curse | Build tab, step 1 |
| Personality | Traits and aspiration (exist) plus Style: walk, idle, stance (planned) | Personality tab; Style later |
| Body | Classic body sliders or one of the sculpted bodies | Body tab |
| Power set and role | **Rot power** with its two roles: Pestilence, Bone, Bog, Fungal, Grave Call, Voltage | Build tab, step 2 |
| Weapon | **Weapon style**: Claws, Club, Blade, Polearm, Thrown, Launcher, Chains, Contraption | Build tab, step 3 |
| Movement mode | **Movement**: Lurch, Crawl, Sprint, Leap, Burrow | Build tab, step 4 |
| Appearance | Hair, Outfit, colours; slots and saved looks per `zombie-builder.md` | Hair and Outfit tabs |
| "Inspired by" template | Starting presets (an open pull request, rblake2320/ALL#6, adds six) | Identity tab |
| Armories | Saved builds, up to four per zombie | planned |

## 3. Built (phase 1, 2026-12-13)

- A **Build** tab in Create-a-Zombie, second after Identity, with the four steps in the reference game's order. It
  counts "n of 5 chosen" (the role counts as a step) and shows what goes well with the chosen movement.
- The build is saved with the zombie (`AgentState.build`) and passes through saves. It is kept only when complete;
  a broken one in a hand-edited save is dropped with a note, never a failed load. Worlds made without a build are
  byte-identical to before: no field is written and no random number is drawn.
- Code: `src/shared/zombieBuild.ts` (lists, validation), `src/ui/shell/screens/caz/CazBuild.tsx` (the tab),
  `src/game/cazState.ts` (draft and hand-off), `src/sim/engine/world.ts`, `src/persistence/validation/worldSchema.ts`.
  Tests: `tests/unit/build/` (12), plus `buildSave.test.ts` (8) for real saves. No schema version bump: decision D-089.

**Nothing in phase 1 changes the game.** The tab says so, and each cause's perk is labelled "Planned home perk".

## 4. Next phases

| Phase | What | Notes |
|---|---|---|
| 2 | **Home perks** of each cause of death (§3.7 of the build proposal) | Spoil rate, garden growth, bath freshness, repair speed, social aspiration points: each needs its hook in a home system |
| 3 | **Style**: walk, idle, stance, groan set, signature pose | Needs walk and idle clip variants on the shared rig |
| 4 | **Rot-power life abilities** (three per power) and skill points | Pest Control, Bone Craft, Ghoul Helper, ... |
| 5 | **Saved builds** (armories) and the **Zombie Card** showing the build in play | |
| 6 | **Frontier fight use**: abilities, combo strings, movement dodges, gear and sets | With the combat system (`combat-power.md`) |
| art | An icon or picture for every choice, in place of text-only buttons | |
