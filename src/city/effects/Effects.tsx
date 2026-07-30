/**
 * Incident and weather effects.
 *
 * Everything here is pooled and capped: a fixed number of smoke puffs, flames,
 * sparks and rain drops exist from mount, and unused ones are scaled to zero.
 * That keeps an incident spawn free of allocation, so there is no frame hitch
 * when the city catches fire.
 */
import { memo, useMemo, useRef, type ReactElement } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import {
  BASE_HALF,
  BUILDING_GEOMETRY_BY_ID,
  DISTRICT_FOCUS,
  ROAD_EDGE_BY_ID,
  ROAD_NODE_BY_ID,
} from '@/data/content/city-layout';
import { PALETTE, boxGeo, coneGeo, hashNoise, mat, sphereGeo } from '../palette';
import { useSnapshotRef } from '../snapshot';
import { useGameStore } from '@/state/store';
import type { DistrictId } from '@/simulation/types';

const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);

interface QualityCaps {
  smoke: number;
  flame: number;
  rain: number;
  sparks: number;
}

const CAPS: Record<string, QualityCaps> = {
  high: { smoke: 90, flame: 40, rain: 700, sparks: 26 },
  medium: { smoke: 54, flame: 26, rain: 380, sparks: 18 },
  low: { smoke: 24, flame: 14, rain: 0, sparks: 10 },
};

function capsFor(quality: string): QualityCaps {
  if (quality === 'low') return CAPS.low as QualityCaps;
  if (quality === 'medium') return CAPS.medium as QualityCaps;
  return CAPS.high as QualityCaps;
}

/* ------------------------------------------------------------------ *
 * Smoke and fire
 * ------------------------------------------------------------------ */

/** Rising smoke puffs anchored to buildings that are on fire or polluting. */
function Smoke({ cap }: { cap: number }): ReactElement {
  const ref = useRef<THREE.InstancedMesh>(null);
  const snapshot = useSnapshotRef();
  const matrix = useMemo(() => new THREE.Matrix4(), []);
  const scaleVec = useMemo(() => new THREE.Vector3(), []);
  const material = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: PALETTE.smoke,
        transparent: true,
        opacity: 0.5,
        roughness: 1,
        flatShading: true,
        depthWrite: false,
      }),
    [],
  );

  useFrame(({ clock }) => {
    const snap = snapshot.current;
    const mesh = ref.current;
    if (!mesh) return;
    if (!snap) {
      for (let i = 0; i < cap; i++) mesh.setMatrixAt(i, HIDDEN);
      mesh.instanceMatrix.needsUpdate = true;
      return;
    }

    // Collect emitting buildings, then distribute the pool between them.
    const emitters: { x: number; z: number; base: number; strength: number }[] = [];
    for (const id of Object.keys(snap.buildings)) {
      const b = snap.buildings[id]!;
      if (b.smoke <= 0.02) continue;
      const geo = BUILDING_GEOMETRY_BY_ID[id];
      if (!geo) continue;
      emitters.push({ x: geo.x, z: geo.z, base: geo.height, strength: b.smoke });
    }

    const t = clock.elapsedTime;
    const perEmitter = emitters.length > 0 ? Math.floor(cap / emitters.length) : 0;
    let index = 0;
    for (const emitter of emitters) {
      const count = Math.max(1, Math.round(perEmitter * emitter.strength));
      for (let i = 0; i < count && index < cap; i++, index++) {
        const seedA = hashNoise(`smoke-${index}`);
        const seedB = hashNoise(`smoke-${index}`, 5);
        // Each puff runs its own loop, offset so the column is continuous.
        const life = ((t * (0.22 + seedA * 0.12) + seedB) % 1);
        const rise = life * 9 * (0.6 + emitter.strength * 0.6);
        const drift = life * 3.2;
        const scale = (0.5 + life * 2.1) * (0.6 + emitter.strength * 0.7);
        matrix.makeRotationY(seedA * 6.28);
        scaleVec.set(scale, scale * 0.82, scale);
        matrix.scale(scaleVec);
        matrix.setPosition(
          emitter.x + (seedA - 0.5) * 1.6 + drift,
          emitter.base + 0.8 + rise,
          emitter.z + (seedB - 0.5) * 1.6 + drift * 0.4,
        );
        mesh.setMatrixAt(index, matrix);
      }
    }
    for (let i = index; i < cap; i++) mesh.setMatrixAt(i, HIDDEN);
    mesh.instanceMatrix.needsUpdate = true;
  });

  return <instancedMesh ref={ref} args={[sphereGeo(0.6, 6), material, cap]} />;
}

