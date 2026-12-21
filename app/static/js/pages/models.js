/* AgentHive — model providers (OpenAI-compatible): configuration, presets and connectivity test. */
import { get, post, put, del } from '../api.js';
import {
  icon, esc, toast, openModal, confirmDialog, setButtonLoading, emptyState, loadingBlock, timeAgo,
} from '../ui.js';

const PRESETS = [
  {
    key: 'deepseek', emoji: '🐋', name: 'DeepSeek', base_url: 'https://api.deepseek.com/v1',
    models: ['deepseek-chat', 'deepseek-reasoner'], default_model: 'deepseek-chat',
    note: '深度求索官方 API，兼容 OpenAI 协议，中文能力与性价比出色。',
  },
  {
    key: 'openai', emoji: '✨', name: 'OpenAI', base_url: 'https://api.openai.com/v1',
    models: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini'], default_model: 'gpt-4o-mini',
    note: 'OpenAI 官方 API（如网络受限可使用兼容代理地址）。',
  },
  {
    key: 'dashscope', emoji: '☁️', name: '阿里云百炼（通义千问）', base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    models: ['qwen-plus', 'qwen-max', 'qwen-turbo'], default_model: 'qwen-plus',
    note: '阿里云百炼 OpenAI 兼容模式，支持通义千问系列模型。',
  },
  {
    key: 'siliconflow', emoji: '🧪', name: '硅基流动 SiliconFlow', base_url: 'https://api.siliconflow.cn/v1',
    models: ['deepseek-ai/DeepSeek-V3', 'Qwen/Qwen2.5-72B-Instruct'], default_model: 'deepseek-ai/DeepSeek-V3',
    note: '硅基流动模型广场，一个 Key 调用多种开源模型。',
  },
  {
    key: 'moonshot', emoji: '🌙', name: 'Moonshot Kimi', base_url: 'https://api.moonshot.cn/v1',
    models: ['moonshot-v1-8k', 'moonshot-v1-32k', 'moonshot-v1-128k'], default_model: 'moonshot-v1-8k',
    note: '月之暗面 Kimi 大模型，长文本处理能力突出。',
  },
  {
    key: 'ollama', emoji: '🦙', name: 'Ollama 本地模型', base_url: 'http://127.0.0.1:11434/v1',
    models: ['qwen2.5:7b', 'llama3.1:8b'], default_model: 'qwen2.5:7b',
    note: 'Ollama 本地服务无需 API Key，请先执行 ollama serve 并拉取对应模型。',
  },
  {
    key: 'zhipu', emoji: '🔮', name: '智谱 GLM', base_url: 'https://open.bigmodel.cn/api/paas/v4',
    models: ['glm-4-flash', 'glm-4-plus'], default_model: 'glm-4-flash',
    note: '智谱开放平台 GLM 系列模型，兼容 OpenAI 协议。',
  },
  {
    key: 'openrouter', emoji: '🌐', name: 'OpenRouter', base_url: 'https://openrouter.ai/api/v1',
    models: ['openai/gpt-4o-mini', 'anthropic/claude-3.5-sonnet'], default_model: 'openai/gpt-4o-mini',
    note: '一个接口聚合多家模型服务商。',
  },
];

function presetEmoji(provider) {
  const hay = `${provider.name} ${provider.base_url}`.toLowerCase();
  const hit = PRESETS.find((p) => {
    const domain = (() => { try { return new URL(p.base_url).hostname.replace(/^www\./, ''); } catch (_e) { return ''; } })();
    return hay.includes(p.key) || hay.includes(p.name.toLowerCase()) || (domain && hay.includes(domain));
  });
  return hit?.emoji || '🔌';
}

function emptyModels(draft) {
  return `\n<div class="empty-inline" style="padding:12px;margin-top:12px">${esc(draft)}</div>`;
}

