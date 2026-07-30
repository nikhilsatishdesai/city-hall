/**
 * The diorama board.
 *
 * A thick bevelled square with earthy sides, a grass top, pavement blocks, the
 * river and its inlet, and the bridge. This is what makes the city read as a
 * model on a table rather than a floating map.
 */
import { memo, useMemo, useRef, type ReactElement } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import {
  BASE_HALF,
  BASE_THICKNESS,
  BLOCK_CENTRES,
  BRIDGE_EDGE_ID,
  GRID,
  OPEN_SPACES,
  RIVER,
  ROAD_EDGE_BY_ID,
  ROAD_NODE_BY_ID,
  ROAD_WIDTH,
} from '@/data/content/city-layout';
import { PALETTE, boxGeo, cylinderGeo, mat } from '../palette';
import { useSnapshotRef } from '../snapshot';

/** The board: soil sides, a bevelled rim and a grass top. */
function Board(): ReactElement {
  const size = BASE_HALF * 2;
  return (
    <group>
      {/* Soil block */}
      <mesh
        geometry={boxGeo(size, BASE_THICKNESS, size)}
        material={mat(PALETTE.baseSoil, { roughness: 0.95 })}
        position={[0, -BASE_THICKNESS / 2 - 0.08, 0]}
        receiveShadow
      />
      {/* Darker underside so the block reads as solid from a low angle */}
      <mesh
        geometry={boxGeo(size * 1.005, 0.5, size * 1.005)}
        material={mat(PALETTE.baseSoilDark, { roughness: 1 })}
        position={[0, -BASE_THICKNESS - 0.2, 0]}
      />
      {/* Bevelled rim just under the surface */}
      <mesh
        geometry={boxGeo(size + 0.5, 0.3, size + 0.5)}
        material={mat(PALETTE.baseRim, { roughness: 0.9 })}
        position={[0, -0.18, 0]}
      />
      {/* Grass surface */}
      <mesh
        geometry={boxGeo(size, 0.16, size)}
        material={mat(PALETTE.grass, { roughness: 0.92 })}
        position={[0, -0.02, 0]}
        receiveShadow
      />
    </group>
  );
}

/**
 * Pavement pads under each block, so buildings sit on hard standing rather than
 * directly on grass.
 */
function BlockPavements(): ReactElement {
  const spacing = (GRID[1] as number) - (GRID[0] as number);
  const pad = spacing - ROAD_WIDTH - 0.6;
  const material = mat(PALETTE.pavement, { roughness: 0.9 });
  return (
    <group>
      {BLOCK_CENTRES.map((cx) =>
        BLOCK_CENTRES.map((cz) => (
          <mesh
            key={`${cx}-${cz}`}
            geometry={boxGeo(pad, 0.12, pad)}
            material={material}
            position={[cx, 0.07, cz]}
            receiveShadow
          />
        )),
      )}
    </group>
  );
}

/** Small plazas, greens and car parks tucked into the block corners. */
function OpenSpaces(): ReactElement {
  return (
    <group>
      {OPEN_SPACES.map((space, i) => {
        const colour =
          space.kind === 'plaza'
            ? PALETTE.plaza
            : space.kind === 'green'
              ? PALETTE.grassDark
              : PALETTE.carPark;
        return (
          <group key={i}>
            <mesh
              geometry={boxGeo(space.w, 0.06, space.d)}
              material={mat(colour, { roughness: 0.9 })}
              position={[space.x, 0.15, space.z]}
            />
            {space.kind === 'car_park' &&
              [-1, 0, 1].map((s) => (
                <mesh
                  key={s}
                  geometry={boxGeo(0.08, 0.02, space.d * 0.8)}
                  material={mat(PALETTE.roadMarking)}
                  position={[space.x + s * (space.w / 4), 0.19, space.z]}
                />
              ))}
            {space.kind === 'plaza' && (
              <mesh
                geometry={cylinderGeo(0.5, 0.6, 0.5, 8)}
                material={mat(PALETTE.cream)}
                position={[space.x, 0.4, space.z]}
              />
            )}
          </group>
        );
      })}
    </group>
  );
}

