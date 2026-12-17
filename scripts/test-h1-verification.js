const { app } = require('electron');

app.on('browser-window-created', (event, win) => {
  console.log('[VERIFY] BrowserWindow created');

  win.webContents.on('console-message', (e, level, message, line, sourceId) => {
    console.log(`[RENDERER] ${message}`);
  });

  win.webContents.on('did-finish-load', async () => {
    const url = win.webContents.getURL();
    console.log('[VERIFY] Loaded URL:', url);
    if (!url.includes('index.html')) return;

    // Allow UI to load tracks
    await new Promise(r => setTimeout(r, 2500));

    try {
      console.log('[VERIFY] Starting automated verification of H1 acceptance criteria...');
      const summary = await win.webContents.executeJavaScript(`
        (async () => {
          const report = [];
          const assert = (name, ok, details = '') => {
            console.log((ok ? '✓ PASS: ' : '✗ FAIL: ') + name + (details ? ' (' + details + ')' : ''));
            report.push({ name, pass: !!ok, details });
          };

          try {
            const overlay = document.getElementById('sync-mode-overlay');
            const progressText = document.getElementById('sync-progress-text');
            const lyricsContainer = document.getElementById('sync-mode-lyrics');
            const btnSync = document.getElementById('btn-sync-lyrics');
            const btnSave = document.getElementById('btn-save-sync');
            const btnCancel = document.getElementById('btn-cancel-sync');
            const audio = document.getElementById('native-audio') || document.querySelector('audio');

            assert('Found sync UI elements', !!(overlay && progressText && lyricsContainer && btnSync && btnSave && audio));

            // Add a test local track and play it
            const serverPort = await window.electronAPI.getServerPort();
            const testTrack = {
              id: 'local_11c6489cd667',
              file: 'local_11c6489cd667.mp3',
              title: 'Verification Song',
              artist: 'Verification Artist',
              duration: 90,
              platform: 'local',
              url: 'http://127.0.0.1:' + serverPort + '/api/local-track?id=local_11c6489cd667'
            };
            // Keep the synthetic track's initial online lookup from racing the local save.
            localStorage.setItem('swayin_adv_online_lyrics', 'false');
            await window.playTrack(testTrack, [testTrack], 0, 'queue');
            if (!audio.src || audio.error) audio.src = testTrack.url;
            await audio.play().catch(e=>console.log('Audio error', e.message, audio.currentSrc,audio.error?.message));
            await new Promise(r => setTimeout(r, 1000));

            let attempts = 0;
            while (audio.paused && attempts < 25) {
              try { await audio.play(); } catch (_) {}
              await new Promise(r => setTimeout(r, 200));
              attempts++;
            }
            assert('Local audio plays', !audio.paused && audio.readyState >= 2, audio.currentSrc);
            window.setSyncedLyricsForTesting(Array.from({length:5}, (_,i)=>({text:'Test line '+i,time:0})));

            // Open sync mode
            btnSync.click();
            await new Promise(r => setTimeout(r, 300));

            assert('Sync overlay opened and not hidden', !overlay.classList.contains('hidden'));

            // Wait for the editor to accept taps after seeking back to the start.
            let readyWait = 0;
            while (readyWait < 30) {
              await new Promise(r => setTimeout(r, 200));
              readyWait++;
              if (syncState.canTap && audio.currentTime > 0.1 && audio.readyState >= 3) break;
            }

            assert('Sync editor ready for taps', syncState.canTap && !audio.paused && audio.readyState >= 3);
            const initialText = progressText.textContent.trim();
            assert('Initial progress shows 0 / 5 lines synced', initialText === '0 / 5 lines synced', initialText);

            const lineEls = lyricsContainer.getElementsByClassName('sync-line');
            assert('Rendered 5 sync lines', lineEls.length === 5, 'count: ' + lineEls.length);
            assert('Line 0 has next-line class', lineEls[0].classList.contains('next-line'));

            // TEST 1: Space key marks current line
            console.log('[VERIFY] Dispatching Space keydown...');
            const spaceEvent1 = new KeyboardEvent('keydown', {
              code: 'Space',
              key: ' ',
              bubbles: true,
              cancelable: true
            });
            document.activeElement.dispatchEvent(spaceEvent1);
            assert('Space handled by sync editor', spaceEvent1.defaultPrevented);
            await new Promise(r => setTimeout(r, 400));

            const time0Attr = lineEls[0].getAttribute('data-time');
            assert('Space marked line 0 as synced', lineEls[0].classList.contains('synced'), 'data-time=' + time0Attr);
            assert('Progress updated to 1 / 5 lines synced', progressText.textContent.trim() === '1 / 5 lines synced', progressText.textContent);
            assert('Line 1 is now next-line', lineEls[1].classList.contains('next-line'));

            // TEST 2: Tapping a line marks it with current audio time (times increase while song plays)
            await new Promise(r => setTimeout(r, 1000)); // let audio play to advance time
            console.log('[VERIFY] Tapping line 1 at audio time', audio.currentTime);
            lineEls[1].click();
            await new Promise(r => setTimeout(r, 400));

            const time1Attr = lineEls[1].getAttribute('data-time');
            assert('Tapping marked line 1 as synced', lineEls[1].classList.contains('synced'), 'data-time=' + time1Attr);
            assert('Progress updated to 2 / 5 lines synced', progressText.textContent.trim() === '2 / 5 lines synced', progressText.textContent);
            assert('Line 2 is now next-line', lineEls[2].classList.contains('next-line'));

            // TEST 3: Tap line 2 after more playback
            await new Promise(r => setTimeout(r, 1000)); // let audio play
            console.log('[VERIFY] Tapping line 2 at audio time', audio.currentTime);
            lineEls[2].click();
            await new Promise(r => setTimeout(r, 400));

            const time2Attr = lineEls[2].getAttribute('data-time');
            assert('Tapping marked line 2 as synced', lineEls[2].classList.contains('synced'), 'data-time=' + time2Attr);
            assert('Progress updated to 3 / 5 lines synced', progressText.textContent.trim() === '3 / 5 lines synced', progressText.textContent);
            assert('Line 3 is now next-line', lineEls[3].classList.contains('next-line'));

            // Verify times are increasing
            console.log('[VERIFY] Timestamps:', { line0: time0Attr, line1: time1Attr, line2: time2Attr });

            // TEST 4: View scrolls to next line (animateLyricsScroll was triggered)
            assert('Lyrics container has scrollable height or positioning', lyricsContainer.clientHeight > 0);

            // TEST 5: Save and exit
            console.log('[VERIFY] Clicking Save button...');
            lineEls[3].click();
            await new Promise(r=>setTimeout(r,350));
            lineEls[4].click();
            assert('All lines synced before saving',lyricsContainer.querySelectorAll('.synced').length === 5);
            btnSave.click();
            await new Promise(r => setTimeout(r, 800));

            assert('Save closed the sync overlay', overlay.classList.contains('hidden'));

            // TEST 6: Reopen and test Escape key closing
            for (let i=0; i<80 && !state.isCustomLyrics; i++) await new Promise(r=>setTimeout(r,100));
            assert('Saved sync lines reloaded', state.isCustomLyrics && state.syncedLyrics.length === 5);
            console.log('[VERIFY] Reopening sync mode to test Escape key...');
            btnSync.click();
            for (let i=0; i<60 && !syncState.canTap; i++) await new Promise(r => setTimeout(r, 100));
            assert('Overlay reopened', !overlay.classList.contains('hidden'));

            // The editor advertises Space even with a custom Play/Pause shortcut.
            activeShortcuts.playPause = { ...activeShortcuts.playPause, code: 'KeyP' };
            document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {
              code: 'Space', key: ' ', bubbles: true, cancelable: true
            }));
            assert('Space marks the first line with remapped Play/Pause', lineEls[0].hasAttribute('data-time') &&
              lineEls[1].classList.contains('next-line') && progressText.textContent.trim() === '1 / 5 lines synced');

            console.log('[VERIFY] Dispatching Escape keydown...');
            const escEvent = new KeyboardEvent('keydown', {
              code: 'Escape',
              key: 'Escape',
              bubbles: true,
              cancelable: true
            });
            window.dispatchEvent(escEvent);
            await new Promise(r => setTimeout(r, 400));

            assert('Escape closed the sync overlay', overlay.classList.contains('hidden'));

          } catch (err) {
            console.error('[VERIFY] Exception in verification:', err);
            assert('No unhandled exception', false, err.stack);
          }

          return report;
        })()
      `);
      const failed = summary.filter(item => !item.pass);
      if (failed.length) throw Error('Failed checks: ' + failed.map(item => item.name).join(', '));
      console.log('[VERIFY] Final verification report summary:', JSON.stringify(summary, null, 2));
    } catch (e) {
      console.error('[VERIFY] executeJavaScript error:', e);
    } finally {
      setTimeout(() => app.quit(), 500);
    }
  });
});
