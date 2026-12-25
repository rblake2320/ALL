/**
 * Who can fight: the beasts (only here), every body the profile may use (never a locked premium one), the player's own characters, and the
 * zombies of the home being played. A body is only a look: strength comes from the chosen power and earned points.
 */
import type { EconomyFacade } from '../../economy/facade';
import { canUseBody } from '../../game/premiumAccess';
import type { GameController } from '../../game/contracts';
import { BOSSES, type BossId } from '../../arcade/bosses';
import { BODY_SIGNATURES, SIGNATURES, type FightClass, type Signature } from '../../arcade/kit';
import { FIGHT_POWERS, type FightPower } from '../../arcade/powers';
import { normalizeBuild, POWER_ROLES } from '../../shared/zombieBuild';
import { defaultAppearance, type ZombieAppearance } from '../../shared/appearance';
import type { BodyId } from '../../shared/cast';
import type { OwnBodyInfo } from '../../shared/ownBodies';
import { castGroups, castName } from '../common/castArt';

export interface FighterChoice {
  /** Stable id: `body:<id>` or `home:<agent id>`. */
  id: string;
  name: string;
  appearance: ZombieAppearance;
  /** The power that goes with this fighter: a zombie's own rot power, or the one its look suggests. */
  power: FightPower;
  /** Class: a zombie's own role, or the first one of its power. */
  cls: FightClass;
  /** The body it wears; that decides its special power. */
  body: string;
  signature: Signature;
  /** Set when this is a boss fight. */
  boss?: BossId;
}

const SUITS: Partial<Record<string, FightPower>> = {
  slab: 'bone', gnash: 'fungal', maw: 'bog', oldkeys: 'graveCall',
  classic: 'pestilence', crimson: 'graveCall', boss: 'bone', strongman: 'bone', shield: 'bone', fortune: 'graveCall', bride: 'graveCall', gamer: 'voltage', streamer: 'voltage', hardhat: 'voltage',
  sneezer: 'pestilence', nurse: 'fungal', granny: 'fungal', pizza: 'fungal', tourist: 'bog', cone: 'bog', mascot: 'bog',
};
const hash = (s: string): number => {
  let n = 0;
  for (let i = 0; i < s.length; i++) n = (n * 31 + s.charCodeAt(i)) >>> 0;
  return n;
};
export function suggestedPower(body: string): FightPower {
  return SUITS[body] ?? FIGHT_POWERS[hash(body) % FIGHT_POWERS.length];
}
/** The special power that goes with a body. A character the player brought starts with one picked by its id. */
export function bodySignature(body: string): Signature {
  return Object.prototype.hasOwnProperty.call(BODY_SIGNATURES, body) ? BODY_SIGNATURES[body] : SIGNATURES[hash(body) % SIGNATURES.length];
}

export function bodyFighter(body: BodyId): FighterChoice {
  const appearance: ZombieAppearance = { ...defaultAppearance(), body };
  const power = suggestedPower(body);
  return { id: `body:${body}`, name: castName(body), appearance, power, cls: POWER_ROLES[power][0], body, signature: bodySignature(body) };
}
export function bossFighter(boss: BossId): FighterChoice {
  return { ...bodyFighter(boss), id: `boss:${boss}`, power: BOSSES[boss].power, cls: BOSSES[boss].cls, boss };
}

/** Bodies this profile can fight as, in picker order. */
export function fighterBodies(own: readonly OwnBodyInfo[], economy: EconomyFacade | null | undefined): BodyId[] {
  return ['classic' as BodyId, ...castGroups(own, true).flatMap((g) => g.bodies.map((b) => b.id as BodyId))].filter((b) => canUseBody(b, economy));
}

/** The household of the world waiting behind the fight (empty without one). A copy: the fight never touches the world. */
export function homeFighters(game: Pick<GameController, 'sim'>, economy: EconomyFacade | null | undefined): FighterChoice[] {
  try {
    const world = game.sim?.state;
    if (!world) return [];
    return world.household.memberIds
      .map((id) => world.agents[id])
      .filter((a) => !!a && canUseBody((a.appearance as { body?: unknown }).body, economy))
      .map((a) => {
        const body = String((a.appearance as { body?: unknown }).body ?? 'classic');
        const build = normalizeBuild((a as { build?: unknown }).build);
        const power = build?.power ?? suggestedPower(body);
        return { id: `home:${a.id}`, name: a.firstName, appearance: { ...a.appearance }, power, cls: build?.role ?? POWER_ROLES[power][0], body, signature: bodySignature(body) };
      });
  } catch {
    return [];
  }
}

/** Somebody else than `not`, chosen with `u` in [0, 1). */
export function surpriseFighter(bodies: readonly BodyId[], not: string, u: number): FighterChoice {
  const others = bodies.filter((b) => `body:${b}` !== not);
  const list = others.length > 0 ? others : (['classic'] as BodyId[]);
  const k = Number.isFinite(u) ? Math.min(list.length - 1, Math.max(0, Math.floor(u * list.length))) : 0;
  return bodyFighter(list[k]);
}

/** Two fighters with the same plain look would be hard to tell apart: the second gets other clothes. */
export function tellApart(a: FighterChoice, b: FighterChoice): FighterChoice {
  const body = (x: FighterChoice) => (x.appearance as { body?: BodyId }).body ?? 'classic';
  if (body(a) !== 'classic' || body(b) !== 'classic' || a.appearance.topColor !== b.appearance.topColor) return b;
  return { ...b, appearance: { ...b.appearance, topColor: '#a8433f', bottomColor: '#3b2a22', hairStyle: 'mohawk', hairColor: '#c98f3a' } };
}
