const { app } = require('electron');
const assert = require('node:assert/strict');

app.on('browser-window-created', (_, win) => {
  win.webContents.session.webRequest.onBeforeRequest((details, done) => {
    done({ cancel: !details.url.startsWith('file:') });
  });

  win.webContents.on('did-finish-load', async () => {
    if (!win.webContents.getURL().endsWith('index.html')) return;
    const run = script => win.webContents.executeJavaScript(script);
    try {
      await run(`(async () => {
        const setting = document.getElementById('window-action-mini-button');
        for (let i = 0; i < 100 && setting.disabled; i++) {
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        if (setting.disabled) throw Error('Window settings did not load');
      })()`);

      const checks = await Promise.allSettled([
        (async () => {
          const result = await run(`(async () => {
            const setting = document.getElementById('window-action-mini-button');
            const button = document.getElementById('btn-mini-player');
            const visible = () => button.getClientRects().length > 0;
            const initial = [setting.checked, visible()];
            const set = async checked => {
              setting.click();
              for (let i = 0; i < 100; i++) {
                const state = await window.electronAPI.getWindowButtons(false);
                if (state.showMiniButton === checked) break;
                await new Promise(resolve => setTimeout(resolve, 25));
              }
              await new Promise(requestAnimationFrame);
              return [setting.checked, visible()];
            };
            return [initial, await set(true), await set(false)];
          })()`);
          assert.deepEqual(result, [[false, false], [true, true], [false, false]],
            'The mini player button follows its setting');
        })(),
        (async () => {
          if (process.platform !== 'win32') return;
          const state = String.raw`(() => {
            const button = document.getElementById('btn-maximize');
            const glyph = [...button.querySelectorAll('svg')]
              .find(svg => svg.getClientRects().length > 0);
            return [button.title, button.getAttribute('aria-label'), glyph?.innerHTML];
          })()`;
          const normal = await run(state);
          const maximized = new Promise(resolve => win.once('maximize', resolve));
          win.maximize();
          await maximized;
          const expanded = await run(state);
          assert.notEqual(expanded[1], normal[1], 'A maximized window exposes the Restore action');
          assert.equal(expanded[0], expanded[1]);
          assert.ok(expanded[2] && expanded[2] !== normal[2], 'Maximize and Restore have distinct icons');

          const restored = new Promise(resolve => win.once('unmaximize', resolve));
          await run("document.getElementById('btn-maximize').click()");
          await restored;
          assert.deepEqual(await run(state), normal);
        })(),
      ]);
      for (const check of checks) {
        if (check.status === 'rejected') console.error(check.reason);
      }
      if (checks.some(check => check.status === 'rejected')) return app.exit(1);
      const autoMini = await run(`(async () => {
        const row = document.getElementById('window-action-mini-on-app-switch-row');
        const toggle = document.getElementById('window-action-mini-on-app-switch');
        if (window.electronAPI.platform !== 'win32') return row.classList.contains('hidden');
        const initial = [row.classList.contains('hidden'), toggle.disabled, toggle.checked];
        const set = async checked => {
          toggle.click();
          for (let i = 0; i < 100; i++) {
            const settings = await window.electronAPI.getWindowButtons();
            if (settings.miniOnAppSwitch === checked) return settings.miniOnAppSwitch;
            await new Promise(resolve => setTimeout(resolve, 25));
          }
          throw Error('App switching setting was not saved');
        };
        return [initial, await set(true), await set(false)];
      })()`);
      assert.deepEqual(autoMini, process.platform === 'win32' ? [[false, false, false], true, false] : true);
      if (process.platform === 'win32') {
        await run("window.openSettingsModal('interface')");
        const settingsVisible = () => run("document.getElementById('view-settings').getClientRects().length > 0");
        assert.ok(await settingsVisible());
        await run('window.electronAPI.minimizeWindow()');
        const waitForMini = async expected => {
          for (let i = 0; i < 100; i++) {
            if (await run("document.body.classList.contains('mini')") === expected) return;
            await new Promise(resolve => setTimeout(resolve, 25));
          }
          assert.fail('Mini mode did not change');
        };
        await waitForMini(true);
        assert.equal(await settingsVisible(), false, 'Settings must not cover the mini player');
        assert.ok(await run("document.getElementById('btn-mini-player-back').offsetWidth > 0"));
        await run("document.getElementById('btn-mini-player-back').click()");
        await waitForMini(false);
        assert.ok(await settingsVisible(), 'Restore the open settings when expanding');
      }
      console.log('CUSTOM_CHECK window titlebar passed');
      app.exit(0);
    } catch (error) {
      console.error(error);
      app.exit(1);
    }
  });
});
