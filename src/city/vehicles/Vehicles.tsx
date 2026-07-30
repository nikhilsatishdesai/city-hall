/**
 * Vehicles.
 *
 * Two populations share one pooled representation:
 *
 *  - ambient traffic (cars, buses, delivery vans) circulating on the road graph
 *    at a speed set by the congestion the simulation reports;
 *  - dispatched emergency and service units, whose route and arrival time are
 *    decided by the simulation and merely animated here.
 *
 * Both are capped and pooled: the pool size never changes, so there is no
 * allocation during play and no spawning chaos.
 */
import { memo, useMemo, useRef, type ReactElement } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import {
  ROAD_ADJACENCY,
  ROAD_EDGE_BY_ID,
  ROAD_NODE_BY_ID,
  ROAD_WIDTH,
} from '@/data/content/city-layout';
import { PALETTE, boxGeo, cylinderGeo, hashNoise, mat } from '../palette';
import { useSnapshotRef } from '../snapshot';
import type { DispatchKind } from '@/simulation/types';
import { useGameStore } from '@/state/store';

/* ------------------------------------------------------------------ *
 * Vehicle bodies
 * ------------------------------------------------------------------ */

interface BodySpec {
  length: number;
  width: number;
  height: number;
  colour: string;
  roof?: string;
  lightBar?: boolean;
  tall?: boolean;
}

const CAR_COLOURS = [
  '#c9524a',
  '#4a7ec9',
  '#e0d5c0',
  '#5aa07a',
  '#d9a24a',
  '#7a7f88',
  '#b06fa8',
];

const DISPATCH_SPEC: Record<DispatchKind, BodySpec> = {
  ambulance: { length: 2.4, width: 1.05, height: 1.0, colour: PALETTE.ambulanceWhite, roof: PALETTE.critical, lightBar: true, tall: true },
  fire_engine: { length: 2.9, width: 1.15, height: 1.15, colour: PALETTE.fireRed, roof: PALETTE.concreteDark, lightBar: true, tall: true },
  police: { length: 2.2, width: 1.0, height: 0.8, colour: PALETTE.white, roof: PALETTE.policeBlue, lightBar: true },
  repair_van: { length: 2.3, width: 1.0, height: 0.95, colour: PALETTE.repairOrange, roof: PALETTE.cream, tall: true },
  water_tanker: { length: 2.8, width: 1.1, height: 1.05, colour: PALETTE.teal, roof: PALETTE.tealDeep, tall: true },
  waste_truck: { length: 2.7, width: 1.1, height: 1.05, colour: '#6f7a5a', roof: PALETTE.concreteDark, tall: true },
};

/** A compact stylised vehicle: body, cabin and wheels. */
function VehicleBody({ spec }: { spec: BodySpec }): ReactElement {
  const wheelMat = mat('#25272b', { roughness: 0.9 });
  const wheelGeo = cylinderGeo(0.19, 0.19, 0.16, 8);
  const wheelY = 0.19;
  const halfL = spec.length / 2;
  return (
    <group>
      {/* Chassis */}
      <mesh geometry={boxGeo(spec.width, spec.height * 0.62, spec.length)} material={mat(spec.colour)} position={[0, wheelY + spec.height * 0.31, 0]} castShadow />
      {/* Cabin or box body */}
      <mesh
        geometry={boxGeo(spec.width * 0.92, spec.height * (spec.tall ? 0.6 : 0.42), spec.length * (spec.tall ? 0.56 : 0.44))}
        material={mat(spec.roof ?? spec.colour)}
        position={[0, wheelY + spec.height * (spec.tall ? 0.9 : 0.72), spec.tall ? -spec.length * 0.12 : -spec.length * 0.04]}
      />
      {/* Windscreen */}
      <mesh
        geometry={boxGeo(spec.width * 0.8, spec.height * 0.3, 0.08)}
        material={mat(PALETTE.glass, { roughness: 0.2, metalness: 0.1 })}
        position={[0, wheelY + spec.height * 0.72, halfL * 0.62]}
      />
      {/* Wheels */}
      {[-1, 1].map((sx) =>
        [-1, 1].map((sz) => (
          <mesh
            key={`${sx}${sz}`}
            geometry={wheelGeo}
            material={wheelMat}
            position={[sx * spec.width * 0.52, wheelY, sz * halfL * 0.62]}
            rotation={[0, 0, Math.PI / 2]}
          />
        )),
      )}
    </group>
  );
}

/* ------------------------------------------------------------------ *
 * Ambient traffic
 * ------------------------------------------------------------------ */

interface AmbientAgent {
  /** Current edge and direction of travel. */
  edgeId: string;
  forward: boolean;
  /** 0..1 along the edge. */
  t: number;
  speed: number;
  kind: 'car' | 'bus' | 'van';
  colour: string;
  /** Lateral offset so opposing traffic uses its own side of the road. */
  lane: number;
}

