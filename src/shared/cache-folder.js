'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DATA_DIR } = require('./platform');

const settings = path.join(DATA_DIR, 'audio-folder.json');
let active;

function selectFolder(pick) {
  let parent;
  try { parent = JSON.parse(fs.readFileSync(settings, 'utf8')).parent; } catch {}
  if (typeof parent === 'string' && path.isAbsolute(parent) && fs.existsSync(parent)) {
    try { return activate(parent); } catch { /* Reopen picker for a moved or read-only cache. */ }
  }
  const choice = pick();
  return choice ? activate(choice) : null;
}

function destination(parent) {
  return path.join(parent, 'Swayin-Cache');
}

function activate(parent) {
  if (!path.isAbsolute(parent)) throw Error('Выберите полный путь к папке.');
  const folder = destination(parent);
  const marker = path.join(folder, '.swayin');
  fs.mkdirSync(folder, {recursive:true});
  if (fs.lstatSync(folder).isSymbolicLink() ||
      (fs.readdirSync(folder).length && (!fs.existsSync(marker) ||
       !fs.lstatSync(marker).isFile() || fs.readFileSync(marker, 'utf8') !== 'Swayin'))) {
    throw Error('Папка Swayin-Cache уже занята. Выберите другое расположение.');
  }
  if (!fs.existsSync(marker)) fs.writeFileSync(marker, 'Swayin', {flag:'wx'});
  const probe = fs.mkdtempSync(path.join(folder, '.check-'));
  fs.rmdirSync(probe);
  fs.mkdirSync(DATA_DIR, {recursive:true});
  fs.writeFileSync(settings, JSON.stringify({parent}));
  active = folder;
  return folder;
}

function current() {
  if (!active) throw Error('Папка аудиокэша не выбрана');
  return active;
}
module.exports = {selectFolder, current, destination, activate};
