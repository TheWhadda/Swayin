const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path').win32;
const fs = require('node:fs');
const vm = require('node:vm');

function fixture(launcherInstalled) {
  const dir = 'C:\\Apps\\Swayin';
  const player = path.join(dir,'Swayin.exe');
  const launcher = path.join(dir,'Swayin Launcher.exe');
  const links = [];
  const shortcuts = new Map();
  const shell = {
    readShortcutLink(file) { return shortcuts.get(file); },
    writeShortcutLink(file,mode,options) {
      shortcuts.set(file,options);
      links.push(options);
      return true;
    }
  };
  const app = {isPackaged:true, getPath:key=>'C:\\'+key};
  const files = {mkdirSync(){}, existsSync:file=>shortcuts.has(file) || file==='C:\\desktop' || (launcherInstalled && file===launcher)};
  const module = {exports:{}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/main/launcher'),'utf8'), {
    module, process:{platform:'win32',execPath:player,env:{}},
    require:id=>({electron:{app,shell},path,fs:files}[id] || require(id))
  });
  return {api:module.exports,links,player,launcher};
}

test('Windows shortcuts and pinned window launch the same bootstrapper',()=>{
  const {api,links,launcher}=fixture(true);
  assert.equal(api.installLauncher().ok,true);
  assert.equal(links.length,2);
  for(const link of links){
    assert.equal(link.target,launcher);
    assert.equal(link.icon,launcher);
    assert.equal(link.appUserModelId,'io.github.thewhadda.swayin');
  }
  assert.equal(api.installLauncher().ok,true);
  assert.equal(links.length,2,'startup replaced existing shortcuts');
  let details;
  api.configureTaskbar({setAppDetails:value=>{details=value;}});
  assert.equal(details.relaunchDisplayName,'Swayin');
  assert.equal(details.appId,links[0].appUserModelId);
  assert.equal(details.relaunchCommand,'"'+launcher+'"');
});

test('legacy installation without bootstrapper keeps a working target',()=>{
  const {api,links,player}=fixture(false);
  assert.equal(api.installLauncher().ok,true);
  assert.equal(links[0].target,player);
});

function windowSession(windowStatePath, displays, initial=false) {
  const src=fs.readFileSync(require.resolve('../src/main/main'),'utf8');
  let maximized=initial, bounds=normal, pinned=false;
  const mainWindow={
    isDestroyed:()=>false, isMaximized:()=>maximized, isMinimized:()=>false,
    isVisible:()=>true, isFullScreen:()=>false, isAlwaysOnTop:()=>pinned,
    maximize(){maximized=true;}, unmaximize(){maximized=false;context.persistWindowState();},
    getNormalBounds:()=>maximized ? normal : bounds, getBounds:()=>bounds,
    setSize(width,height){bounds={...bounds,width,height};}, setBounds(value){bounds=value;},
    setMinimumSize(){},setBackgroundColor(){},
    // Electron places floating windows behind the taskbar, which can be unpinned.
    setAlwaysOnTop(enabled,level='floating'){
      pinned=enabled && ['pop-up-menu','screen-saver'].includes(level);
    }
  };
  const context={mainWindow,process:{platform:'win32'},isMiniWindow:false,TRANSPARENT_WINDOW:false,
    windowsMini: {
      unmaximizeInactive(win) {
        context.restoredWithoutActivation = true;
        win.unmaximize();
      },
      setMiniStyle(_win, mini, previousStyle) {
        if (!mini) assert.equal(previousStyle, 0x40000);
        context.miniShellStyle = mini;
        return 0x40000;
      },
    },
    fs,path:require('node:path'),windowStatePath,windowStateReady:true,windowStateSaveTimer:null,
    lastNormalBounds:normal,lastIsMaximized:initial,clearTimeout,setTimeout,
    screen:{getPrimaryDisplay:()=>displays[0],getAllDisplays:()=>displays,
      getDisplayMatching:b=>displays.find(d=>b.x+b.width/2>=d.workArea.x && b.x+b.width/2<d.workArea.x+d.workArea.width)||displays[0]},
    safeSend(){},syncWindowButtons(){}};
  for(const [start,end] of [
    ['function readWindowState','const IS_WAYLAND'],
    ['function captureNormalBounds','function isDiscordRpcConfiguredEnabled'],
    ['let preMiniLyricsH',"ipcMain.removeHandler('toggle-mini-window')"]
  ]) vm.runInNewContext(src.slice(src.indexOf(start),src.indexOf(end)),context);
  return context;
}

function windowProfile(t) {
  const dir=fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(),'swayin-window-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return require('node:path').join(dir,'window-state.json');
}

const primary={id:1,workArea:{x:0,y:0,width:1920,height:1040}};
const secondary={id:2,workArea:{x:-1280,y:40,width:1280,height:960}};
const normal={x:70,y:20,width:1000,height:700};

test('switching apps restores a maximized window without activation and hides mini from Alt+Tab', t => {
  const context = windowSession(windowProfile(t), [primary], true);
  context.enterMiniWindow(true, { preserveFocus: true });
  assert.equal(context.restoredWithoutActivation, true);
  assert.equal(context.miniShellStyle, true);
  assert.equal(context.mainWindow.isMaximized(), false);
  assert.equal(context.mainWindow.isAlwaysOnTop(), true);

  context.exitMiniWindow();
  assert.equal(context.miniShellStyle, false);
  assert.equal(context.mainWindow.isMaximized(), true);
});