/* ========================================================================== */
/*  Add / edit modal                                                          */
/* ========================================================================== */
function openProviderModal({ provider = null, onSaved } = {}) {
  const editing = Boolean(provider);
  const body = document.createElement('div');
  body.className = 'stack';
  body.innerHTML = `
    <div class="field">
      <label class="field-label">从常用服务商快速填充 <span class="opt">可选</span></label>
      <div class="template-grid" data-preset-grid>
        ${PRESETS.map((p) => `<button type="button" class="template-item" data-preset="${p.key}">
          <span class="t-emoji">${p.emoji}</span>
          <div><b>${esc(p.name)}</b><span>${esc(p.base_url.replace(/^https?:\/\//, ''))}</span></div>
        </button>`).join('')}
      </div>
      <div class="field-hint">点击只会填充地址与模型名称，你仍可以自由修改为任意 OpenAI 兼容接口。</div>
    </div>
    <div class="panel-grid">
      <div class="field">
        <label class="field-label">服务商名称 <span class="req">*</span></label>
        <input class="input" data-pv="name" maxlength="80" placeholder="例如：DeepSeek" value="${esc(provider?.name || '')}">
      </div>
      <div class="field">
        <label class="field-label">默认模型 <span class="opt">可选</span></label>
        <input class="input mono" data-pv="default_model" maxlength="120" placeholder="留空则使用模型列表第一项" value="${esc(provider?.default_model || '')}" autocomplete="off">
      </div>
      <div class="field span-2">
        <label class="field-label">Base URL <span class="req">*</span></label>
        <input class="input mono" data-pv="base_url" maxlength="300" placeholder="https://api.deepseek.com/v1" value="${esc(provider?.base_url || '')}" autocomplete="off">
        <div class="field-hint">填写 OpenAI 兼容接口的地址（通常以 /v1 结尾），系统会向 <code>{Base URL}/chat/completions</code> 发起请求。</div>
      </div>
      <div class="field span-2">
        <label class="field-label">模型列表 <span class="req">*</span> <span class="opt">每行一个</span></label>
        <textarea class="textarea code" data-pv="models" rows="4" placeholder="deepseek-chat&#10;deepseek-reasoner">${esc((provider?.models || []).join('\n'))}</textarea>
      </div>
      <div class="field span-2">
        <label class="field-label">API Key ${editing ? '' : '<span class="req">*</span>'}</label>
        <input class="input" type="password" data-pv="api_key" maxlength="400" autocomplete="new-password" placeholder="${provider?.has_api_key ? '已保存密钥，留空保持不变' : 'sk-…（本地 Ollama 等无需密钥的服务可留空）'}">
        <div class="field-hint">API Key 会使用服务端密钥加密保存，接口只返回掩码，绝不会明文回传到浏览器。</div>
        ${provider?.has_api_key ? `<label class="checkbox-row" style="margin-top:2px"><input type="checkbox" data-pv="clear_api_key"><span>清除已保存的 API Key</span></label>` : ''}
      </div>
      <div class="field span-2">
        <label class="field-label">备注 <span class="opt">可选</span></label>
        <input class="input" data-pv="note" maxlength="300" placeholder="例如：团队共用账号 / 仅用于内部测试" value="${esc(provider?.note || '')}">
      </div>
    </div>`;

  const foot = document.createElement('div');
  foot.className = 'row';
  foot.style.gap = '9px';
  foot.innerHTML = `<button type="button" class="btn btn-outline" data-act="cancel">取消</button>
    <button type="button" class="btn btn-primary" data-act="save">${icon('save')}${editing ? '保存修改' : '添加服务商'}</button>`;

  const modal = openModal({
    title: editing ? '编辑模型服务商' : '添加模型服务商',
    iconName: 'key',
    body,
    foot,
    size: 'lg',
  });

  const field = (name) => body.querySelector(`[data-pv="${name}"]`);

  body.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-preset]');
    if (!btn) return;
    const preset = PRESETS.find((p) => p.key === btn.dataset.preset);
    if (!preset) return;
    field('name').value = preset.name;
    field('base_url').value = preset.base_url;
    field('models').value = preset.models.join('\n');
    field('default_model').value = preset.default_model;
    field('note').value = preset.note;
    toast(`已填入「${preset.name}」的配置，请补充 API Key 后保存`, 'info', 2200);
    field('api_key').focus();
  });

  foot.querySelector('[data-act="cancel"]').addEventListener('click', () => modal.close());
  foot.querySelector('[data-act="save"]').addEventListener('click', async (e) => {
    const saveBtn = e.currentTarget;
    const name = field('name').value.trim();
    const baseUrl = field('base_url').value.trim();
    const models = field('models').value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    const defaultModel = field('default_model').value.trim();
    const apiKey = field('api_key').value.trim();
    const note = field('note').value.trim();
    const clearBox = field('clear_api_key');
    if (!name) { toast('请填写服务商名称', 'err'); field('name').focus(); return; }
    if (!/^https?:\/\//i.test(baseUrl)) { toast('Base URL 需要以 http:// 或 https:// 开头', 'err'); field('base_url').focus(); return; }
    if (!models.length) { toast('请至少填写一个模型名称（每行一个）', 'err'); field('models').focus(); return; }
    const payload = {
      name,
      base_url: baseUrl,
      api_key: apiKey,
      models,
      default_model: defaultModel,
      note,
      clear_api_key: Boolean(clearBox && clearBox.checked),
    };
    setButtonLoading(saveBtn, true, '保存中…');
    try {
      const saved = editing
        ? await put(`/api/providers/${provider.id}`, payload)
        : await post('/api/providers', payload);
      toast(editing ? '服务商配置已更新' : '服务商已添加，可以为智能体选择它了', 'ok');
      modal.close();
      if (onSaved) onSaved(saved, editing);
    } catch (err) {
      setButtonLoading(saveBtn, false);
      toast(err?.message || '保存失败，请稍后重试', 'err');
    }
  });
}

/* ========================================================================== */
/*  Page                                                                      */
/* ========================================================================== */
function cardHtml(provider, testResult) {
  const models = provider.models || [];
  return `<article class="provider-card" data-provider-card="${provider.id}">
    <div class="provider-top">
      <div class="provider-logo">${presetEmoji(provider)}</div>
      <div class="grow">
        <div class="provider-name">${esc(provider.name)}
          ${provider.has_api_key ? `<span class="badge badge-green">${icon('shield')}已配置密钥</span>` : `<span class="badge badge-gray">未配置密钥</span>`}
        </div>
        <div class="provider-url">${esc(provider.base_url)}</div>
      </div>
    </div>
    <div class="provider-models">
      ${models.length ? models.map((m) => `<span class="chip ${m === provider.default_model ? 'chip-honey' : ''}">${m === provider.default_model ? `${icon('star')} ` : ''}${esc(m)}</span>`).join('') : '<span class="small faint">还没有添加模型</span>'}
    </div>
    ${provider.note ? `<div class="small muted" style="margin-top:10px;line-height:1.6">${esc(provider.note)}</div>` : ''}
    ${testResult
    ? `<div class="banner ${testResult.ok ? 'banner-green' : 'banner-red'}" style="margin-top:12px;padding:8px 11px;font-size:12.5px">${icon(testResult.ok ? 'check' : 'alert')}<div>${esc(testResult.message || (testResult.ok ? '连接成功' : '连接失败'))}${testResult.model ? `<span class="faint">（模型：${esc(testResult.model)}）</span>` : ''}</div></div>`
    : ''}
    <div class="mcp-foot">
      <span class="mcp-status">${icon('clock')}${timeAgo(provider.updated_at)}更新</span>
      <button type="button" class="btn btn-soft btn-sm" data-pv-action="test" data-id="${provider.id}">${icon('zap')}测试连接</button>
      <button type="button" class="btn btn-outline btn-sm btn-icon" data-pv-action="edit" data-id="${provider.id}" title="编辑" aria-label="编辑">${icon('edit')}</button>
      <button type="button" class="btn btn-danger btn-sm btn-icon" data-pv-action="delete" data-id="${provider.id}" title="删除" aria-label="删除">${icon('trash')}</button>
    </div>
  </article>`;
}

export async function render(root) {
  root.innerHTML = `<div class="page">
    <div class="page-head">
      <div>
        <h1 class="page-title">${icon('key')}模型配置</h1>
        <p class="page-sub">接入任意 OpenAI 兼容的大模型服务商。智能体可以选择「演示引擎」零配置体验，也可以绑定这里的服务商获得真实大模型能力。</p>
      </div>
      <div class="page-actions">
        <button type="button" class="btn btn-primary" data-pv-new>${icon('plus')}添加服务商</button>
      </div>
    </div>
    <div data-pv-env style="margin-bottom:16px"></div>
    <div data-pv-body>${loadingBlock('正在加载模型服务商…')}</div>
  </div>`;

  const envEl = root.querySelector('[data-pv-env]');
  const bodyEl = root.querySelector('[data-pv-body]');
  const state = { items: [], env: null, results: {}, testing: new Set() };

  function renderEnv() {
    const env = state.env || {};
    if (env.configured) {
      envEl.innerHTML = `<div class="banner banner-green">
        ${icon('check')}
        <div>已通过环境变量配置默认模型：<b>${esc(env.provider || 'OpenAI 兼容服务')}</b>${env.model ? ` · <b>${esc(env.model)}</b>` : ''}。未单独指定服务商的智能体会优先使用它；下方配置的服务商可以按智能体分别选择。</div>
      </div>`;
    } else {
      envEl.innerHTML = `<div class="banner banner-neutral">
        ${icon('info')}
        <div>当前没有检测到环境变量模型配置。你可以添加任意 OpenAI 兼容的服务商（API Key 加密保存），或在智能体设计页选择<b>「演示引擎」</b>零配置体验完整的多智能体协作流程。</div>
      </div>`;
    }
  }

  function renderItems() {
    if (!state.items.length) {
      bodyEl.innerHTML = `<div class="card">${emptyState({
        iconName: 'key',
        title: '还没有配置模型服务商',
        desc: '添加 DeepSeek、OpenAI、通义千问、Ollama 等任意 OpenAI 兼容服务商，然后在智能体设计页的「引擎」标签中选择它。',
        action: `<button type="button" class="btn btn-primary btn-lg" data-pv-new>${icon('plus')}添加第一个服务商</button>`,
      })}</div>`;
      return;
    }
    bodyEl.innerHTML = `<div class="provider-grid">${state.items.map((p) => cardHtml(p, state.results[p.id])).join('')}</div>`;
  }

  async function load() {
    try {
      const data = await get('/api/providers');
      state.items = data.items || [];
      state.env = data.env || {};
      renderEnv();
      renderItems();
    } catch (err) {
      bodyEl.innerHTML = emptyState({
        iconName: 'alert',
        title: '模型配置加载失败',
        desc: err?.message || '请稍后重试',
        action: `<button type="button" class="btn btn-primary" data-pv-retry>${icon('refresh')}重新加载</button>`,
      });
    }
  }

  async function testProvider(provider, btn) {
    if (state.testing.has(provider.id)) return;
    state.testing.add(provider.id);
    if (btn) setButtonLoading(btn, true, '测试中…');
    try {
      const res = await post(`/api/providers/${provider.id}/test`, {});
      state.results[provider.id] = res;
      toast(res.ok ? '模型连接测试成功' : '模型连接测试失败', res.ok ? 'ok' : 'err', 3200);
      renderItems();
    } catch (err) {
      state.results[provider.id] = { ok: false, message: err?.message || '测试失败，请稍后重试', model: '' };
      toast(err?.message || '测试失败，请稍后重试', 'err', 4200);
      renderItems();
    } finally {
      state.testing.delete(provider.id);
    }
  }

  async function removeProvider(provider) {
    const ok = await confirmDialog({
      title: `删除模型服务商「${provider.name}」？`,
      message: '删除后，正在使用它的智能体会回退为自动解析模型；已保存的 API Key 也会一并删除。此操作无法撤销。',
      confirmText: '确认删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await del(`/api/providers/${provider.id}`);
      delete state.results[provider.id];
      toast('模型服务商已删除', 'ok');
      await load();
    } catch (err) {
      toast(err?.message || '删除失败', 'err');
    }
  }

  const onClick = (e) => {
    if (e.target.closest('[data-pv-retry]')) { load(); return; }
    if (e.target.closest('[data-pv-new]')) {
      openProviderModal({ onSaved: () => load() });
      return;
    }
    const actionBtn = e.target.closest('[data-pv-action]');
    if (!actionBtn) return;
    const provider = state.items.find((p) => p.id === Number(actionBtn.dataset.id));
    if (!provider) return;
    const action = actionBtn.dataset.pvAction;
    if (action === 'test') testProvider(provider, actionBtn);
    else if (action === 'edit') openProviderModal({ provider, onSaved: () => load() });
    else if (action === 'delete') removeProvider(provider);
  };

  root.addEventListener('click', onClick);
  await load();

  return () => {
    root.removeEventListener('click', onClick);
  };
}
