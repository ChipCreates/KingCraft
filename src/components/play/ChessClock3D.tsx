import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Color } from '../../engine/core';
import { formatChessClock } from '../../hooks/useChessGame';

interface ChessClock3DProps {
  whiteMs: number;
  blackMs: number;
  activeSide: Color | null;
  paused: boolean;
  flaggedSide: Color | null;
  whiteMoves: number;
  blackMoves: number;
  onPressSide: (side: Color) => void;
}

export const ChessClock3D: React.FC<ChessClock3DProps> = ({
  whiteMs,
  blackMs,
  activeSide,
  paused,
  flaggedSide,
  whiteMoves,
  blackMoves,
  onPressSide,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');

  const stateRef = useRef({ whiteMs, blackMs, activeSide, paused, flaggedSide });
  stateRef.current = { whiteMs, blackMs, activeSide, paused, flaggedSide };
  const onPressRef = useRef(onPressSide);
  onPressRef.current = onPressSide;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let disposed = false;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      setStatus('error');
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.92;
    renderer.setSize(container.clientWidth || 500, container.clientHeight || 320);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    scene.environmentIntensity = 0.45;

    const camera = new THREE.PerspectiveCamera(
      36,
      (container.clientWidth || 1) / (container.clientHeight || 1),
      0.1,
      100
    );
    camera.position.set(1.2, 2.35, 6.2);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.enablePan = false;
    controls.minDistance = 4.0;
    controls.maxDistance = 11.0;
    controls.minPolarAngle = 0.35;
    controls.maxPolarAngle = Math.PI / 2 - 0.05;
    controls.target.set(0, 1.32, 0);
    controls.update();

    const hemi = new THREE.HemisphereLight(0xf6f0e4, 0x16233c, 0.85);
    scene.add(hemi);
    const key = new THREE.DirectionalLight(0xfff0d2, 2.4);
    key.position.set(5, 7, 6);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x9cbbe8, 1.0);
    rim.position.set(-5, 4, -5);
    scene.add(rim);

    let leftMin: THREE.Object3D | null = null;
    let rightMin: THREE.Object3D | null = null;
    let leftHour: THREE.Object3D | null = null;
    let rightHour: THREE.Object3D | null = null;
    let leftFlag: THREE.Object3D | null = null;
    let rightFlag: THREE.Object3D | null = null;
    let leftBtn: THREE.Object3D | null = null;
    let rightBtn: THREE.Object3D | null = null;
    let leftBtnRestY = 2.66;
    let rightBtnRestY = 2.66;

    const loader = new GLTFLoader();
    loader.load(
      `${import.meta.env.BASE_URL}models/chess_clock.glb`,
      (gltf) => {
        if (disposed) return;
        const root = gltf.scene;
        root.traverse((obj) => {
          if (obj.name === 'left_min') leftMin = obj;
          else if (obj.name === 'right_min') rightMin = obj;
          else if (obj.name === 'left_hour') leftHour = obj;
          else if (obj.name === 'right_hour') rightHour = obj;
          else if (obj.name === 'left_flag') leftFlag = obj;
          else if (obj.name === 'right_flag') rightFlag = obj;
          else if (obj.name === 'left_button') {
            leftBtn = obj;
            leftBtnRestY = obj.position.y;
          } else if (obj.name === 'right_button') {
            rightBtn = obj;
            rightBtnRestY = obj.position.y;
          }
        });
        scene.add(root);
        setStatus('ready');
      },
      undefined,
      () => {
        if (!disposed) setStatus('error');
      }
    );

    // Click left/right side of clock (or its brass plunger button) to switch turns
    let downX = 0;
    let downY = 0;
    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };
    const onPointerUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 8) return;
      const rect = renderer.domElement.getBoundingClientRect();
      const relX = (e.clientX - rect.left) / rect.width;
      onPressRef.current(relX < 0.5 ? 'w' : 'b');
    };
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    const ro = new ResizeObserver(() => {
      if (disposed) return;
      const w = container.clientWidth || 1;
      const h = container.clientHeight || 1;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(container);

    let rafId = 0;
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      controls.update();

      const st = stateRef.current;
      // Map remaining ms so 0:00 hits exactly 12 o'clock (like a mechanical tournament clock)
      const wMinFrac = (st.whiteMs / 3_600_000) * 2 * Math.PI;
      const bMinFrac = (st.blackMs / 3_600_000) * 2 * Math.PI;

      if (leftMin) leftMin.rotation.z = wMinFrac;
      if (rightMin) rightMin.rotation.z = bMinFrac;
      if (leftHour) leftHour.rotation.z = wMinFrac / 12;
      if (rightHour) rightHour.rotation.z = bMinFrac / 12;

      // Red tournament flag tilts slightly in the last 3 minutes and drops on flag
      if (leftFlag) {
        const targetRot =
          st.flaggedSide === 'w'
            ? -0.55
            : st.whiteMs < 180_000
              ? ((180_000 - st.whiteMs) / 180_000) * 0.25
              : 0;
        leftFlag.rotation.z += (targetRot - leftFlag.rotation.z) * 0.15;
      }
      if (rightFlag) {
        const targetRot =
          st.flaggedSide === 'b'
            ? -0.55
            : st.blackMs < 180_000
              ? ((180_000 - st.blackMs) / 180_000) * 0.25
              : 0;
        rightFlag.rotation.z += (targetRot - rightFlag.rotation.z) * 0.15;
      }

      // Depress active side's opponent button (real mechanical rocker behavior)
      const wTargetY =
        st.activeSide === 'b' && !st.paused ? leftBtnRestY - 0.11 : leftBtnRestY;
      const bTargetY =
        st.activeSide === 'w' && !st.paused ? rightBtnRestY - 0.11 : rightBtnRestY;
      if (leftBtn) leftBtn.position.y += (wTargetY - leftBtn.position.y) * 0.22;
      if (rightBtn) rightBtn.position.y += (bTargetY - rightBtn.position.y) * 0.22;

      renderer.render(scene, camera);
    };
    animate();

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      controls.dispose();
      envTex.dispose();
      pmrem.dispose();
      renderer.dispose();
    };
  }, []);

  if (status === 'error') {
    return (
      <div className="w-full h-[280px] rounded-2xl bg-[#111B2E] border border-[#2B3B59] flex items-center justify-center p-4 text-xs text-[#B4C0D4]">
        3D clock unavailable (WebGL disabled). Switch to 2D Clock above.
      </div>
    );
  }

  return (
    <div className="w-full space-y-2.5">
      <div className="relative w-full h-[280px] sm:h-[330px] rounded-2xl overflow-hidden border border-[#2B3B59] bg-gradient-to-b from-[#0E1A30] via-[#0B1220] to-[#080D18]">
        <div ref={containerRef} className="w-full h-full touch-none cursor-pointer" />
        {status === 'loading' && (
          <div className="absolute inset-0 flex items-center justify-center bg-[#080D18]/80 text-xs font-semibold text-[#E5B84B]">
            Loading Blender 3D Chess Clock...
          </div>
        )}
        <div className="pointer-events-none absolute bottom-2 left-0 right-0 text-center text-[10px] font-mono text-[#B4C0D4]/75">
          Tap left (White) or right (Black) to press plunger · Drag to orbit
        </div>
      </div>

      {/* Crisp accessible readout strip synced with the analog 3D hands */}
      <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => onPressSide('w')}
          className={`px-3.5 py-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
            flaggedSide === 'w'
              ? 'bg-[#3D1215] border-[#BA1A1A] text-[#FFB4AB]'
              : activeSide === 'w' && !paused
                ? 'bg-[#17243D] border-[#E5B84B] text-[#F2F5FA]'
                : 'bg-[#111B2E] border-[#2B3B59] text-[#B4C0D4]'
          }`}
        >
          <div className="text-[11px] font-semibold uppercase tracking-wider flex justify-between">
            <span>White</span>
            <span className="font-mono opacity-75">{whiteMoves}m</span>
          </div>
          <div className="font-mono text-2xl font-bold tabular-nums mt-0.5">
            {formatChessClock(whiteMs, true)}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onPressSide('b')}
          className={`px-3.5 py-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
            flaggedSide === 'b'
              ? 'bg-[#3D1215] border-[#BA1A1A] text-[#FFB4AB]'
              : activeSide === 'b' && !paused
                ? 'bg-[#17243D] border-[#E5B84B] text-[#F2F5FA]'
                : 'bg-[#111B2E] border-[#2B3B59] text-[#B4C0D4]'
          }`}
        >
          <div className="text-[11px] font-semibold uppercase tracking-wider flex justify-between">
            <span>Black</span>
            <span className="font-mono opacity-75">{blackMoves}m</span>
          </div>
          <div className="font-mono text-2xl font-bold tabular-nums mt-0.5">
            {formatChessClock(blackMs, true)}
          </div>
        </button>
      </div>
    </div>
  );
};
