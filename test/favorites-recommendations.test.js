const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync('src/renderer/modules/library.js', 'utf8');
const savedCreep = { id: 'album', platform: 'ytmusic', title: 'Creep', artist: 'Radiohead', duration: 237 };
const recommendedCreep = { ...savedCreep, id: 'single', duration: 239, explicit: true };
const liveCreep = { ...savedCreep, id: 'live', title: 'Creep (Live)', duration: 280 };
const otherCreep = { ...savedCreep, id: 'cover', artist: 'Scala & Kolacny Brothers' };
const other = { ...savedCreep, id: 'karma-police', title: 'Karma Police' };

function setup(favorites) {
  const section = { classList: { add() {}, toggle() {} } };
  const list = { children: [], removeAttribute(){}, appendChild(row) { this.children.push(row); } };
  Object.defineProperty(list, 'innerHTML', { set() { this.children = []; } });
  let requests = 0;
  const ctx = vm.createContext({
    state: { favorites, currentView: 'favorites' },
    document: { getElementById: id => id === 'favorites-recs-list' ? list : section },
    localStorage: { getItem: () => null },
    isStaticTikTokTrack: () => false,
    getWaveAvoid: () => ({ids:[],keys:[],artists:[]}),
    normalizeArtistName: String, isTrackBlocked:()=>false, isArtistBlocked:()=>false, isTrackFailedOrUnavailable:()=>false,
    createTrackRow: (track, index, currentId, context, queue) => ({
      track, queue, querySelector: () => null
    }),
    async fetch() {
      requests++;
      return { json: async () => ({ success: true, tracks: [recommendedCreep, liveCreep, otherCreep] }) };
    }
  });
  for (const [first, last] of [
    ['function hasManualRecording(', 'function getTrackTrims('],
    ['function getTitleOnlyKey(', 'function getCoreTitleRoot('],
    ['var favoritesRecsCached', 'var btnRefreshFavoritesRecs']
  ]) {
    const start = source.indexOf(first);
    vm.runInContext(source.slice(start, source.indexOf(last, start)), ctx);
  }
  return {
    load: ctx.loadFavoritesRecommendations,
    favorites,
    rows: () => list.children.map(row => row.track),
    queue: () => Array.from(list.children[0].queue),
    requests: () => requests
  };
}

test('fresh favorites recommendations exclude a saved song with a different provider ID and duration', async () => {
  const view = setup([savedCreep]);
  await view.load(true);
  assert.deepEqual(view.rows(), [liveCreep, otherCreep]);
});

test('cached favorites recommendations exclude a song saved after the initial fetch', async () => {
  const view = setup([other]);
  await view.load();
  assert.deepEqual(view.rows(), [recommendedCreep, liveCreep, otherCreep]);

  view.favorites.push(savedCreep);
  await view.load();
  assert.deepEqual(view.rows(), [liveCreep, otherCreep]);
  assert.deepEqual(view.queue(), [liveCreep, otherCreep]);
  assert.equal(view.requests(), 1);
});
