// Command palette. Ctrl-P (Cmd-P on Mac) opens a fuzzy-filtered list of site commands; Ctrl-O opens
// the same palette as a note finder over the digital garden. In the note finder, typing ">" first
// switches to commands.
(() => {
  const onHome = location.pathname === '/' || location.pathname === '/index.html';

  // Jump to a section on the home page: scroll if we're already there, otherwise navigate.
  const section = (id) => () => {
    const el = onHome && document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    else location.href = '/#' + id;
  };
  const go = (url) => () => { location.href = url; };

  // ── Themes ──
  // Colours live in notes.css under :root[data-theme="..."]. The choice is kept in localStorage;
  // a one-line script in each page's <head> applies it before first paint so there's no flash.
  const THEMES = [
    { id: 'graphite', name: 'Dark' },
    { id: 'sage', name: 'Warm' },
    { id: 'paper', name: 'Light' },
  ];

  function setTheme(id) {
    document.documentElement.dataset.theme = id;
    try { localStorage.setItem('theme', id); } catch {}
    document.dispatchEvent(new CustomEvent('themechange', { detail: id }));
  }
  window.setTheme = setTheme;

  // The garden index (notes, tags, links) is fetched once, on first use, and shared with graph.js.
  let gardenPromise = null;
  window.loadGarden = () => {
    gardenPromise ??= fetch('/api/garden')
      .then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
      .catch((err) => { gardenPromise = null; throw err; });
    return gardenPromise;
  };

  // graph.js is only downloaded when someone opens the graph.
  let graphScript = null;
  function openGraph() {
    graphScript ??= new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = '/graph.js';
      s.onload = resolve;
      s.onerror = () => { graphScript = null; reject(); };
      document.head.append(s);
    });
    graphScript.then(() => window.GardenGraph.open());
  }

  const COMMANDS = [
    { name: 'Search Notes', run: () => open('notes') },
    { name: 'Open Graph View', run: openGraph },
    { name: 'Go to Home', run: go('/') },
    { name: 'Go to Notes', run: go('/notes/') },
    { name: 'Go to Books', run: go('/notes/#books') },
    { name: 'Go to Projects', run: section('projects') },
    { name: 'Go to Comments', run: section('comments') },
    { name: 'Open Resume', run: () => window.open('/resume.pdf', '_blank', 'noopener') },
    ...THEMES.map((t) => ({ name: `Theme: ${t.name}`, run: () => setTheme(t.id) })),
  ];

  const MODES = {
    commands: { placeholder: 'Type a command...', empty: 'No commands found.', recentKey: 'palette-recent' },
    notes: { placeholder: 'Find a note...', empty: 'No notes found.', recentKey: 'palette-recent-notes' },
  };

  function loadRecent(key) {
    try { return JSON.parse(localStorage.getItem(key)) || []; } catch { return []; }
  }

  function saveRecent(key, id) {
    try {
      const recent = [id, ...loadRecent(key).filter((n) => n !== id)].slice(0, 10);
      localStorage.setItem(key, JSON.stringify(recent));
    } catch { /* storage unavailable */ }
  }

  // Returns { score, positions } if every query character appears in order in text, else null.
  function fuzzy(query, text) {
    const q = query.toLowerCase().replace(/\s+/g, '');
    const t = text.toLowerCase();
    const positions = [];
    let score = 0;
    let prev = -1;
    for (let i = 0; i < t.length && positions.length < q.length; i++) {
      if (t[i] !== q[positions.length]) continue;
      let pts = 1;
      if (prev >= 0 && i === prev + 1) pts += 5; // consecutive
      if (i === 0 || /[\s\-_/.]/.test(t[i - 1])) pts += 8; // start of a word
      pts -= prev >= 0 ? (i - prev - 1) * 0.1 : i * 0.05; // gaps
      score += pts;
      positions.push(i);
      prev = i;
    }
    return positions.length === q.length ? { score, positions } : null;
  }

  // Items for the current mode: { id, name, detail?, run }.
  function sourceItems() {
    if (mode === 'commands') return COMMANDS.map((c) => ({ ...c, id: c.name }));
    if (!garden) return [];
    return garden.notes.map((n) => ({
      id: n.slug,
      name: n.title,
      aliases: n.aliases,
      detail: n.tags.map((t) => '#' + t).join(' '),
      run: go('/notes/' + n.slug),
    }));
  }

  function results(query) {
    const all = sourceItems();
    if (!query.trim()) {
      const recent = loadRecent(MODES[mode].recentKey);
      const rank = (item) => { const i = recent.indexOf(item.id); return i < 0 ? Infinity : i; };
      // Array sort is stable, so non-recent items keep their list order.
      return [...all].sort((a, b) => rank(a) - rank(b)).map((item) => ({ item, positions: [] }));
    }
    return all
      .map((item) => {
        let m = fuzzy(query, item.name);
        let via = null;
        // A note also matches through its aliases, shown alongside the title.
        for (const alias of item.aliases || []) {
          const am = fuzzy(query, alias);
          if (am && (!m || am.score > m.score + 4)) { m = { score: am.score, positions: [] }; via = alias; }
        }
        // Failing that, a tag containing the query (e.g. "books") lists its notes below title matches.
        const q = query.trim().toLowerCase();
        if (!m && item.detail && item.detail.toLowerCase().includes(q)) m = { score: -1, positions: [] };
        return { item, m, via };
      })
      .filter((r) => r.m)
      .sort((a, b) => b.m.score - a.m.score)
      .map(({ item, m, via }) => ({ item, positions: m.positions, via }));
  }

  // ── DOM ──

  let backdrop, panel, input, list, preview, items = [], selected = 0, returnFocus = null;
  let mode = 'commands', garden = null, gardenError = false;

  function build() {
    backdrop = document.createElement('div');
    backdrop.className = 'cp-backdrop';
    backdrop.hidden = true;
    backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) close(); });

    panel = document.createElement('div');
    panel.className = 'cp-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Command palette');

    input = document.createElement('input');
    input.className = 'cp-input';
    input.type = 'text';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-expanded', 'true');
    input.setAttribute('aria-controls', 'cp-list');
    input.addEventListener('input', () => {
      if (mode === 'notes' && input.value.startsWith('>')) {
        input.value = input.value.slice(1);
        setMode('commands');
      }
      selected = 0;
      render();
    });
    input.addEventListener('keydown', onKey);

    list = document.createElement('ul');
    list.className = 'cp-list';
    list.id = 'cp-list';
    list.setAttribute('role', 'listbox');

    const footer = document.createElement('div');
    footer.className = 'cp-footer';
    for (const [keys, label] of [[['↑↓', '^J', '^K'], 'navigate'], [['↵', '^Y'], 'use'], [['esc'], 'dismiss']]) {
      const hint = document.createElement('span');
      for (const k of keys) {
        const kbd = document.createElement('kbd');
        kbd.textContent = k;
        hint.append(kbd);
      }
      hint.append(' ' + label);
      footer.append(hint);
    }

    preview = document.createElement('div');
    preview.className = 'cp-preview';
    preview.setAttribute('aria-hidden', 'true');

    const body = document.createElement('div');
    body.className = 'cp-body';
    body.append(list, preview);

    panel.append(input, body, footer);
    backdrop.append(panel);
    document.body.append(backdrop);
  }

  function setMode(m) {
    mode = m;
    panel.classList.toggle('cp-with-preview', m === 'notes');
    if (m !== 'notes') showPreview(null);
    input.placeholder = MODES[m].placeholder;
    if (m === 'notes' && !garden) {
      window.loadGarden()
        .then((g) => { garden = g; gardenError = false; })
        .catch(() => { gardenError = true; })
        .finally(() => { if (!backdrop.hidden && mode === 'notes') render(); });
    }
  }

  function message(text) {
    const li = document.createElement('li');
    li.className = 'cp-empty';
    li.textContent = text;
    list.append(li);
    input.removeAttribute('aria-activedescendant');
  }

  // Appends text to el, wrapping the characters at `positions` in highlight spans.
  function highlighted(el, text, positions) {
    const hits = new Set(positions);
    let run = '', runIsMatch = false;
    const flush = () => {
      if (!run) return;
      if (runIsMatch) {
        const mark = document.createElement('span');
        mark.className = 'cp-match';
        mark.textContent = run;
        el.append(mark);
      } else {
        el.append(run);
      }
      run = '';
    };
    [...text].forEach((ch, j) => {
      if (hits.has(j) !== runIsMatch) { flush(); runIsMatch = hits.has(j); }
      run += ch;
    });
    flush();
  }

  function render() {
    list.replaceChildren();
    if (mode === 'notes' && !garden) {
      message(gardenError ? 'Could not load notes.' : 'Loading notes...');
      items = [];
      return;
    }
    items = results(input.value);
    if (!items.length) {
      message(MODES[mode].empty);
      if (mode === 'notes') showPreview(null);
      return;
    }

    items.forEach(({ item, positions, via }, i) => {
      const li = document.createElement('li');
      li.className = 'cp-item';
      li.id = 'cp-item-' + i;
      li.setAttribute('role', 'option');
      const name = document.createElement('span');
      name.className = 'cp-name';
      highlighted(name, item.name, positions);
      if (via) {
        const alias = document.createElement('span');
        alias.className = 'cp-alias';
        alias.textContent = ' ← ' + via;
        name.append(alias);
      }
      li.append(name);
      if (item.detail) {
        const detail = document.createElement('span');
        detail.className = 'cp-detail';
        detail.textContent = item.detail;
        li.append(detail);
      }
      li.addEventListener('mousemove', () => { if (selected !== i) select(i); });
      li.addEventListener('click', () => { select(i); runSelected(); });
      list.append(li);
    });
    select(Math.min(selected, items.length - 1));
  }

  // ── Note preview ──
  // The selected note's rendered body, taken from its own page so it looks the same, cached per note.
  const previews = new Map();
  let previewTimer = 0, previewWant = null;

  function fetchPreview(slug) {
    if (!previews.has(slug)) {
      previews.set(slug, fetch('/notes/' + slug)
        .then((r) => { if (!r.ok) throw new Error(r.status); return r.text(); })
        .then((html) => {
          const article = new DOMParser().parseFromString(html, 'text/html').getElementById('content');
          if (!article) throw new Error('no content');
          article.querySelectorAll('script, iframe').forEach((el) => el.remove());
          // Drop ids so the copy can't clash with the page it's shown on (e.g. #content, heading anchors).
          article.removeAttribute('id');
          article.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
          return article;
        })
        .catch((err) => { previews.delete(slug); throw err; }));
    }
    return previews.get(slug);
  }

  function showPreview(slug) {
    clearTimeout(previewTimer);
    previewWant = slug;
    if (!slug) { preview.replaceChildren(); return; }
    // Wait a beat so holding an arrow key doesn't fire a request per row.
    previewTimer = setTimeout(() => {
      fetchPreview(slug)
        .then((article) => {
          if (previewWant !== slug) return;
          preview.replaceChildren(article.cloneNode(true));
          preview.scrollTop = 0;
        })
        .catch(() => {
          if (previewWant !== slug) return;
          const p = document.createElement('p');
          p.className = 'cp-preview-empty';
          p.textContent = 'Preview unavailable.';
          preview.replaceChildren(p);
        });
    }, previews.has(slug) ? 0 : 60);
  }

  function select(i) {
    selected = i;
    if (mode === 'notes') showPreview(items[i]?.item.id ?? null);
    [...list.children].forEach((li, j) => li.setAttribute('aria-selected', String(j === i)));
    const li = list.children[i];
    if (li) {
      input.setAttribute('aria-activedescendant', li.id);
      li.scrollIntoView({ block: 'nearest' });
    }
  }

  function move(delta) {
    if (!items.length) return;
    select((selected + delta + items.length) % items.length);
  }

  function runSelected() {
    const entry = items[selected];
    if (!entry) return;
    saveRecent(MODES[mode].recentKey, entry.item.id);
    close(false);
    entry.item.run();
  }

  function onKey(e) {
    const ctrl = e.ctrlKey && !e.metaKey && !e.altKey;
    let handled = true;
    if (e.key === 'ArrowDown' || (ctrl && e.key === 'j')) move(1);
    else if (e.key === 'ArrowUp' || (ctrl && e.key === 'k')) move(-1);
    else if (e.key === 'Enter' || (ctrl && e.key === 'y')) runSelected();
    else if (e.key === 'Escape') close();
    else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  }

  function open(m = 'commands') {
    if (!backdrop) build();
    if (!backdrop.contains(document.activeElement)) returnFocus = document.activeElement;
    input.value = '';
    selected = 0;
    setMode(m);
    render();
    backdrop.hidden = false;
    input.focus();
  }

  function close(restoreFocus = true) {
    backdrop.hidden = true;
    if (restoreFocus && returnFocus?.focus) returnFocus.focus();
    returnFocus = null;
  }

  // Capture phase, so Ctrl-P/Ctrl-O win over the browser's print/open dialogs and any focused widget.
  // Pressing a palette's shortcut again closes it; pressing the other one switches mode.
  window.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
    const key = e.key.toLowerCase();
    const want = key === 'p' ? 'commands' : key === 'o' ? 'notes' : null;
    if (!want) return;
    e.preventDefault();
    e.stopPropagation();
    if (backdrop && !backdrop.hidden && mode === want) close();
    else open(want);
  }, true);

  // Any element with data-open-graph (e.g. on the notes index) opens the graph.
  document.addEventListener('click', (e) => {
    if (e.target.closest?.('[data-open-graph]')) { e.preventDefault(); openGraph(); }
  });
})();

