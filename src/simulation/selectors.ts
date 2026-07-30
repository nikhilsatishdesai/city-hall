/**
 * Derived views over simulation state.
 *
 * `buildVisualSnapshot` is the bridge the 3D scene consumes. It is a compact,
 * plain-data description of what the city should look like right now, so meshes
 * never subscribe to the full store and rendering never reaches into simulation
 * rules.
 */
import type { GameContent } from '@/data/loaders';
import type {
  BuildingVisualState,
  DistrictId,
  DispatchKind,
  Incident,
  OverlayId,
  Severity,
  SimState,
  SystemId,
  Weather,
} from './types';
import { DISTRICT_IDS, SYSTEM_IDS } from './state';
import { daylight, simDate } from './clock';
import { clamp, mean, round } from './util';
import { effectiveCapacity, emergencyPressure, infrastructureReliability, loadRatio, totalDisruption } from './systems';
import { publicSafetyScore } from './law-order';
import { financialStability } from './economy';
import { isEdgeClosed, route } from './dispatch';
import { minutesToEscalation, severityIndex, sortIncidents } from './incidents';
import { ROAD_EDGES } from '@/data/content/city-layout';

/* ------------------------------------------------------------------ *
 * Visual snapshot
 * ------------------------------------------------------------------ */

export interface BuildingVisual {
  id: string;
  district: DistrictId;
  state: BuildingVisualState;
  /** 0..1 how lit the windows are. Zero during a blackout. */
  light: number;
  /** 0..1 smoke intensity. */
  smoke: number;
  /** 0..1 flame intensity. */
  fire: number;
  /** 0..1 sparks at a substation or cable fault. */
  sparks: number;
  /** True when the hospital is over capacity — drives the beacon. */
  pressureBeacon: number;
  /** True while a work order is running on it. */
  scaffold: boolean;
  /** True once an infrastructure upgrade has completed. */
  upgraded: boolean;
  /** Shutters down during serious disorder. */
  shuttered: boolean;
  condition: number;
}

export interface DistrictVisual {
  id: DistrictId;
  /** 0..1 values driving tints and effects. */
  outage: number;
  flooding: number;
  leak: number;
  waste: number;
  pollution: number;
  disorder: number;
  congestion: number;
  crime: number;
  trust: number;
  patrol: number;
  /** Overlay value for the currently active overlay, 0..1. */
  overlayValue: number;
}

export interface VehicleVisual {
  id: string;
  kind: DispatchKind;
  /** Ordered road-node ids the unit travels along. */
  path: string[];
  /** 0..1 progress along the path at the current tick. */
  progress: number;
  onScene: boolean;
  /** Node the unit is parked at once on scene. */
  targetNode: string;
}

export interface CrowdVisual {
  incidentId: string;
  districtId: DistrictId;
  size: number;
  mood: 'peaceful' | 'tense' | 'disorderly';
  posture: 'absent' | 'liaison' | 'contained' | 'forceful';
  /** True when police have deployed barriers. */
  barriers: boolean;
}

export interface IncidentMarker {
  id: string;
  visual: string;
  severity: Severity;
  districtId: DistrictId;
  buildingId?: string;
  roadEdgeId?: string;
  name: string;
}

export interface VisualSnapshot {
  tick: number;
  /** 0..1 through the day. */
  dayFraction: number;
  /** 0..1 sun intensity. */
  daylight: number;
  hour: number;
  weather: Weather;
  weatherIntensity: number;
  overlay: OverlayId | null;
  buildings: Record<string, BuildingVisual>;
  districts: Record<DistrictId, DistrictVisual>;
  vehicles: VehicleVisual[];
  crowds: CrowdVisual[];
  markers: IncidentMarker[];
  /** Road edges currently closed. */
  closedEdges: string[];
  /** Per-edge congestion 0..1, for the traffic overlay and vehicle speed. */
  edgeCongestion: Record<string, number>;
  /** Representative citizens, for the agent layer. */
  citizens: {
    id: string;
    district: DistrictId;
    activity: string;
    mood: number;
    nodeA: string;
    nodeB: string;
    phase: number;
  }[];
  /** Districts with an investigation marker. */
  investigations: DistrictId[];
  /** True when any temporary clinic is open. */
  tempClinic: boolean;
}

