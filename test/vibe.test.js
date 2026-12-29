const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const read = name => fs.readFileSync('src/renderer/modules/' + name + '.js', 'utf8');
const song = (title, artist = title, id = title) => ({ id, title, artist });
const old = song('Осень'), saved = song('Rain'), fresh = song('Весна');
function setup() {
  const calls = [];
  const ctx = vm.createContext({
    calls, state: { history: [old], favorites: [saved] }, myWaveCurrentTracks: [],
    document: { getElementById: () => null }, window: {}, homeMode: 'recent',
    availableModes: () => ['wave'], getAdv: () => true, safeJson: () => null,
    computeTasteProfile: async () => ({ seeds: [old] }),
    getWaveAvoid: () => ({ ids: ['skip'], keys: [], artists: ['blocked'] }),
    filterPickedTracks: tracks => tracks.filter(t => t.id !== 'hidden'),
    recommendationFilter: (tracks=[]) => track => !tracks.some(t => t.id === track.id || t.artist === track.artist && t.title === track.title),
    isTrackBlocked: () => false, isArtistBlocked: () => false,
    isTrackFailedOrUnavailable: () => false, getTrackThumbUrl: () => 'cover',
    getTrackCanonicalId: t => t.id, getTrackNormalizedKey: (a,b) => a+'::'+b,
    normalizeArtistName: a => a, blendFavoritesIntoWave: tracks => tracks,
    t:String, localStorage:{setItem:(k,v)=>{ctx.cache=JSON.parse(v)}},
    setPickedWave: tracks => { ctx.result = ctx.state.vibeTracks = tracks; },
    fetch: async url => {
      calls.push(url);
      return { json: async () => ({success:true, tracks: url.includes('/hot') ? [song('Chart')] : ctx.results}) };
    }
  });
  const ui = read('ui');
  const state = read('state');
  if(state.includes('function readWaveCache(')) vm.runInContext(state.slice(state.indexOf('function readWaveCache('),state.indexOf('(async () => {',state.indexOf('function readWaveCache('))),ctx);
  vm.runInContext(ui.slice(ui.indexOf('async function loadHomePage('), ui.indexOf('var vibeGridEl')), ctx);
  vm.runInContext(read('vibe'), ctx);
  return ctx;
}

test('personalized picks warm the first new tracks before play without mutating home data', async () => {
  const ctx = setup();
  const audio = read('audio'), library = read('library');
  const lookups = [];
  const picks = [old, saved, fresh, song('Next'), song('Later')];
  const snapshot = structuredClone(picks);
  Object.assign(ctx, { AbortController, URL, navigator:{onLine:true}, isSameTrack:(a,b)=>a.id===b?.id,
    cachedTrackIds:new Set(), cleanTrackId:String,
    isStaticTikTokTrack:()=>false, hasManualRecording:()=>false, manualSourceParams:()=>'',
    getRamPrefetchedEntry:()=>null, localStorage:{ getItem:()=>null },
    fetch: async (url,options) => {
      lookups.push({id:new URL(url).searchParams.get('id'), priority:options.priority});
      return {json:async()=>({success:true, streamUrl:'http://example.test/stream'})};
    }
  });
  Object.assign(ctx.state, {serverPort:38472, isHotPicks:false});
  vm.runInContext(audio.slice(audio.indexOf('var streamInfoClientInflight'),audio.indexOf('var cfTailAudio')),ctx);
  vm.runInContext(library.slice(library.indexOf('function setPickedWave('),library.indexOf('function updatePickedDislikeButton(')),ctx);
  ctx.setPickedWave(picks);
  ctx.setPickedWave(picks);
  await new Promise(setImmediate);
  assert.deepEqual(lookups, [{id:fresh.id,priority:'low'}, {id:'Next',priority:'low'}]);
  assert.deepEqual(picks, snapshot);
});

