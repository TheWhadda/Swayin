const {app, net} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const fetch = net.fetch.bind(net);
net.fetch = (url, options) => {
  const market = 'https://raw.githubusercontent.com/TheWhadda/Swayin/main/docs/market/';
  if (String(url).startsWith(market)) {
    const file = path.join(__dirname, '../docs/market', path.basename(url));
    return Promise.resolve(new Response(fs.readFileSync(file)));
  }
  return fetch(url, options);
};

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
        await waitFor(() => window.mktLoad && window.openSwayinRecapStory, 'UI startup');
        await mktLoad();
        if (mktState.items.length < 2) throw Error(mktState.error || 'catalog');
        for (const type of ['themes', 'plugins']) {
          const item = mktState.items.find(entry => entry.type === type);
          await mktApply(item);
          if (!mktMatch(item)?.enabled) throw Error(type + ' install');
          await mktUndo();
          if (mktMatch(item)) throw Error(type + ' undo');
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
