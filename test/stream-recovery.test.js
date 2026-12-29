const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const {EventEmitter} = require('node:events');

const audio = fs.readFileSync('src/renderer/modules/audio.js','utf8');
const id = 'DJ2mptYERQ0';
const proxy = 'http://127.0.0.1:38472/api/audio-proxy?url=fixture';

function handoffPlayer(fetch) {
  const audioElements = [];
  class Audio extends EventTarget {
    constructor() {
      super();
      this.paused = true;
      this.readyState = 0;
      this.currentTime = 0;
      audioElements.push(this);
    }
    getAttribute(key) { return this[key] || null; }
    removeAttribute(key) { delete this[key]; }
    replaceWith() {}
    load() {}
    pause() { this.paused = true; }
  }
  const old = { id: 'old', title: 'Old', platform: 'youtube' };
  const oldAudio = Object.assign(new Audio(), {
    src: proxy, paused: false, readyState: 4, currentTime: 32, id: 'native-audio'
  });
  const errors = [];
  const starts = [];
  const state = {
    currentTrack: old, isPlaying: true, serverPort: 38472, loadToken: 1,
    queue: [old], queueIndex: 0, queueHistory: [0], history: [old], playlists: []
  };
  const ctx = {
    AbortController, AbortSignal, Audio, HTMLMediaElement: { HAVE_CURRENT_DATA: 2, HAVE_FUTURE_DATA: 3 },
    setTimeout, clearTimeout, fetch, window: {},
    navigator: { onLine: true }, state, el: { nativeAudio: oldAudio, nextTrackStatus: { textContent: '' } },
    syncState: null, audioEngine: null, hlsInstance: null, crossfadeFadeInPending: false,
    navigatingBack: false, currentAlbumPlayRunId: 0, cachedTrackIds: new Set(),
    streamInfoClientInflight: new Map(), ramPrefetchInflight: new Map(),
    currentAudioOutputDeviceId: 'default',
    localStorage: { getItem: () => null, setItem() {} },
    document: { getElementById: () => null, body: { classList: { remove() {} } } },
    showToast: message => errors.push(message),
    isSameTrack: (left, right) => left?.id === right?.id,
    getShuffleTrackId: track => track.id,
    formatDuration: String, cleanTrackId: String,
    startAudioElementSource(url, { prepared }) { starts.push({ url, prepared }); },
    pauseSmooth() {
      ctx.cancelPendingTrackSwitch();
      oldAudio.pause();
      state.isPlaying = false;
    }
  };
  for (const name of [
    'repairTikTokTrack', 'getRamPrefetchedEntry', 'stripYoutubeTopic', 'applyTrackRenames',
    'prioritizeTrackStream', 'isTrackLocallyCached', 'hasManualRecording', 'isStaticTikTokTrack',
    'getStreamInflightKey', 'getAudioCacheKey', 'flushTrackStatsSession', 'resetTrackStatsSession',
    'resetLevelWatcher', 'pushPlayHistory', 'stopCrossfadeTail', 'initAudioContext',
    'updatePlayPauseButton', 'sendStateToServer', 'resetAudioBufferUI', 'clearPlaybackStallTimer',
    'emitPluginEvent', 'recordPlayedIndex', 'saveLastPlaybackState', 'recordSmartShuffleTrack',
    'updateQueueBadge', 'updateHistoryBadge', 'updateNowPlayingUI', 'pruneRamPrefetchForQueue',
    'releaseActiveRamBlobIfStale', 'bindPlaybackAudio', 'syncPlaybackMetadata', 'applyAudioSettings',
    'playEditedSource', 'loadSyncedLyrics', 'autoplayEnabled', 'isTrackBlocked',
    'isArtistBlocked'
  ]) ctx[name] = () => {};
  ctx.manualSourceParams = () => '';
  ctx.t = value => value;
  ctx.getSmartPeekNextIndex = offset => state.queueIndex + offset;
  ctx.preloadNextTrackStream = async (_, track = state.queue[state.queueIndex + 1]) =>
    ({ success: true, streamUrl: track.url });
  function section(start, end) {
    return audio.slice(audio.indexOf(start), audio.indexOf(end, audio.indexOf(start)));
  }
  vm.runInNewContext(section('var initialLoadWatchdogTimer', 'function clearPlaybackLoadingUI(') +
    section('function isPreparedStreamFresh(', 'async function preloadNextTrackStream(') +
    section('const upcomingQueueAudio', 'var cfTailAudio') +
    section('function commitTrackSelection(', 'function pauseSmooth(') +
    section('function findNextUserQueuedIndex(', 'function hasRemainingSequentialTracks(') +
    section('function isShuffleEligibleIndex(', 'function pickWeightedShuffleCandidate(') +
    section('function getNextFallbackIndex(', 'function playPrev(') +
    section('function togglePlayPause(', "  window.addEventListener('keydown'"), ctx);
  return { ctx, state, old, oldAudio, starts, errors, audioElements };
}

