// Run after electron-builder to inspect the distributable, including ignored files.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const {execFileSync} = require('node:child_process');
const asar = require('@electron/asar');
const pkg = require('../package.json');
const root = path.resolve('dist/win-unpacked');
const archive = path.join(root,'resources/app.asar');
const files = asar.listPackage(archive).map(file=>file.replaceAll('\\','/'));
for (const file of files) {
  if (file.startsWith('/node_modules/')) continue;
  assert.doesNotMatch(file, /\/(storage\.json.*|\.env.*|.*\.(?:pem|rfacc|log|db|enc)|yt-cookies\.txt)$/i);
}
for (const file of ['src/main/windows-updates.js','src/main/windows-mini.js','src/main/updater.js','src/main/main.js']) {
  assert.deepEqual(asar.extractFile(archive,path.normalize(file)),fs.readFileSync(file));
}
assert.ok(files.includes('/node_modules/tinyld/dist/tinyld.normal.browser.js'), 'Missing offline lyrics language detector');
for (const exe of ['Swayin Launcher.exe',pkg.build.win.executableName+'.exe']) {
  assert.ok(fs.statSync(path.join(root,exe)).size > 0);
}
execFileSync(path.join(root,pkg.build.win.executableName+'.exe'), [
  '-e', 'require(process.argv[1])', path.join(archive,'src/main/windows-mini.js')
], {env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},windowsHide:true,timeout:10000});
assert.deepEqual(fs.readFileSync(path.join(root,'resources/LICENSE')),fs.readFileSync('LICENSE'));
assert.ok(fs.statSync('dist/'+pkg.name+'-'+pkg.version+'-win-x64.exe').size > 0);
console.log('Windows installer, launcher, updater, license and data exclusions verified');
