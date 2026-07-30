/**
 * Procedural low-poly building models.
 *
 * Every landmark is authored in code rather than loaded as an asset, per the
 * brief. Each generator takes a footprint and height and returns a group of
 * boxes, cylinders and cones with readable silhouettes. Materials come from the
 * shared cache so the whole city stays within a small material count.
 */
import { Fragment, type ReactElement } from 'react';
import { PALETTE, boxGeo, coneGeo, cylinderGeo, glassMat, hashNoise, mat, sphereGeo } from '../palette';
import type { BuildingModel } from '@/data/content/city-layout';

export interface ModelProps {
  /** Footprint width (x) and depth (z). */
  w: number;
  d: number;
  /** Target height. */
  h: number;
  /** Stable id used for deterministic variation. */
  seed: string;
  /** 0..1 how lit the windows are. */
  light: number;
  /** True when shutters should be down. */
  shuttered: boolean;
}

/* ------------------------------------------------------------------ *
 * Shared sub-parts
 * ------------------------------------------------------------------ */

/** A band of windows around a storey. Cheap: four thin boxes, not per-window. */
function WindowBand({
  w,
  d,
  y,
  height,
  light,
  colour = PALETTE.tealGlass,
}: {
  w: number;
  d: number;
  y: number;
  height: number;
  light: number;
  colour?: string;
}): ReactElement {
  const material = mat(colour, {
    roughness: 0.24,
    metalness: 0.1,
    emissive: PALETTE.amber,
    emissiveIntensity: light * 0.9,
  });
  const inset = 0.06;
  return (
    <group position={[0, y, 0]}>
      <mesh geometry={boxGeo(w * 0.86, height, inset)} material={material} position={[0, 0, d / 2]} />
      <mesh geometry={boxGeo(w * 0.86, height, inset)} material={material} position={[0, 0, -d / 2]} />
      <mesh geometry={boxGeo(inset, height, d * 0.86)} material={material} position={[w / 2, 0, 0]} />
      <mesh geometry={boxGeo(inset, height, d * 0.86)} material={material} position={[-w / 2, 0, 0]} />
    </group>
  );
}

/** Stacked storeys with window bands between them. */
function Storeys({
  w,
  d,
  h,
  storeyHeight = 2.6,
  wall,
  light,
  glassColour,
}: {
  w: number;
  d: number;
  h: number;
  storeyHeight?: number;
  wall: string;
  light: number;
  glassColour?: string;
}): ReactElement {
  const count = Math.max(1, Math.round(h / storeyHeight));
  const actual = h / count;
  const wallMat = mat(wall);
  return (
    <group>
      {Array.from({ length: count }, (_, i) => {
        const y = actual * (i + 0.5);
        return (
          <Fragment key={i}>
            <mesh geometry={boxGeo(w, actual * 0.62, d)} material={wallMat} position={[0, y - actual * 0.18, 0]} />
            <WindowBand
              w={w}
              d={d}
              y={y + actual * 0.22}
              height={actual * 0.3}
              light={light}
              colour={glassColour}
            />
          </Fragment>
        );
      })}
    </group>
  );
}

/** A flat roof with a parapet and a couple of plant boxes. */
function FlatRoof({ w, d, y, seed }: { w: number; d: number; y: number; seed: string }): ReactElement {
  const parapet = mat(PALETTE.concrete);
  const plant = mat(PALETTE.concreteDark);
  const n = hashNoise(seed, 7);
  return (
    <group position={[0, y, 0]}>
      <mesh geometry={boxGeo(w, 0.18, d)} material={parapet} />
      <mesh geometry={boxGeo(w, 0.36, 0.16)} material={parapet} position={[0, 0.18, d / 2 - 0.08]} />
      <mesh geometry={boxGeo(w, 0.36, 0.16)} material={parapet} position={[0, 0.18, -d / 2 + 0.08]} />
      <mesh geometry={boxGeo(0.16, 0.36, d)} material={parapet} position={[w / 2 - 0.08, 0.18, 0]} />
      <mesh geometry={boxGeo(0.16, 0.36, d)} material={parapet} position={[-w / 2 + 0.08, 0.18, 0]} />
      <mesh
        geometry={boxGeo(w * 0.22, 0.5, d * 0.24)}
        material={plant}
        position={[w * (n - 0.5) * 0.4, 0.34, d * 0.18]}
      />
      <mesh
        geometry={cylinderGeo(0.18, 0.18, 0.6, 6)}
        material={plant}
        position={[-w * 0.24, 0.4, -d * 0.2]}
      />
    </group>
  );
}

/** A pitched roof made from two slanted slabs. */
function PitchedRoof({
  w,
  d,
  y,
  colour,
  pitch = 0.42,
}: {
  w: number;
  d: number;
  y: number;
  colour: string;
  pitch?: number;
}): ReactElement {
  const height = d * pitch;
  const slabLength = Math.hypot(d / 2, height);
  const angle = Math.atan2(height, d / 2);
  const material = mat(colour);
  return (
    <group position={[0, y, 0]}>
      <mesh
        geometry={boxGeo(w + 0.3, 0.16, slabLength)}
        material={material}
        position={[0, height / 2, d / 4]}
        rotation={[-angle, 0, 0]}
      />
      <mesh
        geometry={boxGeo(w + 0.3, 0.16, slabLength)}
        material={material}
        position={[0, height / 2, -d / 4]}
        rotation={[angle, 0, 0]}
      />
      {/* Gable ends close the roof off so it reads as solid. */}
      <mesh geometry={boxGeo(0.14, height, d)} material={material} position={[w / 2, height / 2, 0]} />
      <mesh geometry={boxGeo(0.14, height, d)} material={material} position={[-w / 2, height / 2, 0]} />
    </group>
  );
}

/** Classical colonnade for civic buildings. */
function Colonnade({
  w,
  y,
  height,
  z,
  count = 6,
}: {
  w: number;
  y: number;
  height: number;
  z: number;
  count?: number;
}): ReactElement {
  const columnMat = mat(PALETTE.cream);
  const spacing = (w * 0.82) / (count - 1);
  return (
    <group position={[0, y, z]}>
      {Array.from({ length: count }, (_, i) => (
        <mesh
          key={i}
          geometry={cylinderGeo(0.19, 0.21, height, 8)}
          material={columnMat}
          position={[-w * 0.41 + i * spacing, height / 2, 0]}
        />
      ))}
      <mesh geometry={boxGeo(w * 0.94, 0.3, 0.7)} material={columnMat} position={[0, height + 0.15, 0]} />
    </group>
  );
}

/** Awnings for shopfronts. */
function Awnings({ w, d, y, colour }: { w: number; d: number; y: number; colour: string }): ReactElement {
  const material = mat(colour);
  const count = 4;
  const spacing = (w * 0.8) / count;
  return (
    <group position={[0, y, d / 2 + 0.4]}>
      {Array.from({ length: count }, (_, i) => (
        <mesh
          key={i}
          geometry={boxGeo(spacing * 0.82, 0.1, 0.9)}
          material={material}
          position={[-w * 0.4 + spacing * (i + 0.5), 0, 0]}
          rotation={[0.28, 0, 0]}
        />
      ))}
    </group>
  );
}

