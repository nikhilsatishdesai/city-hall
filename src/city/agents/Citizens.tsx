/**
 * Citizens and crowds.
 *
 * Two instanced pools: individual representative citizens walking the pavements,
 * and crowd members gathered at an assembly. The crowd deliberately renders
 * peaceful assembly, tension and disorder as visually distinct states — placards
 * and a loose gathering for a lawful protest, a tighter agitated mass for
 * disorder, and police barriers only when they have actually been deployed.
 */
import { memo, useMemo, useRef, type ReactElement } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { DISTRICT_FOCUS, ROAD_NODE_BY_ID } from '@/data/content/city-layout';
import { PALETTE, boxGeo, cylinderGeo, hashNoise, mat, sphereGeo } from '../palette';
import { useSnapshotRef } from '../snapshot';
import { useGameStore } from '@/state/store';
import type { DistrictId } from '@/simulation/types';

const CITIZEN_POOL = 64;
const CROWD_POOL = 90;

const SHIRT_COLOURS = [
  '#d96f5a',
  '#5a8fd9',
  '#e0c86a',
  '#6fbf8f',
  '#b57fd0',
  '#e8e2d4',
  '#4f6f8f',
  '#cf8fa8',
];

/**
 * Instanced people. A person is two instanced meshes — a capsule-ish body and a
 * head — which is enough to read as a miniature figure at diorama scale.
 */
function usePeoplePool(): {
  bodyRef: React.RefObject<THREE.InstancedMesh>;
  headRef: React.RefObject<THREE.InstancedMesh>;
  hide: (index: number) => void;
  place: (index: number, x: number, y: number, z: number, heading: number, scale: number) => void;
  flush: () => void;
} {
  const bodyRef = useRef<THREE.InstancedMesh>(null);
  const headRef = useRef<THREE.InstancedMesh>(null);
  const matrix = useMemo(() => new THREE.Matrix4(), []);
  const hidden = useMemo(() => new THREE.Matrix4().makeScale(0, 0, 0), []);
  const scaleVec = useMemo(() => new THREE.Vector3(), []);

  const hide = (index: number): void => {
    bodyRef.current?.setMatrixAt(index, hidden);
    headRef.current?.setMatrixAt(index, hidden);
  };

  const place = (
    index: number,
    x: number,
    y: number,
    z: number,
    heading: number,
    scale: number,
  ): void => {
    matrix.makeRotationY(heading);
    scaleVec.set(scale, scale, scale);
    matrix.scale(scaleVec);
    matrix.setPosition(x, y + 0.34 * scale, z);
    bodyRef.current?.setMatrixAt(index, matrix);
    matrix.makeRotationY(heading);
    matrix.scale(scaleVec);
    matrix.setPosition(x, y + 0.78 * scale, z);
    headRef.current?.setMatrixAt(index, matrix);
  };

  const flush = (): void => {
    if (bodyRef.current) bodyRef.current.instanceMatrix.needsUpdate = true;
    if (headRef.current) headRef.current.instanceMatrix.needsUpdate = true;
  };

  return { bodyRef, headRef, hide, place, flush };
}

function PeopleMeshes({
  bodyRef,
  headRef,
  count,
  bodyColour,
}: {
  bodyRef: React.RefObject<THREE.InstancedMesh>;
  headRef: React.RefObject<THREE.InstancedMesh>;
  count: number;
  bodyColour?: string;
}): ReactElement {
  const bodyMaterial = useMemo(
    () => new THREE.MeshStandardMaterial({ color: bodyColour ?? '#ffffff', roughness: 0.8, flatShading: true }),
    [bodyColour],
  );
  return (
    <group>
      <instancedMesh ref={bodyRef} args={[cylinderGeo(0.15, 0.19, 0.66, 6), bodyMaterial, count]} castShadow />
      <instancedMesh ref={headRef} args={[sphereGeo(0.15, 6), mat('#c99a72'), count]} />
    </group>
  );
}

