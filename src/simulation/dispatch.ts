/**
 * Emergency dispatch and routing.
 *
 * Vehicles travel over the authored road graph. Travel time is computed
 * analytically from edge length, per-district congestion and closures, which is
 * both deterministic and cheap. The renderer animates units along the same
 * route, so what the player sees matches what the simulation charged them for.
 */
import type { DispatchKind, DispatchUnit, SimState } from './types';
import {
  DISPATCH_BASES,
  ROAD_ADJACENCY,
  ROAD_EDGE_BY_ID,
  ROAD_NODE_BY_ID,
  type RoadEdge,
} from '@/data/content/city-layout';
import { mintId } from './state';
import { clamp, round } from './util';

/** Free-flow speed in metres per sim minute. */
const FREE_FLOW_SPEED = 26;

/** Fleet size per kind. A dispatch request beyond this queues rather than spawns. */
export const FLEET_SIZE: Record<DispatchKind, number> = {
  ambulance: 5,
  fire_engine: 4,
  police: 8,
  repair_van: 4,
  water_tanker: 3,
  waste_truck: 3,
};

export interface RouteResult {
  nodes: string[];
  edges: string[];
  minutes: number;
  /** Set when no route exists because of closures. */
  blocked: boolean;
}

/** Per-edge traversal cost in sim minutes, including congestion and closure. */
function edgeCost(state: SimState, edge: RoadEdge, emergency: boolean): number {
  if (state.flags[`closed:${edge.id}`] !== undefined && state.flags[`closed:${edge.id}`]! > state.tick) {
    return Infinity;
  }
  const d = state.districts[edge.district];
  const congestion = d ? d.congestion : 30;
  const flooding = d ? d.flooding : 0;
  // Congestion above 40 starts to bite; emergency vehicles get priority but are
  // not immune, which is what makes gridlock a genuine threat to response times.
  const congestionDrag = 1 + Math.max(0, congestion - 40) / (emergency ? 95 : 55);
  const floodDrag = 1 + flooding / 110;
  const conditionDrag = 1 + (100 - state.systems.mobility.condition) / 320;
  // A failed signal at the far end of the edge adds queueing delay.
  const toNode = ROAD_NODE_BY_ID[edge.to];
  const signalPenalty =
    toNode?.hasSignal && state.systems.electricity.serviceQuality < 45 ? 0.7 : 0;
  return (edge.length / FREE_FLOW_SPEED) * congestionDrag * floodDrag * conditionDrag + signalPenalty;
}

/** Dijkstra over the road graph. The graph is 36 nodes, so this is trivial. */
export function route(
  state: SimState,
  fromNode: string,
  toNode: string,
  emergency = true,
): RouteResult {
  if (fromNode === toNode) return { nodes: [fromNode], edges: [], minutes: 0, blocked: false };

  const dist: Record<string, number> = {};
  const prev: Record<string, { node: string; edge: string }> = {};
  const visited = new Set<string>();
  dist[fromNode] = 0;

  for (;;) {
    let current: string | null = null;
    let best = Infinity;
    for (const [node, d] of Object.entries(dist)) {
      if (!visited.has(node) && d < best) {
        best = d;
        current = node;
      }
    }
    if (current === null) break;
    if (current === toNode) break;
    visited.add(current);
    for (const nb of ROAD_ADJACENCY[current] ?? []) {
      const edge = ROAD_EDGE_BY_ID[nb.edge];
      if (!edge) continue;
      const cost = edgeCost(state, edge, emergency);
      if (!Number.isFinite(cost)) continue;
      const next = best + cost;
      if (next < (dist[nb.node] ?? Infinity)) {
        dist[nb.node] = next;
        prev[nb.node] = { node: current, edge: nb.edge };
      }
    }
  }

  if (dist[toNode] === undefined) {
    // Every route is closed. Fall back to straight-line distance with a heavy
    // penalty so responders still arrive, very late.
    const a = ROAD_NODE_BY_ID[fromNode];
    const b = ROAD_NODE_BY_ID[toNode];
    const straight =
      a && b ? Math.hypot(b.x - a.x, b.z - a.z) / FREE_FLOW_SPEED : 12;
    return { nodes: [fromNode, toNode], edges: [], minutes: round(straight * 2.6, 2), blocked: true };
  }

  const nodes: string[] = [toNode];
  const edges: string[] = [];
  let cursor = toNode;
  while (cursor !== fromNode) {
    const step = prev[cursor];
    if (!step) break;
    edges.unshift(step.edge);
    nodes.unshift(step.node);
    cursor = step.node;
  }
  return { nodes, edges, minutes: round(dist[toNode] ?? 0, 2), blocked: false };
}

