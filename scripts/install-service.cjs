// Installs LANFlix as a Windows service (starts on boot) using node-windows.
// Run as administrator:  node scripts/install-service.cjs
const path = require('node:path');
const { execSync } = require('node:child_process');

if (process.platform !== 'win32') {
  console.error('The Windows service is only available on Windows. Use START.bat / `pnpm start` elsewhere.');
  process.exit(1);
}

const root = path.resolve(__dirname, '..');
const { Service } = require('node-windows');

function which(cmd) {
  try {
    return execSync(`where ${cmd}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().split(/\r?\n/)[0].trim() || null;
  } catch {
    return null;
  }
}

// The service runs as LocalSystem, whose PATH does not include per-user installs (e.g. winget's FFmpeg),
// so we pass the full FFmpeg paths in explicitly.
const ffmpeg = process.env.LANFLIX_FFMPEG || which('ffmpeg');
const ffprobe = process.env.LANFLIX_FFPROBE || which('ffprobe');
const env = [
  { name: 'NODE_ENV', value: 'production' },
  { name: 'LANFLIX_NO_QR', value: '1' },
  { name: 'LANFLIX_ROOT', value: root },
];
if (ffmpeg) env.push({ name: 'LANFLIX_FFMPEG', value: ffmpeg });
if (ffprobe) env.push({ name: 'LANFLIX_FFPROBE', value: ffprobe });
if (process.env.PORT) env.push({ name: 'PORT', value: process.env.PORT });

const svc = new Service({
  name: 'LANFlix',
  description: 'LANFlix home cinema server for your Wi-Fi (http://localhost:8080)',
  script: path.join(root, 'apps', 'server', 'dist', 'index.js'),
  workingDirectory: root,
  env,
  wait: 2,
  grow: 0.5,
  maxRestarts: 10,
  stopparentfirst: true,
});

svc.on('install', () => {
  console.log('LANFlix service installed. Starting it...');
  svc.start();
});
svc.on('start', () => {
  console.log('LANFlix service started.');
  process.exit(0);
});
svc.on('alreadyinstalled', () => {
  console.log('LANFlix service is already installed.');
  process.exit(0);
});
svc.on('invalidinstallation', () => {
  console.error('The service installation looks broken. Run scripts/uninstall-service.cjs, then try again.');
  process.exit(1);
});
svc.on('error', (e) => {
  console.error('Service error:', e);
  process.exit(1);
});
svc.install();
setTimeout(() => {
  console.log('Service installed (start may still be in progress).');
  process.exit(0);
}, 60000).unref();
