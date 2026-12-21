/* AgentHive — knowledge bases: list, internal document ingestion, external connectors and retrieval test. */
import { get, post, put, del } from '../api.js';
import {
  icon, esc, toast, openModal, confirmDialog, setButtonLoading, emptyState, loadingBlock,
  timeAgo, fmtBytes,
} from '../ui.js';
import { navigate } from '../router.js';

const MAX_UPLOAD = 15 * 1024 * 1024;
const ACCEPT = '.txt,.md,.markdown,.csv,.tsv,.json,.yaml,.yml,.log,.xml,.html,.htm,.pdf,.docx';
const KB_EMOJIS = ['📚', '📄', '🧠', '🏢', '🛒', '⚖️', '🩺', '🎓', '🌱', '🛠️', '📊', '🗂️', '🍯', '🌐', '📝', '🔍'];
const PROVIDERS = {
  ragflow: { name: 'RAGFlow', hint: '例如 http://127.0.0.1:9380（系统会自动拼接 /api/v1/retrieval）' },
  dify: { name: 'Dify', hint: '例如 http://127.0.0.1/v1（系统会调用 {地址}/datasets/{数据集 ID}/retrieve）' },
};

function parseId(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function providerName(provider) {
  return PROVIDERS[provider]?.name || provider || '外部服务';
}

function sourceLabel(type) {
  if (type === 'url') return '网页';
  if (type === 'text') return '文本';
  return '文件';
}

function sourceIcon(type) {
  if (type === 'url') return 'globe';
  if (type === 'text') return 'edit';
  return 'file-text';
}

function fmtScore(score) {
  const n = Number(score);
  if (!Number.isFinite(n)) return '';
  return n >= 10 ? n.toFixed(1) : n.toFixed(2);
}

/* ========================================================================== */
/*  Create / edit modal                                                       */
/* ========================================================================== */
function openKbModal({ kb = null, onSaved } = {}) {
  const editing = Boolean(kb);
  const state = {
    emoji: (kb && kb.emoji) || '📚',
    kind: kb ? (kb.kind === 'external' ? 'external' : 'internal') : 'internal',
    provider: kb && kb.provider && kb.provider !== 'internal' ? kb.provider : 'ragflow',
  };

  const body = document.createElement('div');
  body.className = 'stack';
  body.innerHTML = `
    <div class="field">
      <label class="field-label">图标</label>
      <div class="emoji-picker" data-emoji-picker>
        ${KB_EMOJIS.map((e) => `<button type="button" class="emoji-opt" data-emoji="${e}" aria-label="选择图标 ${e}">${e}</button>`).join('')}
      </div>
    </div>
    <div class="field">
      <label class="field-label">名称 <span class="req">*</span></label>
      <input class="input" data-kb="name" maxlength="100" placeholder="例如：产品手册知识库" value="${esc(kb?.name || '')}">
    </div>
    <div class="field">
      <label class="field-label">说明 <span class="opt">可选</span></label>
      <textarea class="textarea" data-kb="description" rows="2" maxlength="500" placeholder="这个知识库里主要放什么内容？">${esc(kb?.description || '')}</textarea>
    </div>
    <div class="field">
      <label class="field-label">类型</label>
      <div class="pick-grid" data-kind-picker>
        <button type="button" class="pick-card ${state.kind === 'internal' ? 'selected' : ''} ${editing ? 'disabled' : ''}" data-kind-opt="internal"${editing ? ' aria-disabled="true"' : ''}>
          <div class="row" style="align-items:flex-start;gap:10px">
            <div class="pick-emoji">${icon('book')}</div>
            <div class="pick-main">
              <div class="pick-name">内部知识库</div>
              <div class="pick-meta">上传文件、粘贴文本或导入网页，本地切分并检索</div>
            </div>
          </div>
        </button>
        <button type="button" class="pick-card ${state.kind === 'external' ? 'selected' : ''} ${editing ? 'disabled' : ''}" data-kind-opt="external"${editing ? ' aria-disabled="true"' : ''}>
          <div class="row" style="align-items:flex-start;gap:10px">
            <div class="pick-emoji">${icon('link')}</div>
            <div class="pick-main">
              <div class="pick-name">外部连接器</div>
              <div class="pick-meta">接入 RAGFlow 或 Dify 知识库，实时调用外部检索</div>
            </div>
          </div>
        </button>
      </div>
      ${editing ? `<div class="field-hint">知识库类型创建后不可更改。</div>` : ''}
    </div>
    <div class="stack" data-external-fields style="gap:14px">
      <div class="field">
        <label class="field-label">外部服务 <span class="req">*</span></label>
        <div class="segmented" data-provider-picker role="tablist">
          <button type="button" data-provider-opt="ragflow">RAGFlow</button>
          <button type="button" data-provider-opt="dify">Dify</button>
        </div>
      </div>
      <div class="field">
        <label class="field-label">服务地址 <span class="req">*</span></label>
        <input class="input" data-kb="endpoint" maxlength="400" placeholder="http://127.0.0.1:9380" value="${esc(kb?.endpoint || '')}" autocomplete="off">
        <div class="field-hint" data-endpoint-hint></div>
      </div>
      <div class="field">
        <label class="field-label">数据集 ID <span class="req">*</span></label>
        <input class="input" data-kb="dataset_id" maxlength="200" placeholder="RAGFlow 的知识库 ID，或 Dify 的 dataset_id" value="${esc(kb?.dataset_id || '')}" autocomplete="off">
      </div>
      <div class="field">
        <label class="field-label">API Key <span class="opt">可选</span></label>
        <input class="input" type="password" data-kb="api_key" maxlength="400" autocomplete="new-password" placeholder="${kb?.has_api_key ? '已保存密钥，留空保持不变' : '外部服务要求的访问密钥'}">
        <div class="field-hint">密钥会加密保存，接口返回时只显示掩码，不会回传到浏览器。</div>
        ${kb?.has_api_key ? `<label class="checkbox-row" style="margin-top:2px"><input type="checkbox" data-kb="clear_api_key"><span>清除已保存的 API Key</span></label>` : ''}
      </div>
    </div>`;

  const foot = document.createElement('div');
  foot.className = 'row';
  foot.style.gap = '9px';
  foot.innerHTML = `<button type="button" class="btn btn-outline" data-act="cancel">取消</button>
    <button type="button" class="btn btn-primary" data-act="save">${icon('save')}${editing ? '保存修改' : '创建知识库'}</button>`;

  const modal = openModal({
    title: editing ? '编辑知识库' : '新建知识库',
    iconName: editing ? 'edit' : 'book',
    body,
    foot,
    size: 'lg',
  });

  const extEl = body.querySelector('[data-external-fields]');
  const endpointInput = body.querySelector('[data-kb="endpoint"]');
  const endpointHint = body.querySelector('[data-endpoint-hint]');

  function syncEmoji() {
    body.querySelectorAll('[data-emoji]').forEach((b) => b.classList.toggle('active', b.dataset.emoji === state.emoji));
  }
  function syncKind() {
    body.querySelectorAll('[data-kind-opt]').forEach((b) => b.classList.toggle('selected', b.dataset.kindOpt === state.kind));
    extEl.classList.toggle('hidden', state.kind !== 'external');
  }
  function syncProvider() {
    body.querySelectorAll('[data-provider-opt]').forEach((b) => b.classList.toggle('active', b.dataset.providerOpt === state.provider));
    endpointHint.textContent = PROVIDERS[state.provider]?.hint || '';
    endpointInput.placeholder = state.provider === 'dify' ? 'http://127.0.0.1/v1' : 'http://127.0.0.1:9380';
  }
  syncEmoji();
  syncKind();
  syncProvider();

  body.addEventListener('click', (e) => {
    const emojiBtn = e.target.closest('[data-emoji]');
    if (emojiBtn) { state.emoji = emojiBtn.dataset.emoji; syncEmoji(); return; }
    const kindBtn = e.target.closest('[data-kind-opt]');
    if (kindBtn) {
      if (editing) { toast('知识库类型创建后不可更改', 'info', 1800); return; }
      state.kind = kindBtn.dataset.kindOpt === 'external' ? 'external' : 'internal';
      syncKind();
      return;
    }
    const providerBtn = e.target.closest('[data-provider-opt]');
    if (providerBtn) { state.provider = providerBtn.dataset.providerOpt; syncProvider(); }
  });

  foot.querySelector('[data-act="cancel"]').addEventListener('click', () => modal.close());
  foot.querySelector('[data-act="save"]').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const name = body.querySelector('[data-kb="name"]').value.trim();
    const description = body.querySelector('[data-kb="description"]').value.trim();
    if (!name) { toast('请填写知识库名称', 'err'); body.querySelector('[data-kb="name"]').focus(); return; }
    const payload = {
      name,
      description,
      emoji: state.emoji,
      kind: state.kind,
      provider: state.kind === 'external' ? state.provider : 'internal',
      endpoint: '',
      dataset_id: '',
      api_key: '',
      clear_api_key: false,
    };
    if (state.kind === 'external') {
      const endpoint = body.querySelector('[data-kb="endpoint"]').value.trim().replace(/\/+$/, '');
      const datasetId = body.querySelector('[data-kb="dataset_id"]').value.trim();
      if (!/^https?:\/\//i.test(endpoint)) {
        toast('服务地址需要以 http:// 或 https:// 开头', 'err');
        endpointInput.focus();
        return;
      }
      if (!datasetId) {
        toast('请填写外部知识库的数据集 ID', 'err');
        body.querySelector('[data-kb="dataset_id"]').focus();
        return;
      }
      payload.endpoint = endpoint;
      payload.dataset_id = datasetId;
      payload.api_key = body.querySelector('[data-kb="api_key"]').value.trim();
      const clearBox = body.querySelector('[data-kb="clear_api_key"]');
      payload.clear_api_key = Boolean(clearBox && clearBox.checked);
    }
    setButtonLoading(btn, true, '保存中…');
    try {
      const saved = editing
        ? await put(`/api/knowledge-bases/${kb.id}`, payload)
        : await post('/api/knowledge-bases', payload);
      toast(editing ? '知识库已更新' : (saved.kind === 'external' ? '外部知识库已创建，可以在右侧检索测试' : '知识库已创建，现在可以添加文档了'), 'ok');
      modal.close();
      if (onSaved) onSaved(saved, editing);
    } catch (err) {
      setButtonLoading(btn, false);
      toast(err?.message || '保存失败，请稍后重试', 'err');
    }
  });
}

