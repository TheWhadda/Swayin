const {execFileSync} = require('node:child_process');
const path = require('node:path');

exports.default = async context => {
  if (context.electronPlatformName !== 'win32') {
    return require('./mac-adhoc-sign').default(context);
  }
  const compiler = path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  const icon = await context.packager.getIconPath();
  if (!icon) throw new Error('Missing Windows launcher icon');
  execFileSync(compiler, [
    '/nologo', '/codepage:65001', '/target:winexe', '/optimize+', '/win32icon:' + icon,
    '/out:' + path.join(context.appOutDir, 'Swayin Launcher.exe'),
    path.join(__dirname, 'WindowsLauncher.cs')
  ], {stdio:'inherit', windowsHide:true});
};
