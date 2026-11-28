(() => {
  'use strict';

  const SNIPPETS_KEY = 'quickSnippets';
  const TEXT_INPUT_TYPES = new Set(['', 'text', 'search', 'url', 'email', 'tel']);
  const BOUNDARY_RE = /[\s.,;:!?()[\]{}"'\/\\-]/;

  let cachedSnippets = [];
  let isExpanding = false;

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

  async function loadSnippets() {
    if (!chrome.runtime?.id) return;
    try {
      const data = await chrome.storage.local.get(SNIPPETS_KEY);
      cachedSnippets = sortSnippets(data[SNIPPETS_KEY]);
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

  function extractCopiedText(event) {
    const activeText = getSelectedTextFromInput(document.activeElement);
    if (activeText) return activeText;

    const selectionText = window.getSelection()?.toString() || '';
    if (selectionText) return selectionText;

    try {
      const clipboardText = event.clipboardData?.getData('text/plain') || '';
      if (clipboardText) return clipboardText;
    } catch {
      // Ignore if clipboardData is inaccessible
    }

    return '';
  }

  async function handleCopyOrCut(event) {
    if (!chrome.runtime?.id) return;

    const text = extractCopiedText(event);
    if (!text || !text.trim()) return;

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
      if (areaName === 'local' && changes[SNIPPETS_KEY]) {
        cachedSnippets = sortSnippets(changes[SNIPPETS_KEY].newValue);
      }
    });
  }

  document.addEventListener('copy', handleCopyOrCut, true);
  document.addEventListener('cut', handleCopyOrCut, true);
  document.addEventListener('input', handleInput, true);

  loadSnippets();
})();