const AMBIENT_COUNT = 22;

function createAmbient(index: number, edgeIds: string[]): AmbientAgent {
  const n = hashNoise(`ambient-${index}`);
  const m = hashNoise(`ambient-${index}`, 5);
  const kind: AmbientAgent['kind'] = n > 0.86 ? 'bus' : n > 0.72 ? 'van' : 'car';
  return {
    edgeId: edgeIds[Math.floor(n * edgeIds.length) % edgeIds.length] as string,
    forward: m > 0.5,
    t: m,
    speed: kind === 'bus' ? 0.11 : 0.16 + n * 0.09,
    kind,
    colour: kind === 'bus' ? PALETTE.teal : kind === 'van' ? PALETTE.cream : (CAR_COLOURS[Math.floor(m * CAR_COLOURS.length)] as string),
    lane: m > 0.5 ? 1 : -1,
  };
}

function AmbientTraffic(): ReactElement {
  const snapshot = useSnapshotRef();
  const groupRefs = useRef<(THREE.Group | null)[]>([]);
  const edgeIds = useMemo(() => Object.keys(ROAD_EDGE_BY_ID), []);
  const agents = useRef<AmbientAgent[]>(
    Array.from({ length: AMBIENT_COUNT }, (_, i) => createAmbient(i, edgeIds)),
  );

  const specs = useMemo(
    () =>
      agents.current.map((a): BodySpec => {
        if (a.kind === 'bus') return { length: 4.2, width: 1.25, height: 1.2, colour: a.colour, roof: PALETTE.white, tall: true };
        if (a.kind === 'van') return { length: 2.5, width: 1.05, height: 1.0, colour: a.colour, roof: PALETTE.white, tall: true };
        return { length: 2.1, width: 0.98, height: 0.72, colour: a.colour, roof: a.colour };
      }),
    [],
  );

  useFrame((_, delta) => {
    const snap = snapshot.current;
    // Vehicles keep moving even before the first snapshot so the city is never
    // frozen on load.
    const dt = Math.min(delta, 0.1);

    for (let i = 0; i < agents.current.length; i++) {
      const agent = agents.current[i]!;
      const group = groupRefs.current[i];
      if (!group) continue;
      const edge = ROAD_EDGE_BY_ID[agent.edgeId];
      if (!edge) continue;

      const congestion = snap?.edgeCongestion[agent.edgeId] ?? 0.3;
      const closed = snap?.closedEdges.includes(agent.edgeId) ?? false;
      // Congestion slows traffic; a closure stops it entirely and it reroutes.
      const speedScale = closed ? 0 : Math.max(0.12, 1 - congestion * 0.85);
      agent.t += agent.speed * dt * speedScale * (6 / Math.max(1, edge.length));

      if (agent.t >= 1 || closed) {
        // Pick a continuing edge at the junction, preferring to go straight.
        const exitNode = agent.forward ? edge.to : edge.from;
        const options = (ROAD_ADJACENCY[exitNode] ?? []).filter(
          (o) => !(snap?.closedEdges.includes(o.edge) ?? false),
        );
        if (options.length === 0) {
          // Fully boxed in: turn around.
          agent.forward = !agent.forward;
          agent.t = 0;
        } else {
          const pick = options[Math.floor(hashNoise(`${agent.edgeId}-${Math.floor(agent.t * 1000)}`) * options.length) % options.length]!;
          const nextEdge = ROAD_EDGE_BY_ID[pick.edge]!;
          agent.edgeId = pick.edge;
          agent.forward = nextEdge.from === exitNode;
          agent.t = 0;
        }
        continue;
      }

      const from = ROAD_NODE_BY_ID[agent.forward ? edge.from : edge.to]!;
      const to = ROAD_NODE_BY_ID[agent.forward ? edge.to : edge.from]!;
      const t = agent.t;
      const x = from.x + (to.x - from.x) * t;
      const z = from.z + (to.z - from.z) * t;
      const horizontal = Math.abs(to.x - from.x) > Math.abs(to.z - from.z);
      const laneOffset = agent.lane * ROAD_WIDTH * 0.22;
      group.position.set(horizontal ? x : x + laneOffset, 0.2, horizontal ? z + laneOffset : z);
      const heading = Math.atan2(to.x - from.x, to.z - from.z);
      // Ease the turn so junctions do not snap.
      const current = group.rotation.y;
      let diff = heading - current;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      group.rotation.y = current + diff * Math.min(1, dt * 8);
    }
  });

  return (
    <group name="ambient-traffic">
      {specs.map((spec, i) => (
        <group
          key={i}
          ref={(el) => {
            groupRefs.current[i] = el;
          }}
        >
          <VehicleBody spec={spec} />
        </group>
      ))}
    </group>
  );
}

