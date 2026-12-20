import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const require = createRequire(import.meta.url);
const execFileAsync = promisify(execFile);

const electronPkg = require('electron/package.json');
const electronDir = path.dirname(require.resolve('electron/package.json'));
const binaryName =
  process.platform === 'win32'
    ? 'electron.exe'
    : process.platform === 'darwin'
      ? 'Electron.app/Contents/MacOS/Electron'
      : 'electron';
const binaryPath = path.join(electronDir, 'dist', binaryName);

try {
  await fs.access(binaryPath);
  process.exit(0);
} catch {
  console.log('Electron binary missing; extracting with tar.');
}

const { downloadArtifact } = require('@electron/get');
const zipPath = await downloadArtifact({
  version: electronPkg.version,
  artifactName: 'electron',
  platform: process.platform,
  arch: process.arch,
});

const distDir = path.join(electronDir, 'dist');
await fs.rm(distDir, { recursive: true, force: true });
await fs.mkdir(distDir, { recursive: true });
await execFileAsync('tar', ['-xf', zipPath, '-C', distDir]);
await fs.writeFile(path.join(electronDir, 'path.txt'), binaryName);
await fs.access(binaryPath);
console.log(`Extracted Electron ${electronPkg.version}`);
