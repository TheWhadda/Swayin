const {app} = require('electron');
const assert = require('node:assert/strict');

async function exerciseRecommendations() {
  async function waitFor(condition, label) {
    for (let i = 0; i < 200; i++) {
      if (condition()) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    throw Error('Timed out waiting for ' + label);
  }
  await waitFor(() => window.initVibePanel && window.applySidebarWidth, 'player');
  const fixture = 'http://127.0.0.1:' + state.serverPort + '/api/local-track?id=local_11c6489cd667&format=.mp3';
  const tracks = ['Maple','Birch','Pine','Cedar','Oak','Willow'].map(name => ({
    id: 'test-' + name, title: name, artist: name, platform:'youtube', duration:90, thumbnail:'missing-test-cover.png'
  }));
  const original = window.fetch;
  let initialBatches = 0;
  window.fetch = async (url, options) => {
    if (String(url).includes('/api/vibe')) {
      if (JSON.parse(options.body).scope === 'wave' && !state.currentTrack) initialBatches++;
      return Response.json({success:true, tracks:[]});
    }
    if (String(url).includes('/api/stream-info?')) {
      const params = new URL(url).searchParams;
      // The direct click must overtake this stalled speculative lookup.
      if (params.get('id') === tracks.at(-1).id && params.has('prefetch')) {
        return new Promise(() => {});
      }
      return Response.json({success:true, streamUrl:fixture});
    }
    return original(url, options);
  };
  const elapsed = [];
  async function measure(track, action) {
    const start = performance.now();
    action();
    await waitFor(() => state.currentTrack?.id === track.id && state.isPlaying &&
      !el.nativeAudio.paused && el.nativeAudio.currentTime > 0, track.title);
    elapsed.push(Math.round(performance.now() - start));
  }
  state.isHotPicks = false;
  setPickedWave(tracks.slice(0,5));
  const form = document.getElementById('vibe-panel');
  form.elements.mode.value = 'discover';
  await measure(tracks[0], () => form.requestSubmit());
  await waitFor(() => getReadyQueueAudio(tracks[1]), 'next buffer');
  await measure(tracks[1], () => playNext());
  const last = tracks.at(-1);
  const list = document.createElement('div');
  renderFavoritesRecsRows([last], list, document.createElement('section'));
  await measure(last, () => list.querySelector('.track-row').click());
  return {elapsed, initialBatches};
}

app.on('browser-window-created', (_, win) => {
  const page = win.webContents;
  page.on('did-finish-load', async () => {
    if (!page.getURL().endsWith('index.html')) return;
    try {
      assert.ok(page.isAudioMuted());
      const report = await page.executeJavaScript('(' + exerciseRecommendations.toString() + ')()');
      assert.equal(report.initialBatches, 0);
      console.log('CUSTOM_CHECK recommendations playing (wave, next, click in ms)', report.elapsed);
      app.exit(0);
    } catch (error) { console.error(error); app.exit(1); }
  });
});