/* ------------------------------------------------------------------ *
 * Dispatched units
 * ------------------------------------------------------------------ */

const DISPATCH_POOL = 16;

function DispatchUnits(): ReactElement {
  const snapshot = useSnapshotRef();
  const groupRefs = useRef<(THREE.Group | null)[]>([]);
  const flashRefs = useRef<(THREE.Mesh | null)[]>([]);
  const kindRefs = useRef<DispatchKind[]>([]);
  const bodyRefs = useRef<(THREE.Group | null)[][]>([]);

  // One body per kind per slot, toggled by visibility. Keeps the pool allocation
  // free while still showing the right vehicle type.
  const kinds = useMemo(() => Object.keys(DISPATCH_SPEC) as DispatchKind[], []);

  useFrame(({ clock }) => {
    const snap = snapshot.current;
    for (let i = 0; i < DISPATCH_POOL; i++) {
      const group = groupRefs.current[i];
      if (!group) continue;
      const unit = snap?.vehicles[i];
      if (!unit) {
        group.visible = false;
        continue;
      }
      group.visible = true;

      // Show only the body matching this unit's kind.
      if (kindRefs.current[i] !== unit.kind) {
        kindRefs.current[i] = unit.kind;
        const bodies = bodyRefs.current[i];
        if (bodies) {
          kinds.forEach((k, ki) => {
            const body = bodies[ki];
            if (body) body.visible = k === unit.kind;
          });
        }
      }

      // Walk the path to find the current segment.
      const path = unit.path;
      if (path.length < 2) {
        const node = ROAD_NODE_BY_ID[unit.targetNode];
        if (node) group.position.set(node.x, 0.22, node.z);
      } else {
        const total = path.length - 1;
        const scaled = unit.progress * total;
        const index = Math.min(total - 1, Math.floor(scaled));
        const localT = scaled - index;
        const from = ROAD_NODE_BY_ID[path[index] as string];
        const to = ROAD_NODE_BY_ID[path[index + 1] as string];
        if (from && to) {
          const x = from.x + (to.x - from.x) * localT;
          const z = from.z + (to.z - from.z) * localT;
          const horizontal = Math.abs(to.x - from.x) > Math.abs(to.z - from.z);
          const lane = ROAD_WIDTH * 0.22;
          group.position.set(horizontal ? x : x + lane, 0.22, horizontal ? z + lane : z);
          const heading = Math.atan2(to.x - from.x, to.z - from.z);
          group.rotation.y = heading;
        }
      }

      // Flashing lights while responding; steady while on scene.
      const flash = flashRefs.current[i];
      if (flash) {
        const material = flash.material as THREE.MeshStandardMaterial;
        const t = clock.elapsedTime * 9 + i;
        const on = Math.sin(t) > 0;
        material.emissiveIntensity = unit.onScene ? 0.6 : on ? 1.6 : 0.15;
        material.color.set(on ? PALETTE.blue : PALETTE.critical);
        material.emissive.set(on ? PALETTE.blue : PALETTE.critical);
      }
    }
  });

  return (
    <group name="dispatch">
      {Array.from({ length: DISPATCH_POOL }, (_, i) => (
        <group
          key={i}
          visible={false}
          ref={(el) => {
            groupRefs.current[i] = el;
          }}
        >
          {kinds.map((kind, ki) => (
            <group
              key={kind}
              visible={ki === 0}
              ref={(el) => {
                if (!bodyRefs.current[i]) bodyRefs.current[i] = [];
                bodyRefs.current[i]![ki] = el;
              }}
            >
              <VehicleBody spec={DISPATCH_SPEC[kind]} />
            </group>
          ))}
          {/* One light bar per pool slot, sized for the tallest body so it reads
              correctly whichever vehicle is showing. */}
          <mesh
            ref={(el) => {
              flashRefs.current[i] = el;
            }}
            geometry={boxGeo(0.8, 0.13, 0.24)}
            material={
              new THREE.MeshStandardMaterial({
                color: PALETTE.blue,
                emissive: new THREE.Color(PALETTE.blue),
                emissiveIntensity: 1.2,
                roughness: 0.35,
              })
            }
            position={[0, 1.55, -0.2]}
          />
        </group>
      ))}
    </group>
  );
}

export const Vehicles = memo(function Vehicles(): ReactElement {
  const quality = useGameStore((s) => s.prefs.quality);
  // Low quality halves the ambient traffic; dispatched units always show because
  // they are gameplay information, not decoration.
  return (
    <group name="vehicles">
      {quality !== 'low' && <AmbientTraffic />}
      <DispatchUnits />
    </group>
  );
});
