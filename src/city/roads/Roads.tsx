/**
 * Road network.
 *
 * Roads are drawn from the authored graph: one slab per edge with centre-line
 * markings, kerbs at the block edges, and a signal head at each interior
 * junction. Signals go dark during a blackout and closures raise barriers, which
 * is how the electricity and mobility systems become visible on the street.
 */
import { memo, useMemo, useRef, type ReactElement } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import {
  BRIDGE_EDGE_ID,
  PAVEMENT_WIDTH,
  ROAD_EDGES,
  ROAD_NODES,
  ROAD_NODE_BY_ID,
  ROAD_WIDTH,
  type RoadEdge,
} from '@/data/content/city-layout';
import { PALETTE, boxGeo, cylinderGeo, mat } from '../palette';
import { useSnapshotRef } from '../snapshot';
import { useGameStore } from '@/state/store';

const ROAD_Y = 0.14;

/** One road segment plus markings and kerbs. */
function RoadSegment({ edge }: { edge: RoadEdge }): ReactElement {
  const a = ROAD_NODE_BY_ID[edge.from]!;
  const b = ROAD_NODE_BY_ID[edge.to]!;
  const horizontal = Math.abs(b.x - a.x) > Math.abs(b.z - a.z);
  const length = edge.length;
  const cx = (a.x + b.x) / 2;
  const cz = (a.z + b.z) / 2;
  const width = edge.arterial ? ROAD_WIDTH : ROAD_WIDTH * 0.82;
  const isBridge = edge.id === BRIDGE_EDGE_ID;

  const barrierRef = useRef<THREE.Group>(null);
  const congestionRef = useRef<THREE.Mesh>(null);
  const snapshot = useSnapshotRef();

  const congestionMaterial = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: PALETTE.critical,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      }),
    [],
  );

  useFrame(() => {
    const snap = snapshot.current;
    if (!snap) return;
    if (barrierRef.current) {
      barrierRef.current.visible = snap.closedEdges.includes(edge.id);
    }
    // A red wash grows on genuinely congested roads.
    if (congestionRef.current) {
      const congestion = snap.edgeCongestion[edge.id] ?? 0;
      const target = congestion > 0.5 ? (congestion - 0.5) * 0.7 : 0;
      congestionMaterial.opacity += (target - congestionMaterial.opacity) * 0.08;
      congestionRef.current.visible = congestionMaterial.opacity > 0.02;
    }
  });

  const size: [number, number] = horizontal ? [length, width] : [width, length];

  return (
    <group position={[cx, 0, cz]}>
      {/* The bridge deck already carries its own surface. */}
      {!isBridge && (
        <>
          <mesh
            geometry={boxGeo(size[0], 0.1, size[1])}
            material={mat(edge.arterial ? PALETTE.road : PALETTE.roadDark, { roughness: 0.88 })}
            position={[0, ROAD_Y, 0]}
            receiveShadow
          />
          {/* Kerbs */}
          {horizontal ? (
            <>
              <mesh geometry={boxGeo(length, 0.14, PAVEMENT_WIDTH)} material={mat(PALETTE.kerb)} position={[0, ROAD_Y - 0.01, width / 2 + PAVEMENT_WIDTH / 2]} />
              <mesh geometry={boxGeo(length, 0.14, PAVEMENT_WIDTH)} material={mat(PALETTE.kerb)} position={[0, ROAD_Y - 0.01, -width / 2 - PAVEMENT_WIDTH / 2]} />
            </>
          ) : (
            <>
              <mesh geometry={boxGeo(PAVEMENT_WIDTH, 0.14, length)} material={mat(PALETTE.kerb)} position={[width / 2 + PAVEMENT_WIDTH / 2, ROAD_Y - 0.01, 0]} />
              <mesh geometry={boxGeo(PAVEMENT_WIDTH, 0.14, length)} material={mat(PALETTE.kerb)} position={[-width / 2 - PAVEMENT_WIDTH / 2, ROAD_Y - 0.01, 0]} />
            </>
          )}
        </>
      )}
      {/* Dashed centre line */}
      {edge.arterial &&
        Array.from({ length: Math.max(2, Math.floor(length / 3)) }, (_, i) => {
          const t = (i + 0.5) / Math.max(2, Math.floor(length / 3));
          const offset = (t - 0.5) * length;
          return (
            <mesh
              key={i}
              geometry={horizontal ? boxGeo(1.3, 0.02, 0.16) : boxGeo(0.16, 0.02, 1.3)}
              material={mat(PALETTE.roadMarking)}
              position={[horizontal ? offset : 0, ROAD_Y + 0.06, horizontal ? 0 : offset]}
            />
          );
        })}
      {/* Congestion wash */}
      <mesh
        ref={congestionRef}
        geometry={boxGeo(size[0] * 0.98, 0.02, size[1] * 0.98)}
        material={congestionMaterial}
        position={[0, ROAD_Y + 0.08, 0]}
        visible={false}
      />
      {/* Closure barriers */}
      <group ref={barrierRef} visible={false}>
        {[-1, 1].map((s) => (
          <group
            key={s}
            position={[horizontal ? s * length * 0.4 : 0, ROAD_Y + 0.4, horizontal ? 0 : s * length * 0.4]}
            rotation={[0, horizontal ? Math.PI / 2 : 0, 0]}
          >
            <mesh geometry={boxGeo(width * 0.92, 0.32, 0.14)} material={mat(PALETTE.critical)} />
            <mesh geometry={boxGeo(width * 0.92, 0.1, 0.16)} material={mat(PALETTE.white)} position={[0, 0.01, 0.01]} />
            <mesh geometry={cylinderGeo(0.06, 0.06, 0.5, 5)} material={mat(PALETTE.concreteDark)} position={[-width * 0.36, -0.28, 0]} />
            <mesh geometry={cylinderGeo(0.06, 0.06, 0.5, 5)} material={mat(PALETTE.concreteDark)} position={[width * 0.36, -0.28, 0]} />
          </group>
        ))}
      </group>
    </group>
  );
}

