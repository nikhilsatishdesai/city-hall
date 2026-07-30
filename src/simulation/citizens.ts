/**
 * Representative citizens.
 *
 * These are a visible sample, not a population model — aggregate district
 * statistics stay authoritative. Each agent carries a home, a workplace, an
 * activity driven by the clock and local conditions, and a mood. The renderer
 * animates them; the simulation only decides what they are doing and how they
 * feel about it.
 */
import type { CitizenAgent, DistrictId, SimState } from './types';
import { NODES_BY_DISTRICT } from '@/data/content/city-layout';
import { approach, clamp, mean, round } from './util';
import { chance, pick } from './prng';
import { timeOfDay } from './clock';
import { DISTRICT_IDS } from './state';

export function updateCitizens(state: SimState, hour: number): void {
  const tod = timeOfDay(hour);

  // Districts currently hosting an assembly or an evacuation.
  const protestDistricts = new Set<DistrictId>();
  const evacuationDistricts = new Set<DistrictId>();
  const hospitalDistricts = new Set<DistrictId>();
  for (const inc of state.incidents) {
    if (inc.resolvedTick !== undefined) continue;
    if (inc.crowd) protestDistricts.add(inc.target.districtId);
    if (inc.tags.includes('evacuation') || inc.tags.includes('flood')) {
      evacuationDistricts.add(inc.target.districtId);
    }
    if (inc.tags.includes('health') || inc.tags.includes('casualties')) {
      hospitalDistricts.add(inc.target.districtId);
    }
  }

  for (const agent of state.citizens) {
    const homeDistrict = state.districts[agent.home];
    if (!homeDistrict) continue;

    // Activity selection. Deterministic given phase and conditions.
    let activity: CitizenAgent['activity'];
    if (evacuationDistricts.has(agent.home) && agent.phase < 0.55) {
      activity = 'evacuating';
    } else if (protestDistricts.has(agent.home) && agent.mood < 46 && agent.phase < 0.4) {
      activity = 'protesting';
    } else if (hospitalDistricts.has(agent.home) && agent.phase > 0.9) {
      activity = 'queuing_hospital';
    } else if (homeDistrict.grievance > 62 && agent.mood < 38 && agent.phase > 0.86) {
      activity = 'complaining';
    } else {
      switch (tod) {
        case 'night':
          activity = 'home';
          break;
        case 'morning_peak':
          activity = agent.phase < 0.72 ? 'commuting' : 'home';
          break;
        case 'business':
          activity = agent.phase < 0.68 ? 'working' : agent.phase < 0.86 ? 'leisure' : 'home';
          break;
        case 'evening_peak':
          activity = agent.phase < 0.64 ? 'commuting' : 'waiting_transit';
          break;
        default:
          activity = agent.phase < 0.5 ? 'leisure' : 'home';
      }
      // A failed bus service strands people at stops.
      if (activity === 'commuting' && state.systems.mobility.serviceQuality < 42 && agent.phase > 0.5) {
        activity = 'waiting_transit';
      }
    }
    agent.activity = activity;

    // Mood follows lived experience in the home district.
    const experienced = mean([
      homeDistrict.service.electricity,
      homeDistrict.service.water,
      homeDistrict.service.mobility,
      homeDistrict.service.health,
      homeDistrict.service.law_order,
    ]);
    const moodTarget = clamp(
      experienced * 0.42 +
        homeDistrict.trust * 0.22 +
        (100 - homeDistrict.crimePressure) * 0.14 +
        (100 - homeDistrict.unemployment * 2) * 0.1 +
        state.world.civilLiberties * 0.12 -
        homeDistrict.waste * 0.1 -
        homeDistrict.outage * 0.2 -
        homeDistrict.flooding * 0.2,
    );
    agent.mood = round(approach(agent.mood, moodTarget, 0.05), 2);

    // Which incidents this agent is exposed to, for the inspector.
    agent.affectedBy = state.incidents
      .filter((i) => i.resolvedTick === undefined && i.target.districtId === agent.home)
      .map((i) => i.id)
      .slice(0, 3);

    // Occasionally re-pick waypoints so the crowd pattern shifts over a day.
    if (chance(state.rng, 0.02)) {
      const fromNodes = NODES_BY_DISTRICT[agent.home];
      const toNodes = NODES_BY_DISTRICT[agent.work];
      agent.nodeA = pick(state.rng, fromNodes) ?? agent.nodeA;
      agent.nodeB = pick(state.rng, toNodes) ?? agent.nodeB;
    }
  }
}

/** Average citizen mood, shown on the trust pulse. */
export function citizenMood(state: SimState): number {
  return round(mean(state.citizens.map((c) => c.mood)), 2);
}

/** Count of representative citizens by activity, for the city inspector. */
export function activityCounts(state: SimState): Record<CitizenAgent['activity'], number> {
  const out = {
    commuting: 0,
    working: 0,
    home: 0,
    leisure: 0,
    waiting_transit: 0,
    protesting: 0,
    evacuating: 0,
    queuing_hospital: 0,
    complaining: 0,
  } as Record<CitizenAgent['activity'], number>;
  for (const c of state.citizens) out[c.activity] += 1;
  return out;
}

/** Total crowd size across active assemblies, for the 3D scene. */
export function totalCrowdSize(state: SimState): number {
  let total = 0;
  for (const i of state.incidents) {
    if (i.resolvedTick === undefined && i.crowd) total += i.crowd.size;
  }
  return total;
}

/** Districts where citizens are visibly unhappy, for the trust overlay. */
export function unhappyDistricts(state: SimState): DistrictId[] {
  return DISTRICT_IDS.filter((id) => (state.districts[id]?.trust ?? 100) < 42);
}
