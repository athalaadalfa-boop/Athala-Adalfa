import type { CharacterCustomization } from './characterConfig';
import {
  MULTIPLAYER_CONFIG,
  type ClientToServerMessage,
  type HitZone,
  type PlayerTransformSnapshot,
  type RoomPlayerSnapshot,
  type RoomStateSnapshot,
  type ServerToClientMessage,
} from './multiplayerProtocol';

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface NetworkManagerCallbacks {
  onStatusChange?: (status: ConnectionStatus, errorMsg?: string) => void;
  onRoomJoined?: (room: RoomStateSnapshot) => void;
  onRoomError?: (code: string, message: string) => void;
  onPlayerJoined?: (player: RoomPlayerSnapshot) => void;
  onPlayerLeft?: (playerId: string, newHostId: string) => void;
  onHostChanged?: (newHostId: string) => void;
  onRemoteTransform?: (playerId: string, transform: PlayerTransformSnapshot) => void;
  onRemoteCustomization?: (playerId: string, customization: CharacterCustomization) => void;
  onPvpToggled?: (pvpEnabled: boolean, byPlayerId: string) => void;
  onRemoteShoot?: (
    playerId: string,
    origin: [number, number, number],
    yaw: number,
    pitch: number,
  ) => void;
  onDamageApplied?: (payload: {
    targetId: string;
    shooterId: string;
    shooterName: string;
    hitZone: HitZone;
    damage: number;
    hp: number;
    attackerPos: [number, number, number];
  }) => void;
  onPlayerEliminated?: (payload: {
    targetId: string;
    targetName: string;
    shooterId: string;
    shooterName: string;
    hitZone: HitZone;
    attackerPos: [number, number, number];
    shooterKills: number;
    targetDeaths: number;
  }) => void;
  onPlayerRespawned?: (
    playerId: string,
    hp: number,
    transform: PlayerTransformSnapshot,
  ) => void;
}

/**
 * Zero-GC client WebSocket manager completely decoupled from React state:
 * - Routes 20 Hz transform and shoot updates directly to `RemotePlayerManager`
 * - Throttles outbound local player transforms to 20 Hz (`50ms` interval) using a pre-allocated payload
 * - Handles Create Room, Join Room, Host PvP Toggle, Customization Sync, and Hit Validation events
 */
export class NetworkManager {
  private ws: WebSocket | null = null;
  private status: ConnectionStatus = 'disconnected';
  private callbacks: NetworkManagerCallbacks = {};
  private pendingMessageQueue: string[] = [];

  private roomCode: string | null = null;
  private selfId: string | null = null;
  private hostId: string | null = null;
  private pvpEnabled = false;
  private lastTransformSentAt = 0;

  // Pre-allocated outbound transform envelope to avoid per-tick object creation
  private readonly _outboundTransformMsg: {
    type: 'PLAYER_TRANSFORM';
    transform: PlayerTransformSnapshot;
  } = {
    type: 'PLAYER_TRANSFORM',
    transform: {
      x: 0,
      y: 1.6,
      z: 20.6,
      yaw: 0,
      pitch: 0,
      isCrouching: false,
      isReloading: false,
    },
  };

  constructor(callbacks: NetworkManagerCallbacks = {}) {
    this.callbacks = callbacks;
  }

  public setCallbacks(callbacks: NetworkManagerCallbacks): void {
    this.callbacks = callbacks;
  }

  public getStatus(): ConnectionStatus {
    return this.status;
  }

  public getRoomCode(): string | null {
    return this.roomCode;
  }

  public getSelfId(): string | null {
    return this.selfId;
  }

  public getHostId(): string | null {
    return this.hostId;
  }

  public isHost(): boolean {
    return this.selfId !== null && this.selfId === this.hostId;
  }

  public isPvpEnabled(): boolean {
    return this.pvpEnabled;
  }

  public isInRoom(): boolean {
    return this.roomCode !== null && this.selfId !== null;
  }

