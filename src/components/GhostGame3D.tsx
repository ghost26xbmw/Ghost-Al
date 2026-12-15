import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Pause, Play, RotateCcw, Trophy, Volume2, VolumeX } from 'lucide-react';
import {
  ARENA_RADIUS,
  createInitialGameState,
  getAccuracyPct,
  stepGameState,
  type EnemyArchetype,
  type GameEngineState,
  type GameLifecycleState,
} from '../game/ghostGameEngine';
import {
  createArenaFloorTexture,
  createRadialShadowTexture,
  isSoftwareGl,
  sfxEngine,
} from '../three/glProbe';
import { authorizedFetch } from '../lib/apiClient';

interface GhostGame3DProps {
  isSignedIn: boolean;
  userDisplayName?: string;
  initialAutostart?: boolean;
  onExitToApp?: () => void;
}

interface HudSnapshot {
  phase: GameLifecycleState;
  hp: number;
  maxHp: number;
  wave: number;
  maxWaves: number;
  score: number;
  combo: number;
  dashReady: boolean;
  accuracy: number;
  elapsedSec: number;
  enemiesRemaining: number;
  waveBanner: boolean;
}

interface LeaderboardEntry {
  id: string;
  playerName: string;
  score: number;
  wave: number;
  accuracy: number;
}

interface Particle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  size: number;
  colorHex: number;
}

const MAX_PARTICLES = 120;
const _dummy = new THREE.Object3D();
const _tmpColor = new THREE.Color();
const _vecA = new THREE.Vector3();
const _vecB = new THREE.Vector3();

function buildPlayerMesh(softwareGl: boolean): THREE.Group {
  const g = new THREE.Group();
  const hullMat = new THREE.MeshStandardMaterial({
    color: 0x1e1e2c,
    roughness: 0.45,
    metalness: 0.8,
  });
  const cowlMat = new THREE.MeshStandardMaterial({
    color: 0x8b5cf6,
    emissive: 0x4c1d95,
    emissiveIntensity: 0.35,
    roughness: 0.28,
    metalness: 0.72,
  });
  const visorMat = new THREE.MeshStandardMaterial({
    color: 0x22d3ee,
    emissive: 0x06b6d4,
    emissiveIntensity: 0.9,
    roughness: 0.12,
    metalness: 0.2,
  });

  // Base hover disc
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.66, 0.76, 0.22, 16), hullMat);
  disc.position.y = 0.26;
  disc.castShadow = !softwareGl;
  g.add(disc);

  // Sculpted torso cowl
  const body = new THREE.Mesh(new THREE.ConeGeometry(0.54, 0.95, 6), cowlMat);
  body.position.y = 0.78;
  body.castShadow = !softwareGl;
  g.add(body);

  // Visor crest
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.16, 0.36), visorMat);
  visor.position.set(0, 0.86, 0.3);
  g.add(visor);

  // Twin forward blaster barrels
  for (const side of [-0.42, 0.42]) {
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 0.56, 8), hullMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(side, 0.48, 0.38);
    g.add(barrel);

    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 8), visorMat);
    tip.position.set(side, 0.48, 0.68);
    g.add(tip);
  }
  return g;
}

function buildEnemyMesh(archetype: EnemyArchetype, softwareGl: boolean): {
  group: THREE.Group;
  bodyMats: THREE.MeshStandardMaterial[];
  telegraphRing: THREE.Mesh;
  aimLine: THREE.Line;
} {
  const g = new THREE.Group();
  const bodyMats: THREE.MeshStandardMaterial[] = [];

  if (archetype === 'chaser') {
    const mat = new THREE.MeshStandardMaterial({
      color: 0xf43f5e,
      emissive: 0x881337,
      emissiveIntensity: 0.35,
      roughness: 0.38,
      metalness: 0.6,
    });
    const trim = new THREE.MeshStandardMaterial({
      color: 0x181822,
      roughness: 0.65,
      metalness: 0.8,
    });
    bodyMats.push(mat, trim);

    const pod = new THREE.Mesh(new THREE.OctahedronGeometry(0.55, 0), mat);
    pod.position.y = 0.72;
    pod.castShadow = !softwareGl;
    g.add(pod);

    const bladeL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.22, 0.75), trim);
    bladeL.position.set(-0.46, 0.58, 0.14);
    bladeL.rotation.y = 0.24;
    g.add(bladeL);

    const bladeR = bladeL.clone();
    bladeR.position.x = 0.46;
    bladeR.rotation.y = -0.24;
    g.add(bladeR);
  } else if (archetype === 'turret') {
    const baseMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.5,
      metalness: 0.82,
    });
    const eyeMat = new THREE.MeshStandardMaterial({
      color: 0x06b6d4,
      emissive: 0x0891b2,
      emissiveIntensity: 0.75,
      roughness: 0.2,
      metalness: 0.4,
    });
    bodyMats.push(baseMat, eyeMat);

    const tripod = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.82, 0.42, 8), baseMat);
    tripod.position.y = 0.21;
    tripod.castShadow = !softwareGl;
    g.add(tripod);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.42, 12, 12), eyeMat);
    head.position.y = 0.84;
    g.add(head);

    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 0.82, 10), baseMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.84, 0.45);
    g.add(barrel);
  } else {
    // Charger: heavy armored juggernaut
    const armorMat = new THREE.MeshStandardMaterial({
      color: 0xd97706,
      emissive: 0x78350f,
      emissiveIntensity: 0.35,
      roughness: 0.42,
      metalness: 0.75,
    });
    const hornMat = new THREE.MeshStandardMaterial({
      color: 0xfef3c7,
      roughness: 0.25,
      metalness: 0.9,
    });
    bodyMats.push(armorMat, hornMat);

    const hull = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.86, 1.35), armorMat);
    hull.position.y = 0.62;
    hull.castShadow = !softwareGl;
    g.add(hull);

    for (const sx of [-0.5, 0.5]) {
      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.68, 6), hornMat);
      horn.rotation.x = Math.PI / 2;
      horn.position.set(sx, 0.65, 0.85);
      g.add(horn);
    }
  }

  // Ground telegraph ring (hidden unless telegraphing)
  const telegraphRing = new THREE.Mesh(
    new THREE.RingGeometry(0.85, 1.15, 24),
    new THREE.MeshBasicMaterial({
      color: archetype === 'charger' ? 0xf59e0b : 0xef4444,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    })
  );
  telegraphRing.rotation.x = -Math.PI / 2;
  telegraphRing.position.y = 0.04;
  telegraphRing.visible = false;
  g.add(telegraphRing);

  // Aim sight line for turret / charger telegraphs
  const lineGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0.65, 0.5),
    new THREE.Vector3(0, 0.65, 9),
  ]);
  const aimLine = new THREE.Line(
    lineGeo,
    new THREE.LineBasicMaterial({
      color: 0xff3b3b,
      transparent: true,
      opacity: 0.85,
    })
  );
  aimLine.visible = false;
  g.add(aimLine);

  return { group: g, bodyMats, telegraphRing, aimLine };
}

