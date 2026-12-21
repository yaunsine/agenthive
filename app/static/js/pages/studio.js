/* AgentHive — agent design studio: persona, prompt, engine, resources, sub-agents, publish. */
import { get, post, put, downloadFromApi } from '../api.js';
import { icon, esc, toast, openModal, confirmDialog, setButtonLoading, copyText, timeAgo, loadingBlock } from '../ui.js';
import { navigate } from '../router.js';
import { setLeaveGuard, clearLeaveGuard } from '../session.js';

const CATEGORIES = ['研究分析', '营销增长', '效率工具', '客户服务', '研发提效', '教育学习', '内容创作', '生活助手', '通用助手'];
const EMOJIS = ['🤖', '🐝', '🔍', '✍️', '📈', '📚', '🎧', '💻', '🧭', '🧮', '🌐', '🎨', '⚖️', '🩺', '🎓', '🌱', '🧠', '🗂️', '📝', '🚀', '💡', '🛒', '🎬', '🗺️', '📊', '💬', '🍯', '🦊', '🛠️', '🧩'];
const TABS = [
  { key: 'basic', label: '基础人设', ico: 'user' },
  { key: 'prompt', label: '系统提示词', ico: 'file-text' },
  { key: 'engine', label: '模型引擎', ico: 'cpu' },
  { key: 'resources', label: '知识与工具', ico: 'book' },
  { key: 'team', label: '子智能体', ico: 'tree' },
];
const PROMPT_SNIPPETS = [
  { label: '输出格式要求', text: '\n\n## 输出格式\n- 先给出一句话结论；\n- 分点展开关键内容，每点配一个具体例子或依据；\n- 最后给出下一步行动建议。' },
  { label: '工作步骤', text: '\n\n## 工作步骤\n1. 先澄清目标、对象与限制条件，信息不足时先提出关键问题；\n2. 调用知识库或工具获取事实依据；\n3. 按结构整理结论，区分事实、推断与建议。' },
  { label: '语气与边界', text: '\n\n## 语气与边界\n- 使用简洁、专业、友好的中文；\n- 不编造数据与来源，不确定时明确说明；\n- 涉及医疗、法律、投资等专业决策时，提醒用户咨询专业人士。' },
  { label: '追问与澄清', text: '\n\n## 追问与澄清\n当用户提供的信息不足时，先提出不超过 3 个最关键的问题，再给出初步建议。' },
];

function cleanList(items, limit, maxLen) {
  const result = [];
  for (const item of items || []) {
    const value = String(item ?? '').trim().slice(0, maxLen);
    if (value && !result.includes(value)) result.push(value);
  }
  return result.slice(0, limit);
}

function defaultDraft() {
  return {
    name: '', emoji: '🤖', description: '', category: '通用助手', tags: [], system_prompt: '',
    welcome_message: '', suggested_prompts: [''], provider_id: null, model: '', use_demo: true,
    temperature: 0.5, strategy: 'supervisor', knowledge_ids: [], mcp_servers: [], child_ids: [],
  };
}

function draftFromAgent(agent) {
  return {
    name: agent.name || '',
    emoji: agent.emoji || '🤖',
    description: agent.description || '',
    category: agent.category || '通用助手',
    tags: [...(agent.tags || [])],
    system_prompt: agent.system_prompt || '',
    welcome_message: agent.welcome_message || '',
    suggested_prompts: [...(agent.suggested_prompts || [])],
    provider_id: agent.provider_id ?? null,
    model: agent.model || '',
    use_demo: Boolean(agent.use_demo),
    temperature: Number(agent.temperature ?? 0.5),
    strategy: agent.strategy || 'supervisor',
    knowledge_ids: [...(agent.knowledge_ids || [])],
    mcp_servers: (agent.mcp_servers || []).map((m) => ({ server_id: m.server_id, tools: Array.isArray(m.tools) ? [...m.tools] : null })),
    child_ids: [...(agent.child_ids || [])],
  };
}

function payloadOf(d) {
  return {
    name: String(d.name || '').trim(),
    emoji: String(d.emoji || '').trim() || '🤖',
    description: String(d.description || '').trim(),
    category: d.category || '通用助手',
    tags: cleanList(d.tags, 8, 20),
    system_prompt: String(d.system_prompt || '').trim(),
    welcome_message: String(d.welcome_message || '').trim(),
    suggested_prompts: cleanList(d.suggested_prompts, 6, 200),
    provider_id: d.use_demo ? null : (d.provider_id || null),
    model: d.use_demo ? '' : String(d.model || '').trim(),
    use_demo: Boolean(d.use_demo),
    temperature: Math.max(0, Math.min(1.5, Number(d.temperature) || 0)),
    strategy: d.strategy === 'pipeline' ? 'pipeline' : 'supervisor',
    knowledge_ids: [...new Set(d.knowledge_ids || [])],
    mcp_servers: (d.mcp_servers || []).map((m) => ({
      server_id: m.server_id,
      tools: Array.isArray(m.tools) ? [...new Set(m.tools)] : null,
    })),
    child_ids: [...new Set(d.child_ids || [])],
  };
}

function buildTemplatePrompt(draft) {
  const name = draft.name.trim() || '智能体';
  const cat = draft.category || '通用助手';
  const desc = draft.description.trim() || `帮助用户高效完成${cat}相关的任务`;
  return `你是「${name}」，一名专业的${cat}助手。${desc}

## 工作原则
1. 先理解用户的真实目标与限制条件，信息不足时先提出关键问题；
2. 回答要具体、可执行，先给结论，再展开依据；
3. 不编造数据、案例或来源，不确定时明确说明并给出验证方法。

## 工作步骤
1. 用一句话复述你理解的任务目标；
2. 拆解问题并逐步分析，需要事实依据时先使用可用的知识库或工具；
3. 按输出格式给出最终答复。

## 输出格式
- 先给出一句话结论；
- 分点展开关键内容，每点配一个具体例子或依据；
- 最后给出下一步行动建议。

## 语气与边界
- 使用简洁、专业、友好的中文；
- 不讨论与本职责无关或违规的内容；
- 涉及医疗、法律、投资等专业决策时，提醒用户咨询专业人士。`;
}

