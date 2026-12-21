/* AgentHive — shared UI helpers: icons, markdown, toasts, modals, formatting. */

const ICONS = {
  dashboard: '<rect x="3" y="3" width="7" height="9" rx="1.6"/><rect x="14" y="3" width="7" height="5" rx="1.6"/><rect x="14" y="12" width="7" height="9" rx="1.6"/><rect x="3" y="16" width="7" height="5" rx="1.6"/>',
  bot: '<rect x="4" y="8" width="16" height="12" rx="3.2"/><path d="M12 8V4.5"/><circle cx="12" cy="3.4" r="1.1" fill="currentColor" stroke="none"/><circle cx="9" cy="14" r="1.2" fill="currentColor" stroke="none"/><circle cx="15" cy="14" r="1.2" fill="currentColor" stroke="none"/><path d="M9.5 17h5M2.5 12.5v3M21.5 12.5v3"/>',
  store: '<path d="M3 9l1.5-5h15L21 9"/><path d="M4 9v11h16V9"/><path d="M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0"/><path d="M9.5 20v-6h5v6"/>',
  book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 19a2 2 0 0 1 2-2h13"/><path d="M8 7h7M8 11h5"/>',
  plug: '<path d="M9 2v6M15 2v6"/><path d="M6 8h12v4a6 6 0 0 1-12 0z"/><path d="M12 18v4"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3M14 9l2 2"/>',
  compass: '<circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  heart: '<path d="M20.8 5.6a5.2 5.2 0 0 0-7.4 0L12 7l-1.4-1.4a5.2 5.2 0 1 0-7.4 7.4L12 21l8.8-8a5.2 5.2 0 0 0 0-7.4z"/>',
  star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
  fork: '<circle cx="6" cy="5" r="2.4"/><circle cx="18" cy="5" r="2.4"/><circle cx="12" cy="19" r="2.4"/><path d="M6 7.4v2a3 3 0 0 0 3 3h6a3 3 0 0 0 3-3v-2M12 12.4v4.2"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  chat: '<path d="M21 14a2 2 0 0 1-2 2H9l-5 4V5a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2z"/>',
  message: '<path d="M21 11.5a8.5 8.5 0 0 1-12.6 7.4L3.5 20.5l1.6-4.7A8.5 8.5 0 1 1 21 11.5z"/>',
  send: '<path d="M21 3L10 14"/><path d="M21 3l-7 18-4-7-7-4z"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5M4 20h16"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5M4 20h16"/>',
  share: '<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M8.3 10.8l7.4-4.5M8.3 13.2l7.4 4.5"/>',
  check: '<path d="M4 12.5l5 5L20 6.5"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  'chevron-down': '<path d="M6 9l6 6 6-6"/>',
  'chevron-right': '<path d="M9 6l6 6-6 6"/>',
  'chevron-left': '<path d="M15 6l-6 6 6 6"/>',
  'chevron-up': '<path d="M6 15l6-6 6 6"/>',
  'arrow-right': '<path d="M4 12h15M13 6l6 6-6 6"/>',
  'arrow-left': '<path d="M20 12H5M11 6l-6 6 6 6"/>',
  'arrow-up': '<path d="M12 20V5M6 11l6-6 6 6"/>',
  'arrow-down': '<path d="M12 4v15M6 13l6 6 6-6"/>',
  sparkles: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5M21 12H9"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.2a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.2a1.6 1.6 0 0 0 1.4-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3h.1a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.2a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8v.1a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.2a1.6 1.6 0 0 0-1.4 1z"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 12.5l9 5 9-5"/><path d="M3 17l9 5 9-5"/>',
  workflow: '<rect x="3" y="3" width="7" height="7" rx="1.6"/><rect x="14" y="14" width="7" height="7" rx="1.6"/><path d="M10 6.5h4a3 3 0 0 1 3 3V14"/>',
  tree: '<rect x="9" y="2.5" width="6" height="5" rx="1.5"/><rect x="3" y="16.5" width="6" height="5" rx="1.5"/><rect x="15" y="16.5" width="6" height="5" rx="1.5"/><path d="M12 7.5v4M6 16.5v-2a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v2"/>',
  database: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v6c0 1.7 3.6 3 8 3s8-1.3 8-3V5"/><path d="M4 11v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"/>',
  file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/>',
  'file-text': '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.8 2.5 4.2 5.6 4.2 9s-1.4 6.5-4.2 9c-2.8-2.5-4.2-5.6-4.2-9S9.2 5.5 12 3z"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 4v5h-5"/>',
  alert: '<path d="M12 3l9.5 17h-19z"/><path d="M12 10v4M12 17.2v.3"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.6v.3"/>',
  zap: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.4 8-8 9-4.6-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  play: '<path d="M7 4l13 8-13 8z"/>',
  save: '<path d="M5 3h11l4 4v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M8 3v6h8V3M8 21v-7h8v7"/>',
  rocket: '<path d="M12 15l-3-3c1.5-4.5 4.8-8 11-9-1 6.2-4.5 9.5-9 11z"/><path d="M9 12H5l2-4h4M12 15v4l4-2v-4"/><circle cx="15.5" cy="8.5" r="1.5"/><path d="M6.5 15.5c-1.4 1.4-1.6 3.4-1.6 3.4s2-.2 3.4-1.6"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.5a6 6 0 0 1 3.5 5.5"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  lock: '<rect x="4" y="10" width="16" height="11" rx="2.4"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2.4"/><path d="M3 7l9 6 9-6"/>',
  more: '<circle cx="5" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.5" fill="currentColor" stroke="none"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  'book-open': '<path d="M2 5h7a3 3 0 0 1 3 3v12a3 3 0 0 0-3-3H2zM22 5h-7a3 3 0 0 0-3 3v12a3 3 0 0 1 3-3h7z"/>',
  code: '<path d="M8 9l-4 3 4 3M16 9l4 3-4 3M13.5 5l-3 14"/>',
  sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor" stroke="none"/>',
  'circle-check': '<circle cx="12" cy="12" r="9"/><path d="M8 12.3l2.7 2.7L16 9.5"/>',
  globe2: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.8 2.5 4.2 5.6 4.2 9s-1.4 6.5-4.2 9c-2.8-2.5-4.2-5.6-4.2-9S9.2 5.5 12 3z"/>',
  cpu: '<rect x="6" y="6" width="12" height="12" rx="2.4"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
  bee: '<path d="M12 8c3 0 5 2.2 5 5.2S15 19 12 19s-5-2.7-5-5.8S9 8 12 8z"/><path d="M7.3 11C4.5 10 2.5 8 2 5.5c2.8.2 4.8 1.4 6.3 3.4M16.7 11c2.8-1 4.8-3 5.3-5.5-2.8.2-4.8 1.4-6.3 3.4"/><path d="M8.2 14.5h7.6M12 8V3.5"/>',
  inbox: '<path d="M3 13l2.5-8h13L21 13v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><path d="M3 13h5l1.5 2.5h5L16 13h5"/>',
  archive: '<rect x="3" y="4" width="18" height="5" rx="1.5"/><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4"/>',
  tag: '<path d="M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.3" fill="currentColor" stroke="none"/>',
  'trending-up': '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
  'rotate-ccw': '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
};
export { ICONS };

