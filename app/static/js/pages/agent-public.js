/* AgentHive — public agent pages: community detail (#/agent/:slug) and share landing (#/share/:slug). */
import { get, post, del, auth } from '../api.js';
import {
  icon, esc, toast, confirmDialog, copyText, avatarHtml, emptyState, loadingBlock,
  timeAgo, fmtDate, fmtNum,
} from '../ui.js';
import { navigate, setTopbar } from '../router.js';
import { topbarHtml } from '../shell.js';
import { createChat } from '../chat.js';
import { setPending, takePending, goLogin } from '../session.js';

const STRATEGY_TEXT = { pipeline: '流水线协作', supervisor: '主管调度' };

function isPubShell() {
  return Boolean(document.querySelector('.pub-shell'));
}

function engineBadge(engine) {
  return `<span class="badge badge-blue">${icon('cpu')}${esc(engine || '演示引擎')}</span>`;
}

function teamCardHtml(c) {
  const kn = c.knowledge_names || [];
  const mn = c.mcp_names || [];
  return `<div class="team-card ${c.is_root ? 'root' : ''}">
    ${c.level > 0 ? `<span class="team-level-tag">第 ${c.level} 层子智能体</span>` : ''}
    <div class="mini-emoji">${esc(c.emoji || '🤖')}</div>
    <div class="grow" style="min-width:0">
      <b>${esc(c.name)}
        ${c.is_root ? '<span class="badge badge-honey">主智能体</span>' : ''}
        ${c.strategy === 'pipeline' ? '<span class="badge badge-gray">流水线</span>' : ''}
      </b>
      <p class="clamp-2">${esc(c.description || '暂无说明')}</p>
      <div class="cap-row">
        ${kn.slice(0, 3).map((n) => `<span class="cap-chip">${icon('book')}${esc(n)}</span>`).join('')}
        ${mn.slice(0, 3).map((n) => `<span class="cap-chip">${icon('plug')}${esc(n)}</span>`).join('')}
        <span class="cap-chip">${icon('cpu')}${esc(c.engine || '演示引擎')}</span>
      </div>
    </div>
  </div>`;
}

