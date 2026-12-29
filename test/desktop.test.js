const test = require('node:test');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');

// Upstream verification scripts subscribe to Electron events, so they need
// an application window instead of a bare Node process.
for (const mode of ['services','h1-verification','pack62-e2e','sync-investigate','settings-mode','home-visibility','window-titlebar','playback-modes','stream-recovery','recommendation-start','playlist-selection','duplicates','']) {
  test(mode || 'custom player desktop', () => {
    const run = spawnSync(require('electron'), ['scripts/desktop-check.cjs', ...(mode ? [mode] : [])],
      {encoding:'utf8', windowsHide:true, timeout:!mode && process.platform === 'win32' ? 100000 : 55000});
    const log = run.stdout + run.stderr;
    console.log(log.split('\n').filter(line=>/CUSTOM_CHECK|summary|Quitting app|passed|FAILED/.test(line)).join('\n'));
    assert.equal(run.status, 0, log.slice(-1600));
    const failures = log.split('\n').filter(l=>/executeJavaScript error:|AssertionError|FAIL:|\[E2E\] FAILED|Error running verification/.test(l));
    assert.deepEqual(failures, []);
    if (mode === 'services') assert.match(log,/CUSTOM_CHECK music services passed/);
    if (mode === 'pack62-e2e') assert.match(log,/ALL VERIFICATIONS PASSED/);
    if (mode === 'h1-verification') assert.match(log,/Final verification report summary/);
    if (mode === 'duplicates') assert.match(log,/CUSTOM_CHECK duplicates passed/);
    if (mode === 'playlist-selection') assert.match(log,/CUSTOM_CHECK playlist selection passed/);
    if (mode === 'stream-recovery') assert.match(log,/CUSTOM_CHECK stream recovered/);
    if (mode === 'recommendation-start') assert.match(log,/CUSTOM_CHECK recommendations playing/);
    if (mode === 'playback-modes') assert.match(log,/CUSTOM_CHECK playback modes passed/);
    if (mode === 'settings-mode') assert.match(log,/CUSTOM_CHECK settings modes passed/);
    if (mode === 'home-visibility') assert.match(log,/CUSTOM_CHECK home controls/);
    if (mode === 'window-titlebar') assert.match(log,/CUSTOM_CHECK window titlebar passed/);
    if (!mode) assert.match(log,/first play and exact local stream passed/);
  });
}

for (const mode of ['--fresh','--recovery','--upgrade','--failure']) {
  test('cache setup before server startup ' + mode, () => {
    const run = spawnSync(require('electron'), ['scripts/onboarding-check.cjs',mode],
      {encoding:'utf8', windowsHide:true, timeout:30000});
    const failedStartup = mode === '--failure';
    assert.equal(run.status,failedStartup ? 1 : 0,run.stdout+run.stderr);
    assert.match(run.stdout,failedStartup ? /Setup failure reported/ : /Setup passed/);
  });
}
