/* AgentHive — workbench dashboard. */
import { get } from '../api.js';
import { icon, esc, fmtNum, timeAgo, loadingBlock, skeletonCards, renderMarkdown } from '../ui.js';
import { auth } from '../api.js';

function greeting() {
  const h = new Date().getHours();
  if (h < 6) return '夜深了';
  if (h < 9) return '早上好';
  if (h < 12) return '上午好';
  if (h < 14) return '中午好';
  if (h < 18) return '下午好';
  return '晚上好';
}

function statusBadge(agent) {
  if (agent.status === 'published') {
    return `<span class="badge badge-green">${icon('globe')}已发布</span>${agent.visibility === 'unlisted' ? '<span class="badge badge-gray">仅链接可见</span>' : ''}${agent.has_unpublished_changes ? '<span class="badge badge-honey">有未发布更新</span>' : ''}`;
  }
  return `<span class="badge badge-gray">${icon('edit')}草稿</span>`;
}

export async function render(root) {
  root.innerHTML = `<div class="page">${loadingBlock('正在整理你的工作台…')}</div>`;
  let data;
  try {
    data = await get('/api/stats/overview');
  } catch (err) {
    root.innerHTML = `<div class="page"><div class="empty"><div class="empty-art">${icon('alert')}</div><h3>工作台加载失败</h3><p>${esc(err?.message || '请稍后重试')}</p></div></div>`;
    return;
  }

  const user = auth.user || {};
  const name = user.display_name || user.username || '蜂友';
  const stats = [
    { ico: 'bot', tone: 'honey', num: data.my_agents_count, label: '我的智能体', note: `${data.published_count} 个已发布`, href: '#/agents' },
    { ico: 'chat', tone: 'blue', num: data.conversations_count, label: '对话总数', note: '与自己的智能体私密对话', href: '#/agents' },
    { ico: 'book', tone: 'green', num: data.kb_count, label: '知识库', note: '内部文档与外部连接器', href: '#/knowledge' },
    { ico: 'plug', tone: 'violet', num: data.mcp_count, label: 'MCP 工具服务', note: `已配置 ${data.provider_count} 个模型服务商`, href: '#/mcp' },
  ];

  const hiveEmojis = [];
  for (const a of [...(data.recent_agents || []), ...(data.trending_agents || [])]) {
    if (a.emoji && !hiveEmojis.includes(a.emoji)) hiveEmojis.push(a.emoji);
    if (hiveEmojis.length >= 9) break;
  }
  const fallbackEmojis = ['🔍', '✍️', '🧮', '🎧', '💻', '📈', '🧭', '🌐', '🤖'];
  while (hiveEmojis.length < 9) hiveEmojis.push(fallbackEmojis[hiveEmojis.length]);

  const recentAgentsHtml = (data.recent_agents || []).length
    ? data.recent_agents.map((a) => `
      <div class="mini-agent-row">
        <div class="mini-emoji">${esc(a.emoji)}</div>
        <div class="grow">
          <div class="mini-title ellipsis"><a href="#/studio/${a.id}" class="ellipsis">${esc(a.name)}</a>${statusBadge(a)}</div>
          <div class="mini-sub ellipsis">${esc(a.engine)} · ${a.knowledge_ids.length} 个知识库 · ${a.mcp_servers.length} 个 MCP · 更新于 ${timeAgo(a.updated_at)}</div>
        </div>
        <div class="mini-actions">
          <a class="btn btn-outline btn-sm" href="#/studio/${a.id}">${icon('edit')}<span class="hide-mobile">编辑</span></a>
          <a class="btn btn-primary btn-sm" href="#/chat/${a.id}">${icon('play')}<span class="hide-mobile">对话</span></a>
        </div>
      </div>`).join('')
    : `<div class="empty compact"><div class="empty-art">${icon('bot')}</div><h3>还没有智能体</h3><p>从一句话开始，把想法变成可以对话的智能体。</p><a class="btn btn-primary mt-8" href="#/studio/new">${icon('plus')}创建第一个智能体</a></div>`;

  const recentConvsHtml = (data.recent_conversations || []).length
    ? data.recent_conversations.map((c) => `
      <a class="mini-conv" href="#/chat/${c.agent_id}?conv=${c.id}">
        <div class="mini-emoji">${esc(c.agent_emoji || '🤖')}</div>
        <div class="grow">
          <div class="mini-title ellipsis">${esc(c.title || '新对话')}</div>
          <div class="mini-sub ellipsis">${esc(c.agent_name || '智能体')} · ${timeAgo(c.updated_at)}</div>
        </div>
        ${icon('chevron-right', 'muted')}
      </a>`).join('')
    : `<div class="empty compact"><div class="empty-art">${icon('message')}</div><h3>还没有对话记录</h3><p>打开任意智能体点击「对话测试」，对话会自动保存在这里。</p></div>`;

  const trendingHtml = (data.trending_agents || []).length
    ? data.trending_agents.map((a, i) => `
      <a class="trend-row" href="#/agent/${encodeURIComponent(a.slug)}">
        <div class="trend-rank">${i + 1}</div>
        <div class="mini-emoji" style="width:34px;height:34px;font-size:17px;border-radius:11px">${esc(a.emoji)}</div>
        <div class="grow">
          <div class="mini-title ellipsis">${esc(a.name)}</div>
          <div class="mini-sub ellipsis">${esc(a.category)} · ${esc(a.owner?.display_name || '蜂友')} · ${a.agent_count} 个智能体</div>
        </div>
        <span class="badge badge-honey">${icon('heart')}${fmtNum(a.likes_count)}</span>
      </a>`).join('')
    : `<div class="empty compact"><div class="empty-art">${icon('store')}</div><h3>社区正在等待第一个作品</h3></div>`;

  const quickLinks = [
    ['bot', '创建智能体', '#/studio/new'],
    ['store', '逛逛社区广场', '#/community'],
    ['book', '新建知识库', '#/knowledge'],
    ['plug', '接入 MCP 工具', '#/mcp'],
    ['key', '配置模型服务商', '#/models'],
    ['compass', '阅读使用指南', '#/guide'],
  ];

  root.innerHTML = `
    <div class="page">
      <section class="dash-hero">
        <div style="min-width:0">
          <div class="dash-hero-kicker">${icon('sparkles')}AgentHive 工作台</div>
          <h1>${greeting()}，${esc(name)} ${esc(user.avatar || '🐝')}</h1>
          <p>把重复的工作交给一支会协作的智能体团队：写好人设与提示词，连接知识库和 MCP 工具，编排主管与子智能体，然后发布给所有人体验。</p>
          <div class="dash-hero-actions">
            <a class="btn btn-primary" href="#/studio/new">${icon('plus')}创建智能体</a>
            <a class="btn btn-outline" href="#/agents">${icon('bot')}我的智能体</a>
            <a class="btn btn-outline" href="#/guide">${icon('compass')}使用指南</a>
          </div>
        </div>
        <div class="hero-hive" aria-hidden="true">${hiveEmojis.map((e) => `<span>${esc(e)}</span>`).join('')}</div>
      </section>

      <section class="stat-grid">
        ${stats.map((s) => `<a class="stat-card" href="${s.href}">
          <div class="stat-ico ${s.tone}">${icon(s.ico)}</div>
          <div style="min-width:0">
            <div class="stat-num">${fmtNum(s.num)}</div>
            <div class="stat-label">${esc(s.label)}</div>
            <div class="stat-note ellipsis">${esc(s.note)}</div>
          </div>
        </a>`).join('')}
      </section>

      <div class="dash-grid">
        <div class="dash-col">
          <section class="card">
            <div class="card-head">
              <div><div class="card-title">${icon('bot')}最近编辑的智能体</div><div class="card-sub">继续打磨你的作品，或直接开始对话测试</div></div>
              <a class="btn btn-ghost btn-sm" href="#/agents">全部${icon('chevron-right')}</a>
            </div>
            <div>${recentAgentsHtml}</div>
          </section>

          <section class="card">
            <div class="card-head">
              <div><div class="card-title">${icon('history')}最近的对话</div><div class="card-sub">继续之前的调试与探索</div></div>
              <a class="btn btn-ghost btn-sm" href="#/agents">我的智能体${icon('chevron-right')}</a>
            </div>
            <div>${recentConvsHtml}</div>
          </section>
        </div>

        <div class="dash-col">
          <section class="card">
            <div class="card-head">
              <div><div class="card-title">${icon('trending-up')}社区热门智能体</div><div class="card-sub">看看大家都在用什么样的智能体</div></div>
              <a class="btn btn-ghost btn-sm" href="#/community">社区广场${icon('chevron-right')}</a>
            </div>
            <div>${trendingHtml}</div>
          </section>

          <section class="card">
            <div class="card-head">
              <div><div class="card-title">${icon('zap')}快捷入口</div><div class="card-sub">常用功能一步直达</div></div>
            </div>
            <div class="quick-links">
              ${quickLinks.map(([ico, label, href]) => `<a class="quick-link" href="${href}">${icon(ico)}<span>${esc(label)}</span></a>`).join('')}
            </div>
          </section>

          <section class="card">
            <div class="card-head">
              <div><div class="card-title">${icon('layers')}三步搭出第一个智能体</div></div>
            </div>
            <div class="steps-mini">
              <a class="step-mini" href="#/studio/new"><div class="step-mini-num">1</div><div><b>选择模板或从空白开始</b><span>填好名称、头像与一句话介绍</span></div></a>
              <a class="step-mini" href="#/guide"><div class="step-mini-num">2</div><div><b>写提示词、连知识库与 MCP 工具</b><span>不会写也没关系，一键套用提示词模板</span></div></a>
              <a class="step-mini" href="#/guide"><div class="step-mini-num">3</div><div><b>发布分享，让所有人来体验</b><span>生成独立分享页，支持点赞、评论与复刻</span></div></a>
            </div>
          </section>
        </div>
      </div>
    </div>`;
}
