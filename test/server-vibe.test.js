const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { setImmediate: flush } = require('node:timers/promises');

const server = fs.readFileSync('src/server/server.js', 'utf8');
function section(start, end) {
  const first = server.indexOf(start);
  const last = server.indexOf(end, first);
  assert.ok(first >= 0 && last > first, start);
  return server.slice(first, last);
}
const source = [
  section('function stripYoutubeTopic(', 'const MAX_BODY_BYTES'),
  section('const vibeCache =', 'const ytArtistCache'),
  section('function isSpamOrUnofficial(', 'function normalizeSoundCloudUrl('),
  section('function buildDiscoveryQueries(', 'async function httpGetJson('),
  section('const dzArtistIdCache =', 'async function ytmNextRequest('),
  section('const ytMixCache =', 'function isTextExplicit('),
  section('async function handleVibeRecommendations(', 'function fetchItunesTopSongs(')
].join('\n');

function song(i, artist = 'Artist ' + i, title = 'Song ' + i, duration = 180) {
  return { id: String(i).padStart(11, '0'), title, artist, duration, match: 1 / i, platform: 'youtube' };
}
const ids = result => result.tracks.map(t => t.id);

function fixture() {
  const ctx = vm.createContext({
    ...require('../search-text'), crypto: require('node:crypto'), setTimeout, clearTimeout, Date,
    extractYtIdFromAny: id => id, ytmNextRequest: async () => null,
    httpGetJson: async () => null, searchYtmTracks: async () => []
  });
  vm.runInContext(source + '\nMath.random = () => 0.5;', ctx);
  ctx.originalMix = ctx.ytMixTracks;
  ctx.ytMixTracks = async () => ctx.pool;
  ctx.pool = [];
  ctx.request = async (payload = {}) => {
    let response;
    await ctx.handleVibeRecommendations({}, {
      writeHead() {},
      end(body) { response = JSON.parse(body); }
    }, { limit: 4, seeds: [song(999, 'Seed')], ...payload });
    return response;
  };
  return ctx;
}

test('duration and live markers distinguish recordings from heard releases',async()=>{
  for(const [title,seconds] of [['Song',255],['Song (Live Version)',231],['Song (Live Version)',255]]){
    const ctx=fixture();
    ctx.pool=[song(1,'City',title,seconds)];
    assert.deepEqual(ids(await ctx.request({favorites:[song(2,'City','Song',231)]})),[ctx.pool[0].id]);
  }
});

test('a live version, different credits and a manually selected source remain distinct',async()=>{
  const ctx=fixture();
  ctx.pool=[song(1,'City','Song [Live]'),song(2,'City & Friends','Song'),song(3,'Band','Night')];
  const result=await ctx.request({favorites:[song(8,'City','Song'),{...song(9,'Band','Night'),manualYouTube:true}]});
  assert.deepEqual(ids(result).sort(),ctx.pool.map(t=>t.id));
});

test('a cold wave can start with ranked playable IDs even if other providers are still loading', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const ctx = fixture();
  ctx.pool = [song(3), song(1), song(2), {...song(4), id:undefined}];
  ctx.dzRadioTracks = () => new Promise(() => {});
  ctx.searchYtmTracks = () => new Promise(() => {});
  let delivered;
  const pending = ctx.request({scope:'wave', fastStart:true, history:[song(2)]}).then(result => { delivered = ids(result); });
  await flush();
  t.mock.timers.tick(900);
  await flush();
  assert.deepEqual(delivered, [song(1).id, song(3).id]);
  await pending;
});

test('a cold wave still waits for a useful result when the early picks are blocked', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const ctx = fixture();
  ctx.pool = [song(1)];
  const provider = Promise.withResolvers();
  ctx.dzRadioTracks = () => provider.promise;
  const pending = ctx.request({scope:'wave', fastStart:true, avoid:{ids:[song(1).id]}});
  await flush();
  t.mock.timers.tick(1000);
  await flush();
  provider.resolve([song(2)]);
  assert.deepEqual(ids(await pending), [song(2).id]);
});