/** Roof-top plant: vents, aircon and a small stair box. */
function RoofPlant({ w, d, y, seed }: { w: number; d: number; y: number; seed: string }): ReactElement {
  const material = mat(PALETTE.concreteDark, { metalness: 0.2, roughness: 0.6 });
  const a = hashNoise(seed, 11);
  const b = hashNoise(seed, 13);
  return (
    <group position={[0, y, 0]}>
      <mesh geometry={boxGeo(w * 0.26, 0.7, d * 0.22)} material={material} position={[w * (a - 0.5) * 0.5, 0.35, d * (b - 0.5) * 0.5]} />
      <mesh geometry={boxGeo(w * 0.16, 1.1, d * 0.16)} material={material} position={[-w * 0.28, 0.55, -d * 0.24]} />
      <mesh geometry={cylinderGeo(0.14, 0.14, 0.9, 6)} material={material} position={[w * 0.3, 0.45, d * 0.24]} />
    </group>
  );
}

function Shutters({ w, d, y }: { w: number; d: number; y: number }): ReactElement {
  const material = mat(PALETTE.concreteDark, { roughness: 0.9 });
  return (
    <group position={[0, y, 0]}>
      <mesh geometry={boxGeo(w * 0.9, 1.5, 0.14)} material={material} position={[0, 0, d / 2 + 0.05]} />
      <mesh geometry={boxGeo(w * 0.9, 1.5, 0.14)} material={material} position={[0, 0, -d / 2 - 0.05]} />
    </group>
  );
}

/* ------------------------------------------------------------------ *
 * Landmark generators
 * ------------------------------------------------------------------ */

function CivicHall({ w, d, h, seed, light }: ModelProps): ReactElement {
  const base = h * 0.62;
  return (
    <group>
      {/* Plinth */}
      <mesh geometry={boxGeo(w, 0.6, d)} material={mat(PALETTE.cream)} position={[0, 0.3, 0]} />
      <mesh geometry={boxGeo(w * 0.9, base, d * 0.86)} material={mat(PALETTE.sandLight)} position={[0, 0.6 + base / 2, 0]} />
      <WindowBand w={w * 0.9} d={d * 0.86} y={0.6 + base * 0.55} height={base * 0.3} light={light} colour={PALETTE.glass} />
      <Colonnade w={w * 0.9} y={0.6} height={base * 0.82} z={d * 0.43} count={7} />
      {/* Central drum and dome — the city's most recognisable silhouette. */}
      <mesh
        geometry={cylinderGeo(w * 0.19, w * 0.21, h * 0.3, 12)}
        material={mat(PALETTE.cream)}
        position={[0, 0.6 + base + h * 0.15, 0]}
      />
      <mesh
        geometry={sphereGeo(w * 0.2, 12)}
        material={mat(PALETTE.teal, { roughness: 0.4, metalness: 0.25 })}
        position={[0, 0.6 + base + h * 0.3, 0]}
        scale={[1, 0.62, 1]}
      />
      <mesh
        geometry={cylinderGeo(0.05, 0.05, 1.5, 5)}
        material={mat(PALETTE.white)}
        position={[0, 0.6 + base + h * 0.3 + w * 0.13 + 0.75, 0]}
      />
      <mesh geometry={boxGeo(0.7, 0.42, 0.05)} material={mat(PALETTE.teal)} position={[0.36, 0.6 + base + h * 0.3 + w * 0.13 + 1.2, 0]} />
      {/* Wings */}
      <mesh geometry={boxGeo(w * 0.24, base * 0.7, d * 0.5)} material={mat(PALETTE.sand)} position={[w * 0.42, 0.6 + base * 0.35, -d * 0.16]} />
      <mesh geometry={boxGeo(w * 0.24, base * 0.7, d * 0.5)} material={mat(PALETTE.sand)} position={[-w * 0.42, 0.6 + base * 0.35, -d * 0.16]} />
      <RoofPlant w={w * 0.5} d={d * 0.4} y={0.6 + base} seed={seed} />
    </group>
  );
}

function Courthouse({ w, d, h, light }: ModelProps): ReactElement {
  const body = h * 0.72;
  const pedimentH = d * 0.3;
  return (
    <group>
      <mesh geometry={boxGeo(w, 0.7, d)} material={mat(PALETTE.cream)} position={[0, 0.35, 0]} />
      <mesh geometry={boxGeo(w * 0.86, body, d * 0.8)} material={mat(PALETTE.cream)} position={[0, 0.7 + body / 2, 0]} />
      <WindowBand w={w * 0.86} d={d * 0.8} y={0.7 + body * 0.6} height={body * 0.26} light={light} colour={PALETTE.glass} />
      <Colonnade w={w * 0.86} y={0.7} height={body * 0.9} z={d * 0.4} count={6} />
      {/* Triangular pediment above the portico. */}
      <mesh
        geometry={coneGeo(w * 0.5, pedimentH, 3)}
        material={mat(PALETTE.cream)}
        position={[0, 0.7 + body + pedimentH / 2, d * 0.18]}
        rotation={[0, Math.PI / 6, 0]}
        scale={[1, 1, 0.34]}
      />
      <mesh geometry={boxGeo(w * 0.86, 0.2, d * 0.8)} material={mat(PALETTE.concrete)} position={[0, 0.7 + body, 0]} />
      {/* Steps */}
      {[0, 1, 2].map((i) => (
        <mesh
          key={i}
          geometry={boxGeo(w * 0.62 - i * 0.3, 0.16, 0.5)}
          material={mat(PALETTE.pavement)}
          position={[0, 0.08 + i * 0.16, d / 2 + 0.9 - i * 0.28]}
        />
      ))}
    </group>
  );
}

