import { api } from '../api.js';
import { store } from '../store.js';
import { wsClient } from '../wsClient.js';
import {
  escapeHtml,
  formatClockTime,
  formatRelativeTime,
  ICONS,
  openLightbox,
  renderAvatarHtml,
  renderEmojiPickerHtml,
  showToast,
} from '../utils/dom.js';

// Typing debounce timers per friendId
const localTypingTimers = new Map();
const localTypingActive = new Map();

export async function ensureChatLoaded(friendId) {
  const id = Number(friendId);
  if (store.state.loadedChatFriends.has(id)) return;
  try {
    const data = await api.getMessages(id);
    store.setMessages(id, data.messages || []);
  } catch (err) {
    showToast(escapeHtml(err.message));
  }
}

export function markChatReadIfNeeded(friendId) {
  const id = Number(friendId);
  const me = store.state.user?.id;
  if (!me) return;
  const messages = store.getMessages(id);
  let maxIncomingUnreadId = 0;
  for (const m of messages) {
    if (m.senderId === id && m.receiverId === me && !m.readAt && m.id) {
      if (m.id > maxIncomingUnreadId) maxIncomingUnreadId = m.id;
    }
  }
  if (maxIncomingUnreadId > 0) {
    wsClient.sendReadReceipt(id, maxIncomingUnreadId);
    store.clearUnreadForFriend(id);
    // Mark locally as read immediately so repeated focus doesn't spam
    const now = new Date().toISOString();
    for (const m of messages) {
      if (m.senderId === id && m.receiverId === me && m.id && m.id <= maxIncomingUnreadId && !m.readAt) {
        m.readAt = now;
      }
    }
  } else if ((store.state.unreadByFriend.get(id) || 0) > 0) {
    store.clearUnreadForFriend(id);
  }
}

export function triggerTyping(friendId, active = true) {
  const id = Number(friendId);
  if (!active) {
    clearTimeout(localTypingTimers.get(id));
    localTypingTimers.delete(id);
    if (localTypingActive.get(id)) {
      localTypingActive.set(id, false);
      wsClient.sendTyping(id, false);
    }
    return;
  }

  if (!localTypingActive.get(id)) {
    localTypingActive.set(id, true);
    wsClient.sendTyping(id, true);
  }
  clearTimeout(localTypingTimers.get(id));
  localTypingTimers.set(
    id,
    setTimeout(() => {
      localTypingActive.set(id, false);
      wsClient.sendTyping(id, false);
    }, 2200)
  );
}

