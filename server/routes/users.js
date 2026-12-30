import express from 'express';
import db, {
  areFriends,
  getFriendIds,
  getRelationship,
  sanitizePublicUser,
  sanitizeUser,
} from '../db/database.js';
import { requireAuth } from '../middleware/auth.js';
import { uploadAvatar } from '../middleware/upload.js';
import { hub } from '../ws/hub.js';
import { fetchPostsForAuthors } from './posts.js';

const router = express.Router();

// GET /api/users/search?q=keyword
router.get('/search', requireAuth, (req, res) => {
  const q = String(req.query.q || '').trim();
  const me = req.user.id;

  let rows;
  if (!q) {
    rows = db
      .prepare('SELECT * FROM users WHERE id != ? ORDER BY created_at DESC LIMIT 20')
      .all(me);
  } else {
    const pattern = `%${q}%`;
    rows = db
      .prepare(`
        SELECT * FROM users
        WHERE id != ? AND (username LIKE ? OR display_name LIKE ?)
        ORDER BY display_name ASC
        LIMIT 30
      `)
      .all(me, pattern, pattern);
  }

  const users = rows.map((row) => {
    const rel = getRelationship(me, row.id);
    return {
      ...sanitizePublicUser(row),
      relationship: rel.status,
      friendshipId: rel.friendshipId,
      online: rel.status === 'accepted' ? hub.isOnline(row.id) : false,
    };
  });

  return res.json({ users });
});

// PATCH /api/users/me
router.patch('/me', requireAuth, (req, res) => {
  const displayName =
    req.body?.displayName !== undefined
      ? String(req.body.displayName).trim()
      : req.user.displayName;
  const bio =
    req.body?.bio !== undefined ? String(req.body.bio).trim() : req.user.bio;

  if (displayName.length < 1 || displayName.length > 40) {
    return res.status(400).json({ error: '昵称长度需在 1~40 个字符之间' });
  }
  if (bio.length > 240) {
    return res.status(400).json({ error: '个人简介不能超过 240 个字符' });
  }

  db.prepare('UPDATE users SET display_name = ?, bio = ? WHERE id = ?').run(
    displayName,
    bio,
    req.user.id
  );
  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  return res.json({ user: sanitizeUser(updated) });
});

// POST /api/users/me/avatar
router.post('/me/avatar', requireAuth, uploadAvatar.single('file'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: '请选择要上传的头像图片' });
  }
  const avatarUrl = `/uploads/avatars/${req.file.filename}`;
  db.prepare('UPDATE users SET avatar_url = ? WHERE id = ?').run(avatarUrl, req.user.id);
  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  return res.json({ user: sanitizeUser(updated), avatarUrl });
});

// POST /api/users/me/cover
router.post('/me/cover', requireAuth, uploadAvatar.single('file'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: '请选择要上传的封面图片' });
  }
  const coverUrl = `/uploads/avatars/${req.file.filename}`;
  db.prepare('UPDATE users SET cover_url = ? WHERE id = ?').run(coverUrl, req.user.id);
  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  return res.json({ user: sanitizeUser(updated), coverUrl });
});

// GET /api/users/:id
router.get('/:id', requireAuth, (req, res) => {
  const targetId = Number(req.params.id);
  if (!Number.isInteger(targetId) || targetId <= 0) {
    return res.status(400).json({ error: '无效的用户 ID' });
  }

  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId);
  if (!row) {
    return res.status(404).json({ error: '用户不存在' });
  }

  const rel = getRelationship(req.user.id, targetId);
  const friendCount = getFriendIds(targetId).length;
  const postCountRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM posts WHERE author_id = ?')
    .get(targetId);

  const canViewPosts = rel.status === 'self' || rel.status === 'accepted';

  return res.json({
    user: {
      ...(rel.status === 'self' ? sanitizeUser(row) : sanitizePublicUser(row)),
      relationship: rel.status,
      friendshipId: rel.friendshipId,
      friendCount,
      postCount: Number(postCountRow?.cnt || 0),
      canViewPosts,
      online: canViewPosts ? hub.isOnline(targetId) : false,
    },
  });
});

// GET /api/users/:id/posts (strict Facebook friend visibility)
router.get('/:id/posts', requireAuth, (req, res) => {
  const targetId = Number(req.params.id);
  if (!Number.isInteger(targetId) || targetId <= 0) {
    return res.status(400).json({ error: '无效的用户 ID' });
  }

  const exists = db.prepare('SELECT id FROM users WHERE id = ?').get(targetId);
  if (!exists) {
    return res.status(404).json({ error: '用户不存在' });
  }

  if (targetId !== req.user.id && !areFriends(req.user.id, targetId)) {
    return res.status(403).json({
      error: '仅好友可查看该用户的动态',
      restricted: true,
    });
  }

  const posts = fetchPostsForAuthors([targetId], req.user.id);
  return res.json({ posts });
});

export default router;
