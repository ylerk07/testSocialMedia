import express from 'express';
import db, { formatNotification } from '../db/database.js';
import { requireAuth } from '../middleware/auth.js';

const router = express.Router();

// GET /api/notifications
router.get('/', requireAuth, (req, res) => {
  const me = req.user.id;

  const rows = db
    .prepare(`
      SELECT n.*, u.username AS actor_username, u.display_name AS actor_display_name, u.avatar_url AS actor_avatar_url
      FROM notifications n
      JOIN users u ON u.id = n.actor_id
      WHERE n.user_id = ?
      ORDER BY n.created_at DESC, n.id DESC
      LIMIT 50
    `)
    .all(me);

  const unreadRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM notifications WHERE user_id = ? AND is_read = 0')
    .get(me);

  return res.json({
    notifications: rows.map(formatNotification),
    unreadCount: Number(unreadRow?.cnt || 0),
  });
});

// POST /api/notifications/read-all
router.post('/read-all', requireAuth, (req, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0').run(
    req.user.id
  );
  return res.json({ ok: true });
});

// POST /api/notifications/:id/read
router.post('/:id/read', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(
    id,
    req.user.id
  );
  return res.json({ ok: true });
});

export default router;
