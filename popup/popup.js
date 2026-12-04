(function () {
  'use strict';

  const { DEFAULT_SETTINGS, STORAGE_KEYS, mergeSettings } = globalThis.__XAR_CONFIG__;

  const appEl = document.getElementById('app');
  const statusPill = document.getElementById('statusPill');
  const sessionCountEl = document.getElementById('sessionCount');
  const totalCountEl = document.getElementById('totalCount');
  const resetBtn = document.getElementById('resetBtn');

  const controls = {
    enabled: document.getElementById('toggle-enabled'),
    blockTimelineAds: document.getElementById('toggle-timeline'),
    blockSidebarAds: document.getElementById('toggle-sidebar'),
    blockPromotedAccounts: document.getElementById('toggle-accounts'),
    pruneApiResponses: document.getElementById('toggle-api'),
    showBadge: document.getElementById('toggle-badge')
  };

  let currentSettings = Object.assign({}, DEFAULT_SETTINGS);

  function formatNumber(n) {
    return Number(n || 0).toLocaleString();
  }

  function renderSettings() {
    appEl.setAttribute('data-enabled', String(Boolean(currentSettings.enabled)));
    statusPill.textContent = currentSettings.enabled ? 'Active' : 'Paused';

    for (const [key, input] of Object.entries(controls)) {
      if (input) {
        input.checked = Boolean(currentSettings[key]);
      }
    }
  }

  async function saveSettings(partial) {
    currentSettings = mergeSettings(Object.assign({}, currentSettings, partial));
    renderSettings();
    await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: currentSettings });
  }

  async function loadActiveTabSessionCount() {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab || typeof tab.id !== 'number') {
        sessionCountEl.textContent = '0';
        return;
      }

      chrome.tabs.sendMessage(tab.id, { type: 'GET_SESSION_STATS' }, (resp) => {
        if (!chrome.runtime.lastError && resp && typeof resp.sessionBlocked === 'number') {
          sessionCountEl.textContent = formatNumber(resp.sessionBlocked);
          return;
        }
        // Fallback to background worker's tracked count for this tab
        chrome.runtime.sendMessage(
          { type: 'GET_TAB_SESSION_COUNT', tabId: tab.id },
          (bgResp) => {
            if (!chrome.runtime.lastError && bgResp) {
              sessionCountEl.textContent = formatNumber(bgResp.sessionBlocked);
            } else {
              sessionCountEl.textContent = '0';
            }
          }
        );
      });
    } catch (_err) {
      sessionCountEl.textContent = '0';
    }
  }

  async function init() {
    const stored = await chrome.storage.local.get([
      STORAGE_KEYS.SETTINGS,
      STORAGE_KEYS.TOTAL_BLOCKED
    ]);

    currentSettings = mergeSettings(stored[STORAGE_KEYS.SETTINGS]);
    renderSettings();
    totalCountEl.textContent = formatNumber(stored[STORAGE_KEYS.TOTAL_BLOCKED]);

    await loadActiveTabSessionCount();

    for (const [key, input] of Object.entries(controls)) {
      if (!input) continue;
      input.addEventListener('change', () => {
        saveSettings({ [key]: input.checked });
      });
    }

    resetBtn.addEventListener('click', async () => {
      chrome.runtime.sendMessage({ type: 'RESET_ALL_STATS' }, () => {
        void chrome.runtime.lastError;
      });

      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tab && typeof tab.id === 'number') {
          chrome.tabs.sendMessage(tab.id, { type: 'RESET_SESSION_STATS' }, () => {
            void chrome.runtime.lastError;
          });
        }
      } catch (_err) {
        // Ignore non-X tabs
      }

      sessionCountEl.textContent = '0';
      totalCountEl.textContent = '0';
    });

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;
      if (changes[STORAGE_KEYS.TOTAL_BLOCKED]) {
        totalCountEl.textContent = formatNumber(changes[STORAGE_KEYS.TOTAL_BLOCKED].newValue);
        loadActiveTabSessionCount();
      }
      if (changes[STORAGE_KEYS.SETTINGS]) {
        currentSettings = mergeSettings(changes[STORAGE_KEYS.SETTINGS].newValue);
        renderSettings();
      }
    });
  }

  init();
})();
