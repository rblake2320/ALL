/**
 * A real shower on the real simulation drives the shower scene (src/render/world/shower.ts): told to wash, a zombie
 * walks in, is hidden for the washing (all but the seconds the curtain takes), the room fills with steam, and once it
 * is clean the curtain and the steam go away. The scene never changes the world.
 */
import { describe, expect, it } from 'vitest';
import { createNewWorld, createSimulation } from '../../../src/sim/index';
import { defaultAppearance } from '../../../src/shared/appearance';
import { TICK_MINUTES } from '../../../src/sim/types';
import { CURTAIN_MIN, ShowerLayer } from '../../../src/render/world/shower';

function home() {
  const sim = createSimulation(createNewWorld({ seed: 11, householdName: 'G', lotTemplate: 'starter', difficulty: 'normal', members: [{ firstName: 'Tibia', lastName: 'G', appearance: defaultAppearance(), traits: [], aspiration: null }] }));
  const id = Object.keys(sim.state.agents).find((k) => sim.state.agents[k].role === 'household')!;
  const shower = Object.values(sim.state.objects).find((o) => o.defId === 'shower_drizzle')!;
  sim.state.agents[id].needs.hygiene = 5;
  sim.dispatch({ type: 'queue', actorId: id, interactionId: 'home_shower', target: { kind: 'object', id: shower.id } });
  return { sim, id, shower: shower.id };
}

describe('a real shower', () => {
  it('hides the zombie for the wash, fills the room with steam and clears it', () => {
    const { sim, id, shower } = home();
    const plain = home().sim;
    const layer = new ShowerLayer();
    let washing = 0;
    let open = 0;
    let steam = 0;
    let after = -1;
    for (let i = 0; i < 1200; i++) {
      sim.step();
      plain.step();
      layer.sync(sim.state, sim.state.tick * TICK_MINUTES, i, 1, 1, (x, z) => sim.spatial.roomAt(x, z));
      const on = sim.state.agents[id].anim === 'shower';
      if (on) {
        washing++;
        if (!layer.concealed.has(id)) open++;
      } else {
        expect(layer.concealed.has(id)).toBe(false);
        if (washing && after < 0 && layer.stateOf(shower) === null) after = i;
      }
      steam = Math.max(steam, layer.stateOf(shower)?.steam ?? 0);
      if (after >= 0) break;
    }
    expect(washing * TICK_MINUTES).toBeGreaterThan(10);
    expect(open * TICK_MINUTES).toBeLessThanOrEqual(CURTAIN_MIN);
    expect(steam).toBe(1);
    expect(after).toBeGreaterThan(0);
    expect(JSON.stringify(sim.state)).toBe(JSON.stringify(plain.state));
  });
});
