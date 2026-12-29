const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const saved={artist:'Хаски',title:'Бит шатает голову',id:'original',duration:231};
const alias={...saved,artist:'Husky',id:'alias'};
const blocked={...saved,artist:'Blocked',id:'bad'};
const fresh={...saved,artist:'Other',id:'new'};

function player() {
  const disk=new Map(), listeners={};
  const list={children:[],style:{},appendChild(row){this.children.push(row)},setAttribute(){},removeAttribute(){}};
  Object.defineProperty(list,'innerHTML',{set(){this.children=[]}});
  const section={classList:{add(){},remove(){},toggle(){}},querySelector(){return null}};
  const reset={addEventListener:(key,fn)=>listeners[key]=fn};
  const ctx=vm.createContext({
    localStorage:{getItem:k=>disk.get(k),setItem:(k,v)=>disk.set(k,v),removeItem:k=>disk.delete(k)},
    state:{favorites:[saved],history:[],playlists:[],currentView:'favorites',queue:[saved,fresh],currentTrack:saved,currentPlaylistId:'p'},
    window:{}, document:{getElementById:id=>id==='btn-reset-recommendations'?reset:id.endsWith('recs-list')?list:section},
    isStaticTikTokTrack:()=>false, isTrackFailedOrUnavailable:()=>false,
    getTrackPlayStats:()=>({plays:1}), getAdv:()=>true, t:String, showToast(){},
    getTrackThumbUrl:()=> 'image', createTrackRow:track=>({track,querySelector:()=>null}),
    fetchPersonalVibe:async()=>true, generateDailyMixes:async()=>true, updateQueueBadge(){},
    fetch:async()=>({json:async()=>({success:true,tracks:[alias,blocked,fresh]})}),
    myWaveCurrentTracks:[], confirm:()=>true
  });
  const load=(module,from,to)=>{
    const text=fs.readFileSync('src/renderer/modules/'+module+'.js','utf8');
    const start=text.indexOf(from),end=text.indexOf(to,start);
    assert.ok(start>=0&&end>start,from);
    vm.runInContext(text.slice(start,end),ctx);
  };
  load('state','function safeJson(', 'var rawCustomPresets');
  load('import','var CYR =','function normalizeForMatch');
  load('library','function hasManualRecording','function getTrackTrims');
  load('library','function getMixFeedback(', 'window.getMixFeedback');
  load('library','function getTitleOnlyKey(', 'function toggleBlockArtist(');
  load('library','function getWaveAvoid(', 'async function generateDailyMixes(');
  load('library','var favoritesRecsCached','var btnRefreshFavoritesRecs');
  load('library','var playlistRecsCache','function updatePlaylistTitleFit');
  load('library','var btnResetRecommendations','var favArtistsFetchGen');
  load('audio','function blendFavoritesIntoWave(', 'async function playMyWave(');
  load('vibe','async function buildVibeBatch','function replenishTunedVibe');
  ctx.localStorage.setItem('swayin_blocked_artists','["Blocked"]');
  return {ctx,list,load,reset:()=>listeners.click({stopPropagation(){}})};
}

test('a fast empty response keeps refresh available and does not poison the cache',async()=>{
  const {ctx,list}=player();
  const success=ctx.fetch;
  ctx.fetch=async()=>({json:async()=>({success:true,tracks:[]})});
  await ctx.loadFavoritesRecommendations();
  assert.match(list.textContent || '',/No new/);
  ctx.fetch=success;
  await ctx.loadFavoritesRecommendations();
  assert.ok(list.children.length);
});

test('partial daily mix failure preserves useful tracks and reports the failed refresh',async()=>{
  const {ctx,load}=player();
  load('library','async function generateDailyMixes(','const startingMixes');
  let count=0;
  const tracks=['A','B','C','D'].map(id=>({id,artist:id,title:id}));
  Object.assign(ctx,{MIX_KEY:'mixes',getLocalDateString:()=>'today',hasEnoughForYouData:()=>true,hashMixSeed:String,
    planMixes:async()=>[{seeds:[saved]},{seeds:[fresh]}],
    fetch:async()=>({json:async()=>++count===1?{success:true,tracks}:{success:false}})});
  const result=await ctx.generateDailyMixes(true);
  assert.equal(count,2);
  assert.equal(result.mixes.length,1);
  assert.ok(ctx.state._mixesLastFailedAt);
});

test('daily mixes use co-occurring artists and avoid overlaps in either refresh order', async () => {
  const {ctx}=player();
  const seeds=['A','B','C','D'].map((artist,i)=>({artist,id:'id'+i,title:'t'+i,weight:5-i}));
  ctx.computeTasteProfile=async()=>({seeds});
  ctx.state.playlists=[{tracks:seeds.slice(0,2)},{tracks:seeds.slice(2)}];
  const plan=await ctx.planMixes();
  assert.deepEqual(Array.from(plan,m=>m.artists.join('')),['AB','CD']);
  const data={day:'today',mixes:[{tracks:[saved,seeds[0]]},{tracks:[fresh,seeds[0]]}]};
  ctx.window.HomeCache={get:()=>data};
  const visible=()=>Array.from(ctx.readTodayCachedMixes('today').mixes,m=>m.tracks.map(t=>t.id).join());
  assert.deepEqual(visible(),['original,id0','new']);
  ctx.setPickedWave([alias]);
  assert.deepEqual(visible(),['id0','new']);
  data.mixes.reverse();
  assert.deepEqual(visible(),['new,id0','']);
  assert.equal(data.mixes[1].tracks.length,2);
});

