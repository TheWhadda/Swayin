const {app} = require('electron');
const assert = require('node:assert/strict');

async function exercise() {
  const wait = ms=>new Promise(r=>setTimeout(r,ms));
  for (let i=0;i<100 && !window.applySidebarWidth;i++) await wait(100);
  const a={artist:'ATL',title:'Звёздный лорд',duration:214};
  const b={artist:'David Guetta',title:'Titanium (feat. Sia)',duration:245};
  const incoming=[a,b,{...a,artist:'atl',title:'  Звездный   лорд '},{...b},{...a,duration:280}];
  const url='https://open.spotify.com/playlist/1234567890123456789012';
  const real=window.fetch;
  window.fetch=(u,opts)=>String(u).includes('/api/spotify-import?')
    ? Promise.resolve(Response.json({success:true,name:'Test',tracks:incoming})) : real(u,opts);
  state.playlists=[];
  const decide=async (promise,action,unchanged)=>{
    for(let i=0;i<60;i++){
      const modal=document.querySelector('#duplicate-track-modal[open]');
      if(modal){
        if(!unchanged()) throw Error('Premature write');
        if(action==='cancel') modal.close();
        else modal.querySelector('button[value="'+action+'"]').click();
        await promise;
        return true;
      }
      await wait(25);
    }
    return false;
  };
  if(!await decide(executeUnifiedUrlImport({url}),'skip',()=>!state.playlists.length))
    return 'import skipped the decision, stored '+state.playlists[0]?.tracks.length;
  const pl=state.playlists[0];
  const durations=()=>pl.tracks.map(t=>t.duration).join(',');
  if(durations()!=='214,245,280') return 'wrong retained tracks '+durations();
  pl.tracks[1].manualYouTube=true;
  pl.tracks[1].originalKey='ytmusic:'+pl.tracks[1].id;
  pl.tracks[1].id='VTofYBv-Afk';
  await syncPlaylistTracks(pl);
  if(durations()!=='214,245,280' || pl.tracks[1].id!=='VTofYBv-Afk') return 'sync changed source or duplicates';
  if(!await decide(executeUnifiedUrlImport({url,targetPlId:pl.id}),'cancel',()=>pl.tracks.length===3)
      || pl.tracks.length!==3) return 'cancel failed';
  if(!await decide(runSpotifyImport({playlists:[{name:'File',tracks:incoming}]}),'keep',()=>state.playlists.length===1)
      || state.playlists[1].tracks.length!==5) return 'file import keep failed';
  const first=pl.tracks[0];
  if(!await decide(addTracksToPlaylistWithDuplicateCheck(pl,first),'skip',()=>pl.tracks.length===3)
      || pl.tracks.length!==3) return 'manual skip failed';
  if(!await decide(addTracksToPlaylistWithDuplicateCheck(pl,first),'keep',()=>pl.tracks.length===3)
      || pl.tracks.length!==4) return 'manual keep failed';
  const fresh={id:'fresh',artist:'Test',title:'Fresh'};
  if(!await decide(addTracksToPlaylistWithDuplicateCheck(pl,[fresh,fresh]),'skip',()=>pl.tracks.length===4)
      || pl.tracks.length!==5) return 'batch duplicate missed';
  state.selectedTracks=new Map([['a',first],['b',fresh]]);
  openAddToPlaylistModal([first,fresh]);
  document.querySelector('.playlist-pick-item').click();
  const closed=new Promise(resolve=>document.getElementById('duplicate-track-modal')
    .addEventListener('close',resolve,{once:true}));
  if(!await decide(closed,'cancel',()=>pl.tracks.length===5)) return 'picker missing warning';
  if(state.selectedTracks.size!==2) return 'cancel lost selection';
  const next={name:'Next',tracks:[fresh]};
  const batch=runSpotifyImport({playlists:[{name:'Cancel',tracks:incoming},next]});
  if(!await decide(batch,'cancel',()=>state.playlists.length===2)
      || state.playlists.length!==2) return 'cancel continued importing';
  const distinct=[{...a,spotifyId:'a'.repeat(22)},{...a,spotifyId:'b'.repeat(22)}];
  if(partitionPlaylistTracks([],distinct).unique.length!==2) return 'distinct Spotify IDs merged';
  if(!await decide(executeUnifiedUrlImport({url,targetPlId:pl.id}),'keep',()=>pl.tracks.length===5)
      || pl.tracks.length!==10) return 'keep in existing playlist failed';
  return 'ok';
}

app.on('browser-window-created',(_,win)=>{
  const wc=win.webContents;
  wc.on('did-finish-load',async()=>{
    if(!wc.getURL().endsWith('index.html')) return;
    try {
      assert.ok(wc.isAudioMuted());
      const result=await wc.executeJavaScript('('+exercise.toString()+')()');
      assert.equal(result,'ok');
      console.log('CUSTOM_CHECK duplicates passed');
      app.exit(0);
    } catch(e){console.error(e);app.exit(1);}
  });
});