/* ========================================================================== */
/*  List view                                                                 */
/* ========================================================================== */
function kbCardHtml(kb) {
  const external = kb.kind === 'external';
  return `<article class="kb-card" data-kb-open="${kb.id}" role="button" tabindex="0">
    <div class="kb-card-top">
      <div class="agent-emoji-tile sm">${esc(kb.emoji || '📚')}</div>
      <div class="grow">
        <div class="kb-name ellipsis">${esc(kb.name)}</div>
        <div class="row wrap" style="gap:5px;margin-top:6px">
          ${external
    ? `<span class="badge badge-violet">${icon('link')}外部连接 · ${esc(providerName(kb.provider))}</span>`
    : `<span class="badge badge-honey">${icon('book')}内部知识库</span>`}
        </div>
      </div>
      <button type="button" class="icon-btn" data-kb-edit="${kb.id}" title="编辑知识库" aria-label="编辑知识库">${icon('edit')}</button>
    </div>
    <p class="kb-desc clamp-2">${esc(kb.description || '还没有填写说明。')}</p>
    ${external ? `<div class="kb-endpoint" title="${esc(kb.endpoint || '')}">${icon('link')} ${esc(kb.endpoint || '未配置地址')} · ${esc(kb.dataset_id || '')}</div>` : ''}
    <div class="kb-meta-row">
      ${external
    ? `<span class="st">${icon('link')}检索时实时调用外部服务</span>${kb.has_api_key ? `<span class="st">${icon('lock')}已配置密钥</span>` : ''}`
    : `<span class="st">${icon('file-text')}${kb.doc_count} 篇文档</span><span class="st">${icon('layers')}${kb.chunk_count} 个片段</span>`}
      <span class="st" style="margin-left:auto">${icon('clock')}${timeAgo(kb.updated_at)}</span>
    </div>
    <div class="my-agent-foot" style="margin-top:12px">
      <a class="btn btn-outline btn-sm" href="#/knowledge/${kb.id}">${icon('book-open')}${external ? '检索测试' : '管理文档与检索'}</a>
      <button type="button" class="btn btn-danger btn-sm btn-icon" data-kb-del="${kb.id}" title="删除知识库" aria-label="删除知识库">${icon('trash')}</button>
    </div>
  </article>`;
}