test('daily mix keeps separate compositions with overlapping titles',()=>{
  const {ctx}=player();
  assert.equal(ctx.isDuplicateOrVariantTrack({...saved,title:'Ночной поезд'},{...saved,title:'Ночной поезд домой'}),false);
  assert.notEqual(ctx.getTrackNormalizedKey('City','Left Alone'),ctx.getTrackNormalizedKey('City','Left Behind'));
  assert.equal(ctx.isArtistBlocked('BlockedVEVO'),true);
});

test('discovery and favorites exclude a saved artist alias and blocked artists',async()=>{
  const {ctx,list}=player();
  await ctx.loadFavoritesRecommendations();
  assert.deepEqual(list.children.map(row=>row.track.id),['new']);
  assert.deepEqual(Array.from(await ctx.buildVibeBatch({mode:'discover'}),t=>t.id),['new']);
});

test('playlist reads current membership and blocks even on a cache hit',async()=>{
  const {ctx,list}=player(),pl={id:'p',tracks:[saved]};
  await ctx.loadPlaylistRecommendations(pl);
  pl.tracks.push(fresh);
  await ctx.loadPlaylistRecommendations(pl);
  assert.deepEqual(list.children,[]);
});

test('temporary failure does not permanently cache an empty list',async()=>{
  const {ctx,list}=player();
  const success=ctx.fetch;
  ctx.fetch=async()=>({json:async()=>({success:false})});
  await ctx.loadFavoritesRecommendations();
  ctx.fetch=success;
  await ctx.loadFavoritesRecommendations();
  assert.ok(list.children.length);
});

test('reset preserves the queue and clears hidden picks',async()=>{
  const {ctx,reset}=player();
  ctx.state.isRadioQueue=true;
  ctx.togglePickedDislike(fresh);
  await reset();
  assert.equal(ctx.state.queue.length,2);
  assert.equal(ctx.isPickedDisliked(fresh),false);
});

test('both radio refills filter blocked artists and aliases against the live queue',async()=>{
  const {ctx,load}=player();
  load('audio','async function extendMyWaveQueue(', 'function blendFavoritesIntoWave(');
  Object.assign(ctx,{isExtendingMyWave:false,el:{},renderQueueView(){}});
  for(const name of ['ensureInfiniteWaveQueue','extendMyWaveQueue']){
    Object.assign(ctx.state,{queue:[saved],queueIndex:0,myWaveActive:true,isRadioQueue:true});
    await ctx[name]();
    assert.deepEqual(ctx.state.queue.map(t=>t.id),['original','new']);
  }
});

test('a hidden track cannot seed recommendations',async()=>{
  const {ctx}=player();
  ctx.togglePickedDislike(saved);
  assert.equal((await ctx.computeTasteProfile()).seeds.length,0);
  assert.ok(ctx.getWaveAvoid().ids.includes(saved.id));
  const requests=[];
  ctx.fetch=async(_,options)=>{
    requests.push(JSON.parse(options.body));
    return {json:async()=>({success:true,tracks:[]})};
  };
  await ctx.buildVibeBatch({mode:'mix'});
  await ctx.loadFavoritesRecommendations();
  for(const payload of requests){
    for (const field of ['history','favorites','seeds']) {
      assert.ok(!(payload[field]||[]).some(track=>track.id===saved.id),field);
    }
  }
});

test('recommendation matching preserves alternate versions and manual recordings',()=>{
  const {ctx}=player();
  for(const extra of [{manualYouTube:true},{duration:255},{title:saved.title+' (Live)'},{title:saved.title+' [Live]'},{artist:'Хаски & Каста'}]){
    assert.ok(ctx.recommendationFilter([saved])({...saved,id:'other',...extra}));
  }
});

test('repeated skips of one favorite do not block the artist or reinsert the favorite',()=>{
  const {ctx}=player();
  ctx.state.history=[{...saved,title:'Another',id:'history'}];
  for(let i=0;i<3;i++)ctx.recordWaveSkip(saved);
  assert.ok(!ctx.getWaveAvoid().artists.includes(saved.artist));
  assert.deepEqual(Array.from(ctx.blendFavoritesIntoWave([fresh])),[fresh]);
});

test('play counts survive the unique history list',async()=>{
  const {ctx}=player();
  ctx.state.history=[fresh];
  const weight=async()=> (await ctx.computeTasteProfile()).seeds.find(t=>t.id===fresh.id).weight;
  const once=await weight();
  ctx.getTrackPlayStats=()=>({plays:8});
  assert.ok(await weight()>once);
});
