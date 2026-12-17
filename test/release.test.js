const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {execFileSync} = require('node:child_process');
const pkg = require('../package.json');

test('public package includes MIT and excludes legacy Last.fm credentials',()=>{
  assert.ok(pkg.build.extraResources.includes('LICENSE'));
  assert.ok(fs.readFileSync('LICENSE','utf8').includes('Copyright (c) 2026 rootscripts'));
  const server = fs.readFileSync('src/server/server.js','utf8');
  assert.equal(/DEFAULT_LFM_(?:KEY|SECRET)\s*=\s*['"][a-f0-9]{32}/i.test(server),false);
});

test('the published Swayin command shows its current usage', () => {
  const entryPoint = pkg.bin.swayin;
  assert.equal(fs.readFileSync(entryPoint, 'utf8').split(/\r?\n/, 1)[0], '#!/usr/bin/env node');
  assert.equal(execFileSync(process.execPath, [entryPoint], {encoding:'utf8'}).trim(), 'Usage: swayin lyrics');
});

test('release workflow publishes a manifest computed from the exact Windows installer', t=>{
  const path = require('node:path');
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'swayin-release-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const name = 'swayin-1.2.3-win-x64.exe';
  fs.writeFileSync(path.join(root,name),'abc');
  const workflow = fs.readFileSync('.github/workflows/release.yml','utf8');
  assert.match(workflow,/node scripts\/write-latest.cjs/);
  execFileSync(process.execPath,[require.resolve('../scripts/write-latest.cjs'),root]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root,'latest.json'),'utf8')),{
    tag_name:'v1.2.3',assets:[{name,size:3,digest:'sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'}]
  });
  assert.match(workflow,/dist\/latest\.json/);
  assert.match(workflow,/gh release create .*latest\.json/);
});

test('dev builds use a versioned beta installer and never replace Latest',t=>{
  const root=fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(),'beta-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.writeFileSync(root+'/swayin-1.0.3-beta.4-win-x64.exe','fixture');
  execFileSync(process.execPath,[require.resolve('../scripts/write-latest.cjs'),root]);
  assert.equal(JSON.parse(fs.readFileSync(root+'/latest.json')).tag_name,'v1.0.3-beta.4');
  const workflow=fs.readFileSync('.github/workflows/release.yml','utf8');
  assert.match(workflow,/refs\/heads\/dev/);
  assert.match(workflow,/--prerelease --latest=false/);
});

test('Pages includes stable Latest and highest published beta with pinned installer metadata',()=>{
  const workflow=fs.readFileSync('.github/workflows/release.yml','utf8');
  assert.match(workflow,/actions\/deploy-pages@/);
  const {manifests}=require('../scripts/pages-manifests.cjs');
  const release=(version,extra={})=>({
    tag_name:'v'+version,prerelease:version.includes('-beta.'),draft:false,
    assets:[{name:'swayin-'+version+'-win-x64.exe',size:42,digest:'sha256:'+'a'.repeat(64)}],
    ...extra
  });
  const stable=release('1.0.2');
  const beta=release('1.0.2-beta.10');
  const result=manifests(stable,[release('1.0.2-beta.11',{draft:true}),release('1.0.2-beta.9'),stable,beta]);
  assert.equal(result.main.tag_name,stable.tag_name);
  assert.equal(result.beta.tag_name,beta.tag_name);
  assert.equal(result.beta.prerelease,true);
  assert.deepEqual(result.beta.assets,beta.assets);
  assert.throws(()=>manifests(stable,[stable]));
  assert.throws(()=>manifests(beta,[beta]));
  beta.assets[0].digest='';
  assert.throws(()=>manifests(stable,[beta]));
});

test('Pages recovery needs no release metadata and cannot start a Windows build',()=>{
  const workflow=fs.readFileSync('.github/workflows/release.yml','utf8');
  assert.doesNotMatch(workflow,/required: true/);
  assert.match(workflow,/if: github.event_name == 'workflow_dispatch' && !inputs.pages_only/);
  assert.match(workflow,/Validate release metadata/);
});
