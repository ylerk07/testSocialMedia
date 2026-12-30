import express from 'express';
import db, {
  areFriends,
  createNotification,
  getFriendIds,
  nowIso,
} from '../db/database.js';
import { requireAuth } from '../middleware/auth.js';
import { uploadPostImage } from '../middleware/upload.js';
import { hub } from '../ws/hub.js';

const router = express.Router();

export function fetchPostsForAuthors(authorIds, viewerId) {
  if (!authorIds || authorIds.length === 0) return [];
  const placeholders = authorIds.map(() => '?').join(', ');

  const postRows = db
    .prepare(`
      SELECT p.*, u.username, u.display_name, u.avatar_url
      FROM posts p
      JOIN users u ON u.id = p.author_id
      WHERE p.author_id IN (${placeholders})
      ORDER BY p.created_at DESC, p.id DESC
      LIMIT 80
    `)
    .all(...authorIds);

  if (postRows.length === 0) return [];

  const postIds = postRows.map((p) => p.id);
  const postPlaceholders = postIds.map(() => '?').join(', ');

  const likeRows = db
    .prepare(`
      SELECT post_id, COUNT(*) AS like_count,
             MAX(CASE WHEN user_id = ? THEN 1 ELSE 0 END) AS liked_by_me
      FROM post_likes
      WHERE post_id IN (${postPlaceholders})
      GROUP BY post_id
    `)
    .all(Number(viewerId), ...postIds);

  const likeMap = new Map();
  for (const row of likeRows) {
    likeMap.set(row.post_id, {
      likeCount: Number(row.like_count),
      likedByMe: Boolean(row.liked_by_me),
    });
  }

  const commentRows = db
    .prepare(`
      SELECT c.*, u.username, u.display_name, u.avatar_url
      FROM comments c
      JOIN users u ON u.id = c.author_id
      WHERE c.post_id IN (${postPlaceholders})
      ORDER BY c.created_at ASC, c.id ASC
    `)
    .all(...postIds);

  const commentMap = new Map();
  for (const c of commentRows) {
    if (!commentMap.has(c.post_id)) commentMap.set(c.post_id, []);
    commentMap.get(c.post_id).push({
      id: c.id,
      postId: c.post_id,
      authorId: c.author_id,
      content: c.content,
      createdAt: c.created_at,
      author: {
        id: c.author_id,
        username: c.username,
        displayName: c.display_name,
        avatarUrl: c.avatar_url || '',
      },
    });
  }

  return postRows.map((p) => {
    const likes = likeMap.get(p.id) || { likeCount: 0, likedByMe: false };
    return {
      id: p.id,
      authorId: p.author_id,
      content: p.content,
      imageUrl: p.image_url || '',
      createdAt: p.created_at,
      author: {
        id: p.author_id,
        username: p.username,
        displayName: p.display_name,
        avatarUrl: p.avatar_url || '',
      },
      likeCount: likes.likeCount,
      likedByMe: likes.likedByMe,
      comments: commentMap.get(p.id) || [],
    };
  });
}

// GET /api/posts/feed (only me + accepted friends)
router.get('/feed', requireAuth, (req, res) => {
  const me = req.user.id;
  const friendIds = getFriendIds(me);
  const authorIds = [me, ...friendIds];
  const posts = fetchPostsForAuthors(authorIds, me);
  return res.json({ posts });
});

// POST /api/posts (supports both multipart/form-data with optional image and JSON)
router.post('/', requireAuth, (req, res, next) => {
  const ct = req.headers['content-type'] || '';
  if (ct.includes('multipart/form-data')) {
    return uploadPostImage.single('image')(req, res, next);
  }
  return next();
}, (req, res) => {
  const content = String(req.body?.content || '').trim();
  const imageUrl = req.file ? `/uploads/posts/${req.file.filename}` : '';

  if (!content && !imageUrl) {
    return res.status(400).json({ error: '动态文字和图片不能同时为空' });
  }
  if (content.length > 2000) {
    return res.status(400).json({ error: '动态内容不能超过 2000 个字符' });
  }

  const now = nowIso();
  const result = db
    .prepare(`
      INSERT INTO posts (author_id, content, image_url, created_at)
      VALUES (?, ?, ?, ?)
    `)
    .run(req.user.id, content, imageUrl, now);

  const postId = Number(result.lastInsertRowid);
  const [post] = fetchPostsForAuthors([req.user.id], req.user.id).filter(
    (p) => p.id === postId
  );

  return res.status(201).json({ post });
});