test('Start Swayin uses only eligible personalized picks before requesting another batch', async () => {
  const ctx = setup(), handlers = {};
  ctx.initVibePanel({elements:{mode:{}}, querySelector:()=>({}), addEventListener:(name,fn)=>handlers[name]=fn});
  ctx.state.isHotPicks = false;
  ctx.state.vibeTracks = [old, saved, song('Hidden','artist','hidden'), song('Skipped','DJ','skip'),
    song('Blocked','blocked'), fresh, song('Весна','Весна','alternate')];
  ctx.results = [song('Remote')];
  ctx.playTrack = async (track, queue) => { ctx.queue = Array.from(queue); return true; };
  await handlers.change();
  await handlers.submit({preventDefault(){}});
  assert.equal(ctx.calls.length, 0);
  assert.equal(ctx.queue[0], fresh);
  const picks = await ctx.buildVibeBatch({mode:'discover'});
  assert.deepEqual(Array.from(picks), [fresh]);
  ctx.state.isHotPicks = true;
  assert.equal((await ctx.buildVibeBatch({mode:'discover'}))[0].id, 'Remote');
  ctx.state.isHotPicks = false;
  ctx.state.vibeTracks = [saved];
  assert.equal((await ctx.buildVibeBatch({mode:'discover'}))[0].id, 'Remote');
  assert.equal(ctx.calls.length, 2);
});

test('a short batch rejected by the full library filter falls back to normal discovery once', async () => {
  const ctx = setup();
  ctx.state.favorites = [...Array.from({length:25}, (_,i)=>song('Saved '+i)), saved];
  const requests = [];
  ctx.fetch = async (_, options) => {
    const body = JSON.parse(options.body);
    requests.push(body.fastStart);
    return {json:async()=>({success:true, tracks:body.fastStart ? [saved] : [fresh]})};
  };
  const batch = await ctx.buildVibeBatch({mode:'discover'});
  assert.deepEqual(requests,[true,false]);
  assert.deepEqual(Array.from(batch),[fresh]);
});

test('retry skips a failed first home pick but cancellation keeps it eligible', async () => {
  const ctx=setup(), handlers={}, mode={};
  ctx.initVibePanel({elements:{mode}, querySelector:()=>({}), addEventListener:(name,fn)=>handlers[name]=fn});
  mode.value = 'discover';
  const next = song('Next');
  Object.assign(ctx.state, {isHotPicks:false, vibeTracks:[fresh,next]});
  const attempts = [];
  ctx.playTrack = async track => {
    attempts.push(track);
    if (attempts.length === 2) return false;
  };
  for (let i=0; i<3; i++) await handlers.submit({preventDefault(){}});
  assert.deepEqual(attempts, [fresh,fresh,next]);
});

test('familiar mode can retry its only song after a temporary error', async () => {
  const ctx=setup(), handlers={}, mode={};
  ctx.initVibePanel({elements:{mode}, querySelector:()=>({}), addEventListener:(name,fn)=>handlers[name]=fn});
  mode.value = 'familiar';
  ctx.state.favorites = [];
  const attempts = [];
  ctx.playTrack = async track => { attempts.push(track); return false; };
  await handlers.submit({preventDefault(){}});
  await handlers.submit({preventDefault(){}});
  assert.deepEqual(attempts, [old,old]);
});

test('wave flags stay on the original playlist until the first track is ready', async () => {
  const ctx=setup();
  const handlers={};
  ctx.localStorage={removeItem(){}};
  ctx.t=s=>s;
  ctx.playTrack=async()=>false;
  const button={};
  ctx.initVibePanel({elements:{mode:{}}, querySelector:s=>s==='button'?button:{},
    addEventListener:(name,fn)=>handlers[name]=fn});
  ctx.results=[fresh];
  await handlers.submit({preventDefault(){}});
  assert.ok(!ctx.state.myWaveActive && !ctx.state.isRadioQueue && !ctx.state.tunedVibe);
});

