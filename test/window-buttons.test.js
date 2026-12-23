const test = require('node:test');
const assert = require('node:assert/strict');
const { setImmediate: afterWindowMessage } = require('node:timers/promises');
const { createWindowButtonSettings, bindMiniOnAppSwitch } = require('../src/main/window-buttons');

test('new profiles open the mini player on minimize and close the window on X', () => {
  const buttons = createWindowButtonSettings(() => ({}), () => true);
  assert.deepEqual(buttons.get(), { minimize: 'mini', close: 'close', showMiniButton: false, miniOnAppSwitch: false });
  assert.equal(buttons.minimizeAction({ trayAvailable: true }), 'mini');
  assert.equal(buttons.minimizeAction({ trayAvailable: true, isMiniWindow: true }), 'taskbar');
  assert.equal(buttons.closeToTray({ trayAvailable: true }), false);
});

test('legacy settings keep taskbar minimization and an explicitly enabled close to tray', () => {
  let startup = { autoMiniOnMinimize: false };
  const save = patch => { Object.assign(startup, patch); return true; };
  const buttons = createWindowButtonSettings(() => startup, save);
  assert.deepEqual(buttons.get(true), { minimize: 'taskbar', close: 'tray', showMiniButton: false, miniOnAppSwitch: false });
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
  assert.deepEqual(reloaded.get(), { minimize: 'tray', close: 'tray', showMiniButton: true, miniOnAppSwitch: false });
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
    minimize: 'mini', close: 'tray', showMiniButton: true, miniOnAppSwitch: false,
  });
});

test('opening the mini player when switching apps is opt-in and persists independently', () => {
  const config = { windowMinimizeAction: 'taskbar', miniOnAppSwitch: 'true' };
  const save = patch => { Object.assign(config, patch); return true; };
  const settings = createWindowButtonSettings(() => config, save);

  assert.equal(settings.get().miniOnAppSwitch, false);
  assert.equal(settings.set({ miniOnAppSwitch: 1 }).ok, false);
  assert.equal(settings.set({ miniOnAppSwitch: true }).ok, true);
  const reloaded = createWindowButtonSettings(() => config, save);
  assert.equal(reloaded.get().miniOnAppSwitch, true);
  assert.equal(reloaded.get().minimize, 'taskbar');
  assert.equal(reloaded.set({ miniOnAppSwitch: false }).settings.miniOnAppSwitch, false);
});

test('switching apps opens mini only if the opt-in still applies after the native event', async () => {
  let enabled = false;
  let message;
  let entries = 0;
  const win = {
    hookWindowMessage(id, handler) {
      assert.equal(id, 0x001c);
      message = handler;
    },
    isDestroyed: () => false,
    isVisible: () => true,
    isEnabled: () => true,
    isFocused: () => false,
    isMinimized: () => false,
    isMaximized: () => false,
    isFullScreen: () => false,
    getChildWindows: () => [],
  };
  const activated = Buffer.from([1, 0, 0, 0]);
  const deactivated = Buffer.alloc(4);
  bindMiniOnAppSwitch(win, () => enabled, () => { entries++; });

  message(deactivated);
  await afterWindowMessage();
  assert.equal(entries, 0, 'disabled');

  enabled = true;
  message(deactivated);
  message(activated);
  await afterWindowMessage();
  assert.equal(entries, 0, 'returned before switching completed');

  for (const [method, excludedValue] of [
    ['isFocused', true], ['isMinimized', true], ['isFullScreen', true],
    ['isVisible', false], ['isEnabled', false], ['isDestroyed', true],
    ['getChildWindows', [{ isVisible: () => true }]],
  ]) {
    const original = win[method];
    message(deactivated);
    win[method] = () => excludedValue;
    await afterWindowMessage();
    assert.equal(entries, 0, method);
    win[method] = original;
  }

  message(deactivated);
  assert.equal(entries, 0, 'wait for Windows to finish deactivating');
  await afterWindowMessage();
  assert.equal(entries, 1, 'switched away');

  win.isMaximized = () => true;
  message(deactivated);
  await afterWindowMessage();
  assert.equal(entries, 2, 'also switched away from a maximized window');
});