// DELETE /api/posts/:id
router.delete('/:id', requireAuth, (req, res) => {
  const postId = Number(req.params.id);
  const post = db.prepare('SELECT id, author_id FROM posts WHERE id = ?').get(postId);
  if (!post) {
    return res.status(404).json({ error: '动态不存在' });
  }
  if (post.author_id !== req.user.id) {
    return res.status(403).json({ error: '只能删除自己发布的动态' });
  }
  db.prepare('DELETE FROM posts WHERE id = ?').run(postId);
  return res.json({ ok: true });
});

// POST /api/posts/:id/like (toggle)
router.post('/:id/like', requireAuth, (req, res) => {
  const me = req.user.id;
  const postId = Number(req.params.id);
  const post = db.prepare('SELECT id, author_id, content FROM posts WHERE id = ?').get(postId);
  if (!post) {
    return res.status(404).json({ error: '动态不存在' });
  }
  if (post.author_id !== me && !areFriends(me, post.author_id)) {
    return res.status(403).json({ error: '仅好友可互动该动态' });
  }

  const existing = db
    .prepare('SELECT 1 FROM post_likes WHERE post_id = ? AND user_id = ?')
    .get(postId, me);

  let liked;
  if (existing) {
    db.prepare('DELETE FROM post_likes WHERE post_id = ? AND user_id = ?').run(postId, me);
    liked = false;
  } else {
    db.prepare('INSERT INTO post_likes (post_id, user_id, created_at) VALUES (?, ?, ?)').run(
      postId,
      me,
      nowIso()
    );
    liked = true;

    if (post.author_id !== me) {
      const notification = createNotification({
        userId: post.author_id,
        actorId: me,
        type: 'post_like',
        targetId: postId,
        payload: {
          postId,
          excerpt: (post.content || '').slice(0, 40),
        },
      });
      hub.notifyUser(post.author_id, notification);
    }
  }

  const countRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM post_likes WHERE post_id = ?')
    .get(postId);

  return res.json({
    postId,
    liked,
    likeCount: Number(countRow?.cnt || 0),
  });
});

// POST /api/posts/:id/comments
router.post('/:id/comments', requireAuth, (req, res) => {
  const me = req.user.id;
  const postId = Number(req.params.id);
  const content = String(req.body?.content || '').trim();

  if (!content) {
    return res.status(400).json({ error: '评论内容不能为空' });
  }
  if (content.length > 500) {
    return res.status(400).json({ error: '评论内容不能超过 500 个字符' });
  }

  const post = db.prepare('SELECT id, author_id, content FROM posts WHERE id = ?').get(postId);
  if (!post) {
    return res.status(404).json({ error: '动态不存在' });
  }
  if (post.author_id !== me && !areFriends(me, post.author_id)) {
    return res.status(403).json({ error: '仅好友可评论该动态' });
  }

  const now = nowIso();
  const result = db
    .prepare(`
      INSERT INTO comments (post_id, author_id, content, created_at)
      VALUES (?, ?, ?, ?)
    `)
    .run(postId, me, content, now);

  const comment = {
    id: Number(result.lastInsertRowid),
    postId,
    authorId: me,
    content,
    createdAt: now,
    author: {
      id: req.user.id,
      username: req.user.username,
      displayName: req.user.displayName,
      avatarUrl: req.user.avatarUrl || '',
    },
  };

  if (post.author_id !== me) {
    const notification = createNotification({
      userId: post.author_id,
      actorId: me,
      type: 'post_comment',
      targetId: postId,
      payload: {
        postId,
        commentExcerpt: content.slice(0, 40),
      },
    });
    hub.notifyUser(post.author_id, notification);
  }

  return res.status(201).json({ comment });
});

export default router;
