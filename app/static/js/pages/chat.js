/* AgentHive — workbench chat page (#/chat/:agentId?conv=): private conversations + live trace. */
import { get, del } from '../api.js';
import { icon, esc, toast, confirmDialog, emptyState, loadingBlock, timeAgo, fmtNum } from '../ui.js';
import { createChat } from '../chat.js';
import { topbarHtml } from '../shell.js';
import { setTopbar } from '../router.js';

function parseId(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export async function render(root, ctx = {}) {
  const agentId = parseId(ctx.agentId);
  if (!agentId) {
    root.innerHTML = `<div class="page"><div class="card">${emptyState({
      iconName: 'alert',
      title: '对话地址无效',
      desc: '没有找到要调试的智能体，请从「我的智能体」重新进入。',
      action: `<a class="btn btn-primary" href="#/agents">${icon('bot')}返回我的智能体</a>`,
    })}</div></div>`;
    return undefined;
  }

  root.innerHTML = `<div class="page">${loadingBlock('正在加载智能体…')}</div>`;

  let agent;
  try {
    agent = await get(`/api/agents/${agentId}`);
  } catch (err) {
    root.innerHTML = `<div class="page"><div class="card">${emptyState({
      iconName: 'alert',
      title: '无法打开对话',
      desc: err?.message || '智能体不存在或已被删除。',
      action: `<a class="btn btn-primary" href="#/agents">${icon('bot')}返回我的智能体</a>`,
    })}</div></div>`;
    return undefined;
  }

  const state = {
    agent,
    conversations: [],
    activeConvId: parseId(ctx.convId),
    chat: null,
    busySwitch: false,
  };

  const actions = [
    agent.status === 'published' && agent.slug
      ? `<a class="btn btn-outline btn-sm hide-mobile" href="#/share/${encodeURIComponent(agent.slug)}" target="_blank" rel="noopener">${icon('external')}分享页</a>`
      : '',
    `<a class="btn btn-outline btn-sm hide-mobile" href="#/studio/${agent.id}">${icon('edit')}编辑智能体</a>`,
  ].join('');
  setTopbar(topbarHtml({
    title: '对话调试',
    sub: `与「${esc(agent.name)}」私密对话，对话记录会自动保存`,
    showNew: false,
    showGuide: false,
    actions,
  }));

  const kbCount = (agent.knowledge_ids || []).length;
  const mcpCount = (agent.mcp_servers || []).length;
  const childCount = (agent.child_ids || []).length;
  const strategyText = agent.strategy === 'pipeline' ? '流水线' : '主管调度';

  root.innerHTML = `
    <div class="page">
      <div class="chat-layout">
        <aside class="conv-panel" id="conv-panel" aria-label="对话记录">
          <div class="conv-head">
            <div class="row-between">
              <div class="strong row gap-6" style="gap:6px">${icon('history')}对话记录 <span class="badge badge-gray" data-conv-count>0</span></div>
              <button type="button" class="icon-btn conv-close" style="display:none" data-conv-close aria-label="关闭对话记录">${icon('x')}</button>
            </div>
            <button type="button" class="btn btn-primary btn-block" data-new-chat>${icon('plus')}新对话</button>
          </div>
          <div class="conv-list" data-conv-list></div>
        </aside>

        <section class="chat-main">
          <div class="chat-topbar">
            <button type="button" class="btn btn-outline btn-sm conv-toggle" data-conv-toggle>${icon('history')}记录</button>
            <div class="agent-emoji">${esc(agent.emoji || '🤖')}</div>
            <div class="grow" style="min-width:0">
              <h2 class="ellipsis">${esc(agent.name)}</h2>
              <div class="sub">
                <span class="badge badge-honey">${icon('cpu')}${esc(agent.engine || '演示引擎')}</span>
                <span class="badge badge-gray">${childCount ? `${childCount} 个子智能体 · ` : ''}${strategyText}</span>
                ${kbCount ? `<span class="badge badge-blue">${icon('book')}${kbCount} 个知识库</span>` : ''}
                ${mcpCount ? `<span class="badge badge-violet">${icon('plug')}${mcpCount} 个 MCP</span>` : ''}
              </div>
            </div>
            <a class="btn btn-outline btn-sm hide-mobile" href="#/studio/${agent.id}">${icon('edit')}编辑</a>
          </div>
          <div data-chat-mount style="flex:1;min-height:0;display:flex;flex-direction:column"></div>
        </section>
      </div>
    </div>`;

  const panelEl = root.querySelector('#conv-panel');
  const listEl = root.querySelector('[data-conv-list]');
  const countEl = root.querySelector('[data-conv-count]');
  const mountEl = root.querySelector('[data-chat-mount]');

  const closePanel = () => panelEl.classList.remove('open');
  const openPanel = () => panelEl.classList.add('open');

  function syncUrl(convId) {
    const target = convId ? `#/chat/${agentId}?conv=${convId}` : `#/chat/${agentId}`;
    history.replaceState(null, '', target);
  }

  function renderConvList() {
    countEl.textContent = String(state.conversations.length);
    if (!state.conversations.length) {
      listEl.innerHTML = `<div class="empty compact" style="padding:22px 10px">
        <div class="empty-art" style="width:44px;height:44px;border-radius:14px;margin-bottom:2px">${icon('message')}</div>
        <p class="small" style="font-size:12.5px">还没有对话记录。<br>在右侧输入问题，开始第一次调试吧。</p>
      </div>`;
      return;
    }
    listEl.innerHTML = state.conversations.map((c) => `
      <div class="conv-item ${c.id === state.activeConvId ? 'active' : ''}" data-conv="${c.id}" role="button" tabindex="0">
        <div class="conv-item-ico">${icon('message')}</div>
        <div class="conv-item-main">
          <div class="conv-item-title ellipsis">${esc(c.title || '新对话')}</div>
          <div class="conv-item-sub ellipsis">${timeAgo(c.updated_at)} · ${fmtNum(c.message_count)} 条消息</div>
        </div>
        <button type="button" class="icon-btn danger" data-conv-del="${c.id}" title="删除对话" aria-label="删除对话">${icon('trash')}</button>
      </div>`).join('');
  }

  async function loadConversations() {
    try {
      const data = await get(`/api/agents/${agentId}/conversations`);
      state.conversations = data.items || [];
      renderConvList();
    } catch (err) {
      listEl.innerHTML = `<div class="empty compact"><p class="small">${esc(err?.message || '对话记录加载失败')}</p></div>`;
    }
  }

  async function openConversation(convId, { initial = false } = {}) {
    if (!convId || !state.chat) return;
    if (state.chat.busy) {
      toast('正在生成回复，请稍后再切换对话', 'info');
      return;
    }
    if (!initial && convId === state.activeConvId) {
      closePanel();
      return;
    }
    state.busySwitch = true;
    try {
      const conv = await get(`/api/conversations/${convId}`);
      if (conv.agent_id !== agentId) throw new Error('该对话不属于当前智能体');
      state.activeConvId = conv.id;
      state.chat.setConversationId(conv.id);
      state.chat.setMessages(conv.messages || []);
      syncUrl(conv.id);
      renderConvList();
      closePanel();
    } catch (err) {
      if (initial) {
        // Stale or invalid conversation link — fall back to a fresh chat.
        state.activeConvId = null;
        state.chat.setConversationId(null);
        syncUrl(null);
        renderConvList();
      } else {
        toast(err?.message || '对话加载失败', 'err');
      }
    } finally {
      state.busySwitch = false;
    }
  }

  function startNewChat() {
    state.activeConvId = null;
    state.chat.reset();
    syncUrl(null);
    renderConvList();
    closePanel();
  }

  async function deleteConversation(convId) {
    const conv = state.conversations.find((c) => c.id === convId);
    const ok = await confirmDialog({
      title: `删除对话「${conv?.title || '新对话'}」？`,
      message: '删除后这段对话及其中所有消息将无法恢复。',
      confirmText: '确认删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await del(`/api/conversations/${convId}`);
      state.conversations = state.conversations.filter((c) => c.id !== convId);
      if (state.activeConvId === convId) {
        state.activeConvId = null;
        state.chat.reset();
        syncUrl(null);
      }
      renderConvList();
      toast('对话已删除', 'ok');
    } catch (err) {
      toast(err?.message || '删除失败', 'err');
    }
  }

  /* ------------------------------ events ------------------------------ */
  const onRootClick = (e) => {
    const delBtn = e.target.closest('[data-conv-del]');
    if (delBtn) {
      e.stopPropagation();
      deleteConversation(parseId(delBtn.dataset.convDel));
      return;
    }
    const convItem = e.target.closest('[data-conv]');
    if (convItem) {
      openConversation(parseId(convItem.dataset.conv));
      return;
    }
    if (e.target.closest('[data-new-chat]')) { startNewChat(); return; }
    if (e.target.closest('[data-conv-toggle]')) { panelEl.classList.toggle('open'); return; }
    if (e.target.closest('[data-conv-close]')) { closePanel(); return; }
  };
  const onRootKey = (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const convItem = e.target.closest?.('[data-conv]');
    if (convItem && e.target === convItem) {
      e.preventDefault();
      openConversation(parseId(convItem.dataset.conv));
    }
  };
  root.addEventListener('click', onRootClick);
  root.addEventListener('keydown', onRootKey);

  /* ------------------------------ chat ------------------------------ */
  state.chat = createChat({
    mode: 'private',
    agent: {
      id: agent.id,
      name: agent.name,
      emoji: agent.emoji,
      engine: agent.engine,
      welcome_message: agent.welcome_message,
      suggested_prompts: agent.suggested_prompts,
    },
    conversationId: null,
    container: mountEl,
    onConversation: (convId, title) => {
      if (convId && convId !== state.activeConvId) {
        state.activeConvId = convId;
        syncUrl(convId);
        // The conversation was just created on the server; refresh the list.
        loadConversations();
      } else if (convId && title) {
        // Keep the list title in sync without an extra request.
        const item = state.conversations.find((c) => c.id === convId);
        if (item && title && item.title !== title) { item.title = title; renderConvList(); }
      }
    },
    onDone: () => { loadConversations(); },
    onUnauthorized: () => { /* api.js triggers the global login redirect */ },
  });

  renderConvList();
  await loadConversations();
  if (state.activeConvId) {
    await openConversation(state.activeConvId, { initial: true });
  }

  return () => {
    root.removeEventListener('click', onRootClick);
    root.removeEventListener('keydown', onRootKey);
    if (state.chat) state.chat.destroy();
  };
}