const OVERLAY_ACCESSOR: Record<OverlayId, (d: DistrictVisual, s: SimState, id: DistrictId) => number> = {
  electricity: (_d, s, id) => clamp(100 - s.districts[id]!.service.electricity) / 100,
  water: (_d, s, id) => clamp(100 - s.districts[id]!.service.water) / 100,
  traffic: (d) => d.congestion,
  emergency_coverage: (_d, s, id) =>
    clamp(100 - mean([s.districts[id]!.service.health, s.districts[id]!.service.fire_disaster])) / 100,
  health_risk: (_d, s, id) =>
    clamp(s.districts[id]!.hospitalPressure * 0.6 + s.districts[id]!.pollution * 0.4) / 100,
  crime_patrol: (d) => d.crime,
  trust: (d) => 1 - d.trust,
  pollution: (d) => d.pollution,
  maintenance: (_d, s, id) =>
    clamp(100 - mean(SYSTEM_IDS.map((sid) => s.districts[id]!.service[sid]))) / 100,
};

/** Build the compact render description. Called at a throttled rate, not per frame. */
export function buildVisualSnapshot(
  state: SimState,
  content: GameContent,
  overlay: OverlayId | null,
): VisualSnapshot {
  const date = simDate(state.tick, content.meta.simulationStart);
  const active = state.incidents.filter((i) => i.resolvedTick === undefined);

  /* ---- per-incident visual contributions ---- */
  const smokeByBuilding = new Map<string, number>();
  const fireByBuilding = new Map<string, number>();
  const sparksByBuilding = new Map<string, number>();
  const markers: IncidentMarker[] = [];
  const crowds: CrowdVisual[] = [];
  const investigations = new Set<DistrictId>();

  for (const inc of active) {
    const intensity = clamp(
      (severityIndex(inc.severity) + 1) / 4 - inc.containment * 0.3,
      0.15,
      1,
    );
    markers.push({
      id: inc.id,
      visual: inc.visual,
      severity: inc.severity,
      districtId: inc.target.districtId,
      buildingId: inc.target.buildingId,
      roadEdgeId: inc.target.roadEdgeId,
      name: inc.name,
    });

    const bid = inc.target.buildingId;
    if (bid) {
      if (inc.visual === 'fire') {
        fireByBuilding.set(bid, Math.max(fireByBuilding.get(bid) ?? 0, intensity));
        smokeByBuilding.set(bid, Math.max(smokeByBuilding.get(bid) ?? 0, intensity));
      } else if (inc.visual === 'sparks') {
        sparksByBuilding.set(bid, Math.max(sparksByBuilding.get(bid) ?? 0, intensity));
      } else if (inc.visual === 'hazmat' || inc.visual === 'collapse') {
        smokeByBuilding.set(bid, Math.max(smokeByBuilding.get(bid) ?? 0, intensity * 0.7));
      }
    }
    if (inc.visual === 'investigation') investigations.add(inc.target.districtId);
    if (inc.crowd) {
      crowds.push({
        incidentId: inc.id,
        districtId: inc.target.districtId,
        size: inc.crowd.size,
        mood: inc.crowd.mood,
        posture: inc.crowd.policePosture,
        // Barriers appear only when police have actually deployed them.
        barriers: inc.crowd.policePosture === 'contained' || inc.crowd.policePosture === 'forceful',
      });
    }
  }

  /* ---- buildings ---- */
  const buildings: Record<string, BuildingVisual> = {};
  const repairing = new Set(
    state.workOrders.filter((o) => !o.cancelled && o.buildingId).map((o) => o.buildingId as string),
  );
  const light = 1 - daylight(date.dayFraction);
  for (const b of content.buildings) {
    const bs = state.buildings[b.id];
    if (!bs) continue;
    const d = state.districts[b.district]!;
    const outageFactor = clamp(1 - d.outage / 70, 0, 1);
    buildings[b.id] = {
      id: b.id,
      district: b.district,
      state: bs.visual,
      // Windows light up at night, but not if the district is dark.
      light: round(light * outageFactor, 3),
      smoke: round(smokeByBuilding.get(b.id) ?? (d.pollution > 65 && b.type === 'industrial' ? 0.3 : 0), 3),
      fire: round(fireByBuilding.get(b.id) ?? 0, 3),
      sparks: round(
        sparksByBuilding.get(b.id) ??
          (b.type === 'substation' && state.systems.electricity.condition < 30 ? 0.25 : 0),
        3,
      ),
      pressureBeacon:
        b.type === 'hospital' || b.type === 'clinic' ? round(clamp(d.hospitalPressure) / 100, 3) : 0,
      scaffold: repairing.has(b.id) || bs.visual === 'repairing',
      upgraded: bs.upgrades.length > 0,
      // Shops shutter during serious disorder.
      shuttered:
        (b.type === 'commercial' || b.type === 'mixed_use') && d.disorder > 45,
      condition: round(bs.condition, 1),
    };
  }

  /* ---- districts ---- */
  const districts = {} as Record<DistrictId, DistrictVisual>;
  for (const id of DISTRICT_IDS) {
    const d = state.districts[id]!;
    const visual: DistrictVisual = {
      id,
      outage: round(clamp(d.outage) / 100, 3),
      flooding: round(clamp(d.flooding) / 100, 3),
      leak: round(clamp(d.leak) / 100, 3),
      waste: round(clamp(d.waste) / 100, 3),
      pollution: round(clamp(d.pollution) / 100, 3),
      disorder: round(clamp(d.disorder) / 100, 3),
      congestion: round(clamp(d.congestion) / 100, 3),
      crime: round(clamp(d.crimePressure) / 100, 3),
      trust: round(clamp(d.trust) / 100, 3),
      patrol: round(clamp(d.patrolCoverage) / 100, 3),
      overlayValue: 0,
    };
    visual.overlayValue = overlay ? round(clamp(OVERLAY_ACCESSOR[overlay](visual, state, id), 0, 1), 3) : 0;
    districts[id] = visual;
  }

  /* ---- vehicles ---- */
  const vehicles: VehicleVisual[] = state.dispatch.map((u) => {
    const r = route(state, u.fromNode, u.toNode, true);
    const elapsed = state.tick - u.startTick;
    const progress = u.travelMinutes > 0 ? clamp(elapsed / u.travelMinutes, 0, 1) : 1;
    return {
      id: u.id,
      kind: u.kind,
      path: r.nodes.length > 1 ? r.nodes : [u.fromNode, u.toNode],
      progress: round(progress, 4),
      onScene: u.onScene,
      targetNode: u.toNode,
    };
  });

  /* ---- roads ---- */
  const closedEdges: string[] = [];
  const edgeCongestion: Record<string, number> = {};
  for (const edge of ROAD_EDGES) {
    if (isEdgeClosed(state, edge.id)) closedEdges.push(edge.id);
    edgeCongestion[edge.id] = round(clamp(state.districts[edge.district]!.congestion) / 100, 3);
  }

  return {
    tick: state.tick,
    dayFraction: round(date.dayFraction, 5),
    daylight: round(daylight(date.dayFraction), 4),
    hour: date.hour,
    weather: state.weather.current,
    weatherIntensity: round(state.weather.intensity, 3),
    overlay,
    buildings,
    districts,
    vehicles,
    crowds,
    markers,
    closedEdges,
    edgeCongestion,
    citizens: state.citizens.map((c) => ({
      id: c.id,
      district: c.home,
      activity: c.activity,
      mood: round(c.mood, 1),
      nodeA: c.nodeA,
      nodeB: c.nodeB,
      phase: c.phase,
    })),
    investigations: [...investigations],
    tempClinic: state.flags['temp_clinic'] !== undefined && state.flags['temp_clinic']! > state.tick,
  };
}

