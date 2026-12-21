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
| Personality | Traits and aspiration (exist) plus **Style**: walk, idle, stance, resting face, groan set (built, §5); emotes, signature pose (later) | Personality tab; Style tab |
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

## 4. Built (phase 2, 2026-12-14): home perks

Each cause of death now changes life at home, for zombies made with a build. Only a complete build is kept (all five
choices), so the perk needs all five; until then the tab shows the perk as waiting on the other choices. The perk multiplies a number a home
system already reads through the trait multipliers, so it stacks with traits (Clumsy ×1.5 fire and Lab ×0.5 give ×0.75).

| Cause | Perk (as shown in the tab) | Key and value | Read by |
|---|---|---|---|
| Plague | spoiled food poisons you half as often | `spoilSick` ×0.5 | `src/sim/systems/home/food/eating.ts` |
| Graveyard | limbs fall off 15% less often | `limbLoss` ×0.85 | `src/sim/systems/home/decay/limbs.ts` |
| Swamp | washing restores 15% more Odor Control | Odor Control (`hygiene`) gains ×1.15 | `changeNeed` in `src/sim/engine/needs.ts` |
| Lab | half as likely to start a kitchen fire | `fireChance` ×0.5 | `src/sim/systems/home/food/cooking.ts` |
| Curse | Social fills 10% faster | `social` gains ×1.1 | `changeNeed` in `src/sim/engine/needs.ts` |

- Table: `CAUSE_PERKS` in `src/shared/zombieBuild.ts` (frozen). Applied in `traitMult` and `gainMult` in
  `src/sim/engine/needs.ts`, only when the zombie has a build; without one there is no extra multiply, so old and
  build-less worlds run exactly as before. Swamp and Curse scale gains only, never losses.
- **Changed from the phase 1 wording.** Phase 1 listed spoil rate, garden growth, bath freshness, repair and crafting
  speed, and social aspiration points. The game has no garden growth or crafting system, food spoils per fridge (not
  per cook), and aspiration points come from milestones, not socialising. Rather than show perks that do nothing,
  each cause got the nearest effect a home system really has. Garden growth and repair speed can come back when
  those systems exist.
- Tests: `tests/unit/build/homePerks.test.ts`. They prove each perk moves the real number through the real function,
  that every perk key is read by a trait-multiplier call in `src/sim/systems`, that a partial build gets no perk, that a zombie without a build is untouched to the bit,
  and that hostile build values (unknown cause, inherited cause, `__proto__`) give no perk.

## 5. Built (phase 3 step 1, 2026-12-14): Style — walk, idle, stance

A **Style** tab in Create-a-Zombie, third after Identity and Build, offers the approved lists of
[`zombie-build-system.md`](contract-requests/zombie-build-system.md) §3.6: walk (shamble, limp, stagger, march, sneak,
sway, drag-foot), idle (sway, twitch, head tilt, scratch, hum) and stance (hunched, upright, lopsided). Each choice has
a name and a one-line description; the turntable shows the choices (the Shuffle pose shows the walk). Style is
cosmetic: it never changes a number (ZBS-6). All choices are free for now; the unlock rules of §3.6 ("3 free; more from
aspirations and seasons") are not built.

**Data.** `src/shared/zombieStyle.ts` holds the lists, type guards, `normalizeStyle` (own data slots only: inherited
values, getters, `__proto__`, unknown keys and values are dropped; a hostile Proxy is caught) and `resolveStyle`. The
defaults (shamble, sway, hunched) are what the shared clips already do, and **absent means default**: only slots that
differ from the default are stored, and a style with none is not stored at all. A zombie or a save without a style draws
exactly as before, and choosing the defaults writes nothing.

**Storage: on the agent, not the appearance.** `AgentState.style` (and `NewMemberSpec.style` in Create-a-Zombie), next to
`build`. The renderer reads the agent each frame anyway (`AgentManager.syncOne` reads `anim`, `expression`, `limbs`
from it), so it reads `style` there too. The appearance was not used because it is shared with places a Style must not
leak into or be silently stripped by: the shared-town protocol sends a look of listed appearance fields only
(`docs/SHARED_TOWN.md`), `sanitizeAppearance` in the character library rebuilds the appearance from its known fields,
portraits and presets hash it, and its seed picks blink and loop phases. Saves validate it in `worldSchema.ts`
(`optionalStyle`): unknown slots are dropped with a note, explicit defaults are folded away silently, never a failed
load. No schema version change and no migration: the field is optional and older saves have none (fixture test). Like the
build, a style is set at creation only; there is no command to change it later.

**Not read by the simulation.** Only `src/sim/types.ts`, `src/sim/contracts.ts` and `createNewWorld` (which copies it,
drawing no random number) name it. `tests/unit/style/styleSim.test.ts` fails if any other simulation file imports the
style module or reads an agent's `.style`, and `styleWorld.test.ts` steps a household with styles and one without for six
game hours with the AC-1 scripted player: the worlds (style field removed) and every event match byte for byte.

**Renderer: drawn on the shared rig at runtime, no new clip files** (Blender is not available for this step).
`src/render/characters/style.ts` is a post-mixer layer built like the mood posture layer (`posture.ts`): small
rotations about the rig's semantic axes, applied after the AnimationMixer and undone before it runs again, allocation
free per frame, pure functions of render time and a per-zombie seed (no randomness, nothing the sim sees). The classic
rig and every cast and premium body (`GltfRig`, `CastRig`) carry it, so every body gets every style; the handle replays
it when a cast body swaps in. The capsule stand-in shown while the model loads (or if it fails) draws no style. The
default style draws nothing: the layer then edits no bone (a test compares every bone to a rig never given a style).

| Slot | How it is drawn |
|---|---|
| Stance | Constant carriage of spine, chest, neck and head: upright straightens the back (on the classic idle the head bone sits about 8 cm further back and 1.5 cm higher), lopsided leans the body to one side with the head half catching it. Off for seated, lying, crawling, bathing and floor-bent clips (`OFF_FEET_ANIMS` and the hands-down prone clips) |
| Walk | Every variant plays the shared `walk` clip, which already is a shamble with a stiff, dragging right leg. Per-variant clip speed (`WALK_TIME_SCALE` in `plan.ts`: limp 0.9, stagger 0.9, march 1.15, sneak 0.8, drag-foot 0.85, others 1) plus upper-body motion: limp dips harder onto the stiff leg on the clip's own sag beat (read from the walk clip's time), drag-foot leans away from it and looks down, stagger rolls irregularly (two unrelated sines), sway rolls side to side, march straightens the back, sneak leans low with the head up. Fades out while a walker stands still |
| Idle | Over the `idle` clip: twitch (a sharp head jerk every 2.6 s, alternating sides), head tilt, scratch (every 5 s the left hand, or the right if the left arm is lost or holds a prop, comes up toward the head), hum (a slow nod). The scratch never moves an arm while the zombie carries something or the carry hold pose is active, and never a hand that holds a cast body's sculpted prop (the shield, cane and phone, and the props welded into the boss, gamer, ringmaster and tourist hands: `WELDED_PROP_HANDS` in `heldProps.ts`). Its arm angles were fitted on the classic body, where the hand ends beside the top of the head; on broad or long-armed cast bodies (strongman, mascot, boss, fortune teller and a few more) the hand stops beside the head at shoulder height or further out |

