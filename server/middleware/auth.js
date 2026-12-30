import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import db, { sanitizeUser } from '../db/database.js';

export function signToken(user) {
  return jwt.sign(
    {
      sub: user.id,
      username: user.username,
    },
    config.jwtSecret,
    { expiresIn: config.jwtExpiresIn }
  );
}

export function verifyToken(token) {
  return jwt.verify(token, config.jwtSecret);
}

export function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return res.status(401).json({ error: '未提供身份令牌，请先登录' });
  }
  try {
    const decoded = verifyToken(match[1].trim());
    const userRow = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(Number(decoded.sub));
    if (!userRow) {
      return res.status(401).json({ error: '用户不存在或令牌已失效' });
    }
    req.user = sanitizeUser(userRow);
    return next();
  } catch {
    return res.status(401).json({ error: '登录状态已过期，请重新登录' });
  }
}
