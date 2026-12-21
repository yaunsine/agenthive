/* AgentHive — shared chat box (private workbench + public share) with live trace timeline. */
import { renderMarkdown, icon, esc, copyText, toast } from './ui.js';
import { streamSSE, auth, visitorIdFor } from './api.js';

/* ============================ trace rendering ============================ */

function clip(value, limit) {
  const text = String(value ?? '');
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

function engineText(engine, fallback = '') {
  if (engine === 'demo') return '演示引擎';
  if (engine === 'llm') return fallback || '大模型';
  return engine || fallback || '智能体';
}

function traceItem(icoName, icoCls, title, nameTag, detail, extra = '') {
  return `<div class="trace-item">
    <div class="trace-ico ${icoCls}">${icon(icoName)}</div>
    <div class="trace-main">
      <div class="trace-title">${title}${nameTag ? `<span class="t-name">${esc(nameTag)}</span>` : ''}</div>
      ${detail ? `<div class="trace-detail">${detail}</div>` : ''}
      ${extra}
    </div>
  </div>`;
}

/** Render a single trace event into `.trace-item` markup. */
export function traceItemHtml(ev) {
  const type = ev?.type;
  if (type === 'tool_call') {
    const isKb = ev.kind === 'kb';
    const args = ev.arguments || {};
    if (isKb) {
      const detail = `查询：<code>${esc(args.query || '')}</code> · 取前 ${esc(args.top_k ?? 4)} 条`;
      return traceItem('book', 'kb', '检索知识库', 'search_knowledge', detail);
    }
    const detail = `${ev.server ? `服务：<b>${esc(ev.server)}</b> · ` : ''}参数：<code>${esc(clip(JSON.stringify(args), 260))}</code>`;
    return traceItem('plug', 'mcp', `调用工具「${esc(ev.label || ev.tool || 'MCP')}」`, ev.tool || '', detail);
  }
  if (type === 'tool_result') {
    const ok = ev.ok !== false;
    if (ev.kind === 'kb') {
      const results = Array.isArray(ev.results) ? ev.results : [];
      let extra = '';
      if (results.length) {
        const list = results.map((r) => `<li><b>${esc(r.doc_name || '文档')}</b>${r.kb_name ? ` · ${esc(r.kb_name)}` : ''}${r.score != null ? `<span class="kb-src">相关度 ${esc(Number(r.score).toFixed(2))}</span>` : ''}${r.excerpt ? `<div class="small muted">${esc(clip(r.excerpt, 150))}</div>` : ''}</li>`).join('');
        extra = `<ul class="trace-kb-list">${list}</ul>`;
      }
      if (Array.isArray(ev.errors) && ev.errors.length) {
        extra += `<div class="trace-detail" style="color:var(--red)">${ev.errors.map((e) => esc(e)).join('；')}</div>`;
      }
      return traceItem(ok ? 'check' : 'x', ok ? 'ok' : 'err', '知识库检索完成', 'search_knowledge', `<b>${esc(ev.summary || '')}</b>`, extra);
    }
    let extra = '';
    if (ev.output && ev.output !== ev.summary) {
      extra = `<details><summary>查看工具原始输出</summary><pre>${esc(ev.output)}</pre></details>`;
    }
    return traceItem(ok ? 'check' : 'x', ok ? 'ok' : 'err', `工具「${esc(ev.label || ev.tool || 'MCP')}」${ok ? '返回结果' : '调用失败'}`, ev.tool || '', esc(ev.summary || ''), extra);
  }
  if (type === 'delegate_start') {
    const who = `${ev.child_emoji || '🤖'} ${ev.child_name || '子智能体'}`;
    const mode = ev.mode === 'pipeline' ? '流水线' : '主管调度';
    const detail = ev.task ? `任务：<code>${esc(clip(ev.task, 300))}</code>` : '';
    return traceItem('fork', 'delegate', `委派给「${esc(who)}」`, mode, detail);
  }
  if (type === 'delegate_end') {
    const who = `${ev.child_emoji || '🤖'} ${ev.child_name || '子智能体'}`;
    let extra = '';
    if (ev.content) extra = `<details><summary>查看子智能体完整输出</summary><div class="md">${renderMarkdown(ev.content)}</div></details>`;
    return traceItem(ev.ok === false ? 'x' : 'check', ev.ok === false ? 'err' : 'delegate', `「${esc(who)}」${ev.ok === false ? '执行失败' : '已完成任务'}`, ev.engine ? engineText(ev.engine) : '', esc(clip(ev.summary || '', 220)), extra);
  }
  if (type === 'notice') {
    return traceItem('info', 'notice', '运行提示', '', esc(clip(ev.text || ev.message || '', 400)));
  }
  if (type === 'error') {
    return traceItem('alert', 'err', '运行出错', '', esc(clip(ev.message || '发生未知错误', 400)));
  }
  if (type === 'status') return '';
  return traceItem('sparkles', 'notice', '执行步骤', ev.agent_name || '', esc(clip(ev.text || ev.message || '', 240)));
}

function summarizeEvents(events) {
  const tools = events.filter((e) => e.type === 'tool_call').length;
  const delegates = events.filter((e) => e.type === 'delegate_start').length;
  const errors = events.filter((e) => e.type === 'error' || (e.type === 'tool_result' && e.ok === false)).length;
  const parts = [];
  if (tools) parts.push(`调用工具 ${tools} 次`);
  if (delegates) parts.push(`协作子智能体 ${delegates} 次`);
  if (errors) parts.push(`${errors} 处异常`);
  return parts.join(' · ');
}

/**
 * Build the full trace card markup.
 * options: { liveText, durationMs, open }
 */
export function buildTraceHtml(events, { liveText = '', durationMs = null, open = false } = {}) {
  const list = (events || []).filter((ev) => ev && ev.type !== 'status');
  const items = list.map(traceItemHtml).filter(Boolean).join('');
  const live = Boolean(liveText);
  let summary = '';
  if (live) {
    summary = `<span class="trace-live"><span class="dot"></span>${esc(liveText)}</span>`;
  } else {
    const parts = [];
    const detail = summarizeEvents(list);
    if (detail) parts.push(detail);
    else parts.push(`${list.length} 条执行记录`);
    if (typeof durationMs === 'number' && durationMs >= 0) parts.push(`${(durationMs / 1000).toFixed(durationMs < 10000 ? 1 : 0)} 秒`);
    summary = parts.join(' · ');
  }
  return `<div class="trace ${open ? 'open' : ''}">
    <button type="button" class="trace-head" data-trace-toggle aria-expanded="${open ? 'true' : 'false'}">
      ${icon('layers')}
      <span>执行过程</span>
      <span class="trace-sum">${summary}</span>
      ${icon('chevron-down', 'trace-chev')}
    </button>
    <div class="trace-body">${live && !items ? '<div class="trace-detail" style="padding:8px 0">智能体正在准备执行步骤…</div>' : items}${live && items ? '<div class="trace-detail" style="padding:8px 0 2px"><span class="trace-live"><span class="dot"></span>正在执行下一步…</span></div>' : ''}</div>
  </div>`;
}

export function shouldOpenTrace(events, trace) {
  const list = (events || []).filter((ev) => ev && ev.type !== 'status');
  if (!list.length) return false;
  const hasRich = list.some((e) => e.type === 'tool_call' || e.type === 'delegate_start' || e.type === 'error');
  if (!hasRich) return false;
  return list.length <= 8;
}

/* ============================== chat box ============================== */

/**
 * Create a chat box bound to a container.
 * @param {object} opts
 * @param {'private'|'public'} opts.mode
 * @param {object} opts.agent  { id?, slug?, name, emoji, engine, welcome_message, suggested_prompts }
 * @param {number|null} [opts.conversationId]
 * @param {(id:number|null, title:string)=>void} [opts.onConversation]
 * @param {(evt:object)=>void} [opts.onDone]
 * @param {()=>void} [opts.onUnauthorized]
 * @param {boolean} [opts.plain]
 */
export function createChat(opts) {
  const { mode, agent } = opts;
  const isPublic = mode === 'public';
  const state = {
    conversationId: opts.conversationId ?? null,
    visitorId: isPublic ? visitorIdFor(agent.slug) : null,
    busy: false,
    abort: null,
    engineLabel: agent.engine || (isPublic ? '演示引擎' : ''),
    messages: [],
  };

  const root = document.createElement('div');
  root.className = `chat-box${opts.plain ? ' plain' : ''}`;
  root.innerHTML = `
    <div class="chat-scroll" data-chat-scroll></div>
    <div class="chat-input-area">
      <div class="chat-input-wrap">
        <textarea class="chat-input" data-chat-input rows="1" maxlength="8000" placeholder="输入你的问题，Enter 发送，Shift + Enter 换行" aria-label="输入消息"></textarea>
        <button type="button" class="chat-send" data-chat-send aria-label="发送" disabled>${icon('send')}</button>
      </div>
      <div class="chat-foot">
        <span data-chat-foot-left>${isPublic ? '内容由 AI 生成，仅供参考' : '对话会自动保存到该智能体的对话记录'}</span>
        <span class="hide-mobile"><span class="kbd">Enter</span> 发送 · <span class="kbd">Shift</span> + <span class="kbd">Enter</span> 换行</span>
      </div>
    </div>`;
  const scrollEl = root.querySelector('[data-chat-scroll]');
  const inputEl = root.querySelector('[data-chat-input]');
  if (window.innerWidth < 560) inputEl.placeholder = '输入你的问题…';
  const sendBtn = root.querySelector('[data-chat-send]');
  const footLeft = root.querySelector('[data-chat-foot-left]');
  const container = opts.container;
  if (container) {
    container.innerHTML = '';
    container.appendChild(root);
  }

  /* ------------------------------ helpers ------------------------------ */
  function scrollToBottom(smooth = false) {
    requestAnimationFrame(() => {
      try {
        scrollEl.scrollTo({ top: scrollEl.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
      } catch (_e) {
        scrollEl.scrollTop = scrollEl.scrollHeight;
      }
    });
  }

  function welcomeHtml() {
    const prompts = (agent.suggested_prompts || []).filter(Boolean);
    const desc = (agent.welcome_message || '').trim() || `我是 ${agent.name}，很高兴为你服务。直接输入问题，或从下面的示例开始。`;
    return `<div class="chat-welcome" data-chat-welcome>
      <div class="chat-orb">${esc(agent.emoji || '🤖')}</div>
      <h3>你好，我是 ${esc(agent.name)}</h3>
      <div class="chat-welcome-desc">${esc(desc)}</div>
      ${prompts.length ? `<div class="chat-suggest-label">你可以这样问</div>
        <div class="prompt-chips">${prompts.map((p) => `<button type="button" class="prompt-chip" data-prompt="${esc(p)}">${icon('sparkles')}<span>${esc(p)}</span></button>`).join('')}</div>` : ''}
    </div>`;
  }

  function showWelcome() {
    if (!scrollEl.querySelector('[data-chat-welcome]')) {
      scrollEl.insertAdjacentHTML('afterbegin', welcomeHtml());
    }
  }

  function removeWelcome() {
    scrollEl.querySelectorAll('[data-chat-welcome]').forEach((el) => el.remove());
  }

  function appendUser(text) {
    const el = document.createElement('div');
    el.className = 'msg msg-user';
    el.innerHTML = `<div class="bubble">${esc(text)}</div>`;
    scrollEl.appendChild(el);
    scrollToBottom();
    return el;
  }

  function setAssistantBadge(el, text) {
    const badge = el.querySelector('[data-msg-engine]');
    if (badge) badge.textContent = text;
  }

  function buildAssistantShell() {
    const el = document.createElement('div');
    el.className = 'msg msg-assistant';
    const label = state.engineLabel || (isPublic ? '智能体' : '智能体');
    el.innerHTML = `
      <div class="msg-avatar">${esc(agent.emoji || '🤖')}</div>
      <div class="msg-main">
        <div class="msg-name">${esc(agent.name || '智能体')}<span class="badge badge-honey" data-msg-engine>${esc(label)}</span></div>
        <div class="msg-trace hidden"></div>
        <div class="msg-bubble">
          <div class="thinking-dots" data-msg-thinking><i></i><i></i><i></i></div>
        </div>
        <div class="msg-actions">
          <button type="button" class="icon-btn" data-copy-msg title="复制回复" aria-label="复制回复">${icon('copy')}</button>
        </div>
      </div>`;
    scrollEl.appendChild(el);
    scrollToBottom();
    return el;
  }

  function ensureMd(el) {
    const bubble = el.querySelector('.msg-bubble');
    let md = bubble.querySelector('.md');
    if (!md) {
      const thinking = bubble.querySelector('[data-msg-thinking]');
      if (thinking) thinking.remove();
      md = document.createElement('div');
      md.className = 'md typing-cursor';
      bubble.appendChild(md);
    }
    return md;
  }

  /** Append a persisted assistant message (from conversation history). */
  function appendAssistantStatic(message) {
    const el = buildAssistantShell();
    const bubble = el.querySelector('.msg-bubble');
    const thinking = bubble.querySelector('[data-msg-thinking]');
    if (thinking) thinking.remove();
    const trace = message.trace && typeof message.trace === 'object' ? message.trace : null;
    const events = Array.isArray(trace?.events) ? trace.events : [];
    const traceEl = el.querySelector('.msg-trace');
    if (events.length || trace?.duration_ms != null) {
      traceEl.classList.remove('hidden');
      traceEl.innerHTML = buildTraceHtml(events, {
        durationMs: trace?.duration_ms ?? null,
        open: shouldOpenTrace(events, trace),
      });
    }
    const md = document.createElement('div');
    md.className = 'md';
    md.innerHTML = renderMarkdown(message.content || '');
    bubble.appendChild(md);
    el.dataset.raw = message.content || '';
    if (trace?.engine) setAssistantBadge(el, engineText(trace.engine, state.engineLabel));
    return el;
  }

  /* ------------------------------ busy UI ------------------------------ */
  function setBusyUI(busy) {
    state.busy = busy;
    if (busy) {
      sendBtn.classList.add('stop');
      sendBtn.disabled = false;
      sendBtn.innerHTML = icon('stop');
      sendBtn.setAttribute('aria-label', '停止生成');
      sendBtn.title = '停止生成';
      if (footLeft && !isPublic) footLeft.textContent = '正在生成回复…';
    } else {
      sendBtn.classList.remove('stop');
      sendBtn.innerHTML = icon('send');
      sendBtn.setAttribute('aria-label', '发送');
      sendBtn.title = '发送';
      sendBtn.disabled = !inputEl.value.trim();
      if (footLeft) footLeft.textContent = isPublic ? '内容由 AI 生成，仅供参考' : '对话会自动保存到该智能体的对话记录';
    }
  }

  /* ------------------------------ streaming ------------------------------ */
  async function send(rawText) {
    const text = String(rawText ?? '').trim();
    if (!text || state.busy) return false;
    if (text.length > 8000) {
      toast('消息过长，请控制在 8000 字以内', 'err');
      return false;
    }
    removeWelcome();
    appendUser(text);
    inputEl.value = '';
    autoResize();
    setBusyUI(true);
    scrollToBottom();

    const assistantEl = buildAssistantShell();
    const bubbleEl = assistantEl.querySelector('.msg-bubble');
    const traceEl = assistantEl.querySelector('.msg-trace');
    const actionsEl = assistantEl.querySelector('.msg-actions');
    const controller = new AbortController();
    state.abort = controller;

    let content = '';
    let events = [];
    let metaTrace = null;
    let liveText = '正在思考…';
    let finished = false;
    let mdEl = null;
    let paintScheduled = false;
    let aborted = false;

    const paintTrace = (open) => {
      traceEl.classList.remove('hidden');
      const isOpen = open ?? traceEl.querySelector('.trace')?.classList.contains('open') ?? false;
      traceEl.innerHTML = buildTraceHtml(events, {
        liveText: finished ? '' : liveText,
        durationMs: metaTrace?.duration_ms ?? null,
        open: isOpen,
      });
    };

    const paintContent = () => {
      if (paintScheduled) return;
      paintScheduled = true;
      requestAnimationFrame(() => {
        paintScheduled = false;
        if (!mdEl) return;
        mdEl.innerHTML = renderMarkdown(content || ' ');
        scrollToBottom();
      });
    };

    const finishOk = (ev) => {
      finished = true;
      if (ev.trace && typeof ev.trace === 'object') {
        metaTrace = ev.trace;
        if (Array.isArray(ev.trace.events)) events = ev.trace.events;
      }
      if (typeof ev.content === 'string' && ev.content) content = ev.content;
      mdEl = ensureMd(assistantEl);
      mdEl.classList.remove('typing-cursor');
      mdEl.innerHTML = renderMarkdown(content);
      assistantEl.dataset.raw = content;
      if (ev.engine) {
        state.engineLabel = engineText(ev.engine, state.engineLabel);
        setAssistantBadge(assistantEl, state.engineLabel);
      }
      if (events.length || metaTrace?.duration_ms != null) {
        traceEl.classList.remove('hidden');
        traceEl.innerHTML = buildTraceHtml(events, {
          durationMs: metaTrace?.duration_ms ?? null,
          open: shouldOpenTrace(events, metaTrace),
        });
      }
      actionsEl.style.opacity = '';
      scrollToBottom();
      if (opts.onDone) opts.onDone(ev);
    };

    const finishError = (message) => {
      finished = true;
      bubbleEl.classList.add('error');
      const thinking = bubbleEl.querySelector('[data-msg-thinking]');
      if (thinking) thinking.remove();
      if (mdEl) mdEl.classList.remove('typing-cursor');
      const errBox = document.createElement('div');
      errBox.className = 'md';
      errBox.innerHTML = renderMarkdown(`> ⚠️ ${message || '生成回复时发生错误，请稍后重试。'}`);
      if (mdEl) {
        const wrap = document.createElement('div');
        wrap.appendChild(errBox);
        bubbleEl.appendChild(wrap);
      } else {
        bubbleEl.appendChild(errBox);
      }
      if (!traceEl.classList.contains('hidden')) {
        traceEl.innerHTML = buildTraceHtml(events, { durationMs: metaTrace?.duration_ms ?? null, open: true });
      }
      scrollToBottom();
    };

    const onEvent = (ev) => {
      if (!ev || typeof ev !== 'object') return;
      const type = ev.type;
      if (type === 'meta') {
        if (ev.conversation_id && ev.conversation_id !== state.conversationId) {
          state.conversationId = ev.conversation_id;
          if (opts.onConversation) opts.onConversation(ev.conversation_id, ev.conversation_title || '');
        } else if (ev.conversation_title && opts.onConversation) {
          opts.onConversation(state.conversationId, ev.conversation_title);
        }
        if (ev.visitor_id && isPublic) state.visitorId = ev.visitor_id;
        if (ev.engine) {
          state.engineLabel = engineText(ev.engine, state.engineLabel);
          setAssistantBadge(assistantEl, state.engineLabel);
        }
      } else if (type === 'status') {
        liveText = ev.text || '处理中…';
        paintTrace(true);
        scrollToBottom();
      } else if (type === 'tool_call') {
        events.push(ev);
        liveText = ev.kind === 'kb' ? '正在检索知识库…' : `正在调用工具「${ev.label || ev.tool || 'MCP'}」…`;
        paintTrace(true);
      } else if (type === 'tool_result') {
        events.push(ev);
        liveText = ev.kind === 'kb' ? '正在阅读检索结果…' : '正在整理工具返回结果…';
        paintTrace(true);
      } else if (type === 'delegate_start') {
        events.push(ev);
        liveText = `正在委派给「${ev.child_name || '子智能体'}」…`;
        paintTrace(true);
      } else if (type === 'delegate_end') {
        events.push(ev);
        liveText = `「${ev.child_name || '子智能体'}」已完成，正在汇总…`;
        paintTrace(true);
      } else if (type === 'notice') {
        events.push(ev);
        paintTrace(true);
      } else if (type === 'error') {
        events.push(ev);
        liveText = '运行出现异常';
        paintTrace(true);
      } else if (type === 'token') {
        if (!mdEl) {
          mdEl = ensureMd(assistantEl);
          liveText = '正在生成回复…';
          if (events.length) paintTrace(true);
        }
        content += ev.content || '';
        paintContent();
      } else if (type === 'done') {
        finishOk(ev);
      }
    };

    try {
      const payload = { message: text, conversation_id: state.conversationId || null };
      if (isPublic) {
        payload.visitor_id = state.visitorId;
        await streamSSE(`/api/public/agents/${encodeURIComponent(agent.slug)}/chat/stream`, payload, {
          onEvent,
          signal: controller.signal,
        });
      } else {
        await streamSSE(`/api/agents/${agent.id}/chat/stream`, payload, {
          token: auth.token,
          onEvent,
          signal: controller.signal,
        });
      }
      if (!finished) {
        // Stream ended without a `done` event.
        if (content) finishOk({ content });
        else finishError('连接已中断，未收到完整回复，请重试。');
      }
    } catch (err) {
      if (err?.name === 'AbortError') {
        aborted = true;
        finished = true;
        if (mdEl) {
          mdEl.classList.remove('typing-cursor');
          if (!content) mdEl.innerHTML = '<p class="muted">（已停止生成）</p>';
          const note = document.createElement('div');
          note.className = 'small faint mt-8';
          note.textContent = '已手动停止生成';
          bubbleEl.appendChild(note);
        } else {
          const thinking = bubbleEl.querySelector('[data-msg-thinking]');
          if (thinking) thinking.remove();
          bubbleEl.innerHTML = '<p class="muted small">已停止生成</p>';
        }
        if (!traceEl.classList.contains('hidden')) {
          traceEl.innerHTML = buildTraceHtml(events, { open: true });
        }
      } else {
        finishError(err?.message || '请求失败，请稍后重试。');
        if (err?.status === 401 && opts.onUnauthorized) opts.onUnauthorized();
      }
    } finally {
      state.abort = null;
      if (!aborted || true) {
        setBusyUI(false);
        inputEl.focus({ preventScroll: true });
      }
    }
    return true;
  }

  /* ------------------------------ input UX ------------------------------ */
  function autoResize() {
    inputEl.style.height = 'auto';
    inputEl.style.height = `${Math.min(inputEl.scrollHeight || 24, 168)}px`;
  }

  inputEl.addEventListener('input', () => {
    autoResize();
    if (!state.busy) sendBtn.disabled = !inputEl.value.trim();
  });

  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      if (state.busy) return;
      const value = inputEl.value.trim();
      if (value) send(value);
    }
  });

  sendBtn.addEventListener('click', () => {
    if (state.busy) {
      if (state.abort) state.abort.abort();
      return;
    }
    const value = inputEl.value.trim();
    if (value) send(value);
  });

  root.addEventListener('click', (e) => {
    const promptBtn = e.target.closest('[data-prompt]');
    if (promptBtn) {
      const prompt = promptBtn.getAttribute('data-prompt') || '';
      if (prompt && !state.busy) send(prompt);
      return;
    }
    const traceBtn = e.target.closest('[data-trace-toggle]');
    if (traceBtn) {
      const box = traceBtn.closest('.trace');
      if (box) {
        box.classList.toggle('open');
        traceBtn.setAttribute('aria-expanded', box.classList.contains('open') ? 'true' : 'false');
      }
      return;
    }
    const copyBtn = e.target.closest('[data-copy-msg]');
    if (copyBtn) {
      const msg = copyBtn.closest('.msg');
      const raw = msg?.dataset.raw || msg?.querySelector('.msg-bubble .md')?.innerText || '';
      if (raw) copyText(raw);
    }
  });

  /* ------------------------------ public API ------------------------------ */
  const api = {
    el: root,
    send,
    focus() { inputEl.focus({ preventScroll: true }); },
    get conversationId() { return state.conversationId; },
    get busy() { return state.busy; },
    /** Replace the visible conversation with persisted messages. */
    setMessages(messages) {
      scrollEl.innerHTML = '';
      state.messages = Array.isArray(messages) ? messages : [];
      if (!state.messages.length) {
        showWelcome();
        return;
      }
      for (const m of state.messages) {
        if (m.role === 'user') appendUser(m.content || '');
        else appendAssistantStatic(m);
      }
      scrollToBottom();
    },
    /** Start a fresh conversation view. */
    reset() {
      if (state.abort) {
        try { state.abort.abort(); } catch (_e) { /* ignore */ }
      }
      state.conversationId = null;
      state.messages = [];
      scrollEl.innerHTML = '';
      setBusyUI(false);
      showWelcome();
      if (opts.onConversation) opts.onConversation(null, '');
      inputEl.focus({ preventScroll: true });
    },
    setConversationId(id) { state.conversationId = id ?? null; },
    setEngine(label) { if (label) state.engineLabel = label; },
    destroy() {
      if (state.abort) {
        try { state.abort.abort(); } catch (_e) { /* ignore */ }
      }
    },
  };

  showWelcome();
  return api;
}