export function icon(name, cls = '') {
  const body = ICONS[name] || ICONS.sparkles;
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function qs(sel, root = document) { return root.querySelector(sel); }
export function qsa(sel, root = document) { return Array.from(root.querySelectorAll(sel)); }

export function debounce(fn, ms = 220) {
  let timer = null;
  const wrapped = (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
  wrapped.cancel = () => { clearTimeout(timer); timer = null; };
  return wrapped;
}

export function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

/* ----------------------------- formatting ----------------------------- */
export function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function fmtDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// The backend stores naive UTC timestamps without a timezone suffix.
export function parseServerDate(iso) {
  if (!iso) return null;
  let s = String(iso).trim();
  if (!/[zZ]|[+-]\d{2}:?\d{2}$/.test(s)) s += 'Z';
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function timeAgo(iso) {
  const d = parseServerDate(iso);
  if (!d) return '—';
  const diff = Date.now() - d.getTime();
  const abs = Math.abs(diff);
  const suffix = diff >= 0 ? '前' : '后';
  if (abs < 60 * 1000) return '刚刚';
  if (abs < 3600 * 1000) return `${Math.floor(abs / 60000)} 分钟${suffix}`;
  if (abs < 24 * 3600 * 1000) return `${Math.floor(abs / 3600000)} 小时${suffix}`;
  if (abs < 30 * 24 * 3600 * 1000) return `${Math.floor(abs / 86400000)} 天${suffix}`;
  return fmtDate(iso);
}

export function fmtNum(n) {
  const num = Number(n || 0);
  if (num >= 10000) return `${(num / 10000).toFixed(1).replace(/\.0$/, '')} 万`;
  return num.toLocaleString('zh-CN');
}

export function fmtBytes(n) {
  const num = Number(n || 0);
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  return `${(num / 1024 / 1024).toFixed(2)} MB`;
}

export function relTimeShort(iso) {
  const d = parseServerDate(iso);
  if (!d) return '';
  return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
}

/* ----------------------------- markdown ----------------------------- */
function codeBlockHtml(lang, code) {
  const label = esc(lang || 'text');
  return `<div class="code-block"><div class="code-head"><span>${label}</span><button type="button" class="code-copy" data-copy-code>${icon('copy')}复制</button></div><pre><code>${esc(code.replace(/\n$/, ''))}</code></pre></div>`;
}

const LIST_RE = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const HR_RE = /^\s*([-*_])(\s*\1){2,}\s*$/;

export function renderMarkdown(src) {
  if (!src) return '';
  let text = String(src).replace(/\r\n?/g, '\n');
  const blocks = [];
  text = text.replace(/```([\w+#.-]*)[ \t]*\n([\s\S]*?)```/g, (_m, lang, code) => {
    const idx = blocks.length;
    blocks.push({ lang, code });
    return `\u0000B${idx}\u0000`;
  });
  const lines = text.split('\n');
  let out = '';
  let para = [];
  let i = 0;

  const inlineCodes = [];
  function inline(raw) {
    let t = String(raw);
    // protect inline code
    t = t.replace(/`([^`\n]+)`/g, (_m, c) => {
      const k = inlineCodes.length;
      inlineCodes.push(c);
      return `\u0000I${k}\u0000`;
    });
    t = esc(t);
    t = t.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, label, url) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`);
    t = t.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    t = t.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
    t = t.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
    t = t.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
    t = t.replace(/\n/g, '<br>');
    t = t.replace(/\u0000I(\d+)\u0000/g, (_m, k) => `<code>${esc(inlineCodes[Number(k)])}</code>`);
    t = t.replace(/\u0000B(\d+)\u0000/g, (_m, k) => (blocks[Number(k)] ? codeBlockHtml(blocks[Number(k)].lang, blocks[Number(k)].code) : ''));
    return t;
  }

  function flushPara() {
    if (para.length) {
      out += `<p>${inline(para.join('\n'))}</p>`;
      para = [];
    }
  }

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // fenced code placeholder
    const bm = trimmed.match(/^\u0000B(\d+)\u0000$/);
    if (bm) {
      flushPara();
      const b = blocks[Number(bm[1])];
      out += codeBlockHtml(b.lang, b.code);
      i += 1;
      continue;
    }
    if (!trimmed) { flushPara(); i += 1; continue; }

    const hm = line.match(/^(#{1,4})\s+(.*)$/);
    if (hm) {
      flushPara();
      const lvl = hm[1].length;
      out += `<h${lvl}>${inline(hm[2].replace(/\s+#+\s*$/, ''))}</h${lvl}>`;
      i += 1;
      continue;
    }
    if (HR_RE.test(line)) { flushPara(); out += '<hr>'; i += 1; continue; }

    if (/^\s*>/.test(line)) {
      flushPara();
      const buf = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) {
        buf.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      out += `<blockquote>${renderMarkdown(buf.join('\n'))}</blockquote>`;
      continue;
    }

    // table
    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1]) && lines[i + 1].includes('-')) {
      flushPara();
      const splitRow = (row) => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
      const head = splitRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        rows.push(splitRow(lines[i]));
        i += 1;
      }
      out += `<table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${head.map((_h, idx) => `<td>${inline(r[idx] || '')}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
      continue;
    }

    if (LIST_RE.test(line) && !HR_RE.test(line)) {
      flushPara();
      const items = [];
      while (i < lines.length) {
        const l = lines[i];
        if (!l.trim()) {
          // allow a single blank line inside a list only if the next line is also a list item
          if (i + 1 < lines.length && LIST_RE.test(lines[i + 1]) && !HR_RE.test(lines[i + 1])) { i += 1; continue; }
          break;
        }
        const m = l.match(LIST_RE);
        if (m) {
          items.push({ indent: m[1].replace(/\t/g, '  ').length, ordered: /\d/.test(m[2]), text: m[3] });
          i += 1;
          continue;
        }
        if (items.length && !/^(\u0000B\d+\u0000|#{1,4}\s|>)/.test(l.trim()) && !HR_RE.test(l)) {
          items[items.length - 1].text += ' ' + l.trim();
          i += 1;
          continue;
        }
        break;
      }
      let html = '';
      const stack = [];
      for (const it of items) {
        while (stack.length && it.indent < stack[stack.length - 1].indent) {
          const top = stack.pop();
          html += `</li></${top.type}>`;
        }
        const type = it.ordered ? 'ol' : 'ul';
        if (!stack.length || it.indent > stack[stack.length - 1].indent) {
          html += `<${type}>`;
          stack.push({ indent: it.indent, type });
        } else if (stack[stack.length - 1].type !== type) {
          const top = stack.pop();
          html += `</li></${top.type}><${type}>`;
          stack.push({ indent: it.indent, type });
        } else {
          html += '</li>';
        }
        html += `<li>${inline(it.text)}`;
      }
      while (stack.length) {
        const top = stack.pop();
        html += `</li></${top.type}>`;
      }
      out += html;
      continue;
    }

    para.push(line);
    i += 1;
  }
  flushPara();
  return out;
}

