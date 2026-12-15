import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { ChevronDown, ChevronUp, RotateCcw } from 'lucide-react';
import {
  createBrushedMetalRoughnessTexture,
  createRadialShadowTexture,
  isSoftwareGl,
} from '../three/glProbe';

type FinishId = 'obsidian' | 'titanium' | 'crimson';
type CameraPresetId = 'hero' | 'top' | 'detail';

const FINISH_PRESETS: Record<
  FinishId,
  { label: string; chassisHex: number; ringHex: number; coreEmissive: number; swatch: string }
> = {
  obsidian: {
    label: 'Obsidian Violet',
    chassisHex: 0x151520,
    ringHex: 0x8b5cf6,
    coreEmissive: 0x06b6d4,
    swatch: '#8B5CF6',
  },
  titanium: {
    label: 'Brushed Titanium',
    chassisHex: 0x64748b,
    ringHex: 0x38bdf8,
    coreEmissive: 0x22d3ee,
    swatch: '#38BDF8',
  },
  crimson: {
    label: 'Crimson Sentinel',
    chassisHex: 0x1a1216,
    ringHex: 0xdc2626,
    coreEmissive: 0xf43f5e,
    swatch: '#DC2626',
  },
};

const CAMERA_PRESETS: Record<
  CameraPresetId,
  { label: string; pos: [number, number, number]; target: [number, number, number] }
> = {
  hero: { label: 'Three-Quarter', pos: [4.8, 3.0, 5.5], target: [0, 0.95, 0] },
  top: { label: 'Overhead', pos: [0.1, 6.8, 1.4], target: [0, 1.1, 0] },
  detail: { label: 'Core Macro', pos: [2.2, 1.85, 2.5], target: [0, 1.35, 0] },
};

