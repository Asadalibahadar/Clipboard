const STORAGE_KEY = 'clipboardHistory';
const SAFE_SELECT_KEY = 'safeSelectEnabled';
const MULTI_COPY_KEY = 'multiCopyEnabled';
const MULTI_BUFFER_KEY = 'multiCopyBuffer';
const ACTIVE_MULTI_ID_KEY = 'activeMultiClipId';
const MAX_UNPINNED_ITEMS = 250;

// Serialize storage read-modify-write operations within the current SW turn
let writeLock = Promise.resolve();

function enqueueWrite(task) {
  const next = writeLock.then(task, task);
  writeLock = next.catch(() => {});
  return next;
}

function extractDomain(url) {
  if (!url) return '';
  try {
    const parsed = new URL(url);
    return parsed.hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

async function saveClip({ text, sourceTitle = '', sourceUrl = '' }) {
  if (typeof text !== 'string' || !text.trim()) {
    return { saved: false, reason: 'empty' };
  }

  return enqueueWrite(async () => {
    const data = await chrome.storage.local.get(STORAGE_KEY);
    const history = Array.isArray(data[STORAGE_KEY]) ? data[STORAGE_KEY] : [];
    const now = Date.now();
    const sourceDomain = extractDomain(sourceUrl);

    const existingIndex = history.findIndex((item) => item.text === text);

    let updatedHistory;
    if (existingIndex !== -1) {
      const existing = history[existingIndex];
      const updatedItem = {
        ...existing,
        updatedAt: now,
        sourceTitle: sourceTitle || existing.sourceTitle || '',
        sourceDomain: sourceDomain || existing.sourceDomain || ''
      };
      const remaining = history.filter((_, idx) => idx !== existingIndex);
      updatedHistory = [updatedItem, ...remaining];
    } else {
      const newItem = {
        id: crypto.randomUUID(),
        text,
        pinned: false,
        createdAt: now,
        updatedAt: now,
        sourceTitle,
        sourceDomain
      };
      updatedHistory = [newItem, ...history];
    }

    // Enforce cap on unpinned items while preserving all pinned items
    const pinnedItems = [];
    const unpinnedItems = [];
    for (const item of updatedHistory) {
      if (item.pinned) {
        pinnedItems.push(item);
      } else if (unpinnedItems.length < MAX_UNPINNED_ITEMS) {
        unpinnedItems.push(item);
      }
    }

    const finalHistory = [...pinnedItems, ...unpinnedItems].sort(
      (a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt)
    );

    await chrome.storage.local.set({ [STORAGE_KEY]: finalHistory });
    return { saved: true };
  });
}

async function saveMultiClip({ combinedText, count, sourceTitle = '', sourceUrl = '' }) {
  if (typeof combinedText !== 'string' || !combinedText.trim()) {
    return { saved: false, reason: 'empty' };
  }

  return enqueueWrite(async () => {
    const data = await chrome.storage.local.get([STORAGE_KEY, ACTIVE_MULTI_ID_KEY]);
    const history = Array.isArray(data[STORAGE_KEY]) ? data[STORAGE_KEY] : [];
    const activeId = data[ACTIVE_MULTI_ID_KEY] || null;
    const now = Date.now();
    const sourceDomain = extractDomain(sourceUrl);

    const existingIndex = activeId ? history.findIndex((item) => item.id === activeId) : -1;
    let nextActiveId = activeId;
    let updatedHistory;

    if (existingIndex !== -1) {
      const existing = history[existingIndex];
      const updatedItem = {
        ...existing,
        text: combinedText,
        isMulti: true,
        multiCount: count,
        updatedAt: now,
        sourceTitle: sourceTitle || existing.sourceTitle || '',
        sourceDomain: sourceDomain || existing.sourceDomain || ''
      };
      const remaining = history.filter((_, idx) => idx !== existingIndex);
      updatedHistory = [updatedItem, ...remaining];
    } else {
      nextActiveId = crypto.randomUUID();
      const newItem = {
        id: nextActiveId,
        text: combinedText,
        pinned: false,
        isMulti: true,
        multiCount: count,
        createdAt: now,
        updatedAt: now,
        sourceTitle,
        sourceDomain
      };
      updatedHistory = [newItem, ...history];
    }

    const pinnedItems = [];
    const unpinnedItems = [];
    for (const item of updatedHistory) {
      if (item.pinned) {
        pinnedItems.push(item);
      } else if (unpinnedItems.length < MAX_UNPINNED_ITEMS) {
        unpinnedItems.push(item);
      }
    }

    const finalHistory = [...pinnedItems, ...unpinnedItems].sort(
      (a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt)
    );

    await chrome.storage.local.set({
      [STORAGE_KEY]: finalHistory,
      [ACTIVE_MULTI_ID_KEY]: nextActiveId
    });
    return { saved: true };
  });
}

async function syncActionBadge() {
  try {
    const data = await chrome.storage.local.get([
      SAFE_SELECT_KEY,
      MULTI_COPY_KEY,
      MULTI_BUFFER_KEY
    ]);
    const safeSelect = Boolean(data[SAFE_SELECT_KEY]);
    const multiCopy = Boolean(data[MULTI_COPY_KEY]);
    const buffer = Array.isArray(data[MULTI_BUFFER_KEY]) ? data[MULTI_BUFFER_KEY] : [];

    if (multiCopy && buffer.length > 0) {
      await chrome.action.setBadgeText({ text: String(buffer.length) });
      await chrome.action.setBadgeBackgroundColor({ color: '#16A34A' });
    } else if (multiCopy) {
      await chrome.action.setBadgeText({ text: 'M' });
      await chrome.action.setBadgeBackgroundColor({ color: '#16A34A' });
    } else if (safeSelect) {
      await chrome.action.setBadgeText({ text: 'SAFE' });
      await chrome.action.setBadgeBackgroundColor({ color: '#007AFF' });
    } else {
      await chrome.action.setBadgeText({ text: '' });
    }
  } catch (err) {
    console.error('Clipboard Buddy badge error:', err);
  }
}

async function injectIntoOpenTabs() {
  try {
    const tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] });
    for (const tab of tabs) {
      if (!tab.id) continue;
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id, allFrames: true },
          files: ['content/clipboard-listener.js']
        });
      } catch {
        // Ignore restricted tabs/frames
      }
    }
  } catch (err) {
    console.error('Clipboard Buddy tab injection error:', err);
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  try {
    const data = await chrome.storage.local.get(STORAGE_KEY);
    if (!Array.isArray(data[STORAGE_KEY])) {
      await chrome.storage.local.set({ [STORAGE_KEY]: [] });
    }
    await syncActionBadge();
    await injectIntoOpenTabs();
  } catch (err) {
    console.error('Clipboard Buddy onInstalled error:', err);
  }
});

chrome.runtime.onStartup.addListener(async () => {
  await syncActionBadge();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (
    areaName === 'local' &&
    (changes[SAFE_SELECT_KEY] || changes[MULTI_COPY_KEY] || changes[MULTI_BUFFER_KEY])
  ) {
    syncActionBadge();
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || (message.type !== 'SAVE_CLIP' && message.type !== 'SAVE_MULTI_CLIP')) {
    return false;
  }

  (async () => {
    try {
      const result =
        message.type === 'SAVE_MULTI_CLIP'
          ? await saveMultiClip(message.payload || {})
          : await saveClip(message.payload || {});
      sendResponse(result);
    } catch (err) {
      console.error('Clipboard Buddy save error:', err);
      sendResponse({ saved: false, error: err.message });
    }
  })();

  return true;
});
