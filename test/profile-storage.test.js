const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('an aborted write is visible, retry persists the last edit in order', async () => {
  const source = fs.readFileSync('src/renderer/modules/storage-shim.js','utf8');
  const saved = new Map(), events = [];
  let failing = true;
  const db = {transaction() {
    const tx={objectStore(){return {put(value,key){if(!failing) saved.set(key,value)}}}};
    queueMicrotask(()=> failing ? tx.onabort() : tx.oncomplete());
    return tx;
  }};
  const ctx = {queueMicrotask, window:{handle:db,dispatchEvent:e=>events.push(e.type)}, CustomEvent:class {constructor(type){this.type=type}}};
  vm.runInNewContext(source.slice(0,source.indexOf('  function initStorageShim()'))+
    'db=window.handle; installLocalStorageProxy(); window.flush=flushIdbStorage;})();',ctx,{filename:'storage-shim.js'});
  ctx.window.localStorage.setItem('test','a');
  await ctx.window.flush();
  assert.ok(events.includes('swayin-storage-error'));
  ctx.window.localStorage.setItem('test','b');
  failing=false;
  await ctx.window.flush();
  assert.equal(saved.get('test'),'b');
  assert.ok(events.includes('swayin-storage-saved'));
});
