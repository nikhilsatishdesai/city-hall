/**
 * The city scene.
 *
 * Assembles the diorama. Everything below this point reads from the throttled
 * visual snapshot rather than the store, so simulation changes never trigger a
 * React re-render of the 3D tree.
 */
import { Suspense, useMemo, type ReactElement } from 'react';
import { Canvas } from '@react-three/fiber';
import * as THREE from 'three';
import { Buildings } from './buildings/Buildings';
import { CameraRig } from './camera/CameraRig';
import { Citizens } from './agents/Citizens';
import { Diorama } from './base/Diorama';
import { Effects } from './effects/Effects';
import { IncidentMarkers } from './markers/IncidentMarkers';
import { Lighting } from './Lighting';
import { OverlayLayer } from './overlays/OverlayLayer';
import { Props } from './props/Props';
import { Roads } from './roads/Roads';
import { Vehicles } from './vehicles/Vehicles';
import { SnapshotContext, useSnapshotSource } from './snapshot';
import { useGameStore } from '@/state/store';

/** Sits inside the Canvas and owns the snapshot the rest of the scene reads. */
function SceneContents(): ReactElement {
  const snapshot = useSnapshotSource();
  return (
    <SnapshotContext.Provider value={snapshot}>
      <Lighting />
      <CameraRig />
      <Diorama />
      <Roads />
      <Buildings />
      <Props />
      <Vehicles />
      <Citizens />
      <Effects />
      <OverlayLayer />
      <IncidentMarkers />
    </SnapshotContext.Provider>
  );
}

const DPR_BY_QUALITY: Record<string, [number, number]> = {
  high: [1, 2],
  medium: [0.85, 1.4],
  low: [0.6, 1],
};

export function CityScene(): ReactElement {
  const quality = useGameStore((s) => s.prefs.quality);
  const resolved = quality === 'auto' ? 'high' : quality;
  const dpr = DPR_BY_QUALITY[resolved] ?? [1, 2];
  const antialias = resolved !== 'low';

  // A soft sky gradient behind the board.
  const background = useMemo(() => new THREE.Color('#dcd3c4'), []);

  return (
    <Canvas
      dpr={dpr}
      shadows={resolved !== 'low'}
      gl={{ antialias, powerPreference: 'high-performance', alpha: false }}
      camera={{ fov: 32, near: 1, far: 400, position: [70, 70, 70] }}
      onCreated={({ scene, gl }) => {
        scene.background = background;
        scene.fog = new THREE.Fog(background, 150, 320);
        gl.toneMapping = THREE.ACESFilmicToneMapping;
        gl.toneMappingExposure = 1.06;
      }}
      // The scene handles its own pointer input; stop the browser from also
      // treating drags as text selection.
      style={{ touchAction: 'none' }}
    >
      <Suspense fallback={null}>
        <SceneContents />
      </Suspense>
    </Canvas>
  );
}
