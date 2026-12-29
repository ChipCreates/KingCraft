import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  inCheck,
  kingSquare,
  Move,
  Position,
  sqFile,
  sqRank,
} from '../engine/core';
import { Board3dMaterial, Piece3dMaterial, useAppSettings } from '../engine/settings';

export interface ChessBoard3DProps {
  position: Position;
  legalMoves: Move[];
  selectedSquare: number | null;
  lastMove?: Move | null;
  flipped?: boolean;
  onSquareClick?: (sq: number) => void;
  interactive?: boolean;
  maxWidthClass?: string;
}

/**
 * Blender exports +Y-up glTF where:
 *   Blender (file - 3.5, rank - 3.5, 0) -> Three.js (file - 3.5, 0, -(rank - 3.5))
 * So rank 0 (White back rank) sits at z = +3.5, rank 7 (Black back rank) at z = -3.5.
 */
function sqToWorld(sq: number): THREE.Vector3 {
  const f = sqFile(sq);
  const r = sqRank(sq);
  return new THREE.Vector3(f - 3.5, 0, 3.5 - r);
}

function worldToSq(x: number, z: number): number | null {
  const f = Math.round(x + 3.5);
  const r = Math.round(3.5 - z);
  if (f < 0 || f > 7 || r < 0 || r > 7) return null;
  return r * 8 + f;
}