/** How many units of a kind are currently committed. */
export function inUse(state: SimState, kind: DispatchKind): number {
  return state.dispatch.filter((u) => u.kind === kind).length;
}

/**
 * Send units to an incident target. Returns the units actually dispatched;
 * requests beyond the available fleet are silently dropped, which is how a
 * stretched service becomes visible.
 */
export function dispatchUnits(
  state: SimState,
  kind: DispatchKind,
  count: number,
  targetNode: string,
  incidentId?: string,
): DispatchUnit[] {
  const base = DISPATCH_BASES[kind] ?? 'n3_3';
  const available = Math.max(0, FLEET_SIZE[kind] - inUse(state, kind));
  const n = Math.min(count, available);
  const created: DispatchUnit[] = [];
  const targetNodeRef = ROAD_NODE_BY_ID[targetNode];

  for (let i = 0; i < n; i++) {
    const r = route(state, base, targetNode, true);
    // Staggered departures so a group of engines does not arrive as one object.
    const stagger = i * 0.6;
    const travelMinutes = round(Math.max(0.5, r.minutes + stagger), 2);
    const onSceneMinutes = kind === 'police' ? 90 : kind === 'repair_van' ? 180 : 60;
    const unit: DispatchUnit = {
      id: mintId(state, 'du'),
      kind,
      fromNode: base,
      toNode: targetNode,
      districtId: targetNodeRef?.district ?? 'civic_centre',
      incidentId,
      startTick: state.tick,
      travelMinutes,
      arriveTick: state.tick + Math.ceil(travelMinutes),
      onScene: false,
      releaseTick: state.tick + Math.ceil(travelMinutes) + onSceneMinutes,
    };
    state.dispatch.push(unit);
    created.push(unit);
  }
  return created;
}

/** Advance dispatch state. Runs every tick because arrival timing matters. */
export function updateDispatch(state: SimState): void {
  if (state.dispatch.length === 0) return;
  const remaining: DispatchUnit[] = [];
  for (const u of state.dispatch) {
    if (!u.onScene && state.tick >= u.arriveTick) u.onScene = true;
    if (state.tick >= u.releaseTick) continue;
    remaining.push(u);
  }
  state.dispatch = remaining;
}

/**
 * Mean emergency response time in minutes for a district. Used for the
 * emergency-coverage overlay and health/fire service quality.
 */
export function responseTime(state: SimState, kind: DispatchKind, targetNode: string): number {
  const base = DISPATCH_BASES[kind] ?? 'n3_3';
  const r = route(state, base, targetNode, true);
  const fleetStrain = clamp(inUse(state, kind) / Math.max(1, FLEET_SIZE[kind]), 0, 1);
  return round(r.minutes * (1 + fleetStrain * 0.8), 2);
}

/** Close a road edge for a number of minutes. Forces rerouting. */
export function closeEdge(state: SimState, edgeId: string, minutes: number): void {
  state.flags[`closed:${edgeId}`] = state.tick + minutes;
}

export function isEdgeClosed(state: SimState, edgeId: string): boolean {
  const until = state.flags[`closed:${edgeId}`];
  return until !== undefined && until > state.tick;
}
