import { api } from '../api.js';
import { store } from '../store.js';
import {
  escapeHtml,
  formatRelativeTime,
  renderAvatarHtml,
  showToast,
} from '../utils/dom.js';

export async function renderFriendsView(container, { query = '', onOpenChat, onFriendsChanged }) {
  let currentQuery = query;
  let searchResults = [];

  container.innerHTML = `
    <section class="card friends-section">
      <h2 class="section-title">发现用户 & 添加好友</h2>
      <form id="friend-search-form" class="search-bar-row">
        <input id="friend-search-input" class="form-input" type="search" placeholder="输入用户名或昵称搜索..." value="${escapeHtml(currentQuery)}" />
        <button type="submit" class="btn btn-primary">搜索</button>
      </form>
      <div id="friend-search-results" class="user-grid">
        <div class="muted">正在搜索用户...</div>
      </div>
    </section>

    <section id="friend-requests-section" class="card friends-section"></section>

    <section id="my-friends-section" class="card friends-section"></section>
  `;

  const searchInput = container.querySelector('#friend-search-input');
  const resultsEl = container.querySelector('#friend-search-results');
  const requestsEl = container.querySelector('#friend-requests-section');
  const myFriendsEl = container.querySelector('#my-friends-section');

  async function refreshAll() {
    const [searchData, reqData, friendsData] = await Promise.all([
      api.searchUsers(currentQuery),
      api.getFriendRequests(),
      api.getFriends(),
    ]);
    searchResults = searchData.users || [];
    store.setFriendRequests(reqData);
    store.setFriends(friendsData.friends || []);
    drawSearchResults();
    drawRequests();
    drawMyFriends();
  }

  function renderUserActionButtons(u) {
    if (u.relationship === 'accepted') {
      return `
        <button type="button" class="btn btn-primary btn-sm" data-chat-user="${u.id}">发消息</button>
        <a href="#/profile/${u.id}" class="btn btn-secondary btn-sm">主页</a>
      `;
    }
    if (u.relationship === 'pending_sent') {
      return `<button type="button" class="btn btn-secondary btn-sm" disabled>已发送申请</button>`;
    }
    if (u.relationship === 'pending_received') {
      return `
        <button type="button" class="btn btn-primary btn-sm" data-accept-id="${u.friendshipId}">同意</button>
        <button type="button" class="btn btn-secondary btn-sm" data-reject-id="${u.friendshipId}">拒绝</button>
      `;
    }
    return `<button type="button" class="btn btn-primary btn-sm" data-add-user="${u.id}">加为好友</button>`;
  }

  function drawSearchResults() {
    if (!searchResults.length) {
      resultsEl.innerHTML = `<div class="muted">没有找到匹配的用户</div>`;
      return;
    }
    resultsEl.innerHTML = searchResults
      .map(
        (u) => `
        <div class="user-card">
          <div class="user-card-head">
            <a href="#/profile/${u.id}">${renderAvatarHtml(u, { size: 'md', showOnline: true, online: u.online })}</a>
            <div class="user-card-info">
              <a href="#/profile/${u.id}" class="user-card-name">${escapeHtml(u.displayName)}</a>
              <div class="user-card-sub">@${escapeHtml(u.username)}</div>
            </div>
          </div>
          <div class="user-card-bio">${escapeHtml(u.bio || '这个人很神秘，什么都没写')}</div>
          <div class="user-card-actions">${renderUserActionButtons(u)}</div>
        </div>
      `
      )
      .join('');
  }

  function drawRequests() {
    const received = store.state.friendRequests.received || [];
    const sent = store.state.friendRequests.sent || [];
    requestsEl.innerHTML = `
      <h2 class="section-title">收到的好友申请 (${received.length})</h2>
      ${
        received.length === 0
          ? `<div class="muted" style="margin-bottom:14px;">目前没有待处理的好友申请</div>`
          : `<div class="user-grid" style="margin-bottom:18px;">
              ${received
                .map(
                  (r) => `
                <div class="user-card">
                  <div class="user-card-head">
                    <a href="#/profile/${r.user.id}">${renderAvatarHtml(r.user, { size: 'md' })}</a>
                    <div class="user-card-info">
                      <a href="#/profile/${r.user.id}" class="user-card-name">${escapeHtml(r.user.displayName)}</a>
                      <div class="user-card-sub">${escapeHtml(formatRelativeTime(r.requestedAt))}申请</div>
                    </div>
                  </div>
                  <div class="user-card-actions">
                    <button type="button" class="btn btn-primary btn-sm" data-accept-id="${r.id}">同意</button>
                    <button type="button" class="btn btn-secondary btn-sm" data-reject-id="${r.id}">拒绝</button>
                  </div>
                </div>
              `
                )
                .join('')}
             </div>`
      }

      ${
        sent.length > 0
          ? `
        <h3 style="margin:0 0 10px;font-size:14.5px;color:var(--text-secondary);">我发出的申请 (${sent.length})</h3>
        <div class="user-grid">
          ${sent
            .map(
              (r) => `
            <div class="user-card">
              <div class="user-card-head">
                <a href="#/profile/${r.user.id}">${renderAvatarHtml(r.user, { size: 'sm' })}</a>
                <div class="user-card-info">
                  <a href="#/profile/${r.user.id}" class="user-card-name">${escapeHtml(r.user.displayName)}</a>
                  <div class="user-card-sub">等待对方通过 · ${escapeHtml(formatRelativeTime(r.requestedAt))}</div>
                </div>
              </div>
            </div>
          `
            )
            .join('')}
        </div>
      `
          : ''
      }
    `;
  }

  function drawMyFriends() {
    const friends = store.state.friends || [];
    myFriendsEl.innerHTML = `
      <h2 class="section-title">我的好友 (${friends.length})</h2>
      ${
        friends.length === 0
          ? `<div class="muted">还没有好友，试试在上方搜索并发送好友申请吧！</div>`
          : `<div class="user-grid">
              ${friends
                .map((f) => {
                  const online = store.state.onlineIds.has(f.id);
                  return `
                    <div class="user-card">
                      <div class="user-card-head">
                        <a href="#/profile/${f.id}">${renderAvatarHtml(f, { size: 'md', showOnline: true, online })}</a>
                        <div class="user-card-info">
                          <a href="#/profile/${f.id}" class="user-card-name">${escapeHtml(f.displayName)}</a>
                          <div class="user-card-sub">${online ? '🟢 在线' : `上次活跃 ${escapeHtml(formatRelativeTime(f.lastSeenAt))}`}</div>
                        </div>
                      </div>
                      <div class="user-card-actions">
                        <button type="button" class="btn btn-primary btn-sm" data-chat-user="${f.id}">私聊</button>
                        <button type="button" class="btn btn-danger btn-sm" data-remove-friend="${f.id}">解除</button>
                      </div>
                    </div>
                  `;
                })
                .join('')}
             </div>`
      }
    `;
  }

  container.querySelector('#friend-search-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    currentQuery = searchInput.value.trim();
    try {
      const data = await api.searchUsers(currentQuery);
      searchResults = data.users || [];
      drawSearchResults();
    } catch (err) {
      showToast(escapeHtml(err.message));
    }
  });

  container.addEventListener('click', async (e) => {
    const addBtn = e.target.closest('[data-add-user]');
    if (addBtn) {
      addBtn.disabled = true;
      try {
        await api.sendFriendRequest(Number(addBtn.dataset.addUser));
        showToast('好友申请已发送，对方将收到实时提醒');
        await refreshAll();
      } catch (err) {
        showToast(escapeHtml(err.message));
        addBtn.disabled = false;
      }
      return;
    }

    const acceptBtn = e.target.closest('[data-accept-id]');
    if (acceptBtn) {
      acceptBtn.disabled = true;
      try {
        await api.acceptFriendRequest(Number(acceptBtn.dataset.acceptId));
        showToast('已通过好友申请！现在可以互看动态并实时聊天');
        await refreshAll();
        if (onFriendsChanged) onFriendsChanged();
      } catch (err) {
        showToast(escapeHtml(err.message));
        acceptBtn.disabled = false;
      }
      return;
    }

    const rejectBtn = e.target.closest('[data-reject-id]');
    if (rejectBtn) {
      rejectBtn.disabled = true;
      try {
        await api.rejectFriendRequest(Number(rejectBtn.dataset.rejectId));
        showToast('已拒绝该好友申请');
        await refreshAll();
      } catch (err) {
        showToast(escapeHtml(err.message));
        rejectBtn.disabled = false;
      }
      return;
    }

    const removeBtn = e.target.closest('[data-remove-friend]');
    if (removeBtn) {
      if (!confirm('确定要解除与该用户的好友关系吗？解除后将无法互看动态和发消息。')) return;
      try {
        const fid = Number(removeBtn.dataset.removeFriend);
        await api.removeFriend(fid);
        store.closeDockChat(fid);
        showToast('已解除好友关系');
        await refreshAll();
        if (onFriendsChanged) onFriendsChanged();
      } catch (err) {
        showToast(escapeHtml(err.message));
      }
      return;
    }

    const chatBtn = e.target.closest('[data-chat-user]');
    if (chatBtn) {
      onOpenChat(Number(chatBtn.dataset.chatUser));
    }
  });

  try {
    await refreshAll();
  } catch (err) {
    resultsEl.innerHTML = `<div class="muted">加载失败：${escapeHtml(err.message)}</div>`;
  }
}
