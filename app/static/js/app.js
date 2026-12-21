/* AgentHive — application shell, hash router and session lifecycle. */
import { auth, get, onUnauthorized } from './api.js';
import { icon, esc, toast, openModal, confirmDialog, setButtonLoading, loadingBlock, avatarHtml } from './ui.js';
import { parseHash, navigate, registerTopbar, registerRerender } from './router.js';
import { setLeaveGuard, clearLeaveGuard, leaveGuardMessage, hasLeaveGuard, loginUrl } from './session.js';
import { topbarHtml, brandHtml, pubNavHtml, pubActionsHtml, pubFooterHtml } from './shell.js';

import * as authPage from './pages/auth.js';
import * as dashboardPage from './pages/dashboard.js';
import * as agentsPage from './pages/agents.js';
import * as studioPage from './pages/studio.js';
import * as chatPage from './pages/chat.js';
import * as knowledgePage from './pages/knowledge.js';
import * as mcpPage from './pages/mcp.js';
import * as modelsPage from './pages/models.js';
import * as communityPage from './pages/community.js';
import * as agentPublicPage from './pages/agent-public.js';
import * as guidePage from './pages/guide.js';

const APP = document.getElementById('app');

let shellType = null; // 'app' | 'pub' | 'auth'
let shellUserId = null;
let pageRoot = null;
let currentCleanup = null;
let currentHash = '#/';
let pendingTopbar = null;
let routeSeq = 0;

/* ============================== topbar ============================== */
registerTopbar((html) => {
  pendingTopbar = html || '';
  const el = document.getElementById('topbar');
  if (el) el.innerHTML = pendingTopbar;
});

registerRerender(() => { runRoute(); });

/* ============================== sidebar ============================== */
function sidebarNavHtml(active) {
  const item = (key, label, hash, ico, extra = '') => `
    <a class="nav-item ${active === key ? 'active' : ''}" href="${hash}">
      ${icon(ico)}<span>${label}</span>${extra}
    </a>`;
  return `
    <div class="side-cta">
      <a class="btn btn-primary" href="#/studio/new">${icon('plus')}创建智能体</a>
    </div>
    <nav class="side-nav" aria-label="侧边导航">
      ${item('dashboard', '工作台', '#/dashboard', 'dashboard')}
      ${item('agents', '我的智能体', '#/agents', 'bot')}
      <div class="nav-label">能力中心</div>
      ${item('knowledge', '知识库', '#/knowledge', 'book')}
      ${item('mcp', 'MCP 工具', '#/mcp', 'plug')}
      ${item('models', '模型配置', '#/models', 'key')}
      <div class="nav-label">探索</div>
      ${item('community', '社区广场', '#/community', 'store', `<span class="nav-ext">${icon('external')}</span>`)}
      ${item('guide', '使用指南', '#/guide', 'compass')}
    </nav>
    <div class="side-foot" data-side-user></div>`;
}

function sideUserHtml() {
  const user = auth.user || { display_name: '未登录', username: '', avatar: '🙂' };
  return `<button type="button" class="side-user" data-user-menu aria-haspopup="menu">
      ${avatarHtml(user)}
      <span class="grow" style="min-width:0">
        <span class="side-user-name ellipsis" style="display:block">${esc(user.display_name || user.username)}</span>
        <span class="side-user-handle ellipsis" style="display:block">@${esc(user.username || '')}</span>
      </span>
      <span class="more">${icon('more')}</span>
    </button>`;
}

function buildAppShell(active) {
  const user = auth.user || {};
  APP.innerHTML = `
    <div class="shell">
      <aside class="sidebar" id="sidebar">
        <a class="sidebar-brand" href="#/dashboard">
          <img src="/static/img/logo.svg" alt="AgentHive">
          <span class="brand-text"><span class="brand-name">AgentHive</span><span class="brand-sub">蜂巢智体</span></span>
        </a>
        ${sidebarNavHtml(active)}
      </aside>
      <div class="sidebar-mask" id="sidebar-mask"></div>
      <div class="main">
        <header class="topbar" id="topbar"></header>
        <div id="page-root"></div>
      </div>
    </div>`;
  const foot = APP.querySelector('[data-side-user]');
  if (foot) foot.innerHTML = sideUserHtml();
  pageRoot = APP.querySelector('#page-root');
  shellType = 'app';
  shellUserId = user.id || null;
}