test('deadline returns ready tracks and leaves the late track available for retry', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const ctx = fixture();
  ctx.pool = [1, 2, 3, 4].map(i => song(i));
  const resolve = ctx.resolveCandidate;
  const late = Promise.withResolvers();
  ctx.resolveCandidate = c => c.id === song(4).id ? late.promise : resolve(c);
  const pending = ctx.request();
  await flush();
  t.mock.timers.tick(7000);
  const first = await pending;
  late.resolve(song(4));
  await flush();
  const retry = await ctx.request();
  assert.deepEqual([first.success, ids(first), ids(retry)], [
    true, ctx.pool.slice(0, 3).map(t => t.id), [song(4).id]
  ]);
});

test('ranking wins over resolution speed when more tracks than slots are available', async () => {
  const ctx = fixture();
  ctx.pool = [1, 2, 3, 4, 5].map(i => song(i));
  const resolve = ctx.resolveCandidate;
  ctx.resolveCandidate = async c => {
    if (c.id === song(1).id) await flush();
    return resolve(c);
  };
  assert.deepEqual(ids(await ctx.request()), ctx.pool.slice(0, 4).map(t => t.id));
});

test('one playable ID occupies one ranked slot even under different titles', async () => {
  const ctx = fixture();
  ctx.pool = [song(1), { ...song(2), id: song(1).id }, song(3), song(4), song(5)];
  assert.deepEqual(ids(await ctx.request()), [1, 3, 4, 5].map(i => song(i).id));
});

test('late ID collisions and fallback aliases keep the best-ranked copy', async () => {
  const ctx = fixture();
  ctx.pool = [song(1), song(2)];
  ctx.resolveCandidate = async c => ({ ...c, id: song(1).id });
  ctx.searchYtmTracks = async () => [song(1, 'Seed', 'Another title'), song(3, 'Seed')];
  const result = await ctx.request();
  assert.deepEqual(ids(result), [song(1).id, song(3).id]);
  assert.equal(result.tracks[0].title, song(1).title);
});

test('a complete top four does not wait on lower-ranked lookups', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const ctx = fixture();
  ctx.pool = [1, 2, 3, 4, 5].map(i => song(i));
  const resolve = ctx.resolveCandidate;
  ctx.resolveCandidate = c => c.id === song(5).id ? new Promise(() => {}) : resolve(c);
  let delivered;
  const pending = ctx.request().then(result => { delivered = ids(result); });
  await flush();
  assert.deepEqual(delivered, ctx.pool.slice(0, 4).map(t => t.id));
  await pending;
});

test('a late fallback query preserves the matches from the other artist', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const ctx = fixture();
  ctx.searchYtmTracks = async name => name === 'Seed' ? [song(1, 'Seed')] : new Promise(() => {});
  const pending = ctx.request({ clientProfile: { topArtists: ['Guest'] } });
  await flush();
  t.mock.timers.tick(7000);
  assert.deepEqual(ids(await pending), [song(1).id]);
});

test('one stalled provider cannot discard playable tracks from another provider', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const ctx = fixture();
  ctx.pool = [song(1), song(2)];
  ctx.dzRadioTracks = () => new Promise(() => {});
  const pending = ctx.request();
  await flush();
  t.mock.timers.tick(7000);
  assert.deepEqual(ids(await pending), ctx.pool.map(t => t.id));
});

test('deadline fills unresolved slots from lower-ranked ready IDs without new searches', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const ctx = fixture();
  ctx.pool = [1, 2, 3, 4].map(i => ({ ...song(i), id: undefined }));
  ctx.pool.push(song(5), { ...song(6), id: undefined }, song(7), song(8));
  let lookups = 0;
  ctx.searchYtmTracks = () => { lookups++; return new Promise(() => {}); };
  const pending = ctx.request({ avoid: { ids: [song(7).id] } });
  await flush();
  t.mock.timers.tick(7000);
  const result = await pending;
  assert.deepEqual(ids(result), [song(5).id, song(8).id]);
  assert.equal(lookups, 4);
});

test('a timeout with no available tracks remains a retryable failure', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const ctx = fixture();
  ctx.ytMixTracks = () => new Promise(() => {});
  const pending = ctx.request();
  await flush();
  t.mock.timers.tick(7000);
  assert.equal((await pending).success, false);
  ctx.ytMixTracks = async () => [song(1)];
  assert.deepEqual(ids(await ctx.request()), [song(1).id]);
});

