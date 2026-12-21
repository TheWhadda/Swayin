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
    AbortSignal, URLSearchParams, lyricsSessionCache: new Map(), wordsSessionCache: new Map(),
    getRejectedLyricsForTrack: () => null, localStorage: {getItem: () => null},
    calls, state: { history: [old], favorites: [saved] }, myWaveCurrentTracks: [],
    document: { getElementById: () => null }, window: {}, homeMode: 'recent',
    availableModes: () => ['wave'], getAdv: () => true, safeJson: () => null,
    computeTasteProfile: async () => ({ seeds: [old] }),
    getWaveAvoid: () => ({ ids: ['skip'], keys: [], artists: ['blocked'] }),
    filterPickedTracks: tracks => tracks.filter(t => t.id !== 'hidden'),
    isTrackBlocked: () => false, isArtistBlocked: () => false,
    isTrackFailedOrUnavailable: () => false, getTrackThumbUrl: () => 'cover',
    getTrackCanonicalId: t => t.id, getTrackNormalizedKey: (a,b) => a+'::'+b,
    normalizeArtistName: a => a, blendFavoritesIntoWave: tracks => tracks,
    setPickedWave: tracks => { ctx.result = tracks; },
    fetch: async url => {
      calls.push(url);
      return { json: async () => ({success:true, tracks: url.includes('/hot') ? [song('Chart')] : ctx.results}) };
    }
  });
  const ui = read('ui');
  vm.runInContext(ui.slice(ui.indexOf('async function loadHomePage('), ui.indexOf('var vibeGridEl')), ctx);
  const library = read('library');
  vm.runInContext(library.slice(library.indexOf('function hashMixSeed('), library.indexOf('function pickedIdentity(')), ctx);
  vm.runInContext(read('vibe'), ctx, {
    filename: require.resolve('../src/renderer/modules/vibe.js'),
    importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER
  });
  return ctx;
}

test('short personalized batch survives instead of switching to charts', async () => {
  const ctx = setup();
  ctx.results = [fresh];
  await ctx.loadHomePage(true);
  assert.deepEqual(Array.from(ctx.result), [fresh]);
  assert.equal(ctx.calls.length, 1);
});

test('familiar stays local and respects language and previous queue', async () => {
  const ctx = setup();
  const options = {mode:'familiar', language:'native', native:'ru'};
  assert.deepEqual(Array.from(await ctx.buildVibeBatch(options)), [old]);
  assert.deepEqual(Array.from(await ctx.buildVibeBatch(options, [old])), []);
  assert.equal(ctx.calls.length, 0);
});

test('discover filters the entire library, skips, dislikes, language and duplicate releases', async () => {
  const ctx = setup();
  ctx.state.history.unshift(...Array.from({length:35}, (_,i)=>song('Song '+i)));
  ctx.results = [song('Осень','Осень','single'), fresh, saved, song('Rain','Rain','album'),
    song('Sky','blocked'), song('Sun','Sun','skip'), song('Day','Day','hidden'),
    song('Night'), song('Night','Night','other'), {...song('Москва'), language:'en'}, song('123')];
  const options = {mode:'discover', language:'foreign', native:'ru'};
  const batch = await ctx.buildVibeBatch(options);
  assert.deepEqual(Array.from(batch, t=>t.title), ['Night','Москва']);
  assert.deepEqual(Array.from(await ctx.buildVibeBatch(options, batch)), []);
});

test('balanced includes both pools and separates consecutive artists when possible', async () => {
  const ctx = setup();
  ctx.results = [song('One','A'), song('Two','A'), song('Three','B')];
  const batch = await ctx.buildVibeBatch({mode:'mix', language:'any', native:'en'});
  assert.ok(batch.includes(old) || batch.includes(saved));
  assert.ok(batch.includes(ctx.results[0]));
  assert.ok(batch.every((t,i)=>!i || t.artist !== batch[i-1].artist));
});

test('both replenishment paths honor active filters and reject stale batches', async () => {
  const ctx = setup();
  const audio = read('audio');
  vm.runInContext(audio.slice(audio.indexOf('async function extendMyWaveQueue('), audio.indexOf('function blendFavoritesIntoWave(')), ctx);
  const queue = [old];
  Object.assign(ctx.state, {queue, queueIndex:0, myWaveActive:true, isRadioQueue:true,
    tunedVibe: {mode:'familiar', language:'native', native:'ru'}});
  Object.assign(ctx, {isExtendingMyWave:false, updateQueueBadge(){}, renderQueueView(){}});
  ctx.state.favorites.push(fresh);
  await ctx.ensureInfiniteWaveQueue();
  assert.deepEqual(queue, [old,fresh]);
  assert.equal(ctx.calls.length, 0);
  ctx.state.favorites.push(song('Зима'));
  const pending = ctx.extendMyWaveQueue();
  ctx.state.queue = [saved];
  await pending;
  assert.deepEqual(ctx.state.queue, [saved]);
});