function Hospital({ w, d, h, seed, light }: ModelProps): ReactElement {
  const tower = h * 0.82;
  return (
    <group>
      {/* Podium */}
      <mesh geometry={boxGeo(w, h * 0.24, d)} material={mat(PALETTE.white)} position={[0, h * 0.12, 0]} />
      <WindowBand w={w} d={d} y={h * 0.16} height={h * 0.1} light={light} colour={PALETTE.glass} />
      {/* Cross wing tower */}
      <mesh geometry={boxGeo(w * 0.42, tower, d * 0.92)} material={mat(PALETTE.white)} position={[0, tower / 2, 0]} />
      <mesh geometry={boxGeo(w * 0.92, tower * 0.78, d * 0.38)} material={mat(PALETTE.cream)} position={[0, tower * 0.39, 0]} />
      <Storeys w={w * 0.4} d={d * 0.9} h={tower} storeyHeight={2.4} wall={PALETTE.white} light={light} glassColour={PALETTE.glass} />
      <FlatRoof w={w * 0.42} d={d * 0.92} y={tower} seed={seed} />
      {/* Helipad */}
      <mesh geometry={cylinderGeo(w * 0.16, w * 0.16, 0.12, 12)} material={mat(PALETTE.concreteDark)} position={[0, tower + 0.24, 0]} />
      <mesh geometry={boxGeo(w * 0.06, 0.02, w * 0.16)} material={mat(PALETTE.white)} position={[0, tower + 0.31, 0]} />
      <mesh geometry={boxGeo(w * 0.16, 0.02, w * 0.06)} material={mat(PALETTE.white)} position={[0, tower + 0.31, 0]} />
      {/* Red cross on the podium face */}
      <mesh geometry={boxGeo(1.1, 0.28, 0.08)} material={mat(PALETTE.critical, { emissive: PALETTE.critical, emissiveIntensity: 0.25 })} position={[0, h * 0.18, d / 2 + 0.06]} />
      <mesh geometry={boxGeo(0.28, 1.1, 0.08)} material={mat(PALETTE.critical, { emissive: PALETTE.critical, emissiveIntensity: 0.25 })} position={[0, h * 0.18, d / 2 + 0.06]} />
      {/* Ambulance canopy */}
      <mesh geometry={boxGeo(w * 0.5, 0.14, 1.6)} material={mat(PALETTE.teal)} position={[w * 0.18, h * 0.22, d / 2 + 0.9]} />
    </group>
  );
}

function Police({ w, d, h, seed, light }: ModelProps): ReactElement {
  const body = h * 0.86;
  return (
    <group>
      <mesh geometry={boxGeo(w, h * 0.2, d)} material={mat(PALETTE.concrete)} position={[0, h * 0.1, 0]} />
      <Storeys w={w * 0.9} d={d * 0.88} h={body} storeyHeight={2.7} wall={PALETTE.sand} light={light} glassColour={PALETTE.tealGlass} />
      <FlatRoof w={w * 0.9} d={d * 0.88} y={body} seed={seed} />
      {/* Communications mast */}
      <mesh geometry={cylinderGeo(0.06, 0.08, h * 0.42, 6)} material={mat(PALETTE.concreteDark)} position={[w * 0.3, body + h * 0.21, -d * 0.28]} />
      <mesh geometry={boxGeo(0.5, 0.06, 0.06)} material={mat(PALETTE.concreteDark)} position={[w * 0.3, body + h * 0.38, -d * 0.28]} />
      {/* Blue signage band — reads as a police station at a glance. */}
      <mesh
        geometry={boxGeo(w * 0.74, 0.4, 0.1)}
        material={mat(PALETTE.policeBlue, { emissive: PALETTE.policeBlue, emissiveIntensity: 0.3 })}
        position={[0, h * 0.2 + 0.5, d / 2 + 0.05]}
      />
      {/* Entrance porch */}
      <mesh geometry={boxGeo(w * 0.36, 0.16, 1.3)} material={mat(PALETTE.concrete)} position={[0, h * 0.2 + 1.5, d / 2 + 0.65]} />
      <mesh geometry={cylinderGeo(0.12, 0.12, h * 0.2 + 1.5, 6)} material={mat(PALETTE.concrete)} position={[w * 0.16, (h * 0.2 + 1.5) / 2, d / 2 + 1.2]} />
      <mesh geometry={cylinderGeo(0.12, 0.12, h * 0.2 + 1.5, 6)} material={mat(PALETTE.concrete)} position={[-w * 0.16, (h * 0.2 + 1.5) / 2, d / 2 + 1.2]} />
    </group>
  );
}

function Interchange({ w, d, h, light }: ModelProps): ReactElement {
  const canopyY = h * 0.82;
  return (
    <group>
      {/* Concourse */}
      <mesh geometry={boxGeo(w, h * 0.5, d * 0.56)} material={mat(PALETTE.sandLight)} position={[0, h * 0.25, -d * 0.2]} />
      <WindowBand w={w} d={d * 0.56} y={h * 0.3} height={h * 0.22} light={light} colour={PALETTE.tealGlass} />
      {/* Long platform canopy on slender columns */}
      <mesh geometry={boxGeo(w * 1.02, 0.2, d * 0.5)} material={mat(PALETTE.teal, { roughness: 0.4 })} position={[0, canopyY, d * 0.24]} />
      {[-0.4, -0.13, 0.13, 0.4].map((f, i) => (
        <mesh key={i} geometry={cylinderGeo(0.11, 0.11, canopyY, 6)} material={mat(PALETTE.concrete)} position={[w * f, canopyY / 2, d * 0.24]} />
      ))}
      {/* Platform edge */}
      <mesh geometry={boxGeo(w, 0.3, d * 0.46)} material={mat(PALETTE.pavement)} position={[0, 0.15, d * 0.25]} />
      <mesh geometry={boxGeo(w, 0.06, 0.3)} material={mat(PALETTE.warning)} position={[0, 0.32, d * 0.46]} />
      {/* Departure board */}
      <mesh
        geometry={boxGeo(w * 0.3, 0.5, 0.1)}
        material={mat(PALETTE.roadDark, { emissive: PALETTE.amber, emissiveIntensity: 0.35 })}
        position={[0, h * 0.56, -d * 0.2 + d * 0.29]}
      />
    </group>
  );
}

function Market({ w, d, h, seed, light, shuttered }: ModelProps): ReactElement {
  const body = h * 0.66;
  return (
    <group>
      <mesh geometry={boxGeo(w, body, d * 0.72)} material={mat(PALETTE.terracotta)} position={[0, body / 2, -d * 0.12]} />
      <WindowBand w={w} d={d * 0.72} y={body * 0.68} height={body * 0.24} light={light} colour={PALETTE.glass} />
      <PitchedRoof w={w} d={d * 0.72} y={body} colour={PALETTE.roofTerracotta} pitch={0.34} />
      {shuttered ? (
        <Shutters w={w} d={d * 0.72} y={1} />
      ) : (
        <Awnings w={w} d={d * 0.72} y={body * 0.42} colour={PALETTE.white} />
      )}
      {/* Market stalls in the forecourt */}
      {[0, 1, 2].map((i) => {
        const n = hashNoise(seed, i + 3);
        return (
          <group key={i} position={[-w * 0.3 + i * (w * 0.3), 0, d * 0.34]}>
            <mesh geometry={boxGeo(1.5, 0.9, 1.1)} material={mat(PALETTE.cream)} position={[0, 0.45, 0]} />
            <mesh
              geometry={boxGeo(1.8, 0.09, 1.4)}
              material={mat(n > 0.5 ? PALETTE.teal : PALETTE.terracottaDark)}
              position={[0, 1.05, 0]}
              rotation={[0.1, 0, 0]}
            />
          </group>
        );
      })}
    </group>
  );
}

