const {app, dialog} = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = fs.mkdtempSync(path.join(app.getPath('temp'), 'swayin-setup-'));
app.commandLine.appendSwitch('mute-audio');
app.setPath('appData', root);
if (process.platform === 'win32') app.setPath('desktop',root);
process.env.SWAYIN_DATA_DIR = process.env.LOCALAPPDATA = root;
const recovery = process.argv.includes('--recovery');
const failure = process.argv.includes('--failure');
if (failure) {
  dialog.showErrorBox = (_,message) => {
    assert.match(message,/restart|перезапуст/i);
    console.log('Setup failure reported');
  };
  process.on('unhandledRejection', error => { console.error('Unhandled startup failure',error); app.exit(1); });
}
const upgrade = process.argv.includes('--upgrade');
if (recovery || upgrade) {
  fs.writeFileSync(path.join(root,'.swayintutorial'),'1.0.0');
  fs.writeFileSync(path.join(root,'audio-folder.json'),JSON.stringify({parent:upgrade ? root : path.join(root,'missing')}));
}
require('../src/shared/platform').writeStartupConfig({discordRpc:false});
const discord = require('../src/main/discord');
discord.initRPC = discord.setEnabled = () => {};
const folder = path.join(root,'Swayin-Cache');
let picks = 0;
dialog.showOpenDialogSync = () => ++picks === 1 ? undefined : [root];
setTimeout(() => { console.error('setup timeout'); app.exit(1); },20000).unref();
app.on('browser-window-created', (_,win) => {
  win.webContents.setAudioMuted(true);
  win.webContents.on('did-finish-load',async () => {
    try {
      const file = path.basename(win.webContents.getURL());
      if (picks || upgrade) {
        if (upgrade) assert.equal(picks,0);
        assert.equal(file,recovery || upgrade ? 'index.html' : 'welcome.html');
        assert.equal(require('../src/shared/cache-folder').current(),folder);
        console.log('Setup passed');
        return app.exit(0);
      }
      const run = script => win.webContents.executeJavaScript(script);
      assert.ok(await run("document.querySelector('#chooseCache')?.offsetWidth > 0"));
      assert.ok(await run("document.querySelector('#continueSetup').disabled"));
      await run("document.querySelector('#chooseCache').click()");
      const wait = async predicate => {
        for(let i=0;i<100;i++) {
          if(await run(predicate)) return;
          await new Promise(resolve=>setTimeout(resolve,30));
        }
        assert.fail(predicate);
      };
      await wait("!document.querySelector('#chooseCache').disabled");
      assert.equal(picks,1);
      assert.ok(!fs.existsSync(folder));
      assert.ok(!require.cache[require.resolve('../src/server/server')]);
      assert.ok(await run("document.querySelector('#continueSetup').disabled"));
      await run("document.querySelector('#chooseCache').click()");
      await wait("!document.querySelector('#continueSetup').disabled");
      assert.equal(await run("document.querySelector('#cachePath').textContent"),folder);
      assert.ok(!fs.existsSync(folder));
      if (failure) {
        const id = require.resolve('../src/server/server');
        require.cache[id] = {loaded:true, exports:{startServer:async()=>{throw Error('listen failed');}}};
      }
      await run("document.querySelector('#continueSetup').click()");
    } catch(error) { console.error(error); app.exit(1); }
  });
});
app.on('before-quit',()=>{ if (picks===1) { console.error('Picker opened before setup'); app.exit(1); } });
require('../src/main/main');
