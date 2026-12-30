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

export function renderPostCardHtml(post, me) {
  const isMine = post.authorId === me?.id;
  return `
    <article class="card post-card" data-post-id="${post.id}">
      <div class="post-header">
        <div class="post-author">
          <a href="#/profile/${post.authorId}">
            ${renderAvatarHtml(post.author, {
              size: 'md',
              showOnline: true,
              online: post.authorId === me?.id || store.state.onlineIds.has(post.authorId),
            })}
          </a>
          <div>
            <a href="#/profile/${post.authorId}" class="post-author-name">${escapeHtml(post.author.displayName)}</a>
            <div class="post-time">@${escapeHtml(post.author.username)} · ${escapeHtml(formatRelativeTime(post.createdAt))}</div>
          </div>
        </div>
        ${
          isMine
            ? `<button type="button" class="icon-btn" data-action="delete-post" title="删除动态">${ICONS.trash}</button>`
            : ''
        }
      </div>

      ${post.content ? `<div class="post-content">${escapeHtml(post.content)}</div>` : ''}

      ${
        post.imageUrl
          ? `<div class="post-image-wrap" data-lightbox="${escapeHtml(post.imageUrl)}">
               <img class="post-image" src="${escapeHtml(post.imageUrl)}" alt="动态配图" loading="lazy" />
             </div>`
          : ''
      }

      <div class="post-stats">
        <span class="post-like-stat">${post.likeCount > 0 ? `👍 ${post.likeCount} 人觉得赞` : '成为第一个点赞的人'}</span>
        <span class="post-comment-stat">${post.comments.length} 条评论</span>
      </div>

      <div class="post-action-bar">
        <button type="button" class="post-action-btn ${post.likedByMe ? 'liked' : ''}" data-action="toggle-like">
          ${post.likedByMe ? ICONS.heartFill : ICONS.heart}
          <span>${post.likedByMe ? '已赞' : '赞'}</span>
        </button>
        <button type="button" class="post-action-btn" data-action="focus-comment">
          ${ICONS.comment}
          <span>评论</span>
        </button>
      </div>

      <div class="post-comments">
        <div class="comment-list">
          ${post.comments.map((c) => renderCommentItemHtml(c)).join('')}
        </div>
        <form class="comment-form" data-action="submit-comment">
          ${renderAvatarHtml(me, { size: 'xs' })}
          <input type="text" name="content" class="comment-input" placeholder="写下你的评论..." maxlength="500" autocomplete="off" />
          <button type="submit" class="btn btn-primary btn-sm">发送</button>
        </form>
      </div>
    </article>
  `;
}

function renderCommentItemHtml(c) {
  return `
    <div class="comment-item" data-comment-id="${c.id}">
      <a href="#/profile/${c.authorId}">${renderAvatarHtml(c.author, { size: 'xs' })}</a>
      <div style="min-width:0;flex:1;">
        <div class="comment-bubble">
          <a href="#/profile/${c.authorId}" class="comment-author">${escapeHtml(c.author.displayName)}</a>
          <span class="comment-text">${escapeHtml(c.content)}</span>
        </div>
        <div class="comment-time">${escapeHtml(formatRelativeTime(c.createdAt))}</div>
      </div>
    </div>
  `;
}

export function bindPostListEvents(container, { onDeleted } = {}) {
  container.addEventListener('click', async (e) => {
    const lightboxEl = e.target.closest('[data-lightbox]');
    if (lightboxEl) {
      openLightbox(lightboxEl.dataset.lightbox);
      return;
    }

    const card = e.target.closest('.post-card');
    if (!card) return;
    const postId = Number(card.dataset.postId);

    const likeBtn = e.target.closest('[data-action="toggle-like"]');
    if (likeBtn) {
      likeBtn.disabled = true;
      try {
        const res = await api.toggleLike(postId);
        likeBtn.classList.toggle('liked', res.liked);
        likeBtn.innerHTML = `${res.liked ? ICONS.heartFill : ICONS.heart}<span>${res.liked ? '已赞' : '赞'}</span>`;
        const stat = card.querySelector('.post-like-stat');
        if (stat) {
          stat.textContent = res.likeCount > 0 ? `👍 ${res.likeCount} 人觉得赞` : '成为第一个点赞的人';
        }
      } catch (err) {
        showToast(escapeHtml(err.message));
      } finally {
        likeBtn.disabled = false;
      }
      return;
    }

    const focusBtn = e.target.closest('[data-action="focus-comment"]');
    if (focusBtn) {
      card.querySelector('.comment-input')?.focus();
      return;
    }

    const deleteBtn = e.target.closest('[data-action="delete-post"]');
    if (deleteBtn) {
      if (!confirm('确定要删除这条动态吗？')) return;
      try {
        await api.deletePost(postId);
        card.remove();
        showToast('动态已删除');
        if (onDeleted) onDeleted(postId);
      } catch (err) {
        showToast(escapeHtml(err.message));
      }
    }
  });

  container.addEventListener('submit', async (e) => {
    const form = e.target.closest('[data-action="submit-comment"]');
    if (!form) return;
    e.preventDefault();
    const card = form.closest('.post-card');
    const postId = Number(card?.dataset.postId);
    const input = form.querySelector('.comment-input');
    const content = input?.value.trim() || '';
    if (!content) return;

    const btn = form.querySelector('button[type="submit"]');
    if (btn) btn.disabled = true;
    try {
      const { comment } = await api.addComment(postId, content);
      input.value = '';
      const list = card.querySelector('.comment-list');
      if (list) {
        list.insertAdjacentHTML('beforeend', renderCommentItemHtml(comment));
      }
      const stat = card.querySelector('.post-comment-stat');
      if (stat && list) {
        stat.textContent = `${list.querySelectorAll('.comment-item').length} 条评论`;
      }
    } catch (err) {
      showToast(escapeHtml(err.message));
    } finally {
      if (btn) btn.disabled = false;
    }
  });
}