function Apartments({ w, d, h, seed, light }: ModelProps): ReactElement {
  const n = hashNoise(seed, 5);
  // Two offset towers give the block a less boxy silhouette.
  const tallH = h;
  const shortH = h * (0.62 + n * 0.16);
  const wallA = n > 0.5 ? PALETTE.sand : PALETTE.cream;
  const wallB = n > 0.5 ? PALETTE.terracotta : PALETTE.sandLight;
  return (
    <group>
      <mesh geometry={boxGeo(w, 0.4, d)} material={mat(PALETTE.pavementDark)} position={[0, 0.2, 0]} />
      <group position={[-w * 0.22, 0, 0]}>
        <Storeys w={w * 0.52} d={d * 0.88} h={tallH} storeyHeight={2.8} wall={wallA} light={light} />
        <FlatRoof w={w * 0.52} d={d * 0.88} y={tallH} seed={seed} />
      </group>
      <group position={[w * 0.28, 0, d * 0.04]}>
        <Storeys w={w * 0.42} d={d * 0.76} h={shortH} storeyHeight={2.8} wall={wallB} light={light} />
        <FlatRoof w={w * 0.42} d={d * 0.76} y={shortH} seed={`${seed}b`} />
      </group>
      {/* Balcony slabs on the taller tower */}
      {Array.from({ length: Math.max(1, Math.round(tallH / 2.8)) }, (_, i) => (
        <mesh
          key={i}
          geometry={boxGeo(w * 0.56, 0.1, 0.7)}
          material={mat(PALETTE.concrete)}
          position={[-w * 0.22, 2.8 * (i + 1) - 0.5, d * 0.44 + 0.3]}
        />
      ))}
    </group>
  );
}

function HeritageRow({ w, d, h, seed, light, shuttered }: ModelProps): ReactElement {
  // A terrace of four narrow houses with varied heights and roof colours.
  const count = 4;
  const unit = w / count;
  const roofs = [PALETTE.roofTerracotta, PALETTE.roofSlate, PALETTE.roofTerracotta, PALETTE.roofGreen];
  const walls = [PALETTE.sand, PALETTE.cream, PALETTE.terracotta, PALETTE.sandLight];
  return (
    <group>
      {Array.from({ length: count }, (_, i) => {
        const n = hashNoise(seed, i);
        const bodyH = h * (0.72 + n * 0.28);
        const x = -w / 2 + unit * (i + 0.5);
        return (
          <group key={i} position={[x, 0, 0]}>
            <mesh
              geometry={boxGeo(unit * 0.94, bodyH, d)}
              material={mat(walls[i % walls.length] as string)}
              position={[0, bodyH / 2, 0]}
            />
            <WindowBand w={unit * 0.94} d={d} y={bodyH * 0.42} height={0.5} light={light} colour={PALETTE.glass} />
            <WindowBand w={unit * 0.94} d={d} y={bodyH * 0.74} height={0.5} light={light} colour={PALETTE.glass} />
            <PitchedRoof w={unit * 0.94} d={d} y={bodyH} colour={roofs[i % roofs.length] as string} pitch={0.3} />
            {/* Chimney */}
            <mesh
              geometry={boxGeo(0.3, 0.9, 0.3)}
              material={mat(PALETTE.brick)}
              position={[unit * 0.28, bodyH + 0.55, -d * 0.2]}
            />
            {shuttered && i % 2 === 0 ? (
              <mesh geometry={boxGeo(unit * 0.8, 1.2, 0.12)} material={mat(PALETTE.concreteDark)} position={[0, 0.9, d / 2 + 0.06]} />
            ) : (
              <mesh geometry={boxGeo(unit * 0.5, 1.2, 0.1)} material={mat(PALETTE.trunk)} position={[0, 0.7, d / 2 + 0.05]} />
            )}
          </group>
        );
      })}
    </group>
  );
}

function Clinic({ w, d, h, light }: ModelProps): ReactElement {
  return (
    <group>
      <mesh geometry={boxGeo(w, h * 0.8, d)} material={mat(PALETTE.white)} position={[0, h * 0.4, 0]} />
      <WindowBand w={w} d={d} y={h * 0.5} height={h * 0.24} light={light} colour={PALETTE.glass} />
      <PitchedRoof w={w} d={d} y={h * 0.8} colour={PALETTE.roofBlue} pitch={0.26} />
      <mesh geometry={boxGeo(0.8, 0.2, 0.08)} material={mat(PALETTE.critical, { emissive: PALETTE.critical, emissiveIntensity: 0.3 })} position={[0, h * 0.34, d / 2 + 0.05]} />
      <mesh geometry={boxGeo(0.2, 0.8, 0.08)} material={mat(PALETTE.critical, { emissive: PALETTE.critical, emissiveIntensity: 0.3 })} position={[0, h * 0.34, d / 2 + 0.05]} />
      <mesh geometry={boxGeo(w * 0.4, 0.12, 1.1)} material={mat(PALETTE.teal)} position={[0, h * 0.62, d / 2 + 0.6]} />
    </group>
  );
}

function School({ w, d, h, light }: ModelProps): ReactElement {
  return (
    <group>
      {/* Two-storey wing plus a lower hall */}
      <mesh geometry={boxGeo(w * 0.66, h, d * 0.6)} material={mat(PALETTE.sandLight)} position={[-w * 0.16, h / 2, -d * 0.18]} />
      <WindowBand w={w * 0.66} d={d * 0.6} y={h * 0.36} height={0.6} light={light} colour={PALETTE.tealGlass} />
      <WindowBand w={w * 0.66} d={d * 0.6} y={h * 0.74} height={0.6} light={light} colour={PALETTE.tealGlass} />
      <PitchedRoof w={w * 0.66} d={d * 0.6} y={h} colour={PALETTE.roofTerracotta} pitch={0.24} />
      <mesh geometry={boxGeo(w * 0.34, h * 0.62, d * 0.44)} material={mat(PALETTE.cream)} position={[w * 0.32, h * 0.31, d * 0.1]} />
      <PitchedRoof w={w * 0.34} d={d * 0.44} y={h * 0.62} colour={PALETTE.roofGreen} pitch={0.24} />
      {/* Playground: a marked court and a climbing frame */}
      <mesh geometry={boxGeo(w * 0.5, 0.04, d * 0.3)} material={mat(PALETTE.teal, { roughness: 0.9 })} position={[0, 0.03, d * 0.36]} />
      <mesh geometry={boxGeo(1.2, 0.08, 0.08)} material={mat(PALETTE.warning)} position={[-w * 0.3, 1.1, d * 0.36]} />
      <mesh geometry={cylinderGeo(0.06, 0.06, 1.1, 6)} material={mat(PALETTE.warning)} position={[-w * 0.3 - 0.55, 0.55, d * 0.36]} />
      <mesh geometry={cylinderGeo(0.06, 0.06, 1.1, 6)} material={mat(PALETTE.warning)} position={[-w * 0.3 + 0.55, 0.55, d * 0.36]} />
      {/* Flagpole */}
      <mesh geometry={cylinderGeo(0.04, 0.04, 3, 5)} material={mat(PALETTE.white)} position={[w * 0.44, 1.5, -d * 0.3]} />
    </group>
  );
}

