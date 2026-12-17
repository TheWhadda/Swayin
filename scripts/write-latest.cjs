const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

async function writeManifest(directory) {
  const files = fs.readdirSync(directory).filter(name => /^swayin-.*-win-x64\.exe$/.test(name));
  const [name] = files;
  const match = /^swayin-(\d+\.\d+\.\d+(?:-beta\.[1-9]\d*)?)-win-x64\.exe$/.exec(name);
  if (files.length !== 1 || !match) throw new Error('Expected one Swayin installer');
  const hash = crypto.createHash('sha256');
  let size = 0;
  for await (const chunk of fs.createReadStream(path.join(directory,name))) {
    size += chunk.length;
    hash.update(chunk);
  }
  if (!size) throw new Error('Empty installer');
  const manifest = {
    tag_name:'v'+match[1],
    assets:[{name,size,digest:'sha256:'+hash.digest('hex')}]
  };
  fs.writeFileSync(path.join(directory,'latest.json'), JSON.stringify(manifest,null,2)+'\n');
}

writeManifest(process.argv[2]).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
