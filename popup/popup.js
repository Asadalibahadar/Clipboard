(() => {
  'use strict';

  const STORAGE_KEY = 'clipboardHistory';
  const SNIPPETS_KEY = 'quickSnippets';
  const SAFE_SELECT_KEY = 'safeSelectEnabled';
  const MULTI_COPY_KEY = 'multiCopyEnabled';
  const MULTI_BUFFER_KEY = 'multiCopyBuffer';
  const ACTIVE_MULTI_ID_KEY = 'activeMultiClipId';

  const state = {
    history: [],
    snippets: [],
    safeSelectEnabled: false,
    multiCopyEnabled: false,
    activeMultiClipId: null,
    filter: 'all', // 'all' | 'pinned' | 'snippets'
    query: '',
    expandedIds: new Set(),
    copiedId: null,
    copiedTimer: null,
    toastTimer: null,
    notepadSaveTimer: null
  };

  const els = {
    clipCount: document.getElementById('clip-count'),
    clearBtn: document.getElementById('clear-btn'),
    searchWrap: document.querySelector('.search-wrap'),
    searchInput: document.getElementById('search-input'),
    searchClearBtn: document.getElementById('search-clear-btn'),
    filterTabs: document.getElementById('filter-tabs'),
    tabAll: document.getElementById('tab-all'),
    tabPinned: document.getElementById('tab-pinned'),
    tabSnippets: document.getElementById('tab-snippets'),
    pinnedCount: document.getElementById('pinned-count'),
    snippetsCount: document.getElementById('snippets-count'),
    safeSelectToggle: document.getElementById('safe-select-toggle'),
    multiCopyToggle: document.getElementById('multi-copy-toggle'),
    snippetForm: document.getElementById('snippet-form'),
    snippetKeyInput: document.getElementById('snippet-key-input'),
    snippetTextInput: document.getElementById('snippet-text-input'),
    clipList: document.getElementById('clip-list'),
    emptyState: document.getElementById('empty-state'),
    toast: document.getElementById('toast'),
    clearDialog: document.getElementById('clear-dialog'),
    clearDialogDesc: document.getElementById('clear-dialog-desc'),
    clearUnpinnedBtn: document.getElementById('clear-unpinned-btn'),
    clearAllBtn: document.getElementById('clear-all-btn'),
    clearCancelBtn: document.getElementById('clear-cancel-btn')
  };

  function formatRelativeTime(timestamp) {
    if (!timestamp) return '';
    const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
    if (diffSec < 45) return 'Just now';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    const diffDay = Math.floor(diffHr / 24);
    if (diffDay === 1) return 'Yesterday';
    if (diffDay < 7) return `${diffDay}d ago`;
    return new Date(timestamp).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric'
    });
  }

  function showToast(message) {
    clearTimeout(state.toastTimer);
    els.toast.textContent = message;
    els.toast.classList.add('is-visible');
    state.toastTimer = setTimeout(() => {
      els.toast.classList.remove('is-visible');
    }, 1800);
  }

  async function copyToClipboard(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback for restricted contexts
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } finally {
        document.body.removeChild(textarea);
      }
      return ok;
    }
  }

  async function persistHistory(nextHistory) {
    state.history = nextHistory;
    render();
    try {
      await chrome.storage.local.set({ [STORAGE_KEY]: nextHistory });
    } catch (err) {
      console.error('ClipFlow failed to save history:', err);
      showToast('Failed to save changes');
    }
  }

  async function persistSnippets(nextSnippets) {
    state.snippets = nextSnippets;
    render();
    try {
      await chrome.storage.local.set({ [SNIPPETS_KEY]: nextSnippets });
    } catch (err) {
      console.error('ClipFlow failed to save snippets:', err);
      showToast('Failed to save snippet');
    }
  }

  async function handleSaveSnippet(keyRaw, textRaw) {
    const key = keyRaw.trim();
    const text = textRaw.trim();
    if (!key || !text) return;

    if (/\s/.test(key)) {
      showToast('Key cannot contain spaces');
      els.snippetKeyInput.focus();
      return;
    }

    const lowerKey = key.toLowerCase();
    const existingIdx = state.snippets.findIndex((s) => s.key.toLowerCase() === lowerKey);
    const now = Date.now();

    let nextSnippets;
    if (existingIdx !== -1) {
      nextSnippets = state.snippets.map((s, idx) =>
        idx === existingIdx ? { ...s, key, text, updatedAt: now } : s
      );
      showToast(`Updated "${key}"`);
    } else {
      nextSnippets = [
        { id: crypto.randomUUID(), key, text, createdAt: now, updatedAt: now },
        ...state.snippets
      ];
      showToast(`Saved "${key}"`);
    }

    els.snippetKeyInput.value = '';
    els.snippetTextInput.value = '';
    await persistSnippets(nextSnippets);
    els.snippetKeyInput.focus();
  }

  async function handleDeleteSnippet(snippetId, cardEl) {
    if (cardEl) {
      cardEl.classList.add('is-removing');
      await new Promise((resolve) => setTimeout(resolve, 170));
    }
    const nextSnippets = state.snippets.filter((s) => s.id !== snippetId);
    await persistSnippets(nextSnippets);
    showToast('Snippet deleted');
  }

  function createSnippetCard(snippet, query) {
    const isCopied = state.copiedId === snippet.id;
    const card = document.createElement('article');
    card.className = 'clip-card snippet-card';
    card.setAttribute('role', 'listitem');
    card.setAttribute('tabindex', '0');
    card.dataset.id = snippet.id;
    if (isCopied) card.classList.add('is-copied');

    card.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      handleCopyClip(snippet);
    });

    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        if (e.target.closest('button')) return;
        e.preventDefault();
        handleCopyClip(snippet);
      }
    });

    const main = document.createElement('div');
    main.className = 'snippet-main';

    const keyBadge = document.createElement('span');
    keyBadge.className = 'snippet-key-badge';
    keyBadge.appendChild(createHighlightedTextFragment(snippet.key, query));

    const textEl = document.createElement('p');
    textEl.className = 'snippet-text';
    textEl.title = snippet.text;
    textEl.appendChild(createHighlightedTextFragment(snippet.text, query));

    main.append(keyBadge, textEl);

    const actions = document.createElement('div');
    actions.className = 'clip-actions';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'action-btn copy-btn';
    copyBtn.setAttribute('aria-label', isCopied ? 'Copied' : 'Copy text');
    copyBtn.appendChild(createSvgIcon(isCopied ? 'check' : 'copy'));
    copyBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      handleCopyClip(snippet);
    });

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'action-btn delete-btn';
    deleteBtn.setAttribute('aria-label', 'Delete snippet');
    deleteBtn.appendChild(createSvgIcon('delete'));
    deleteBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      handleDeleteSnippet(snippet.id, card);
    });

    actions.append(copyBtn, deleteBtn);
    card.append(main, actions);
    return card;
  }

  async function handleCopyClip(clip) {
    const ok = await copyToClipboard(clip.text);
    if (!ok) {
      showToast('Could not copy to clipboard');
      return;
    }

    clearTimeout(state.copiedTimer);
    state.copiedId = clip.id;
    render();
    showToast('Copied to clipboard');

    state.copiedTimer = setTimeout(() => {
      state.copiedId = null;
      render();
    }, 1400);
  }

  async function handleTogglePin(clipId) {
    let becamePinned = false;
    const nextHistory = state.history.map((item) => {
      if (item.id !== clipId) return item;
      becamePinned = !item.pinned;
      return { ...item, pinned: becamePinned };
    });
    await persistHistory(nextHistory);
    showToast(becamePinned ? 'Pinned to top' : 'Unpinned');
  }

  async function handleDeleteClip(clipId, cardEl) {
    if (cardEl) {
      cardEl.classList.add('is-removing');
      await new Promise((resolve) => setTimeout(resolve, 170));
    }
    const nextHistory = state.history.filter((item) => item.id !== clipId);
    state.expandedIds.delete(clipId);
    await persistHistory(nextHistory);
    showToast('Clip deleted');
  }

  function createHighlightedTextFragment(text, query) {
    const fragment = document.createDocumentFragment();
    if (!query) {
      fragment.appendChild(document.createTextNode(text));
      return fragment;
    }

    const lowerText = text.toLowerCase();
    const lowerQuery = query.toLowerCase();
    let cursor = 0;

    while (cursor < text.length) {
      const matchIndex = lowerText.indexOf(lowerQuery, cursor);
      if (matchIndex === -1) {
        fragment.appendChild(document.createTextNode(text.slice(cursor)));
        break;
      }
      if (matchIndex > cursor) {
        fragment.appendChild(document.createTextNode(text.slice(cursor, matchIndex)));
      }
      const mark = document.createElement('mark');
      mark.className = 'search-highlight';
      mark.textContent = text.slice(matchIndex, matchIndex + query.length);
      fragment.appendChild(mark);
      cursor = matchIndex + query.length;
    }

    return fragment;
  }

  function createSvgIcon(type) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', '13');
    svg.setAttribute('height', '13');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2.1');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');

    if (type === 'copy') {
      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      rect.setAttribute('x', '9');
      rect.setAttribute('y', '9');
      rect.setAttribute('width', '13');
      rect.setAttribute('height', '13');
      rect.setAttribute('rx', '2');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1');
      svg.append(rect, path);
    } else if (type === 'check') {
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', 'M20 6 9 17l-5-5');
      svg.appendChild(path);
    } else if (type === 'pin') {
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', 'M12 17v5');
      const path2 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path2.setAttribute('d', 'M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z');
      svg.append(path, path2);
    } else if (type === 'delete') {
      const p1 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p1.setAttribute('d', 'M18 6 6 18');
      const p2 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p2.setAttribute('d', 'm6 6 12 12');
      svg.append(p1, p2);
    }

    return svg;
  }

  function createClipCard(clip, query) {
    const isCopied = state.copiedId === clip.id;
    const isExpanded = state.expandedIds.has(clip.id);
    const isLong = clip.text.length > 115 || clip.text.split('\n').length > 2;

    const card = document.createElement('article');
    card.className = 'clip-card';
    card.setAttribute('role', 'listitem');
    card.setAttribute('tabindex', '0');
    card.dataset.id = clip.id;
    if (clip.pinned) card.classList.add('is-pinned');
    if (isCopied) card.classList.add('is-copied');
    if (isExpanded) card.classList.add('is-expanded');

    card.addEventListener('click', (e) => {
      if (e.target.closest('button') || e.target.closest('textarea')) return;
      if (clip.isMulti) {
        if (state.expandedIds.has(clip.id)) {
          state.expandedIds.delete(clip.id);
        } else {
          state.expandedIds.add(clip.id);
        }
        render();
        if (state.expandedIds.has(clip.id)) {
          const area = els.clipList.querySelector(`.clip-card[data-id="${clip.id}"] .multi-notepad`);
          area?.focus();
        }
        return;
      }
      handleCopyClip(clip);
    });

    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        if (e.target.closest('button') || e.target.closest('textarea')) return;
        e.preventDefault();
        if (clip.isMulti) {
          if (state.expandedIds.has(clip.id)) {
            state.expandedIds.delete(clip.id);
          } else {
            state.expandedIds.add(clip.id);
          }
          render();
          return;
        }
        handleCopyClip(clip);
      }
    });

    const body = document.createElement('div');
    body.className = 'clip-body';

    if (clip.isMulti && isExpanded) {
      const notepad = document.createElement('textarea');
      notepad.className = 'multi-notepad';
      notepad.value = clip.text;
      notepad.placeholder = 'Type or edit lines...';
      notepad.setAttribute('aria-label', 'Edit multi-copy lines');
      const lineCount = Math.min(10, Math.max(3, clip.text.split('\n').length + 1));
      notepad.rows = lineCount;

      notepad.addEventListener('click', (e) => e.stopPropagation());
      notepad.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Escape') {
          state.expandedIds.delete(clip.id);
          render();
        }
      });

      notepad.addEventListener('input', (e) => {
        const nextText = e.target.value;
        const lines = nextText.split('\n');
        const nextCount = lines.filter((l) => l.length > 0).length;

        state.history = state.history.map((item) =>
          item.id === clip.id
            ? { ...item, text: nextText, multiCount: nextCount, updatedAt: Date.now() }
            : item
        );
        clip.text = nextText;
        clip.multiCount = nextCount;

        const chip = card.querySelector('.multi-chip');
        if (chip) chip.textContent = `Multi · ${nextCount}`;

        clearTimeout(state.notepadSaveTimer);
        state.notepadSaveTimer = setTimeout(async () => {
          const payload = { [STORAGE_KEY]: state.history };
          if (state.activeMultiClipId === clip.id) {
            payload[MULTI_BUFFER_KEY] = lines.filter((l) => l.trim().length > 0);
          }
          try {
            await chrome.storage.local.set(payload);
          } catch (err) {
            console.error('Clipboard Buddy failed to save notepad:', err);
          }
        }, 200);
      });

      const doneBtn = document.createElement('button');
      doneBtn.type = 'button';
      doneBtn.className = 'expand-btn';
      doneBtn.textContent = 'Collapse notepad';
      doneBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        state.expandedIds.delete(clip.id);
        render();
      });

      body.append(notepad, doneBtn);
    } else {
      const textEl = document.createElement('p');
      textEl.className = 'clip-text';
      textEl.appendChild(createHighlightedTextFragment(clip.text, query));
      body.appendChild(textEl);

      if (isLong || clip.isMulti) {
        const expandBtn = document.createElement('button');
        expandBtn.type = 'button';
        expandBtn.className = 'expand-btn';
        expandBtn.textContent = isExpanded
          ? 'Show less'
          : clip.isMulti
            ? 'Open notepad'
            : 'Show more';
        expandBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (state.expandedIds.has(clip.id)) {
            state.expandedIds.delete(clip.id);
          } else {
            state.expandedIds.add(clip.id);
          }
          render();
        });
        body.appendChild(expandBtn);
      }
    }

    const footer = document.createElement('div');
    footer.className = 'clip-footer';

    const meta = document.createElement('div');
    meta.className = 'clip-meta';

    if (clip.isMulti) {
      const multiChip = document.createElement('span');
      multiChip.className = 'multi-chip';
      const count = clip.multiCount || clip.text.split('\n').length;
      multiChip.textContent = `Multi · ${count}`;
      meta.appendChild(multiChip);
    }

    if (clip.sourceDomain) {
      const domain = document.createElement('span');
      domain.className = 'domain-chip';
      domain.textContent = clip.sourceDomain;
      domain.title = clip.sourceTitle || clip.sourceDomain;
      meta.appendChild(domain);
    }

    const time = document.createElement('span');
    time.className = 'meta-time';
    time.textContent = formatRelativeTime(clip.updatedAt || clip.createdAt);
    meta.appendChild(time);

    const actions = document.createElement('div');
    actions.className = 'clip-actions';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'action-btn copy-btn';
    copyBtn.setAttribute('aria-label', isCopied ? 'Copied' : 'Copy to clipboard');
    copyBtn.title = 'Copy';
    copyBtn.appendChild(createSvgIcon(isCopied ? 'check' : 'copy'));
    const copyLabel = document.createElement('span');
    copyLabel.textContent = isCopied ? 'Copied' : 'Copy';
    copyBtn.appendChild(copyLabel);
    copyBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      handleCopyClip(clip);
    });

    const pinBtn = document.createElement('button');
    pinBtn.type = 'button';
    pinBtn.className = `action-btn pin-btn${clip.pinned ? ' is-active' : ''}`;
    pinBtn.setAttribute('aria-label', clip.pinned ? 'Unpin clip' : 'Pin clip');
    pinBtn.setAttribute('aria-pressed', String(Boolean(clip.pinned)));
    pinBtn.title = clip.pinned ? 'Unpin' : 'Pin to top';
    pinBtn.appendChild(createSvgIcon('pin'));
    pinBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      handleTogglePin(clip.id);
    });

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'action-btn delete-btn';
    deleteBtn.setAttribute('aria-label', 'Delete clip');
    deleteBtn.title = 'Delete';
    deleteBtn.appendChild(createSvgIcon('delete'));
    deleteBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      handleDeleteClip(clip.id, card);
    });

    actions.append(copyBtn, pinBtn, deleteBtn);
    footer.append(meta, actions);
    card.append(body, footer);

    return card;
  }

  function renderEmptyState({ iconType, title, desc, actionLabel, onAction }) {
    els.emptyState.innerHTML = '';
    els.emptyState.hidden = false;

    const iconWrap = document.createElement('div');
    iconWrap.className = 'empty-icon';

    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', '26');
    svg.setAttribute('height', '26');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.9');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');

    if (iconType === 'search') {
      const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      c.setAttribute('cx', '11');
      c.setAttribute('cy', '11');
      c.setAttribute('r', '8');
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p.setAttribute('d', 'm21 21-4.3-4.3');
      svg.append(c, p);
    } else if (iconType === 'pin') {
      const p1 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p1.setAttribute('d', 'M12 17v5');
      const p2 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p2.setAttribute('d', 'M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z');
      svg.append(p1, p2);
    } else {
      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      rect.setAttribute('x', '8');
      rect.setAttribute('y', '2');
      rect.setAttribute('width', '8');
      rect.setAttribute('height', '4');
      rect.setAttribute('rx', '1.5');
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p.setAttribute('d', 'M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2');
      svg.append(rect, p);
    }

    iconWrap.appendChild(svg);

    const h2 = document.createElement('h2');
    h2.className = 'empty-title';
    h2.textContent = title;

    const p = document.createElement('p');
    p.className = 'empty-desc';
    p.textContent = desc;

    els.emptyState.append(iconWrap, h2, p);

    if (actionLabel && onAction) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'empty-action-btn';
      btn.textContent = actionLabel;
      btn.addEventListener('click', onAction);
      els.emptyState.appendChild(btn);
    }
  }

  function render() {
    const total = state.history.length;
    const pinnedTotal = state.history.filter((c) => c.pinned).length;
    const snippetsTotal = state.snippets.length;

    els.clipCount.textContent = String(total);
    els.clearBtn.disabled = state.filter === 'snippets' ? snippetsTotal === 0 : total === 0;
    els.safeSelectToggle.checked = state.safeSelectEnabled;
    els.multiCopyToggle.checked = state.multiCopyEnabled;

    els.pinnedCount.textContent = String(pinnedTotal);
    els.pinnedCount.hidden = pinnedTotal === 0;

    els.snippetsCount.textContent = String(snippetsTotal);
    els.snippetsCount.hidden = snippetsTotal === 0;

    els.filterTabs.dataset.active = state.filter;
    els.tabAll.classList.toggle('is-active', state.filter === 'all');
    els.tabAll.setAttribute('aria-selected', String(state.filter === 'all'));
    els.tabPinned.classList.toggle('is-active', state.filter === 'pinned');
    els.tabPinned.setAttribute('aria-selected', String(state.filter === 'pinned'));
    els.tabSnippets.classList.toggle('is-active', state.filter === 'snippets');
    els.tabSnippets.setAttribute('aria-selected', String(state.filter === 'snippets'));

    els.snippetForm.hidden = state.filter !== 'snippets';

    const query = state.query.trim();
    els.searchClearBtn.hidden = !state.query;
    els.searchWrap.classList.toggle('has-value', Boolean(state.query));

    els.clipList.innerHTML = '';

    if (state.filter === 'snippets') {
      let filteredSnippets = state.snippets;
      if (query) {
        const q = query.toLowerCase();
        filteredSnippets = filteredSnippets.filter(
          (s) => s.key.toLowerCase().includes(q) || s.text.toLowerCase().includes(q)
        );
      }

      if (filteredSnippets.length === 0) {
        renderEmptyState(
          query
            ? {
                iconType: 'search',
                title: 'No Matching Snippets',
                desc: `Nothing matched "${query}".`,
                actionLabel: 'Clear Search',
                onAction: () => {
                  state.query = '';
                  els.searchInput.value = '';
                  render();
                  els.searchInput.focus();
                }
              }
            : {
                iconType: 'clipboard',
                title: 'No Quick Snippets',
                desc: 'Add a key like A11 and text like "Allow to Open". Type the key in any website input to auto-fill instantly.'
              }
        );
        return;
      }

      els.emptyState.hidden = true;
      const fragment = document.createDocumentFragment();
      for (const snippet of filteredSnippets) {
        fragment.appendChild(createSnippetCard(snippet, query));
      }
      els.clipList.appendChild(fragment);
      return;
    }

    let filtered = state.history;
    if (state.filter === 'pinned') {
      filtered = filtered.filter((c) => c.pinned);
    }
    if (query) {
      const q = query.toLowerCase();
      filtered = filtered.filter(
        (c) =>
          c.text.toLowerCase().includes(q) ||
          (c.sourceDomain && c.sourceDomain.toLowerCase().includes(q)) ||
          (c.sourceTitle && c.sourceTitle.toLowerCase().includes(q))
      );
    }

    if (filtered.length === 0) {
      if (query) {
        renderEmptyState({
          iconType: 'search',
          title: 'No Matching Clips',
          desc: `Nothing matched "${query}". Try a different keyword.`,
          actionLabel: 'Clear Search',
          onAction: () => {
            state.query = '';
            els.searchInput.value = '';
            render();
            els.searchInput.focus();
          }
        });
      } else if (state.filter === 'pinned') {
        renderEmptyState({
          iconType: 'pin',
          title: 'No Pinned Clips',
          desc: 'Pin important snippets to keep them at the top and safe when clearing history.',
          actionLabel: 'View All Clips',
          onAction: () => {
            state.filter = 'all';
            render();
          }
        });
      } else {
        renderEmptyState({
          iconType: 'clipboard',
          title: 'No Clips Yet',
          desc: 'Copy any text from any website and it will appear here automatically.'
        });
      }
      return;
    }

    els.emptyState.hidden = true;

    const pinned = filtered.filter((c) => c.pinned);
    const recent = filtered.filter((c) => !c.pinned);

    const fragment = document.createDocumentFragment();

    if (state.filter === 'all' && pinned.length > 0 && recent.length > 0) {
      const pinnedLabel = document.createElement('div');
      pinnedLabel.className = 'section-label';
      pinnedLabel.textContent = 'Pinned';
      fragment.appendChild(pinnedLabel);
    }

    for (const clip of pinned) {
      fragment.appendChild(createClipCard(clip, query));
    }

    if (state.filter === 'all' && pinned.length > 0 && recent.length > 0) {
      const recentLabel = document.createElement('div');
      recentLabel.className = 'section-label';
      recentLabel.textContent = 'Recent';
      fragment.appendChild(recentLabel);
    }

    for (const clip of recent) {
      fragment.appendChild(createClipCard(clip, query));
    }

    els.clipList.appendChild(fragment);
  }

  function openClearDialog() {
    if (state.filter === 'snippets') {
      els.clearUnpinnedBtn.hidden = true;
      els.clearDialogDesc.textContent = 'Remove all saved quick snippets? This action cannot be undone.';
      els.clearDialog.showModal();
      return;
    }

    const pinnedCount = state.history.filter((c) => c.pinned).length;
    const unpinnedCount = state.history.length - pinnedCount;

    if (pinnedCount > 0 && unpinnedCount > 0) {
      els.clearUnpinnedBtn.hidden = false;
      els.clearUnpinnedBtn.textContent = `Clear Unpinned (${unpinnedCount})`;
      els.clearDialogDesc.textContent = `You have ${pinnedCount} pinned ${pinnedCount === 1 ? 'clip' : 'clips'}. Keep them safe or clear everything.`;
    } else {
      els.clearUnpinnedBtn.hidden = true;
      els.clearDialogDesc.textContent = 'Remove all saved clipboard history? This action cannot be undone.';
    }

    els.clearDialog.showModal();
  }

  async function loadHistory() {
    try {
      const data = await chrome.storage.local.get([
        STORAGE_KEY,
        SNIPPETS_KEY,
        SAFE_SELECT_KEY,
        MULTI_COPY_KEY,
        ACTIVE_MULTI_ID_KEY
      ]);
      const list = Array.isArray(data[STORAGE_KEY]) ? data[STORAGE_KEY] : [];
      state.history = list.sort(
        (a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt)
      );
      state.snippets = Array.isArray(data[SNIPPETS_KEY]) ? data[SNIPPETS_KEY] : [];
      state.safeSelectEnabled = Boolean(data[SAFE_SELECT_KEY]);
      state.multiCopyEnabled = Boolean(data[MULTI_COPY_KEY]);
      state.activeMultiClipId = data[ACTIVE_MULTI_ID_KEY] || null;
      render();
    } catch (err) {
      console.error('Clipboard Buddy failed to load history:', err);
    }
  }

  function bindEvents() {
    els.searchInput.addEventListener('input', (e) => {
      state.query = e.target.value;
      render();
    });

    els.searchClearBtn.addEventListener('click', () => {
      state.query = '';
      els.searchInput.value = '';
      render();
      els.searchInput.focus();
    });

    els.tabAll.addEventListener('click', () => {
      if (state.filter === 'all') return;
      state.filter = 'all';
      render();
    });

    els.tabPinned.addEventListener('click', () => {
      if (state.filter === 'pinned') return;
      state.filter = 'pinned';
      render();
    });

    els.tabSnippets.addEventListener('click', () => {
      if (state.filter === 'snippets') return;
      state.filter = 'snippets';
      render();
      els.snippetKeyInput.focus();
    });

    els.snippetForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      await handleSaveSnippet(els.snippetKeyInput.value, els.snippetTextInput.value);
    });

    els.safeSelectToggle.addEventListener('change', async (e) => {
      const enabled = Boolean(e.target.checked);
      state.safeSelectEnabled = enabled;
      try {
        await chrome.storage.local.set({ [SAFE_SELECT_KEY]: enabled });
        showToast(enabled ? 'Safe Select ON — link clicks blocked' : 'Safe Select OFF');
      } catch (err) {
        console.error('Clipboard Buddy failed to save Safe Select:', err);
        showToast('Failed to update Safe Select');
      }
    });

    els.multiCopyToggle.addEventListener('change', async (e) => {
      const enabled = Boolean(e.target.checked);
      state.multiCopyEnabled = enabled;
      const nextPayload = enabled
        ? { [MULTI_COPY_KEY]: true }
        : { [MULTI_COPY_KEY]: false, [MULTI_BUFFER_KEY]: [], [ACTIVE_MULTI_ID_KEY]: null };
      if (!enabled) {
        state.activeMultiClipId = null;
      }
      render();
      try {
        await chrome.storage.local.set(nextPayload);
        showToast(enabled ? 'Multi-Copy ON — copies stack line by line' : 'Multi-Copy OFF');
      } catch (err) {
        console.error('Clipboard Buddy failed to save Multi-Copy:', err);
        showToast('Failed to update Multi-Copy');
      }
    });

    els.clearBtn.addEventListener('click', openClearDialog);

    els.clearCancelBtn.addEventListener('click', () => {
      els.clearDialog.close();
    });

    els.clearUnpinnedBtn.addEventListener('click', async () => {
      els.clearDialog.close();
      const pinnedOnly = state.history.filter((c) => c.pinned);
      await persistHistory(pinnedOnly);
      showToast('Cleared unpinned clips');
    });

    els.clearAllBtn.addEventListener('click', async () => {
      els.clearDialog.close();
      if (state.filter === 'snippets') {
        await persistSnippets([]);
        showToast('All snippets cleared');
        return;
      }
      state.expandedIds.clear();
      await persistHistory([]);
      showToast('Clipboard history cleared');
    });

    els.clearDialog.addEventListener('click', (e) => {
      if (e.target === els.clearDialog) {
        els.clearDialog.close();
      }
    });

    document.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        els.searchInput.focus();
        els.searchInput.select();
        return;
      }

      if (e.key === '/' && document.activeElement !== els.searchInput && !els.clearDialog.open) {
        e.preventDefault();
        els.searchInput.focus();
        return;
      }

      if (e.key === 'Escape' && document.activeElement === els.searchInput && state.query) {
        e.preventDefault();
        state.query = '';
        els.searchInput.value = '';
        render();
        return;
      }

      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !els.clearDialog.open) {
        const cards = Array.from(els.clipList.querySelectorAll('.clip-card'));
        if (cards.length === 0) return;

        const currentIndex = cards.indexOf(document.activeElement);
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          const next = currentIndex === -1 ? 0 : Math.min(cards.length - 1, currentIndex + 1);
          cards[next].focus();
        } else if (e.key === 'ArrowUp' && currentIndex !== -1) {
          e.preventDefault();
          if (currentIndex === 0) {
            els.searchInput.focus();
          } else {
            cards[currentIndex - 1].focus();
          }
        }
      }
    });

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;
      if (changes[STORAGE_KEY]) {
        const updated = Array.isArray(changes[STORAGE_KEY].newValue)
          ? changes[STORAGE_KEY].newValue
          : [];
        state.history = updated.sort(
          (a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt)
        );
      }
      if (changes[SNIPPETS_KEY]) {
        state.snippets = Array.isArray(changes[SNIPPETS_KEY].newValue)
          ? changes[SNIPPETS_KEY].newValue
          : [];
      }
      if (changes[SAFE_SELECT_KEY]) {
        state.safeSelectEnabled = Boolean(changes[SAFE_SELECT_KEY].newValue);
      }
      if (changes[MULTI_COPY_KEY]) {
        state.multiCopyEnabled = Boolean(changes[MULTI_COPY_KEY].newValue);
      }
      if (changes[ACTIVE_MULTI_ID_KEY]) {
        state.activeMultiClipId = changes[ACTIVE_MULTI_ID_KEY].newValue || null;
      }
      // Avoid clobbering active notepad textarea while user is typing
      if (document.activeElement?.classList?.contains('multi-notepad')) return;
      render();
    });
  }

  document.addEventListener('DOMContentLoaded', async () => {
    bindEvents();
    await loadHistory();
  });
})();
