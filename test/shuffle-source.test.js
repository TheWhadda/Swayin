const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const single = {id:'sp_abcdefgh', title:'Song', artist:'A', platform:'ytmusic', duration:165};
const other = {...single, id:'sp_other123', title:'Other'};
const stale = {...single, id:'sp_old12345', duration:266, resolvedYtId:'old-video01', _preloadedStreamUrl:'stale'};
const url = 'https://youtu.be/VTofYBv-Afk';
function setup(owner = 'list') {
  const pl = {id:'list', syncUrl:'https://open.spotify.com/playlist/test', tracks:[{...single},{...other}]};
  const state = {playlists:[pl],queue:[{...other},{...stale}],queueIndex:0,currentTrack:other,
    queuePlaylistId:owner, isShuffle:true, _shuffleOrder:[0,1]};
  const form = {}, field = {select(){}, focus(){}}, picker = {showModal(){},close(){},
    querySelector:sel=>sel==='form'?form:sel==='input'?field:{}};
  const disk = {};
  const starts = [];
  const ctx = {window:{},URL,state,console,starts,playTrack(...args){ starts.push(args); },document:{getElementById:()=>picker},el:{nativeAudio:{currentTime:8,getAttribute:()=> 'old-stream'}},
    localStorage:{setItem:(key,value)=>{disk[key]=JSON.parse(value)}},isStaticTikTokTrack:()=>false,
    stampAddedAt:t=>t,renderPlaylistsList(){},openPlaylistDetail(){},showToast(){},updateQueueBadge(){},
    fetch:async()=>({ok:true,json:async()=>({success:true,tracks:ctx.remote})}),matchSpotifyTracks:async tracks=>tracks};
  function load(module,first,last) {
    const source=fs.readFileSync('src/renderer/modules/'+module+'.js','utf8');
    const start=source.indexOf(first);
    vm.runInNewContext(source.slice(start,source.indexOf(last,start)),ctx);
  }
  load('library','function replaceYouTubeSource','function isSameFavoriteTrack');
  load('library','async function syncPlaylistTracks','setInterval(async');
  load('ui','function editPlaylistSource','function openTrackContextMenu');
  load('audio','function saveLastPlaybackState','async function playTrack(');
  load('audio','function togglePlayPause()', "window.addEventListener('keydown'");
  function edit() {
    ctx.editPlaylistSource(pl,pl.tracks[0]);
    field.value=url;
    form.onsubmit({preventDefault(){}});
  }
  return {ctx,pl,state,edit,disk};
}

test('sync keeps manual YouTube source after Spotify generates another temporary ID',async()=>{
  const {ctx,pl,edit}=setup();
  edit();
  ctx.remote=[other,stale];
  await ctx.syncPlaylistTracks(pl);
  assert.equal(pl.tracks[1].id,'VTofYBv-Afk');
  assert.equal(pl.tracks[1].manualYouTube,true);
});

test('edit replaces a detached shuffled entry, including the saved snapshot',()=>{
  const {state,edit,disk}=setup();
  edit();
  assert.equal(state.queue[1].id,'VTofYBv-Afk');
  assert.equal(state.queue[1]._preloadedStreamUrl,undefined);
  assert.deepEqual(state._shuffleOrder,[0,1]);
  assert.equal(disk.swayin_last_playback_state.queue[1].id,'VTofYBv-Afk');
  assert.equal(disk.swayin_last_playback_state.playlistId,'list');
});

test('another playlist with the same song keeps its own source',()=>{
  const {state,edit}=setup('other-list');
  edit();
  assert.equal(state.queue[1].id,stale.id);
});

test('sync never guesses between different recordings with identical names',async()=>{
  const {ctx,pl,edit}=setup();
  edit();
  ctx.remote=[stale,{...stale,id:'sp_another1'}];
  await ctx.syncPlaylistTracks(pl);
  assert.deepEqual(Array.from(pl.tracks,t=>t.id),['sp_old12345','sp_another1']);
});

test('legacy shuffle snapshot reconnects only to one fully matching playlist',()=>{
  const {ctx,state,pl,edit}=setup();
  const saved={queue:structuredClone(state.queue),queueIndex:1,track:{...stale},currentTime:41};
  edit();
  state.queuePlaylistId=null;
  ctx.restorePlaylistSources(saved);
  assert.equal(state.queuePlaylistId,pl.id);
  assert.equal(saved.queue[1].id,'VTofYBv-Afk');
  assert.equal(saved.track.id,'VTofYBv-Afk');
  assert.equal(saved.currentTime,0);
  state.playlists.push({...pl,id:'also'});
  const ambiguous={queue:[other,stale]};
  ctx.restorePlaylistSources(ambiguous);
  assert.equal(ambiguous.queue[1].id,stale.id);
});

test('replacing the playing copy does not resume its position on the new recording',()=>{
  const {state,edit,disk}=setup();
  state.currentTrack=state.queue[1];
  state.queueIndex=1;
  edit();
  assert.equal(state.currentTrack.id,stale.id);
  assert.equal(disk.swayin_last_playback_state.track.id,'VTofYBv-Afk');
  assert.equal(disk.swayin_last_playback_state.currentTime,0);
});

test('only the source playlist can override a restored queue',()=>{
  const {ctx,edit}=setup();
  edit();
  for (const playlistId of ['missing',null]) {
    const saved={playlistId,queue:[other,stale]};
    ctx.restorePlaylistSources(saved);
    assert.equal(saved.queue[1].id,stale.id);
  }
});

