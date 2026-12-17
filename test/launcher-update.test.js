const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const {EventEmitter} = require('node:events');
const {createRequire} = require('node:module');

function setup(t, intercept, name = 'swayin-1.2.3-win-x64.exe') {
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'swayin-update-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const bytes = Buffer.from('fake installer, never executed');
  const hash = crypto.createHash('sha256').update(bytes).digest('hex');
  const asset = {name,size:bytes.length,digest:'sha256:'+hash};
  const release = {tag_name:'v1.2.3',assets:[asset],draft:false,prerelease:false};
  const events = [];
  const handlers = {};
  const win = new EventEmitter();
  win.webContents={
    executeJavaScript:async code=>vm.runInNewContext(code,{window:{
      confirmPlayerUpdate(version) {
        events.push('ask');
        assert.equal(version,win.expected || '1.2.3');
        return win.confirmInstall;
      }
    }})
  };
  win.isDestroyed=()=>false;
  win.isFocused=()=>true;
  const ipcMain={handle:(k,v)=>handlers[k]=v,removeHandler(){},removeAllListeners(){},on(){}};
  const app={isPackaged:true,getPath:()=>root,getVersion:()=>'1.0.0',setVersion(){},quit:()=>events.push('quit')};
  win.confirmInstall=false;
  const request = async url=>{
    if(url===manifest) return Response.json(release);
    assert.equal(url,'https://github.com/TheWhadda/Swayin/releases/download/v1.2.3/'+name);
    events.push('download');
    return new Response(bytes);
  };
  const spawn = (cmd,args)=>{
    events.push([path.basename(cmd),...args]);
    const child=new EventEmitter();
    child.unref=()=>{};
    queueMicrotask(()=>child.emit('spawn'));
    return child;
  };
  const file=require.resolve('../src/main/updater');
  const local=createRequire(file);
  const module={exports:{}};
  const timers=[];
  fs.writeFileSync(path.join(root,'Swayin Launcher.exe'),'');
  fs.writeFileSync(path.join(root,'Uninstall Swayin.exe'),'');
  vm.runInNewContext(fs.readFileSync(file,'utf8'),{
    module,process:{platform:'win32',arch:'x64',env:{LOCALAPPDATA:root},execPath:path.join(root,'Swayin.exe'),pid:9876},
    __dirname:path.dirname(file),console,AbortSignal,fetch:intercept ? (url,opts)=>intercept(url,opts,()=>request(url)) : request,
    setTimeout:fn=>timers.push(fn),setInterval:()=>({unref(){}}),
    require:id=>({'../../package.json':{version:'1.0.0'},electron:{app,ipcMain},child_process:{spawn}}[id]||local(id))
  });
  module.exports.initUpdater(()=>win);
  return {handlers,app,root,events,asset,release,win,hash,manual:()=>handlers['update-check'](),auto:()=>timers[0]()};
}

test('Windows prepares the package before asking, Later keeps playback and reuses the download',async t=>{
  const f=setup(t);
  await f.auto();
  assert.deepEqual(f.events,['download','ask']);
  f.win.confirmInstall=true;
  await f.manual();
  assert.deepEqual(f.events,['download','ask','ask',['Swayin Launcher.exe','--apply-update','9876',f.hash],'quit']);
});

test('inactive Swayin waits for focus and concurrent checks share one download',async t=>{
  const f=setup(t);
  f.win.isFocused=()=>false;
  await Promise.all([f.auto(),f.auto()]);
  assert.deepEqual(f.events,['download']);
  f.win.isFocused=()=>true;
  f.win.emit('focus');
  await f.manual();
  assert.deepEqual(f.events,['download','ask']);
});

test('older, equal and preview builds cannot trigger downloads',async t=>{
  const f=setup(t);
  f.app.getVersion=()=>'1.0.2';
  for(const tag of ['v1.0.1','v1.0.2','v2.0.0-beta','v01.2.3','v1.2.3/other']) {
    f.release.tag_name=tag;
    await f.auto();
  }
  f.release.tag_name='v1.2.3';
  f.release.prerelease=true;
  await f.auto();
  assert.deepEqual(f.events,[]);
});

test('wrong checksum, incorrect length or missing digest never reach consent',async t=>{
  const f=setup(t);
  f.asset.digest='';
  await f.auto();
  assert.deepEqual(f.events,[]);
  f.asset.digest='sha256:'+'0'.repeat(64);
  await f.auto();
  f.asset.size--;
  await f.auto();
  assert.deepEqual(f.events,['download','download']);
});

test('unpacked builds cannot update another installation',async t=>{
  const f=setup(t);
  fs.rmSync(path.join(f.root,'Uninstall Swayin.exe'),{force:true});
  await f.auto();
  assert.deepEqual(f.events,[]);
});

const releases = 'https://github.com/TheWhadda/Swayin/releases';
const manifest = 'https://thewhadda.github.io/Swayin/main.json';
const betaManifest = 'https://thewhadda.github.io/Swayin/beta.json';

test('automatic and manual checks use only the static manifest and pinned installer',async t=>{
  const urls=[];
  const f=setup(t,(url,opts,original)=>{urls.push(url); return original();});
  f.asset.url='https://invalid.example/file';
  await f.auto();
  await f.manual();
  assert.deepEqual(urls,[manifest,releases+'/download/v1.2.3/'+f.asset.name,manifest]);
});

