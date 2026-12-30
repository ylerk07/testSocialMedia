import { api } from '../api.js';
import { store } from '../store.js';
import {
  escapeHtml,
  formatRelativeTime,
  ICONS,
  renderAvatarHtml,
  renderNotificationText,
} from '../utils/dom.js';
import { getTheme, toggleTheme } from '../utils/theme.js';

let notifDropdownOpen = false;
let outsideClickBound = false;

export function renderChrome({ currentRoute, onLogout, onOpenChat }) {
  const me = store.state.user;
  if (!me) return;

  renderTopbar({ currentRoute, onLogout });
  renderLeftSidebar({ currentRoute });
  renderRightSidebar({ onOpenChat });

  if (!outsideClickBound) {
    outsideClickBound = true;
    document.addEventListener('click', (e) => {
      if (notifDropdownOpen && !e.target.closest('#notif-anchor')) {
        notifDropdownOpen = false;
        const dd = document.getElementById('notif-dropdown');
        if (dd) dd.classList.add('hidden');
      }
    });
  }
}

function renderTopbar({ currentRoute, onLogout }) {
  const root = document.getElementById('topbar-root');
  if (!root) return;
  const me = store.state.user;
  const theme = getTheme();
  const pendingReqCount = store.state.friendRequests.received?.length || 0;
  const unreadNotif = store.state.unreadNotificationCount || 0;
  const unreadMsg = store.getTotalUnreadMessages();
  const wsStatus = store.state.wsStatus;
  const wsLabel =
    wsStatus === 'connected' ? '实时在线' : wsStatus === 'connecting' ? '连接中' : '已断开';

  root.innerHTML = `
    <div class="topbar-left">
      <a href="#/feed" class="brand-link" title="返回首页动态">
        <span class="brand-badge">C</span>
        <span class="brand-text">友圈</span>
      </a>
      <form id="global-search-form" class="topbar-search">
        <span class="topbar-search-icon">${ICONS.search}</span>
        <input id="global-search-input" type="search" placeholder="搜索用户或好友..." autocomplete="off" />
      </form>
    </div>

    <nav class="topbar-center" aria-label="主导航">
      <a href="#/feed" class="nav-tab ${currentRoute === 'feed' ? 'active' : ''}" title="动态流">
        ${ICONS.home}
        <span class="nav-label">动态</span>
      </a>
      <a href="#/friends" class="nav-tab ${currentRoute === 'friends' ? 'active' : ''}" title="好友与申请">
        ${ICONS.friends}
        <span class="nav-label">好友</span>
        ${pendingReqCount > 0 ? `<span class="badge-count">${pendingReqCount}</span>` : ''}
      </a>
      <a href="#/messenger" class="nav-tab ${currentRoute === 'messenger' ? 'active' : ''}" title="Messenger 私聊">
        ${ICONS.chat}
        <span class="nav-label">私聊</span>
        ${unreadMsg > 0 ? `<span class="badge-count">${unreadMsg}</span>` : ''}
      </a>
    </nav>

    <div class="topbar-right">
      <span class="ws-pill" title="WebSocket 实时通道状态">
        <span class="ws-dot ${wsStatus}"></span>
        <span class="brand-text">${wsLabel}</span>
      </span>

      <a href="#/profile/${me.id}" class="icon-btn" title="我的个人主页" style="width:auto;padding:2px 10px 2px 3px;border-radius:999px;gap:7px;">
        ${renderAvatarHtml(me, { size: 'sm' })}
        <span class="brand-text" style="font-size:13.5px;font-weight:600;max-width:96px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(me.displayName)}</span>
      </a>

      <div id="notif-anchor" class="dropdown-anchor">
        <button id="notif-toggle-btn" type="button" class="icon-btn ${notifDropdownOpen ? 'active' : ''}" title="实时通知">
          ${ICONS.bell}
          ${unreadNotif > 0 ? `<span class="badge-count badge-floating">${unreadNotif > 99 ? '99+' : unreadNotif}</span>` : ''}
        </button>
        <div id="notif-dropdown" class="notif-dropdown ${notifDropdownOpen ? '' : 'hidden'}">
          <div class="notif-header">
            <h3>通知</h3>
            ${
              unreadNotif > 0
                ? `<button id="notif-read-all-btn" type="button" class="btn btn-secondary btn-sm">全部已读</button>`
                : `<span class="muted" style="font-size:12.5px;">暂无未读</span>`
            }
          </div>
          <div class="notif-list">
            ${
              store.state.notifications.length === 0
                ? `<div class="empty-state" style="padding:26px 16px;">还没有任何通知</div>`
                : store.state.notifications
                    .map(
                      (n) => `
                  <div class="notif-item ${n.isRead ? '' : 'unread'}" data-notif-id="${n.id}" data-notif-type="${escapeHtml(n.type)}" data-actor-id="${n.actorId}">
                    ${renderAvatarHtml(n.actor, { size: 'sm' })}
                    <div class="notif-body">
                      <div>${renderNotificationText(n)}</div>
                      <div class="notif-time">${escapeHtml(formatRelativeTime(n.createdAt))}</div>
                    </div>
                    ${n.isRead ? '' : '<span class="notif-dot"></span>'}
                  </div>
                `
                    )
                    .join('')
            }
          </div>
        </div>
      </div>

      <button id="theme-toggle-btn" type="button" class="icon-btn" title="切换浅色 / 深色主题">
        ${theme === 'dark' ? ICONS.sun : ICONS.moon}
      </button>

      <button id="logout-btn" type="button" class="icon-btn" title="退出当前标签页登录">
        ${ICONS.logout}
      </button>
    </div>
  `;

  root.querySelector('#global-search-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const q = root.querySelector('#global-search-input')?.value.trim() || '';
    location.hash = q ? `#/friends?q=${encodeURIComponent(q)}` : '#/friends';
  });

  root.querySelector('#notif-toggle-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    notifDropdownOpen = !notifDropdownOpen;
    root.querySelector('#notif-dropdown')?.classList.toggle('hidden', !notifDropdownOpen);
    root.querySelector('#notif-toggle-btn')?.classList.toggle('active', notifDropdownOpen);
  });

  root.querySelector('#notif-read-all-btn')?.addEventListener('click', async (e) => {
    e.stopPropagation();
    try {
      await api.markAllNotificationsRead();
      store.markAllNotificationsRead();
    } catch {
      // ignore
    }
  });

  root.querySelectorAll('.notif-item').forEach((item) => {
    item.addEventListener('click', async () => {
      const id = Number(item.dataset.notifId);
      const type = item.dataset.notifType;
      const actorId = Number(item.dataset.actorId);
      notifDropdownOpen = false;
      store.markNotificationRead(id);
      api.markNotificationRead(id).catch(() => {});

      if (type === 'friend_request') {
        location.hash = '#/friends';
      } else if (type === 'friend_accepted') {
        location.hash = `#/profile/${actorId}`;
      } else {
        location.hash = '#/feed';
      }
    });
  });

  root.querySelector('#theme-toggle-btn')?.addEventListener('click', () => {
    toggleTheme();
    renderTopbar({ currentRoute, onLogout });
  });

  root.querySelector('#logout-btn')?.addEventListener('click', () => {
    onLogout();
  });
}

