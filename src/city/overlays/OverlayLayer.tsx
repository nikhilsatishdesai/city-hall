/**
 * Overlay layer.
 *
 * Overlays tint the districts rather than replacing the city with a flat map, as
 * the visual spec requires. Only one primary overlay is active at a time. When
 * colour-blind patterns are enabled, each district also gets a hatched marker
 * whose density conveys the value, so the reading never depends on hue.
 */
import { memo, useMemo, useRef, type ReactElement } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { DISTRICT_FOCUS } from '@/data/content/city-layout';
import { OVERLAY_COLOUR, PALETTE, boxGeo, cylinderGeo } from '../palette';
import { useSnapshotRef } from '../snapshot';
import { useGameStore } from '@/state/store';
import type { DistrictId } from '@/simulation/types';

const DISTRICTS = Object.keys(DISTRICT_FOCUS) as DistrictId[];

/** A soft tinted disc over each district. */
function DistrictTint(): ReactElement {
  const snapshot = useSnapshotRef();
  const refs = useRef<Record<string, THREE.Mesh | null>>({});
  const materials = useMemo(() => {
    const map: Record<string, THREE.MeshBasicMaterial> = {};
    for (const id of DISTRICTS) {
      map[id] = new THREE.MeshBasicMaterial({
        color: PALETTE.amber,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
    }
    return map;
  }, []);

  useFrame(() => {
    const snap = snapshot.current;
    if (!snap) return;
    const colour = snap.overlay ? (OVERLAY_COLOUR[snap.overlay] ?? PALETTE.amber) : PALETTE.amber;
    for (const id of DISTRICTS) {
      const mesh = refs.current[id];
      const material = materials[id];
      if (!mesh || !material) continue;
      const value = snap.overlay ? (snap.districts[id]?.overlayValue ?? 0) : 0;
      material.color.lerp(new THREE.Color(colour), 0.15);
      const target = snap.overlay ? 0.1 + value * 0.45 : 0;
      material.opacity += (target - material.opacity) * 0.14;
      mesh.visible = material.opacity > 0.01;
    }
  });

  return (
    <group>
      {DISTRICTS.map((id) => {
        const focus = DISTRICT_FOCUS[id];
        return (
          <mesh
            key={id}
            visible={false}
            ref={(el) => {
              refs.current[id] = el;
            }}
            geometry={cylinderGeo(focus.radius * 0.82, focus.radius * 0.82, 0.04, 28)}
            material={materials[id]!}
            position={[focus.x, 0.24, focus.z]}
          />
        );
      })}
    </group>
  );
}

/**
 * Pattern markers for colour-independent reading: a stack of bars whose count
 * conveys the overlay value.
 */
function PatternMarkers(): ReactElement {
  const snapshot = useSnapshotRef();
  const enabled = useGameStore((s) => s.prefs.colourBlindPatterns);
  const refs = useRef<Record<string, (THREE.Mesh | null)[]>>({});
  const BARS = 5;
  const material = useMemo(
    () => new THREE.MeshBasicMaterial({ color: '#1a1d22', transparent: true, opacity: 0.85 }),
    [],
  );

  useFrame(() => {
    const snap = snapshot.current;
    if (!snap) return;
    for (const id of DISTRICTS) {
      const bars = refs.current[id];
      if (!bars) continue;
      const value = snap.overlay && enabled ? (snap.districts[id]?.overlayValue ?? 0) : 0;
      const lit = Math.round(value * BARS);
      for (let i = 0; i < BARS; i++) {
        const bar = bars[i];
        if (bar) bar.visible = i < lit;
      }
    }
  });

  if (!enabled) return <group />;
  return (
    <group>
      {DISTRICTS.map((id) => {
        const focus = DISTRICT_FOCUS[id];
        return (
          <group key={id} position={[focus.x, 0.3, focus.z]}>
            {Array.from({ length: BARS }, (_, i) => (
              <mesh
                key={i}
                visible={false}
                ref={(el) => {
                  if (!refs.current[id]) refs.current[id] = [];
                  refs.current[id]![i] = el;
                }}
                geometry={boxGeo(0.55, 0.08, 2.6)}
                material={material}
                position={[(i - (BARS - 1) / 2) * 0.85, 0, 0]}
              />
            ))}
          </group>
        );
      })}
    </group>
  );
}

/**
 * Network lines for the electricity and water overlays: a simple spine from the
 * generating asset to each district, so the dependency is legible.
 */
function NetworkLines(): ReactElement {
  const snapshot = useSnapshotRef();
  const groupRef = useRef<THREE.Group>(null);
  const material = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: PALETTE.amber,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      }),
    [],
  );

  const lines = useMemo(() => {
    // From the industrial belt (where generation and treatment sit) outward.
    const source = DISTRICT_FOCUS.industrial_belt;
    return DISTRICTS.filter((id) => id !== 'industrial_belt').map((id) => {
      const target = DISTRICT_FOCUS[id];
      const dx = target.x - source.x;
      const dz = target.z - source.z;
      const length = Math.hypot(dx, dz);
      return {
        id,
        x: (source.x + target.x) / 2,
        z: (source.z + target.z) / 2,
        length,
        angle: Math.atan2(dx, dz),
      };
    });
  }, []);

  useFrame(() => {
    const snap = snapshot.current;
    const group = groupRef.current;
    if (!snap || !group) return;
    const show = snap.overlay === 'electricity' || snap.overlay === 'water';
    material.color.lerp(new THREE.Color(snap.overlay === 'water' ? PALETTE.blue : PALETTE.amber), 0.15);
    const target = show ? 0.5 : 0;
    material.opacity += (target - material.opacity) * 0.14;
    group.visible = material.opacity > 0.01;
  });

  return (
    <group ref={groupRef} visible={false}>
      {lines.map((line) => (
        <mesh
          key={line.id}
          geometry={boxGeo(0.35, 0.05, line.length)}
          material={material}
          position={[line.x, 0.34, line.z]}
          rotation={[0, line.angle, 0]}
        />
      ))}
    </group>
  );
}