/* ------------------------------------------------------------------ *
 * Walking citizens
 * ------------------------------------------------------------------ */

function WalkingCitizens(): ReactElement {
  const snapshot = useSnapshotRef();
  const pool = usePeoplePool();
  const colours = useRef<THREE.Color[]>([]);

  useMemo(() => {
    colours.current = Array.from({ length: CITIZEN_POOL }, (_, i) => {
      const n = hashNoise(`citizen-${i}`);
      return new THREE.Color(SHIRT_COLOURS[Math.floor(n * SHIRT_COLOURS.length)] as string);
    });
  }, []);

  // Assign the per-instance colours once the mesh exists.
  useFrame(({ clock }) => {
    const snap = snapshot.current;
    const body = pool.bodyRef.current;
    if (!body) return;
    if (body.instanceColor === null) {
      for (let i = 0; i < CITIZEN_POOL; i++) {
        body.setColorAt(i, colours.current[i] ?? new THREE.Color('#ffffff'));
      }
      const instanceColor = body.instanceColor as THREE.InstancedBufferAttribute | null;
      if (instanceColor) instanceColor.needsUpdate = true;
    }

    if (!snap) {
      for (let i = 0; i < CITIZEN_POOL; i++) pool.hide(i);
      pool.flush();
      return;
    }

    const t = clock.elapsedTime;
    for (let i = 0; i < CITIZEN_POOL; i++) {
      const citizen = snap.citizens[i];
      if (!citizen) {
        pool.hide(i);
        continue;
      }
      const a = ROAD_NODE_BY_ID[citizen.nodeA];
      const b = ROAD_NODE_BY_ID[citizen.nodeB];
      if (!a || !b) {
        pool.hide(i);
        continue;
      }

      // Protesting and evacuating citizens are drawn by the crowd layer or move
      // fast; the rest amble between their waypoints.
      if (citizen.activity === 'protesting') {
        pool.hide(i);
        continue;
      }

      const speed =
        citizen.activity === 'evacuating'
          ? 0.09
          : citizen.activity === 'commuting'
            ? 0.045
            : citizen.activity === 'home' || citizen.activity === 'working'
              ? 0
              : 0.022;

      let progress: number;
      if (speed === 0) {
        // Idle at a doorway, with a small sway so they are not statues.
        progress = citizen.phase;
      } else {
        progress = (citizen.phase + t * speed) % 2;
        if (progress > 1) progress = 2 - progress; // walk back and forth
      }

      const x = a.x + (b.x - a.x) * progress;
      const z = a.z + (b.z - a.z) * progress;
      // Offset onto the pavement rather than the carriageway.
      const perpX = -(b.z - a.z);
      const perpZ = b.x - a.x;
      const len = Math.hypot(perpX, perpZ) || 1;
      const side = citizen.phase > 0.5 ? 1 : -1;
      const offset = 3.1 * side;
      const px = x + (perpX / len) * offset;
      const pz = z + (perpZ / len) * offset;

      const heading = Math.atan2(b.x - a.x, b.z - a.z);
      // A gentle bob conveys walking without a skeletal animation.
      const bob = speed > 0 ? Math.abs(Math.sin(t * 6 + citizen.phase * 9)) * 0.05 : 0;
      // Unhappy citizens are drawn slightly hunched (smaller).
      const scale = citizen.mood < 35 ? 0.86 : 1;
      pool.place(i, px, 0.2 + bob, pz, heading, scale);
    }
    pool.flush();
  });

  return <PeopleMeshes bodyRef={pool.bodyRef} headRef={pool.headRef} count={CITIZEN_POOL} />;
}

/* ------------------------------------------------------------------ *
 * Crowds
 * ------------------------------------------------------------------ */

