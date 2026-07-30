/**
 * Building layer.
 *
 * Each building is rendered once from its procedural generator and wrapped in a
 * group that carries its live state: a tint for stress or damage, a scaffold
 * while work is under way, a selection ring, and a subtle sink for an offline
 * asset. State is read from the snapshot ref inside `useFrame`, so changing
 * conditions never re-render React.
 */
import { memo, useMemo, useRef, type ReactElement } from 'react';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { BUILDING_GEOMETRY, type BuildingGeometry } from '@/data/content/city-layout';
import { PALETTE, boxGeo, cylinderGeo, mat, stateTint } from '../palette';
import { BuildingModelMesh } from './models';
import { useSnapshotRef } from '../snapshot';
import { useGameStore } from '@/state/store';

/** Selection ring drawn on the ground under the selected building. */
function SelectionRing({ w, d }: { w: number; d: number }): ReactElement {
  const radius = Math.max(w, d) * 0.62;
  const geo = useMemo(() => new THREE.RingGeometry(radius, radius + 0.35, 40), [radius]);
  const material = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: PALETTE.selection,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
      }),
    [],
  );
  return <mesh geometry={geo} material={material} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.09, 0]} />;
}

/** Scaffolding poles that appear while a work order is running. */
function Scaffold({ w, d, h }: { w: number; d: number; h: number }): ReactElement {
  const poleMat = mat(PALETTE.repairOrange, { roughness: 0.6 });
  const height = Math.min(h * 0.9, h);
  const corners: [number, number][] = [
    [w / 2 + 0.25, d / 2 + 0.25],
    [-w / 2 - 0.25, d / 2 + 0.25],
    [w / 2 + 0.25, -d / 2 - 0.25],
    [-w / 2 - 0.25, -d / 2 - 0.25],
  ];
  return (
    <group>
      {corners.map(([x, z], i) => (
        <mesh key={i} geometry={cylinderGeo(0.07, 0.07, height, 5)} material={poleMat} position={[x, height / 2, z]} />
      ))}
      {[0.35, 0.7].map((f, i) => (
        <group key={i} position={[0, height * f, 0]}>
          <mesh geometry={boxGeo(w + 0.5, 0.06, 0.06)} material={poleMat} position={[0, 0, d / 2 + 0.25]} />
          <mesh geometry={boxGeo(w + 0.5, 0.06, 0.06)} material={poleMat} position={[0, 0, -d / 2 - 0.25]} />
          <mesh geometry={boxGeo(0.06, 0.06, d + 0.5)} material={poleMat} position={[w / 2 + 0.25, 0, 0]} />
          <mesh geometry={boxGeo(0.06, 0.06, d + 0.5)} material={poleMat} position={[-w / 2 - 0.25, 0, 0]} />
        </group>
      ))}
    </group>
  );
}

/** A small teal badge that marks a completed upgrade. */
function UpgradeBadge({ h }: { h: number }): ReactElement {
  const material = mat(PALETTE.teal, { emissive: PALETTE.teal, emissiveIntensity: 0.6 });
  const geo = useMemo(() => new THREE.OctahedronGeometry(0.42, 0), []);
  return <mesh geometry={geo} material={material} position={[0, h + 1.5, 0]} />;
}

/** Hospital capacity beacon: a pulsing marker above the roof. */
function PressureBeacon({ h }: { h: number }): ReactElement {
  const ref = useRef<THREE.Mesh>(null);
  const material = useMemo(
    () => mat(PALETTE.critical, { emissive: PALETTE.critical, emissiveIntensity: 0.9 }),
    [],
  );
  useFrame(({ clock }) => {
    if (!ref.current) return;
    const t = clock.elapsedTime;
    const pulse = 0.7 + Math.sin(t * 4) * 0.3;
    ref.current.scale.setScalar(pulse);
  });
  return <mesh ref={ref} geometry={cylinderGeo(0.24, 0.24, 0.5, 8)} material={material} position={[0, h + 0.9, 0]} />;
}

interface BuildingProps {
  geometry: BuildingGeometry;
}

