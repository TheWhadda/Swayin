const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {EventEmitter} = require('node:events');
const server = fs.readFileSync('src/server/server.js', 'utf8');
const section = (start, end) => server.slice(server.indexOf(start), server.indexOf(end, server.indexOf(start)));
const song = {title:'Creep', artist:'Radiohead', duration:237};
const edit = {title:'creep - radiohead (bass boosted)', artist:'Uploader', duration:237};
function fixture() {
  const cached = {...song, isAutoCache:true, sourceMeta:edit};
  const ctx = {...require('../search-text'), path, CACHE_DIR:'cache', LIBRARY_DIR:'library', METADATA_PATH:'index',
    trackMetadataIndex:{dz_1:cached, __sources:{song:cached}},
    fs:{existsSync:p=>p==='index'||p===path.join('cache','dz_1.mp3'),statSync:()=>({size:50000}),
      promises:{stat:async p=>({size:ctx.fs.existsSync(p)?50000:0}),utimes:async()=>{}}},
    getMetaCacheId:()=> 'trk_1', metaKey:()=> 'song', matchMeta:()=>true};
  vm.runInNewContext(section('function stripYoutubeTopic(', 'function boundMap(') +
    section('function getSavedTrackSource(', 'function deleteSavedTrackSource(') +
    section('function cleanTrackId(', 'async function pruneDiskCache(') +
    section('const STREAM_VARIANT_MARKERS', 'async function handleStreamInfo('), ctx);
  return ctx;
}

test('standard track excludes edited sources even in the last fallback pool', () => {
  const {scoreStreamCandidate:score} = fixture();
  for (const tag of ['bass boosted','BASSBOOST','Bass-Boosted','bass boosted 🔊','Bass Boosted🔊','Bass Boosted+Reverb','slowed + reverb','sped up','nightcore','remix','live at Reading','acoustic','cover']) {
    const candidate = {...song,title:'Creep ('+tag+')'};
    assert.ok(score('Creep','Radiohead',237,candidate) <= -50, tag);
    assert.ok(score(candidate.title,'Radiohead',237,candidate) >= 40, tag);
  }
  assert.ok(score('Creep','Radiohead',237,{...song,artist:'Bass Boosted'}) <= -50);
  assert.ok(score('Creep','Radiohead',237,{...song,artist:'Nightcore',title:'Radiohead - Creep'}) <= -50);
  assert.ok(score('Creep','Radiohead',237,edit) <= -50);
  assert.ok(score('Creep','Radiohead',237,{...song,artist:'Radiohead - Topic'}) >= 40);
  assert.ok(score('Creep','Radiohead',237,{...song,title:'Radiohead - Creep (Official Video)'}) >= 40);
});

test('old automatic edit is skipped by ID, metadata and saved source without deleting files', async () => {
  const ctx = fixture();
  assert.equal(await ctx.findCachedFile('dz_1'), null);
  assert.equal(ctx.findCachedFileByMeta('Creep','Radiohead'), null);
  assert.equal(ctx.getSavedTrackSource('Radiohead','Creep'), null);
  ctx.trackMetadataIndex.dz_1.manualSoundCloud = true;
  assert.ok(await ctx.findCachedFile('dz_1'));
});

test('an artist in parentheses on a third-party recording does not identify the performer', () => {
  const {scoreStreamCandidate:score} = fixture();
  const cover = {title:'No Surprises (Radiohead)',artist:'Other artist',duration:228};
  assert.ok(score('No Surprises','Radiohead',230,cover) <= -50);
  assert.ok(score('Song','Jo',228,{title:'Song (Jo)',artist:'Joanne'}) <= -50);
  assert.ok(score(cover.title,cover.artist,228,cover) >= 40);
  assert.ok(score('No Surprises','Radiohead',230,{...cover,title:'Radiohead - No Surprises'}) >= 40);
});

