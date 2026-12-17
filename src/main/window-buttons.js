const fields = {
  minimize: { key: 'windowMinimizeAction', valid: value => ['mini', 'tray', 'taskbar'].includes(value) },
  close: { key: 'windowCloseAction', valid: value => ['close', 'tray'].includes(value) },
  showMiniButton: { key: 'showMiniPlayerButton', valid: value => typeof value === 'boolean' },
};

function readSettings(config) {
  return {
    minimize: fields.minimize.valid(config.windowMinimizeAction) ? config.windowMinimizeAction
      : config.autoMiniOnMinimize === false ? 'taskbar' : 'mini',
    close: fields.close.valid(config.windowCloseAction) ? config.windowCloseAction : 'close',
    showMiniButton: config.showMiniPlayerButton === true,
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

module.exports = { createWindowButtonSettings };
