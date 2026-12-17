const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function share(track, stream, limit) {
  const code = fs.readFileSync('src/renderer/modules/library.js', 'utf8');
  const start = code.indexOf('function buildSwayinShareUrl(');
  const fn = vm.runInNewContext('(' + code.slice(start, code.indexOf('var crossfadeTriggered', start)).trim() + ')',
    { URL, URLSearchParams, applyTrackRenames() {} });
  return new URL(fn(track, stream, '', limit));
}

test('clipboard shares use Swayin and preserve the source, stream and artwork', () => {
  const track = { title: 'Ёж & Owl', artist: 'A+B', id: 'abcdefghijk', cover: 'https://example.org/a.jpg' };
  const stream = 'https://example.org/file.mp3?x=3&y=4';
  const url = share(track, stream);
  assert.equal(url.origin + url.pathname, 'https://thewhadda.github.io/Swayin/share/');
  assert.equal(url.searchParams.get('n'), track.title);
  assert.equal(url.searchParams.get('stream'), stream);
  assert.equal(url.searchParams.get('img'), track.cover);
  assert.match(url.searchParams.get('url'), /abcdefghijk/);
});

test('Discord keeps a usable source when the title exceeds the button limit', () => {
  const url = share({ title: '音'.repeat(500), id: 'abcdefghijk' }, '', 500);
  assert.ok(url.href.length <= 500);
  assert.match(url.searchParams.get('url') || '', /abcdefghijk/);
  assert.doesNotMatch(url.searchParams.get('n') || '', /�/);
});

test('local tracks never expose filesystem paths or loopback streams', () => {
  const url = share({ platform:'local', title:'Song', url:'file:///private', cover:'http://localhost:3000/art' }, 'http://127.0.0.1/song');
  for (const key of ['url', 'img', 'stream']) assert.equal(url.searchParams.has(key), false);
});

test('catalog has installable local themes and plugins', () => {
  const ui = fs.readFileSync('src/renderer/modules/ui.js', 'utf8');
  assert.match(ui, /TheWhadda\/Swayin\/main\/docs\/market\//);
  const items = JSON.parse(fs.readFileSync('docs/market/items.json'));
  assert.deepEqual(new Set(items.map(item => item.type)), new Set(['theme','plugin']));
  for (const item of items) {
    for (const path of [item.cover_url, item.download_url]) assert.ok(fs.statSync('docs/market/' + path).size);
    if (item.type === 'plugin') {
      const install = new Function('Swayin', fs.readFileSync('docs/market/' + item.download_url, 'utf8'));
      let stopped = false;
      const plugin = install({ on: () => () => { stopped = true; } });
      plugin.stop();
      assert.ok(stopped);
    }
  }
});

test('the chart resolves entries from the Swayin repository', () => {
  const source = fs.readFileSync('src/server/server.js', 'utf8');
  assert.match(source, /TheWhadda\/Swayin\/main\/docs\/chart\.json/);
  const {tracks} = JSON.parse(fs.readFileSync('docs/chart.json'));
  assert.ok(tracks.length >= 10);
  assert.ok(tracks.every(t => t.title && t.artist));
  assert.equal(new Set(tracks.map(t => [t.artist,t.title].join('/'))).size, tracks.length);
});

test('recap loads from the installed app and accepts only its own frame', () => {
  const ui = fs.readFileSync('src/renderer/modules/ui.js','utf8');
  assert.match(ui, /iframe.src = 'recap\/index.html'/);
  assert.match(ui, /e.source !== iframe.contentWindow/);
  assert.doesNotMatch(ui, /RECAP_REMOTE_HTML_URL/);
});

test('December and January recaps use the right year and isolate monthly plays', () => {
  const code = fs.readFileSync('src/renderer/modules/audio.js', 'utf8');
  const source = code.slice(code.indexOf('  function recapPeriod('), code.indexOf('  window.computeRecapStats'));
  const now = new Date(2030, 0, 3);
  const logs = [
    { ts: new Date(2029, 11, 12).getTime(), id:'soundcloud:123', title:'December', artist:'X', sec:120 },
    { ts: new Date(2029, 2, 1).getTime(), id:'yt:abc', title:'March', artist:'X', sec:60 }
  ];
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
  }
  const context = vm.createContext({ Date:Clock, getRecapLogEntries: () => logs });
  vm.runInContext(source, context);
  assert.equal(context.recapPeriod('yearly').id, '2029');
  assert.equal(context.computeRecapStats('yearly').minutes, 3);
  const monthly = context.computeRecapStats('monthly');
  assert.equal(monthly.minutes, 2);
  assert.equal(monthly.topTracks[0].id, '123');
  assert.equal(monthly.topTracks[0].platform, 'soundcloud');
  now.setMonth(2);
  assert.equal(context.computeRecapStats('monthly').minutes, 0);
});

test('share links retain the resolved public page when the direct stream expires', async () => {
  const code = fs.readFileSync('src/renderer/modules/utils.js', 'utf8');
  const source = code.slice(code.indexOf('  async function resolveFullTrackStreamForShare'), code.indexOf('  window.executeCopyShareLink'));
  const url = 'https://soundcloud.com/artist/song';
  let shared;
  const context = vm.createContext({
    state:{}, isShareInProgress:false, showShareSpinnerToast:()=>()=>{}, showToast(){},
    AbortController, AbortSignal, setTimeout(){}, clearTimeout(){},
    fetch: async () => Response.json({success:true, streamUrl:'https://example.org/song.m3u8', shareWebUrl:url}),
    buildSwayinShareUrl: (_, stream, source) => source,
    navigator:{ clipboard:{writeText: value => {shared=value;}}}
  });
  vm.runInContext(source, context);
  await context.executeCopyShareLink({id:'123',platform:'soundcloud'});
  assert.equal(shared,url);
});

test('refresh resolves the curated order, deduplicates entries and reuses the chart offline', async () => {
  const code = fs.readFileSync('src/server/server.js','utf8');
  const fetchChart = code.slice(code.indexOf('async function fetchGithubSwayinChart'), code.indexOf('async function handleTopChart'));
  const serve = code.slice(code.indexOf('async function handleTopChart'), code.indexOf('const COMMUNITY_CACHE_FILE'));
  const tracks = JSON.parse(fs.readFileSync('docs/chart.json')).tracks;
  const context = vm.createContext({
    url:require('node:url'), SWAYIN_CHART_URL:'fixture', githubChartInFlight:null,
    githubChartCache:{ts:0,tracks:[]}, saveGithubChartCacheDisk(){},
    httpGetJson:async () => ({tracks:[...tracks,tracks[0]]}),
    resolveGithubChartEntry:async t => t, dedupeTrendingTracks:t=>t,
    decorateTopChartTracks:t=>t, setTimeout(){return {};}
  });
  vm.runInContext(fetchChart + serve,context);
  let result;
  const response = {writeHead(){},end(data){result=JSON.parse(data);}};
  const request = {url:'/api/top-chart?force=1'};
  await context.handleTopChart(request,response);
  assert.deepEqual(result.tracks,tracks);
  context.httpGetJson = async () => { throw Error('offline'); };
  await context.handleTopChart(request,response);
  assert.deepEqual(result.tracks,tracks);
});
