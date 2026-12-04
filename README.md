# X Ad Remover (Chrome Extension — Manifest V3)

Removes promoted posts, reply ads, boosted posts, promoted trends, and promoted accounts from **x.com** and **twitter.com** without breaking infinite scrolling or leaving blank timeline gaps.

## How It Works

1. **API Response Pruning (`src/interceptor.js` + `src/pruner.js`)**
   Runs at `document_start` in the page's `MAIN` world to intercept `fetch` and `XMLHttpRequest` calls to X's timeline, thread, search, trend, and recommendation APIs. Entries carrying `promotedMetadata`, `adMetadata`, promoted `entryId`s, or promoted `clientEventInfo` are stripped before X renders them — eliminating virtualized scroll gaps while preserving pagination cursors and organic content.
2. **Zero-Flash CSS & DOM Safety Net (`src/styles.css` + `src/dom-detector.js` + `src/content.js`)**
   Catches any ads served via SSR/hydration or new layouts (both classic `[data-testid="cellInnerDiv"]` and the newer `li[data-index]` layout) using multi-language ad labels, promoted/boosted SVG icons, and outer `placementTracking` wrappers (while ignoring `placementTracking` inside organic video tweets and ignoring tweet text/usernames to prevent false positives). Automatically restores recycled virtualized DOM nodes when React reuses a slot for an organic post.
3. **Popup Controls & Minimal Permissions (`popup/`)**
   Requires only the `storage` permission. Toggle filtering on/off live, enable/disable individual ad categories, view per-tab and all-time blocked counters, and toggle the toolbar badge.

## Install in Chrome (Load Unpacked)

1. Open `chrome://extensions` in Google Chrome (or any Chromium browser such as Brave, Edge, or Arc).
2. Enable **Developer mode** using the toggle in the top-right corner.
3. Click **Load unpacked**.
4. Select the `x-ad-remover` folder.
5. Open or reload [x.com](https://x.com).

## Running Tests

```bash
node --test tests/*.test.js
```
