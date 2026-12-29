const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const song = {id:'one', title:'Бит шатает голову', artist:'Хаски', duration:231};
const alias = {...song, id:'two', artist:'Husky'};

function setup(favorites, query = '') {
  const ctx = {
    state:{favorites}, el:{favoritesSearchInput:{value:query}, favoritesTracksList:{}, favoritesSubtitle:{}},
    document:{querySelectorAll:()=>[], getElementById:()=>null, querySelector:()=>null},
    localStorage:{getItem:()=>null, setItem(){}}, setTimeout(){}, isStaticTikTokTrack:()=>false,
    sortTracks:list=>list, floatPinned:(_,list)=>list, pinScopeFor:()=>'', getTrackSortMode:()=>'manual',
    favoritesRecsCached: null,
    renderTracks(el,list){ctx.rows = el._virtualTracks = Array.from(list)},
    playCollectionTracks(list){ctx.queue = Array.from(list)},
    enableTrackSort(options){ctx.reorder = options.onReorder}
  };
  function load(file, first, last) {
    const source = fs.readFileSync('src/renderer/modules/'+file+'.js','utf8').replace(/\r\n/g,'\n');
    const start = source.indexOf(first);
    vm.runInNewContext(source.slice(start,source.indexOf(last,start)), ctx);
  }
  load('import','var CYR =','function normalizeForMatch');
  load('library','function hasManualRecording','function getTrackTrims');
  load('library','function isTrackFavorited','function toggleFavorite(');
  load('library','function sortTracksFor','function setupSortDropdown');
  load('library','function playFavorites()','var btnPlayFavorites');
  load('library','enableTrackSort({\n    container: el.favoritesTracksList','function ensurePlaylistManualSortMode');
  load('library','function animateRemoveFavoriteTrackRow','function updateFavoriteIcon');
  Object.assign(ctx, {
    repairTikTokTrack(){}, updateFavoritesBadge(){}, updateFavoriteIcon(){}, updateRpSaveButton(){},
    createTrackRow:()=>({classList:{add(){}}})
  });
  Object.assign(ctx.el.favoritesTracksList, {querySelector:()=>null, querySelectorAll:()=>[], prepend(){}});
  ctx.state.currentView = 'favorites';
  ctx.renderFavoritesView();
  return ctx;
}

test('Russian song counts and durations work offline',()=>{
  const ctx=setup([]);
  ctx.localStorage.getItem=k=>k==='swayin_ui_lang'?'ru':null;
  ctx.updateFavoritesSubtitle([{duration:200},{duration:220}]);
  assert.match(ctx.el.favoritesSubtitle.textContent,/2 трека, 7 мин/);
  for(const [count,unit] of [[1,'трек'],[11,'треков'],[22,'трека'],[25,'треков']]){
    assert.equal(ctx.formatSongCount(count),count+' '+unit);
  }
});

test('favorites show and play a bilingual recording once without rewriting the library', () => {
  const saved = [song,alias];
  const ctx = setup(saved,'Бит');
  assert.deepEqual(ctx.rows,[song]);
  assert.match(ctx.el.favoritesSubtitle.textContent,/1 of 1 songs, 4 min/);
  ctx.playFavorites();
  assert.deepEqual(ctx.queue,[song]);
  assert.equal(ctx.isSameFavoriteTrack(song,alias),true);
  assert.deepEqual(saved,[song,alias]);
  assert.equal(setup(saved,'husky').rows.length,1);
});

test('different artists, versions and manually selected recordings stay separate', () => {
  for (const other of [{artist:'Другой'}, {duration:255}, {title:song.title+' (Live)'}, {duration:0}, {manualYouTube:true}]) {
    const pair = [song,{...alias,...other}];
    assert.deepEqual(setup(pair).rows,pair);
  }
});

test('reordering favorites preserves hidden sources', () => {
  const next = {...song,id:'three',title:'Другая'};
  const ctx = setup([song,alias,next]);
  ctx.reorder(1,0);
  assert.deepEqual(Array.from(ctx.state.favorites),[next,song,alias]);
});

test('unliking one recording does not remove another duration or manual source', () => {
  const ctx = setup([song]);
  for (const other of [{duration:255}, {manualSoundCloud:true}]) {
    assert.equal(ctx.isSameFavoriteTrack(song,{...song,id:'other',...other}),false);
  }
});

test('a stale drag cannot discard a newly saved favorite', () => {
  const next = {...song,id:'three',title:'Другая'};
  const ctx = setup([song,alias,next]);
  const fresh = {...next,id:'four',title:'Новая'};
  ctx.state.favorites.unshift(fresh);
  ctx.reorder(1,0);
  assert.ok(ctx.state.favorites.includes(fresh));
});

test('regular transliteration works in reverse order', () => {
  const first = {...song,artist:'Basta'};
  assert.deepEqual(setup([first,{...alias,artist:'Баста'}]).rows,[first]);
});

test('toggling a group keeps the rendered queue and drag order current', () => {
  const next = {...song,id:'three',title:'Другая'};
  const ctx = setup([song,alias,next]);
  ctx.toggleFavoriteTrack(song);
  assert.deepEqual(ctx.rows,[next]);
  ctx.toggleFavoriteTrack(alias);
  assert.deepEqual(ctx.rows.map(t=>t.id),['two','three']);
  ctx.reorder(1,0);
  assert.deepEqual(Array.from(ctx.state.favorites,t=>t.id),['three','two']);
});


