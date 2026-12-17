const {app} = require('electron');
const assert = require('node:assert/strict');

app.on('browser-window-created', (_, win) => {
  const page = win.webContents;
  let reloaded = false;
  page.on('did-finish-load', async () => {
    if (!page.getURL().endsWith('index.html')) return;
    try {
      const result = await page.executeJavaScript(`(async () => {
        for (let i = 0; i < 100 && !window.openSettingsModal; i++) await new Promise(r => setTimeout(r, 100));
        const get = selector => document.querySelector(selector);
        const visible = selector => !!get(selector)?.getClientRects().length;
        const rowVisible = selector => !!get(selector).closest(".setting-item").getClientRects().length;
        const mode = get('#settings-advanced-mode');
        const aboutLast = () => get('#settings-nav-account').previousElementSibling.previousElementSibling.dataset.cat === 'about';
        const plugins = '#settings-nav [data-cat="plugins"]';
        const timeout = '#slider-stream-timeout';
        if (${reloaded}) {
          openSettingsModal();
          if (!aboutLast()) return 'About must be last in advanced mode';
          if (await window.electronAPI.getUpdateChannel() !== 'beta') return 'channel lost';
          if (!mode.checked) return 'advanced mode was not restored';
          if (!rowVisible(timeout)) return 'stream timeout hidden after reload in ' + localStorage.getItem('swayin_settings_cat');
          if (get('#slider-crossfade').value !== '5') return 'crossfade not restored: ' + get('#slider-crossfade').value;
          showSettingsCategory('banners');
          mode.click();
          if (!visible('#setting-ui-lang-row') || visible(plugins)) return 'fallback failed';
          showSettingsCategory('integrations');
          if (!mode.checked || !visible('.settings-section[data-cat="integrations"]')) return 'link failed';
          return 'ok';
        }
        localStorage.setItem('swayin_settings_cat', 'plugins');
        openSettingsModal();
        if (visible(plugins) || !visible('#setting-ui-lang-row')) return 'advanced category exposed by default';
        if (!visible('#settings-advanced-mode') || mode.checked) return 'mode switch missing';
        if (!aboutLast()) return 'About must be last in basic mode';
        showSettingsCategory('about');
        const beta = get('#update-channel input[value=beta]');
        if (!visible('#update-channel') || !get('#update-channel input[value=main]').checked) return 'missing main channel';
        beta.click();
        for (let i=0; i<50 && (beta.disabled || !beta.checked); i++) await new Promise(r=>setTimeout(r,20));
        if (await window.electronAPI.getUpdateChannel() !== 'beta') return 'beta not saved';
        const install = get('#btn-reinstall-channel');
        if (!visible('#btn-reinstall-channel') || install.disabled) return 'missing reinstall button';
        install.click();
        for (let i=0; i<50 && install.disabled; i++) await new Promise(r=>setTimeout(r,20));
        if (!get('#update-channel [role=status]').textContent || beta.disabled) return 'missing unpacked status';
        const account = get('#settings-nav-account').getBoundingClientRect();
        if (account.bottom > get('#view-settings .settings-view').getBoundingClientRect().bottom + 1) return 'profile clipped';
        get('#settings-nav [data-cat="tracks"]').click();
        if (!rowVisible('#slider-crossfade') || rowVisible(timeout)) return 'wrong basic controls';
        get('#slider-crossfade').value = '5';
        get('#slider-crossfade').dispatchEvent(new Event('input'));
        const search = get('#settings-search-input');
        search.value = get(timeout).closest('.setting-item').querySelector('.setting-name').textContent;
        search.dispatchEvent(new Event('input'));
        if (rowVisible(timeout)) return 'search leaked advanced setting';
        if (!visible('#settings-search-more')) return 'missing Advanced hint';
        mode.click();
        if (visible('#settings-search-more') || !rowVisible(timeout) || !visible(plugins)) return 'advanced controls missing';
        get(timeout).value = '23';
        get(timeout).dispatchEvent(new Event('input'));
        get(timeout).dispatchEvent(new Event('change'));
        mode.click();
        mode.click();
        if (!mode.checked || localStorage.getItem('swayin_settings_advanced') !== '1') return 'advanced mode not enabled before reload';
        if (get(timeout).value !== '23') return 'value lost';
        return 'ok';
      })()`);
      assert.equal(result, 'ok');
      if (!reloaded) {
        reloaded = true;
        // Reload only after the renderer has committed the settings transaction.
        await page.executeJavaScript('window.__swayinFlushIdbStorage()');
        page.reload();
        return;
      }
      console.log('CUSTOM_CHECK settings modes passed');
      app.exit(0);
    } catch (error) { console.error(error); app.exit(1); }
  });
});
