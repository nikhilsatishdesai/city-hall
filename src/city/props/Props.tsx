/**
 * Street props.
 *
 * Trees, lamp posts, benches and bins are placed deterministically from the road
 * graph rather than authored one by one, and drawn with instanced meshes so the
 * hundreds of them cost a handful of draw calls. Lamp heads dim with the grid,
 * which is the street-level cue for a blackout.
 */
import { memo, useLayoutEffect, useMemo, useRef, type ReactElement } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import {
  BASE_HALF,
  PAVEMENT_WIDTH,
  RIVER,
  ROAD_EDGES,
  ROAD_NODE_BY_ID,
  ROAD_WIDTH,
  districtAt,
} from '@/data/content/city-layout';
import { PALETTE, coneGeo, cylinderGeo, hashNoise, mat } from '../palette';
import { useSnapshotRef } from '../snapshot';
import type { DistrictId } from '@/simulation/types';

interface Placement {
  x: number;
  z: number;
  scale: number;
  rotation: number;
  district: DistrictId;
}

/** True when a point sits in the river, its inlet, or on their embankments. */
function inWater(x: number, z: number): boolean {
  const inBand = z > RIVER.bandZ[0] - 1.2 && z < RIVER.bandZ[1] + 1.2;
  const inInlet =
    x > RIVER.inletX[0] - 1.2 &&
    x < RIVER.inletX[1] + 1.2 &&
    z > RIVER.inletZ[0] - 1.2 &&
    z < RIVER.inletZ[1] + 1.2;
  return inBand || inInlet;
}

/**
 * A band of planting in the margin between the outer road and the board edge, so
 * the diorama reads as a city on a landscaped plot rather than a grid floating on
 * a green square.
 */
function buildPerimeterPlanting(): Placement[] {
  const out: Placement[] = [];
  const inner = 30; // outermost road line
  const outer = BASE_HALF - 1.6;
  for (let i = 0; i < 150; i++) {
    const a = hashNoise(`perimeter-${i}`);
    const b = hashNoise(`perimeter-${i}`, 11);
    const c = hashNoise(`perimeter-${i}`, 23);
    // Pick a side, then a position in the margin on that side.
    const side = Math.floor(c * 4);
    const along = (a - 0.5) * 2 * outer;
    const depth = inner + 1.6 + b * (outer - inner - 1.6);
    let x: number;
    let z: number;
    if (side === 0) {
      x = along;
      z = -depth;
    } else if (side === 1) {
      x = along;
      z = depth;
    } else if (side === 2) {
      x = -depth;
      z = along;
    } else {
      x = depth;
      z = along;
    }
    if (Math.abs(x) > outer || Math.abs(z) > outer) continue;
    if (inWater(x, z)) continue;
    out.push({ x, z, scale: 0.75 + a * 1.1, rotation: b * Math.PI * 2, district: districtAt(x, z) });
  }
  return out;
}

/** Street trees and lamps along every road edge, at deterministic offsets. */
function buildStreetPlacements(): { trees: Placement[]; lamps: Placement[]; benches: Placement[] } {
  const trees: Placement[] = [];
  const lamps: Placement[] = [];
  const benches: Placement[] = [];
  const offset = ROAD_WIDTH / 2 + PAVEMENT_WIDTH + 0.5;

  for (const edge of ROAD_EDGES) {
    const a = ROAD_NODE_BY_ID[edge.from]!;
    const b = ROAD_NODE_BY_ID[edge.to]!;
    const horizontal = Math.abs(b.x - a.x) > Math.abs(b.z - a.z);
    const steps = Math.max(2, Math.floor(edge.length / 6));
    for (let i = 0; i < steps; i++) {
      const t = (i + 0.5) / steps;
      const px = a.x + (b.x - a.x) * t;
      const pz = a.z + (b.z - a.z) * t;
      for (const side of [-1, 1] as const) {
        const x = horizontal ? px : px + side * offset;
        const z = horizontal ? pz + side * offset : pz;
        if (Math.abs(x) > BASE_HALF - 1 || Math.abs(z) > BASE_HALF - 1) continue;
        if (inWater(x, z)) continue;
        const n = hashNoise(`${edge.id}-${i}-${side}`);
        const district = districtAt(x, z);
        if (n < 0.42) {
          trees.push({ x, z, scale: 0.7 + n * 0.9, rotation: n * Math.PI * 2, district });
        } else if (n < 0.68) {
          lamps.push({ x, z, scale: 1, rotation: horizontal ? 0 : Math.PI / 2, district });
        } else if (n < 0.75) {
          benches.push({ x, z, scale: 1, rotation: horizontal ? 0 : Math.PI / 2, district });
        }
      }
    }
  }
  return { trees, lamps, benches };
}

