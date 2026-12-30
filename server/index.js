import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { config, ensureDirectories } from './config.js';
import './db/database.js';
import authRoutes from './routes/auth.js';
import usersRoutes from './routes/users.js';
import friendsRoutes from './routes/friends.js';
import postsRoutes from './routes/posts.js';
import messagesRoutes from './routes/messages.js';
import notificationsRoutes from './routes/notifications.js';
import { attachWebSocketServer } from './ws/handlers.js';

ensureDirectories();

const app = express();

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));

// Static assets & uploaded images
app.use('/uploads', express.static(config.uploadsDir, { maxAge: '7d' }));
app.use(express.static(config.publicDir));

// REST API routes
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, time: new Date().toISOString() });
});
app.use('/api/auth', authRoutes);
app.use('/api/users', usersRoutes);
app.use('/api/friends', friendsRoutes);
app.use('/api/posts', postsRoutes);
app.use('/api/messages', messagesRoutes);
app.use('/api/notifications', notificationsRoutes);

// API 404 fallback
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API 接口不存在' });
});

// Global error handler (including multer upload errors)
app.use((err, _req, res, _next) => {
  if (err?.code === 'LIMIT_FILE_SIZE') {
    return res.status(400).json({
      error: `图片大小不能超过 ${Math.round(config.maxUploadBytes / (1024 * 1024))}MB`,
    });
  }
  const status = err?.statusCode || err?.status || 500;
  if (status >= 500) {
    console.error('[Server Error]', err);
  }
  return res.status(status).json({
    error: err?.message || '服务器内部错误',
  });
});

// SPA fallback for direct non-API paths
app.get('/{*splat}', (_req, res) => {
  res.sendFile(path.join(config.publicDir, 'index.html'));
});

export function startServer(port = config.port) {
  const server = http.createServer(app);
  attachWebSocketServer(server);
  return new Promise((resolve) => {
    server.listen(port, () => {
      const addr = server.address();
      const actualPort = typeof addr === 'object' && addr ? addr.port : port;
      console.log(`CircleBook 社交应用已启动: http://localhost:${actualPort}`);
      console.log(`WebSocket 服务地址:      ws://localhost:${actualPort}/ws`);
      resolve({ app, server, port: actualPort });
    });
  });
}

// Start directly when executed as main entry
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  startServer();
}
