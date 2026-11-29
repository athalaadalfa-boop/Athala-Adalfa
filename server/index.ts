import crypto from 'node:crypto';
import type { IncomingMessage, Server as HttpServer } from 'node:http';
import { createServer as createHttpServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import {
  MULTIPLAYER_CONFIG,
  MultiplayerRoomRegistry,
  type ClientToServerMessage,
  type ServerRoomRecord,
  type ServerToClientMessage,
} from '../src/game/multiplayerProtocol.ts';

const MAX_WS_PAYLOAD_BYTES = 16 * 1024;

export interface MultiplayerWsHandle {
  wss: WebSocketServer;
  registry: MultiplayerRoomRegistry;
  close: () => void;
}

/**
 * Attaches the real-time multiplayer WebSocket server (`/ws`) to an existing HTTP server.
 * Handles Create/Join Room, Host Migration, 20 Hz transform broadcasts, Avatar Customization sync,
 * Host PvP toggle, server-authoritative body (20) / headshot (45) hit damage, and 3s auto-respawn.
 */
export function attachMultiplayerWebSocketServer(httpServer: HttpServer): MultiplayerWsHandle {
  const registry = new MultiplayerRoomRegistry();
  const socketsById = new Map<string, WebSocket>();
  const socketToId = new Map<WebSocket, string>();
  const respawnTimers = new Map<string, ReturnType<typeof setTimeout>>();

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_WS_PAYLOAD_BYTES,
  });

  const sendToPlayer = (playerId: string, msg: ServerToClientMessage): void => {
    const ws = socketsById.get(playerId);
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  };

  const broadcastToRoom = (
    room: ServerRoomRecord,
    msg: ServerToClientMessage,
    excludePlayerId?: string,
  ): void => {
    const serialized = JSON.stringify(msg);
    for (const memberId of room.players.keys()) {
      if (memberId === excludePlayerId) continue;
      const ws = socketsById.get(memberId);
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(serialized);
      }
    }
  };

  const clearRespawnTimer = (playerId: string): void => {
    const existing = respawnTimers.get(playerId);
    if (existing) {
      clearTimeout(existing);
      respawnTimers.delete(playerId);
    }
  };

  const handleDisconnect = (playerId: string): void => {
    clearRespawnTimer(playerId);
    const roomBefore = registry.getPlayerRoom(playerId);
    const removal = registry.removePlayer(playerId);
    if (!removal || !roomBefore || removal.roomDeleted || !removal.newHostId) return;

    broadcastToRoom(roomBefore, {
      type: 'PLAYER_LEFT',
      playerId,
      newHostId: removal.newHostId,
    });
    if (removal.hostChanged) {
      broadcastToRoom(roomBefore, {
        type: 'HOST_CHANGED',
        newHostId: removal.newHostId,
      });
    }
  };

  wss.on('connection', (ws: WebSocket) => {
    const playerId = `op_${crypto.randomBytes(5).toString('hex')}`;
    socketsById.set(playerId, ws);
    socketToId.set(ws, playerId);

    ws.on('message', (rawData) => {
      let msg: ClientToServerMessage;
      try {
        const text = typeof rawData === 'string' ? rawData : rawData.toString('utf8');
        msg = JSON.parse(text) as ClientToServerMessage;
      } catch {
        sendToPlayer(playerId, {
          type: 'ROOM_ERROR',
          code: 'INVALID_JSON',
          message: 'Malformed network message.',
        });
        return;
      }

      if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;

      switch (msg.type) {
        case 'CREATE_ROOM': {
          clearRespawnTimer(playerId);
          handleDisconnect(playerId);
          const res = registry.createRoom(
            playerId,
            msg.username,
            msg.customization,
            msg.transform,
          );
          if (!res.ok) {
            sendToPlayer(playerId, {
              type: 'ROOM_ERROR',
              code: res.code,
              message: res.message,
            });
            return;
          }
          sendToPlayer(playerId, {
            type: 'ROOM_JOINED',
            room: res.snapshot,
          });
          break;
        }

        case 'JOIN_ROOM': {
          clearRespawnTimer(playerId);
          handleDisconnect(playerId);
          const res = registry.joinRoom(
            playerId,
            msg.roomCode,
            msg.username,
            msg.customization,
            msg.transform,
          );
          if (!res.ok) {
            sendToPlayer(playerId, {
              type: 'ROOM_ERROR',
              code: res.code,
              message: res.message,
            });
            return;
          }
          sendToPlayer(playerId, {
            type: 'ROOM_JOINED',
            room: res.snapshot,
          });
          broadcastToRoom(
            res.room,
            {
              type: 'PLAYER_JOINED',
              player: res.player,
            },
            playerId,
          );
          break;
        }

        case 'LEAVE_ROOM': {
          handleDisconnect(playerId);
          break;
        }

        case 'PLAYER_TRANSFORM': {
          const updated = registry.updateTransform(playerId, msg.transform);
          if (!updated) return;
          broadcastToRoom(
            updated.room,
            {
              type: 'PLAYER_TRANSFORM',
              playerId,
              transform: updated.transform,
            },
            playerId,
          );
          break;
        }

        case 'UPDATE_CUSTOMIZATION': {
          const updated = registry.updateCustomization(playerId, msg.customization);
          if (!updated) return;
          broadcastToRoom(
            updated.room,
            {
              type: 'CUSTOMIZATION_UPDATED',
              playerId,
              customization: updated.customization,
            },
            playerId,
          );
          break;
        }

        case 'TOGGLE_PVP': {
          const res = registry.togglePvp(playerId, msg.pvpEnabled);
          if (!res.ok) {
            sendToPlayer(playerId, {
              type: 'ROOM_ERROR',
              code: res.code,
              message: res.message,
            });
            return;
          }
          broadcastToRoom(res.room, {
            type: 'PVP_TOGGLED',
            pvpEnabled: res.pvpEnabled,
            byPlayerId: playerId,
          });
          break;
        }

        case 'PLAYER_SHOOT': {
          const room = registry.getPlayerRoom(playerId);
          if (!room) return;
          const shooter = room.players.get(playerId);
          if (!shooter || shooter.isEliminated) return;
          const origin: [number, number, number] =
            Array.isArray(msg.origin) && msg.origin.length === 3
              ? [
                  Number(msg.origin[0]) || shooter.transform.x,
                  Number(msg.origin[1]) || shooter.transform.y + 1.5,
                  Number(msg.origin[2]) || shooter.transform.z,
                ]
              : [shooter.transform.x, shooter.transform.y + 1.5, shooter.transform.z];
          broadcastToRoom(
            room,
            {
              type: 'PLAYER_SHOOT',
              playerId,
              origin,
              yaw: Number(msg.yaw) || shooter.transform.yaw,
              pitch: Number(msg.pitch) || shooter.transform.pitch,
            },
            playerId,
          );
          break;
        }

        case 'PLAYER_HIT': {
          if (typeof msg.targetId !== 'string') return;
          const hitResult = registry.applyHit(playerId, msg.targetId, msg.hitZone);
          if (!hitResult.applied) return;

          if (hitResult.eliminated) {
            broadcastToRoom(hitResult.room, {
              type: 'PLAYER_ELIMINATED',
              targetId: hitResult.target.id,
              targetName: hitResult.target.username,
              shooterId: hitResult.shooter.id,
              shooterName: hitResult.shooter.username,
              hitZone: msg.hitZone,
              attackerPos: hitResult.attackerPos,
              shooterKills: hitResult.shooter.kills,
              targetDeaths: hitResult.target.deaths,
            });

            clearRespawnTimer(hitResult.target.id);
            const targetId = hitResult.target.id;
            const timer = setTimeout(() => {
              respawnTimers.delete(targetId);
              const respawned = registry.respawnPlayer(targetId);
              if (!respawned) return;
              broadcastToRoom(respawned.room, {
                type: 'PLAYER_RESPAWNED',
                playerId: targetId,
                hp: respawned.player.hp,
                transform: respawned.transform,
              });
            }, MULTIPLAYER_CONFIG.RESPAWN_DELAY_MS);
            respawnTimers.set(targetId, timer);
          } else {
            broadcastToRoom(hitResult.room, {
              type: 'DAMAGE_APPLIED',
              targetId: hitResult.target.id,
              shooterId: hitResult.shooter.id,
              shooterName: hitResult.shooter.username,
              hitZone: msg.hitZone,
              damage: hitResult.damage,
              hp: hitResult.hp,
              attackerPos: hitResult.attackerPos,
            });
          }
          break;
        }
      }
    });

    ws.on('close', () => {
      handleDisconnect(playerId);
      socketsById.delete(playerId);
      socketToId.delete(ws);
    });

    ws.on('error', () => {
      handleDisconnect(playerId);
      socketsById.delete(playerId);
      socketToId.delete(ws);
    });
  });

  const onUpgrade = (req: IncomingMessage, socket: import('node:stream').Duplex, head: Buffer) => {
    const url = req.url ?? '';
    if (url.startsWith('/ws')) {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    }
  };

  httpServer.on('upgrade', onUpgrade);

  return {
    wss,
    registry,
    close: () => {
      httpServer.off('upgrade', onUpgrade);
      for (const timer of respawnTimers.values()) {
        clearTimeout(timer);
      }
      respawnTimers.clear();
      wss.close();
    },
  };
}

// Allow running `tsx server/index.ts` standalone if invoked directly
const isMain =
  process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];

if (isMain) {
  const port = Number(process.env.WS_PORT || process.env.PORT || 3001);
  const standaloneServer = createHttpServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', service: 'sunlit-range-ws' }));
  });
  attachMultiplayerWebSocketServer(standaloneServer);
  standaloneServer.listen(port, '0.0.0.0', () => {
    console.log(`[Sunlit Range WS] Standalone WebSocket server listening on port ${port}`);
  });
}
