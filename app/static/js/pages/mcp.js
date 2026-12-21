/* AgentHive — MCP tool servers: registry, connection test, tool discovery and detail. */
import { get, post, put, del } from '../api.js';
import {
  icon, esc, toast, openModal, confirmDialog, setButtonLoading, emptyState, loadingBlock, timeAgo,
} from '../ui.js';

const TRANSPORTS = {
  stdio: { label: 'stdio（本地进程）', desc: '通过命令行启动本地 MCP 服务，使用标准输入输出通信，适合 npx / python 等本地工具。' },
  streamable_http: { label: 'Streamable HTTP', desc: '连接支持 Streamable HTTP 传输方式的远程 MCP 服务，适合部署在服务器上的工具。' },
  sse: { label: 'SSE（Server-Sent Events）', desc: '连接使用旧版 SSE 传输的远程 MCP 服务，兼容较早的 MCP 实现。' },
};
const TRANSPORT_SHORT = { stdio: 'stdio', streamable_http: 'HTTP', sse: 'SSE' };

function schemaParams(schema) {
  const props = schema && typeof schema === 'object' && schema.properties && typeof schema.properties === 'object' ? schema.properties : {};
  const required = Array.isArray(schema?.required) ? schema.required : [];
  return Object.entries(props).map(([name, info]) => {
    let type = info?.type || 'any';
    if (Array.isArray(type)) type = type.join(' | ');
    if (info?.anyOf && Array.isArray(info.anyOf)) {
      const types = info.anyOf.map((x) => x?.type).filter(Boolean);
      if (types.length) type = types.join(' | ');
    }
    let description = info?.description || '';
    if (Array.isArray(info?.enum) && info.enum.length) {
      description += `${description ? ' ' : ''}可选值：${info.enum.map((v) => String(v)).join(' / ')}`;
    }
    return { name, type: String(type), required: required.includes(name), description };
  });
}

function toolsModalBody(server) {
  const tools = server.tools || [];
  return `<div class="tool-detail">
    ${tools.map((t) => {
    const params = schemaParams(t.input_schema || t.inputSchema);
    return `<div class="tool-detail-item" data-tool-item="${esc(t.name || '')}">
        <div class="td-name">${icon('plug')}${esc(t.name || '未命名工具')}</div>
        <div class="td-desc">${esc(t.description || '该工具没有提供说明。')}</div>
        ${params.length
    ? `<table class="param-table">
            <thead><tr><th>参数</th><th>类型</th><th>说明</th></tr></thead>
            <tbody>${params.map((p) => `<tr>
              <td>${esc(p.name)}${p.required ? '<span class="param-req">必填</span>' : ''}</td>
              <td><span class="param-type">${esc(p.type)}</span></td>
              <td>${esc(p.description || '—')}</td>
            </tr>`).join('')}</tbody>
          </table>`
    : '<div class="small faint mt-8">该工具无需参数。</div>'}
      </div>`;
  }).join('')}
  </div>`;
}

function openToolsModal(server, focusName = '') {
  const tools = server.tools || [];
  if (!tools.length) {
    toast('该服务还没有发现工具，请先点击「测试连接」', 'info');
    return;
  }
  const wrap = document.createElement('div');
  wrap.innerHTML = `<div class="small muted" style="margin-bottom:10px">来自 MCP 服务 <b>${esc(server.name)}</b>，共 ${tools.length} 个工具。挂载到智能体后，模型会在需要时自动调用它们。</div>${toolsModalBody(server)}`;
  const modal = openModal({
    title: `工具列表 · ${server.name}`,
    iconName: 'plug',
    body: wrap,
    size: 'lg',
  });
  if (focusName) {
    const target = wrap.querySelector(`[data-tool-item="${CSS.escape(focusName)}"]`);
    if (target) {
      target.style.borderColor = 'var(--honey)';
      target.style.background = '#fffbf0';
      setTimeout(() => target.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 80);
    }
  }
  return modal;
}

/* ========================================================================== */
/*  Add / edit modal                                                          */
/* ========================================================================== */
function addKvRow(container, key = '', value = '', placeholderKey = '名称', placeholderVal = '值') {
  const row = document.createElement('div');
  row.className = 'kv-row';
  row.innerHTML = `
    <input class="input input-sm" data-kv-key placeholder="${esc(placeholderKey)}" value="${esc(key)}" autocomplete="off" aria-label="变量名">
    <span class="kv-eq">=</span>
    <input class="input input-sm" data-kv-val placeholder="${esc(placeholderVal)}" value="${esc(value)}" autocomplete="off" aria-label="变量值">
    <button type="button" class="icon-btn danger" data-kv-remove title="移除" aria-label="移除这一行">${icon('x')}</button>`;
  container.appendChild(row);
}

