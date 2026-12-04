# X Ad Remover (Chrome Extension — Manifest V3)

Removes promoted posts, reply ads, boosted posts, promoted trends, and promoted accounts from **x.com** and **twitter.com** without breaking infinite scrolling or leaving blank timeline gaps.

## Architecture & Files

- [`manifest.json`](manifest.json) — Manifest V3 configuration scoped strictly to `x.com` and `twitter.com` with only the `storage` permission.

### Layer 1 — API Response Pruning (Zero Blank Gaps)
- [`src/pruner.js`](src/pruner.js) — Recursively strips promoted entries (`promotedMetadata`, `adMetadata`, `promoted-*` entry IDs, `TimelineAddToModule` reply ads, promoted trends, and promoted accounts) from X's GraphQL and REST JSON payloads while preserving pagination cursors and organic content.
- [`src/interceptor.js`](src/interceptor.js) — Runs at `document_start` in `world: "MAIN"` to intercept `window.fetch` and `XMLHttpRequest` responses before X renders them.

### Layer 2 — Zero-Flash CSS & DOM Safety Net
- [`src/dom-detector.js`](src/dom-detector.js) — Detects ads across both classic `[data-testid="cellInnerDiv"]` and newer `li[data-index]` layouts, standalone expanded-media articles, sidebar `[data-testid="trend"]`, and `[data-testid="UserCell"]` using outer `placementTracking` wrappers, multi-language ad labels, and promoted/boosted SVG icons (while ignoring organic video `placementTracking` inside `<article>` and ignoring tweet text/usernames to prevent false positives).
- [`src/styles.css`](src/styles.css) & [`src/content.js`](src/content.js) — Applies instant CSS hiding, watches mutations with `requestAnimationFrame` batching, and automatically un-hides virtualized DOM nodes when React/TanStack recycles a slot for an organic tweet.

### Popup, Service Worker & Icons
- [`popup/popup.html`](popup/popup.html), [`popup/popup.css`](popup/popup.css), [`popup/popup.js`](popup/popup.js) — Dark-mode popup with master toggle, live per-tab & all-time blocked counters, and individual toggles for Timeline & Reply Ads, Promoted Trends, Promoted Accounts, API Pruning, and Toolbar Badge.
- [`src/background.js`](src/background.js) & [`src/config.js`](src/config.js) — Initializes defaults, persists stats, and updates the per-tab badge counter.
- [`icons/`](icons/) — Extension PNG icons (`icon16.png`, `icon48.png`, `icon128.png`).

## Install in Chrome (Load Unpacked)

1. Open `chrome://extensions` in Google Chrome (or any Chromium browser such as Brave, Edge, or Arc).
2. Enable **Developer mode** using the toggle in the top-right corner.
3. Click **Load unpacked**.
4. Select the `x-ad-remover` folder.
5. Open or reload [x.com](https://x.com).

## Running Tests & Verification

```bash
node --test tests/*.test.js
```

Covers [`tests/pruner.test.js`](tests/pruner.test.js), [`tests/dom-detector.test.js`](tests/dom-detector.test.js), and [`tests/manifest.test.js`](tests/manifest.test.js) (17 tests including manifest validation, PNG verification, JS syntax checks, classic & Nov/Dec 2026 JSON pruning, localized ad labels, and false-positive guards).
