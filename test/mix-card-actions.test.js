const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

class Element {
  children = [];
  className = '';
  listeners = new Map();

  constructor(tagName) {
    this.tagName = tagName;
    this.classList = {
      add: (...classes) => { this.className += ' ' + classes.join(' '); },
      remove: () => {}
    };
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
  const section = new Element('section');
  const row = new Element('div');
  const wave = [{ id: 'wave-track', title: 'Wave track', artist: 'Wave artist' }];
  const daily = [{ id: 'daily-track', title: 'Daily track', artist: 'Daily artist' }];
  const actions = [];
  const ctx = vm.createContext({
    document: {
      getElementById: id => id === 'sp-made' ? row : section,
      createElement: tag => new Element(tag),
      createTextNode: () => new Element('#text')
    },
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
    getMix4Covers: () => [],
    coverCandidatesFromTracks: () => [],
    applyCoverTintToCard: () => {},
    appendCoverImage: () => {},
    bindHorizontalWheel: () => {},
    requestAnimationFrame: () => {},
    playMyWave: () => actions.push(['play', wave[0].id]),
    playCollectionTracks: tracks => actions.push(['play', tracks[0].id]),
    openAlbum: album => actions.push(['open', album.title, album.tracks[0].id])
  });
  const load = (module, start, end) => {
    const source = fs.readFileSync('src/renderer/modules/' + module + '.js', 'utf8');
    const offset = source.indexOf(start);
    vm.runInContext(source.slice(offset, source.indexOf(end, offset)), ctx);
  };
  load('ui', 'function spCard(', 'function detectUserMusicRegion(');
  load('library', 'function renderMadeForYou(', 'var btnRegenMixes');
  ctx.renderMadeForYou();
  return { actions, cards: row.children };
}

for (const [index, title, track] of [
  [0, 'Supermix', 'wave-track'],
  [1, 'Daily Mix 1', 'daily-track']
]) {
  test(title + ' plays once from artwork or Play', () => {
    const { actions, cards } = renderMixCards();
    cards[index].querySelector('.sp-card-cover').click();
    assert.deepEqual(actions, [['play', track]]);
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
