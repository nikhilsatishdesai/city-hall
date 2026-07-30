/**
 * Authored spatial layout for the fixed city.
 *
 * The seed file describes *what* the city contains; this module describes
 * *where*. It is deliberately hand-authored rather than generated: the brief
 * calls for one handcrafted, readable diorama, and an authored road graph is
 * cheaper and more legible than traffic physics.
 *
 * Coordinate space: metres on a 42x42 diorama base centred on the origin.
 * +x runs east, +z runs south. Ground level is y = 0.
 */
import type { BuildingType, DistrictId } from '@/data/schemas';

export const BASE_HALF = 40;
export const BASE_SIZE = BASE_HALF * 2;
export const BASE_THICKNESS = 4;

/**
 * Road-grid lines. Six lines per axis produce a 5x5 block grid — exactly one
 * block per seed building. Spacing of 12 leaves ~7.8 of buildable interior once
 * the carriageway is taken out, which is what sets the footprint budget.
 */
export const GRID: readonly number[] = [-30, -18, -6, 6, 18, 30];
/** Centre of each block, derived from the grid lines. */
export const BLOCK_CENTRES: readonly number[] = [-24, -12, 0, 12, 24];

export const ROAD_WIDTH = 4.2;
export const PAVEMENT_WIDTH = 1.2;

/**
 * The river runs along the southern edge with an inlet reaching north.
 *
 * The inlet is centred on the x = 6 road line and spans the z range of the road
 * edge `e_v_3_4` (z 18 to 30), so the bridge genuinely carries that road over
 * water. It then continues south to meet the main channel.
 *
 * The channel is drawn at ground level as a canal rather than recessed into the
 * board: cutting a hole in the base mesh would cost geometry for something that
 * is indistinguishable at an isometric viewing angle.
 */
export const RIVER = {
  /** Main channel band, south edge of the board. */
  bandZ: [33.2, 39.2] as const,
  /** Inlet centred on the x = 6 road line, crossed by the bridge. */
  inletX: [3.9, 8.1] as const,
  inletZ: [17.4, 33.2] as const,
  /** Water surface height, just above the grass so it reads without a cutout. */
  level: 0.1,
};

/** The bridge is a road edge, so incidents can close it. */
/**
 * The bridge is a road edge, so incidents can close it.
 * `e_v_3_4` runs from (6, 18) to (6, 30) — straight over the inlet.
 */
export const BRIDGE_EDGE_ID = 'e_v_3_4';

export interface RoadNode {
  id: string;
  x: number;
  z: number;
  /** Grid indices, handy for neighbour maths. */
  i: number;
  j: number;
  district: DistrictId;
  /** Intersections with signals can fail during blackouts. */
  hasSignal: boolean;
}

export interface RoadEdge {
  id: string;
  from: string;
  to: string;
  /** Metres. Used for travel time and congestion density. */
  length: number;
  /** Vehicles per minute at free flow. Arterials carry more. */
  capacity: number;
  arterial: boolean;
  bridge: boolean;
  district: DistrictId;
}

/**
 * District regions, derived from the 5x5 block assignment.
 *
 * Block columns are centred at -24, -12, 0, 12, 24 with boundaries on the road
 * grid lines (-18, -6, 6, 18), so the tests below read directly off those lines:
 *
 *        bi=0    bi=1    bi=2    bi=3    bi=4
 *  bj=0  UH      UH      UH      IND     IND     (north)
 *  bj=1  UH      UH      CIVIC   IND     IND
 *  bj=2  OLD     OLD     CIVIC   CIVIC   IND
 *  bj=3  OLD     OLD     CIVIC   CIVIC   IND
 *  bj=4  RIV     RIV     RIV     RIV     RIV     (south, along the river)
 *
 * The content loader asserts every seed building lands in the district the seed
 * declares, so this function and the placements cannot drift apart.
 */
function districtForPoint(x: number, z: number): DistrictId {
  // Southern strip along the river.
  if (z > 18) return 'riverside';
  // Eastern column.
  if (x > 18) return 'industrial_belt';
  if (x > 6) {
    // Column bi=3: industrial to the north, civic alongside the centre.
    return z < -6 ? 'industrial_belt' : 'civic_centre';
  }
  if (x > -6) {
    // Central column bi=2: the university sits at its northern end.
    return z < -18 ? 'university_heights' : 'civic_centre';
  }
  // Western columns bi=0 and bi=1.
  return z < -6 ? 'university_heights' : 'old_town';
}

function buildNodes(): RoadNode[] {
  const nodes: RoadNode[] = [];
  for (let j = 0; j < GRID.length; j++) {
    for (let i = 0; i < GRID.length; i++) {
      const x = GRID[i] as number;
      const z = GRID[j] as number;
      // Interior intersections carry signals; board-edge corners do not.
      const interior = i > 0 && i < GRID.length - 1 && j > 0 && j < GRID.length - 1;
      nodes.push({
        id: `n${i}_${j}`,
        x,
        z,
        i,
        j,
        district: districtForPoint(x, z),
        hasSignal: interior,
      });
    }
  }
  return nodes;
}

