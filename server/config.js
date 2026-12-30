import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, '..');

// Load simple .env file if present (no extra dependency required)
const envPath = path.join(ROOT_DIR, '.env');
if (fs.existsSync(envPath)) {
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    const val = line.slice(eqIndex + 1).trim().replace(/^['"]|['"]$/g, '');
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

export const config = {
  port: Number(process.env.PORT || 3000),
  jwtSecret: process.env.JWT_SECRET || 'dev-circlebook-secret-please-change',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  maxUploadBytes: Number(process.env.MAX_UPLOAD_SIZE_MB || 5) * 1024 * 1024,
  dbPath: process.env.DB_PATH || path.join(ROOT_DIR, 'data', 'app.db'),
  uploadsDir: path.join(ROOT_DIR, 'uploads'),
  publicDir: path.join(ROOT_DIR, 'public'),
  allowedImageMimes: new Set([
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
  ]),
};

export function ensureDirectories() {
  const dirs = [
    path.dirname(config.dbPath),
    path.join(config.uploadsDir, 'avatars'),
    path.join(config.uploadsDir, 'posts'),
    path.join(config.uploadsDir, 'chat'),
  ];
  for (const dir of dirs) {
    fs.mkdirSync(dir, { recursive: true });
  }
}
