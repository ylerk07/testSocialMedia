import express from 'express';
import db, {
  createNotification,
  normalizePair,
  nowIso,
  sanitizePublicUser,
} from '../db/database.js';
import { requireAuth } from '../middleware/auth.js';
import { hub } from '../ws/hub.js';

const router = express.Router();

// GET /api/friends
router.get('/', requireAuth, (req, res) => {
  const me = req.user.id;
  const rows = db
    .prepare(`
      SELECT u.*, f.id AS friendship_id, f.updated_at AS friends_since
      FROM friendships f
      JOIN users u ON u.id = CASE WHEN f.requester_id = ? THEN f.addressee_id ELSE f.requester_id END
      WHERE f.status = 'accepted' AND (f.requester_id = ? OR f.addressee_id = ?)
      ORDER BY u.display_name ASC
    `)
    .all(me, me, me);

  const friends = rows
    .map((row) => ({
      ...sanitizePublicUser(row),
      friendshipId: row.friendship_id,
      friendsSince: row.friends_since,
      online: hub.isOnline(row.id),
    }))
    .sort((a, b) => {
      if (a.online !== b.online) return a.online ? -1 : 1;
      return a.displayName.localeCompare(b.displayName, 'zh-CN');
    });

  return res.json({ friends });
});

// GET /api/friends/requests
router.get('/requests', requireAuth, (req, res) => {
  const me = req.user.id;

  const receivedRows = db
    .prepare(`
      SELECT f.id AS friendship_id, f.created_at AS requested_at, u.*
      FROM friendships f
      JOIN users u ON u.id = f.requester_id
      WHERE f.addressee_id = ? AND f.status = 'pending'
      ORDER BY f.created_at DESC
    `)
    .all(me);

  const sentRows = db
    .prepare(`
      SELECT f.id AS friendship_id, f.created_at AS requested_at, u.*
      FROM friendships f
      JOIN users u ON u.id = f.addressee_id
      WHERE f.requester_id = ? AND f.status = 'pending'
      ORDER BY f.created_at DESC
    `)
    .all(me);

  return res.json({
    received: receivedRows.map((row) => ({
      id: row.friendship_id,
      requestedAt: row.requested_at,
      user: sanitizePublicUser(row),
    })),
    sent: sentRows.map((row) => ({
      id: row.friendship_id,
      requestedAt: row.requested_at,
      user: sanitizePublicUser(row),
    })),
  });
});

// POST /api/friends/request
router.post('/request', requireAuth, (req, res) => {
  const me = req.user.id;
  const targetUserId = Number(req.body?.targetUserId);

  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    return res.status(400).json({ error: '请提供有效的目标用户 ID' });
  }
  if (targetUserId === me) {
    return res.status(400).json({ error: '不能添加自己为好友' });
  }

  const targetUser = db.prepare('SELECT id, display_name FROM users WHERE id = ?').get(targetUserId);
  if (!targetUser) {
    return res.status(404).json({ error: '目标用户不存在' });
  }

  const [low, high] = normalizePair(me, targetUserId);
  const existing = db
    .prepare('SELECT * FROM friendships WHERE user_low = ? AND user_high = ?')
    .get(low, high);

  const now = nowIso();
  let friendshipId;

  if (existing) {
    if (existing.status === 'accepted') {
      return res.status(409).json({ error: '你们已经是好友了' });
    }
    if (existing.status === 'pending') {
      if (existing.requester_id === me) {
        return res.status(409).json({ error: '你已经向对方发送过好友申请' });
      }
      return res.status(409).json({ error: '对方已向你发送好友申请，请直接同意' });
    }
    // Previously rejected -> allow re-requesting cleanly
    db.prepare(`
      UPDATE friendships
      SET requester_id = ?, addressee_id = ?, status = 'pending', updated_at = ?, created_at = ?
      WHERE id = ?
    `).run(me, targetUserId, now, now, existing.id);
    friendshipId = existing.id;
  } else {
    const result = db
      .prepare(`
        INSERT INTO friendships (requester_id, addressee_id, user_low, user_high, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'pending', ?, ?)
      `)
      .run(me, targetUserId, low, high, now, now);
    friendshipId = Number(result.lastInsertRowid);
  }

  const notification = createNotification({
    userId: targetUserId,
    actorId: me,
    type: 'friend_request',
    targetId: friendshipId,
    payload: { friendshipId },
  });
  hub.notifyUser(targetUserId, notification);

  return res.status(201).json({
    friendship: {
      id: friendshipId,
      requesterId: me,
      addresseeId: targetUserId,
      status: 'pending',
    },
  });
});

// POST /api/friends/requests/:id/accept
router.post('/requests/:id/accept', requireAuth, (req, res) => {
  const me = req.user.id;
  const friendshipId = Number(req.params.id);

  const row = db
    .prepare('SELECT * FROM friendships WHERE id = ? AND addressee_id = ? AND status = ?')
    .get(friendshipId, me, 'pending');
  if (!row) {
    return res.status(404).json({ error: '未找到待处理的好友申请' });
  }

  const now = nowIso();
  db.prepare(`UPDATE friendships SET status = 'accepted', updated_at = ? WHERE id = ?`).run(
    now,
    friendshipId
  );

  const requesterId = row.requester_id;
  const notification = createNotification({
    userId: requesterId,
    actorId: me,
    type: 'friend_accepted',
    targetId: me,
    payload: { friendshipId, friendId: me },
  });
  hub.notifyUser(requesterId, notification);

  // Sync mutual online presence immediately
  const meOnline = hub.isOnline(me);
  const reqOnline = hub.isOnline(requesterId);
  const requesterRow = db.prepare('SELECT last_seen_at FROM users WHERE id = ?').get(requesterId);

  hub.sendToUser(requesterId, 'presence:update', {
    userId: me,
    online: meOnline,
    lastSeenAt: now,
  });
  hub.sendToUser(me, 'presence:update', {
    userId: requesterId,
    online: reqOnline,
    lastSeenAt: requesterRow?.last_seen_at || now,
  });

  return res.json({
    friendship: {
      id: friendshipId,
      status: 'accepted',
      friendId: requesterId,
    },
  });
});

// POST /api/friends/requests/:id/reject
router.post('/requests/:id/reject', requireAuth, (req, res) => {
  const me = req.user.id;
  const friendshipId = Number(req.params.id);

  const row = db
    .prepare('SELECT * FROM friendships WHERE id = ? AND addressee_id = ? AND status = ?')
    .get(friendshipId, me, 'pending');
  if (!row) {
    return res.status(404).json({ error: '未找到待处理的好友申请' });
  }

  db.prepare(`UPDATE friendships SET status = 'rejected', updated_at = ? WHERE id = ?`).run(
    nowIso(),
    friendshipId
  );

  return res.json({ ok: true });
});

// DELETE /api/friends/:friendId
router.delete('/:friendId', requireAuth, (req, res) => {
  const me = req.user.id;
  const friendId = Number(req.params.friendId);
  if (!Number.isInteger(friendId) || friendId <= 0) {
    return res.status(400).json({ error: '无效的好友 ID' });
  }

  const [low, high] = normalizePair(me, friendId);
  const result = db
    .prepare(`DELETE FROM friendships WHERE user_low = ? AND user_high = ? AND status = 'accepted'`)
    .run(low, high);

  if (result.changes === 0) {
    return res.status(404).json({ error: '你们目前不是好友关系' });
  }

  hub.sendToUser(friendId, 'presence:update', {
    userId: me,
    online: false,
    removed: true,
    lastSeenAt: nowIso(),
  });

  return res.json({ ok: true });
});

export default router;