function refreshSideUser() {
  const foot = APP.querySelector('[data-side-user]');
  if (foot) foot.innerHTML = sideUserHtml();
}

function buildPubShell(active) {
  APP.innerHTML = `
    <div class="pub-shell">
      <header class="pub-nav">${pubNavHtml(active)}</header>
      <main class="pub-main" id="page-root"></main>
      <footer class="pub-footer">${pubFooterHtml()}</footer>
    </div>`;
  const actions = APP.querySelector('[data-pub-actions]');
  if (actions) actions.innerHTML = pubActionsHtml(active);
  pageRoot = APP.querySelector('#page-root');
  shellType = 'pub';
  shellUserId = auth.user?.id || null;
}

function syncPubActions(active) {
  const actions = APP.querySelector('[data-pub-actions]');
  if (actions) actions.innerHTML = pubActionsHtml(active);
  APP.querySelectorAll('.pub-link').forEach((link) => {
    const href = link.getAttribute('href') || '';
    link.classList.toggle('active', (active === 'community' && href === '#/community') || (active === 'guide' && href === '#/guide'));
  });
}

/* ============================== floating menus ============================== */
function closeFloatingMenus() {
  document.querySelectorAll('.menu[data-floating]').forEach((el) => el.remove());
}

function openUserMenu(anchor) {
  closeFloatingMenus();
  const user = auth.user || {};
  const menu = document.createElement('div');
  menu.className = 'menu';
  menu.dataset.floating = '1';
  menu.setAttribute('role', 'menu');
  menu.innerHTML = `
    <div class="menu-user-head">
      ${avatarHtml(user)}
      <div style="min-width:0">
        <div class="strong ellipsis">${esc(user.display_name || user.username || '用户')}</div>
        <div class="tiny muted ellipsis">@${esc(user.username || '')}${user.bio ? ` · ${esc(user.bio.slice(0, 18))}` : ''}</div>
      </div>
    </div>
    <button type="button" class="menu-item" data-menu-action="profile">${icon('user')}个人资料</button>
    <a class="menu-item" href="#/dashboard" data-menu-action="dashboard">${icon('dashboard')}工作台</a>
    <a class="menu-item" href="#/agents" data-menu-action="agents">${icon('bot')}我的智能体</a>
    <a class="menu-item" href="#/guide" data-menu-action="guide">${icon('compass')}使用指南</a>
    <div class="menu-sep"></div>
    <button type="button" class="menu-item danger" data-menu-action="logout">${icon('logout')}退出登录</button>`;
  document.body.appendChild(menu);
  const rect = anchor.getBoundingClientRect();
  const mw = menu.offsetWidth;
  const mh = menu.offsetHeight;
  let left = rect.left;
  if (left + mw > window.innerWidth - 10) left = window.innerWidth - mw - 10;
  left = Math.max(8, left);
  let top = rect.top + window.scrollY - mh - 8;
  if (top < window.scrollY + 8) top = rect.bottom + window.scrollY + 8;
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
}

/* ============================== profile modal ============================== */
const AVATAR_CHOICES = ['🐝', '🦊', '🌿', '🌾', '⛰️', '🌊', '🌻', '🛶', '🙂', '😺', '🐼', '🦉', '🚀', '✨', '🧠', '🎯'];