test('artist aliases work across alphabets in either order and in search', () => {
  for (const [left,right] of [
    ['ЛСП','LSP'], ['ЛСП','L.S.P.'], ['Кино','Kino'], ['Ханна','Khanna'],
    ['Лаки','Lucky'], ['Хаски','Husky'], ['ЛСП, Хаски','LSP, Husky'],
    ['Бьорк','Björk'], ['Земфира','ZEMFIRA - Topic']
  ]) {
    const a = {...song,artist:left};
    const b = {...alias,artist:right};
    for (const [first,second] of [[a,b],[b,a]]) {
      const ctx = setup([first,second]);
      assert.deepEqual(ctx.rows,[first],left);
      assert.equal(ctx.isSameFavoriteTrack(first,second),true,left);
      ctx.playFavorites();
      assert.deepEqual(ctx.queue,[first]);
      assert.deepEqual(setup([first],second.artist).rows,[first],right);
    }
  }
});

test('unrelated spellings can share a catalog artist or recording', () => {
  for (const metadata of [
    {platform:'ytmusic',artistId:'artist-81'},
    {spotifyId:'7exampleRecording12345'},
    {_sourceMeta:{platform:'yt',id:'video-id-01'}}
  ]) {
    const a = {...song,...metadata,artist:'Первое имя'};
    const b = {...alias,...metadata,artist:'New Name'};
    const ctx = setup([a,b]);
    assert.deepEqual(ctx.rows,[a]);
    assert.equal(ctx.isSameFavoriteTrack(a,b),true);
    assert.deepEqual(setup([a,{...b,duration:245}]).rows,[a,{...b,duration:245}]);
  }
});

test('similar names, different credits and conflicting catalog identities stay distinct', () => {
  for (const [left,right] of [
    [{artist:'Husky'},{artist:'Haski'}],
    [{artist:'ЛСП'},{artist:'LSP, Guest'}],
    [{artist:'Кот'},{artist:'Kat'}],
    [{artist:'ЛСП',platform:'yt',artistId:'a'},{artist:'LSP',platform:'yt',artistId:'b'}],
    [{artist:'One',platform:'yt',artistId:'a'},{artist:'Two',platform:'sc',artistId:'a'}],
    [{artist:'One',_sourceMeta:{platform:'yt',id:'1'}},{artist:'Two',_sourceMeta:{platform:'sc',id:'1'}}]
  ]) {
    const pair = [{...song,...left},{...alias,...right}];
    const ctx = setup(pair);
    assert.deepEqual(ctx.rows,pair);
    assert.equal(ctx.isSameFavoriteTrack(...pair),false);
  }
});


test('an ambiguous spelling cannot bridge separate artists or remove both groups', () => {
  const a = {...song,artist:'Хаски'};
  const b = {...alias,artist:'Husky'};
  const c = {...alias,id:'three',artist:'Haski'};
  const ctx = setup([a,b,c]);
  assert.equal(ctx.rows.length,2);
  ctx.toggleFavoriteTrack(a);
  assert.equal(ctx.state.favorites.length,1);
  assert.deepEqual(ctx.rows,ctx.state.favorites);
});


test('alternate phonetics, mixed alphabets and guest searches use the same matcher', () => {
  for (const [left,right] of [
    ['Макс Корж','Max Korzh'], ['Оксимирон','Oxxxymiron'],
    ['Баста, Хаски','Баста, Husky'], ['ЛСП feat. Баста','LSP ft. Basta']
  ]) {
    const first = {...song,artist:left};
    assert.deepEqual(setup([first,{...alias,artist:right}]).rows,[first],left);
    assert.deepEqual(setup([first],right).rows,[first],right);
  }
  assert.equal(setup([{...song,artist:'Баста, ЛСП'}],'LSP').rows.length,1);
});

test('known artist identifiers link search across different songs without mixing providers', () => {
  const first = {...song,artist:'Первое имя',platform:'yt',artistId:'artist-81'};
  const second = {...first,title:'Другой трек',id:'two',artist:'New Name'};
  const third = {...second,platform:'sc',id:'three',artist:'Someone'};
  assert.deepEqual(setup([first,second,third],'первое имя').rows,[first,second]);
});

test('removing a separate spelling leaves the playing group liked and allows adding it back', () => {
  const other = {...song,id:'third',artist:'Haski'};
  const ctx = setup([song,alias,other]);
  ctx.state.currentTrack = song;
  ctx.window = {stopAndResetPlayback(){assert.fail('stopped the retained recording')}};
  ctx.toggleFavoriteTrack(other);
  assert.equal(ctx.isTrackFavorited(other),false);
  assert.equal(ctx.isTrackFavorited(song),true);
  ctx.toggleFavoriteTrack(other);
  assert.equal(ctx.state.favorites.length,3);
  assert.equal(ctx.rows.length,2);
  ctx.playFavorites();
  assert.deepEqual(ctx.rows,ctx.queue);
});

test('existing transliterations keep working alongside phonetic variants', () => {
  for (const [left,right] of [['Фёдор','Федор'],['Бьорк','Bork'],['Баста feat. Кино','Basta feat. Кино']]) {
    const first = {...song,artist:left};
    assert.deepEqual(setup([first,{...alias,artist:right}]).rows,[first]);
  }
});

test('dragging a separate name ahead of a bilingual group preserves membership', () => {
  const other = {...song,id:'third',artist:'Haski'};
  const ctx = setup([song,alias,other]);
  ctx.reorder(1,0);
  ctx.playFavorites();
  assert.deepEqual(ctx.queue,ctx.rows);
});