function Park({ w, d, seed }: ModelProps): ReactElement {
  const treeCount = 9;
  return (
    <group>
      {/* Lawn slightly raised above the pavement */}
      <mesh geometry={boxGeo(w, 0.2, d)} material={mat(PALETTE.grass)} position={[0, 0.1, 0]} />
      {/* Winding path suggested by two crossing strips */}
      <mesh geometry={boxGeo(w * 0.96, 0.06, 1.5)} material={mat(PALETTE.pavement)} position={[0, 0.21, -d * 0.12]} />
      <mesh geometry={boxGeo(1.5, 0.06, d * 0.9)} material={mat(PALETTE.pavement)} position={[w * 0.18, 0.21, 0]} />
      {/* Pond */}
      <mesh geometry={cylinderGeo(w * 0.17, w * 0.17, 0.14, 14)} material={mat(PALETTE.water, { roughness: 0.18, metalness: 0.2 })} position={[-w * 0.24, 0.2, d * 0.2]} />
      <mesh geometry={cylinderGeo(w * 0.19, w * 0.19, 0.1, 14)} material={mat(PALETTE.pavementDark)} position={[-w * 0.24, 0.16, d * 0.2]} />
      {/* Fountain jet */}
      <mesh geometry={cylinderGeo(0.1, 0.14, 0.8, 6)} material={mat(PALETTE.glass, { roughness: 0.1, transparent: true, opacity: 0.7 })} position={[-w * 0.24, 0.6, d * 0.2]} />
      {/* Trees */}
      {Array.from({ length: treeCount }, (_, i) => {
        const a = hashNoise(seed, i * 2);
        const b = hashNoise(seed, i * 2 + 1);
        const x = (a - 0.5) * w * 0.86;
        const z = (b - 0.5) * d * 0.86;
        // Keep the pond clear.
        if (Math.hypot(x + w * 0.24, z - d * 0.2) < w * 0.22) return null;
        const scale = 0.8 + a * 0.5;
        return (
          <group key={i} position={[x, 0.2, z]} scale={scale}>
            <mesh geometry={cylinderGeo(0.12, 0.16, 1.1, 6)} material={mat(PALETTE.trunk)} position={[0, 0.55, 0]} />
            <mesh geometry={coneGeo(0.95, 1.9, 7)} material={mat(b > 0.5 ? PALETTE.treeCanopy : PALETTE.treeCanopyLight)} position={[0, 1.95, 0]} />
            <mesh geometry={coneGeo(0.7, 1.3, 7)} material={mat(PALETTE.treeCanopyDark)} position={[0, 2.75, 0]} />
          </group>
        );
      })}
      {/* Benches */}
      {[-1, 1].map((s) => (
        <group key={s} position={[w * 0.18 + s * 1.3, 0.2, d * 0.3]}>
          <mesh geometry={boxGeo(1.1, 0.1, 0.36)} material={mat(PALETTE.trunk)} position={[0, 0.36, 0]} />
          <mesh geometry={boxGeo(1.1, 0.36, 0.08)} material={mat(PALETTE.trunk)} position={[0, 0.52, -0.16]} />
        </group>
      ))}
    </group>
  );
}

function PumpStation({ w, d, h, light }: ModelProps): ReactElement {
  return (
    <group>
      <mesh geometry={boxGeo(w * 0.5, h * 0.7, d * 0.6)} material={mat(PALETTE.concrete)} position={[-w * 0.22, h * 0.35, -d * 0.14]} />
      <WindowBand w={w * 0.5} d={d * 0.6} y={h * 0.45} height={0.5} light={light} colour={PALETTE.tealGlass} />
      <PitchedRoof w={w * 0.5} d={d * 0.6} y={h * 0.7} colour={PALETTE.roofSlate} pitch={0.2} />
      {/* Storage tanks */}
      {[0, 1].map((i) => (
        <group key={i} position={[w * 0.22 + i * w * 0.24, 0, d * 0.16 - i * d * 0.3]}>
          <mesh geometry={cylinderGeo(w * 0.11, w * 0.11, h * 0.86, 12)} material={mat(PALETTE.tealDeep, { roughness: 0.5, metalness: 0.25 })} position={[0, h * 0.43, 0]} />
          <mesh geometry={cylinderGeo(w * 0.115, w * 0.115, 0.16, 12)} material={mat(PALETTE.concreteDark)} position={[0, h * 0.86, 0]} />
        </group>
      ))}
      {/* Exposed pipework */}
      <mesh geometry={cylinderGeo(0.16, 0.16, w * 0.66, 8)} material={mat(PALETTE.teal, { metalness: 0.3, roughness: 0.5 })} position={[0, 0.7, d * 0.34]} rotation={[0, 0, Math.PI / 2]} />
      <mesh geometry={cylinderGeo(0.13, 0.13, 1.4, 8)} material={mat(PALETTE.teal, { metalness: 0.3, roughness: 0.5 })} position={[-w * 0.3, 1.4, d * 0.34]} />
    </group>
  );
}

function FireStation({ w, d, h, light }: ModelProps): ReactElement {
  const body = h * 0.6;
  return (
    <group>
      <mesh geometry={boxGeo(w, body, d)} material={mat(PALETTE.fireRed, { roughness: 0.7 })} position={[0, body / 2, 0]} />
      <WindowBand w={w} d={d} y={body * 0.78} height={0.5} light={light} colour={PALETTE.glass} />
      <FlatRoof w={w} d={d} y={body} seed="fire" />
      {/* Appliance bay doors */}
      {[-1, 1].map((s) => (
        <mesh
          key={s}
          geometry={boxGeo(w * 0.34, body * 0.6, 0.12)}
          material={mat(PALETTE.cream)}
          position={[s * w * 0.22, body * 0.3, d / 2 + 0.06]}
        />
      ))}
      {/* Hose-drying tower */}
      <mesh geometry={boxGeo(w * 0.18, h * 0.62, d * 0.24)} material={mat(PALETTE.fireRed)} position={[-w * 0.38, body + h * 0.31, -d * 0.3]} />
      <mesh geometry={boxGeo(w * 0.2, 0.16, d * 0.26)} material={mat(PALETTE.concreteDark)} position={[-w * 0.38, body + h * 0.62, -d * 0.3]} />
      {/* Apron */}
      <mesh geometry={boxGeo(w * 0.9, 0.05, 1.6)} material={mat(PALETTE.pavementDark)} position={[0, 0.03, d / 2 + 0.9]} />
    </group>
  );
}

