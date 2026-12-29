const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

test('custom profile refuses to start caching before a folder is selected', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'swayin-test-'));
  t.after(() => fs.rmSync(root, { recursive:true, force:true }));
  const probe = spawnSync(process.execPath, ['-e', `
    const platform = require('./src/shared/platform');
    const config = require('./src/shared/cache-folder');
    const cancel = config.selectFolder(() => null);
    const chosen = config.selectFolder(() => process.env.TEST_ROOT);
    const saved = config.selectFolder(() => { throw Error('unexpected picker'); });
    console.log(JSON.stringify([cancel, chosen, saved, platform.CACHE_DIR]));
  `], {env:{...process.env, LOCALAPPDATA:root, SWAYIN_DATA_DIR:path.join(root,'profile'), TEST_ROOT:root},encoding:'utf8'});
  const dir = path.join(root,'Swayin-Cache');
  assert.equal(require('../package.json').productName, 'Swayin');
  assert.equal(probe.status,0,probe.stderr);
  assert.deepEqual(JSON.parse(probe.stdout), [null,dir,dir,dir]);
  assert.ok(fs.statSync(dir).isDirectory());
});

test('first play requests disk cache once, local files never request a download', () => {
  const js = fs.readFileSync('src/renderer/modules/audio.js','utf8');
  const sent = [];
  const ctx = {state:{},trackStatsSession:{},isStaticTikTokTrack:()=>false,
    fetch:(_,init)=>{sent.push(JSON.parse(init.body));return Promise.resolve()}};
  vm.runInNewContext(js.slice(js.indexOf('function extractRawStreamUrlForTrack'), js.indexOf('function resetTrackStatsSession')),ctx);
  const track = {id:'VTofYBv-Afk',platform:'youtube',_lastRawStreamUrl:'https://example.org/song'};
  ctx.triggerSmartDiskCacheIfEligible(track,{plays:1});
  ctx.triggerSmartDiskCacheIfEligible(track,{plays:1});
  assert.deepEqual(sent.map(x=>x.shouldCache), [true]);
  ctx.trackStatsSession={};
  ctx.triggerSmartDiskCacheIfEligible({...track,platform:'local'});
  assert.ok(!sent.slice(1).some(x=>x.shouldCache));
});

test('playlist edit keeps labels and position, discards old stream and rejects lookalikes', () => {
  const src = fs.readFileSync('src/renderer/modules/library.js','utf8');
  const scope = {URL};
  vm.runInNewContext(src.slice(src.indexOf('function replaceYouTubeSource'),src.indexOf('function getTrackCanonicalId')), scope);
  const old = {title:'The Monster',artist:'Rihanna',cover:'image',id:'old',_cachedId:'old',isCached:true,_preloadedStreamUrl:'old'};
  const list = [null,old,null];
  assert.equal(typeof scope.replaceYouTubeSource,'function');
  for(const url of ['https://youtube.com.fake/watch?v=VTofYBv-Afk','https://youtube.com/playlist?list=a','file:///test']) {
    assert.throws(()=>scope.replaceYouTubeSource(list,1,url));
    assert.equal(list[1],old);
  }
  for(const url of ['https://youtu.be/VTofYBv-Afk?t=4','https://www.youtube.com/watch?v=VTofYBv-Afk','https://music.youtube.com/watch?v=VTofYBv-Afk']) {
    scope.replaceYouTubeSource(list,1,url);
    const item = JSON.parse(JSON.stringify(list))[1];
    assert.equal(item.id,'VTofYBv-Afk');
    assert.equal(item.manualYouTube,true);
    assert.equal(item.title,old.title);
    assert.equal(item.cover,old.cover);
    assert.equal(item._cachedId,undefined);
    assert.equal(item._preloadedStreamUrl,undefined);
    assert.ok(!item.isCached);
    assert.equal(list.length,3);
  }
});

test('startup cleanup preserves the selected cache folder across restarts', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'swayin-restart-'));
  t.after(() => fs.rmSync(root,{recursive:true,force:true}));
  process.env.SWAYIN_DATA_DIR = root;
  const config = require('../src/shared/cache-folder');
  const folder = config.selectFolder(()=>root);
  fs.writeFileSync(path.join(folder, 'cached.mp3'), Buffer.alloc(25000));
  const js = fs.readFileSync('src/server/server.js','utf8');
  await vm.runInNewContext(js.slice(js.indexOf('async function pruneDiskCache'),js.indexOf('function parseDurationSeconds')), {fs,path,CACHE_DIR:folder,console});
  assert.equal(fs.existsSync(path.join(folder,'.swayin')),true);
  assert.equal(config.selectFolder(()=>null),folder);
  fs.unlinkSync(path.join(folder,'.swayin'));
  const other = path.join(root,'other');
  assert.equal(config.selectFolder(()=>other), path.join(other,'Swayin-Cache'));
  assert.ok(fs.existsSync(path.join(folder, 'cached.mp3')));
});

