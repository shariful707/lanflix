import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { SettingsPatch } from '@lanflix/shared';
import type { Ctx } from '../../context.js';
import { HttpError, parse } from '../../utils/http.js';
import { cachePaths } from '../../config/paths.js';
import { cleanCache } from '../../utils/maintenance.js';
import { listenPort } from './dashboard.js';

export const settingsRoutes = (ctx: Ctx) => async (app: FastifyInstance) => {
  const view = () => ({
    ...ctx.settings.all,
    tmdbApiKey: ctx.settings.get('tmdbApiKey') ? '••••••••' + ctx.settings.get('tmdbApiKey').slice(-4) : '',
    tmdbConfigured: !!ctx.settings.get('tmdbApiKey'),
    nvenc: ctx.ffmpeg.nvenc,
    gpuName: ctx.ffmpeg.gpuName,
    runningPort: listenPort(ctx),
  });

  app.get('/settings', async () => view());

  app.patch('/settings', async (req) => {
    const b = parse(SettingsPatch, req.body);
    if (b.tmdbApiKey !== undefined && b.tmdbApiKey.startsWith('••••')) delete b.tmdbApiKey; // masked value echoed back
    if (b.cacheDir !== undefined) {
      const full = path.resolve(b.cacheDir);
      try {
        fs.mkdirSync(full, { recursive: true });
      } catch {
        throw new HttpError(400, 'Cannot create the cache folder');
      }
      b.cacheDir = full;
    }
    const before = ctx.settings.all;
    ctx.settings.patch(b);
    if (b.cacheDir && b.cacheDir !== before.cacheDir) ctx.cache = cachePaths(b.cacheDir);
    if (b.autoScan !== undefined && b.autoScan !== before.autoScan) ctx.watcher.refresh();
    return { ...view(), restartRequired: b.port !== undefined && b.port !== listenPort(ctx) };
  });

  app.post('/cache/clean', async () => cleanCache(ctx));
};