/** A junction pad plus a signal head that fails with the grid. */
function Junction({ nodeId }: { nodeId: string }): ReactElement {
  const node = ROAD_NODE_BY_ID[nodeId]!;
  const snapshot = useSnapshotRef();
  const lampRef = useRef<THREE.Mesh>(null);
  const material = useMemo(
    () => new THREE.MeshStandardMaterial({ color: PALETTE.good, emissive: new THREE.Color(PALETTE.good), emissiveIntensity: 0.7, roughness: 0.4 }),
    [],
  );
  const phase = useRef(Math.random());

  useFrame(({ clock }) => {
    const snap = snapshot.current;
    if (!snap || !lampRef.current) return;
    const district = snap.districts[node.district];
    const outage = district?.outage ?? 0;
    if (outage > 0.3) {
      // Failed signal: dark, with an occasional flicker.
      const flicker = Math.sin(clock.elapsedTime * 11 + phase.current * 8) > 0.93 ? 0.25 : 0;
      material.emissiveIntensity = flicker;
      material.color.set(PALETTE.concreteDark);
    } else {
      // Working signal cycles green -> amber -> red.
      const cycle = (clock.elapsedTime * 0.22 + phase.current) % 1;
      const colour = cycle < 0.55 ? PALETTE.good : cycle < 0.68 ? PALETTE.warning : PALETTE.critical;
      material.color.set(colour);
      material.emissiveIntensity = 0.75;
      material.emissive.set(colour);
    }
  });

  return (
    <group position={[node.x, 0, node.z]}>
      <mesh
        geometry={boxGeo(ROAD_WIDTH, 0.1, ROAD_WIDTH)}
        material={mat(PALETTE.road, { roughness: 0.88 })}
        position={[0, ROAD_Y + 0.005, 0]}
      />
      {node.hasSignal && (
        <group position={[ROAD_WIDTH / 2 + 0.5, 0, ROAD_WIDTH / 2 + 0.5]}>
          <mesh geometry={cylinderGeo(0.07, 0.09, 2.6, 6)} material={mat(PALETTE.roadDark)} position={[0, 1.3, 0]} />
          <mesh geometry={boxGeo(0.26, 0.62, 0.22)} material={mat(PALETTE.roadDark)} position={[0, 2.6, 0]} />
          <mesh ref={lampRef} geometry={cylinderGeo(0.08, 0.08, 0.06, 8)} material={material} position={[0, 2.75, 0.13]} rotation={[Math.PI / 2, 0, 0]} />
        </group>
      )}
    </group>
  );
}

/** Zebra crossings on the arterial approaches, purely decorative. */
function Crossings(): ReactElement {
  const material = mat(PALETTE.roadMarking);
  return (
    <group>
      {ROAD_NODES.filter((n) => n.hasSignal).map((node) => (
        <group key={node.id} position={[node.x, ROAD_Y + 0.06, node.z]}>
          {[0, 1, 2, 3].map((i) => (
            <mesh
              key={i}
              geometry={boxGeo(0.3, 0.02, ROAD_WIDTH * 0.78)}
              material={material}
              position={[-0.72 + i * 0.48, 0, ROAD_WIDTH * 0.86]}
            />
          ))}
        </group>
      ))}
    </group>
  );
}

export const Roads = memo(function Roads(): ReactElement {
  const select = useGameStore((s) => s.select);
  return (
    <group
      name="roads"
      onClick={(event) => {
        // Clicking bare road clears the selection rather than doing nothing.
        event.stopPropagation();
        select({ kind: 'none' });
      }}
    >
      {ROAD_EDGES.map((edge) => (
        <RoadSegment key={edge.id} edge={edge} />
      ))}
      {ROAD_NODES.map((node) => (
        <Junction key={node.id} nodeId={node.id} />
      ))}
      <Crossings />
    </group>
  );
});
