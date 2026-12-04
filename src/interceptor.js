(function () {
  'use strict';

  const pruner = globalThis.__XAR_PRUNER__;
  try {
    delete globalThis.__XAR_PRUNER__;
  } catch (_err) {
    globalThis.__XAR_PRUNER__ = undefined;
  }
  if (!pruner) return;

  const EVENTS = {
    CONFIG_UPDATE: 'xar:config-update',
    ADS_PRUNED: 'xar:ads-pruned'
  };

  let settings = {
    enabled: true,
    blockTimelineAds: true,
    blockSidebarAds: true,
    blockPromotedAccounts: true,
    pruneApiResponses: true
  };

  let contentBridgeReady = false;
  let queuedPrunedCount = 0;

  function dispatchPrunedEvent(count) {
    try {
      document.dispatchEvent(
        new CustomEvent(EVENTS.ADS_PRUNED, {
          detail: { count, source: 'api' }
        })
      );
    } catch (_err) {
      // Ignore event dispatch errors
    }
  }

  document.addEventListener(EVENTS.CONFIG_UPDATE, (event) => {
    if (event && event.detail && typeof event.detail === 'object') {
      settings = Object.assign({}, settings, event.detail);
    }
    if (!contentBridgeReady) {
      contentBridgeReady = true;
      if (queuedPrunedCount > 0) {
        const pending = queuedPrunedCount;
        queuedPrunedCount = 0;
        dispatchPrunedEvent(pending);
      }
    }
  });

  function reportPruned(count) {
    if (!count || count <= 0) return;
    if (!contentBridgeReady) {
      queuedPrunedCount += count;
      return;
    }
    dispatchPrunedEvent(count);
  }

  function extractRequestUrl(input) {
    if (typeof input === 'string') return input;
    if (input && typeof input.url === 'string') return input.url;
    if (input instanceof URL) return input.href;
    return '';
  }

  // 1. Intercept window.fetch
  const originalFetch = window.fetch;
  if (typeof originalFetch === 'function') {
    window.fetch = async function patchedFetch(input, init) {
      const response = await originalFetch.apply(this, arguments);
      try {
        if (!settings.enabled || !settings.pruneApiResponses) {
          return response;
        }
        const url = extractRequestUrl(input) || response.url || '';
        if (!pruner.isTargetApiUrl(url)) {
          return response;
        }

        const contentType = response.headers ? response.headers.get('content-type') || '' : '';
        if (contentType && !contentType.includes('json') && !contentType.includes('text')) {
          return response;
        }

        const cloned = response.clone();
        const rawText = await cloned.text();
        const result = pruner.pruneJsonText(rawText, settings);
        if (result.removed === 0) {
          return response;
        }

        reportPruned(result.removed);

        const headers = new Headers(response.headers);
        headers.delete('content-length');
        headers.delete('content-encoding');

        const prunedResponse = new Response(result.text, {
          status: response.status,
          statusText: response.statusText,
          headers
        });
        if (response.url) {
          try {
            Object.defineProperty(prunedResponse, 'url', { value: response.url });
          } catch (_err) {
            // Ignore if non-configurable
          }
        }
        return prunedResponse;
      } catch (_err) {
        return response;
      }
    };
  }

  // 2. Intercept XMLHttpRequest
  const XHRProto = window.XMLHttpRequest && window.XMLHttpRequest.prototype;
  if (XHRProto) {
    const origOpen = XHRProto.open;
    const origSend = XHRProto.send;
    const responseTextDesc = Object.getOwnPropertyDescriptor(XHRProto, 'responseText');
    const responseDesc = Object.getOwnPropertyDescriptor(XHRProto, 'response');

    const xhrMeta = new WeakMap();

    XHRProto.open = function patchedOpen(method, url) {
      xhrMeta.set(this, {
        url: typeof url === 'string' ? url : String(url || ''),
        processed: false,
        prunedText: null,
        prunedJson: null
      });
      return origOpen.apply(this, arguments);
    };

    function processXhrIfNeeded(xhr) {
      const meta = xhrMeta.get(xhr);
      if (!meta || meta.processed) return meta;
      if (xhr.readyState !== 4) return meta;
      meta.processed = true;

      if (!settings.enabled || !settings.pruneApiResponses) return meta;
      const targetUrl = xhr.responseURL || meta.url;
      if (!pruner.isTargetApiUrl(targetUrl)) return meta;

      const respType = xhr.responseType;
      if (respType && respType !== 'text' && respType !== 'json') return meta;

      try {
        if (respType === 'json') {
          const rawObj = responseDesc && responseDesc.get ? responseDesc.get.call(xhr) : null;
          if (rawObj && typeof rawObj === 'object') {
            const clonedObj = JSON.parse(JSON.stringify(rawObj));
            const result = pruner.pruneJsonData(clonedObj, settings);
            if (result.removed > 0) {
              meta.prunedJson = result.data;
              reportPruned(result.removed);
            }
          }
        } else {
          const rawText =
            responseTextDesc && responseTextDesc.get ? responseTextDesc.get.call(xhr) : '';
          const result = pruner.pruneJsonText(rawText, settings);
          if (result.removed > 0) {
            meta.prunedText = result.text;
            reportPruned(result.removed);
          }
        }
      } catch (_err) {
        // Fall back safely to unmodified XHR response
      }
      return meta;
    }

    if (responseTextDesc && responseTextDesc.get && responseTextDesc.configurable) {
      Object.defineProperty(XHRProto, 'responseText', {
        configurable: true,
        enumerable: responseTextDesc.enumerable,
        get: function () {
          const meta = processXhrIfNeeded(this);
          if (meta && meta.prunedText !== null) {
            return meta.prunedText;
          }
          return responseTextDesc.get.call(this);
        }
      });
    }

    if (responseDesc && responseDesc.get && responseDesc.configurable) {
      Object.defineProperty(XHRProto, 'response', {
        configurable: true,
        enumerable: responseDesc.enumerable,
        get: function () {
          const meta = processXhrIfNeeded(this);
          if (meta) {
            if (this.responseType === 'json' && meta.prunedJson !== null) {
              return meta.prunedJson;
            }
            if ((!this.responseType || this.responseType === 'text') && meta.prunedText !== null) {
              return meta.prunedText;
            }
          }
          return responseDesc.get.call(this);
        }
      });
    }

    XHRProto.send = function patchedSend() {
      const meta = xhrMeta.get(this);
      if (meta) {
        meta.processed = false;
        meta.prunedText = null;
        meta.prunedJson = null;
      }
      return origSend.apply(this, arguments);
    };
  }

  // 3. Intercept JSON.parse for SSR/prerendered or cached timeline payloads (e.g., /status/ opened in a new tab)
  const originalJsonParse = JSON.parse;
  if (typeof originalJsonParse === 'function') {
    let inJsonParseHook = false;
    JSON.parse = function patchedJsonParse(text) {
      const parsed = originalJsonParse.apply(this, arguments);
      if (inJsonParseHook) return parsed;
      try {
        if (
          !settings.enabled ||
          !settings.pruneApiResponses ||
          !parsed ||
          typeof parsed !== 'object'
        ) {
          return parsed;
        }
        if (typeof text === 'string' && !pruner.mightContainPromotedData(text)) {
          return parsed;
        }
        if (!pruner.looksLikeTimelinePayload(parsed)) {
          return parsed;
        }
        inJsonParseHook = true;
        const result = pruner.pruneJsonData(parsed, settings);
        if (result.removed > 0) {
          reportPruned(result.removed);
          return result.data;
        }
      } catch (_err) {
        // Fall back safely to unmodified parsed JSON
      } finally {
        inJsonParseHook = false;
      }
      return parsed;
    };
  }
})();
