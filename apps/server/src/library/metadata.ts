import fs from 'node:fs';
import path from 'node:path';
import type { Ctx } from '../context.js';
import { nowIso } from '../db/index.js';
import { getMovie, probeOf, type MovieRow } from './movies.js';
import { MATCH_THRESHOLD, Tmdb, mapDetails, mapTvDetails, pickBestMatch } from './tmdb.js';
import { grabFrame } from '../media/images.js';
import { generateSprites } from '../media/sprites.js';
import { buildOptimizeArgs } from '../media/transcoder.js';
import { probeFile } from '../media/probe.js';
import { run } from '../utils/proc.js';

export function tmdbClient(ctx: Ctx): Tmdb | null {
  const key = ctx.settings.get('tmdbApiKey');
  return key ? new Tmdb(key, ctx.settings.get('tmdbLanguage') || 'en-US') : null;
}

/** Fetch TMDB details for `tmdbId` and write them (plus cached images) to the movie row. */
export async function applyTmdb(ctx: Ctx, movieId: number, tmdbId: number, confidence = 1) {
  const tmdb = tmdbClient(ctx);
  if (!tmdb) throw new Error('No TMDB API key configured');
  const d = mapDetails(await tmdb.details(tmdbId), ctx.settings.get('tmdbLanguage') || 'en-US');
  const dir = ctx.paths.images;
  const [poster, backdrop, logo] = await Promise.all([
    d.poster ? tmdb.download(d.poster, 'w500', dir, `tmdb_${tmdbId}_poster`).catch(() => null) : null,
    d.backdrop ? tmdb.download(d.backdrop, 'w1280', dir, `tmdb_${tmdbId}_backdrop`).catch(() => null) : null,
    d.logo ? tmdb.download(d.logo, 'w500', dir, `tmdb_${tmdbId}_logo`).catch(() => null) : null,
  ]);
  const row = getMovie(ctx.db, movieId);
  ctx.db
    .prepare(
      `UPDATE movies SET title=?, original_title=?, year=?, overview=?, tagline=?, runtime_min=?, genres=?, cast_list=?,
       director=?, rating=?, maturity_rating=COALESCE(?, maturity_rating), tmdb_id=?, match_confidence=?,
       poster_path=COALESCE(?, poster_path), backdrop_path=COALESCE(?, backdrop_path), logo_path=?, trailer_url=?, updated_at=?,
       title_source='tmdb'
       WHERE id=?`,
    )
    .run(
      d.title, d.original_title, d.year, d.overview, d.tagline, d.runtime_min, JSON.stringify(d.genres), JSON.stringify(d.cast),
      d.director, d.rating, d.maturity_rating, tmdbId, confidence, poster, backdrop, logo ?? row?.logo_path ?? null,
      d.trailer_url, nowIso(), movieId,
    );
  ctx.hub.emit({ type: 'movies-changed', data: { ids: [movieId] } });
}

/** Fetch TMDB TV details and write show-level metadata to every episode of the series. */
export async function applyTmdbSeries(ctx: Ctx, seriesKey: string, tvId: number, confidence = 1) {
  const tmdb = tmdbClient(ctx);
  if (!tmdb) throw new Error('No TMDB API key configured');
  const d = mapTvDetails(await tmdb.tvDetails(tvId), ctx.settings.get('tmdbLanguage') || 'en-US');
  const dir = ctx.paths.images;
  const [poster, backdrop, logo] = await Promise.all([
    d.poster ? tmdb.download(d.poster, 'w500', dir, `tmdbtv_${tvId}_poster`).catch(() => null) : null,
    d.backdrop ? tmdb.download(d.backdrop, 'w1280', dir, `tmdbtv_${tvId}_backdrop`).catch(() => null) : null,
    d.logo ? tmdb.download(d.logo, 'w500', dir, `tmdbtv_${tvId}_logo`).catch(() => null) : null,
  ]);
  ctx.db
    .prepare(
      `UPDATE movies SET title=?, series_title=?, original_title=?, year=COALESCE(year, ?), overview=?, tagline=?, genres=?, cast_list=?,
       director=?, rating=?, maturity_rating=COALESCE(?, maturity_rating), series_tmdb_id=?, match_confidence=?,
       poster_path=COALESCE(?, poster_path), backdrop_path=COALESCE(?, backdrop_path), logo_path=COALESCE(?, logo_path),
       trailer_url=?, title_source='tmdb', updated_at=?
       WHERE series_key=?`,
    )
    .run(
      d.title, d.title, d.original_title, d.year, d.overview, d.tagline, JSON.stringify(d.genres), JSON.stringify(d.cast),
      d.director, d.rating, d.maturity_rating, tvId, confidence, poster, backdrop, logo, d.trailer_url, nowIso(), seriesKey,
    );
  ctx.hub.emit({ type: 'movies-changed', data: {} });
}

/** TV lookup once per show (queued by key so 20 episodes = 1 request). */
export async function enrichSeries(ctx: Ctx, seriesKey: string) {
  const tmdb = tmdbClient(ctx);
  const first = ctx.db.prepare('SELECT * FROM movies WHERE series_key = ? ORDER BY id LIMIT 1').get(seriesKey) as MovieRow | undefined;
  if (!tmdb || !first || first.series_tmdb_id) return;
  const title = first.series_title ?? first.title;
  try {
    const results = await tmdb.searchTv(title, null);
    const best = pickBestMatch(title, null, results);
    if (best && best.confidence >= MATCH_THRESHOLD) await applyTmdbSeries(ctx, seriesKey, best.result.id, best.confidence);
    else ctx.db.prepare('UPDATE movies SET match_confidence=? WHERE series_key=?').run(best?.confidence ?? 0, seriesKey);
  } catch (e) {
    ctx.log.info({ err: (e as Error).message, seriesKey }, 'TMDB TV lookup failed – using offline metadata');
  }
}