function readKv(container) {
  const out = {};
  container.querySelectorAll('.kv-row').forEach((row) => {
    const k = row.querySelector('[data-kv-key]').value.trim();
    const v = row.querySelector('[data-kv-val]').value;
    if (k) out[k] = v;
  });
  return out;
}

function openMcpModal({ server = null, onSaved } = {}) {
  const editing = Boolean(server);
  const state = {
    transport: server?.transport || 'stdio',
    enabled: server ? Boolean(server.enabled) : true,
  };

  const body = document.createElement('div');
  body.className = 'stack';
  body.innerHTML = `
    <div class="panel-grid">
      <div class="field">
        <label class="field-label">服务名称 <span class="req">*</span></label>
        <input class="input" data-mcp="name" maxlength="100" placeholder="例如：文件系统工具" value="${esc(server?.name || '')}">
      </div>
      <div class="field">
        <label class="field-label">启用状态</label>
        <div class="row" style="min-height:42px">
          <button type="button" class="switch ${state.enabled ? 'on' : ''}" data-enabled-switch role="switch" aria-checked="${state.enabled}" aria-label="启用该 MCP 服务"></button>
          <span class="small muted" data-enabled-label>${state.enabled ? '已启用，可被挂载到智能体' : '已停用，不会出现在智能体的可选工具中'}</span>
        </div>
      </div>
      <div class="field span-2">
        <label class="field-label">说明 <span class="opt">可选</span></label>
        <textarea class="textarea" data-mcp="description" rows="2" maxlength="500" placeholder="这个 MCP 服务提供哪些能力？">${esc(server?.description || '')}</textarea>
      </div>
    </div>

    <div class="field">
      <label class="field-label">传输方式 <span class="req">*</span></label>
      <div class="stack" style="gap:8px" data-transport-picker>
        ${Object.entries(TRANSPORTS).map(([key, t]) => `
          <button type="button" class="option-card ${state.transport === key ? 'selected' : ''}" data-transport="${key}" style="width:100%;text-align:left">
            <span class="opt-radio"></span>
            <div style="min-width:0">
              <div class="option-title">${esc(t.label)}</div>
              <div class="option-desc">${esc(t.desc)}</div>
            </div>
          </button>`).join('')}
      </div>
    </div>

    <div class="stack" data-stdio-fields style="gap:14px">
      <div class="field">
        <label class="field-label">启动命令 <span class="req">*</span></label>
        <input class="input mono" data-mcp="command" maxlength="300" placeholder="例如：python 或 npx" value="${esc(server?.command || '')}" autocomplete="off">
      </div>
      <div class="field">
        <label class="field-label">命令参数 <span class="opt">每行一个</span></label>
        <textarea class="textarea code" data-mcp="args" rows="3" placeholder="例如：&#10;-m&#10;app.mcp_demo_server">${esc((server?.args || []).join('\n'))}</textarea>
        <div class="field-hint">每一行会作为一个独立参数传给启动命令，不要在同一行里用空格分隔多个参数。</div>
      </div>
      <div class="field">
        <label class="field-label">环境变量 <span class="opt">可选</span></label>
        <div class="kv-editor" data-kv="env"></div>
        <div class="mt-8"><button type="button" class="btn btn-outline btn-sm" data-kv-add="env">${icon('plus')}添加环境变量</button></div>
        <div class="field-hint">适合填写 API Key、访问令牌等敏感信息，保存时会加密存储。编辑时已保存的值显示为 ••••••••，保持不变即可。</div>
      </div>
    </div>

    <div class="stack" data-http-fields style="gap:14px">
      <div class="field">
        <label class="field-label">服务 URL <span class="req">*</span></label>
        <input class="input mono" data-mcp="url" maxlength="500" placeholder="https://example.com/mcp" value="${esc(server?.url || '')}" autocomplete="off">
      </div>
      <div class="field">
        <label class="field-label">请求头 <span class="opt">可选</span></label>
        <div class="kv-editor" data-kv="headers"></div>
        <div class="mt-8"><button type="button" class="btn btn-outline btn-sm" data-kv-add="headers">${icon('plus')}添加请求头</button></div>
        <div class="field-hint">例如 Authorization、X-API-Key 等。已保存的值同样会以掩码形式显示。</div>
      </div>
    </div>`;

  const foot = document.createElement('div');
  foot.className = 'row';
  foot.style.gap = '9px';
  foot.innerHTML = `<button type="button" class="btn btn-outline" data-act="cancel">取消</button>
    <button type="button" class="btn btn-primary" data-act="save">${icon('save')}${editing ? '保存修改' : '添加服务'}</button>`;

  const modal = openModal({
    title: editing ? '编辑 MCP 服务' : '添加 MCP 服务',
    iconName: 'plug',
    body,
    foot,
    size: 'lg',
  });

  const stdioEl = body.querySelector('[data-stdio-fields]');
  const httpEl = body.querySelector('[data-http-fields]');
  const envWrap = body.querySelector('[data-kv="env"]');
  const headersWrap = body.querySelector('[data-kv="headers"]');

  function syncTransport() {
    body.querySelectorAll('[data-transport]').forEach((b) => b.classList.toggle('selected', b.dataset.transport === state.transport));
    const isStdio = state.transport === 'stdio';
    stdioEl.classList.toggle('hidden', !isStdio);
    httpEl.classList.toggle('hidden', isStdio);
  }
  function syncEnabled() {
    const sw = body.querySelector('[data-enabled-switch]');
    sw.classList.toggle('on', state.enabled);
    sw.setAttribute('aria-checked', String(state.enabled));
    body.querySelector('[data-enabled-label]').textContent = state.enabled ? '已启用，可被挂载到智能体' : '已停用，不会出现在智能体的可选工具中';
  }

  const env = server?.env || {};
  const headers = server?.headers || {};
  if (Object.keys(env).length) Object.entries(env).forEach(([k, v]) => addKvRow(envWrap, k, v, '变量名', '变量值'));
  else addKvRow(envWrap, '', '', '变量名（如 API_KEY）', '变量值');
  if (Object.keys(headers).length) Object.entries(headers).forEach(([k, v]) => addKvRow(headersWrap, k, v, 'Header 名', 'Header 值'));
  else addKvRow(headersWrap, '', '', 'Header 名（如 Authorization）', 'Header 值');
  syncTransport();

  body.addEventListener('click', (e) => {
    const tBtn = e.target.closest('[data-transport]');
    if (tBtn) { state.transport = tBtn.dataset.transport; syncTransport(); return; }
    if (e.target.closest('[data-enabled-switch]')) { state.enabled = !state.enabled; syncEnabled(); return; }
    const addBtn = e.target.closest('[data-kv-add]');
    if (addBtn) {
      const target = addBtn.dataset.kvAdd === 'headers' ? headersWrap : envWrap;
      const isHeaders = addBtn.dataset.kvAdd === 'headers';
      addKvRow(target, '', '', isHeaders ? 'Header 名' : '变量名', isHeaders ? 'Header 值' : '变量值');
      const rows = target.querySelectorAll('.kv-row');
      rows[rows.length - 1]?.querySelector('[data-kv-key]')?.focus();
      return;
    }
    const delBtn = e.target.closest('[data-kv-remove]');
    if (delBtn) {
      const row = delBtn.closest('.kv-row');
      const wrap = row?.parentElement;
      row?.remove();
      if (wrap && !wrap.querySelector('.kv-row')) {
        const isHeaders = wrap === headersWrap;
        addKvRow(wrap, '', '', isHeaders ? 'Header 名' : '变量名', isHeaders ? 'Header 值' : '变量值');
      }
    }
  });

  foot.querySelector('[data-act="cancel"]').addEventListener('click', () => modal.close());
  foot.querySelector('[data-act="save"]').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const name = body.querySelector('[data-mcp="name"]').value.trim();
    const description = body.querySelector('[data-mcp="description"]').value.trim();
    if (!name) { toast('请填写 MCP 服务名称', 'err'); body.querySelector('[data-mcp="name"]').focus(); return; }
    const payload = {
      name,
      description,
      transport: state.transport,
      command: '',
      args: [],
      env: {},
      url: '',
      headers: {},
      enabled: state.enabled,
    };
    if (state.transport === 'stdio') {
      const command = body.querySelector('[data-mcp="command"]').value.trim();
      if (!command) { toast('请填写启动命令，例如 python 或 npx', 'err'); body.querySelector('[data-mcp="command"]').focus(); return; }
      payload.command = command;
      payload.args = body.querySelector('[data-mcp="args"]').value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      payload.env = readKv(envWrap);
    } else {
      const url = body.querySelector('[data-mcp="url"]').value.trim();
      if (!/^https?:\/\//i.test(url)) { toast('服务 URL 需要以 http:// 或 https:// 开头', 'err'); body.querySelector('[data-mcp="url"]').focus(); return; }
      payload.url = url;
      payload.headers = readKv(headersWrap);
    }
    setButtonLoading(btn, true, '保存中…');
    try {
      const saved = editing
        ? await put(`/api/mcp-servers/${server.id}`, payload)
        : await post('/api/mcp-servers', payload);
      toast(editing ? 'MCP 服务已更新' : 'MCP 服务已添加，建议点击「测试」验证连接', 'ok');
      modal.close();
      if (onSaved) onSaved(saved, editing);
    } catch (err) {
      setButtonLoading(btn, false);
      toast(err?.message || '保存失败，请稍后重试', 'err');
    }
  });
}