/** Patrol arcs shown under the crime/patrol overlay. */
function PatrolArcs(): ReactElement {
  const snapshot = useSnapshotRef();
  const refs = useRef<Record<string, THREE.Mesh | null>>({});
  const materials = useMemo(() => {
    const map: Record<string, THREE.MeshBasicMaterial> = {};
    for (const id of DISTRICTS) {
      map[id] = new THREE.MeshBasicMaterial({
        color: PALETTE.policeBlue,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
    }
    return map;
  }, []);
  const geometries = useMemo(() => {
    const map: Record<string, THREE.RingGeometry> = {};
    for (const id of DISTRICTS) {
      const r = DISTRICT_FOCUS[id].radius * 0.7;
      map[id] = new THREE.RingGeometry(r, r + 0.9, 32);
    }
    return map;
  }, []);

  useFrame(({ clock }) => {
    const snap = snapshot.current;
    if (!snap) return;
    for (const id of DISTRICTS) {
      const mesh = refs.current[id];
      const material = materials[id];
      if (!mesh || !material) continue;
      const show = snap.overlay === 'crime_patrol';
      const patrol = snap.districts[id]?.patrol ?? 0;
      const target = show ? 0.15 + patrol * 0.6 : 0;
      material.opacity += (target - material.opacity) * 0.12;
      mesh.visible = material.opacity > 0.01;
      // Rotate to suggest a moving patrol.
      mesh.rotation.z = clock.elapsedTime * (0.1 + patrol * 0.35);
    }
  });

  return (
    <group>
      {DISTRICTS.map((id) => {
        const focus = DISTRICT_FOCUS[id];
        return (
          <mesh
            key={id}
            visible={false}
            ref={(el) => {
              refs.current[id] = el;
            }}
            geometry={geometries[id]!}
            material={materials[id]!}
            rotation={[-Math.PI / 2, 0, 0]}
            position={[focus.x, 0.3, focus.z]}
          />
        );
      })}
    </group>
  );
}

export const OverlayLayer = memo(function OverlayLayer(): ReactElement {
  return (
    <group name="overlays">
      <DistrictTint />
      <PatternMarkers />
      <NetworkLines />
      <PatrolArcs />
    </group>
  );
});
