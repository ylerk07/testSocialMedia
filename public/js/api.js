// Fetch wrapper that automatically attaches Bearer Token from sessionStorage
// Using sessionStorage allows opening 2 tabs in the same browser with Account A and Account B!

const TOKEN_KEY = 'circlebook_session_token';

export function getToken() {
  return sessionStorage.getItem(TOKEN_KEY) || '';
}

export function setToken(token) {
  if (token) {
    sessionStorage.setItem(TOKEN_KEY, token);
  } else {
    sessionStorage.removeItem(TOKEN_KEY);
  }
}

export function clearToken() {
  sessionStorage.removeItem(TOKEN_KEY);
}

let unauthorizedHandler = null;
export function onUnauthorized(cb) {
  unauthorizedHandler = cb;
}

export async function apiRequest(path, { method = 'GET', body = null, isFormData = false } = {}) {
  const headers = {};
  const token = getToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (body && !isFormData) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(path, {
    method,
    headers,
    body: body ? (isFormData ? body : JSON.stringify(body)) : undefined,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && unauthorizedHandler && !path.startsWith('/api/auth/login')) {
      unauthorizedHandler();
    }
    const err = new Error(data.error || `请求失败 (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export const api = {
  // Auth
  register: (payload) => apiRequest('/api/auth/register', { method: 'POST', body: payload }),
  login: (payload) => apiRequest('/api/auth/login', { method: 'POST', body: payload }),
  me: () => apiRequest('/api/auth/me'),

  // Users
  searchUsers: (q = '') => apiRequest(`/api/users/search?q=${encodeURIComponent(q)}`),
  getUserProfile: (id) => apiRequest(`/api/users/${id}`),
  getUserPosts: (id) => apiRequest(`/api/users/${id}/posts`),
  updateProfile: (payload) => apiRequest('/api/users/me', { method: 'PATCH', body: payload }),
  uploadAvatar: (file) => {
    const fd = new FormData();
    fd.append('file', file);
    return apiRequest('/api/users/me/avatar', { method: 'POST', body: fd, isFormData: true });
  },
  uploadCover: (file) => {
    const fd = new FormData();
    fd.append('file', file);
    return apiRequest('/api/users/me/cover', { method: 'POST', body: fd, isFormData: true });
  },

  // Friends
  getFriends: () => apiRequest('/api/friends'),
  getFriendRequests: () => apiRequest('/api/friends/requests'),
  sendFriendRequest: (targetUserId) =>
    apiRequest('/api/friends/request', { method: 'POST', body: { targetUserId } }),
  acceptFriendRequest: (id) => apiRequest(`/api/friends/requests/${id}/accept`, { method: 'POST' }),
  rejectFriendRequest: (id) => apiRequest(`/api/friends/requests/${id}/reject`, { method: 'POST' }),
  removeFriend: (friendId) => apiRequest(`/api/friends/${friendId}`, { method: 'DELETE' }),

  // Posts
  getFeed: () => apiRequest('/api/posts/feed'),
  createPost: ({ content, imageFile }) => {
    if (imageFile) {
      const fd = new FormData();
      fd.append('content', content || '');
      fd.append('image', imageFile);
      return apiRequest('/api/posts', { method: 'POST', body: fd, isFormData: true });
    }
    return apiRequest('/api/posts', { method: 'POST', body: { content } });
  },
  deletePost: (id) => apiRequest(`/api/posts/${id}`, { method: 'DELETE' }),
  toggleLike: (id) => apiRequest(`/api/posts/${id}/like`, { method: 'POST' }),
  addComment: (id, content) =>
    apiRequest(`/api/posts/${id}/comments`, { method: 'POST', body: { content } }),

  // Messages
  getConversations: () => apiRequest('/api/messages/conversations'),
  getMessages: (friendId) => apiRequest(`/api/messages/${friendId}`),
  uploadChatImage: (file) => {
    const fd = new FormData();
    fd.append('file', file);
    return apiRequest('/api/messages/upload', { method: 'POST', body: fd, isFormData: true });
  },

  // Notifications
  getNotifications: () => apiRequest('/api/notifications'),
  markAllNotificationsRead: () => apiRequest('/api/notifications/read-all', { method: 'POST' }),
  markNotificationRead: (id) => apiRequest(`/api/notifications/${id}/read`, { method: 'POST' }),
};
