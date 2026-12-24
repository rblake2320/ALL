/**
 * Who can fight: every body the profile may use (never a locked premium one), the player's own characters, and the
 * zombies of the home being played. Looks only: every fighter has the same strength (src/arcade/moves.ts).
 */
import type { EconomyFacade } from '../../economy/facade';
import { canUseBody } from '../../game/premiumAccess';
import type { GameController } from '../../game/contracts';
import { defaultAppearance, type ZombieAppearance } from '../../shared/appearance';
import type { BodyId } from '../../shared/cast';
import type { OwnBodyInfo } from '../../shared/ownBodies';
import { castGroups, castName } from '../common/castArt';

export interface FighterChoice {
  /** Stable id: `body:<id>` or `home:<agent id>`. */
  id: string;
  name: string;
  appearance: ZombieAppearance;
}

export function bodyFighter(body: BodyId): FighterChoice {
  const appearance: ZombieAppearance = { ...defaultAppearance(), body };
  return { id: `body:${body}`, name: castName(body), appearance };
}

/** Bodies this profile can fight as, in picker order. */
export function fighterBodies(own: readonly OwnBodyInfo[], economy: EconomyFacade | null | undefined): BodyId[] {
  return ['classic' as BodyId, ...castGroups(own).flatMap((g) => g.bodies.map((b) => b.id as BodyId))].filter((b) => canUseBody(b, economy));
}

/** The household of the world waiting behind the fight (empty without one). A copy: the fight never touches the world. */
export function homeFighters(game: Pick<GameController, 'sim'>, economy: EconomyFacade | null | undefined): FighterChoice[] {
  try {
    const world = game.sim?.state;
    if (!world) return [];
    return world.household.memberIds
      .map((id) => world.agents[id])
      .filter((a) => !!a && canUseBody((a.appearance as { body?: unknown }).body, economy))
      .map((a) => ({ id: `home:${a.id}`, name: a.firstName, appearance: { ...a.appearance } }));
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
