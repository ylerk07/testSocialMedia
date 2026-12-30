import { api, clearToken, getToken, onUnauthorized } from './api.js';
import { store } from './store.js';
import { wsClient } from './wsClient.js';
import {
  escapeHtml,
  initLightbox,
  renderNotificationText,
  showToast,
} from './utils/dom.js';
import { initTheme } from './utils/theme.js';
import { renderAuthView } from './views/authView.js';
import { renderChrome } from './views/topbar.js';
import { renderFeedView } from './views/feedView.js';
import { renderFriendsView } from './views/friendsView.js';
import { renderProfileView } from './views/profileView.js';
import {
  drawConversationList,
  renderMessengerView,
  unmountMessengerView,
  updateMessengerMessagesDom,
  updateMessengerPresenceDom,
  updateMessengerTypingDom,
} from './views/messengerView.js';
import {
  markChatReadIfNeeded,
  renderChatDock,
  setDockHidden,
  updateDockMessagesDom,
  updateDockTypingDom,
} from './views/chatDock.js';

let currentRouteName = 'feed';
let wsEventsBound = false;
let storeListenersBound = false;

const authRoot = document.getElementById('auth-root');
const appShell = document.getElementById('app-shell');
const mainGrid = document.getElementById('main-grid');
const viewRoot = document.getElementById('view-root');

