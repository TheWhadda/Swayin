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
        const sample = prefix => ['Amber','Blaze','Coral','Dawn','Ember','Forest'].map((name,i) => ({
          id: prefix + i, title: prefix + name, artist: name, platform:'youtube', cover:'missing-test-cover.png'
        }));
        state.history = sample('history');
        setPickedWave(sample('previous'));
        localStorage.setItem('swayin_home_layout', 'spotify');
        const oldMix = {day:getLocalDateString(), mixes:[
          {id:'old', tracks:sample('original'), artists:['Amber']},
          {id:'keep', tracks:sample('backup'), artists:['Dawn']}
        ]};
        window.HomeCache.set('daily_mixes', oldMix);
        window.computeTasteProfile = async () => ({seeds:state.history});
        window.planMixes = async () => oldMix.mixes.map(mix => ({artists:mix.artists, seeds:state.history}));
        const requests = [];
        const originalFetch = window.fetch;
        window.fetch = async (url, opts) => {
          if (String(url).includes('/api/stream-info?')) return Response.json({success:false});
          if (!String(url).includes('/api/vibe')) return originalFetch(url,opts);
          const body = JSON.parse(opts.body);
          requests.push(body);
          const mix = body.scope?.startsWith('daily:');
          if (body.scope === 'daily:1') throw Error('Second mix unavailable');
          const fresh = body.refresh && body.avoid.ids.includes(mix ? 'original0' : 'previous0');
          return {json:async () => ({success:true, tracks:sample(mix ? (fresh?'daily':'original') : (fresh?'next':'previous'))})};
        };
        const refresh = document.getElementById('btn-regen-mixes');
        refresh.click();
        await waitFor(() => requests.length >= 3 && !refresh.disabled, 'Supermix and Daily Mix refresh requests');
        if (!myWaveCurrentTracks.some(t => t.id === 'next0')) throw Error('Repeated Supermix');
        if (readTodayCachedMixes(getLocalDateString())?.mixes[0]?.tracks[0]?.id !== 'daily0') throw Error('Repeated Daily Mix');
        if (readTodayCachedMixes(getLocalDateString())?.mixes[1]?.id !== 'keep') throw Error('Lost second mix');
        if (document.querySelectorAll('#sp-made .mix-cover-play').length !== 3) throw Error('Missing refreshed cards');
        window.fetch = async (url, opts) => {
          if (String(url).includes('/api/vibe') || String(url).includes('/api/hot')) throw Error('Offline');
          return originalFetch(url, opts);
        };
        refresh.click();
        await waitFor(() => !refresh.disabled, 'offline refresh');
        if (readTodayCachedMixes(getLocalDateString())?.mixes[0]?.tracks[0]?.id !== 'daily0') throw Error('Lost Daily Mix offline');
        window.fetch = originalFetch;
        const fixture = 'http://127.0.0.1:' + state.serverPort + '/api/local-track?id=local_11c6489cd667&format=.mp3';
        state.history = [{id:'sample', platform:'local', url:fixture, title:'Example', artist:'Test'}];
        const main = el.nativeAudio;
        const originalQueue = state.queue;
        let preview;
        const play = HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play = function() {
          if (this.src === fixture) preview = this;
          return play.call(this);
        };
        const period = recapPeriod('monthly');
        localStorage.setItem('swayin_recap_log', JSON.stringify([{
          id:'yt:sample', title:'Example', artist:'Test', ts:period.startTs + 60000, sec:120
        }]));
        await openSwayinRecapStory('monthly');
        const frame = document.getElementById('swayin-recap-iframe');
        await waitFor(() => preview && !preview.paused && preview.currentTime > 0, 'local story playback');
        HTMLMediaElement.prototype.play = play;
        if (preview === main || el.nativeAudio !== main || state.queue !== originalQueue) throw Error('Story replaced playback');
        const doc = frame.contentDocument;
        const minutes = doc.querySelector('strong').textContent;
        doc.getElementById('mute').click();
        await waitFor(() => preview.muted, 'mute');
        doc.getElementById('close').click();
        await waitFor(() => !frame.isConnected, 'close');
        if (!preview.paused || preview.getAttribute('src')) throw Error('Story did not release its preview');
        return minutes;
      })()`);
      assert.equal(result, '2 min');
      console.log('CUSTOM_CHECK music services passed');
      app.exit(0);
    } catch (error) {
      console.error(error);
      app.exit(1);
    }
  });
});
