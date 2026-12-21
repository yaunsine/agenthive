/* Tiny hash router helpers shared between app shell and page modules. */

export function normalizeHash(hash) {
  let h = String(hash || '').trim();
  if (!h) return '';
  if (!h.startsWith('#')) h = `#${h.startsWith('/') ? '' : '/'}${h}`;
  if (!h.startsWith('#/')) h = `#/${h.slice(1)}`;
  return h;
}

export function navigate(hash, { replace = false } = {}) {
  const target = normalizeHash(hash);
  if (!target) return;
  if (replace) {
    history.replaceState(null, '', target);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else if (location.hash === target) {
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else {
    location.hash = target;
  }
}

export function parseHash() {
  const raw = (location.hash || '').replace(/^#/, '');
  const [pathPart, queryPart = ''] = raw.split('?');
  const path = pathPart || '/';
  return { path, query: new URLSearchParams(queryPart), full: raw };
}

export function buildHash(path, params = {}) {
  const qs = new URLSearchParams();
  Object.entries(params || {}).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
  });
  const q = qs.toString();
  return `#${path}${q ? `?${q}` : ''}`;
}

let topbarSetter = null;
export function registerTopbar(fn) { topbarSetter = fn; }
export function setTopbar(html) { if (topbarSetter) topbarSetter(html); }

let rerenderHandler = null;
export function registerRerender(fn) { rerenderHandler = fn; }
export function rerender() { if (rerenderHandler) rerenderHandler(); }