/* ----------------------------- toasts ----------------------------- */
export function toast(message, type = 'ok', ms = 3200) {
  const root = document.getElementById('toasts');
  if (!root) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  const ico = type === 'err' ? 'alert' : type === 'info' ? 'sparkles' : 'circle-check';
  el.innerHTML = `${icon(ico)}<div>${esc(message)}</div>`;
  root.appendChild(el);
  const remove = () => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 240);
  };
  const timer = setTimeout(remove, ms);
  el.addEventListener('click', () => { clearTimeout(timer); remove(); });
}

/* ----------------------------- modals ----------------------------- */
const modalStack = [];

export function openModal({ title = '', iconName = '', body = '', foot = '', size = 'md', onMount, onClose, dismissible = true }) {
  const root = document.getElementById('modal-root');
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `
    <div class="modal modal-${size}" role="dialog" aria-modal="true" aria-label="${esc(title || '对话框')}">
      <div class="modal-head">
        <div class="modal-title">${iconName ? icon(iconName) : ''}<span>${esc(title)}</span></div>
        <button type="button" class="icon-btn" data-modal-close aria-label="关闭">${icon('x')}</button>
      </div>
      <div class="modal-body"></div>
      <div class="modal-foot hidden"></div>
    </div>`;
  const modal = backdrop.querySelector('.modal');
  const bodyEl = backdrop.querySelector('.modal-body');
  const footEl = backdrop.querySelector('.modal-foot');
  if (typeof body === 'string') bodyEl.innerHTML = body; else if (body) bodyEl.appendChild(body);
  if (foot) {
    footEl.classList.remove('hidden');
    if (typeof foot === 'string') footEl.innerHTML = foot; else footEl.appendChild(foot);
  } else {
    footEl.remove();
  }

  let closed = false;
  const handle = {
    el: modal,
    backdrop,
    bodyEl,
    footEl: footEl.isConnected ? footEl : null,
    close(result) {
      if (closed) return;
      closed = true;
      const idx = modalStack.indexOf(handle);
      if (idx >= 0) modalStack.splice(idx, 1);
      backdrop.remove();
      if (!modalStack.length) document.body.classList.remove('no-scroll');
      if (onClose) onClose(result);
    },
  };

  backdrop.addEventListener('mousedown', (e) => {
    if (e.target === backdrop && dismissible) handle.close();
  });
  backdrop.querySelectorAll('[data-modal-close]').forEach((btn) => btn.addEventListener('click', () => handle.close()));

  root.appendChild(backdrop);
  document.body.classList.add('no-scroll');
  modalStack.push(handle);
  if (onMount) onMount(handle);
  const focusable = modal.querySelector('input:not([type=hidden]), textarea, select, button:not([data-modal-close])');
  if (focusable) setTimeout(() => focusable.focus({ preventScroll: true }), 60);
  return handle;
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && modalStack.length) {
    const top = modalStack[modalStack.length - 1];
    top.close();
  }
});

