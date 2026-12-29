const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const audio = fs.readFileSync('src/renderer/modules/audio.js', 'utf8');
const ui = fs.readFileSync('src/renderer/modules/ui.js', 'utf8');

function session() {
  const storage = new Map();
  const now = new Date(2030, 5, 15, 12).getTime();
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const ctx = vm.createContext({
    Date: Clock,
    localStorage: {getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value)},
    el: {}, window: {},
    state: {currentTrack: {id:'one', title:'Track', artist:'Artist', duration:210}}
  });
  vm.runInContext(audio.slice(audio.indexOf('var TRACK_STATS_KEY'), audio.indexOf('var RAM_PREFETCH_MAX_TRACKS')), ctx);
  ctx.listen = seconds => {
    ctx.trackStatsSession.lastTickMs = now;
    for (let i = 1; i <= seconds; i++) ctx.accumulateTrackStatsTick(now + i * 1000);
    ctx.trackStatsSession.lastTickMs = 0;
  };
  ctx.resetTrackStatsSession(ctx.state.currentTrack);
  return ctx;
}

test('Recap updates one entry through periodic saves and includes the final five seconds', () => {
  const ctx = session();
  ctx.listen(210);
  ctx.flushTrackStatsSession(true);
  const main = ctx.getTrackPlayStats(ctx.state.currentTrack);
  assert.equal(main.plays, 1);
  assert.equal(main.totalMs, 210000);
  assert.deepEqual(Array.from(ctx.getRecapLogEntries(), item => item.sec), [210]);
  const recap = ctx.computeRecapStats();
  assert.equal(recap.topTracks[0].plays, 1);
  assert.equal(recap.topArtists[0].plays, 1);
  assert.equal(recap.topPreset.count, 1);
});

test('Recap merges pause and resume but keeps replays and earlier entries separate', () => {
  const ctx = session();
  const track = ctx.state.currentTrack;
  ctx.recordRecapListeningEntry(track, 60, 'Normal');
  ctx.listen(30);
  ctx.flushTrackStatsSession(false);
  ctx.listen(33);
  ctx.flushTrackStatsSession(true);
  ctx.resetTrackStatsSession(track);
  ctx.listen(35);
  ctx.flushTrackStatsSession(true);
  ctx.flushTrackStatsSession(true);
  assert.deepEqual(Array.from(ctx.getRecapLogEntries(), item => item.sec), [60, 63, 35]);
  assert.equal(ctx.computeRecapStats().topTracks[0].plays, 3);
});

function recapView() {
  const ctx = session();
  const nodes = new Map();
  function node(id) {
    const classes = new Set();
    const element = Object.assign(new EventTarget(), {
      id, dataset: {}, contentWindow: {},
      classList: {add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name)},
      appendChild(child) { nodes.set(child.id, child); },
      after(child) { this.nextElementSibling = child; nodes.set(child.id, child); },
      querySelector(selector) { return nodes.get(selector.slice(1)) || node(selector.slice(1)); },
      focus() { ctx.document.activeElement = this; },
      remove() { nodes.delete(this.id); }
    });
    if (id) nodes.set(id, element);
    return element;
  }
  ctx.document = {body:node('body'), getElementById:id => nodes.get(id), createElement:() => node()};
  ctx.vibe = node('vibe-panel');
  const listeners = {};
  ctx.window.addEventListener = (name, callback) => { listeners[name] = callback; };
  ctx.message = (type, payload) => listeners.message({
    source:nodes.get('swayin-recap-iframe').contentWindow, data:{type:'swayin-recap-' + type, ...payload}
  });
  vm.runInContext(audio.slice(audio.indexOf('function createVersionPreview'), audio.indexOf('function commitTrackSelection')), ctx);
  vm.runInContext(ui.slice(ui.indexOf('var recapActivePeriod'), ui.indexOf('function initRecapDevTriggerAndAutoCheck')), ctx);
  return ctx;
}

test('Later keeps an accessible Recap action after My vibe until Watch marks it seen', () => {
  const ctx = recapView();
  ctx.showRecapInvite();
  const banner = ctx.document.getElementById('swayin-recap-pc-banner');
  const seen = () => ctx.localStorage.getItem(ctx.getRecapSeenStorageKey('monthly'));
  assert.equal(Boolean(seen()), false);
  assert.equal(ctx.vibe.nextElementSibling, banner);
  const css = fs.readFileSync('src/renderer/styles.css', 'utf8');
  assert.doesNotMatch(css.match(/\.swayin-recap-pc-banner\s*\{[^}]*\}/)[0], /position:\s*(fixed|absolute)/);
  banner.querySelector('#btn-recap-pc-later').dispatchEvent(new Event('click'));
  assert.equal(Boolean(seen()), false);
  assert.equal(banner.classList.contains('hidden'), false);
  const watch = banner.querySelector('#btn-recap-pc-watch');
  assert.equal(ctx.document.activeElement, watch);
  watch.dispatchEvent(new Event('click'));
  assert.equal(seen(), '1');
  assert.ok(ctx.document.getElementById('swayin-recap-story-overlay'));
});