/** Try TMDB match (if configured) and make sure the movie has a poster/backdrop (frame grab fallback). */
export async function enrichMovie(ctx: Ctx, movieId: number) {
  let row = getMovie(ctx.db, movieId);
  if (!row) return;
  const tmdb = tmdbClient(ctx);
  if (row.media_type === 'episode' && row.series_key) {
    if (tmdb && !row.series_tmdb_id) await enrichSeries(ctx, row.series_key);
    await ensureEpisodeStill(ctx, movieId);
  } else if (tmdb && !row.tmdb_id) {
    try {
      const results = await tmdb.search(row.title, row.year);
      const best = pickBestMatch(row.title, row.year, results);
      if (best && best.confidence >= MATCH_THRESHOLD) await applyTmdb(ctx, movieId, best.result.id, best.confidence);
      else ctx.db.prepare('UPDATE movies SET match_confidence=? WHERE id=?').run(best?.confidence ?? 0, movieId);
    } catch (e) {
      ctx.log.info({ err: (e as Error).message, movieId }, 'TMDB lookup failed – using offline metadata');
    }
  }
  row = getMovie(ctx.db, movieId);
  if (!row) return;
  const need: ('poster' | 'backdrop')[] = [];
  if (!row.poster_path) need.push('poster');
  if (!row.backdrop_path) need.push('backdrop');
  if (need.length && fs.existsSync(row.file_path)) {
    const p = probeOf(row);
    const at = Math.max(1, (p?.duration ?? 60) * 0.2);
    const got = await grabFrame(ctx.ffmpeg.ffmpeg, row.file_path, at, ctx.paths.images, movieId, need);
    ctx.db
      .prepare('UPDATE movies SET poster_path=COALESCE(poster_path, ?), backdrop_path=COALESCE(backdrop_path, ?) WHERE id=?')
      .run(got.poster ?? null, got.backdrop ?? null, movieId);
    ctx.hub.emit({ type: 'movies-changed', data: { ids: [movieId] } });
  }
}

/** Episode thumbnails for the episode list: a frame from the episode itself. */
export async function ensureEpisodeStill(ctx: Ctx, movieId: number) {
  const row = getMovie(ctx.db, movieId);
  if (!row || row.still_path || !fs.existsSync(row.file_path)) return;
  // reuse the frame grabbed as backdrop when it came from this file
  if (row.backdrop_path?.startsWith(`frame_${movieId}_`)) {
    ctx.db.prepare('UPDATE movies SET still_path=? WHERE id=?').run(row.backdrop_path, movieId);
    return;
  }
  const p = probeOf(row);
  const got = await grabFrame(ctx.ffmpeg.ffmpeg, row.file_path, Math.max(1, (p?.duration ?? 60) * 0.3), ctx.paths.images, movieId, ['backdrop']);
  if (got.backdrop) ctx.db.prepare('UPDATE movies SET still_path=? WHERE id=?').run(got.backdrop, movieId);
}

export function spriteDir(ctx: Ctx, movieId: number) {
  return path.join(ctx.cache.sprites, String(movieId));
}

export function queueSprites(ctx: Ctx, movieId: number) {
  return ctx.heavyJobs.add(`sprites:${movieId}`, async () => {
    const row = getMovie(ctx.db, movieId);
    const p = row && probeOf(row);
    if (!row || !p?.video || row.missing || !fs.existsSync(row.file_path)) return;
    ctx.hub.emit({ type: 'job', data: { kind: 'sprites', movieId, status: 'running' } });
    try {
      await generateSprites(ctx.ffmpeg.ffmpeg, row.file_path, p, spriteDir(ctx, movieId));
      ctx.db.prepare('UPDATE movies SET sprite_ready=1 WHERE id=?').run(movieId);
      ctx.hub.emit({ type: 'job', data: { kind: 'sprites', movieId, status: 'done' } });
    } catch (e) {
      ctx.hub.emit({ type: 'job', data: { kind: 'sprites', movieId, status: 'error' } });
      throw e;
    }
  });
}

export function queueOptimize(ctx: Ctx, movieId: number) {
  return ctx.heavyJobs.add(`optimize:${movieId}`, async () => {
    const row = getMovie(ctx.db, movieId);
    const p = row && probeOf(row);
    if (!row || !p || !fs.existsSync(row.file_path)) return;
    ctx.hub.emit({ type: 'job', data: { kind: 'optimize', movieId, status: 'running' } });
    const out = path.join(ctx.cache.optimized, `${movieId}.mp4`);
    const tmp = out + '.part.mp4';
    const useNvenc = ctx.ffmpeg.nvenc && ctx.settings.get('hwAccel');
    let r = await run(ctx.ffmpeg.ffmpeg, buildOptimizeArgs(row.file_path, p, tmp, useNvenc), { timeoutMs: 6 * 3600_000 });
    if (r.code !== 0 && useNvenc) r = await run(ctx.ffmpeg.ffmpeg, buildOptimizeArgs(row.file_path, p, tmp, false), { timeoutMs: 12 * 3600_000 });
    if (r.code !== 0) {
      fs.rmSync(tmp, { force: true });
      ctx.hub.emit({ type: 'job', data: { kind: 'optimize', movieId, status: 'error' } });
      throw new Error(r.stderr.slice(0, 300));
    }
    fs.renameSync(tmp, out);
    await probeFile(ctx.ffmpeg.ffprobe, out); // sanity check
    ctx.db.prepare('UPDATE movies SET optimized_path=? WHERE id=?').run(out, movieId);
    ctx.hub.emit({ type: 'job', data: { kind: 'optimize', movieId, status: 'done' } });
  });
}
