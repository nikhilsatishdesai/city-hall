/**
 * Camera.
 *
 * A constrained isometric orbit: drag to rotate, wheel or pinch to zoom, and
 * eased flights to a focus target. The vertical angle is clamped so the city
 * always reads as a model on a table, and there is no free-fly — the brief is
 * explicit that the camera should never disorient the player.
 */
import { useEffect, useRef, type ReactElement } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { BASE_HALF, BUILDING_GEOMETRY_BY_ID, DISTRICT_FOCUS } from '@/data/content/city-layout';
import { useGameStore } from '@/state/store';

/**
 * Zoom is expressed as an orbit radius.
 *
 * The board is 80 units across, so with a 32-degree vertical field of view the
 * default has to sit near 155 for the whole city to fit in frame. Closing to 26
 * fills the screen with a single building.
 */
const MIN_RADIUS = 26;
const MAX_RADIUS = 240;
const DEFAULT_RADIUS = 155;
/** Polar angle limits, in radians from vertical. */
const MIN_POLAR = 0.5;
const MAX_POLAR = 1.16;
const DEFAULT_POLAR = 0.86;
const DEFAULT_AZIMUTH = Math.PI * 0.25;

interface CameraState {
  azimuth: number;
  polar: number;
  radius: number;
  target: THREE.Vector3;
}

