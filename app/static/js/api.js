/* AgentHive — API client, session storage and SSE streaming. */

const TOKEN_KEY = 'agenthive_token';
const USER_KEY = 'agenthive_user';

export const auth = {
  get token() { return localStorage.getItem(TOKEN_KEY) || ''; },
  get user() {
    try { return JSON.parse(localStorage.getItem(USER_KEY) || 'null'); } catch (_e) { return null; }
  },
  set(token, user) {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(USER_KEY, JSON.stringify(user));
  },
  setUser(user) { localStorage.setItem(USER_KEY, JSON.stringify(user)); },
  clear() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  },
  isLoggedIn() { return !!localStorage.getItem(TOKEN_KEY); },
};

let unauthorizedHandler = null;
export function onUnauthorized(fn) { unauthorizedHandler = fn; }

export class ApiError extends Error {
  constructor(message, status = 0, data = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

export async function api(path, { method = 'GET', body, headers = {}, auth: needAuth = true, signal } = {}) {
  const h = { Accept: 'application/json', ...headers };
  if (needAuth && auth.token) h.Authorization = `Bearer ${auth.token}`;
  let payload;
  if (body instanceof FormData) {
    payload = body;
  } else if (body !== undefined) {
    h['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  let resp;
  try {
    resp = await fetch(path, { method, headers: h, body: payload, signal });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new ApiError('网络连接失败，请确认服务已启动后重试', 0);
  }
  const contentType = resp.headers.get('content-type') || '';
  let data = null;
  if (contentType.includes('application/json')) {
    data = await resp.json().catch(() => null);
  } else {
    const text = await resp.text().catch(() => '');
    data = text ? { detail: text } : null;
  }
  if (!resp.ok) {
    let detail = data?.detail;
    if (Array.isArray(detail)) detail = detail.map((d) => d?.msg || '').join('；');
    if (detail && typeof detail === 'object') detail = JSON.stringify(detail);
    if (!detail) detail = resp.status >= 500 ? '服务器开小差了，请稍后重试' : `请求失败（${resp.status}）`;
    if (resp.status === 401 && needAuth && !path.startsWith('/api/auth/')) {
      if (unauthorizedHandler) unauthorizedHandler();
    }
    throw new ApiError(detail, resp.status, data);
  }
  return data;
}

export const get = (path, opts = {}) => api(path, { ...opts, method: 'GET' });
export const post = (path, body, opts = {}) => api(path, { ...opts, method: 'POST', body });
export const put = (path, body, opts = {}) => api(path, { ...opts, method: 'PUT', body });
export const del = (path, opts = {}) => api(path, { ...opts, method: 'DELETE' });

/** Download a file from an authenticated endpoint. */
export async function downloadFromApi(path, fallbackName = 'download.json') {
  const headers = {};
  if (auth.token) headers.Authorization = `Bearer ${auth.token}`;
  let resp;
  try {
    resp = await fetch(path, { headers });
  } catch (_e) {
    throw new ApiError('网络连接失败，请稍后重试', 0);
  }
  if (!resp.ok) {
    let detail = '';
    try { const data = await resp.json(); detail = data?.detail || ''; } catch (_e) { /* ignore */ }
    throw new ApiError(detail || `下载失败（${resp.status}）`, resp.status);
  }
  const disposition = resp.headers.get('content-disposition') || '';
  const match = disposition.match(/filename\*?=(?:UTF-8''|")?([^";]+)/i);
  let filename = fallbackName;
  if (match && match[1]) {
    try { filename = decodeURIComponent(match[1].replace(/"/g, '').trim()); } catch (_e) { filename = match[1]; }
  }
  const blob = await resp.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}

/**
 * POST a JSON payload and consume a text/event-stream response (SSE over fetch).
 * Each `data: {...}` payload is parsed and handed to onEvent.
 */
export async function streamSSE(url, payload, { token, onEvent, signal } = {}) {
  const headers = { 'Content-Type': 'application/json', Accept: 'text/event-stream' };
  if (token) headers.Authorization = `Bearer ${token}`;
  let resp;
  try {
    resp = await fetch(url, { method: 'POST', headers, body: JSON.stringify(payload), signal });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new ApiError('无法连接到服务，请检查网络后重试', 0);
  }
  if (!resp.ok) {
    let detail = '';
    try {
      const data = await resp.json();
      detail = typeof data?.detail === 'string' ? data.detail : '';
    } catch (_e) { /* ignore */ }
    if (resp.status === 401 && token && unauthorizedHandler) unauthorizedHandler();
    throw new ApiError(detail || `请求失败（${resp.status}）`, resp.status);
  }
  if (!resp.body) throw new ApiError('当前浏览器不支持流式响应', 0);

  const reader = resp.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  const dispatch = (raw) => {
    const dataLines = raw.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart());
    if (!dataLines.length) return;
    const text = dataLines.join('\n');
    let evt;
    try { evt = JSON.parse(text); } catch (_e) { return; }
    if (evt && typeof evt === 'object') onEvent(evt);
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let idx;
      while ((idx = buffer.indexOf('\n\n')) !== -1) {
        const chunk = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        dispatch(chunk);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) dispatch(buffer);
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new ApiError('响应流中断，请重试', 0);
  }
}

/** localStorage helpers scoped to AgentHive. */
export const store = {
  get(key, fallback = null) {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch (_e) { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (_e) { /* ignore */ }
  },
  remove(key) {
    try { localStorage.removeItem(key); } catch (_e) { /* ignore */ }
  },
};

export function visitorIdFor(slug) {
  const key = `agenthive_visitor_${slug}`;
  let vid = store.get(key, '');
  if (!vid) {
    const rand = (crypto?.randomUUID?.() || `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`).replace(/[^a-f0-9]/gi, '');
    vid = rand.slice(0, 32);
    store.set(key, vid);
  }
  return vid;
}
