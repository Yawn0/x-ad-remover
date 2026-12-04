(function () {
  'use strict';

  const configApi = globalThis.__XAR_CONFIG__;
  const detector = globalThis.__XAR_DOM_DETECTOR__;
  if (!configApi || !detector) return;

  const { DEFAULT_SETTINGS, STORAGE_KEYS, EVENTS, mergeSettings } = configApi;

  const CONTAINER_SELECTOR =
    '[data-testid="cellInnerDiv"], li[data-index], article[data-testid="tweet"], [data-testid="trend"], [data-testid="UserCell"]';

  let settings = Object.assign({}, DEFAULT_SETTINGS);
  let sessionBlocked = 0;
  let pendingPersistCount = 0;
  let persistTimer = null;
  let scanScheduled = false;
  let dirtyNodes = new Set();
  let fullScanNeeded = true;

  // Maps DOM element -> signature of currently hidden ad (prevents double-counting & handles DOM recycling)
  const hiddenSignatures = new WeakMap();

  function applyHtmlAttributes() {
    const root = document.documentElement;
    if (!root) return;
    root.setAttribute('data-xar-enabled', String(Boolean(settings.enabled)));
    root.setAttribute('data-xar-timeline', String(Boolean(settings.blockTimelineAds)));
    root.setAttribute('data-xar-sidebar', String(Boolean(settings.blockSidebarAds)));
    root.setAttribute('data-xar-accounts', String(Boolean(settings.blockPromotedAccounts)));
  }

  function pushConfigToMainWorld() {
    try {
      document.dispatchEvent(
        new CustomEvent(EVENTS.CONFIG_UPDATE, {
          detail: {
            enabled: settings.enabled,
            blockTimelineAds: settings.blockTimelineAds,
            blockSidebarAds: settings.blockSidebarAds,
            blockPromotedAccounts: settings.blockPromotedAccounts,
            pruneApiResponses: settings.pruneApiResponses
          }
        })
      );
    } catch (_err) {
      // Ignore dispatch issues
    }
  }

  function isCategoryEnabled(category) {
    if (!settings.enabled) return false;
    if (category === 'timeline') return settings.blockTimelineAds;
    if (category === 'sidebar') return settings.blockSidebarAds;
    if (category === 'account') return settings.blockPromotedAccounts;
    return false;
  }

  function recordBlocked(count) {
    if (!count || count <= 0) return;
    sessionBlocked += count;
    pendingPersistCount += count;

    if (!persistTimer) {
      persistTimer = setTimeout(flushBlockedCount, 400);
    }
  }

  function flushBlockedCount() {
    persistTimer = null;
    const delta = pendingPersistCount;
    pendingPersistCount = 0;
    if (delta <= 0) return;

    try {
      chrome.runtime.sendMessage(
        {
          type: 'INCREMENT_BLOCKED',
          delta,
          sessionBlocked
        },
        () => {
          // Consume lastError silently if service worker was waking up
          void chrome.runtime.lastError;
        }
      );
    } catch (_err) {
      // Extension context may have been invalidated after reload
    }
  }

  function evaluateContainer(container) {
    if (!container || container.nodeType !== Node.ELEMENT_NODE) return;

    // Avoid marking both an inner element AND its enclosing feed cell
    const testId = container.getAttribute('data-testid');
    if (
      container.tagName === 'ARTICLE' &&
      container.parentElement &&
      container.parentElement.closest('[data-testid="cellInnerDiv"], li[data-index]')
    ) {
      return;
    }
    if (
      (testId === 'trend' || testId === 'UserCell') &&
      container.parentElement &&
      container.parentElement.closest('[data-testid="cellInnerDiv"]')
    ) {
      return;
    }

    if (!settings.enabled) {
      if (container.hasAttribute('data-xar-hidden')) {
        container.removeAttribute('data-xar-hidden');
        hiddenSignatures.delete(container);
      }
      return;
    }

    const category = detector.detectContainerAdCategory(container);
    if (category && isCategoryEnabled(category)) {
      const sig = detector.getElementSignature(container);
      const prevSig = hiddenSignatures.get(container);
      container.setAttribute('data-xar-hidden', category);
      if (prevSig === undefined || (sig && prevSig !== sig)) {
        hiddenSignatures.set(container, sig);
        recordBlocked(1);
      }
    } else if (container.hasAttribute('data-xar-hidden')) {
      // Recycled virtualized node now holds organic content (or category was disabled)
      container.removeAttribute('data-xar-hidden');
      hiddenSignatures.delete(container);
    }
  }

  function collectCandidateContainers(rootNode, targetSet) {
    if (!rootNode || rootNode.nodeType !== Node.ELEMENT_NODE) return;

    if (typeof rootNode.matches === 'function' && rootNode.matches(CONTAINER_SELECTOR)) {
      targetSet.add(rootNode);
    } else if (typeof rootNode.closest === 'function') {
      const ancestor = rootNode.closest(CONTAINER_SELECTOR);
      if (ancestor) {
        targetSet.add(ancestor);
      }
    }

    if (typeof rootNode.querySelectorAll === 'function') {
      const nested = rootNode.querySelectorAll(CONTAINER_SELECTOR);
      for (let i = 0; i < nested.length; i++) {
        targetSet.add(nested[i]);
      }
    }
  }

  function runScan() {
    scanScheduled = false;
    const candidates = new Set();

    if (fullScanNeeded) {
      fullScanNeeded = false;
      dirtyNodes.clear();
      const all = document.querySelectorAll(CONTAINER_SELECTOR);
      for (let i = 0; i < all.length; i++) {
        candidates.add(all[i]);
      }
    } else {
      dirtyNodes.forEach((node) => {
        if (node.isConnected) {
          collectCandidateContainers(node, candidates);
        }
      });
      dirtyNodes.clear();
    }

    candidates.forEach(evaluateContainer);
  }

  function scheduleScan(node) {
    if (node) {
      dirtyNodes.add(node);
    } else {
      fullScanNeeded = true;
    }
    if (scanScheduled) return;
    scanScheduled = true;
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(runScan);
    } else {
      setTimeout(runScan, 16);
    }
  }

  // Listen for API-level ad prunes from MAIN-world interceptor.js
  document.addEventListener(EVENTS.ADS_PRUNED, (event) => {
    const count = event && event.detail && Number(event.detail.count);
    if (count > 0) {
      recordBlocked(count);
    }
  });

  // Apply defaults immediately at document_start to prevent flash of ads
  applyHtmlAttributes();
  pushConfigToMainWorld();

  // Load saved settings from chrome.storage.local
  try {
    chrome.storage.local.get([STORAGE_KEYS.SETTINGS], (result) => {
      if (chrome.runtime.lastError) return;
      settings = mergeSettings(result && result[STORAGE_KEYS.SETTINGS]);
      applyHtmlAttributes();
      pushConfigToMainWorld();
      scheduleScan(null);
    });
  } catch (_err) {
    // Ignore if unavailable
  }

  // React to live settings updates from the popup
  try {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;
      if (changes[STORAGE_KEYS.SETTINGS]) {
        settings = mergeSettings(changes[STORAGE_KEYS.SETTINGS].newValue);
        applyHtmlAttributes();
        pushConfigToMainWorld();
        scheduleScan(null);
      }
    });
  } catch (_err) {
    // Ignore
  }

  // Respond to popup queries for this tab's live session stats
  try {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || typeof message !== 'object') return;
      if (message.type === 'GET_SESSION_STATS') {
        sendResponse({ sessionBlocked });
      } else if (message.type === 'RESET_SESSION_STATS') {
        sessionBlocked = 0;
        sendResponse({ sessionBlocked: 0 });
      }
    });
  } catch (_err) {
    // Ignore
  }

  // Observe DOM mutations as soon as root exists
  function startObserver() {
    const target = document.body || document.documentElement;
    if (!target) return;

    const observer = new MutationObserver((mutations) => {
      if (fullScanNeeded) return;
      for (let i = 0; i < mutations.length; i++) {
        const m = mutations[i];
        if (m.type === 'childList') {
          if (m.addedNodes.length > 0) {
            for (let j = 0; j < m.addedNodes.length; j++) {
              const added = m.addedNodes[j];
              if (added.nodeType === Node.ELEMENT_NODE) {
                scheduleScan(added);
              }
            }
          }
          if (m.target && m.target.nodeType === Node.ELEMENT_NODE) {
            scheduleScan(m.target);
          }
        } else if (m.type === 'characterData') {
          const parent = m.target && m.target.parentElement;
          if (parent && parent.nodeType === Node.ELEMENT_NODE) {
            scheduleScan(parent);
          }
        }
      }
    });

    observer.observe(target, {
      childList: true,
      subtree: true,
      characterData: true
    });

    scheduleScan(null);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startObserver, { once: true });
  } else {
    startObserver();
  }
})();
