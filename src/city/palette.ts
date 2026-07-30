/**
 * Visual palette.
 *
 * Drawn from the supplied reference: warm sand and terracotta architecture,
 * teal glass and infrastructure accents, bright green planting, charcoal roads,
 * and a thick diorama base with earthy sides.
 */
import * as THREE from 'three';

export const PALETTE = {
  /* base and ground */
  baseSoil: '#6b4f3a',
  baseSoilDark: '#573f2e',
  baseRim: '#8a6a4f',
  grass: '#7cb342',
  grassDark: '#5f9433',
  pavement: '#d9d2c4',
  pavementDark: '#c2bbac',
  plaza: '#e0d8c8',
  carPark: '#9a958a',

  /* roads */
  road: '#3c3f45',
  roadDark: '#32353a',
  roadMarking: '#eae4d6',
  kerb: '#b8b1a2',

  /* architecture */
  sand: '#e8d3ac',
  sandLight: '#f2e4c6',
  cream: '#f4ece0',
  terracotta: '#d98457',
  terracottaDark: '#c06a41',
  brick: '#bf7250',
  roofTerracotta: '#c2663c',
  roofSlate: '#5c636e',
  roofGreen: '#3f8f6f',
  roofBlue: '#3f5f8f',
  concrete: '#cfc9bd',
  concreteDark: '#a8a29a',

  /* glass and accents */
  teal: '#3fa9a0',
  tealDeep: '#2b807a',
  tealGlass: '#6fc7c0',
  glass: '#9fd8d4',
  white: '#f7f4ee',

  /* nature and water */
  treeCanopy: '#4f9e3f',
  treeCanopyLight: '#67b34d',
  treeCanopyDark: '#3d7f32',
  trunk: '#7a5b3c',
  water: '#3f86b8',
  waterDeep: '#2f6b96',

  /* state and incident colours */
  critical: '#e2603f',
  warning: '#e6a13c',
  fire: '#f0682f',
  smoke: '#9a958f',
  amber: '#f0b429',
  blue: '#4a90d9',
  violet: '#8b6fd0',
  policeBlue: '#2f5fa8',
  ambulanceWhite: '#f4f4f2',
  fireRed: '#cf4433',
  repairOrange: '#e39338',
  selection: '#ffffff',
  good: '#5fbf7f',
} as const;

/** Overlay tints, one per overlay id. */
export const OVERLAY_COLOUR: Record<string, string> = {
  electricity: PALETTE.amber,
  water: PALETTE.blue,
  traffic: PALETTE.critical,
  emergency_coverage: '#5fbf9f',
  health_risk: '#e05f8f',
  crime_patrol: '#d95f5f',
  trust: '#5f9fd9',
  pollution: '#8f8f5f',
  maintenance: PALETTE.warning,
};

/**
 * Shared material cache.
 *
 * Every building, prop and road segment pulls from here so the whole city uses a
 * handful of materials. That keeps draw calls and GPU state changes low.
 */
const materialCache = new Map<string, THREE.MeshStandardMaterial>();

export interface MaterialOptions {
  roughness?: number;
  metalness?: number;
  emissive?: string;
  emissiveIntensity?: number;
  transparent?: boolean;
  opacity?: number;
  flatShading?: boolean;
}

/**
 * Materials whose emissive level tracks the day/night cycle: lit windows, signs
 * and interior glow. Registered here so one loop per frame can dim every window
 * in the city rather than cloning a material per building.
 */
const nightEmissive = new Map<THREE.MeshStandardMaterial, number>();

