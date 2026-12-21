/* AgentHive — community plaza: discovery, search, categories, creators and sorting. */
import { get } from '../api.js';
import {
  icon, esc, fmtNum, avatarHtml, emptyState, skeletonCards, debounce,
} from '../ui.js';
import { navigate } from '../router.js';

const SORTS = [
  { key: 'hot', label: '最热', ico: 'trending-up' },
  { key: 'new', label: '最新发布', ico: 'clock' },
  { key: 'forks', label: '最多派生', ico: 'fork' },
];

function isPubShell() {
  return Boolean(document.querySelector('.pub-shell'));
}

function cardHtml(card) {
  const owner = card.owner || {};
  const tags = (card.tags || []).filter(Boolean).slice(0, 3);
  return `<article class="comm-card" data-comm-card="${esc(card.slug)}" tabindex="0" role="button" aria-label="查看智能体 ${esc(card.name)}">
    <div class="comm-card-top">
      <div class="agent-emoji-tile">${esc(card.emoji || '🤖')}</div>
      <div class="row wrap" style="gap:5px;justify-content:flex-end">
        ${card.agent_count > 1 ? `<span class="badge badge-ink">${icon('tree')}${card.agent_count} 个智能体协作</span>` : '<span class="badge badge-gray">单体智能体</span>'}
      </div>
    </div>
    <h3>${esc(card.name)}</h3>
    <p class="comm-card-desc clamp-2">${esc(card.description || '创作者还没有填写介绍。')}</p>
    <div class="comm-card-tags">
      <span class="chip chip-honey">${icon('tag')}${esc(card.category || '通用助手')}</span>
      ${tags.map((t) => `<span class="chip">${esc(t)}</span>`).join('')}
    </div>
    <div class="comm-card-cap">
      <span class="cap-chip">${icon('cpu')}${esc(card.engine || '演示引擎')}</span>
      <span class="cap-chip">${icon('layers')}由 ${card.agent_count || 1} 个智能体组成</span>
    </div>
    <div class="comm-card-foot">
      <div class="comm-owner">
        ${avatarHtml(owner, 'avatar-xs')}
        <span class="ellipsis">${esc(owner.display_name || '蜂友')}</span>
      </div>
      <div class="comm-stats">
        <span title="浏览量">${icon('eye')}${fmtNum(card.views)}</span>
        <span class="${card.likes_count ? 'hot-like' : ''}" title="点赞数">${icon('heart')}${fmtNum(card.likes_count)}</span>
        <span title="派生次数">${icon('fork')}${fmtNum(card.fork_count)}</span>
      </div>
    </div>
  </article>`;
}

