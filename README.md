# Swayin

Swayin is a Windows music player for YouTube, YouTube Music, SoundCloud and local files.

[Download Swayin 1.0.0 for Windows x64](https://github.com/TheWhadda/Swayin/releases/download/v1.0.0/swayin-1.0.0-win-x64.exe) · [Release notes](https://github.com/TheWhadda/Swayin/releases/tag/v1.0.0) · [Report a bug](https://github.com/TheWhadda/Swayin/issues)

## Get started

Run `swayin-1.0.0-win-x64.exe` and follow the setup wizard. When you open Swayin, choose a folder for the audio cache. Then search for a song, open a local file or import a playlist.

## Listening with Swayin

- **Bring in your playlists.** Import a Spotify playlist and review duplicate tracks before adding them to your library.
- **Pick the recording you want.** Prefer a live performance to the studio track? Paste its YouTube link to swap the audio. The track keeps its place in the playlist, and Swayin remembers your choice when the playlist syncs.
- **Play Favorites from the sidebar.** Hover over the artwork and click Play to start listening in your chosen sort order.
- **Keep playback controls close.** Customize your home page or switch to the mini player while you work.
- **Track your listening on Last.fm.** Enter your own Last.fm API key and shared secret in Settings to enable scrobbling.

## Updates

Swayin checks for updates automatically. You can keep listening and restart when you're ready. To check manually, open **Settings → About → Check for updates**.

## Run from source

Install Git, Node.js 24 and npm, then run these commands in PowerShell.

```powershell
git clone https://github.com/TheWhadda/Swayin.git
cd Swayin
npm ci
npm start
```

## Build for Windows x64

The Windows build also requires Python 3, FFmpeg and the .NET Framework 4 compiler. The desktop tests open muted Electron windows.

```powershell
npm test
npm run dist -- --win nsis --x64 --publish never
node scripts/verify-windows-package.cjs
```

The installer is in `dist/`.

## License

Swayin is distributed under the [MIT License](LICENSE). Copyright © 2026 rootscripts. Third-party components retain their own licenses.