function openProfileModal() {
  if (!auth.isLoggedIn()) return;
  const user = auth.user || {};
  const body = document.createElement('div');
  body.className = 'stack';
  body.innerHTML = `
    <div class="field">
      <label class="field-label">昵称</label>
      <input class="input" data-profile="display_name" maxlength="30" value="${esc(user.display_name || '')}" placeholder="展示给其他用户的名称">
    </div>
    <div class="field">
      <label class="field-label">头像</label>
      <div class="emoji-picker" data-avatar-picker>
        ${AVATAR_CHOICES.map((e) => `<button type="button" class="emoji-opt ${e === (user.avatar || '🙂') ? 'active' : ''}" data-avatar-opt="${e}">${e}</button>`).join('')}
      </div>
      <div class="emoji-custom">
        <input class="input" data-profile="avatar" maxlength="8" value="${esc(user.avatar || '🙂')}" aria-label="自定义头像 emoji" placeholder="🙂">
        <span class="small muted">也可以直接输入任意 emoji 作为头像</span>
      </div>
    </div>
    <div class="field">
      <label class="field-label">个性签名 <span class="opt">可选</span></label>
      <textarea class="textarea" data-profile="bio" maxlength="300" rows="3" placeholder="介绍一下你自己，例如你擅长设计哪类智能体">${esc(user.bio || '')}</textarea>
    </div>
    <div class="field">
      <label class="field-label">账号</label>
      <div class="small muted">用户名 <span class="mono">@${esc(user.username || '')}</span> 用于登录，暂不支持修改。</div>
    </div>`;

  const foot = document.createElement('div');
  foot.className = 'row';
  foot.style.gap = '9px';
  foot.innerHTML = `<button type="button" class="btn btn-outline" data-act="cancel">取消</button>
    <button type="button" class="btn btn-primary" data-act="save">${icon('save')}保存修改</button>`;

  const modal = openModal({ title: '个人资料', iconName: 'user', body, foot, size: 'md' });
  const avatarInput = body.querySelector('[data-profile="avatar"]');
  const picker = body.querySelector('[data-avatar-picker]');
  const syncActive = () => picker.querySelectorAll('.emoji-opt').forEach((b) => b.classList.toggle('active', b.dataset.avatarOpt === avatarInput.value.trim()));
  picker.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-avatar-opt]');
    if (!btn) return;
    avatarInput.value = btn.dataset.avatarOpt;
    syncActive();
  });
  avatarInput.addEventListener('input', syncActive);
  foot.querySelector('[data-act="cancel"]').addEventListener('click', () => modal.close());
  foot.querySelector('[data-act="save"]').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const display_name = body.querySelector('[data-profile="display_name"]').value.trim();
    if (!display_name) {
      toast('昵称不能为空', 'err');
      return;
    }
    setButtonLoading(btn, true, '保存中…');
    try {
      const resp = await fetch('/api/auth/me', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth.token}` },
        body: JSON.stringify({ display_name, avatar: avatarInput.value.trim() || '🙂', bio: body.querySelector('[data-profile="bio"]').value.trim() }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.detail || '保存失败');
      auth.setUser(data.user);
      refreshSideUser();
      toast('个人资料已更新', 'ok');
      modal.close();
      // Re-render the current page so greetings and comment avatars refresh.
      runRoute({ keepScroll: true });
    } catch (err) {
      setButtonLoading(btn, false);
      toast(err.message || '保存失败，请重试', 'err');
    }
  });
}

/* ============================== auth events ============================== */
function logout() {
  closeFloatingMenus();
  auth.clear();
  toast('已退出登录', 'info');
  if (shellType === 'app') navigate('#/community', { replace: true });
  else runRoute();
}

function handleUnauthorized() {
  if (!auth.isLoggedIn()) return;
  auth.clear();
  toast('登录已过期，请重新登录', 'err');
  const next = location.hash && !location.hash.startsWith('#/login') ? location.hash : '#/dashboard';
  navigate(loginUrl(next), { replace: true });
}

/* ============================== global events ============================== */
function bindGlobalEvents() {
  document.addEventListener('click', (e) => {
    const menuBtn = e.target.closest('[data-sidebar-open]');
    if (menuBtn) {
      const sb = document.getElementById('sidebar');
      const mask = document.getElementById('sidebar-mask');
      if (sb) sb.classList.toggle('open');
      if (mask) mask.classList.toggle('show');
      return;
    }
    if (e.target.id === 'sidebar-mask') {
      document.getElementById('sidebar')?.classList.remove('open');
      e.target.classList.remove('show');
      return;
    }
    const userBtn = e.target.closest('[data-user-menu]');
    if (userBtn) {
      e.stopPropagation();
      if (document.querySelector('.menu[data-floating]')) { closeFloatingMenus(); return; }
      openUserMenu(userBtn);
      return;
    }
    const actionEl = e.target.closest('[data-menu-action]');
    if (actionEl) {
      const action = actionEl.dataset.menuAction;
      closeFloatingMenus();
      if (action === 'logout') { e.preventDefault(); logout(); return; }
      if (action === 'profile') { e.preventDefault(); openProfileModal(); return; }
      // Links navigate themselves; close the mobile sidebar.
      document.getElementById('sidebar')?.classList.remove('open');
      document.getElementById('sidebar-mask')?.classList.remove('show');
      return;
    }
    if (e.target.closest('.nav-item')) {
      document.getElementById('sidebar')?.classList.remove('open');
      document.getElementById('sidebar-mask')?.classList.remove('show');
    }
    if (!e.target.closest('.menu[data-floating]')) closeFloatingMenus();
  });

  window.addEventListener('hashchange', onHashChange);
  window.addEventListener('beforeunload', (e) => {
    if (hasLeaveGuard()) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
}

let handlingHash = false;
async function onHashChange() {
  const target = location.hash || '#/';
  const msg = leaveGuardMessage();
  if (msg) {
    // Revert the URL first, ask for confirmation, then continue navigating.
    history.replaceState(null, '', currentHash);
    if (handlingHash) return;
    handlingHash = true;
    try {
      const ok = await confirmDialog({
        title: '放弃未保存的修改？',
        message: msg,
        confirmText: '离开此页',
        cancelText: '继续编辑',
        danger: true,
      });
      if (ok) {
        clearLeaveGuard();
        navigate(target);
      }
    } finally {
      handlingHash = false;
    }
    return;
  }
  runRoute();
}

/* ============================== routing ============================== */
function parseRoute() {
  const { path, query } = parseHash();
  const segs = path.split('/').filter(Boolean).map((s) => decodeURIComponent(s));
  return { path, query, segs };
}

function pageTitle(text) {
  document.title = text ? `${text} · AgentHive 蜂巢智体` : 'AgentHive · 蜂巢智体 — 多智能体设计工坊';
}

async function runRoute({ keepScroll = false } = {}) {
  const seq = ++routeSeq;
  closeFloatingMenus();
  const { path, query, segs } = parseRoute();
  currentHash = location.hash ? `#${location.hash.replace(/^#/, '')}` : '#/';
  const logged = auth.isLoggedIn();
  const first = segs[0] || '';

  const finish = async (module, ctx, { shell, active, title, topbar }) => {
    if (seq !== routeSeq) return;
    if (currentCleanup) {
      try { currentCleanup(); } catch (err) { console.error(err); }
      currentCleanup = null;
    }
    clearLeaveGuard();
    pendingTopbar = topbar ?? null;

    if (shell === 'app') {
      if (shellType !== 'app' || shellUserId !== (auth.user?.id || null)) buildAppShell(active);
      const top = document.getElementById('topbar');
      if (top) top.innerHTML = pendingTopbar ?? topbarHtml({ title });
      // refresh active nav item
      document.querySelectorAll('.nav-item').forEach((a) => {
        a.classList.toggle('active', a.getAttribute('href') === navHashFor(active));
      });
    } else if (shell === 'pub') {
      if (shellType !== 'pub') buildPubShell(active);
      else syncPubActions(active);
      pageRoot = document.getElementById('page-root');
    } else {
      shellType = 'auth';
      shellUserId = null;
      pageRoot = APP;
    }
    pageTitle(title || '');
    if (!keepScroll) window.scrollTo(0, 0);
    try {
      const cleanup = await module.render(pageRoot, { ...ctx, path, query });
      if (seq !== routeSeq) {
        if (typeof cleanup === 'function') cleanup();
        return;
      }
      currentCleanup = typeof cleanup === 'function' ? cleanup : null;
    } catch (err) {
      console.error('页面渲染失败', err);
      if (seq === routeSeq && pageRoot) {
        pageRoot.innerHTML = `<div class="page"><div class="empty"><div class="empty-art">${icon('alert')}</div><h3>页面加载失败</h3><p>${esc(err?.message || '请稍后重试')}</p><div class="mt-8"><button type="button" class="btn btn-primary" data-retry-route>${icon('refresh')}重新加载</button></div></div></div>`;
        pageRoot.querySelector('[data-retry-route]')?.addEventListener('click', () => runRoute());
      }
    }
  };

  const needLogin = (active) => {
    navigate(loginUrl(location.hash || '#/dashboard'));
  };

  // Static / auth routes
  if (path === '/' || path === '') {
    navigate(logged ? '#/dashboard' : '#/community', { replace: true });
    return;
  }
  if (first === 'login') {
    const next = query.get('next') || '';
    if (logged) {
      navigate(safeNext(next) || '#/dashboard', { replace: true });
      return;
    }
    await finish(authPage, { next: safeNext(next) || '' }, { shell: 'auth', active: '', title: '登录 / 注册' });
    return;
  }
  if (first === 'share' && segs[1]) {
    await finish(agentPublicPage, { slug: segs[1], mode: 'share' }, { shell: 'pub', active: 'community', title: '' });
    return;
  }
  if (first === 'community') {
    await finish(communityPage, {}, { shell: logged ? 'app' : 'pub', active: 'community', title: '社区广场' });
    return;
  }
  if (first === 'agent' && segs[1]) {
    await finish(agentPublicPage, { slug: segs[1], mode: 'detail' }, { shell: logged ? 'app' : 'pub', active: 'community', title: '' });
    return;
  }
  if (first === 'guide') {
    await finish(guidePage, {}, { shell: logged ? 'app' : 'pub', active: 'guide', title: '使用指南' });
    return;
  }

  // Routes that require login
  const appRoutes = {
    dashboard: dashboardPage,
    agents: agentsPage,
    studio: studioPage,
    chat: chatPage,
    knowledge: knowledgePage,
    mcp: mcpPage,
    models: modelsPage,
  };
  if (appRoutes[first]) {
    if (!logged) {
      needLogin();
      return;
    }
    const active = activeNavFor(path);
    if (first === 'dashboard') {
      await finish(dashboardPage, {}, { shell: 'app', active, title: '工作台' });
    } else if (first === 'agents') {
      await finish(agentsPage, {}, { shell: 'app', active, title: '我的智能体' });
    } else if (first === 'studio') {
      const id = segs[1] === 'new' ? 'new' : (segs[1] || 'new');
      await finish(studioPage, { agentId: id }, {
        shell: 'app', active, title: id === 'new' ? '创建智能体' : '编辑智能体',
        topbar: topbarHtml({ title: '智能体设计工坊', sub: '可视化设计 · 编排 · 发布', showNew: false }),
      });
    } else if (first === 'chat' && segs[1]) {
      await finish(chatPage, { agentId: segs[1], convId: query.get('conv') }, {
        shell: 'app', active, title: '对话调试',
        topbar: topbarHtml({ title: '对话调试', showNew: false }),
      });
    } else if (first === 'knowledge') {
      await finish(knowledgePage, { kbId: segs[1] || null }, { shell: 'app', active, title: segs[1] ? '知识库详情' : '知识库' });
    } else if (first === 'mcp') {
      await finish(mcpPage, {}, { shell: 'app', active, title: 'MCP 工具' });
    } else if (first === 'models') {
      await finish(modelsPage, {}, { shell: 'app', active, title: '模型配置' });
    } else {
      navigate('#/dashboard', { replace: true });
    }
    return;
  }
  navigate(logged ? '#/dashboard' : '#/community', { replace: true });
}

