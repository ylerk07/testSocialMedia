// Native browser WebSocket client: auth handshake, exponential backoff reconnect, event dispatch

import { getToken } from './api.js';

class WsClient {
  constructor() {
    this.ws = null;
    this.shouldReconnect = false;
    this.reconnectDelay = 1000;
    this.reconnectTimer = null;
    this.handlers = new Map();
    this.statusHandler = null;
  }

  on(type, fn) {
    if (!this.handlers.has(type)) this.handlers.set(type, new Set());
    this.handlers.get(type).add(fn);
    return () => this.handlers.get(type)?.delete(fn);
  }

  onStatusChange(fn) {
    this.statusHandler = fn;
  }

  setStatus(status) {
    if (this.statusHandler) this.statusHandler(status);
  }

  connect() {
    const token = getToken();
    if (!token) return;

    this.shouldReconnect = true;
    clearTimeout(this.reconnectTimer);
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${protocol}//${location.host}/ws`;
    this.setStatus('connecting');

    const socket = new WebSocket(url);
    this.ws = socket;

    socket.addEventListener('open', () => {
      this.reconnectDelay = 1000;
      const currentToken = getToken();
      if (!currentToken) {
        socket.close();
        return;
      }
      this.send('auth', { token: currentToken });
    });

    socket.addEventListener('message', (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      const { type, payload } = msg;
      if (type === 'auth:ok') {
        this.setStatus('connected');
      }
      const set = this.handlers.get(type);
      if (set) {
        for (const fn of set) {
          try {
            fn(payload || {});
          } catch (err) {
            console.error(`[WS handler error: ${type}]`, err);
          }
        }
      }
    });

    socket.addEventListener('close', (event) => {
      if (this.ws === socket) this.ws = null;
      this.setStatus('disconnected');

      // Do not auto-reconnect on explicit auth failure codes
      if (event.code === 4002 || event.code === 4003 || event.code === 4004) {
        this.shouldReconnect = false;
        return;
      }

      if (this.shouldReconnect && getToken()) {
        const delay = this.reconnectDelay;
        this.reconnectDelay = Math.min(this.reconnectDelay * 2, 15000);
        this.reconnectTimer = setTimeout(() => this.connect(), delay);
      }
    });

    socket.addEventListener('error', () => {
      // close event will trigger reconnect
    });
  }

  disconnect() {
    this.shouldReconnect = false;
    clearTimeout(this.reconnectTimer);
    if (this.ws) {
      const s = this.ws;
      this.ws = null;
      s.close(1000, 'Client logout');
    }
    this.setStatus('disconnected');
  }

  send(type, payload = {}) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.ws.send(JSON.stringify({ type, payload }));
    return true;
  }

  sendChatMessage({ toUserId, content = '', imageUrl = '', clientTempId }) {
    return this.send('chat:send', { toUserId, content, imageUrl, clientTempId });
  }

  sendTyping(toUserId, isTyping) {
    return this.send('chat:typing', { toUserId, isTyping });
  }

  sendReadReceipt(fromUserId, upToMessageId) {
    return this.send('chat:read', { fromUserId, upToMessageId });
  }
}

export const wsClient = new WsClient();
