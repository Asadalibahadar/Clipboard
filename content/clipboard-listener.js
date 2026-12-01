(() => {
  'use strict';

  if (window.__clipboardBuddyLoaded) return;
  window.__clipboardBuddyLoaded = true;

  const SNIPPETS_KEY = 'quickSnippets';
  const SAFE_SELECT_KEY = 'safeSelectEnabled';
  const MULTI_COPY_KEY = 'multiCopyEnabled';
  const MULTI_BUFFER_KEY = 'multiCopyBuffer';
  const SAFE_SELECT_STYLE_ID = 'cb-safe-select-style';
  const TOAST_HOST_ID = 'cb-copy-toast-host';
  const TEXT_INPUT_TYPES = new Set(['', 'text', 'search', 'url', 'email', 'tel']);
  const BOUNDARY_RE = /[\s.,;:!?()[\]{}"'\/\\-]/;

  let cachedSnippets = [];
  let safeSelectEnabled = false;
  let multiCopyEnabled = false;
  let multiCopyBuffer = [];
  let isExpanding = false;
  let toastHideTimer = null;

  function sortSnippets(list) {
    if (!Array.isArray(list)) return [];
    return list
      .filter((s) => s && typeof s.key === 'string' && s.key.trim() && typeof s.text === 'string')
      .map((s) => ({
        ...s,
        normalizedKey: s.key.trim().toLowerCase()
      }))
      .sort((a, b) => b.normalizedKey.length - a.normalizedKey.length);
  }

  function applySafeSelectStyle(enabled) {
    const existing = document.getElementById(SAFE_SELECT_STYLE_ID);
    if (enabled) {
      if (existing) return;
      const style = document.createElement('style');
      style.id = SAFE_SELECT_STYLE_ID;
      style.textContent = [
        'a, a *, [onclick], [role="link"], [role="button"] {',
        '  -webkit-user-select: text !important;',
        '  user-select: text !important;',
        '  cursor: text !important;',
        '}'
      ].join('\n');
      (document.head || document.documentElement)?.appendChild(style);
    } else if (existing) {
      existing.remove();
    }
  }

  function handleSafeSelectClick(event) {
    if (!safeSelectEnabled) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
  }

  function handleSafeSelectDragStart(event) {
    if (!safeSelectEnabled) return;
    const link = event.target?.closest?.('a');
    if (link) {
      event.preventDefault();
    }
  }

  async function loadInitialState() {
    if (!chrome.runtime?.id) return;
    try {
      const data = await chrome.storage.local.get([
        SNIPPETS_KEY,
        SAFE_SELECT_KEY,
        MULTI_COPY_KEY,
        MULTI_BUFFER_KEY
      ]);
      cachedSnippets = sortSnippets(data[SNIPPETS_KEY]);
      safeSelectEnabled = Boolean(data[SAFE_SELECT_KEY]);
      multiCopyEnabled = Boolean(data[MULTI_COPY_KEY]);
      multiCopyBuffer = Array.isArray(data[MULTI_BUFFER_KEY]) ? data[MULTI_BUFFER_KEY] : [];
      applySafeSelectStyle(safeSelectEnabled);
    } catch {
      // Ignore transient storage errors
    }
  }

  function findMatchingSnippet(textBeforeCursor) {
    if (!textBeforeCursor || cachedSnippets.length === 0) return null;
    const lowerBefore = textBeforeCursor.toLowerCase();

    for (const snippet of cachedSnippets) {
      const key = snippet.normalizedKey;
      if (!lowerBefore.endsWith(key)) continue;

      const boundaryIndex = lowerBefore.length - key.length - 1;
      if (boundaryIndex < 0 || BOUNDARY_RE.test(lowerBefore[boundaryIndex])) {
        return snippet;
      }
    }
    return null;
  }

  function isTextInputElement(el) {
    if (!el) return false;
    if (el.tagName === 'TEXTAREA') return !el.readOnly && !el.disabled;
    if (el.tagName === 'INPUT') {
      const type = (el.type || '').toLowerCase();
      return TEXT_INPUT_TYPES.has(type) && !el.readOnly && !el.disabled;
    }
    return false;
  }

  function expandInInput(el) {
    const cursorPos = el.selectionStart;
    if (typeof cursorPos !== 'number' || cursorPos !== el.selectionEnd) return;

    const before = el.value.slice(0, cursorPos);
    const match = findMatchingSnippet(before);
    if (!match) return;

    const start = cursorPos - match.normalizedKey.length;
    isExpanding = true;
    try {
      el.setRangeText(match.text, start, cursorPos, 'end');
      el.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          cancelable: false,
          inputType: 'insertReplacementText',
          data: match.text
        })
      );
      el.dispatchEvent(new Event('change', { bubbles: true }));
    } finally {
      isExpanding = false;
    }
  }

  function expandInContentEditable(root) {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return;

    const range = selection.getRangeAt(0);
    if (!range.collapsed) return;

    const node = range.startContainer;
    if (node.nodeType !== Node.TEXT_NODE) return;

    const offset = range.startOffset;
    const before = (node.textContent || '').slice(0, offset);
    const match = findMatchingSnippet(before);
    if (!match) return;

    const start = offset - match.normalizedKey.length;
    isExpanding = true;
    try {
      const replaceRange = document.createRange();
      replaceRange.setStart(node, start);
      replaceRange.setEnd(node, offset);
      selection.removeAllRanges();
      selection.addRange(replaceRange);

      const inserted = document.execCommand('insertText', false, match.text);
      if (!inserted) {
        node.replaceData(start, match.normalizedKey.length, match.text);
        const caretRange = document.createRange();
        caretRange.setStart(node, start + match.text.length);
        caretRange.collapse(true);
        selection.removeAllRanges();
        selection.addRange(caretRange);
        root.dispatchEvent(
          new InputEvent('input', {
            bubbles: true,
            inputType: 'insertReplacementText',
            data: match.text
          })
        );
      }
    } finally {
      isExpanding = false;
    }
  }

  function handleInput(event) {
    if (isExpanding || cachedSnippets.length === 0) return;
    const target = event.target;
    if (!target) return;

    if (isTextInputElement(target)) {
      expandInInput(target);
    } else if (target.isContentEditable) {
      expandInContentEditable(target);
    }
  }

  function getSelectedTextFromInput(el) {
    if (!el) return '';
    const tag = el.tagName;
    if (tag !== 'INPUT' && tag !== 'TEXTAREA') return '';

    try {
      if (typeof el.selectionStart === 'number' && typeof el.selectionEnd === 'number') {
        if (el.selectionEnd > el.selectionStart) {
          return el.value.slice(el.selectionStart, el.selectionEnd);
        }
      }
    } catch {
      // Some input types restrict selection properties
    }
    return '';
  }

  function getDeepActiveElement(root = document) {
    let el = root.activeElement;
    while (el && el.shadowRoot && el.shadowRoot.activeElement) {
      el = el.shadowRoot.activeElement;
    }
    return el;
  }

  function extractCopiedText(event) {
    const activeEl = getDeepActiveElement(document);
    const activeText = getSelectedTextFromInput(activeEl);
    if (activeText) return activeText;

    let selectionText = window.getSelection()?.toString() || '';
    if (!selectionText && activeEl?.getRootNode) {
      const root = activeEl.getRootNode();
      if (root && typeof root.getSelection === 'function') {
        selectionText = root.getSelection()?.toString() || '';
      }
    }
    if (selectionText) return selectionText;

    try {
      const clipboardText = event.clipboardData?.getData('text/plain') || '';
      if (clipboardText) return clipboardText;
    } catch {
      // Ignore if clipboardData is inaccessible
    }

    return '';
  }

  function getSelectionAnchorRect() {
    try {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
        const rect = sel.getRangeAt(0).getBoundingClientRect();
        if (rect && (rect.width > 0 || rect.height > 0)) {
          return rect;
        }
      }
    } catch {
      // Ignore selection rect errors
    }

    const activeEl = getDeepActiveElement(document);
    if (activeEl && typeof activeEl.getBoundingClientRect === 'function') {
      const rect = activeEl.getBoundingClientRect();
      if (rect && (rect.width > 0 || rect.height > 0)) {
        return rect;
      }
    }
    return null;
  }

  function showPageToast(message, isMulti = false) {
    let host = document.getElementById(TOAST_HOST_ID);
    let pill;

    if (!host) {
      host = document.createElement('div');
      host.id = TOAST_HOST_ID;
      host.style.cssText = [
        'position: fixed',
        'left: 50%',
        'bottom: 24px',
        'transform: translateX(-50%)',
        'z-index: 2147483647',
        'pointer-events: none'
      ].join(';');

      const shadow = host.attachShadow({ mode: 'open' });
      const style = document.createElement('style');
      style.textContent = [
        '.cb-toast {',
        '  display: inline-flex;',
        '  align-items: center;',
        '  gap: 7px;',
        '  padding: 6px 12px;',
        '  border-radius: 999px;',
        '  background: rgba(15, 23, 42, 0.92);',
        '  backdrop-filter: blur(12px);',
        '  -webkit-backdrop-filter: blur(12px);',
        '  color: #ffffff;',
        '  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif;',
        '  font-size: 12px;',
        '  font-weight: 600;',
        '  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.25);',
        '  opacity: 0;',
        '  transform: translateY(6px) scale(0.96);',
        '  transition: opacity 0.18s cubic-bezier(0.22, 1, 0.36, 1), transform 0.18s cubic-bezier(0.22, 1, 0.36, 1);',
        '  white-space: nowrap;',
        '}',
        '.cb-toast.is-visible {',
        '  opacity: 1;',
        '  transform: translateY(0) scale(1);',
        '}',
        '.cb-dot {',
        '  width: 7px;',
        '  height: 7px;',
        '  border-radius: 50%;',
        '  background: #34c759;',
        '  flex-shrink: 0;',
        '}',
        '.cb-toast.is-multi .cb-dot {',
        '  background: #0a84ff;',
        '}'
      ].join('\n');

      pill = document.createElement('div');
      pill.className = 'cb-toast';
      const dot = document.createElement('span');
      dot.className = 'cb-dot';
      const label = document.createElement('span');
      label.className = 'cb-label';
      pill.append(dot, label);
      shadow.append(style, pill);
      (document.body || document.documentElement)?.appendChild(host);
    } else {
      pill = host.shadowRoot?.querySelector('.cb-toast');
    }

    if (!pill) return;
    const label = pill.querySelector('.cb-label');
    if (label) label.textContent = message;
    pill.classList.toggle('is-multi', isMulti);

    const rect = getSelectionAnchorRect();
    if (rect) {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const centerX = Math.max(96, Math.min(vw - 96, rect.left + rect.width / 2));
      const placeBelow = rect.top < 48;
      const posY = placeBelow
        ? Math.min(vh - 44, rect.bottom + 8)
        : Math.max(10, rect.top - 38);

      host.style.left = `${Math.round(centerX)}px`;
      host.style.top = `${Math.round(posY)}px`;
      host.style.bottom = 'auto';
      host.style.transform = 'translateX(-50%)';
    } else {
      host.style.left = '50%';
      host.style.top = 'auto';
      host.style.bottom = '24px';
      host.style.transform = 'translateX(-50%)';
    }

    pill.classList.remove('is-visible');
    void pill.offsetWidth;
    pill.classList.add('is-visible');

    clearTimeout(toastHideTimer);
    toastHideTimer = setTimeout(() => {
      pill.classList.remove('is-visible');
    }, 1500);
  }

  async function handleCopyOrCut(event) {
    if (!chrome.runtime?.id) return;

    const text = extractCopiedText(event);
    if (!text || !text.trim()) return;

    if (multiCopyEnabled) {
      const nextBuffer = [...multiCopyBuffer, text];
      multiCopyBuffer = nextBuffer;
      const combinedText = nextBuffer.join('\n');

      let setViaClipboardData = false;
      if (event.type === 'copy' && event.clipboardData) {
        try {
          event.clipboardData.setData('text/plain', combinedText);
          event.preventDefault();
          event.stopPropagation();
          setViaClipboardData = true;
        } catch {
          setViaClipboardData = false;
        }
      }

      if (!setViaClipboardData && navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(combinedText).catch(() => {});
      }

      showPageToast(`Stacked (${nextBuffer.length}) — Copied line by line`, true);

      try {
        await chrome.storage.local.set({ [MULTI_BUFFER_KEY]: nextBuffer });
      } catch {
        // Ignore transient storage errors
      }

      try {
        await chrome.runtime.sendMessage({
          type: 'SAVE_MULTI_CLIP',
          payload: {
            combinedText,
            count: nextBuffer.length,
            sourceTitle: document.title || '',
            sourceUrl: location.href || ''
          }
        });
      } catch {
        // Ignore transient errors
      }
      return;
    }

    showPageToast('Copied to Clipboard Buddy', false);

    try {
      await chrome.runtime.sendMessage({
        type: 'SAVE_CLIP',
        payload: {
          text,
          sourceTitle: document.title || '',
          sourceUrl: location.href || ''
        }
      });
    } catch {
      // Ignore transient errors (e.g. extension reloaded or context invalidated)
    }
  }

  if (chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;
      if (changes[SNIPPETS_KEY]) {
        cachedSnippets = sortSnippets(changes[SNIPPETS_KEY].newValue);
      }
      if (changes[SAFE_SELECT_KEY]) {
        safeSelectEnabled = Boolean(changes[SAFE_SELECT_KEY].newValue);
        applySafeSelectStyle(safeSelectEnabled);
      }
      if (changes[MULTI_COPY_KEY]) {
        multiCopyEnabled = Boolean(changes[MULTI_COPY_KEY].newValue);
      }
      if (changes[MULTI_BUFFER_KEY]) {
        multiCopyBuffer = Array.isArray(changes[MULTI_BUFFER_KEY].newValue)
          ? changes[MULTI_BUFFER_KEY].newValue
          : [];
      }
    });
  }

  document.addEventListener('copy', handleCopyOrCut, true);
  document.addEventListener('cut', handleCopyOrCut, true);
  document.addEventListener('input', handleInput, true);
  document.addEventListener('click', handleSafeSelectClick, true);
  document.addEventListener('auxclick', handleSafeSelectClick, true);
  document.addEventListener('dragstart', handleSafeSelectDragStart, true);

  loadInitialState();
})();
