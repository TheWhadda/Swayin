const {app} = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const cache = require('../src/shared/platform').CACHE_DIR;

app.on('browser-window-created', (_,win) => {
  const wc = win.webContents;
  let published = false;
  wc.session.webRequest.onCompleted({urls:['http://127.0.0.1/*']},event=>{
    const url = new URL(event.url);
    if (!published && url.pathname === '/api/local-track' && url.searchParams.get('id') === 'DJ2mptYERQ0'
        && event.statusCode === 404) {
      fs.copyFileSync(path.join(cache,'local_11c6489cd667.mp3'),path.join(cache,'DJ2mptYERQ0.mp3'));
      published = true;
    }
  });
  wc.on('did-finish-load',async()=>{
    if (!wc.getURL().endsWith('index.html')) return;
    try {
      assert.ok(wc.isAudioMuted());
      const report = await wc.executeJavaScript(`(async()=>{
        const wait = () => new Promise(resolve=>setTimeout(resolve,100));
        for (let i=0;i<100 && !window.applySidebarWidth;i++) await wait();
        const id='DJ2mptYERQ0';
        const failed='http://127.0.0.1:'+state.serverPort+'/api/audio-proxy?url=';
        const realFetch=window.fetch;
        const attempts=[];
        window.fetch=(url,options)=>{
          if (typeof url==='string' && url.includes('/api/stream-info?') && new URL(url).searchParams.get('id')===id) {
            attempts.push(new URL(url).searchParams.get('allowCache'));
            return Promise.resolve(Response.json({success:true,streamUrl:failed,resolvedId:id}));
          }
          return realFetch(url,options);
        };
        const track={id,platform:'youtube',manualYouTube:true,title:'Fixture',artist:'Test',duration:90,
          _preloadedStreamUrl:failed,_preloadedAt:Date.now()};
        const audio=document.querySelector('audio');
        const errors=[];
        audio.addEventListener('error',()=>errors.push(audio.error?.code));
        await playTrack(track,[track],0,'playlist');
        for (let i=0;i<100 && (audio.paused || audio.currentTime===0) && !track._gaveUp;i++) await wait();
        return {attempts,errors,playing:!audio.paused && audio.currentTime>0,local:audio.currentSrc.includes('/api/local-track?id='+id)};
      })()`);
      console.log('CUSTOM_CHECK recovery',JSON.stringify(report));
      assert.ok(published && report.playing && report.local);
      assert.deepEqual(report.attempts,['1','1']);
      assert.ok(report.errors.includes(4));
      console.log('CUSTOM_CHECK stream recovered');
      app.exit(0);
    } catch (e) { console.error(e);app.exit(1); }
  });
});