export async function render(root, ctx = {}) {
  const state = {
    isNew: ctx.agentId === 'new',
    agentId: ctx.agentId === 'new' ? null : Number(ctx.agentId),
    agent: null,
    providers: [], env: { configured: false, model: '', provider: '' },
    kbs: [], servers: [], agents: [],
    tab: 'basic', saving: false,
  };
  let draft = defaultDraft();
  let savedJson = '';
  let disposed = false;

  root.innerHTML = `<div class="page">${loadingBlock('正在准备设计工坊…')}</div>`;

  /* ------------------------------ load data ------------------------------ */
  try {
    const tasks = [
      get('/api/providers'),
      get('/api/knowledge-bases'),
      get('/api/mcp-servers'),
      get('/api/agents'),
    ];
    if (!state.isNew) tasks.push(get(`/api/agents/${state.agentId}`));
    const [providersData, kbsData, mcpData, agentsData, agentData] = await Promise.all(tasks);
    if (disposed) return;
    state.providers = providersData.items || [];
    state.env = providersData.env || state.env;
    state.kbs = kbsData.items || [];
    state.servers = mcpData.items || [];
    state.agents = agentsData.items || [];
    if (!state.isNew) {
      state.agent = agentData;
      draft = draftFromAgent(agentData);
    }
  } catch (err) {
    root.innerHTML = `<div class="page"><div class="empty"><div class="empty-art">${icon('alert')}</div><h3>无法打开设计工坊</h3><p>${esc(err?.message || '智能体不存在或服务不可用')}</p><div class="mt-8"><a class="btn btn-primary" href="#/agents">${icon('arrow-left')}返回我的智能体</a></div></div></div>`;
    return;
  }

  savedJson = JSON.stringify(payloadOf(draft));

  /* ------------------------------ page chrome ------------------------------ */
  root.innerHTML = `<div class="page">
    <div class="studio-top">
      <a class="back-link" href="#/agents">${icon('arrow-left')}我的智能体</a>
      <div class="studio-title-emoji" data-top-emoji>${esc(draft.emoji)}</div>
      <div style="min-width:0">
        <div class="studio-title ellipsis" data-top-name>${esc(draft.name || '未命名智能体')}</div>
        <div class="studio-title-sub" data-save-state></div>
      </div>
      <div class="studio-top-actions">
        <a class="btn btn-ghost btn-sm hide-mobile" href="#/guide">${icon('compass')}设计指南</a>
        <button type="button" class="btn btn-outline" data-action="test-chat">${icon('play')}对话测试</button>
        <button type="button" class="btn btn-primary" data-action="save">${icon('save')}保存</button>
      </div>
    </div>
    <div class="studio-layout">
      <div class="studio-editor">
        <div class="studio-tabs" data-studio-tabs role="tablist"></div>
        <div data-studio-panel></div>
      </div>
      <aside class="studio-side" data-studio-side></aside>
    </div>
  </div>`;

  const panelEl = root.querySelector('[data-studio-panel]');
  const tabsEl = root.querySelector('[data-studio-tabs]');
  const sideEl = root.querySelector('[data-studio-side]');
  const saveBtn = root.querySelector('[data-action="save"]');
  const testBtn = root.querySelector('[data-action="test-chat"]');
  const saveStateEl = root.querySelector('[data-save-state]');
  const topEmojiEl = root.querySelector('[data-top-emoji]');
  const topNameEl = root.querySelector('[data-top-name]');

  /* ------------------------------ derived helpers ------------------------------ */
  const isDirty = () => JSON.stringify(payloadOf(draft)) !== savedJson;
  const providerById = (id) => state.providers.find((p) => p.id === id) || null;
  const serverById = (id) => state.servers.find((s) => s.id === id) || null;
  const agentById = (id) => state.agents.find((a) => a.id === id) || null;
  const engineLabel = () => (draft.use_demo ? '演示引擎' : (draft.model.trim() || providerById(draft.provider_id)?.default_model || '自动模型'));
  const strategyLabel = (s = draft.strategy) => (s === 'pipeline' ? '流水线' : '主管调度');
  const shareUrl = (slug) => `${location.origin}/share/${slug}`;

  function stepDone(key) {
    if (key === 'basic') return Boolean(draft.name.trim() && draft.description.trim());
    if (key === 'prompt') return draft.system_prompt.trim().length >= 10;
    if (key === 'engine') return draft.use_demo || Boolean(draft.provider_id) || state.env.configured;
    if (key === 'resources') return draft.knowledge_ids.length > 0 || draft.mcp_servers.length > 0;
    if (key === 'team') return draft.child_ids.length > 0;
    return false;
  }

  /* ------------------------------ tabs ------------------------------ */
  function tabsHtml() {
    return TABS.map((t, i) => {
      const done = stepDone(t.key);
      return `<button type="button" class="studio-tab ${state.tab === t.key ? 'active' : ''} ${done ? 'done' : ''}" data-tab="${t.key}" role="tab" aria-selected="${state.tab === t.key}">
        <span class="tnum">${done ? icon('check') : i + 1}</span><span>${esc(t.label)}</span>
      </button>`;
    }).join('');
  }

  /* ------------------------------ panel: basic ------------------------------ */
  function basicPanelHtml() {
    return `<div class="studio-panel">
      <section class="panel-card">
        <div class="panel-card-head"><div><h3>${icon('user')}基本信息</h3><p>这些内容会展示在社区卡片、独立分享页与对话窗口里，帮助体验者快速了解它。</p></div></div>
        <div class="panel-grid">
          <div class="field span-2">
            <label class="field-label">智能体头像</label>
            <div class="emoji-picker">${EMOJIS.map((e) => `<button type="button" class="emoji-opt ${draft.emoji === e ? 'active' : ''}" data-emoji="${e}" aria-label="选择头像 ${e}">${e}</button>`).join('')}</div>
            <div class="emoji-custom">
              <input class="input" data-field="emoji" data-emoji-custom maxlength="8" value="${esc(draft.emoji)}" aria-label="自定义头像 emoji">
              <span class="small muted">点击上方挑选，或在左侧输入任意 emoji</span>
            </div>
          </div>
          <div class="field">
            <label class="field-label">智能体名称 <span class="req">*</span></label>
            <input class="input input-lg" data-field="name" data-focus="name" maxlength="100" value="${esc(draft.name)}" placeholder="例如：行业研究小分队" autocomplete="off">
            <div class="field-hint">好名字能让体验者一眼知道它能帮你做什么。</div>
          </div>
          <div class="field">
            <label class="field-label">分类</label>
            <select class="select" data-field="category">${CATEGORIES.map((c) => `<option value="${esc(c)}" ${c === draft.category ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
            <div class="field-hint">分类会用于社区广场的筛选与排行。</div>
          </div>
          <div class="field span-2">
            <label class="field-label">一句话介绍 <span class="req">*</span><span class="char-count" style="margin-left:auto" data-count-for="description">${draft.description.length}/600</span></label>
            <textarea class="textarea" data-field="description" rows="3" maxlength="600" placeholder="用 1-3 句话说明它是谁、擅长什么、适合什么场景。">${esc(draft.description)}</textarea>
            <div class="field-hint">发布后，这段介绍会出现在社区卡片和分享页的顶部。</div>
          </div>
          <div class="field span-2">
            <label class="field-label">标签 <span class="opt">最多 8 个</span></label>
            <div class="tag-input-wrap">
              ${draft.tags.map((t, i) => `<span class="chip chip-honey">${esc(t)}<button type="button" class="tag-remove" data-remove-tag="${i}" aria-label="移除标签 ${esc(t)}">${icon('x')}</button></span>`).join('')}
              <input class="input input-sm" style="width:200px" data-tag-input maxlength="20" placeholder="${draft.tags.length >= 8 ? '已添加 8 个标签' : '输入标签后按回车添加'}" ${draft.tags.length >= 8 ? 'disabled' : ''} autocomplete="off">
            </div>
            <div class="field-hint">按回车或逗号添加标签，例如「行业研究」「周报」「客服质检」。</div>
          </div>
        </div>
      </section>
      <section class="panel-card">
        <div class="panel-card-head"><div><h3>${icon('message')}对话开场</h3><p>用户打开对话时看到的第一印象，以及可以一键点击的示例问题。</p></div></div>
        <div class="stack">
          <div class="field">
            <label class="field-label">欢迎语</label>
            <textarea class="textarea" data-field="welcome_message" rows="2" maxlength="2000" placeholder="例如：你好，我是……告诉我你想解决的问题，我会为你……">${esc(draft.welcome_message)}</textarea>
            <div class="field-hint">留空时会自动使用默认欢迎语。</div>
          </div>
          <div class="field">
            <label class="field-label">示例问题 <span class="opt">最多 6 个</span><span class="char-count" style="margin-left:auto">${Math.min(draft.suggested_prompts.length, 6)}/6</span></label>
            <div class="stack gap-8">
              ${draft.suggested_prompts.map((p, i) => `<div class="prompt-row">
                <span class="prompt-idx">${i + 1}</span>
                <input class="input" data-prompt-idx="${i}" maxlength="200" value="${esc(p)}" placeholder="例如：帮我分析一下 2026 年新能源汽车出海的机会与风险" autocomplete="off">
                <button type="button" class="icon-btn danger" data-remove-prompt="${i}" aria-label="删除示例问题" ${draft.suggested_prompts.length <= 1 ? 'disabled style="opacity:.35"' : ''}>${icon('x')}</button>
              </div>`).join('')}
            </div>
            <div><button type="button" class="btn btn-outline btn-sm mt-8" data-add-prompt ${draft.suggested_prompts.length >= 6 ? 'disabled' : ''}>${icon('plus')}添加示例问题</button></div>
          </div>
        </div>
      </section>
    </div>`;
  }

  /* ------------------------------ panel: prompt ------------------------------ */
  function promptPanelHtml() {
    return `<div class="studio-panel">
      <section class="panel-card">
        <div class="panel-card-head">
          <div><h3>${icon('file-text')}系统提示词</h3><p>告诉智能体它是谁、要完成什么、按什么步骤与格式输出。写得越具体，回答越稳定。</p></div>
          <button type="button" class="btn btn-soft btn-sm" data-prompt-template>${icon('sparkles')}一键套用模板</button>
        </div>
        <div class="field">
          <textarea class="textarea code" data-field="system_prompt" rows="16" placeholder="你是一位……&#10;&#10;## 工作步骤&#10;1. ……&#10;&#10;## 输出格式&#10;……">${esc(draft.system_prompt)}</textarea>
          <div class="field-hint">支持 Markdown 结构（## 小标题、编号列表）。这段提示词只用于驱动智能体，不会原样展示给体验者。</div>
          <div class="var-chips">
            <span class="small muted" style="align-self:center;margin-right:2px">快捷插入：</span>
            ${PROMPT_SNIPPETS.map((s, i) => `<button type="button" class="var-chip" data-insert-snippet="${i}">+ ${esc(s.label)}</button>`).join('')}
          </div>
        </div>
      </section>
      <section class="panel-card">
        <div class="panel-card-head"><div><h3>${icon('layers')}高质量提示词的四个要素</h3><p>参考下面的结构来补充你的提示词，往往比堆砌形容词更有效。</p></div></div>
        <div class="capability-grid">
          <div class="capability-card"><div class="cap-ico">${icon('user')}</div><b>角色与目标</b><span>说明它是谁、服务哪类用户、要达成什么结果，避免职责模糊。</span></div>
          <div class="capability-card"><div class="cap-ico">${icon('workflow')}</div><b>工作步骤</b><span>把完成任务的过程拆成 3-5 步，让智能体知道先做什么、再做什么。</span></div>
          <div class="capability-card"><div class="cap-ico">${icon('file-text')}</div><b>输出格式</b><span>明确结构（结论 + 要点 + 行动建议）、篇幅与语言风格，减少随意发挥。</span></div>
        </div>
        <div class="side-tip mt-16">${icon('shield')}<div>边界同样重要：告诉智能体哪些事情不能做、不确定时如何说明、缺少信息时先追问而不是编造。</div></div>
      </section>
    </div>`;
  }

  /* ------------------------------ panel: engine ------------------------------ */
  function realModelOptions() {
    const prov = providerById(draft.provider_id);
    if (prov) {
      const list = [...(prov.models || [])];
      if (prov.default_model && !list.includes(prov.default_model)) list.unshift(prov.default_model);
      return list;
    }
    const all = [];
    for (const p of state.providers) {
      for (const m of p.models || []) if (!all.includes(m)) all.push(m);
    }
    if (state.env.configured && state.env.model && !all.includes(state.env.model)) all.unshift(state.env.model);
    return all;
  }

  function enginePanelHtml() {
    const hasEngine = state.providers.length > 0 || state.env.configured;
    const realSection = draft.use_demo ? `
      <section class="panel-card">
        <div class="banner banner-green">${icon('circle-check')}<div><b>演示引擎已就绪。</b> 无需任何 API Key，就能完整体验知识库检索、MCP 工具调用与子智能体协作过程；发布到社区后，访问者也能免登录直接体验。</div></div>
        <div class="side-tip mt-16">${icon('info')}<div>想让智能体真正理解复杂提示词、自由对话并使用真实模型能力？切换到「真实大模型」，在「模型配置」里添加任意 OpenAI 兼容服务商即可。</div></div>
      </section>` : `
      <section class="panel-card">
        <div class="panel-card-head"><div><h3>${icon('sliders')}模型参数</h3><p>选择服务商与模型。密钥会加密保存在服务器，不会出现在分享页或导出的配置包里。</p></div><a class="btn btn-outline btn-sm" href="#/models">${icon('key')}管理模型服务商</a></div>
        ${!hasEngine ? `<div class="banner banner-red mb-16">${icon('alert')}<div><b>还没有可用的模型服务商。</b> 请先到「模型配置」添加一个 OpenAI 兼容服务商，或在上方切回演示引擎。 <a class="btn-link" href="#/models">去配置 →</a></div></div>` : ''}
        <div class="panel-grid">
          <div class="field">
            <label class="field-label">模型服务商</label>
            <select class="select" data-field="provider_id">
              <option value="" ${draft.provider_id == null ? 'selected' : ''}>自动：使用服务器环境变量模型${state.env.configured ? `（${esc(state.env.provider)} / ${esc(state.env.model)}）` : '（未配置）'}</option>
              ${state.providers.map((p) => `<option value="${p.id}" ${draft.provider_id === p.id ? 'selected' : ''}>${esc(p.name)}${p.default_model ? ` · ${esc(p.default_model)}` : ''}</option>`).join('')}
            </select>
            <div class="field-hint">${state.env.configured ? `环境变量模型当前可用：${esc(state.env.provider)} / ${esc(state.env.model)}。` : '未检测到环境变量模型，可选择一个已添加的服务商。'}</div>
          </div>
          <div class="field">
            <label class="field-label">模型名称</label>
            <input class="input" data-field="model" list="studio-model-list" value="${esc(draft.model)}" placeholder="例如 gpt-4o-mini / deepseek-chat" autocomplete="off">
            <datalist id="studio-model-list">${realModelOptions().map((m) => `<option value="${esc(m)}"></option>`).join('')}</datalist>
            <div class="field-hint">留空则使用所选服务商的默认模型。</div>
          </div>
          <div class="field span-2">
            <label class="field-label">温度（创造性）<span class="char-count" style="margin-left:auto">越高越发散，越低越稳定</span></label>
            <div class="temp-row">
              <span class="small muted">稳定</span>
              <input type="range" min="0" max="1.5" step="0.1" value="${Number(draft.temperature).toFixed(1)}" data-temp aria-label="温度">
              <span class="small muted">创意</span>
              <span class="temp-val" data-temp-val>${Number(draft.temperature).toFixed(1)}</span>
            </div>
            <div class="field-hint">建议值 0.3–0.8：写报告、做分析用较低温度；头脑风暴与文案创作可以适当调高。</div>
          </div>
        </div>
      </section>
      <section class="panel-card">
        <div class="panel-card-head"><div><h3>${icon('info')}真实模型如何工作</h3></div></div>
        <div class="capability-grid">
          <div class="capability-card"><div class="cap-ico">${icon('book')}</div><b>自动调用知识库</b><span>挂载知识库后，模型会在需要时先检索相关片段，再结合结果作答。</span></div>
          <div class="capability-card"><div class="cap-ico">${icon('plug')}</div><b>自动调用 MCP 工具</b><span>模型可以自主决定调用哪个 MCP 工具、传什么参数，并基于工具结果继续推理。</span></div>
          <div class="capability-card"><div class="cap-ico">${icon('tree')}</div><b>自主委派子智能体</b><span>主管模型会根据任务需要，把子任务交给合适的子智能体并汇总它们的成果。</span></div>
        </div>
      </section>`;
    return `<div class="studio-panel">
      <section class="panel-card">
        <div class="panel-card-head"><div><h3>${icon('cpu')}运行引擎</h3><p>演示引擎零配置即可体验全部交互流程；接入真实大模型后，智能体会按提示词真正理解与生成。</p></div></div>
        <div class="engine-cards">
          <div class="option-card ${draft.use_demo ? 'selected' : ''}" data-engine="demo" role="radio" tabindex="0" aria-checked="${draft.use_demo}">
            <span class="opt-radio"></span>
            <div>
              <div class="option-title">${icon('zap')}演示引擎 <span class="badge badge-honey">零配置 · 推荐体验</span></div>
              <div class="option-desc">不需要任何 API Key。演示引擎会根据提示词、知识库与 MCP 工具生成结构化的演示回复，并完整展示检索、工具调用与子智能体协作过程，适合先跑通流程、公开分享与社区体验。</div>
            </div>
          </div>
          <div class="option-card ${!draft.use_demo ? 'selected' : ''}" data-engine="real" role="radio" tabindex="0" aria-checked="${!draft.use_demo}">
            <span class="opt-radio"></span>
            <div>
              <div class="option-title">${icon('sparkles')}真实大模型 <span class="badge badge-blue">OpenAI 兼容</span></div>
              <div class="option-desc">使用你配置的 OpenAI 兼容服务商（OpenAI、DeepSeek、通义千问、Ollama 等）。模型会真正阅读提示词、调用知识库与 MCP 工具，并自主决定是否委派给子智能体。</div>
            </div>
          </div>
        </div>
      </section>
      ${realSection}
    </div>`;
  }

  /* ------------------------------ panel: resources ------------------------------ */
  function kbPickHtml(kb) {
    const sel = draft.knowledge_ids.includes(kb.id);
    return `<div class="pick-card ${sel ? 'selected' : ''}" data-toggle-kb="${kb.id}" role="checkbox" aria-checked="${sel}" tabindex="0">
      <div class="pick-emoji">${esc(kb.emoji || '📚')}</div>
      <div class="pick-main">
        <div class="pick-name">${esc(kb.name)} ${sel ? '<span class="badge badge-honey">已挂载</span>' : ''}</div>
        <div class="pick-meta clamp-2">${esc(kb.description || '暂无描述')}</div>
        <div class="pick-sub">${icon('file-text')}${kb.doc_count} 篇文档 · ${kb.chunk_count} 个切片
          ${kb.kind === 'external' ? `<span class="badge badge-blue">${kb.provider === 'dify' ? 'Dify' : 'RAGFlow'}</span>` : '<span class="badge badge-outline">内置知识库</span>'}
        </div>
      </div>
    </div>`;
  }

  function mcpPickHtml(server) {
    const link = draft.mcp_servers.find((m) => m.server_id === server.id);
    const sel = Boolean(link);
    const tools = server.tools || [];
    const dotCls = server.last_status === 'ok' ? 'dot-ok' : server.last_status === 'error' ? 'dot-err' : 'dot-unknown';
    let toolArea = '';
    if (sel) {
      const allOn = link.tools === null;
      toolArea = `<div class="tool-select">
        <span class="small muted">允许调用：</span>
        <button type="button" class="tool-chip ${allOn ? 'on' : ''}" data-tool-all="${server.id}">全部工具</button>
        ${tools.map((t) => {
          const on = allOn || link.tools.includes(t.name);
          return `<button type="button" class="tool-chip ${on ? 'on' : ''}" data-tool-chip="${server.id}|${esc(t.name)}" title="${esc(t.description || t.name)}">${on ? icon('check') : ''}${esc(t.name)}</button>`;
        }).join('')}
        ${!tools.length ? '<span class="small faint">尚未发现工具，请先到 MCP 页测试连接</span>' : ''}
      </div>`;
    }
    return `<div class="pick-card ${sel ? 'selected' : ''}" data-toggle-mcp="${server.id}" role="checkbox" aria-checked="${sel}" tabindex="0">
      <div class="pick-emoji">${server.is_builtin ? '🧰' : '🔌'}</div>
      <div class="pick-main">
        <div class="pick-name">${esc(server.name)} ${sel ? '<span class="badge badge-honey">已挂载</span>' : ''}${server.is_builtin ? '<span class="badge badge-ink">内置</span>' : ''}</div>
        <div class="pick-meta clamp-2">${esc(server.description || '暂无描述')}</div>
        <div class="pick-sub"><span class="dot ${dotCls}"></span>${server.transport === 'stdio' ? 'stdio' : server.transport === 'sse' ? 'SSE' : 'HTTP'} · ${server.tool_count} 个工具</div>
        ${toolArea}
      </div>
    </div>`;
  }

  function resourcesPanelHtml() {
    const kbArea = state.kbs.length
      ? `<div class="pick-grid">${state.kbs.map(kbPickHtml).join('')}</div>`
      : `<div class="empty-inline">你还没有知识库。知识库可以让智能体基于你的私有文档回答，点击右上角「管理知识库」创建并上传文档。</div>`;
    const mcpArea = state.servers.length
      ? `<div class="pick-grid">${state.servers.map(mcpPickHtml).join('')}</div>`
      : `<div class="empty-inline">还没有可用的 MCP 服务，点击右上角「管理 MCP 服务」添加。</div>`;
    return `<div class="studio-panel">
      <section class="panel-card">
        <div class="panel-card-head">
          <div><h3>${icon('book')}知识库 <span class="badge badge-outline">${draft.knowledge_ids.length}/12</span></h3><p>智能体会先检索已挂载的知识库再回答。演示引擎会展示命中的来源文档，真实模型会自动调用检索工具。</p></div>
          <a class="btn btn-outline btn-sm" href="#/knowledge">管理知识库${icon('chevron-right')}</a>
        </div>
        ${kbArea}
      </section>
      <section class="panel-card">
        <div class="panel-card-head">
          <div><h3>${icon('plug')}MCP 工具 <span class="badge badge-outline">${draft.mcp_servers.length}/12</span></h3><p>挂载 MCP 服务后，模型可以自主调用其中的工具；你也可以只勾选允许该智能体使用的工具。</p></div>
          <a class="btn btn-outline btn-sm" href="#/mcp">管理 MCP 服务${icon('chevron-right')}</a>
        </div>
        ${mcpArea}
      </section>
      <div class="side-tip">${icon('info')}<div>提示：知识库与 MCP 工具可以同时挂载到多个智能体。子智能体自身的知识库与工具，会在它被委派任务时一起生效。</div></div>
    </div>`;
  }

  /* ------------------------------ panel: team ------------------------------ */
  function childResolved(id) {
    return agentById(id) || { id, name: '已删除的智能体', emoji: '❓', description: '这个智能体已不存在，请将它移出团队。', engine: '—', knowledge_ids: [], mcp_servers: [] };
  }

  function teamPanelHtml() {
    const childrenHtml = draft.child_ids.length
      ? `<div class="child-list">${draft.child_ids.map((id, i) => {
        const c = childResolved(id);
        const caps = [];
        if ((c.knowledge_ids || []).length) caps.push(`<span class="chip">${icon('book')}${c.knowledge_ids.length} 个知识库</span>`);
        if ((c.mcp_servers || []).length) caps.push(`<span class="chip">${icon('plug')}${c.mcp_servers.length} 个 MCP</span>`);
        return `<div class="child-row">
          <div class="child-order">
            <button type="button" data-child-up="${i}" ${i === 0 ? 'disabled' : ''} aria-label="上移">${icon('chevron-up')}</button>
            <button type="button" data-child-down="${i}" ${i === draft.child_ids.length - 1 ? 'disabled' : ''} aria-label="下移">${icon('chevron-down')}</button>
          </div>
          ${draft.strategy === 'pipeline' ? `<div class="child-step">${i + 1}</div>` : `<div class="pick-emoji">${esc(c.emoji || '🤖')}</div>`}
          <div class="child-info">
            <div class="child-name">${esc(c.name)} <span class="badge badge-outline">${esc(c.engine || '演示引擎')}</span>${caps.join('')}</div>
            <div class="child-desc clamp-2">${esc(c.description || '暂无描述')}</div>
          </div>
          <button type="button" class="icon-btn danger" data-child-remove="${i}" aria-label="移出团队">${icon('x')}</button>
        </div>`;
      }).join('')}</div>`
      : `<div class="empty-inline">还没有子智能体。当前智能体会独立完成所有任务；从下方挑选成员，或在「我的智能体」中创建专门负责某一步的子智能体。</div>`;

    const candidates = state.agents.filter((a) => a.id !== state.agentId && !draft.child_ids.includes(a.id));
    const candidatesHtml = candidates.length
      ? `<div class="pick-grid">${candidates.map((a) => `<div class="pick-card" data-add-child="${a.id}" role="button" tabindex="0">
          <div class="pick-emoji">${esc(a.emoji || '🤖')}</div>
          <div class="pick-main">
            <div class="pick-name">${esc(a.name)} <span class="badge badge-outline">${esc(a.engine || '演示引擎')}</span></div>
            <div class="pick-meta clamp-2">${esc(a.description || '暂无描述')}</div>
            <div class="pick-sub">${icon('plus')}点击加入团队${(a.knowledge_ids || []).length ? ` · ${a.knowledge_ids.length} 个知识库` : ''}${(a.mcp_servers || []).length ? ` · ${a.mcp_servers.length} 个 MCP` : ''}</div>
          </div>
        </div>`).join('')}</div>`
      : `<div class="empty-inline">没有可添加的智能体了。你可以先保存当前智能体，再去创建一个专门负责某一步的子智能体。</div>`;

    return `<div class="studio-panel">
      <section class="panel-card">
        <div class="panel-card-head"><div><h3>${icon('workflow')}协作策略</h3><p>挂载子智能体后，当前智能体作为团队主管决定如何组织协作。</p></div></div>
        <div class="engine-cards">
          <div class="option-card ${draft.strategy === 'supervisor' ? 'selected' : ''}" data-strategy="supervisor" role="radio" tabindex="0" aria-checked="${draft.strategy === 'supervisor'}">
            <span class="opt-radio"></span>
            <div>
              <div class="option-title">${icon('tree')}主管调度 <span class="badge badge-honey">推荐</span></div>
              <div class="option-desc">主管先理解任务，再决定把哪些子任务委派给哪些子智能体，最后把成果去重、整合成完整答复。适合分工明确、需要灵活判断的团队。</div>
            </div>
          </div>
          <div class="option-card ${draft.strategy === 'pipeline' ? 'selected' : ''}" data-strategy="pipeline" role="radio" tabindex="0" aria-checked="${draft.strategy === 'pipeline'}">
            <span class="opt-radio"></span>
            <div>
              <div class="option-title">${icon('layers')}流水线</div>
              <div class="option-desc">按列表顺序依次执行每个子智能体，前一步的成果会作为后一步的输入，最后由当前智能体汇总输出。适合步骤固定的流程，例如「先规划 → 再检查 → 再润色」。</div>
            </div>
          </div>
        </div>
      </section>
      <section class="panel-card">
        <div class="panel-card-head"><div><h3>${icon('tree')}子智能体团队 <span class="badge badge-outline">${draft.child_ids.length}/12</span></h3><p>${draft.strategy === 'pipeline' ? '按下面的顺序依次执行，可用左侧箭头调整先后顺序。' : '主管会根据子智能体的名称与描述决定委派对象，可用左侧箭头调整优先顺序。'}</p></div></div>
        ${childrenHtml}
      </section>
      <section class="panel-card">
        <div class="panel-card-head"><div><h3>${icon('plus')}添加子智能体</h3><p>成员自身的提示词、知识库与 MCP 工具会在被委派时一起生效。</p></div></div>
        ${candidatesHtml}
      </section>
      <div class="side-tip">${icon('info')}<div>协作过程完全可见：在对话调试或分享页提问时，可以看到每一次委派与子智能体的输出。最多支持 12 个子智能体。</div></div>
    </div>`;
  }

  /* ------------------------------ side: topology & publish ------------------------------ */
  function topoHtml() {
    const name = draft.name.trim() || '未命名智能体';
    const children = draft.child_ids.map((id, i) => {
      const c = childResolved(id);
      const subBadges = [];
      if ((c.knowledge_ids || []).length) subBadges.push(`<span class="badge">${c.knowledge_ids.length} KB</span>`);
      if ((c.mcp_servers || []).length) subBadges.push(`<span class="badge">${c.mcp_servers.length} MCP</span>`);
      return `<li class="topo-child">
        <div class="topo-node">
          <div class="topo-emoji">${esc(c.emoji || '🤖')}</div>
          <div style="min-width:0">
            <div class="topo-name ellipsis">${draft.strategy === 'pipeline' ? `<span class="step-pill">${i + 1}</span>` : ''}${esc(c.name)}</div>
            <div class="topo-sub">${subBadges.join('') || `<span>${esc(c.engine || '演示引擎')}</span>`}</div>
          </div>
        </div>
      </li>`;
    }).join('');
    return `<div class="topo">
      <div class="topo-root">
        <div class="topo-emoji">${esc(draft.emoji || '🤖')}</div>
        <div style="min-width:0">
          <div class="topo-name ellipsis">${esc(name)}</div>
          <div class="topo-sub"><span class="badge">${strategyLabel()}</span><span>${esc(engineLabel())}</span></div>
        </div>
      </div>
      ${draft.child_ids.length ? `<ul class="topo-children">${children}</ul>` : `<div class="topo-empty">${draft.strategy === 'pipeline' ? '添加子智能体后，会按顺序依次执行' : '暂时单兵作战，添加子智能体后由主管统一调度'}</div>`}
    </div>`;
  }

  function checksHtml() {
    const checks = [
      { label: '填写名称与一句话介绍', ok: Boolean(draft.name.trim() && draft.description.trim()), req: true },
      { label: '设置系统提示词（至少 10 个字）', ok: draft.system_prompt.trim().length >= 10, req: true },
      { label: '选择运行引擎', ok: draft.use_demo || Boolean(draft.provider_id) || state.env.configured, req: true },
      { label: '填写欢迎语或示例问题', ok: Boolean(draft.welcome_message.trim() || draft.suggested_prompts.some((p) => p.trim())), req: false },
      { label: '挂载知识库或 MCP 工具', ok: draft.knowledge_ids.length > 0 || draft.mcp_servers.length > 0, req: false },
      { label: '编排子智能体团队', ok: draft.child_ids.length > 0, req: false },
    ];
    const missing = checks.filter((c) => c.req && !c.ok).length;
    const list = checks.map((c) => `<div class="check-item ${c.ok ? 'ok' : ''}">
      <span class="check-ico">${icon('check')}</span>
      <span>${esc(c.label)}</span>
      ${c.req ? '' : '<span class="opt-tag">可选</span>'}
    </div>`).join('');
    const readiness = missing === 0
      ? `<div class="readiness ok">${icon('circle-check')}已满足发布条件，可以发布到社区</div>`
      : `<div class="readiness warn">${icon('alert')}还有 ${missing} 项必填内容待完成</div>`;
    return `<div class="check-list">${list}</div>${readiness}`;
  }

  function publishHtml() {
    const agent = state.agent;
    const published = agent && agent.status === 'published' && agent.slug;
    const canOperate = Boolean(agent);
    let statusBlock;
    if (published) {
      const visLabel = agent.visibility === 'unlisted' ? '仅链接可见' : '社区公开';
      statusBlock = `<div class="publish-status published">
          <div class="pub-ico">${icon('globe')}</div>
          <div class="grow" style="min-width:0">
            <div class="strong">已发布 · ${visLabel}</div>
            <div class="small muted">${agent.published_at ? `${timeAgo(agent.published_at)}发布` : '已发布'} · 累计 ${agent.views ?? 0} 次浏览</div>
          </div>
        </div>
        ${agent.has_unpublished_changes ? `<div class="banner mt-12" style="padding:9px 12px">${icon('alert')}<div>发布后有新的修改，记得点击「更新发布」让分享页同步最新配置。</div></div>` : ''}
        <div class="publish-link-card mt-12">
          <code>${esc(shareUrl(agent.slug))}</code>
          <button type="button" class="icon-btn" data-copy-share title="复制分享链接" aria-label="复制分享链接">${icon('copy')}</button>
          <a class="icon-btn" href="#/share/${encodeURIComponent(agent.slug)}" target="_blank" rel="noopener" title="打开分享页" aria-label="打开分享页">${icon('external')}</a>
        </div>
        <div class="row wrap gap-8 mt-12">
          <button type="button" class="btn btn-primary btn-sm" data-publish-open>${icon('rocket')}${agent.has_unpublished_changes ? '更新发布' : '重新发布 / 修改可见性'}</button>
          <button type="button" class="btn btn-outline btn-sm" data-unpublish>${icon('archive')}取消发布</button>
        </div>`;
    } else {
      statusBlock = `<div class="publish-status">
          <div class="pub-ico">${icon('rocket')}</div>
          <div class="grow" style="min-width:0">
            <div class="strong">尚未发布</div>
            <div class="small muted">发布后会生成独立分享页，并出现在社区广场（也可选择仅链接可见）</div>
          </div>
        </div>
        <button type="button" class="btn btn-primary btn-block mt-12" data-publish-open>${icon('rocket')}发布到社区</button>`;
    }
    const exportBlock = `<div class="export-row mt-12">
        <button type="button" class="export-tile" data-export ${canOperate ? '' : 'disabled style="opacity:.5;cursor:not-allowed"'}>
          <span class="ex-ico">${icon('download')}</span>
          <span><b>导出配置包</b><span>分享给其他 AgentHive 实例导入</span></span>
        </button>
        <button type="button" class="export-tile" data-duplicate ${canOperate ? '' : 'disabled style="opacity:.5;cursor:not-allowed"'}>
          <span class="ex-ico">${icon('copy')}</span>
          <span><b>复制为新智能体</b><span>保留当前已保存的配置创建副本</span></span>
        </button>
      </div>`;
    return `${statusBlock}${exportBlock}`;
  }

  function sideHtml() {
    return `<div class="side-block">
        <div class="side-block-head"><h4>${icon('tree')}团队拓扑</h4><span class="topo-mode">${strategyLabel()}</span></div>
        <div class="side-block-body">${topoHtml()}</div>
      </div>
      <div class="side-block">
        <div class="side-block-head"><h4>${icon('circle-check')}发布就绪检查</h4></div>
        <div class="side-block-body">${checksHtml()}</div>
      </div>
      <div class="side-block">
        <div class="side-block-head"><h4>${icon('rocket')}发布与分享</h4></div>
        <div class="side-block-body">${publishHtml()}</div>
      </div>
      <div class="side-tip">${icon('sparkles')}<div>不确定提示词怎么写？到「系统提示词」页点击「一键套用模板」，会根据名称、分类与介绍生成结构化提示词，再按需微调即可。</div></div>`;
  }

  /* ------------------------------ render pieces ------------------------------ */
  function panelHtmlFor(tab) {
    if (tab === 'prompt') return promptPanelHtml();
    if (tab === 'engine') return enginePanelHtml();
    if (tab === 'resources') return resourcesPanelHtml();
    if (tab === 'team') return teamPanelHtml();
    return basicPanelHtml();
  }

  function renderTabs() { tabsEl.innerHTML = tabsHtml(); }
  function renderPanel() { panelEl.innerHTML = panelHtmlFor(state.tab); }
  function refreshSide() { sideEl.innerHTML = sideHtml(); }

  function refreshHeader() {
    if (!saveStateEl) return;
    if (topEmojiEl) topEmojiEl.textContent = draft.emoji || '🤖';
    if (topNameEl) topNameEl.textContent = draft.name.trim() || '未命名智能体';
    const agent = state.agent;
    const parts = [];
    if (state.saving) parts.push('<span class="spinner sm"></span><span>正在保存…</span>');
    else if (isDirty()) parts.push('<span class="dirty-dot"></span><span>有未保存的修改</span>');
    else parts.push(`<span class="badge badge-green">${icon('check')}已保存</span>`);
    parts.push('<span>·</span>');
    if (agent && agent.status === 'published') {
      parts.push(`<span class="badge badge-honey">${icon('globe')}已发布${agent.visibility === 'unlisted' ? ' · 仅链接可见' : ''}</span>`);
    } else {
      parts.push('<span class="badge badge-gray">草稿</span>');
    }
    parts.push(`<span>${esc(engineLabel())}</span>`);
    if (draft.child_ids.length) parts.push(`<span>· ${draft.child_ids.length} 个子智能体</span>`);
    saveStateEl.innerHTML = parts.join(' ');
  }

  function renderAll() {
    renderTabs();
    renderPanel();
    refreshHeader();
    refreshSide();
  }

  const scheduleChrome = (() => {
    let timer = null;
    return () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (disposed) return;
        refreshHeader();
        refreshSide();
        renderTabs();
      }, 180);
    };
  })();

  function switchTab(key) {
    if (state.tab === key) return;
    state.tab = key;
    renderTabs();
    renderPanel();
    const layout = root.querySelector('.studio-layout');
    if (layout) {
      const top = layout.getBoundingClientRect().top + window.scrollY - 74;
      if (window.scrollY > top) window.scrollTo({ top: Math.max(0, top) });
    }
  }

  /* ------------------------------ field helpers ------------------------------ */
  function updateCount(field) {
    const el = panelEl.querySelector(`[data-count-for="${field}"]`);
    if (el) {
      if (field === 'description') el.textContent = `${String(draft.description || '').length}/600`;
    }
  }

  function syncEmojiUI() {
    panelEl.querySelectorAll('[data-emoji]').forEach((b) => b.classList.toggle('active', b.dataset.emoji === draft.emoji));
    const custom = panelEl.querySelector('[data-emoji-custom]');
    if (custom && custom.value !== draft.emoji) custom.value = draft.emoji;
    refreshHeader();
  }

  function addTag(raw) {
    const parts = String(raw || '').split(/[,，]/).map((s) => s.trim().slice(0, 20)).filter(Boolean);
    if (!parts.length) return false;
    let changed = false;
    for (const tag of parts) {
      if (draft.tags.includes(tag)) continue;
      if (draft.tags.length >= 8) { toast('最多添加 8 个标签', 'info'); break; }
      draft.tags.push(tag);
      changed = true;
    }
    return changed;
  }

  /* ------------------------------ save / publish ------------------------------ */
  async function save({ silent = false, btn = null } = {}) {
    if (state.saving) return false;
    const payload = payloadOf(draft);
    if (!payload.name) {
      toast('请先填写智能体名称', 'err');
      switchTab('basic');
      setTimeout(() => panelEl.querySelector('[data-focus="name"]')?.focus(), 40);
      return false;
    }
    state.saving = true;
    refreshHeader();
    if (btn) setButtonLoading(btn, true, '保存中…');
    try {
      const wasNew = state.isNew;
      const saved = wasNew ? await post('/api/agents', payload) : await put(`/api/agents/${state.agentId}`, payload);
      state.agent = saved;
      savedJson = JSON.stringify(payloadOf(draft));
      if (wasNew) {
        state.isNew = false;
        state.agentId = saved.id;
        state.agents.unshift(saved);
        history.replaceState(null, '', `#/studio/${saved.id}`);
        document.title = `${saved.name} · 智能体设计工坊 · AgentHive`;
      } else {
        const idx = state.agents.findIndex((a) => a.id === saved.id);
        if (idx >= 0) state.agents[idx] = saved;
      }
      state.saving = false;
      refreshHeader();
      refreshSide();
      renderTabs();
      if (state.tab === 'team' || state.tab === 'resources') renderPanel();
      if (!silent) toast(wasNew ? '保存成功，新智能体已创建' : '修改已保存', 'ok');
      return true;
    } catch (err) {
      state.saving = false;
      refreshHeader();
      toast(err?.message || '保存失败，请稍后重试', 'err');
      return false;
    } finally {
      if (btn) setButtonLoading(btn, false);
    }
  }

  function showPublishSuccess(slug) {
    const url = shareUrl(slug);
    const body = document.createElement('div');
    body.className = 'stack';
    body.innerHTML = `<div class="banner banner-green">${icon('circle-check')}<div><b>发布成功！</b> 你的智能体已经拥有独立分享页，任何人都可以免登录体验。</div></div>
      <div class="publish-link-card">
        <code>${esc(url)}</code>
        <button type="button" class="btn btn-primary btn-sm" data-copy-pub-link>${icon('copy')}复制</button>
        <a class="btn btn-outline btn-sm" href="#/share/${encodeURIComponent(slug)}" target="_blank" rel="noopener">${icon('external')}打开分享页</a>
      </div>
      <div class="small muted">把链接发给朋友，或到社区广场看看自己的作品。之后每次修改并保存后，点击「更新发布」即可同步到分享页。</div>`;
    const modal = openModal({ title: '发布成功', iconName: 'rocket', body, size: 'md' });
    body.querySelector('[data-copy-pub-link]').addEventListener('click', () => copyText(url));
    return modal;
  }

  function openPublishModal() {
    if (!draft.name.trim() || (!draft.description.trim() && !draft.system_prompt.trim())) {
      toast('请先填写智能体名称，以及一句话介绍或系统提示词', 'err');
      switchTab('basic');
      setTimeout(() => panelEl.querySelector('[data-focus="name"]')?.focus(), 40);
      return;
    }
    const agent = state.agent;
    const wasDraft = !(agent && agent.status === 'published');
    let visibility = agent?.visibility === 'unlisted' ? 'unlisted' : 'public';
    const body = document.createElement('div');
    body.className = 'stack';
    body.innerHTML = `
      <div class="field">
        <label class="field-label">分享短链</label>
        <div class="input-affix">
          <span class="affix">/share/</span>
          <input data-pub-slug maxlength="64" value="${esc(agent?.slug || '')}" placeholder="留空将根据名称自动生成" autocomplete="off" spellcheck="false">
        </div>
        <div class="field-hint">3-64 位小写字母、数字或连字符，不能以连字符开头或结尾。短链会决定你的分享页地址。</div>
      </div>
      <div class="field">
        <label class="field-label">可见范围</label>
        <div class="stack gap-8">
          <div class="option-card ${visibility === 'public' ? 'selected' : ''}" data-pub-vis="public" role="radio" tabindex="0" aria-checked="${visibility === 'public'}">
            <span class="opt-radio"></span>
            <div><div class="option-title">${icon('globe')}社区公开</div><div class="option-desc">出现在社区广场，所有人都可以体验、点赞、收藏、评论与复刻，更容易获得曝光。</div></div>
          </div>
          <div class="option-card ${visibility === 'unlisted' ? 'selected' : ''}" data-pub-vis="unlisted" role="radio" tabindex="0" aria-checked="${visibility === 'unlisted'}">
            <span class="opt-radio"></span>
            <div><div class="option-title">${icon('link')}仅链接可见</div><div class="option-desc">不会出现在社区广场，只有拿到分享链接的人可以体验对话；点赞、评论与复刻功能会隐藏。</div></div>
          </div>
        </div>
      </div>
      <div class="banner banner-neutral">${icon('info')}<div>发布使用当前已保存的配置。如果刚刚有修改，会先自动保存再发布。</div></div>`;
    const foot = document.createElement('div');
    foot.className = 'row';
    foot.style.gap = '9px';
    foot.innerHTML = `<button type="button" class="btn btn-outline" data-act="cancel">取消</button>
      <button type="button" class="btn btn-primary" data-act="publish">${icon('rocket')}${wasDraft ? '发布并生成分享页' : '保存并更新发布'}</button>`;
    const modal = openModal({ title: wasDraft ? '发布到社区' : '更新发布设置', iconName: 'rocket', body, foot, size: 'md' });
    const syncVis = () => body.querySelectorAll('[data-pub-vis]').forEach((c) => {
      const on = c.dataset.pubVis === visibility;
      c.classList.toggle('selected', on);
      c.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    body.addEventListener('click', (e) => {
      const card = e.target.closest('[data-pub-vis]');
      if (!card) return;
      visibility = card.dataset.pubVis;
      syncVis();
    });
    body.addEventListener('keydown', (e) => {
      const card = e.target.closest('[data-pub-vis]');
      if (card && e.target === card && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        visibility = card.dataset.pubVis;
        syncVis();
      }
    });
    foot.querySelector('[data-act="cancel"]').addEventListener('click', () => modal.close());
    foot.querySelector('[data-act="publish"]').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const slug = body.querySelector('[data-pub-slug]').value.trim().toLowerCase();
      if (slug && (!/^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/.test(slug) || slug.includes('--'))) {
        toast('分享短链仅支持 3-64 位小写字母、数字和连字符，且不能以连字符开头、结尾或连续出现', 'err');
        return;
      }
      setButtonLoading(btn, true, '正在发布…');
      try {
        if (isDirty() || state.isNew) {
          const ok = await save({ silent: true });
          if (!ok) { setButtonLoading(btn, false); return; }
        }
        const payload = { visibility };
        if (slug) payload.slug = slug;
        const published = await post(`/api/agents/${state.agentId}/publish`, payload);
        state.agent = published;
        const idx = state.agents.findIndex((a) => a.id === published.id);
        if (idx >= 0) state.agents[idx] = published;
        modal.close();
        refreshHeader();
        refreshSide();
        if (wasDraft) {
          showPublishSuccess(published.slug);
        } else {
          toast('发布已更新，分享页已同步最新配置', 'ok');
        }
      } catch (err) {
        setButtonLoading(btn, false);
        toast(err?.message || '发布失败，请稍后重试', 'err');
      }
    });
    setTimeout(() => body.querySelector('[data-pub-slug]')?.focus({ preventScroll: true }), 80);
  }

  async function unpublish() {
    const ok = await confirmDialog({
      title: '取消发布？',
      message: '取消后分享页会立即失效并从社区广场移除，已有的点赞、评论与复刻记录会保留。之后可以随时重新发布。',
      confirmText: '取消发布',
      danger: true,
    });
    if (!ok) return;
    try {
      const saved = await post(`/api/agents/${state.agentId}/unpublish`, {});
      state.agent = saved;
      const idx = state.agents.findIndex((a) => a.id === saved.id);
      if (idx >= 0) state.agents[idx] = saved;
      refreshHeader();
      refreshSide();
      toast('已取消发布，智能体已回到草稿状态', 'ok');
    } catch (err) {
      toast(err?.message || '操作失败', 'err');
    }
  }

  async function exportAgent() {
    if (!state.agent) { toast('请先保存智能体，再导出配置包', 'info'); return; }
    try {
      await downloadFromApi(`/api/agents/${state.agentId}/export`, `agenthive-agent-${state.agentId}.agenthive.json`);
      toast('配置包已开始下载', 'ok');
    } catch (err) {
      toast(err?.message || '导出失败', 'err');
    }
  }

  async function duplicateAgent() {
    if (!state.agent) { toast('请先保存智能体，再创建副本', 'info'); return; }
    const ok = await confirmDialog({
      title: '复制为新智能体？',
      message: '将保留当前已保存的配置创建一个未发布的副本（包含提示词、知识库挂载与子智能体设置）。未保存的修改不会包含在副本中。',
      confirmText: '创建副本',
    });
    if (!ok) return;
    try {
      const copy = await post(`/api/agents/${state.agentId}/duplicate`, {});
      toast(`已创建副本「${copy.name}」`, 'ok');
      clearLeaveGuard();
      navigate(`#/studio/${copy.id}`);
    } catch (err) {
      toast(err?.message || '复制失败', 'err');
    }
  }

  /* ------------------------------ event: input / change ------------------------------ */
  root.addEventListener('input', (e) => {
    const el = e.target;
    if (el.matches('[data-field]')) {
      const field = el.dataset.field;
      if (field === 'provider_id') return;
      draft[field] = el.value;
      if (field === 'emoji') syncEmojiUI();
      if (field === 'description') updateCount('description');
      scheduleChrome();
    } else if (el.matches('[data-prompt-idx]')) {
      const idx = Number(el.dataset.promptIdx);
      draft.suggested_prompts[idx] = el.value;
      scheduleChrome();
    } else if (el.matches('[data-temp]')) {
      draft.temperature = Number(el.value);
      const v = panelEl.querySelector('[data-temp-val]');
      if (v) v.textContent = Number(el.value).toFixed(1);
      scheduleChrome();
    }
  });

  root.addEventListener('change', (e) => {
    const el = e.target;
    if (el.matches('[data-field="provider_id"]')) {
      draft.provider_id = el.value ? Number(el.value) : null;
      const prov = providerById(draft.provider_id);
      if (prov && prov.default_model && !draft.model.trim()) draft.model = prov.default_model;
      renderPanel();
      refreshHeader();
      refreshSide();
      renderTabs();
    } else if (el.matches('[data-field="category"]')) {
      draft.category = el.value;
      scheduleChrome();
    }
  });

  /* ------------------------------ event: keyboard ------------------------------ */
  root.addEventListener('keydown', (e) => {
    const el = e.target;
    if (el.matches('[data-tag-input]')) {
      if (e.key === 'Enter' || e.key === ',' || e.key === '，') {
        e.preventDefault();
        if (addTag(el.value)) {
          renderPanel();
          refreshHeader();
          refreshSide();
          renderTabs();
          setTimeout(() => panelEl.querySelector('[data-tag-input]')?.focus({ preventScroll: true }), 20);
        } else {
          el.value = '';
        }
      } else if (e.key === 'Backspace' && !el.value && draft.tags.length) {
        draft.tags.pop();
        renderPanel();
        refreshHeader();
        refreshSide();
        renderTabs();
        setTimeout(() => panelEl.querySelector('[data-tag-input]')?.focus({ preventScroll: true }), 20);
      }
      return;
    }
    if ((e.key === 'Enter' || e.key === ' ') && el.matches('[data-toggle-kb], [data-toggle-mcp], [data-engine], [data-strategy]') && e.target === el) {
      e.preventDefault();
      el.click();
    }
  });

  /* ------------------------------ event: click ------------------------------ */
  root.addEventListener('click', async (e) => {
    const target = e.target;

    // Header actions
    const actionBtn = target.closest('[data-action]');
    if (actionBtn) {
      const action = actionBtn.dataset.action;
      if (action === 'save') { await save({ btn: actionBtn }); return; }
      if (action === 'test-chat') {
        if (isDirty() || state.isNew) {
          const ok = await save({ silent: true, btn: testBtn });
          if (!ok) return;
        }
        clearLeaveGuard();
        navigate(`#/chat/${state.agentId}`);
        return;
      }
    }

    // Tabs
    const tabBtn = target.closest('[data-tab]');
    if (tabBtn) { switchTab(tabBtn.dataset.tab); return; }

    // Emoji picker
    const emojiBtn = target.closest('[data-emoji]');
    if (emojiBtn) {
      draft.emoji = emojiBtn.dataset.emoji;
      syncEmojiUI();
      scheduleChrome();
      return;
    }

    // Tags
    const tagRemove = target.closest('[data-remove-tag]');
    if (tagRemove) {
      draft.tags.splice(Number(tagRemove.dataset.removeTag), 1);
      renderPanel();
      refreshHeader(); refreshSide(); renderTabs();
      return;
    }

    // Prompt rows
    if (target.closest('[data-add-prompt]')) {
      if (draft.suggested_prompts.length >= 6) { toast('最多添加 6 个示例问题', 'info'); return; }
      draft.suggested_prompts.push('');
      renderPanel();
      refreshHeader(); refreshSide(); renderTabs();
      const inputs = panelEl.querySelectorAll('[data-prompt-idx]');
      inputs[inputs.length - 1]?.focus();
      return;
    }
    const promptRemove = target.closest('[data-remove-prompt]');
    if (promptRemove) {
      if (draft.suggested_prompts.length <= 1) return;
      draft.suggested_prompts.splice(Number(promptRemove.dataset.removePrompt), 1);
      renderPanel();
      refreshHeader(); refreshSide(); renderTabs();
      return;
    }

    // Prompt template
    if (target.closest('[data-prompt-template]')) {
      const proceed = async () => {
        draft.system_prompt = buildTemplatePrompt(draft);
        renderPanel();
        refreshHeader(); refreshSide(); renderTabs();
        toast('已套用提示词模板，可以继续修改细节', 'ok');
      };
      if (draft.system_prompt.trim()) {
        const ok = await confirmDialog({ title: '替换当前提示词？', message: '「一键套用模板」会覆盖你当前填写的系统提示词，确定继续吗？', confirmText: '替换为模板', cancelText: '保留当前内容' });
        if (!ok) return;
      }
      await proceed();
      return;
    }

    // Insert snippet into prompt textarea
    const snippetBtn = target.closest('[data-insert-snippet]');
    if (snippetBtn) {
      const snippet = PROMPT_SNIPPETS[Number(snippetBtn.dataset.insertSnippet)];
      const ta = panelEl.querySelector('[data-field="system_prompt"]');
      if (!snippet || !ta) return;
      const start = ta.selectionStart ?? ta.value.length;
      const end = ta.selectionEnd ?? ta.value.length;
      const before = ta.value.slice(0, start).replace(/\s+$/, '');
      const after = ta.value.slice(end).replace(/^\s+/, '');
      const merged = `${before}${snippet.text}${after ? `\n\n${after}` : ''}`.replace(/^\n+/, '');
      ta.value = merged;
      draft.system_prompt = merged;
      const pos = (before + snippet.text).length;
      ta.focus();
      try { ta.setSelectionRange(pos, pos); } catch (_e) { /* ignore */ }
      scheduleChrome();
      return;
    }

    // Engine choice
    const engineCard = target.closest('[data-engine]');
    if (engineCard) {
      const wantDemo = engineCard.dataset.engine === 'demo';
      if (draft.use_demo === wantDemo) return;
      draft.use_demo = wantDemo;
      renderPanel();
      refreshHeader(); refreshSide(); renderTabs();
      return;
    }

    // Strategy choice
    const strategyCard = target.closest('[data-strategy]');
    if (strategyCard) {
      const value = strategyCard.dataset.strategy === 'pipeline' ? 'pipeline' : 'supervisor';
      if (draft.strategy === value) return;
      draft.strategy = value;
      renderPanel();
      refreshHeader(); refreshSide(); renderTabs();
      return;
    }

    // MCP tool chips (must run before the pick-card toggle)
    const toolAllBtn = target.closest('[data-tool-all]');
    if (toolAllBtn) {
      const sid = Number(toolAllBtn.dataset.toolAll);
      const link = draft.mcp_servers.find((m) => m.server_id === sid);
      if (link) {
        link.tools = null;
        renderPanel();
        refreshHeader(); refreshSide();
      }
      return;
    }
    const toolChip = target.closest('[data-tool-chip]');
    if (toolChip) {
      const [sidRaw, ...nameParts] = (toolChip.dataset.toolChip || '').split('|');
      const sid = Number(sidRaw);
      const toolName = nameParts.join('|');
      const link = draft.mcp_servers.find((m) => m.server_id === sid);
      const server = serverById(sid);
      if (!link || !server) return;
      const allNames = (server.tools || []).map((t) => t.name);
      if (!allNames.length) return;
      const set = new Set(link.tools === null ? allNames : link.tools);
      if (set.has(toolName)) set.delete(toolName); else set.add(toolName);
      if (set.size === 0) {
        toast('至少保留一个工具；如需允许全部工具请点击「全部工具」', 'info');
        return;
      }
      link.tools = set.size === allNames.length ? null : allNames.filter((n) => set.has(n));
      renderPanel();
      refreshHeader(); refreshSide();
      return;
    }

    // Knowledge base toggle
    const kbCard = target.closest('[data-toggle-kb]');
    if (kbCard) {
      const id = Number(kbCard.dataset.toggleKb);
      const idx = draft.knowledge_ids.indexOf(id);
      if (idx >= 0) draft.knowledge_ids.splice(idx, 1);
      else if (draft.knowledge_ids.length >= 12) { toast('最多挂载 12 个知识库', 'info'); return; }
      else draft.knowledge_ids.push(id);
      renderPanel();
      refreshHeader(); refreshSide(); renderTabs();
      return;
    }

    // MCP server toggle
    const mcpCard = target.closest('[data-toggle-mcp]');
    if (mcpCard) {
      const id = Number(mcpCard.dataset.toggleMcp);
      const idx = draft.mcp_servers.findIndex((m) => m.server_id === id);
      if (idx >= 0) draft.mcp_servers.splice(idx, 1);
      else if (draft.mcp_servers.length >= 12) { toast('最多挂载 12 个 MCP 服务', 'info'); return; }
      else draft.mcp_servers.push({ server_id: id, tools: null });
      renderPanel();
      refreshHeader(); refreshSide(); renderTabs();
      return;
    }

    // Sub-agents
    const addChild = target.closest('[data-add-child]');
    if (addChild) {
      const id = Number(addChild.dataset.addChild);
      if (draft.child_ids.includes(id)) return;
      if (draft.child_ids.length >= 12) { toast('最多添加 12 个子智能体', 'info'); return; }
      draft.child_ids.push(id);
      renderPanel();
      refreshHeader(); refreshSide(); renderTabs();
      return;
    }
    const childRemove = target.closest('[data-child-remove]');
    if (childRemove) {
      draft.child_ids.splice(Number(childRemove.dataset.childRemove), 1);
      renderPanel();
      refreshHeader(); refreshSide(); renderTabs();
      return;
    }
    const childUp = target.closest('[data-child-up]');
    if (childUp) {
      const i = Number(childUp.dataset.childUp);
      if (i > 0) {
        [draft.child_ids[i - 1], draft.child_ids[i]] = [draft.child_ids[i], draft.child_ids[i - 1]];
        renderPanel();
        refreshHeader(); refreshSide(); renderTabs();
      }
      return;
    }
    const childDown = target.closest('[data-child-down]');
    if (childDown) {
      const i = Number(childDown.dataset.childDown);
      if (i < draft.child_ids.length - 1) {
        [draft.child_ids[i + 1], draft.child_ids[i]] = [draft.child_ids[i], draft.child_ids[i + 1]];
        renderPanel();
        refreshHeader(); refreshSide(); renderTabs();
      }
      return;
    }

    // Sidebar actions
    if (target.closest('[data-publish-open]')) { openPublishModal(); return; }
    if (target.closest('[data-unpublish]')) { unpublish(); return; }
    if (target.closest('[data-copy-share]')) {
      if (state.agent?.slug) copyText(shareUrl(state.agent.slug));
      return;
    }
    if (target.closest('[data-export]')) {
      const btn = target.closest('[data-export]');
      if (btn.hasAttribute('disabled')) return;
      exportAgent();
      return;
    }
    if (target.closest('[data-duplicate]')) {
      const btn = target.closest('[data-duplicate]');
      if (btn.hasAttribute('disabled')) return;
      duplicateAgent();
    }
  });

  /* ------------------------------ keyboard shortcut & guard ------------------------------ */
  function onDocKeydown(e) {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && String(e.key).toLowerCase() === 's') {
      e.preventDefault();
      save({ btn: saveBtn });
    }
  }
  document.addEventListener('keydown', onDocKeydown);

  setLeaveGuard(() => (isDirty() ? '当前智能体有未保存的修改，离开后这些修改将会丢失。' : null));

  const cleanup = () => {
    disposed = true;
    document.removeEventListener('keydown', onDocKeydown);
    clearLeaveGuard();
  };
  ctx.onCleanup?.(cleanup);

  renderAll();
  if (state.isNew) setTimeout(() => panelEl.querySelector('[data-focus="name"]')?.focus({ preventScroll: true }), 80);
  return cleanup;
}