const readyStream = { success: true, streamUrl: 'http://127.0.0.1:38472/new' };

test('a late shuffle refill cannot advance a newly selected playlist',async()=>{
  const {ctx,state,old}=handoffPlayer();
  const starts=[];
  Object.assign(state,{isRadioQueue:true,myWaveActive:true,tunedVibe:{mode:'discover'},queue:[old],
    queueIndex:0,isShuffle:true,_shufflePlayedIndices:new Set(),_shufflePlayedIds:new Set()});
  Object.assign(ctx,{ensureSmartShuffleState(){},shuffleProvider:null,advanceSmartShuffleOrder:()=>1,
    startNextQueueTrack:i=>starts.push(i),ensureInfiniteWaveQueue:async()=>{
      await Promise.resolve();
      Object.assign(state,{queue:[{id:'p1'},{id:'p2'}],isRadioQueue:false,myWaveActive:false});
    }});
  await ctx.playNext();
  assert.deepEqual(starts,[]);
});

test('exhausted discoveries request one refill and never wrap to a heard track', async () => {
  const {ctx,state,old} = handoffPlayer();
  let attempts = 0;
  const started = [];
  Object.assign(state, {isRadioQueue:true, myWaveActive:true, tunedVibe:{mode:'discover'},
    queue:[{id:'heard'},old], queueIndex:1});
  ctx.ensureInfiniteWaveQueue = ctx.extendMyWaveQueue = async () => { attempts++; return false; };
  ctx.startNextQueueTrack = index => started.push(index);
  await ctx.playNext();
  assert.deepEqual(started, []);
  assert.equal(attempts, 1);
});

test('a failed collection launch does not abandon the wave or its navigation history',async()=>{
  const {ctx,state}=handoffPlayer();
  const ui=fs.readFileSync('src/renderer/modules/ui.js','utf8');
  vm.runInNewContext(ui.slice(ui.indexOf('function playCollectionTracks('),ui.indexOf('window.playCollectionTracks =')),ctx);
  Object.assign(state,{isRadioQueue:true,myWaveActive:true,queueHistory:[1,0]});
  ctx.playTrack=async()=>false;
  await ctx.playCollectionTracks([{id:'fav'}],'favorites');
  assert.ok(state.isRadioQueue && state.myWaveActive);
  assert.deepEqual(state.queueHistory,[1,0]);
});

test('a failed shuffled discovery cannot fall back to an already played position or ID',()=>{
  const {ctx,state,old}=handoffPlayer();
  Object.assign(state,{queue:[{id:'fresh'},old,{id:'failed'},{id:'seen'},{id:'seen2'}],
    queueIndex:1,isShuffle:true,tunedVibe:{},_shufflePlayedIndices:new Set([3]),_shufflePlayedIds:new Set(['seen2'])});
  assert.equal(ctx.getNextFallbackIndex(state.queue[2],2,false),0);
});

test('explicit collection replaces a different queue even with a saved autoplay entry', () => {
  const {ctx,state} = handoffPlayer(async()=>Response.json({success:false}));
  const ui = fs.readFileSync('src/renderer/modules/ui.js','utf8');
  vm.runInNewContext(ui.slice(ui.indexOf('function playCollectionTracks('),ui.indexOf('window.playCollectionTracks =')),ctx);
  const tracks = [{id:'fav', _isAutoplay:true}, {id:'other',_userQueued:true}];
  ctx.playTrack = (track, list, index, context) =>
    ctx.commitTrackSelection(track, list, index, context, {outgoingAudio:ctx.el.nativeAudio,fetchController:new AbortController()});
  ctx.playCollectionTracks(tracks, 'favorites');
  assert.deepEqual(Array.from(state.queue,t=>t.id),['fav','other']);
  assert.equal(state.queue[1]._userQueued,undefined);
  assert.equal(tracks[0]._isAutoplay,true);
});
const newTrack = { id: 'new', title: 'New', thumbnail: 'fixture', platform: 'youtube' };
const flush = () => new Promise(setImmediate);