/** River channel and inlet, cut into the board with a water plane. */
function River(): ReactElement {
  const waterRef = useRef<THREE.Mesh>(null);
  const inletRef = useRef<THREE.Mesh>(null);
  const bandDepth = RIVER.bandZ[1] - RIVER.bandZ[0];
  const bandCentre = (RIVER.bandZ[0] + RIVER.bandZ[1]) / 2;
  const inletWidth = RIVER.inletX[1] - RIVER.inletX[0];
  const inletDepth = RIVER.inletZ[1] - RIVER.inletZ[0];
  const inletCentreX = (RIVER.inletX[0] + RIVER.inletX[1]) / 2;
  const inletCentreZ = (RIVER.inletZ[0] + RIVER.inletZ[1]) / 2;

  const waterMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: PALETTE.water,
        roughness: 0.16,
        metalness: 0.32,
        transparent: true,
        opacity: 0.92,
      }),
    [],
  );

  // A gentle bob so the water is not dead flat.
  useFrame(({ clock }) => {
    const y = RIVER.level + Math.sin(clock.elapsedTime * 0.6) * 0.03;
    if (waterRef.current) waterRef.current.position.y = y;
    if (inletRef.current) inletRef.current.position.y = y;
  });

  const bedMaterial = mat(PALETTE.waterDeep, { roughness: 0.9 });
  const bankMaterial = mat(PALETTE.pavementDark, { roughness: 0.9 });
  // Kerbs sit proud of the water so the channel reads as a canal, not a puddle.
  const bankHeight = 0.5;
  const bankY = 0.06 + bankHeight / 2;

  return (
    <group>
      {/* Dark channel floor, replacing the grass across the water footprint. */}
      <mesh geometry={boxGeo(BASE_HALF * 2, 0.22, bandDepth)} material={bedMaterial} position={[0, 0.04, bandCentre]} />
      <mesh geometry={boxGeo(inletWidth, 0.22, inletDepth)} material={bedMaterial} position={[inletCentreX, 0.04, inletCentreZ]} />
      {/* Water surface */}
      <mesh
        ref={waterRef}
        geometry={boxGeo(BASE_HALF * 2 - 0.4, 0.08, bandDepth - 0.5)}
        material={waterMaterial}
        position={[0, RIVER.level, bandCentre]}
      />
      <mesh
        ref={inletRef}
        geometry={boxGeo(inletWidth - 0.5, 0.08, inletDepth - 0.4)}
        material={waterMaterial}
        position={[inletCentreX, RIVER.level, inletCentreZ]}
      />
      {/* Embankment walls along the main channel */}
      <mesh
        geometry={boxGeo(BASE_HALF * 2, bankHeight, 0.6)}
        material={bankMaterial}
        position={[0, bankY, RIVER.bandZ[0] - 0.3]}
      />
      <mesh
        geometry={boxGeo(BASE_HALF * 2, bankHeight, 0.6)}
        material={bankMaterial}
        position={[0, bankY, RIVER.bandZ[1] + 0.3]}
      />
      {/* Inlet walls, stopping short of the main channel so the two connect */}
      {[RIVER.inletX[0] - 0.3, RIVER.inletX[1] + 0.3].map((x, i) => (
        <mesh
          key={i}
          geometry={boxGeo(0.6, bankHeight, inletDepth - 1.2)}
          material={bankMaterial}
          position={[x, bankY, inletCentreZ - 0.6]}
        />
      ))}
      {/* Far bank: a darker green strip beyond the water. */}
      <mesh
        geometry={boxGeo(BASE_HALF * 2, 0.18, BASE_HALF - RIVER.bandZ[1])}
        material={mat(PALETTE.grassDark, { roughness: 0.95 })}
        position={[0, 0.02, (RIVER.bandZ[1] + BASE_HALF) / 2]}
      />
    </group>
  );
}

/** The bridge carries a road edge over the inlet, and can be closed by incidents. */
function Bridge(): ReactElement {
  const edge = ROAD_EDGE_BY_ID[BRIDGE_EDGE_ID];
  const deckRef = useRef<THREE.Group>(null);
  const snapshot = useSnapshotRef();
  const barrierRef = useRef<THREE.Group>(null);

  useFrame(() => {
    const snap = snapshot.current;
    if (!snap || !barrierRef.current) return;
    barrierRef.current.visible = snap.closedEdges.includes(BRIDGE_EDGE_ID);
  });

  if (!edge) return <group />;
  // The deck follows the road edge it carries, not the water, so the two always
  // line up even if the channel is retuned.
  const from = ROAD_NODE_BY_ID[edge.from]!;
  const to = ROAD_NODE_BY_ID[edge.to]!;
  const x = (from.x + to.x) / 2;
  const centreZ = (from.z + to.z) / 2;
  const span = Math.abs(to.z - from.z) + 2.4;

  return (
    <group position={[x, 0, centreZ]}>
      <group ref={deckRef}>
        {/* Deck, raised above the water surface */}
        <mesh
          geometry={boxGeo(ROAD_WIDTH + 0.9, 0.36, span)}
          material={mat(PALETTE.concrete, { roughness: 0.85 })}
          position={[0, 0.42, 0]}
          castShadow
        />
        <mesh geometry={boxGeo(ROAD_WIDTH, 0.08, span)} material={mat(PALETTE.road)} position={[0, 0.63, 0]} />
        {/* Centre line so it reads as carriageway */}
        {Array.from({ length: Math.floor(span / 3) }, (_, i) => (
          <mesh
            key={i}
            geometry={boxGeo(0.16, 0.02, 1.3)}
            material={mat(PALETTE.roadMarking)}
            position={[0, 0.68, -span / 2 + 1.5 + i * 3]}
          />
        ))}
        {/* Parapets */}
        {[-1, 1].map((s) => (
          <mesh
            key={s}
            geometry={boxGeo(0.28, 0.62, span)}
            material={mat(PALETTE.cream)}
            position={[s * (ROAD_WIDTH / 2 + 0.3), 0.85, 0]}
          />
        ))}
        {/* Piers standing in the water */}
        {[-1, 1].map((s) => (
          <mesh
            key={s}
            geometry={boxGeo(ROAD_WIDTH * 0.6, 0.5, 0.8)}
            material={mat(PALETTE.concreteDark)}
            position={[0, 0.2, s * span * 0.26]}
          />
        ))}
      </group>
      {/* Closure barriers appear when the bridge is shut. */}
      <group ref={barrierRef} visible={false}>
        {[-1, 1].map((s) => (
          <group key={s} position={[0, 0.95, s * span * 0.42]}>
            <mesh geometry={boxGeo(ROAD_WIDTH * 0.9, 0.35, 0.16)} material={mat(PALETTE.critical)} />
            <mesh geometry={boxGeo(ROAD_WIDTH * 0.9, 0.12, 0.18)} material={mat(PALETTE.white)} position={[0, 0.02, 0.01]} />
          </group>
        ))}
      </group>
    </group>
  );
}

export const Diorama = memo(function Diorama(): ReactElement {
  return (
    <group name="diorama">
      <Board />
      <BlockPavements />
      <OpenSpaces />
      <River />
      <Bridge />
    </group>
  );
});