for (const signedIn of [false,true]) test('YouTube preview with sign-in ' + signedIn, async () => {
  const id = 'abcdefghijk';
  const attempts = [];
  const ctx = {...fixture(),sourceCycleState:new Map(),require,ACTIVE_PORT:38472,normalizeSoundCloudUrl:x=>x,
    streamUrlCache:new Map(),streamInfoInflight:new Map(),scStreamMetaByUrl:new Map(),boundMap(){},
    getVr:async()=>null, YT_DLP_CLIENTS:['fixture'],hasYtLoginCookies:()=>signedIn,
    executeYtDlp:async (args,timeout,opts)=>{
      attempts.push({args,opts});
      if(opts.noCookies || !signedIn) throw Error('Sign in to confirm you are not a bot');
      return 'https://example.org/studio';
    },verifyStreamPlayable:async()=>true,clearTimeout,setTimeout};
  vm.runInNewContext(section('function isStrictYtVideoId(', 'function isStreamCacheExpired(') +
    section('async function handleStreamInfo(', 'function upgradeArtworkUrl'),ctx);
  let result;
  const res = Object.assign(new EventEmitter(),{writeHead(){},end(s){this.writableEnded=true;this.emit('finish');result=JSON.parse(s);}});
  await ctx.handleStreamInfo({url:'/api/stream-info?platform=youtube&manualYouTube=1&prefetch=1'},res,'',id);
  if (!signedIn) {
    assert.equal(result.needAuth,true);
    assert.ok(attempts.every(a=>a.opts.noCookies));
  } else {
    assert.equal(result.resolvedId,id);
    const auth = attempts.find(a=>!a.opts.noCookies);
    assert.ok(auth.args.at(-1).endsWith('v='+id));
    assert.ok(!auth.args.includes('--no-check-certificates'));
    assert.ok(!auth.args.includes('--extractor-args'));
    assert.ok(auth.args.includes('--check-formats'));
    assert.equal(auth.opts.youtubeRuntime,true);
    const count = attempts.length;
    ctx.isStreamCacheExpired = () => false;
    const replay = Object.assign(new EventEmitter(),{writeHead(){},end(s){this.writableEnded=true;this.emit('finish');result=JSON.parse(s);}});
    await ctx.handleStreamInfo({url:'/api/stream-info?platform=youtube&manualYouTube=1&prefetch=1'},replay,'',id);
    assert.equal(result.resolvedId,id);
    assert.equal(attempts.length,count,'replaying a fresh exact preview should reuse its verified stream');
    const play = Object.assign(new EventEmitter(),{writeHead(){},end(s){this.writableEnded=true;this.emit('finish');result=JSON.parse(s);}});
    await ctx.handleStreamInfo({url:'/api/stream-info?platform=youtube&manualYouTube=1'},play,'',id,'youtube','Song','Artist');
    assert.equal(result.resolvedId,id);
    assert.equal(attempts.length,count,'applying a fresh exact preview should reuse its verified stream');
    assert.equal(result.sourceMeta.title,'Song');
  }
});