export async function render(root, ctx = {}) {
  const query = ctx.query || new URLSearchParams();
  const initialSort = SORTS.some((s) => s.key === query.get('sort')) ? query.get('sort') : 'hot';
  const state = {
    q: (query.get('q') || '').trim(),
    category: (query.get('category') || '').trim(),
    sort: initialSort,
    items: [],
    total: 0,
    categories: [],
    creators: [],
    loaded: false,
    seq: 0,
  };

  const wrapCls = isPubShell() ? 'pub-container' : 'page';
  root.innerHTML = `
    <div class="${wrapCls}">
      <section class="comm-hero">
        <span class="comm-kicker">${icon('store')}AgentHive 社区广场</span>
        <h1>发现会协作的智能体，<em>一键体验与派生</em></h1>
        <p>这里有调研小组、跨境文案工作室、效率管家和代码审查搭档……每个智能体都公开了提示词、知识库与工具配置。直接在网页里试用，喜欢就 Fork 成自己的作品继续打磨。</p>
        <form class="comm-search" data-comm-form role="search">
          ${icon('search')}
          <input data-comm-search type="search" placeholder="搜索智能体、能力、标签或创作者…" value="${esc(state.q)}" autocomplete="off" aria-label="搜索智能体">
          <button type="submit" class="btn btn-primary">${icon('search')}搜索</button>
        </form>
        <div class="comm-hero-stats">
          <span><b data-stat-total>—</b>个公开智能体</span>
          <span><b>0</b> 代码门槛，打开即用</span>
          <span><b>${icon('fork')}</b>支持 Fork 二次创作</span>
        </div>
        <div class="comm-hero-cta">
          <a class="btn btn-primary" href="#/studio/new">${icon('plus')}创建我的智能体</a>
          <a class="btn btn-outline" href="#/guide">${icon('compass')}了解如何设计</a>
        </div>
      </section>

      <div data-comm-creators></div>

      <div class="comm-controls">
        <div class="cat-pills" data-comm-cats role="tablist" aria-label="按分类筛选"></div>
        <div class="segmented" data-comm-sorts role="tablist" aria-label="排序方式">
          ${SORTS.map((s) => `<button type="button" data-sort="${s.key}" class="${state.sort === s.key ? 'active' : ''}">${icon(s.ico)}${s.label}</button>`).join('')}
        </div>
      </div>
      <div data-comm-summary style="margin:-4px 0 14px"></div>
      <div id="comm-results" data-comm-results>${skeletonCards(6)}</div>
    </div>`;

  const creatorsEl = root.querySelector('[data-comm-creators]');
  const catsEl = root.querySelector('[data-comm-cats]');
  const summaryEl = root.querySelector('[data-comm-summary]');
  const resultsEl = root.querySelector('[data-comm-results]');
  const searchInput = root.querySelector('[data-comm-search]');
  const statTotal = root.querySelector('[data-stat-total]');

  function syncUrl() {
    const qs = new URLSearchParams();
    if (state.q) qs.set('q', state.q);
    if (state.category) qs.set('category', state.category);
    if (state.sort && state.sort !== 'hot') qs.set('sort', state.sort);
    const q = qs.toString();
    history.replaceState(null, '', `#/community${q ? `?${q}` : ''}`);
  }

  function renderCreators() {
    if (!state.creators.length) {
      creatorsEl.innerHTML = '';
      return;
    }
    creatorsEl.innerHTML = `<div class="creators-strip">${state.creators.map((c) => {
      const u = c.user || {};
      const name = u.display_name || u.username || '蜂友';
      const active = state.q && state.q === name;
      return `<button type="button" class="creator-card" data-creator="${esc(name)}" title="查看 ${esc(name)} 的智能体" style="${active ? 'border-color:var(--honey);background:#fffbf0;box-shadow:var(--shadow-sm)' : ''}">
        ${avatarHtml(u)}
        <span class="creator-name ellipsis" style="max-width:100%">${esc(name)}</span>
        <span class="creator-meta">${c.agent_count} 个作品 · ${fmtNum(c.likes)} 赞</span>
      </button>`;
    }).join('')}</div>`;
  }

  function renderCats() {
    const cats = ['全部', ...(state.categories || [])];
    catsEl.innerHTML = cats.map((c) => {
      const value = c === '全部' ? '' : c;
      const active = state.category === value;
      return `<button type="button" class="pill-filter ${active ? 'active' : ''}" data-cat="${esc(value)}" role="tab" aria-selected="${active}">${esc(c)}</button>`;
    }).join('');
  }

  function renderSorts() {
    root.querySelectorAll('[data-sort]').forEach((b) => b.classList.toggle('active', b.dataset.sort === state.sort));
  }

  function renderSummary() {
    if (!state.loaded) { summaryEl.innerHTML = ''; return; }
    const chips = [];
    if (state.q) chips.push(`<span class="chip chip-honey">${icon('search')}“${esc(state.q)}”<button type="button" class="tag-remove" data-clear-q aria-label="清除关键词">${icon('x')}</button></span>`);
    if (state.category) chips.push(`<span class="chip chip-honey">${icon('tag')}${esc(state.category)}<button type="button" class="tag-remove" data-clear-cat aria-label="清除分类">${icon('x')}</button></span>`);
    summaryEl.innerHTML = `<div class="row wrap" style="gap:8px">
      <span class="small muted">共找到 <b style="color:var(--ink)">${fmtNum(state.total)}</b> 个智能体</span>
      ${chips.join('')}
      ${chips.length ? `<button type="button" class="btn-link small" data-clear-all>清除全部筛选</button>` : ''}
    </div>`;
  }

  function renderResults() {
    if (!state.loaded) return;
    if (!state.items.length) {
      const filtered = Boolean(state.q || state.category);
      resultsEl.innerHTML = `<div class="card">${emptyState({
        iconName: filtered ? 'search' : 'store',
        title: filtered ? '没有找到符合条件的智能体' : '社区还没有公开的智能体',
        desc: filtered
          ? '换一个关键词或分类试试，也可以清除筛选查看全部公开作品。'
          : '成为第一个分享作品的创作者吧——发布后的智能体会出现在这里，供所有人体验和 Fork。',
        action: filtered
          ? `<button type="button" class="btn btn-outline" data-clear-all>${icon('rotate-ccw')}清除全部筛选</button>`
          : `<a class="btn btn-primary" href="#/studio/new">${icon('plus')}创建智能体</a>`,
      })}</div>`;
      return;
    }
    resultsEl.innerHTML = `<div class="comm-grid">${state.items.map(cardHtml).join('')}</div>`;
  }

  async function load({ quiet = false } = {}) {
    const seq = ++state.seq;
    if (!quiet) {
      if (!state.loaded) resultsEl.innerHTML = skeletonCards(6);
      else resultsEl.style.opacity = '.55';
    }
    if (summaryEl) summaryEl.style.opacity = quiet ? '' : '.6';
    const qs = new URLSearchParams();
    if (state.q) qs.set('q', state.q);
    if (state.category) qs.set('category', state.category);
    if (state.sort) qs.set('sort', state.sort);
    try {
      const data = await get(`/api/community/agents${qs.toString() ? `?${qs}` : ''}`);
      if (seq !== state.seq) return;
      state.items = data.items || [];
      state.total = data.total ?? state.items.length;
      state.categories = data.categories || [];
      state.creators = data.creators || [];
      state.loaded = true;
      statTotal.textContent = fmtNum(state.total);
      renderCreators();
      renderCats();
      renderSorts();
      renderSummary();
      resultsEl.style.opacity = '';
      summaryEl.style.opacity = '';
      renderResults();
    } catch (err) {
      if (seq !== state.seq) return;
      resultsEl.style.opacity = '';
      summaryEl.style.opacity = '';
      resultsEl.innerHTML = `<div class="card">${emptyState({
        iconName: 'alert',
        title: '社区内容加载失败',
        desc: err?.message || '请稍后重试',
        action: `<button type="button" class="btn btn-primary" data-comm-retry>${icon('refresh')}重新加载</button>`,
      })}</div>`;
    }
  }

  function apply(patch, { reload = true, immediate = false } = {}) {
    Object.assign(state, patch);
    syncUrl();
    renderSorts();
    if (!reload) return;
    if (immediate) load();
    else {
      // Keep typing responsive: debounce network calls while updating the chips right away.
      renderSummary();
      debouncedLoad();
    }
  }

  const debouncedLoad = debounce(() => { load({ quiet: true }); }, 240);

  const onSubmit = (e) => {
    e.preventDefault();
    state.q = searchInput.value.trim();
    syncUrl();
    renderSummary();
    load();
  };
  const onInput = () => {
    if (state.q === searchInput.value.trim()) return;
    state.q = searchInput.value.trim();
    syncUrl();
    renderSummary();
    debouncedLoad();
  };

  const onClick = (e) => {
    const creatorBtn = e.target.closest('[data-creator]');
    if (creatorBtn) {
      const name = creatorBtn.dataset.creator || '';
      const togglingOff = state.q === name;
      state.q = togglingOff ? '' : name;
      state.category = '';
      searchInput.value = state.q;
      apply({}, { reload: false });
      load();
      return;
    }
    const catBtn = e.target.closest('[data-cat]');
    if (catBtn) {
      state.category = catBtn.dataset.cat || '';
      apply({}, { reload: false });
      load();
      return;
    }
    const sortBtn = e.target.closest('[data-sort]');
    if (sortBtn) {
      if (state.sort === sortBtn.dataset.sort) return;
      state.sort = sortBtn.dataset.sort;
      apply({}, { reload: false });
      load();
      return;
    }
    if (e.target.closest('[data-clear-q]')) {
      state.q = '';
      searchInput.value = '';
      apply({}, { reload: false });
      load();
      return;
    }
    if (e.target.closest('[data-clear-cat]')) {
      state.category = '';
      apply({}, { reload: false });
      load();
      return;
    }
    if (e.target.closest('[data-clear-all]')) {
      state.q = '';
      state.category = '';
      searchInput.value = '';
      apply({}, { reload: false });
      load();
      return;
    }
    if (e.target.closest('[data-comm-retry]')) { load(); return; }
    const card = e.target.closest('[data-comm-card]');
    if (card) {
      navigate(`/agent/${encodeURIComponent(card.dataset.commCard)}`);
    }
  };

  const onKeydown = (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const card = e.target.closest?.('[data-comm-card]');
    if (card && e.target === card) {
      e.preventDefault();
      navigate(`/agent/${encodeURIComponent(card.dataset.commCard)}`);
    }
  };

  const form = root.querySelector('[data-comm-form]');
  form.addEventListener('submit', onSubmit);
  searchInput.addEventListener('input', onInput);
  root.addEventListener('click', onClick);
  root.addEventListener('keydown', onKeydown);

  await load();

  return () => {
    form.removeEventListener('submit', onSubmit);
    searchInput.removeEventListener('input', onInput);
    root.removeEventListener('click', onClick);
    root.removeEventListener('keydown', onKeydown);
  };
}