/** Placards carried at a lawful assembly. Hidden entirely during disorder. */
function Placards({ count }: { count: number }): ReactElement {
  const ref = useRef<THREE.InstancedMesh>(null);
  const poleRef = useRef<THREE.InstancedMesh>(null);
  const snapshot = useSnapshotRef();
  const matrix = useMemo(() => new THREE.Matrix4(), []);
  const hidden = useMemo(() => new THREE.Matrix4().makeScale(0, 0, 0), []);

  useFrame(({ clock }) => {
    const snap = snapshot.current;
    const mesh = ref.current;
    const pole = poleRef.current;
    if (!mesh || !pole) return;
    const crowd = snap?.crowds.find((c) => c.mood !== 'disorderly');
    if (!crowd) {
      for (let i = 0; i < count; i++) {
        mesh.setMatrixAt(i, hidden);
        pole.setMatrixAt(i, hidden);
      }
      mesh.instanceMatrix.needsUpdate = true;
      pole.instanceMatrix.needsUpdate = true;
      return;
    }
    const focus = DISTRICT_FOCUS[crowd.districtId];
    const t = clock.elapsedTime;
    const shown = Math.min(count, Math.round(crowd.size / 26));
    for (let i = 0; i < count; i++) {
      if (i >= shown) {
        mesh.setMatrixAt(i, hidden);
        pole.setMatrixAt(i, hidden);
        continue;
      }
      const a = hashNoise(`placard-${i}`);
      const b = hashNoise(`placard-${i}`, 3);
      const radius = 3 + a * 7;
      const angle = b * Math.PI * 2;
      const x = focus.x + Math.cos(angle) * radius;
      const z = focus.z + Math.sin(angle) * radius;
      // Placards sway as they are held up.
      const sway = Math.sin(t * 1.6 + i) * 0.12;
      matrix.makeRotationY(angle + sway);
      matrix.setPosition(x, 1.9, z);
      mesh.setMatrixAt(i, matrix);
      matrix.makeRotationY(angle);
      matrix.setPosition(x, 1.35, z);
      pole.setMatrixAt(i, matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    pole.instanceMatrix.needsUpdate = true;
  });

  return (
    <group>
      <instancedMesh ref={poleRef} args={[cylinderGeo(0.03, 0.03, 1.1, 4), mat(PALETTE.trunk), count]} />
      <instancedMesh ref={ref} args={[boxGeo(0.7, 0.5, 0.04), mat(PALETTE.cream), count]} />
    </group>
  );
}

/** Police perimeter barriers, shown only when police have deployed them. */
function Perimeter(): ReactElement {
  const ref = useRef<THREE.InstancedMesh>(null);
  const snapshot = useSnapshotRef();
  const COUNT = 24;
  const matrix = useMemo(() => new THREE.Matrix4(), []);
  const hidden = useMemo(() => new THREE.Matrix4().makeScale(0, 0, 0), []);

  useFrame(() => {
    const snap = snapshot.current;
    const mesh = ref.current;
    if (!mesh) return;
    const crowd = snap?.crowds.find((c) => c.barriers);
    if (!crowd) {
      for (let i = 0; i < COUNT; i++) mesh.setMatrixAt(i, hidden);
      mesh.instanceMatrix.needsUpdate = true;
      return;
    }
    const focus = DISTRICT_FOCUS[crowd.districtId];
    const radius = 11;
    for (let i = 0; i < COUNT; i++) {
      const angle = (i / COUNT) * Math.PI * 2;
      const x = focus.x + Math.cos(angle) * radius;
      const z = focus.z + Math.sin(angle) * radius;
      matrix.makeRotationY(-angle);
      matrix.setPosition(x, 0.55, z);
      mesh.setMatrixAt(i, matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  });

  return <instancedMesh ref={ref} args={[boxGeo(1.5, 0.7, 0.12), mat(PALETTE.policeBlue), COUNT]} />;
}

function CrowdMembers(): ReactElement {
  const snapshot = useSnapshotRef();
  const pool = usePeoplePool();
  const bodyColour = useRef(new THREE.Color(PALETTE.cream));

  useFrame(({ clock }) => {
    const snap = snapshot.current;
    const body = pool.bodyRef.current;
    if (!body) return;
    const crowd = snap?.crowds[0];
    if (!crowd) {
      for (let i = 0; i < CROWD_POOL; i++) pool.hide(i);
      pool.flush();
      return;
    }

    const focus = DISTRICT_FOCUS[crowd.districtId];
    const t = clock.elapsedTime;
    const shown = Math.min(CROWD_POOL, Math.round(crowd.size / 6));
    // Disorder packs the crowd tighter and makes it move more.
    const disorderly = crowd.mood === 'disorderly';
    const tense = crowd.mood === 'tense';
    const spread = disorderly ? 7 : tense ? 9 : 11;
    const agitation = disorderly ? 0.55 : tense ? 0.22 : 0.07;

    // The crowd's colour conveys mood alongside its density and motion, so the
    // cue is never colour alone.
    const target = disorderly ? PALETTE.critical : tense ? PALETTE.warning : PALETTE.teal;
    bodyColour.current.lerp(new THREE.Color(target), 0.04);
    const material = body.material as THREE.MeshStandardMaterial;
    material.color.copy(bodyColour.current);

    for (let i = 0; i < CROWD_POOL; i++) {
      if (i >= shown) {
        pool.hide(i);
        continue;
      }
      const a = hashNoise(`crowd-${i}`);
      const b = hashNoise(`crowd-${i}`, 7);
      const radius = 2 + a * spread;
      const angle = b * Math.PI * 2 + (disorderly ? Math.sin(t * 0.7 + i) * 0.25 : 0);
      const jitterX = Math.sin(t * (1.4 + a * 2) + i) * agitation;
      const jitterZ = Math.cos(t * (1.2 + b * 2) + i * 1.7) * agitation;
      const x = focus.x + Math.cos(angle) * radius + jitterX;
      const z = focus.z + Math.sin(angle) * radius + jitterZ;
      // Chanting bob for a peaceful crowd, sharper motion for disorder.
      const bob = Math.abs(Math.sin(t * (disorderly ? 7 : 2.4) + i)) * (disorderly ? 0.14 : 0.05);
      pool.place(i, x, 0.2 + bob, z, angle + Math.PI, 1);
    }
    pool.flush();
  });

  return <PeopleMeshes bodyRef={pool.bodyRef} headRef={pool.headRef} count={CROWD_POOL} bodyColour={PALETTE.teal} />;
}

/** A cluster of press outside City Hall when governance is under pressure. */
function PressPack(): ReactElement {
  const snapshot = useSnapshotRef();
  const groupRef = useRef<THREE.Group>(null);

  useFrame(({ clock }) => {
    const snap = snapshot.current;
    const group = groupRef.current;
    if (!snap || !group) return;
    // Press turn up for governance incidents.
    const governance = snap.markers.some(
      (m) => m.visual === 'investigation' || m.visual === 'governance',
    );
    group.visible = governance;
    if (governance) group.rotation.y = Math.sin(clock.elapsedTime * 0.3) * 0.1;
  });

  const focus = DISTRICT_FOCUS.civic_centre;
  return (
    <group ref={groupRef} visible={false} position={[focus.x - 6, 0, focus.z + 7]}>
      {[0, 1, 2, 3].map((i) => {
        const n = hashNoise(`press-${i}`);
        return (
          <group key={i} position={[(n - 0.5) * 3.4, 0.2, (hashNoise(`press-${i}`, 2) - 0.5) * 2.4]}>
            <mesh geometry={cylinderGeo(0.15, 0.19, 0.66, 6)} material={mat('#3b3f46')} position={[0, 0.33, 0]} />
            <mesh geometry={sphereGeo(0.15, 6)} material={mat('#c99a72')} position={[0, 0.78, 0]} />
            {/* Camera on a shoulder */}
            <mesh geometry={boxGeo(0.26, 0.2, 0.34)} material={mat('#22252a')} position={[0.2, 0.9, 0.1]} />
          </group>
        );
      })}
    </group>
  );
}

/** Investigation markers: an evidence tent with a police tape ring. */
function InvestigationMarkers(): ReactElement {
  const snapshot = useSnapshotRef();
  const refs = useRef<Record<string, THREE.Group | null>>({});
  const districts = Object.keys(DISTRICT_FOCUS) as DistrictId[];

  useFrame(() => {
    const snap = snapshot.current;
    if (!snap) return;
    for (const id of districts) {
      const group = refs.current[id];
      if (group) group.visible = snap.investigations.includes(id);
    }
  });

  return (
    <group>
      {districts.map((id) => {
        const focus = DISTRICT_FOCUS[id];
        return (
          <group
            key={id}
            visible={false}
            position={[focus.x + 4, 0.2, focus.z - 4]}
            ref={(el) => {
              refs.current[id] = el;
            }}
          >
            {/* Evidence tent */}
            <mesh geometry={boxGeo(2.2, 1.5, 2.2)} material={mat(PALETTE.white, { transparent: true, opacity: 0.85 })} position={[0, 0.75, 0]} />
            <mesh geometry={boxGeo(2.4, 0.12, 2.4)} material={mat(PALETTE.policeBlue)} position={[0, 1.5, 0]} />
            {/* Tape posts */}
            {[0, 1, 2, 3].map((i) => {
              const angle = (i / 4) * Math.PI * 2;
              return (
                <group key={i} position={[Math.cos(angle) * 2.6, 0, Math.sin(angle) * 2.6]}>
                  <mesh geometry={cylinderGeo(0.04, 0.04, 1, 4)} material={mat(PALETTE.concreteDark)} position={[0, 0.5, 0]} />
                </group>
              );
            })}
            <mesh
              geometry={new THREE.TorusGeometry(2.6, 0.045, 4, 24)}
              material={mat(PALETTE.warning)}
              position={[0, 0.9, 0]}
              rotation={[Math.PI / 2, 0, 0]}
            />
          </group>
        );
      })}
    </group>
  );
}

/** Temporary clinic tents, shown while a field clinic is open. */
function ClinicTents(): ReactElement {
  const snapshot = useSnapshotRef();
  const groupRef = useRef<THREE.Group>(null);

  useFrame(() => {
    const snap = snapshot.current;
    if (snap && groupRef.current) groupRef.current.visible = snap.tempClinic;
  });

  const focus = DISTRICT_FOCUS.civic_centre;
  return (
    <group ref={groupRef} visible={false} position={[focus.x - 8, 0.2, focus.z - 8]}>
      {[0, 1].map((i) => (
        <group key={i} position={[i * 3.4, 0, 0]}>
          <mesh geometry={boxGeo(2.8, 1.3, 2.2)} material={mat(PALETTE.white)} position={[0, 0.65, 0]} />
          <mesh
            geometry={new THREE.CylinderGeometry(1.6, 1.6, 2.3, 8, 1, false, 0, Math.PI)}
            material={mat(PALETTE.white)}
            position={[0, 1.3, 0]}
            rotation={[Math.PI / 2, 0, Math.PI / 2]}
            scale={[1, 1, 0.9]}
          />
          <mesh geometry={boxGeo(0.7, 0.18, 0.06)} material={mat(PALETTE.critical)} position={[0, 1.5, 1.15]} />
          <mesh geometry={boxGeo(0.18, 0.7, 0.06)} material={mat(PALETTE.critical)} position={[0, 1.5, 1.15]} />
        </group>
      ))}
    </group>
  );
}

export const Citizens = memo(function Citizens(): ReactElement {
  const quality = useGameStore((s) => s.prefs.quality);
  return (
    <group name="citizens">
      {quality !== 'low' && <WalkingCitizens />}
      <CrowdMembers />
      <Placards count={14} />
      <Perimeter />
      <PressPack />
      <InvestigationMarkers />
      <ClinicTents />
    </group>
  );
});
