/**
 * Lighting.
 *
 * Soft directional sun on a day/night arc, a strong ambient fill so nothing goes
 * black, and a hemisphere light to keep the palette warm. Shadows are restrained
 * and driven off the quality preset. Weather shifts the colour temperature rather
 * than being simulated.
 */
import { memo, useMemo, useRef, type ReactElement } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { BASE_HALF } from '@/data/content/city-layout';
import { applyNightLighting } from './palette';
import { useSnapshotRef } from './snapshot';
import { useGameStore } from '@/state/store';

const DAY_SUN = new THREE.Color('#fff2d8');
const DUSK_SUN = new THREE.Color('#ffb27a');
const NIGHT_SUN = new THREE.Color('#5f7099');
const DAY_AMBIENT = new THREE.Color('#cfe0f0');
const NIGHT_AMBIENT = new THREE.Color('#2c3550');
const STORM_SUN = new THREE.Color('#9fb0c4');
const HEAT_SUN = new THREE.Color('#ffd9a0');

const SHADOW_MAP: Record<string, number> = {
  high: 2048,
  medium: 1024,
  low: 0,
};

export const Lighting = memo(function Lighting(): ReactElement {
  const sunRef = useRef<THREE.DirectionalLight>(null);
  const ambientRef = useRef<THREE.AmbientLight>(null);
  const hemiRef = useRef<THREE.HemisphereLight>(null);
  const snapshot = useSnapshotRef();
  const quality = useGameStore((s) => s.prefs.quality);
  const resolved = quality === 'auto' ? 'high' : quality;
  const shadowSize = SHADOW_MAP[resolved] ?? 2048;

  const sunColour = useMemo(() => new THREE.Color(), []);
  const ambientColour = useMemo(() => new THREE.Color(), []);

  useFrame(() => {
    const snap = snapshot.current;
    const sun = sunRef.current;
    const ambient = ambientRef.current;
    if (!snap || !sun || !ambient) return;

    // The sun rides an arc across the board through the day.
    const angle = (snap.dayFraction - 0.25) * Math.PI * 2;
    const height = Math.sin(angle);
    const radius = BASE_HALF * 1.5;
    sun.position.set(Math.cos(angle) * radius, Math.max(6, height * BASE_HALF * 1.4 + 8), radius * 0.55);

    const light = snap.daylight;
    // Warm at the edges of the day, neutral at midday, cool at night.
    if (light > 0.5) {
      sunColour.copy(DUSK_SUN).lerp(DAY_SUN, (light - 0.5) * 2);
    } else {
      sunColour.copy(NIGHT_SUN).lerp(DUSK_SUN, light * 2);
    }
    // Weather tints the light.
    if (snap.weather === 'storm' || snap.weather === 'heavy_rain') {
      sunColour.lerp(STORM_SUN, 0.55 * snap.weatherIntensity);
    } else if (snap.weather === 'heatwave') {
      sunColour.lerp(HEAT_SUN, 0.4 * snap.weatherIntensity);
    }
    sun.color.lerp(sunColour, 0.06);

    const overcast =
      snap.weather === 'storm' ? 0.5 : snap.weather === 'heavy_rain' ? 0.35 : 0;
    sun.intensity += (Math.max(0.06, light * 1.5 * (1 - overcast)) - sun.intensity) * 0.06;

    ambientColour.copy(NIGHT_AMBIENT).lerp(DAY_AMBIENT, light);
    ambient.color.lerp(ambientColour, 0.06);
    // A generous floor so night is readable, per the visual spec.
    ambient.intensity += (0.55 + light * 0.5 - ambient.intensity) * 0.06;

    if (hemiRef.current) {
      hemiRef.current.intensity += (0.25 + light * 0.35 - hemiRef.current.intensity) * 0.06;
    }

    // Drive every window and street light from one place.
    let blackout = 0;
    for (const id of Object.keys(snap.districts)) {
      const district = snap.districts[id as keyof typeof snap.districts];
      if (district) blackout = Math.max(blackout, district.outage);
    }
    applyNightLighting(1 - light, blackout);
  });

  return (
    <group>
      <ambientLight ref={ambientRef} intensity={0.8} color="#cfe0f0" />
      <hemisphereLight ref={hemiRef} intensity={0.4} color="#e8f0ff" groundColor="#9a7a52" />
      <directionalLight
        ref={sunRef}
        position={[BASE_HALF, BASE_HALF, BASE_HALF * 0.6]}
        intensity={1.3}
        color="#fff2d8"
        castShadow={shadowSize > 0}
        shadow-mapSize-width={shadowSize || 512}
        shadow-mapSize-height={shadowSize || 512}
        shadow-camera-near={1}
        shadow-camera-far={BASE_HALF * 5}
        shadow-camera-left={-BASE_HALF * 1.2}
        shadow-camera-right={BASE_HALF * 1.2}
        shadow-camera-top={BASE_HALF * 1.2}
        shadow-camera-bottom={-BASE_HALF * 1.2}
        shadow-bias={-0.0008}
        shadow-normalBias={0.03}
      />
      {/* A cool fill from the opposite side keeps shadowed faces from going flat. */}
      <directionalLight position={[-BASE_HALF, BASE_HALF * 0.7, -BASE_HALF * 0.5]} intensity={0.28} color="#a8c4e0" />
    </group>
  );
});