export function confirmDialog({ title = '请确认', message = '', confirmText = '确定', cancelText = '取消', danger = false, iconName = '' }) {
  return new Promise((resolve) => {
    const body = document.createElement('div');
    body.className = 'md';
    body.innerHTML = `<p>${esc(message)}</p>`;
    const foot = document.createElement('div');
    foot.className = 'row';
    foot.style.gap = '9px';
    foot.innerHTML = `
      <button type="button" class="btn btn-outline" data-act="cancel">${esc(cancelText)}</button>
      <button type="button" class="btn ${danger ? 'btn-danger-solid' : 'btn-primary'}" data-act="ok">${esc(confirmText)}</button>`;
    let settled = false;
    const finish = (val) => { if (settled) return; settled = true; resolve(val); };
    const modal = openModal({
      title, body, foot, size: 'sm', iconName: iconName || (danger ? 'alert' : 'info'),
      onClose: () => finish(false),
    });
    foot.querySelector('[data-act="cancel"]').addEventListener('click', () => modal.close());
    foot.querySelector('[data-act="ok"]').addEventListener('click', () => { finish(true); modal.close(); });
  });
}

/* ----------------------------- clipboard & downloads ----------------------------- */
export async function copyText(text, silent = false) {
  const value = String(text ?? '');
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(value);
    } else {
      const ta = document.createElement('textarea');
      ta.value = value;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    if (!silent) toast('已复制到剪贴板', 'ok', 1800);
    return true;
  } catch (_err) {
    if (!silent) toast('复制失败，请手动选择文本复制', 'err');
    return false;
  }
}

