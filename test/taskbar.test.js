const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {EventEmitter} = require('node:events');

const src = fs.readFileSync('src/main/main.js','utf8');
function setup() {
  const buttons = [], flashes = [];
  const mainWindow = Object.assign(new EventEmitter(), {
    webContents:new EventEmitter(), isDestroyed:()=>false, isFocused:()=>false,
    setThumbarButtons(items){buttons.push(items[2].tooltip);return true;},
    flashFrame(value){flashes.push(value);}
  });
  const ctx = {mainWindow,process:{platform:'win32'},createThumbarIcon:()=>null};
  vm.runInNewContext(src.slice(src.indexOf('let lastThumbarPlaying'),src.indexOf('let mainLogCount')),ctx);
  ctx.bindTaskbarAttention(mainWindow);
  return {mainWindow,buttons,flashes,update:ctx.updateWindowsThumbar};
}

test('repeated playback notifications do not redraw Windows taskbar controls',()=>{
  const {buttons,update}=setup();
  for (const playing of [false,true,true,true,false,false]) update(playing);
  assert.deepEqual(buttons,['Play','Pause','Play']);
});

test('background media cancels taskbar attention without focusing Swayin',()=>{
  const {mainWindow,flashes}=setup();
  mainWindow.webContents.emit('media-started-playing');
  assert.deepEqual(flashes,[false]);
  mainWindow.isFocused=()=>true;
  mainWindow.webContents.emit('media-started-playing');
  assert.deepEqual(flashes,[false]);
});