/** Flame cones at burning buildings. */
function Flames({ cap }: { cap: number }): ReactElement {
  const ref = useRef<THREE.InstancedMesh>(null);
  const snapshot = useSnapshotRef();
  const matrix = useMemo(() => new THREE.Matrix4(), []);
  const scaleVec = useMemo(() => new THREE.Vector3(), []);
  const material = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: PALETTE.fire,
        emissive: new THREE.Color(PALETTE.fire),
        emissiveIntensity: 1.6,
        transparent: true,
        opacity: 0.92,
        flatShading: true,
      }),
    [],
  );

  useFrame(({ clock }) => {
    const snap = snapshot.current;
    const mesh = ref.current;
    if (!mesh) return;
    let index = 0;
    if (snap) {
      const t = clock.elapsedTime;
      for (const id of Object.keys(snap.buildings)) {
        const b = snap.buildings[id]!;
        if (b.fire <= 0.02) continue;
        const geo = BUILDING_GEOMETRY_BY_ID[id];
        if (!geo) continue;
        const count = Math.max(2, Math.round(b.fire * 9));
        for (let i = 0; i < count && index < cap; i++, index++) {
          const a = hashNoise(`flame-${index}`);
          const c = hashNoise(`flame-${index}`, 3);
          // Flicker in both height and lateral position.
          const flicker = 0.65 + Math.abs(Math.sin(t * (5 + a * 4) + i)) * 0.6;
          const scale = (0.5 + b.fire * 0.9) * flicker;
          matrix.makeRotationY(a * 6.28);
          scaleVec.set(scale, scale * 1.7, scale);
          matrix.scale(scaleVec);
          matrix.setPosition(
            geo.x + (a - 0.5) * geo.size[0] * 0.6,
            geo.height * (0.5 + c * 0.5),
            geo.z + (c - 0.5) * geo.size[1] * 0.6,
          );
          mesh.setMatrixAt(index, matrix);
        }
      }
    }
    for (let i = index; i < cap; i++) mesh.setMatrixAt(i, HIDDEN);
    mesh.instanceMatrix.needsUpdate = true;
  });

  return <instancedMesh ref={ref} args={[coneGeo(0.34, 1.0, 5), material, cap]} />;
}

/** Electrical sparks at faulting substations and cable chambers. */
function Sparks({ cap }: { cap: number }): ReactElement {
  const ref = useRef<THREE.InstancedMesh>(null);
  const snapshot = useSnapshotRef();
  const matrix = useMemo(() => new THREE.Matrix4(), []);
  const material = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: PALETTE.amber,
        emissive: new THREE.Color('#fff2b0'),
        emissiveIntensity: 2.4,
        flatShading: true,
      }),
    [],
  );

  useFrame(({ clock }) => {
    const snap = snapshot.current;
    const mesh = ref.current;
    if (!mesh) return;
    let index = 0;
    if (snap) {
      const t = clock.elapsedTime;
      for (const id of Object.keys(snap.buildings)) {
        const b = snap.buildings[id]!;
        if (b.sparks <= 0.02) continue;
        const geo = BUILDING_GEOMETRY_BY_ID[id];
        if (!geo) continue;
        // Sparks come in bursts, not a steady stream.
        const burst = Math.sin(t * 3 + hashNoise(id) * 10) > 0.5;
        if (!burst) continue;
        const count = Math.max(2, Math.round(b.sparks * 8));
        for (let i = 0; i < count && index < cap; i++, index++) {
          const a = hashNoise(`spark-${index}-${Math.floor(t * 3)}`);
          const c = hashNoise(`spark-${index}-${Math.floor(t * 3)}`, 3);
          const life = (t * 2.4 + a) % 1;
          const scale = (1 - life) * 0.22;
          matrix.makeRotationY(a * 6.28);
          matrix.scale(new THREE.Vector3(scale, scale, scale));
          matrix.setPosition(
            geo.x + (a - 0.5) * geo.size[0] * 0.5,
            geo.height * 0.75 + life * 2.4,
            geo.z + (c - 0.5) * geo.size[1] * 0.5,
          );
          mesh.setMatrixAt(index, matrix);
        }
      }
    }
    for (let i = index; i < cap; i++) mesh.setMatrixAt(i, HIDDEN);
    mesh.instanceMatrix.needsUpdate = true;
  });

  return <instancedMesh ref={ref} args={[boxGeo(0.16, 0.16, 0.16), material, cap]} />;
}

