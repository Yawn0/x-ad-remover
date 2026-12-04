importScripts('config.js');

const { DEFAULT_SETTINGS, STORAGE_KEYS, mergeSettings } = globalThis.__XAR_CONFIG__;

const tabSessionCounts = new Map();

function formatBadgeCount(count) {
  if (!count || count <= 0) return '';
  if (count >= 1000) return `${Math.floor(count / 1000)}k`;
  return String(count);
}

async function getSettings() {
  const result = await chrome.storage.local.get([STORAGE_KEYS.SETTINGS]);
  return mergeSettings(result[STORAGE_KEYS.SETTINGS]);
}

async function updateTabBadge(tabId, count) {
  if (typeof tabId !== 'number') return;
  const settings = await getSettings();
  if (!settings.enabled || !settings.showBadge) {
    await chrome.action.setBadgeText({ tabId, text: '' });
    return;
  }
  await chrome.action.setBadgeBackgroundColor({ tabId, color: '#1d9bf0' });
  await chrome.action.setBadgeText({ tabId, text: formatBadgeCount(count) });
}

async function refreshAllBadges() {
  const settings = await getSettings();
  for (const [tabId, count] of tabSessionCounts.entries()) {
    try {
      if (!settings.enabled || !settings.showBadge) {
        await chrome.action.setBadgeText({ tabId, text: '' });
      } else {
        await chrome.action.setBadgeBackgroundColor({ tabId, color: '#1d9bf0' });
        await chrome.action.setBadgeText({ tabId, text: formatBadgeCount(count) });
      }
    } catch (_err) {
      tabSessionCounts.delete(tabId);
    }
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.local.get([
    STORAGE_KEYS.SETTINGS,
    STORAGE_KEYS.TOTAL_BLOCKED
  ]);
  const toSet = {};
  if (!existing[STORAGE_KEYS.SETTINGS]) {
    toSet[STORAGE_KEYS.SETTINGS] = Object.assign({}, DEFAULT_SETTINGS);
  }
  if (typeof existing[STORAGE_KEYS.TOTAL_BLOCKED] !== 'number') {
    toSet[STORAGE_KEYS.TOTAL_BLOCKED] = 0;
  }
  if (Object.keys(toSet).length > 0) {
    await chrome.storage.local.set(toSet);
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  tabSessionCounts.delete(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === 'loading') {
    tabSessionCounts.set(tabId, 0);
    updateTabBadge(tabId, 0).catch(() => {});
  }
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local') return;
  if (changes[STORAGE_KEYS.SETTINGS]) {
    refreshAllBadges().catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message !== 'object') return;

  if (message.type === 'INCREMENT_BLOCKED') {
    const delta = Number(message.delta) || 0;
    const sessionBlocked = Number(message.sessionBlocked) || 0;
    const tabId = sender && sender.tab ? sender.tab.id : undefined;

    if (typeof tabId === 'number') {
      tabSessionCounts.set(tabId, sessionBlocked);
      updateTabBadge(tabId, sessionBlocked).catch(() => {});
    }

    if (delta > 0) {
      chrome.storage.local.get([STORAGE_KEYS.TOTAL_BLOCKED], (res) => {
        const current = Number(res[STORAGE_KEYS.TOTAL_BLOCKED]) || 0;
        chrome.storage.local.set({ [STORAGE_KEYS.TOTAL_BLOCKED]: current + delta });
      });
    }
    sendResponse({ ok: true });
    return;
  }

  if (message.type === 'RESET_ALL_STATS') {
    chrome.storage.local.set({ [STORAGE_KEYS.TOTAL_BLOCKED]: 0 }, () => {
      for (const tabId of tabSessionCounts.keys()) {
        tabSessionCounts.set(tabId, 0);
        updateTabBadge(tabId, 0).catch(() => {});
      }
      sendResponse({ ok: true });
    });
    return true;
  }

  if (message.type === 'GET_TAB_SESSION_COUNT') {
    const tabId = message.tabId;
    const count = typeof tabId === 'number' ? tabSessionCounts.get(tabId) || 0 : 0;
    sendResponse({ sessionBlocked: count });
  }
});
