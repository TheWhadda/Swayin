const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const html = fs.readFileSync('src/renderer/index.html', 'utf8');
const utils = fs.readFileSync('src/renderer/modules/utils.js', 'utf8');
const lyrics = fs.readFileSync('src/renderer/modules/lyrics.js', 'utf8');
const ui = fs.readFileSync('src/renderer/modules/ui.js', 'utf8');

function setupLanguageTest() {
  const queueMarkup = html.match(/<button[^>]+id="btn-toggle-queue-panel"[^>]+>/)[0];
  const favoritesMarkup = html.match(/<h2[^>]+id="favorites-hero-title"[^>]*>([^<]+)<\/h2>/);
  const muteMarkup = html.match(/<button[^>]+id="btn-volume-mute"[^>]+>/)[0];
  const button = markup => ({
    label: markup.match(/aria-label="([^"]+)"/)[1],
    dataset: { i18nLabel: markup.match(/data-i18n-label="([^"]+)"/)?.[1] },
    classList: { toggle() {} },
    getAttribute(name) {
      return name === 'data-i18n-label' ? this.dataset.i18nLabel : null;
    },
    setAttribute(name, value) {
      if (name === 'aria-label') this.label = value;
    }
  });
  const queue = button(queueMarkup);
  const mute = button(muteMarkup);
  const favorites = { dataset: {}, textContent: favoritesMarkup[1] };
  const updateMarkup = html.match(/<dialog id="player-update"[\s\S]*?<\/dialog>/)[0];
  const updateHeading = updateMarkup.match(/<h2[^>]*>[^<]+<\/h2>/)[0];
  const updateButton = updateMarkup.match(/<button[^>]+value="install"[^>]*>[^<]+<\/button>/)[0];
  const updateCopy = [updateHeading, updateButton].map(markup => ({
    dataset: {},
    textContent: markup.match(/>([^<]+)</)[1]
  }));
  const translatableUpdateCopy = updateCopy.filter((_, index) =>
    [updateHeading, updateButton][index].includes('data-i18n'));
  const storage = new Map();
  const state = { currentTrack: {} };
  const context = vm.createContext({
    window: {},
    state,
    el: { btnVolumeMute: mute },
    i18nSessionMap: new Map(),
    isI18nFixed: () => false,
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    document: {
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: selector => {
        if (selector === '[data-i18n]') return [favorites, ...translatableUpdateCopy];
        if (selector === '[data-i18n-label]') return [queue, mute].filter(node => node.dataset.i18nLabel);
        return [];
      }
    },
    async fetch(_url, init) {
      const { texts, target } = JSON.parse(init.body);
      assert.equal(target, 'es');
      const translations = { Queue: 'Cola', Favorites: 'Favoritos', Mute: 'Silenciar', Unmute: 'Activar sonido' };
      return { json: async () => ({ success: true, translations: texts.map(key => translations[key] || key) }) };
    }
  });
  vm.runInContext(lyrics.slice(lyrics.indexOf('  var BUILTIN_UI_DICT ='), lyrics.indexOf('  var REVERSE_TO_EN =')), context);
  const i18nStart = utils.indexOf('  function getAutoI18nSelectorStr(');
  const i18nEnd = utils.indexOf('  window.BUILTIN_UI_DICT =', i18nStart);
  vm.runInContext(utils.slice(i18nStart, i18nEnd), context);
  vm.runInContext(utils.slice(utils.indexOf('  function t(str)'), utils.indexOf('  function tSet(')), context);
  vm.runInContext(ui.slice(ui.indexOf('  function syncVolumeMuteUI('), ui.indexOf('  function updateVolumeSliderFill(')), context);
  return { applyI18n: context.window.applyI18n, syncVolumeMuteUI: context.window.syncVolumeMuteUI, state, queue, mute, favorites, updateCopy };
}

test('update confirmation follows the player language', async () => {
  const { applyI18n, updateCopy } = setupLanguageTest();
  for (const [language, expected] of [
    ['en', ['Update ready', 'Install and restart']],
    ['ru', ['Обновление готово', 'Установить и перезапустить']],
    ['uk', ['Оновлення готове', 'Встановити й перезапустити']],
    ['en', ['Update ready', 'Install and restart']]
  ]) {
    await applyI18n(language);
    assert.deepEqual(updateCopy.map(node => node.textContent), expected, language);
  }
});

test('both update dialogs have an accessible title and focus Later', () => {
  for (const id of ['player-update', 'update-modal']) {
    const dialog = html.match(new RegExp(`<dialog[^>]+id="${id}"[^>]*>[\\s\\S]*?<\\/dialog>`))?.[0];
    assert.ok(dialog, id);
    const title = dialog.match(/aria-labelledby="([^"]+)"/)?.[1];
    assert.ok(title && dialog.includes(`id="${title}"`), id);
    assert.match(dialog, /<button[^>]+autofocus[^>]*>Later<\/button>/, id);
  }
});

test('the player tooltip follows interface language changes', async () => {
  const { applyI18n, queue } = setupLanguageTest();
  for (const [language, label] of [['en', 'Queue'], ['ru', 'Очередь'], ['uk', 'Черга'], ['es', 'Cola'], ['en', 'Queue']]) {
    await applyI18n(language);
    assert.equal(queue.label, label, language);
  }
});

test('the Favorites page uses the new name and follows interface language changes', async () => {
  const { applyI18n, favorites } = setupLanguageTest();
  for (const [language, title] of [['en', 'Favorites'], ['ru', 'Избранное'], ['uk', 'Обране'], ['es', 'Favoritos'], ['en', 'Favorites']]) {
    await applyI18n(language);
    assert.equal(favorites.textContent, title, language);
  }
});

test('both mute actions stay translated after changing language and volume state', async () => {
  const { applyI18n, syncVolumeMuteUI, state, mute } = setupLanguageTest();
  await applyI18n('es');
  assert.equal(mute.label, 'Silenciar');
  state.isMuted = true;
  syncVolumeMuteUI();
  assert.equal(mute.label, 'Activar sonido');
  await applyI18n('ru');
  assert.equal(mute.label, 'Включить звук');
  state.isMuted = false;
  syncVolumeMuteUI();
  assert.equal(mute.label, 'Выключить звук');
});

test('account badges use the Swayin name in tooltips and accessible labels', () => {
  const library = fs.readFileSync('src/renderer/modules/library.js', 'utf8');
  const start = library.indexOf('  function renderAccountBadgesUI()');
  const end = library.indexOf('  window.renderAccountBadgesUI =', start);
  const badges = new Map([
    ['account-hero-badges', {}],
    ['settings-nav-account-badges', {}]
  ]);
  const context = vm.createContext({
    getAccountBadges: () => ({ isOwner: true, isDonator: true }),
    document: { getElementById: id => badges.get(id) }
  });
  vm.runInContext(library.slice(start, end) + '\nrenderAccountBadgesUI();', context);

  for (const { innerHTML } of badges.values()) {
    const labels = Array.from(innerHTML.matchAll(/(?:data-tooltip|title|aria-label|alt)="([^"]+)"/g), match => match[1]);
    assert.deepEqual(labels, [
      'Swayin Owner', 'Swayin Owner', 'Swayin Owner', 'Swayin Owner',
      'Swayin Supporter', 'Swayin Supporter', 'Swayin Supporter', 'Swayin Supporter'
    ]);
  }
});