function activeNavFor(path) {
  const seg = path.split('/').filter(Boolean)[0] || '';
  if (seg === 'dashboard') return 'dashboard';
  if (seg === 'agents' || seg === 'studio' || seg === 'chat') return 'agents';
  if (seg === 'knowledge') return 'knowledge';
  if (seg === 'mcp') return 'mcp';
  if (seg === 'models') return 'models';
  if (seg === 'community' || seg === 'agent') return 'community';
  if (seg === 'guide') return 'guide';
  return 'dashboard';
}

function navHashFor(key) {
  return {
    dashboard: '#/dashboard', agents: '#/agents', knowledge: '#/knowledge', mcp: '#/mcp',
    models: '#/models', community: '#/community', guide: '#/guide',
  }[key] || '';
}

function safeNext(next) {
  if (!next) return '';
  let value = String(next);
  try { value = decodeURIComponent(value); } catch (_e) { /* ignore */ }
  if (!value.startsWith('#/') || value.startsWith('#/login')) return '';
  return value;
}

/* ============================== boot ============================== */
function normalizePathname() {
  const m = location.pathname.match(/^\/(share|agent)\/([A-Za-z0-9-]+)\/?$/);
  if (m) {
    history.replaceState(null, '', `/#/${m[1]}/${m[2]}`);
  }
}

async function boot() {
  normalizePathname();
  bindGlobalEvents();
  onUnauthorized(handleUnauthorized);
  if (auth.token) {
    try {
      const data = await get('/api/auth/me');
      if (data?.user) auth.setUser(data.user);
    } catch (err) {
      if (err?.status === 401) auth.clear();
    }
  }
  // Expose small debug helpers for automated tests without affecting normal usage.
  window.__agenthive = { logout, navigate };
  await runRoute();
}

boot();
