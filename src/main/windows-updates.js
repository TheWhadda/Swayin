const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {pipeline} = require('node:stream/promises');

const repo = 'TheWhadda/Swayin';
const maxBytes = 512 * 1024 * 1024;

function stableVersion(tag) {
  const match = /^v(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/.exec(tag);
  if (!match) return null;
  return match.slice(1).map(Number);
}

function betaVersion(tag) {
  const match = /^(v[0-9.]+)-beta\.([1-9]\d{0,9})$/.exec(tag);
  const base = match && stableVersion(match[1]);
  return base && [...base, Number(match[2])];
}

function newer(version, local) {
  const i = version.findIndex((v,index) => v !== local[index]);
  return i >= 0 && version[i] > local[i];
}

function isNewer(tag, installed, beta=false) {
  const parse = beta ? betaVersion : stableVersion;
  const version = parse(tag);
  if (!version) return false;
  const local = parse('v'+installed);
  // Switching channels can intentionally select a lower version.
  return local ? newer(version, local) : !!(beta ? stableVersion : betaVersion)('v'+installed);
}

function installerName(tag) {
  return 'swayin-' + tag.slice(1) + '-win-x64.exe';
}

function selectRelease(release, installed, beta=false) {
  if (release.draft || !!release.prerelease !== beta || !isNewer(release.tag_name, installed, beta)) return null;
  const number = release.tag_name.slice(1);
  const name = installerName(release.tag_name);
  const asset = release.assets?.find(item => item.name === name);
  if (!asset || !/^sha256:[a-f0-9]{64}$/.test(asset.digest) ||
      !Number.isSafeInteger(asset.size) || asset.size <= 0 || asset.size > maxBytes) {
    throw new Error('No verified Windows build');
  }
  return {version:number, hash:asset.digest.slice(7), size:asset.size,
    url:'https://github.com/' + repo + '/releases/download/v' + number + '/' + asset.name};
}

const releases = 'https://github.com/' + repo + '/releases';
const timeout = () => AbortSignal.timeout(15000);

async function fromWeb(request, installed) {
  const latest = await request(releases+'/latest', {redirect:'manual',signal:timeout()});
  const location = latest.headers.get('location');
  const tag = location?.split('/').pop();
  if (![301,302,307,308].includes(latest.status) ||
      location !== releases+'/tag/'+tag || !stableVersion(tag)) {
    throw new Error('Invalid release redirect');
  }
  if (!isNewer(tag, installed)) return null;

  const page = await request(releases+'/expanded_assets/'+tag, {redirect:'error',signal:timeout()});
  if (!page.ok) throw new Error('Release assets unavailable');
  // GitHub lists several files. Never borrow a checksum from another row.
  const rows = (await page.text()).split(/<li\b/i).map(item => item.split('</li>')[0]);
  const name = installerName(tag);
  const route = '/'+repo+'/releases/download/'+tag+'/'+name;
  const row = rows.find(item => item.includes('href="'+route+'"'));
  const digest = row?.match(/>\s*(sha256:[a-f0-9]{64})\s*<\//)?.[1];
  if (!digest) throw new Error('Missing installer checksum');

  // The size displayed on the page is rounded.
  const head = await request('https://github.com'+route, {method:'HEAD',signal:timeout()});
  if (!head.ok) throw new Error('Installer unavailable');
  const size = Number(head.headers.get('content-length'));
  return selectRelease({tag_name:tag,assets:[{name,digest,size}]},installed);
}

async function latestBeta(request, installed) {
  const response = await request('https://api.github.com/repos/'+repo+'/releases?per_page=100',
    {cache:'no-store',signal:timeout()});
  if (!response.ok) throw new Error('Beta feed unavailable');
  let latest;
  for (const release of await response.json()) {
    const version = betaVersion(release.tag_name);
    if (!release.draft && release.prerelease === true && version &&
        (!latest || newer(version, betaVersion(latest.tag_name)))) latest = release;
  }
  if (!latest) throw new Error('No beta published');
  return selectRelease(latest, installed, true);
}

async function latestRelease(request, installed) {
  let release;
  try {
    const response = await request(releases+'/latest/download/latest.json',
      {cache:'no-store',signal:timeout()});
    if (response.ok) release = await response.json();
  } catch {
    // Older releases may have no manifest or return an HTML error page.
  }
  if (typeof release?.tag_name !== 'string' || !stableVersion(release.tag_name)) {
    return fromWeb(request, installed);
  }
  return selectRelease(release, installed);
}

async function valid(file, update) {
  try {
    const stat = await fs.promises.lstat(file);
    if (!stat.isFile() || stat.size !== update.size) return false;
    const hash = crypto.createHash('sha256');
    for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
    return hash.digest('hex') === update.hash;
  } catch { return false; }
}

async function prepare(file, update, request) {
  if (await valid(file, update)) return;
  const response = await request(update.url, {signal:AbortSignal.timeout(600000)});
  if (!response.ok || !response.body) throw new Error('Download unavailable');
  await fs.promises.mkdir(path.dirname(file), {recursive:true});
  const partial = file + '.part';
  await fs.promises.rm(partial, {force:true});
  try {
    let count = 0;
    await pipeline(response.body, async function* limit(stream) {
      for await (const chunk of stream) {
        count += chunk.length;
        if (count > update.size) throw new Error('Oversized update');
        yield chunk;
      }
    }, fs.createWriteStream(partial, {flags:'wx'}));
    if (!await valid(partial, update)) throw new Error('Package integrity check failed');
    await fs.promises.rename(partial, file);
  } finally {
    await fs.promises.rm(partial, {force:true});
  }
}

function createChecks({app, getWindow, request, spawn, runtime}) {
  const channelFile = path.join(app.getPath('userData'), 'update-channel.txt');
  function getChannel() {
    try {
      return fs.readFileSync(channelFile, 'utf8') === 'beta' ? 'beta' : 'main';
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return betaVersion('v'+app.getVersion()) ? 'beta' : 'main';
    }
  }
  function setChannel(channel) {
    if (active || installing) throw new Error('Update in progress');
    if (!['main','beta'].includes(channel)) throw new Error('Invalid channel');
    fs.writeFileSync(channelFile, channel);
    postponed = null;
    return channel;
  }
  const launcher = path.join(path.dirname(runtime.execPath),'Swayin Launcher.exe');
  const file = path.join(runtime.env.LOCALAPPDATA,'Swayin','Updates','pending.exe');
  let active, postponed, installing = false;
  let waiting;
  async function check(manual) {
    if (installing) return 'installing';
    if (!fs.existsSync(path.join(path.dirname(launcher),'Uninstall Swayin.exe'))) return 'unpacked';
    const update = await (getChannel() === 'beta' ? latestBeta : latestRelease)(request, app.getVersion());
    if (!update) return 'current';
    if (!manual && postponed === update.version) return 'later';
    if (!fs.existsSync(launcher)) throw new Error('Missing launcher');
    await prepare(file, update, request);
    const win = getWindow();
    if (!win || win.isDestroyed()) return 'later';
    if (!win.isFocused()) {
      if (!waiting) {
        waiting = () => { waiting = null; run(false); };
        win.once('focus', waiting);
      }
      return 'later';
    }
    const confirmed = await win.webContents.executeJavaScript(
      `window.confirmPlayerUpdate(${JSON.stringify(update.version)})`
    );
    if (confirmed !== true) {
      postponed = update.version;
      return 'later';
    }
    if (!await valid(file, update)) throw new Error('Package changed');
    await new Promise((resolve,reject) => {
      const child = spawn(launcher,['--apply-update',String(runtime.pid),update.hash],
        {detached:true,windowsHide:true,stdio:'ignore'});
      child.once('error', reject);
      child.once('spawn', () => { child.unref(); resolve(); });
    });
    installing = true;
    app.quit();
    return 'installing';
  }
  function run(manual=false) {
    if (!active) active = check(manual).catch(error => {
      console.warn('[updates]',error.message);
      return 'error';
    }).finally(()=>{ active = null; });
    return active;
  }
  return {run, getChannel, setChannel};
}

module.exports = {createChecks, selectRelease};