/* ------------------------------------------------------------------ *
 * UI-facing derived values
 * ------------------------------------------------------------------ */

export interface StatusStripValue {
  id: 'infrastructure' | 'emergency' | 'trust' | 'safety' | 'finance';
  label: string;
  value: number;
  /** True when a lower number is better. */
  inverted: boolean;
  hint: string;
}

export function statusStrip(state: SimState, content: GameContent): StatusStripValue[] {
  return [
    {
      id: 'infrastructure',
      label: 'Infrastructure',
      value: round(infrastructureReliability(state), 1),
      inverted: false,
      hint: 'Power, water and transport reliability.',
    },
    {
      id: 'emergency',
      label: 'Emergency pressure',
      value: round(emergencyPressure(state), 1),
      inverted: true,
      hint: 'How much is currently going wrong at once.',
    },
    {
      id: 'trust',
      label: 'Public trust',
      value: round(state.world.publicTrust, 1),
      inverted: false,
      hint: 'Whether people believe what you tell them.',
    },
    {
      id: 'safety',
      label: 'Public safety',
      value: round(publicSafetyScore(state), 1),
      inverted: false,
      hint: 'Crime, disorder, organised influence and clearance.',
    },
    {
      id: 'finance',
      label: 'Financial outlook',
      value: round(financialStability(state, content), 1),
      inverted: false,
      hint: 'Treasury, reserve, debt and whether the day balances.',
    },
  ];
}

