const {app} = require('electron');
const assert = require('node:assert/strict');

async function exercise() {
  const wait = ms=>new Promise(resolve=>setTimeout(resolve,ms));
  for (let i=0;i<100 && !window.applySidebarWidth;i++) await wait(100);
  const byId = id=>document.getElementById(id);
  const select = (target=document.body,options={})=>{
    const event = new KeyboardEvent('keydown',{code:'KeyA',key:'a',ctrlKey:true,
      bubbles:true,cancelable:true,...options});
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const tracks = Array.from({length:117},(_,i)=>({
    id:'test_'+i,title:'Song '+i,artist:i===3?'Match':'Fixture',duration:60,platform:'youtube'
  }));
  tracks[113]=tracks[3];
  const pl = {id:'selection',name:'Test',tracks};
  state.playlists=[pl,{id:'empty',name:'Empty',tracks:[]}];
  const liked = JSON.stringify(state.favorites);
  const playing = state.currentTrack;
  openPlaylistDetail(pl.id);
  await wait(450);
  const list = byId('playlist-tracks-list');
  const bar = byId('bulk-select-bar');
  const rows = ()=>[...list.querySelectorAll('.track-row')];
  const count = ()=>state.selectedTracks.size;
  if (!rows().length || rows().length>=tracks.length) return 'expected a virtualized playlist';
  if (!select(rows()[0],{key:'\u0444'}) || count()!==117) return 'Ctrl+A missed tracks';
  if (bar.classList.contains('hidden') || !byId('btn-bulk-add-fav').getClientRects().length ||
      !rows().every(row=>row.classList.contains('track-selected'))) return 'selection UI missing';
  if (!select() || !select(document.body,{repeat:true}) || count()!==117) return 'repeat toggled selection';
  rows()[0].dispatchEvent(new MouseEvent('click',{ctrlKey:true,bubbles:true}));
  if (count()!==116 || !select() || count()!==117) return 'partial selection not restored';
  document.body.dispatchEvent(new KeyboardEvent('keydown',{code:'Escape',key:'Escape',bubbles:true}));
  if (count() || !bar.classList.contains('hidden')) return 'Escape failed';
  if (select(byId('right-panel')) || count()) return 'selected behind side panel';
  const field = byId('playlist-search-input');
  byId('btn-toggle-playlist-search').click();
  field.focus();
  field.value='Match';
  field.dispatchEvent(new Event('input',{bubbles:true}));
  if (document.activeElement!==field || select(field) || select() || count()) return 'shortcuts consumed text editing';
  field.blur();
  if (select(document.body,{shiftKey:true}) || select(document.body,{altKey:true}) ||
      select(document.body,{isComposing:true}) || count()) return 'wrong shortcut';
  if (!select() || count()!==2 || !state.selectedTracks.has('pl_idx::selection::3') ||
      !state.selectedTracks.has('pl_idx::selection::113')) return 'filter or duplicate lost';
  byId('btn-bulk-select-all').click();
  if (count()) return 'existing toggle failed';
  openSettingsModal('home');
  if (select() || count()) return 'selected behind settings';
  closeSettingsModal();
  await wait(250);
  field.value='';
  openPlaylistDetail('empty');
  if (select() || count()) return 'selected stale rows';
  const small = {id:'small',name:'Small',tracks:[tracks[0]]};
  state.playlists.push(small);
  openPlaylistDetail(small.id);
  await addTracksToPlaylistWithDuplicateCheck(small,tracks[1]);
  if (!select() || count()!==2) return 'missed a freshly inserted row';
  if (JSON.stringify(state.favorites)!==liked || state.currentTrack!==playing || pl.tracks.length!==117)
    return 'unexpected side effect';
  return 'ok';
}

app.on('browser-window-created',(_,win)=>{
  const wc = win.webContents;
  wc.on('did-finish-load',async()=>{
    if (!wc.getURL().endsWith('index.html')) return;
    try {
      assert.ok(wc.isAudioMuted());
      const result = await wc.executeJavaScript('('+exercise.toString()+')()');
      assert.equal(result,'ok');
      console.log('CUSTOM_CHECK playlist selection passed');
      app.exit(0);
    } catch (e) {console.error(e);app.exit(1);}
  });
});
