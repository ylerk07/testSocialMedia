import express from 'express';
import db, { areFriends, sanitizePublicUser } from '../db/database.js';
import { requireAuth } from '../middleware/auth.js';
import { uploadChatImage } from '../middleware/upload.js';
import { hub } from '../ws/hub.js';

const router = express.Router();

export function formatMessage(row) {
  if (!row) return null;
  return {
    id: row.id,
    senderId: row.sender_id,
    receiverId: row.receiver_id,
    content: row.content || '',
    imageUrl: row.image_url || '',
    readAt: row.read_at || null,
    createdAt: row.created_at,
  };
}

// GET /api/messages/conversations
router.get('/conversations', requireAuth, (req, res) => {
  const me = req.user.id;

  const friendRows = db
    .prepare(`
      SELECT u.*
      FROM friendships f
      JOIN users u ON u.id = CASE WHEN f.requester_id = ? THEN f.addressee_id ELSE f.requester_id END
      WHERE f.status = 'accepted' AND (f.requester_id = ? OR f.addressee_id = ?)
    `)
    .all(me, me, me);

  const lastMsgStmt = db.prepare(`
    SELECT * FROM messages
    WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)
    ORDER BY id DESC
    LIMIT 1
  `);

  const unreadStmt = db.prepare(`
    SELECT COUNT(*) AS cnt FROM messages
    WHERE sender_id = ? AND receiver_id = ? AND read_at IS NULL
  `);

  const conversations = friendRows.map((row) => {
    const lastRow = lastMsgStmt.get(me, row.id, row.id, me);
    const unreadRow = unreadStmt.get(row.id, me);
    return {
      friend: {
        ...sanitizePublicUser(row),
        online: hub.isOnline(row.id),
      },
      lastMessage: formatMessage(lastRow),
      unreadCount: Number(unreadRow?.cnt || 0),
    };
  });

  conversations.sort((a, b) => {
    const timeA = a.lastMessage ? a.lastMessage.createdAt : '';
    const timeB = b.lastMessage ? b.lastMessage.createdAt : '';
    if (timeA !== timeB) return timeB.localeCompare(timeA);
    if (a.friend.online !== b.friend.online) return a.friend.online ? -1 : 1;
    return a.friend.displayName.localeCompare(b.friend.displayName, 'zh-CN');
  });

  const totalUnread = conversations.reduce((sum, c) => sum + c.unreadCount, 0);
  return res.json({ conversations, totalUnread });
});

// POST /api/messages/upload
router.post('/upload', requireAuth, uploadChatImage.single('file'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: '请选择要发送的图片' });
  }
  const imageUrl = `/uploads/chat/${req.file.filename}`;
  return res.status(201).json({ imageUrl });
});

// GET /api/messages/:friendId
router.get('/:friendId', requireAuth, (req, res) => {
  const me = req.user.id;
  const friendId = Number(req.params.friendId);

  if (!Number.isInteger(friendId) || friendId <= 0) {
    return res.status(400).json({ error: '无效的好友 ID' });
  }
  if (!areFriends(me, friendId)) {
    return res.status(403).json({ error: '双方需先成为好友才能查看或发送私聊消息' });
  }

  const rows = db
    .prepare(`
      SELECT * FROM messages
      WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)
      ORDER BY id ASC
      LIMIT 200
    `)
    .all(me, friendId, friendId, me);

  return res.json({
    friendId,
    messages: rows.map(formatMessage),
  });
});

export default router;