export async function sendChatToFriend(friendId, { content = '', imageFile = null } = {}) {
  const id = Number(friendId);
  const me = store.state.user;
  if (!me) return false;

  const trimmed = content.trim();
  let imageUrl = '';
  if (imageFile) {
    const uploaded = await api.uploadChatImage(imageFile);
    imageUrl = uploaded.imageUrl;
  }

  if (!trimmed && !imageUrl) return false;

  triggerTyping(id, false);

  const clientTempId = `tmp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const optimistic = {
    id: null,
    clientTempId,
    senderId: me.id,
    receiverId: id,
    content: trimmed,
    imageUrl,
    readAt: null,
    createdAt: new Date().toISOString(),
    pending: true,
  };

  store.addOptimisticMessage(id, optimistic);

  const sent = wsClient.sendChatMessage({
    toUserId: id,
    content: trimmed,
    imageUrl,
    clientTempId,
  });

  if (!sent) {
    showToast('实时连接已断开，请稍后重试');
    return false;
  }
  return true;
}

export function renderMessagesHtml(friendId) {
  const me = store.state.user;
  const messages = store.getMessages(friendId);
  if (!messages.length) {
    return `<div class="empty-state" style="padding:28px 12px;font-size:13.5px;">打个招呼，开启实时对话吧 👋</div>`;
  }

  // Find the last outgoing message that has been read
  let lastReadMyMsgId = null;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (m.senderId === me?.id && m.readAt && m.id) {
      lastReadMyMsgId = m.id;
      break;
    }
  }

  return messages
    .map((m) => {
      const mine = m.senderId === me?.id;
      const showRead = mine && m.id && m.id === lastReadMyMsgId;
      return `
        <div class="msg-row ${mine ? 'mine' : 'theirs'}">
          ${m.content ? `<div class="msg-bubble">${escapeHtml(m.content)}</div>` : ''}
          ${
            m.imageUrl
              ? `<img class="msg-image" src="${escapeHtml(m.imageUrl)}" alt="聊天图片" data-lightbox="${escapeHtml(m.imageUrl)}" loading="lazy" />`
              : ''
          }
          <div class="msg-meta">
            <span>${m.pending ? '发送中...' : escapeHtml(formatClockTime(m.createdAt))}</span>
            ${showRead ? '<span style="color:var(--brand);font-weight:600;">✓✓ 已读</span>' : ''}
          </div>
        </div>
      `;
    })
    .join('');
}

export function renderTypingHtml(friendId) {
  if (!store.state.typingFrom.get(Number(friendId))) return '';
  return `
    <span class="typing-dots"><span></span><span></span><span></span></span>
    <span>对方正在输入...</span>
  `;
}

// Floating Bottom-Right Chat Dock
let dockHiddenForMessenger = false;

export function setDockHidden(hidden) {
  dockHiddenForMessenger = Boolean(hidden);
  const root = document.getElementById('chat-dock-root');
  if (root) root.classList.toggle('hidden', dockHiddenForMessenger);
}

export function renderChatDock() {
  const root = document.getElementById('chat-dock-root');
  if (!root) return;
  root.classList.toggle('hidden', dockHiddenForMessenger);

  const openList = store.state.dockChats;
  if (!openList.length) {
    root.innerHTML = '';
    return;
  }

  // Keep existing input drafts before re-rendering structure if needed
  const drafts = new Map();
  root.querySelectorAll('.dock-window').forEach((win) => {
    const fid = Number(win.dataset.friendId);
    const input = win.querySelector('.chat-input');
    if (input) drafts.set(fid, input.value);
  });

  root.innerHTML = openList
    .map(({ friendId, minimized }) => {
      const friend = store.getFriendById(friendId);
      if (!friend) return '';
      const online = store.state.onlineIds.has(friendId);
      const unread = store.state.unreadByFriend.get(friendId) || 0;
      const draft = drafts.get(friendId) || '';

      return `
        <section class="dock-window ${minimized ? 'minimized' : ''}" data-friend-id="${friendId}">
          <header class="dock-header" data-dock-toggle="${friendId}">
            <div class="dock-header-user">
              ${renderAvatarHtml(friend, { size: 'sm', showOnline: true, online })}
              <div style="min-width:0;">
                <div class="dock-title">${escapeHtml(friend.displayName)}</div>
                <div class="dock-sub">${online ? '当前在线' : escapeHtml(formatRelativeTime(friend.lastSeenAt))}</div>
              </div>
            </div>
            <div class="dock-controls">
              ${unread > 0 && minimized ? `<span class="badge-count">${unread}</span>` : ''}
              <a href="#/messenger/${friendId}" class="dock-ctrl-btn" title="在 Messenger 全屏打开" data-stop-toggle>⤢</a>
              <button type="button" class="dock-ctrl-btn" data-dock-min="${friendId}" title="${minimized ? '展开' : '最小化'}">${minimized ? '▲' : '—'}</button>
              <button type="button" class="dock-ctrl-btn" data-dock-close="${friendId}" title="关闭">&times;</button>
            </div>
          </header>

          ${
            minimized
              ? ''
              : `
            <div class="dock-body">
              <div class="dock-messages" data-dock-messages="${friendId}">
                ${renderMessagesHtml(friendId)}
              </div>
              <div class="typing-bar" data-dock-typing="${friendId}">
                ${renderTypingHtml(friendId)}
              </div>
              <form class="dock-composer" data-dock-form="${friendId}">
                <label class="dock-ctrl-btn" title="发送图片" style="cursor:pointer;">
                  ${ICONS.image}
                  <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden data-dock-file="${friendId}" />
                </label>
                <div class="emoji-anchor">
                  <button type="button" class="dock-ctrl-btn" data-dock-emoji-btn="${friendId}" title="表情">${ICONS.smile}</button>
                  <div class="hidden" data-dock-emoji-slot="${friendId}">${renderEmojiPickerHtml()}</div>
                </div>
                <input type="text" class="chat-input" placeholder="输入消息..." value="${escapeHtml(draft)}" autocomplete="off" data-dock-input="${friendId}" />
                <button type="submit" class="dock-ctrl-btn" style="color:var(--brand);" title="发送">${ICONS.send}</button>
              </form>
            </div>
          `
          }
        </section>
      `;
    })
    .join('');

  bindDockEvents(root);

  // Scroll each expanded dock to bottom and mark read
  for (const { friendId, minimized } of openList) {
    if (!minimized) {
      const box = root.querySelector(`[data-dock-messages="${friendId}"]`);
      if (box) box.scrollTop = box.scrollHeight;
      ensureChatLoaded(friendId).then(() => {
        updateDockMessagesDom(friendId);
        markChatReadIfNeeded(friendId);
      });
    }
  }
}

export function updateDockMessagesDom(friendId) {
  const root = document.getElementById('chat-dock-root');
  if (!root) return;
  const box = root.querySelector(`[data-dock-messages="${friendId}"]`);
  if (box) {
    box.innerHTML = renderMessagesHtml(friendId);
    box.scrollTop = box.scrollHeight;
  }
}

export function updateDockTypingDom(friendId) {
  const root = document.getElementById('chat-dock-root');
  if (!root) return;
  const bar = root.querySelector(`[data-dock-typing="${friendId}"]`);
  if (bar) {
    bar.innerHTML = renderTypingHtml(friendId);
  }
}

function bindDockEvents(root) {
  root.querySelectorAll('[data-lightbox]').forEach((img) => {
    img.addEventListener('click', () => openLightbox(img.dataset.lightbox));
  });

  root.querySelectorAll('[data-dock-toggle]').forEach((hdr) => {
    hdr.addEventListener('click', (e) => {
      if (e.target.closest('[data-stop-toggle], [data-dock-close], [data-dock-min]')) return;
      store.toggleDockMinimize(Number(hdr.dataset.dockToggle));
    });
  });

  root.querySelectorAll('[data-dock-min]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      store.toggleDockMinimize(Number(btn.dataset.dockMin));
    });
  });

  root.querySelectorAll('[data-dock-close]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      store.closeDockChat(Number(btn.dataset.dockClose));
    });
  });

  root.querySelectorAll('[data-dock-input]').forEach((input) => {
    const fid = Number(input.dataset.dockInput);
    input.addEventListener('input', () => {
      triggerTyping(fid, input.value.trim().length > 0);
    });
    input.addEventListener('focus', () => {
      markChatReadIfNeeded(fid);
    });
  });

  root.querySelectorAll('[data-dock-form]').forEach((form) => {
    const fid = Number(form.dataset.dockForm);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = form.querySelector(`[data-dock-input="${fid}"]`);
      const text = input?.value || '';
      if (!text.trim()) return;
      input.value = '';
      try {
        await sendChatToFriend(fid, { content: text });
      } catch (err) {
        showToast(escapeHtml(err.message));
      }
    });
  });

  root.querySelectorAll('[data-dock-file]').forEach((fileInput) => {
    const fid = Number(fileInput.dataset.dockFile);
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (!file) return;
      try {
        await sendChatToFriend(fid, { imageFile: file });
      } catch (err) {
        showToast(escapeHtml(err.message));
      }
    });
  });

  root.querySelectorAll('[data-dock-emoji-btn]').forEach((btn) => {
    const fid = Number(btn.dataset.dockEmojiBtn);
    const slot = root.querySelector(`[data-dock-emoji-slot="${fid}"]`);
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      slot?.classList.toggle('hidden');
    });
    slot?.addEventListener('click', (e) => {
      const emojiBtn = e.target.closest('[data-emoji]');
      if (!emojiBtn) return;
      const input = root.querySelector(`[data-dock-input="${fid}"]`);
      if (input) {
        input.value += emojiBtn.dataset.emoji;
        input.focus();
      }
      slot.classList.add('hidden');
    });
  });
}
