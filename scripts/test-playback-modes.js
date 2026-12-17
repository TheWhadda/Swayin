const {app} = require('electron');
const assert = require('node:assert/strict');

async function exercise(phase) {
  for (let i=0; i<100 && !window.applySidebarWidth; i++) await new Promise(r=>setTimeout(r,100));
  const failures = [];
  const button = name => document.getElementById('btn-' + name);
  const modes = ['shuffle','repeat'];
  const check = (step, enabled) => {
    for (const mode of modes) {
      const active = mode === 'shuffle' ? state.isShuffle : state.isRepeat;
      if (active !== enabled || localStorage.getItem('swayin_' + mode) !== (enabled ? '1' : '0') ||
          !['','tvk-'].every(prefix=>button(prefix+mode).classList.contains('active') === enabled))
        failures.push(step + ' ' + mode);
    }
  };
  if (phase) check('restore', phase === 1);
  if (phase === 2) return failures;
  if (phase === 1) {
    for (const mode of modes) button('tvk-'+mode).click();
    await Promise.resolve();
    check('explicit off',false);
  } else {
    for (const key of ['h','r']) {
      const mode = key === 'h' ? 'shuffle' : 'repeat';
      if (button(mode).classList.contains('active')) button(mode).click();
      const press = repeat => document.body.dispatchEvent(new KeyboardEvent('keydown',
        {key,code:'Key'+key.toUpperCase(),repeat,bubbles:true,cancelable:true}));
      press(false);
      if (!button(mode).classList.contains('active')) failures.push('first ' + key);
      press(true);
      if (!button(mode).classList.contains('active')) {
        failures.push('held ' + key);
        button(mode).click();
      }
    }
  }
  const tracks = ['a','b'].map(title=>({id:'modes-'+title,title,artist:'Fixture',platform:'local',duration:30}));
  state.playlists = [{id:'mix',name:'Mix',tracks}];
  state.currentPlaylistId = 'mix';
  state.favorites = tracks;
  state.localTracks = tracks;
  let played;
  window.playTrack = (track,queue,index,context) => {
    played = context + ':' + track.id;
    if (queue.map(t=>t.id).join(',') !== 'modes-a,modes-b' || queue[index] !== track)
      failures.push(context + ' lost original queue or position');
  };
  window.smartShuffleList = list => [...list].reverse();
  for (const context of ['playlist','local','favorites','album']) {
    if (context === 'album') await openAlbum({id:'modes-album',title:'Collection',artist:'Fixture',tracks});
    button('play-'+context).click();
    await Promise.resolve();
    check(context,!phase);
    if (played !== context + (phase ? ':modes-a' : ':modes-b')) failures.push(context + ' started ' + played);
    if (!phase && !state.isShuffle) button('shuffle').click();
  }
  await window.__swayinFlushIdbStorage?.();
  return failures;
}

app.on('browser-window-created', (_,win) => {
  let phase = 0;
  const wc = win.webContents;
  wc.on('did-finish-load',async () => {
    if (!wc.getURL().endsWith('index.html')) return;
    try {
      assert.ok(wc.isAudioMuted());
      const failures = await wc.executeJavaScript('('+exercise.toString()+')('+phase+')');
      assert.deepEqual(failures,[], 'phase '+phase+': '+failures.join(', '));
      if (++phase < 3) return wc.reload();
      console.log('CUSTOM_CHECK playback modes passed');
      app.exit(0);
    } catch (e) { console.error(e); app.exit(1); }
  });
});