for (const firstReady of [false, true]) {
  test(`Next uses the first buffered queue track when the first is ${firstReady ? 'ready' : 'still loading'}`, async () => {
    const player = handoffPlayer(() => assert.fail('A prepared track must not request the source again'));
    const first = { ...newTrack, id: 'first', url: proxy + '-first' };
    const second = { ...newTrack, id: 'second', url: proxy + '-second' };
    player.state.queue.push(first, second, { ...newTrack, id: 'third', url: proxy + '-third' });
    player.ctx.prefetchUpcomingQueueStreams();
    await flush();
    const staged = player.audioElements.slice(1);
    assert.deepEqual(staged.map(audio => audio.src), [first.url, second.url]);
    assert.equal(player.oldAudio.paused, false);
    for (const element of firstReady ? staged : staged.slice(1)) {
      element.readyState = 3;
      element.dispatchEvent(new Event('canplay'));
    }
    await flush();
    player.ctx.playNext();
    assert.equal(player.state.currentTrack, firstReady ? first : second);
    assert.equal(player.ctx.el.nativeAudio, firstReady ? staged[0] : staged[1]);
  });
}

test('upcoming preparation drops a removed track and replaces it with the next candidate', async () => {
  const player = handoffPlayer(() => assert.fail('Preparation uses the fixture sources'));
  const first = { ...newTrack, id: 'first', url: proxy + '-first' };
  const removed = { ...newTrack, id: 'removed', url: proxy + '-removed' };
  const third = { ...newTrack, id: 'third', url: proxy + '-third' };
  player.state.queue.push(first, removed, third);
  player.ctx.prefetchUpcomingQueueStreams();
  await flush();
  const [firstAudio, removedAudio] = player.audioElements.slice(1);
  player.state.queue = [player.old, first, third];
  player.ctx.prefetchUpcomingQueueStreams();
  await flush();
  assert.equal(firstAudio.src, first.url);
  const activeSources = player.audioElements.slice(1).map(audio => audio.src).filter(Boolean);
  assert.deepEqual(activeSources.sort(), [first.url, third.url].sort());
  assert.notEqual(removedAudio.src, removed.url);
  for (const incoming of player.audioElements.slice(1)) {
    incoming.readyState = 3;
    incoming.dispatchEvent(new Event('canplay'));
  }
  player.ctx.pruneUpcomingQueueAudio();
});

test('a stream lookup failure leaves the outgoing track playing and preserves its queue and position', async () => {
  const request = Promise.withResolvers();
  const player = handoffPlayer(() => request.promise);
  const next = { ...newTrack };
  const result = player.ctx.playTrack(next, [next], 0);
  assert.equal(player.state.currentTrack, player.old);
  assert.equal(player.oldAudio.paused, false);
  request.resolve({ json: async () => ({ success: false, error: 'Stream resolution timed out' }) });
  await result;
  assert.equal(player.state.currentTrack, player.old);
  assert.deepEqual(player.state.queue, [player.old]);
  assert.equal(player.oldAudio.src, proxy);
  assert.equal(player.oldAudio.currentTime, 32);
  assert.equal(player.oldAudio.paused, false);
  assert.match(player.errors[0], /Stream resolution timed out/);
  player.ctx.togglePlayPause();
  assert.equal(player.oldAudio.paused, true);
});

test('a media error after stream lookup leaves the outgoing track playable', async () => {
  const player = handoffPlayer(async url => ({
    json: async () => url.includes('forceYtDlp=1') ? { success: false } : readyStream
  }));
  const result = player.ctx.playTrack({ ...newTrack });
  await flush();
  const incoming = player.audioElements.at(-1);
  assert.equal(incoming.src, readyStream.streamUrl);
  incoming.error = { code: 4 };
  incoming.dispatchEvent(new Event('error'));
  await result;
  assert.equal(player.ctx.el.nativeAudio, player.oldAudio);
  assert.equal(player.oldAudio.paused, false);
  assert.deepEqual(player.starts, []);
  assert.match(player.errors[0], /media code 4/);
});

test('playback switches to the prepared audio element only after canplay', async () => {
  const player = handoffPlayer(async () => ({ json: async () => readyStream }));
  const next = { ...newTrack };
  const result = player.ctx.playTrack(next, [next], 0);
  await flush();
  const incoming = player.audioElements.at(-1);
  assert.equal(player.state.currentTrack, player.old);
  assert.equal(player.oldAudio.paused, false);
  incoming.readyState = 3;
  incoming.dispatchEvent(new Event('canplay'));
  await result;
  assert.equal(player.ctx.el.nativeAudio, incoming);
  assert.equal(player.state.currentTrack, next);
  assert.equal(player.state.queue[0], next);
  assert.equal(player.oldAudio.paused, true);
  assert.equal(player.starts[0].prepared.audio, incoming);
  assert.deepEqual(player.errors, []);
});

