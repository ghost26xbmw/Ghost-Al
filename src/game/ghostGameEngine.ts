export type GameLifecycleState = 'title' | 'playing' | 'paused' | 'gameover' | 'victory';

export type EnemyArchetype = 'chaser' | 'turret' | 'charger';

export type EnemyActionPhase = 'advance' | 'telegraph' | 'attack' | 'recover';

export interface Vec2 {
  x: number;
  z: number;
}

export interface PlayerState {
  x: number;
  z: number;
  vx: number;
  vz: number;
  aimAngle: number;
  hp: number;
  maxHp: number;
  dashCooldown: number;
  dashTimer: number;
  dashDirX: number;
  dashDirZ: number;
  fireCooldown: number;
  invulnTimer: number;
}

export interface Projectile {
  id: number;
  fromPlayer: boolean;
  x: number;
  z: number;
  vx: number;
  vz: number;
  radius: number;
  damage: number;
  ttl: number;
}

export interface EnemyEntity {
  id: number;
  archetype: EnemyArchetype;
  x: number;
  z: number;
  vx: number;
  vz: number;
  angle: number;
  hp: number;
  maxHp: number;
  radius: number;
  phase: EnemyActionPhase;
  phaseTimer: number;
  targetX: number;
  targetZ: number;
  flashTimer: number;
}

export interface GameEvent {
  type: 'shoot' | 'enemyHit' | 'enemyKill' | 'playerHit' | 'dash' | 'waveClear' | 'victory' | 'gameover' | 'telegraph';
  x: number;
  z: number;
  color?: string;
}

export interface GameEngineState {
  phase: GameLifecycleState;
  arenaRadius: number;
  wave: number;
  maxWaves: number;
  waveBannerTimer: number;
  score: number;
  combo: number;
  comboTimer: number;
  shotsFired: number;
  shotsHit: number;
  elapsedSec: number;
  hitstopTimer: number;
  trauma: number;
  nextEntityId: number;
  player: PlayerState;
  enemies: EnemyEntity[];
  projectiles: Projectile[];
}

export interface PlayerInput {
  moveX: number;
  moveZ: number;
  aimX: number;
  aimZ: number;
  firing: boolean;
  dashPressed: boolean;
}

export const ARENA_RADIUS = 19;
export const MAX_WAVES = 5;

export function createInitialGameState(startPlaying = false): GameEngineState {
  const state: GameEngineState = {
    phase: startPlaying ? 'playing' : 'title',
    arenaRadius: ARENA_RADIUS,
    wave: 1,
    maxWaves: MAX_WAVES,
    waveBannerTimer: startPlaying ? 1.8 : 0,
    score: 0,
    combo: 0,
    comboTimer: 0,
    shotsFired: 0,
    shotsHit: 0,
    elapsedSec: 0,
    hitstopTimer: 0,
    trauma: 0,
    nextEntityId: 1,
    player: {
      x: 0,
      z: 6,
      vx: 0,
      vz: 0,
      aimAngle: 0,
      hp: 100,
      maxHp: 100,
      dashCooldown: 0,
      dashTimer: 0,
      dashDirX: 0,
      dashDirZ: -1,
      fireCooldown: 0,
      invulnTimer: 0,
    },
    enemies: [],
    projectiles: [],
  };

  if (startPlaying) {
    spawnWave(state, 1);
  }
  return state;
}

export function clampToArena(x: number, z: number, limit: number): Vec2 {
  const distSq = x * x + z * z;
  if (distSq <= limit * limit) return { x, z };
  const dist = Math.sqrt(distSq) || 1;
  return { x: (x / dist) * limit, z: (z / dist) * limit };
}

export function buildWaveRoster(wave: number): EnemyArchetype[] {
  switch (wave) {
    case 1:
      return ['chaser', 'chaser', 'turret', 'chaser'];
    case 2:
      return ['chaser', 'turret', 'charger', 'chaser', 'turret'];
    case 3:
      return ['chaser', 'charger', 'turret', 'chaser', 'charger', 'turret'];
    case 4:
      return ['charger', 'turret', 'chaser', 'chaser', 'charger', 'turret', 'chaser'];
    default:
      return ['charger', 'turret', 'charger', 'turret', 'chaser', 'chaser', 'turret', 'charger'];
  }
}

