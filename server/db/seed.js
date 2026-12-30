import db, { normalizePair, nowIso } from './database.js';
import { hashPassword } from '../routes/auth.js';

const DEMO_USERS = [
  {
    username: 'alice',
    email: 'alice@example.com',
    displayName: '林小夏',
    bio: '前端与摄影爱好者，喜欢用咖啡开启每一天 ☕📷',
    password: 'password123',
  },
  {
    username: 'bob',
    email: 'bob@example.com',
    displayName: '陈默',
    bio: '全栈开发者 | Node.js & WebSocket 极客 🚀',
    password: 'password123',
  },
  {
    username: 'carol',
    email: 'carol@example.com',
    displayName: '苏晴',
    bio: 'UI/UX 设计师，正在探索极简社交体验 ✨',
    password: 'password123',
  },
];

function upsertUser(u) {
  const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(u.username);
  if (existing) return existing.id;
  const now = nowIso();
  const res = db
    .prepare(`
      INSERT INTO users (username, email, password_hash, display_name, bio, last_seen_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `)
    .run(u.username, u.email, hashPassword(u.password), u.displayName, u.bio, now, now);
  return Number(res.lastInsertRowid);
}

function ensureFriendship(requesterId, addresseeId, status) {
  const [low, high] = normalizePair(requesterId, addresseeId);
  const existing = db
    .prepare('SELECT id FROM friendships WHERE user_low = ? AND user_high = ?')
    .get(low, high);
  if (existing) return existing.id;
  const now = nowIso();
  const res = db
    .prepare(`
      INSERT INTO friendships (requester_id, addressee_id, user_low, user_high, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `)
    .run(requesterId, addresseeId, low, high, status, now, now);
  return Number(res.lastInsertRowid);
}

function seed() {
  const ids = {};
  for (const u of DEMO_USERS) {
    ids[u.username] = upsertUser(u);
  }

  // alice & bob are already friends; carol has sent a pending friend request to alice
  ensureFriendship(ids.alice, ids.bob, 'accepted');
  const pendingId = ensureFriendship(ids.carol, ids.alice, 'pending');

  // Seed initial posts only if posts table is empty
  const postCount = db.prepare('SELECT COUNT(*) AS cnt FROM posts').get().cnt;
  if (postCount === 0) {
    const t1 = new Date(Date.now() - 1000 * 60 * 42).toISOString();
    const t2 = new Date(Date.now() - 1000 * 60 * 18).toISOString();
    const t3 = new Date(Date.now() - 1000 * 60 * 5).toISOString();

    const p1 = db
      .prepare('INSERT INTO posts (author_id, content, image_url, created_at) VALUES (?, ?, ?, ?)')
      .run(
        ids.alice,
        '欢迎来到友圈 CircleBook！🎉 试试在浏览器开两个标签页，分别登录 alice 和 bob，实时测试点赞、评论和右下角悬浮聊天窗～',
        '',
        t1
      );

    db.prepare('INSERT INTO posts (author_id, content, image_url, created_at) VALUES (?, ?, ?, ?)').run(
      ids.bob,
      '刚搭好原生 WebSocket 消息通道和 SQLite 存储，延迟超低！有没有人一起测试“正在输入...”和已读回执？🚀',
      '',
      t2
    );

    db.prepare('INSERT INTO posts (author_id, content, image_url, created_at) VALUES (?, ?, ?, ?)').run(
      ids.carol,
      '这是苏晴（carol）的私密好友动态 ✨ 只有通过她的好友申请后，你才能在动态流或主页看到这条内容！',
      '',
      t3
    );

    const p1Id = Number(p1.lastInsertRowid);
    db.prepare('INSERT OR IGNORE INTO post_likes (post_id, user_id, created_at) VALUES (?, ?, ?)').run(
      p1Id,
      ids.bob,
      t2
    );
    db.prepare('INSERT INTO comments (post_id, author_id, content, created_at) VALUES (?, ?, ?, ?)').run(
      p1Id,
      ids.bob,
      '报到！双标签页联调非常丝滑 👍',
      t2
    );
  }

  // Seed initial chat messages between alice and bob if messages table is empty
  const msgCount = db.prepare('SELECT COUNT(*) AS cnt FROM messages').get().cnt;
  if (msgCount === 0) {
    const m1 = new Date(Date.now() - 1000 * 60 * 12).toISOString();
    const m2 = new Date(Date.now() - 1000 * 60 * 10).toISOString();
    db.prepare(
      'INSERT INTO messages (sender_id, receiver_id, content, image_url, read_at, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(ids.bob, ids.alice, '嗨小夏！在线吗？试一下实时聊天和悬浮窗吧 👋', '', m2, m1);
    db.prepare(
      'INSERT INTO messages (sender_id, receiver_id, content, image_url, read_at, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(ids.alice, ids.bob, '在的！消息秒到，还带已读回执 ✨', '', m2, m2);
  }

  // Seed a notification for carol's pending friend request to alice if none exists
  const notifCount = db.prepare('SELECT COUNT(*) AS cnt FROM notifications').get().cnt;
  if (notifCount === 0) {
    db.prepare(`
      INSERT INTO notifications (user_id, actor_id, type, target_id, payload_json, is_read, created_at)
      VALUES (?, ?, 'friend_request', ?, ?, 0, ?)
    `).run(ids.alice, ids.carol, pendingId, JSON.stringify({ friendshipId: pendingId }), nowIso());
  }

  console.log('✅ 演示数据初始化完成！可用测试账号（密码均为 password123）：');
  console.log('   - alice (林小夏) — 与 bob 已是好友，且收到 carol 的待处理好友申请');
  console.log('   - bob   (陈默)   — 与 alice 已是好友，可直接私聊');
  console.log('   - carol (苏晴)   — 用于测试双向好友隐私隔离与申请通过流程');
}

seed();
