import {
  DEFAULT_CUSTOMIZATION,
  sanitizeCustomization,
  type CharacterCustomization,
} from './characterConfig.ts';

export type HitZone = 'head' | 'body';

export const MULTIPLAYER_CONFIG = {
  MAX_HP: 100,
  BODY_DAMAGE: 20,
  HEAD_DAMAGE: 45, // 2.25x multiplier
  RESPAWN_DELAY_SEC: 3.0,
  RESPAWN_DELAY_MS: 3000,
  TRANSFORM_SEND_INTERVAL_MS: 50, // 20 Hz
  ROOM_CODE_LENGTH: 5,
  MIN_USERNAME_LEN: 3,
  MAX_USERNAME_LEN: 16,
  MAX_ROOMS: 200,
  MAX_PLAYERS_PER_ROOM: 12,
} as const;

export const SAFE_SPAWN_POINTS: ReadonlyArray<{
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
}> = [
  { x: 0, y: 1.6, z: 20.6, yaw: 0, pitch: -0.06 },
  { x: -3.2, y: 1.6, z: 20.6, yaw: -0.08, pitch: -0.06 },
  { x: 3.2, y: 1.6, z: 20.6, yaw: 0.08, pitch: -0.06 },
  { x: -5.4, y: 1.6, z: 20.4, yaw: -0.14, pitch: -0.06 },
  { x: 5.4, y: 1.6, z: 20.4, yaw: 0.14, pitch: -0.06 },
  { x: -1.6, y: 1.6, z: 21.1, yaw: -0.04, pitch: -0.06 },
  { x: 1.6, y: 1.6, z: 21.1, yaw: 0.04, pitch: -0.06 },
];

export interface PlayerTransformSnapshot {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  isCrouching: boolean;
  isReloading: boolean;
}

export interface RoomPlayerSnapshot {
  id: string;
  username: string;
  customization: CharacterCustomization;
  hp: number;
  maxHp: number;
  isEliminated: boolean;
  transform: PlayerTransformSnapshot;
  kills: number;
  deaths: number;
}

export interface RoomStateSnapshot {
  roomCode: string;
  hostId: string;
  selfId: string;
  pvpEnabled: boolean;
  players: RoomPlayerSnapshot[];
}

export interface KillFeedEntry {
  id: string;
  attackerId: string;
  attackerName: string;
  victimId: string;
  victimName: string;
  hitZone: HitZone;
  timestamp: number;
}

// Client -> Server WebSocket Messages
export type ClientToServerMessage =
  | {
      type: 'CREATE_ROOM';
      username: string;
      customization: CharacterCustomization;
      transform?: PlayerTransformSnapshot;
    }
  | {
      type: 'JOIN_ROOM';
      roomCode: string;
      username: string;
      customization: CharacterCustomization;
      transform?: PlayerTransformSnapshot;
    }
  | {
      type: 'LEAVE_ROOM';
    }
  | {
      type: 'PLAYER_TRANSFORM';
      transform: PlayerTransformSnapshot;
    }
  | {
      type: 'UPDATE_CUSTOMIZATION';
      customization: CharacterCustomization;
    }
  | {
      type: 'TOGGLE_PVP';
      pvpEnabled?: boolean;
    }
  | {
      type: 'PLAYER_SHOOT';
      origin: [number, number, number];
      yaw: number;
      pitch: number;
    }
  | {
      type: 'PLAYER_HIT';
      targetId: string;
      hitZone: HitZone;
      shooterId?: string;
    };

// Server -> Client WebSocket Messages
export type ServerToClientMessage =
  | {
      type: 'ROOM_JOINED';
      room: RoomStateSnapshot;
    }
  | {
      type: 'ROOM_ERROR';
      code: string;
      message: string;
    }
  | {
      type: 'PLAYER_JOINED';
      player: RoomPlayerSnapshot;
    }
  | {
      type: 'PLAYER_LEFT';
      playerId: string;
      newHostId: string;
    }
  | {
      type: 'HOST_CHANGED';
      newHostId: string;
    }
  | {
      type: 'PLAYER_TRANSFORM';
      playerId: string;
      transform: PlayerTransformSnapshot;
    }
  | {
      type: 'CUSTOMIZATION_UPDATED';
      playerId: string;
      customization: CharacterCustomization;
    }
  | {
      type: 'PVP_TOGGLED';
      pvpEnabled: boolean;
      byPlayerId: string;
    }
  | {
      type: 'PLAYER_SHOOT';
      playerId: string;
      origin: [number, number, number];
      yaw: number;
      pitch: number;
    }
  | {
      type: 'DAMAGE_APPLIED';
      targetId: string;
      shooterId: string;
      shooterName: string;
      hitZone: HitZone;
      damage: number;
      hp: number;
      attackerPos: [number, number, number];
    }
  | {
      type: 'PLAYER_ELIMINATED';
      targetId: string;
      targetName: string;
      shooterId: string;
      shooterName: string;
      hitZone: HitZone;
      attackerPos: [number, number, number];
      shooterKills: number;
      targetDeaths: number;
    }
  | {
      type: 'PLAYER_RESPAWNED';
      playerId: string;
      hp: number;
      transform: PlayerTransformSnapshot;
    };

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * Generates a 5-character uppercase alphanumeric room code avoiding ambiguous characters (0/O, 1/I).
 */
