import markdownit from 'https://cdn.jsdelivr.net/npm/markdown-it@14.1.0/+esm';
import katex from 'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.mjs';
import { setToc } from '/scripts/layout.js';

const KATEX_CSS = 'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css';
const MATH_OPEN = '\uE000', MATH_CLOSE = '\uE001';
const CODE_OPEN = '\uE002', CODE_CLOSE = '\uE003';
const HTML_OPEN = '\uE004', HTML_CLOSE = '\uE005';

const md = markdownit({
  html: true,
  linkify: true,
  typographer: false,
  breaks: true,
});

md.core.ruler.push('shift_headings', state => {
  for (const t of state.tokens) {
    if (t.type === 'heading_open' || t.type === 'heading_close') {
      t.tag = 'h' + Math.min(Number(t.tag.slice(1)) + 1, 6);
    }
  }
});

md.core.ruler.push('drop_empty_table_head', state => {
  const t = state.tokens;
  for (let i = 0; i < t.length; i++) {
    if (t[i].type !== 'thead_open') continue;
    let end = i;
    while (t[end].type !== 'thead_close') end++;
    const empty = t.slice(i, end).every(x => x.type !== 'inline' || !x.content.trim());
    if (empty) t.splice(i, end - i + 1);
  }
});

function stripFrontmatter(src) {
  return src.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
}

function mapOutsideFences(src, fn) {
  const lines = src.split('\n');
  const out = [];
  let buf = [];
  let fence = null;
  const flush = () => { if (buf.length) { out.push(fn(buf.join('\n'))); buf = []; } };

  for (const line of lines) {
    const m = line.match(/^\s*(`{3,}|~{3,})/);
    if (fence) {
      out.push(line);
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length && /^\s*[`~]+\s*$/.test(line)) fence = null;
    } else if (m) {
      flush();
      fence = m[1];
      out.push(line);
    } else {
      buf.push(line);
    }
  }
  flush();
  return out.join('\n');
}

function encodePath(p) {
  return p.split('/').map(encodeURIComponent).join('/');
}

function headingId(text) {
  return text.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^\p{L}\p{N}_-]/gu, '');
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i;

function resolveWikiTarget(target) {
  const [pathPart, heading] = target.split('#');
  const hash = heading ? '#' + headingId(heading) : '';
  if (!pathPart) return hash;
  const m = pathPart.replace(/\.md$/, '').match(/^\/?(\d{4})\/([^/]+)/);
  if (m) return `/${m[1]}/${m[2]}/${hash}`;
  return null;
}

function transformText(text, base, maths, htmls) {
  const codes = [];
  const keep = h => { htmls.push(h); return HTML_OPEN + (htmls.length - 1) + HTML_CLOSE; };

  text = text.replace(/%%[\s\S]*?%%/g, '');
  text = text.replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, m => {
    codes.push(m);
    return CODE_OPEN + (codes.length - 1) + CODE_CLOSE;
  });

  text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_, tex) => {
    tex = tex.replace(/^[ \t]*>[ \t]?/gm, '');
    maths.push({ tex, display: true });
    return MATH_OPEN + (maths.length - 1) + MATH_CLOSE;
  });

  text = text.replace(/(^|[^\\$])\$(?=\S)((?:\\.|[^$\\\n])+?)(?<=\S)\$(?!\d)/g, (_, pre, tex) => {
    maths.push({ tex, display: false });
    return pre + MATH_OPEN + (maths.length - 1) + MATH_CLOSE;
  });

  text = text.replace(/!\[\[([^\]]+)\]\]/g, (_, inner) => {
    const [target, opt] = inner.split('|');
    const name = target.trim();
    if (IMAGE_EXT.test(name)) {
      let size = '';
      const s = opt && opt.trim().match(/^(\d+)(?:x(\d+))?$/);
      if (s) size = ` width="${s[1]}"` + (s[2] ? ` height="${s[2]}"` : '');
      return keep(`<img src="${base}${encodePath(name)}" alt="${escapeHtml(opt && !s ? opt.trim() : '')}"${size} loading="lazy">`);
    }
    
    const href = resolveWikiTarget(name);
    const label = escapeHtml(opt ? opt.trim() : name);
    return keep(href !== null ? `<a href="${href}">${label}</a>` : label);
  });

  text = text.replace(/\[\[([^\]]+)\]\]/g, (_, inner) => {
    const [target, alias] = inner.split('|');
    const label = escapeHtml((alias ?? target.split('#').pop().split('/').pop()).trim());
    const href = resolveWikiTarget(target.trim());
    return keep(href !== null ? `<a href="${href}">${label}</a>` : `<span class="wikilink-unresolved">${label}</span>`);
  });

  text = text.replace(/==([^=\n]+)==/g, (_, inner) => keep('<mark>') + inner + keep('</mark>'));
  text = text.replace(new RegExp(CODE_OPEN + '(\\d+)' + CODE_CLOSE, 'g'), (_, i) => codes[+i]);
  return text;
}

function restorePlaceholders(html, maths, htmls) {
  html = html.replace(new RegExp(`${HTML_OPEN}(\\d+)${HTML_CLOSE}`, 'g'), (_, i) => htmls[+i]);
  const render = (i, forceDisplay) => {
    const { tex, display } = maths[+i];
    const out = katex.renderToString(tex.trim(), { displayMode: display || forceDisplay, throwOnError: false });
    return display ? `<span class="math-display">${out}</span>` : out;
  };
  html = html.replace(new RegExp(`(?:<br>\\s*)?(${MATH_OPEN}(\\d+)${MATH_CLOSE})(?:\\s*<br>)?`, 'g'),
    (whole, ph, i) => (maths[+i].display ? ph : whole));
  html = html.replace(new RegExp(`<p>${MATH_OPEN}(\\d+)${MATH_CLOSE}</p>`, 'g'), (_, i) => render(i));
  return html.replace(new RegExp(`${MATH_OPEN}(\\d+)${MATH_CLOSE}`, 'g'), (_, i) => render(i));
}

