const test = require('node:test');
const assert = require('node:assert/strict');
const { createWindowButtonSettings } = require('../src/main/window-buttons');

test('new profiles open the mini player on minimize and close the window on X', () => {
  const buttons = createWindowButtonSettings(() => ({}), () => true);
  assert.deepEqual(buttons.get(), { minimize: 'mini', close: 'close', showMiniButton: false });
  assert.equal(buttons.minimizeAction({ trayAvailable: true }), 'mini');
  assert.equal(buttons.minimizeAction({ trayAvailable: true, isMiniWindow: true }), 'taskbar');
  assert.equal(buttons.closeToTray({ trayAvailable: true }), false);
});

test('legacy settings keep taskbar minimization and an explicitly enabled close to tray', () => {
  let startup = { autoMiniOnMinimize: false };
  const save = patch => { Object.assign(startup, patch); return true; };
  const buttons = createWindowButtonSettings(() => startup, save);
  assert.deepEqual(buttons.get(true), { minimize: 'taskbar', close: 'tray', showMiniButton: false });
  assert.equal(buttons.get(false).close, 'tray');
  assert.equal(createWindowButtonSettings(() => startup, save).get().close, 'tray');
});

test('each choice persists and tray actions fall back to the system action without a tray', () => {
  const startup = {};
  const save = patch => { Object.assign(startup, patch); return true; };
  const buttons = createWindowButtonSettings(() => startup, save);
  buttons.set({ minimize: 'tray' });
  buttons.set({ close: 'tray' });
  buttons.set({ showMiniButton: true });
  const reloaded = createWindowButtonSettings(() => startup, save);
  assert.deepEqual(reloaded.get(), { minimize: 'tray', close: 'tray', showMiniButton: true });
  assert.equal(reloaded.minimizeAction({ trayAvailable: true }), 'tray');
  assert.equal(reloaded.minimizeAction({ trayAvailable: false }), 'taskbar');
  assert.equal(reloaded.closeToTray({ trayAvailable: true }), true);
  assert.equal(reloaded.closeToTray({ trayAvailable: true, isQuitting: true }), false);
  assert.equal(reloaded.closeToTray({ trayAvailable: false }), false);
  reloaded.set({ minimize: 'mini' });
  assert.equal(reloaded.minimizeAction({ trayAvailable: true, isQuitting: true }), 'taskbar');
  assert.equal(reloaded.get().showMiniButton, true);
});

test('invalid inputs and failed writes keep the current settings', () => {
  const buttons = createWindowButtonSettings(() => ({}), () => false);
  assert.equal(buttons.set({ minimize: 'invalid' }).ok, false);
  assert.equal(buttons.set({ minimize: 'tray' }).ok, false);
  assert.equal(buttons.get().minimize, 'mini');
});

test('changing one action preserves the choice made by another open instance', () => {
  const startup = {};
  const save = patch => { Object.assign(startup, patch); return true; };
  const first = createWindowButtonSettings(() => startup, save);
  const second = createWindowButtonSettings(() => startup, save);
  first.set({ close: 'tray' });
  assert.deepEqual(second.set({ showMiniButton: true }).settings, {
    minimize: 'mini', close: 'tray', showMiniButton: true,
  });
});