export function spawnWave(state: GameEngineState, waveNum: number): void {
  const roster = buildWaveRoster(waveNum);
  const spawnRadius = state.arenaRadius - 3.2;
  state.wave = waveNum;
  state.waveBannerTimer = 1.8;

  roster.forEach((archetype, idx) => {
    const angle = (idx / roster.length) * Math.PI * 2 + waveNum * 0.4;
    const sx = Math.cos(angle) * spawnRadius;
    const sz = Math.sin(angle) * spawnRadius;

    const specs =
      archetype === 'chaser'
        ? { hp: 35, radius: 0.78, timer: 0.4 }
        : archetype === 'turret'
          ? { hp: 55, radius: 0.95, timer: 1.1 + (idx % 3) * 0.35 }
          : { hp: 85, radius: 1.12, timer: 1.4 + (idx % 2) * 0.4 };

    state.enemies.push({
      id: state.nextEntityId++,
      archetype,
      x: sx,
      z: sz,
      vx: 0,
      vz: 0,
      angle: Math.atan2(-sx, -sz),
      hp: specs.hp,
      maxHp: specs.hp,
      radius: specs.radius,
      phase: 'advance',
      phaseTimer: specs.timer,
      targetX: state.player.x,
      targetZ: state.player.z,
      flashTimer: 0,
    });
  });
}

export function getAccuracyPct(state: Pick<GameEngineState, 'shotsFired' | 'shotsHit'>): number {
  if (state.shotsFired <= 0) return 0;
  return Math.min(100, Math.round((state.shotsHit / state.shotsFired) * 100));
}