/* ------------------------------------------------------------------ *
 * Water: flooding and leaks
 * ------------------------------------------------------------------ */

/** Shallow flood planes over each district's low roads. */
function FloodPlanes(): ReactElement {
  const snapshot = useSnapshotRef();
  const refs = useRef<Record<string, THREE.Mesh | null>>({});
  const districts = Object.keys(DISTRICT_FOCUS) as DistrictId[];
  const materials = useMemo(() => {
    const map: Record<string, THREE.MeshStandardMaterial> = {};
    for (const id of districts) {
      map[id] = new THREE.MeshStandardMaterial({
        color: PALETTE.water,
        transparent: true,
        opacity: 0,
        roughness: 0.15,
        metalness: 0.3,
        depthWrite: false,
      });
    }
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useFrame(({ clock }) => {
    const snap = snapshot.current;
    if (!snap) return;
    for (const id of districts) {
      const mesh = refs.current[id];
      const material = materials[id];
      if (!mesh || !material) continue;
      const flooding = snap.districts[id]?.flooding ?? 0;
      const target = Math.min(0.72, flooding * 0.95);
      material.opacity += (target - material.opacity) * 0.05;
      mesh.visible = material.opacity > 0.02;
      // Depth rises with the flood level, and ripples slightly.
      mesh.position.y = 0.16 + flooding * 0.5 + Math.sin(clock.elapsedTime * 1.4) * 0.02;
    }
  });

  return (
    <group>
      {districts.map((id) => {
        const focus = DISTRICT_FOCUS[id];
        return (
          <mesh
            key={id}
            visible={false}
            ref={(el) => {
              refs.current[id] = el;
            }}
            geometry={boxGeo(focus.radius * 1.5, 0.06, focus.radius * 1.5)}
            material={materials[id]!}
            position={[focus.x, 0.18, focus.z]}
          />
        );
      })}
    </group>
  );
}

/** A burst main: a wet patch and a jet of water on the affected road. */
function Leaks(): ReactElement {
  const snapshot = useSnapshotRef();
  const groupRefs = useRef<(THREE.Group | null)[]>([]);
  const CAP = 4;

  useFrame(({ clock }) => {
    const snap = snapshot.current;
    for (let i = 0; i < CAP; i++) {
      const group = groupRefs.current[i];
      if (!group) continue;
      const marker = snap?.markers.filter((m) => m.visual === 'leak')[i];
      if (!marker) {
        group.visible = false;
        continue;
      }
      // Place at the midpoint of the affected road, or the district centre.
      let x: number;
      let z: number;
      if (marker.roadEdgeId) {
        const edge = ROAD_EDGE_BY_ID[marker.roadEdgeId];
        const a = edge ? ROAD_NODE_BY_ID[edge.from] : undefined;
        const b = edge ? ROAD_NODE_BY_ID[edge.to] : undefined;
        x = a && b ? (a.x + b.x) / 2 : DISTRICT_FOCUS[marker.districtId].x;
        z = a && b ? (a.z + b.z) / 2 : DISTRICT_FOCUS[marker.districtId].z;
      } else {
        x = DISTRICT_FOCUS[marker.districtId].x;
        z = DISTRICT_FOCUS[marker.districtId].z;
      }
      group.visible = true;
      group.position.set(x, 0, z);
      // The jet pulses.
      const jet = group.children[1] as THREE.Mesh | undefined;
      if (jet) {
        const pulse = 0.7 + Math.abs(Math.sin(clock.elapsedTime * 3.4)) * 0.6;
        jet.scale.set(1, pulse, 1);
      }
    }
  });

  const wetMaterial = mat(PALETTE.waterDeep, { roughness: 0.12, metalness: 0.3, transparent: true, opacity: 0.6 });
  const jetMaterial = mat(PALETTE.glass, { roughness: 0.1, transparent: true, opacity: 0.75 });

  return (
    <group>
      {Array.from({ length: CAP }, (_, i) => (
        <group
          key={i}
          visible={false}
          ref={(el) => {
            groupRefs.current[i] = el;
          }}
        >
          <mesh geometry={boxGeo(5.5, 0.05, 5.5)} material={wetMaterial} position={[0, 0.2, 0]} />
          <mesh geometry={coneGeo(0.55, 2.4, 7)} material={jetMaterial} position={[0, 1.3, 0]} />
        </group>
      ))}
    </group>
  );
}

/* ------------------------------------------------------------------ *
 * Weather
 * ------------------------------------------------------------------ */

/** Rain, as a falling instanced field that recycles from the top. */
function Rain({ cap }: { cap: number }): ReactElement {
  const ref = useRef<THREE.InstancedMesh>(null);
  const snapshot = useSnapshotRef();
  const matrix = useMemo(() => new THREE.Matrix4(), []);
  const material = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: '#bcd8ea',
        transparent: true,
        opacity: 0.55,
      }),
    [],
  );
  const intensity = useRef(0);

  useFrame(({ clock }) => {
    const snap = snapshot.current;
    const mesh = ref.current;
    if (!mesh || cap === 0) return;
    const wet = snap && (snap.weather === 'heavy_rain' || snap.weather === 'storm');
    const target = wet ? snap.weatherIntensity : 0;
    intensity.current += (target - intensity.current) * 0.03;
    const shown = Math.round(cap * intensity.current);
    const t = clock.elapsedTime;

    for (let i = 0; i < cap; i++) {
      if (i >= shown) {
        mesh.setMatrixAt(i, HIDDEN);
        continue;
      }
      const a = hashNoise(`rain-${i}`);
      const b = hashNoise(`rain-${i}`, 3);
      const speed = 26 + a * 12;
      const y = 30 - ((t * speed + b * 30) % 30);
      matrix.makeRotationX(0.16);
      matrix.setPosition((a - 0.5) * BASE_HALF * 2, y, (b - 0.5) * BASE_HALF * 2);
      mesh.setMatrixAt(i, matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  });

  if (cap === 0) return <group />;
  return <instancedMesh ref={ref} args={[boxGeo(0.035, 0.75, 0.035), material, cap]} />;
}

/** Storm cloud layer with occasional lightning flashes. */
function StormClouds(): ReactElement {
  const snapshot = useSnapshotRef();
  const groupRef = useRef<THREE.Group>(null);
  const flashRef = useRef<THREE.PointLight>(null);
  const material = useMemo(
    () => new THREE.MeshStandardMaterial({ color: '#6b7280', transparent: true, opacity: 0, roughness: 1, flatShading: true }),
    [],
  );

  useFrame(({ clock }) => {
    const snap = snapshot.current;
    const group = groupRef.current;
    if (!snap || !group) return;
    const stormy = snap.weather === 'storm';
    const overcast = stormy || snap.weather === 'heavy_rain';
    const target = overcast ? (stormy ? 0.62 : 0.4) : 0;
    material.opacity += (target - material.opacity) * 0.02;
    group.visible = material.opacity > 0.02;
    group.rotation.y = clock.elapsedTime * 0.006;

    if (flashRef.current) {
      // Lightning: brief, infrequent, and only during a storm.
      const strike = stormy && Math.sin(clock.elapsedTime * 0.7) > 0.994;
      flashRef.current.intensity = strike ? 9 : flashRef.current.intensity * 0.82;
    }
  });

  return (
    <group ref={groupRef} visible={false}>
      {Array.from({ length: 9 }, (_, i) => {
        const a = hashNoise(`cloud-${i}`);
        const b = hashNoise(`cloud-${i}`, 3);
        const scale = 9 + a * 9;
        return (
          <mesh
            key={i}
            geometry={sphereGeo(scale, 6)}
            material={material}
            position={[(a - 0.5) * BASE_HALF * 1.7, 30 + b * 5, (b - 0.5) * BASE_HALF * 1.7]}
            scale={[1, 0.42, 1]}
          />
        );
      })}
      <pointLight ref={flashRef} position={[0, 34, 0]} intensity={0} color="#dce8ff" distance={140} />
    </group>
  );
}

/** Pollution haze that settles over the worst-affected district. */
function PollutionHaze(): ReactElement {
  const snapshot = useSnapshotRef();
  const refs = useRef<Record<string, THREE.Mesh | null>>({});
  const districts = Object.keys(DISTRICT_FOCUS) as DistrictId[];
  const materials = useMemo(() => {
    const map: Record<string, THREE.MeshStandardMaterial> = {};
    for (const id of districts) {
      map[id] = new THREE.MeshStandardMaterial({
        color: '#b8a878',
        transparent: true,
        opacity: 0,
        depthWrite: false,
        roughness: 1,
      });
    }
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useFrame(() => {
    const snap = snapshot.current;
    if (!snap) return;
    for (const id of districts) {
      const mesh = refs.current[id];
      const material = materials[id];
      if (!mesh || !material) continue;
      const pollution = snap.districts[id]?.pollution ?? 0;
      const target = pollution > 0.45 ? (pollution - 0.45) * 0.55 : 0;
      material.opacity += (target - material.opacity) * 0.02;
      mesh.visible = material.opacity > 0.015;
    }
  });

  return (
    <group>
      {districts.map((id) => {
        const focus = DISTRICT_FOCUS[id];
        return (
          <mesh
            key={id}
            visible={false}
            ref={(el) => {
              refs.current[id] = el;
            }}
            geometry={boxGeo(focus.radius * 1.6, 7, focus.radius * 1.6)}
            material={materials[id]!}
            position={[focus.x, 6, focus.z]}
          />
        );
      })}
    </group>
  );
}

/** A warm haze during a heatwave, plus a subtle shimmer over the roads. */
function HeatHaze(): ReactElement {
  const snapshot = useSnapshotRef();
  const meshRef = useRef<THREE.Mesh>(null);
  const material = useMemo(
    () => new THREE.MeshBasicMaterial({ color: '#ffcf8a', transparent: true, opacity: 0, depthWrite: false }),
    [],
  );

  useFrame(({ clock }) => {
    const snap = snapshot.current;
    const mesh = meshRef.current;
    if (!snap || !mesh) return;
    const hot = snap.weather === 'heatwave';
    const target = hot ? 0.13 * snap.weatherIntensity : 0;
    material.opacity += (target - material.opacity) * 0.02;
    mesh.visible = material.opacity > 0.01;
    mesh.position.y = 1.2 + Math.sin(clock.elapsedTime * 0.8) * 0.1;
  });

  return (
    <mesh
      ref={meshRef}
      visible={false}
      geometry={boxGeo(BASE_HALF * 2, 2.4, BASE_HALF * 2)}
      material={material}
      position={[0, 1.2, 0]}
    />
  );
}

/** Collision debris props on the affected road. */
function CollisionProps(): ReactElement {
  const snapshot = useSnapshotRef();
  const groupRefs = useRef<(THREE.Group | null)[]>([]);
  const CAP = 3;

  useFrame(() => {
    const snap = snapshot.current;
    for (let i = 0; i < CAP; i++) {
      const group = groupRefs.current[i];
      if (!group) continue;
      const marker = snap?.markers.filter((m) => m.visual === 'collision')[i];
      if (!marker) {
        group.visible = false;
        continue;
      }
      const edge = marker.roadEdgeId ? ROAD_EDGE_BY_ID[marker.roadEdgeId] : undefined;
      const a = edge ? ROAD_NODE_BY_ID[edge.from] : undefined;
      const b = edge ? ROAD_NODE_BY_ID[edge.to] : undefined;
      const x = a && b ? (a.x + b.x) / 2 : DISTRICT_FOCUS[marker.districtId].x;
      const z = a && b ? (a.z + b.z) / 2 : DISTRICT_FOCUS[marker.districtId].z;
      group.visible = true;
      group.position.set(x, 0.2, z);
    }
  });

  return (
    <group>
      {Array.from({ length: CAP }, (_, i) => (
        <group
          key={i}
          visible={false}
          ref={(el) => {
            groupRefs.current[i] = el;
          }}
        >
          {/* Two damaged vehicles at an angle, plus cones. */}
          <mesh geometry={boxGeo(1.0, 0.6, 2.1)} material={mat('#a8443c')} position={[-0.6, 0.35, 0]} rotation={[0, 0.5, 0.08]} />
          <mesh geometry={boxGeo(1.0, 0.6, 2.1)} material={mat('#4a6f9c')} position={[0.8, 0.35, 0.9]} rotation={[0, -0.35, -0.06]} />
          {[-1.8, -0.6, 0.6, 1.8].map((offset) => (
            <mesh key={offset} geometry={coneGeo(0.2, 0.5, 5)} material={mat(PALETTE.repairOrange)} position={[offset, 0.25, -2.2]} />
          ))}
        </group>
      ))}
    </group>
  );
}

export const Effects = memo(function Effects(): ReactElement {
  const quality = useGameStore((s) => s.prefs.quality);
  const reducedMotion = useGameStore((s) => s.prefs.reducedMotion);
  const caps = capsFor(quality === 'auto' ? 'high' : quality);
  // Reduced motion keeps the informative effects but drops the busy ones.
  const rainCap = reducedMotion ? 0 : caps.rain;

  return (
    <group name="effects">
      <Smoke cap={caps.smoke} />
      <Flames cap={caps.flame} />
      <Sparks cap={caps.sparks} />
      <FloodPlanes />
      <Leaks />
      <CollisionProps />
      <Rain cap={rainCap} />
      <StormClouds />
      <PollutionHaze />
      <HeatHaze />
    </group>
  );
});