export function CameraRig(): ReactElement {
  const { camera, gl } = useThree();
  const desired = useRef<CameraState>({
    azimuth: DEFAULT_AZIMUTH,
    polar: DEFAULT_POLAR,
    radius: DEFAULT_RADIUS,
    target: new THREE.Vector3(0, 0, 4),
  });
  const current = useRef<CameraState>({
    azimuth: DEFAULT_AZIMUTH,
    polar: DEFAULT_POLAR,
    radius: DEFAULT_RADIUS * 1.35,
    target: new THREE.Vector3(0, 0, 4),
  });
  const dragging = useRef(false);
  const lastPointer = useRef({ x: 0, y: 0 });
  const pinchDistance = useRef<number | null>(null);
  const reducedMotion = useGameStore((s) => s.prefs.reducedMotion);

  /* ---- pointer, wheel and touch input ---- */
  useEffect(() => {
    const element = gl.domElement;

    const onPointerDown = (event: PointerEvent): void => {
      // Only orbit with the primary button, and never when a UI element has focus.
      if (event.button !== 0) return;
      dragging.current = true;
      lastPointer.current = { x: event.clientX, y: event.clientY };
      element.setPointerCapture(event.pointerId);
    };

    const onPointerMove = (event: PointerEvent): void => {
      if (!dragging.current) return;
      const dx = event.clientX - lastPointer.current.x;
      const dy = event.clientY - lastPointer.current.y;
      lastPointer.current = { x: event.clientX, y: event.clientY };
      desired.current.azimuth -= dx * 0.006;
      desired.current.polar = THREE.MathUtils.clamp(
        desired.current.polar - dy * 0.004,
        MIN_POLAR,
        MAX_POLAR,
      );
    };

    const onPointerUp = (event: PointerEvent): void => {
      dragging.current = false;
      if (element.hasPointerCapture(event.pointerId)) {
        element.releasePointerCapture(event.pointerId);
      }
    };

    const onWheel = (event: WheelEvent): void => {
      event.preventDefault();
      const factor = Math.exp(event.deltaY * 0.0014);
      desired.current.radius = THREE.MathUtils.clamp(
        desired.current.radius * factor,
        MIN_RADIUS,
        MAX_RADIUS,
      );
    };

    const onTouchStart = (event: TouchEvent): void => {
      if (event.touches.length === 2) {
        const [a, b] = [event.touches[0]!, event.touches[1]!];
        pinchDistance.current = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      }
    };

    const onTouchMove = (event: TouchEvent): void => {
      if (event.touches.length === 2 && pinchDistance.current !== null) {
        event.preventDefault();
        const [a, b] = [event.touches[0]!, event.touches[1]!];
        const distance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
        const factor = pinchDistance.current / Math.max(1, distance);
        pinchDistance.current = distance;
        desired.current.radius = THREE.MathUtils.clamp(
          desired.current.radius * factor,
          MIN_RADIUS,
          MAX_RADIUS,
        );
      }
    };

    const onTouchEnd = (): void => {
      pinchDistance.current = null;
    };

    element.addEventListener('pointerdown', onPointerDown);
    element.addEventListener('pointermove', onPointerMove);
    element.addEventListener('pointerup', onPointerUp);
    element.addEventListener('pointercancel', onPointerUp);
    element.addEventListener('wheel', onWheel, { passive: false });
    element.addEventListener('touchstart', onTouchStart, { passive: true });
    element.addEventListener('touchmove', onTouchMove, { passive: false });
    element.addEventListener('touchend', onTouchEnd);

    return () => {
      element.removeEventListener('pointerdown', onPointerDown);
      element.removeEventListener('pointermove', onPointerMove);
      element.removeEventListener('pointerup', onPointerUp);
      element.removeEventListener('pointercancel', onPointerUp);
      element.removeEventListener('wheel', onWheel);
      element.removeEventListener('touchstart', onTouchStart);
      element.removeEventListener('touchmove', onTouchMove);
      element.removeEventListener('touchend', onTouchEnd);
    };
  }, [gl]);

  /* ---- keyboard: rotation, zoom, focus and reset ---- */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      // Never steal keys from a form control.
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      switch (event.key) {
        case 'ArrowLeft':
          desired.current.azimuth += 0.16;
          break;
        case 'ArrowRight':
          desired.current.azimuth -= 0.16;
          break;
        case 'ArrowUp':
          desired.current.polar = THREE.MathUtils.clamp(desired.current.polar - 0.07, MIN_POLAR, MAX_POLAR);
          break;
        case 'ArrowDown':
          desired.current.polar = THREE.MathUtils.clamp(desired.current.polar + 0.07, MIN_POLAR, MAX_POLAR);
          break;
        case '+':
        case '=':
          desired.current.radius = THREE.MathUtils.clamp(desired.current.radius * 0.86, MIN_RADIUS, MAX_RADIUS);
          break;
        case '-':
        case '_':
          desired.current.radius = THREE.MathUtils.clamp(desired.current.radius * 1.16, MIN_RADIUS, MAX_RADIUS);
          break;
        case 'f':
        case 'F': {
          const selection = useGameStore.getState().selection;
          if (selection.kind === 'building') {
            useGameStore.getState().requestCamera({ kind: 'building', id: selection.id });
          } else if (selection.kind === 'district') {
            useGameStore.getState().requestCamera({ kind: 'district', id: selection.id });
          }
          break;
        }
        case 'r':
        case 'R':
          useGameStore.getState().requestCamera({ kind: 'reset' });
          break;
        default:
          return;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  /* ---- respond to focus requests from the UI ---- */
  const cameraTarget = useGameStore((s) => s.cameraTarget);
  useEffect(() => {
    if (!cameraTarget) return;
    if (cameraTarget.kind === 'reset') {
      desired.current.azimuth = DEFAULT_AZIMUTH;
      desired.current.polar = DEFAULT_POLAR;
      desired.current.radius = DEFAULT_RADIUS;
      desired.current.target.set(0, 0, 4);
    } else if (cameraTarget.kind === 'building' && cameraTarget.id) {
      const geo = BUILDING_GEOMETRY_BY_ID[cameraTarget.id];
      if (geo) {
        desired.current.target.set(geo.x, geo.height * 0.4, geo.z);
        desired.current.radius = 46;
        desired.current.polar = 0.78;
      }
    } else if (cameraTarget.kind === 'district' && cameraTarget.id) {
      const focus = DISTRICT_FOCUS[cameraTarget.id as keyof typeof DISTRICT_FOCUS];
      if (focus) {
        desired.current.target.set(focus.x, 0, focus.z);
        // Enough radius to frame the district's blocks plus a little context.
        desired.current.radius = Math.max(60, focus.radius * 2.6);
        desired.current.polar = 0.84;
      }
    }
    // Clear the request so the same target can be requested again later.
    useGameStore.setState({ cameraTarget: null });
  }, [cameraTarget]);

  /* ---- apply, with easing ---- */
  useFrame((_, delta) => {
    const cur = current.current;
    const des = desired.current;
    // Reduced motion snaps instead of gliding.
    const ease = reducedMotion ? 1 : 1 - Math.exp(-delta * 5.5);

    cur.azimuth += (des.azimuth - cur.azimuth) * ease;
    cur.polar += (des.polar - cur.polar) * ease;
    cur.radius += (des.radius - cur.radius) * ease;
    cur.target.lerp(des.target, ease);

    // Keep the look-at point over the board.
    cur.target.x = THREE.MathUtils.clamp(cur.target.x, -BASE_HALF, BASE_HALF);
    cur.target.z = THREE.MathUtils.clamp(cur.target.z, -BASE_HALF, BASE_HALF);

    const sinPolar = Math.sin(cur.polar);
    camera.position.set(
      cur.target.x + cur.radius * sinPolar * Math.sin(cur.azimuth),
      cur.target.y + cur.radius * Math.cos(cur.polar),
      cur.target.z + cur.radius * sinPolar * Math.cos(cur.azimuth),
    );
    camera.lookAt(cur.target);
    // Keep the near/far planes tight around the board for depth precision.
    if (camera instanceof THREE.PerspectiveCamera) {
      camera.near = Math.max(1, cur.radius * 0.08);
      camera.far = cur.radius + BASE_HALF * 4;
      camera.updateProjectionMatrix();
    }
  });

  return <group />;
}
