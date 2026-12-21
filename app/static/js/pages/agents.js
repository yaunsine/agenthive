/* AgentHive — my agents list: filter, import, duplicate, export, delete. */
import { get, post, del, downloadFromApi } from '../api.js';
import { icon, esc, toast, confirmDialog, setButtonLoading, timeAgo, fmtNum, emptyState, loadingBlock, debounce } from '../ui.js';
import { navigate } from '../router.js';

const STATUS_LABELS = { published: '已发布', draft: '草稿' };

function statusBadge(agent) {
  if (agent.status === 'published') {
    return `<span class="badge badge-green">${icon('globe')}已发布</span>${
      agent.visibility === 'unlisted' ? '<span class="badge badge-gray">仅链接可见</span>' : ''
    }${agent.has_unpublished_changes ? '<span class="badge badge-honey">有未发布更新</span>' : ''}`;
  }
  return `<span class="badge badge-gray">${icon('edit')}草稿</span>`;
}

function cardHtml(agent) {
  const kbCount = (agent.knowledge_ids || []).length;
  const mcpCount = (agent.mcp_servers || []).length;
  const childCount = (agent.child_ids || []).length;
  const strategyText = agent.strategy === 'pipeline' ? '流水线' : '主管调度';
  const tags = (agent.tags || []).slice(0, 3);
  return `<article class="my-agent-card" data-agent-card="${agent.id}">
    <div class="my-agent-top">
      <div class="agent-emoji-tile">${esc(agent.emoji || '🤖')}</div>
      <div class="grow">
        <a class="my-agent-name" href="#/studio/${agent.id}">${esc(agent.name)}</a>
        <div class="row wrap gap-6 mt-4" style="margin-top:5px">${statusBadge(agent)}</div>
      </div>
    </div>
    <p class="my-agent-desc clamp-2">${esc(agent.description || '还没有填写介绍，点击「编辑」补充它的能力说明吧。')}</p>
    <div class="my-agent-meta">
      <span class="chip chip-honey">${icon('tag')}${esc(agent.category || '通用助手')}</span>
      ${tags.map((t) => `<span class="chip">${esc(t)}</span>`).join('')}
      ${agent.tags && agent.tags.length > 3 ? `<span class="chip">+${agent.tags.length - 3}</span>` : ''}
    </div>
    <div class="my-agent-meta">
      <span class="chip">${icon('cpu')}${esc(agent.engine || '演示引擎')}</span>
      <span class="chip">${icon(childCount ? 'tree' : 'workflow')}${childCount ? `${childCount} 个子智能体 · ` : ''}${strategyText}</span>
      ${kbCount ? `<span class="chip">${icon('book')}${kbCount} 个知识库</span>` : ''}
      ${mcpCount ? `<span class="chip">${icon('plug')}${mcpCount} 个 MCP</span>` : ''}
    </div>
    <div class="my-agent-stats">
      <span class="st">${icon('eye')}${fmtNum(agent.views)}</span>
      <span class="st">${icon('heart')}${fmtNum(agent.likes_count)}</span>
      <span class="st">${icon('fork')}${fmtNum(agent.fork_count)}</span>
      <span class="st">${icon('clock')}${timeAgo(agent.updated_at)}更新</span>
    </div>
    <div class="my-agent-foot">
      <a class="btn btn-outline btn-sm" href="#/studio/${agent.id}">${icon('edit')}编辑</a>
      <a class="btn btn-primary btn-sm" href="#/chat/${agent.id}">${icon('play')}对话</a>
      ${agent.status === 'published' && agent.slug ? `<a class="btn btn-outline btn-sm btn-icon" href="#/share/${encodeURIComponent(agent.slug)}" target="_blank" rel="noopener" title="打开分享页" aria-label="打开分享页">${icon('external')}</a>` : ''}
      <button type="button" class="btn btn-outline btn-sm btn-icon" data-action="duplicate" data-id="${agent.id}" title="复制为新智能体" aria-label="复制为新智能体">${icon('copy')}</button>
      <button type="button" class="btn btn-outline btn-sm btn-icon" data-action="export" data-id="${agent.id}" title="导出配置包" aria-label="导出配置包">${icon('download')}</button>
      <button type="button" class="btn btn-danger btn-sm btn-icon" data-action="delete" data-id="${agent.id}" title="删除智能体" aria-label="删除智能体">${icon('trash')}</button>
    </div>
  </article>`;
}