function PowerPlant({ w, d, h, seed }: ModelProps): ReactElement {
  return (
    <group>
      {/* Turbine hall */}
      <mesh geometry={boxGeo(w * 0.72, h * 0.42, d * 0.8)} material={mat(PALETTE.concrete)} position={[-w * 0.1, h * 0.21, 0]} />
      <mesh geometry={boxGeo(w * 0.74, 0.2, d * 0.82)} material={mat(PALETTE.concreteDark)} position={[-w * 0.1, h * 0.42, 0]} />
      {/* Cooling stacks */}
      {[0, 1].map((i) => {
        const x = w * 0.28;
        const z = -d * 0.22 + i * d * 0.44;
        return (
          <group key={i} position={[x, 0, z]}>
            <mesh
              geometry={cylinderGeo(w * 0.11, w * 0.15, h * 0.92, 12)}
              material={mat(PALETTE.cream)}
              position={[0, h * 0.46, 0]}
            />
            <mesh geometry={cylinderGeo(w * 0.115, w * 0.115, 0.3, 12)} material={mat(PALETTE.concreteDark)} position={[0, h * 0.92, 0]} />
            <mesh geometry={cylinderGeo(w * 0.12, w * 0.12, 0.14, 12)} material={mat(PALETTE.terracottaDark)} position={[0, h * 0.7, 0]} />
          </group>
        );
      })}
      {/* Chimney */}
      <mesh geometry={cylinderGeo(0.34, 0.44, h * 1.25, 10)} material={mat(PALETTE.cream)} position={[-w * 0.36, h * 0.62, -d * 0.3]} />
      <mesh geometry={cylinderGeo(0.36, 0.36, 0.3, 10)} material={mat(PALETTE.terracottaDark)} position={[-w * 0.36, h * 1.25, -d * 0.3]} />
      <RoofPlant w={w * 0.6} d={d * 0.6} y={h * 0.42} seed={seed} />
      {/* Switchyard */}
      <mesh geometry={boxGeo(w * 0.3, 0.06, d * 0.3)} material={mat(PALETTE.carPark)} position={[w * 0.3, 0.04, d * 0.3]} />
    </group>
  );
}

function Substation({ w, d, h }: ModelProps): ReactElement {
  const transformerMat = mat(PALETTE.concreteDark, { metalness: 0.3, roughness: 0.55 });
  return (
    <group>
      {/* Gravel compound */}
      <mesh geometry={boxGeo(w, 0.12, d)} material={mat(PALETTE.carPark)} position={[0, 0.06, 0]} />
      {/* Transformers */}
      {[-1, 0, 1].map((i) => (
        <group key={i} position={[i * w * 0.26, 0.12, -d * 0.12]}>
          <mesh geometry={boxGeo(w * 0.19, h * 0.62, d * 0.3)} material={transformerMat} position={[0, h * 0.31, 0]} />
          {/* Cooling fins */}
          <mesh geometry={boxGeo(w * 0.21, h * 0.42, 0.08)} material={transformerMat} position={[0, h * 0.3, d * 0.16]} />
          {/* Bushings */}
          {[-1, 1].map((s) => (
            <mesh
              key={s}
              geometry={cylinderGeo(0.07, 0.09, h * 0.34, 6)}
              material={mat(PALETTE.cream)}
              position={[s * w * 0.055, h * 0.62 + h * 0.17, 0]}
            />
          ))}
        </group>
      ))}
      {/* Gantry */}
      <mesh geometry={boxGeo(w * 0.94, 0.1, 0.1)} material={transformerMat} position={[0, h * 1.28, d * 0.26]} />
      {[-1, 1].map((s) => (
        <mesh key={s} geometry={cylinderGeo(0.08, 0.08, h * 1.28, 6)} material={transformerMat} position={[s * w * 0.44, h * 0.64, d * 0.26]} />
      ))}
      {/* Perimeter fence */}
      {[-1, 1].map((s) => (
        <mesh key={s} geometry={boxGeo(w, 0.9, 0.06)} material={mat(PALETTE.concreteDark, { transparent: true, opacity: 0.55 })} position={[0, 0.57, s * d * 0.5]} />
      ))}
    </group>
  );
}

function SewagePlant({ w, d, h }: ModelProps): ReactElement {
  return (
    <group>
      <mesh geometry={boxGeo(w, 0.12, d)} material={mat(PALETTE.carPark)} position={[0, 0.06, 0]} />
      {/* Circular settlement tanks */}
      {[
        [-w * 0.26, -d * 0.18],
        [w * 0.02, d * 0.2],
        [w * 0.3, -d * 0.16],
      ].map(([x, z], i) => (
        <group key={i} position={[x as number, 0.12, z as number]}>
          <mesh geometry={cylinderGeo(w * 0.15, w * 0.15, h * 0.6, 14)} material={mat(PALETTE.concrete)} position={[0, h * 0.3, 0]} />
          <mesh
            geometry={cylinderGeo(w * 0.14, w * 0.14, 0.1, 14)}
            material={mat(PALETTE.tealDeep, { roughness: 0.25, metalness: 0.2 })}
            position={[0, h * 0.6, 0]}
          />
          {/* Rotating scraper arm */}
          <mesh geometry={boxGeo(w * 0.28, 0.07, 0.14)} material={mat(PALETTE.concreteDark)} position={[0, h * 0.66, 0]} rotation={[0, i * 0.9, 0]} />
        </group>
      ))}
      {/* Control building */}
      <mesh geometry={boxGeo(w * 0.24, h * 0.7, d * 0.24)} material={mat(PALETTE.sand)} position={[-w * 0.36, h * 0.35, d * 0.3]} />
      <PitchedRoof w={w * 0.24} d={d * 0.24} y={h * 0.7} colour={PALETTE.roofSlate} pitch={0.2} />
    </group>
  );
}

function WasteDepot({ w, d, h, seed }: ModelProps): ReactElement {
  return (
    <group>
      <mesh geometry={boxGeo(w, 0.1, d)} material={mat(PALETTE.carPark)} position={[0, 0.05, 0]} />
      {/* Open transfer shed */}
      <mesh geometry={boxGeo(w * 0.62, 0.16, d * 0.58)} material={mat(PALETTE.roofSlate)} position={[-w * 0.12, h * 0.9, 0]} />
      {[-1, 1].map((s) =>
        [-1, 1].map((t) => (
          <mesh
            key={`${s}${t}`}
            geometry={cylinderGeo(0.11, 0.11, h * 0.9, 6)}
            material={mat(PALETTE.concreteDark)}
            position={[-w * 0.12 + s * w * 0.28, h * 0.45, t * d * 0.26]}
          />
        )),
      )}
      {/* Waste bays with heaped material */}
      {[0, 1, 2].map((i) => {
        const n = hashNoise(seed, i);
        return (
          <group key={i} position={[-w * 0.32 + i * w * 0.2, 0.1, 0]}>
            <mesh geometry={boxGeo(0.14, h * 0.4, d * 0.5)} material={mat(PALETTE.concrete)} position={[w * 0.09, h * 0.2, 0]} />
            <mesh
              geometry={coneGeo(w * 0.08, h * 0.34 * (0.6 + n * 0.6), 7)}
              material={mat(i % 2 === 0 ? '#8f8a72' : '#7d7a68')}
              position={[0, h * 0.17 * (0.6 + n * 0.6), 0]}
            />
          </group>
        );
      })}
      {/* Weighbridge office */}
      <mesh geometry={boxGeo(w * 0.16, h * 0.66, d * 0.2)} material={mat(PALETTE.sand)} position={[w * 0.38, h * 0.33, d * 0.32]} />
      <PitchedRoof w={w * 0.16} d={d * 0.2} y={h * 0.66} colour={PALETTE.roofTerracotta} pitch={0.22} />
    </group>
  );
}

