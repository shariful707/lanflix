// LANFlix tray icon.
//
//   node scripts/tray.cjs            START.bat: starts the server (unless it's already running) + tray icon
//   node scripts/tray.cjs --attach   login autostart: only the tray icon, for the server that's already
//                                    running as the Windows service. Never starts a second server.
//
// The tray shows who is watching and pops a Windows notification when someone starts.
// Only one tray icon runs at a time (named-pipe lock). Without systray2 it simply runs
// the server in this window.
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const http = require('node:http');
const { spawn, execSync, execFile } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const attach = process.argv.includes('--attach');
const port = Number(process.env.PORT) || readPort() || 8080;
const entry = path.join(root, 'apps', 'server', 'dist', 'index.js');
const APP_ID = 'LANFlix.Tray';
const POLL_MS = 4000;
const prefsFile = path.join(process.env.APPDATA || os.homedir(), 'LANFlix', 'tray.json');

function readPort() {
  // the port setting lives in the DB; keep it simple and allow an override file
  try {
    return JSON.parse(fs.readFileSync(path.join(root, 'data', 'port.json'), 'utf8')).port;
  } catch {
    return null;
  }
}

function loadPrefs() {
  try {
    return { notify: true, ...JSON.parse(fs.readFileSync(prefsFile, 'utf8')) };
  } catch {
    return { notify: true };
  }
}
function savePrefs(p) {
  try {
    fs.mkdirSync(path.dirname(prefsFile), { recursive: true });
    fs.writeFileSync(prefsFile, JSON.stringify(p));
  } catch {}
}

function lanUrl() {
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    if (/virtual|vethernet|wsl|vmware|vbox|loopback/i.test(name)) continue;
    for (const a of list || [])
      if (a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.'))
        return `http://${a.address}:${port}`;
  }
  return `http://localhost:${port}`;
}

function getJson(p) {
  return new Promise((resolve) => {
    const req = http.get(
      { host: '127.0.0.1', port, path: p, headers: { host: `localhost:${port}` }, timeout: 2500 },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c) => (body += c));
        res.on('end', () => {
          if (res.statusCode !== 200) return resolve(null);
          try {
            resolve(JSON.parse(body));
          } catch {
            resolve(null);
          }
        });
      },
    );
    req.on('error', () => resolve(null));
    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
  });
}
const alreadyRunning = async () => !!(await getJson('/api/server-info'));

function open(url) {
  spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
}

/** Only one tray per user session. Resolves false if another tray already holds the lock. */
function takeLock() {
  return new Promise((resolve) => {
    const user = (process.env.USERNAME || 'user').replace(/[^\w.-]/g, '_');
    const srv = net.createServer((s) => s.destroy());
    srv.once('error', () => resolve(false));
    srv.listen(`\\\\.\\pipe\\lanflix-tray-${user}`, () => resolve(true));
  });
}

// ---------------------------------------------------------------- Windows notifications
let appIdRegistered = false;
function registerAppId() {
  // lets toasts show "LANFlix" + our icon instead of "Windows PowerShell"
  if (appIdRegistered) return;
  appIdRegistered = true;
  const key = `HKCU\\Software\\Classes\\AppUserModelId\\${APP_ID}`;
  const icon = path.join(root, 'apps', 'web', 'public', 'icon-192.png');
  try {
    execSync(`reg add "${key}" /v DisplayName /t REG_SZ /d LANFlix /f`, { stdio: 'ignore' });
    if (fs.existsSync(icon))
      execSync(`reg add "${key}" /v IconUri /t REG_EXPAND_SZ /d "${icon}" /f`, { stdio: 'ignore' });
  } catch {}
}