  private getWebSocketUrl(): string {
    const customWsUrl = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
      ?.VITE_WS_URL;
    if (customWsUrl && customWsUrl.trim().length > 0) {
      return customWsUrl.trim();
    }
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws`;
  }

  public connect(): void {
    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    this.status = 'connecting';
    this.callbacks.onStatusChange?.('connecting');

    try {
      const ws = new WebSocket(this.getWebSocketUrl());
      this.ws = ws;

      ws.onopen = () => {
        this.status = 'connected';
        this.callbacks.onStatusChange?.('connected');
        while (this.pendingMessageQueue.length > 0 && ws.readyState === WebSocket.OPEN) {
          const next = this.pendingMessageQueue.shift();
          if (next) ws.send(next);
        }
      };

      ws.onmessage = (event) => {
        if (typeof event.data !== 'string') return;
        let msg: ServerToClientMessage;
        try {
          msg = JSON.parse(event.data) as ServerToClientMessage;
        } catch {
          return;
        }
        this.handleServerMessage(msg);
      };

      ws.onerror = () => {
        this.status = 'error';
        this.callbacks.onStatusChange?.(
          'error',
          'Connection error communicating with multiplayer server.',
        );
      };

      ws.onclose = () => {
        this.ws = null;
        const wasInRoom = this.roomCode !== null;
        this.roomCode = null;
        this.selfId = null;
        this.hostId = null;
        this.pvpEnabled = false;
        this.status = 'disconnected';
        this.callbacks.onStatusChange?.(
          'disconnected',
          wasInRoom ? 'Disconnected from room.' : undefined,
        );
      };
    } catch {
      this.status = 'error';
      this.callbacks.onStatusChange?.('error', 'Unable to open WebSocket connection.');
    }
  }

  private send(msg: ClientToServerMessage): void {
    const payload = JSON.stringify(msg);
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(payload);
      return;
    }
    this.pendingMessageQueue.push(payload);
    this.connect();
  }

  public createRoom(
    username: string,
    customization: CharacterCustomization,
    transform?: PlayerTransformSnapshot,
  ): void {
    this.send({
      type: 'CREATE_ROOM',
      username,
      customization,
      transform,
    });
  }

  public joinRoom(
    roomCode: string,
    username: string,
    customization: CharacterCustomization,
    transform?: PlayerTransformSnapshot,
  ): void {
    this.send({
      type: 'JOIN_ROOM',
      roomCode,
      username,
      customization,
      transform,
    });
  }

  public leaveRoom(): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.roomCode) {
      this.ws.send(JSON.stringify({ type: 'LEAVE_ROOM' } satisfies ClientToServerMessage));
    }
    this.roomCode = null;
    this.selfId = null;
    this.hostId = null;
    this.pvpEnabled = false;
  }

  /**
   * Throttled 20 Hz (`50ms`) transform transmitter. Safe to call on every 60 Hz animation frame!
   */
  public sendTransformThrottled(
    nowMs: number,
    x: number,
    y: number,
    z: number,
    yaw: number,
    pitch: number,
    isCrouching: boolean,
    isReloading: boolean,
  ): void {
    if (!this.roomCode || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    if (nowMs - this.lastTransformSentAt < MULTIPLAYER_CONFIG.TRANSFORM_SEND_INTERVAL_MS) {
      return;
    }
    this.lastTransformSentAt = nowMs;

    const t = this._outboundTransformMsg.transform;
    t.x = Math.round(x * 1000) / 1000;
    t.y = Math.round(y * 1000) / 1000;
    t.z = Math.round(z * 1000) / 1000;
    t.yaw = Math.round(yaw * 1000) / 1000;
    t.pitch = Math.round(pitch * 1000) / 1000;
    t.isCrouching = isCrouching;
    t.isReloading = isReloading;

    this.ws.send(JSON.stringify(this._outboundTransformMsg));
  }

  public sendCustomizationUpdate(customization: CharacterCustomization): void {
    if (!this.roomCode) return;
    this.send({
      type: 'UPDATE_CUSTOMIZATION',
      customization,
    });
  }

  public sendTogglePvp(explicitValue?: boolean): void {
    if (!this.roomCode || !this.isHost()) return;
    this.send({
      type: 'TOGGLE_PVP',
      pvpEnabled: explicitValue,
    });
  }

  public sendShoot(x: number, y: number, z: number, yaw: number, pitch: number): void {
    if (!this.roomCode || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(
      JSON.stringify({
        type: 'PLAYER_SHOOT',
        origin: [
          Math.round(x * 100) / 100,
          Math.round(y * 100) / 100,
          Math.round(z * 100) / 100,
        ],
        yaw: Math.round(yaw * 1000) / 1000,
        pitch: Math.round(pitch * 1000) / 1000,
      } satisfies ClientToServerMessage),
    );
  }

  public sendPlayerHit(targetId: string, hitZone: HitZone): void {
    if (!this.roomCode || !this.pvpEnabled || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return;
    }
    this.ws.send(
      JSON.stringify({
        type: 'PLAYER_HIT',
        targetId,
        hitZone,
        shooterId: this.selfId ?? undefined,
      } satisfies ClientToServerMessage),
    );
  }

  private handleServerMessage(msg: ServerToClientMessage): void {
    switch (msg.type) {
      case 'ROOM_JOINED': {
        this.roomCode = msg.room.roomCode;
        this.selfId = msg.room.selfId;
        this.hostId = msg.room.hostId;
        this.pvpEnabled = msg.room.pvpEnabled;
        this.callbacks.onRoomJoined?.(msg.room);
        break;
      }

      case 'ROOM_ERROR': {
        this.callbacks.onRoomError?.(msg.code, msg.message);
        break;
      }

      case 'PLAYER_JOINED': {
        this.callbacks.onPlayerJoined?.(msg.player);
        break;
      }

      case 'PLAYER_LEFT': {
        this.hostId = msg.newHostId;
        this.callbacks.onPlayerLeft?.(msg.playerId, msg.newHostId);
        break;
      }

      case 'HOST_CHANGED': {
        this.hostId = msg.newHostId;
        this.callbacks.onHostChanged?.(msg.newHostId);
        break;
      }

      case 'PLAYER_TRANSFORM': {
        this.callbacks.onRemoteTransform?.(msg.playerId, msg.transform);
        break;
      }

      case 'CUSTOMIZATION_UPDATED': {
        this.callbacks.onRemoteCustomization?.(msg.playerId, msg.customization);
        break;
      }

      case 'PVP_TOGGLED': {
        this.pvpEnabled = msg.pvpEnabled;
        this.callbacks.onPvpToggled?.(msg.pvpEnabled, msg.byPlayerId);
        break;
      }

      case 'PLAYER_SHOOT': {
        this.callbacks.onRemoteShoot?.(msg.playerId, msg.origin, msg.yaw, msg.pitch);
        break;
      }

      case 'DAMAGE_APPLIED': {
        this.callbacks.onDamageApplied?.({
          targetId: msg.targetId,
          shooterId: msg.shooterId,
          shooterName: msg.shooterName,
          hitZone: msg.hitZone,
          damage: msg.damage,
          hp: msg.hp,
          attackerPos: msg.attackerPos,
        });
        break;
      }

      case 'PLAYER_ELIMINATED': {
        this.callbacks.onPlayerEliminated?.({
          targetId: msg.targetId,
          targetName: msg.targetName,
          shooterId: msg.shooterId,
          shooterName: msg.shooterName,
          hitZone: msg.hitZone,
          attackerPos: msg.attackerPos,
          shooterKills: msg.shooterKills,
          targetDeaths: msg.targetDeaths,
        });
        break;
      }

      case 'PLAYER_RESPAWNED': {
        this.callbacks.onPlayerRespawned?.(msg.playerId, msg.hp, msg.transform);
        break;
      }
    }
  }

  public dispose(): void {
    this.pendingMessageQueue.length = 0;
    if (this.ws) {
      this.ws.onopen = null;
      this.ws.onmessage = null;
      this.ws.onerror = null;
      this.ws.onclose = null;
      try {
        this.ws.close();
      } catch {
        // Ignore
      }
      this.ws = null;
    }
  }
}
