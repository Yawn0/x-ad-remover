(function (root) {
  'use strict';

  const EXACT_AD_LABELS = new Set([
    'ad',
    'promoted',
    'sponsored',
    'boosted',
    'anuncio',
    'publicidad',
    'patrocinado',
    'promocionado',
    'gesponsert',
    'anzeige',
    'werbung',
    'sponsorisé',
    'publicité',
    'sponsorizzato',
    'promovido',
    'anúncio',
    'promowane',
    'reklama',
    'реклама',
    'reklam',
    'gesponsord',
    'annons',
    'annonce',
    'mainos',
    'プロモーション',
    'プロモ',
    '広告',
    '广告',
    '廣告',
    '광고',
    'إعلان',
    'مُروَّج',
    'विज्ञापन',
    'โฆษณา',
    'quảng cáo',
    'bersponsor',
    'dipromosikan'
  ]);

  const PREFIX_AD_LABEL_RE =
    /^(?:ad\s+from|promoted\s+by|promoted\s+in|sponsored\s+by|boosted\s+by|anuncio\s+de|promocionado\s+por|gesponsert\s+von|sponsorisé\s+par|promovido\s+por)\b/i;

  const AD_SVG_PATH_PREFIXES = [
    'M19.498 3h-15c-1.381 0-2.5 1.12-2.5 2.5v13', // Classic X promoted badge icon
    'M21 5.61a10 10 0 0 1-3 7.14v4a4' // Late-2026 boosted post icon
  ];

  const IGNORED_CONTENT_SELECTOR =
    '[data-testid="tweetText"], [data-testid="User-Name"], [data-testid="card.wrapper"], [data-testid="quoteTweet"], [role="blockquote"]';

  function normalizeText(text) {
    if (typeof text !== 'string') return '';
    return text.replace(/\s+/g, ' ').trim();
  }

  function isAdLabelText(text) {
    const normalized = normalizeText(text);
    if (!normalized || normalized.length > 60) return false;
    if (EXACT_AD_LABELS.has(normalized.toLowerCase())) return true;
    return PREFIX_AD_LABEL_RE.test(normalized);
  }

  function isInsideIgnoredContent(el, boundaryEl) {
    if (!el || typeof el.closest !== 'function') return false;
    const match = el.closest(IGNORED_CONTENT_SELECTOR);
    if (!match) return false;
    if (boundaryEl && boundaryEl.contains && !boundaryEl.contains(match)) {
      return false;
    }
    return true;
  }

  function hasAdSvgIcon(container, ignoreTweetContent) {
    if (!container || typeof container.querySelectorAll !== 'function') return false;
    const paths = container.querySelectorAll('svg path[d]');
    for (let i = 0; i < paths.length; i++) {
      const path = paths[i];
      if (ignoreTweetContent && isInsideIgnoredContent(path, container)) {
        continue;
      }
      const d = path.getAttribute('d') || '';
      for (let j = 0; j < AD_SVG_PATH_PREFIXES.length; j++) {
        if (d.startsWith(AD_SVG_PATH_PREFIXES[j])) {
          return true;
        }
      }
    }
    return false;
  }

  function hasAdBadgeLabel(container, ignoreTweetContent) {
    if (!container || typeof container.querySelectorAll !== 'function') return false;
    const candidates = container.querySelectorAll('span, a, div[dir="ltr"], div[dir="auto"]');
    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      // Only inspect leaf-ish text nodes so we don't concatenate an entire tweet
      if (el.children && el.children.length > 1) continue;
      if (ignoreTweetContent && isInsideIgnoredContent(el, container)) {
        continue;
      }
      const text = el.textContent || '';
      if (isAdLabelText(text)) {
        return true;
      }
    }
    return false;
  }

  function isPlacementTrackingAd(el) {
    if (!el || typeof el.getAttribute !== 'function') return false;
    if (el.getAttribute('data-testid') !== 'placementTracking') return false;
    // Video players inside organic tweets also use placementTracking — skip anything inside an article.
    if (typeof el.closest === 'function' && el.closest('article')) {
      return false;
    }
    if (typeof el.querySelector === 'function') {
      return Boolean(el.querySelector('article, [data-testid="tweet"]'));
    }
    return false;
  }

  function isAdArticle(article) {
    if (!article || typeof article.querySelector !== 'function') return false;

    // 1. Wrapped in an outer placementTracking div (classic X layout)
    if (typeof article.closest === 'function') {
      const pt = article.closest('[data-testid="placementTracking"]');
      if (pt && isPlacementTrackingAd(pt)) {
        return true;
      }
    }

    // 2. Promoted / Boosted SVG icon outside tweet body
    if (hasAdSvgIcon(article, true)) {
      return true;
    }

    // 3. Explicit "Ad", "Promoted", "Boosted", or localized badge outside tweet body / username / cards
    if (hasAdBadgeLabel(article, true)) {
      return true;
    }

    return false;
  }

  function isPromotedTrend(trendEl) {
    if (!trendEl || typeof trendEl.querySelectorAll !== 'function') return false;
    if (hasAdSvgIcon(trendEl, false)) return true;
    if (hasAdBadgeLabel(trendEl, false)) return true;
    return false;
  }

  function isPromotedUserCell(userCellEl) {
    if (!userCellEl || typeof userCellEl.querySelectorAll !== 'function') return false;
    if (hasAdSvgIcon(userCellEl, false)) return true;
    if (hasAdBadgeLabel(userCellEl, false)) return true;
    return false;
  }

  /**
   * Evaluates a single candidate container and returns the ad category ('timeline', 'sidebar', 'account')
   * or null if the container is organic content.
   */
  function detectContainerAdCategory(container) {
    if (!container || typeof container.getAttribute !== 'function') return null;

    const testId = container.getAttribute('data-testid') || '';

    // 1. Direct sidebar trend element
    if (testId === 'trend') {
      return isPromotedTrend(container) ? 'sidebar' : null;
    }

    // 2. Direct promoted UserCell ("Who to follow" / search / recommendations)
    if (testId === 'UserCell') {
      return isPromotedUserCell(container) ? 'account' : null;
    }

    // 3. Direct standalone article (e.g. expanded media right-hand column)
    if (container.tagName === 'ARTICLE') {
      return isAdArticle(container) ? 'timeline' : null;
    }

    // 4. Timeline / Feed wrapper: classic [data-testid="cellInnerDiv"] or late-2026 li[data-index]
    const article =
      typeof container.querySelector === 'function'
        ? container.querySelector('article[data-testid="tweet"], article')
        : null;
    if (article) {
      // Check placementTracking wrapper inside this cell
      const pt = container.querySelector('[data-testid="placementTracking"]');
      if (pt && isPlacementTrackingAd(pt)) {
        return 'timeline';
      }
      if (isAdArticle(article)) {
        return 'timeline';
      }
      return null;
    }

    // 4. Cell wrapping a trend or user cell
    const trend =
      typeof container.querySelector === 'function'
        ? container.querySelector('[data-testid="trend"]')
        : null;
    if (trend && isPromotedTrend(trend)) {
      return 'sidebar';
    }

    const userCell =
      typeof container.querySelector === 'function'
        ? container.querySelector('[data-testid="UserCell"]')
        : null;
    if (userCell && isPromotedUserCell(userCell)) {
      return 'account';
    }

    return null;
  }

  function getElementSignature(el) {
    if (!el) return '';
    const text = normalizeText(el.textContent || '');
    return text.slice(0, 120);
  }

  const api = {
    EXACT_AD_LABELS,
    isAdLabelText,
    isPlacementTrackingAd,
    isAdArticle,
    isPromotedTrend,
    isPromotedUserCell,
    detectContainerAdCategory,
    getElementSignature
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.__XAR_DOM_DETECTOR__ = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