test('pausing during a switch cancels the prepared track', async () => {
  const player = handoffPlayer(async () => ({ json: async () => readyStream }));
  const result = player.ctx.playTrack({ ...newTrack });
  await flush();
  const incoming = player.audioElements.at(-1);
  player.ctx.togglePlayPause();
  incoming.dispatchEvent(new Event('canplay'));
  await result;
  assert.equal(player.state.currentTrack, player.old);
  assert.equal(player.oldAudio.paused, true);
  assert.deepEqual(player.starts, []);
  assert.deepEqual(player.errors, []);
});

test('Next reports the pending track and tries another queued track after a failure', async () => {
  const first = Promise.withResolvers();
  const broken = { ...newTrack, id: 'broken', title: 'Broken' };
  const playable = { ...newTrack };
  const requests = [];
  const player = handoffPlayer(url => {
    const id = new URL(url).searchParams.get('id');
    requests.push(id);
    if (id === broken.id) return first.promise;
    return Promise.resolve({ json: async () => readyStream });
  });
  player.state.queue.push(broken, playable);
  player.ctx.playNext();
  assert.match(player.ctx.el.nextTrackStatus.textContent, /Broken/);
  assert.equal(player.state.currentTrack, player.old);
  first.resolve({ json: async () => ({ success: false }) });
  await flush();
  assert.deepEqual(requests, ['broken', 'new']);
  const incoming = player.audioElements.at(-1);
  incoming.readyState = 3;
  incoming.dispatchEvent(new Event('canplay'));
  await flush();
  assert.equal(player.state.currentTrack, playable);
  assert.equal(player.state.queueIndex, 2);
  assert.equal(player.ctx.el.nextTrackStatus.textContent, '');
  assert.deepEqual(player.errors, []);
});

test('a second Next supersedes the pending track immediately and pause cancels the new attempt', async () => {
  const pending = [];
  const requests = [];
  const player = handoffPlayer((url, { signal }) => {
    requests.push(new URL(url).searchParams.get('id'));
    const request = Promise.withResolvers();
    pending.push(signal);
    signal.addEventListener('abort', () => request.reject(signal.reason), { once: true });
    return request.promise;
  });
  player.state.queue.push({ ...newTrack, id: 'waiting', title: 'Waiting' }, { ...newTrack });
  player.ctx.playNext();
  player.ctx.playNext();
  assert.deepEqual(requests, ['waiting', 'new']);
  assert.equal(pending[0].aborted, true);
  assert.match(player.ctx.el.nextTrackStatus.textContent, /New/);
  player.ctx.togglePlayPause();
  assert.equal(pending[1].aborted, true);
  await flush();
  assert.equal(player.oldAudio.paused, true);
  assert.equal(player.state.currentTrack, player.old);
  assert.equal(player.ctx.el.nextTrackStatus.textContent, '');
  assert.deepEqual(player.errors, []);
});

test('Next buffers after the last track has ended and prefers the next priority entry after a bad file', async () => {
  const player = handoffPlayer(async () => ({ json: async () => readyStream }));
  player.oldAudio.ended = true;
  player.oldAudio.paused = true;
  player.state.isPlaying = false;
  const broken = { id: 'missing', url: 'file:///missing.mp3', platform: 'local', _playNext: true };
  const priority = { ...newTrack, title: 'Priority', _playNext: true };
  player.state.queue.push(broken, { id: 'ordinary' }, priority);
  player.ctx.playNext();
  const loading = player.audioElements.at(-1);
  assert.equal(loading.src, broken.url);
  assert.equal(player.state.currentTrack, player.old);
  loading.dispatchEvent(new Event('error'));
  await flush();
  const incoming = player.audioElements.at(-1);
  assert.match(player.ctx.el.nextTrackStatus.textContent, /Priority/);
  incoming.readyState = 3;
  incoming.dispatchEvent(new Event('canplay'));
  await flush();
  assert.equal(player.state.currentTrack, priority);
  assert.equal(player.state.queueIndex, 3);
  assert.equal(player.ctx.el.nextTrackStatus.textContent, '');
});