const xmlEscape = (s) =>
  String(s).replace(
    /[<>&"']/g,
    (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c],
  );

function toast(title, body) {
  registerAppId();
  const xml = `<toast><visual><binding template="ToastGeneric"><text>${xmlEscape(title)}</text><text>${xmlEscape(body)}</text></binding></visual></toast>`;
  // the XML travels base64-encoded, so titles with quotes can't break out of the script
  const b64 = Buffer.from(xml, 'utf8').toString('base64');
  const ps = [
    '[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null',
    '[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null',
    '$x = New-Object Windows.Data.Xml.Dom.XmlDocument',
    `$x.LoadXml([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}')))`,
    `[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('${APP_ID}').Show((New-Object Windows.UI.Notifications.ToastNotification $x))`,
  ].join('; ');
  const encoded = Buffer.from(ps, 'utf16le').toString('base64');
  execFile(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
    { windowsHide: true },
    () => {},
  );
}

// ---------------------------------------------------------------- main
(async () => {
  if (process.argv.includes('--test-toast')) {
    toast('LANFlix notifications work', 'You will see this when someone starts watching.');
    return;
  }
  const haveLock = await takeLock();
  let server = null;
  const running = await alreadyRunning();

  if (attach) {
    if (!haveLock) process.exit(0); // a tray is already showing
  } else if (running) {
    console.log(`LANFlix is already running on port ${port}.`);
    if (!haveLock) process.exit(0);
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
  if (!haveLock) return; // another tray is already up; keep running the server only

  const prefs = loadPrefs();
  const icoPath = path.join(root, 'apps', 'web', 'public', 'favicon.ico');
  const icon = fs.existsSync(icoPath) ? fs.readFileSync(icoPath).toString('base64') : '';
  const T = {
    open: 'Open LANFlix',
    admin: 'Open Admin',
    copy: 'Copy guest link',
    notify: 'Notify me when someone starts watching',
    quit: server ? 'Stop server' : 'Hide tray icon',
  };

  let streams = [];
  let online = running || !!server;

  function buildMenu() {
    const watching = streams.length
      ? streams.map((s) => ({
          title: `▶ ${s.profileName} – ${s.movieTitle} (${s.device})`,
          tooltip: '',
          enabled: false,
        }))
      : [{ title: online ? 'Nobody is watching' : 'LANFlix is not running', tooltip: '', enabled: false }];
    const tooltip = !online
      ? 'LANFlix – not running'
      : streams.length
        ? `LANFlix – ${streams.length} watching`
        : 'LANFlix';
    return {
      icon,
      title: '',
      tooltip,
      items: [
        ...watching,
        SysTray.separator,
        { title: T.open, tooltip: 'Open the guest view', enabled: true },
        { title: T.admin, tooltip: 'Open the admin panel', enabled: true },
        { title: T.copy, tooltip: 'Copy the Wi-Fi address for guests', enabled: true },
        SysTray.separator,
        {
          title: T.notify,
          tooltip: 'Windows notification when a stream starts',
          checked: prefs.notify,
          enabled: true,
        },
        SysTray.separator,
        {
          title: T.quit,
          tooltip: server ? 'Stop LANFlix' : 'LANFlix keeps running in the background',
          enabled: true,
        },
      ],
    };
  }

  const tray = new SysTray({ menu: buildMenu(), copyDir: true });
  let lastMenu = JSON.stringify(buildMenu());
  const refreshMenu = () => {
    const m = buildMenu();
    const s = JSON.stringify(m);
    if (s === lastMenu) return;
    lastMenu = s;
    tray.sendAction({ type: 'update-menu', menu: m }).catch(() => undefined);
  };

  tray.onClick((action) => {
    const t = action.item.title;
    if (t === T.open) open(`http://localhost:${port}/`);
    else if (t === T.admin) open(`http://localhost:${port}/admin`);
    else if (t === T.copy) {
      try {
        execSync('clip', { input: lanUrl() });
      } catch {}
    } else if (t === T.notify) {
      prefs.notify = !prefs.notify;
      savePrefs(prefs);
      refreshMenu();
    } else if (t === T.quit) {
      tray.kill(false);
      stop();
    }
  });
  await tray.ready().catch(() => undefined);

  // ---- watch for new streams
  let known = null; // null until the first successful poll, so we don't notify for streams that were already running
  const poll = async () => {
    const r = await getJson('/api/local/now-watching');
    online = !!r || (await alreadyRunning());
    const list = (r && Array.isArray(r.streams) && r.streams) || [];
    if (r && known && prefs.notify) {
      for (const s of list) {
        if (!known.has(s.id)) toast(`${s.profileName} started watching`, `${s.movieTitle}\non ${s.device}`);
      }
    }
    if (r) known = new Set(list.map((s) => s.id));
    streams = list;
    refreshMenu();
  };
  await poll();
  setInterval(poll, POLL_MS);
})();
