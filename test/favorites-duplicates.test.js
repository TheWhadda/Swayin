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
