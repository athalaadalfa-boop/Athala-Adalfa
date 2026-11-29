import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_CUSTOMIZATION } from './characterConfig';
import {
  MULTIPLAYER_CONFIG,
  MultiplayerRoomRegistry,
  computeDamageForHitZone,
  computeDirectionalDamageAngle,
  generateRoomCode,
  isValidRoomCode,
  normalizeRoomCode,
  sanitizeUsername,
} from './multiplayerProtocol';

test('generateRoomCode and normalizeRoomCode produce valid 5-character alphanumeric codes', () => {
  const existing = new Set<string>(['ABCDE']);
  const code = generateRoomCode(existing);
  assert.equal(code.length, 5);
  assert.equal(isValidRoomCode(code), true);
  assert.notEqual(code, 'ABCDE');

  assert.equal(normalizeRoomCode('  x7k-2p! '), 'X7K2P');
  assert.equal(isValidRoomCode(normalizeRoomCode('x7k2p')), true);
  assert.equal(isValidRoomCode(normalizeRoomCode('ab1')), false);
});

test('sanitizeUsername enforces 3-16 characters and strips unsafe characters', () => {
  assert.equal(sanitizeUsername('ab').valid, false);
  assert.equal(sanitizeUsername('   ').valid, false);

  const valid = sanitizeUsername('  <script>Atl_King</script>  ');
  assert.equal(valid.valid, true);
  assert.ok(valid.username.length >= 3 && valid.username.length <= 16);
  assert.ok(!valid.username.includes('<'));

  const longName = sanitizeUsername('SuperLongOperativeUsername12345');
  assert.equal(longName.valid, true);
  assert.equal(longName.username.length, 16);
});

test('MultiplayerRoomRegistry handles Create Room, Join Room, Host Migration, and Empty Cleanup', () => {
  const registry = new MultiplayerRoomRegistry(() => 0.42);

  const created = registry.createRoom('p1', 'HostOperative', DEFAULT_CUSTOMIZATION);
  assert.equal(created.ok, true);
  if (!created.ok) return;

  const roomCode = created.snapshot.roomCode;
  assert.equal(created.snapshot.hostId, 'p1');
  assert.equal(created.snapshot.pvpEnabled, false);
  assert.equal(created.snapshot.players.length, 1);

  // Second player joins room
  const joined = registry.joinRoom('p2', roomCode.toLowerCase(), 'GuestTwo', {
    ...DEFAULT_CUSTOMIZATION,
    upperStyle: 'oversized-puffer',
    upperColor: 'crimson',
  });
  assert.equal(joined.ok, true);
  if (!joined.ok) return;
  assert.equal(joined.snapshot.players.length, 2);
  assert.equal(joined.player.customization.upperStyle, 'oversized-puffer');

  // Host disconnects -> p2 automatically promoted to host
  const hostLeave = registry.removePlayer('p1');
  assert.ok(hostLeave);
  assert.equal(hostLeave.hostChanged, true);
  assert.equal(hostLeave.newHostId, 'p2');
  assert.equal(hostLeave.roomDeleted, false);

  // Remaining player disconnects -> room deleted
  const lastLeave = registry.removePlayer('p2');
  assert.ok(lastLeave);
  assert.equal(lastLeave.roomDeleted, true);
  assert.equal(registry.rooms.size, 0);
});

test('Host PvP toggle enforces host permission and gates body (20) and headshot (45) damage & respawn', () => {
  const registry = new MultiplayerRoomRegistry(() => 0.25);
  const created = registry.createRoom('host1', 'AlphaHost', DEFAULT_CUSTOMIZATION);
  assert.equal(created.ok, true);
  if (!created.ok) return;

  const code = created.snapshot.roomCode;
  const joined = registry.joinRoom('guest2', code, 'BravoGuest', DEFAULT_CUSTOMIZATION);
  assert.equal(joined.ok, true);

  // Non-host cannot toggle PvP
  const guestToggle = registry.togglePvp('guest2');
  assert.equal(guestToggle.ok, false);

  // While PvP is OFF, hits deal 0 damage and are rejected
  assert.equal(computeDamageForHitZone('body', false), 0);
  assert.equal(computeDamageForHitZone('head', false), 0);
  const hitWhileOff = registry.applyHit('host1', 'guest2', 'head');
  assert.equal(hitWhileOff.applied, false);

  // Host enables PvP
  const hostToggle = registry.togglePvp('host1');
  assert.equal(hostToggle.ok, true);
  if (!hostToggle.ok) return;
  assert.equal(hostToggle.pvpEnabled, true);

  // Body shot deals 20 damage (100 -> 80)
  const bodyHit = registry.applyHit('host1', 'guest2', 'body');
  assert.equal(bodyHit.applied, true);
  if (!bodyHit.applied) return;
  assert.equal(bodyHit.damage, MULTIPLAYER_CONFIG.BODY_DAMAGE);
  assert.equal(bodyHit.hp, 80);
  assert.equal(bodyHit.eliminated, false);

  // Headshot deals 45 damage (80 -> 35)
  const headHit1 = registry.applyHit('host1', 'guest2', 'head');
  assert.equal(headHit1.applied, true);
  if (!headHit1.applied) return;
  assert.equal(headHit1.damage, MULTIPLAYER_CONFIG.HEAD_DAMAGE);
  assert.equal(headHit1.hp, 35);
  assert.equal(headHit1.eliminated, false);

  // Second headshot eliminates victim (35 -> 0)
  const headHit2 = registry.applyHit('host1', 'guest2', 'head');
  assert.equal(headHit2.applied, true);
  if (!headHit2.applied) return;
  assert.equal(headHit2.hp, 0);
  assert.equal(headHit2.eliminated, true);
  assert.equal(headHit2.shooter.kills, 1);
  assert.equal(headHit2.target.deaths, 1);

  // Eliminated player cannot be damaged again until respawned
  const extraHit = registry.applyHit('host1', 'guest2', 'body');
  assert.equal(extraHit.applied, false);

  // Respawn restores 100 HP and clears eliminated flag
  const respawned = registry.respawnPlayer('guest2');
  assert.ok(respawned);
  assert.equal(respawned.player.hp, 100);
  assert.equal(respawned.player.isEliminated, false);
});

test('computeDirectionalDamageAngle points toward shooter relative to victim camera yaw', () => {
  // Victim at origin facing -Z (yaw = 0)
  // Attacker directly in front at (0, -10) -> angle ~ 0
  const front = computeDirectionalDamageAngle(0, 0, 0, 0, -10);
  assert.ok(Math.abs(front) < 1e-5);

  // Attacker directly to victim's right at (+10, 0) -> angle ~ +PI/2
  const right = computeDirectionalDamageAngle(0, 0, 0, 10, 0);
  assert.ok(Math.abs(right - Math.PI / 2) < 1e-5);

  // Attacker directly to victim's left at (-10, 0) -> angle ~ -PI/2
  const left = computeDirectionalDamageAngle(0, 0, 0, -10, 0);
  assert.ok(Math.abs(left + Math.PI / 2) < 1e-5);
});