// Vim-style scrolling: hold j/k to glide down/up, ctrl-d/ctrl-u to glide half a screen.
// Ignored while typing in a field or while the palette or graph view is open.
(() => {
  const SPEED = 1100; // px per second while j/k is held
  const held = { j: false, k: false };
  let velocity = 0, pending = 0, carry = 0, raf = 0, last = 0;

  const typing = (el) => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
  const overlayOpen = () => document.querySelector('.cp-backdrop:not([hidden]), .gg-backdrop:not([hidden])');

  function step(t) {
    const dt = Math.min(0.05, (t - last) / 1000);
    last = t;
    const dir = (held.j ? 1 : 0) - (held.k ? 1 : 0);
    velocity += (dir * SPEED - velocity) * Math.min(1, dt * 10); // ease in on press, out on release
    const glide = pending * Math.min(1, dt * 9); // half-page jumps close the gap exponentially
    pending -= glide;
    if (Math.abs(pending) < 0.5) pending = 0;

    const total = velocity * dt + glide + carry;
    const px = Math.trunc(total);
    carry = total - px;
    const before = scrollY;
    if (px) scrollBy(0, px);
    // Hit the top or bottom: drop whatever motion is left.
    if (px && scrollY === before) { pending = 0; carry = 0; if (!dir) velocity = 0; }

    if (dir || Math.abs(velocity) > 4 || pending) raf = requestAnimationFrame(step);
    else { velocity = 0; carry = 0; raf = 0; }
  }

  function run() {
    if (raf) return;
    last = performance.now();
    raf = requestAnimationFrame(step);
  }

  addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.altKey || e.metaKey || typing(e.target) || overlayOpen()) return;
    const key = e.key.toLowerCase();
    if (!e.ctrlKey && !e.shiftKey && (key === 'j' || key === 'k')) {
      e.preventDefault();
      held[key] = true;
      run();
    } else if (e.ctrlKey && !e.shiftKey && (key === 'd' || key === 'u')) {
      e.preventDefault(); // also keeps the browser's bookmark / view-source shortcuts out of the way
      const half = (innerHeight / 2) * (key === 'd' ? 1 : -1);
      // Same direction stacks (d d d), reversing starts fresh from here.
      pending = Math.sign(pending) === Math.sign(half) ? pending + half : half;
      run();
    }
  });

  addEventListener('keyup', (e) => {
    const key = e.key.toLowerCase();
    if (key in held) held[key] = false;
  });
  addEventListener('blur', () => { held.j = held.k = false; });
})();

// Links marked data-copy="text" copy that text instead of navigating, and flash a small
// "Copied to clipboard" toast. The href stays as a fallback (e.g. mailto:) without JS.
(() => {
  let toast = null, hideTimer = 0;

  function showToast(text) {
    if (!toast) {
      toast = document.createElement('div');
      toast.className = 'copy-toast';
      toast.setAttribute('role', 'status');
      document.body.append(toast);
    }
    toast.textContent = text;
    toast.classList.add('show');
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => toast.classList.remove('show'), 1600);
  }

  function legacyCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-copy]');
    if (!el) return;
    e.preventDefault();
    const text = el.dataset.copy;
    const done = () => showToast('Copied to clipboard');
    const fail = () => (legacyCopy(text) ? done() : showToast(text));
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, fail);
    else fail();
  });
})();
