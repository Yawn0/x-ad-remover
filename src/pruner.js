(function (root) {
  'use strict';

  const nativeJsonParse = JSON.parse;

  const TARGET_API_PATTERNS = [
    /(?:\/i\/api)?\/graphql\//i,
    /\/i\/api\/2\//i,
    /api\.(?:x|twitter)\.com\/2\//i,
    /\/i\/api\/1\.1\/timeline\//i,
    /\/i\/api\/1\.1\/guide\.json/i,
    /\/i\/api\/1\.1\/search\//i,
    /\/i\/api\/1\.1\/trends\//i,
    /\/i\/api\/1\.1\/users\/recommendations\.json/i,
    /\/i\/api\/1\.1\/statuses\//i
  ];

  const PROMOTED_ENTRY_ID_RE =
    /^(?:promoted[-_]?tweet|promoted[-_]?trend|promoted[-_]?user|promoted[-_]?carousel|promoted[-_]?spotlight|promoted[-_]|promotion[-_])/i;
  const PROMOTED_SEGMENT_RE = /(?:^|[-_])(?:promoted|promotion)(?:[-_]|$)/i;

  function isTruthyAdMarker(val) {
    if (!val) return false;
    if (typeof val === 'object') return true;
    if (val === true) return true;
    if (typeof val === 'string') return val.length > 0;
    return false;
  }

  function hasAdMetadataField(obj) {
    if (!obj || typeof obj !== 'object') return false;
    return (
      isTruthyAdMarker(obj.promotedMetadata) ||
      isTruthyAdMarker(obj.promoted_metadata) ||
      isTruthyAdMarker(obj.promotion) ||
      isTruthyAdMarker(obj.adMetadata) ||
      isTruthyAdMarker(obj.ad_metadata) ||
      isTruthyAdMarker(obj.ad_metadata_container) ||
      isTruthyAdMarker(obj.promoted_content)
    );
  }

  function isTargetApiUrl(url) {
    if (typeof url !== 'string' || !url) return false;
    return TARGET_API_PATTERNS.some((re) => re.test(url));
  }

  function mightContainPromotedData(text) {
    if (typeof text !== 'string' || !text) return false;
    return (
      text.indexOf('promoted') !== -1 ||
      text.indexOf('Promoted') !== -1 ||
      text.indexOf('promotion') !== -1 ||
      text.indexOf('Promotion') !== -1 ||
      text.indexOf('adMetadata') !== -1 ||
      text.indexOf('ad_metadata') !== -1 ||
      text.indexOf('adDetails') !== -1 ||
      text.indexOf('ad_details') !== -1
    );
  }

  function hasTimelineInstructions(node, depth) {
    if (!node || typeof node !== 'object' || depth > 5) return false;
    if (Array.isArray(node.instructions)) return true;
    if (Array.isArray(node)) return false;
    const keys = Object.keys(node);
    for (let i = 0; i < keys.length; i++) {
      const val = node[keys[i]];
      if (val && typeof val === 'object' && !Array.isArray(val)) {
        if (hasTimelineInstructions(val, depth + 1)) return true;
      }
    }
    return false;
  }

  function looksLikeTimelinePayload(obj) {
    if (!obj || typeof obj !== 'object') return false;
    if (Array.isArray(obj.instructions)) return true;
    if (obj.data && typeof obj.data === 'object') {
      const d = obj.data;
      if (
        d.home ||
        d.home_timeline ||
        d.threaded_conversation_with_injections_v2 ||
        d.search_by_raw_query ||
        d.user ||
        d.immersiveMedia ||
        d.timeline ||
        d.list ||
        d.communityResults ||
        d.explore_page ||
        d.explore
      ) {
        return hasTimelineInstructions(d, 1);
      }
      return hasTimelineInstructions(d, 1);
    }
    if (obj.timeline && typeof obj.timeline === 'object') {
      return hasTimelineInstructions(obj.timeline, 1);
    }
    return false;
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
        if (/promoted|promotion/i.test(injection)) return true;
      }
      if (
        details.promotedDetails ||
        details.promotionDetails ||
        details.adDetails ||
        details.ad_details
      ) {
        return true;
      }
    }
    return false;
  }

  function isPromotedItemContent(itemContent) {
    if (!itemContent || typeof itemContent !== 'object') return false;
    if (hasAdMetadataField(itemContent)) {
      return true;
    }

    // Check direct child objects for nested ad_metadata_container (Nov 2026 X schema: content.content.*.ad_metadata_container)
    const keys = Object.keys(itemContent);
    for (let i = 0; i < keys.length; i++) {
      const child = itemContent[keys[i]];
      if (child && typeof child === 'object' && !Array.isArray(child)) {
        if (isTruthyAdMarker(child.ad_metadata_container)) {
          return true;
        }
      }
    }

    const tweetResult =
      itemContent.tweet_results && itemContent.tweet_results.result
        ? itemContent.tweet_results.result
        : null;
    if (tweetResult && typeof tweetResult === 'object') {
      if (hasAdMetadataField(tweetResult)) {
        return true;
      }
      if (tweetResult.tweet && hasAdMetadataField(tweetResult.tweet)) {
        return true;
      }
    }

    const trendMeta = itemContent.trend_metadata;
    if (trendMeta && hasAdMetadataField(trendMeta)) {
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
      inner && inner.itemContent && typeof inner.itemContent === 'object' ? inner.itemContent : null;
    const innerContent =
      inner && inner.content && typeof inner.content === 'object' ? inner.content : null;

    const isPromoted =
      PROMOTED_ENTRY_ID_RE.test(entryId) ||
      PROMOTED_SEGMENT_RE.test(entryId) ||
      isPromotedItemContent(itemContent) ||
      isPromotedItemContent(innerContent) ||
      hasPromotedClientEvent(inner && inner.clientEventInfo) ||
      hasPromotedClientEvent(moduleItem.clientEventInfo) ||
      hasAdMetadataField(inner) ||
      hasAdMetadataField(moduleItem);

    if (!isPromoted) return null;
    return classifyCategory(entryId, itemContent || innerContent);
  }

  function isPromotedTimelineEntry(entry) {
    if (!entry || typeof entry !== 'object') return null;
    if (isCursorEntry(entry)) return null;

    const entryId = typeof entry.entryId === 'string' ? entry.entryId : '';
    const content = entry.content && typeof entry.content === 'object' ? entry.content : null;
    const itemContent =
      content && content.itemContent && typeof content.itemContent === 'object'
        ? content.itemContent
        : null;
    const innerContent =
      content && content.content && typeof content.content === 'object' ? content.content : null;

    const isPromoted =
      PROMOTED_ENTRY_ID_RE.test(entryId) ||
      isPromotedItemContent(itemContent) ||
      isPromotedItemContent(innerContent) ||
      hasPromotedClientEvent(content && content.clientEventInfo) ||
      hasPromotedClientEvent(entry.clientEventInfo) ||
      hasAdMetadataField(entry) ||
      hasAdMetadataField(content);

    if (!isPromoted) return null;
    return classifyCategory(entryId, itemContent || innerContent);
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

      const moduleContainer =
        entry && typeof entry === 'object' && entry.content
          ? Array.isArray(entry.content.items)
            ? entry.content
            : entry.content.content && Array.isArray(entry.content.content.items)
              ? entry.content.content
              : null
          : null;

      if (moduleContainer) {
        const origItems = moduleContainer.items;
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
          moduleContainer.items = keptItems;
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
        (hasAdMetadataField(item) || item.promoted_trend_id)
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
          hasAdMetadataField(item) &&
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
    if (!mightContainPromotedData(text)) {
      return { text, removed: 0 };
    }

    let parsed;
    try {
      parsed = nativeJsonParse(text);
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
    mightContainPromotedData,
    looksLikeTimelinePayload,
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
