import { api } from '../api.js';
import { store } from '../store.js';
import {
  escapeHtml,
  formatRelativeTime,
  ICONS,
  renderAvatarHtml,
  showToast,
} from '../utils/dom.js';
import { bindPostListEvents, renderPostCardHtml } from './feedView.js';

export async function renderProfileView(container, { userId, onOpenChat, onProfileUpdated, onFriendsChanged }) {
  container.innerHTML = `<div class="card empty-state">正在加载个人主页...</div>`;

  let profile;
  try {
    const res = await api.getUserProfile(userId);
    profile = res.user;
  } catch (err) {
    container.innerHTML = `<div class="card empty-state"><h3>无法加载主页</h3><p>${escapeHtml(err.message)}</p></div>`;
    return;
  }

  let editOpen = false;
  let posts = [];
  let postsRestricted = !profile.canViewPosts;

  if (!postsRestricted) {
    try {
      const pRes = await api.getUserPosts(userId);
      posts = pRes.posts || [];
    } catch (err) {
      if (err.status === 403) {
        postsRestricted = true;
      }
    }
  }

  function renderActionButtons() {
    if (profile.relationship === 'self') {
      return `<button type="button" id="toggle-edit-profile" class="btn btn-secondary">${editOpen ? '收起编辑' : '编辑个人资料'}</button>`;
    }
    if (profile.relationship === 'accepted') {
      return `
        <button type="button" id="profile-chat-btn" class="btn btn-primary">发消息</button>
        <button type="button" id="profile-unfriend-btn" class="btn btn-danger">解除好友</button>
      `;
    }
    if (profile.relationship === 'pending_sent') {
      return `<button type="button" class="btn btn-secondary" disabled>已发送好友申请</button>`;
    }
    if (profile.relationship === 'pending_received') {
      return `
        <button type="button" id="profile-accept-btn" class="btn btn-primary">同意好友申请</button>
        <button type="button" id="profile-reject-btn" class="btn btn-secondary">拒绝</button>
      `;
    }
    return `<button type="button" id="profile-add-btn" class="btn btn-primary">加为好友</button>`;
  }

  function draw() {
    const isSelf = profile.relationship === 'self';
    const online = isSelf
      ? store.state.wsStatus === 'connected'
      : profile.relationship === 'accepted' && store.state.onlineIds.has(profile.id);

    const coverStyle = profile.coverUrl
      ? `style="background-image:url('${escapeHtml(profile.coverUrl)}');"`
      : '';

    container.innerHTML = `
      <section class="card profile-header-card">
        <div class="profile-cover" ${coverStyle}>
          ${
            isSelf
              ? `
            <label class="profile-cover-btn" style="cursor:pointer;">
              更换封面
              <input id="cover-upload-input" type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden />
            </label>
          `
              : ''
          }
        </div>

        <div class="profile-info-bar">
          <div class="profile-avatar-block">
            <div style="position:relative;">
              ${renderAvatarHtml(profile, { size: 'xl', showOnline: true, online })}
              ${
                isSelf
                  ? `
                <label class="profile-avatar-edit" title="更换头像" style="cursor:pointer;">
                  ${ICONS.camera}
                  <input id="avatar-upload-input" type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden />
                </label>
              `
                  : ''
              }
            </div>
            <div class="profile-meta">
              <h2>${escapeHtml(profile.displayName)}</h2>
              <div class="profile-handle">
                @${escapeHtml(profile.username)} · ${profile.friendCount} 位好友 · ${profile.postCount} 条动态
                ${
                  profile.canViewPosts
                    ? ` · ${online ? '🟢 在线' : `上次活跃 ${escapeHtml(formatRelativeTime(profile.lastSeenAt))}`}`
                    : ''
                }
              </div>
            </div>
          </div>

          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            ${renderActionButtons()}
          </div>
        </div>

        <div class="profile-bio">${escapeHtml(profile.bio || '还没有填写个人简介。')}</div>

        ${
          isSelf && editOpen
            ? `
          <form id="profile-edit-form" class="profile-edit-panel">
            <div class="form-group">
              <label for="edit-display-name">显示昵称</label>
              <input id="edit-display-name" name="displayName" class="form-input" value="${escapeHtml(profile.displayName)}" maxlength="40" required />
            </div>
            <div class="form-group">
              <label for="edit-bio">个人简介</label>
              <textarea id="edit-bio" name="bio" class="form-input" rows="3" maxlength="240" placeholder="介绍一下你自己...">${escapeHtml(profile.bio)}</textarea>
            </div>
            <div style="display:flex;gap:8px;justify-content:flex-end;">
              <button type="button" id="cancel-edit-btn" class="btn btn-secondary">取消</button>
              <button type="submit" class="btn btn-primary">保存修改</button>
            </div>
          </form>
        `
            : ''
        }
      </section>

      <section id="profile-posts-root">
        ${
          postsRestricted
            ? `
          <div class="card privacy-lock-card">
            <div class="privacy-lock-icon">${ICONS.lock}</div>
            <h3 style="margin:0 0 6px;">仅好友可查看 ${escapeHtml(profile.displayName)} 的动态</h3>
            <p class="muted" style="margin:0;">发送好友申请并获得对方同意后，即可浏览 TA 的全部动态并解锁实时私聊。</p>
          </div>
        `
            : posts.length === 0
              ? `<div class="card empty-state"><h3>还没有发布任何动态</h3></div>`
              : posts.map((p) => renderPostCardHtml(p, store.state.user)).join('')
        }
      </section>
    `;

    bindEvents();
  }

  function bindEvents() {
    container.querySelector('#toggle-edit-profile')?.addEventListener('click', () => {
      editOpen = !editOpen;
      draw();
    });

    container.querySelector('#cancel-edit-btn')?.addEventListener('click', () => {
      editOpen = false;
      draw();
    });

    container.querySelector('#profile-edit-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const displayName = String(fd.get('displayName') || '').trim();
      const bio = String(fd.get('bio') || '').trim();
      try {
        const res = await api.updateProfile({ displayName, bio });
        profile.displayName = res.user.displayName;
        profile.bio = res.user.bio;
        store.setUser(res.user);
        editOpen = false;
        showToast('个人资料已更新');
        if (onProfileUpdated) onProfileUpdated(res.user);
        draw();
      } catch (err) {
        showToast(escapeHtml(err.message));
      }
    });

    container.querySelector('#avatar-upload-input')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const res = await api.uploadAvatar(file);
        profile.avatarUrl = res.user.avatarUrl;
        store.setUser(res.user);
        showToast('头像已更新');
        if (onProfileUpdated) onProfileUpdated(res.user);
        draw();
      } catch (err) {
        showToast(escapeHtml(err.message));
      }
    });

    container.querySelector('#cover-upload-input')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const res = await api.uploadCover(file);
        profile.coverUrl = res.user.coverUrl;
        store.setUser(res.user);
        showToast('封面图已更新');
        if (onProfileUpdated) onProfileUpdated(res.user);
        draw();
      } catch (err) {
        showToast(escapeHtml(err.message));
      }
    });

    container.querySelector('#profile-add-btn')?.addEventListener('click', async () => {
      try {
        await api.sendFriendRequest(profile.id);
        profile.relationship = 'pending_sent';
        showToast('好友申请已发送');
        draw();
      } catch (err) {
        showToast(escapeHtml(err.message));
      }
    });

    container.querySelector('#profile-accept-btn')?.addEventListener('click', async () => {
      try {
        await api.acceptFriendRequest(profile.friendshipId);
        showToast('已成为好友！');
        if (onFriendsChanged) await onFriendsChanged();
        renderProfileView(container, { userId, onOpenChat, onProfileUpdated, onFriendsChanged });
      } catch (err) {
        showToast(escapeHtml(err.message));
      }
    });

    container.querySelector('#profile-reject-btn')?.addEventListener('click', async () => {
      try {
        await api.rejectFriendRequest(profile.friendshipId);
        profile.relationship = 'none';
        profile.friendshipId = null;
        showToast('已拒绝好友申请');
        draw();
      } catch (err) {
        showToast(escapeHtml(err.message));
      }
    });

    container.querySelector('#profile-unfriend-btn')?.addEventListener('click', async () => {
      if (!confirm('确定要解除好友关系吗？')) return;
      try {
        await api.removeFriend(profile.id);
        store.closeDockChat(profile.id);
        showToast('已解除好友关系');
        if (onFriendsChanged) await onFriendsChanged();
        renderProfileView(container, { userId, onOpenChat, onProfileUpdated, onFriendsChanged });
      } catch (err) {
        showToast(escapeHtml(err.message));
      }
    });

    container.querySelector('#profile-chat-btn')?.addEventListener('click', () => {
      onOpenChat(profile.id);
    });

    const postsRoot = container.querySelector('#profile-posts-root');
    if (postsRoot && !postsRestricted) {
      bindPostListEvents(postsRoot, {
        onDeleted(postId) {
          posts = posts.filter((p) => p.id !== postId);
        },
      });
    }
  }

  draw();
}