test('saving an unrelated playing track never substitutes a manual queue neighbor',()=>{
  const {ctx,state,edit,disk}=setup();
  edit();
  state.queueIndex=1;
  ctx.saveLastPlaybackState();
  assert.equal(disk.swayin_last_playback_state.track.id,other.id);
});

test('legacy subset from another context cannot acquire playlist overrides',()=>{
  const {ctx,state,pl,edit}=setup();
  edit();
  state.queuePlaylistId=null;
  pl.tracks.push({...other,id:'third',title:'Third'});
  const saved={queue:[other,stale]};
  ctx.restorePlaylistSources(saved);
  assert.equal(saved.queue[1].id,stale.id);
  assert.equal(state.queuePlaylistId,null);
});

test('saved shuffle window includes the playing track past index 39',()=>{
  const {ctx,state,disk}=setup();
  state.queue=Array.from({length:117},(_,i)=>({...other,id:String(i)}));
  state.queueIndex=84;
  state.currentTrack=state.queue[84];
  ctx.saveLastPlaybackState();
  const saved=disk.swayin_last_playback_state;
  assert.equal(saved.queue.length,40);
  assert.equal(saved.queue[saved.queueIndex]?.id,'84');
  assert.equal(saved.queue[saved.queueIndex+1]?.id,'85');
});

test('legacy 40-track prefix of a long playlist can still use the correct manual source',()=>{
  const {ctx,state,pl,edit}=setup();
  edit();
  for(let i=2;i<117;i++) pl.tracks.push({...other,title:'Other '+i,id:String(i)});
  const saved={queue:[stale,...pl.tracks.slice(1,40)]};
  state.queuePlaylistId=null;
  ctx.restorePlaylistSources(saved);
  assert.equal(saved.queue[0].id,'VTofYBv-Afk');
  assert.equal(state.queuePlaylistId,pl.id);
});

test('saving the active source starts its replacement once in the same shuffled queue',()=>{
  const {ctx,state,edit}=setup();
  state.currentTrack=state.queue[1];
  state.queueIndex=1;
  state.isPlaying=true;
  const queue=state.queue;
  edit();
  assert.equal(ctx.starts.length,1);
  const [track,list,index]=ctx.starts[0];
  assert.equal(track.id,'VTofYBv-Afk');
  assert.equal(list,queue);
  assert.equal(index,1);
  assert.equal(list[index],track);
});

test('a paused edit is silent until Play and drops the stale resume time',()=>{
  const {ctx,state,edit}=setup();
  state.currentTrack=state.queue[1];
  state.queueIndex=1;
  state._pendingResumeTime=83;
  edit();
  assert.equal(ctx.starts.length,0);
  ctx.playSmooth=()=>ctx.starts.push([state.currentTrack]);
  ctx.togglePlayPause();
  assert.equal(ctx.starts[0][0].id,'VTofYBv-Afk');
  assert.equal(state._pendingResumeTime,0);
});

test('editing a different entry leaves background playback alone',()=>{
  const {ctx,state,edit}=setup();
  state.isPlaying=true;
  edit();
  assert.equal(ctx.starts.length,0);
});

for (const stage of ['request','metadata']) {
  test('late '+stage+' cannot seek a replacement to the old position',async()=>{
    const {ctx,state,edit}=setup();
    state.currentTrack=state.queue[1];
    state.queueIndex=1;
    state._pendingResumeTime=50;
    state.loadToken=0;
    state.isLoadingTrack=true;
    let metadata, finish;
    const pending=new Promise(resolve=>{finish=resolve;});
    ctx.el.nativeAudio={getAttribute:()=>null,currentTime:0,readyState:0,
      addEventListener:(name,cb)=>{metadata=cb;}};
    ctx.playTrack=track=>{
      state.currentTrack=track;
      state.loadToken++;
      return pending;
    };
    ctx.togglePlayPause();
    if (stage==='metadata') {finish();await pending;}
    edit();
    if (stage==='request') {finish();await pending;}
    metadata?.();
    assert.equal(ctx.el.nativeAudio.currentTime,0);
  });
}

test('pause during stream lookup cancels the request even with no audio source', () => {
  const {ctx,state}=setup();
  state.currentAbortController=new AbortController();
  state.isLoadingTrack=true;
  ctx.el.nativeAudio.getAttribute=()=>null;
  ctx.playTrack=async track=>ctx.starts.push(track);
  ctx.clearPlaybackLoadingUI=ctx.pauseSmooth=ctx.updatePlayPauseButton=()=>{};
  ctx.togglePlayPause();
  assert.equal(state.currentAbortController.signal.aborted,true);
  assert.equal(ctx.starts.length,0);
});

test('restored shuffle keeps a manually selected SoundCloud recording through sync',async()=>{
  const {ctx,pl,state}=setup();
  const chosen={...single,id:'123456789',platform:'soundcloud',manualSoundCloud:true,
    url:'https://soundcloud.com/a/uncut',originalKey:'ytmusic:'+single.id};
  pl.tracks[0]=chosen;
  ctx.restorePlaylistSources({queue:state.queue,playlistId:pl.id,queueIndex:0,track:other});
  assert.equal(state.queue[1].id,chosen.id);
  ctx.remote=[other,stale];
  await ctx.syncPlaylistTracks(pl);
  assert.equal(pl.tracks[1].url,chosen.url);
});