export async function render(root) {
  const state = { q: '', status: 'all', agents: [] };

  root.innerHTML = `<div class="page">
    <div class="page-head">
      <div>
        <h1 class="page-title">${icon('bot')}我的智能体</h1>
        <p class="page-sub">设计、调试并管理你的智能体。已发布的智能体会出现在社区广场和独立分享页。</p>
      </div>
      <div class="page-actions">
        <input type="file" accept=".json,application/json" data-import-file class="hidden">
        <button type="button" class="btn btn-outline" data-import-btn>${icon('upload')}导入配置包</button>
        <a class="btn btn-primary" href="#/studio/new">${icon('plus')}新建智能体</a>
      </div>
    </div>
    <div class="toolbar">
      <div class="input-icon">${icon('search')}<input class="input" data-search placeholder="搜索名称、描述或标签…" autocomplete="off"></div>
      <div class="segmented" data-status-tabs role="tablist">
        <button type="button" data-status="all" class="active">全部 <span data-count="all"></span></button>
        <button type="button" data-status="published">已发布 <span data-count="published"></span></button>
        <button type="button" data-status="draft">草稿 <span data-count="draft"></span></button>
      </div>
      <div class="grow"></div>
      <div class="banner banner-neutral small" style="padding:7px 12px">${icon('info')}<div>配置包（.agenthive.json）包含提示词、知识库挂载与团队编排，不包含 API Key。</div></div>
    </div>
    <div data-results>${loadingBlock('正在加载你的智能体…')}</div>
  </div>`;

  const resultsEl = root.querySelector('[data-results]');
  const searchEl = root.querySelector('[data-search]');
  const fileEl = root.querySelector('[data-import-file]');

  function updateCounts() {
    const counts = { all: state.agents.length, published: 0, draft: 0 };
    state.agents.forEach((a) => { counts[a.status] = (counts[a.status] || 0) + 1; });
    root.querySelectorAll('[data-count]').forEach((el) => { el.textContent = counts[el.dataset.count] ?? 0; });
    root.querySelectorAll('[data-status]').forEach((b) => b.classList.toggle('active', b.dataset.status === state.status));
  }

  function filtered() {
    const needle = state.q.trim().toLowerCase();
    return state.agents.filter((a) => {
      if (state.status !== 'all' && a.status !== state.status) return false;
      if (!needle) return true;
      const hay = `${a.name} ${a.description} ${(a.tags || []).join(' ')} ${a.category}`.toLowerCase();
      return hay.includes(needle);
    });
  }

  function renderResults() {
    const items = filtered();
    if (!state.agents.length) {
      resultsEl.innerHTML = `<div class="card">${emptyState({
        iconName: 'bot',
        title: '还没有智能体，从第一个开始吧',
        desc: '给智能体起个名字、写好提示词，再挂载知识库或 MCP 工具，就能立刻对话。不会写提示词？设计页提供一键模板。',
        action: `<a class="btn btn-primary btn-lg" href="#/studio/new">${icon('plus')}创建第一个智能体</a>`,
      })}</div>`;
      return;
    }
    if (!items.length) {
      resultsEl.innerHTML = `<div class="card">${emptyState({
        iconName: 'search',
        title: '没有找到匹配的智能体',
        desc: '试试更换关键词，或切换到「全部」状态查看所有智能体。',
        action: `<button type="button" class="btn btn-outline" data-clear-filter>${icon('rotate-ccw')}清空筛选</button>`,
        compact: true,
      })}</div>`;
      return;
    }
    resultsEl.innerHTML = `<div class="agents-grid">${items.map(cardHtml).join('')}</div>`;
  }

  async function load() {
    try {
      const data = await get('/api/agents');
      state.agents = data.items || [];
      updateCounts();
      renderResults();
    } catch (err) {
      resultsEl.innerHTML = emptyState({ iconName: 'alert', title: '加载失败', desc: err?.message || '请稍后重试', action: `<button type="button" class="btn btn-primary" data-retry>${icon('refresh')}重新加载</button>` });
    }
  }

  const onSearch = debounce(() => { state.q = searchEl.value; renderResults(); }, 160);
  searchEl.addEventListener('input', onSearch);

  const onRootClick = async (e) => {
    const statusBtn = e.target.closest('[data-status]');
    if (statusBtn) {
      state.status = statusBtn.dataset.status;
      updateCounts();
      renderResults();
      return;
    }
    if (e.target.closest('[data-clear-filter]')) {
      state.q = '';
      state.status = 'all';
      searchEl.value = '';
      updateCounts();
      renderResults();
      return;
    }
    if (e.target.closest('[data-retry]')) { load(); return; }
    if (e.target.closest('[data-import-btn]')) { fileEl.click(); return; }
    const actionBtn = e.target.closest('[data-action]');
    if (!actionBtn) return;
    const id = Number(actionBtn.dataset.id);
    const agent = state.agents.find((a) => a.id === id);
    if (!agent) return;
    const action = actionBtn.dataset.action;

    if (action === 'duplicate') {
      setButtonLoading(actionBtn, true, '');
      try {
        const copy = await post(`/api/agents/${id}/duplicate`, {});
        toast(`已复制为「${copy.name}」`, 'ok');
        navigate(`#/studio/${copy.id}`);
      } catch (err) {
        setButtonLoading(actionBtn, false);
        toast(err?.message || '复制失败', 'err');
      }
    } else if (action === 'export') {
      try {
        await downloadFromApi(`/api/agents/${id}/export`, `agenthive-agent-${id}.agenthive.json`);
        toast('配置包已开始下载', 'ok');
      } catch (err) {
        toast(err?.message || '导出失败', 'err');
      }
    } else if (action === 'delete') {
      const ok = await confirmDialog({
        title: `删除「${agent.name}」？`,
        message: agent.status === 'published'
          ? '删除后它的分享页会立即失效，社区里的点赞、收藏与评论也会一并移除，此操作无法撤销。'
          : '删除后无法恢复，相关的对话记录也会一并移除。',
        confirmText: '确认删除',
        danger: true,
      });
      if (!ok) return;
      try {
        await del(`/api/agents/${id}`);
        toast('智能体已删除', 'ok');
        await load();
      } catch (err) {
        toast(err?.message || '删除失败', 'err');
      }
    }
  };
  root.addEventListener('click', onRootClick);

  fileEl.addEventListener('change', async () => {
    const file = fileEl.files && fileEl.files[0];
    fileEl.value = '';
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) { toast('配置文件过大（超过 4MB）', 'err'); return; }
    let bundle;
    try {
      bundle = JSON.parse(await file.text());
    } catch (_e) {
      toast('无法解析该文件，请选择由 AgentHive 导出的 .agenthive.json 配置包', 'err');
      return;
    }
    try {
      const imported = await post('/api/agents/import', { bundle });
      toast(`导入成功：「${imported.name}」已加入你的智能体`, 'ok');
      navigate(`#/studio/${imported.id}`);
    } catch (err) {
      toast(err?.message || '导入失败，请检查配置包内容', 'err');
    }
  });

  await load();

  return () => {
    onSearch.cancel?.();
    searchEl.removeEventListener('input', onSearch);
    root.removeEventListener('click', onRootClick);
  };
}
