/** A real household for the Brain Tank's tests. */
import * as simModule from '../../../src/sim/index';
import { buildCazCatalog } from '../../../src/game/gddCatalog';
import { randomHousehold } from '../../../src/game/randomZombie';
import { tankSize } from '../../../src/shared/brain';
import type { Command, SimEvent, SimulationAPI } from '../../../src/sim/contracts';
import { HABIT_PARAM } from '../../../src/sim/engine/context';
import { timeInfo } from '../../../src/sim/time';

export const MIN = 4; // ticks a game minute
export function newSim(seed = 3, members = 1, lotTemplate: 'starter' | 'derelict' | 'empty' = 'starter'): SimulationAPI {
  const h = randomHousehold(seed * 7919, buildCazCatalog(simModule.loadContent(), simModule.LOT_TEMPLATES), members);
  return simModule.createSimulation(simModule.createNewWorld({ seed, householdName: h.householdName, members: h.members, lotTemplate, difficulty: 'normal' }));
}
export const brain = (s: SimulationAPI, c: Record<string, unknown>) => s.dispatch({ type: 'brain', ...c } as Command);
export const who = (s: SimulationAPI) => s.state.household.memberIds[0];
export const tank = (s: SimulationAPI) => s.state.brain!.agents[who(s)];
export const run = (s: SimulationAPI, minutes: number, each?: () => void) => { for (let i = 0; i < minutes * MIN; i++) { s.step(); each?.(); } };
export const comfy = (s: SimulationAPI) => { const n = s.state.agents[who(s)].needs; for (const k of Object.keys(n) as (keyof typeof n)[]) n[k] = Math.max(n[k], 70); };
export const objectWith = (s: SimulationAPI, ix: string) => Object.values(s.state.objects).find((o) => s.content.objects[o.defId]?.interactions.includes(ix))!;
export const order = (s: SimulationAPI, ix: string) => s.dispatch({ type: 'queue', actorId: who(s), interactionId: ix, target: { kind: 'object', id: objectWith(s, ix).id }, params: {} });
export const hour = (s: SimulationAPI) => timeInfo(s.state.tick).hour;
export const until = (s: SimulationAPI, h: number, each?: () => void) => { let n = 0; do { s.step(); each?.(); } while (hour(s) !== h && n++ < 1500 * MIN); };

export const learned = (habit: string, seed = 3): SimulationAPI => {
  const s = newSim(seed);
  brain(s, { action: 'begin' });
  tank(s).points = tankSize(tank(s));
  const r = brain(s, { action: 'learn', agentId: who(s), habitId: habit });
  if (!r.ok) throw new Error(JSON.stringify(r));
  return s;
};
/** Collects every completed habit from now on; call the second function after each step. */
export function counting(s: SimulationAPI): { seen: { day: number; hour: number; ix: string }[]; look: () => void } {
  const seen: { day: number; hour: number; ix: string }[] = [];
  s.drainEvents();
  const look = (): void => {
    for (const e of s.drainEvents() as SimEvent[]) if (e.type === 'interactionCompleted' && e.params[HABIT_PARAM]) { const t = timeInfo(s.state.tick); seen.push({ day: t.day, hour: t.hour, ix: e.interactionId }); }
  };
  return { seen, look };
}