export function stepGameState(
  state: GameEngineState,
  input: PlayerInput,
  rawDt: number
): GameEvent[] {
  const events: GameEvent[] = [];
  if (state.phase !== 'playing') return events;

  const dt = Math.min(Math.max(rawDt, 0), 0.05);
  state.elapsedSec += dt;
  state.trauma = Math.max(0, state.trauma - dt * 1.9);
  state.waveBannerTimer = Math.max(0, state.waveBannerTimer - dt);

  if (state.comboTimer > 0) {
    state.comboTimer = Math.max(0, state.comboTimer - dt);
    if (state.comboTimer === 0) state.combo = 0;
  }

  if (state.hitstopTimer > 0) {
    state.hitstopTimer = Math.max(0, state.hitstopTimer - dt);
    return events;
  }

  const p = state.player;
  p.dashCooldown = Math.max(0, p.dashCooldown - dt);
  p.fireCooldown = Math.max(0, p.fireCooldown - dt);
  p.invulnTimer = Math.max(0, p.invulnTimer - dt);

  // Aiming
  const dxAim = input.aimX - p.x;
  const dzAim = input.aimZ - p.z;
  if (dxAim * dxAim + dzAim * dzAim > 0.001) {
    p.aimAngle = Math.atan2(dxAim, dzAim);
  }

  // Movement & Dash
  const moveLen = Math.hypot(input.moveX, input.moveZ);
  const normX = moveLen > 0 ? input.moveX / moveLen : 0;
  const normZ = moveLen > 0 ? input.moveZ / moveLen : 0;

  if (input.dashPressed && p.dashCooldown <= 0 && p.dashTimer <= 0) {
    p.dashTimer = 0.17;
    p.dashCooldown = 1.25;
    p.invulnTimer = Math.max(p.invulnTimer, 0.22);
    if (moveLen > 0.1) {
      p.dashDirX = normX;
      p.dashDirZ = normZ;
    } else {
      p.dashDirX = Math.sin(p.aimAngle);
      p.dashDirZ = Math.cos(p.aimAngle);
    }
    events.push({ type: 'dash', x: p.x, z: p.z, color: '#22D3EE' });
  }

  if (p.dashTimer > 0) {
    p.dashTimer = Math.max(0, p.dashTimer - dt);
    const dashSpeed = 24;
    p.vx = p.dashDirX * dashSpeed;
    p.vz = p.dashDirZ * dashSpeed;
  } else {
    const moveSpeed = 9.4;
    const targetVx = normX * moveSpeed;
    const targetVz = normZ * moveSpeed;
    const accel = Math.min(1, dt * 14);
    p.vx += (targetVx - p.vx) * accel;
    p.vz += (targetVz - p.vz) * accel;
  }

  const nextPlayerPos = clampToArena(p.x + p.vx * dt, p.z + p.vz * dt, state.arenaRadius - 1.1);
  p.x = nextPlayerPos.x;
  p.z = nextPlayerPos.z;

  // Player Fire
  if (input.firing && p.fireCooldown <= 0) {
    p.fireCooldown = 0.16;
    state.shotsFired += 1;
    const dirX = Math.sin(p.aimAngle);
    const dirZ = Math.cos(p.aimAngle);
    const projSpeed = 26;
    state.projectiles.push({
      id: state.nextEntityId++,
      fromPlayer: true,
      x: p.x + dirX * 0.9,
      z: p.z + dirZ * 0.9,
      vx: dirX * projSpeed,
      vz: dirZ * projSpeed,
      radius: 0.32,
      damage: 20,
      ttl: 1.4,
    });
    events.push({ type: 'shoot', x: p.x, z: p.z, color: '#22D3EE' });
  }

  // Update Enemies (3 Distinct Policies with Telegraphing)
  for (const enemy of state.enemies) {
    enemy.flashTimer = Math.max(0, enemy.flashTimer - dt);
    const toPlayerX = p.x - enemy.x;
    const toPlayerZ = p.z - enemy.z;
    const dist = Math.hypot(toPlayerX, toPlayerZ) || 0.001;
    const dirX = toPlayerX / dist;
    const dirZ = toPlayerZ / dist;

    if (enemy.archetype === 'chaser') {
      // Policy 1: Fast sinusoidal weaving rusher
      const weave = Math.sin(state.elapsedSec * 4.5 + enemy.id) * 0.42;
      const perpX = -dirZ;
      const perpZ = dirX;
      const speed = 5.4 + state.wave * 0.3;
      enemy.vx = (dirX + perpX * weave) * speed;
      enemy.vz = (dirZ + perpZ * weave) * speed;
      enemy.angle = Math.atan2(enemy.vx, enemy.vz);
      const pos = clampToArena(
        enemy.x + enemy.vx * dt,
        enemy.z + enemy.vz * dt,
        state.arenaRadius - enemy.radius
      );
      enemy.x = pos.x;
      enemy.z = pos.z;
    } else if (enemy.archetype === 'turret') {
      // Policy 2: Maintains perimeter orbit, locks target with 0.72s laser telegraph, then fires bolt
      enemy.phaseTimer -= dt;
      if (enemy.phase === 'advance') {
        const desiredDist = 11.5;
        const radialPush = dist < desiredDist - 1.5 ? -1 : dist > desiredDist + 1.5 ? 1 : 0;
        const tangentDir = enemy.id % 2 === 0 ? 1 : -1;
        enemy.vx = (dirX * radialPush * 2.5) + (-dirZ * tangentDir * 3.1);
        enemy.vz = (dirZ * radialPush * 2.5) + (dirX * tangentDir * 3.1);
        enemy.angle = Math.atan2(dirX, dirZ);
        const pos = clampToArena(
          enemy.x + enemy.vx * dt,
          enemy.z + enemy.vz * dt,
          state.arenaRadius - enemy.radius
        );
        enemy.x = pos.x;
        enemy.z = pos.z;

        if (enemy.phaseTimer <= 0) {
          enemy.phase = 'telegraph';
          enemy.phaseTimer = 0.72;
          enemy.targetX = p.x;
          enemy.targetZ = p.z;
          enemy.vx = 0;
          enemy.vz = 0;
          events.push({ type: 'telegraph', x: enemy.x, z: enemy.z, color: '#F59E0B' });
        }
      } else if (enemy.phase === 'telegraph') {
        const tx = enemy.targetX - enemy.x;
        const tz = enemy.targetZ - enemy.z;
        enemy.angle = Math.atan2(tx, tz);
        if (enemy.phaseTimer <= 0) {
          const tDist = Math.hypot(tx, tz) || 1;
          const bSpeed = 13.5 + state.wave * 0.6;
          state.projectiles.push({
            id: state.nextEntityId++,
            fromPlayer: false,
            x: enemy.x + (tx / tDist) * 1.1,
            z: enemy.z + (tz / tDist) * 1.1,
            vx: (tx / tDist) * bSpeed,
            vz: (tz / tDist) * bSpeed,
            radius: 0.36,
            damage: 18,
            ttl: 2.2,
          });
          enemy.phase = 'recover';
          enemy.phaseTimer = 0.9;
        }
      } else {
        if (enemy.phaseTimer <= 0) {
          enemy.phase = 'advance';
          enemy.phaseTimer = 1.4;
        }
      }
    } else {
      // Policy 3: Shield Charger — approaches slowly, telegraphs amber lock for 0.68s, charges linearly
      enemy.phaseTimer -= dt;
      if (enemy.phase === 'advance') {
        const speed = 2.6;
        enemy.vx = dirX * speed;
        enemy.vz = dirZ * speed;
        enemy.angle = Math.atan2(dirX, dirZ);
        const pos = clampToArena(
          enemy.x + enemy.vx * dt,
          enemy.z + enemy.vz * dt,
          state.arenaRadius - enemy.radius
        );
        enemy.x = pos.x;
        enemy.z = pos.z;
        if (enemy.phaseTimer <= 0 || dist < 9.5) {
          enemy.phase = 'telegraph';
          enemy.phaseTimer = 0.68;
          enemy.targetX = dirX;
          enemy.targetZ = dirZ;
          enemy.vx = 0;
          enemy.vz = 0;
          events.push({ type: 'telegraph', x: enemy.x, z: enemy.z, color: '#F97316' });
        }
      } else if (enemy.phase === 'telegraph') {
        if (enemy.phaseTimer <= 0) {
          enemy.phase = 'attack';
          enemy.phaseTimer = 0.55;
          const chargeSpeed = 17.5;
          enemy.vx = enemy.targetX * chargeSpeed;
          enemy.vz = enemy.targetZ * chargeSpeed;
        }
      } else if (enemy.phase === 'attack') {
        const pos = clampToArena(
          enemy.x + enemy.vx * dt,
          enemy.z + enemy.vz * dt,
          state.arenaRadius - enemy.radius
        );
        enemy.x = pos.x;
        enemy.z = pos.z;
        if (enemy.phaseTimer <= 0) {
          enemy.phase = 'recover';
          enemy.phaseTimer = 0.85;
          enemy.vx = 0;
          enemy.vz = 0;
        }
      } else {
        if (enemy.phaseTimer <= 0) {
          enemy.phase = 'advance';
          enemy.phaseTimer = 1.6;
        }
      }
    }

    // Enemy-Player Contact Damage
    const contactDist = Math.hypot(p.x - enemy.x, p.z - enemy.z);
    if (contactDist < enemy.radius + 0.78 && p.invulnTimer <= 0) {
      p.hp = Math.max(0, p.hp - (enemy.archetype === 'charger' ? 24 : 16));
      p.invulnTimer = 0.75;
      state.combo = 0;
      state.comboTimer = 0;
      state.trauma = Math.min(1, state.trauma + 0.62);
      state.hitstopTimer = 0.045;
      events.push({ type: 'playerHit', x: p.x, z: p.z, color: '#EF4444' });
      if (p.hp <= 0) {
        state.phase = 'gameover';
        events.push({ type: 'gameover', x: p.x, z: p.z });
        return events;
      }
    }
  }

  // Update Projectiles & Collisions
  const survivingProjectiles: Projectile[] = [];
  for (const proj of state.projectiles) {
    proj.ttl -= dt;
    proj.x += proj.vx * dt;
    proj.z += proj.vz * dt;
    if (proj.ttl <= 0 || proj.x * proj.x + proj.z * proj.z > state.arenaRadius * state.arenaRadius) {
      continue;
    }

    let consumed = false;
    if (proj.fromPlayer) {
      for (const enemy of state.enemies) {
        const hitDist = Math.hypot(proj.x - enemy.x, proj.z - enemy.z);
        if (hitDist <= enemy.radius + proj.radius) {
          consumed = true;
          state.shotsHit += 1;
          enemy.hp -= proj.damage;
          enemy.flashTimer = 0.12;
          if (enemy.hp <= 0) {
            state.combo += 1;
            state.comboTimer = 3.2;
            const basePts =
              enemy.archetype === 'charger' ? 220 : enemy.archetype === 'turret' ? 160 : 110;
            state.score += basePts + Math.min(state.combo, 8) * 25;
            state.hitstopTimer = 0.036;
            state.trauma = Math.min(1, state.trauma + 0.28);
            events.push({
              type: 'enemyKill',
              x: enemy.x,
              z: enemy.z,
              color:
                enemy.archetype === 'charger'
                  ? '#F97316'
                  : enemy.archetype === 'turret'
                    ? '#A855F7'
                    : '#EF4444',
            });
          } else {
            events.push({ type: 'enemyHit', x: proj.x, z: proj.z, color: '#22D3EE' });
          }
          break;
        }
      }
    } else {
      const hitPlayer = Math.hypot(proj.x - p.x, proj.z - p.z) <= 0.78 + proj.radius;
      if (hitPlayer) {
        consumed = true;
        if (p.invulnTimer <= 0) {
          p.hp = Math.max(0, p.hp - proj.damage);
          p.invulnTimer = 0.65;
          state.combo = 0;
          state.comboTimer = 0;
          state.trauma = Math.min(1, state.trauma + 0.52);
          state.hitstopTimer = 0.04;
          events.push({ type: 'playerHit', x: p.x, z: p.z, color: '#EF4444' });
          if (p.hp <= 0) {
            state.phase = 'gameover';
            events.push({ type: 'gameover', x: p.x, z: p.z });
            return events;
          }
        }
      }
    }

    if (!consumed) {
      survivingProjectiles.push(proj);
    }
  }

  state.projectiles = survivingProjectiles;
  state.enemies = state.enemies.filter((e) => e.hp > 0);

  // Wave progression
  if (state.enemies.length === 0) {
    if (state.wave >= state.maxWaves) {
      state.score += 500 + p.hp * 5;
      state.phase = 'victory';
      events.push({ type: 'victory', x: p.x, z: p.z, color: '#22D3EE' });
    } else {
      const nextWave = state.wave + 1;
      p.hp = Math.min(p.maxHp, p.hp + 15);
      state.projectiles = [];
      spawnWave(state, nextWave);
      events.push({ type: 'waveClear', x: p.x, z: p.z, color: '#8B5CF6' });
    }
  }

  return events;
}