export const ROAD_NODES: readonly RoadNode[] = buildNodes();

export const ROAD_NODE_BY_ID: Readonly<Record<string, RoadNode>> = Object.fromEntries(
  ROAD_NODES.map((n) => [n.id, n]),
);

function buildEdges(): RoadEdge[] {
  const edges: RoadEdge[] = [];
  const at = (i: number, j: number): RoadNode => ROAD_NODE_BY_ID[`n${i}_${j}`] as RoadNode;
  // Centre lines (index 2 and 3) are the arterials.
  const isArterial = (k: number): boolean => k === 2 || k === 3;

  for (let j = 0; j < GRID.length; j++) {
    for (let i = 0; i < GRID.length - 1; i++) {
      const a = at(i, j);
      const b = at(i + 1, j);
      const arterial = isArterial(j);
      edges.push({
        id: `e_h_${i}_${j}`,
        from: a.id,
        to: b.id,
        length: Math.abs(b.x - a.x),
        capacity: arterial ? 46 : 28,
        arterial,
        bridge: false,
        district: districtForPoint((a.x + b.x) / 2, a.z),
      });
    }
  }
  for (let i = 0; i < GRID.length; i++) {
    for (let j = 0; j < GRID.length - 1; j++) {
      const a = at(i, j);
      const b = at(i, j + 1);
      const arterial = isArterial(i);
      const id = `e_v_${i}_${j}`;
      edges.push({
        id,
        from: a.id,
        to: b.id,
        length: Math.abs(b.z - a.z),
        capacity: arterial ? 46 : 28,
        arterial,
        bridge: id === BRIDGE_EDGE_ID,
        district: districtForPoint(a.x, (a.z + b.z) / 2),
      });
    }
  }
  return edges;
}

export const ROAD_EDGES: readonly RoadEdge[] = buildEdges();

export const ROAD_EDGE_BY_ID: Readonly<Record<string, RoadEdge>> = Object.fromEntries(
  ROAD_EDGES.map((e) => [e.id, e]),
);

/** Adjacency list for routing. */
export const ROAD_ADJACENCY: Readonly<Record<string, { node: string; edge: string }[]>> = (() => {
  const adj: Record<string, { node: string; edge: string }[]> = {};
  for (const n of ROAD_NODES) adj[n.id] = [];
  for (const e of ROAD_EDGES) {
    adj[e.from]?.push({ node: e.to, edge: e.id });
    adj[e.to]?.push({ node: e.from, edge: e.id });
  }
  return adj;
})();

/* ------------------------------------------------------------------ *
 * Buildings
 * ------------------------------------------------------------------ */

/** Which procedural generator draws this building. */
export type BuildingModel =
  | 'civic_hall'
  | 'courthouse'
  | 'hospital'
  | 'police'
  | 'interchange'
  | 'market'
  | 'apartments'
  | 'heritage_row'
  | 'clinic'
  | 'school'
  | 'park'
  | 'pump_station'
  | 'fire_station'
  | 'power_plant'
  | 'substation'
  | 'sewage_plant'
  | 'waste_depot'
  | 'factory'
  | 'logistics'
  | 'university'
  | 'glass_tower'
  | 'culture_hall'
  | 'bus_depot';

export interface BuildingPlacement {
  id: string;
  /** Block indices (bi, bj) in the 5x5 block grid. */
  block: [number, number];
  /** Offset from the block centre, letting blocks hold plazas and greens. */
  offset: [number, number];
  /** Footprint in metres. */
  size: [number, number];
  /** Nominal height in metres before per-model detailing. */
  height: number;
  /** Rotation in whole quarter-turns. */
  turn: 0 | 1 | 2 | 3;
  model: BuildingModel;
  /** Road node used as the service entrance for dispatch timing. */
  entrance: string;
  /** Landmark buildings get a label pin at wide zoom. */
  landmark: boolean;
}

