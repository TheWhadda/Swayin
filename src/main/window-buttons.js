const fields = {
  minimize: { key: 'windowMinimizeAction', valid: value => ['mini', 'tray', 'taskbar'].includes(value) },
  close: { key: 'windowCloseAction', valid: value => ['close', 'tray'].includes(value) },
  showMiniButton: { key: 'showMiniPlayerButton', valid: value => typeof value === 'boolean' },
  miniOnAppSwitch: { key: 'miniOnAppSwitch', valid: value => typeof value === 'boolean' },
};

function readSettings(config) {
  return {
    minimize: fields.minimize.valid(config.windowMinimizeAction) ? config.windowMinimizeAction
      : config.autoMiniOnMinimize === false ? 'taskbar' : 'mini',
    close: fields.close.valid(config.windowCloseAction) ? config.windowCloseAction : 'close',
    showMiniButton: config.showMiniPlayerButton === true,
    miniOnAppSwitch: config.miniOnAppSwitch === true,
  };
}

function createWindowButtonSettings(readStartupConfig, writeStartupConfig) {
  let settings = readSettings(readStartupConfig());

  function set(patch) {
    const changes = Object.entries(patch ?? {});
    if (!changes.length || changes.some(([key, value]) => !Object.hasOwn(fields, key) || !fields[key].valid(value))) {
      return { ok: false, settings };
    }
    const configPatch = Object.fromEntries(changes.map(([key, value]) => [fields[key].key, value]));
    const ok = writeStartupConfig(configPatch);
    if (ok) settings = readSettings(readStartupConfig());
    return { ok, settings };
  }

  return {
    get(legacyTrayOnClose) {
      const config = readStartupConfig();
      settings = readSettings(config);
      if (!fields.close.valid(config.windowCloseAction) && legacyTrayOnClose === true) set({ close: 'tray' });
      return settings;
    },
    set,
    miniOnAppSwitchEnabled() {
      return settings.miniOnAppSwitch;
    },
    minimizeAction({ trayAvailable, isMiniWindow, isQuitting }) {
      if (isQuitting) return 'taskbar';
      if (settings.minimize === 'tray' && trayAvailable) return 'tray';
      if (settings.minimize === 'mini' && !isMiniWindow) return 'mini';
      return 'taskbar';
    },
    closeToTray({ trayAvailable, isQuitting }) {
      return settings.close === 'tray' && trayAvailable && !isQuitting;
    },
  };
}

function bindMiniOnAppSwitch(win, canEnterMini, enterMini) {
  const WM_ACTIVATEAPP = 0x001c;
  let pending;
  win.hookWindowMessage(WM_ACTIVATEAPP, wParam => {
    clearImmediate(pending);
    if (wParam.readInt32LE() !== 0 || !canEnterMini()) return;

    // Let Windows finish switching, hiding or minimizing the window first.
    pending = setImmediate(() => {
      // Restoring a maximized Windows window can take back the focus.
      if (!win.isDestroyed() && win.isVisible() && win.isEnabled() && !win.isFocused() &&
          !win.isMinimized() && !win.isMaximized() && !win.isFullScreen() &&
          !win.getChildWindows().some(child => child.isVisible()) && canEnterMini()) {
        enterMini();
      }
    });
  });
}

module.exports = { createWindowButtonSettings, bindMiniOnAppSwitch };