test('Next rechecks a changed queue and wraps past an unavailable last track', async () => {
  const first = Promise.withResolvers();
  const wrapped = { ...newTrack, title: 'Wrapped' };
  const broken = { ...newTrack, id: 'broken', title: 'Broken' };
  const removed = { ...newTrack, id: 'removed', title: 'Removed' };
  const requests = [];
  const player = handoffPlayer(url => {
    const id = new URL(url).searchParams.get('id');
    requests.push(id);
    return id === broken.id ? first.promise : Promise.resolve({ json: async () => readyStream });
  });
  player.state.queue = [wrapped, player.old, broken, removed];
  player.state.queueIndex = 1;
  player.ctx.playNext();
  player.state.queue = [wrapped, player.old, broken];
  first.resolve({ json: async () => ({ success: false }) });
  await flush();
  assert.deepEqual(requests, ['broken', 'new']);
  const incoming = player.audioElements.at(-1);
  incoming.readyState = 3;
  incoming.dispatchEvent(new Event('canplay'));
  await flush();
  assert.equal(player.state.currentTrack, wrapped);
  assert.equal(player.state.queueIndex, 0);
  assert.equal(player.state.queue.includes(removed), false);
});

test('direct selection reuses the already buffered recommendation', async () => {
  const player = handoffPlayer(async () => ({json:async()=>({success:false})}));
  const track = { ...newTrack, url:proxy };
  player.state.queue.push(track);
  player.ctx.prefetchUpcomingQueueStreams();
  await flush();
  const incoming = player.audioElements.at(-1);
  incoming.readyState = 3;
  incoming.dispatchEvent(new Event('canplay'));
  await flush();
  await player.ctx.playTrack(track, player.state.queue, 1, 'favorites-rec');
  assert.equal(player.state.currentTrack.id, track.id);
  assert.equal(player.ctx.el.nativeAudio, incoming);
  assert.equal(incoming.src, proxy);
});

test('a late recommendation buffer preserves a natural crossfade', async () => {
  const player = handoffPlayer((url, {signal}) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), {once:true});
  }));
  const track = { ...newTrack, url:proxy };
  player.state.queue.push(track);
  player.ctx.prefetchUpcomingQueueStreams();
  await flush();
  let fades = 0;
  player.ctx.startCrossfadeTailFromCurrent = () => { fades++; };
  player.ctx.crossfadeFadeInPending = player.state._isNaturalEnding = true;
  player.ctx.playNext();
  player.state._isNaturalEnding = false;
  const incoming = player.audioElements.at(-1);
  incoming.readyState = 3;
  incoming.dispatchEvent(new Event('canplay'));
  await flush();
  assert.equal(player.state.currentTrack, track);
  assert.equal(fades, 1);
});

test('a failed foreground lookup does not discard a successful late prefetch', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const player = handoffPlayer(async () => ({json:async()=>({success:false})}));
  const pending = Promise.withResolvers();
  player.ctx.getStreamInflightKey = t => t.id;
  player.ctx.streamInfoClientInflight.set(newTrack.id, {promise:pending.promise});
  const done = player.ctx.playTrack({...newTrack});
  t.mock.timers.tick(300);
  await flush();
  pending.resolve(readyStream);
  await flush();
  const incoming = player.audioElements.at(-1);
  incoming.readyState = 3;
  incoming.dispatchEvent(new Event('canplay'));
  await done;
  assert.equal(player.state.currentTrack.id, newTrack.id);
  assert.deepEqual(player.errors, []);
});

test('direct recommendation clicks promote a slow prefetch and keep the selected recording', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pending = Promise.withResolvers();
  const requests = [];
  const player = handoffPlayer(async url => {
    requests.push(new URL(url));
    return {json: async () => readyStream};
  });
  const track = { ...newTrack };
  player.ctx.getStreamInflightKey = t => t.id;
  player.ctx.streamInfoClientInflight.set(track.id, { promise: pending.promise });
  const done = player.ctx.playTrack(track, [track], 0, 'favorites-rec');
  t.mock.timers.tick(300);
  await flush();
  assert.equal(requests[0]?.searchParams.get('foreground'), '1');
  assert.equal(requests[0].searchParams.get('id'), track.id);
  const incoming = player.audioElements.at(-1);
  incoming.readyState = 3;
  incoming.dispatchEvent(new Event('canplay'));
  await done;
  pending.resolve({ ...readyStream, streamUrl: proxy });
  await flush();
  assert.equal(player.state.currentTrack, track);
  assert.deepEqual(player.starts.map(s => s.url), [readyStream.streamUrl]);
});