const Building = memo(function Building({ geometry }: BuildingProps): ReactElement {
  const snapshot = useSnapshotRef();
  const groupRef = useRef<THREE.Group>(null);
  const tintRef = useRef<THREE.Mesh>(null);
  const scaffoldRef = useRef<THREE.Group>(null);
  const badgeRef = useRef<THREE.Group>(null);
  const beaconRef = useRef<THREE.Group>(null);
  const ringRef = useRef<THREE.Group>(null);
  const litRef = useRef(0);

  const { w, d, h } = { w: geometry.size[0], d: geometry.size[1], h: geometry.height };

  const tintMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: PALETTE.warning,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        roughness: 0.9,
      }),
    [],
  );

  useFrame(() => {
    const snap = snapshot.current;
    const group = groupRef.current;
    if (!snap || !group) return;
    const b = snap.buildings[geometry.id];
    if (!b) return;

    // State tint: a translucent shell over the whole footprint. A district-wide
    // outage darkens the building, which is what reads as "the lights are out".
    const district = snap.districts[b.district];
    const outage = district?.outage ?? 0;
    const tint = stateTint(b.state);
    if (tintRef.current) {
      let colour = tint.colour;
      let target = colour ? 0.3 : 0;
      if (outage > 0.15) {
        colour = '#1b2430';
        target = Math.max(target, Math.min(0.55, outage * 0.7));
      }
      tintMaterial.opacity += (target - tintMaterial.opacity) * 0.12;
      if (colour) tintMaterial.color.lerp(new THREE.Color(colour), 0.15);
      tintRef.current.visible = tintMaterial.opacity > 0.01;
    }

    // An offline asset sinks slightly and loses its lights.
    const targetY = b.state === 'offline' ? -0.45 : 0;
    group.position.y += (targetY - group.position.y) * 0.08;

    if (scaffoldRef.current) scaffoldRef.current.visible = b.scaffold;
    if (badgeRef.current) badgeRef.current.visible = b.upgraded;
    if (beaconRef.current) beaconRef.current.visible = b.pressureBeacon > 0.62;

    // Window emissive follows the day/night cycle and outage state. Materials are
    // shared, so this is applied through a per-building light value instead.
    litRef.current = b.light;

    const selection = useGameStore.getState().selection;
    if (ringRef.current) {
      ringRef.current.visible =
        (selection.kind === 'building' && selection.id === geometry.id) ||
        (selection.kind === 'district' && selection.id === geometry.id);
    }
  });

  // Window materials are shared across the city and dimmed globally by
  // `applyNightLighting`, so each building authors its glow at full strength and
  // the lighting layer decides how bright "night" currently is.
  const initialLight = 1;

  const onClick = (event: ThreeEvent<MouseEvent>): void => {
    event.stopPropagation();
    const store = useGameStore.getState();
    store.select({ kind: 'building', id: geometry.id });
    store.requestCamera({ kind: 'building', id: geometry.id });
  };

  const onDoubleClick = (event: ThreeEvent<MouseEvent>): void => {
    event.stopPropagation();
    const store = useGameStore.getState();
    store.select({ kind: 'district', id: geometry.district });
    store.requestCamera({ kind: 'district', id: geometry.district });
  };

  return (
    <group position={[geometry.x, 0, geometry.z]} rotation={[0, geometry.rotationY, 0]}>
      <group ref={groupRef}>
        {/* The clickable body. A single invisible box keeps picking cheap and
            reliable regardless of how detailed the model is. */}
        <mesh
          geometry={boxGeo(w, Math.max(h, 1), d)}
          position={[0, Math.max(h, 1) / 2, 0]}
          visible={false}
          onClick={onClick}
          onDoubleClick={onDoubleClick}
        />
        <BuildingModelMesh
          model={geometry.model}
          w={w}
          d={d}
          h={h}
          seed={geometry.id}
          light={initialLight}
          shuttered={false}
        />
        <mesh
          ref={tintRef}
          geometry={boxGeo(w * 1.02, Math.max(h, 1) * 1.01, d * 1.02)}
          material={tintMaterial}
          position={[0, Math.max(h, 1) / 2, 0]}
          visible={false}
        />
        <group ref={scaffoldRef} visible={false}>
          <Scaffold w={w} d={d} h={h} />
        </group>
        <group ref={badgeRef} visible={false}>
          <UpgradeBadge h={h} />
        </group>
        <group ref={beaconRef} visible={false}>
          <PressureBeacon h={h} />
        </group>
      </group>
      <group ref={ringRef} visible={false}>
        <SelectionRing w={w} d={d} />
      </group>
    </group>
  );
});

export function Buildings(): ReactElement {
  return (
    <group name="buildings">
      {BUILDING_GEOMETRY.map((geometry) => (
        <Building key={geometry.id} geometry={geometry} />
      ))}
    </group>
  );
}