for (const [exactLookupFails, description] of [
  [false, 'can use the fallback while the primary lookup is pending'],
  [true, 'can try the saved recording after both exact-ID lookups fail'],
  ['stall', 'leaves time for a saved recording when exact-ID lookup stalls'],
  ['late', 'can still use an exact recording that becomes ready after fallback starts']
]) test('ordinary Song 2 playback ' + description, async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const id = 'SSbBvKaM6sk';
  const savedId = 'abcdefghijk';
  const streamUrl = 'https://example.org/song-2';
  const attempts = [];
  const native = Promise.withResolvers();
  const saved = Promise.withResolvers();
  const ctx = {...fixture(),sourceCycleState:new Map(),require,ACTIVE_PORT:38472,normalizeSoundCloudUrl:x=>x,
    streamUrlCache:new Map(),streamInfoInflight:new Map(),scStreamMetaByUrl:new Map(),boundMap(){},
    findDownloadedFile:async () => null,saveTrackSource(){},hasYtLoginCookies:() => true,
    getSavedTrackSource:() => ({platform:'youtube',resolvedId:savedId}),
    getVr:async candidateId => candidateId === id ? native.promise : null,
    executeYtDlp:async args => {
      const candidateId = new URL(args.at(-1)).searchParams.get('v');
      attempts.push(candidateId);
      if (exactLookupFails === 'late' && candidateId === savedId) return saved.promise;
      return exactLookupFails && candidateId === id ? '' : streamUrl;
    },verifyStreamPlayable:async url => url === streamUrl,clearTimeout,setTimeout};
  vm.runInNewContext(section('function isStrictYtVideoId(', 'function isStreamCacheExpired(') +
    section('async function handleStreamInfo(', 'function upgradeArtworkUrl'),ctx);

  let result;
  const res = Object.assign(new EventEmitter(),{writeHead(){},end(s){this.writableEnded=true;this.emit('finish');result=JSON.parse(s);}});
  const request = ctx.handleStreamInfo({url:'/api/stream-info?platform=youtube'},res,'',id,'youtube','Song 2','Blur',122);
  const flush = () => new Promise(setImmediate);
  try {
    await flush();
    t.mock.timers.tick(1199);
    assert.deepEqual(attempts,[]);
    t.mock.timers.tick(1);
    await flush();
    assert.deepEqual([...attempts],[id]);
    if (exactLookupFails) {
      assert.equal(result,undefined);
      if (exactLookupFails === 'stall' || exactLookupFails === 'late') {
        t.mock.timers.tick(4800);
        await flush();
        assert.deepEqual([...attempts],[id,savedId]);
        if (exactLookupFails === 'late') {
          native.resolve(streamUrl);
          await flush();
          assert.equal(result?.resolvedId, id);
          saved.resolve('');
        }
      } else {
        native.resolve(null);
      }
      await request;
      assert.deepEqual([...attempts],[id,savedId]);
    }
    assert.equal(result?.resolvedId,exactLookupFails && exactLookupFails !== 'late' ? savedId : id);
    assert.equal(result.rawStreamUrl,streamUrl);
  } finally {
    native.resolve(null);
    saved.resolve('');
    await request;
  }
});

test('foreground starts the same recording fallback promptly and keeps time for a saved match', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const id = 'abcdefghijk', savedId = 'lmnopqrstuv';
  const attempts = [];
  const ctx = {...fixture(),sourceCycleState:new Map(),require,ACTIVE_PORT:38472,normalizeSoundCloudUrl:x=>x,
    streamUrlCache:new Map(),streamInfoInflight:new Map(),scStreamMetaByUrl:new Map(),boundMap(){},
    findDownloadedFile:async()=>null,saveTrackSource(){},hasYtLoginCookies:()=>true,
    getSavedTrackSource:()=>({platform:'youtube',resolvedId:savedId}),
    getVr:async vid=>vid===savedId?'https://example.org/studio':new Promise(()=>{}),
    executeYtDlp:async args=>{ attempts.push(new URL(args.at(-1)).searchParams.get('v')); return ''; },
    clearTimeout,setTimeout};
  vm.runInNewContext(section('function isStrictYtVideoId(', 'function isStreamCacheExpired(') +
    section('async function handleStreamInfo(', 'function upgradeArtworkUrl'),ctx);
  let result;
  const res = Object.assign(new EventEmitter(),{writeHead(){},end(s){this.writableEnded=true;this.emit('finish');result=JSON.parse(s);}});
  const request = ctx.handleStreamInfo({url:'/api/stream-info?platform=youtube&foreground=1'},res,'',id,'youtube','Song','Artist',180);
  await new Promise(setImmediate);
  t.mock.timers.tick(300);
  await new Promise(setImmediate);
  assert.deepEqual(attempts,[id]);
  t.mock.timers.tick(1700);
  await new Promise(setImmediate);
  assert.equal(result?.resolvedId,savedId);
  await request;
});