test('changing mode cancels only the wave currently waiting for audio', async () => {
  const ctx=setup(), handlers={}, mode={};
  ctx.initVibePanel({elements:{mode}, querySelector:()=>({}),addEventListener:(name,fn)=>handlers[name]=fn});
  const request = {};
  let release, preparing;
  const started = new Promise(resolve=>preparing=resolve);
  ctx.cancelPendingTrackSwitch=()=>{request.cancelled=true};
  ctx.playTrack=async(track,queue,i,context,next,commit)=>{
    request.track=track;
    ctx.state._pendingTrackSwitch=request;
    preparing();
    await new Promise(resolve=>release=resolve);
    if(!request.cancelled) commit();
  };
  ctx.results=[fresh];
  const done=handlers.submit({preventDefault(){}});
  await started;
  mode.value='familiar';
  handlers.change();
  release();
  await done;
  assert.ok(request.cancelled && !ctx.state.myWaveActive);
});

test('chart provenance survives a cache hit and failed refresh', async () => {
  const ctx=setup();
  ctx.results=[];
  await ctx.loadHomePage(true);
  assert.equal(ctx.cache.isHotPicks,true);
  ctx.safeJson=()=>ctx.cache;
  assert.equal(ctx.readWaveCache().tracks[0].title,'Chart');
  ctx.fetch=async()=>{throw Error('offline')};
  await ctx.loadHomePage(true);
  assert.equal(ctx.state.isHotPicks,true);
});

test('mixed mode reports a fallback to familiar songs',async()=>{
  const ctx=setup(),options={mode:'mix'};
  ctx.fetch=async()=>{throw Error('offline')};
  assert.equal((await ctx.buildVibeBatch(options)).length,2);
  assert.equal(options.familiarOnly,true);
});

test('short personalized batch survives instead of switching to charts', async () => {
  const ctx = setup();
  ctx.results = [fresh];
  await ctx.loadHomePage(true);
  assert.deepEqual(Array.from(ctx.result), [fresh]);
  assert.equal(ctx.calls.length, 1);
});

test('familiar stays local and excludes previous queue', async () => {
  const ctx = setup();
  const options = {mode:'familiar'};
  assert.deepEqual(new Set(await ctx.buildVibeBatch(options)), new Set([old,saved]));
  assert.deepEqual(Array.from(await ctx.buildVibeBatch(options, [old,saved])), []);
  assert.equal(ctx.calls.length, 0);
});

test('discover filters the entire library, skips, dislikes and duplicate releases', async () => {
  const ctx = setup();
  ctx.state.history.unshift(...Array.from({length:35}, (_,i)=>song('Song '+i)));
  ctx.results = [song('Осень','Осень','single'), fresh, saved, song('Rain','Rain','album'),
    song('Sky','blocked'), song('Sun','Sun','skip'), song('Day','Day','hidden'),
    song('Night'), song('Night','Night','other'), {...song('Москва'), language:'en'}, song('123')];
  const options = {mode:'discover'};
  const batch = await ctx.buildVibeBatch(options);
  assert.deepEqual(Array.from(batch, t=>t.title), ['Весна','Night','Москва','123']);
  assert.deepEqual(Array.from(await ctx.buildVibeBatch(options, batch)), []);
});

test('balanced includes both pools and separates consecutive artists when possible', async () => {
  const ctx = setup();
  ctx.results = [song('One','A'), song('Two','A'), song('Three','B')];
  const batch = await ctx.buildVibeBatch({mode:'mix'});
  assert.ok(batch.includes(old) || batch.includes(saved));
  assert.ok(batch.includes(ctx.results[0]));
  assert.ok(batch.every((t,i)=>!i || t.artist !== batch[i-1].artist));
});