/** Instanced conical trees with a trunk. */
function Trees({ placements }: { placements: Placement[] }): ReactElement {
  const canopyRef = useRef<THREE.InstancedMesh>(null);
  const canopyTopRef = useRef<THREE.InstancedMesh>(null);
  const trunkRef = useRef<THREE.InstancedMesh>(null);

  useLayoutEffect(() => {
    const matrix = new THREE.Matrix4();
    const colour = new THREE.Color();
    placements.forEach((p, i) => {
      const s = p.scale;
      matrix.makeRotationY(p.rotation);
      matrix.scale(new THREE.Vector3(s, s, s));
      matrix.setPosition(p.x, 1.95 * s, p.z);
      canopyRef.current?.setMatrixAt(i, matrix);
      // Vary the canopy colour a little so the planting is not uniform.
      const n = hashNoise(`${p.x}-${p.z}`, 3);
      colour.set(n > 0.6 ? PALETTE.treeCanopyLight : n > 0.3 ? PALETTE.treeCanopy : PALETTE.treeCanopyDark);
      canopyRef.current?.setColorAt(i, colour);

      matrix.makeRotationY(p.rotation);
      matrix.scale(new THREE.Vector3(s, s, s));
      matrix.setPosition(p.x, 2.75 * s, p.z);
      canopyTopRef.current?.setMatrixAt(i, matrix);

      matrix.makeRotationY(0);
      matrix.scale(new THREE.Vector3(s, s, s));
      matrix.setPosition(p.x, 0.55 * s, p.z);
      trunkRef.current?.setMatrixAt(i, matrix);
    });
    if (canopyRef.current) {
      canopyRef.current.instanceMatrix.needsUpdate = true;
      if (canopyRef.current.instanceColor) canopyRef.current.instanceColor.needsUpdate = true;
    }
    if (canopyTopRef.current) canopyTopRef.current.instanceMatrix.needsUpdate = true;
    if (trunkRef.current) trunkRef.current.instanceMatrix.needsUpdate = true;
  }, [placements]);

  if (placements.length === 0) return <group />;
  return (
    <group>
      <instancedMesh ref={trunkRef} args={[cylinderGeo(0.11, 0.15, 1.1, 6), mat(PALETTE.trunk), placements.length]} castShadow />
      <instancedMesh ref={canopyRef} args={[coneGeo(0.9, 1.9, 7), mat(PALETTE.treeCanopy), placements.length]} castShadow />
      <instancedMesh ref={canopyTopRef} args={[coneGeo(0.62, 1.2, 7), mat(PALETTE.treeCanopyDark), placements.length]} />
    </group>
  );
}

/**
 * Instanced lamp posts. The heads share one emissive material whose intensity
 * is driven by the darkest district value, so a blackout visibly puts the
 * street lights out.
 */
function Lamps({ placements }: { placements: Placement[] }): ReactElement {
  const postRef = useRef<THREE.InstancedMesh>(null);
  const headRef = useRef<THREE.InstancedMesh>(null);
  const snapshot = useSnapshotRef();

  const headMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: PALETTE.amber,
        emissive: new THREE.Color(PALETTE.amber),
        emissiveIntensity: 0,
        roughness: 0.4,
      }),
    [],
  );

  useLayoutEffect(() => {
    const matrix = new THREE.Matrix4();
    placements.forEach((p, i) => {
      matrix.makeRotationY(p.rotation);
      matrix.setPosition(p.x, 1.7, p.z);
      postRef.current?.setMatrixAt(i, matrix);
      matrix.makeRotationY(p.rotation);
      matrix.setPosition(p.x, 3.45, p.z);
      headRef.current?.setMatrixAt(i, matrix);
    });
    if (postRef.current) postRef.current.instanceMatrix.needsUpdate = true;
    if (headRef.current) headRef.current.instanceMatrix.needsUpdate = true;
  }, [placements]);

  useFrame(() => {
    const snap = snapshot.current;
    if (!snap) return;
    // Night brings them on; district darkness takes them off again.
    const night = 1 - snap.daylight;
    let darkness = 0;
    for (const id of Object.keys(snap.districts) as DistrictId[]) {
      darkness = Math.max(darkness, snap.districts[id]!.outage);
    }
    const target = night * (1 - darkness * 0.9) * 1.5;
    headMaterial.emissiveIntensity += (target - headMaterial.emissiveIntensity) * 0.08;
  });

  if (placements.length === 0) return <group />;
  return (
    <group>
      <instancedMesh ref={postRef} args={[cylinderGeo(0.06, 0.08, 3.4, 6), mat(PALETTE.roadDark), placements.length]} />
      <instancedMesh ref={headRef} args={[cylinderGeo(0.16, 0.1, 0.22, 8), headMaterial, placements.length]} />
    </group>
  );
}

