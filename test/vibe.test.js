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
  vm.runInContext(read('vibe'), ctx);
  return ctx;
}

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
  ctx.state.favorites.push(fresh);
  await ctx.ensureInfiniteWaveQueue();
  assert.deepEqual(queue, [old,saved,fresh]);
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