function webFallback(t, metadata, name) {
  const page = {tag: 'v1.2.3', calls: 0};
  const f = setup(t, async (url, options, original) => {
    if (url === manifest) {
      page.calls++;
      return metadata(page.calls, original);
    }
    if (url === releases+'/latest' && options.redirect === 'manual')
      return Response.redirect(releases+'/tag/'+page.tag, 302);
    if (url === releases+'/expanded_assets/v1.2.3')
      return new Response(`<li><a href="/TheWhadda/Swayin/releases/download/v1.2.3/${f.asset.name}">file</a>
        <span class="Truncate-text">${f.asset.digest}</span></li>
        <li><span>sha256:${f.hash}</span></li>`);
    if (url === releases+'/download/v1.2.3/'+f.asset.name && options.method === 'HEAD')
      return new Response(null,{headers:{'content-length':String(f.asset.size)}});
    return original();
  }, name);
  return {...f,page};
}

test('unrelated installers cannot trigger an update', async t => {
  const fixture = setup(t, undefined, 'other-1.2.3-win-x64.exe');
  assert.equal(await fixture.auto(), 'error');
  assert.deepEqual(fixture.events, []);
});

test('the updater prefers Swayin when both installer names are published', async t => {
  const f = setup(t);
  f.release.assets.unshift({...f.asset, name:'other-1.2.3-win-x64.exe', digest:''});
  assert.equal(await f.auto(), 'later');
  assert.deepEqual(f.events, ['download', 'ask']);
});

test('missing manifest uses the release page and still verifies the specific installer',async t=>{
  const f=webFallback(t,()=>new Response(null,{status:404}));
  assert.equal(await f.auto(),'later');
  assert.deepEqual(f.events,['download','ask']);
});

test('web fallback rejects preview tags, unrelated digests, wrong hashes and sizes',async t=>{
  const f=webFallback(t,()=>{throw new Error('manifest offline')});
  f.page.tag='v1.2.3-beta';
  assert.equal(await f.auto(),'error');
  f.page.tag='v1.2.3';
  f.asset.digest='';
  assert.equal(await f.auto(),'error');
  assert.deepEqual(f.events,[]);
  f.asset.digest='sha256:'+'0'.repeat(64);
  assert.equal(await f.auto(),'error');
  f.asset.digest='sha256:'+f.hash;
  f.asset.size--;
  assert.equal(await f.auto(),'error');
  assert.deepEqual(f.events,['download','download']);
});

test('truncated manifest JSON falls back without accepting incomplete metadata',async t=>{
  const f=webFallback(t,()=>new Response('{"tag_name":'));
  assert.equal(await f.auto(),'later');
  assert.deepEqual(f.events,['download','ask']);
});

test('beta persists, uses only published beta assets and allows return to main',async t=>{
  const bytes=Buffer.from('beta installer fixture');
  const digest='sha256:'+crypto.createHash('sha256').update(bytes).digest('hex');
  const version='1.3.0-beta.12';
  const name='swayin-'+version+'-win-x64.exe';
  const f=setup(t,async (url,opts,original)=>{
    if(url===betaManifest) {
      const beta={tag_name:'v'+version,prerelease:true,draft:false,assets:[{name,digest,size:bytes.length}]};
      return Response.json(beta);
    }
    if(url===releases+'/download/v'+version+'/'+name) {
      f.events.push('beta');
      return new Response(bytes);
    }
    return original();
  });
  const get=f.handlers['get-update-channel'];
  const set=value=>f.handlers['set-update-channel'](null,value);
  assert.equal(get(),'main');
  assert.throws(()=>set('dev'));
  set('beta');
  assert.equal(get(),'beta');
  f.win.expected=version;
  const check=f.auto();
  assert.throws(()=>set('main'));
  assert.equal(await check,'later');
  assert.deepEqual(f.events,['beta','ask']);
  const pending=path.join(f.root,'Swayin','Updates','pending.exe');
  assert.deepEqual(fs.readFileSync(pending),bytes);
  f.app.getVersion=()=>version;
  assert.equal((await f.manual()).status,'current');
  assert.equal((await f.handlers['update-check'](null,'reinstall')).status,'later');
  assert.deepEqual(f.events,['beta','ask','ask']);
  set('main');
  f.win.expected='1.2.3';
  assert.equal((await f.manual()).status,'later');
  assert.deepEqual(f.events,['beta','ask','ask','download','ask']);
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(pending)).digest('hex'),f.hash);
});

test('explicit reinstall verifies the current build and waits for confirmation',async t=>{
  const f=setup(t);
  f.app.getVersion=()=>'1.2.3';
  const reinstall=()=>f.handlers['update-check'](null,'reinstall');
  assert.equal((await f.manual()).status,'current');
  assert.equal((await reinstall()).status,'later');
  assert.deepEqual(f.events,['download','ask']);
  f.win.confirmInstall=true;
  assert.equal((await reinstall()).status,'installing');
  assert.deepEqual(f.events.at(-2),['Swayin Launcher.exe','--apply-update','9876',f.hash]);
  assert.equal(f.events.at(-1),'quit');
});

test('broken beta manifests never fall through to main or the API',async t=>{
  const urls=[];
  let response;
  const f=setup(t,async url=>{urls.push(url);return response;});
  f.handlers['set-update-channel'](null,'beta');
  for(response of [new Response(null,{status:404}),new Response('{'),Response.json(f.release),
    Response.json({...f.release,tag_name:'v1.3.0-beta.1',prerelease:true,assets:[]})]) {
    assert.equal((await f.manual()).status,'error');
  }
  assert.deepEqual(urls,Array(4).fill(betaManifest));
  assert.deepEqual(f.events,[]);
});

test('all Swayin update paths avoid GitHub API calls',()=>{
  for(const file of ['src/main/windows-updates.js','src/main/updater.js','src/renderer/modules/utils.js']) {
    const source=fs.readFileSync(file,'utf8');
    assert.equal(source.includes('api.github.com'),false,file);
    assert.ok(source.includes('https://thewhadda.github.io/Swayin/'),file);
  }
});
