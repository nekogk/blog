const INDEX_URL = '/index.json';
const collator = new Intl.Collator('ko');

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const normalizePath = key => '/' + key.replace(/^\/+|\/+$/g, '') + '/';

let cache = null;
function loadIndex() {
  cache ??= fetch(INDEX_URL)
    .then(r => { if (!r.ok) throw new Error(`${INDEX_URL} 응답 ${r.status}`); return r.json(); })
    .then(data => Object.entries(data).map(([key, info]) => {
      const url = normalizePath(key);
      const title = String(info?.title ?? url);
      return { title, key: title.toLowerCase(), url };
    }))
    .catch(err => { cache = null; throw err; });
  return cache;
}

function search(items, term) {
  const t = term.toLowerCase();
  return items
    .map(it => ({ it, pos: it.key.indexOf(t) }))
    .filter(r => r.pos >= 0)
    .sort((a, b) => a.pos - b.pos || collator.compare(a.it.title, b.it.title))
    .map(r => r.it);
}

function highlight(title, term) {
  if (!term) return escapeHtml(title);
  const i = title.toLowerCase().indexOf(term.toLowerCase());
  if (i < 0) return escapeHtml(title);
  return escapeHtml(title.slice(0, i))
    + `<mark>${escapeHtml(title.slice(i, i + term.length))}</mark>`
    + escapeHtml(title.slice(i + term.length));
}

export function initSearch(header) {
  if (!header || header.querySelector('.site-search')) return;

  const box = document.createElement('div');
  box.className = 'site-search';
  box.innerHTML = `
    <input type="search" class="site-search-input" placeholder="검색" aria-label="검색"
      autocomplete="off" spellcheck="false" role="combobox" aria-expanded="false"
      aria-controls="site-search-list" aria-autocomplete="list">
    <ul id="site-search-list" class="site-search-list" role="listbox" hidden></ul>`;
  header.append(box);

  const input = box.querySelector('input');
  const list = box.querySelector('ul');
  let results = [];
  let active = -1;
  let seq = 0;

  const close = () => {
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    active = -1;
  };

  const setActive = i => {
    const items = list.querySelectorAll('.site-search-item');
    items.forEach((el, k) => el.setAttribute('aria-selected', String(k === i)));
    active = i;
    if (i >= 0) {
      input.setAttribute('aria-activedescendant', items[i].id);
      items[i].scrollIntoView({ block: 'nearest' });
    } else {
      input.removeAttribute('aria-activedescendant');
    }
  };

  async function update() {
    const my = ++seq;
    const raw = input.value;
    if (!raw.trim()) { results = []; close(); return; }

    const term = raw.trim();
    let items;
    try {
      items = await loadIndex();
    } catch (err) {
      console.error(err);
      if (my !== seq) return;
      results = [];
      list.hidden = true;
      return;
    }
    if (my !== seq) return;

    results = search(items, term);
    list.innerHTML = results.length
      ? results.map((r, i) => `
        <li id="site-search-opt-${i}" class="site-search-item" role="option" aria-selected="false">
          <a href="${r.url}"><span class="site-search-title">${highlight(r.title, term)}</span></a>
        </li>`).join('')
      : '';
    list.hidden = results.length ? false : true;
    input.setAttribute('aria-expanded', 'true');
    setActive(-1);
  }

  input.addEventListener('input', update);
  input.addEventListener('focus', () => { if (input.value.trim()) update(); });

  input.addEventListener('keydown', e => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!results.length) return;
      e.preventDefault();
      if (list.hidden) { update(); return; }
      const d = e.key === 'ArrowDown' ? 1 : -1;
      const n = results.length;
      setActive(active < 0 ? (d > 0 ? 0 : n - 1) : (active + d + n) % n);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = results[active] ?? results[0];
      if (target) location.href = target.url;
    } else if (e.key === 'Escape') {
      if (!list.hidden) { e.preventDefault(); close(); }
      else input.blur();
    }
  });

  list.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse') return;
    const li = e.target.closest('.site-search-item');
    if (li) {
      const i = [...list.children].indexOf(li);
      if (i !== active) setActive(i);
    }
  });
  list.addEventListener('pointerleave', e => {
    if (e.pointerType === 'mouse') setActive(-1);
  });

  document.addEventListener('pointerdown', e => { if (!box.contains(e.target)) close(); });
  box.addEventListener('focusout', e => {
    if (e.relatedTarget && !box.contains(e.relatedTarget)) close();
  });

  document.addEventListener('keydown', e => {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target;
    if (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
    e.preventDefault();
    input.focus();
  });
}

