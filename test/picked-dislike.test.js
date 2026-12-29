const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const song = {id:'one', artist:'Anna', title:'Blue'};
const duplicate = {id:'two', artist:'Anna - Topic', title:'Blue (Official Video)'};
const other = {id:'three', artist:'Ben', title:'Blue'};

function player(disk) {
  const ctx = {
    window:{}, MIX_KEY:'swayin_daily_mixes', state:{currentTrack:song}, myWaveCurrentTracks:[],
    recommendationFilter:()=>()=>true,
    localStorage:{getItem:key=>disk.get(key), setItem:(key,value)=>disk.set(key,value)}
  };
  function load(file, start, end) {
    const js = fs.readFileSync('src/renderer/modules/'+file+'.js','utf8');
    vm.runInNewContext(js.slice(js.indexOf(start), js.indexOf(end, js.indexOf(start))), ctx);
  }
  load('state','function safeJson(', 'var rawCustomPresets');
  load('library','function getTitleOnlyKey(', 'function getCoreTitleRoot(');
  load('library','function pickedIdentity(', 'async function generateDailyMixes(');
  return ctx;
}

test('local dislikes filter cached mixes across sessions and undo without changing the source',()=>{
  const disk = new Map([['swayin_daily_mixes', JSON.stringify({day:'today',mixes:[{tracks:[song,duplicate,other]}]})]]);
  const first = player(disk);
  first.togglePickedDislike(song);
  const next = player(disk);
  const ids = () => Array.from(next.readTodayCachedMixes('today').mixes[0].tracks,t=>t.id);
  assert.deepEqual(ids(), ['three']);
  const refreshed = {day:'today',mixes:[{tracks:[other,duplicate]}]};
  next.window.HomeCache = {get:()=>refreshed};
  assert.deepEqual(ids(), ['three']);
  assert.equal(refreshed.mixes[0].tracks.length, 2);
  assert.deepEqual(next.filterPickedTracks([duplicate,other]), [other]);
  next.togglePickedDislike(duplicate);
  assert.deepEqual(ids(), ['three','two']);
  delete next.window.HomeCache;
  assert.deepEqual(ids(), ['one','two','three']);
});
