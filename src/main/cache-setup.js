const {app, BrowserWindow, ipcMain, dialog} = require('electron');
const path = require('node:path');
const cache = require('../shared/cache-folder');

function openSetup(saved, start) {
  const ru = app.getLocale().startsWith('ru');
  const win = new BrowserWindow({
    width:580, height:400, useContentSize:true, resizable:false,
    autoHideMenuBar:true, backgroundColor:'#181818',
    webPreferences:{preload:path.join(__dirname,'cache-preload.js'), sandbox:true, contextIsolation:true}
  });
  let parent = saved ? path.dirname(saved) : null;
  let starting = false;
  function showSetup() {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
  app.on('second-instance',showSetup);
  win.once('closed',()=>{
    ipcMain.removeHandler('cache-setup');
    app.off('second-instance',showSetup);
    if (!starting) app.quit();
  });
  ipcMain.handle('cache-setup',(event,action)=>{
    if (event.sender !== win.webContents || starting) return;
    if (action === 'pick') {
      const picked = dialog.showOpenDialogSync(win,{
        title:ru ? 'Папка для аудиокэша' : 'Audio cache folder',
        properties:['openDirectory','createDirectory']
      });
      if (picked?.length) parent = picked[0];
    }
    if (action === 'confirm' && parent) {
      try { cache.activate(parent); }
      catch {
        return {error:ru ? 'Не удалось создать кэш. Выберите другую папку.' : 'Cannot create the cache. Choose another folder.'};
      }
      starting = true;
      start(win);
      return {starting:true};
    }
    return {folder:parent && cache.destination(parent)};
  });
  win.loadFile(path.join(__dirname,'../renderer/cache-setup.html'),{query:{lang:ru?'ru':'en'}});
}
module.exports = {openSetup};
