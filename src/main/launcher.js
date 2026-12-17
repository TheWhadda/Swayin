const { app, shell } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const NAME = 'Swayin';
const COMMENT = 'Swayin - music player';
const APP_ID = 'io.github.thewhadda.swayin';

function winShortcutPath() {
  return path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', `${NAME}.lnk`);
}

function linuxDesktopPath() {
  return path.join(os.homedir(), '.local', 'share', 'applications', 'swayin.desktop');
}

function linuxIconPath() {
  return path.join(os.homedir(), '.local', 'share', 'icons', 'hicolor', '512x512', 'apps', 'swayin.png');
}

function getLauncherInfo() {
  if (process.platform === 'win32') {
    return { platform: 'win32', canInstall: true, installed: fs.existsSync(winShortcutPath()), reason: '' };
  }
  if (process.platform === 'linux') {
    return { platform: 'linux', canInstall: true, installed: fs.existsSync(linuxDesktopPath()), reason: '' };
  }
  return { platform: process.platform, canInstall: false, installed: false, reason: 'Not supported on this system' };
}

function quoteExec(file) {
  return '"' + file.replace(/(["`$\\])/g, '\\$1').replace(/%/g, '%%') + '"';
}

function windowsTarget() {
  if (process.env.PORTABLE_EXECUTABLE_FILE) return process.env.PORTABLE_EXECUTABLE_FILE;
  const launcher = path.join(path.dirname(process.execPath), 'Swayin Launcher.exe');
  return app.isPackaged && fs.existsSync(launcher) ? launcher : process.execPath;
}

function configureTaskbar(win) {
  if (process.platform !== 'win32' || !app.isPackaged) return;
  const target = windowsTarget();
  win.setAppDetails({
    appId: APP_ID,
    appIconPath: target,
    relaunchCommand: '"' + target + '"',
    relaunchDisplayName: NAME
  });
}

function installWindows() {
  try {
    const target = windowsTarget();
    const args = app.isPackaged ? '' : quoteExec(app.getAppPath());
    const options = {
      target,
      args,
      cwd: path.dirname(target),
      description: COMMENT,
      icon: target,
      iconIndex: 0
    };
    if (APP_ID) options.appUserModelId = APP_ID;

    function ensureShortcut(file) {
      if (fs.existsSync(file)) {
        try {
          const old = shell.readShortcutLink(file);
          if (old.target.toLowerCase() === target.toLowerCase() &&
              old.appUserModelId === APP_ID && (old.args || '') === args) return;
        } catch (_) { /* Repair unreadable shortcuts. */ }
      }
      if (!shell.writeShortcutLink(file, 'create', options)) throw new Error('Cannot create ' + file);
    }

    const startMenuLnk = winShortcutPath();
    fs.mkdirSync(path.dirname(startMenuLnk), { recursive: true });
    ensureShortcut(startMenuLnk);

    let desktopPath = '';
    try {
      const desktopDir = app.getPath('desktop');
      if (fs.existsSync(desktopDir)) {
        const desktopLnk = path.join(desktopDir, `${NAME}.lnk`);
        ensureShortcut(desktopLnk);
        desktopPath = desktopLnk;
      }
    } catch (_) {}

    return { ok: true, path: desktopPath || startMenuLnk };
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
}

function installLinux() {
  try {
    let execCmd = '';
    let tryExec = '';

    if (process.env.APPIMAGE) {
      const image = process.env.APPIMAGE;
      try { fs.chmodSync(image, 0o755); } catch (_) {}
      execCmd = `${quoteExec(image)} %U`;
      tryExec = image;

      try {
        const binDir = path.join(os.homedir(), '.local', 'bin');
        fs.mkdirSync(binDir, { recursive: true });
        const symlinkPath = path.join(binDir, 'swayin-appimage');
        try { fs.unlinkSync(symlinkPath); } catch (_) {}
        fs.symlinkSync(image, symlinkPath);
      } catch (_) {}
    } else {
      if (app.isPackaged) {
        execCmd = `${quoteExec(process.execPath)} %U`;
        tryExec = process.execPath;
      } else {
        execCmd = `${quoteExec(process.execPath)} ${quoteExec(app.getAppPath())} %U`;
        tryExec = process.execPath;
      }
    }

    const desktop = linuxDesktopPath();
    const iconDest = linuxIconPath();
    let icon = 'audio-x-generic';
    try {
      fs.mkdirSync(path.dirname(iconDest), { recursive: true });
      const assetIcon = path.join(__dirname, '../../assets', 'icon.png');
      if (fs.existsSync(assetIcon)) {
        fs.writeFileSync(iconDest, fs.readFileSync(assetIcon));
        icon = iconDest;
      }
    } catch (e) {}

    const lines = [
      '[Desktop Entry]',
      'Type=Application',
      'Version=1.0',
      `Name=${NAME}`,
      'GenericName=Music Player',
      `Comment=${COMMENT}`,
      `Exec=${execCmd}`,
      `TryExec=${tryExec}`,
      `Icon=${icon}`,
      'Terminal=false',
      'Categories=AudioVideo;Audio;Player;Music;',
      `StartupWMClass=${app.getName()}`,
      'StartupNotify=true',
      ''
    ];
    const content = lines.join('\n');

    fs.mkdirSync(path.dirname(desktop), { recursive: true });
    fs.writeFileSync(desktop, content, { mode: 0o755 });
    try { fs.chmodSync(desktop, 0o755); } catch (_) {}

    try {
      const userDesktop = path.join(os.homedir(), 'Desktop');
      if (fs.existsSync(userDesktop)) {
        const desktopFile = path.join(userDesktop, `${NAME}.desktop`);
        fs.writeFileSync(desktopFile, content, { mode: 0o755 });
        try { fs.chmodSync(desktopFile, 0o755); } catch (_) {}
      }
    } catch (_) {}

    execFile('update-desktop-database', [path.dirname(desktop)], () => {});
    return { ok: true, path: desktop };
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
}

function refreshLauncherOnStartup() {
  if (process.platform === 'linux') {
    if (fs.existsSync(linuxDesktopPath())) {
      try {
        installLinux();
      } catch (e) {
        console.warn('[launcher] Failed to refresh linux launcher:', e.message);
      }
    }
  }
}

function installLauncher() {
  let result;
  try {
    const info = getLauncherInfo();
    if (!info.canInstall) return { ok: false, success: false, error: info.reason || 'Cannot install launcher on this system' };
    if (process.platform === 'win32') result = installWindows();
    else if (process.platform === 'linux') result = installLinux();
    else return { ok: false, success: false, error: 'Unsupported platform: ' + process.platform };
  } catch (e) {
    result = { ok: false, error: e.message || String(e) };
  }
  return { ok: !!result.ok, success: !!result.ok, error: result.error || '', path: result.path || '' };
}

module.exports = { configureTaskbar, getLauncherInfo, installLauncher, refreshLauncherOnStartup };
