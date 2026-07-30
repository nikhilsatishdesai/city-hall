/**
 * Incident markers.
 *
 * A floating pin above every live incident, coloured and shaped by severity so
 * the city itself tells the player where to look. Clicking one selects the
 * incident, which is the fastest path from "something is wrong over there" to
 * the response options.
 */
import { memo, useMemo, useRef, type ReactElement } from 'react';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import {
  BUILDING_GEOMETRY_BY_ID,
  DISTRICT_FOCUS,
  ROAD_EDGE_BY_ID,
  ROAD_NODE_BY_ID,
} from '@/data/content/city-layout';
import { PALETTE, coneGeo, cylinderGeo } from '../palette';
import { useSnapshotRef } from '../snapshot';
import { useGameStore } from '@/state/store';

const POOL = 8;

const SEVERITY_COLOUR: Record<string, string> = {
  developing: PALETTE.warning,
  active: '#e8863c',
  critical: PALETTE.critical,
  citywide: '#c2352c',
};

/** Height above the ground the pin floats at, by target kind. */
function markerPosition(marker: {
  buildingId?: string;
  roadEdgeId?: string;
  districtId: keyof typeof DISTRICT_FOCUS;
}): [number, number, number] {
  if (marker.buildingId) {
    const geo = BUILDING_GEOMETRY_BY_ID[marker.buildingId];
    if (geo) return [geo.x, geo.height + 3.4, geo.z];
  }
  if (marker.roadEdgeId) {
    const edge = ROAD_EDGE_BY_ID[marker.roadEdgeId];
    const a = edge ? ROAD_NODE_BY_ID[edge.from] : undefined;
    const b = edge ? ROAD_NODE_BY_ID[edge.to] : undefined;
    if (a && b) return [(a.x + b.x) / 2, 4.2, (a.z + b.z) / 2];
  }
  const focus = DISTRICT_FOCUS[marker.districtId];
  return [focus.x, 6.5, focus.z];
}

function Marker({ index }: { index: number }): ReactElement {
  const snapshot = useSnapshotRef();
  const groupRef = useRef<THREE.Group>(null);
  const pinRef = useRef<THREE.Mesh>(null);
  const idRef = useRef<string | null>(null);

  const material = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: PALETTE.warning,
        emissive: new THREE.Color(PALETTE.warning),
        emissiveIntensity: 0.75,
        roughness: 0.4,
        flatShading: true,
      }),
    [],
  );
  const stemMaterial = useMemo(
    () => new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.35 }),
    [],
  );

  useFrame(({ clock }) => {
    const snap = snapshot.current;
    const group = groupRef.current;
    if (!group) return;
    const marker = snap?.markers[index];
    if (!marker) {
      group.visible = false;
      idRef.current = null;
      return;
    }
    idRef.current = marker.id;
    group.visible = true;
    const [x, y, z] = markerPosition(marker);
    // Bob so the pin reads as a floating indicator rather than geometry.
    const bob = Math.sin(clock.elapsedTime * 2 + index) * 0.28;
    group.position.set(x, y + bob, z);
    group.rotation.y = clock.elapsedTime * 0.6;

    const colour = SEVERITY_COLOUR[marker.severity] ?? PALETTE.warning;
    material.color.lerp(new THREE.Color(colour), 0.12);
    material.emissive.lerp(new THREE.Color(colour), 0.12);
    // Critical and citywide incidents pulse harder.
    const urgency = marker.severity === 'critical' || marker.severity === 'citywide' ? 1 : 0.35;
    material.emissiveIntensity = 0.5 + Math.abs(Math.sin(clock.elapsedTime * 3)) * urgency;
    if (pinRef.current) {
      const scale = marker.severity === 'citywide' ? 1.5 : marker.severity === 'critical' ? 1.25 : 1;
      pinRef.current.scale.setScalar(scale);
    }
  });

  const onClick = (event: ThreeEvent<MouseEvent>): void => {
    event.stopPropagation();
    if (idRef.current) useGameStore.getState().focusIncident(idRef.current);
  };

  return (
    <group ref={groupRef} visible={false}>
      {/* Inverted cone reads as a map pin. */}
      <mesh
        ref={pinRef}
        geometry={coneGeo(0.85, 1.8, 5)}
        material={material}
        rotation={[Math.PI, 0, 0]}
        onClick={onClick}
      />
      {/* A faint stem down to the ground so the anchor is unambiguous. */}
      <mesh geometry={cylinderGeo(0.06, 0.06, 3.2, 4)} material={stemMaterial} position={[0, -2.6, 0]} />
    </group>
  );
}

export const IncidentMarkers = memo(function IncidentMarkers(): ReactElement {
  return (
    <group name="incident-markers">
      {Array.from({ length: POOL }, (_, i) => (
        <Marker key={i} index={i} />
      ))}
    </group>
  );
});