function Factory({ w, d, h, seed, light }: ModelProps): ReactElement {
  // Saw-tooth roof reads unmistakably as industrial.
  const teeth = 4;
  const unit = d / teeth;
  return (
    <group>
      <mesh geometry={boxGeo(w, h * 0.62, d)} material={mat(PALETTE.concrete)} position={[0, h * 0.31, 0]} />
      <WindowBand w={w} d={d} y={h * 0.3} height={h * 0.2} light={light} colour={PALETTE.tealGlass} />
      {Array.from({ length: teeth }, (_, i) => {
        const z = -d / 2 + unit * (i + 0.5);
        return (
          <group key={i} position={[0, h * 0.62, z]}>
            <mesh
              geometry={boxGeo(w, 0.14, unit * 1.02)}
              material={mat(PALETTE.roofSlate)}
              position={[0, unit * 0.24, 0]}
              rotation={[-0.5, 0, 0]}
            />
            <mesh
              geometry={boxGeo(w * 0.96, unit * 0.42, 0.1)}
              material={mat(PALETTE.glass, { roughness: 0.2, emissive: PALETTE.amber, emissiveIntensity: light * 0.6 })}
              position={[0, unit * 0.21, -unit * 0.36]}
            />
          </group>
        );
      })}
      {/* Chimneys */}
      {[0, 1].map((i) => {
        const n = hashNoise(seed, i + 2);
        return (
          <mesh
            key={i}
            geometry={cylinderGeo(0.22, 0.28, h * (0.7 + n * 0.35), 8)}
            material={mat(PALETTE.brick)}
            position={[w * (i === 0 ? -0.36 : 0.3), h * 0.62 + (h * (0.7 + n * 0.35)) / 2, -d * 0.36]}
          />
        );
      })}
      {/* Loading dock */}
      <mesh geometry={boxGeo(w * 0.8, 0.4, 1.1)} material={mat(PALETTE.concreteDark)} position={[0, 0.2, d / 2 + 0.55]} />
    </group>
  );
}

function Logistics({ w, d, h, seed }: ModelProps): ReactElement {
  const containerColours = [PALETTE.teal, PALETTE.terracotta, PALETTE.policeBlue, '#8a9a4f'];
  return (
    <group>
      <mesh geometry={boxGeo(w, 0.1, d)} material={mat(PALETTE.carPark)} position={[0, 0.05, 0]} />
      {/* Warehouse */}
      <mesh geometry={boxGeo(w * 0.66, h * 0.8, d * 0.62)} material={mat(PALETTE.cream)} position={[-w * 0.14, h * 0.4, -d * 0.16]} />
      <mesh geometry={boxGeo(w * 0.68, 0.16, d * 0.64)} material={mat(PALETTE.roofSlate)} position={[-w * 0.14, h * 0.8, -d * 0.16]} />
      {/* Roller doors */}
      {[-1, 0, 1].map((s) => (
        <mesh key={s} geometry={boxGeo(w * 0.15, h * 0.44, 0.1)} material={mat(PALETTE.concreteDark)} position={[-w * 0.14 + s * w * 0.2, h * 0.22, -d * 0.16 + d * 0.32]} />
      ))}
      {/* Container stack */}
      {Array.from({ length: 6 }, (_, i) => {
        const n = hashNoise(seed, i);
        const row = i % 3;
        const level = Math.floor(i / 3);
        return (
          <mesh
            key={i}
            geometry={boxGeo(2.1, 1.0, 0.95)}
            material={mat(containerColours[Math.floor(n * containerColours.length)] as string)}
            position={[w * 0.3, 0.6 + level * 1.05, -d * 0.26 + row * 1.05]}
          />
        );
      })}
      {/* Gantry crane */}
      <mesh geometry={boxGeo(w * 0.34, 0.12, 0.12)} material={mat(PALETTE.warning)} position={[w * 0.3, h * 0.95, d * 0.16]} />
      {[-1, 1].map((s) => (
        <mesh key={s} geometry={cylinderGeo(0.08, 0.08, h * 0.95, 6)} material={mat(PALETTE.warning)} position={[w * 0.3 + s * w * 0.16, h * 0.475, d * 0.16]} />
      ))}
    </group>
  );
}

function University({ w, d, h, seed, light }: ModelProps): ReactElement {
  const wing = h * 0.62;
  return (
    <group>
      {/* Three wings around a quad */}
      <mesh geometry={boxGeo(w, wing, d * 0.26)} material={mat(PALETTE.sand)} position={[0, wing / 2, -d * 0.37]} />
      <WindowBand w={w} d={d * 0.26} y={wing * 0.62} height={0.6} light={light} colour={PALETTE.glass} />
      <PitchedRoof w={w} d={d * 0.26} y={wing} colour={PALETTE.roofSlate} pitch={0.3} />
      {[-1, 1].map((s) => (
        <group key={s} position={[s * w * 0.37, 0, d * 0.05]}>
          <mesh geometry={boxGeo(w * 0.26, wing * 0.9, d * 0.6)} material={mat(PALETTE.sandLight)} />
          <mesh geometry={boxGeo(w * 0.26, wing * 0.9, d * 0.6)} material={mat(PALETTE.sandLight)} position={[0, wing * 0.45, 0]} />
          <PitchedRoof w={w * 0.26} d={d * 0.6} y={wing * 0.9} colour={PALETTE.roofSlate} pitch={0.28} />
        </group>
      ))}
      {/* Clock tower */}
      <group position={[0, 0, -d * 0.37]}>
        <mesh geometry={boxGeo(w * 0.17, h * 1.1, w * 0.17)} material={mat(PALETTE.cream)} position={[0, h * 0.55, 0]} />
        <mesh geometry={cylinderGeo(w * 0.06, w * 0.06, 0.1, 12)} material={mat(PALETTE.white, { emissive: PALETTE.amber, emissiveIntensity: 0.3 + light * 0.4 })} position={[0, h * 0.95, w * 0.09]} rotation={[Math.PI / 2, 0, 0]} />
        <mesh geometry={coneGeo(w * 0.14, h * 0.3, 4)} material={mat(PALETTE.roofGreen)} position={[0, h * 1.1 + h * 0.15, 0]} rotation={[0, Math.PI / 4, 0]} />
      </group>
      {/* Quad lawn with a couple of trees */}
      <mesh geometry={boxGeo(w * 0.44, 0.08, d * 0.5)} material={mat(PALETTE.grass)} position={[0, 0.04, d * 0.08]} />
      {[0, 1].map((i) => {
        const n = hashNoise(seed, i + 20);
        return (
          <group key={i} position={[(n - 0.5) * w * 0.3, 0.08, d * (i === 0 ? -0.05 : 0.22)]}>
            <mesh geometry={cylinderGeo(0.1, 0.13, 0.9, 6)} material={mat(PALETTE.trunk)} position={[0, 0.45, 0]} />
            <mesh geometry={coneGeo(0.8, 1.6, 7)} material={mat(PALETTE.treeCanopy)} position={[0, 1.6, 0]} />
          </group>
        );
      })}
    </group>
  );
}