test('mini and main windows retain independent bounds and maximized state',t=>{
  for (const initial of [true,false]) {
    const left={...secondary};
    const displays=[primary,left];
    const context=windowSession(windowProfile(t),displays,initial);
    const {mainWindow}=context;
    context.enterMiniWindow();
    assert.equal(mainWindow.isMaximized(),false);
    assert.equal(mainWindow.isAlwaysOnTop(),true,'Mini must stay above an unpinned Windows taskbar');
    assert.deepEqual({...mainWindow.getBounds()},{x:1544,y:960,width:360,height:64});
    mainWindow.setBounds({...mainWindow.getBounds(),x:1504,width:400}); // resize from the left edge
    context.exitMiniWindow();
    mainWindow.setBounds({...normal,x:-1210,y:80});
    context.enterMiniWindow(true);
    assert.deepEqual({...mainWindow.getBounds()},{x:-416,y:920,width:400,height:64});
    context.exitMiniWindow();
    mainWindow.setBounds(normal);
    context.enterMiniWindow();
    const moved={x:-800,y:750,width:410,height:64};
    mainWindow.setBounds(moved);
    context.exitMiniWindow();
    assert.equal(mainWindow.isAlwaysOnTop(),false);
    assert.deepEqual({...mainWindow.getBounds()},normal);
    assert.equal(mainWindow.isMaximized(),initial);
    context.enterMiniWindow(true);
    assert.deepEqual({...mainWindow.getBounds()},moved);
    context.exitMiniWindow();
    left.workArea={x:1920,y:0,width:800,height:720};
    context.enterMiniWindow();
    assert.deepEqual({...mainWindow.getBounds()},{x:2310,y:656,width:410,height:64});
    context.exitMiniWindow();
    displays.pop();
    context.enterMiniWindow(true);
    assert.deepEqual({...mainWindow.getBounds()},{x:1494,y:960,width:410,height:64});
    mainWindow.setBounds({...mainWindow.getBounds(),x:1504,width:400});
    context.exitMiniWindow();
    displays.push(left);
    context.enterMiniWindow();
    assert.deepEqual({...mainWindow.getBounds()},{x:2320,y:656,width:400,height:64});
  }
});

for (const quitInMini of [false,true]) {
  test('mini placement survives restart from '+(quitInMini?'mini':'main')+' mode',t=>{
    const file=windowProfile(t);
    const screens=[primary,secondary];
    const first=windowSession(file,screens,true);
    first.persistWindowState();
    first.enterMiniWindow();
    const moved={x:-904,y:225,width:475,height:98};
    first.mainWindow.setBounds(moved);
    if (!quitInMini) first.exitMiniWindow();
    first.persistWindowState();

    const next=windowSession(file,screens);
    assert.deepEqual({...next.readWindowState().bounds},normal);
    assert.equal(next.readWindowState().isMaximized,true);
    next.enterMiniWindow(true);
    assert.deepEqual({...next.mainWindow.getBounds()},moved);

    const unplugged=windowSession(file,[primary]);
    unplugged.enterMiniWindow();
    assert.deepEqual({...unplugged.mainWindow.getBounds()},{x:1429,y:926,width:475,height:98});
    unplugged.persistWindowState();
    const reconnected=windowSession(file,screens);
    reconnected.enterMiniWindow();
    assert.deepEqual({...reconnected.mainWindow.getBounds()},moved);
  });
}

test('current display remains usable when display enumeration is unavailable',t=>{
  const file=windowProfile(t);
  const screens=[{...primary,id:0}];
  const first=windowSession(file,screens);
  first.enterMiniWindow();
  const moved={x:128,y:144,width:470,height:96};
  first.mainWindow.setBounds(moved);
  first.persistWindowState();
  const next=windowSession(file,screens);
  next.screen.getAllDisplays=()=>[];
  next.enterMiniWindow();
  assert.deepEqual({...next.mainWindow.getBounds()},moved);
});

test('legacy and invalid mini placement data use safe defaults',t=>{
  const file=windowProfile(t);
  for (const mini of [undefined, {width:-1,height:0,position:{id:2,x:null,y:'bad'}}]) {
    fs.writeFileSync(file,JSON.stringify({...normal,mini}));
    const session=windowSession(file,[primary,secondary]);
    session.enterMiniWindow();
    assert.deepEqual({...session.mainWindow.getBounds()},{x:1544,y:960,width:360,height:64});
  }
});

test('a settled move survives restart without a clean exit',async t=>{
  const file=windowProfile(t);
  const screens=[primary,secondary];
  const first=windowSession(file,screens);
  first.enterMiniWindow();
  const moved={x:-720,y:390,width:510,height:80};
  first.mainWindow.setBounds(moved);
  first.schedulePersistWindowState(0);
  await new Promise(resolve=>setTimeout(resolve,10));
  const next=windowSession(file,screens);
  next.enterMiniWindow();
  assert.deepEqual({...next.mainWindow.getBounds()},moved);
});

test('a late UI subscription receives the current mini mode and subsequent changes',()=>{
  const ipcRenderer=new (require('node:events').EventEmitter)();
  let api;
  const contextBridge={exposeInMainWorld(name,value){if(name==='electronAPI')api=value;}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/main/preload'),'utf8'),{
    process:{argv:[]},require:()=>({contextBridge,ipcRenderer})
  });
  ipcRenderer.emit('mini-window-state',{},false);
  ipcRenderer.emit('mini-window-state',{},true);
  const modes=[];
  api.onMiniWindowState(mode=>modes.push(mode));
  ipcRenderer.emit('mini-window-state',{},false);
  assert.deepEqual(modes,[true,false]);
});