test('version search keeps same-name recordings with different IDs and skips prefetch',async()=>{
  const server=fs.readFileSync('src/server/server.js','utf8');
  const tracks=['123','456','123'].map(id=>({id,platform:'soundcloud',title:'Song',artist:'Artist',isCached:false}));
  let result, prefetches=0;
  const ctx={normalizeSearchPlatform:p=>p, searchCache:new Map(),setTimeout(){},
    buildRawPool:async()=>({raw:tracks}),rankPool:raw=>raw.slice(0,1),
    prefetchTrack:async()=>{prefetches++}};
  vm.runInNewContext(server.slice(server.indexOf('async function handleSearch('),server.indexOf('async function handleVibeRecommendations')),ctx);
  const res={writeHead(){},end(s){result=JSON.parse(s);}};
  await ctx.handleSearch({},res,'Artist Song','soundcloud',15,0,'relevance',true);
  assert.deepEqual(result.tracks.map(t=>t.id),['123','456']);
  assert.equal(prefetches,0);
});

test('SoundCloud failures are not cached as successful empty version searches', async () => {
  const server = fs.readFileSync('src/server/server.js', 'utf8');
  for (const failure of [503, 403, 'timeout', 'malformed', 'errors']) {
    let recovered = false;
    const ctx = {
      normalizeSearchPlatform: p => p, searchCache: new Map(), setTimeout(){}, AbortSignal,
      httpGetJson: async () => null, refreshSoundCloudClientId: async () => 'fixture',
      refreshServerScClientId: async () => 'fixture',
      fetch: async () => {
        if (recovered) return Response.json({collection:[]});
        if (failure === 'timeout') throw new DOMException('Timed out', 'TimeoutError');
        if (failure === 'errors') return Response.json({collection:[], errors:[{}]});
        if (failure === 'malformed') return Response.json({});
        return new Response(null, {status:failure});
      }
    };
    for (const [start,end] of [['fetchSoundCloudSearch','fetchMetadataSearchFallback'], ['buildRawPool','handleVibeRecommendations']]) {
      vm.runInNewContext(server.slice(server.indexOf('async function '+start+'('),server.indexOf('async function '+end+'(')),ctx);
    }
    const search = async () => {
      let status, body;
      const res = {writeHead(code){status=code;}, end(s){body=JSON.parse(s);}};
      await ctx.handleSearch({},res,'JEEMBO, Husky ТОПЬ','soundcloud',20,0,'relevance',true);
      return [status,body.success,body.tracks];
    };
    assert.deepEqual(await search(), [502,false,undefined], String(failure));
    recovered = true;
    assert.deepEqual(await search(), [200,true,[]]);
  }
});

test('Songs tab reports a SoundCloud failure even when playlists match', async () => {
  const ui = fs.readFileSync('src/renderer/modules/ui.js','utf8');
  function element() {
    return {children:[], classList:{remove(){}}, addEventListener(){},
      appendChild(child){this.children.push(child);}, set innerHTML(value){this.children=[];}};
  }
  const host = element();
  const ctx = {
    document:{createElement:element,createDocumentFragment:element}, navigator:{onLine:true},
    getQuickSearchResultsHost:()=>host, getSearchPlatformDefs:()=>[], getActiveSearchPlatform:()=>'soundcloud',
    getSearchApiPlatform:()=>'soundcloud', buildTrackListSkeletonHtml:()=>'', state:{serverPort:1234},
    quickSearchState:{filter:'songs',token:0},
    fetch:async url=>url.includes('/api/search?') ? Response.json({success:false},{status:502})
      : Response.json({success:true,playlists:[{title:'Matching playlist'}]})
  };
  vm.runInNewContext(ui.slice(ui.indexOf('function renderQuickSearchResults('),ui.indexOf('function scheduleQuickSearch(')),ctx);
  await ctx.executeQuickSearch('JEEMBO, Husky ТОПЬ');
  assert.equal(ctx.quickSearchState.playlists.length,1);
  assert.equal(host.children.at(-1).children[0].textContent,'Failed to load search results');
});

