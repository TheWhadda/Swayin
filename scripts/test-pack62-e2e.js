const { app, BrowserWindow } = require('electron');

let verified = false;

function attach(win) {
  const runVerification = async () => {
    if (verified) return;
    verified = true;

    try {
      console.log('[E2E] Waiting for renderer DOMContentLoaded...');
      await win.webContents.executeJavaScript(`
        new Promise(resolve => {
          const check = () => {
            if (typeof window.addTrackToQueue === 'function') resolve();
            else setTimeout(check, 100);
          };
          check();
        })
      `);

      console.log('[E2E] Running Pack 6.2 automated verification...');

      const results = await win.webContents.executeJavaScript(`
        (async () => {
          const res = { t1: {}, t2: {}, pass: true };
          const btn = document.getElementById('btn-play-pause');

          // --- T1 Verification ---
          await new Promise(resolve => setTimeout(resolve, 1800));
          btn.classList.add('playing', 'is-loading');

          // v1.0.0 uses a two-part SVG spinner instead of the old ring/glow.
          const icon = btn.querySelector('.play-morph-svg');
          const dots = btn.querySelector('.play-loading-dots');
          const spinner = dots.querySelector('.swayin-g-spinner');
          const circle = spinner.querySelector('circle');
          getComputedStyle(dots).opacity;
          for (const animation of btn.getAnimations({subtree:true})) {
            if (animation instanceof CSSTransition) animation.finish();
          }
          const spin = getComputedStyle(spinner);
          const dash = getComputedStyle(circle);
          res.t1 = {
            classes: btn.className, spin: spin.animationName, duration: spin.animationDuration,
            dash: dash.animationName, dashDuration: dash.animationDuration,
            icon: getComputedStyle(icon).opacity, loading: getComputedStyle(dots).opacity
          };
          if (spin.animationName !== 'swayinGoogleSpin' || spin.animationDuration !== '1.8s' ||
              dash.animationName !== 'swayinGoogleDash' || dash.animationDuration !== '1.4s' ||
              res.t1.icon !== '0' || res.t1.loading !== '1') res.pass = false;
          document.body.classList.add('perf');
          if (getComputedStyle(btn, '::before').animationName !== 'none' ||
              getComputedStyle(btn, '::after').display !== 'none' ||
              getComputedStyle(dots).opacity !== '1') res.pass = false;
          document.body.classList.remove('perf');

          // Clean T1 test classes
          btn.classList.remove('playing', 'is-loading');

          // --- T2 Verification ---
          // Test clicking a track that fails on initial preloaded stream
          const testTrack = {
            id: 'e2e_t2_test_track',
            title: 'E2E T2 Test Song',
            artist: 'E2E Artist',
            duration: 180,
            platform: 'ytmusic',
            _preloadedAt: Date.now(),
            _preloadedStreamUrl: 'http://127.0.0.1:12345/nonexistent-audio.mp3'
          };

          window.addTrackToQueue(testTrack);

          // Check UI state 400ms after track triggered error
          await new Promise(r => setTimeout(r, 400));
          res.t2.buttonHasLoadingDuringRecovery = btn.classList.contains('is-loading');
          res.t2.buttonClassesDuringRecovery = btn.className;

          if (!res.t2.buttonHasLoadingDuringRecovery) {
            res.pass = false;
            res.t2.failureReason = 'Button lost is-loading state during recovery!';
          }

          // Test user cancel click during loading
          const clickEvt = new MouseEvent('click', { bubbles: true, cancelable: true });
          btn.dispatchEvent(clickEvt);

          await new Promise(r => setTimeout(r, 200));
          res.t2.buttonLoadingAfterUserCancel = btn.classList.contains('is-loading');
          res.t2.buttonClassesAfterUserCancel = btn.className;

          if (res.t2.buttonLoadingAfterUserCancel) {
            res.pass = false;
            res.t2.failureReason = 'User click did not cancel loading!';
          }

          return res;
        })()
      `);

      console.log('[E2E] Results:', JSON.stringify(results, null, 2));
      if (!results.pass) {
        console.error('[E2E] FAILED!');
        process.exitCode = 1;
      } else {
        console.log('[E2E] ALL VERIFICATIONS PASSED SUCCESSFULLY!');
      }
    } catch (err) {
      console.error('[E2E] Error running verification:', err);
      process.exitCode = 1;
    } finally {
      app.quit();
    }
  };

  if (win.webContents.isLoading()) {
    win.webContents.on('did-finish-load', runVerification);
  } else {
    runVerification();
  }
}

app.on('browser-window-created', (event, win) => attach(win));
app.whenReady().then(() => {
  BrowserWindow.getAllWindows().forEach(attach);
});