export function generateRoomCode(
  existingCodes?: ReadonlySet<string>,
  rng: () => number = Math.random,
): string {
  for (let attempt = 0; attempt < 64; attempt++) {
    let code = '';
    for (let i = 0; i < MULTIPLAYER_CONFIG.ROOM_CODE_LENGTH; i++) {
      const idx = Math.floor(rng() * ROOM_CODE_ALPHABET.length) % ROOM_CODE_ALPHABET.length;
      code += ROOM_CODE_ALPHABET[idx];
    }
    if (!existingCodes || !existingCodes.has(code)) {
      return code;
    }
  }
  return 'X7K2P';
}

export function normalizeRoomCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, MULTIPLAYER_CONFIG.ROOM_CODE_LENGTH);
}

export function isValidRoomCode(code: string): boolean {
  return /^[A-Z0-9]{5}$/.test(code);
}

/**
 * Sanitizes and validates a multiplayer username (3-16 characters, alphanumeric + space/underscore/dash).
 */
export function sanitizeUsername(raw: unknown): {
  valid: boolean;
  username: string;
  error?: string;
} {
  if (typeof raw !== 'string') {
    return { valid: false, username: '', error: 'Username must be between 3 and 16 characters.' };
  }
  // Strip HTML tags / control characters and collapse whitespace
  const cleaned = raw
    .replace(/[<>"'`\\]/g, '')
    .replace(/[^a-zA-Z0-9 _-]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.length < MULTIPLAYER_CONFIG.MIN_USERNAME_LEN) {
    return {
      valid: false,
      username: cleaned,
      error: `Username must be at least ${MULTIPLAYER_CONFIG.MIN_USERNAME_LEN} characters.`,
    };
  }
  const sliced = cleaned.slice(0, MULTIPLAYER_CONFIG.MAX_USERNAME_LEN).trim();
  if (sliced.length < MULTIPLAYER_CONFIG.MIN_USERNAME_LEN) {
    return {
      valid: false,
      username: sliced,
      error: `Username must be at least ${MULTIPLAYER_CONFIG.MIN_USERNAME_LEN} characters.`,
    };
  }
  return { valid: true, username: sliced };
}

export function computeDamageForHitZone(hitZone: HitZone, pvpEnabled: boolean): number {
  if (!pvpEnabled) return 0;
  return hitZone === 'head'
    ? MULTIPLAYER_CONFIG.HEAD_DAMAGE
    : MULTIPLAYER_CONFIG.BODY_DAMAGE;
}

export function sanitizeTransform(raw: unknown, fallbackIndex = 0): PlayerTransformSnapshot {
  const spawn = SAFE_SPAWN_POINTS[Math.abs(fallbackIndex) % SAFE_SPAWN_POINTS.length];
  if (!raw || typeof raw !== 'object') {
    return {
      x: spawn.x,
      y: spawn.y,
      z: spawn.z,
      yaw: spawn.yaw,
      pitch: spawn.pitch,
      isCrouching: false,
      isReloading: false,
    };
  }
  const obj = raw as Record<string, unknown>;
  const clampNum = (v: unknown, min: number, max: number, def: number): number => {
    const n = typeof v === 'number' ? v : Number(v);
    if (!Number.isFinite(n)) return def;
    return n < min ? min : n > max ? max : n;
  };
  return {
    x: clampNum(obj.x, -45, 45, spawn.x),
    y: clampNum(obj.y, -2, 15, spawn.y),
    z: clampNum(obj.z, -45, 45, spawn.z),
    yaw: clampNum(obj.yaw, -10000, 10000, spawn.yaw),
    pitch: clampNum(obj.pitch, -1.55, 1.55, spawn.pitch),
    isCrouching: Boolean(obj.isCrouching),
    isReloading: Boolean(obj.isReloading),
  };
}

/**
 * Pure directional damage indicator angle (in radians) relative to victim's camera heading.
 * 0 rad = attacker directly in front of victim
 * +PI/2 rad = attacker to victim's right
 * -PI/2 rad = attacker to victim's left
 * +/-PI rad = attacker directly behind victim
 */
export function computeDirectionalDamageAngle(
  victimX: number,
  victimZ: number,
  victimYaw: number,
  attackerX: number,
  attackerZ: number,
): number {
  const dx = attackerX - victimX;
  const dz = attackerZ - victimZ;
  if (dx * dx + dz * dz < 1e-6) return 0;

  // Player forward in world XZ is (-sin(yaw), -cos(yaw)); right is (cos(yaw), -sin(yaw))
  const fwdX = -Math.sin(victimYaw);
  const fwdZ = -Math.cos(victimYaw);
  const rightX = Math.cos(victimYaw);
  const rightZ = -Math.sin(victimYaw);

  const forwardDot = dx * fwdX + dz * fwdZ;
  const rightDot = dx * rightX + dz * rightZ;
  return Math.atan2(rightDot, forwardDot);
}

/**
 * Pure server-side Room Authority state machine so unit tests can deterministically
 * verify Create/Join Room, Host Migration, PvP Toggle, Damage/Headshot Math, and Respawn.
 */
export interface ServerPlayerRecord {
  id: string;
  username: string;
  customization: CharacterCustomization;
  hp: number;
  maxHp: number;
  isEliminated: boolean;
  eliminatedAtMs: number;
  transform: PlayerTransformSnapshot;
  kills: number;
  deaths: number;
  spawnIndex: number;
}

export interface ServerRoomRecord {
  roomCode: string;
  hostId: string;
  pvpEnabled: boolean;
  players: Map<string, ServerPlayerRecord>;
  nextSpawnCounter: number;
}

export class MultiplayerRoomRegistry {
  public readonly rooms = new Map<string, ServerRoomRecord>();
  private readonly playerToRoom = new Map<string, string>();
  private readonly rng: () => number;

  constructor(rng: () => number = Math.random) {
    this.rng = rng;
  }

  public getActiveRoomCodes(): Set<string> {
    return new Set(this.rooms.keys());
  }

  public getPlayerRoom(playerId: string): ServerRoomRecord | null {
    const code = this.playerToRoom.get(playerId);
    if (!code) return null;
    return this.rooms.get(code) ?? null;
  }

  public createRoom(
    playerId: string,
    rawUsername: unknown,
    rawCustomization: unknown,
    rawTransform?: unknown,
  ):
    | { ok: true; room: ServerRoomRecord; snapshot: RoomStateSnapshot }
    | { ok: false; code: string; message: string } {
    const userCheck = sanitizeUsername(rawUsername);
    if (!userCheck.valid) {
      return {
        ok: false,
        code: 'INVALID_USERNAME',
        message: userCheck.error ?? 'Invalid username.',
      };
    }

    this.removePlayer(playerId);

    if (this.rooms.size >= MULTIPLAYER_CONFIG.MAX_ROOMS) {
      return {
        ok: false,
        code: 'SERVER_FULL',
        message: 'Maximum active rooms reached. Try joining an existing room.',
      };
    }

    const roomCode = generateRoomCode(this.getActiveRoomCodes(), this.rng);
    const customization = sanitizeCustomization(rawCustomization ?? DEFAULT_CUSTOMIZATION);
    const transform = sanitizeTransform(rawTransform, 0);

    const playerRecord: ServerPlayerRecord = {
      id: playerId,
      username: userCheck.username,
      customization,
      hp: MULTIPLAYER_CONFIG.MAX_HP,
      maxHp: MULTIPLAYER_CONFIG.MAX_HP,
      isEliminated: false,
      eliminatedAtMs: 0,
      transform,
      kills: 0,
      deaths: 0,
      spawnIndex: 0,
    };

    const room: ServerRoomRecord = {
      roomCode,
      hostId: playerId,
      pvpEnabled: false,
      players: new Map([[playerId, playerRecord]]),
      nextSpawnCounter: 1,
    };

    this.rooms.set(roomCode, room);
    this.playerToRoom.set(playerId, roomCode);

    return {
      ok: true,
      room,
      snapshot: this.serializeRoom(room, playerId),
    };
  }

  public joinRoom(
    playerId: string,
    rawRoomCode: unknown,
    rawUsername: unknown,
    rawCustomization: unknown,
    rawTransform?: unknown,
  ):
    | {
        ok: true;
        room: ServerRoomRecord;
        player: RoomPlayerSnapshot;
        snapshot: RoomStateSnapshot;
      }
    | { ok: false; code: string; message: string } {
    const userCheck = sanitizeUsername(rawUsername);
    if (!userCheck.valid) {
      return {
        ok: false,
        code: 'INVALID_USERNAME',
        message: userCheck.error ?? 'Invalid username.',
      };
    }

    const roomCode = normalizeRoomCode(rawRoomCode);
    if (!isValidRoomCode(roomCode)) {
      return {
        ok: false,
        code: 'INVALID_ROOM_CODE',
        message: 'Room code must be a 5-character alphanumeric code.',
      };
    }

    const room = this.rooms.get(roomCode);
    if (!room) {
      return {
        ok: false,
        code: 'ROOM_NOT_FOUND',
        message: `Room "${roomCode}" was not found.`,
      };
    }

    if (!room.players.has(playerId) && room.players.size >= MULTIPLAYER_CONFIG.MAX_PLAYERS_PER_ROOM) {
      return {
        ok: false,
        code: 'ROOM_FULL',
        message: `Room "${roomCode}" is full (${MULTIPLAYER_CONFIG.MAX_PLAYERS_PER_ROOM} players max).`,
      };
    }

    this.removePlayer(playerId);

    const spawnIdx = room.nextSpawnCounter++;
    const customization = sanitizeCustomization(rawCustomization ?? DEFAULT_CUSTOMIZATION);
    const transform = sanitizeTransform(rawTransform, spawnIdx);

    const playerRecord: ServerPlayerRecord = {
      id: playerId,
      username: userCheck.username,
      customization,
      hp: MULTIPLAYER_CONFIG.MAX_HP,
      maxHp: MULTIPLAYER_CONFIG.MAX_HP,
      isEliminated: false,
      eliminatedAtMs: 0,
      transform,
      kills: 0,
      deaths: 0,
      spawnIndex: spawnIdx,
    };

    room.players.set(playerId, playerRecord);
    this.playerToRoom.set(playerId, roomCode);

    return {
      ok: true,
      room,
      player: this.serializePlayer(playerRecord),
      snapshot: this.serializeRoom(room, playerId),
    };
  }

  public removePlayer(playerId: string): {
    roomCode: string;
    remainingPlayerIds: string[];
    newHostId: string | null;
    hostChanged: boolean;
    roomDeleted: boolean;
  } | null {
    const roomCode = this.playerToRoom.get(playerId);
    if (!roomCode) return null;
    this.playerToRoom.delete(playerId);

    const room = this.rooms.get(roomCode);
    if (!room) return null;

    room.players.delete(playerId);

    if (room.players.size === 0) {
      this.rooms.delete(roomCode);
      return {
        roomCode,
        remainingPlayerIds: [],
        newHostId: null,
        hostChanged: false,
        roomDeleted: true,
      };
    }

    let hostChanged = false;
    if (room.hostId === playerId) {
      const nextHost = room.players.keys().next().value;
      if (nextHost) {
        room.hostId = nextHost;
        hostChanged = true;
      }
    }

    return {
      roomCode,
      remainingPlayerIds: Array.from(room.players.keys()),
      newHostId: room.hostId,
      hostChanged,
      roomDeleted: false,
    };
  }

  public updateTransform(
    playerId: string,
    rawTransform: unknown,
  ): { room: ServerRoomRecord; transform: PlayerTransformSnapshot } | null {
    const room = this.getPlayerRoom(playerId);
    if (!room) return null;
    const player = room.players.get(playerId);
    if (!player || player.isEliminated) return null;

    player.transform = sanitizeTransform(rawTransform, player.spawnIndex);
    return { room, transform: player.transform };
  }

  public updateCustomization(
    playerId: string,
    rawCustomization: unknown,
  ): { room: ServerRoomRecord; customization: CharacterCustomization } | null {
    const room = this.getPlayerRoom(playerId);
    if (!room) return null;
    const player = room.players.get(playerId);
    if (!player) return null;

    player.customization = sanitizeCustomization(rawCustomization);
    return { room, customization: player.customization };
  }

  public togglePvp(
    playerId: string,
    explicitValue?: boolean,
  ):
    | { ok: true; room: ServerRoomRecord; pvpEnabled: boolean }
    | { ok: false; code: string; message: string } {
    const room = this.getPlayerRoom(playerId);
    if (!room) {
      return { ok: false, code: 'NOT_IN_ROOM', message: 'You are not in a room.' };
    }
    if (room.hostId !== playerId) {
      return {
        ok: false,
        code: 'ONLY_HOST_CAN_TOGGLE_PVP',
        message: 'Only the Room Host can toggle PvP.',
      };
    }

    room.pvpEnabled = typeof explicitValue === 'boolean' ? explicitValue : !room.pvpEnabled;
    return { ok: true, room, pvpEnabled: room.pvpEnabled };
  }

  public applyHit(
    shooterId: string,
    targetId: string,
    hitZone: HitZone,
    nowMs = Date.now(),
  ):
    | {
        applied: true;
        room: ServerRoomRecord;
        shooter: ServerPlayerRecord;
        target: ServerPlayerRecord;
        damage: number;
        hp: number;
        eliminated: boolean;
        attackerPos: [number, number, number];
      }
    | { applied: false; reason: string } {
    if (shooterId === targetId) {
      return { applied: false, reason: 'SELF_HIT' };
    }
    if (hitZone !== 'head' && hitZone !== 'body') {
      return { applied: false, reason: 'INVALID_HIT_ZONE' };
    }
    const room = this.getPlayerRoom(shooterId);
    if (!room) {
      return { applied: false, reason: 'NOT_IN_ROOM' };
    }
    if (!room.pvpEnabled) {
      return { applied: false, reason: 'PVP_DISABLED' };
    }

    const shooter = room.players.get(shooterId);
    const target = room.players.get(targetId);
    if (!shooter || !target) {
      return { applied: false, reason: 'PLAYER_NOT_FOUND' };
    }
    if (shooter.isEliminated) {
      return { applied: false, reason: 'SHOOTER_ELIMINATED' };
    }
    if (target.isEliminated || target.hp <= 0) {
      return { applied: false, reason: 'TARGET_ALREADY_ELIMINATED' };
    }

    const damage = computeDamageForHitZone(hitZone, room.pvpEnabled);
    target.hp = Math.max(0, target.hp - damage);
    const attackerPos: [number, number, number] = [
      shooter.transform.x,
      shooter.transform.y,
      shooter.transform.z,
    ];

    if (target.hp <= 0) {
      target.hp = 0;
      target.isEliminated = true;
      target.eliminatedAtMs = nowMs;
      shooter.kills += 1;
      target.deaths += 1;
      return {
        applied: true,
        room,
        shooter,
        target,
        damage,
        hp: 0,
        eliminated: true,
        attackerPos,
      };
    }

    return {
      applied: true,
      room,
      shooter,
      target,
      damage,
      hp: target.hp,
      eliminated: false,
      attackerPos,
    };
  }

  public respawnPlayer(
    playerId: string,
  ): {
    room: ServerRoomRecord;
    player: ServerPlayerRecord;
    transform: PlayerTransformSnapshot;
  } | null {
    const room = this.getPlayerRoom(playerId);
    if (!room) return null;
    const player = room.players.get(playerId);
    if (!player) return null;

    player.hp = MULTIPLAYER_CONFIG.MAX_HP;
    player.isEliminated = false;
    player.eliminatedAtMs = 0;
    player.spawnIndex = room.nextSpawnCounter++;
    const spawn =
      SAFE_SPAWN_POINTS[Math.abs(player.spawnIndex) % SAFE_SPAWN_POINTS.length];
    player.transform = {
      x: spawn.x,
      y: spawn.y,
      z: spawn.z,
      yaw: spawn.yaw,
      pitch: spawn.pitch,
      isCrouching: false,
      isReloading: false,
    };

    return {
      room,
      player,
      transform: player.transform,
    };
  }

  public serializePlayer(player: ServerPlayerRecord): RoomPlayerSnapshot {
    return {
      id: player.id,
      username: player.username,
      customization: player.customization,
      hp: player.hp,
      maxHp: player.maxHp,
      isEliminated: player.isEliminated,
      transform: { ...player.transform },
      kills: player.kills,
      deaths: player.deaths,
    };
  }

  public serializeRoom(room: ServerRoomRecord, selfId: string): RoomStateSnapshot {
    const players: RoomPlayerSnapshot[] = [];
    for (const p of room.players.values()) {
      players.push(this.serializePlayer(p));
    }
    return {
      roomCode: room.roomCode,
      hostId: room.hostId,
      selfId,
      pvpEnabled: room.pvpEnabled,
      players,
    };
  }
}