function capabilityCardHtml(c) {
  const kn = c.knowledge_names || [];
  const mn = c.mcp_names || [];
  const caps = [
    ...kn.slice(0, 3).map((n) => `<span class="cap-chip">${icon('book')}${esc(n)}</span>`),
    ...mn.slice(0, 3).map((n) => `<span class="cap-chip">${icon('plug')}${esc(n)}</span>`),
  ];
  return `<div class="capability-card">
    <div class="cap-ico" style="font-size:18px">${esc(c.emoji || '🤖')}</div>
    <b>${esc(c.name)}
      ${c.is_root ? '<span class="badge badge-honey">主智能体</span>' : `<span class="badge badge-gray">第 ${c.level} 层子智能体</span>`}
    </b>
    <span>${esc(c.description || '暂无说明')}</span>
    ${caps.length ? `<div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:9px">${caps.join('')}</div>` : ''}
  </div>`;
}

export async function render(root, ctx = {}) {
  const slug = String(ctx.slug || '').trim();
  const mode = ctx.mode === 'share' ? 'share' : 'detail';
  const pub = isPubShell();
  const wrapCls = pub ? 'pub-container' : 'page';
  const baseHash = mode === 'share' ? `#/share/${encodeURIComponent(slug)}` : `#/agent/${encodeURIComponent(slug)}`;

  root.innerHTML = `<div class="${wrapCls}">${loadingBlock('正在加载智能体…')}</div>`;

  let agent;
  try {
    agent = await get(`/api/public/agents/${encodeURIComponent(slug)}`);
  } catch (err) {
    const isNotFound = err?.status === 404;
    root.innerHTML = `<div class="${wrapCls}">
      <div class="card" style="margin-top:16px">${emptyState({
        iconName: isNotFound ? 'store' : 'alert',
        title: isNotFound ? '这个智能体不存在或已下线' : '页面加载失败',
        desc: isNotFound ? (err?.message || '它可能已被创作者取消发布。去社区广场看看其他精彩的智能体吧。') : (err?.message || '请稍后重试'),
        action: `<a class="btn btn-primary" href="#/community">${icon('store')}逛逛社区广场</a>`,
      })}</div>
    </div>`;
    return undefined;
  }

  // Unlisted agents have no community detail page — send visitors to the share landing.
  if (mode === 'detail' && agent.visibility !== 'public') {
    navigate(`/share/${encodeURIComponent(slug)}`, { replace: true });
    return undefined;
  }

  const isPublic = agent.visibility === 'public';
  const isOwner = Boolean(agent.is_owner);
  const owner = agent.owner || {};
  const prompts = (agent.suggested_prompts || []).filter(Boolean);
  const shareUrl = `${location.origin}/share/${encodeURIComponent(slug)}`;
  const strategyText = STRATEGY_TEXT[agent.strategy] || '主管调度';
  const logged = auth.isLoggedIn();

  const state = {
    agent,
    comments: [],
    commentTotal: Number(agent.comments_count || 0),
    commentsLoading: isPublic,
    commentsError: '',
    busy: { like: false, favorite: false, fork: false, comment: false },
    chat: null,
  };

  document.title = mode === 'share'
    ? `${agent.name} — 在线体验 | AgentHive 蜂巢智体`
    : `${agent.name} · 社区广场 | AgentHive 蜂巢智体`;

  if (!pub) {
    setTopbar(topbarHtml({
      title: '智能体详情',
      sub: esc(agent.name),
      showNew: false,
      showGuide: false,
      actions: `<a class="btn btn-outline btn-sm" href="#/community">${icon('arrow-left')}返回社区</a>`,
    }));
  }

  /* ------------------------------ fragments ------------------------------ */
  function actionButtonsHtml({ compact = false } = {}) {
    const a = state.agent;
    const buttons = [];
    if (isPublic) {
      buttons.push(`<button type="button" class="act-btn ${a.liked ? 'active-like' : ''}" data-act="like" aria-pressed="${a.liked ? 'true' : 'false'}" title="点赞">${icon('heart')}<span data-like-btn-label>${a.liked ? '已点赞' : '点赞'} ${fmtNum(a.likes_count)}</span></button>`);
      buttons.push(`<button type="button" class="act-btn ${a.favorited ? 'active-fav' : ''}" data-act="favorite" aria-pressed="${a.favorited ? 'true' : 'false'}" title="收藏">${icon('star')}<span data-fav-btn-label>${a.favorited ? '已收藏' : '收藏'} ${fmtNum(a.favorites_count)}</span></button>`);
      buttons.push(`<button type="button" class="act-btn primary" data-act="fork" title="Fork 为我的智能体">${icon('fork')}<span>Fork 为我的智能体</span></button>`);
    }
    if (compact) {
      buttons.push(`<button type="button" class="act-btn" data-act="copy-link">${icon('link')}复制分享链接</button>`);
      if (isOwner) buttons.push(`<a class="act-btn" href="#/studio/${agent.id}">${icon('edit')}编辑我的智能体</a>`);
    } else {
      buttons.push(`<button type="button" class="act-btn" data-act="copy-link">${icon('link')}复制链接</button>`);
      if (isOwner) buttons.push(`<a class="act-btn" href="#/studio/${agent.id}">${icon('edit')}编辑我的智能体</a>`);
      if (isPublic) buttons.push(`<a class="act-btn" href="#/share/${encodeURIComponent(slug)}">${icon('external')}独立分享页</a>`);
    }
    return buttons.join('');
  }

  function commentsCardHtml() {
    const user = auth.user;
    const canComment = isPublic;
    return `<section class="comments-card" id="comments">
      <div class="row-between" style="margin-bottom:14px;flex-wrap:wrap">
        <div class="card-title">${icon('message')}讨论与留言 <span class="badge badge-gray" data-comment-count>${fmtNum(state.commentTotal)}</span></div>
        <span class="small muted">登录后即可参与讨论${isOwner ? '，作为创作者你可以管理所有评论' : ''}</span>
      </div>
      ${!canComment ? '' : (logged
    ? `<form class="comment-form" data-comment-form>
          ${avatarHtml(user)}
          <div class="comment-form-main">
            <textarea class="textarea" data-comment-input maxlength="1000" placeholder="说点什么吧：向创作者提问、分享你的体验，或者提出改进建议…"></textarea>
            <div class="row-between" style="width:100%">
              <span class="char-count" data-comment-hint>0 / 1000</span>
              <button type="submit" class="btn btn-primary btn-sm">${icon('send')}发表评论</button>
            </div>
          </div>
        </form>`
    : `<div class="comment-login-hint">
          <span>${icon('lock')} 登录后即可发表评论，和创作者一起交流。</span>
          <a class="btn btn-primary btn-sm" href="#/login?next=${encodeURIComponent(baseHash)}">登录 / 注册</a>
        </div>`)}
      <div data-comment-list>${state.commentsLoading ? `<div class="loading-block" style="padding:20px 0"><div class="spinner"></div><span class="small">正在加载评论…</span></div>` : ''}</div>
    </section>`;
  }

  function commentsListHtml() {
    if (state.commentsError) {
      return `<div class="empty-inline">${esc(state.commentsError)} <button type="button" class="btn-link" data-comments-retry>重新加载</button></div>`;
    }
    if (!state.comments.length) {
      return `<div class="empty-inline">还没有评论，来发表第一条讨论吧。</div>`;
    }
    const myId = auth.user?.id;
    return state.comments.map((c) => {
      const u = c.user || {};
      return `<div class="comment-item" data-comment="${c.id}">
        ${avatarHtml(u)}
        <div class="comment-main">
          <div class="comment-head">
            <b>${esc(u.display_name || u.username || '蜂友')}</b>
            ${myId && u.id === myId ? '<span class="mine">我</span>' : ''}
            <span class="time">${timeAgo(c.created_at)}</span>
            ${c.can_delete ? `<button type="button" class="btn-link small" style="margin-left:auto;color:var(--muted)" data-comment-del="${c.id}">删除</button>` : ''}
          </div>
          <div class="comment-content">${esc(c.content)}</div>
        </div>
      </div>`;
    }).join('');
  }

  function renderComments() {
    const listEl = root.querySelector('[data-comment-list]');
    if (listEl) listEl.innerHTML = commentsListHtml();
    root.querySelectorAll('[data-comment-count]').forEach((el) => { el.textContent = fmtNum(state.commentTotal); });
  }

  function detailHtml() {
    const a = state.agent;
    const tags = (a.tags || []).filter(Boolean);
    const sideCards = `
      <section class="side-card">
        <h4>${icon('user')}创作者</h4>
        <div class="side-creator">
          ${avatarHtml(owner)}
          <div style="min-width:0">
            <div class="strong ellipsis">${esc(owner.display_name || '蜂友')}</div>
            <div class="small muted ellipsis">@${esc(owner.username || '')}</div>
          </div>
        </div>
        ${owner.bio ? `<div class="side-bio">${esc(owner.bio)}</div>` : ''}
        <div class="mt-12"><a class="btn btn-outline btn-sm btn-block" href="#/community?q=${encodeURIComponent(owner.display_name || '')}" style="justify-content:center">${icon('store')}TA 的全部作品</a></div>
      </section>
      <section class="side-card">
        <h4>${icon('info')}智能体信息</h4>
        <div class="fact-list">
          <div class="fact-row"><span>分类</span><b>${esc(a.category || '通用助手')}</b></div>
          <div class="fact-row"><span>协作方式</span><b>${strategyText}</b></div>
          <div class="fact-row"><span>团队规模</span><b>${a.agent_count} 个智能体</b></div>
          <div class="fact-row"><span>推理引擎</span><b>${esc(a.engine || '演示引擎')}</b></div>
          <div class="fact-row"><span>知识库</span><b>${a.knowledge_count} 个</b></div>
          <div class="fact-row"><span>MCP 工具</span><b>${a.mcp_count} 个</b></div>
          <div class="fact-row"><span>发布时间</span><b>${fmtDate(a.published_at)}</b></div>
          <div class="fact-row"><span>最近更新</span><b>${timeAgo(a.updated_at)}</b></div>
        </div>
      </section>
      <section class="side-card">
        <h4>${icon('share')}分享这个智能体</h4>
        <div class="share-box">
          <code data-share-url>${esc(shareUrl)}</code>
          <button type="button" class="icon-btn" data-act="copy-link" title="复制链接" aria-label="复制链接">${icon('copy')}</button>
        </div>
        <div class="small muted" style="margin-top:8px;line-height:1.6">${isPublic
    ? '公开智能体还会出现在社区广场，所有人都可以直接体验、点赞、收藏和 Fork。'
    : '仅通过链接可见，不会出现在社区广场和搜索结果中。'}</div>
      </section>
      <section class="side-card">
        <h4>${icon('trending-up')}体验数据</h4>
        <div class="side-stats">
          <div class="side-stat"><b data-view-count>${fmtNum(a.views)}</b><span>浏览</span></div>
          <div class="side-stat"><b data-like-count>${fmtNum(a.likes_count)}</b><span>点赞</span></div>
          <div class="side-stat"><b data-fav-count>${fmtNum(a.favorites_count)}</b><span>收藏</span></div>
          <div class="side-stat"><b data-fork-count>${fmtNum(a.fork_count)}</b><span>Fork</span></div>
        </div>
      </section>`;

    return `
      <div class="crumbs">
        <a href="#/community">${icon('store')}社区广场</a>${icon('chevron-right')}<span>${esc(a.name)}</span>
      </div>
      <div class="detail-grid">
        <div class="detail-main">
          <section class="agent-hero">
            <div class="agent-hero-top">
              <div class="agent-emoji-tile">${esc(a.emoji || '🤖')}</div>
              <div class="grow" style="min-width:0">
                <h1>${esc(a.name)}
                  ${!isPublic ? '<span class="badge badge-gray">仅链接可见</span>' : ''}
                  ${isOwner ? '<span class="badge badge-honey">我的作品</span>' : ''}
                </h1>
                <div class="agent-hero-meta">
                  <span class="badge badge-honey">${icon('tag')}${esc(a.category || '通用助手')}</span>
                  ${tags.map((t) => `<span class="badge badge-outline">${esc(t)}</span>`).join('')}
                  ${engineBadge(a.engine)}
                  <span class="badge badge-violet">${icon('tree')}${a.agent_count} 个智能体 · ${strategyText}</span>
                </div>
                <div class="agent-owner-line" style="margin-top:10px">
                  ${avatarHtml(owner, 'avatar-xs')}
                  <span>由 <b>${esc(owner.display_name || '蜂友')}</b> 创建 · 发布于 ${fmtDate(a.published_at)}</span>
                </div>
              </div>
            </div>
            <div class="agent-hero-desc">${esc(a.description || '创作者还没有填写介绍。')}</div>
            <div class="action-bar">${actionButtonsHtml()}</div>
          </section>

          <section class="embedded-chat-card">
            <div class="embedded-head">
              <b>${icon('chat')}在线体验</b>
              <span class="small muted row" style="gap:6px"><span class="dot dot-ok"></span>无需登录，直接对话 · 回复由智能体实时生成</span>
            </div>
            <div data-chat-mount></div>
          </section>

          ${(a.agents && a.agents.length) ? `<section>
            <div class="team-title">${icon('tree')}团队阵容 <span class="badge badge-honey">${a.agent_count} 个智能体</span> <span class="badge badge-gray">${strategyText}</span></div>
            <div class="team-cards">${a.agents.map(teamCardHtml).join('')}</div>
          </section>` : ''}

          ${isPublic ? commentsCardHtml() : ''}
        </div>
        <aside class="detail-side">${sideCards}</aside>
      </div>`;
  }

  function shareHtml() {
    const a = state.agent;
    const tags = (a.tags || []).filter(Boolean);
    const team = a.agents || [];
    return `
      <div class="share-top">
        <div class="row wrap" style="gap:8px;margin-left:auto">
          ${isPublic ? `<a class="btn btn-ghost btn-sm" href="#/agent/${encodeURIComponent(slug)}">${icon('store')}在社区查看</a>` : ''}
          <a class="btn btn-outline btn-sm" href="#/guide">${icon('compass')}使用指南</a>
          <a class="btn btn-primary btn-sm" href="#/studio/new">${icon('plus')}我也要做一个</a>
        </div>
      </div>

      <div class="share-hero">
        <section class="share-intro">
          <div class="agent-emoji-tile">${esc(a.emoji || '🤖')}</div>
          <h1>${esc(a.name)}</h1>
          <div class="share-desc">${esc(a.description || '创作者还没有填写介绍。')}</div>
          <div class="tags">
            <span class="tag"># ${esc(a.category || '通用助手')}</span>
            ${tags.map((t) => `<span class="tag"># ${esc(t)}</span>`).join('')}
            ${!isPublic ? '<span class="tag">仅链接可见</span>' : ''}
          </div>
          <div class="share-intro-owner">
            ${avatarHtml(owner)}
            <span>由 <b>${esc(owner.display_name || '蜂友')}</b> 创建 · 发布于 ${fmtDate(a.published_at)}</span>
          </div>
          <div class="share-intro-stats">
            <span><b data-view-count>${fmtNum(a.views)}</b>次体验</span>
            ${isPublic ? `<span><b data-like-count>${fmtNum(a.likes_count)}</b>人点赞</span>
            <span><b data-fav-count>${fmtNum(a.favorites_count)}</b>人收藏</span>
            <span><b data-fork-count>${fmtNum(a.fork_count)}</b>次 Fork</span>` : `<span><b>${a.agent_count}</b>个智能体协作</span>`}
          </div>
          <div class="share-actions">${actionButtonsHtml({ compact: true })}</div>
        </section>

        <div class="share-chat">
          <section class="embedded-chat-card">
            <div class="embedded-head">
              <b>${icon('chat')}在线体验</b>
              <span class="small muted row" style="gap:6px"><span class="dot dot-ok"></span>${esc(a.engine || '演示引擎')}${isOwner ? ' · 预览模式' : ' · 无需登录'}</span>
            </div>
            <div data-chat-mount></div>
          </section>
        </div>
      </div>

      <div class="share-two-col">
        <section class="share-section" style="margin-top:0">
          <div class="share-section-head">
            <div>
              <h2>${icon('sparkles')}试试这些提问</h2>
              <p>点击任意问题，立即在上方对话框里体验它。</p>
            </div>
          </div>
          ${prompts.length
    ? `<div class="prompt-gallery">${prompts.map((p) => `<button type="button" class="prompt-gallery-item" data-gallery-prompt="${esc(p)}">${icon('sparkles')}<span>${esc(p)}</span></button>`).join('')}</div>`
    : '<div class="empty-inline">直接在上方的对话框里输入你的问题，开始体验吧。</div>'}
        </section>

        <section class="share-section" style="margin-top:0">
          <div class="share-section-head">
            <div>
              <h2>${icon('layers')}能力速览</h2>
              <p>发布时公开的团队配置与能力。</p>
            </div>
          </div>
          <div class="side-card">
            <div class="fact-list">
              <div class="fact-row"><span>协作方式</span><b>${strategyText}</b></div>
              <div class="fact-row"><span>团队规模</span><b>${a.agent_count} 个智能体</b></div>
              <div class="fact-row"><span>推理引擎</span><b>${esc(a.engine || '演示引擎')}</b></div>
              <div class="fact-row"><span>知识库</span><b>${a.knowledge_count} 个</b></div>
              <div class="fact-row"><span>MCP 工具</span><b>${a.mcp_count} 个</b></div>
              <div class="fact-row"><span>分类</span><b>${esc(a.category || '通用助手')}</b></div>
              <div class="fact-row"><span>最近更新</span><b>${timeAgo(a.updated_at)}</b></div>
            </div>
          </div>
        </section>
      </div>

      ${team.length ? `<section class="share-section">
        <div class="share-section-head">
          <div>
            <h2>${icon('tree')}团队阵容</h2>
            <p>这个智能体由 ${a.agent_count} 个智能体组成，采用「${strategyText}」方式协同完成任务。</p>
          </div>
        </div>
        <div class="capability-grid">${team.map(capabilityCardHtml).join('')}</div>
      </section>` : ''}

      ${isPublic ? `<section class="share-section">${commentsCardHtml()}</section>` : ''}

      <section class="share-cta">
        <div>
          <h3>想拥有一个属于自己的智能体团队？</h3>
          <p>AgentHive 是开源的多智能体设计工坊：写好提示词，连接知识库与 MCP 工具，编排子智能体，一键发布分享。</p>
        </div>
        <div class="row wrap" style="gap:8px">
          <a class="btn btn-dark btn-lg" href="#/studio/new">${icon('sparkles')}免费创建智能体</a>
          ${isPublic ? `<a class="btn btn-outline btn-lg" href="#/agent/${encodeURIComponent(slug)}">${icon('store')}查看社区详情</a>` : ''}
        </div>
      </section>`;
  }

  root.innerHTML = `<div class="${wrapCls} ${mode === 'share' ? 'share-page' : ''}" data-agent-public>${mode === 'share' ? shareHtml() : detailHtml()}</div>`;

  /* ------------------------------ UI sync ------------------------------ */
  function updateActionUi() {
    const a = state.agent;
    root.querySelectorAll('[data-act="like"]').forEach((btn) => {
      btn.classList.toggle('active-like', Boolean(a.liked));
      btn.setAttribute('aria-pressed', a.liked ? 'true' : 'false');
      const label = btn.querySelector('[data-like-btn-label]');
      if (label) label.textContent = `${a.liked ? '已点赞' : '点赞'} ${fmtNum(a.likes_count)}`;
    });
    root.querySelectorAll('[data-act="favorite"]').forEach((btn) => {
      btn.classList.toggle('active-fav', Boolean(a.favorited));
      btn.setAttribute('aria-pressed', a.favorited ? 'true' : 'false');
      const label = btn.querySelector('[data-fav-btn-label]');
      if (label) label.textContent = `${a.favorited ? '已收藏' : '收藏'} ${fmtNum(a.favorites_count)}`;
    });
    root.querySelectorAll('[data-like-count]').forEach((el) => { el.textContent = fmtNum(a.likes_count); });
    root.querySelectorAll('[data-fav-count]').forEach((el) => { el.textContent = fmtNum(a.favorites_count); });
    root.querySelectorAll('[data-fork-count]').forEach((el) => { el.textContent = fmtNum(a.fork_count); });
    root.querySelectorAll('[data-view-count]').forEach((el) => { el.textContent = fmtNum(a.views); });
    root.querySelectorAll('[data-comment-count]').forEach((el) => { el.textContent = fmtNum(state.commentTotal); });
  }

  /* ------------------------------ chat ------------------------------ */
  const chatMount = root.querySelector('[data-chat-mount]');
  state.chat = createChat({
    mode: 'public',
    agent: {
      slug: agent.slug,
      name: agent.name,
      emoji: agent.emoji,
      engine: agent.engine,
      welcome_message: agent.welcome_message,
      suggested_prompts: agent.suggested_prompts,
    },
    conversationId: null,
    container: chatMount,
    onDone: () => { /* Reserved for analytics hooks. */ },
  });

  /* ------------------------------ view counter ------------------------------ */
  const viewKey = `agenthive_viewed_${slug}`;
  (async () => {
    let viewed = false;
    try { viewed = sessionStorage.getItem(viewKey) === '1'; } catch (_e) { viewed = false; }
    if (viewed) return;
    try {
      const res = await post(`/api/public/agents/${encodeURIComponent(slug)}/view`, {}, { auth: false });
      try { sessionStorage.setItem(viewKey, '1'); } catch (_e) { /* ignore */ }
      if (res && typeof res.views === 'number') {
        state.agent.views = res.views;
        updateActionUi();
      }
    } catch (_e) { /* View counting is best-effort. */ }
  })();

  /* ------------------------------ comments ------------------------------ */
  async function loadComments() {
    if (!isPublic) return;
    state.commentsLoading = true;
    state.commentsError = '';
    renderComments();
    try {
      const data = await get(`/api/community/agents/${encodeURIComponent(slug)}/comments`);
      state.comments = data.items || [];
      state.commentTotal = data.total ?? state.comments.length;
      state.commentsLoading = false;
    } catch (err) {
      state.commentsLoading = false;
      state.commentsError = err?.message || '评论加载失败，请稍后重试';
    }
    renderComments();
    updateActionUi();
  }

  async function submitComment(form) {
    if (state.busy.comment) return;
    const input = form.querySelector('[data-comment-input]');
    const btn = form.querySelector('button[type="submit"]');
    const hint = form.querySelector('[data-comment-hint]');
    const content = (input?.value || '').trim();
    if (!content) { toast('评论内容不能为空', 'info'); input?.focus(); return; }
    if (content.length > 1000) { toast('评论内容不能超过 1000 字', 'err'); return; }
    state.busy.comment = true;
    if (btn) btn.disabled = true;
    try {
      const res = await post(`/api/community/agents/${encodeURIComponent(slug)}/comments`, { content });
      state.comments.unshift(res.comment);
      state.commentTotal = res.total ?? (state.commentTotal + 1);
      state.commentsError = '';
      input.value = '';
      if (hint) hint.textContent = '0 / 1000';
      renderComments();
      updateActionUi();
      toast('评论已发布', 'ok');
    } catch (err) {
      toast(err?.message || '评论发布失败，请稍后重试', 'err');
    } finally {
      state.busy.comment = false;
      if (btn) btn.disabled = false;
    }
  }

  async function removeComment(commentId) {
    const ok = await confirmDialog({
      title: '删除这条评论？',
      message: '删除后无法恢复，其他用户将不再看到这条评论。',
      confirmText: '确认删除',
      danger: true,
    });
    if (!ok) return;
    try {
      const res = await del(`/api/community/comments/${commentId}`);
      state.comments = state.comments.filter((c) => c.id !== commentId);
      state.commentTotal = res.total ?? Math.max(0, state.commentTotal - 1);
      renderComments();
      updateActionUi();
      toast('评论已删除', 'ok');
    } catch (err) {
      toast(err?.message || '删除失败，请稍后重试', 'err');
    }
  }

  /* ------------------------------ actions ------------------------------ */
  function requireAuthFor(type) {
    if (auth.isLoggedIn()) return true;
    setPending({ type, slug });
    toast(`请先登录，登录后将自动继续${type === 'fork' ? ' Fork' : type === 'favorite' ? '收藏' : '点赞'}`, 'info', 2600);
    goLogin(location.hash || baseHash);
    return false;
  }

  function actionError(err) {
    toast(err?.message || '操作失败，请稍后重试', 'err');
  }

  async function toggleLike() {
    if (!isPublic || !requireAuthFor('like') || state.busy.like) return;
    state.busy.like = true;
    try {
      const res = await post(`/api/community/agents/${encodeURIComponent(slug)}/like`, {});
      state.agent.liked = Boolean(res.liked);
      state.agent.likes_count = res.likes_count;
      updateActionUi();
      toast(res.liked ? '已点赞，感谢你的支持' : '已取消点赞', 'ok', 1800);
    } catch (err) { actionError(err); } finally { state.busy.like = false; }
  }

  async function toggleFavorite() {
    if (!isPublic || !requireAuthFor('favorite') || state.busy.favorite) return;
    state.busy.favorite = true;
    try {
      const res = await post(`/api/community/agents/${encodeURIComponent(slug)}/favorite`, {});
      state.agent.favorited = Boolean(res.favorited);
      state.agent.favorites_count = res.favorites_count;
      updateActionUi();
      toast(res.favorited ? '已收藏，方便以后回来体验' : '已取消收藏', 'ok', 1800);
    } catch (err) { actionError(err); } finally { state.busy.favorite = false; }
  }

  async function forkAgent() {
    if (!isPublic || !requireAuthFor('fork') || state.busy.fork) return;
    state.busy.fork = true;
    try {
      const res = await post(`/api/community/agents/${encodeURIComponent(slug)}/fork`, {});
      state.agent.fork_count = res.fork_count;
      updateActionUi();
      toast(`已 Fork 为「${res.agent.name}」，正在打开设计工坊…`, 'ok', 2400);
      navigate(`/studio/${res.agent.id}`);
    } catch (err) { actionError(err); } finally { state.busy.fork = false; }
  }

  async function runPending() {
    const pending = takePending();
    if (!pending || pending.slug !== slug) return;
    if (!auth.isLoggedIn() || !isPublic) return;
    // Let the freshly rendered page settle, then continue the action the guest intended.
    // Like / favorite are "ensure on" actions here: never undo a like that already existed.
    if (pending.type === 'like') {
      if (!state.agent.liked) await toggleLike();
      else toast('已为你点赞', 'ok', 1600);
    } else if (pending.type === 'favorite') {
      if (!state.agent.favorited) await toggleFavorite();
      else toast('已为你收藏', 'ok', 1600);
    } else if (pending.type === 'fork') {
      await forkAgent();
    }
  }

  /* ------------------------------ events ------------------------------ */
  const onClick = (e) => {
    const actBtn = e.target.closest('[data-act]');
    if (actBtn) {
      const act = actBtn.dataset.act;
      if (act === 'like') { toggleLike(); return; }
      if (act === 'favorite') { toggleFavorite(); return; }
      if (act === 'fork') { forkAgent(); return; }
      if (act === 'copy-link') { copyText(shareUrl); return; }
    }
    const promptBtn = e.target.closest('[data-gallery-prompt]');
    if (promptBtn) {
      const prompt = promptBtn.getAttribute('data-gallery-prompt') || '';
      const chatEl = root.querySelector('.share-chat');
      if (window.innerWidth <= 1240 && chatEl) chatEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (prompt && state.chat && !state.chat.busy) state.chat.send(prompt);
      return;
    }
    const delBtn = e.target.closest('[data-comment-del]');
    if (delBtn) { removeComment(Number(delBtn.dataset.commentDel)); return; }
    if (e.target.closest('[data-comments-retry]')) { loadComments(); return; }
  };

  const onSubmit = (e) => {
    const form = e.target.closest?.('[data-comment-form]');
    if (form) {
      e.preventDefault();
      submitComment(form);
    }
  };
  const onInput = (e) => {
    const input = e.target.closest?.('[data-comment-input]');
    if (!input) return;
    const form = input.closest('[data-comment-form]');
    const hint = form?.querySelector('[data-comment-hint]');
    if (hint) hint.textContent = `${input.value.length} / 1000`;
  };

  root.addEventListener('click', onClick);
  root.addEventListener('submit', onSubmit);
  root.addEventListener('input', onInput);

  updateActionUi();
  const tasks = [loadComments(), runPending()];
  await Promise.allSettled(tasks);

  return () => {
    root.removeEventListener('click', onClick);
    root.removeEventListener('submit', onSubmit);
    root.removeEventListener('input', onInput);
    if (state.chat) state.chat.destroy();
  };
}
