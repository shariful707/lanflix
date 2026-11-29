import pkg from '../package.json' with { type: 'json' };
import fs from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import type { Ctx } from './context.js';
import { resolvePaths, cachePaths } from './config/paths.js';
import { createLogger, silentLogger } from './config/logger.js';
import { openDb } from './db/index.js';
import { SettingsStore } from './config/settings.js';
import { Hub } from './ws/hub.js';
import { detectFfmpeg, type FfmpegInfo } from './media/ffmpeg.js';
import { JobQueue } from './utils/jobs.js';
import { Scanner } from './library/scanner.js';
import { StreamManager } from './media/hls.js';
import { LibraryWatcher } from './library/watcher.js';
import { HttpError } from './utils/http.js';
import { adminGuard } from './auth/admin.js';
import { publicRoutes } from './routes/public/index.js';
import { adminRoutes } from './routes/admin/index.js';
import { startMaintenance } from './utils/maintenance.js';
import { reclassifyLibrary } from './library/classify.js';
import { enrichMovie } from './library/metadata.js';

export const VERSION: string = pkg.version;

export interface BuildOptions {
  dataDir?: string;
  logger?: boolean;
  ffmpegInfo?: FfmpegInfo;
  /** start sweeper/watcher/cleanup timers (off in tests) */
  background?: boolean;
}

export async function buildApp(o: BuildOptions = {}): Promise<{ app: FastifyInstance; ctx: Ctx }> {
  const paths = resolvePaths(o.dataDir);
  const log = o.logger === false ? silentLogger() : createLogger(paths.logs);
  const db = openDb(paths.db);
  const settings = new SettingsStore(db, paths.defaultCache);
  const cache = cachePaths(settings.get('cacheDir'));
  const ffmpeg = o.ffmpegInfo ?? (await detectFfmpeg(paths.root));
  settings.setInternal('nvenc', ffmpeg.nvenc);
  settings.setInternal('gpuName', ffmpeg.gpuName);

  const ctx = {
    version: VERSION,
    paths,
    cache,
    db,
    settings,
    log,
    hub: new Hub(),
    ffmpeg,
    metaJobs: new JobQueue('meta', log),
    heavyJobs: new JobQueue('heavy', log),
  } as Ctx;
  ctx.scanner = new Scanner(ctx);
  ctx.streams = new StreamManager(ctx);
  ctx.watcher = new LibraryWatcher(ctx);

  const app: FastifyInstance = Fastify({
    loggerInstance: log as unknown as FastifyInstance['log'],
    // quiet per-request logs (HLS segments would flood them); newer Fastify 5.x moved this into LogController
    ...((Fastify as any).LogController
      ? { logController: new (Fastify as any).LogController({ disableRequestLogging: true }) }
      : { disableRequestLogging: true }),
    trustProxy: false,
    bodyLimit: 1024 * 1024,
  });

  await app.register(cookie, { secret: settings.getInternal('cookieSecret')! });
  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        mediaSrc: ["'self'", 'blob:'],
        fontSrc: ["'self'", 'data:'],
        connectSrc: ["'self'", 'ws:', 'wss:'],
        workerSrc: ["'self'", 'blob:'],
        frameSrc: ['https://www.youtube-nocookie.com'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'self'"],
        manifestSrc: ["'self'"],
      },
    },
    // plain-HTTP LAN app: these would break or only spam warnings
    strictTransportSecurity: false,
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: false,
    originAgentCluster: false,
  });
  await app.register(rateLimit, { global: false });
  await app.register(websocket);

  app.setErrorHandler((err: any, req, reply) => {
    if (err instanceof HttpError) return reply.code(err.statusCode).send({ error: err.code, message: err.message });
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ error: 'error', message: err.message });
    req.log.error({ err, url: req.url }, 'request failed');
    return reply.code(500).send({ error: 'internal', message: 'Something went wrong on the server.' });
  });

  // guests see a "Cinema is closed" screen when the host pauses the server
  app.addHook('onRequest', async (req, reply) => {
    const url = req.url;
    if (!url.startsWith('/api/') || url.startsWith('/api/admin') || url.startsWith('/api/server-info') || url.startsWith('/api/images/'))
      return;
    if (!settings.get('cinemaOpen'))
      return reply.code(503).send({ error: 'closed', message: 'The cinema is closed right now.' });
  });

  await app.register(publicRoutes(ctx), { prefix: '/api' });
  await app.register(
    async (admin) => {
      admin.addHook('onRequest', adminGuard(ctx));
      await admin.register(adminRoutes(ctx));
    },
    { prefix: '/api/admin' },
  );

  // ---- built web app (single port, single process)
  const hasWeb = fs.existsSync(path.join(paths.webDist, 'index.html'));
  if (hasWeb) {
    await app.register(fastifyStatic, {
      root: paths.webDist,
      wildcard: false,
      index: false,
      setHeaders(reply, file) {
        reply.header('Cache-Control', file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
    app.get('/*', async (req, reply) => {
      const rel = decodeURIComponent((req.params as { '*': string })['*'] || '');
      if (rel.startsWith('api/') || rel === 'api') return reply.code(404).send({ error: 'not_found', message: 'Not found' });
      const file = rel && path.resolve(paths.webDist, rel);
      if (file && file.startsWith(path.resolve(paths.webDist) + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile())
        return reply.sendFile(rel);
      return reply.header('Cache-Control', 'no-cache').sendFile('index.html');
    });
  }
  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api')) return reply.code(404).send({ error: 'not_found', message: 'Not found' });
    if (!hasWeb) return reply.code(404).type('text/plain').send('Web app not built. Run "pnpm build" (or use "pnpm dev" and open :5173).');
    return reply.sendFile('index.html');
  });

  app.addHook('onClose', async () => {
    ctx.streams.stopAll();
    ctx.watcher.close();
    ctx.metaJobs.stop();
    ctx.heavyJobs.stop();
    ctx.hub.closeAll();
    try {
      db.pragma('wal_checkpoint(TRUNCATE)');
      db.close();
    } catch {
      /* already closed */
    }
  });

  // re-run the file-name parser on rows that still use parsed titles (picks up parser fixes / TV episodes)
  try {
    const n = reclassifyLibrary(db);
    if (n) log.info({ rows: n }, 'library re-classified (titles / TV episodes)');
  } catch (e) {
    log.warn({ err: e }, 'reclassify failed');
  }

  if (o.background !== false) {
    // episodes from older scans have no episode still yet
    const needStill = db.prepare("SELECT id FROM movies WHERE media_type = 'episode' AND still_path IS NULL AND missing = 0").all() as { id: number }[];
    for (const { id } of needStill) ctx.metaJobs.add(`enrich:${id}`, () => enrichMovie(ctx, id));
    ctx.streams.startSweeper();
    ctx.watcher.refresh();
    startMaintenance(ctx);
  }

  return { app, ctx };
}
