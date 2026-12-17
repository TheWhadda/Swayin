const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

test('completed setup survives an upgrade, missing or empty markers do not count', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'swayin-welcome-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  process.env.SWAYIN_DATA_DIR = root;
  const platform = require('../src/shared/platform');
  assert.equal(platform.DATA_DIR, root);
  const marker = path.join(root,'.swayintutorial');
  assert.equal(platform.tutorialDone(),false);
  fs.writeFileSync(marker,' ');
  assert.equal(platform.tutorialDone(),false);
  fs.writeFileSync(marker,'1.0.0');
  assert.equal(platform.tutorialDone(),true);
  assert.ok(platform.markTutorialDone());
  assert.ok(platform.tutorialDone());
});
