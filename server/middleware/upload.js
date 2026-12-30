import crypto from 'node:crypto';
import path from 'node:path';
import multer from 'multer';
import { config, ensureDirectories } from '../config.js';

ensureDirectories();

const MIME_TO_EXT = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

export function createImageUpload(subdir) {
  const destinationDir = path.join(config.uploadsDir, subdir);

  const storage = multer.diskStorage({
    destination(_req, _file, cb) {
      cb(null, destinationDir);
    },
    filename(_req, file, cb) {
      const ext = MIME_TO_EXT[file.mimetype] || '.jpg';
      cb(null, `${crypto.randomUUID()}${ext}`);
    },
  });

  return multer({
    storage,
    limits: {
      fileSize: config.maxUploadBytes,
      files: 1,
    },
    fileFilter(_req, file, cb) {
      if (!config.allowedImageMimes.has(file.mimetype)) {
        const err = new Error('仅支持 JPG、PNG、WEBP、GIF 格式的图片');
        err.statusCode = 400;
        return cb(err);
      }
      return cb(null, true);
    },
  });
}

export const uploadAvatar = createImageUpload('avatars');
export const uploadPostImage = createImageUpload('posts');
export const uploadChatImage = createImageUpload('chat');
