const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const ui = fs.readFileSync('src/renderer/modules/ui.js', 'utf8');
const output = (deviceId, groupId = deviceId) => ({ kind: 'audiooutput', deviceId, groupId });
const phones = output('phones');
const monitor = output('monitor');
const initial = [output('default', 'phones'), phones, monitor];

async function player(selected, devices = initial) {
  let onChange;
  let pauses = 0;
  const mediaDevices = {
    enumerateDevices: async () => devices,
    addEventListener(name, callback) {
      if (name === 'devicechange') onChange = callback;
    }
  };
  const ctx = {
    navigator: {mediaDevices}, state: {isPlaying: true}, el: {}, window: {},
    document: {getElementById: () => null},
    localStorage: {getItem: () => selected, setItem() {}}
  };
  ctx.pauseSmooth = () => { pauses++; };
  vm.runInNewContext(ui.slice(ui.indexOf('var knownAudioOutput'), ui.indexOf('function isTextInput')), ctx);
  await new Promise(resolve => setImmediate(resolve));
  return async next => {
    devices = next;
    await onChange();
    return pauses;
  };
}

for (const selected of ['phones', 'default']) {
  test(selected + ' keeps playing when only an unused monitor goes away', async () => {
    const change = await player(selected);
    assert.equal(await change([output('default','phones'), phones]), 0);
  });

  test(selected + ' pauses once when headphones disappear even with a replacement', async () => {
    const change = await player(selected);
    const next = [output('default','monitor'), monitor, output('usb')];
    assert.equal(await change(next), 1);
    assert.equal(await change(next), 1);
  });
}

test('changing the default without disconnecting the old output does not pause', async () => {
  const change = await player('default');
  assert.equal(await change([output('default','monitor'), phones, monitor]), 0);
  assert.equal(await change([output('default','monitor'), monitor]), 0);
});

test('missing group information does not turn a device count change into a pause', async () => {
  const change = await player('default', [output('default',''), phones, monitor]);
  assert.equal(await change([output('default',''), phones]), 0);
  assert.equal(await change([]), 1);
});

test('an already missing saved output does not trigger a new pause', async () => {
  const change = await player('old-device');
  assert.equal(await change(initial), 0);
});

test('a late enumeration cannot undo a more recent connected snapshot', async () => {
  const change = await player('phones');
  let finish;
  const late = change(new Promise(resolve => { finish = resolve; }));
  assert.equal(await change(initial), 0);
  finish([output('default','monitor'), monitor]);
  assert.equal(await late, 0);
});
