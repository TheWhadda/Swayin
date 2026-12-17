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
