const fs = require('node:fs');
const path = require('node:path');
const {selectRelease} = require('../src/main/windows-updates');

function manifest(release, beta) {
  // Apply the same version, filename, size and digest checks as the player.
  const baseline = beta ? '0.0.0' : '0.0.0-beta.1';
  const update = selectRelease(release, baseline, beta);
  if (!update) throw new Error('Invalid release for ' + (beta ? 'beta' : 'main'));
  const name = path.basename(update.url);
  return {
    tag_name: release.tag_name,
    prerelease: beta,
    published_at: release.published_at,
    body: release.body,
    html_url: 'https://github.com/TheWhadda/Swayin/releases/tag/' + release.tag_name,
    assets: [{name, size:update.size, digest:'sha256:' + update.hash}]
  };
}

function manifests(stable, releases) {
  const candidates = releases.filter(r => !r.draft && r.prerelease === true &&
    /^v\d+\.\d+\.\d+-beta\.[1-9]\d*$/.test(r.tag_name));
  candidates.sort((a,b) => b.tag_name.localeCompare(a.tag_name, 'en', {numeric:true}));
  if (!candidates.length) throw new Error('No published beta');
  return {main:manifest(stable, false), beta:manifest(candidates[0], true)};
}

if (require.main === module) {
  const [stable, pages, directory] = process.argv.slice(2);
  const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
  const channels = manifests(read(stable), read(pages).flat());
  for (const [channel,data] of Object.entries(channels)) {
    console.log(channel, data.tag_name);
    fs.writeFileSync(path.join(directory, channel+'.json'), JSON.stringify(data,null,2)+'\n');
  }
}

module.exports = {manifests};
