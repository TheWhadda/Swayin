const {app} = require('electron');
const assert = require('node:assert/strict');

app.on('browser-window-created', (_,win) => {
  let homeReloaded = false;
  let chartRequests = 0;
  win.webContents.session.webRequest.onBeforeRequest({urls:['http://127.0.0.1/*']}, (details,done) => {
    const chart = new URL(details.url).pathname === '/api/top-chart';
    if (chart) chartRequests++;
    done({cancel:chart});
  });
  win.webContents.on('did-finish-load',async () => {
    if (!win.webContents.getURL().endsWith('index.html')) return;
    try {
      assert.ok(win.webContents.isAudioMuted());
      const home = await win.webContents.executeJavaScript(`(async () => {
        for(let i=0;i<100 && !window.applySidebarWidth;i++) await new Promise(r=>setTimeout(r,100));
        const controls = [...document.querySelectorAll('#home-visibility input, #home-import-visibility input')];
        const chart = document.getElementById('sp-chart-sec');
        return {count:controls.length, hidden:getComputedStyle(chart).display==='none',
          enabled:controls.filter(c=>c.checked).map(c=>c.dataset.section)};
      })()`);
      assert.equal(home.count,9,'Each home block must have a switch');
      console.log('CUSTOM_CHECK sections',home.count,homeReloaded);
      if (!homeReloaded) {
        const menu = await win.webContents.executeJavaScript(`(() => {
          openSettingsModal('interface');
          const tab = document.querySelector('#settings-nav [data-cat="home"]');
          if (!tab) return 'missing';
          const group = document.getElementById('home-visibility');
          if (group.getClientRects().length) return 'still in Interface';
          const search = document.getElementById('settings-search-input');
          const trending = group.querySelector('[data-section="sp-trend-sec"]');
          search.value = trending.closest('label').textContent.trim();
          search.dispatchEvent(new Event('input'));
          const visible = [...group.querySelectorAll('input')].filter(input=>input.getClientRects().length);
          if (visible.length !== 1 || visible[0].dataset.section !== 'sp-trend-sec') return 'search failed';
          tab.click();
          if (!tab.classList.contains('active') || !group.getClientRects().length || search.value) return 'navigation failed';
          trending.closest('label').click();
          if (trending.checked || getComputedStyle(document.getElementById('sp-trend-sec')).display !== 'none') return 'trending still visible';
          const enabled = document.getElementById('settings-home-order-list');
          const disabled = document.getElementById('settings-home-disabled-list');
          const visibleOrder = () => [...enabled.children].map(row => row.dataset.id);
          if (!disabled.contains(trending) || enabled.contains(trending)) return 'trending did not move to Disabled';
          const activeOrder = visibleOrder();
          trending.click();
          const restored = visibleOrder();
          if (!enabled.contains(trending) || restored.filter(id => id !== 'sp-trend-sec').join() !== activeOrder.join()) {
            return 'trending did not return to the active list';
          }
          trending.click();
          const artists = enabled.querySelector('[data-id="sp-artists-sec"] .btn-move-up');
          const beforeMove = visibleOrder();
          artists.click();
          const afterMove = visibleOrder();
          const artistIndex = beforeMove.indexOf('sp-artists-sec');
          if (afterMove.indexOf('sp-artists-sec') !== artistIndex - 1 || !disabled.contains(trending)) return 'active reorder failed';
          trending.click();
          if (visibleOrder().indexOf('sp-trend-sec') !== restored.indexOf('sp-trend-sec')) return 'trending position was lost';
          trending.click();
          const sidebarTab = document.getElementById('layout-sidebar-tab');
          const homeTab = document.getElementById('layout-home-tab');
          const sidebarPanel = document.getElementById('layout-sidebar-panel');
          const homePanel = document.getElementById('layout-home-panel');
          if (homePanel.hidden || !sidebarPanel.hidden) return 'Home is not the initial layout tab';
          const favorite = document.querySelector('#settings-sidebar-replica [data-id="favorites"] input');
          search.value = favorite.closest('label').textContent.trim();
          search.dispatchEvent(new Event('input'));
          if (!favorite.getClientRects().length || !homePanel.hidden) return 'search missed the other tab';
          search.value = '';
          search.dispatchEvent(new Event('input'));
          if (homePanel.hidden || !sidebarPanel.hidden) return 'clearing search did not restore Home';
          homeTab.focus();
          homeTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
          if (document.activeElement !== sidebarTab || sidebarTab.getAttribute('aria-selected') !== 'true' || sidebarPanel.hidden || !homePanel.hidden) {
            return 'keyboard did not select Sidebar';
          }
          const sidebarList = document.getElementById('settings-sidebar-replica');
          if (sidebarList.getBoundingClientRect().width < sidebarPanel.getBoundingClientRect().width - 32) {
            return 'Sidebar list is not full-width';
          }
          const railItem = document.querySelector('#sidebar .sidebar-nav [data-view="favorites"]');
          favorite.click();
          if (!favorite.closest('#settings-sidebar-disabled-list') || !railItem.hasAttribute('data-sidebar-hidden')) {
            return 'favorites did not move to Disabled';
          }
          const activeSidebar = document.getElementById('settings-sidebar-replica');
          const disabledSidebar = document.getElementById('settings-sidebar-disabled-list');
          const activeSwitch = activeSidebar.querySelector('input');
          if (Math.abs(activeSwitch.getBoundingClientRect().right - favorite.getBoundingClientRect().right) > 1) {
            return 'switches are not aligned';
          }
          const drag = (handle, getTarget, gapBefore) => {
            const dataTransfer = new DataTransfer();
            handle.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer }));
            const target = getTarget();
            const clientY = gapBefore ? gapBefore.getBoundingClientRect().top - 2 : target.getBoundingClientRect().top + 1;
            target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer, clientY }));
            target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer, clientY }));
            handle.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer }));
          };
          drag(favorite.closest('[data-id]').querySelector('.drag-handle'), () => activeSidebar.firstElementChild);
          if (!activeSidebar.firstElementChild.contains(favorite) || railItem.hasAttribute('data-sidebar-hidden')) {
            return 'dragging from Disabled did not restore favorites at the drop position';
          }
          drag(favorite.closest('[data-id]').querySelector('.drag-handle'), () => activeSidebar, activeSidebar.children[2]);
          if (!activeSidebar.children[1].contains(favorite)) return 'drop between active items moved to the wrong position';
          if (!disabledSidebar.parentElement.hidden) return 'empty Disabled group stayed visible';
          drag(favorite.closest('[data-id]').querySelector('.drag-handle'), () => {
            if (disabledSidebar.parentElement.hidden) throw new Error('Empty Disabled group did not open');
            return disabledSidebar;
          });
          if (!disabledSidebar.contains(favorite) || !railItem.hasAttribute('data-sidebar-hidden')) {
            return 'dragging to an empty Disabled group did not hide favorites';
          }
          return 'ok';
        })()`);
        assert.equal(menu,'ok','Home menu, search and Trending now control');
        assert.ok(home.hidden && !home.enabled.includes('sp-chart-sec'));
        assert.equal(chartRequests,0,'Disabled chart must not load');
        const changes = await win.webContents.executeJavaScript(`(() => {
          const inputs = [...document.querySelectorAll('#home-visibility input, #home-import-visibility input')];
          for (const input of inputs) {
            if (input.dataset.section === 'sp-chart-sec') continue;
            const section = document.getElementById(input.dataset.section);
            if (!input.checked) input.click();
            input.click();
            applyHomeSectionsOrder();
            if (getComputedStyle(section).display !== 'none') return input.dataset.section;
            input.click();
            if (section.hasAttribute('data-home-hidden')) return input.dataset.section;
          }
          document.querySelector('[data-section="sp-trend-sec"]').click();
          document.querySelector('[data-section="sp-community-sec"]').click();
          document.querySelector('[data-section="sp-chart-sec"]').click();
          return getComputedStyle(document.getElementById('sp-chart-sec')).display !== 'none';
        })()`);
        assert.equal(changes,true);
        const matches = await win.webContents.executeJavaScript(`(async () => {
          const filter = await createVibeLanguageFilter({language:'native', native:'ru'});
          const songs = [
            {title:'Sky', language:'en', lyrics:'Я иду домой по улице и вижу свет в твоём окне'},
            {title:'Облака', language:'ru', lyrics:'I will be waiting here for you in the morning'}
          ];
          return (await filter.select(songs)).map(track => track.title);
        })()`);
        assert.deepEqual(matches, ['Sky'], 'The renderer detects the lyrics language before metadata or title');
        await new Promise(resolve=>setTimeout(resolve,500));
        assert.ok(chartRequests>0,'Re-enabling chart starts a request');
        homeReloaded = true;
        win.webContents.reload();
        return;
      }
      assert.ok(!home.hidden && home.enabled.includes('sp-chart-sec') && !home.enabled.includes('sp-community-sec'));
      assert.ok(!home.enabled.includes('sp-trend-sec') && home.enabled.includes('sp-made-sec'));
      const sidebarRestored = await win.webContents.executeJavaScript(`(() => {
        openSettingsModal('home');
        document.getElementById('layout-sidebar-tab').click();
        const favorite = document.querySelector('#settings-sidebar-disabled-list [data-id="favorites"] input');
        const railItem = document.querySelector('#sidebar .sidebar-nav [data-view="favorites"]');
        if (!favorite || !railItem.hasAttribute('data-sidebar-hidden')) return false;
        favorite.click();
        return Boolean(favorite.closest('#settings-sidebar-replica')) && !railItem.hasAttribute('data-sidebar-hidden');
      })()`);
      assert.ok(sidebarRestored, 'Sidebar visibility survives reload and can be reversed');
      await win.webContents.executeJavaScript(`document.querySelector('[data-section="sp-chart-sec"]').click()`);
      console.log('CUSTOM_CHECK checking switch layout');
      const bounds = await win.webContents.executeJavaScript(`(() => {
        openSettingsModal();
        document.getElementById('layout-home-tab').click();
        const group = document.getElementById('home-visibility');
        const rect = group.getBoundingClientRect();
        const switches = [...group.querySelectorAll('input')];
        const fits = switches.every(input => {
          const box = input.getBoundingClientRect();
          const label = input.previousElementSibling.getBoundingClientRect();
          return box.width >= 38 && box.height >= 23 && box.right <= rect.right && label.right <= box.left;
        });
        const enabled = switches.find(input=>input.checked);
        const style = getComputedStyle(enabled);
        return {width:rect.width,height:rect.height,fits,background:style.backgroundColor,
          thumb:getComputedStyle(enabled,'::before').backgroundColor};
      })()`);
      assert.ok(bounds.width > 200 && bounds.height > 100,'Home switches visible in saved Home category');
      assert.notEqual(bounds.thumb,bounds.background,'Switch thumb must contrast with the track');
      assert.notEqual(bounds.background,'rgba(0, 0, 0, 0)','Enabled switches must have a visible track');
      assert.ok(bounds.fits,'Settings labels and switches fit without overlap');
      const cached = await win.webContents.executeJavaScript(`(async () => {
        const filter = await createVibeLanguageFilter({language:'native', native:'ru'});
        return filter.preferred({title:'Sky', language:'en'});
      })()`);
      assert.ok(cached, 'Lyrics language survives reload without the original text');
      console.log('CUSTOM_CHECK home controls',bounds);
      app.exit(0);
    } catch (e) { console.error(e); app.exit(1); }
  });
});
