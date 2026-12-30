import { DatabaseSync } from 'node:sqlite';
import { config, ensureDirectories } from '../config.js';

ensureDirectories();

const db = new DatabaseSync(config.dbPath);

db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA busy_timeout = 5000;');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    display_name TEXT NOT NULL,
    bio TEXT NOT NULL DEFAULT '',
    avatar_url TEXT NOT NULL DEFAULT '',
    cover_url TEXT NOT NULL DEFAULT '',
    last_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE TABLE IF NOT EXISTS friendships (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    requester_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    addressee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    user_low INTEGER NOT NULL,
    user_high INTEGER NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('pending', 'accepted', 'rejected')),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE(user_low, user_high)
  );

  CREATE INDEX IF NOT EXISTS idx_friendships_requester ON friendships(requester_id, status);
  CREATE INDEX IF NOT EXISTS idx_friendships_addressee ON friendships(addressee_id, status);

  CREATE TABLE IF NOT EXISTS posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    content TEXT NOT NULL DEFAULT '',
    image_url TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE INDEX IF NOT EXISTS idx_posts_author_created ON posts(author_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS post_likes (
    post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (post_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE INDEX IF NOT EXISTS idx_comments_post ON comments(post_id, created_at ASC);

  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    receiver_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    content TEXT NOT NULL DEFAULT '',
    image_url TEXT NOT NULL DEFAULT '',
    read_at TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE INDEX IF NOT EXISTS idx_messages_pair ON messages(sender_id, receiver_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_messages_unread ON messages(receiver_id, read_at);

  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    actor_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK(type IN ('friend_request', 'friend_accepted', 'post_like', 'post_comment')),
    target_id INTEGER,
    payload_json TEXT NOT NULL DEFAULT '{}',
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read, created_at DESC);
`);

export function nowIso() {
  return new Date().toISOString();
}

export function normalizePair(userA, userB) {
  const a = Number(userA);
  const b = Number(userB);
  return a < b ? [a, b] : [b, a];
}

export function sanitizeUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    displayName: row.display_name,
    bio: row.bio || '',
    avatarUrl: row.avatar_url || '',
    coverUrl: row.cover_url || '',
    lastSeenAt: row.last_seen_at,
    createdAt: row.created_at,
  };
}

export function sanitizePublicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    bio: row.bio || '',
    avatarUrl: row.avatar_url || '',
    coverUrl: row.cover_url || '',
    lastSeenAt: row.last_seen_at,
    createdAt: row.created_at,
  };
}

export function areFriends(userA, userB) {
  const a = Number(userA);
  const b = Number(userB);
  if (!a || !b || a === b) return false;
  const [low, high] = normalizePair(a, b);
  const row = db
    .prepare(`SELECT status FROM friendships WHERE user_low = ? AND user_high = ?`)
    .get(low, high);
  return Boolean(row && row.status === 'accepted');
}

export function getFriendIds(userId) {
  const id = Number(userId);
  const rows = db
    .prepare(
      `SELECT CASE WHEN requester_id = ? THEN addressee_id ELSE requester_id END AS friend_id
       FROM friendships
       WHERE status = 'accepted' AND (requester_id = ? OR addressee_id = ?)`
    )
    .all(id, id, id);
  return rows.map((r) => r.friend_id);
}

export function getRelationship(viewerId, targetId) {
  const me = Number(viewerId);
  const other = Number(targetId);
  if (me === other) {
    return { status: 'self', friendshipId: null };
  }
  const [low, high] = normalizePair(me, other);
  const row = db
    .prepare(`SELECT id, requester_id, addressee_id, status FROM friendships WHERE user_low = ? AND user_high = ?`)
    .get(low, high);
  if (!row || row.status === 'rejected') {
    return { status: 'none', friendshipId: null };
  }
  if (row.status === 'accepted') {
    return { status: 'accepted', friendshipId: row.id };
  }
  if (row.requester_id === me) {
    return { status: 'pending_sent', friendshipId: row.id };
  }
  return { status: 'pending_received', friendshipId: row.id };
}

export function createNotification({ userId, actorId, type, targetId = null, payload = {} }) {
  const createdAt = nowIso();
  const stmt = db.prepare(`
    INSERT INTO notifications (user_id, actor_id, type, target_id, payload_json, is_read, created_at)
    VALUES (?, ?, ?, ?, ?, 0, ?)
  `);
  const result = stmt.run(
    Number(userId),
    Number(actorId),
    type,
    targetId != null ? Number(targetId) : null,
    JSON.stringify(payload),
    createdAt
  );
  const id = Number(result.lastInsertRowid);
  const row = db
    .prepare(`
      SELECT n.*, u.username AS actor_username, u.display_name AS actor_display_name, u.avatar_url AS actor_avatar_url
      FROM notifications n
      JOIN users u ON u.id = n.actor_id
      WHERE n.id = ?
    `)
    .get(id);
  return formatNotification(row);
}

export function formatNotification(row) {
  if (!row) return null;
  let payload = {};
  try {
    payload = row.payload_json ? JSON.parse(row.payload_json) : {};
  } catch {
    payload = {};
  }
  return {
    id: row.id,
    userId: row.user_id,
    actorId: row.actor_id,
    type: row.type,
    targetId: row.target_id,
    payload,
    isRead: Boolean(row.is_read),
    createdAt: row.created_at,
    actor: {
      id: row.actor_id,
      username: row.actor_username,
      displayName: row.actor_display_name,
      avatarUrl: row.actor_avatar_url || '',
    },
  };
}

export default db;