for (const outcome of ['first', 'second', 'pause', 'removed', 'direct']) {
  test('a queue buffer becomes playable during a switch: ' + outcome, async () => {
    const player = handoffPlayer((url, {signal}) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), {once:true});
    }));
    const first = { ...newTrack, id:'first', url:proxy+'-first' };
    const second = { ...newTrack, id:'second', url:proxy+'-second' };
    player.state.queue.push(first, second);
    player.ctx.prefetchUpcomingQueueStreams();
    await flush();
    if (outcome === 'direct') player.ctx.playTrack(first, player.state.queue, 1, 'playlist-rec');
    else player.ctx.playNext();
    if (outcome === 'pause') player.ctx.pauseSmooth();
    if (outcome === 'removed') player.state.queue.pop();
    const incoming = player.audioElements[outcome === 'first' ? 1 : 2];
    incoming.readyState = 3;
    incoming.dispatchEvent(new Event('canplay'));
    await flush();
    const expected = outcome === 'first' ? first : outcome === 'second' ? second : player.old;
    try {
      assert.equal(player.state.currentTrack.id, expected.id);
      if (expected !== player.old) {
        assert.equal(player.ctx.el.nativeAudio, incoming);
        assert.equal(player.starts.length, 1);
      }
    } finally {
      player.ctx.cancelPendingTrackSwitch();
      player.ctx.pruneUpcomingQueueAudio();
    }
  });
}

test('Next accepts a late prefetch while the foreground lookup is still pending', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const prefetch = Promise.withResolvers();
  let foregroundSignal;
  const player = handoffPlayer((url, { signal }) => {
    foregroundSignal = signal;
    return new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  });
  player.ctx.getStreamInflightKey = () => 'prefetch';
  player.ctx.streamInfoClientInflight.set('prefetch', { promise: prefetch.promise });
  const track = { ...newTrack };
  player.state.queue.push(track);
  player.ctx.playNext();
  t.mock.timers.tick(600);
  await flush();
  assert.equal(foregroundSignal.aborted, false);
  prefetch.resolve(readyStream);
  await flush();
  assert.equal(foregroundSignal.aborted, true);
  const incoming = player.audioElements.at(-1);
  incoming.readyState = 3;
  incoming.dispatchEvent(new Event('canplay'));
  await flush();
  assert.equal(player.state.currentTrack, track);
});

function player(onProbe) {
  const starts=[], errors=[], requests=[];
  const track={id,platform:'youtube',manualYouTube:true,artist:'ATL',title:'Fixture'};
  const state={currentTrack:track,loadToken:1,serverPort:38472,isPlaying:true};
  const noop=()=>{};
  const ctx={state,syncState:null,window:{},AbortSignal,URL,localStorage:{getItem:()=>null},
    document:{body:{classList:{remove:noop}}},setTimeout:fn=>queueMicrotask(fn),
    el:{nativeAudio:{error:{code:4},getAttribute:()=>proxy,pause:noop,removeAttribute:noop}},
    clearInitialLoadWatchdog:noop,clearPlaybackStallTimer:noop,updatePlayPauseButton:noop,
    releaseActiveRamBlobIfStale:noop,resetAudioBufferUI:noop,setPlayPauseState:noop,
    clearPlaybackLoadingUI:noop,recordFailedTrack:noop,showToast:msg=>errors.push(msg),
    startAudioElementSource:(src,opts)=>starts.push({src,opts}),
    fetch:async (url,options)=>{
      const u=new URL(url);
      requests.push(u);
      if (u.pathname==='/api/local-track') return onProbe(state,u,options);
      return {json:async()=>({success:true,streamUrl:proxy,resolvedId:id})};
    }};
  vm.runInNewContext(audio.slice(audio.indexOf('var lastStreamErrorToastTime'),audio.indexOf('var playbackStallTimer')),ctx);
  return {ctx,state,starts,errors,requests,recover:()=>ctx.recoverCurrentStreamOnce(18,1)};
}

test('recovery requests disk caching before the first playing event',async()=>{
  const p=player();
  await p.recover();
  assert.equal(p.requests[0].searchParams.get('allowCache'),'1');
  assert.equal(p.requests[0].searchParams.get('manualYouTube'),'1');
});