/** Instanced benches and bins. */
function StreetFurniture({ placements }: { placements: Placement[] }): ReactElement {
  const seatRef = useRef<THREE.InstancedMesh>(null);
  const binRef = useRef<THREE.InstancedMesh>(null);
  const binMaterial = useMemo(
    () => new THREE.MeshStandardMaterial({ color: PALETTE.tealDeep, roughness: 0.7, flatShading: true }),
    [],
  );
  const snapshot = useSnapshotRef();

  useLayoutEffect(() => {
    const matrix = new THREE.Matrix4();
    placements.forEach((p, i) => {
      matrix.makeRotationY(p.rotation);
      matrix.setPosition(p.x, 0.4, p.z);
      seatRef.current?.setMatrixAt(i, matrix);
      matrix.makeRotationY(0);
      matrix.setPosition(p.x + 1.1, 0.36, p.z);
      binRef.current?.setMatrixAt(i, matrix);
    });
    if (seatRef.current) seatRef.current.instanceMatrix.needsUpdate = true;
    if (binRef.current) binRef.current.instanceMatrix.needsUpdate = true;
  }, [placements]);

  // Bins turn a grubby colour when waste collection is failing.
  useFrame(() => {
    const snap = snapshot.current;
    if (!snap) return;
    let waste = 0;
    for (const id of Object.keys(snap.districts) as DistrictId[]) {
      waste = Math.max(waste, snap.districts[id]!.waste);
    }
    binMaterial.color.lerp(new THREE.Color(waste > 0.5 ? '#7d6f4a' : PALETTE.tealDeep), 0.03);
  });

  if (placements.length === 0) return <group />;
  const seatGeo = new THREE.BoxGeometry(1.2, 0.12, 0.4);
  return (
    <group>
      <instancedMesh ref={seatRef} args={[seatGeo, mat(PALETTE.trunk), placements.length]} />
      <instancedMesh ref={binRef} args={[cylinderGeo(0.16, 0.14, 0.6, 6), binMaterial, placements.length]} />
    </group>
  );
}

/**
 * Rubbish sacks that pile up in a district when collection fails. Capped and
 * pooled: the instance count stays fixed and unused ones are scaled to zero.
 */
function WastePiles(): ReactElement {
  const ref = useRef<THREE.InstancedMesh>(null);
  const snapshot = useSnapshotRef();
  const COUNT = 60;

  const slots = useMemo(() => {
    // Fixed candidate positions across the pavements, assigned per district.
    const out: Placement[] = [];
    for (const edge of ROAD_EDGES) {
      const a = ROAD_NODE_BY_ID[edge.from]!;
      const b = ROAD_NODE_BY_ID[edge.to]!;
      const horizontal = Math.abs(b.x - a.x) > Math.abs(b.z - a.z);
      const t = 0.35;
      const px = a.x + (b.x - a.x) * t;
      const pz = a.z + (b.z - a.z) * t;
      const off = ROAD_WIDTH / 2 + PAVEMENT_WIDTH * 0.6;
      const x = horizontal ? px : px + off;
      const z = horizontal ? pz + off : pz;
      if (inWater(x, z)) continue;
      out.push({ x, z, scale: 1, rotation: hashNoise(edge.id) * 6.28, district: districtAt(x, z) });
      if (out.length >= COUNT) break;
    }
    return out;
  }, []);

  useFrame(() => {
    const snap = snapshot.current;
    const mesh = ref.current;
    if (!snap || !mesh) return;
    const matrix = new THREE.Matrix4();
    for (let i = 0; i < COUNT; i++) {
      const slot = slots[i];
      if (!slot) {
        matrix.makeScale(0, 0, 0);
        mesh.setMatrixAt(i, matrix);
        continue;
      }
      const waste = snap.districts[slot.district]?.waste ?? 0;
      // Only show a sack once the district is genuinely accumulating waste.
      const visible = waste > 0.34 + (i % 5) * 0.11;
      const s = visible ? 0.8 + waste * 0.5 : 0;
      matrix.makeRotationY(slot.rotation);
      matrix.scale(new THREE.Vector3(s, s, s));
      matrix.setPosition(slot.x, 0.28 * s, slot.z);
      mesh.setMatrixAt(i, matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh
      ref={ref}
      args={[new THREE.DodecahedronGeometry(0.34, 0), mat('#4a4a44', { roughness: 0.95 }), COUNT]}
    />
  );
}

export const Props = memo(function Props(): ReactElement {
  const { trees, lamps, benches } = useMemo(buildStreetPlacements, []);
  const perimeter = useMemo(buildPerimeterPlanting, []);
  // Street trees and perimeter planting share one instanced mesh.
  const allTrees = useMemo(() => [...trees, ...perimeter], [trees, perimeter]);
  return (
    <group name="props">
      <Trees placements={allTrees} />
      <Lamps placements={lamps} />
      <StreetFurniture placements={benches} />
      <WastePiles />
    </group>
  );
});