export const BUILDING_PLACEMENTS: readonly BuildingPlacement[] = [
  // ---- University Heights (north-west) ----
  { id: 'cultural_centre', block: [0, 0], offset: [0, 0.6], size: [7.2, 5.8], height: 6.4, turn: 0, model: 'culture_hall', entrance: 'n1_1', landmark: true },
  { id: 'tech_centre', block: [1, 0], offset: [0.6, -0.6], size: [5.4, 5.4], height: 17.5, turn: 0, model: 'glass_tower', entrance: 'n2_1', landmark: true },
  { id: 'university', block: [2, 0], offset: [0, 0.3], size: [7.4, 6.2], height: 8.2, turn: 0, model: 'university', entrance: 'n3_1', landmark: true },
  { id: 'student_housing', block: [0, 1], offset: [-0.3, 0], size: [7.2, 5.6], height: 13, turn: 0, model: 'apartments', entrance: 'n1_2', landmark: false },
  { id: 'bus_depot', block: [1, 1], offset: [0, 0.4], size: [7.4, 5.2], height: 5.2, turn: 0, model: 'bus_depot', entrance: 'n2_2', landmark: true },

  // ---- Industrial Belt (north-east) ----
  { id: 'main_substation', block: [3, 0], offset: [0, 0], size: [6.6, 5.4], height: 4.2, turn: 0, model: 'substation', entrance: 'n4_1', landmark: true },
  { id: 'power_plant', block: [4, 0], offset: [0, 0.3], size: [7.4, 6.2], height: 9.6, turn: 0, model: 'power_plant', entrance: 'n5_1', landmark: true },
  { id: 'factory_row', block: [3, 1], offset: [0, 0], size: [7.4, 5.8], height: 6.6, turn: 0, model: 'factory', entrance: 'n4_2', landmark: false },
  { id: 'logistics_yard', block: [4, 1], offset: [0, 0], size: [7.4, 6.0], height: 5.6, turn: 0, model: 'logistics', entrance: 'n5_2', landmark: false },
  { id: 'waste_depot', block: [4, 2], offset: [0, 0], size: [7.4, 5.8], height: 4.6, turn: 0, model: 'waste_depot', entrance: 'n5_3', landmark: true },
  { id: 'sewage_plant', block: [4, 3], offset: [0, 0], size: [7.4, 6.0], height: 4.0, turn: 0, model: 'sewage_plant', entrance: 'n5_4', landmark: true },

  // ---- Civic Centre ----
  { id: 'central_interchange', block: [2, 1], offset: [0, 0], size: [7.4, 5.6], height: 6.0, turn: 0, model: 'interchange', entrance: 'n3_2', landmark: true },
  { id: 'city_hall', block: [2, 2], offset: [0, 0], size: [7.2, 6.0], height: 10.5, turn: 0, model: 'civic_hall', entrance: 'n3_3', landmark: true },
  { id: 'police_hq', block: [3, 2], offset: [0, 0], size: [6.8, 5.6], height: 11, turn: 0, model: 'police', entrance: 'n4_3', landmark: true },
  { id: 'central_hospital', block: [2, 3], offset: [0, 0], size: [7.4, 6.2], height: 12, turn: 0, model: 'hospital', entrance: 'n3_4', landmark: true },
  { id: 'courthouse', block: [3, 3], offset: [0, 0], size: [6.6, 5.6], height: 8.4, turn: 0, model: 'courthouse', entrance: 'n4_4', landmark: true },

  // ---- Old Town (west) ----
  { id: 'heritage_block', block: [0, 2], offset: [0, 0], size: [7.4, 5.6], height: 7.8, turn: 0, model: 'heritage_row', entrance: 'n1_3', landmark: false },
  { id: 'old_market', block: [1, 2], offset: [0, 0], size: [7.2, 5.6], height: 5.0, turn: 0, model: 'market', entrance: 'n2_3', landmark: true },
  { id: 'old_town_apartments', block: [0, 3], offset: [0, 0], size: [7.4, 5.8], height: 11.5, turn: 0, model: 'apartments', entrance: 'n1_4', landmark: false },
  { id: 'community_clinic', block: [1, 3], offset: [0, 0], size: [6.2, 5.0], height: 5.6, turn: 0, model: 'clinic', entrance: 'n2_4', landmark: true },

  // ---- Riverside (south strip) ----
  { id: 'riverside_apartments', block: [0, 4], offset: [0, -0.6], size: [7.4, 5.6], height: 12, turn: 0, model: 'apartments', entrance: 'n1_5', landmark: false },
  { id: 'riverside_school', block: [1, 4], offset: [0, -0.4], size: [7.4, 5.2], height: 5.4, turn: 0, model: 'school', entrance: 'n2_5', landmark: true },
  { id: 'riverfront_park', block: [2, 4], offset: [0, 0.3], size: [7.6, 6.4], height: 0.6, turn: 0, model: 'park', entrance: 'n3_5', landmark: true },
  { id: 'fire_station', block: [3, 4], offset: [0.3, -0.6], size: [6.6, 5.0], height: 6.6, turn: 0, model: 'fire_station', entrance: 'n4_5', landmark: true },
  { id: 'water_pump', block: [4, 4], offset: [0, 0], size: [7.4, 5.6], height: 5.2, turn: 0, model: 'pump_station', entrance: 'n5_5', landmark: true },
];

