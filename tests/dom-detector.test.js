const test = require('node:test');
const assert = require('node:assert/strict');
const detector = require('../src/dom-detector.js');

/**
 * Minimal DOM element stub supporting tagName, attributes, textContent, children,
 * parentElement, contains, matches, closest, querySelector, and querySelectorAll.
 */
class MockElement {
  constructor(tag, attrs = {}, children = [], text = '') {
    this.tagName = tag.toUpperCase();
    this.attrs = Object.assign({}, attrs);
    this.children = [];
    this.parentElement = null;
    this._ownText = text;
    for (const child of children) {
      this.appendChild(child);
    }
  }

  appendChild(child) {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
  }

  get textContent() {
    if (this.children.length === 0) return this._ownText;
    return this._ownText + this.children.map((c) => c.textContent).join('');
  }

  contains(other) {
    let cur = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  matchesSingle(sel) {
    const s = sel.trim();
    if (!s) return false;

    // Descendant chain: e.g. "svg path[d]"
    if (s.includes(' ')) {
      const parts = s.split(/\s+/);
      const last = parts[parts.length - 1];
      if (!this.matchesSingle(last)) return false;
      let ancestor = this.parentElement;
      for (let i = parts.length - 2; i >= 0; i--) {
        while (ancestor && !ancestor.matchesSingle(parts[i])) {
          ancestor = ancestor.parentElement;
        }
        if (!ancestor) return false;
        ancestor = ancestor.parentElement;
      }
      return true;
    }

    // Parse optional tag + attribute selectors like div[data-testid="tweet"] or path[d]
    const tagMatch = s.match(/^([a-zA-Z0-9-]+)/);
    if (tagMatch && this.tagName !== tagMatch[1].toUpperCase()) {
      return false;
    }

    const attrRe = /\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]/g;
    let m;
    while ((m = attrRe.exec(s)) !== null) {
      const attrName = m[1];
      const expected = m[2];
      const actual = this.getAttribute(attrName);
      if (actual === null) return false;
      if (expected !== undefined && actual !== expected) return false;
    }

    return true;
  }

  matches(selectorList) {
    return selectorList.split(',').some((s) => this.matchesSingle(s));
  }

