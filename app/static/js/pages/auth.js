/* AgentHive — login / register page. */
import { post, auth } from '../api.js';
import { icon, esc, toast, setButtonLoading } from '../ui.js';
import { navigate } from '../router.js';
import { brandHtml } from '../shell.js';

const FEATURES = [
  { ico: 'sliders', title: '可视化智能体设计', desc: '提示词、开场白、推荐问题、模型与温度，一块画布完成配置。' },
  { ico: 'book', title: '知识库与 MCP 工具', desc: '上传文档或连接 RAGFlow / Dify，再挂载标准 MCP 工具扩展能力。' },
  { ico: 'tree', title: '主管与子智能体协作', desc: '主管调度或流水线两种策略，把复杂任务拆给一支智能体团队。' },
  { ico: 'share', title: '发布、分享与复刻', desc: '一键发布到社区，生成独立分享页，任何人都能免登录体验与复刻。' },
];

export async function render(root, ctx = {}) {
  const next = ctx.next || '';
  let mode = 'login';

  root.innerHTML = `
    <div class="auth-wrap">
      <aside class="auth-side">
        <a class="auth-brand" href="#/community">
          <img src="/static/img/logo.svg" alt="AgentHive">
          <span class="brand-text"><span class="brand-name">AgentHive</span><span class="brand-sub">蜂巢智体</span></span>
        </a>
        <div class="auth-hero">
          <span class="auth-kicker">${icon('sparkles')}开源 · 中文优先 · 多智能体设计工坊</span>
          <h1>把专业经验，<br>设计成一支 <em>AI 智能体团队</em></h1>
          <p>AgentHive 让你用最简单的方式设计智能体：写好提示词，连接知识库与 MCP 工具，编排主管与子智能体，然后一键发布，让所有人都能体验你的作品。</p>
          <div class="auth-features">
            ${FEATURES.map((f) => `<div class="auth-feature">
              <div class="auth-feature-ico">${icon(f.ico)}</div>
              <div><b>${esc(f.title)}</b><span>${esc(f.desc)}</span></div>
            </div>`).join('')}
          </div>
        </div>
        <div class="auth-side-foot">
          <span>Apache-2.0 开源</span><span>·</span><span>FastAPI + SQLite</span><span>·</span><span>数据保存在你自己的服务器</span>
        </div>
      </aside>
      <main class="auth-main">
        <div class="auth-card">
          <div class="mobile-brand">${brandHtml({ href: '#/community' })}</div>
          <a class="auth-back" href="#/community">${icon('arrow-left')}返回社区广场</a>
          <div class="auth-tabs" role="tablist">
            <button type="button" role="tab" data-auth-tab="login" class="active">登录</button>
            <button type="button" role="tab" data-auth-tab="register">注册新账号</button>
          </div>
          <h2 data-auth-title>欢迎回来</h2>
          <p class="auth-sub" data-auth-sub>登录后继续设计你的智能体，或进入社区体验他人的作品。</p>
          <div data-auth-form-wrap></div>
          <div class="auth-divider">或使用演示账号一键体验</div>
          <div class="demo-box">
            <div class="demo-emoji">🐝</div>
            <div class="grow" style="min-width:0">
              <b>演示账号：demo / demo123456</b>
              <span>内置 6 个社区智能体与演示引擎，无需 API Key</span>
            </div>
            <button type="button" class="btn btn-dark btn-sm" data-demo-login>${icon('zap')}一键登录</button>
          </div>
        </div>
      </main>
    </div>`;

  const wrap = root.querySelector('[data-auth-form-wrap]');
  const titleEl = root.querySelector('[data-auth-title]');
  const subEl = root.querySelector('[data-auth-sub]');
  const demoBtn = root.querySelector('[data-demo-login]');

  function errorHtml() {
    return `<div class="banner banner-red hidden" data-auth-error style="margin-bottom:4px">${icon('alert')}<div></div></div>`;
  }

  function showError(message) {
    const box = wrap.querySelector('[data-auth-error]');
    if (!box) { toast(message, 'err'); return; }
    box.classList.remove('hidden');
    box.querySelector('div').textContent = message;
  }

  function renderForm() {
    root.querySelectorAll('[data-auth-tab]').forEach((b) => b.classList.toggle('active', b.dataset.authTab === mode));
    if (mode === 'login') {
      titleEl.textContent = '欢迎回来';
      subEl.textContent = '登录后继续设计你的智能体，或进入社区体验他人的作品。';
      wrap.innerHTML = `
        <form class="auth-form" data-auth-form novalidate>
          ${errorHtml()}
          <div class="field">
            <label class="field-label" for="login-user">用户名或邮箱</label>
            <div class="input-icon">${icon('user')}<input class="input input-lg" id="login-user" name="username" autocomplete="username" placeholder="请输入用户名或邮箱" required></div>
          </div>
          <div class="field">
            <label class="field-label" for="login-pass">密码</label>
            <div class="input-icon">${icon('lock')}<input class="input input-lg" id="login-pass" name="password" type="password" autocomplete="current-password" placeholder="请输入密码" required></div>
          </div>
          <button type="submit" class="btn btn-primary btn-lg btn-block">${icon('arrow-right')}登录</button>
        </form>`;
    } else {
      titleEl.textContent = '创建你的蜂巢账号';
      subEl.textContent = '注册后即可创建智能体、连接知识库与 MCP 工具，并发布到社区。';
      wrap.innerHTML = `
        <form class="auth-form" data-auth-form novalidate>
          ${errorHtml()}
          <div class="field">
            <label class="field-label" for="reg-user">用户名 <span class="req">*</span></label>
            <div class="input-icon">${icon('user')}<input class="input" id="reg-user" name="username" autocomplete="username" placeholder="3-24 位字母、数字或下划线" maxlength="24" required></div>
          </div>
          <div class="panel-grid" style="gap:12px">
            <div class="field">
              <label class="field-label" for="reg-name">昵称 <span class="opt">可选</span></label>
              <input class="input" id="reg-name" name="display_name" placeholder="展示给其他用户" maxlength="30">
            </div>
            <div class="field">
              <label class="field-label" for="reg-email">邮箱 <span class="opt">可选</span></label>
              <input class="input" id="reg-email" name="email" type="email" placeholder="name@example.com" maxlength="120">
            </div>
          </div>
          <div class="field">
            <label class="field-label" for="reg-pass">密码 <span class="req">*</span></label>
            <div class="input-icon">${icon('lock')}<input class="input" id="reg-pass" name="password" type="password" autocomplete="new-password" placeholder="至少 6 位字符" minlength="6" maxlength="72" required></div>
          </div>
          <button type="submit" class="btn btn-primary btn-lg btn-block">${icon('sparkles')}注册并进入 AgentHive</button>
        </form>`;
    }
    const form = wrap.querySelector('form');
    form.addEventListener('submit', onSubmit);
    const first = form.querySelector('input');
    if (first) setTimeout(() => first.focus({ preventScroll: true }), 60);
  }

  async function doLogin(identifier, password, btn) {
    if (btn) setButtonLoading(btn, true, '登录中…');
    try {
      const data = await post('/api/auth/login', { username: identifier, password }, { auth: false });
      auth.set(data.token, data.user);
      toast(`欢迎回来，${data.user.display_name || data.user.username}`, 'ok');
      navigate(next || '#/dashboard', { replace: true });
    } catch (err) {
      if (btn) setButtonLoading(btn, false);
      showError(err?.message || '登录失败，请稍后重试');
    }
  }

  async function onSubmit(e) {
    e.preventDefault();
    const form = e.currentTarget;
    const btn = form.querySelector('button[type="submit"]');
    const fd = new FormData(form);
    if (mode === 'login') {
      const username = String(fd.get('username') || '').trim();
      const password = String(fd.get('password') || '');
      if (!username || !password) { showError('请输入用户名和密码'); return; }
      await doLogin(username, password, btn);
      return;
    }
    const username = String(fd.get('username') || '').trim();
    const password = String(fd.get('password') || '');
    const display_name = String(fd.get('display_name') || '').trim();
    const email = String(fd.get('email') || '').trim();
    if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) { showError('用户名需为 3-24 位字母、数字或下划线'); return; }
    if (password.length < 6) { showError('密码至少需要 6 位字符'); return; }
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { showError('邮箱格式不正确'); return; }
    setButtonLoading(btn, true, '注册中…');
    try {
      const payload = { username, password };
      if (display_name) payload.display_name = display_name;
      if (email) payload.email = email;
      const data = await post('/api/auth/register', payload, { auth: false });
      auth.set(data.token, data.user);
      toast(`注册成功，欢迎加入 AgentHive，${data.user.display_name || username}`, 'ok');
      navigate(next || '#/dashboard', { replace: true });
    } catch (err) {
      setButtonLoading(btn, false);
      showError(err?.message || '注册失败，请稍后重试');
    }
  }

  root.querySelectorAll('[data-auth-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (mode === btn.dataset.authTab) return;
      mode = btn.dataset.authTab;
      renderForm();
    });
  });

  demoBtn.addEventListener('click', async () => {
    setButtonLoading(demoBtn, true, '正在登录…');
    await doLogin('demo', 'demo123456', demoBtn);
  });

  renderForm();
}
