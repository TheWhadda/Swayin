// Run each Electron verification in a fresh profile, with sound disabled.
const {app} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const root = fs.mkdtempSync(path.join(app.getPath('temp'), 'swayin-check-'));
app.commandLine.appendSwitch('mute-audio');
app.setPath('appData', root);
if (process.platform === 'win32') {
  app.setPath('desktop', root);
  assert.equal(app.getPath('desktop'), root, 'Do not write launcher shortcuts on the real desktop');
}
process.env.SWAYIN_DATA_DIR = root;
process.env.LOCALAPPDATA = root;
require('../src/shared/cache-folder').selectFolder(() => root);
require('../src/shared/platform').markTutorialDone();
require('../src/shared/platform').writeStartupConfig({discordRpc:false});
const mode = process.argv[2];
const discord = require('../src/main/discord');
discord.initRPC = discord.setEnabled = () => {};
const cache = require('../src/shared/platform').CACHE_DIR;
const fixture = path.join(cache, 'local_11c6489cd667.mp3');
require('node:child_process').execFileSync('ffmpeg', ['-loglevel','error','-f','lavfi','-i','anullsrc=r=22050:cl=mono','-t','90','-b:a','32k',fixture], {windowsHide:true});
// The combined Windows run also launches native window probes for each mini-player size.
const timeout = !mode && process.platform === 'win32' ? 90000 : 45000;
setTimeout(() => { console.error('Desktop check timed out'); app.exit(1); },timeout).unref();
app.on('browser-window-created', (_,win) => {
  win.webContents.setAudioMuted(true);
  win.webContents.setBackgroundThrottling(false);
  if (mode !== 'window-titlebar') win.on('show', () => win.hide());
  if (mode) return;
  win.webContents.on('did-finish-load',async () => {
    if (!win.webContents.getURL().endsWith('index.html')) return;
    try {
      assert.ok(win.webContents.isAudioMuted());
      const fixtureUrl = await win.webContents.executeJavaScript("window.electronAPI.getServerPort().then(p=>'http://127.0.0.1:'+p+'/api/local-track?id=local_11c6489cd667&format=.mp3')");
      assert.equal((await fetch(fixtureUrl)).status,200,'fixture served');
      const result = await win.webContents.executeJavaScript(`(async () => {
        const wait = ms=>new Promise(r=>setTimeout(r,ms));
        const get = s=>document.querySelector(s);
        for(let i=0;i<100 && !window.applySidebarWidth;i++) await wait(100);
        const actualPort = await window.electronAPI.getServerPort();
        if (state.serverPort !== actualPort) throw Error('Wrong renderer port '+state.serverPort+' expected '+actualPort);
        applySidebarWidth(288,false);
        const pl={id:'demo',name:'Demo',tracks:[{id:'abcdefghijk',platform:'youtube',title:'The Monster',artist:'Rihanna'}]};
        state.playlists=[pl];
        openPlaylistDetail(pl.id);
        await wait(600);
        const row=get('#playlist-tracks-list .track-row') || get('#view-playlist-detail .track-row');
        if(!row) throw Error('missing playlist row');
        row.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:300,clientY:200}));
        const item=[...document.querySelectorAll('.swayin-ctx-item')].find(x=>x.textContent.includes('Заменить источник'));
        if(!item) throw Error('missing source item');
        item.click();
        const dialog=get('#source-picker');
        dialog.querySelector('input').value='https://youtu.be/VTofYBv-Afk';
        dialog.querySelector('form').requestSubmit();
        const id=JSON.parse(localStorage.getItem('devsize_playlists'))[0].tracks[0].id;
        const itemToPlay = pl.tracks[0];
        itemToPlay._preloadedAt = Date.now();
        itemToPlay._preloadedRawStreamUrl = itemToPlay._preloadedStreamUrl = ${JSON.stringify(fixtureUrl)};
        const rowButton = () => get('#playlist-tracks-list .track-row-thumb-wrap button');
        const play = rowButton();
        if (!play) return {hasPlay:false};
        play.focus();
        const box = play.getBoundingClientRect();
        const hit = document.elementFromPoint(box.x + box.width/2, box.y + box.height/2);
        const visible = getComputedStyle(play).opacity === '1' && box.width >= 32 && play.contains(hit);
        play.click();
        const audio = get('audio');
        for (let i=0;i<80 && (audio.paused || state.isLoadingTrack);i++) await wait(100);
        const started = !audio.paused && state.currentTrack?.id === id && state.queueIndex === 0;
        const playback = JSON.parse(localStorage.getItem('swayin_last_playback_state'));
        if (playback.playlistId !== pl.id || playback.queue[0]?.id !== id) {
          throw Error('Playback snapshot lost playlist or manual source');
        }
        await wait(400);
        const pauseLabel = rowButton().getAttribute('aria-label');
        const pauseIcon = rowButton().querySelector('.row-pause').getBoundingClientRect().width > 0;
        const seeked = new Promise(resolve => audio.addEventListener('seeked',resolve,{once:true}));
        audio.currentTime = 8;
        await seeked;
        rowButton().click();
        for (let i=0;i<25 && (!audio.paused || state.isPlaying);i++) await wait(100);
        const stopped = audio.paused;
        const playLabel = rowButton().getAttribute('aria-label');
        rowButton().click();
        for (let i=0;i<25 && audio.paused;i++) await wait(100);
        const resumed = !audio.paused && audio.currentTime >= 7 && pauseIcon;

        const prompt = get('#player-update');
        for (const action of ['later', 'install', 'dismiss']) {
          const decision = window.confirmPlayerUpdate('1.2.3');
          if (!prompt.matches(':modal') || document.activeElement.value !== 'later') {
            throw Error('Update prompt should focus Later');
          }
          if (action === 'dismiss') prompt.requestClose();
          else prompt.querySelector('button[value="' + action + '"]').click();
          if ((await decision) !== (action === 'install')) throw Error('Wrong update decision: ' + action);
        }
        if (audio.paused) throw Error('Update prompt interrupted playback');

        const media = navigator.mediaDevices;
        const actual = (await media.enumerateDevices()).filter(d=>d.kind==='audiooutput');
        if (!actual.length) actual.push({kind:'audiooutput',deviceId:'default',groupId:'fallback'});
        const outputs = [...actual, {kind:'audiooutput',deviceId:'display',groupId:'hdmi'}];
        try {
          media.enumerateDevices = async () => outputs;
          await refreshAudioOutputDevices();
          outputs.pop();
          media.dispatchEvent(new Event('devicechange'));
          await wait(800);
          if (audio.paused || !state.isPlaying) throw Error('Unused display disconnect interrupted playback');
        } finally {
          delete media.enumerateDevices;
        }

        const buttons=['#btn-shuffle','#btn-repeat'];
        buttons.forEach(s=>{ if(!get(s).classList.contains('active')) get(s).click(); });
        const swatch = get('#settings-custom-color-input');
        swatch.value = '#30cb80';
        swatch.dispatchEvent(new Event('input',{bubbles:true}));
        const center = selector => {
          const r = get(selector).getBoundingClientRect();
          if (!r.width || !r.height) throw Error('Hidden sidebar control ' + selector);
          return [r.x + r.width / 2, r.y + r.height / 2];
        };
        const finishResize = width => {
          for (const transition of get('#sidebar').getAnimations()) {
            if (transition.transitionProperty === 'width') transition.finish();
          }
          if (Math.abs(get('#sidebar').getBoundingClientRect().width - width) > 1) throw Error('Wrong sidebar width ' + width);
        };
        applySidebarWidth(84,false);
        const logo = center('#nav-home-app-icon');
        const expand = center('#btn-rail-expand-lib .nav-indicator');
        finishResize(84);
        for (const width of [256,390,288]) {
          applySidebarWidth(width,false);
          finishResize(width);
          await wait(300);
          const search = get('#btn-sb-lib-search');
          const tabX = center('.sb-lib-tabs-icons')[0];
          search.focus();
          search.click();
          if (document.activeElement !== get('#sb-lib-search-input')) throw Error('Search did not open');
          search.focus();
          search.click();
          if (Math.abs(center('.sb-lib-tabs-icons')[0] - tabX) > 1) throw Error('Library tabs moved after double click');
          if (get('#sb-lib-search-input').getClientRects().length) throw Error('Closed search input still rendered');
          center('.sb-home-banner-title');
          for (const [selector, expected] of [['#nav-home-app-icon', logo], ['#btn-sb-collapse svg', expand]]) {
            const actual = center(selector);
            if (actual.some((n,i)=>Math.abs(n - expected[i]) > 1)) {
              throw Error('Sidebar control shifted ' + selector + ' ' + JSON.stringify({width,expected,actual}));
            }
          }
          const tabs = [...document.querySelectorAll('.sb-lib-icon-tab')];
          if (tabs.some((btn,i)=>i && btn.offsetLeft < tabs[i-1].offsetLeft + tabs[i-1].offsetWidth)) throw Error('overlapping tabs');
        }
        await Promise.all(buttons.flatMap(s=>get(s).getAnimations({subtree:true}))
          .filter(a=>a instanceof CSSTransition).map(a=>a.finished.catch(()=>{})));
        const dims=s=>{const r=get(s).getBoundingClientRect();return [r.x,r.width]};
        const tabs = [...document.querySelectorAll('.sb-lib-icon-tab')].map(b=>[b.offsetLeft,b.offsetWidth,b.querySelectorAll('svg').length]);
        return {hasPlay:true,visible,started,pauseLabel,stopped,playLabel,resumed,src:get('audio').currentSrc,paused:get('audio').paused,err:get('audio').error?.message,id,closed:!dialog.open,tabs,selected:getComputedStyle(get('.sb-lib-icon-tab.active')).backgroundColor,tabWidth:get('.sb-lib-tabs-icons').offsetWidth,active:dims('.sb-lib-icon-tab.active'),
          colors:buttons.map(s=>getComputedStyle(get(s+' svg')).color),
          hearts:[...document.querySelectorAll('.liked-grad svg path')].map(p=>getComputedStyle(p).fill),
          bars:document.querySelectorAll('#btn-prev svg rect,#btn-next svg rect').length};
      })()`);
      console.log('CUSTOM_CHECK',JSON.stringify(result));
      assert.ok(result.hasPlay,'Playlist cover must have a Play button');
      assert.ok(result.visible && result.started && result.stopped && result.resumed,'Play, pause and resume from row');
      assert.match(result.pauseLabel,/Пауза.*The Monster/);
      assert.match(result.playLabel,/Воспроизвести.*The Monster/);
      assert.equal(result.id,'VTofYBv-Afk');
      assert.ok(result.closed);
      assert.equal(result.tabs.length,3);
      assert.notEqual(result.selected,'rgba(0, 0, 0, 0)');
      assert.ok(result.tabWidth >= 92 && result.tabs.every(([x,w,n])=> w >= 28 && n === 1));
      assert.deepEqual(result.colors,['rgb(48, 203, 128)','rgb(48, 203, 128)']);
      assert.ok(result.hearts.includes('rgb(255, 64, 86)'));
      assert.equal(result.bars,2);
      const activeIndices = await win.webContents.executeJavaScript(`(() => {
        const first = document.querySelector('#playlist-tracks-list .track-row');
        const duplicate = first.cloneNode(true);
        duplicate.dataset.trackIndex = '1';
        duplicate.classList.remove('playing');
        first.after(duplicate);
        const previous = state.currentTrackIndexInContext;
        state.currentTrackIndexInContext = 1;
        highlightPlayingRow();
        const active = [first,duplicate].filter(row => row.querySelector('.show-pause')).map(row => row.dataset.trackIndex);
        duplicate.remove();
        state.currentTrackIndexInContext = previous;
        highlightPlayingRow();
        return active;
      })()`);
      assert.deepEqual(activeIndices,['1'],'Only the current occurrence should show Pause');
      const panels = await win.webContents.executeJavaScript(`(async () => {
        const outcomes = [];
        for (const [id, selector] of [['btn-toggle-queue-panel','#np-queue-panel.open'],
                                        ['btn-toggle-lyrics-panel','#right-panel:not(.hidden)']]) {
          const btn = document.getElementById(id);
          for (let i=0;i<2;i++) {
            btn.click();
            await Promise.all(btn.getAnimations().filter(a=>a instanceof CSSTransition).map(a=>a.finished.catch(()=>{})));
            const open = !!document.querySelector(selector);
            const dot = getComputedStyle(btn,'::after').content !== 'none';
            outcomes.push([open,dot,getComputedStyle(btn).color]);
          }
        }
        return outcomes;
      })()`);
      for (const [open,dot,color] of panels) {
        assert.equal(dot,open,'Indicator follows the open panel');
        if (open) assert.equal(color,'rgb(48, 203, 128)','Active panel uses the theme accent');
      }
      assert.notEqual(panels[0][0],panels[1][0]);
      assert.notEqual(panels[2][0],panels[3][0]);
      const initialSize = win.getSize();
      for (const width of [initialSize[0],800]) {
        win.setSize(width,initialSize[1]);
        await new Promise(resolve=>setTimeout(resolve,300));
        const controls = await win.webContents.executeJavaScript(`(() => {
          const buttons = [...document.querySelectorAll('.playbar-right .btn-icon-pill')];
          return buttons.map(btn => {
            const box = btn.getBoundingClientRect();
            const x = box.left + box.width/2;
            const y = box.top + box.height/2;
            const icons = [...btn.querySelectorAll('svg')].filter(s => s.checkVisibility());
            return {id:btn.id, x, y, w:box.width, h:box.height, count:icons.length,
              label:btn.getAttribute('aria-label'), hit:btn.contains(document.elementFromPoint(x,y)),
              bg:getComputedStyle(btn.closest('.playbar-icon-group')).backgroundColor};
          });
        })()`);
        assert.equal(controls.length,6);
        for (const [i,button] of controls.entries()) {
          assert.equal(button.bg,'rgba(0, 0, 0, 0)','No separate backgrounds on playbar groups');
          assert.ok(button.w >= 35.9 && button.h >= 35.9 && button.hit, 'Clickable target '+button.id);
          assert.ok(button.label && button.count === 1,'Single named icon '+button.id);
          assert.ok(Math.abs(button.y - controls[0].y) < 1,'Aligned playbar buttons');
          if (i) assert.ok(Math.abs(button.x - controls[i-1].x - button.w) <= 1,'Even button spacing');
        }
        const volume = await win.webContents.executeJavaScript(`(() => {
          const slider = document.getElementById('volume-slider');
          const speaker = document.getElementById('btn-volume-mute');
          const rect = slider.getBoundingClientRect();
          const icon = speaker.getBoundingClientRect();
          const inline = slider.checkVisibility({opacityProperty:true,visibilityProperty:true})
            && rect.width >= 64 && rect.right <= innerWidth && rect.left >= icon.right
            && Math.abs(rect.top + rect.height/2 - icon.top - icon.height/2) < 3;
          const set = value => {
            slider.value = value;
            slider.dispatchEvent(new Event('input',{bubbles:true}));
          };
          set('0.07');
          speaker.click();
          const muted = slider.value;
          slider.dispatchEvent(new WheelEvent('wheel',{deltaY:-100,bubbles:true}));
          const firstStep = slider.value;
          set('0.07');
          set('0');
          const saved = [localStorage.swayin_volume,localStorage.swayin_muted];
          speaker.click();
          return {center:document.querySelector('.playbar-center').getBoundingClientRect().right,
            panels:document.querySelector('.playbar-group-panels').getBoundingClientRect().left,width:innerWidth,inline,muted,firstStep,saved,restored:slider.value,label:slider.getAttribute('aria-valuetext')};
        })()`);
        console.log('VOLUME', JSON.stringify(volume));
        assert.ok(volume.inline, 'Volume must stay visible beside the speaker');
        assert.deepEqual(volume.saved,['0.07','1']);
        assert.equal(volume.muted,'0');
        assert.equal(volume.firstStep,'0.05');
        assert.equal(volume.restored,'0.07');
        assert.equal(volume.label,'7%');
        assert.ok(volume.panels >= volume.center,'Volume group must not displace panels onto the timeline');
      }
      win.setSize(...initialSize);
      const song = path.join(cache,result.id+'.mp3');
      for (let i=0; i<60 && !fs.existsSync(song); i++) await new Promise(r=>setTimeout(r,100));
      assert.ok(fs.existsSync(song),'first playback cached');
      assert.ok(fs.readFileSync(song).equals(fs.readFileSync(fixture)));
      const route = new URL(fixtureUrl).origin + '/api/stream-info?platform=youtube&manualYouTube=1&id='+result.id;
      const response = await fetch(route,{headers:{'X-Swayin-Token':require('../src/server/server').getServerToken()}});
      const cached = await response.json();
      assert.equal(cached.cachedId,result.id);
      assert.equal(cached.isLocal,true);
      console.log('CUSTOM_CHECK first play and exact local stream passed');
      const dislike = await win.webContents.executeJavaScript(`(async () => {
        const button = document.getElementById('btn-picked-dislike');
        const heart = document.getElementById('btn-toggle-fav').getBoundingClientRect();
        const box = button.getBoundingClientRect();
        const hit = document.elementFromPoint(box.x + box.width/2, box.y + box.height/2);
        const song = state.currentTrack;
        const source = state.pickedWaveSource;
        const before = JSON.stringify([state.favorites, state.playlists, state.queue]);
        const view = state.currentView;
        const other = {id:'test-other', title:'Other', artist:'Other'};
        await openAlbum({id:'daily-mix-test', type:'Daily Mix', title:'Daily Mix', tracks:[song,other]});
        const next = playNext;
        let skips = 0;
        playNext = () => { skips++; };
        setPickedWave([song]);
        button.click();
        const onDislike = skips;
        const hidden = button.ariaPressed === 'true' && !state.vibeTracks.length;
        const selected = getActiveViewTracksArray().map(track => track.id);
        button.click();
        const undone = button.ariaPressed === 'false' && state.vibeTracks[0] === song && getActiveViewTracksArray().length === 2;
        switchView(view);
        const onUndo = skips - onDislike;
        const toggle = togglePickedDislike;
        togglePickedDislike = () => { throw new Error('Storage full'); };
        button.click();
        togglePickedDislike = toggle;
        playNext = next;
        const onFailure = skips - onUndo - onDislike;
        setPickedWave(source);
        return {onDislike, onUndo, onFailure, hidden, undone, selected, clickable:button.contains(hit) && box.left >= heart.right,
          preserved:state.currentTrack === song && before === JSON.stringify([state.favorites, state.playlists, state.queue])};
      })()`);
      assert.deepEqual(dislike, {onDislike:1, onUndo:0, onFailure:0, hidden:true, undone:true, selected:['test-other'], clickable:true, preserved:true});
      fs.copyFileSync(fixture,path.join(cache,'abcdefghijk.mp3'));
      const changed = await win.webContents.executeJavaScript(`(async () => {
        const pl = state.playlists.find(p=>p.id==='demo');
        const oldSrc = el.nativeAudio.currentSrc;
        if (!state.isPlaying || el.nativeAudio.paused) throw Error('Expected active playback before edit');
        editPlaylistSource(pl,pl.tracks[0]);
        const picker = document.getElementById('source-picker');
        picker.querySelector('input').value='https://youtu.be/abcdefghijk';
        picker.querySelector('form').requestSubmit();
        for (let i=0;i<80;i++) {
          const audio = el.nativeAudio;
          if (state.currentTrack.id==='abcdefghijk' && !audio.paused && audio.currentSrc!==oldSrc &&
              audio.currentTime>0 && audio.currentTime<5 && !state.isLoadingTrack) break;
          await new Promise(resolve=>setTimeout(resolve,100));
        }
        const audio = el.nativeAudio;
        return [state.currentTrack.id,state.queuePlaylistId,state.queueIndex,audio.currentSrc!==oldSrc,
                !audio.paused && audio.currentTime>0 && audio.currentTime<5];
      })()`);
      assert.deepEqual(changed,['abcdefghijk','demo',0,true,true],'Source switches without pressing Play');
      console.log('CUSTOM_CHECK active source switched');
      fs.copyFileSync(fixture,path.join(cache,'123456789.mp3'));
      const version = await win.webContents.executeJavaScript(`(async () => {
        const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));
        const original = window.fetch;
        const queries = [];
        let outage = false;
        window.fetch = async (url,...args) => {
          if (String(url).includes('/api/stream-info?') && new URL(url).searchParams.get('id')==='studio12345')
            return Response.json({success:false,needAuth:true},{status:502});
          if (!String(url).includes('/api/search?')) return original(url,...args);
          const params = new URL(url).searchParams;
          queries.push([params.get('platform'),params.get('q')]);
          if (outage) return Response.json({success:false},{status:502});
          if (params.get('platform') === 'ytmusic') return Response.json({tracks:[
            {id:'other123456',platform:'ytmusic',artist:'Rihanna',title:'Unrelated'},
            {id:'studio12345',platform:'ytmusic',artist:'Rihanna',title:'The Monster',album:'Studio album',duration:230},
            {id:'studio12346',platform:'ytmusic',artist:'Rihanna',title:'The Monster',album:'Another album',duration:229}
          ]});
          if (params.get('platform') === 'youtube') {
            await wait(250);
            return Response.json({tracks:[]});
          }
          return Response.json({tracks:[{id:'123456789',platform:'soundcloud',title:'Uncut',
            artist:'Uploader',duration:180,url:'https://soundcloud.com/artist/uncut'}]});
        };
        try {
          openTrackContextMenu(new MouseEvent('contextmenu',{clientX:240,clientY:240}),state.currentTrack,{row:null,index:0});
          const item=[...document.querySelectorAll('.swayin-ctx-item')].find(x=>/Replace version|Заменить версию/.test(x.textContent));
          if (!item) throw Error('missing Replace version action');
          item.click();
          const dialog=document.querySelector('#version-picker');
          await wait(100);
          const status=dialog.querySelector('[role=status]');
          if (dialog.innerText.includes('The Monster')) throw Error('duplicated recording title');
          dialog.querySelector('[value=youtube]').click();
          if (!dialog.querySelector('[aria-busy=true]') || dialog.querySelector('.version-skeleton').offsetHeight<100) throw Error('missing loading skeleton');
          await wait(350);
          if (status.textContent!==t('No recordings found') || getComputedStyle(status).textAlign!=='center'
            || !parseFloat(getComputedStyle(status.parentElement).borderRadius)) throw Error('missing empty search panel');
          dialog.querySelector('[value=ytmusic]').click();
          await wait(100);
          const matches=dialog.querySelectorAll('.version-results > div');
          if (matches.length!==2 || !matches[0].textContent.includes('Studio album')) throw Error('missing relevant album editions');
          matches[0].querySelector('[data-preview]').click();
          await wait(100);
          if (!matches[0].querySelector('[role=status]')?.textContent.includes('YouTube') ||
              !matches[0].querySelector('[data-login]') || !dialog.querySelector('[data-apply]').disabled)
            throw Error('missing sign-in state on the unavailable recording');
          matches[1].querySelector('input').click();
          if (dialog.querySelector('[data-apply]').disabled) throw Error('cannot choose another recording');
          outage=true;
          dialog.querySelector('[value=soundcloud]').click();
          await wait(100);
          if (!status.textContent.includes('SoundCloud') || !dialog.querySelector('[data-apply]').disabled)
            throw Error('missing SoundCloud error');
          outage=false;
          dialog.querySelector('[value=youtube]').click();
          dialog.querySelector('[value=soundcloud]').click();
          await wait(350);
          const choice=dialog.querySelector('input[name=recording]');
          if (!choice || !dialog.open) throw Error('missing SoundCloud results');
          const main=document.getElementById('native-audio');
          const startPreview=async()=>{
            const button=dialog.querySelector('[data-preview]');
            if (!button) throw Error('missing recording preview button');
            button.click();
            for(let n=0;n<50;n++) {
              const audio=dialog.querySelector('audio');
              if(audio && !audio.paused && audio.currentTime>0 && audio.currentSrc.includes('123456789')) return audio;
              await wait(60);
            }
            throw Error('selected recording did not play');
          };
          const preview=await startPreview();
          const position=main.currentTime;
          if (!choice.checked || !main.paused || !preview.controls) throw Error('preview overlaps main audio');
          preview.pause();
          preview.currentTime=32;
          await wait(120);
          if(Math.abs(preview.currentTime-32)>1 || !preview.paused || main.currentTime!==position) throw Error('preview seek failed');
          dialog.querySelector('[data-cancel]').click();
          await wait(250);
          if(main.paused || main.currentTime<position || main.currentTime>position+2 || preview.getAttribute('src')) throw Error('cancel lost playback position '+JSON.stringify([main.paused,main.currentTime,position,!!preview.getAttribute('src')]));
          if(state.queue[0].id!=='abcdefghijk' || JSON.parse(localStorage.getItem('devsize_playlists'))[0].tracks[0].id!=='abcdefghijk') throw Error('preview changed library');
          openVersionPicker(state.currentTrack,{row:null,index:0});
          await wait(100);
          main.pause();
          const pausedPreview=await startPreview();
          dialog.querySelector('[value=youtube]').click();
          await wait(100);
          if (!main.paused || !pausedPreview.paused || pausedPreview.getAttribute('src')) throw Error('switch resumed a paused track');
          dialog.querySelector('[value=soundcloud]').click();
          await main.play();
          await wait(150);
          const confirmed=await startPreview();
          await wait(100);
          const starts=[];
          document.addEventListener('play',event=>starts.push(event.target.currentSrc),{once:true,capture:true});
          if (state.currentTrack.id!=='abcdefghijk') throw Error('changed before confirmation');
          dialog.querySelector('[data-apply]').click();
          for(let n=0;n<60 && !starts.length;n++) await wait(100);
          if (!starts[0]?.includes('123456789')) throw Error('incorrect stream after confirming preview');
          if(!confirmed.paused || confirmed.getAttribute('src') || el.nativeAudio.paused) throw Error('preview did not hand off to player');
          // Let the version confirmation clear before the next mini-player hit test.
          const deadline = Date.now() + 5000;
          while (document.querySelector('#toast-container .toast-row.success')) {
            if (Date.now() >= deadline) throw Error('Version confirmation did not clear');
            await wait(50);
          }
          const saved=JSON.parse(localStorage.getItem('devsize_playlists'))[0].tracks[0];
          return [queries[0],queries[1]?.[0],saved.title,saved.id,state.queue[0].id,
            document.querySelector('audio').currentSrc.includes('123456789'),dialog.open];
        } finally { window.fetch=original; }
      })()`);
      assert.deepEqual(version,[['soundcloud','Rihanna The Monster'],'youtube','The Monster','123456789','123456789',true,false]);
      console.log('CUSTOM_CHECK SoundCloud version selected');
      if (process.platform === 'win32') {
        const calls = [];
        const flashFrame = win.flashFrame.bind(win);
        win.flashFrame = enabled => { calls.push(enabled); flashFrame(enabled); };
        try {
          assert.equal(win.isFocused(),false);
          win.webContents.emit('media-started-playing');
          assert.deepEqual(calls,[false]);
          assert.equal(win.isFocused(),false);
        } finally { win.flashFrame = flashFrame; }
      }
      if (process.platform === 'win32') {
        const handle = win.getNativeWindowHandle().readBigUInt64LE().toString();
        const inspect = async () => {
          await new Promise(resolve=>setTimeout(resolve,300));
          const region = JSON.parse(require('node:child_process').execFileSync('python',
            [path.join(__dirname,'window-region.py'),handle], {windowsHide:true,encoding:'utf8'}));
          console.log('MINI_REGION',JSON.stringify(region));
          return region;
        };
        assert.ok((await inspect()).snapStyles, 'Main window needs native Windows Snap styles');
        const toggle = () => win.webContents.executeJavaScript('window.toggleMiniWindow()');
        const area = require('electron').screen.getDisplayMatching(win.getBounds()).workArea;
        await toggle();
        assert.ok((await inspect()).topmost, 'Mini player starts above normal windows');
        const lower = () => require('node:util').promisify(require('node:child_process').execFile)(
          'python', [path.join(__dirname,'window-region.py'),handle,'--lower-test-window',String(process.pid)],
          {windowsHide:true,timeout:5000});
        await lower();
        assert.ok((await inspect()).topmost, 'Restore native topmost after Windows lowers the mini player');
        assert.equal(win.isFocused(),false);
        const placed = win.getBounds();
        assert.ok(Math.abs(area.x + area.width - placed.x - placed.width - 16) <= 1, 'Right mini-player margin');
        assert.ok(Math.abs(area.y + area.height - placed.y - placed.height - 16) <= 1, 'Bottom mini-player margin');
        // Test one-pixel corners at 1:1 zoom so Chromium hit tests use whole pixels.
        win.webContents.setZoomFactor(1);
        for (const [width,height] of [[360,64],[260,64],[546,204],[820,240],[420,64]]) {
          win.setSize(width,height);
          const mini = await inspect();
          // A hidden Chromium renderer may still report the preceding window size.
          const zoom = win.webContents.getZoomFactor();
          const ui = await win.webContents.executeJavaScript(`(async () => {
            const deadline = Date.now() + 4000;
            while (Math.abs(innerWidth * ${zoom} - ${width}) > 1 || Math.abs(innerHeight * ${zoom} - ${height}) > 1) {
              if (Date.now() >= deadline) throw new Error('Mini viewport did not resize: ' + innerWidth + 'x' + innerHeight);
              await new Promise(resolve => setTimeout(resolve, 50));
            }
            await new Promise(resolve => requestAnimationFrame(resolve));
            for (const id of ['btn-toggle-fav', 'btn-picked-dislike']) {
              const button = document.getElementById(id);
              const rect = button.getBoundingClientRect();
              if (innerWidth <= 340 ? rect.width !== 0 :
                  rect.width < 24 || document.elementFromPoint(rect.x + rect.width/2, rect.y + rect.height/2)?.closest('button') !== button) {
                throw new Error(id + ' has wrong visibility at ' + innerWidth);
              }
            }
            const controls = [...document.querySelectorAll(
              '#btn-toggle-fav, #btn-picked-dislike, #playbar .playback-controls button'
            )].filter(button => button.getClientRects().length);
            let previousRight = controls[0].getBoundingClientRect().left;
            for (const button of controls) {
              const rect = button.getBoundingClientRect();
              const size = innerWidth <= 360 ? 32 : 36;
              if (rect.width < size || rect.height < size || Math.abs(rect.left - previousRight) > 0.5) {
                throw new Error(button.id + ' has a small or separated target at ' + innerWidth);
              }
              for (const x of [rect.left + 1, rect.right - 1]) {
                for (const y of [rect.top + 1, rect.bottom - 1]) {
                  if (document.elementFromPoint(x, y)?.closest('button') !== button) {
                    throw new Error(button.id + ' missed corner at ' + [x, y]);
                  }
                }
              }
              previousRight = rect.right;
            }
            const back = document.getElementById('btn-mini-player-back');
            const r = back.getBoundingClientRect();
            const bar = document.getElementById('playbar');
            return {
              chromeHidden:[...document.querySelectorAll('.top-nav,.main-content,#sidebar')].every(el=>!el.getClientRects().length),
              radius:getComputedStyle(bar).borderRadius,
              visible:r.width>=24 && r.height>=24 && r.right<=innerWidth &&
                document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('button')===back
            };
          })()`);
          assert.deepEqual({corners:mini.corners,...ui},{corners:[true,true,true,true],chromeHidden:true,radius:'0px',visible:true},'Mini layout at '+width+'x'+height);
          assert.ok(mini.edges.every(Boolean));
        }
        await win.webContents.executeJavaScript(`(async () => {
          const title = document.getElementById('playbar-title');
          const saved = title.textContent;
          const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const moving = () => title.getAnimations().some(a => a.effect.getKeyframes().some(k => k.transform));
          try {
            title.textContent = 'Long title '.repeat(12);
            await frame();
            const motion = !document.documentElement.classList.contains('force-reduced-motion') &&
              matchMedia('(prefers-reduced-motion: no-preference)').matches;
            if (moving() !== motion) {
              throw new Error('Mini title scrolling does not match motion preference');
            }
            title.textContent = 'Short';
            await frame();
            if (moving()) throw new Error('Short mini title should stay still');
          } finally {
            title.textContent = saved;
          }
        })()`);
        await win.webContents.executeJavaScript("document.getElementById('btn-mini-player-back').click()");
        const restored = await inspect();
        assert.equal(restored.topmost,false);
        assert.ok(restored.snapStyles, 'Windows Snap styles must survive mini mode');
        assert.ok(restored.corners.every(Boolean));
        assert.ok(win.getSize()[0]>=800 && !win.isAlwaysOnTop());
        await win.webContents.executeJavaScript('window.electronAPI.minimizeWindow()');
        assert.ok((await inspect()).topmost, 'Automatic mini player starts pinned');
        await lower();
        assert.ok((await inspect()).topmost, 'Automatic mini player recovers native pinning');
        assert.equal(win.isFocused(),false);
        await toggle();
        assert.equal((await inspect()).topmost,false);
        assert.ok(await win.webContents.executeJavaScript(
          "!document.body.classList.contains('mini') && !document.querySelector('audio').paused && !document.getElementById('btn-mini-player-back').offsetWidth"
        ));
      }
      app.exit(0);
    } catch (e) { console.error(e); app.exit(1); }
  });
});
if (mode) require('./test-'+mode+'.js');
require('../src/main/main');