test('two failed proxy URLs can recover from a late exact local file',async()=>{
  let probes=0;
  const p=player(()=>({status:++probes===2?206:404}));
  await p.recover();
  await p.recover();
  await p.recover();
  assert.equal(p.starts.length,3);
  const last=p.starts.at(-1);
  const url=new URL(last.src);
  assert.equal(url.pathname,'/api/local-track');
  assert.equal(url.searchParams.get('id'),id);
  assert.equal(url.searchParams.get('manualYouTube'),'1');
  assert.equal(last.opts.resumePos,18);
  assert.deepEqual(p.errors,[]);
  await p.recover();
  assert.equal(p.starts.length,3,'a failed local file must not loop');
});

test('late cache readiness cannot restart a paused or replaced track',async()=>{
  for (const change of [s=>{s.loadToken++;},s=>{s.isLoadingTrack=false;s.isPlaying=false;}]) {
    const p=player(s=>{change(s);return {status:206};});
    p.state.currentTrack._retryCount=2;
    await p.recover();
    assert.deepEqual(p.starts,[]);
    assert.deepEqual(p.errors,[]);
  }
});

test('unavailable cache stops after a bounded number of probes',async()=>{
  const p=player(()=>({status:404}));
  p.state.currentTrack._retryCount=2;
  await p.recover();
  assert.equal(p.errors.length,1);
  assert.ok(p.requests.length>0 && p.requests.length<=12);
});

test('last network retry preserves a cache file completed during recovery',async()=>{
  const server=fs.readFileSync('src/server/server.js','utf8');
  const removed=[];
  const ctx={require,path,setTimeout,clearTimeout,ACTIVE_PORT:38472,METADATA_PATH:'metadata',
    fs:{existsSync:()=>true,promises:{unlink:async f=>removed.push(f)}},
    stripYoutubeTopic:x=>x,normalizeSoundCloudUrl:x=>x,cleanTrackId:x=>x,isStrictYtVideoId:x=>x===id,
    findCachedFile:async()=>id+'.m4a',trackMetadataIndex:{},streamUrlCache:new Map(),streamInfoInflight:new Map()};
  vm.runInNewContext(server.slice(server.indexOf('async function handleStreamInfo('),server.indexOf('function upgradeArtworkUrl')),ctx);
  let result;
  const res=Object.assign(new EventEmitter(),{writeHead(){},end(s){result=JSON.parse(s);this.emit('finish');}});
  await ctx.handleStreamInfo({url:'/api/stream-info?platform=youtube&manualYouTube=1&forceYtDlp=1&allowCache=1'},res,'',id);
  assert.deepEqual(removed,[]);
  assert.equal(result.isLocal,true);
  assert.equal(result.cachedId,id);
});

test('a rejected request after pause must not start another retry',async()=>{
  const p=player(()=>({status:206}));
  let calls=0;
  p.ctx.fetch=async()=>{
    calls++;
    p.state.isLoadingTrack=false;
    p.state.isPlaying=false;
    throw new Error('timeout');
  };
  await p.recover();
  assert.equal(calls,1);
  assert.deepEqual(p.errors,[]);
  assert.deepEqual(p.starts,[]);
});

test('failed local playback bypasses disk immediately',async()=>{
  const p=player();
  p.ctx.el.nativeAudio.getAttribute=()=>proxy.replace('audio-proxy','local-track');
  await p.recover();
  assert.equal(p.requests[0].searchParams.get('forceYtDlp'),'1');
  assert.equal(p.requests[0].searchParams.has('allowCache'),false);
});

test('SoundCloud recovery requests the selected recording even after a proxy failure',async()=>{
  const p=player();
  p.state.currentTrack={id:'123456789',platform:'soundcloud',manualSoundCloud:true,
    url:'https://soundcloud.com/artist/uncut',artist:'ATL',title:'Fixture'};
  await p.recover();
  const params=p.requests[0].searchParams;
  assert.equal(params.get('source'),'soundcloud');
  assert.equal(params.get('exact'),'1');
  assert.equal(params.get('url'),p.state.currentTrack.url);
});