test('both replenishment paths honor active filters and reject stale batches', async () => {
  const ctx = setup();
  const audio = read('audio');
  vm.runInContext(audio.slice(audio.indexOf('async function extendMyWaveQueue('), audio.indexOf('function blendFavoritesIntoWave(')), ctx);
  const queue = [old,saved];
  Object.assign(ctx.state, {queue, queueIndex:0, myWaveActive:true, isRadioQueue:true,
    tunedVibe: {mode:'familiar'}});
  Object.assign(ctx, {isExtendingMyWave:false, updateQueueBadge(){}, renderQueueView(){}});
  let warmed = 0;
  ctx.prefetchUpcomingQueueStreams = () => { warmed++; };
  ctx.state.isPlaying = true;
  ctx.state.favorites.push(fresh);
  await ctx.ensureInfiniteWaveQueue();
  assert.deepEqual(queue, [old,saved,fresh]);
  assert.equal(warmed, 1);
  assert.equal(ctx.calls.length, 0);
  ctx.state.favorites.push(song('Зима'));
  const pending = ctx.extendMyWaveQueue();
  ctx.state.queue = [saved];
  await pending;
  assert.deepEqual(ctx.state.queue, [saved]);
  assert.equal(warmed, 1);
});

test('history autoplay flags cannot prevent replacing the queue', async () => {
  const ctx = setup();
  const entry = {...old, _isAutoplay:true};
  ctx.state.history = [entry];
  ctx.state.favorites = [];
  const [first] = await ctx.buildVibeBatch({mode:'familiar'});
  assert.equal(first._isAutoplay, undefined);
  assert.equal(entry._isAutoplay, true);
});

for (const path of ['extendMyWaveQueue','ensureInfiniteWaveQueue']) {
  test(path + ' discards an earlier radio response when the queue changes', async () => {
    const ctx = setup();
    const audio = read('audio');
    vm.runInContext(audio.slice(audio.indexOf('async function extendMyWaveQueue('), audio.indexOf('function blendFavoritesIntoWave(')), ctx);
    Object.assign(ctx.state, {queue:[old], queueIndex:0, myWaveActive:true, isRadioQueue:true});
    Object.assign(ctx, {isExtendingMyWave:false, updateQueueBadge(){}, renderQueueView(){}, el:{}});
    ctx.fetch = async () => ({json: async () => {
      ctx.state.queue = [saved];
      return {success:true, tracks:[fresh]};
    }});
    await ctx[path]();
    assert.deepEqual(ctx.state.queue, [saved]);
  });
}

test('legacy language settings never trigger lyrics requests when starting or refilling a wave', async () => {
  const ctx = setup();
  ctx.state.serverPort = 1234;
  ctx.results = [fresh, song('Midnight')];
  const options = {mode:'discover', language:'native', native:'ru'};
  const batch = await ctx.buildVibeBatch(options);
  ctx.results = [song('Sunrise')];
  const next = await ctx.buildVibeBatch(options, batch);
  assert.deepEqual(ctx.calls, Array(2).fill('http://127.0.0.1:1234/api/vibe'));
  assert.deepEqual([...batch,...next].map(t=>t.title),['Весна','Midnight','Sunrise']);
});

test('home keeps the saved selection and drops obsolete language data', () => {
  const ctx = setup();
  const storage = new Map([
    ['swayin_vibe_preferences', JSON.stringify({mode:'familiar', language:'foreign', native:'ru'})],
    ['swayin_cache_wave_languages_v1','old cache']
  ]);
  ctx.localStorage = {getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
  ctx.safeJson = key=>JSON.parse(storage.get(key));
  const form = {elements:{mode:{}},querySelector:()=>({}),addEventListener(){}};
  ctx.initVibePanel(form);
  assert.equal(form.elements.mode.value,'familiar');
  assert.equal(storage.has('swayin_cache_wave_languages_v1'),false);
  assert.deepEqual(JSON.parse(storage.get('swayin_vibe_preferences')),{mode:'familiar'});
});