test('a foreground playback request does not wait behind a stalled prefetch', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const id = 'abcdefghijk';
  const streamUrl = 'https://example.org/studio';
  const pendingPrefetch = Promise.withResolvers();
  const ctx = {
    ...fixture(), require, ACTIVE_PORT: 38472, normalizeSoundCloudUrl: x => x, boundMap() {},
    streamUrlCache: new Map(), streamInfoInflight: new Map([[id + '_medium', pendingPrefetch.promise]]),
    scStreamMetaByUrl: new Map(), sourceCycleState: new Map(), findDownloadedFile: async () => null,
    saveTrackSource() {}, getVr: async () => streamUrl, clearTimeout, setTimeout
  };
  vm.runInNewContext(section('function isStrictYtVideoId(', 'function isStreamCacheExpired(') +
    section('async function handleStreamInfo(', 'function upgradeArtworkUrl'), ctx);
  let result;
  const res = Object.assign(new EventEmitter(), {
    writeHead() {},
    end(data) {
      this.writableEnded = true;
      this.emit('finish');
      result = JSON.parse(data);
    }
  });
  const request = ctx.handleStreamInfo({ url: '/api/stream-info?platform=youtube&foreground=1' },
    res, '', id, 'youtube', 'Song', 'Artist');
  try {
    await new Promise(setImmediate);
    t.mock.timers.tick(300);
    await new Promise(setImmediate);
    assert.equal(result?.rawStreamUrl, streamUrl);
  } finally {
    pendingPrefetch.resolve(null);
    await request;
  }
});

test('Windows extractor keeps the system Path when launching the audio tool', async () => {
  const {StringDecoder} = require('node:string_decoder');
  let childEnv;
  const ctx = {process:{env:{Path:'C:\\Node;C:\\Tools'},platform:'win32'},os:{homedir:()=> 'C:\\User'},path:path.win32,
    serverActiveProxy:'',StringDecoder,setTimeout,clearTimeout,jsRuntime:()=>({spec:'node',env:{}}),
    ytDlpCommand:args=>({bin:'fixture',args}),spawn:(bin,args,opts)=>{
      childEnv=opts.env;
      const child=Object.assign(new EventEmitter(),{stdout:new EventEmitter(),stderr:new EventEmitter()});
      queueMicrotask(()=>child.emit('close',0));
      return child;
    }};
  vm.runInNewContext(section('function executeYtDlp(', 'const thumbHostFails'),ctx);
  await ctx.executeYtDlp([],1000,{noCookies:true,youtubeRuntime:true});
  const keys=Object.keys(childEnv).filter(k=>k.toLowerCase()==='path');
  assert.equal(keys.length,1);
  assert.ok(childEnv[keys[0]].startsWith('C:\\Node;C:\\Tools'));
});

test('a stalled extractor for the first edition cannot block another studio match', async () => {
  const songs = ['abcdefghijk','zyxwvutsrqp'].map(id=>({...song,id}));
  const ctx = fixture();
  Object.assign(ctx,{require,ACTIVE_PORT:38472,normalizeSoundCloudUrl:x=>x,
    streamUrlCache:new Map(),streamInfoInflight:new Map(),scStreamMetaByUrl:new Map(),boundMap(){},
    findDownloadedFile:async()=>null,ytmusicSearch:async()=>songs,
    getVr:async id=>id===songs[1].id?'https://example.org/studio':null,
    YT_DLP_CLIENTS:['fixture'],hasYtLoginCookies:()=>true,executeYtDlp:async()=>new Promise(()=>{}),
    clearTimeout,setTimeout:(fn,delay)=>setTimeout(fn,delay>=20000?80:5)});
  vm.runInNewContext(section('function isStrictYtVideoId(', 'function isStreamCacheExpired(') +
    section('async function handleStreamInfo(', 'function upgradeArtworkUrl'),ctx);
  const result = await new Promise((resolve,reject)=>{
    const res = Object.assign(new EventEmitter(),{writeHead(){},end(s){this.writableEnded=true;this.emit('finish');resolve(JSON.parse(s));}});
    ctx.handleStreamInfo({url:'/api/stream-info?platform=deezer&prefetch=1'},res,'','dz_1','deezer',song.title,song.artist,237).catch(reject);
  });
  assert.equal(result.resolvedId,songs[1].id,JSON.stringify(result));
});

