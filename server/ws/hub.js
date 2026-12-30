import { WebSocket } from 'ws';
import db, { getFriendIds, nowIso } from '../db/database.js';

/**
 * Online connection pool: Map<userId, Set<WebSocket>>
 */
class WsHub {
  constructor() {
    this.connections = new Map();
  }

  addConnection(userId, ws) {
    const id = Number(userId);
    let set = this.connections.get(id);
    const wasOffline = !set || set.size === 0;
    if (!set) {
      set = new Set();
      this.connections.set(id, set);
    }
    set.add(ws);

    if (wasOffline) {
      const now = nowIso();
      db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(now, id);
      this.broadcastPresence(id, true, now);
    }
  }

  removeConnection(userId, ws) {
    const id = Number(userId);
    const set = this.connections.get(id);
    if (!set) return;
    set.delete(ws);
    if (set.size === 0) {
      this.connections.delete(id);
      const now = nowIso();
      db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(now, id);
      this.broadcastPresence(id, false, now);
    }
  }

  isOnline(userId) {
    const set = this.connections.get(Number(userId));
    return Boolean(set && set.size > 0);
  }

  getOnlineFriendIds(userId) {
    const friendIds = getFriendIds(userId);
    return friendIds.filter((fid) => this.isOnline(fid));
  }

  sendToSocket(ws, type, payload = {}) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type, payload }));
    }
  }

  sendToUser(userId, type, payload = {}, excludeWs = null) {
    const set = this.connections.get(Number(userId));
    if (!set || set.size === 0) return;
    const raw = JSON.stringify({ type, payload });
    for (const ws of set) {
      if (ws === excludeWs) continue;
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(raw);
      }
    }
  }

  broadcastPresence(userId, online, lastSeenAt) {
    const friendIds = getFriendIds(userId);
    const payload = {
      userId: Number(userId),
      online: Boolean(online),
      lastSeenAt,
    };
    for (const fid of friendIds) {
      this.sendToUser(fid, 'presence:update', payload);
    }
  }

  notifyUser(userId, notification) {
    this.sendToUser(userId, 'notify:new', { notification });
  }
}

export const hub = new WsHub();