export function mat(colour: string, options: MaterialOptions = {}): THREE.MeshStandardMaterial {
  const key = `${colour}|${JSON.stringify(options)}`;
  const cached = materialCache.get(key);
  if (cached) return cached;
  const material = new THREE.MeshStandardMaterial({
    color: colour,
    roughness: options.roughness ?? 0.78,
    metalness: options.metalness ?? 0.04,
    flatShading: options.flatShading ?? true,
    transparent: options.transparent ?? false,
    opacity: options.opacity ?? 1,
    emissive: options.emissive ? new THREE.Color(options.emissive) : new THREE.Color('#000000'),
    emissiveIntensity: options.emissiveIntensity ?? 0,
  });
  materialCache.set(key, material);
  // Anything authored with an emissive amber glow is a light source that should
  // follow nightfall.
  if (options.emissive === PALETTE_AMBER && (options.emissiveIntensity ?? 0) > 0) {
    nightEmissive.set(material, options.emissiveIntensity ?? 0);
  }
  return material;
}

/** Amber is declared before PALETTE so `mat` can reference it during init. */
const PALETTE_AMBER = '#f0b429';

/**
 * Scale every night-sensitive material. `factor` is 0 in full daylight and 1 at
 * night; `blackout` further dims it when the grid is failing citywide.
 */
export function applyNightLighting(factor: number, blackout: number): void {
  const scale = Math.max(0, factor * (1 - blackout * 0.85));
  for (const [material, base] of nightEmissive) {
    material.emissiveIntensity = base * scale;
  }
}

/** Glass gets a lower roughness and a hint of transmission-like sheen. */
export function glassMat(colour: string = PALETTE.tealGlass): THREE.MeshStandardMaterial {
  return mat(colour, { roughness: 0.22, metalness: 0.12 });
}

/**
 * Building tint by visual state. Damage and stress read as colour *and* as
 * geometry changes elsewhere, so the cue is never colour alone.
 */
export function stateTint(state: string): { colour: string | null; emissive: number } {
  switch (state) {
    case 'stressed':
      return { colour: PALETTE.warning, emissive: 0.06 };
    case 'offline':
      return { colour: PALETTE.concreteDark, emissive: 0 };
    case 'damaged':
      return { colour: PALETTE.critical, emissive: 0.1 };
    case 'repairing':
      return { colour: PALETTE.repairOrange, emissive: 0.05 };
    case 'upgraded':
      return { colour: PALETTE.teal, emissive: 0.05 };
    default:
      return { colour: null, emissive: 0 };
  }
}

/** Shared geometry cache for repeated primitives. */
const geometryCache = new Map<string, THREE.BufferGeometry>();

export function boxGeo(w: number, h: number, d: number): THREE.BoxGeometry {
  const key = `box|${w.toFixed(3)}|${h.toFixed(3)}|${d.toFixed(3)}`;
  const cached = geometryCache.get(key);
  if (cached) return cached as THREE.BoxGeometry;
  const geo = new THREE.BoxGeometry(w, h, d);
  geometryCache.set(key, geo);
  return geo;
}

export function cylinderGeo(rTop: number, rBottom: number, h: number, segments = 8): THREE.CylinderGeometry {
  const key = `cyl|${rTop}|${rBottom}|${h}|${segments}`;
  const cached = geometryCache.get(key);
  if (cached) return cached as THREE.CylinderGeometry;
  const geo = new THREE.CylinderGeometry(rTop, rBottom, h, segments);
  geometryCache.set(key, geo);
  return geo;
}

export function coneGeo(r: number, h: number, segments = 6): THREE.ConeGeometry {
  const key = `cone|${r}|${h}|${segments}`;
  const cached = geometryCache.get(key);
  if (cached) return cached as THREE.ConeGeometry;
  const geo = new THREE.ConeGeometry(r, h, segments);
  geometryCache.set(key, geo);
  return geo;
}

export function sphereGeo(r: number, segments = 8): THREE.SphereGeometry {
  const key = `sph|${r}|${segments}`;
  const cached = geometryCache.get(key);
  if (cached) return cached as THREE.SphereGeometry;
  const geo = new THREE.SphereGeometry(r, segments, Math.max(4, segments / 2));
  geometryCache.set(key, geo);
  return geo;
}

/** Deterministic pseudo-random from a string key, for stable visual variation. */
export function hashNoise(key: string, salt = 0): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  // Map to [0, 1).
  return ((h >>> 0) % 100000) / 100000;
}
