const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

class Element {
  children = [];
  className = '';
  listeners = new Map();
  attributes = new Map();

  setAttribute(name, value) { this.attributes.set(name, value); }
  getAttribute(name) { return this.attributes.get(name) || null; }
  removeAttribute(name) { this.attributes.delete(name); }

  constructor(tagName) {
    this.tagName = tagName;
    this.classList = {
      add: (...classes) => { this.className += ' ' + classes.join(' '); },
      remove: () => {}
    };
  }

  set innerHTML(value) { this.children = []; }

  replaceChildren(...cards) {
    this.children = [];
    if (cards[0]?.tagName === 'fragment') cards = cards[0].children;
    cards.forEach(card => this.appendChild(card));
  }

  appendChild(child) {
    child.parent = this;
    this.children.push(child);
  }

  querySelector(selector) {
    for (const child of this.children) {
      if (child.className.split(' ').includes(selector.slice(1))) return child;
      const match = child.querySelector(selector);
      if (match) return match;
    }
  }

  addEventListener(type, listener) {
    this.listeners.set(type, listener);
  }

  click() {
    let stopped = false;
    const event = { stopPropagation: () => { stopped = true; } };
    for (let target = this; target && !stopped; target = target.parent) {
      target.listeners.get('click')?.(event);
    }
  }
}

function renderMixCards() {
  const button = new Element('button');
  const section = new Element('section');
  const row = new Element('div');
  const wave = [{ id: 'wave-track', title: 'Wave track', artist: 'Wave artist' }];
  const daily = [{ id: 'daily-track', title: 'Daily track', artist: 'Daily artist' }];
  const actions = [];
  const ctx = vm.createContext({
    document: {
      getElementById: id => id === 'btn-regen-mixes' ? button : id === 'sp-made' ? row : section,
      createElement: tag => new Element(tag),
      createTextNode: () => new Element('#text')
    },
    setTimeout, clearTimeout,
    window: {},
    state: {},
    myWaveCurrentTracks: wave,
    getAdv: () => true,
    hasEnoughForYouData: () => true,
    getLocalDateString: () => 'today',
    readTodayCachedMixes: () => ({
      day: 'today',
      mixes: [{ id: 'daily-mix-fixture', title: 'Daily Mix 1', tracks: daily }]
    }),
    createCoverPlayButton: () => new Element('button'),
    setRowPlayAction() {},
    t: String,
    getMix4Covers: () => [],
    coverCandidatesFromTracks: () => [],
    applyCoverTintToCard: () => {},
    appendCoverImage: () => {},
    bindHorizontalWheel: () => {},
    requestAnimationFrame: () => {},
    currentWaveFocusedIndex: 0,
    playTrack: track => actions.push(['play', track.id]),
    playCollectionTracks: tracks => actions.push(['play', tracks[0].id]),
    openAlbum: album => actions.push(['open', album.title, album.tracks[0].id])
  });
  const load = (module, start, end) => {
    const source = fs.readFileSync('src/renderer/modules/' + module + '.js', 'utf8');
    const offset = source.indexOf(start);
    vm.runInContext(source.slice(offset, source.indexOf(end, offset)), ctx);
  };
  load('audio', 'function playWaveTracks(', 'var btnPlayMyWave');
  load('audio', 'function prepareRecommendationOnIntent(', 'const upcomingQueueAudio');
  load('ui', 'function spCard(', 'function detectUserMusicRegion(');
  load('library', 'const startingMixes', 'var btnResetRecommendations');
  ctx.renderMadeForYou();
  return { ctx, row, button, actions, cards: row.children };
}

test('daily mix warms only on sustained intent without starting playback', t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const {ctx, actions, cards} = renderMixCards();
  const requested = [];
  ctx.prefetchRecommendationStreams = tracks => requested.push(tracks[0].id);
  const card = cards[1];
  card.isConnected = true;
  card.listeners.get('pointerenter')();
  card.listeners.get('pointerleave')();
  t.mock.timers.tick(200);
  assert.deepEqual(requested, []);
  card.listeners.get('focusin')();
  t.mock.timers.tick(150);
  assert.deepEqual(requested, ['daily-track']);
  assert.deepEqual(actions, []);
});

for (const [index, title, track] of [
  [0, 'Supermix', 'wave-track'],
  [1, 'Daily Mix 1', 'daily-track']
]) {
  test(title + ' plays once from artwork or Play', async () => {
    const { actions, cards } = renderMixCards();
    cards[index].querySelector('.sp-card-cover').click();
    assert.deepEqual(actions, [['play', track]]);
    await Promise.resolve();
    cards[index].querySelector('.mix-cover-play').click();
    assert.deepEqual(actions, [['play', track], ['play', track]]);
  });

  test(title + ' opens its track list from either line of text', () => {
    const { actions, cards } = renderMixCards();
    const titleElement = cards[index].querySelector('.sp-card-title');
    const subtitle = cards[index].querySelector('.sp-card-sub');
    titleElement.click();
    assert.deepEqual(actions, [['open', title, track]]);
    subtitle.click();
    assert.deepEqual(actions, [['open', title, track], ['open', title, track]]);
    assert.equal(titleElement.parent.tagName, 'button');
    assert.equal(subtitle.parent, titleElement.parent);
  });
}

test('a chart is not advertised as a personalized Supermix', () => {
  const {ctx,row}=renderMixCards();
  ctx.state.isHotPicks=true;
  ctx.renderMadeForYou();
  assert.equal(row.children[0].querySelector('.sp-card-title').textContent,'Popular now');
});

test('Regenerate keeps the old row until both requests and artwork settle', async () => {
  const { ctx, row, button, cards, actions } = renderMixCards();
  const wave = Promise.withResolvers();
  const daily = Promise.withResolvers();
  const artwork = Promise.withResolvers();
  let requests = 0;
  ctx.fetchPersonalVibe = () => wave.promise;
  ctx.generateDailyMixes = () => { requests++; return daily.promise; };
  ctx.document.createDocumentFragment = () => {
    const fragment = new Element('fragment');
    fragment.querySelectorAll = () => [{ decode: () => artwork.promise }];
    return fragment;
  };
  button.click();
  button.click();
  assert.equal(requests, 1);
  assert.equal(button.disabled, true);
  ctx.myWaveCurrentTracks = [{ id: 'new' }];
  ctx.renderMadeForYou();
  wave.resolve();
  await new Promise(setImmediate);
  assert.equal(row.children, cards);
  daily.resolve();
  await new Promise(setImmediate);
  assert.equal(row.children, cards);
  assert.equal(button.disabled, true);
  cards[0].querySelector('.sp-card-title').click();
  cards[0].querySelector('.sp-card-cover').click();
  assert.deepEqual(actions, [['open', 'Supermix', 'wave-track'], ['play', 'wave-track']]);
  artwork.reject(new Error('missing image'));
  await new Promise(setImmediate);
  assert.equal(button.disabled, false);
  assert.notEqual(row.children, cards);
  assert.equal(row.children.length, 2);
  row.children[0].querySelector('.sp-card-cover').click();
  assert.deepEqual(actions.at(-1), ['play', 'new']);
});