for (const slow of [false,true]) test('exact preview recovers with a ' + (slow?'slow':'stalled') + ' native lookup', async () => {
  const id = 'abcdefghijk';
  const delays = [];
  const ctx = {...fixture(), sourceCycleState:new Map(), require, ACTIVE_PORT:38472, normalizeSoundCloudUrl:x=>x,
    streamUrlCache:new Map(),streamInfoInflight:new Map(),scStreamMetaByUrl:new Map(),
    hasYtLoginCookies:()=>false, boundMap(){},getVr:async()=>new Promise(resolve=>{if(slow) setTimeout(()=>resolve("https://example.org/native"),10);}), YT_DLP_CLIENTS:['fixture'],
    executeYtDlp:async args=>!slow && args.at(-1).endsWith('v='+id)?'https://example.org/song':'',
    verifyStreamPlayable:async()=>true,clearTimeout,
    setTimeout:(fn,ms)=>{delays.push(ms);return setTimeout(fn,ms>=20000?80:1);}};
  vm.runInNewContext(section('function isStrictYtVideoId(', 'function isStreamCacheExpired(') +
    section('async function handleStreamInfo(', 'function upgradeArtworkUrl'),ctx);
  const result = await new Promise((resolve,reject)=>{
    const res = Object.assign(new EventEmitter(),{writeHead(){},end(s){this.writableEnded=true;this.emit('finish');resolve(JSON.parse(s));}});
    ctx.handleStreamInfo({url:'/api/stream-info?platform=youtube&manualYouTube=1&prefetch=1'},res,'',id).catch(reject);
  });
  assert.equal(result.resolvedId,id,JSON.stringify(result));
  assert.equal(delays.find(ms=>ms<10000),1200,'a stalled native lookup starts the fallback after 1.2 seconds');
  assert.equal(result.rawStreamUrl, slow?'https://example.org/native':'https://example.org/song');
});

test('near-end prefetch replaces a cached URL that expires before the transition', async () => {
  const id = 'abcdefghijk';
  const expiring = 'https://example.org/song?expire=' + (Math.floor(Date.now()/1000)+10);
  const updated = 'https://example.org/song?expire=' + (Math.floor(Date.now()/1000)+3600);
  const ctx = {...fixture(), require, ACTIVE_PORT:38472, normalizeSoundCloudUrl:x=>x,
    boundMap(){},sourceCycleState:new Map(),scStreamMetaByUrl:new Map(),streamInfoInflight:new Map(),
    streamUrlCache:new Map([[id+'_medium',{timestamp:Date.now(),data:{rawStreamUrl:expiring}}]]),
    getVr:async()=>updated,findDownloadedFile:async()=>null,clearTimeout,setTimeout};
  vm.runInNewContext(section('function isStrictYtVideoId(', 'function evictStreamCache(') +
    section('async function handleStreamInfo(', 'function upgradeArtworkUrl'),ctx);
  let result;
  const res = Object.assign(new EventEmitter(),{writeHead(){},end(s){this.writableEnded=true;this.emit('finish');result=JSON.parse(s);}});
  await ctx.handleStreamInfo({url:'/api/stream-info?platform=youtube&prefetch=1&nearEnd=1'},res,'',id);
  assert.equal(result.rawStreamUrl,updated);
});
