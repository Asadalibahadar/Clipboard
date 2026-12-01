const STORAGE_KEY = 'clipboardHistory';
const SAFE_SELECT_KEY = 'safeSelectEnabled';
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

async function syncSafeSelectBadge(enabled) {
  try {
    await chrome.action.setBadgeText({ text: enabled ? 'SAFE' : '' });
    if (enabled) {
      await chrome.action.setBadgeBackgroundColor({ color: '#007AFF' });
    }
  } catch (err) {
    console.error('Clipboard Buddy badge error:', err);
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  try {
    const data = await chrome.storage.local.get([STORAGE_KEY, SAFE_SELECT_KEY]);
    if (!Array.isArray(data[STORAGE_KEY])) {
      await chrome.storage.local.set({ [STORAGE_KEY]: [] });
    }
    await syncSafeSelectBadge(Boolean(data[SAFE_SELECT_KEY]));
  } catch (err) {
    console.error('Clipboard Buddy onInstalled error:', err);
  }
});

chrome.runtime.onStartup.addListener(async () => {
  try {
    const data = await chrome.storage.local.get(SAFE_SELECT_KEY);
    await syncSafeSelectBadge(Boolean(data[SAFE_SELECT_KEY]));
  } catch (err) {
    console.error('Clipboard Buddy onStartup error:', err);
  }
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'local' && changes[SAFE_SELECT_KEY]) {
    syncSafeSelectBadge(Boolean(changes[SAFE_SELECT_KEY].newValue));
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.type !== 'SAVE_CLIP') {
    return false;
  }

  (async () => {
    try {
      const result = await saveClip(message.payload || {});
      sendResponse(result);
    } catch (err) {
      console.error('ClipFlow SAVE_CLIP error:', err);
      sendResponse({ saved: false, error: err.message });
    }
  })();

  return true;
});