function renderLeftSidebar({ currentRoute }) {
  const root = document.getElementById('left-sidebar');
  if (!root) return;
  const me = store.state.user;
  const pendingReqCount = store.state.friendRequests.received?.length || 0;
  const unreadMsg = store.getTotalUnreadMessages();

  root.innerHTML = `
    <div class="sidebar-section">
      <a href="#/profile/${me.id}" class="sidebar-nav-item ${currentRoute === 'profile' ? 'active' : ''}">
        ${renderAvatarHtml(me, { size: 'sm', showOnline: true, online: store.state.wsStatus === 'connected' })}
        <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(me.displayName)}</span>
      </a>
      <a href="#/feed" class="sidebar-nav-item ${currentRoute === 'feed' ? 'active' : ''}">
        ${ICONS.home}
        <span>好友动态流</span>
      </a>
      <a href="#/friends" class="sidebar-nav-item ${currentRoute === 'friends' ? 'active' : ''}">
        ${ICONS.friends}
        <span>好友与申请</span>
        ${pendingReqCount > 0 ? `<span class="badge-count" style="margin-left:auto;">${pendingReqCount}</span>` : ''}
      </a>
      <a href="#/messenger" class="sidebar-nav-item ${currentRoute === 'messenger' ? 'active' : ''}">
        ${ICONS.chat}
        <span>Messenger 聊天</span>
        ${unreadMsg > 0 ? `<span class="badge-count" style="margin-left:auto;">${unreadMsg}</span>` : ''}
      </a>
      <a href="#/profile/${me.id}" class="sidebar-nav-item">
        ${ICONS.user}
        <span>我的主页</span>
      </a>
    </div>

    <div class="card sidebar-tip-card">
      <div style="font-weight:700;color:var(--text-primary);margin-bottom:4px;">严格双向好友模式</div>
      <div>只有互相成为好友后，才能在首页看到对方的图文动态，并在右侧联系人或 Messenger 中发起实时私聊。</div>
    </div>
  `;
}

export function renderRightSidebar({ onOpenChat }) {
  const root = document.getElementById('right-sidebar');
  if (!root) return;
  const friends = store.state.friends || [];
  const onlineCount = friends.filter((f) => store.state.onlineIds.has(f.id)).length;

  root.innerHTML = `
    <div class="sidebar-heading">
      <span>联系人 (${onlineCount}/${friends.length} 在线)</span>
      <a href="#/friends" style="color:var(--brand);font-weight:600;">管理</a>
    </div>
    ${
      friends.length === 0
        ? `
      <div class="card sidebar-tip-card" style="text-align:center;">
        <div style="margin-bottom:8px;">还没有好友</div>
        <a href="#/friends" class="btn btn-primary btn-sm">去搜索添加好友</a>
      </div>
    `
        : friends
            .map((f) => {
              const online = store.state.onlineIds.has(f.id);
              const unread = store.state.unreadByFriend.get(f.id) || 0;
              return `
                <div class="contact-item" data-friend-id="${f.id}" title="点击打开悬浮聊天窗">
                  ${renderAvatarHtml(f, { size: 'sm', showOnline: true, online })}
                  <div class="contact-meta">
                    <div class="contact-name">${escapeHtml(f.displayName)}</div>
                    <div class="contact-sub">${online ? '当前在线' : `上次活跃 ${escapeHtml(formatRelativeTime(f.lastSeenAt))}`}</div>
                  </div>
                  ${unread > 0 ? `<span class="badge-count">${unread}</span>` : ''}
                </div>
              `;
            })
            .join('')
    }
  `;

  root.querySelectorAll('.contact-item').forEach((el) => {
    el.addEventListener('click', () => {
      const fid = Number(el.dataset.friendId);
      onOpenChat(fid);
    });
  });
}
