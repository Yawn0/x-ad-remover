const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');

test('manifest.json is valid Manifest V3 and all referenced files exist', () => {
  const manifestPath = path.join(ROOT, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.name);
  assert.ok(manifest.version);
  assert.ok(manifest.background && manifest.background.service_worker);
  assert.ok(fs.existsSync(path.join(ROOT, manifest.background.service_worker)));

  assert.ok(manifest.action && manifest.action.default_popup);
  assert.ok(fs.existsSync(path.join(ROOT, manifest.action.default_popup)));

  for (const [size, relPath] of Object.entries(manifest.icons)) {
    const fullPath = path.join(ROOT, relPath);
    assert.ok(fs.existsSync(fullPath), `Missing icon ${relPath}`);
    const buf = fs.readFileSync(fullPath);
    // Verify PNG signature & IHDR width/height match expected size
    assert.deepEqual(buf.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    assert.equal(width, Number(size));
    assert.equal(height, Number(size));
  }

  assert.ok(Array.isArray(manifest.content_scripts) && manifest.content_scripts.length >= 2);
  for (const cs of manifest.content_scripts) {
    for (const file of cs.js || []) {
      assert.ok(fs.existsSync(path.join(ROOT, file)), `Missing content script ${file}`);
    }
    for (const file of cs.css || []) {
      assert.ok(fs.existsSync(path.join(ROOT, file)), `Missing content stylesheet ${file}`);
    }
  }
});

test('all extension JavaScript files have valid syntax', () => {
  const jsFiles = [
    'src/config.js',
    'src/pruner.js',
    'src/interceptor.js',
    'src/dom-detector.js',
    'src/content.js',
    'src/background.js',
    'popup/popup.js'
  ];

  for (const rel of jsFiles) {
    const fullPath = path.join(ROOT, rel);
    execFileSync(process.execPath, ['--check', fullPath]);
  }
});
