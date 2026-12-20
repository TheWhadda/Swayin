const user32 = require('koffi').load('user32.dll');
const showWindow = user32.func('int __stdcall ShowWindow(uintptr_t hwnd, int command)');
const getWindowLong = user32.func('int32_t __stdcall GetWindowLongW(uintptr_t hwnd, int index)');
const setWindowLong = user32.func('int32_t __stdcall SetWindowLongW(uintptr_t hwnd, int index, int32_t value)');
const setWindowPos = user32.func('int __stdcall SetWindowPos(uintptr_t hwnd, uintptr_t insertAfter, int x, int y, int width, int height, uint flags)');

const SW_SHOWNOACTIVATE = 4;
const GWL_EXSTYLE = -20;
const WS_EX_TOOLWINDOW = 0x80;
const WS_EX_APPWINDOW = 0x40000;
const SHELL_STYLES = WS_EX_TOOLWINDOW | WS_EX_APPWINDOW;
// SWP_FRAMECHANGED | SWP_NOACTIVATE | SWP_NOZORDER | SWP_NOMOVE | SWP_NOSIZE
const APPLY_STYLE = 0x37;

function hwnd(win) {
  const buffer = win.getNativeWindowHandle();
  return buffer.length === 8 ? buffer.readBigUInt64LE() : buffer.readUInt32LE();
}

function unmaximizeInactive(win) {
  showWindow(hwnd(win), SW_SHOWNOACTIVATE);
}

function setMiniStyle(win, mini, previousStyle) {
  const handle = hwnd(win);
  const style = getWindowLong(handle, GWL_EXSTYLE);
  // Alt+Tab uses the tool-window style. Electron's skipTaskbar only updates the taskbar.
  const shellStyle = mini ? WS_EX_TOOLWINDOW : previousStyle;
  setWindowLong(handle, GWL_EXSTYLE, (style & ~SHELL_STYLES) | shellStyle);
  setWindowPos(handle, 0, 0, 0, 0, 0, APPLY_STYLE);
  win.setSkipTaskbar(mini);
  return style & SHELL_STYLES;
}

module.exports = { setMiniStyle, unmaximizeInactive };