  closest(selectorList) {
    let cur = this;
    while (cur) {
      if (cur.matches(selectorList)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  querySelectorAll(selectorList) {
    const out = [];
    const visit = (node) => {
      for (const child of node.children) {
        if (child.matches(selectorList)) {
          out.push(child);
        }
        visit(child);
      }
    };
    visit(this);
    return out;
  }

  querySelector(selectorList) {
    return this.querySelectorAll(selectorList)[0] || null;
  }
}

function el(tag, attrs, children, text) {
  return new MockElement(tag, attrs, children, text);
}

test('isAdLabelText matches exact English and localized ad labels but rejects organic sentences', () => {
  assert.equal(detector.isAdLabelText('Ad'), true);
  assert.equal(detector.isAdLabelText('  Promoted  '), true);
  assert.equal(detector.isAdLabelText('Boosted'), true);
  assert.equal(detector.isAdLabelText('Anuncio'), true);
  assert.equal(detector.isAdLabelText('Gesponsert'), true);
  assert.equal(detector.isAdLabelText('プロモーション'), true);
  assert.equal(detector.isAdLabelText('Ad from Acme Corp'), true);
  assert.equal(detector.isAdLabelText('Promoted by Example'), true);

  assert.equal(detector.isAdLabelText('Adding a new feature today'), false);
  assert.equal(detector.isAdLabelText('I got promoted at work!'), false);
  assert.equal(detector.isAdLabelText(''), false);
});

test('detects classic placementTracking promoted tweet wrapper', () => {
  const cell = el('div', { 'data-testid': 'cellInnerDiv' }, [
    el('div', {}, [
      el('div', { 'data-testid': 'placementTracking' }, [
        el('article', { 'data-testid': 'tweet' }, [
          el('div', { 'data-testid': 'tweetText' }, [], 'Check out our product')
        ])
      ])
    ])
  ]);

  assert.equal(detector.detectContainerAdCategory(cell), 'timeline');
});

test('does NOT false-positive on organic video tweet using placementTracking inside article', () => {
  const cell = el('div', { 'data-testid': 'cellInnerDiv' }, [
    el('article', { 'data-testid': 'tweet' }, [
      el('div', { 'data-testid': 'User-Name' }, [el('span', {}, [], 'Normal User')]),
      el('div', { 'data-testid': 'tweetText' }, [el('span', {}, [], 'Cool video!')]),
      el('div', { 'data-testid': 'placementTracking' }, [
        el('div', { 'data-testid': 'videoPlayer' }, [])
      ])
    ])
  ]);

  assert.equal(detector.detectContainerAdCategory(cell), null);
});

test('does NOT false-positive when organic tweet body or username literally says "Ad" or "Promoted"', () => {
  const cell = el('div', { 'data-testid': 'cellInnerDiv' }, [
    el('article', { 'data-testid': 'tweet' }, [
      el('div', { 'data-testid': 'User-Name' }, [el('span', {}, [], 'Ad')]),
      el('div', { 'data-testid': 'tweetText' }, [el('span', {}, [], 'Promoted')]),
      el('div', { 'data-testid': 'card.wrapper' }, [el('span', {}, [], 'Sponsored')])
    ])
  ]);

  assert.equal(detector.detectContainerAdCategory(cell), null);
});

test('detects late-2026 TanStack li[data-index] ads by badge text and boosted SVG icon', () => {
  const adLi = el('li', { 'data-index': '4' }, [
    el('div', {}, [
      el('article', {}, [
        el('div', {}, [
          el('div', { 'data-testid': 'User-Name' }, [el('span', {}, [], 'BrandX')]),
          el('a', {}, [el('span', {}, [], 'Ad')])
        ]),
        el('div', { 'data-testid': 'tweetText' }, [el('span', {}, [], 'Limited time offer')])
      ])
    ])
  ]);
  assert.equal(detector.detectContainerAdCategory(adLi), 'timeline');

  const boostedLi = el('li', { 'data-index': '7' }, [
    el('div', {}, [
      el('article', {}, [
        el('svg', {}, [el('path', { d: 'M21 5.61a10 10 0 0 1-3 7.14v4a4 4 0 0 1-4 4' })]),
        el('div', { 'data-testid': 'tweetText' }, [el('span', {}, [], 'Boosted post')])
      ])
    ])
  ]);
  assert.equal(detector.detectContainerAdCategory(boostedLi), 'timeline');
});

test('detects promoted sidebar trends and promoted Who to follow UserCells', () => {
  const promotedTrend = el('div', { 'data-testid': 'trend' }, [
    el('span', {}, [], '#MegaSale'),
    el('span', {}, [], 'Promoted by MegaStore')
  ]);
  const organicTrend = el('div', { 'data-testid': 'trend' }, [
    el('span', {}, [], 'Technology · Trending'),
    el('span', {}, [], '#JavaScript')
  ]);

  assert.equal(detector.detectContainerAdCategory(promotedTrend), 'sidebar');
  assert.equal(detector.detectContainerAdCategory(organicTrend), null);

  const promotedAccount = el('div', { 'data-testid': 'UserCell' }, [
    el('span', {}, [], '@SponsorBrand'),
    el('span', {}, [], 'Promoted')
  ]);
  const organicAccount = el('div', { 'data-testid': 'UserCell' }, [
    el('span', {}, [], '@OpenSourceDev'),
    el('span', {}, [], 'Follows you')
  ]);

  assert.equal(detector.detectContainerAdCategory(promotedAccount), 'account');
  assert.equal(detector.detectContainerAdCategory(organicAccount), null);
});

test('detects standalone ad article outside cellInnerDiv/li[data-index]', () => {
  const standaloneAd = el('article', { 'data-testid': 'tweet' }, [
    el('div', {}, [el('span', {}, [], 'Ad')]),
    el('div', { 'data-testid': 'tweetText' }, [el('span', {}, [], 'Expanded media ad')])
  ]);
  assert.equal(detector.detectContainerAdCategory(standaloneAd), 'timeline');
});

test('detects Italian "Annuncio" / "Annuncio di", bare div ad badges without dir, top-impression-pixel, and twclid links', () => {
  assert.equal(detector.isAdLabelText('Annuncio'), true);
  assert.equal(detector.isAdLabelText('Annuncio di Acme'), true);
  assert.equal(detector.isAdLabelText('Sponsorizzato da Brand'), true);
  assert.equal(detector.isAdLabelText('Advertentie'), true);
  assert.equal(detector.isAdLabelText('Iklan'), true);

  // Exact scenario from Italian x.com screenshot: "Annuncio" next to header menu
  const italianAdCell = el('div', { 'data-testid': 'cellInnerDiv' }, [
    el('article', { 'data-testid': 'tweet' }, [
      el('div', {}, [
        el('div', { 'data-testid': 'User-Name' }, [el('span', {}, [], 'Rogue Duck Interactive')]),
        el('div', {}, [el('span', {}, [], 'Annuncio')])
      ]),
      el('div', { 'data-testid': 'tweetText' }, [
        el('span', {}, [], 'Take your sushi truck on the road')
      ])
    ])
  ]);
  assert.equal(detector.detectContainerAdCategory(italianAdCell), 'timeline');

  // Late-2026 TanStack li[data-index] with plain <div>Ad from ...</div> (no dir attribute)
  const bareDivAd = el('li', { 'data-index': '1' }, [
    el('div', {}, [
      el('article', {}, [
        el('div', {}, [], 'Ad from ExampleCo'),
        el('div', { 'data-testid': 'tweetText' }, [el('span', {}, [], 'Buy now')])
      ])
    ])
  ]);
  assert.equal(detector.detectContainerAdCategory(bareDivAd), 'timeline');

  // Ad detected via top-impression-pixel even without text label
  const pixelAd = el('div', { 'data-testid': 'cellInnerDiv' }, [
    el('article', { 'data-testid': 'tweet' }, [
      el('div', { 'data-testid': 'top-impression-pixel' }, []),
      el('div', { 'data-testid': 'tweetText' }, [el('span', {}, [], 'Unlabeled ad')])
    ])
  ]);
  assert.equal(detector.detectContainerAdCategory(pixelAd), 'timeline');

  // Ad detected via twclid landing link outside tweetText
  const twclidAd = el('li', { 'data-index': '2' }, [
    el('div', {}, [
      el('article', {}, [
        el('a', { target: '_blank', href: 'https://store.steampowered.com/?twclid=abc123' }, []),
        el('div', { 'data-testid': 'tweetText' }, [el('span', {}, [], 'Play demo')])
      ])
    ])
  ]);
  assert.equal(detector.detectContainerAdCategory(twclidAd), 'timeline');

  // False-positive guard: organic tweet whose body discusses "Annuncio" or links a twclid URL inside tweetText
  const organicItalian = el('div', { 'data-testid': 'cellInnerDiv' }, [
    el('article', { 'data-testid': 'tweet' }, [
      el('div', { 'data-testid': 'User-Name' }, [el('span', {}, [], 'Annuncio')]),
      el('div', { 'data-testid': 'tweetText' }, [
        el('span', {}, [], 'Annuncio'),
        el('a', { href: 'https://example.com/?twclid=copied' }, [], 'link')
      ])
    ])
  ]);
  assert.equal(detector.detectContainerAdCategory(organicItalian), null);
});