- **Changed from the plan.** The plan suggested reusing the shared `limp` clip for limp and drag-foot. That clip is the
  one-legged hop of a zombie that lost its left leg (stump raised, arms out for balance;
  `tools/blender/characters/lib/anim/clips_move.py`), which would make a two-legged zombie hop with a leg in the air.
  Both styles use the walk clip instead, as above. A zombie that has lost a leg still hops (or crawls with no legs)
  whatever its walk style, and keeps only its stance.
- **Speeds.** The walk clip already shuffles about 14 % against the ground by design; the style speeds (−20 % to +15 %)
  can add a little more foot slide. Kept small for that reason.
- Code: `src/shared/zombieStyle.ts`, `src/render/characters/style.ts`, `plan.ts` (`WALK_TIME_SCALE`, `resolveAnim`),
  `rig.ts`, `castRig.ts`, `index.ts` (handle `setStyle`), `src/render/agents/agents.ts`, `src/render/thumbs/previewStage.ts`,
  `src/ui/shell/screens/caz/CazStyle.tsx`, `src/game/cazState.ts`, `src/sim/engine/world.ts`,
  `src/persistence/validation/worldSchema.ts`, `heldProps.ts` (`WELDED_PROP_HANDS`). Tests: `tests/unit/style/` (6 files).

### Step 2 (2026-12-21): resting face and groan set

Two more slots of `AgentState.style`, under the same rules as step 1 (cosmetic, only non-default slots stored, no schema
version change, nothing in the simulation reads them). All choices are free for now.

| Slot | Choices | Where chosen | How it is drawn or heard |
|---|---|---|---|
| `face` | mood (default), laugh, angry, smug | Style tab | `RESTING_FACES` in `src/render/characters/face.ts`: face morphs at 0.75 to 0.9 (smug uses the flirty morph) plus the matching mood carriage at 0.4 to 0.5. Shown only while the agent's expression is neutral and the clip acts no face of its own, so a real feeling, crying, sleeping and so on look exactly as before |
| `groan` | mumble (default), rasp, gurgle, howl | Voice tab, beside the pitch | `applyGroanSet` in `src/audio/voice/groanish.ts`, over the finished voice plan: same words, timing and pitch setting, no random number drawn. Rasp adds air, fast roughness and drive; gurgle a slow bubbling pulse and a darker throat; howl round vowels that swoop up. A howled scream keeps its pitch and vowels |

- **Limit: sculpted bodies.** Cast and premium bodies have one carved face with no morphs. A resting face shows there
  only as the head and shoulder carriage, plus the eye tint on bodies that expose an eye material. The tab says so.
- **Not covered.** The HUD portraits keep showing mood. The capsule stand-in draws no resting face. Household sounds that use
  the voice synth without an agent (radio, TV, ambience) keep the plain voice.
- **Loudness.** Measured offline in Chromium over 12 emotions, 3 pitches and 2 seeds: each set averages within 0.1 dB of
  mumble; single utterances differ by up to about 7 dB.
- Code: also `posture.ts` (`setResting`), `rig.ts`, `castRig.ts`, `src/audio/engine.ts` (`voice`, last argument),
  `src/game/events.ts`, `CazVoice.tsx`. Tests: `tests/unit/style/restingFace.test.ts`, `tests/unit/audio/groan-sets.test.ts`.

## 6. Next phases

| Phase | What | Notes |
|---|---|---|
| 3 (rest) | **Style**: emotes, signature pose; unlock rules (§3.6 "how unlocked") | Keyframed walk and idle variant clips on the shared rig once Blender work is possible, replacing or deepening the runtime layer of step 1 |
| 4 | **Rot-power life abilities** (three per power) and skill points | Pest Control, Bone Craft, Ghoul Helper, ... |
| 5 | **Saved builds** (armories) and the **Zombie Card** showing the build in play | |
| 6 | **Frontier fight use**: abilities, combo strings, movement dodges, gear and sets | With the combat system (`combat-power.md`) |
| art | An icon or picture for every choice, in place of text-only buttons | |
