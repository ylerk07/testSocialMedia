import { api, setToken } from '../api.js';
import { escapeHtml } from '../utils/dom.js';

export function renderAuthView(container, { onSuccess }) {
  let mode = 'login'; // 'login' | 'register'
  let errorMsg = '';
  let submitting = false;

  function draw() {
    container.innerHTML = `
      <div class="auth-container">
        <section class="auth-hero">
          <h1>友圈 CircleBook</h1>
          <p>与好友分享图文日常，在原生 WebSocket 驱动的 Messenger 中实时互动。</p>
          <div class="auth-tips">
            <strong>双账号实时联调指南：</strong>
            <ul>
              <li>本应用将登录令牌保存在 <code>sessionStorage</code> 中，彼此标签页完全隔离。</li>
              <li>在同一浏览器打开<strong>两个普通标签页</strong>，分别登录账号 A 与账号 B，即可并排体验好友申请、实时通知、动态点赞评论与双向私聊。</li>
              <li>如已执行 <code>npm run seed</code>，可直接点击右侧快捷体验账号登录。</li>
            </ul>
          </div>
        </section>

        <section class="card auth-card">
          <div class="auth-tabs" role="tablist">
            <button type="button" class="auth-tab ${mode === 'login' ? 'active' : ''}" data-mode="login">登录账号</button>
            <button type="button" class="auth-tab ${mode === 'register' ? 'active' : ''}" data-mode="register">注册新账号</button>
          </div>

          ${errorMsg ? `<div class="form-error">${escapeHtml(errorMsg)}</div>` : ''}

          ${
            mode === 'login'
              ? `
            <form id="auth-login-form">
              <div class="form-group">
                <label for="login-id">用户名或邮箱</label>
                <input id="login-id" name="identifier" class="form-input" type="text" placeholder="例如 alice 或 alice@example.com" required autocomplete="username" />
              </div>
              <div class="form-group">
                <label for="login-pwd">密码</label>
                <input id="login-pwd" name="password" class="form-input" type="password" placeholder="请输入密码" required autocomplete="current-password" />
              </div>
              <button type="submit" class="btn btn-primary" style="width:100%;height:42px;margin-top:4px;" ${submitting ? 'disabled' : ''}>
                ${submitting ? '登录中...' : '立即登录'}
              </button>
            </form>

            <div class="demo-quick-row">
              <span>快速填入演示账号：</span>
              <button type="button" class="btn btn-secondary btn-sm" data-demo="alice">林小夏 (alice)</button>
              <button type="button" class="btn btn-secondary btn-sm" data-demo="bob">陈默 (bob)</button>
              <button type="button" class="btn btn-secondary btn-sm" data-demo="carol">苏晴 (carol)</button>
            </div>
          `
              : `
            <form id="auth-register-form">
              <div class="form-group">
                <label for="reg-username">用户名（3~24位字母、数字或下划线）</label>
                <input id="reg-username" name="username" class="form-input" type="text" placeholder="例如 zhangsan" required />
              </div>
              <div class="form-group">
                <label for="reg-display">显示昵称</label>
                <input id="reg-display" name="displayName" class="form-input" type="text" placeholder="例如 张三" required />
              </div>
              <div class="form-group">
                <label for="reg-email">邮箱地址</label>
                <input id="reg-email" name="email" class="form-input" type="email" placeholder="name@example.com" required />
              </div>
              <div class="form-group">
                <label for="reg-pwd">密码（至少 6 位）</label>
                <input id="reg-pwd" name="password" class="form-input" type="password" placeholder="请设置安全密码" required minlength="6" />
              </div>
              <button type="submit" class="btn btn-primary" style="width:100%;height:42px;margin-top:4px;" ${submitting ? 'disabled' : ''}>
                ${submitting ? '注册中...' : '创建账号并进入'}
              </button>
            </form>
          `
          }
        </section>
      </div>
    `;

    container.querySelectorAll('.auth-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        mode = btn.dataset.mode;
        errorMsg = '';
        draw();
      });
    });

    container.querySelectorAll('[data-demo]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idInput = container.querySelector('#login-id');
        const pwdInput = container.querySelector('#login-pwd');
        if (idInput) idInput.value = btn.dataset.demo;
        if (pwdInput) pwdInput.value = 'password123';
      });
    });

    const loginForm = container.querySelector('#auth-login-form');
    if (loginForm) {
      loginForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (submitting) return;
        const fd = new FormData(loginForm);
        const identifier = String(fd.get('identifier') || '').trim();
        const password = String(fd.get('password') || '');
        submitting = true;
        errorMsg = '';
        draw();
        try {
          const data = await api.login({ identifier, password });
          setToken(data.token);
          onSuccess(data.user);
        } catch (err) {
          errorMsg = err.message || '登录失败';
          submitting = false;
          draw();
        }
      });
    }

    const regForm = container.querySelector('#auth-register-form');
    if (regForm) {
      regForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (submitting) return;
        const fd = new FormData(regForm);
        const payload = {
          username: String(fd.get('username') || '').trim(),
          displayName: String(fd.get('displayName') || '').trim(),
          email: String(fd.get('email') || '').trim(),
          password: String(fd.get('password') || ''),
        };
        submitting = true;
        errorMsg = '';
        draw();
        try {
          const data = await api.register(payload);
          setToken(data.token);
          onSuccess(data.user);
        } catch (err) {
          errorMsg = err.message || '注册失败';
          submitting = false;
          draw();
        }
      });
    }
  }

  draw();
}