test('quick search promotes exact titles before limits and plays the displayed queue', async () => {
  const ui = fs.readFileSync('src/renderer/modules/ui.js', 'utf8');
  function element(tagName) {
    return {tagName, children:[], classList:{remove(){}}, addEventListener(type, fn){this[type]=fn;},
      appendChild(child){this.children.push(...(child.fragment ? child.children : [child]));}};
  }
  const host = element();
  const title = 'Yellow Arrow';
  const tracks = Array.from({length:6}, (_, id) => ({id, title:title+' (feat. Guest)'}));
  tracks.push({id:6, title}, {id:7, title});
  const artists = Array.from({length:8}, (_, i) => ({name:'Artist '+i})).concat({name:title});
  let played, prefetched;
  const ctx = {
    document:{createElement:element, createDocumentFragment:()=>({...element(),fragment:true})},
    getQuickSearchResultsHost:()=>host, getSearchPlatformDefs:()=>[], getActiveSearchPlatform:()=>'all',
    quickSearchState:{filter:'all', token:0}, navigator:{onLine:true}, buildTrackListSkeletonHtml:()=>'',
    getSearchApiPlatform:()=>'all', prefetchVisibleTracks:list=>{prefetched=list;},
    fetch:async url=>Response.json(url.includes('/api/search?') ? {success:true, serverRanked:true, tracks, artists}
      : {success:true, albums:[{title}], playlists:[]}),
    escapeHtml:String, state:{}, closeQuickSearch(){}, playTrack(...args){played=args;}
  };
  vm.runInNewContext(ui.slice(ui.indexOf('function extractQuickSearchArtists('),ui.indexOf('function scheduleQuickSearch(')),ctx);
  await ctx.executeQuickSearch(' YELLOW  arrow ');
  assert.equal(prefetched[0].id,6);
  assert.equal(ctx.quickSearchState.artists[0]?.name,title);
  const rows = host.children.at(-1).children.filter(row=>row.className.startsWith('qs-row '));
  assert.ok(rows.every(row=>row.tagName==='button' && row.type==='button'));
  assert.deepEqual(rows.slice(0,4).map(row=>row.className), ['qs-row qs-row-track','qs-row qs-row-track','qs-row qs-row-artist','qs-row qs-row-album']);
  assert.equal(rows.length,10);
  rows[1].click();
  assert.equal(played[0].id,7);
  assert.deepEqual(Array.from(played[1], track=>track.id),[6,7,0,1,2,3,4,5]);
  assert.equal(played[2],1);
});

test('Ctrl+F opens quick search and replaces the previous default', () => {
  const ui = fs.readFileSync(path.join(__dirname, '../src/renderer/modules/ui.js'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '../src/renderer/index.html'), 'utf8');
  const badge = { classList: { toggle() {} } };
  const topInput = { value: '' };
  let keydown;
  let toggles = 0;
  let opens = 0;
  let karaoke = 0;
  let disabled = false;
  const context = {
    localStorage: {
      getItem: key => key === 'swayin_shortcuts_disabled' ? (disabled ? '1' : null) :
        JSON.stringify({ search: { code: 'KeyK', ctrl: true, shift: false, alt: false } })
    },
    window: { addEventListener(type, handler) { if (type === 'keydown') keydown = handler; } },
    document: {
      getElementById: id => id === 'search-shortcut-badge' ? badge : null,
      querySelector: () => null
    },
    el: { searchInput: topInput, quickSearchInput: { value: '' } },
    getQuickSearchState: () => ({ open: false }),
    openQuickSearch() { opens++; },
    openTvKaraoke() { karaoke++; },
    toggleQuickSearch() { toggles++; }
  };
  vm.runInNewContext(ui.slice(ui.indexOf('function isTextInput('), ui.indexOf('var btnTopProfileMenu =')), context);
  vm.runInNewContext(ui.slice(ui.indexOf('function syncSearchShortcutBadges('), ui.indexOf('function animateQuickSearchHostHeight(')), context);

  function press(code, modifiers = {}) {
    const event = {
      code, ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, ...modifiers,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() {}
    };
    keydown(event);
    return event;
  }

  const searchShortcut = press('KeyF');
  assert.equal(searchShortcut.defaultPrevented, true);
  assert.equal(toggles, 1);
  assert.equal(press('KeyF', { ctrlKey: false, metaKey: true }).defaultPrevented, true);
  assert.equal(toggles, 2);
  const oldShortcut = press('KeyK');
  assert.equal(oldShortcut.defaultPrevented, undefined);
  assert.equal(context.runKeyboardShortcut(oldShortcut), false);
  assert.equal(context.runKeyboardShortcut(searchShortcut), true);
  assert.equal(opens, 1);
  assert.equal(context.runKeyboardShortcut(press('KeyF', { ctrlKey: false })), true);
  assert.equal(karaoke, 1);

  disabled = true;
  assert.equal(press('KeyF').defaultPrevented, undefined);
  assert.equal(toggles, 2);

  context.syncSearchShortcutBadges();
  assert.equal(badge.textContent, 'CTRL+F');
  context.document.activeElement = topInput;
  context.syncSearchShortcutBadges();
  assert.equal(badge.textContent, 'ESC');
  assert.match(html, /id="search-shortcut-badge"[^>]*>CTRL\+F<\/button>/);
});