test('artist bonuses and fallback search use whole names and credited collaborators', async () => {
  const ctx = fixture();
  const profile = { topArtists: [{ name: 'Ar' }], seedArtists: ['Ar'] };
  const other = song(1, 'Karma');
  const collab = song(2, 'Guest feat. Ar');
  const ranked = ctx.rankCandidates([other, collab], profile);
  assert.equal(ranked.find(c => c.id === other.id).isTop, false);
  assert.equal(ranked.find(c => c.id === collab.id).isTop, true);
  assert.ok(ctx.scoreDiscoveryCandidate(collab, profile).score > ctx.scoreDiscoveryCandidate(other, profile).score);
  ctx.searchYtmTracks = async () => [other, collab, song(3, 'Ar & Guest'), song(4, 'Artist')];
  assert.deepEqual(ids(await ctx.request({ clientProfile: profile })), [collab.id, song(3).id]);
});

test('a blocked artist also excludes a VEVO channel and collaborations but not longer names', async () => {
  const ctx = fixture();
  ctx.pool = [song(1, 'CityVEVO'), song(2, 'Guest feat. CityVEVO - Topic'), song(3, 'Cityscape')];
  assert.deepEqual(ids(await ctx.request({ avoid: { artists: ['City'] } })), [song(3).id]);
});

test('artist lookup rejects a search hit containing only a name fragment', async () => {
  const ctx = fixture();
  ctx.httpGetJson = async () => ({ data: [{ id: 8, name: 'Karma' }] });
  assert.equal(await ctx.dzArtistId('Ar'), null);
});

test('independent titles survive while reissues and edits stay grouped', async () => {
  const ctx = fixture();
  const known = song(1, 'Город', 'Ночной поезд');
  const single = song(2, 'Город', 'Ночной поезд домой');
  ctx.pool = [single, song(3, 'Город', 'Ночной поезд (2020 Remaster)'), song(4, 'Город', 'Ночной поезд (DJ Remix)')];
  assert.deepEqual(ids(await ctx.request({ history: [known] })), [single.id]);
  assert.equal(ctx.isDuplicateOrVariantTrack(known, song(5, 'Город', 'Ночной поезд (Возвращение)')), false);
  assert.equal(ctx.isDuplicateOrVariantTrack(known, song(6, 'Город', 'Ночной поезд - 2020 Remaster')), true);
  ctx.pool = [known];
  assert.deepEqual(ids(await ctx.request({ history: [song(7, 'Город', 'Ночной поезд (DJ Remix)')] })), []);
});

test('short and long songs and ordinary titles pass while spoken videos and loops stay out', async () => {
  const ctx = fixture();
  ctx.pool = [
    song(1, 'One', 'Short song', 89), song(2, 'Two', 'Long song', 421), song(3, 'Three', 'Talk'),
    song(4, 'Talk Talk', 'News'), song(5, 'Host', 'Talk show episode 1'),
    song(6, 'Host', 'Interview with Artist'), song(7, 'Host', 'Song 1 hour loop'),
    song(8, 'One', 'Clip', 12), song(9, 'Two', 'Compilation', 1800)
  ];
  assert.deepEqual(ids(await ctx.request({ limit: 10 })), ctx.pool.slice(0, 4).map(t => t.id));
});

test('credit markers do not truncate words ending in ft or feat', async () => {
  const ctx = fixture();
  for (const title of ['Left Behind', 'Left Alone', 'Soft Rain', 'Soft Rock', 'Defeat Again']) {
    assert.equal(ctx.getTitleOnlyKey(title), title.toLowerCase());
  }
  assert.equal(ctx.getTitleOnlyKey('Soft Rain ft. Guest'), 'soft rain');
  assert.equal(ctx.getTitleOnlyKey('Left Behind (feat. Guest)'), 'left behind');
  ctx.pool = [song(1, 'Band', 'Left Behind'), song(2, 'Band', 'Left Alone')];
  assert.deepEqual(ids(await ctx.request()), ctx.pool.map(t => t.id));
});

