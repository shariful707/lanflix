// Starts the LANFlix server and (if systray2 is installed) a system-tray icon with
// Open Admin / Copy guest link / Stop server. Used by START.bat.
// Without systray2 it simply runs the server in this window.
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const http = require('node:http');
const { spawn, execSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const port = Number(process.env.PORT) || readPort() || 8080;
const entry = path.join(root, 'apps', 'server', 'dist', 'index.js');

function readPort() {
  // the port setting lives in the DB; keep it simple and allow an override file
  try {
    return JSON.parse(fs.readFileSync(path.join(root, 'data', 'port.json'), 'utf8')).port;
  } catch {
    return null;
  }
}

function lanUrl() {
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    if (/virtual|vethernet|wsl|vmware|vbox|loopback/i.test(name)) continue;
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')) return `http://${a.address}:${port}`;
  }
  return `http://localhost:${port}`;
}

function alreadyRunning() {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/api/server-info', timeout: 1500 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

function open(url) {
  spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
}

(async () => {
  let server = null;
  if (await alreadyRunning()) {
    console.log(`LANFlix is already running on port ${port}.`);
  } else {
    server = spawn(process.execPath, [entry], { cwd: root, stdio: 'inherit', env: process.env });
    server.on('exit', (code) => {
      console.log(`LANFlix server exited (${code}).`);
      process.exit(code ?? 0);
    });
  }

  const stop = () => {
    if (server && server.exitCode === null) {
      // let the server shut down gracefully (it kills FFmpeg and flushes the DB)
      server.kill('SIGINT');
      setTimeout(() => {
        try {
          execSync(`taskkill /pid ${server.pid} /T /F`, { stdio: 'ignore' });
        } catch {}
        process.exit(0);
      }, 6000).unref();
    } else process.exit(0);
  };
  process.on('SIGINT', stop);

  let SysTray;
  try {
    SysTray = require('systray2').default;
  } catch {
    if (!server) process.exit(0);
    return; // no tray available – keep running the server in this window
  }
  const icoPath = path.join(root, 'apps', 'web', 'public', 'favicon.ico');
  const icon = fs.existsSync(icoPath) ? fs.readFileSync(icoPath).toString('base64') : '';
  const items = [
    { title: 'Open LANFlix', tooltip: 'Open the guest view', enabled: true },
    { title: 'Open Admin', tooltip: 'Open the admin panel', enabled: true },
    { title: 'Copy guest link', tooltip: 'Copy the Wi-Fi address for guests', enabled: true },
    SysTray.separator,
    { title: 'Stop server', tooltip: 'Stop LANFlix', enabled: true },
  ];
  const tray = new SysTray({ menu: { icon, title: '', tooltip: 'LANFlix', items }, copyDir: true });
  tray.onClick((action) => {
    const t = action.item.title;
    if (t === 'Open LANFlix') open(`http://localhost:${port}/`);
    else if (t === 'Open Admin') open(`http://localhost:${port}/admin`);
    else if (t === 'Copy guest link') {
      try {
        execSync('clip', { input: lanUrl() });
      } catch {}
    } else if (t === 'Stop server') {
      tray.kill(false);
      stop();
    }
  });
  await tray.ready().catch(() => undefined);
})();