function player({paused = false, fail = false} = {}) {
  const ctx = recapView();
  const media = [];
  class Audio extends EventTarget {
    constructor() {
      super();
      this.paused = true;
      this.currentTime = 0;
      this.duration = 200;
      this.controlsList = new Set();
      media.push(this);
    }
    removeAttribute(key) { delete this[key]; }
    setAttribute(key, value) { this[key] = value; }
    pause() { this.paused = true; }
    load() {}
    async play() {
      if (fail) throw Error('unavailable');
      this.paused = false;
      this.dispatchEvent(new Event('loadedmetadata'));
      this.dispatchEvent(new Event('playing'));
    }
  }
  const main = ctx.el.nativeAudio = Object.assign(new Audio(), {src:'original', currentTime:71, paused, muted:false});
  const track = ctx.state.currentTrack;
  const queue = [{id:'first'}, track];
  Object.assign(ctx.state, {queue, queueIndex:1, history:[track], loadToken:1, volume:0.6, isMuted:false});
  Object.assign(ctx, {
    Audio, AbortController, URLSearchParams, manualSourceParams:() => '', getLocalPlaybackSource:() => '',
    getTrackCanonicalId:item => item.id,
    fetch:async () => ({ok:true, json:async () => ({success:true, streamUrl:'fixture'})}),
    stopCrossfadeTail() {}, playSmooth() { main.paused = false; }
  });
  ctx.window.playTrack = () => assert.fail('Recap must not replace the main queue');
  ctx.openSwayinRecapStory();
  const play = async (item = {id:'other', title:'Preview'}) => {
    ctx.message('play', {track:item, seekMiddle:true, progress:0.45});
    await new Promise(resolve => setImmediate(resolve));
  };
  const unchanged = () => {
    assert.equal(ctx.state.currentTrack, track);
    assert.equal(ctx.state.queue, queue);
    assert.equal(ctx.state.queueIndex, 1);
    assert.equal(main.src, 'original');
    assert.equal(main.currentTime, 71);
    assert.equal(main.muted, false);
    assert.equal(main.paused, paused);
  };
  return {ctx, media, main, play, unchanged};
}

test('Recap seeks and mutes only the preview, then resumes the original queue', async () => {
  const {ctx, media, main, play, unchanged} = player();
  await play();
  ctx.message('mute', {muted:true});
  assert.equal(main.muted, false);
  assert.equal(main.paused, true);
  assert.equal(media[1].muted, true);
  assert.equal(media[1].currentTime, 90);
  ctx.message('close');
  assert.equal(media[1].paused, true);
  unchanged();
});

test('Recap leaves an already paused track untouched even for the same recording', async () => {
  const {ctx, play, unchanged} = player({paused:true});
  await play(ctx.state.currentTrack);
  ctx.message('close');
  unchanged();
});

test('a failed Recap preview never drops the original session', async () => {
  const {ctx, media, play, unchanged} = player({fail:true});
  await play();
  assert.equal(media[1].src, undefined);
  unchanged();
  ctx.message('close');
  unchanged();
});

test('closing Recap cancels a late stream and leaves the original audio alone', async () => {
  const {ctx, play, media, unchanged} = player();
  const response = Promise.withResolvers();
  ctx.fetch = () => response.promise;
  await play();
  ctx.message('close');
  response.resolve({ok:true, json:async () => ({success:true, streamUrl:'late'})});
  await new Promise(resolve => setImmediate(resolve));
  unchanged();
  assert.equal(media[1].paused, true);
  assert.equal(media[1].src, undefined);
});

test('switching slides retains mute and closing does not resume a newer session', async () => {
  const {ctx, play, media, main} = player();
  await play();
  ctx.message('mute', {muted:true});
  await play({id:'another', title:'Next'});
  assert.equal(media[1].paused, true);
  assert.equal(media[2].muted, true);
  ctx.state.loadToken++;
  ctx.message('close');
  assert.equal(media[2].paused, true);
  assert.equal(main.paused, true);
});

test('version picker still exposes preview controls and toggles the same button off', async () => {
  const {ctx, media, main, unchanged} = player();
  const phases = [];
  const host = {replaceChildren(child) { this.child = child; }};
  const button = {
    title:'Preview', setAttribute(key, value) { this[key] = value; }, removeAttribute(key) { delete this[key]; }
  };
  const preview = ctx.createVersionPreview({open:true, querySelector:() => host});
  const listen = () => preview.start({id:'other', manualYouTube:true}, button, phase => phases.push(phase));
  await listen();
  assert.equal(host.child, media[1]);
  assert.equal(media[1].controls, true);
  assert.equal(button['aria-pressed'], 'true');
  assert.equal(main.paused, true);
  await listen();
  assert.equal(host.child, undefined);
  assert.equal(button['aria-pressed'], undefined);
  assert.deepEqual(phases, ['loading','playing','stopped']);
  unchanged();
});
