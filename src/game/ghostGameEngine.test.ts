import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ARENA_RADIUS,
  buildWaveRoster,
  createInitialGameState,
  getAccuracyPct,
  stepGameState,
} from './ghostGameEngine.ts';

const idleInput = {
  moveX: 0,
  moveZ: 0,
  aimX: 0,
  aimZ: 0,
  firing: false,
  dashPressed: false,
};

test('createInitialGameState supports title and autostart playing states with wave 1 enemies', () => {
  const title = createInitialGameState(false);
  assert.equal(title.phase, 'title');
  assert.equal(title.enemies.length, 0);

  const playing = createInitialGameState(true);
  assert.equal(playing.phase, 'playing');
  assert.equal(playing.wave, 1);
  assert.equal(playing.enemies.length, buildWaveRoster(1).length);
  assert.equal(playing.player.hp, 100);
});

test('player movement clamps inside arena bounds and dash triggers cooldown + invulnerability', () => {
  const state = createInitialGameState(true);
  state.enemies = [state.enemies[0]];
  state.enemies[0].x = -14;
  state.enemies[0].z = -14;

  // Attempt to move far outside arena
  for (let i = 0; i < 120; i++) {
    stepGameState(
      state,
      { ...idleInput, moveX: 1, moveZ: 0 },
      0.04
    );
  }
  const radial = Math.hypot(state.player.x, state.player.z);
  assert.ok(radial <= ARENA_RADIUS - 1.0, `Player must stay inside arena (got ${radial})`);

  const dashEvents = stepGameState(
    state,
    { ...idleInput, moveX: 0, moveZ: -1, dashPressed: true },
    0.016
  );
  assert.ok(dashEvents.some((e) => e.type === 'dash'));
  assert.ok(state.player.dashCooldown > 1.0);
  assert.ok(state.player.invulnTimer > 0.15);
});

test('shooting hits enemies, awards combo score, triggers hitstop, and advances wave on wipeout', () => {
  const state = createInitialGameState(true);
  state.enemies = [
    {
      id: 99,
      archetype: 'chaser',
      x: 0,
      z: 2,
      vx: 0,
      vz: 0,
      angle: 0,
      hp: 30,
      maxHp: 30,
      radius: 0.8,
      phase: 'advance',
      phaseTimer: 1,
      targetX: 0,
      targetZ: 6,
      flashTimer: 0,
    },
  ];
  state.player.x = 0;
  state.player.z = 6;

  // Fire straight north toward (0, 2)
  let killed = false;
  for (let i = 0; i < 40; i++) {
    const evs = stepGameState(
      state,
      { ...idleInput, aimX: 0, aimZ: 2, firing: true },
      0.03
    );
    if (evs.some((e) => e.type === 'enemyKill')) {
      killed = true;
    }
    if (evs.some((e) => e.type === 'waveClear')) {
      break;
    }
  }

  assert.equal(killed, true);
  assert.ok(state.score >= 135);
  assert.equal(state.wave, 2);
  assert.ok(getAccuracyPct(state) > 0);
});

test('turret telegraphs before firing and player reaches victory after wave 5', () => {
  const state = createInitialGameState(true);
  state.wave = 5;
  state.enemies = [
    {
      id: 77,
      archetype: 'turret',
      x: 0,
      z: -10,
      vx: 0,
      vz: 0,
      angle: 0,
      hp: 15,
      maxHp: 55,
      radius: 0.95,
      phase: 'advance',
      phaseTimer: 0.02,
      targetX: 0,
      targetZ: 6,
      flashTimer: 0,
    },
  ];

  const ev1 = stepGameState(state, idleInput, 0.03);
  assert.ok(ev1.some((e) => e.type === 'telegraph'));
  assert.equal(state.enemies[0].phase, 'telegraph');

  // Wait through 0.72s telegraph -> turret spawns enemy projectile
  for (let i = 0; i < 20; i++) {
    stepGameState(state, idleInput, 0.04);
  }
  assert.ok(state.projectiles.some((pr) => !pr.fromPlayer));

  // Finish final wave 5 enemy -> victory
  state.enemies[0].hp = 10;
  state.enemies[0].x = 0;
  state.enemies[0].z = 2;
  for (let i = 0; i < 25; i++) {
    stepGameState(state, { ...idleInput, aimX: 0, aimZ: 2, firing: true }, 0.03);
    if (state.phase === 'victory') break;
  }
  assert.equal(state.phase, 'victory');
  assert.ok(state.score >= 500);
});
