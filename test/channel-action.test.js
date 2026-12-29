const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('src/renderer/modules/utils.js', 'utf8');
const init = source.slice(source.indexOf('    const btn = $(\'btn-check-updates\')'), source.indexOf('    let manualUpdateCheck'));

test('channel action follows the installed version and ignores stale lookups', async () => {
  const button = {dataset:{}, textContent:'Reinstall from channel', addEventListener() {}};
  let change, finish;
  const row = {
    querySelectorAll: () => [], querySelector: () => ({}),
    addEventListener(_, handler) { change = value => handler({target:{value}}); }
  };
  let tag = 'v1.0.2-beta.4';
  const flush = () => new Promise(resolve => setImmediate(resolve));
  vm.runInNewContext(init, {
    $: id => id === 'update-channel' ? row : button, t: key => key, AbortSignal,
    api: {getUpdateChannel: async () => 'beta', setUpdateChannel: async value => value,
      getAppVersion: async () => '1.0.2-beta.4'},
    IntersectionObserver: class {
      constructor(callback) { this.observe = () => callback([{isIntersecting:true}]); }
    },
    fetch: async () => ({ok:true, json: async () => ({tag_name:await tag})})
  });
  await flush();
  assert.equal(button.textContent, 'Reinstall');
  await change('main');
  await flush();
  assert.equal(button.textContent, 'Switch version');
  tag = 'v1.0.2-beta.5';
  await change('beta');
  await flush();
  assert.equal(button.textContent, 'Switch version');
  await change('main');
  tag = new Promise(resolve => { finish = resolve; });
  await change('beta');
  await flush();
  await change('main');
  finish('v1.0.2-beta.4');
  await flush();
  assert.equal(button.textContent, 'Switch version');
});
