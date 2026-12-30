import { api } from '../api.js';
import { store } from '../store.js';
import {
  escapeHtml,
  formatRelativeTime,
  ICONS,
  openLightbox,
  renderAvatarHtml,
  renderEmojiPickerHtml,
  showToast,
} from '../utils/dom.js';
import {
  ensureChatLoaded,
  markChatReadIfNeeded,
  renderMessagesHtml,
  renderTypingHtml,
  sendChatToFriend,
  triggerTyping,
} from './chatDock.js';

let messengerContainer = null;

export async function renderMessengerView(container, { initialFriendId = null } = {}) {
  messengerContainer = container;

  try {
    const data = await api.getConversations();
    store.setConversations(data.conversations || []);
  } catch (err) {
    showToast(escapeHtml(err.message));
  }

  let activeId = initialFriendId ? Number(initialFriendId) : store.state.activeMessengerFriendId;
  const convs = store.state.conversations;
  if (!activeId || !convs.some((c) => c.friend.id === activeId)) {
    activeId = convs[0]?.friend.id || null;
  }
  store.state.activeMessengerFriendId = activeId;

  container.innerHTML = `
    <div class="messenger-layout">
      <aside class="messenger-sidebar">
        <div class="messenger-sidebar-header">
          <h2>Messenger 聊天</h2>
        </div>
        <div id="messenger-conv-list" class="conversation-list"></div>
      </aside>

      <section id="messenger-main-pane" class="messenger-main"></section>
    </div>
  `;

  drawConversationList();
  await selectConversation(activeId);
}

export function drawConversationList() {
  if (!messengerContainer) return;
  const listEl = messengerContainer.querySelector('#messenger-conv-list');
  if (!listEl) return;

  const convs = store.state.conversations || [];
  const activeId = store.state.activeMessengerFriendId;

  if (!convs.length) {
    listEl.innerHTML = `
      <div class="empty-state" style="padding:28px 14px;">
        <p>还没有可私聊的好友</p>
        <a href="#/friends" class="btn btn-primary btn-sm">去添加好友</a>
      </div>
    `;
    return;
  }

  listEl.innerHTML = convs
    .map((c) => {
      const f = c.friend;
      const online = store.state.onlineIds.has(f.id);
      const unread = store.state.unreadByFriend.get(f.id) || 0;
      const last = c.lastMessage;
      const preview = last
        ? last.content
          ? last.content
          : last.imageUrl
            ? '[图片]'
            : ''
        : '点击开始对话';

      return `
        <div class="conversation-item ${f.id === activeId ? 'active' : ''}" data-conv-friend="${f.id}">
          ${renderAvatarHtml(f, { size: 'md', showOnline: true, online })}
          <div class="conversation-body">
            <div class="conversation-top">
              <span class="conversation-name">${escapeHtml(f.displayName)}</span>
              <span class="conversation-time">${last ? escapeHtml(formatRelativeTime(last.createdAt)) : ''}</span>
            </div>
            <div class="conversation-preview">
              <span class="conversation-preview-text">${escapeHtml(preview)}</span>
              ${unread > 0 ? `<span class="badge-count">${unread}</span>` : ''}
            </div>
          </div>
        </div>
      `;
    })
    .join('');

  listEl.querySelectorAll('[data-conv-friend]').forEach((item) => {
    item.addEventListener('click', () => {
      const fid = Number(item.dataset.convFriend);
      selectConversation(fid);
    });
  });
}