export async function renderFeedView(container) {
  const me = store.state.user;
  let selectedImageFile = null;
  let previewDataUrl = '';
  let emojiOpen = false;

  container.innerHTML = `
    <section class="card composer-card">
      <form id="post-composer-form">
        <div class="composer-top">
          ${renderAvatarHtml(me, { size: 'md' })}
          <textarea id="composer-textarea" class="composer-textarea" placeholder="${escapeHtml(me.displayName)}，分享一下你此刻的想法吧..." maxlength="2000"></textarea>
        </div>

        <div id="composer-preview-slot"></div>

        <div class="composer-actions">
          <div class="composer-tools">
            <label class="btn btn-secondary btn-sm" style="cursor:pointer;">
              ${ICONS.image}
              <span>添加图片</span>
              <input id="composer-image-input" type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden />
            </label>

            <div class="emoji-anchor">
              <button id="composer-emoji-btn" type="button" class="btn btn-secondary btn-sm">
                ${ICONS.smile}
                <span>表情</span>
              </button>
              <div id="composer-emoji-slot" class="hidden">${renderEmojiPickerHtml()}</div>
            </div>
          </div>

          <button id="composer-submit-btn" type="submit" class="btn btn-primary">发布动态</button>
        </div>
      </form>
    </section>

    <section id="feed-posts-root">
      <div class="card empty-state">正在加载好友动态...</div>
    </section>
  `;

  const textarea = container.querySelector('#composer-textarea');
  const imageInput = container.querySelector('#composer-image-input');
  const previewSlot = container.querySelector('#composer-preview-slot');
  const emojiBtn = container.querySelector('#composer-emoji-btn');
  const emojiSlot = container.querySelector('#composer-emoji-slot');
  const postsRoot = container.querySelector('#feed-posts-root');

  function updatePreview() {
    if (!previewDataUrl) {
      previewSlot.innerHTML = '';
      return;
    }
    previewSlot.innerHTML = `
      <div class="composer-preview">
        <img src="${previewDataUrl}" alt="待上传图片预览" />
        <button type="button" class="composer-preview-remove" title="移除图片">&times;</button>
      </div>
    `;
    previewSlot.querySelector('.composer-preview-remove')?.addEventListener('click', () => {
      selectedImageFile = null;
      previewDataUrl = '';
      imageInput.value = '';
      updatePreview();
    });
  }

  imageInput?.addEventListener('change', () => {
    const file = imageInput.files?.[0];
    if (!file) return;
    selectedImageFile = file;
    const reader = new FileReader();
    reader.onload = () => {
      previewDataUrl = String(reader.result || '');
      updatePreview();
    };
    reader.readAsDataURL(file);
  });

  emojiBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    emojiOpen = !emojiOpen;
    emojiSlot.classList.toggle('hidden', !emojiOpen);
  });

  emojiSlot?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-emoji]');
    if (!btn) return;
    const emoji = btn.dataset.emoji;
    const start = textarea.selectionStart ?? textarea.value.length;
    const end = textarea.selectionEnd ?? textarea.value.length;
    textarea.value = textarea.value.slice(0, start) + emoji + textarea.value.slice(end);
    textarea.focus();
    textarea.selectionStart = textarea.selectionEnd = start + emoji.length;
    emojiOpen = false;
    emojiSlot.classList.add('hidden');
  });

  async function loadFeed() {
    try {
      const { posts } = await api.getFeed();
      if (!posts.length) {
        postsRoot.innerHTML = `
          <div class="card empty-state">
            <h3>动态流还是空的</h3>
            <p>发一条图文动态，或者去 <a href="#/friends" style="color:var(--brand);font-weight:600;">添加好友</a> 看看他们的近况吧！</p>
          </div>
        `;
        return;
      }
      postsRoot.innerHTML = posts.map((p) => renderPostCardHtml(p, store.state.user)).join('');
    } catch (err) {
      postsRoot.innerHTML = `<div class="card empty-state">加载动态失败：${escapeHtml(err.message)}</div>`;
    }
  }

  container.querySelector('#post-composer-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const content = textarea.value.trim();
    if (!content && !selectedImageFile) {
      showToast('请输入文字或选择一张图片');
      return;
    }
    const submitBtn = container.querySelector('#composer-submit-btn');
    submitBtn.disabled = true;
    submitBtn.textContent = '发布中...';
    try {
      const { post } = await api.createPost({ content, imageFile: selectedImageFile });
      textarea.value = '';
      selectedImageFile = null;
      previewDataUrl = '';
      imageInput.value = '';
      updatePreview();
      const empty = postsRoot.querySelector('.empty-state');
      if (empty) postsRoot.innerHTML = '';
      postsRoot.insertAdjacentHTML('afterbegin', renderPostCardHtml(post, store.state.user));
      showToast('动态已发布');
    } catch (err) {
      showToast(escapeHtml(err.message));
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = '发布动态';
    }
  });

  bindPostListEvents(postsRoot);
  await loadFeed();
}