function buildCallouts(root) {
  for (const bq of root.querySelectorAll('blockquote')) {
    const first = bq.firstElementChild;
    if (!first || first.tagName !== 'P') continue;
    const m = first.innerHTML.match(/^\s*\[!([\w-]+)\]([+-]?)[ \t]*([^\n<]*?)\s*(?:<br>\s*|$)/);
    if (!m) continue;

    const [whole, type, fold, rawTitle] = m;
    const title = rawTitle || type.charAt(0).toUpperCase() + type.slice(1);
    first.innerHTML = first.innerHTML.slice(whole.length);
    if (!first.innerHTML.trim()) first.remove();

    const box = document.createElement(fold ? 'details' : 'div');
    box.className = `callout callout-${type.toLowerCase()}`;
    if (fold === '+') box.open = true;

    const head = document.createElement(fold ? 'summary' : 'div');
    head.className = 'callout-title';
    head.innerHTML = title;

    const body = document.createElement('div');
    body.className = 'callout-body';
    body.append(...bq.childNodes);

    box.append(head);
    if (body.textContent.trim() || body.querySelector('img,.katex')) box.append(body);
    bq.replaceWith(box);
  }
}

function addHeadingIds(root) {
  const used = new Map();
  for (const h of root.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
    let id = headingId(h.textContent) || 'section';
    const n = used.get(id) || 0;
    used.set(id, n + 1);
    if (n) id += '-' + n;
    h.id = id;
  }
}

function numberHeadings(root) {
  const heads = [...root.querySelectorAll('h2, h3, h4, h5, h6')];
  if (!heads.length) return;
  const level = h => Number(h.tagName[1]);
  const top = Math.min(...heads.map(level));
  const counters = [];
  for (const h of heads) {
    const depth = Math.min(level(h) - top, counters.length);
    counters.length = depth + 1;
    counters[depth] = (counters[depth] ?? 0) + 1;
    const num = counters.join('.') + '.';
    h.dataset.num = num;
    h.dataset.slug = h.id;
    h.id = num.slice(0, -1);
    h.dataset.depth = depth;
    h.dataset.title = h.textContent.trim();
    const span = document.createElement('span');
    span.className = 'heading-num';
    span.textContent = num;
    h.prepend(span, ' ');
  }
}

function headingFromHash(root, hash) {
  let key;
  try { key = decodeURIComponent(hash.replace(/^#/, '')); } catch { return null; }
  if (!key) return null;
  return document.getElementById(key)
    ?? root.querySelector(`[data-slug="${CSS.escape(key)}"]`);
}

function fixHeadingLinks(root) {
  for (const a of root.querySelectorAll('a[href^="#"]')) {
    const h = headingFromHash(root, a.getAttribute('href'));
    if (h?.dataset.num) a.setAttribute('href', `#${h.id}`);
  }
}

function scrollToHash(root) {
  if (!location.hash) return;
  const h = headingFromHash(root, location.hash);
  if (!h) return;
  if (h.dataset.num && location.hash !== `#${h.id}`) history.replaceState(null, '', `#${h.id}`);
  h.scrollIntoView();
}

function formatDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return `${y}년 ${m}월 ${d}일`;
}

export function renderMarkdown(src, base) {
  const maths = [], htmls = [];
  const pre = mapOutsideFences(stripFrontmatter(src), t => transformText(t, base, maths, htmls));
  return restorePlaceholders(md.render(pre), maths, htmls);
}

async function main() {
  const root = document.getElementById('content');
  if (!root) return;

  if (!document.querySelector(`link[href="${KATEX_CSS}"]`)) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = KATEX_CSS;
    document.head.append(link);
  }

  const base = location.pathname.replace(/\/?$/, '/');
  const key = base.replace(/\/$/, '');

  try {
    const [mdRes, meta] = await Promise.all([
      fetch(base + 'article.md'),
      fetch('/index.json').then(r => (r.ok ? r.json() : {})).catch(() => ({})),
    ]);
    if (!mdRes.ok) throw new Error(`article.md를 찾을 수 없습니다 (${mdRes.status})`);

    const info = meta[base] || meta[key];
    let header = '';
    if (info) {
      header = `<header class="article-header">
        <h1>${escapeHtml(info.title)}</h1>
        <time datetime="${info.date}">${formatDate(info.date)}</time>
      </header>`;
    }

    root.innerHTML = header + `<div class="article-body">${renderMarkdown(await mdRes.text(), base)}</div>`;
    const bodyEl = root.querySelector('.article-body');
    buildCallouts(bodyEl);
    addHeadingIds(bodyEl);
    numberHeadings(bodyEl);

    for (const t of bodyEl.querySelectorAll('table')) {
      const wrap = document.createElement('div');
      wrap.className = 'table-wrap';
      t.replaceWith(wrap);
      wrap.append(t);
    }

    setToc(bodyEl);

    fixHeadingLinks(bodyEl);
    scrollToHash(bodyEl);
    addEventListener('hashchange', () => scrollToHash(bodyEl));
  } catch (err) {
    root.innerHTML = `<p class="load-error">글을 불러오지 못했습니다. ${escapeHtml(err.message)}</p>`;
    console.error(err);
  }
}

main();