/* ========================================================================== */
/*  Page                                                                      */
/* ========================================================================== */
function statusInfo(server) {
  if (!server.enabled) return { dot: 'dot-unknown', text: '已停用', title: '该服务已停用' };
  if (server.last_status === 'ok') return { dot: 'dot-ok', text: `已连接 · ${server.tool_count} 个工具`, title: server.last_connected_at ? `上次连接：${timeAgo(server.last_connected_at)}` : '连接正常' };
  if (server.last_status === 'error') return { dot: 'dot-err', text: '连接失败', title: server.last_error || '连接失败' };
  return { dot: 'dot-unknown', text: '尚未测试', title: '点击「测试」验证连接并发现工具' };
}

function cardHtml(server) {
  const st = statusInfo(server);
  const tools = server.tools || [];
  const shown = tools.slice(0, 5);
  const cmd = server.transport === 'stdio'
    ? [server.command, ...(server.args || [])].filter(Boolean).join(' ')
    : server.url;
  const badges = [
    server.is_builtin ? `<span class="badge badge-honey">${icon('sparkles')}内置演示</span>` : '',
    `<span class="badge badge-gray">${esc(TRANSPORT_SHORT[server.transport] || server.transport)}</span>`,
    server.enabled ? '' : '<span class="badge badge-gray">已停用</span>',
  ].join('');
  return `<article class="mcp-card" data-mcp-card="${server.id}">
    <div class="mcp-card-top">
      <div class="mcp-ico ${server.is_builtin ? '' : 'ext'}">${icon(server.is_builtin ? 'sparkles' : 'plug')}</div>
      <div class="grow">
        <div class="mcp-name">${esc(server.name)} ${badges}</div>
        <div class="mcp-desc">${esc(server.description || '还没有填写说明。')}</div>
      </div>
      <span class="dot ${st.dot}" title="${esc(st.title)}" aria-label="${esc(st.text)}"></span>
    </div>
    <div class="mcp-cmd" title="${esc(cmd)}">${esc(cmd || '（未配置地址）')}</div>
    <div class="mcp-tools">
      ${shown.map((t) => `<button type="button" class="chip" data-mcp-tool="${esc(t.name || '')}" data-mcp-server="${server.id}" title="${esc(t.description || t.name || '')}">${icon('zap')}${esc(t.name || '工具')}</button>`).join('')}
      ${tools.length > shown.length ? `<button type="button" class="chip chip-honey" data-mcp-tool-more="${server.id}">+${tools.length - shown.length} 个工具</button>` : ''}
      ${!tools.length ? `<span class="small faint">${server.last_status === 'error' ? '未发现工具' : '尚未发现工具，点击「测试」获取工具列表'}</span>` : ''}
    </div>
    ${server.last_status === 'error' && server.last_error ? `<div class="mcp-error">${esc(server.last_error)}</div>` : ''}
    <div class="mcp-foot">
      <span class="mcp-status"><span class="dot ${st.dot}"></span>${esc(st.text)}</span>
      ${tools.length ? `<button type="button" class="btn btn-ghost btn-sm" data-mcp-action="tools" data-id="${server.id}">${icon('layers')}工具</button>` : ''}
      <button type="button" class="btn btn-soft btn-sm" data-mcp-action="test" data-id="${server.id}">${icon('zap')}测试</button>
      ${server.is_builtin ? '' : `<button type="button" class="btn btn-outline btn-sm btn-icon" data-mcp-action="edit" data-id="${server.id}" title="编辑" aria-label="编辑">${icon('edit')}</button>
      <button type="button" class="btn btn-danger btn-sm btn-icon" data-mcp-action="delete" data-id="${server.id}" title="删除" aria-label="删除">${icon('trash')}</button>`}
    </div>
  </article>`;
}

