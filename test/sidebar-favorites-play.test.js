const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('sidebar Favorites Play starts the sorted collection without opening the view', () => {
  const source = fs.readFileSync('src/renderer/modules/library.js', 'utf8');
  const cover = { appendChild(button) { this.button = button; } };
  const button = {
    classList: { add() {} },
    setAttribute() {},
    addEventListener(_type, listener) { this.click = listener; }
  };
  const actions = [];
  const row = {
    dataset: {},
    querySelector: () => cover,
    addEventListener(_type, listener) { this.click = listener; }
  };
  const favorites = [{ id: 'later' }, { id: 'first' }];
  const context = vm.createContext({
    document: {
      createElement: () => row,
      getElementById: () => null
    },
    state: { favorites },
    localStorage: {getItem:()=>null},
    t: value => value,
    forceAnim: true,
    pinSvg: '',
    escapeHtml: value => value,
    frag: { appendChild() {} },
    createCoverPlayButton: () => button,
    sortTracksFor(kind, tracks) {
      assert.equal(kind, 'favorites');
      return tracks.slice().reverse();
    },
    playCollectionTracks: (tracks, kind) => actions.push([tracks.map(track => track.id), kind]),
    switchView: kind => actions.push(kind)
  });

  for (const [start, end] of [
    ['  function hasManualRecording', '  function isSameFavoriteTrack'],
    ['  function formatSongCount(', '  function updateFavoritesSubtitle('],
    ['  function playFavorites()', '  var btnShuffleFavorites ='],
    ["      const likedRow = document.createElement('div');", '      frag.appendChild(likedRow);']
  ]) {
    const offset = source.indexOf(start);
    vm.runInContext(source.slice(offset, source.indexOf(end, offset)), context);
  }

  assert.equal(cover.button, button);
  assert.equal(button.hidden, false);
  let bubbled = true;
  button.click({ stopPropagation() { bubbled = false; } });
  if (bubbled) row.click();
  assert.deepEqual(actions, [[['first', 'later'], 'favorites']]);
  row.click();
  assert.deepEqual(actions, [[['first', 'later'], 'favorites'], 'favorites']);
});

test('pinned and folder playlist buttons start the latest sorted tracks without opening details', () => {
  const source = fs.readFileSync('src/renderer/modules/library.js','utf8');
  const start = source.indexOf('const makeSidebarPlaylistRow =');
  const nodes=()=>({dataset:{},classList:{add(){}},setAttribute(){},
    append(...children){this.children=children},addEventListener(key,fn){this[key]=fn}});
  const calls=[];
  let current;
  const ctx=vm.createContext({
    document:{createElement:nodes}, state:{currentPlaylistId:'another'}, forceAnim:true,
    isPlaylistPinned:id=>id==='pinned', getPlaylistById:id=>id===current.id?current:null,
    createCoverPlayButton:nodes, renderPlaylistCover(){}, pinSvg:'', t:String, escapeHtml:String,
    sortTracksFor:(kind,tracks,id)=>{assert.equal(id,current.id);return tracks.slice().reverse()},
    playCollectionTracks:(...args)=>calls.push(args), formatSongCount:String
  });
  const render=vm.runInContext(source.slice(start,source.indexOf('const sbPlById',start))+'makeSidebarPlaylistRow',ctx);
  for(const id of ['pinned','normal','nested']){
    const folder=id==='nested'?'f':'';
    const getButton=tracks=>render({id,tracks},folder).children[0].children[1];
    assert.equal(getButton([]).hidden,true);
    const play=getButton(['stale']);
    current={id,tracks:['a','b']};
    let stopped=false;
    play.click({stopPropagation(){stopped=true}});
    assert.ok(stopped);
    assert.deepEqual(calls.pop(),[['b','a'],'playlist',false,true,id]);
  }
});
