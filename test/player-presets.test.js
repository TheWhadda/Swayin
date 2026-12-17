const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('src/renderer/index.html', 'utf8');
const ui = fs.readFileSync('src/renderer/modules/ui.js', 'utf8');
const library = fs.readFileSync('src/renderer/modules/library.js', 'utf8');

test('the header gear and avatar open their settings sections directly', () => {
  const handlers = new Map();
  const actions = [];
  const document = {
    getElementById: id => ({ addEventListener: (event, handler) => {
      if (event === 'click') handlers.set(id, handler);
    } })
  };
  const ctx = vm.createContext({
    document,
    openSettingsModal: section => actions.push(section),
    showInAppContextMenu: () => actions.push('menu')
  });
  const gearStart = ui.indexOf('  function showTopAppMenu(');
  vm.runInContext(ui.slice(gearStart < 0 ? ui.indexOf('  var btnTopProfileMenu') : gearStart,
    ui.indexOf('  var btnNavBack')), ctx);
  vm.runInContext(library.slice(library.indexOf('  var btnTopProfileAvatar'),
    library.indexOf('  function updateDownloadBtnLabel')), ctx);

  const click = { stopPropagation() {} };
  handlers.get('btn-top-profile-menu')(click);
  handlers.get('btn-top-profile-avatar')(click);
  assert.deepEqual(actions, ['interface', 'account']);
  assert.doesNotMatch(html, /id="btn-top-nav-menu"/);
});

test('the player audio panel has a Presets tab with the preset list and save action', () => {
  const audio = html.slice(html.indexOf('id="audio-settings-modal"'), html.indexOf('id="save-preset-modal"'));
  assert.match(audio, /<button[^>]+data-audio-tab="presets"/);
  assert.match(audio, /data-audio-panel="presets">\s*<button[^>]+id="btn-save-preset-dialog"[\s\S]*?id="presets-container"/);
  assert.equal((html.match(/id="presets-container"/g) || []).length, 1);
});