export async function render(root) {
  root.innerHTML = `<div class="page">
    <div class="page-head">
      <div>
        <h1 class="page-title">${icon('plug')}MCP 工具</h1>
        <p class="page-sub">接入 Model Context Protocol 服务，把外部工具的能力交给智能体。支持本地 stdio 进程与远程 HTTP / SSE 服务。</p>
      </div>
      <div class="page-actions">
        <button type="button" class="btn btn-primary" data-mcp-new>${icon('plus')}添加 MCP 服务</button>
      </div>
    </div>
    <div class="banner banner-neutral" style="margin-bottom:18px">
      ${icon('info')}
      <div>系统内置了一个演示 MCP 服务（计算器、当前时间、模拟天气、文本统计），无需任何配置即可在智能体中体验工具调用。添加自定义服务后，点击「测试」即可自动发现可用工具。</div>
    </div>
    <div data-mcp-body>${loadingBlock('正在加载 MCP 服务…')}</div>
  </div>`;

  const bodyEl = root.querySelector('[data-mcp-body]');
  const state = { items: [], testing: new Set() };

  function renderItems() {
    if (!state.items.length) {
      bodyEl.innerHTML = `<div class="card">${emptyState({
        iconName: 'plug',
        title: '还没有 MCP 服务',
        desc: '添加一个 MCP 服务，让智能体能够调用外部工具，例如读写文件、查询数据库、发起请求等。',
        action: `<button type="button" class="btn btn-primary btn-lg" data-mcp-new>${icon('plus')}添加 MCP 服务</button>`,
      })}</div>`;
      return;
    }
    bodyEl.innerHTML = `<div class="tool-grid">${state.items.map(cardHtml).join('')}</div>`;
  }

  async function load() {
    try {
      const data = await get('/api/mcp-servers');
      state.items = data.items || [];
      renderItems();
    } catch (err) {
      bodyEl.innerHTML = emptyState({
        iconName: 'alert',
        title: 'MCP 服务加载失败',
        desc: err?.message || '请稍后重试',
        action: `<button type="button" class="btn btn-primary" data-mcp-retry>${icon('refresh')}重新加载</button>`,
      });
    }
  }

  async function testServer(server, btn) {
    if (state.testing.has(server.id)) return;
    state.testing.add(server.id);
    if (btn) setButtonLoading(btn, true, '测试中…');
    try {
      const res = await post(`/api/mcp-servers/${server.id}/test`, {});
      const updated = res.server;
      if (updated) {
        const idx = state.items.findIndex((s) => s.id === updated.id);
        if (idx >= 0) state.items[idx] = updated;
      }
      toast(res.message || (res.ok ? '连接成功' : '连接失败'), res.ok ? 'ok' : 'err', res.ok ? 3600 : 5200);
      renderItems();
      if (res.ok && updated && updated.tool_count > 0) {
        // Let the user inspect the newly discovered tools right away.
        setTimeout(() => { if (updated) openToolsModal(updated); }, 250);
      }
    } catch (err) {
      toast(err?.message || '测试失败，请稍后重试', 'err', 4800);
      if (btn && btn.isConnected) setButtonLoading(btn, false);
    } finally {
      state.testing.delete(server.id);
    }
  }

  async function removeServer(server) {
    const ok = await confirmDialog({
      title: `删除 MCP 服务「${server.name}」？`,
      message: '删除后，已挂载它的智能体将不再能调用该服务提供的工具。此操作无法撤销。',
      confirmText: '确认删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await del(`/api/mcp-servers/${server.id}`);
      toast('MCP 服务已删除', 'ok');
      await load();
    } catch (err) {
      toast(err?.message || '删除失败', 'err');
    }
  }

  const onClick = (e) => {
    if (e.target.closest('[data-mcp-retry]')) { load(); return; }
    if (e.target.closest('[data-mcp-new]')) {
      openMcpModal({ onSaved: () => load() });
      return;
    }
    const moreBtn = e.target.closest('[data-mcp-tool-more]');
    if (moreBtn) {
      const server = state.items.find((s) => s.id === Number(moreBtn.dataset.mcpToolMore));
      if (server) openToolsModal(server);
      return;
    }
    const toolChip = e.target.closest('[data-mcp-tool]');
    if (toolChip) {
      const server = state.items.find((s) => s.id === Number(toolChip.dataset.mcpServer));
      if (server) openToolsModal(server, toolChip.dataset.mcpTool);
      return;
    }
    const actionBtn = e.target.closest('[data-mcp-action]');
    if (!actionBtn) return;
    const server = state.items.find((s) => s.id === Number(actionBtn.dataset.id));
    if (!server) return;
    const action = actionBtn.dataset.mcpAction;
    if (action === 'tools') openToolsModal(server);
    else if (action === 'test') testServer(server, actionBtn);
    else if (action === 'edit') openMcpModal({ server, onSaved: () => load() });
    else if (action === 'delete') removeServer(server);
  };

  root.addEventListener('click', onClick);
  await load();

  return () => {
    root.removeEventListener('click', onClick);
  };
}
