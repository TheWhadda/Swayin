const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const library = fs.readFileSync('src/renderer/modules/library.js', 'utf8');

test('a mix card shows loading from click until playback preparation settles', async () => {
  const buttons = [];
  let onClick;
  const cover = { appendChild() {}, addEventListener: (_, listener) => { onClick = listener; } };
  const card = { querySelector: () => cover };
  const context = {
    startingMixes: new Map(),
    createCoverPlayButton: () => {
      const attributes = new Map();
      const button = {
        attributes,
        classList: { add() {} },
        appendChild() {},
        setAttribute: (name, value) => attributes.set(name, value),
        removeAttribute: name => attributes.delete(name)
      };
      buttons.push(button);
      return button;
    },
    document: { createElement: () => ({ setAttribute() {} }) },
    setRowPlayAction() {},
    t: String
  };
  const start = library.indexOf('const addMixPlayButton');
  vm.runInNewContext(library.slice(start, library.indexOf('    if (hasWave)', start)) +
    'globalThis.addMixPlayButton = addMixPlayButton;', context);

  const preparing = Promise.withResolvers();
  let plays = 0;
  context.addMixPlayButton(card, 'supermix', 'Supermix', () => {
    plays++;
    return preparing.promise;
  });
  const click = onClick();
  assert.equal(buttons[0].attributes.get('aria-busy'), 'true');
  assert.match(buttons[0].attributes.get('aria-label'), /Loading mix.*Supermix/);
  onClick();
  assert.equal(plays, 1);
  context.addMixPlayButton(card, 'supermix', 'Supermix', () => { plays++; });
  assert.equal(buttons[1].attributes.get('aria-busy'), 'true');
  onClick();
  assert.equal(plays, 1, 'a replacement card does not restart a pending mix');
  preparing.resolve(false);
  await click;
  await Promise.resolve();
  assert.ok(buttons.every(button => !button.attributes.has('aria-busy')));
});