function parseHashRoute() {
  const raw = (location.hash || '#/feed').replace(/^#/, '');
  const [pathPart, queryPart] = raw.split('?');
  const segments = pathPart.split('/').filter(Boolean);
  const params = new URLSearchParams(queryPart || '');
  const head = segments[0] || 'feed';
  return { head, arg: segments[1] || null, params };
}

function isActivelyViewingChat(friendId) {
  const id = Number(friendId);
  if (currentRouteName === 'messenger' && store.state.activeMessengerFriendId === id) {
    return true;
  }
  const dock = store.state.dockChats.find((d) => d.friendId === id && !d.minimized);
  return Boolean(dock && currentRouteName !== 'messenger');
}

function openFriendChat(friendId) {
  const id = Number(friendId);
  if (currentRouteName === 'messenger') {
    location.hash = `#/messenger/${id}`;
    return;
  }
  store.openDockChat(id);
}

async function refreshSocialState() {
  try {
    const [friendsRes, reqRes, notifRes, convRes] = await Promise.all([
      api.getFriends(),
      api.getFriendRequests(),
      api.getNotifications(),
      api.getConversations(),
    ]);
    store.setFriends(friendsRes.friends || []);
    store.setFriendRequests(reqRes);
    store.setNotifications(notifRes.notifications || [], notifRes.unreadCount || 0);
    store.setConversations(convRes.conversations || []);
  } catch (err) {
    console.error('[refreshSocialState error]', err);
  }
}

function refreshChrome() {
  renderChrome({
    currentRoute: currentRouteName,
    onLogout: handleLogout,
    onOpenChat: openFriendChat,
  });
}

function bindStoreListeners() {
  if (storeListenersBound) return;
  storeListenersBound = true;

  store.on('user', refreshChrome);
  store.on('wsStatus', refreshChrome);
  store.on('friends', () => {
    refreshChrome();
    renderChatDock();
  });
  store.on('friendRequests', refreshChrome);
  store.on('notifications', refreshChrome);
  store.on('conversations', () => {
    refreshChrome();
    if (currentRouteName === 'messenger') drawConversationList();
  });
  store.on('dock', renderChatDock);

  store.on('messages', ({ friendId }) => {
    updateDockMessagesDom(friendId);
    if (currentRouteName === 'messenger') {
      updateMessengerMessagesDom(friendId);
      drawConversationList();
    }
  });

  store.on('typing', ({ friendId }) => {
    updateDockTypingDom(friendId);
    if (currentRouteName === 'messenger') {
      updateMessengerTypingDom(friendId);
    }
  });

  store.on('presence', ({ userId }) => {
    if (userId) {
      if (currentRouteName === 'messenger') updateMessengerPresenceDom(userId);
      renderChatDock();
    }
  });
}

function bindWsListeners() {
  if (wsEventsBound) return;
  wsEventsBound = true;

  wsClient.onStatusChange((status) => {
    store.setWsStatus(status);
  });

  wsClient.on('auth:ok', ({ onlineFriendIds }) => {
    store.setOnlineFriends(onlineFriendIds || []);
  });

  wsClient.on('presence:update', ({ userId, online, lastSeenAt, removed }) => {
    if (removed) {
      store.closeDockChat(userId);
      refreshSocialState();
      return;
    }
    store.updatePresence(userId, online, lastSeenAt);
  });

  wsClient.on('chat:ack', ({ clientTempId, message }) => {
    store.confirmOptimisticMessage(clientTempId, message);
  });

  wsClient.on('chat:new', ({ message }) => {
    const me = store.state.user;
    if (!me || !message) return;
    const isIncoming = message.senderId !== me.id;
    const friendId = isIncoming ? message.senderId : message.receiverId;
    const active = isActivelyViewingChat(friendId);

    store.receiveMessage(message, { isActivelyViewing: active });

    if (isIncoming && active) {
      markChatReadIfNeeded(friendId);
    } else if (isIncoming) {
      const friend = store.getFriendById(friendId);
      const name = escapeHtml(friend?.displayName || '好友');
      const snippet = escapeHtml(message.content ? message.content.slice(0, 36) : '[图片]');
      showToast(`💬 <strong>${name}</strong>：${snippet}`, {
        onClick: () => openFriendChat(friendId),
      });
    }
  });

  wsClient.on('chat:typing', ({ fromUserId, isTyping }) => {
    store.setTyping(fromUserId, isTyping);
  });

  wsClient.on('chat:read_receipt', (receipt) => {
    store.applyReadReceipt(receipt);
  });

  wsClient.on('notify:new', ({ notification }) => {
    if (!notification) return;
    store.pushNotification(notification);

    showToast(`🔔 ${renderNotificationText(notification)}`, {
      onClick: () => {
        store.markNotificationRead(notification.id);
        api.markNotificationRead(notification.id).catch(() => {});
        if (notification.type === 'friend_request') {
          location.hash = '#/friends';
        } else if (notification.type === 'friend_accepted') {
          location.hash = `#/profile/${notification.actorId}`;
        } else {
          location.hash = '#/feed';
        }
      },
    });

    if (notification.type === 'friend_request') {
      api.getFriendRequests().then((data) => store.setFriendRequests(data)).catch(() => {});
    } else if (notification.type === 'friend_accepted') {
      refreshSocialState();
    }
  });

  wsClient.on('error', ({ code, message }) => {
    if (message) showToast(escapeHtml(message));
    if (code === 'TOKEN_EXPIRED' || code === 'AUTH_FAILED') {
      handleLogout();
    }
  });
}

async function renderCurrentRoute() {
  if (!store.state.user) return;
  const { head, arg, params } = parseHashRoute();

  unmountMessengerView();

  const isMessenger = head === 'messenger';
  currentRouteName = ['feed', 'friends', 'messenger', 'profile'].includes(head) ? head : 'feed';
  mainGrid.classList.toggle('messenger-mode', isMessenger);
  setDockHidden(isMessenger);
  refreshChrome();

  if (currentRouteName === 'feed') {
    await renderFeedView(viewRoot);
  } else if (currentRouteName === 'friends') {
    await renderFriendsView(viewRoot, {
      query: params.get('q') || '',
      onOpenChat: openFriendChat,
      onFriendsChanged: refreshSocialState,
    });
  } else if (currentRouteName === 'profile') {
    const uid = Number(arg) || store.state.user.id;
    await renderProfileView(viewRoot, {
      userId: uid,
      onOpenChat: openFriendChat,
      onProfileUpdated: refreshChrome,
      onFriendsChanged: refreshSocialState,
    });
  } else if (currentRouteName === 'messenger') {
    await renderMessengerView(viewRoot, {
      initialFriendId: arg ? Number(arg) : null,
    });
  }
}

async function enterApp(user) {
  store.reset();
  store.setUser(user);

  authRoot.classList.add('hidden');
  authRoot.innerHTML = '';
  appShell.classList.remove('hidden');

  bindStoreListeners();
  bindWsListeners();

  await refreshSocialState();
  wsClient.connect();
  renderChatDock();

  if (!location.hash || location.hash === '#/' || location.hash === '#') {
    location.hash = '#/feed';
  }
  await renderCurrentRoute();
}

function showAuth() {
  wsClient.disconnect();
  store.reset();
  appShell.classList.add('hidden');
  authRoot.classList.remove('hidden');
  renderAuthView(authRoot, {
    onSuccess: (user) => enterApp(user),
  });
}

function handleLogout() {
  clearToken();
  showAuth();
}

async function bootstrap() {
  initTheme();
  initLightbox();

  onUnauthorized(() => {
    clearToken();
    showAuth();
  });

  window.addEventListener('hashchange', () => {
    if (store.state.user) {
      renderCurrentRoute();
    }
  });

  const token = getToken();
  if (!token) {
    showAuth();
    return;
  }

  try {
    const { user } = await api.me();
    await enterApp(user);
  } catch {
    clearToken();
    showAuth();
  }
}

bootstrap();