test('history autoplay flags cannot prevent replacing the queue', async () => {
  const ctx = setup();
  const entry = {...old, _isAutoplay:true};
  ctx.state.history = [entry];
  const [first] = await ctx.buildVibeBatch({mode:'familiar', language:'native', native:'ru'});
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

const russian = '[ar:Foreign artist]\n[00:04.12]<00:05.00>Я иду домой по улице и вижу свет в твоём окне';
const english = 'I will be waiting here for you in the morning';
const nativeRu = {mode:'familiar', language:'native', native:'ru'};

test('original timed or session lyrics win over title, translations and metadata', async () => {
  const ctx = setup();
  const rain = {...saved, language:'en', syncedLyrics:russian, translation:english};
  ctx.state.favorites = [rain];
  ctx.lyricsSessionCache.set(old.id + ':auto',{lyrics:english});
  assert.deepEqual(Array.from(await ctx.buildVibeBatch(nativeRu)), [rain]);
});

test('discoveries and refills use lyrics, including non-English Latin text', async () => {
  const ctx = setup();
  ctx.state.serverPort = 1234;
  ctx.results = [song('Moon'),song('На берегу'),song('Blue')];
  const lyrics = [russian, english, 'Esta noche quiero cantar contigo para siempre'];
  const fetchVibe = ctx.fetch;
  ctx.fetch = async url => {
    if (!url.includes('/api/lyrics?')) return fetchVibe(url);
    const title = new URL(url).searchParams.get('title');
    return {json:async()=>({success:true,lyrics:lyrics[ctx.results.findIndex(t=>t.title===title)]})};
  };
  const options = {mode:'discover', language:'native', native:'en'};
  assert.deepEqual(Array.from(await ctx.buildVibeBatch(options)), [ctx.results[1]]);
  assert.deepEqual(Array.from(await ctx.buildVibeBatch({...options,language:'foreign'}, [ctx.results[0]])), [ctx.results[2]]);
});

test('offline lyrics use local endpoint only and rejected lyrics fall back to metadata', async () => {
  const ctx = setup();
  ctx.state.serverPort = 1234;
  ctx.getAdv = () => false;
  ctx.getRejectedLyricsForTrack = track => track.id === old.id ? {} : null;
  ctx.isLyricsCandidateRejected = () => true;
  ctx.state.history = [{...old,languageCode:'en-US'}];
  ctx.fetch = async url => {
    ctx.calls.push(new URL(url).searchParams.get('online'));
    return {json:async()=>({success:true,lyrics:russian})};
  };
  assert.deepEqual(Array.from(await ctx.buildVibeBatch(nativeRu)), [saved]);
  assert.deepEqual(ctx.calls,['0','0']);
});

test('any language avoids lyric lookups and lookup failure keeps title fallback', async () => {
  const ctx = setup();
  ctx.state.serverPort = 1234;
  ctx.fetch = async () => { ctx.calls.push('failed'); throw Error('timeout'); };
  await ctx.buildVibeBatch({...nativeRu,language:'any'});
  assert.equal(ctx.calls.length,0);
  assert.deepEqual(Array.from(await ctx.buildVibeBatch(nativeRu)), [old]);
  assert.equal(ctx.calls.length,2);
});

test('wave reads original word lines and ignores empty LRC headers', async () => {
  const ctx = setup();
  ctx.wordsSessionCache.set(old.id,{fullLines:[{text:'Ми з тобою будемо разом і підемо додому коли прийде весна'}]});
  ctx.state.favorites = [{...saved, lyrics:'[ar:Очень длинное русское имя]\n[00:04.00]'}];
  const uk = {...nativeRu,native:'uk'};
  assert.deepEqual(Array.from(await ctx.buildVibeBatch(uk)),[old]);
  assert.deepEqual(Array.from(await ctx.buildVibeBatch(nativeRu)),[]);
});

test('lyrics lookups have a shared timeout and a bounded online budget', async () => {
  const ctx = setup();
  ctx.state.serverPort = 1234;
  ctx.results = Array.from({length:16},(_,i)=>song('New '+i));
  ctx.fetch = async (url,init) => {
    if (url.includes('/api/vibe')) return {json:async()=>({success:true,tracks:ctx.results})};
    ctx.calls.push({online:new URL(url).searchParams.get('online'),preview:new URL(url).searchParams.get('preview'),signal:init.signal});
    return {json:async()=>({success:true, lyrics:''})};
  };
  await ctx.buildVibeBatch({...nativeRu,mode:'discover'});
  assert.equal(ctx.calls.filter(entry=>entry.online==='1').length,6);
  assert.ok(ctx.calls.every(entry=>entry.preview==='1' && entry.signal instanceof AbortSignal));
  assert.equal(new Set(ctx.calls.map(entry=>entry.signal)).size,2);
});

for (const timing of ['before','during']) {
  test('online deadline '+timing+' disk lookup preserves saved lyrics', async () => {
    const ctx = setup();
    ctx.state.serverPort = 1234;
    ctx.results = Array.from({length:7},(_,i)=>song('New '+i));
    const deadline = new AbortController();
    ctx.AbortSignal = {timeout: ms => ms === 2200 ? deadline.signal : AbortSignal.timeout(ms)};
    ctx.fetch = async (url,init) => {
      if (url.includes('/api/vibe')) return {json:async()=>({success:true,tracks:ctx.results})};
      const params = new URL(url).searchParams;
      if (params.get('online') === '1') {
        await Promise.resolve();
        if (timing === 'before') {
          deadline.abort();
          throw Error('timeout');
        }
        return {json:async()=>({success:true,lyrics:''})};
      }
      deadline.abort();
      init.signal.throwIfAborted();
      return {json:async()=>({success:true, lyrics:russian})};
    };
    assert.deepEqual(Array.from(await ctx.buildVibeBatch({...nativeRu,mode:'discover'})), [ctx.results[6]]);
  });
}

test('speculative lyrics never replace playback cache or saved files', async () => {
  const server = fs.readFileSync('src/server/server.js','utf8');
  const writes = [];
  const ctx = vm.createContext({
    lyricsCache:new Map(), fs:{existsSync:()=>false,promises:{writeFile:path=>writes.push(path)}},
    getCustomLyricsPath:()=>'', legacyCustomLyricsPath:()=>'', getFetchedLyricsPath:()=> 'song.lrc',
    isInstrumentalOrBreakcore:()=>false, normalizeLyricsProvider:name=>name,
    fetchLrcLib:async()=>english, hasBrokenLyricText:()=>false, isLyricsExplicit:()=>false
  });
  vm.runInContext(server.slice(server.indexOf('async function handleLyrics('),server.indexOf('async function handleSaveCustomLyrics(')),ctx);
  let result;
  const res = {writeHead(){}, end:json=>{result=JSON.parse(json)}};
  await ctx.handleLyrics({},res,'Song','Artist',true,'auto',0,false,true);
  assert.equal(result.lyrics,english);
  assert.deepEqual(writes,[]);
  assert.equal(ctx.lyricsCache.size,0);
  await ctx.handleLyrics({},res,'Song','Artist',true,'lrclib');
  assert.equal(writes.length,2);
  assert.equal(ctx.lyricsCache.size,1);
});

function cachedWave(storage, track = saved) {
  const ctx = setup();
  ctx.state.serverPort = 1234;
  ctx.state.history = [];
  ctx.state.favorites = [track];
  ctx.localStorage = {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value)
  };
  ctx.fetch = async url => {
    ctx.calls.push(url);
    return {json:async()=>({success:true,lyrics:russian})};
  };
  return ctx;
}

test('cached lyrics language survives restart and skips fetching the original again', async () => {
  const storage = new Map();
  const ctx = cachedWave(storage);
  assert.deepEqual(Array.from(await ctx.buildVibeBatch(nativeRu)), [saved]);
  await ctx.buildVibeBatch({...nativeRu,language:'foreign'});
  assert.equal(ctx.calls.length,1);
  const reopened = cachedWave(storage);
  assert.deepEqual(Array.from(await reopened.buildVibeBatch(nativeRu)), [saved]);
  assert.equal(reopened.calls.length,0);
  assert.ok(storage.size > 0);
  assert.ok(!JSON.stringify([...storage]).includes('Я иду домой'));
});

test('same original is analyzed only once and a changed original replaces the cached language', async () => {
  const track = {...saved, lyrics:russian};
  const ctx = cachedWave(new Map(), track);
  let detections = 0;
  const analyze = ctx.vibeLyricsLanguage;
  ctx.vibeLyricsLanguage = (detect,...args) => analyze(text => {detections++; return detect(text);},...args);
  await ctx.buildVibeBatch(nativeRu);
  await ctx.buildVibeBatch(nativeRu);
  assert.equal(detections,1);
  track.lyrics = english;
  assert.deepEqual(Array.from(await ctx.buildVibeBatch(nativeRu)),[]);
  assert.equal(detections,2);
});

test('a new source, expired entry or different recording requires a new lookup', async () => {
  const storage = new Map();
  const ctx = cachedWave(storage);
  await ctx.buildVibeBatch(nativeRu);
  storage.set('swayin_lyrics_source','genius');
  await ctx.buildVibeBatch(nativeRu);
  assert.equal(ctx.calls.length,2);
  ctx.state.favorites = [{...saved,id:'live'}];
  await ctx.buildVibeBatch(nativeRu);
  assert.equal(ctx.calls.length,3);
  ctx.Date = {now:()=>Date.now()+91*86400000};
  await ctx.buildVibeBatch(nativeRu);
  assert.equal(ctx.calls.length,4);
  await ctx.buildVibeBatch(nativeRu);
  assert.equal(ctx.calls.length,4);
});

test('failed lookups do not lock in the title guess, even with unusable storage', async () => {
  const ctx = cachedWave(new Map());
  const success = ctx.fetch;
  ctx.fetch = async()=>{ throw Error('offline'); };
  assert.deepEqual(Array.from(await ctx.buildVibeBatch(nativeRu)),[]);
  ctx.localStorage.setItem = () => {throw Error('quota');};
  ctx.fetch = success;
  assert.deepEqual(Array.from(await ctx.buildVibeBatch(nativeRu)),[saved]);
  await ctx.buildVibeBatch(nativeRu);
  assert.equal(ctx.calls.length,1);
});

test('rejecting an original does not reuse its previously detected language', async () => {
  const ctx = cachedWave(new Map(), {...saved, lyrics:russian});
  assert.deepEqual(Array.from(await ctx.buildVibeBatch(nativeRu), t=>t.id), [saved.id]);
  ctx.getRejectedLyricsForTrack = () => ({});
  ctx.isLyricsCandidateRejected = () => true;
  assert.deepEqual(Array.from(await ctx.buildVibeBatch(nativeRu)), []);
});

test('invalidating lyrics drops persisted results and prevents late responses restoring them', async () => {
  const storage = new Map();
  const ctx = cachedWave(storage);
  await ctx.buildVibeBatch(nativeRu);
  ctx.invalidateVibeLanguage(saved);
  const reopened = cachedWave(storage);
  reopened.fetch = async () => {
    reopened.invalidateVibeLanguage(saved);
    return {json:async()=>({success:true,lyrics:russian})};
  };
  assert.deepEqual(Array.from(await reopened.buildVibeBatch(nativeRu)), []);
  const next = cachedWave(storage);
  await next.buildVibeBatch(nativeRu);
  assert.equal(next.calls.length,1);
});

test('malformed storage is replaced and the oldest results are evicted at capacity', async () => {
  const key = 'swayin_cache_wave_languages_v1';
  const storage = new Map([[key,'bad json']]);
  const ctx = cachedWave(storage);
  await ctx.buildVibeBatch(nativeRu);
  const [entry] = JSON.parse(storage.get(key));
  const rows = Array.from({length:3000},(_,i)=>[String(i),entry[1]]);
  storage.set(key,JSON.stringify(rows));
  await cachedWave(storage).buildVibeBatch(nativeRu);
  const result = JSON.parse(storage.get(key));
  assert.equal(result.length,3000);
  assert.equal(result[0][0],'1');
});

test('editing shared lyrics invalidates every matching recording but keeps other songs', async () => {
  const storage = new Map();
  for (const track of [saved, {...saved,id:'live',platform:'ytmusic'},old]) {
    await cachedWave(storage,track).buildVibeBatch(nativeRu);
  }
  const editor = cachedWave(storage);
  editor.invalidateVibeLanguage({...saved,artist:' RAIN ',title:'rain'});
  for (const track of [saved, {...saved,id:'live',platform:'ytmusic'},old]) {
    const next = cachedWave(storage,track);
    await next.buildVibeBatch(nativeRu);
    assert.equal(next.calls.length, track === old ? 0 : 1);
  }
});

test('an unusable replacement does not inherit the previous lyrics language', async () => {
  const track = {...saved, lyrics:russian};
  const ctx = cachedWave(new Map(),track);
  await ctx.buildVibeBatch(nativeRu);
  track.lyrics = '[00:01.00]Instrumental';
  ctx.fetch = async()=>({json:async()=>({success:true,instrumental:true})});
  assert.deepEqual(Array.from(await ctx.buildVibeBatch(nativeRu)), []);
});