export const SpatialStudio3D: React.FC = () => {
  const mountRef = useRef<HTMLDivElement>(null);

  const [explodeFactor, setExplodeFactor] = useState(0);
  const [finish, setFinish] = useState<FinishId>('obsidian');
  const [cameraPreset, setCameraPreset] = useState<CameraPresetId>('hero');
  const [autoRotate, setAutoRotate] = useState(false);
  const [wireframe, setWireframe] = useState(false);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [contextLost, setContextLost] = useState(false);

  const controlsStateRef = useRef({
    explodeTarget: 0,
    finish: 'obsidian' as FinishId,
    autoRotate: false,
    wireframe: false,
    cameraTargetPos: null as THREE.Vector3 | null,
    cameraLookTarget: null as THREE.Vector3 | null,
  });

  const requestRenderRef = useRef<() => void>(() => {});
  const applyFinishRef = useRef<(f: FinishId) => void>(() => {});
  const applyWireframeRef = useRef<(w: boolean) => void>(() => {});

  useEffect(() => {
    controlsStateRef.current.explodeTarget = explodeFactor;
    requestRenderRef.current();
  }, [explodeFactor]);

  useEffect(() => {
    controlsStateRef.current.finish = finish;
    applyFinishRef.current(finish);
    requestRenderRef.current();
  }, [finish]);

  useEffect(() => {
    controlsStateRef.current.autoRotate = autoRotate;
    requestRenderRef.current();
  }, [autoRotate]);

  useEffect(() => {
    controlsStateRef.current.wireframe = wireframe;
    applyWireframeRef.current(wireframe);
    requestRenderRef.current();
  }, [wireframe]);

  const handleSelectCameraPreset = (preset: CameraPresetId) => {
    setCameraPreset(preset);
    const spec = CAMERA_PRESETS[preset];
    controlsStateRef.current.cameraTargetPos = new THREE.Vector3(...spec.pos);
    controlsStateRef.current.cameraLookTarget = new THREE.Vector3(...spec.target);
    requestRenderRef.current();
  };

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const softwareGl = isSoftwareGl();
    const renderer = new THREE.WebGLRenderer({
      antialias: !softwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.setPixelRatio(softwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !softwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const width = Math.max(320, container.clientWidth);
    const height = Math.max(320, container.clientHeight);
    renderer.setSize(width, height);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => {
      setContextLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x090910);
    scene.fog = new THREE.FogExp2(0x090910, 0.045);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(44, width / height, 0.1, 80);
    camera.position.set(...CAMERA_PRESETS.hero.pos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(...CAMERA_PRESETS.hero.target);
    controls.enableDamping = !softwareGl;
    controls.dampingFactor = 0.07;
    controls.minDistance = 2.4;
    controls.maxDistance = 12;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.update();

    // Warm key + cool hemisphere + rim contrast lighting
    const hemiLight = new THREE.HemisphereLight(0x9ec5ff, 0x161622, 0.65);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff1dc, 2.4);
    keyLight.position.set(5, 8, 5);
    keyLight.castShadow = !softwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.left = -4;
    keyLight.shadow.camera.right = 4;
    keyLight.shadow.camera.top = 4;
    keyLight.shadow.camera.bottom = -4;
    keyLight.shadow.bias = -0.0005;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.35);
    rimLight.position.set(-5, 4, -5);
    scene.add(rimLight);

    // Stage floor + radial contact shadow
    const metalRoughTex = createBrushedMetalRoughnessTexture(
      renderer.capabilities.getMaxAnisotropy()
    );
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x0f101a,
      roughness: 0.84,
      metalness: 0.16,
    });
    const floorGeo = new THREE.CylinderGeometry(8, 8, 0.12, 48);
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.position.y = -0.06;
    floorMesh.receiveShadow = !softwareGl;
    scene.add(floorMesh);

    const contactShadowTex = createRadialShadowTexture();
    const contactShadow = new THREE.Mesh(
      new THREE.CircleGeometry(2.15, 32),
      new THREE.MeshBasicMaterial({
        map: contactShadowTex,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      })
    );
    contactShadow.rotation.x = -Math.PI / 2;
    contactShadow.position.y = 0.015;
    scene.add(contactShadow);

    // Composite 10-part Quantum Core Assembly (THREE.Group, bottom-center grounded at y=0)
    const rootAssembly = new THREE.Group();
    scene.add(rootAssembly);

    const chassisMat = new THREE.MeshStandardMaterial({
      color: FINISH_PRESETS.obsidian.chassisHex,
      roughness: 0.65,
      metalness: 0.78,
      roughnessMap: metalRoughTex,
    });
    const brushedTrimMat = new THREE.MeshPhysicalMaterial({
      color: 0xcbd5e1,
      roughness: 0.22,
      metalness: 0.94,
      anisotropy: 0.7,
    });
    const accentRingMat = new THREE.MeshStandardMaterial({
      color: FINISH_PRESETS.obsidian.ringHex,
      emissive: FINISH_PRESETS.obsidian.ringHex,
      emissiveIntensity: 0.35,
      roughness: 0.3,
      metalness: 0.65,
    });
    const prismCoreMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      emissive: FINISH_PRESETS.obsidian.coreEmissive,
      emissiveIntensity: 0.55,
      roughness: 0.08,
      metalness: 0.1,
      transmission: softwareGl ? 0 : 0.85,
      transparent: true,
      opacity: softwareGl ? 0.45 : 1,
      ior: 1.75,
      thickness: 1.1,
      clearcoat: 1.0,
    });

    const swappableMaterials = [chassisMat, brushedTrimMat, accentRingMat];

    // Part 1: Stepped pedestal base (y=0..0.32)
    const basePlinth = new THREE.Mesh(
      new THREE.CylinderGeometry(1.35, 1.55, 0.28, 32),
      chassisMat
    );
    basePlinth.position.y = 0.14;
    basePlinth.castShadow = !softwareGl;
    rootAssembly.add(basePlinth);

    // Part 2: Anodized collar ring
    const baseCollar = new THREE.Mesh(
      new THREE.TorusGeometry(1.18, 0.075, 16, 48),
      accentRingMat
    );
    baseCollar.rotation.x = Math.PI / 2;
    baseCollar.position.y = 0.32;
    rootAssembly.add(baseCollar);

    // Explodable sub-parts registry
    const explodables: Array<{ mesh: THREE.Object3D; rest: THREE.Vector3; delta: THREE.Vector3 }> =
      [];

    // Part 3: Lower stator turbine hub
    const lowerHub = new THREE.Mesh(
      new THREE.CylinderGeometry(0.72, 0.95, 0.36, 24),
      brushedTrimMat
    );
    lowerHub.position.set(0, 0.56, 0);
    lowerHub.castShadow = !softwareGl;
    rootAssembly.add(lowerHub);
    explodables.push({
      mesh: lowerHub,
      rest: new THREE.Vector3(0, 0.56, 0),
      delta: new THREE.Vector3(0, -0.25, 0),
    });

    // Part 4: Central Crystal Prism Core
    const coreCrystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.56, 0), prismCoreMat);
    coreCrystal.position.set(0, 1.48, 0);
    coreCrystal.scale.set(0.92, 1.35, 0.92);
    rootAssembly.add(coreCrystal);

    // Part 5 & 6: Orthogonal Gimbal Rings
    const innerGimbal = new THREE.Mesh(
      new THREE.TorusGeometry(0.88, 0.048, 16, 48),
      brushedTrimMat
    );
    innerGimbal.position.set(0, 1.48, 0);
    innerGimbal.rotation.set(0.55, 0.35, 0);
    rootAssembly.add(innerGimbal);

    const outerGimbal = new THREE.Mesh(
      new THREE.TorusGeometry(1.12, 0.055, 16, 48),
      accentRingMat
    );
    outerGimbal.position.set(0, 1.48, 0);
    outerGimbal.rotation.set(-0.45, 0.85, 0);
    rootAssembly.add(outerGimbal);

    // Part 7-10: 4 Radial Armor Shrouds (Extruded beveled fins)
    const finShape = new THREE.Shape();
    finShape.moveTo(0, -0.55);
    finShape.lineTo(0.28, -0.36);
    finShape.lineTo(0.32, 0.42);
    finShape.lineTo(0.08, 0.65);
    finShape.lineTo(-0.08, 0.65);
    finShape.lineTo(-0.18, 0.15);
    finShape.closePath();

    const finGeo = new THREE.ExtrudeGeometry(finShape, {
      depth: 0.12,
      bevelEnabled: true,
      bevelSize: 0.025,
      bevelThickness: 0.025,
      bevelSegments: 2,
    });
    finGeo.center();

    for (let i = 0; i < 4; i++) {
      const angle = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const fin = new THREE.Mesh(finGeo, chassisMat);
      const radius = 1.26;
      const rest = new THREE.Vector3(Math.cos(angle) * radius, 1.5, Math.sin(angle) * radius);
      fin.position.copy(rest);
      fin.rotation.y = -angle;
      fin.castShadow = !softwareGl;
      rootAssembly.add(fin);
      explodables.push({
        mesh: fin,
        rest,
        delta: new THREE.Vector3(Math.cos(angle) * 0.95, 0.18, Math.sin(angle) * 0.95),
      });
    }

    // Part 11: Crown Cap Sensor Dome
    const crownCap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.45, 0.72, 0.24, 24),
      brushedTrimMat
    );
    crownCap.position.set(0, 2.38, 0);
    crownCap.castShadow = !softwareGl;
    rootAssembly.add(crownCap);
    explodables.push({
      mesh: crownCap,
      rest: new THREE.Vector3(0, 2.38, 0),
      delta: new THREE.Vector3(0, 0.85, 0),
    });

    // Part 12: Emitter beacon node on crown
    const crownEmitter = new THREE.Mesh(
      new THREE.SphereGeometry(0.14, 16, 16),
      accentRingMat
    );
    crownEmitter.position.set(0, 2.58, 0);
    rootAssembly.add(crownEmitter);
    explodables.push({
      mesh: crownEmitter,
      rest: new THREE.Vector3(0, 2.58, 0),
      delta: new THREE.Vector3(0, 1.15, 0),
    });

    if (!softwareGl) {
      renderer.compile(scene, camera);
    }

    applyFinishRef.current = (nextFinish: FinishId) => {
      const spec = FINISH_PRESETS[nextFinish];
      chassisMat.color.setHex(spec.chassisHex);
      accentRingMat.color.setHex(spec.ringHex);
      accentRingMat.emissive.setHex(spec.ringHex);
      prismCoreMat.emissive.setHex(spec.coreEmissive);
    };

    applyWireframeRef.current = (wire: boolean) => {
      swappableMaterials.forEach((m) => {
        m.wireframe = wire;
      });
    };

    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let currentExplode = 0;
    let lastTime = performance.now();

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function cancelCameraPresetTransition() {
      controlsStateRef.current.cameraTargetPos = null;
      controlsStateRef.current.cameraLookTarget = null;
    }

    controls.addEventListener('start', cancelCameraPresetTransition);
    controls.addEventListener('change', () => requestRender());

    function requestRender() {
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        renderDirty = false;
        const now = performance.now();
        const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
        lastTime = now;

        const st = controlsStateRef.current;
        let needsAnotherFrame = false;

        // Smooth damped exploded view
        if (Math.abs(currentExplode - st.explodeTarget) > 0.002) {
          currentExplode = THREE.MathUtils.damp(currentExplode, st.explodeTarget, 8, dt);
          needsAnotherFrame = true;
        } else {
          currentExplode = st.explodeTarget;
        }

        explodables.forEach((item) => {
          item.mesh.position.set(
            item.rest.x + item.delta.x * currentExplode,
            item.rest.y + item.delta.y * currentExplode,
            item.rest.z + item.delta.z * currentExplode
          );
        });
        innerGimbal.rotation.y += currentExplode * 0.015;
        outerGimbal.rotation.x += currentExplode * 0.01;

        // Smooth damped camera preset glide
        if (st.cameraTargetPos && st.cameraLookTarget) {
          const factor = 1 - Math.exp(-7 * dt);
          camera.position.lerp(st.cameraTargetPos, factor);
          controls.target.lerp(st.cameraLookTarget, factor);
          if (camera.position.distanceTo(st.cameraTargetPos) > 0.02) {
            needsAnotherFrame = true;
          } else {
            camera.position.copy(st.cameraTargetPos);
            controls.target.copy(st.cameraLookTarget);
            st.cameraTargetPos = null;
            st.cameraLookTarget = null;
          }
        }

        if (st.autoRotate && !softwareGl) {
          rootAssembly.rotation.y += dt * 0.45;
          needsAnotherFrame = true;
        }

        controls.update();
        renderer.render(scene, camera);

        const done = () => {
          renderBusy = false;
          if (renderDirty || needsAnotherFrame) {
            requestRender();
          }
        };

        if (softwareGl) afterDraw(done);
        else done();
      });
    }

    requestRenderRef.current = requestRender;
    requestRender();

    const ro = new ResizeObserver(() => {
      if (!container) return;
      const w = Math.max(320, container.clientWidth);
      const h = Math.max(320, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    });
    ro.observe(container);

    return () => {
      ro.disconnect();
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      controls.removeEventListener('start', cancelCameraPresetTransition);
      controls.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);

      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material.dispose();
        }
      });
      metalRoughTex.dispose();
      contactShadowTex.dispose();
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#090910]">
      {/* Isolated WebGL mount node */}
      <div
        ref={mountRef}
        data-testid="spatial3d-canvas-container"
        className="h-full w-full"
      />

      {contextLost && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#090910]/90 text-sm text-[#EDEDF5]">
          WebGL context interrupted — restoring 3D scene...
        </div>
      )}

      {/* Minimal Top-Left Header Badge (zero backdrop-filter) */}
      <div className="pointer-events-none absolute left-4 top-4 z-10 rounded-xl border border-white/10 bg-[#0D0D14]/88 px-3.5 py-2">
        <div className="font-display text-sm font-bold text-[#EDEDF5]">
          @GHOST Quantum Core
        </div>
        <div className="text-[11px] text-[#9A9AB0]">
          Drag to orbit · Scroll to zoom · {FINISH_PRESETS[finish].label}
        </div>
      </div>

      {/* Collapsible Bottom Dock (<=15% height, zero backdrop-filter) */}
      <div
        data-testid="spatial3d-dock"
        className="pointer-events-none absolute bottom-3 left-1/2 z-10 w-[min(1040px,95vw)] -translate-x-1/2"
      >
        <div className="mb-1.5 flex justify-center">
          <button
            type="button"
            onClick={() => setDockCollapsed((c) => !c)}
            className="pointer-events-auto inline-flex min-h-[28px] items-center gap-1 rounded-lg border border-white/15 bg-[#12121B]/95 px-3 text-[11px] font-medium text-[#EDEDF5] hover:border-cyan-400/50"
          >
            {dockCollapsed ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            <span>{dockCollapsed ? 'Show Controls' : 'Hide Controls'}</span>
          </button>
        </div>

        {!dockCollapsed && (
          <div className="pointer-events-auto flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-white/10 bg-[#12121B]/94 px-3.5 py-2.5 shadow-2xl lg:flex-nowrap">
            {/* Exploded View Slider */}
            <div className="flex min-w-[130px] flex-1 items-center gap-2">
              <label htmlFor="explode-slider" className="text-xs font-medium text-[#9A9AB0]">
                Explode
              </label>
              <input
                id="explode-slider"
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={explodeFactor}
                onChange={(e) => setExplodeFactor(Number(e.target.value))}
                className="w-full accent-cyan-400"
              />
            </div>

            {/* Finish Swatches */}
            <div className="flex items-center gap-1.5">
              {(Object.keys(FINISH_PRESETS) as FinishId[]).map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setFinish(id)}
                  aria-label={`Select ${FINISH_PRESETS[id].label} finish`}
                  className={`flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                    finish === id
                      ? 'border-cyan-400 bg-[#1B1B28] text-white'
                      : 'border-white/10 bg-[#0A0A0F] text-[#9A9AB0] hover:text-white'
                  }`}
                >
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: FINISH_PRESETS[id].swatch }}
                  />
                  <span className="hidden sm:inline">{FINISH_PRESETS[id].label.split(' ')[0]}</span>
                </button>
              ))}
            </div>

            {/* Camera Presets */}
            <div className="flex items-center gap-1.5">
              {(Object.keys(CAMERA_PRESETS) as CameraPresetId[]).map((pid) => (
                <button
                  key={pid}
                  type="button"
                  onClick={() => handleSelectCameraPreset(pid)}
                  className={`min-h-[34px] rounded-lg border px-2.5 text-xs font-medium ${
                    cameraPreset === pid
                      ? 'border-violet-400 bg-violet-950/60 text-white'
                      : 'border-white/10 bg-[#0A0A0F] text-[#9A9AB0] hover:text-white'
                  }`}
                >
                  {CAMERA_PRESETS[pid].label}
                </button>
              ))}
            </div>

            {/* Utility Toggles */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-pressed={autoRotate}
                onClick={() => setAutoRotate((r) => !r)}
                className={`min-h-[34px] rounded-lg border px-2.5 text-xs font-medium ${
                  autoRotate
                    ? 'border-cyan-400 bg-cyan-950/50 text-cyan-200'
                    : 'border-white/10 bg-[#0A0A0F] text-[#9A9AB0]'
                }`}
              >
                Orbit
              </button>
              <button
                type="button"
                aria-pressed={wireframe}
                onClick={() => setWireframe((w) => !w)}
                className={`min-h-[34px] rounded-lg border px-2.5 text-xs font-medium ${
                  wireframe
                    ? 'border-cyan-400 bg-cyan-950/50 text-cyan-200'
                    : 'border-white/10 bg-[#0A0A0F] text-[#9A9AB0]'
                }`}
              >
                Mesh
              </button>
              <button
                type="button"
                aria-label="Reset 3D view"
                onClick={() => {
                  setExplodeFactor(0);
                  setAutoRotate(false);
                  setWireframe(false);
                  handleSelectCameraPreset('hero');
                }}
                className="inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-lg border border-white/10 bg-[#0A0A0F] text-[#9A9AB0] hover:text-white"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