function makeWoodCanvasTexture(
  colA: string,
  colB: string,
  size = 512,
  freq = 16
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = colA;
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = colB;
  ctx.globalAlpha = 0.34;
  for (let i = 0; i < freq * 6; i++) {
    ctx.lineWidth = 1.2 + (i % 4) * 1.1;
    const baseY = (i / (freq * 6)) * size;
    ctx.beginPath();
    for (let x = 0; x <= size; x += 16) {
      const wave =
        Math.sin((x / size) * Math.PI * 2 + i * 0.31) * 7 +
        Math.sin((x / size) * Math.PI * 5 + i * 0.13) * 3;
      const y = baseY + wave;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1.0;

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

function makeBoardTexture(
  light: string,
  dark: string,
  lightGrain: string,
  darkGrain: string,
  size = 1024
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const sq = size / 8;

  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const isLight = (f + r) % 2 === 0;
      ctx.fillStyle = isLight ? light : dark;
      ctx.fillRect(f * sq, r * sq, sq, sq);

      ctx.strokeStyle = isLight ? lightGrain : darkGrain;
      ctx.globalAlpha = 0.30;
      for (let i = 0; i < 14; i++) {
        ctx.lineWidth = 1 + (i % 3) * 1.2;
        const y0 = r * sq + (i / 14) * sq;
        ctx.beginPath();
        for (let dx = 0; dx <= sq; dx += 12) {
          const y = y0 + Math.sin((dx / sq) * Math.PI * 2 + i * 0.6 + f) * 4;
          if (dx === 0) ctx.moveTo(f * sq + dx, y);
          else ctx.lineTo(f * sq + dx, y);
        }
        ctx.stroke();
      }
      ctx.globalAlpha = 1.0;
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

const BOARD_MAT_SPECS: Record<
  Exclude<Board3dMaterial, 'marble'>,
  { light: string; dark: string; lGrain: string; dGrain: string; frameA: string; frameB: string; roughness: number }
> = {
  wood: { light: '#d6b687', dark: '#4a2b17', lGrain: '#b48d59', dGrain: '#2f190c', frameA: '#381d0e', frameB: '#1d0d05', roughness: 0.28 },
  emerald: { light: '#e8e6d6', dark: '#1e4d36', lGrain: '#c6c3ad', dGrain: '#113021', frameA: '#162f23', frameB: '#0c1c14', roughness: 0.22 },
  oak: { light: '#e4cca6', dark: '#8d5b34', lGrain: '#c4a678', dGrain: '#663f21', frameA: '#5f3b21', frameB: '#3d2413', roughness: 0.34 },
  obsidian: { light: '#6a7280', dark: '#141821', lGrain: '#505866', dGrain: '#0a0d13', frameA: '#0c1018', frameB: '#05070b', roughness: 0.16 },
};

export const ChessBoard3D: React.FC<ChessBoard3DProps> = ({
  position,
  legalMoves,
  selectedSquare,
  lastMove = null,
  flipped = false,
  onSquareClick,
  interactive = true,
  maxWidthClass = 'max-w-[560px]',
}) => {
  const { settings } = useAppSettings();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');

  // Keep latest callbacks/props in refs so the animation loop & pointer handler never go stale
  const onSquareClickRef = useRef(onSquareClick);
  onSquareClickRef.current = onSquareClick;
  const interactiveRef = useRef(interactive);
  interactiveRef.current = interactive;

  const sceneRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    piecesGroup: THREE.Group;
    overlaysGroup: THREE.Group;
    boardObj: THREE.Object3D | null;
    woodBoardOverlay: THREE.Mesh;
    boardMats: Record<Exclude<Board3dMaterial, 'marble'>, { board: THREE.MeshPhysicalMaterial; frame: THREE.MeshPhysicalMaterial }>;
    pieceMats: Record<Piece3dMaterial, { w: THREE.MeshPhysicalMaterial; b: THREE.MeshPhysicalMaterial }>;
    origBoardMats: Map<THREE.Mesh, THREE.Material | THREE.Material[]>;
    origPieceMats: Map<THREE.Mesh, THREE.Material | THREE.Material[]>;
    templates: Partial<Record<string, THREE.Object3D>>;
    lowpolyTemplates: Partial<Record<string, THREE.Object3D>>;
    artisanTemplates: Partial<Record<string, THREE.Object3D>>;
    hitPlane: THREE.Mesh;
    animPieces: { obj: THREE.Object3D; from: THREE.Vector3; to: THREE.Vector3; start: number }[];
  } | null>(null);

  const prevFlippedRef = useRef<boolean>(flipped);

  // Initialize Three.js scene & load Blender GLB once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let disposed = false;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    } catch {
      setStatus('error');
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.92;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setSize(container.clientWidth || 500, container.clientHeight || 500);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    scene.environmentIntensity = 0.42;

    const camera = new THREE.PerspectiveCamera(
      36,
      (container.clientWidth || 1) / (container.clientHeight || 1),
      0.1,
      100
    );
    camera.position.set(0, 9.6, flipped ? -10.8 : 10.8);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.enablePan = false;
    controls.minDistance = 6.2;
    controls.maxDistance = 20;
    controls.minPolarAngle = 0.18;
    controls.maxPolarAngle = Math.PI / 2 - 0.14;
    controls.target.set(0, 0.25, 0);
    controls.update();

    // Balanced studio lighting matching the Blender Cycles preview
    const hemi = new THREE.HemisphereLight(0xf6f0e4, 0x16233c, 0.35);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff0d2, 1.35);
    keyLight.position.set(7, 13, 8);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 35;
    keyLight.shadow.camera.left = -6.5;
    keyLight.shadow.camera.right = 6.5;
    keyLight.shadow.camera.top = 6.5;
    keyLight.shadow.camera.bottom = -6.5;
    keyLight.shadow.bias = -0.0005;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xb2ccf5, 0.5);
    rimLight.position.set(-8, 7, -8);
    scene.add(rimLight);

    // Invisible raycast plane matching the 8x8 playing field (y = 0)
    const hitPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(8, 8),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    hitPlane.rotation.x = -Math.PI / 2;
    hitPlane.position.y = 0.01;
    scene.add(hitPlane);

    const piecesGroup = new THREE.Group();
    const overlaysGroup = new THREE.Group();
    scene.add(overlaysGroup);
    scene.add(piecesGroup);

    // Procedural textures & PBR materials for all selectable 3D board & piece materials (0 extra downloads!)
    const disposableTex: THREE.Texture[] = [];
    const disposableMat: THREE.Material[] = [];
    const trackTex = (t: THREE.CanvasTexture) => { disposableTex.push(t); return t; };
    const trackMat = (m: THREE.MeshPhysicalMaterial) => { disposableMat.push(m); return m; };

    const boardMats = {} as Record<
      Exclude<Board3dMaterial, 'marble'>,
      { board: THREE.MeshPhysicalMaterial; frame: THREE.MeshPhysicalMaterial }
    >;
    (Object.keys(BOARD_MAT_SPECS) as Exclude<Board3dMaterial, 'marble'>[]).forEach((id) => {
      const sp = BOARD_MAT_SPECS[id];
      boardMats[id] = {
        board: trackMat(
          new THREE.MeshPhysicalMaterial({
            map: trackTex(makeBoardTexture(sp.light, sp.dark, sp.lGrain, sp.dGrain, 1024)),
            roughness: sp.roughness,
            metalness: id === 'obsidian' ? 0.12 : 0.0,
            clearcoat: id === 'oak' ? 0.22 : 0.45,
            clearcoatRoughness: 0.16,
          })
        ),
        frame: trackMat(
          new THREE.MeshPhysicalMaterial({
            map: trackTex(makeWoodCanvasTexture(sp.frameA, sp.frameB, 512, 16)),
            roughness: sp.roughness,
            metalness: id === 'obsidian' ? 0.15 : 0.0,
            clearcoat: 0.48,
            clearcoatRoughness: 0.15,
          })
        ),
      };
    });

    const boxwoodTex = trackTex(makeWoodCanvasTexture('#e4cfab', '#b89464', 512, 18));
    const ebonyTex = trackTex(makeWoodCanvasTexture('#241c17', '#100b08', 512, 18));
    const ivoryTex = trackTex(makeWoodCanvasTexture('#f3ebd8', '#ded0b4', 512, 14));
    const rosewoodTex = trackTex(makeWoodCanvasTexture('#6a281d', '#3a130d', 512, 16));
    const pieceMats: Record<Piece3dMaterial, { w: THREE.MeshPhysicalMaterial; b: THREE.MeshPhysicalMaterial }> = {
      classic: {
        w: trackMat(new THREE.MeshPhysicalMaterial({ map: boxwoodTex, roughness: 0.24, metalness: 0.0, clearcoat: 0.48, clearcoatRoughness: 0.16 })),
        b: trackMat(new THREE.MeshPhysicalMaterial({ map: ebonyTex, roughness: 0.26, metalness: 0.02, clearcoat: 0.54, clearcoatRoughness: 0.15 })),
      },
      marble: {
        w: trackMat(new THREE.MeshPhysicalMaterial({ color: 0xeae8e3, roughness: 0.18, metalness: 0.02, clearcoat: 0.65, clearcoatRoughness: 0.12 })),
        b: trackMat(new THREE.MeshPhysicalMaterial({ color: 0x1a1c20, roughness: 0.16, metalness: 0.04, clearcoat: 0.72, clearcoatRoughness: 0.10 })),
      },
      brass: {
        w: trackMat(new THREE.MeshPhysicalMaterial({ color: 0xdab458, roughness: 0.22, metalness: 0.92, clearcoat: 0.35 })),
        b: trackMat(new THREE.MeshPhysicalMaterial({ color: 0x2e3640, roughness: 0.24, metalness: 0.88, clearcoat: 0.35 })),
      },
      glass: {
        w: trackMat(new THREE.MeshPhysicalMaterial({ color: 0xd8ebfc, roughness: 0.08, metalness: 0.0, transparent: true, opacity: 0.62, clearcoat: 1.0 })),
        b: trackMat(new THREE.MeshPhysicalMaterial({ color: 0x1e2c3d, roughness: 0.08, metalness: 0.05, transparent: true, opacity: 0.72, clearcoat: 1.0 })),
      },
      ivory: {
        w: trackMat(new THREE.MeshPhysicalMaterial({ map: ivoryTex, roughness: 0.18, metalness: 0.0, clearcoat: 0.60, clearcoatRoughness: 0.12 })),
        b: trackMat(new THREE.MeshPhysicalMaterial({ map: rosewoodTex, roughness: 0.22, metalness: 0.0, clearcoat: 0.56, clearcoatRoughness: 0.14 })),
      },
    };

    const woodBoardOverlay = new THREE.Mesh(
      new THREE.PlaneGeometry(8.02, 8.02),
      boardMats.wood.board
    );
    woodBoardOverlay.rotation.x = -Math.PI / 2;
    woodBoardOverlay.position.y = 0.002;
    woodBoardOverlay.receiveShadow = true;
    woodBoardOverlay.visible = false;
    scene.add(woodBoardOverlay);

    sceneRef.current = {
      renderer,
      scene,
      camera,
      controls,
      piecesGroup,
      overlaysGroup,
      boardObj: null,
      woodBoardOverlay,
      boardMats,
      pieceMats,
      origBoardMats: new Map(),
      origPieceMats: new Map(),
      templates: {},
      lowpolyTemplates: {},
      artisanTemplates: {},
      hitPlane,
      animPieces: [],
    };

    // Load Blender-exported GLB from local public/models/ (100% offline, same-origin)
    const loader = new GLTFLoader();
    const modelUrl = `${import.meta.env.BASE_URL}models/chess_set.glb`;
    loader.load(
      modelUrl,
      (gltf) => {
        if (disposed || !sceneRef.current) return;
        const root = gltf.scene;
        const templates: Partial<Record<string, THREE.Object3D>> = {};
        const toDetach: THREE.Object3D[] = [];

        // Match exact top-level piece nodes (Piece_w_k .. Piece_w_p, Piece_b_k .. Piece_b_p)
        // or fallback legacy Piece_k .. Piece_p.
        const origBoardMats = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
        const origPieceMats = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
        let boardObj: THREE.Object3D | null = null;
        for (const child of [...root.children]) {
          const m = /^Piece_([wb])_([kqrbnp])$/.exec(child.name);
          if (m) {
            templates[`${m[1]}_${m[2]}`] = child;
            toDetach.push(child);
          } else if (child.name === 'Board') {
            boardObj = child;
          }
        }
        root.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            const mesh = obj as THREE.Mesh;
            const isBoardPart = mesh.name === 'Board' || mesh.parent?.name === 'Board';
            mesh.castShadow = !isBoardPart;
            mesh.receiveShadow = true;
            if (isBoardPart) origBoardMats.set(mesh, mesh.material);
            else origPieceMats.set(mesh, mesh.material);
          }
        });

        // Keep only the board in the static scene; clone template pieces dynamically
        for (const p of toDetach) {
          p.parent?.remove(p);
          p.position.set(0, 0, 0);
        }
        scene.add(root);
        sceneRef.current.boardObj = boardObj;
        sceneRef.current.origBoardMats = origBoardMats;
        sceneRef.current.origPieceMats = origPieceMats;
        sceneRef.current.templates = templates;
        setStatus('ready');
      },
      undefined,
      () => {
        if (!disposed) setStatus('error');
      }
    );

    // Also load the optional ultra-compact low-poly piece set (works with both wood & marble)
    loader.load(
      `${import.meta.env.BASE_URL}models/chess_lowpoly.glb`,
      (lpGltf) => {
        if (disposed || !sceneRef.current) return;
        const lpMap: Partial<Record<string, THREE.Object3D>> = {};
        for (const child of [...lpGltf.scene.children]) {
          const m = /^Piece_([kqrbnp])$/.exec(child.name);
          if (m) {
            lpMap[m[1]] = child;
          }
        }
        sceneRef.current.lowpolyTemplates = lpMap;
      },
      undefined,
      () => {
        // Optional alternate piece set
      }
    );

    // Also load the optional ultra-detailed spiral-fluted Artisan piece set
    loader.load(
      `${import.meta.env.BASE_URL}models/chess_artisan.glb`,
      (artGltf) => {
        if (disposed || !sceneRef.current) return;
        const artMap: Partial<Record<string, THREE.Object3D>> = {};
        for (const child of [...artGltf.scene.children]) {
          const m = /^Piece_([kqrbnp])$/.exec(child.name);
          if (m) {
            artMap[m[1]] = child;
          }
        }
        sceneRef.current.artisanTemplates = artMap;
      },
      undefined,
      () => {
        // Optional alternate piece set
      }
    );

    // Click vs orbit-drag detection
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    let downX = 0;
    let downY = 0;

    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!interactiveRef.current || !onSquareClickRef.current) return;
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return; // user orbited
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObject(hitPlane, false);
      if (hits.length === 0) return;
      const pt = hits[0].point;
      const sq = worldToSq(pt.x, pt.z);
      if (sq !== null) {
        onSquareClickRef.current(sq);
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    // Resize observer
    const ro = new ResizeObserver(() => {
      if (disposed) return;
      const w = container.clientWidth || 1;
      const h = container.clientHeight || 1;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(container);

    // Render loop
    let rafId = 0;
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      controls.update();
      const s = sceneRef.current;
      if (s && s.animPieces.length > 0) {
        const now = performance.now();
        const dur = 160;
        const remaining: typeof s.animPieces = [];
        for (const a of s.animPieces) {
          const t = Math.min(1, (now - a.start) / dur);
          const eased = 1 - Math.pow(1 - t, 3);
          a.obj.position.lerpVectors(a.from, a.to, eased);
          // Subtle graceful arc lift while gliding
          a.obj.position.y = Math.sin(eased * Math.PI) * 0.35;
          if (t < 1) remaining.push(a);
          else a.obj.position.copy(a.to);
        }
        s.animPieces = remaining;
      }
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
      disposableTex.forEach((t) => t.dispose());
      disposableMat.forEach((m) => m.dispose());
      envTex.dispose();
      pmrem.dispose();
      renderer.dispose();
      sceneRef.current = null;
    };
  }, []);

  // Rotate camera smoothly to opposite side when flipped changes
  useEffect(() => {
    const s = sceneRef.current;
    if (!s || prevFlippedRef.current === flipped) return;
    prevFlippedRef.current = flipped;
    s.camera.position.z = -s.camera.position.z;
    s.camera.position.x = -s.camera.position.x;
    s.controls.update();
  }, [flipped]);

  const checkedKingSq = useMemo(
    () => (inCheck(position) ? kingSquare(position, position.sideToMove) : -1),
    [position]
  );

  // Sync 32 pieces from React chess Position state
  useEffect(() => {
    const s = sceneRef.current;
    if (!s || status !== 'ready') return;

    while (s.piecesGroup.children.length > 0) {
      s.piecesGroup.remove(s.piecesGroup.children[0]);
    }
    s.animPieces = [];

    const boardMatId = settings.board3dMaterial;
    const pieceMatId = settings.piece3dMaterial;
    const useCustomBoard = boardMatId !== 'marble';
    const useLowpoly =
      settings.board3dPieceSet === 'lowpoly' && Object.keys(s.lowpolyTemplates).length > 0;
    const useArtisan =
      settings.board3dPieceSet === 'artisan' && Object.keys(s.artisanTemplates).length > 0;
    const useOrigStauntonMarble = !useLowpoly && !useArtisan && pieceMatId === 'marble';

    s.woodBoardOverlay.visible = useCustomBoard;
    if (useCustomBoard) {
      const bm = s.boardMats[boardMatId];
      s.woodBoardOverlay.material = bm.board;
      s.origBoardMats.forEach((_orig, mesh) => {
        mesh.material = bm.frame;
      });
    } else {
      s.origBoardMats.forEach((origMat, mesh) => {
        mesh.material = origMat;
      });
    }

    for (let sq = 0; sq < 64; sq++) {
      const piece = position.board[sq];
      if (!piece) continue;
      const tmpl = useArtisan
        ? s.artisanTemplates[piece.kind]
        : useLowpoly
          ? s.lowpolyTemplates[piece.kind]
          : s.templates[`${piece.color}_${piece.kind}`];
      if (!tmpl) continue;

      const clone = tmpl.clone(true);
      clone.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const mesh = child as THREE.Mesh;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          if (!useOrigStauntonMarble) {
            const origMat = mesh.material as THREE.MeshStandardMaterial;
            if (!origMat?.name?.toLowerCase().includes('felt')) {
              const pm = s.pieceMats[pieceMatId];
              mesh.material = piece.color === 'w' ? pm.w : pm.b;
            }
          }
        }
      });

      const targetPos = sqToWorld(sq);
      clone.position.copy(targetPos);

      // Staunton & Low-Poly knights default to +Z (flip White PI); Artisan defaults to -Z (flip Black PI).
      if (piece.kind === 'n') {
        clone.rotation.y = useArtisan
          ? piece.color === 'w' ? 0 : Math.PI
          : piece.color === 'w' ? Math.PI : 0;
      }

      if (settings.pieceAnimations && lastMove && lastMove.to === sq) {
        const fromPos = sqToWorld(lastMove.from);
        clone.position.copy(fromPos);
        s.animPieces.push({
          obj: clone,
          from: fromPos,
          to: targetPos,
          start: performance.now(),
        });
      }

      s.piecesGroup.add(clone);
    }
  }, [position, lastMove, status, settings.pieceAnimations, settings.board3dMaterial, settings.board3dPieceSet, settings.piece3dMaterial]);

  // Sync square highlights (selected, legal targets, lastMove, check)
  useEffect(() => {
    const s = sceneRef.current;
    if (!s) return;

    while (s.overlaysGroup.children.length > 0) {
      const child = s.overlaysGroup.children[0] as THREE.Mesh;
      s.overlaysGroup.remove(child);
      child.geometry?.dispose();
      if (Array.isArray(child.material)) child.material.forEach((m) => m.dispose());
      else child.material?.dispose();
    }

    const addSquareHighlight = (sq: number, color: number, opacity: number, y = 0.008) => {
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(0.96, 0.96),
        new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity,
          depthWrite: false,
        })
      );
      mesh.rotation.x = -Math.PI / 2;
      const p = sqToWorld(sq);
      mesh.position.set(p.x, y, p.z);
      s.overlaysGroup.add(mesh);
    };

    if (lastMove) {
      addSquareHighlight(lastMove.from, 0xe5b84b, 0.32, 0.006);
      addSquareHighlight(lastMove.to, 0xe5b84b, 0.42, 0.006);
    }

    if (selectedSquare !== null) {
      addSquareHighlight(selectedSquare, 0xe5b84b, 0.58, 0.01);
    }

    if (checkedKingSq >= 0) {
      addSquareHighlight(checkedKingSq, 0xba1a1a, 0.65, 0.012);
    }

    if (settings.showLegalMoves && selectedSquare !== null) {
      for (const mv of legalMoves) {
        if (mv.from !== selectedSquare) continue;
        const occupied = Boolean(position.board[mv.to]);
        const geo = occupied
          ? new THREE.RingGeometry(0.32, 0.43, 32)
          : new THREE.CircleGeometry(0.15, 24);
        const mat = new THREE.MeshBasicMaterial({
          color: 0xe5b84b,
          transparent: true,
          opacity: 0.78,
          depthWrite: false,
        });
        const disc = new THREE.Mesh(geo, mat);
        disc.rotation.x = -Math.PI / 2;
        const p = sqToWorld(mv.to);
        disc.position.set(p.x, 0.015, p.z);
        s.overlaysGroup.add(disc);
      }
    }
  }, [selectedSquare, legalMoves, lastMove, checkedKingSq, position.board, settings.showLegalMoves]);

  if (status === 'error') {
    return (
      <div
        className={`w-full ${maxWidthClass} aspect-square rounded-xl bg-[#111B2E] border border-[#2B3B59] flex flex-col items-center justify-center p-6 text-center gap-2`}
      >
        <p className="text-sm font-semibold text-[#F2F5FA]">3D Board Unavailable</p>
        <p className="text-xs text-[#B4C0D4]">
          WebGL or the local 3D model could not load on this device. Switch back to the 2D board in
          the toolbar or Settings.
        </p>
      </div>
    );
  }

  return (
    <div
      className={`w-full ${maxWidthClass} aspect-square rounded-xl overflow-hidden border-2 border-[#3D2414] bg-gradient-to-b from-[#0E1A30] via-[#0B1220] to-[#080D18] relative`}
    >
      <div ref={containerRef} className="w-full h-full touch-none cursor-grab active:cursor-grabbing" />
      {status === 'loading' && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#080D18]/80 text-xs font-semibold text-[#E5B84B]">
          Loading Blender 3D Chess Set...
        </div>
      )}
      <div className="pointer-events-none absolute bottom-2 right-2.5 text-[10px] font-mono text-[#B4C0D4]/70">
        Drag to orbit · Scroll to zoom · Click to move
      </div>
    </div>
  );
};