test('server honors renderer keys with accents, Cyrillic and official title metadata', async () => {
  const ctx = fixture();
  const pairs = [
    ['City', 'Été (Official Video)', 'city::été'],
    ['CityVEVO', 'Été [Official Audio]', 'city::été'],
    ['Ёлка - Topic', 'Тёплый май (Lyrics)', 'елка::теплый май'],
    ['Лето feat. Друг', 'Май', 'лето::май']
  ];
  ctx.pool = pairs.map(([artist, title], index) => song(index + 1, artist, title));
  const keys = pairs.map(([, , key]) => key);
  assert.deepEqual(ids(await ctx.request({ avoid: { keys } })), []);
  for (const [artist, title, key] of pairs) assert.equal(ctx.getTrackNormalizedKey(artist, title), key);
});

async function ageOutFirstBatch(ctx) {
  for (let batch = 1; batch <= 7; batch++) {
    ctx.pool = Array.from({ length: 16 }, (_, index) => song(batch * 16 + index));
    await ctx.request({ seeds: [song(900 + batch)], limit: 16 });
  }
}

for (const field of ['ids', 'keys', 'artists', 'history']) {
  test('cached responses honor current ' + field + ' even when exclusion counts stay equal', async () => {
    const ctx = fixture();
    const batch = [1, 2, 3, 4].map(i => song(i));
    ctx.pool = batch;
    const exclusions = t => ({
      ids: { avoid: { ids: [t.id] } },
      keys: { avoid: { keys: [ctx.getTrackNormalizedKey(t.artist, t.title)] } },
      artists: { avoid: { artists: [t.artist] } },
      history: { history: [t] }
    }[field]);
    assert.equal(ids(await ctx.request(exclusions(song(8)))).length, 4);
    await ageOutFirstBatch(ctx);
    ctx.pool = batch;
    assert.deepEqual(ids(await ctx.request(exclusions(batch[0]))), batch.slice(1).map(t => t.id));
  });
}

test('a cache hit counts as delivered for the next request', async () => {
  const ctx = fixture();
  ctx.pool = [1, 2, 3, 4].map(i => song(i));
  const first = await ctx.request();
  await ageOutFirstBatch(ctx);
  ctx.pool = [];
  assert.deepEqual(ids(await ctx.request()), ids(first));
  assert.deepEqual(ids(await ctx.request()), []);
});

test('each section can offer a single available song and refresh keeps explicit exclusions', async () => {
  const ctx = fixture();
  ctx.pool = [song(1)];
  const sections = ['wave', 'favorites', 'playlist:31', 'playlist:32', 'home', 'daily:0', 'daily:1'];
  for (const scope of sections) {
    assert.deepEqual(ids(await ctx.request({ scope })), [song(1).id], scope);
    assert.deepEqual(ids(await ctx.request({ scope })), [], scope);
  }
  for (const scope of sections) {
    assert.deepEqual(ids(await ctx.request({ scope, refresh: true })), [song(1).id], scope);
    assert.deepEqual(ids(await ctx.request({ scope, refresh: true, avoid: { ids: [song(1).id] } })), [], scope);
  }
});

test('refreshing favorites does not clear wave history or unrelated mix cache entries', async () => {
  const ctx = fixture();
  ctx.pool = [song(1)];
  assert.deepEqual(ids(await ctx.request()), [song(1).id]);
  let lookups = 0;
  ctx.ytMixTracks = ctx.originalMix;
  ctx.ytmNextRequest = async () => { lookups++; return null; };
  await ctx.request({ scope: 'home' });
  await ctx.request({ scope: 'favorites' });
  assert.equal(lookups, 2);
  await ctx.request({ scope: 'favorites', refresh: true });
  await ctx.request({ scope: 'home' });
  assert.equal(lookups, 3);
  ctx.ytMixTracks = async () => ctx.pool;
  ctx.pool = [song(2)];
  assert.deepEqual(ids(await ctx.request({ scope: 'favorites', refresh: true })), [song(2).id]);
  ctx.pool = [song(1)];
  assert.deepEqual(ids(await ctx.request({ scope: 'wave' })), []);
});
