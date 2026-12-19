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

for (const slow of [false,true]) test('exact preview recovers with a ' + (slow?'slow':'stalled') + ' native lookup', async () => {
  const id = 'abcdefghijk';
  const ctx = {...fixture(), sourceCycleState:new Map(), require, ACTIVE_PORT:38472, normalizeSoundCloudUrl:x=>x,
    streamUrlCache:new Map(),streamInfoInflight:new Map(),scStreamMetaByUrl:new Map(),
    boundMap(){},getVr:async()=>new Promise(resolve=>{if(slow) setTimeout(()=>resolve("https://example.org/native"),10);}), YT_DLP_CLIENTS:['fixture'],
    executeYtDlp:async args=>!slow && args.at(-1).endsWith('v='+id)?'https://example.org/song':'',
    verifyStreamPlayable:async()=>true,clearTimeout,
    setTimeout:(fn,ms)=>setTimeout(fn,ms>=20000?80:1)};
  vm.runInNewContext(section('function isStrictYtVideoId(', 'function isStreamCacheExpired(') +
    section('async function handleStreamInfo(', 'function upgradeArtworkUrl'),ctx);
  const result = await new Promise((resolve,reject)=>{
    const res = Object.assign(new EventEmitter(),{writeHead(){},end(s){this.writableEnded=true;this.emit('finish');resolve(JSON.parse(s));}});
    ctx.handleStreamInfo({url:'/api/stream-info?platform=youtube&manualYouTube=1&prefetch=1'},res,'',id).catch(reject);
  });
  assert.equal(result.resolvedId,id,JSON.stringify(result));
  assert.equal(result.rawStreamUrl, slow?'https://example.org/native':'https://example.org/song');
});
