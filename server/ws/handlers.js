import { WebSocketServer } from 'ws';
import db, { areFriends, nowIso } from '../db/database.js';
import { verifyToken } from '../middleware/auth.js';
import { formatMessage } from '../routes/messages.js';
import { hub } from './hub.js';

const AUTH_TIMEOUT_MS = 5000;
const HEARTBEAT_INTERVAL_MS = 30000;

export function attachWebSocketServer(httpServer) {
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });

  wss.on('connection', (ws) => {
    ws.isAlive = true;
    ws.userId = null;

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    const authTimer = setTimeout(() => {
      if (!ws.userId) {
        hub.sendToSocket(ws, 'error', {
          code: 'AUTH_TIMEOUT',
          message: 'WebSocket 鉴权超时，连接已关闭',
        });
        ws.close(4001, 'Auth timeout');
      }
    }, AUTH_TIMEOUT_MS);

    ws.on('message', (rawData) => {
      let msg;
      try {
        msg = JSON.parse(rawData.toString('utf8'));
      } catch {
        hub.sendToSocket(ws, 'error', {
          code: 'INVALID_JSON',
          message: '无效的 JSON 消息格式',
        });
        return;
      }

      const type = msg?.type;
      const payload = msg?.payload || {};

      if (type === 'auth') {
        handleAuth(ws, payload, authTimer);
        return;
      }

      if (!ws.userId) {
        hub.sendToSocket(ws, 'error', {
          code: 'UNAUTHENTICATED',
          message: '请先完成身份鉴权',
        });
        return;
      }

      switch (type) {
        case 'chat:send':
          handleChatSend(ws, payload);
          break;
        case 'chat:typing':
          handleChatTyping(ws, payload);
          break;
        case 'chat:read':
          handleChatRead(ws, payload);
          break;
        case 'ping':
          hub.sendToSocket(ws, 'pong', { ts: Date.now() });
          break;
        default:
          hub.sendToSocket(ws, 'error', {
            code: 'UNKNOWN_EVENT',
            message: `未知事件类型: ${String(type)}`,
          });
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimer);
      if (ws.userId) {
        hub.removeConnection(ws.userId, ws);
      }
    });

    ws.on('error', () => {
      clearTimeout(authTimer);
    });
  });

  // 30s server-side ping/pong heartbeat
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, HEARTBEAT_INTERVAL_MS);
  heartbeat.unref?.();

  httpServer.on('close', () => {
    clearInterval(heartbeat);
    wss.close();
  });

  wss.on('close', () => {
    clearInterval(heartbeat);
  });

  return wss;
}

function handleAuth(ws, payload, authTimer) {
  const token = String(payload?.token || '').trim();
  if (!token) {
    hub.sendToSocket(ws, 'error', {
      code: 'AUTH_FAILED',
      message: '缺少鉴权令牌',
    });
    ws.close(4002, 'Missing token');
    return;
  }

  try {
    const decoded = verifyToken(token);
    const userId = Number(decoded.sub);
    const exists = db.prepare('SELECT id FROM users WHERE id = ?').get(userId);
    if (!exists) {
      hub.sendToSocket(ws, 'error', {
        code: 'AUTH_FAILED',
        message: '用户不存在',
      });
      ws.close(4003, 'User not found');
      return;
    }

    clearTimeout(authTimer);
    ws.userId = userId;
    hub.addConnection(userId, ws);

    const onlineFriendIds = hub.getOnlineFriendIds(userId);
    hub.sendToSocket(ws, 'auth:ok', {
      userId,
      onlineFriendIds,
    });
  } catch {
    hub.sendToSocket(ws, 'error', {
      code: 'TOKEN_EXPIRED',
      message: '身份令牌无效或已过期，请重新登录',
    });
    ws.close(4004, 'Invalid token');
  }
}

function handleChatSend(ws, payload) {
  const senderId = ws.userId;
  const toUserId = Number(payload?.toUserId);
  const content = String(payload?.content || '').trim();
  const imageUrl = String(payload?.imageUrl || '').trim();
  const clientTempId = payload?.clientTempId ? String(payload.clientTempId) : null;

  if (!Number.isInteger(toUserId) || toUserId <= 0 || toUserId === senderId) {
    hub.sendToSocket(ws, 'error', {
      code: 'INVALID_RECIPIENT',
      message: '无效的接收用户',
    });
    return;
  }

  if (!areFriends(senderId, toUserId)) {
    hub.sendToSocket(ws, 'error', {
      code: 'NOT_FRIENDS',
      message: '仅好友之间可以发送私聊消息',
      clientTempId,
    });
    return;
  }

  if (!content && !imageUrl) {
    hub.sendToSocket(ws, 'error', {
      code: 'EMPTY_MESSAGE',
      message: '消息内容和图片不能同时为空',
      clientTempId,
    });
    return;
  }

  if (content.length > 2000) {
    hub.sendToSocket(ws, 'error', {
      code: 'MESSAGE_TOO_LONG',
      message: '单条消息不能超过 2000 个字符',
      clientTempId,
    });
    return;
  }

  // Ensure imageUrl only points to our local chat uploads
  if (imageUrl && !imageUrl.startsWith('/uploads/chat/')) {
    hub.sendToSocket(ws, 'error', {
      code: 'INVALID_IMAGE',
      message: '无效的聊天图片路径',
      clientTempId,
    });
    return;
  }

  const now = nowIso();
  const result = db
    .prepare(`
      INSERT INTO messages (sender_id, receiver_id, content, image_url, read_at, created_at)
      VALUES (?, ?, ?, ?, NULL, ?)
    `)
    .run(senderId, toUserId, content, imageUrl, now);

  const row = db
    .prepare('SELECT * FROM messages WHERE id = ?')
    .get(Number(result.lastInsertRowid));
  const message = formatMessage(row);

  // Confirm to the originating tab
  hub.sendToSocket(ws, 'chat:ack', {
    clientTempId,
    message,
  });

  // Sync to any other open tabs of the sender
  hub.sendToUser(senderId, 'chat:new', { message }, ws);

  // Deliver to all open tabs of the receiver
  hub.sendToUser(toUserId, 'chat:new', { message });
}

function handleChatTyping(ws, payload) {
  const fromUserId = ws.userId;
  const toUserId = Number(payload?.toUserId);
  const isTyping = Boolean(payload?.isTyping);

  if (!Number.isInteger(toUserId) || !areFriends(fromUserId, toUserId)) {
    return;
  }

  hub.sendToUser(toUserId, 'chat:typing', {
    fromUserId,
    isTyping,
  });
}

function handleChatRead(ws, payload) {
  const readerId = ws.userId;
  const fromUserId = Number(payload?.fromUserId);
  const upToMessageId = Number(payload?.upToMessageId);

  if (!Number.isInteger(fromUserId) || !Number.isInteger(upToMessageId) || upToMessageId <= 0) {
    return;
  }
  if (!areFriends(readerId, fromUserId)) {
    return;
  }

  const readAt = nowIso();
  const result = db
    .prepare(`
      UPDATE messages
      SET read_at = ?
      WHERE sender_id = ? AND receiver_id = ? AND id <= ? AND read_at IS NULL
    `)
    .run(readAt, fromUserId, readerId, upToMessageId);

  if (result.changes > 0) {
    const receipt = {
      byUserId: readerId,
      fromUserId,
      upToMessageId,
      readAt,
    };
    hub.sendToUser(fromUserId, 'chat:read_receipt', receipt);
    hub.sendToUser(readerId, 'chat:read_receipt', receipt, ws);
  }
}