function GlassTower({ w, d, h, seed, light }: ModelProps): ReactElement {
  const n = hashNoise(seed, 3);
  // Stepped tower: a taller slab plus a shorter one, all glass.
  const upper = h * (0.78 + n * 0.14);
  return (
    <group>
      <mesh geometry={boxGeo(w * 1.14, h * 0.1, d * 1.14)} material={mat(PALETTE.pavement)} position={[0, h * 0.05, 0]} />
      <mesh geometry={boxGeo(w, upper, d)} material={glassMat(PALETTE.tealGlass)} position={[0, upper / 2, 0]} />
      {/* Horizontal floor bands break up the glass so it reads as storeys. */}
      {Array.from({ length: Math.max(3, Math.round(upper / 2.4)) }, (_, i) => (
        <mesh
          key={i}
          geometry={boxGeo(w * 1.03, 0.1, d * 1.03)}
          material={mat(PALETTE.white)}
          position={[0, 2.4 * (i + 1), 0]}
        />
      ))}
      {/* Lit interior at night */}
      <mesh
        geometry={boxGeo(w * 0.9, upper * 0.94, d * 0.9)}
        material={mat(PALETTE.amber, { emissive: PALETTE.amber, emissiveIntensity: light * 0.5, transparent: true, opacity: 0.16 + light * 0.24 })}
        position={[0, upper / 2, 0]}
      />
      {/* Service core rising above the glass */}
      <mesh geometry={boxGeo(w * 0.44, h * 0.14, d * 0.44)} material={mat(PALETTE.concrete)} position={[0, upper + h * 0.07, 0]} />
      <mesh geometry={cylinderGeo(0.05, 0.05, h * 0.16, 5)} material={mat(PALETTE.concreteDark)} position={[w * 0.12, upper + h * 0.22, 0]} />
    </group>
  );
}

function CultureHall({ w, d, h, light }: ModelProps): ReactElement {
  return (
    <group>
      <mesh geometry={boxGeo(w, h * 0.42, d)} material={mat(PALETTE.cream)} position={[0, h * 0.21, 0]} />
      <WindowBand w={w} d={d} y={h * 0.24} height={h * 0.22} light={light} colour={PALETTE.tealGlass} />
      {/* Curved shell roof, approximated with three tilted slabs. */}
      {[-1, 0, 1].map((s, i) => (
        <mesh
          key={i}
          geometry={boxGeo(w * 0.98, 0.22, d * 0.42)}
          material={mat(PALETTE.teal, { roughness: 0.42, metalness: 0.18 })}
          position={[0, h * 0.42 + h * (0.16 + Math.abs(s) * -0.05) , s * d * 0.29]}
          rotation={[s * 0.42, 0, 0]}
        />
      ))}
      {/* Glazed foyer */}
      <mesh
        geometry={boxGeo(w * 0.5, h * 0.34, d * 0.3)}
        material={glassMat(PALETTE.glass)}
        position={[0, h * 0.17, d * 0.56]}
      />
      <mesh geometry={boxGeo(w * 0.52, 0.14, d * 0.32)} material={mat(PALETTE.white)} position={[0, h * 0.34, d * 0.56]} />
      {/* Sculpture on the forecourt */}
      <mesh geometry={coneGeo(0.5, 2.2, 3)} material={mat(PALETTE.terracotta)} position={[-w * 0.36, 1.1, d * 0.62]} rotation={[0, 0.6, 0.14]} />
    </group>
  );
}

function BusDepot({ w, d, h, light }: ModelProps): ReactElement {
  return (
    <group>
      <mesh geometry={boxGeo(w, 0.1, d)} material={mat(PALETTE.road)} position={[0, 0.05, 0]} />
      {/* Bay markings */}
      {[-2, -1, 0, 1, 2].map((s) => (
        <mesh key={s} geometry={boxGeo(0.12, 0.02, d * 0.7)} material={mat(PALETTE.roadMarking)} position={[s * w * 0.17, 0.11, d * 0.1]} />
      ))}
      {/* Long canopy */}
      <mesh geometry={boxGeo(w * 0.96, 0.18, d * 0.5)} material={mat(PALETTE.teal, { roughness: 0.45 })} position={[0, h * 0.86, -d * 0.1]} />
      {[-0.42, -0.14, 0.14, 0.42].map((f, i) => (
        <mesh key={i} geometry={cylinderGeo(0.1, 0.1, h * 0.86, 6)} material={mat(PALETTE.concrete)} position={[w * f, h * 0.43, -d * 0.1]} />
      ))}
      {/* Workshop */}
      <mesh geometry={boxGeo(w * 0.34, h * 0.7, d * 0.24)} material={mat(PALETTE.sand)} position={[-w * 0.3, h * 0.35, d * 0.36]} />
      <WindowBand w={w * 0.34} d={d * 0.24} y={h * 0.5} height={0.4} light={light} colour={PALETTE.tealGlass} />
      <mesh geometry={boxGeo(w * 0.36, 0.14, d * 0.26)} material={mat(PALETTE.roofSlate)} position={[-w * 0.3, h * 0.7, d * 0.36]} />
      {/* Fuel point */}
      <mesh geometry={boxGeo(w * 0.2, 0.14, 1.2)} material={mat(PALETTE.warning)} position={[w * 0.32, h * 0.5, d * 0.34]} />
      <mesh geometry={cylinderGeo(0.09, 0.09, h * 0.5, 6)} material={mat(PALETTE.concreteDark)} position={[w * 0.32, h * 0.25, d * 0.34]} />
    </group>
  );
}

/* ------------------------------------------------------------------ *
 * Registry
 * ------------------------------------------------------------------ */

const GENERATORS: Record<BuildingModel, (props: ModelProps) => ReactElement> = {
  civic_hall: CivicHall,
  courthouse: Courthouse,
  hospital: Hospital,
  police: Police,
  interchange: Interchange,
  market: Market,
  apartments: Apartments,
  heritage_row: HeritageRow,
  clinic: Clinic,
  school: School,
  park: Park,
  pump_station: PumpStation,
  fire_station: FireStation,
  power_plant: PowerPlant,
  substation: Substation,
  sewage_plant: SewagePlant,
  waste_depot: WasteDepot,
  factory: Factory,
  logistics: Logistics,
  university: University,
  glass_tower: GlassTower,
  culture_hall: CultureHall,
  bus_depot: BusDepot,
};

export function BuildingModelMesh({
  model,
  ...props
}: ModelProps & { model: BuildingModel }): ReactElement {
  const Generator = GENERATORS[model];
  return <Generator {...props} />;
}

export const BUILDING_MODEL_IDS = Object.keys(GENERATORS) as BuildingModel[];
