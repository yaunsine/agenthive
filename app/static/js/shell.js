/* AgentHive — shared shell fragments (brand, topbar, public footer) used by app.js and pages. */
import { icon, esc } from './ui.js';
import { auth } from './api.js';

export const BRAND_IMG = '/static/img/logo.svg';

export function brandHtml({ href = '#/community', dark = false } = {}) {
  const img = `<img src="${BRAND_IMG}" alt="AgentHive">`;
  const text = `<span class="brand-text"><span class="brand-name">AgentHive</span><span class="brand-sub">蜂巢智体</span></span>`;
  if (!href) return `<div class="pub-brand">${img}${text}</div>`;
  return `<a class="pub-brand" href="${href}"${dark ? ' style="color:inherit"' : ''}>${img}${text}</a>`;
}

/** Build the app-shell top bar. Pages call setTopbar(topbarHtml({...})) to override. */
export function topbarHtml({ title = '', sub = '', showNew = true, showGuide = true, actions = '' } = {}) {
  const defaultActions = [
    showGuide ? `<a class="btn btn-outline btn-sm hide-mobile" href="#/guide">${icon('compass')}使用指南</a>` : '',
    showNew ? `<a class="btn btn-primary btn-sm" href="#/studio/new">${icon('plus')}<span>新建智能体</span></a>` : '',
    actions,
  ].join('');
  return `<button type="button" class="icon-btn menu-btn" data-menu-btn aria-label="打开导航" data-sidebar-open>${icon('menu')}</button>
    <div class="grow" style="min-width:0">
      <div class="topbar-title ellipsis">${esc(title)}</div>
      ${sub ? `<div class="topbar-crumb ellipsis">${sub}</div>` : ''}
    </div>
    <div class="topbar-actions">${defaultActions}</div>`;
}

export function pubNavHtml(active = '') {
  return `<div class="pub-nav-inner">
    ${brandHtml({ href: '#/community' })}
    <nav class="public-links pub-links" aria-label="主导航">
      <a class="pub-link ${active === 'community' ? 'active' : ''}" href="#/community">${icon('store')}社区广场</a>
      <a class="pub-link ${active === 'guide' ? 'active' : ''}" href="#/guide">${icon('compass')}使用指南</a>
    </nav>
    <div class="pub-actions" data-pub-actions></div>
  </div>`;
}

/** Public shell action buttons depend on login state; kept separate so it can be refreshed in place. */
export function pubActionsHtml(active = '') {
  if (auth.isLoggedIn()) {
    return `<a class="btn btn-dark btn-sm" href="#/dashboard">${icon('dashboard')}进入工作台</a>`;
  }
  const here = location.hash && location.hash.startsWith('#/') && !location.hash.startsWith('#/login') ? location.hash : (active === 'guide' ? '#/guide' : '#/community');
  return `<a class="btn btn-ghost btn-sm" href="#/login?next=${encodeURIComponent(here)}">登录</a>
    <a class="btn btn-primary btn-sm" href="#/login?next=${encodeURIComponent('#/studio/new')}">${icon('sparkles')}<span>免费开始</span></a>`;
}

export function pubFooterHtml() {
  return `<div class="pub-footer-inner">
    <div class="row wrap" style="gap:8px">
      <span>© 2026 AgentHive · 蜂巢智体</span>
      <span class="faint">—</span>
      <span>开源多智能体设计工坊</span>
    </div>
    <div class="row wrap" style="gap:16px">
      <a href="#/community">社区广场</a>
      <a href="#/guide">使用指南</a>
      <a href="/docs" target="_blank" rel="noopener">API 文档</a>
    </div>
  </div>`;
}