export interface BuildingGeometry extends BuildingPlacement {
  x: number;
  z: number;
  rotationY: number;
  /**
   * District derived from the world position. The content loader asserts this
   * matches the district the seed declares, so the block layout and the seed can
   * never silently disagree.
   */
  district: DistrictId;
}

/** Placements resolved to world coordinates. */
export const BUILDING_GEOMETRY: readonly BuildingGeometry[] = BUILDING_PLACEMENTS.map((p) => {
  const cx = BLOCK_CENTRES[p.block[0]] as number;
  const cz = BLOCK_CENTRES[p.block[1]] as number;
  const x = cx + p.offset[0];
  const z = cz + p.offset[1];
  return {
    ...p,
    x,
    z,
    rotationY: (p.turn * Math.PI) / 2,
    district: districtForPoint(x, z),
  };
});

export const BUILDING_GEOMETRY_BY_ID: Readonly<Record<string, BuildingGeometry>> =
  Object.fromEntries(BUILDING_GEOMETRY.map((b) => [b.id, b]));

/** Focus point and framing radius per district, for camera moves. */
export const DISTRICT_FOCUS: Readonly<
  Record<DistrictId, { x: number; z: number; radius: number; label: string }>
> = {
  // Centroids of each district's blocks.
  civic_centre: { x: 4.8, z: 2.4, radius: 24, label: 'Civic Centre' },
  old_town: { x: -18, z: 6, radius: 22, label: 'Old Town' },
  riverside: { x: 0, z: 24, radius: 30, label: 'Riverside' },
  industrial_belt: { x: 20, z: -10, radius: 28, label: 'Industrial Belt' },
  university_heights: { x: -14.4, z: -19.2, radius: 26, label: 'University Heights' },
};

/** Small plazas and greens tucked into the corners of occupied blocks. */
export const OPEN_SPACES: readonly {
  x: number;
  z: number;
  w: number;
  d: number;
  kind: 'plaza' | 'green' | 'car_park';
}[] = [
  { x: -24, z: -7.6, w: 6.2, d: 2.6, kind: 'car_park' },
  { x: 0, z: -8, w: 6.4, d: 2.6, kind: 'plaza' },
  { x: 12, z: 7.6, w: 6.0, d: 2.6, kind: 'plaza' },
  { x: -12, z: 16.4, w: 6.0, d: 2.6, kind: 'green' },
  { x: 12, z: 27.8, w: 5.6, d: 2.4, kind: 'green' },
  { x: 24, z: -8, w: 6.0, d: 2.4, kind: 'car_park' },
  { x: -24, z: 16.4, w: 6.0, d: 2.6, kind: 'green' },
];

/**
 * Which district a citizen standing at a point belongs to.
 * Exported for the crowd and citizen systems.
 */
export function districtAt(x: number, z: number): DistrictId {
  return districtForPoint(x, z);
}

/** Nodes grouped by district, used to spawn agents and place crowds. */
export const NODES_BY_DISTRICT: Readonly<Record<DistrictId, string[]>> = (() => {
  const map: Record<DistrictId, string[]> = {
    civic_centre: [],
    old_town: [],
    riverside: [],
    industrial_belt: [],
    university_heights: [],
  };
  for (const n of ROAD_NODES) map[n.district].push(n.id);
  return map;
})();

/** Edges grouped by district, used for congestion and closures. */
export const EDGES_BY_DISTRICT: Readonly<Record<DistrictId, string[]>> = (() => {
  const map: Record<DistrictId, string[]> = {
    civic_centre: [],
    old_town: [],
    riverside: [],
    industrial_belt: [],
    university_heights: [],
  };
  for (const e of ROAD_EDGES) map[e.district].push(e.id);
  return map;
})();

/** Home bases for dispatchable units. */
export const DISPATCH_BASES: Readonly<Record<string, string>> = {
  ambulance: 'n3_4', // Central Hospital
  fire_engine: 'n4_5', // Fire Station
  police: 'n4_3', // Police HQ
  repair_van: 'n4_1', // Substation yard
  water_tanker: 'n5_5', // Water pumping station
  waste_truck: 'n5_3', // Waste depot
};

/** Model hint by seed building type, used as a fallback. */
export const MODEL_BY_TYPE: Readonly<Record<BuildingType, BuildingModel>> = {
  government: 'civic_hall',
  hospital: 'hospital',
  police: 'police',
  court: 'courthouse',
  transit: 'interchange',
  commercial: 'market',
  residential: 'apartments',
  mixed_use: 'heritage_row',
  clinic: 'clinic',
  school: 'school',
  park: 'park',
  utility: 'pump_station',
  fire_station: 'fire_station',
  power: 'power_plant',
  substation: 'substation',
  waste: 'waste_depot',
  industrial: 'factory',
  logistics: 'logistics',
  university: 'university',
  office: 'glass_tower',
  culture: 'culture_hall',
};
