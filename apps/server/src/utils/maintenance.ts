import fs from 'node:fs';
import path from 'node:path';
import type { Ctx } from '../context.js';
import { dirSize, rmrf } from './fs.js';

/** Delete stale transcode folders and enforce the cache size limit (LRU by mtime). */
export function cleanCache(ctx: Ctx, opts: { startup?: boolean } = {}) {
  const active = ctx.streams.activeDirs();
  // 1. stale transcodes (everything on startup — no session survives a restart)
  for (const name of safeList(ctx.cache.transcodes)) {
    const p = path.join(ctx.cache.transcodes, name);
    if (opts.startup || !active.has(p)) rmrf(p);
  }

  // 2. size limit over sprites + extracted subs (rebuildable) — optimized copies are kept unless over limit
  const limit = ctx.settings.get('cacheLimitGB') * 1024 ** 3;
  let total = dirSize(ctx.cache.root);
  if (total <= limit) return { total, limit };

  const items: { p: string; mtime: number; size: number; spriteId?: number; optimizedId?: number }[] = [];
  for (const n of safeList(ctx.cache.subs)) {
    const p = path.join(ctx.cache.subs, n);
    items.push({ p, mtime: mtimeOf(p), size: dirSize(p) || sizeOf(p) });
  }
  for (const n of safeList(ctx.cache.sprites)) {
    const p = path.join(ctx.cache.sprites, n);
    items.push({ p, mtime: mtimeOf(p), size: dirSize(p), spriteId: Number(n) || undefined });
  }
  for (const n of safeList(ctx.cache.optimized)) {
    const p = path.join(ctx.cache.optimized, n);
    items.push({ p, mtime: mtimeOf(p) + 1e13, size: sizeOf(p), optimizedId: Number(n.split('.')[0]) || undefined }); // evicted last
  }
  items.sort((a, b) => a.mtime - b.mtime);
  for (const it of items) {
    if (total <= limit) break;
    rmrf(it.p);
    total -= it.size;
    if (it.spriteId) ctx.db.prepare('UPDATE movies SET sprite_ready = 0 WHERE id = ?').run(it.spriteId);
    if (it.optimizedId) ctx.db.prepare('UPDATE movies SET optimized_path = NULL WHERE id = ?').run(it.optimizedId);
  }
  return { total, limit };
}

function safeList(d: string) {
  try {
    return fs.readdirSync(d);
  } catch {
    return [];
  }
}
function mtimeOf(p: string) {
  try {
    return fs.statSync(p).mtimeMs;
  } catch {
    return 0;
  }
}
function sizeOf(p: string) {
  try {
    return fs.statSync(p).size;
  } catch {
    return 0;
  }
}

export function startMaintenance(ctx: Ctx) {
  try {
    cleanCache(ctx, { startup: true });
  } catch (e) {
    ctx.log.warn({ err: e }, 'startup cache cleanup failed');
  }
  const t = setInterval(() => {
    try {
      cleanCache(ctx);
    } catch (e) {
      ctx.log.warn({ err: e }, 'hourly cache cleanup failed');
    }
  }, 3600_000);
  t.unref();
}