test('manual SoundCloud uses the full permalink and bypasses a same-title cached song',async()=>{
  const server=fs.readFileSync('src/server/server.js','utf8');
  const link='https://soundcloud.com/artist/hit_uncut';
  const requests = [];
  let result;
  const ctx={require,path,setTimeout,clearTimeout,ACTIVE_PORT:38472,METADATA_PATH:'metadata',
    fs:{existsSync:()=>true},stripYoutubeTopic:x=>x,normalizeSoundCloudUrl:x=>x,cleanTrackId:x=>x,
    isStrictYtVideoId:()=>false,extractYtIdFromAny:()=>'',isSafeMediaUrl:()=>true,
    findCachedFile:async()=>null,findCachedFileByMeta:()=> 'wrong.mp3',trackMetadataIndex:{},
    streamUrlCache:new Map(),streamInfoInflight:new Map(),buildIntactSearchQueries:()=>[],
    scStreamMetaByUrl:new Map(),sourceCycleState:new Map(),boundMap(){},
    isStreamCacheExpired:()=>false,
    fetchDirectSoundCloudStreamServer:async url=>{requests.push(url);return 'https://example.org/correct.mp3';}};
  vm.runInNewContext(server.slice(server.indexOf('async function handleStreamInfo('),server.indexOf('function upgradeArtworkUrl')),ctx);
  const request = async (extra = '', permalink = link) => {
    const res=Object.assign(new EventEmitter(),{writeHead(){},end(s){result=JSON.parse(s);this.emit('finish');}});
    const url='/api/stream-info?platform=soundcloud&source=soundcloud&exact=1&manualSoundCloud=1' + extra;
    await ctx.handleStreamInfo({url},res,permalink,'123','soundcloud','Song','Artist');
    assert.equal(result.rawStreamUrl,'https://example.org/correct.mp3');
  };
  await request('&prefetch=1');
  const exact = [...ctx.streamUrlCache.values()].find(entry=>entry.data.rawStreamUrl);
  await request();
  assert.deepEqual(requests,[link]);
  assert.equal([...ctx.streamUrlCache.values()][0].timestamp,exact.timestamp);
  await request('&quality=high');
  assert.deepEqual(requests,[link,link]);
  [...ctx.streamUrlCache.values()][0].timestamp -= 90001;
  await request();
  assert.deepEqual(requests,[link,link,link]);
  const different = 'https://soundcloud.com/artist/other';
  await request('&prefetch=1', different);
  assert.deepEqual(requests,[link,link,link,different]);
});

test('manual picks never reuse an automatic lookup or its buffered audio',()=>{
  const ctx={window:{addEventListener(){}},localStorage:{getItem:()=>null},getTrackStatId:track=>track.id};
  vm.runInNewContext(audio.slice(audio.indexOf('var ramPrefetchCache'),audio.indexOf('async function preloadNextTrackStream')),ctx);
  const track={id:'123',platform:'soundcloud',manualSoundCloud:true};
  ctx.ramPrefetchCache.set('123',{blobUrl:'blob:automatic'});
  assert.equal(ctx.getRamPrefetchedEntry(track,'medium'),null);
  assert.notEqual(ctx.getStreamInflightKey(track),ctx.getStreamInflightKey({...track,manualSoundCloud:false}));
});

test('next-track preparation refreshes an expired URL and keeps fresh streams', async () => {
  const track = {id,platform:'youtube',_preloadedStreamUrl:proxy,
    _preloadedStreamQuality:'medium',_preloadedAt:Date.now()-180001};
  const requests = [];
  const ctx = {window:{}, state:{queue:[{},track],queueIndex:0,serverPort:38472}, cachedTrackIds:new Set(),
    getSmartPeekNextIndex:()=>1,isStaticTikTokTrack:()=>false,AbortController,URL,
    hasManualRecording:()=>false,cleanTrackId:String,
    localStorage:{getItem:()=>null},getRamPrefetchedEntry:()=>null,getAudioCacheKey:()=>id,
    manualSourceParams:()=>'',putRamPrefetchEntry(){},warmUpNextAudioBuffer(){},
    fetch:async (url,options)=>{
      requests.push({url,options});
      return {json:async()=>({success:true,streamUrl:proxy+'-refreshed'})};
    }};
  const start = audio.indexOf('var streamInfoClientInflight');
  vm.runInNewContext(audio.slice(start,audio.indexOf('var cfTailAudio',start)),ctx);
  await ctx.preloadNextTrackStream();
  assert.equal(requests.length,1,'an expired prepared URL needs a new request');
  assert.equal(new URL(requests[0].url).searchParams.get('prefetch'),'1');
  assert.equal(track._preloadedStreamUrl,proxy+'-refreshed');
  await ctx.preloadNextTrackStream();
  assert.equal(requests.length,1,'a fresh prepared URL can be reused');
  track._preloadedRawStreamUrl = 'https://example.org/song?expire=' + (Math.floor(Date.now()/1000)+10);
  await ctx.preloadNextTrackStream(15000);
  assert.equal(requests.length,2,'a link that expires during the outro must be refreshed');
  assert.equal(new URL(requests[1].url).searchParams.get('nearEnd'),'1');
});