export const GhostGame3D: React.FC<GhostGame3DProps> = ({
  isSignedIn,
  userDisplayName,
  initialAutostart = false,
  onExitToApp,
}) => {
  const mountRef = useRef<HTMLDivElement>(null);
  const [hud, setHud] = useState<HudSnapshot>(() => ({
    phase: initialAutostart ? 'playing' : 'title',
    hp: 100,
    maxHp: 100,
    wave: 1,
    maxWaves: 5,
    score: 0,
    combo: 0,
    dashReady: true,
    accuracy: 0,
    elapsedSec: 0,
    enemiesRemaining: initialAutostart ? 4 : 0,
    waveBanner: initialAutostart,
  }));
  const [muted, setMuted] = useState(false);
  const [bestScore, setBestScore] = useState<number>(() => {
    try {
      return Number(localStorage.getItem('ghost_sentinel_best') || '0');
    } catch {
      return 0;
    }
  });
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [showLeaderboard, setShowLeaderboard] = useState(false);
  const [contextLost, setContextLost] = useState(false);

  const engineRef = useRef<GameEngineState>(createInitialGameState(initialAutostart));
  const keysPressedRef = useRef<Set<string>>(new Set());
  const mouseDownRef = useRef(false);
  const dashQueuedRef = useRef(false);
  const pointerWorldRef = useRef<{ x: number; z: number }>({ x: 0, z: -2 });
  const touchMoveRef = useRef<{ x: number; z: number }>({ x: 0, z: 0 });
  const scoreSubmittedRef = useRef(false);
  const bestScoreRef = useRef(bestScore);
  bestScoreRef.current = bestScore;

  // Sync body.dataset.state as required by game state machine contract
  useEffect(() => {
    const mapped =
      hud.phase === 'victory' ? 'gameover' : hud.phase;
    document.body.dataset.state = mapped;
    return () => {
      delete document.body.dataset.state;
    };
  }, [hud.phase]);

  const fetchLeaderboard = useCallback(async () => {
    try {
      const res = await fetch('/api/sql/scores?mode=sentinel3d');
      if (!res.ok) return;
      const data = (await res.json()) as { scores?: LeaderboardEntry[] };
      if (Array.isArray(data.scores)) setLeaderboard(data.scores);
    } catch {
      // Quiet fallback
    }
  }, []);

  useEffect(() => {
    void fetchLeaderboard();
  }, [fetchLeaderboard]);

  const submitEndRunScore = useCallback(
    async (finalState: GameEngineState) => {
      if (scoreSubmittedRef.current) return;
      scoreSubmittedRef.current = true;
      const accuracy = getAccuracyPct(finalState);
      if (finalState.score > bestScoreRef.current) {
        setBestScore(finalState.score);
        try {
          localStorage.setItem('ghost_sentinel_best', String(finalState.score));
        } catch {
          // ignore
        }
      }
      if (!isSignedIn || finalState.score <= 0) return;
      try {
        await authorizedFetch('/api/sql/scores', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: 'sentinel3d',
            playerName: userDisplayName || 'Ghost Pilot',
            score: finalState.score,
            wave: finalState.wave,
            accuracy,
          }),
        });
        void fetchLeaderboard();
      } catch {
        // ignore network errors on optional leaderboard submission
      }
    },
    [fetchLeaderboard, isSignedIn, userDisplayName]
  );

  const syncHudFromEngine = useCallback((st: GameEngineState) => {
    setHud({
      phase: st.phase,
      hp: Math.round(st.player.hp),
      maxHp: st.player.maxHp,
      wave: st.wave,
      maxWaves: st.maxWaves,
      score: Math.round(st.score),
      combo: st.combo,
      dashReady: st.player.dashCooldown <= 0,
      accuracy: getAccuracyPct(st),
      elapsedSec: Math.round(st.elapsedSec),
      enemiesRemaining: st.enemies.length,
      waveBanner: st.waveBannerTimer > 0,
    });
  }, []);

  const startMission = useCallback(
    (e?: React.SyntheticEvent) => {
      if (e && 'currentTarget' in e && e.currentTarget instanceof HTMLElement) {
        e.currentTarget.blur();
      }
      keysPressedRef.current.clear();
      mouseDownRef.current = false;
      dashQueuedRef.current = false;
      scoreSubmittedRef.current = false;
      const fresh = createInitialGameState(true);
      engineRef.current = fresh;
      setShowLeaderboard(false);
      syncHudFromEngine(fresh);
      document.body.dataset.state = 'playing';
      mountRef.current?.querySelector('canvas')?.focus();
    },
    [syncHudFromEngine]
  );

  const togglePause = useCallback(() => {
    const st = engineRef.current;
    if (st.phase === 'playing') {
      st.phase = 'paused';
      keysPressedRef.current.clear();
      mouseDownRef.current = false;
      syncHudFromEngine(st);
    } else if (st.phase === 'paused') {
      st.phase = 'playing';
      syncHudFromEngine(st);
    }
  }, [syncHudFromEngine]);

  const returnToTitle = useCallback(() => {
    keysPressedRef.current.clear();
    mouseDownRef.current = false;
    const fresh = createInitialGameState(false);
    engineRef.current = fresh;
    syncHudFromEngine(fresh);
  }, [syncHudFromEngine]);

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      sfxEngine.muted = next;
      return next;
    });
  }, []);

  // Global keyboard listeners (WASD / Arrows / Space / Shift / P / Escape / R / M)
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      const target = ev.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      const key = ev.key.toLowerCase();
      const phase = engineRef.current.phase;

      if (phase === 'title' && (ev.key === 'Enter' || ev.key === ' ')) {
        ev.preventDefault();
        startMission();
        return;
      }

      if (key === 'p' || ev.key === 'Escape') {
        if (phase === 'playing' || phase === 'paused') {
          ev.preventDefault();
          togglePause();
        }
        return;
      }

      if (key === 'r' && (phase === 'paused' || phase === 'gameover' || phase === 'victory')) {
        ev.preventDefault();
        startMission();
        return;
      }

      if (key === 'm') {
        toggleMute();
        return;
      }

      if (phase === 'playing' && (ev.key === 'Shift' || key === 'e')) {
        dashQueuedRef.current = true;
      }

      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(key)) {
        ev.preventDefault();
      }
      keysPressedRef.current.add(key);
    };

    const onKeyUp = (ev: KeyboardEvent) => {
      keysPressedRef.current.delete(ev.key.toLowerCase());
    };

    const clearInputs = () => {
      keysPressedRef.current.clear();
      mouseDownRef.current = false;
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', clearInputs);
    document.addEventListener('visibilitychange', clearInputs);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', clearInputs);
      document.removeEventListener('visibilitychange', clearInputs);
    };
  }, [startMission, toggleMute, togglePause]);

  // Mount Three.js Arena & Simulation Loop once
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
    renderer.toneMappingExposure = 1.15;
    renderer.setPixelRatio(softwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !softwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const width = Math.max(320, container.clientWidth);
    const height = Math.max(320, container.clientHeight);
    renderer.setSize(width, height);
    renderer.domElement.tabIndex = 0;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.outline = 'none';
    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => setContextLost(false);
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x07080f);
    scene.fog = new THREE.FogExp2(0x07080f, 0.022);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(48, width / height, 0.1, 140);
    camera.position.set(0, 18, 16);
    camera.lookAt(0, 0, 0);

    // Warm key + Cool hemi contrast
    const hemi = new THREE.HemisphereLight(0x93c5fd, 0x171422, 0.72);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xffedd5, 2.2);
    keyLight.position.set(12, 22, 10);
    keyLight.castShadow = !softwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.left = -24;
    keyLight.shadow.camera.right = 24;
    keyLight.shadow.camera.top = 24;
    keyLight.shadow.camera.bottom = -24;
    keyLight.shadow.bias = -0.0005;
    scene.add(keyLight);

    // Extended outer terrain + raised central combat platform (no floating void box)
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const floorTex = createArenaFloorTexture(maxAniso);
    const outerTerrain = new THREE.Mesh(
      new THREE.CylinderGeometry(85, 95, 2, 48),
      new THREE.MeshStandardMaterial({
        color: 0x090a12,
        roughness: 0.9,
        metalness: 0.15,
      })
    );
    outerTerrain.position.y = -1.2;
    scene.add(outerTerrain);

    const arenaDeck = new THREE.Mesh(
      new THREE.CylinderGeometry(ARENA_RADIUS + 1.2, ARENA_RADIUS + 2.2, 0.4, 48),
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: floorTex,
        roughness: 0.58,
        metalness: 0.42,
      })
    );
    arenaDeck.position.y = -0.2;
    arenaDeck.receiveShadow = !softwareGl;
    scene.add(arenaDeck);

    // Perimeter Neon Guard Ring & Landmark Pylons (InstancedMesh > 20 items)
    const perimeterRing = new THREE.Mesh(
      new THREE.RingGeometry(ARENA_RADIUS - 0.15, ARENA_RADIUS + 0.18, 64),
      new THREE.MeshBasicMaterial({
        color: 0x06b6d4,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.65,
      })
    );
    perimeterRing.rotation.x = -Math.PI / 2;
    perimeterRing.position.y = 0.025;
    scene.add(perimeterRing);

    const pylonGeo = new THREE.CylinderGeometry(0.32, 0.52, 4.2, 6);
    const pylonMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.55,
      metalness: 0.75,
    });
    const pylonCount = 24;
    const pylonInstanced = new THREE.InstancedMesh(pylonGeo, pylonMat, pylonCount);
    for (let i = 0; i < pylonCount; i++) {
      const a = (i / pylonCount) * Math.PI * 2;
      const dist = ARENA_RADIUS + 2.6 + (i % 2) * 3.8;
      const hScale = 0.75 + (i % 4) * 0.32;
      _dummy.position.set(Math.cos(a) * dist, (4.2 * hScale) / 2 - 0.2, Math.sin(a) * dist);
      _dummy.scale.set(1, hScale, 1);
      _dummy.rotation.y = -a;
      _dummy.updateMatrix();
      pylonInstanced.setMatrixAt(i, _dummy.matrix);
      _tmpColor.setHex(i % 3 === 0 ? 0x312e81 : 0x1e293b);
      pylonInstanced.setColorAt(i, _tmpColor);
    }
    pylonInstanced.instanceMatrix.needsUpdate = true;
    if (pylonInstanced.instanceColor) pylonInstanced.instanceColor.needsUpdate = true;
    pylonInstanced.computeBoundingSphere();
    scene.add(pylonInstanced);

    // Radial contact shadow shared texture
    const shadowTex = createRadialShadowTexture();
    const shadowGeo = new THREE.CircleGeometry(0.95, 20);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
    });

    // Player Group + contact shadow
    const playerMesh = buildPlayerMesh(softwareGl);
    const playerShadow = new THREE.Mesh(shadowGeo, shadowMat);
    playerShadow.rotation.x = -Math.PI / 2;
    playerShadow.position.y = 0.015;
    scene.add(playerMesh);
    scene.add(playerShadow);

    // Pooled InstancedMesh Particles (Zero GC inside tick)
    const particleGeo = new THREE.BoxGeometry(0.22, 0.22, 0.22);
    const particleMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const particleInstanced = new THREE.InstancedMesh(particleGeo, particleMat, MAX_PARTICLES);
    particleInstanced.frustumCulled = false;
    scene.add(particleInstanced);

    const particles: Particle[] = Array.from({ length: MAX_PARTICLES }, () => ({
      active: false,
      x: 0,
      y: -10,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      life: 0,
      maxLife: 0.4,
      size: 1,
      colorHex: 0x22d3ee,
    }));
    let particleCursor = 0;

    function spawnParticles(x: number, z: number, count: number, colorHex: number, speed = 7) {
      for (let i = 0; i < count; i++) {
        const p = particles[particleCursor];
        particleCursor = (particleCursor + 1) % MAX_PARTICLES;
        const a = Math.random() * Math.PI * 2;
        const spd = speed * (0.4 + Math.random() * 0.8);
        p.active = true;
        p.x = x;
        p.y = 0.65;
        p.z = z;
        p.vx = Math.cos(a) * spd;
        p.vy = 2.5 + Math.random() * 4.5;
        p.vz = Math.sin(a) * spd;
        p.life = 0.25 + Math.random() * 0.25;
        p.maxLife = p.life;
        p.size = 0.6 + Math.random() * 0.7;
        p.colorHex = colorHex;
      }
    }

    // Dynamic entity mesh registries
    const enemyMeshes = new Map<
      number,
      {
        archetype: EnemyArchetype;
        group: THREE.Group;
        shadow: THREE.Mesh;
        bodyMats: THREE.MeshStandardMaterial[];
        telegraphRing: THREE.Mesh;
        aimLine: THREE.Line;
      }
    >();
    const projectileMeshes = new Map<number, THREE.Mesh>();
    const playerProjGeo = new THREE.SphereGeometry(0.24, 10, 10);
    const playerProjMat = new THREE.MeshBasicMaterial({ color: 0x22d3ee });
    const enemyProjGeo = new THREE.SphereGeometry(0.32, 10, 10);
    const enemyProjMat = new THREE.MeshBasicMaterial({ color: 0xf43f5e });

    // Pointer raycasting onto y=0.5 plane
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.5);
    const rayHit = new THREE.Vector3();

    const updatePointerWorld = (clientX: number, clientY: number) => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      if (raycaster.ray.intersectPlane(groundPlane, rayHit)) {
        pointerWorldRef.current.x = rayHit.x;
        pointerWorldRef.current.z = rayHit.z;
      }
    };

    const onPointerMove = (ev: PointerEvent) => updatePointerWorld(ev.clientX, ev.clientY);
    const onPointerDown = (ev: PointerEvent) => {
      updatePointerWorld(ev.clientX, ev.clientY);
      if (ev.button === 0 && engineRef.current.phase === 'playing') {
        mouseDownRef.current = true;
      }
    };
    const onPointerUp = () => {
      mouseDownRef.current = false;
    };

    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointerup', onPointerUp);

    if (!softwareGl) {
      renderer.compile(scene, camera);
    }

    let frameId = 0;
    let lastMs = performance.now();
    let hudSyncAccum = 0;
    let lastPhase: GameLifecycleState = engineRef.current.phase;
    let titleOrbitAngle = 0;
    const camTargetPos = new THREE.Vector3(0, 18, 16);
    const camLookAt = new THREE.Vector3(0, 0, 0);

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

    function tick() {
      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - lastMs) / 1000));
      lastMs = now;

      const st = engineRef.current;

      if (st.phase === 'title') {
        titleOrbitAngle += dt * 0.28;
        camTargetPos.set(
          Math.sin(titleOrbitAngle) * 10.5,
          6.8,
          Math.cos(titleOrbitAngle) * 10.5
        );
        camera.position.lerp(camTargetPos, 1 - Math.exp(-4 * dt));
        camera.lookAt(0, 0.7, 0);
        playerMesh.position.set(0, 0.1 * Math.sin(now * 0.003), 0);
        playerMesh.rotation.y = titleOrbitAngle * 0.6;
        playerShadow.position.set(0, 0.015, 0);
      } else if (st.phase === 'playing') {
        const keys = keysPressedRef.current;
        let moveX = touchMoveRef.current.x;
        let moveZ = touchMoveRef.current.z;
        if (keys.has('a') || keys.has('arrowleft')) moveX -= 1;
        if (keys.has('d') || keys.has('arrowright')) moveX += 1;
        if (keys.has('w') || keys.has('arrowup')) moveZ -= 1;
        if (keys.has('s') || keys.has('arrowdown')) moveZ += 1;

        const firing = mouseDownRef.current || keys.has(' ');
        const dashPressed = dashQueuedRef.current;
        dashQueuedRef.current = false;

        const events = stepGameState(
          st,
          {
            moveX,
            moveZ,
            aimX: pointerWorldRef.current.x,
            aimZ: pointerWorldRef.current.z,
            firing,
            dashPressed,
          },
          dt
        );

        for (const ev of events) {
          if (ev.type === 'shoot') {
            sfxEngine.shoot();
            spawnParticles(ev.x, ev.z, 4, 0x22d3ee, 4);
          } else if (ev.type === 'enemyHit') {
            sfxEngine.hit();
            spawnParticles(ev.x, ev.z, 6, 0xfbbf24, 6);
          } else if (ev.type === 'enemyKill') {
            sfxEngine.destroy();
            spawnParticles(ev.x, ev.z, 18, 0xf43f5e, 10);
          } else if (ev.type === 'dash') {
            sfxEngine.dash();
            spawnParticles(ev.x, ev.z, 10, 0x38bdf8, 8);
          } else if (ev.type === 'playerHit') {
            sfxEngine.damage();
            spawnParticles(ev.x, ev.z, 14, 0xef4444, 9);
          } else if (ev.type === 'waveClear') {
            sfxEngine.pickup();
          } else if (ev.type === 'victory') {
            sfxEngine.victory();
            void submitEndRunScore(st);
          } else if (ev.type === 'gameover') {
            sfxEngine.damage();
            void submitEndRunScore(st);
          }
        }

        // Sync player mesh
        playerMesh.position.set(st.player.x, 0, st.player.z);
        playerMesh.rotation.y = st.player.aimAngle;
        playerShadow.position.set(st.player.x, 0.015, st.player.z);

        // Smooth camera follow + trauma shake
        const shake = st.trauma * st.trauma * 0.55;
        const sx = (Math.random() - 0.5) * shake;
        const sy = (Math.random() - 0.5) * shake;
        _vecA.set(st.player.x * 0.55, 16.5, st.player.z * 0.55 + 13.5);
        camera.position.lerp(_vecA, 1 - Math.exp(-7 * dt));
        _vecB.set(st.player.x * 0.72 + sx, 0.5 + sy, st.player.z * 0.72);
        camLookAt.lerp(_vecB, 1 - Math.exp(-10 * dt));
        camera.lookAt(camLookAt);
      }

      // Sync Enemy Meshes
      const activeEnemyIds = new Set<number>();
      for (const e of st.enemies) {
        activeEnemyIds.add(e.id);
        let entry = enemyMeshes.get(e.id);
        if (!entry) {
          const built = buildEnemyMesh(e.archetype, softwareGl);
          const shadow = new THREE.Mesh(shadowGeo, shadowMat);
          shadow.rotation.x = -Math.PI / 2;
          shadow.position.y = 0.015;
          scene.add(built.group);
          scene.add(shadow);
          entry = { archetype: e.archetype, ...built, shadow };
          enemyMeshes.set(e.id, entry);
        }
        entry.group.position.set(e.x, 0, e.z);
        entry.group.rotation.y = e.angle;
        entry.shadow.position.set(e.x, 0.015, e.z);
        entry.telegraphRing.visible = e.phase === 'telegraph';
        entry.aimLine.visible = e.phase === 'telegraph';
        const flashing = e.flashTimer > 0;
        for (const mat of entry.bodyMats) {
          mat.emissiveIntensity = flashing ? 2.0 : 0.35;
        }
      }
      for (const [id, entry] of enemyMeshes.entries()) {
        if (!activeEnemyIds.has(id)) {
          scene.remove(entry.group);
          scene.remove(entry.shadow);
          enemyMeshes.delete(id);
        }
      }

      // Sync Projectile Meshes
      const activeProjIds = new Set<number>();
      for (const pr of st.projectiles) {
        activeProjIds.add(pr.id);
        let mesh = projectileMeshes.get(pr.id);
        if (!mesh) {
          mesh = new THREE.Mesh(
            pr.fromPlayer ? playerProjGeo : enemyProjGeo,
            pr.fromPlayer ? playerProjMat : enemyProjMat
          );
          scene.add(mesh);
          projectileMeshes.set(pr.id, mesh);
        }
        mesh.position.set(pr.x, 0.65, pr.z);
      }
      for (const [id, mesh] of projectileMeshes.entries()) {
        if (!activeProjIds.has(id)) {
          scene.remove(mesh);
          projectileMeshes.delete(id);
        }
      }

      // Step & write pooled particles
      for (let i = 0; i < MAX_PARTICLES; i++) {
        const pt = particles[i];
        if (pt.active) {
          pt.life -= dt;
          if (pt.life <= 0) {
            pt.active = false;
            _dummy.position.set(0, -20, 0);
            _dummy.scale.set(0, 0, 0);
          } else {
            pt.x += pt.vx * dt;
            pt.y = Math.max(0.1, pt.y + pt.vy * dt);
            pt.vy -= 12 * dt;
            pt.z += pt.vz * dt;
            const s = pt.size * (pt.life / pt.maxLife);
            _dummy.position.set(pt.x, pt.y, pt.z);
            _dummy.scale.set(s, s, s);
            _dummy.rotation.y += dt * 4;
            _tmpColor.setHex(pt.colorHex);
            particleInstanced.setColorAt(i, _tmpColor);
          }
        } else {
          _dummy.position.set(0, -20, 0);
          _dummy.scale.set(0, 0, 0);
        }
        _dummy.updateMatrix();
        particleInstanced.setMatrixAt(i, _dummy.matrix);
      }
      particleInstanced.instanceMatrix.needsUpdate = true;
      if (particleInstanced.instanceColor) particleInstanced.instanceColor.needsUpdate = true;

      renderer.render(scene, camera);

      // Throttled HUD update (<=10Hz, immediate on phase transitions)
      hudSyncAccum += dt;
      if (hudSyncAccum >= 0.1 || st.phase !== lastPhase) {
        lastPhase = st.phase;
        hudSyncAccum = 0;
        syncHudFromEngine(st);
      }

      if (softwareGl) afterDraw(tick);
      else frameId = requestAnimationFrame(tick);
    }

    frameId = requestAnimationFrame(tick);

    const ro = new ResizeObserver(() => {
      if (!container) return;
      const w = Math.max(320, container.clientWidth);
      const h = Math.max(320, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(container);

    return () => {
      ro.disconnect();
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);

      floorTex.dispose();
      shadowTex.dispose();
      envTarget.dispose();
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material.dispose();
        }
      });
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [submitEndRunScore, syncHudFromEngine]);

  const hpPct = Math.max(0, Math.min(100, (hud.hp / hud.maxHp) * 100));

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#07080F] select-none">
      {/* Isolated WebGL mount container */}
      <div
        ref={mountRef}
        data-testid="ghost-game-canvas-mount"
        className="h-full w-full"
      />

      {contextLost && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#07080F]/90 text-sm text-[#EDEDF5]">
          Restoring 3D Arena...
        </div>
      )}

      {/* Critical Low HP vignette */}
      {hud.phase === 'playing' && hud.hp <= 30 && (
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            boxShadow: 'inset 0 0 90px rgba(220, 38, 38, 0.55)',
          }}
        />
      )}

      {/* TITLE SCREEN OVERLAY */}
      {hud.phase === 'title' && (
        <div className="pointer-events-none absolute inset-0 z-20 flex flex-col justify-between p-6 md:p-10">
          <div className="max-w-xl rounded-2xl bg-[#07080F]/82 p-6">
            {/* Inline Vector Emblem Lockup */}
            <svg
              viewBox="0 0 320 72"
              className="h-16 w-auto"
              role="img"
              aria-label="Ghost Sentinel 3D"
            >
              <path
                d="M28 12C15 12 6 22 6 35V59L14 52L21 59L28 52L35 59L42 52L50 59V35C50 22 41 12 28 12Z"
                fill="#0D0D14"
                stroke="#22D3EE"
                strokeWidth="2.5"
              />
              <ellipse cx="20" cy="34" rx="4.5" ry="3.2" fill="#EF4444" />
              <ellipse cx="36" cy="34" rx="4.5" ry="3.2" fill="#EF4444" />
              <text
                x="66"
                y="37"
                fill="#EDEDF5"
                fontFamily="Plus Jakarta Sans, sans-serif"
                fontWeight="800"
                fontSize="26"
                letterSpacing="-0.5"
              >
                GHOST SENTINEL
              </text>
              <text
                x="68"
                y="56"
                fill="#22D3EE"
                fontFamily="JetBrains Mono, monospace"
                fontWeight="600"
                fontSize="12"
                letterSpacing="3"
              >
                3D ARENA DEFENSE
              </text>
            </svg>

            <div className="mt-5 flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                data-start="true"
                onClick={startMission}
                className="pointer-events-auto inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-cyan-500 px-6 text-sm font-bold text-slate-950 hover:bg-cyan-400"
              >
                <Play className="h-4 w-4 fill-current" />
                <span>Start Mission</span>
              </button>
              <button
                type="button"
                onClick={() => setShowLeaderboard((s) => !s)}
                className="pointer-events-auto inline-flex min-h-[48px] items-center gap-2 rounded-xl border border-white/15 bg-[#12121B]/95 px-4 text-xs font-semibold text-[#EDEDF5] hover:border-cyan-400/50"
              >
                <Trophy className="h-4 w-4 text-amber-400" />
                <span>Leaderboard</span>
              </button>
              {onExitToApp && (
                <button
                  type="button"
                  onClick={onExitToApp}
                  className="pointer-events-auto inline-flex min-h-[48px] items-center rounded-xl border border-white/15 bg-[#12121B]/95 px-4 text-xs font-medium text-[#9A9AB0] hover:text-white"
                >
                  Exit
                </button>
              )}
            </div>
          </div>

          {showLeaderboard && (
            <div className="pointer-events-auto max-w-md rounded-2xl border border-white/15 bg-[#0D0D14]/95 p-4 text-xs text-[#EDEDF5]">
              <div className="mb-2 flex items-center justify-between font-semibold">
                <span>Top Arena Pilots</span>
                <button
                  type="button"
                  onClick={() => setShowLeaderboard(false)}
                  className="text-[#9A9AB0] hover:text-white"
                >
                  Close
                </button>
              </div>
              {leaderboard.length === 0 ? (
                <p className="text-[#9A9AB0]">
                  Complete a wave run while signed in to post your high score.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {leaderboard.slice(0, 5).map((entry, idx) => (
                    <div
                      key={entry.id}
                      className="flex items-center justify-between border-b border-white/5 pb-1 tabular-nums"
                    >
                      <span>
                        0{idx + 1}. {entry.playerName}
                      </span>
                      <span className="font-mono text-cyan-300">
                        {entry.score} · W{entry.wave} · {entry.accuracy}%
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Single flat borderless control hint */}
          <div className="text-xs font-medium text-[#9A9AB0]">
            WASD / Arrows Move · Click / Space Fire · Shift Dash · P Pause · Enter Start
          </div>
        </div>
      )}

      {/* ACTIVE GAMEPLAY HUD (>=85% clear viewport, zero backdrop-filter) */}
      {hud.phase === 'playing' && (
        <div className="pointer-events-none absolute inset-0 z-10 flex flex-col justify-between p-4">
          {/* Top Perimeter Clusters */}
          <div className="flex items-start justify-between gap-4">
            {/* Top-Left: Vitality + Dash */}
            <div className="rounded-xl bg-[#0D0D14]/88 px-3.5 py-2.5">
              <div className="flex items-baseline gap-2.5">
                <span className="text-[11px] font-semibold tracking-wider text-[#9A9AB0]">HP</span>
                <span
                  data-testid="game-hp-readout"
                  className="font-mono text-2xl font-bold text-[#EDEDF5] tabular-nums"
                >
                  {hud.hp}
                </span>
              </div>
              <div className="mt-1.5 h-2 w-36 overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full transition-all duration-150"
                  style={{
                    width: `${hpPct}%`,
                    backgroundColor: hpPct > 35 ? '#22D3EE' : '#EF4444',
                  }}
                />
              </div>
              <div className="mt-1 text-[11px] font-medium text-[#9A9AB0]">
                {hud.dashReady ? 'Dash Ready [Shift]' : 'Dash Recharging'}
              </div>
            </div>

            {/* Top-Center: Wave & Score */}
            <div className="rounded-xl bg-[#0D0D14]/88 px-4 py-2 text-center">
              <div className="text-[11px] font-semibold tracking-wider text-cyan-300">
                WAVE {hud.wave}/{hud.maxWaves} · {hud.enemiesRemaining} HOSTILES
              </div>
              <div
                data-testid="game-score-readout"
                className="font-mono text-2xl font-bold text-[#EDEDF5] tabular-nums"
              >
                {hud.score}
              </div>
              {hud.combo > 1 && (
                <div className="text-[11px] font-semibold text-amber-300 tabular-nums">
                  {hud.combo}x COMBO
                </div>
              )}
            </div>

            {/* Top-Right: Mute & Pause square icon buttons */}
            <div className="pointer-events-auto flex items-center gap-2">
              <button
                type="button"
                tabIndex={-1}
                aria-label={muted ? 'Unmute audio [M]' : 'Mute audio [M]'}
                onClick={(e) => {
                  e.currentTarget.blur();
                  toggleMute();
                }}
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-white/15 bg-[#0D0D14]/90 text-[#EDEDF5] hover:border-cyan-400"
              >
                {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </button>
              <button
                type="button"
                tabIndex={-1}
                aria-label="Pause mission [P]"
                onClick={(e) => {
                  e.currentTarget.blur();
                  togglePause();
                }}
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-white/15 bg-[#0D0D14]/90 text-[#EDEDF5] hover:border-cyan-400"
              >
                <Pause className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Touch Controls on mobile */}
          <div className="pointer-events-auto flex items-end justify-between md:hidden">
            <div className="grid grid-cols-3 gap-1">
              <div />
              <button
                type="button"
                aria-label="Move Up"
                onTouchStart={() => (touchMoveRef.current.z = -1)}
                onTouchEnd={() => (touchMoveRef.current.z = 0)}
                className="h-11 w-11 rounded-xl bg-[#14141C]/90 text-xs font-bold text-white"
              >
                ▲
              </button>
              <div />
              <button
                type="button"
                aria-label="Move Left"
                onTouchStart={() => (touchMoveRef.current.x = -1)}
                onTouchEnd={() => (touchMoveRef.current.x = 0)}
                className="h-11 w-11 rounded-xl bg-[#14141C]/90 text-xs font-bold text-white"
              >
                ◀
              </button>
              <button
                type="button"
                aria-label="Move Down"
                onTouchStart={() => (touchMoveRef.current.z = 1)}
                onTouchEnd={() => (touchMoveRef.current.z = 0)}
                className="h-11 w-11 rounded-xl bg-[#14141C]/90 text-xs font-bold text-white"
              >
                ▼
              </button>
              <button
                type="button"
                aria-label="Move Right"
                onTouchStart={() => (touchMoveRef.current.x = 1)}
                onTouchEnd={() => (touchMoveRef.current.x = 0)}
                className="h-11 w-11 rounded-xl bg-[#14141C]/90 text-xs font-bold text-white"
              >
                ▶
              </button>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onTouchStart={() => (dashQueuedRef.current = true)}
                className="h-12 rounded-xl bg-violet-600 px-4 text-xs font-bold text-white"
              >
                DASH
              </button>
              <button
                type="button"
                onTouchStart={() => (mouseDownRef.current = true)}
                onTouchEnd={() => (mouseDownRef.current = false)}
                className="h-12 rounded-xl bg-cyan-500 px-5 text-xs font-bold text-slate-950"
              >
                FIRE
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PAUSED / VICTORY / GAME OVER MODAL */}
      {(hud.phase === 'paused' || hud.phase === 'victory' || hud.phase === 'gameover') && (
        <div className="pointer-events-auto absolute inset-0 z-30 flex items-center justify-center bg-[#07080F]/75 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-white/15 bg-[#12121B] p-6 text-center shadow-2xl">
            <h2 className="font-display text-2xl font-bold text-[#EDEDF5]">
              {hud.phase === 'paused'
                ? 'Mission Paused'
                : hud.phase === 'victory'
                  ? 'Arena Cleared'
                  : 'Sentinel Down'}
            </h2>
            <p className="mt-1 text-xs text-[#9A9AB0]">
              {hud.phase === 'victory'
                ? 'All 5 hostile waves neutralized.'
                : hud.phase === 'paused'
                  ? 'Press P or Resume to return to the arena.'
                  : `Reached Wave ${hud.wave} of ${hud.maxWaves}.`}
            </p>

            <div className="mt-4 grid grid-cols-3 gap-2 rounded-xl bg-[#090910] p-3 tabular-nums">
              <div>
                <div className="text-[11px] text-[#9A9AB0]">SCORE</div>
                <div className="font-mono text-base font-bold text-cyan-300">{hud.score}</div>
              </div>
              <div>
                <div className="text-[11px] text-[#9A9AB0]">BEST</div>
                <div className="font-mono text-base font-bold text-[#EDEDF5]">
                  {Math.max(bestScore, hud.score)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#9A9AB0]">ACC</div>
                <div className="font-mono text-base font-bold text-amber-300">{hud.accuracy}%</div>
              </div>
            </div>

            <div className="mt-5 space-y-2.5">
              {hud.phase === 'paused' ? (
                <button
                  type="button"
                  onClick={togglePause}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-cyan-500 text-sm font-bold text-slate-950 hover:bg-cyan-400"
                >
                  <Play className="h-4 w-4 fill-current" />
                  <span>Resume</span>
                </button>
              ) : (
                <button
                  type="button"
                  data-start="true"
                  onClick={startMission}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-cyan-500 text-sm font-bold text-slate-950 hover:bg-cyan-400"
                >
                  <RotateCcw className="h-4 w-4" />
                  <span>{hud.phase === 'victory' ? 'Play Again' : 'Try Again'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={startMission}
                className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-white/15 bg-[#191926] text-xs font-semibold text-[#EDEDF5] hover:border-cyan-400/40"
              >
                <span>Restart Run [R]</span>
              </button>

              <button
                type="button"
                onClick={returnToTitle}
                className="min-h-[38px] w-full text-xs font-medium text-[#9A9AB0] hover:text-white"
              >
                Return to Title
              </button>
              {onExitToApp && (
                <button
                  type="button"
                  onClick={onExitToApp}
                  className="min-h-[36px] w-full text-xs font-medium text-[#9A9AB0] hover:text-cyan-300"
                >
                  Exit to @GHOST AI
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
