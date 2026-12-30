import crypto from 'node:crypto';
import express from 'express';
import db, { nowIso, sanitizeUser } from '../db/database.js';
import { requireAuth, signToken } from '../middleware/auth.js';

const router = express.Router();

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  const [salt, keyHex] = String(storedHash || '').split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

// POST /api/auth/register
router.post('/register', (req, res) => {
  const username = String(req.body?.username || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const displayName = String(req.body?.displayName || username).trim();

  if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) {
    return res.status(400).json({ error: '用户名需为 3~24 位字母、数字或下划线' });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: '请输入有效的邮箱地址' });
  }
  if (password.length < 6 || password.length > 72) {
    return res.status(400).json({ error: '密码长度需在 6~72 位之间' });
  }
  if (displayName.length < 1 || displayName.length > 40) {
    return res.status(400).json({ error: '昵称长度需在 1~40 个字符之间' });
  }

  const existing = db
    .prepare('SELECT id, username, email FROM users WHERE username = ? OR email = ?')
    .get(username, email);
  if (existing) {
    if (existing.username.toLowerCase() === username.toLowerCase()) {
      return res.status(409).json({ error: '该用户名已被注册' });
    }
    return res.status(409).json({ error: '该邮箱已被注册' });
  }

  const passwordHash = hashPassword(password);
  const now = nowIso();
  const result = db
    .prepare(`
      INSERT INTO users (username, email, password_hash, display_name, bio, last_seen_at, created_at)
      VALUES (?, ?, ?, ?, '', ?, ?)
    `)
    .run(username, email, passwordHash, displayName, now, now);

  const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(result.lastInsertRowid));
  const user = sanitizeUser(userRow);
  const token = signToken(user);

  return res.status(201).json({ token, user });
});

// POST /api/auth/login
router.post('/login', (req, res) => {
  const identifier = String(
    req.body?.identifier || req.body?.username || req.body?.email || ''
  ).trim();
  const password = String(req.body?.password || '');

  if (!identifier || !password) {
    return res.status(400).json({ error: '请输入账号和密码' });
  }

  const userRow = db
    .prepare('SELECT * FROM users WHERE username = ? OR email = ?')
    .get(identifier, identifier.toLowerCase());

  if (!userRow || !verifyPassword(password, userRow.password_hash)) {
    return res.status(401).json({ error: '用户名/邮箱或密码错误' });
  }

  const user = sanitizeUser(userRow);
  const token = signToken(user);
  return res.json({ token, user });
});

// GET /api/auth/me
router.get('/me', requireAuth, (req, res) => {
  return res.json({ user: req.user });
});

export default router;