async function renderList(root) {
  root.innerHTML = `<div class="page">
    <div class="page-head">
      <div>
        <h1 class="page-title">${icon('book')}知识库</h1>
        <p class="page-sub">为智能体准备可靠的知识来源：上传内部文档，或连接 RAGFlow / Dify 等外部知识库。</p>
      </div>
      <div class="page-actions">
        <button type="button" class="btn btn-primary" data-kb-new>${icon('plus')}新建知识库</button>
      </div>
    </div>
    <div data-kb-body>${loadingBlock('正在加载知识库…')}</div>
  </div>`;

  const bodyEl = root.querySelector('[data-kb-body]');
  const state = { items: [] };

  function renderItems() {
    if (!state.items.length) {
      bodyEl.innerHTML = `<div class="card">${emptyState({
        iconName: 'book',
        title: '还没有知识库',
        desc: '把产品手册、制度文档、常见问题整理成知识库，挂载到智能体后，它就能基于这些内容准确回答。也可以直接连接外部的 RAGFlow / Dify 知识库。',
        action: `<button type="button" class="btn btn-primary btn-lg" data-kb-new>${icon('plus')}新建第一个知识库</button>`,
      })}</div>`;
      return;
    }
    bodyEl.innerHTML = `
      <div class="banner banner-neutral" style="margin-bottom:18px">
        ${icon('info')}
        <div>内部知识库支持 <b>TXT / Markdown / PDF / Word / CSV / JSON / HTML</b> 等格式；外部连接器可直接接入 <b>RAGFlow</b> 与 <b>Dify</b>。在智能体设计页的「资源」标签挂载后，对话时会自动检索并引用。</div>
      </div>
      <div class="kb-grid">${state.items.map(kbCardHtml).join('')}</div>`;
    // Also keep the head button enabled state consistent.
  }

  async function load() {
    try {
      const data = await get('/api/knowledge-bases');
      state.items = data.items || [];
      renderItems();
    } catch (err) {
      bodyEl.innerHTML = emptyState({
        iconName: 'alert',
        title: '知识库加载失败',
        desc: err?.message || '请稍后重试',
        action: `<button type="button" class="btn btn-primary" data-kb-retry>${icon('refresh')}重新加载</button>`,
      });
    }
  }

  async function removeKb(kb) {
    const ok = await confirmDialog({
      title: `删除知识库「${kb.name}」？`,
      message: '删除后其中的文档与检索索引会一并移除，已挂载它的智能体将不再能检索到这些内容。此操作无法撤销。',
      confirmText: '确认删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await del(`/api/knowledge-bases/${kb.id}`);
      toast('知识库已删除', 'ok');
      await load();
    } catch (err) {
      toast(err?.message || '删除失败', 'err');
    }
  }

  const onClick = (e) => {
    if (e.target.closest('[data-kb-new]')) {
      openKbModal({
        onSaved: (saved) => { navigate(`#/knowledge/${saved.id}`); },
      });
      return;
    }
    if (e.target.closest('[data-kb-retry]')) { load(); return; }
    const editBtn = e.target.closest('[data-kb-edit]');
    if (editBtn) {
      const kb = state.items.find((k) => k.id === Number(editBtn.dataset.kbEdit));
      if (kb) openKbModal({ kb, onSaved: () => load() });
      return;
    }
    const delBtn = e.target.closest('[data-kb-del]');
    if (delBtn) {
      const kb = state.items.find((k) => k.id === Number(delBtn.dataset.kbDel));
      if (kb) removeKb(kb);
      return;
    }
    const card = e.target.closest('[data-kb-open]');
    if (card) {
      if (e.target.closest('a, button')) return;
      navigate(`/knowledge/${card.dataset.kbOpen}`);
    }
  };
  const onKeydown = (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const card = e.target.closest?.('[data-kb-open]');
    if (card && e.target === card) {
      e.preventDefault();
      navigate(`/knowledge/${card.dataset.kbOpen}`);
    }
  };

  root.addEventListener('click', onClick);
  root.addEventListener('keydown', onKeydown);
  await load();

  return () => {
    root.removeEventListener('click', onClick);
    root.removeEventListener('keydown', onKeydown);
  };
}

/* ========================================================================== */
/*  Detail view                                                               */
/* ========================================================================== */
function docRowHtml(doc) {
  return `<div class="doc-row" data-doc-row="${doc.id}">
    <div class="doc-ico">${icon(sourceIcon(doc.source_type))}</div>
    <div class="doc-main">
      <div class="doc-name"><span>${esc(doc.name)}</span><span class="badge badge-gray">${sourceLabel(doc.source_type)}</span></div>
      <div class="doc-preview">${esc(doc.preview || '（无预览内容）')}</div>
      <div class="doc-meta">
        <span>${icon('layers')} ${doc.chunk_count} 个片段</span>
        <span>${fmtBytes(doc.size)}</span>
        <span>${timeAgo(doc.created_at)}添加</span>
      </div>
    </div>
    <button type="button" class="icon-btn danger" data-doc-del="${doc.id}" title="删除文档" aria-label="删除文档">${icon('trash')}</button>
  </div>`;
}

async function renderDetail(root, ctx) {
  const kbId = parseId(ctx.kbId);
  if (!kbId) {
    root.innerHTML = `<div class="page"><div class="card">${emptyState({
      iconName: 'alert', title: '知识库地址无效', desc: '请从知识库列表重新进入。',
      action: `<a class="btn btn-primary" href="#/knowledge">${icon('book')}返回知识库</a>`,
    })}</div></div>`;
    return undefined;
  }

  root.innerHTML = `<div class="page">${loadingBlock('正在加载知识库…')}</div>`;

  let kb;
  try {
    kb = await get(`/api/knowledge-bases/${kbId}`);
  } catch (err) {
    root.innerHTML = `<div class="page"><div class="card">${emptyState({
      iconName: 'alert',
      title: '无法打开知识库',
      desc: err?.message || '知识库不存在或已被删除。',
      action: `<a class="btn btn-primary" href="#/knowledge">${icon('book')}返回知识库</a>`,
    })}</div></div>`;
    return undefined;
  }

  const state = { kb, docs: kb.documents || [], searchDone: false };

  function kindBadge() {
    return state.kb.kind === 'external'
      ? `<span class="badge badge-violet">${icon('link')}外部连接 · ${esc(providerName(state.kb.provider))}</span>`
      : `<span class="badge badge-honey">${icon('book')}内部知识库</span>`;
  }

  function docListHtml() {
    if (!state.docs.length) {
      return `<div class="empty-inline">还没有文档。上传文件、粘贴文本或导入网页，为知识库填充内容。</div>`;
    }
    return state.docs.map(docRowHtml).join('');
  }

  function uploadCardHtml() {
    return `<section class="panel-card">
      <div class="panel-card-head">
        <div>
          <h3>${icon('upload')}添加文档</h3>
          <p>文档会自动切分并建立检索索引，上传后可以立即在右侧检索测试。</p>
        </div>
      </div>
      <div class="dropzone" data-dropzone role="button" tabindex="0" aria-label="上传文档">
        <div class="dz-ico">${icon('upload')}</div>
        <b>点击选择文件，或将文件拖拽到此处</b>
        <span>支持 TXT、Markdown、PDF、Word（.docx）、CSV、JSON、HTML 等格式，单个文件不超过 15 MB</span>
      </div>
      <input type="file" class="hidden" data-file-input accept="${ACCEPT}" multiple>
      <div class="uploader-actions">
        <button type="button" class="btn btn-outline btn-sm" data-add-text>${icon('edit')}粘贴文本</button>
        <button type="button" class="btn btn-outline btn-sm" data-add-url>${icon('globe')}导入网页</button>
      </div>
    </section>`;
  }

  function externalCardHtml() {
    const k = state.kb;
    return `<section class="panel-card">
      <div class="panel-card-head">
        <div>
          <h3>${icon('link')}外部知识库连接</h3>
          <p>该知识库的文档由外部服务管理。对话或检索测试时，AgentHive 会实时调用对方接口获取结果。</p>
        </div>
        <button type="button" class="btn btn-outline btn-sm" data-kb-edit>${icon('edit')}编辑连接</button>
      </div>
      <div class="ext-info">
        <div class="fact-row"><span>连接类型</span><b>${esc(providerName(k.provider))}</b></div>
        <div class="fact-row"><span>服务地址</span><b>${esc(k.endpoint || '—')}</b></div>
        <div class="fact-row"><span>数据集 ID</span><b>${esc(k.dataset_id || '—')}</b></div>
        <div class="fact-row"><span>API Key</span><b>${k.has_api_key ? '已配置（加密保存）' : '未配置'}</b></div>
        <div class="fact-row"><span>更新于</span><b>${timeAgo(k.updated_at)}</b></div>
      </div>
      <div class="banner banner-blue" style="margin-top:14px">
        ${icon('info')}
        <div>${k.provider === 'dify'
    ? 'Dify 检索会调用 <code>{服务地址}/datasets/{数据集 ID}/retrieve</code>，请确认服务地址已包含版本前缀（如 /v1）。'
    : 'RAGFlow 检索会调用 <code>{服务地址}/api/v1/retrieval</code>（地址已包含 /api/v1 时会自动识别）。'}</div>
      </div>
    </section>`;
  }

  function searchPanelHtml() {
    return `<aside class="search-panel">
      <section class="panel-card">
        <div class="panel-card-head">
          <div>
            <h3>${icon('search')}检索测试</h3>
            <p>输入一个问题，看看这个知识库会召回哪些内容片段。</p>
          </div>
        </div>
        <div class="field">
          <div class="input-icon">${icon('search')}<input class="input" data-search-q maxlength="500" placeholder="例如：差旅报销标准是多少？" autocomplete="off"></div>
        </div>
        <div class="row mt-12" style="gap:8px;flex-wrap:wrap">
          <select class="select input-sm" data-search-k style="width:118px" aria-label="返回条数">
            <option value="3">返回 3 条</option>
            <option value="5" selected>返回 5 条</option>
            <option value="8">返回 8 条</option>
            <option value="12">返回 12 条</option>
          </select>
          <button type="button" class="btn btn-primary btn-sm grow" data-search-btn>${icon('search')}开始检索</button>
        </div>
        <div data-search-out></div>
      </section>
      <div class="side-tip">
        ${icon('sparkles')}
        <div>在智能体设计页的「资源」标签挂载这个知识库，对话时它就会自动检索并引用这里的内容，执行过程里可以看到每次检索的召回片段。</div>
      </div>
    </aside>`;
  }

  function detailHtml() {
    const k = state.kb;
    const external = k.kind === 'external';
    return `
      <div class="crumbs">
        <a href="#/knowledge">${icon('book')}知识库</a>${icon('chevron-right')}<span>${esc(k.name)}</span>
      </div>
      <div class="kb-detail-head">
        <div class="agent-emoji-tile">${esc(k.emoji || '📚')}</div>
        <div class="grow" style="min-width:0">
          <h1>${esc(k.name)} ${kindBadge()}</h1>
          <div class="kb-desc">${esc(k.description || '还没有填写说明。')}</div>
          <div class="kb-meta-row" style="border-top:none;padding-top:8px;margin-top:8px">
            ${external
    ? `<span class="st">${icon('link')}外部连接 · ${esc(providerName(k.provider))}</span>`
    : `<span class="st">${icon('file-text')}<b data-kb-stat="docs">${k.doc_count}</b>&nbsp;篇文档</span><span class="st">${icon('layers')}<b data-kb-stat="chunks">${k.chunk_count}</b>&nbsp;个片段</span>`}
            <span class="st">${icon('clock')}更新于 ${timeAgo(k.updated_at)}</span>
          </div>
        </div>
        <div class="row wrap" style="gap:6px">
          ${external ? '' : `<button type="button" class="btn btn-outline btn-sm" data-kb-edit>${icon('edit')}编辑</button>`}
          <button type="button" class="btn btn-danger btn-sm" data-kb-delete>${icon('trash')}删除</button>
        </div>
      </div>
      <div class="kb-detail-grid">
        <div class="stack" style="gap:16px;min-width:0">
          ${external ? externalCardHtml() : `${uploadCardHtml()}
          <section class="panel-card">
            <div class="panel-card-head">
              <div>
                <h3>${icon('file-text')}文档列表 <span class="badge badge-gray" data-doc-count>${state.docs.length}</span></h3>
                <p>删除文档会同时移除它的所有文本片段；文档列表按添加时间倒序排列。</p>
              </div>
            </div>
            <div class="doc-list" data-doc-list>${docListHtml()}</div>
          </section>`}
        </div>
        ${searchPanelHtml()}
      </div>`;
  }

  function bindDropzone() {
    const dz = root.querySelector('[data-dropzone]');
    const input = root.querySelector('[data-file-input]');
    if (!dz || !input) return;
    dz.addEventListener('click', () => input.click());
    dz.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); }
    });
    input.addEventListener('change', () => {
      const files = Array.from(input.files || []);
      input.value = '';
      uploadFiles(files);
    });
    ['dragenter', 'dragover'].forEach((evt) => dz.addEventListener(evt, (e) => {
      e.preventDefault();
      e.stopPropagation();
      dz.classList.add('drag');
    }));
    ['dragleave', 'dragend', 'drop'].forEach((evt) => dz.addEventListener(evt, (e) => {
      e.preventDefault();
      e.stopPropagation();
      dz.classList.remove('drag');
    }));
    dz.addEventListener('drop', (e) => {
      uploadFiles(Array.from(e.dataTransfer?.files || []));
    });
  }

  function paintDetail() {
    root.innerHTML = `<div class="page" data-kb-detail>${detailHtml()}</div>`;
    bindDropzone();
  }

  function syncDocs() {
    const k = state.kb;
    const docsStat = root.querySelector('[data-kb-stat="docs"]');
    const chunksStat = root.querySelector('[data-kb-stat="chunks"]');
    const countEl = root.querySelector('[data-doc-count]');
    const listEl = root.querySelector('[data-doc-list]');
    if (docsStat) docsStat.textContent = String(k.doc_count ?? state.docs.length);
    if (chunksStat) chunksStat.textContent = String(k.chunk_count ?? 0);
    if (countEl) countEl.textContent = String(state.docs.length);
    if (listEl) listEl.innerHTML = docListHtml();
  }

  async function reloadDocs() {
    try {
      const data = await get(`/api/knowledge-bases/${kbId}`);
      state.kb = data;
      state.docs = data.documents || [];
      syncDocs();
    } catch (err) {
      toast(err?.message || '文档列表刷新失败', 'err');
    }
  }

  async function reloadAll() {
    try {
      const data = await get(`/api/knowledge-bases/${kbId}`);
      state.kb = data;
      state.docs = data.documents || [];
      paintDetail();
    } catch (err) {
      toast(err?.message || '知识库刷新失败', 'err');
    }
  }

  /* ------------------------------ uploads ------------------------------ */
  async function uploadFiles(files) {
    if (!files.length) return;
    for (const file of files) {
      if (file.size > MAX_UPLOAD) {
        toast(`「${file.name}」超过 15 MB 限制，请拆分后再上传`, 'err', 4200);
        continue;
      }
      if (!/\.[A-Za-z0-9]+$/.test(file.name)) {
        toast(`「${file.name}」缺少文件扩展名，无法识别格式`, 'err');
        continue;
      }
      toast(`正在解析并上传「${file.name}」…`, 'info', 2400);
      const fd = new FormData();
      fd.append('file', file);
      try {
        const doc = await post(`/api/knowledge-bases/${kbId}/documents/upload`, fd);
        toast(`已添加「${doc.name}」，切分为 ${doc.chunk_count} 个片段`, 'ok');
      } catch (err) {
        toast(`「${file.name}」上传失败：${err?.message || '请稍后重试'}`, 'err', 4800);
      }
    }
    await reloadDocs();
  }

  function openTextModal() {
    const body = document.createElement('div');
    body.className = 'stack';
    body.innerHTML = `
      <div class="field">
        <label class="field-label">文档名称 <span class="opt">可选</span></label>
        <input class="input" data-text-name maxlength="200" placeholder="留空将自动命名为「粘贴文本 月-日 时:分」">
      </div>
      <div class="field">
        <label class="field-label">文本内容 <span class="req">*</span></label>
        <textarea class="textarea" data-text-content rows="9" placeholder="直接粘贴制度、FAQ、产品说明等文本内容…"></textarea>
        <div class="field-hint">支持纯文本；内容会按段落自动切分成检索片段。</div>
      </div>`;
    const foot = document.createElement('div');
    foot.className = 'row';
    foot.style.gap = '9px';
    foot.innerHTML = `<button type="button" class="btn btn-outline" data-act="cancel">取消</button>
      <button type="button" class="btn btn-primary" data-act="save">${icon('save')}保存为文档</button>`;
    const modal = openModal({ title: '粘贴文本', iconName: 'edit', body, foot, size: 'lg' });
    foot.querySelector('[data-act="cancel"]').addEventListener('click', () => modal.close());
    foot.querySelector('[data-act="save"]').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const content = body.querySelector('[data-text-content]').value.trim();
      const name = body.querySelector('[data-text-name]').value.trim();
      if (!content) { toast('请填写文本内容', 'err'); body.querySelector('[data-text-content]').focus(); return; }
      setButtonLoading(btn, true, '保存中…');
      try {
        const doc = await post(`/api/knowledge-bases/${kbId}/documents/text`, { name: name || null, content });
        toast(`已添加「${doc.name}」，切分为 ${doc.chunk_count} 个片段`, 'ok');
        modal.close();
        await reloadDocs();
      } catch (err) {
        setButtonLoading(btn, false);
        toast(err?.message || '保存失败，请稍后重试', 'err');
      }
    });
  }

  function openUrlModal() {
    const body = document.createElement('div');
    body.className = 'stack';
    body.innerHTML = `
      <div class="field">
        <label class="field-label">网页地址 <span class="req">*</span></label>
        <input class="input" data-url-input maxlength="1000" placeholder="https://example.com/guide" autocomplete="off">
        <div class="field-hint">系统会抓取网页正文（自动去除导航、脚本等噪音），并以网页标题保存为文档；单页不超过 3 MB。</div>
      </div>`;
    const foot = document.createElement('div');
    foot.className = 'row';
    foot.style.gap = '9px';
    foot.innerHTML = `<button type="button" class="btn btn-outline" data-act="cancel">取消</button>
      <button type="button" class="btn btn-primary" data-act="save">${icon('globe')}抓取并导入</button>`;
    const modal = openModal({ title: '导入网页', iconName: 'globe', body, foot, size: 'md' });
    const input = body.querySelector('[data-url-input]');
    foot.querySelector('[data-act="cancel"]').addEventListener('click', () => modal.close());
    const submit = async () => {
      const btn = foot.querySelector('[data-act="save"]');
      const url = input.value.trim();
      if (!/^https?:\/\//i.test(url)) { toast('请输入以 http:// 或 https:// 开头的网页地址', 'err'); input.focus(); return; }
      setButtonLoading(btn, true, '抓取中…');
      try {
        const doc = await post(`/api/knowledge-bases/${kbId}/documents/url`, { url });
        toast(`已导入「${doc.name}」，切分为 ${doc.chunk_count} 个片段`, 'ok');
        modal.close();
        await reloadDocs();
      } catch (err) {
        setButtonLoading(btn, false);
        toast(err?.message || '网页抓取失败，请检查地址后重试', 'err', 4600);
      }
    };
    foot.querySelector('[data-act="save"]').addEventListener('click', submit);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
  }

  async function removeDoc(docId) {
    const doc = state.docs.find((d) => d.id === docId);
    if (!doc) return;
    const ok = await confirmDialog({
      title: `删除文档「${doc.name}」？`,
      message: `该文档的 ${doc.chunk_count} 个文本片段会一并从检索索引中移除，此操作无法撤销。`,
      confirmText: '确认删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await del(`/api/knowledge-bases/${kbId}/documents/${docId}`);
      toast('文档已删除', 'ok');
      await reloadDocs();
    } catch (err) {
      toast(err?.message || '删除失败', 'err');
    }
  }

  async function removeKb() {
    const k = state.kb;
    const ok = await confirmDialog({
      title: `删除知识库「${k.name}」？`,
      message: k.kind === 'external'
        ? '删除后仅移除 AgentHive 中的连接配置，不会影响外部服务里的数据。此操作无法撤销。'
        : '删除后其中的文档与检索索引会一并移除，已挂载它的智能体将不再能检索到这些内容。此操作无法撤销。',
      confirmText: '确认删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await del(`/api/knowledge-bases/${kbId}`);
      toast('知识库已删除', 'ok');
      navigate('#/knowledge', { replace: true });
    } catch (err) {
      toast(err?.message || '删除失败', 'err');
    }
  }

  /* ------------------------------ search ------------------------------ */
  async function runSearch() {
    const input = root.querySelector('[data-search-q]');
    const out = root.querySelector('[data-search-out]');
    const btn = root.querySelector('[data-search-btn]');
    if (!input || !out) return;
    const query = input.value.trim();
    if (!query) { toast('请输入要检索的内容', 'info'); input.focus(); return; }
    const topK = Number(root.querySelector('[data-search-k]')?.value) || 5;
    setButtonLoading(btn, true, '检索中…');
    out.innerHTML = `<div class="search-results"><div class="loading-block" style="padding:24px 0;gap:8px"><div class="spinner"></div><span class="small">正在检索…</span></div></div>`;
    try {
      const data = await post(`/api/knowledge-bases/${kbId}/search`, { query, top_k: topK });
      const results = data.results || [];
      const errors = data.errors || [];
      let html = '';
      if (errors.length) {
        html += `<div class="banner banner-red" style="margin-top:12px;padding:9px 12px;font-size:12.5px">${icon('alert')}<div>${errors.map((x) => esc(x)).join('；')}</div></div>`;
      }
      if (!results.length) {
        html += `<div class="empty-inline" style="margin-top:12px">${errors.length ? '外部检索没有返回结果，请检查连接配置后重试。' : '没有找到相关内容，试试换一个关键词。'}</div>`;
      } else {
        html += `<div class="search-results">${results.map((r) => `
          <div class="search-result">
            <div class="search-result-head">
              <b>${esc(r.doc_name || '未命名片段')}${r.kb_name ? ` <span class="muted" style="font-weight:500">· ${esc(r.kb_name)}</span>` : ''}</b>
              ${r.score != null ? `<span class="score">${esc(fmtScore(r.score))}</span>` : ''}
            </div>
            <p>${esc(r.content || '')}</p>
          </div>`).join('')}</div>`;
      }
      out.innerHTML = html;
    } catch (err) {
      out.innerHTML = `<div class="banner banner-red" style="margin-top:12px;padding:9px 12px;font-size:12.5px">${icon('alert')}<div>${esc(err?.message || '检索失败，请稍后重试')}</div></div>`;
    } finally {
      if (btn.isConnected) setButtonLoading(btn, false);
    }
  }

  /* ------------------------------ events ------------------------------ */
  const onClick = (e) => {
    if (e.target.closest('[data-kb-edit]')) {
      openKbModal({ kb: state.kb, onSaved: async () => { await reloadAll(); } });
      return;
    }
    if (e.target.closest('[data-kb-delete]')) { removeKb(); return; }
    if (e.target.closest('[data-add-text]')) { openTextModal(); return; }
    if (e.target.closest('[data-add-url]')) { openUrlModal(); return; }
    const docDel = e.target.closest('[data-doc-del]');
    if (docDel) { removeDoc(Number(docDel.dataset.docDel)); return; }
    if (e.target.closest('[data-search-btn]')) { runSearch(); }
  };
  const onKeydown = (e) => {
    if (e.key !== 'Enter') return;
    if (e.target.closest?.('[data-search-q]')) {
      e.preventDefault();
      runSearch();
    }
  };

  paintDetail();
  root.addEventListener('click', onClick);
  root.addEventListener('keydown', onKeydown);

  return () => {
    root.removeEventListener('click', onClick);
    root.removeEventListener('keydown', onKeydown);
  };
}

export async function render(root, ctx = {}) {
  if (ctx.kbId) return renderDetail(root, ctx);
  return renderList(root);
}
