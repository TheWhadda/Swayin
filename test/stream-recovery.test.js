const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const {EventEmitter} = require('node:events');

const audio = fs.readFileSync('src/renderer/modules/audio.js','utf8');
const id = 'DJ2mptYERQ0';
const proxy = 'http://127.0.0.1:38472/api/audio-proxy?url=fixture';

test('switching tracks releases outgoing audio before stream lookup except during crossfade', async () => {
  const start = audio.indexOf('async function playTrack(');
  const end = audio.indexOf('sendStateToServer();', start);
  const noop = () => {};
  for (const crossfade of [false, true]) {
    const calls = [];
    const nativeAudio = {
      src: proxy, paused: false, currentTime: 32,
      pause() { this.paused = true; },
      removeAttribute(key) { delete this[key]; },
      load() { calls.push(this.src); }
    };
    const ctx = {
      state: {currentTrack: {id: 'old'}, isPlaying: true}, el: {nativeAudio},
      crossfadeFadeInPending: crossfade, syncState: null, hlsInstance: null,
      localStorage: {getItem: noop}, navigatingBack: false, currentAlbumPlayRunId: 0,
      repairTikTokTrack: noop, flushTrackStatsSession: noop, resetTrackStatsSession: noop,
      getRamPrefetchedEntry: noop, applyTrackRenames: noop, prioritizeTrackStream: noop,
      resetLevelWatcher: noop, pushPlayHistory: noop, initAudioContext: noop,
      updatePlayPauseButton: noop, stopCrossfadeTail: () => calls.push('stop tail'),
      audioEngine: {audioSettings: {echo: 20}, flushEffects: () => calls.push('flush')}
    };
    const freshness = audio.slice(audio.indexOf('function isPreparedStreamFresh('), audio.indexOf('async function preloadNextTrackStream('));
    vm.runInNewContext(freshness + audio.slice(start, end) + '}', ctx);
    await ctx.playTrack({id: 'next'});
    assert.equal(nativeAudio.src, crossfade ? proxy : undefined);
    assert.equal(nativeAudio.paused, !crossfade);
    assert.deepEqual(calls, crossfade ? [] : ['stop tail', undefined, 'flush']);
  }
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
  const ctx={window:{addEventListener(){}},getTrackStatId:track=>track.id};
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
  const ctx = {state:{queue:[{},track],queueIndex:0,serverPort:38472},
    getSmartPeekNextIndex:()=>1,isStaticTikTokTrack:()=>false,AbortController,URL,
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
