const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('src/renderer/index.html', 'utf8');
const library = fs.readFileSync('src/renderer/modules/library.js', 'utf8');

function element() {
  const handlers = new Map();
  return {
    children: [], value: '', textContent: '',
    get lastElementChild() { return this.children.at(-1); },
    setAttribute() {},
    append(...children) { this.children.push(...children); },
    replaceChildren() { this.children = []; },
    addEventListener(event, handler) { handlers.set(event, handler); },
    fire(event) { handlers.get(event)?.(); },
    focus() { this.focused = true; },
    showModal() { this.open = true; }
  };
}

test('Open list searches saved blocks and removes only the chosen item', () => {
  assert.ok(/<button[^>]+id="open-blocked-items"[^>]*>Open list<\/button>/.test(html));
  assert.match(html, /<dialog[^>]+id="blocked-items-dialog"/);
  const elements = Object.fromEntries([
    'open-blocked-items', 'blocked-items-dialog', 'blocked-items-search',
    'blocked-items-list', 'blocked-items-status'
  ].map(id => [id, element()]));
  const storage = new Map([
    ['swayin_blocked_artists', '["Miyagi","STELLA LEFTY"]'],
    ['swayin_blocked_tracks', '[{"id":"boston","title":"Boston","artist":"STELLA LEFTY"}]']
  ]);
  const ctx = vm.createContext({
    document: {
      getElementById: id => elements[id],
      createElement: element
    },
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    showToast() {}
  });
  vm.runInContext(library.slice(library.indexOf('  function getBlockedArtists('),
    library.indexOf('  function getWaveAvoid(')), ctx);
  ctx.initBlockedItemsSettings();

  const list = elements['blocked-items-list'];
  const search = elements['blocked-items-search'];
  const status = elements['blocked-items-status'];
  const rows = () => list.children.map(row => row.children[0].textContent);
  elements['open-blocked-items'].fire('click');
  assert.equal(elements['blocked-items-dialog'].open, true);
  assert.deepEqual(rows(), ['Miyagi (Artist)', 'STELLA LEFTY (Artist)', 'Boston · STELLA LEFTY (Track)']);

  search.value = '  stElla ';
  search.fire('input');
  assert.deepEqual(rows(), ['STELLA LEFTY (Artist)', 'Boston · STELLA LEFTY (Track)']);
  list.children[1].children[1].fire('click');
  assert.deepEqual(rows(), ['STELLA LEFTY (Artist)']);
  assert.deepEqual(JSON.parse(storage.get('swayin_blocked_tracks')), []);
  assert.deepEqual(JSON.parse(storage.get('swayin_blocked_artists')), ['Miyagi', 'STELLA LEFTY']);

  search.value = 'Boston';
  search.fire('input');
  assert.deepEqual(rows(), []);
  assert.equal(status.textContent, 'No matching blocked items');

  elements['blocked-items-dialog'].open = false;
  elements['open-blocked-items'].fire('click');
  assert.equal(search.value, '');
  assert.deepEqual(rows(), ['Miyagi (Artist)', 'STELLA LEFTY (Artist)']);
  list.children[0].children[1].fire('click');
  assert.equal(list.children[0].children[1].focused, true);
  list.children[0].children[1].fire('click');
  assert.equal(status.textContent, 'No blocked artists or tracks');
  assert.equal(search.focused, true);
});

test('application shortcuts leave Escape and Space to the blocklist dialog', () => {
  const ui = fs.readFileSync('src/renderer/modules/ui.js', 'utf8');
  const handlers = {};
  vm.runInNewContext(ui.slice(ui.lastIndexOf("  window.addEventListener('keyup', (e) => {", ui.indexOf('  var btnTopProfileMenu')),
    ui.indexOf('  var btnTopProfileMenu')), {
    window: { addEventListener: (key, listener) => { handlers[key] = listener; } },
    areShortcutsDisabled: () => false,
    isTextInput: () => false,
    el: { viewSettings: { classList: { contains: () => true }, querySelector: () => null } },
    closeSettingsModal: () => assert.fail('Closing the blocklist must leave Settings open')
  });
  const button = {
    closest: selector => selector === '#blocked-items-dialog' ? button : null
  };
  const event = { target: button, preventDefault: () => assert.fail('The dialog needs native key handling') };
  handlers.keydown({ ...event, key: 'Escape' });
  handlers.keyup({ ...event, code: 'Space' });
});
