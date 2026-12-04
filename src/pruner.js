(function (root) {
  'use strict';

  const TARGET_API_PATTERNS = [
    /\/i\/api\/graphql\//i,
    /\/i\/api\/2\//i,
    /\/i\/api\/1\.1\/timeline\//i,
    /\/i\/api\/1\.1\/guide\.json/i,
    /\/i\/api\/1\.1\/search\//i,
    /\/i\/api\/1\.1\/trends\//i,
    /\/i\/api\/1\.1\/users\/recommendations\.json/i,
    /\/i\/api\/1\.1\/statuses\//i
  ];

  const PROMOTED_ENTRY_ID_RE =
    /^(?:promoted[-_]?tweet|promoted[-_]?trend|promoted[-_]?user|promoted[-_]?carousel|promoted[-_]?spotlight|promoted[-_])/i;
  const PROMOTED_SEGMENT_RE = /(?:^|[-_])promoted(?:[-_]|$)/i;

  function isTargetApiUrl(url) {
    if (typeof url !== 'string' || !url) return false;
    return TARGET_API_PATTERNS.some((re) => re.test(url));
  }

  function isCursorEntry(entry) {
    if (!entry || typeof entry !== 'object') return false;
    const id = typeof entry.entryId === 'string' ? entry.entryId : '';
    if (id.startsWith('cursor-')) return true;
    const content = entry.content;
    if (content && typeof content === 'object') {
      const type = content.entryType || content.__typename || '';
      if (type === 'TimelineTimelineCursor') return true;
      if (content.cursorType) return true;
    }
    return false;
  }

  function hasPromotedClientEvent(clientEventInfo) {
    if (!clientEventInfo || typeof clientEventInfo !== 'object') return false;
    const component = typeof clientEventInfo.component === 'string' ? clientEventInfo.component : '';
    if (PROMOTED_SEGMENT_RE.test(component)) return true;

    const element = typeof clientEventInfo.element === 'string' ? clientEventInfo.element : '';
    if (PROMOTED_SEGMENT_RE.test(element)) return true;

    const details = clientEventInfo.details;
    if (details && typeof details === 'object') {
      const tlDetails = details.timelinesDetails;
      if (tlDetails && typeof tlDetails === 'object') {
        const injection = typeof tlDetails.injectionType === 'string' ? tlDetails.injectionType : '';
        if (/promoted/i.test(injection)) return true;
      }
      if (details.promotedDetails || details.adDetails) return true;
    }
    return false;
  }

  function isPromotedItemContent(itemContent) {
    if (!itemContent || typeof itemContent !== 'object') return false;
    if (itemContent.promotedMetadata && typeof itemContent.promotedMetadata === 'object') {
      return true;
    }
    if (itemContent.adMetadata && typeof itemContent.adMetadata === 'object') {
      return true;
    }
    if (itemContent.promoted_content && typeof itemContent.promoted_content === 'object') {
      return true;
    }

    const tweetResult =
      itemContent.tweet_results && itemContent.tweet_results.result
        ? itemContent.tweet_results.result
        : null;
    if (tweetResult && typeof tweetResult === 'object') {
      if (tweetResult.promotedMetadata && typeof tweetResult.promotedMetadata === 'object') {
        return true;
      }
      if (
        tweetResult.tweet &&
        tweetResult.tweet.promotedMetadata &&
        typeof tweetResult.tweet.promotedMetadata === 'object'
      ) {
        return true;
      }
    }

    const trendMeta = itemContent.trend_metadata;
    if (trendMeta && typeof trendMeta === 'object' && trendMeta.promotedMetadata) {
      return true;
    }

    if (hasPromotedClientEvent(itemContent.clientEventInfo)) {
      return true;
    }

    return false;
  }

  function classifyCategory(entryId, itemContent) {
    const id = typeof entryId === 'string' ? entryId.toLowerCase() : '';
    const itemType =
      itemContent && typeof itemContent === 'object'
        ? String(itemContent.itemType || itemContent.__typename || '').toLowerCase()
        : '';

    if (itemType.includes('trend') || id.includes('trend')) {
      return 'sidebar';
    }
    if (itemType.includes('user') || id.includes('who-to-follow') || id.includes('promoted-user')) {
      return 'account';
    }
    return 'timeline';
  }

  function isCategoryAllowed(category, settings) {
    if (!settings) return true;
    if (settings.enabled === false || settings.pruneApiResponses === false) return false;
    if (category === 'sidebar') return settings.blockSidebarAds !== false;
    if (category === 'account') return settings.blockPromotedAccounts !== false;
    return settings.blockTimelineAds !== false;
  }

  function isPromotedModuleItem(moduleItem) {
    if (!moduleItem || typeof moduleItem !== 'object') return null;

    const entryId = typeof moduleItem.entryId === 'string' ? moduleItem.entryId : '';
    const inner = moduleItem.item && typeof moduleItem.item === 'object' ? moduleItem.item : moduleItem;
    const itemContent =
      inner && typeof inner.itemContent === 'object' ? inner.itemContent : null;

    const isPromoted =
      PROMOTED_ENTRY_ID_RE.test(entryId) ||
      PROMOTED_SEGMENT_RE.test(entryId) ||
      isPromotedItemContent(itemContent) ||
      hasPromotedClientEvent(inner && inner.clientEventInfo) ||
      hasPromotedClientEvent(moduleItem.clientEventInfo) ||
      Boolean(inner && inner.promotedMetadata);

    if (!isPromoted) return null;
    return classifyCategory(entryId, itemContent);
  }

  function isPromotedTimelineEntry(entry) {
    if (!entry || typeof entry !== 'object') return null;
    if (isCursorEntry(entry)) return null;

    const entryId = typeof entry.entryId === 'string' ? entry.entryId : '';
    const content = entry.content && typeof entry.content === 'object' ? entry.content : null;
    const itemContent =
      content && typeof content.itemContent === 'object' ? content.itemContent : null;

    const isPromoted =
      PROMOTED_ENTRY_ID_RE.test(entryId) ||
      isPromotedItemContent(itemContent) ||
      hasPromotedClientEvent(content && content.clientEventInfo) ||
      hasPromotedClientEvent(entry.clientEventInfo) ||
      Boolean(entry.promotedMetadata) ||
      Boolean(content && content.promotedMetadata);

    if (!isPromoted) return null;
    return classifyCategory(entryId, itemContent);
  }

  function pruneEntriesArray(entries, settings, stats) {
    const out = [];
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const directCategory = isPromotedTimelineEntry(entry);
      if (directCategory && isCategoryAllowed(directCategory, settings)) {
        stats.removed += 1;
        continue;
      }

      if (
        entry &&
        typeof entry === 'object' &&
        entry.content &&
        Array.isArray(entry.content.items)
      ) {
        const origItems = entry.content.items;
        const keptItems = [];
        let removedFromModule = 0;
        for (let j = 0; j < origItems.length; j++) {
          const modItem = origItems[j];
          const modCat = isPromotedModuleItem(modItem);
          if (modCat && isCategoryAllowed(modCat, settings)) {
            removedFromModule += 1;
            stats.removed += 1;
          } else {
            keptItems.push(modItem);
          }
        }
        if (removedFromModule > 0) {
          if (keptItems.length === 0 && origItems.length > 0) {
            // Every item in this module was an ad — drop the now-empty module.
            continue;
          }
          entry.content.items = keptItems;
        }
      }

      out.push(entry);
    }
    return out;
  }

  function pruneModuleItemsArray(moduleItems, settings, stats) {
    const out = [];
    for (let i = 0; i < moduleItems.length; i++) {
      const item = moduleItems[i];
      const cat = isPromotedModuleItem(item);
      if (cat && isCategoryAllowed(cat, settings)) {
        stats.removed += 1;
        continue;
      }
      out.push(item);
    }
    return out;
  }

  function pruneTrendsArray(trends, settings, stats) {
    if (!isCategoryAllowed('sidebar', settings)) return trends;
    const out = [];
    for (let i = 0; i < trends.length; i++) {
      const item = trends[i];
      if (
        item &&
        typeof item === 'object' &&
        (item.promoted_content || item.promotedMetadata || item.promoted_trend_id)
      ) {
        stats.removed += 1;
        continue;
      }
      out.push(item);
    }
    return out;
  }

  function walkAndPrune(node, settings, stats, depth) {
    if (!node || typeof node !== 'object' || depth > 40) return;

    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        walkAndPrune(node[i], settings, stats, depth + 1);
      }
      return;
    }

    // Handle URT instructions arrays (TimelineAddEntries, TimelineAddToModule, TimelineReplaceEntry)
    if (Array.isArray(node.instructions)) {
      const keptInstructions = [];
      for (let i = 0; i < node.instructions.length; i++) {
        const instr = node.instructions[i];
        if (!instr || typeof instr !== 'object') {
          keptInstructions.push(instr);
          continue;
        }

        if (Array.isArray(instr.entries)) {
          instr.entries = pruneEntriesArray(instr.entries, settings, stats);
        }

        if (Array.isArray(instr.moduleItems)) {
          instr.moduleItems = pruneModuleItemsArray(instr.moduleItems, settings, stats);
        }

        if (instr.entry && typeof instr.entry === 'object') {
          const cat = isPromotedTimelineEntry(instr.entry);
          if (cat && isCategoryAllowed(cat, settings)) {
            stats.removed += 1;
            continue;
          }
        }

        keptInstructions.push(instr);
      }
      node.instructions = keptInstructions;
    }

    // Handle standalone entries arrays outside instructions (e.g., nested URT payloads)
    if (Array.isArray(node.entries) && !Array.isArray(node.instructions)) {
      node.entries = pruneEntriesArray(node.entries, settings, stats);
    }

    // Handle REST / GraphQL trends lists
    if (Array.isArray(node.trends)) {
      node.trends = pruneTrendsArray(node.trends, settings, stats);
    }

    // Recurse into child objects
    const keys = Object.keys(node);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      if (key === 'entries' || key === 'moduleItems') continue;
      const val = node[key];
      if (val && typeof val === 'object') {
        walkAndPrune(val, settings, stats, depth + 1);
      }
    }
  }

  function pruneJsonData(data, settings) {
    const stats = { removed: 0 };
    if (!data || typeof data !== 'object') {
      return { data, removed: 0 };
    }
    if (settings && (settings.enabled === false || settings.pruneApiResponses === false)) {
      return { data, removed: 0 };
    }

    // Handle top-level array responses such as /1.1/users/recommendations.json or /1.1/trends/place.json
    if (Array.isArray(data)) {
      const filtered = [];
      for (let i = 0; i < data.length; i++) {
        const item = data[i];
        if (
          item &&
          typeof item === 'object' &&
          (item.promoted_content || item.promotedMetadata) &&
          isCategoryAllowed('account', settings)
        ) {
          stats.removed += 1;
          continue;
        }
        walkAndPrune(item, settings, stats, 1);
        filtered.push(item);
      }
      return { data: filtered, removed: stats.removed };
    }

    walkAndPrune(data, settings, stats, 0);
    return { data, removed: stats.removed };
  }

  function pruneJsonText(text, settings) {
    if (typeof text !== 'string' || !text) {
      return { text, removed: 0 };
    }
    // Fast pre-check: avoid JSON.parse overhead when payload cannot contain promoted metadata
    if (
      text.indexOf('promoted') === -1 &&
      text.indexOf('Promoted') === -1 &&
      text.indexOf('adMetadata') === -1 &&
      text.indexOf('adDetails') === -1
    ) {
      return { text, removed: 0 };
    }

    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (_err) {
      return { text, removed: 0 };
    }

    const result = pruneJsonData(parsed, settings);
    if (result.removed === 0) {
      return { text, removed: 0 };
    }

    try {
      return {
        text: JSON.stringify(result.data),
        removed: result.removed
      };
    } catch (_err) {
      return { text, removed: 0 };
    }
  }

  const api = {
    isTargetApiUrl,
    isCursorEntry,
    isPromotedTimelineEntry,
    isPromotedModuleItem,
    pruneJsonData,
    pruneJsonText
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.__XAR_PRUNER__ = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
