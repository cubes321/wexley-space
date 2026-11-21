// Builds a shareable zip of the game: `npm run package`.
// Output: release/WexleySpace-<version>/ and release/WexleySpace-<version>.zip
//
// The game is a static website, but browsers will not run it from a file:// path, so the zip
// carries tiny local launchers (PowerShell on Windows, Python on macOS/Linux) beside it.

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const name = `WexleySpace-${pkg.version}`;
const releaseDir = join(root, 'release');
const outDir = join(releaseDir, name);
const zipPath = join(releaseDir, `${name}.zip`);
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';

console.log(`Building ${name} ...`);
// Relative asset paths, so the build also works when hosted in a sub-folder of a website.
execFileSync(npx, ['vite', 'build', '--base=./'], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });

rmSync(outDir, { recursive: true, force: true });
rmSync(zipPath, { force: true });
mkdirSync(outDir, { recursive: true });
cpSync(join(root, 'dist'), join(outDir, 'game'), { recursive: true });
for (const file of ['serve.ps1', 'Play on Windows.bat', 'play-mac-linux.sh']) {
  cpSync(join(here, file), join(outDir, file));
}
const readme = readFileSync(join(here, 'README.txt'), 'utf8')
  .replace('__VERSION__', pkg.version)
  .replace('__DATE__', new Date().toISOString().slice(0, 10));
// Windows line endings so the file reads properly in Notepad.
writeFileSync(join(outDir, 'README.txt'), readme.replace(/\r?\n/g, '\r\n'));
// The .bat must have CRLF line endings to run reliably.
const bat = join(outDir, 'Play on Windows.bat');
writeFileSync(bat, readFileSync(bat, 'utf8').replace(/\r?\n/g, '\r\n'));

if (process.platform === 'win32') {
  // Windows ships bsdtar as tar.exe; it writes zip entries with forward slashes. (PowerShell 5's
  // Compress-Archive writes backslashes, which unpack as flat, oddly named files on macOS/Linux.)
  // The full path matters: under Git Bash a GNU tar comes first on PATH and cannot write zips.
  const bsdtar = join(process.env.SystemRoot ?? 'C:\Windows', 'System32', 'tar.exe');
  execFileSync(bsdtar, ['-a', '-c', '-f', zipPath, name], { cwd: releaseDir, stdio: 'inherit' });
} else {
  execFileSync('zip', ['-r', '-q', zipPath, name], { cwd: releaseDir, stdio: 'inherit' });
}

if (!existsSync(zipPath)) throw new Error('Zip was not created');
console.log(`\nDone:\n  ${zipPath}\n  ${outDir}`);