export function downloadText(filename, text, mime = 'application/json') {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ----------------------------- shared fragments ----------------------------- */
export function emptyState({ iconName = 'inbox', title, desc = '', action = '', compact = false }) {
  return `<div class="empty ${compact ? 'compact' : ''}">
    <div class="empty-art">${icon(iconName)}</div>
    <h3>${esc(title)}</h3>
    ${desc ? `<p>${esc(desc)}</p>` : ''}
    ${action ? `<div class="mt-8">${action}</div>` : ''}
  </div>`;
}

export function loadingBlock(text = '加载中…') {
  return `<div class="loading-block"><div class="spinner"></div><span>${esc(text)}</span></div>`;
}

export function skeletonCards(count = 6, cls = 'skel-card') {
  return Array.from({ length: count }).map(() => `<div class="skeleton ${cls}"></div>`).join('');
}

export function avatarHtml(user, size = '') {
  const emoji = esc(user?.avatar || '🙂');
  return `<span class="avatar ${size}">${emoji}</span>`;
}

export function setButtonLoading(btn, loading, loadingText = '') {
  if (!btn) return;
  if (loading) {
    btn.dataset.origHtml = btn.innerHTML;
    btn.classList.add('loading');
    btn.disabled = true;
    const ico = btn.querySelector('svg');
    const text = loadingText || btn.textContent.trim();
    btn.innerHTML = `<span class="spinner sm light" style="border-color:rgba(0,0,0,.18);border-top-color:currentColor"></span><span>${esc(text)}</span>`;
  } else {
    btn.classList.remove('loading');
    btn.disabled = false;
    if (btn.dataset.origHtml) {
      btn.innerHTML = btn.dataset.origHtml;
      delete btn.dataset.origHtml;
    }
  }
}

/* Global delegation: copy buttons inside rendered markdown */
document.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-copy-code]');
  if (!btn) return;
  const block = btn.closest('.code-block');
  const code = block?.querySelector('pre code');
  if (!code) return;
  copyText(code.innerText, true).then((ok) => {
    if (!ok) return;
    const orig = btn.innerHTML;
    btn.innerHTML = `${icon('check')}已复制`;
    setTimeout(() => { btn.innerHTML = orig; }, 1500);
  });
});

/* Small ripple-free button press feedback for dynamically rendered buttons */
export function parseKeyValueLines(text) {
  const result = {};
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const idx = line.indexOf('=');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const val = line.slice(idx + 1).trim();
    if (key) result[key] = val;
  }
  return result;
}

export function keyValueLines(obj) {
  return Object.entries(obj || {}).map(([k, v]) => `${k}=${v}`).join('\n');
}
