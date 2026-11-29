import fs from 'node:fs';
import type { FastifyInstance } from 'fastify';
import QRCode from 'qrcode';
import si from 'systeminformation';
import type { Ctx } from '../../context.js';
import { lanAddresses } from '../../utils/net.js';
import { dirSize } from '../../utils/fs.js';
import { run } from '../../utils/proc.js';
import { notFound } from '../../utils/http.js';

export function listenPort(ctx: Ctx): number {
  return Number(process.env.PORT) || ctx.settings.get('port');
}

let cacheSizeMemo = { at: 0, bytes: 0 };
function cacheBytes(ctx: Ctx) {
  if (Date.now() - cacheSizeMemo.at > 15_000)
    cacheSizeMemo = { at: Date.now(), bytes: dirSize(ctx.cache.root) };
  return cacheSizeMemo.bytes;
}

async function gpuStats() {
  const r = await run(
    'nvidia-smi',
    [
      '--query-gpu=name,utilization.gpu,utilization.encoder,memory.used,memory.total,temperature.gpu',
      '--format=csv,noheader,nounits',
    ],
    { timeoutMs: 4000 },
  );
  if (r.code !== 0) return null;
  const [name, util, enc, used, total, temp] = r.stdout
    .split('\n')[0]
    .split(',')
    .map((s) => s.trim());
  const num = (s: string) => (Number.isFinite(Number(s)) ? Number(s) : null);
  return {
    name,
    utilization: num(util),
    encoder: num(enc),
    memoryUsedMB: num(used),
    memoryTotalMB: num(total),
    temperatureC: num(temp),
  };
}

export async function systemStats(ctx: Ctx) {
  const [load, mem, gpu] = await Promise.all([si.currentLoad(), si.mem(), gpuStats()]);
  let disk: { free: number; total: number } | null = null;
  try {
    const s = fs.statfsSync(ctx.cache.root);
    disk = { free: s.bavail * s.bsize, total: s.blocks * s.bsize };
  } catch {
    /* not supported */
  }
  return {
    cpu: Math.round(load.currentLoad),
    memory: { used: mem.active, total: mem.total },
    gpu,
    cache: { bytes: cacheBytes(ctx), limitBytes: ctx.settings.get('cacheLimitGB') * 1024 ** 3, disk },
    activeTranscodes: ctx.streams.activeTranscodes(),
  };
}

export const dashboardRoutes = (ctx: Ctx) => async (app: FastifyInstance) => {
  const { db } = ctx;
  const started = Date.now();

  // push stats to connected admin dashboards
  const timer = setInterval(async () => {
    if (ctx.hub.size === 0) return;
    try {
      ctx.hub.emit({ type: 'stats', data: await systemStats(ctx) });
    } catch {
      /* ignore */
    }
  }, 3000);
  timer.unref();
  app.addHook('onClose', async () => clearInterval(timer));

  app.get('/dashboard', async () => {
    const port = listenPort(ctx);
    const lan = await Promise.all(
      lanAddresses().map(async (a) => {
        const url = `http://${a.address}${port === 80 ? '' : `:${port}`}`;
        return { ...a, url, qr: await QRCode.toDataURL(url, { margin: 1, width: 320 }) };
      }),
    );
    const c = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
    return {
      serverName: ctx.settings.get('serverName'),
      version: ctx.version,
      uptimeSec: Math.round((Date.now() - started) / 1000),
      port,
      lan,
      // mDNS name published by index.ts; keeps working when the router hands out a new IP
      localUrl: `http://lanflix.local${port === 80 ? '' : `:${port}`}`,
      ffmpeg: {
        source: ctx.ffmpeg.source,
        version: ctx.ffmpeg.version,
        nvenc: ctx.ffmpeg.nvenc,
        gpuName: ctx.ffmpeg.gpuName,
      },
      hwAccel: ctx.settings.get('hwAccel'),
      cinemaOpen: ctx.settings.get('cinemaOpen'),
      counts: {
        movies: c('SELECT COUNT(*) n FROM movies'),
        published: c('SELECT COUNT(*) n FROM movies WHERE published = 1 AND missing = 0'),
        // only meaningful with a TMDB key; episodes count once per show
        unmatched: ctx.settings.get('tmdbApiKey')
          ? c(`SELECT (SELECT COUNT(*) FROM movies WHERE media_type <> 'episode' AND (tmdb_id IS NULL OR match_confidence < 0.6) AND missing = 0)
                    + (SELECT COUNT(DISTINCT series_key) FROM movies WHERE media_type = 'episode' AND series_tmdb_id IS NULL AND missing = 0) AS n`)
          : 0,
        shows: c("SELECT COUNT(DISTINCT series_key) n FROM movies WHERE media_type = 'episode'"),
        episodes: c("SELECT COUNT(*) n FROM movies WHERE media_type = 'episode'"),
        tmdbConfigured: !!ctx.settings.get('tmdbApiKey'),
        missing: c('SELECT COUNT(*) n FROM movies WHERE missing = 1'),
        hidden: c('SELECT COUNT(*) n FROM movies WHERE published = 0 AND missing = 0'),
        profiles: c('SELECT COUNT(*) n FROM profiles'),
        libraries: c('SELECT COUNT(*) n FROM libraries'),
      },
      streams: ctx.streams.list(),
      scans: ctx.hub.scanStates(),
      jobs: { meta: ctx.metaJobs.size, heavy: ctx.heavyJobs.size },
    };
  });

  app.get('/system-stats', async () => systemStats(ctx));

  app.get('/streams', async () => ctx.streams.list());
  app.delete('/streams/:sid', async (req) => {
    const { sid } = req.params as { sid: string };
    if (!ctx.streams.stop(sid, 'stopped by host')) throw notFound('Stream not found');
    return { ok: true };
  });

  app.get('/ws', { websocket: true }, (socket) => {
    ctx.hub.add(socket);
    socket.send(JSON.stringify({ type: 'streams', data: ctx.streams.list() }));
  });
};
