const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

for (const path of ['src/server/server.js','src/renderer/modules/library.js']) {
  test(path + ' keeps non-Latin artists distinct for ranking and skips', () => {
    const source = fs.readFileSync(path,'utf8');
    const normalize = vm.runInNewContext('(' + source.match(/function normalizeArtistName\(name\) \{.+?;\s*\}/s)[0] + ')');
    assert.equal(normalize('Кино Topic'), 'кино');
    assert.notEqual(normalize('Кино'), normalize('Земфира'));
  });
}
