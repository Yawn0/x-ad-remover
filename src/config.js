(function (root) {
  'use strict';

  const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    blockTimelineAds: true,
    blockSidebarAds: true,
    blockPromotedAccounts: true,
    pruneApiResponses: true,
    showBadge: true
  });

  const STORAGE_KEYS = Object.freeze({
    SETTINGS: 'xar_settings',
    TOTAL_BLOCKED: 'xar_total_blocked'
  });

  const EVENTS = Object.freeze({
    CONFIG_UPDATE: 'xar:config-update',
    ADS_PRUNED: 'xar:ads-pruned'
  });

  function mergeSettings(raw) {
    if (!raw || typeof raw !== 'object') {
      return Object.assign({}, DEFAULT_SETTINGS);
    }
    const merged = Object.assign({}, DEFAULT_SETTINGS);
    for (const key of Object.keys(DEFAULT_SETTINGS)) {
      if (typeof raw[key] === 'boolean') {
        merged[key] = raw[key];
      }
    }
    return merged;
  }

  const api = {
    DEFAULT_SETTINGS,
    STORAGE_KEYS,
    EVENTS,
    mergeSettings
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.__XAR_CONFIG__ = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