async function selectConversation(friendId) {
  if (!messengerContainer) return;
  const pane = messengerContainer.querySelector('#messenger-main-pane');
  if (!pane) return;

  store.state.activeMessengerFriendId = friendId ? Number(friendId) : null;
  drawConversationList();

  if (!friendId) {
    pane.innerHTML = `
      <div class="empty-state" style="margin:auto;">
        <h3>选择一位好友开始实时私聊</h3>
        <p>所有消息均通过原生 WebSocket 实时送达，并支持图片、Emoji、输入提示与已读回执。</p>
      </div>
    `;
    return;
  }

  const friend = store.getFriendById(friendId);
  if (!friend) {
    pane.innerHTML = `<div class="empty-state" style="margin:auto;">未找到该好友会话</div>`;
    return;
  }

  const online = store.state.onlineIds.has(friend.id);

  pane.innerHTML = `
    <header class="chat-header">
      <div class="chat-header-user">
        <a href="#/profile/${friend.id}">${renderAvatarHtml(friend, { size: 'md', showOnline: true, online })}</a>
        <div>
          <a href="#/profile/${friend.id}" style="font-weight:700;font-size:15.5px;display:block;">${escapeHtml(friend.displayName)}</a>
          <div id="messenger-peer-status" class="muted" style="font-size:12.5px;">
            ${online ? '🟢 当前在线' : `上次活跃 ${escapeHtml(formatRelativeTime(friend.lastSeenAt))}`}
          </div>
        </div>
      </div>
      <a href="#/profile/${friend.id}" class="btn btn-secondary btn-sm">查看主页</a>
    </header>

    <div id="messenger-messages" class="chat-messages">
      <div class="empty-state">正在加载历史记录...</div>
    </div>

    <div id="messenger-typing" class="typing-bar">${renderTypingHtml(friend.id)}</div>

    <form id="messenger-form" class="chat-composer">
      <label class="icon-btn" title="发送图片" style="cursor:pointer;">
        ${ICONS.image}
        <input id="messenger-file-input" type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden />
      </label>

      <div class="emoji-anchor">
        <button id="messenger-emoji-btn" type="button" class="icon-btn" title="选择表情">${ICONS.smile}</button>
        <div id="messenger-emoji-slot" class="hidden">${renderEmojiPickerHtml()}</div>
      </div>

      <input id="messenger-input" type="text" class="chat-input" placeholder="给 ${escapeHtml(friend.displayName)} 发消息..." autocomplete="off" />
      <button type="submit" class="btn btn-primary">${ICONS.send}<span>发送</span></button>
    </form>
  `;

  const input = pane.querySelector('#messenger-input');
  const fileInput = pane.querySelector('#messenger-file-input');
  const emojiBtn = pane.querySelector('#messenger-emoji-btn');
  const emojiSlot = pane.querySelector('#messenger-emoji-slot');

  pane.querySelector('#messenger-messages')?.addEventListener('click', (e) => {
    const img = e.target.closest('[data-lightbox]');
    if (img) openLightbox(img.dataset.lightbox);
  });

  input?.addEventListener('input', () => {
    triggerTyping(friend.id, input.value.trim().length > 0);
  });

  input?.addEventListener('focus', () => {
    markChatReadIfNeeded(friend.id);
  });

  pane.querySelector('#messenger-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = input?.value || '';
    if (!text.trim()) return;
    input.value = '';
    try {
      await sendChatToFriend(friend.id, { content: text });
    } catch (err) {
      showToast(escapeHtml(err.message));
    }
  });

  fileInput?.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    try {
      await sendChatToFriend(friend.id, { imageFile: file });
    } catch (err) {
      showToast(escapeHtml(err.message));
    }
  });

  emojiBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    emojiSlot?.classList.toggle('hidden');
  });

  emojiSlot?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-emoji]');
    if (!btn) return;
    if (input) {
      input.value += btn.dataset.emoji;
      input.focus();
    }
    emojiSlot.classList.add('hidden');
  });

  await ensureChatLoaded(friend.id);
  updateMessengerMessagesDom(friend.id);
  markChatReadIfNeeded(friend.id);
}

export function updateMessengerMessagesDom(friendId) {
  if (!messengerContainer) return;
  if (store.state.activeMessengerFriendId !== Number(friendId)) return;
  const box = messengerContainer.querySelector('#messenger-messages');
  if (box) {
    box.innerHTML = renderMessagesHtml(friendId);
    box.scrollTop = box.scrollHeight;
  }
}

export function updateMessengerTypingDom(friendId) {
  if (!messengerContainer) return;
  if (store.state.activeMessengerFriendId !== Number(friendId)) return;
  const bar = messengerContainer.querySelector('#messenger-typing');
  if (bar) {
    bar.innerHTML = renderTypingHtml(friendId);
  }
}

export function updateMessengerPresenceDom(friendId) {
  if (!messengerContainer) return;
  drawConversationList();
  if (store.state.activeMessengerFriendId !== Number(friendId)) return;
  const friend = store.getFriendById(friendId);
  const el = messengerContainer.querySelector('#messenger-peer-status');
  if (el && friend) {
    const online = store.state.onlineIds.has(Number(friendId));
    el.textContent = online ? '🟢 当前在线' : `上次活跃 ${formatRelativeTime(friend.lastSeenAt)}`;
  }
}

export function unmountMessengerView() {
  messengerContainer = null;
}
