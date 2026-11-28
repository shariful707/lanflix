import { buildApp } from './app.js';
import { lanAddresses } from './utils/net.js';
import { listenPort } from './routes/admin/dashboard.js';

async function main() {
  // `node dist/index.js --migrate` – apply DB migrations and exit (used by UPDATE.bat)
  if (process.argv.includes('--migrate')) {
    const { resolvePaths } = await import('./config/paths.js');
    const { openDb } = await import('./db/index.js');
    const db = openDb(resolvePaths().db);
    console.log(`Database is at schema version ${db.pragma('user_version', { simple: true })}`);
    db.close();
    return;
  }
  const { app, ctx } = await buildApp();
  const port = listenPort(ctx);
  // '::' is dual-stack on Windows: accepts IPv4 *and* IPv6, so "localhost" (which resolves to ::1 first) works too
  const host = process.env.HOST ?? '::';

  try {
    try {
      await app.listen({ port, host, ipv6Only: false });
    } catch (e: any) {
      if (process.env.HOST || !['EAFNOSUPPORT', 'EADDRNOTAVAIL'].includes(e?.code)) throw e;
      await app.listen({ port, host: '0.0.0.0' }); // no IPv6 stack on this PC
    }
  } catch (e: any) {
    ctx.log.fatal({ err: e }, e?.code === 'EADDRINUSE' ? `Port ${port} is already in use — is LANFlix already running?` : 'failed to start');
    process.exit(1);
  }

  try {
    // lets START.bat / the tray know which port to open
    const fs = await import('node:fs');
    const path = await import('node:path');
    fs.writeFileSync(path.join(ctx.paths.data, 'port.json'), JSON.stringify({ port }));
  } catch {
    /* non-fatal */
  }

  const urls = lanAddresses().map((a) => `http://${a.address}:${port}`);
  ctx.log.info(
    {
      ffmpeg: `${ctx.ffmpeg.source} (${ctx.ffmpeg.version ?? 'NOT FOUND'})`,
      gpu: ctx.ffmpeg.nvenc ? `NVENC ON (${ctx.ffmpeg.gpuName ?? 'NVIDIA'})` : 'OFF – using CPU (libx264)',
    },
    'media engine',
  );
  if (!ctx.ffmpeg.version) ctx.log.error('FFmpeg was not found. Install it (winget install Gyan.FFmpeg) and restart LANFlix.');
  console.log('\n  ✦ LANFlix is running');
  console.log(`    Admin (this PC):  http://localhost:${port}/admin`);
  for (const u of urls) console.log(`    Guests (Wi-Fi):   ${u}`);
  if (urls[0] && !process.env.LANFLIX_NO_QR) {
    try {
      const qr = (await import('qrcode-terminal')).default as { generate: (s: string, o: object, cb: (q: string) => void) => void };
      qr.generate(urls[0], { small: true }, (q) => console.log('\n' + q));
    } catch {
      /* optional */
    }
  }

  // optional mDNS: lanflix.local
  let bonjour: { unpublishAll: (cb?: () => void) => void; destroy: () => void } | null = null;
  try {
    const { Bonjour } = await import('bonjour-service');
    const b = new Bonjour();
    b.publish({ name: ctx.settings.get('serverName') || 'LANFlix', type: 'http', port, host: 'lanflix.local' });
    bonjour = b;
  } catch (e) {
    ctx.log.debug({ err: e }, 'mDNS unavailable');
  }

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    ctx.log.info({ signal }, 'shutting down — stopping streams and FFmpeg');
    const force = setTimeout(() => process.exit(0), 8000);
    force.unref();
    try {
      bonjour?.unpublishAll(() => bonjour?.destroy());
      await app.close(); // stops streams, kills ffmpeg, flushes DB (onClose hook)
    } catch (e) {
      ctx.log.error({ err: e }, 'error during shutdown');
    }
    process.exit(0);
  };
  for (const s of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP'] as const) process.on(s, () => void shutdown(s));
  // node-windows sends a message / closes stdin on service stop
  process.on('message', (m) => {
    if (m === 'shutdown') void shutdown('service');
  });
  process.on('uncaughtException', (e) => ctx.log.error({ err: e }, 'uncaught exception'));
  process.on('unhandledRejection', (e) => ctx.log.error({ err: e }, 'unhandled rejection'));
}

void main();
