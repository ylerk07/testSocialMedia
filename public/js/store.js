// Lightweight centralized frontend state store with pub/sub events

class AppStore {
  constructor() {
    this.listeners = new Map();
    this.reset();
  }

  reset() {
    this.state = {
      user: null,
      wsStatus: 'disconnected', // 'connecting' | 'connected' | 'disconnected'
      friends: [],
      friendRequests: { received: [], sent: [] },
      onlineIds: new Set(),
      notifications: [],
      unreadNotificationCount: 0,
      conversations: [],
      messagesByFriend: new Map(), // friendId -> Message[]
      loadedChatFriends: new Set(),
      unreadByFriend: new Map(), // friendId -> number
      typingFrom: new Map(), // friendId -> boolean
      typingTimers: new Map(), // friendId -> timeoutId
      dockChats: [], // [{ friendId, minimized }] (max 2 open)
      activeMessengerFriendId: null,
    };
  }

  on(event, fn) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(fn);
    return () => this.listeners.get(event)?.delete(fn);
  }

  emit(event, detail) {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const fn of set) {
      try {
        fn(detail);
      } catch (err) {
        console.error(`[Store listener error for ${event}]`, err);
      }
    }
  }

  setUser(user) {
    this.state.user = user;
    this.emit('user', user);
  }

  setWsStatus(status) {
    this.state.wsStatus = status;
    this.emit('wsStatus', status);
  }

  setFriends(friends) {
    this.state.friends = friends;
    for (const f of friends) {
      if (f.online) this.state.onlineIds.add(f.id);
    }
    this.sortFriends();
    this.emit('friends', this.state.friends);
  }

  setFriendRequests(data) {
    this.state.friendRequests = data || { received: [], sent: [] };
    this.emit('friendRequests', this.state.friendRequests);
  }

  setOnlineFriends(ids) {
    this.state.onlineIds = new Set((ids || []).map(Number));
    for (const f of this.state.friends) {
      f.online = this.state.onlineIds.has(f.id);
    }
    for (const c of this.state.conversations) {
      c.friend.online = this.state.onlineIds.has(c.friend.id);
    }
    this.sortFriends();
    this.emit('presence', { onlineIds: this.state.onlineIds });
    this.emit('friends', this.state.friends);
    this.emit('conversations', this.state.conversations);
  }

  updatePresence(userId, online, lastSeenAt) {
    const id = Number(userId);
    if (online) {
      this.state.onlineIds.add(id);
    } else {
      this.state.onlineIds.delete(id);
    }
    for (const f of this.state.friends) {
      if (f.id === id) {
        f.online = Boolean(online);
        if (lastSeenAt) f.lastSeenAt = lastSeenAt;
      }
    }
    for (const c of this.state.conversations) {
      if (c.friend.id === id) {
        c.friend.online = Boolean(online);
        if (lastSeenAt) c.friend.lastSeenAt = lastSeenAt;
      }
    }
    this.sortFriends();
    this.emit('presence', { userId: id, online: Boolean(online), lastSeenAt });
    this.emit('friends', this.state.friends);
    this.emit('conversations', this.state.conversations);
  }

  sortFriends() {
    this.state.friends.sort((a, b) => {
      const oa = this.state.onlineIds.has(a.id);
      const ob = this.state.onlineIds.has(b.id);
      if (oa !== ob) return oa ? -1 : 1;
      return (a.displayName || '').localeCompare(b.displayName || '', 'zh-CN');
    });
  }

  getFriendById(friendId) {
    const id = Number(friendId);
    return (
      this.state.friends.find((f) => f.id === id) ||
      this.state.conversations.find((c) => c.friend.id === id)?.friend ||
      null
    );
  }

  setNotifications(notifications, unreadCount) {
    this.state.notifications = notifications || [];
    this.state.unreadNotificationCount = Number(unreadCount || 0);
    this.emit('notifications', this.state.notifications);
  }

  pushNotification(notification) {
    if (!notification) return;
    if (this.state.notifications.some((n) => n.id === notification.id)) return;
    this.state.notifications.unshift(notification);
    if (!notification.isRead) {
      this.state.unreadNotificationCount += 1;
    }
    this.emit('notifications', this.state.notifications);
  }

  markAllNotificationsRead() {
    for (const n of this.state.notifications) n.isRead = true;
    this.state.unreadNotificationCount = 0;
    this.emit('notifications', this.state.notifications);
  }

  markNotificationRead(id) {
    const target = this.state.notifications.find((n) => n.id === Number(id));
    if (target && !target.isRead) {
      target.isRead = true;
      this.state.unreadNotificationCount = Math.max(0, this.state.unreadNotificationCount - 1);
      this.emit('notifications', this.state.notifications);
    }
  }

  setConversations(conversations) {
    this.state.conversations = conversations || [];
    this.state.unreadByFriend.clear();
    for (const c of this.state.conversations) {
      c.friend.online = this.state.onlineIds.has(c.friend.id);
      this.state.unreadByFriend.set(c.friend.id, Number(c.unreadCount || 0));
    }
    this.emit('conversations', this.state.conversations);
  }

  getTotalUnreadMessages() {
    let total = 0;
    for (const count of this.state.unreadByFriend.values()) {
      total += Number(count || 0);
    }
    return total;
  }

  setMessages(friendId, messages) {
    const id = Number(friendId);
    this.state.messagesByFriend.set(id, [...messages]);
    this.state.loadedChatFriends.add(id);
    this.emit('messages', { friendId: id });
  }

  getMessages(friendId) {
    return this.state.messagesByFriend.get(Number(friendId)) || [];
  }

  addOptimisticMessage(friendId, tempMessage) {
    const id = Number(friendId);
    const list = this.state.messagesByFriend.get(id) || [];
    list.push(tempMessage);
    this.state.messagesByFriend.set(id, list);
    this.updateConversationPreview(id, tempMessage, false);
    this.emit('messages', { friendId: id });
  }

  confirmOptimisticMessage(clientTempId, realMessage) {
    const me = this.state.user?.id;
    const friendId = realMessage.senderId === me ? realMessage.receiverId : realMessage.senderId;
    const list = this.state.messagesByFriend.get(friendId) || [];
    const idx = clientTempId ? list.findIndex((m) => m.clientTempId === clientTempId) : -1;
    if (idx >= 0) {
      list[idx] = realMessage;
    } else if (!list.some((m) => m.id === realMessage.id)) {
      list.push(realMessage);
    }
    this.state.messagesByFriend.set(friendId, list);
    this.updateConversationPreview(friendId, realMessage, false);
    this.emit('messages', { friendId });
  }

  receiveMessage(message, { isActivelyViewing = false } = {}) {
    const me = this.state.user?.id;
    const friendId = message.senderId === me ? message.receiverId : message.senderId;
    const list = this.state.messagesByFriend.get(friendId) || [];
    if (!list.some((m) => m.id === message.id)) {
      list.push(message);
      this.state.messagesByFriend.set(friendId, list);
    }
    const isIncoming = message.senderId !== me;
    const incrementUnread = isIncoming && !isActivelyViewing;
    this.updateConversationPreview(friendId, message, incrementUnread);
    this.emit('messages', { friendId, message });
  }

  updateConversationPreview(friendId, message, incrementUnread) {
    const id = Number(friendId);
    let conv = this.state.conversations.find((c) => c.friend.id === id);
    if (!conv) {
      const friend = this.getFriendById(id);
      if (friend) {
        conv = { friend, lastMessage: message, unreadCount: 0 };
        this.state.conversations.unshift(conv);
      }
    }
    if (conv) {
      conv.lastMessage = message;
      if (incrementUnread) {
        conv.unreadCount = Number(conv.unreadCount || 0) + 1;
        this.state.unreadByFriend.set(id, conv.unreadCount);
      }
      this.state.conversations.sort((a, b) => {
        const ta = a.lastMessage?.createdAt || '';
        const tb = b.lastMessage?.createdAt || '';
        return tb.localeCompare(ta);
      });
    } else if (incrementUnread) {
      this.state.unreadByFriend.set(id, (this.state.unreadByFriend.get(id) || 0) + 1);
    }
    this.emit('conversations', this.state.conversations);
  }

  clearUnreadForFriend(friendId) {
    const id = Number(friendId);
    this.state.unreadByFriend.set(id, 0);
    const conv = this.state.conversations.find((c) => c.friend.id === id);
    if (conv) conv.unreadCount = 0;
    this.emit('conversations', this.state.conversations);
  }

  applyReadReceipt({ byUserId, fromUserId, upToMessageId, readAt }) {
    const me = this.state.user?.id;
    const friendId = Number(byUserId) === me ? Number(fromUserId) : Number(byUserId);
    const list = this.state.messagesByFriend.get(friendId);
    if (list) {
      for (const m of list) {
        if (m.id && m.id <= Number(upToMessageId) && m.receiverId === Number(byUserId) && !m.readAt) {
          m.readAt = readAt;
        }
      }
      this.emit('messages', { friendId });
    }
    if (Number(byUserId) === me) {
      this.clearUnreadForFriend(friendId);
    }
  }

  setTyping(friendId, isTyping) {
    const id = Number(friendId);
    const existingTimer = this.state.typingTimers.get(id);
    if (existingTimer) clearTimeout(existingTimer);

    if (isTyping) {
      this.state.typingFrom.set(id, true);
      const timer = setTimeout(() => {
        this.state.typingFrom.set(id, false);
        this.state.typingTimers.delete(id);
        this.emit('typing', { friendId: id, isTyping: false });
      }, 3500);
      this.state.typingTimers.set(id, timer);
    } else {
      this.state.typingFrom.set(id, false);
      this.state.typingTimers.delete(id);
    }
    this.emit('typing', { friendId: id, isTyping: Boolean(isTyping) });
  }

  openDockChat(friendId) {
    const id = Number(friendId);
    const existing = this.state.dockChats.find((d) => d.friendId === id);
    if (existing) {
      existing.minimized = false;
    } else {
      if (this.state.dockChats.length >= 2) {
        this.state.dockChats.shift();
      }
      this.state.dockChats.push({ friendId: id, minimized: false });
    }
    this.emit('dock', this.state.dockChats);
  }

  toggleDockMinimize(friendId) {
    const id = Number(friendId);
    const target = this.state.dockChats.find((d) => d.friendId === id);
    if (target) {
      target.minimized = !target.minimized;
      this.emit('dock', this.state.dockChats);
    }
  }

  closeDockChat(friendId) {
    const id = Number(friendId);
    this.state.dockChats = this.state.dockChats.filter((d) => d.friendId !== id);
    this.emit('dock', this.state.dockChats);
  }
}

export const store = new AppStore();
