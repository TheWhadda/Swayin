# Inspect the test Electron window and simulate a Windows z-order change on request.
import ctypes as c
from ctypes import wintypes as w
import json
import sys

user = c.windll.user32
gdi = c.windll.gdi32
hwnd = w.HWND(int(sys.argv[1]))
if len(sys.argv) == 4 and sys.argv[2] == '--lower-test-window':
    owner = w.DWORD()
    user.GetWindowThreadProcessId(hwnd, c.byref(owner))
    if owner.value != int(sys.argv[3]) or not (user.GetWindowLongW(hwnd, -20) & 8):
        raise RuntimeError('Expected a pinned window belonging to the test process')
    # HWND_NOTOPMOST, no movement, resize or activation.
    if not user.SetWindowPos(hwnd, w.HWND(-2), 0, 0, 0, 0, 0x13):
        raise c.WinError()
    sys.exit(0)
style = user.GetWindowLongW(hwnd, -16)  # GWL_STYLE
snap_styles = 0x00C00000 | 0x00040000 | 0x00010000  # WS_CAPTION, WS_THICKFRAME, WS_MAXIMIZEBOX
bounds = w.RECT()
if not user.GetWindowRect(hwnd, c.byref(bounds)):
    raise c.WinError()
width = bounds.right - bounds.left
height = bounds.bottom - bounds.top
gdi.CreateRectRgn.restype = w.HANDLE
rgn = w.HANDLE(gdi.CreateRectRgn(0, 0, 0, 0))
try:
    kind = user.GetWindowRgn(hwnd, rgn)
    def inside(x, y):
        return not kind or bool(gdi.PtInRegion(rgn, x, y))
    xs, ys = (0, width - 1), (0, height - 1)
    print(json.dumps(dict(width=width, height=height, kind=kind, topmost=bool(user.GetWindowLongW(hwnd, -20) & 8),
        snapStyles=(style & snap_styles) == snap_styles,
        corners=[inside(x,y) for x in xs for y in ys],
        edges=[inside(x,height//2) for x in xs]+[inside(width//2,y) for y in ys])))
finally:
    gdi.DeleteObject(rgn)
