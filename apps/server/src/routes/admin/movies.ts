import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { ImageBody, MatchBody, MoviePatch, MoviesBulk, SeriesPatch } from '@lanflix/shared';
import type { Ctx } from '../../context.js';
import { nowIso } from '../../db/index.js';
import { HttpError, idParam, notFound, parse } from '../../utils/http.js';
import { getMovie, probeOf, subtitlesOf, toAdmin, type MovieRow } from '../../library/movies.js';
import { applyTmdb, applyTmdbSeries, enrichMovie, enrichSeries, queueOptimize, queueSprites, spriteDir, tmdbClient } from '../../library/metadata.js';
import { BROWSER_PROFILES, decidePlayback } from '../../media/decide.js';
import { grabFrame, removeImage, saveDataUrl } from '../../media/images.js';
import { languageName } from '../../media/subtitles.js';
import { rmrf } from '../../utils/fs.js';

export const movieAdminRoutes = (ctx: Ctx) => async (app: FastifyInstance) => {
  const { db } = ctx;
  const must = (id: number) => {
    const m = getMovie(db, id);
    if (!m) throw notFound('Movie not found');
    return m;
  };
  const changed = (ids?: number[]) => ctx.hub.emit({ type: 'movies-changed', data: { ids } });
  const tmdbOn = () => !!ctx.settings.get('tmdbApiKey');
  const admin = (r: MovieRow) => toAdmin(r, tmdbOn());

  app.get('/movies', async (req) => {
    const q = req.query as { q?: string; filter?: string };
    let rows = db.prepare('SELECT * FROM movies ORDER BY added_at DESC, series_key, season, episode').all() as MovieRow[];
    const f = q.filter ?? 'all';
    if (f === 'published') rows = rows.filter((m) => m.published && !m.missing);
    else if (f === 'unpublished') rows = rows.filter((m) => !m.published && !m.missing);
    else if (f === 'unmatched') rows = rows.filter((m) => admin(m).unmatched && !m.missing);
    else if (f === 'missing') rows = rows.filter((m) => m.missing);
    else if (f === 'featured') rows = rows.filter((m) => m.featured);
    else if (f === 'movies') rows = rows.filter((m) => m.media_type !== 'episode');
    else if (f === 'shows') rows = rows.filter((m) => m.media_type === 'episode');
    if (q.q) {
      const s = q.q.toLowerCase();
      rows = rows.filter(
        (m) =>
          m.title.toLowerCase().includes(s) ||
          (m.episode_title ?? '').toLowerCase().includes(s) ||
          m.file_path.toLowerCase().includes(s) ||
          String(m.year) === s,
      );
    }
    return rows.map(admin);
  });

  // ---- TV shows: act on all episodes of a series at once
  app.patch('/series/:key', async (req) => {
    const key = decodeURIComponent((req.params as { key: string }).key);
    const b = parse(SeriesPatch, req.body);
    const exists = db.prepare('SELECT 1 FROM movies WHERE series_key = ?').get(key);
    if (!exists) throw notFound('Show not found');
    const now = nowIso();
    db.transaction(() => {
      if (b.title !== undefined)
        db.prepare("UPDATE movies SET title = ?, series_title = ?, title_source = 'manual', updated_at = ? WHERE series_key = ?").run(b.title, b.title, now, key);
      if (b.published !== undefined) db.prepare('UPDATE movies SET published = ?, updated_at = ? WHERE series_key = ?').run(b.published ? 1 : 0, now, key);
      if (b.featured !== undefined) {
        db.prepare('UPDATE movies SET featured = 0 WHERE series_key = ?').run(key);
        if (b.featured)
          db.prepare('UPDATE movies SET featured = 1 WHERE id = (SELECT id FROM movies WHERE series_key = ? ORDER BY season, episode LIMIT 1)').run(key);
      }
    })();
    changed();
    return { ok: true };
  });

  app.post('/series/:key/match', async (req) => {
    const key = decodeURIComponent((req.params as { key: string }).key);
    const { tmdbId } = parse(MatchBody, req.body);
    try {
      await applyTmdbSeries(ctx, key, tmdbId, 1);
    } catch (e) {
      throw new HttpError(502, `Could not fetch from TMDB: ${(e as Error).message}`);
    }
    return { ok: true };
  });

  app.get('/movies/:id', async (req) => {
    const m = must(idParam((req.params as { id: string }).id));
    const probe = probeOf(m);
    const predictions = probe
      ? Object.entries(BROWSER_PROFILES).map(([browser, caps]) => {
          const d = decidePlayback(probe, caps, { quality: 'original', guestMaxQuality: 'original', ext: path.extname(m.file_path).toLowerCase() });
          return { browser, mode: d.mode, reasons: d.reasons };
        })
      : [];
    const collections = (db.prepare('SELECT collection_id FROM collection_items WHERE movie_id = ?').all(m.id) as { collection_id: number }[]).map(
      (c) => c.collection_id,
    );
    return {
      ...admin(m),
      overview: m.overview,
      genres: JSON.parse(m.genres || '[]'),
      probe,
      subtitles: subtitlesOf(db, m.id).map((s) => ({
        id: s.id,
        source: s.source,
        language: languageName(s.language),
        codec: s.codec,
        forced: !!s.forced,
        image: !!s.image,
      })),
      predictions,
      collections,
      fileExists: fs.existsSync(m.file_path),
    };
  });

  app.patch('/movies/:id', async (req) => {
    const id = idParam((req.params as { id: string }).id);
    must(id);
    const b = parse(MoviePatch, req.body);
    const sets: string[] = [];
    const vals: unknown[] = [];
    const set = (col: string, v: unknown) => {
      sets.push(`${col} = ?`);
      vals.push(v);
    };
    if (b.title !== undefined) {
      set('title', b.title);
      set('title_source', 'manual'); // never overwritten by the file-name parser again
    }
    if (b.episodeTitle !== undefined) set('episode_title', b.episodeTitle);
    if (b.season !== undefined) set('season', b.season);
    if (b.episode !== undefined) set('episode', b.episode);
    if (b.year !== undefined) set('year', b.year);
    if (b.overview !== undefined) set('overview', b.overview);
    if (b.tagline !== undefined) set('tagline', b.tagline);
    if (b.genres !== undefined) set('genres', JSON.stringify(b.genres));
    if (b.maturityRating !== undefined) set('maturity_rating', b.maturityRating);
    if (b.published !== undefined) set('published', b.published ? 1 : 0);
    if (b.featured !== undefined) set('featured', b.featured ? 1 : 0);
    if (sets.length) {
      set('updated_at', nowIso());
      db.prepare(`UPDATE movies SET ${sets.join(', ')} WHERE id = ?`).run(...vals, id);
    }
    changed([id]);
    return admin(must(id));
  });

  app.delete('/movies/:id', async (req) => {
    const id = idParam((req.params as { id: string }).id);
    const m = must(id);
    db.prepare('DELETE FROM movies WHERE id = ?').run(id);
    rmrf(spriteDir(ctx, id));
    if (m.optimized_path) rmrf(m.optimized_path);
    removeImage(ctx.paths.images, m.poster_path);
    removeImage(ctx.paths.images, m.backdrop_path);
    changed([id]);
    return { ok: true };
  });

  app.post('/movies/bulk', async (req) => {
    const b = parse(MoviesBulk, req.body);
    const now = nowIso();
    const upd = (sql: string) => {
      const st = db.prepare(sql);
      db.transaction(() => b.ids.forEach((id) => st.run(now, id)))();
    };
    switch (b.action) {
      case 'publish':
        upd('UPDATE movies SET published = 1, updated_at = ? WHERE id = ?');
        break;
      case 'unpublish':
        upd('UPDATE movies SET published = 0, updated_at = ? WHERE id = ?');
        break;
      case 'feature':
        upd('UPDATE movies SET featured = 1, updated_at = ? WHERE id = ?');
        break;
      case 'unfeature':
        upd('UPDATE movies SET featured = 0, updated_at = ? WHERE id = ?');
        break;
      case 'sprites':
        b.ids.forEach((id) => queueSprites(ctx, id));
        break;
      case 'optimize':
        b.ids.forEach((id) => queueOptimize(ctx, id));
        break;
      case 'rematch':
        if (!tmdbClient(ctx)) throw new HttpError(400, 'Add a TMDB API key in Settings first');
        for (const id of b.ids) {
          const m = getMovie(db, id);
          if (m?.series_key) {
            db.prepare('UPDATE movies SET series_tmdb_id = NULL WHERE series_key = ?').run(m.series_key);
            ctx.metaJobs.add(`series:${m.series_key}`, () => enrichSeries(ctx, m.series_key!));
          } else {
            db.prepare('UPDATE movies SET tmdb_id = NULL WHERE id = ?').run(id);
            ctx.metaJobs.add(`enrich:${id}`, () => enrichMovie(ctx, id));
          }
        }
        break;
    }
    changed(b.ids);
    return { ok: true, count: b.ids.length };
  });

  app.get('/tmdb/search', async (req) => {
    const q = req.query as { q?: string; year?: string; type?: string };
    const tmdb = tmdbClient(ctx);
    if (!tmdb) throw new HttpError(400, 'Add a TMDB API key in Settings first');
    if (!q.q?.trim()) return [];
    try {
      const year = q.year ? Number(q.year) : null;
      const res = q.type === 'tv' ? await tmdb.searchTv(q.q.trim(), year) : await tmdb.search(q.q.trim(), year);
      return res.slice(0, 20).map((r) => ({
        id: r.id,
        title: r.title,
        year: r.release_date ? Number(r.release_date.slice(0, 4)) : null,
        overview: r.overview,
        poster: r.poster_path ? `/api/admin/tmdb/image?path=${encodeURIComponent(r.poster_path)}` : null,
      }));
    } catch (e) {
      throw new HttpError(502, `TMDB search failed: ${(e as Error).message}`);
    }
  });

  // proxy small TMDB thumbnails for the match picker so the CSP can stay 'self'-only
  app.get('/tmdb/image', async (req, reply) => {
    const p = (req.query as { path?: string }).path ?? '';
    if (!/^\/[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp)$/.test(p)) throw new HttpError(400, 'Invalid image path');
    const res = await fetch(`https://image.tmdb.org/t/p/w185${p}`, { signal: AbortSignal.timeout(15000) }).catch(() => null);
    if (!res?.ok) throw notFound();
    return reply
      .header('Content-Type', res.headers.get('content-type') ?? 'image/jpeg')
      .header('Cache-Control', 'private, max-age=86400')
      .send(Buffer.from(await res.arrayBuffer()));
  });

  app.post('/movies/:id/match', async (req) => {
    const id = idParam((req.params as { id: string }).id);
    must(id);
    const { tmdbId } = parse(MatchBody, req.body);
    try {
      await applyTmdb(ctx, id, tmdbId, 1);
    } catch (e) {
      throw new HttpError(502, `Could not fetch from TMDB: ${(e as Error).message}`);
    }
    return admin(must(id));
  });

  app.post('/movies/:id/images', { bodyLimit: 15 * 1024 * 1024 }, async (req) => {
    const id = idParam((req.params as { id: string }).id);
    const m = must(id);
    const b = parse(ImageBody, req.body);
    let name: string | undefined;
    if (b.dataUrl) {
      try {
        name = saveDataUrl(b.dataUrl, ctx.paths.images, id, b.kind);
      } catch (e) {
        throw new HttpError(400, (e as Error).message);
      }
    } else if (b.frameAt !== undefined) {
      if (!fs.existsSync(m.file_path)) throw new HttpError(400, 'Movie file is missing');
      const got = await grabFrame(ctx.ffmpeg.ffmpeg, m.file_path, b.frameAt, ctx.paths.images, id, [b.kind]);
      name = got[b.kind];
      if (!name) throw new HttpError(500, 'Could not grab a frame at that time');
    } else throw new HttpError(400, 'Provide dataUrl or frameAt');
    const col = b.kind === 'poster' ? 'poster_path' : 'backdrop_path';
    removeImage(ctx.paths.images, m[col]);
    db.prepare(`UPDATE movies SET ${col} = ?, updated_at = ? WHERE id = ?`).run(name, nowIso(), id);
    changed([id]);
    return admin(must(id));
  });

  app.post('/movies/:id/sprites', async (req) => {
    const id = idParam((req.params as { id: string }).id);
    must(id);
    return { queued: queueSprites(ctx, id) };
  });

  app.post('/movies/:id/optimize', async (req) => {
    const id = idParam((req.params as { id: string }).id);
    must(id);
    return { queued: queueOptimize(ctx, id) };
  });

  app.delete('/movies/:id/optimized', async (req) => {
    const id = idParam((req.params as { id: string }).id);
    const m = must(id);
    if (m.optimized_path) rmrf(m.optimized_path);
    db.prepare('UPDATE movies SET optimized_path = NULL WHERE id = ?').run(id);
    return { ok: true };
  });
};