export interface SystemCard {
  id: SystemId;
  name: string;
  serviceQuality: number;
  condition: number;
  staffing: number;
  coverage: number;
  reserve: number;
  backlog: number;
  demand: number;
  effectiveCapacity: number;
  load: number;
  disruption: number;
  dependencyDisruption: number;
  redundancy: number;
  trend: number[];
  dependencies: SystemId[];
  downstream: SystemId[];
  allocation: number;
  operatingCost: number;
}

export function systemCards(state: SimState, content: GameContent): SystemCard[] {
  return SYSTEM_IDS.map((id) => {
    const s = state.systems[id]!;
    const seed = content.systemById[id]!;
    return {
      id,
      name: seed.name,
      serviceQuality: round(s.serviceQuality, 1),
      condition: round(s.condition, 1),
      staffing: round(s.staffing, 1),
      coverage: round(s.coverage, 1),
      reserve: round(s.reserve, 1),
      backlog: round(s.maintenanceBacklog, 1),
      demand: round(s.demand, 1),
      effectiveCapacity: round(effectiveCapacity(s), 1),
      load: round(loadRatio(s), 3),
      disruption: round(s.disruption, 3),
      dependencyDisruption: round(s.dependencyDisruption, 3),
      redundancy: round(s.redundancy, 3),
      trend: s.trend,
      dependencies: seed.dependencies,
      downstream: seed.downstream,
      allocation: state.budget.allocation[id] ?? 1,
      operatingCost: seed.operatingCost,
    };
  });
}

export interface IncidentCard {
  incident: Incident;
  minutesToEscalation: number;
  /** Human-readable uncertainty label when diagnosis is incomplete. */
  uncertainty: string | null;
  districtName: string;
  /** Names of the systems this incident is pressuring. */
  affectedSystemNames: string[];
  /** Names of the incidents whose risk it has raised. */
  downstreamNames: string[];
}

export function incidentCards(state: SimState, content: GameContent): IncidentCard[] {
  const active = state.incidents.filter((i) => i.resolvedTick === undefined);
  return sortIncidents(state, active).map((incident) => ({
    incident,
    minutesToEscalation: minutesToEscalation(state, incident),
    uncertainty:
      incident.confidence >= 0.8
        ? null
        : incident.confidence >= 0.55
          ? 'Diagnosis incomplete'
          : 'Cause unconfirmed',
    districtName: content.districtById[incident.target.districtId]?.name ?? incident.target.districtId,
    affectedSystemNames: incident.affectedSystems.map(
      (s) => content.systemById[s]?.name ?? s,
    ),
    downstreamNames: incident.downstreamRisks
      .map((id) => content.templateById[id]?.name)
      .filter((n): n is string => !!n),
  }));
}

/** Districts ordered worst-served first, for the fairness panel. */
export function districtRanking(state: SimState, content: GameContent) {
  return DISTRICT_IDS.map((id) => {
    const d = state.districts[id]!;
    const seed = content.districtById[id]!;
    const service = mean(SYSTEM_IDS.map((sid) => d.service[sid]));
    return {
      id,
      name: seed.name,
      service: round(service, 1),
      trust: round(d.trust, 1),
      crime: round(d.crimePressure, 1),
      grievance: round(d.grievance, 1),
      patrol: round(d.patrolCoverage, 1),
      patrolShare: d.patrolShare,
      disorder: round(d.disorder, 1),
      unemployment: round(d.unemployment, 1),
      commercialActivity: round(d.commercialActivity, 1),
      populationShare: seed.populationShare,
    };
  }).sort((a, b) => a.service - b.service);
}

/** Total disruption summary for the dependency explainer. */
export function dependencySummary(state: SimState, content: GameContent, id: SystemId) {
  const seed = content.systemById[id]!;
  return {
    upstream: seed.dependencies.map((dep) => ({
      id: dep,
      name: content.systemById[dep]?.name ?? dep,
      serviceQuality: round(state.systems[dep]!.serviceQuality, 1),
      /** How much of this system's disruption comes from that dependency. */
      failing: state.systems[dep]!.serviceQuality < 70,
    })),
    downstream: seed.downstream.map((dn) => ({
      id: dn,
      name: content.systemById[dn]?.name ?? dn,
      serviceQuality: round(state.systems[dn]!.serviceQuality, 1),
      atRisk: totalDisruption(state.systems[dn]!) > 0.1,
    })),
  };
}
