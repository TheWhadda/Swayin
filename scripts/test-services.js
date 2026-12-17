const {app} = require('electron');
const assert = require('node:assert/strict');

app.on('browser-window-created', (_, win) => {
  const page = win.webContents;
  page.on('did-finish-load', async () => {
    if (!page.getURL().endsWith('index.html')) return;
    try {
      assert.ok(page.isAudioMuted());
      const result = await page.executeJavaScript(`(async () => {
        async function waitFor(condition, label) {
          for (let i = 0; i < 80; i++) {
            if (condition()) return;
            await new Promise(resolve => setTimeout(resolve, 50));
          }
          throw Error(label);
        }
        await waitFor(() => window.openSwayinRecapStory, 'UI startup');
        if (document.querySelector('[data-cat="marketplace"]') || window.mktLoad ||
            window.electronAPI.mktFetch || window.electronAPI.installThemeRaw || window.electronAPI.installPluginRaw) {
          throw Error('Unexpected online catalog or installer');
        }
        for (const [button, method] of [['btn-add-theme', 'importThemes'], ['btn-add-plugin', 'importPlugins']]) {
          if (!document.getElementById(button) || typeof window.electronAPI[method] !== 'function') {
            throw Error('Missing local import: ' + method);
          }
        }
        const played = [];
        window.playTrack = track => played.push(track.id);
        const period = recapPeriod('monthly');
        localStorage.setItem('swayin_recap_log', JSON.stringify([{
          id:'yt:sample', title:'Example', artist:'Test', ts:period.startTs + 60000, sec:120
        }]));
        await openSwayinRecapStory('monthly');
        const frame = document.getElementById('swayin-recap-iframe');
        await waitFor(() => played.length > 0, 'local story playback');
        const doc = frame.contentDocument;
        const minutes = doc.querySelector('strong').textContent;
        doc.getElementById('mute').click();
        await waitFor(() => el.nativeAudio.muted, 'mute');
        doc.getElementById('close').click();
        await waitFor(() => !frame.isConnected, 'close');
        return [minutes, played[0]];
      })()`);
      assert.deepEqual(result, ['2 min','sample']);
      console.log('CUSTOM_CHECK music services passed');
      app.exit(0);
    } catch (error) {
      console.error(error);
      app.exit(1);
    }
  });
});
