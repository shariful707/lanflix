// Removes the LANFlix Windows service. Run as administrator:  node scripts/uninstall-service.cjs
const path = require('node:path');
if (process.platform !== 'win32') process.exit(0);
const { Service } = require('node-windows');
const root = path.resolve(__dirname, '..');
const svc = new Service({ name: 'LANFlix', script: path.join(root, 'apps', 'server', 'dist', 'index.js') });
svc.on('uninstall', () => {
  console.log('LANFlix service removed.');
  process.exit(0);
});
svc.on('alreadyuninstalled', () => {
  console.log('LANFlix service was not installed.');
  process.exit(0);
});
svc.on('error', (e) => {
  console.error('Service error:', e);
  process.exit(1);
});
svc.uninstall();
setTimeout(() => process.exit(0), 30000).unref();
