import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { HomeResponse, HomeRow, MovieCard } from '@lanflix/shared';
import type { Ctx } from '../../context.js';
import { nowIso } from '../../db/index.js';
import { idParam, notFound } from '../../utils/http.js';
import { getPublishedMovie, probeOf, publishedMovies, subtitlesOf, toDetail, type MovieRow } from '../../library/movies.js';
import {
  buildCatalog, continueCard, itemCard, itemOfRow, loadProgress, searchItems, similarItems, type CatalogItem,
} from '../../library/catalog.js';
import { extractEmbedded, toVtt } from '../../media/subtitles.js';
import { spriteDir } from '../../library/metadata.js';
import { qualityBadge } from '../../media/probe.js';
import { sendFile } from '../../utils/send.js';

function shuffleDaily<T>(arr: T[], seed: number): T[] {
  // deterministic per-day order so the hero/rows don't jump around on every request
  const a = [...arr];
  let s = seed;
  for (let i = a.length - 1; i > 0; i--) {
    s = (s * 9301 + 49297) % 233280;
    const j = Math.floor((s / 233280) * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export const catalogRoutes = (ctx: Ctx) => async (app: FastifyInstance) => {
  const { db } = ctx;

  app.get('/home', async (req): Promise<HomeResponse> => {
    const profileId = Number((req.query as { profileId?: string }).profileId) || null;
    if (profileId) db.prepare('UPDATE profiles SET last_seen_at = ? WHERE id = ?').run(nowIso(), profileId);
    const rowsAll = publishedMovies(db);
    const byId = new Map(rowsAll.map((m) => [m.id, m]));
    const items = buildCatalog(rowsAll);
    const prog = loadProgress(db, profileId);
    const card = (i: CatalogItem) => itemCard(i, prog);
    const rows: HomeRow[] = [];
    const push = (id: string, title: string, items: MovieCard[], kind: HomeRow['kind'] = 'poster') => {
      if (items.length) rows.push({ id, title, kind, items });
    };
    const daySeed = Math.floor(Date.now() / 86400_000);
    const movies = items.filter((i) => i.kind === 'movie');
    const shows = items.filter((i) => i.kind === 'series');

    // Continue Watching – one card per show (its latest episode)
    let lastWatched: CatalogItem | undefined;
    if (profileId) {
      const progRows = [...prog.values()].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
      const lastRow = progRows.map((p) => byId.get(p.movie_id)).find(Boolean);
      if (lastRow) lastWatched = itemOfRow(items, lastRow);
      const seen = new Set<string>();
      const cont: MovieCard[] = [];
      for (const p of progRows) {
        const row = byId.get(p.movie_id);
        if (!row) continue;
        const groupKey = row.series_key ? `s:${row.series_key}` : `m:${row.id}`;
        if (seen.has(groupKey)) continue;
        seen.add(groupKey);
        if (!p.completed && p.position_sec > 30) cont.push(continueCard(row, p));
      }
      push('continue', 'Continue Watching', cont, 'continue');

      const list = db.prepare('SELECT movie_id FROM my_list WHERE profile_id = ? ORDER BY added_at DESC').all(profileId) as { movie_id: number }[];
      push('mylist', 'My List', dedupeItems(list.map((l) => byId.get(l.movie_id)).filter((m): m is MovieRow => !!m), items).map(card));
    }

    push('recent', 'Recently Added', [...items].sort((a, b) => b.addedAt.localeCompare(a.addedAt)).slice(0, 24).map(card));
    if (shows.length) push('shows', 'TV Shows', [...shows].sort((a, b) => b.addedAt.localeCompare(a.addedAt)).map(card));
    push('featured', 'Featured', items.filter((i) => i.rows.some((r) => r.featured)).map(card));

    const cols = db.prepare('SELECT * FROM collections WHERE visible = 1 ORDER BY sort_order, id').all() as { id: number; name: string }[];
    for (const c of cols) {
      const ids = db.prepare('SELECT movie_id FROM collection_items WHERE collection_id = ? ORDER BY sort_order').all(c.id) as { movie_id: number }[];
      push(`collection-${c.id}`, c.name, dedupeItems(ids.map((i) => byId.get(i.movie_id)).filter((m): m is MovieRow => !!m), items).map(card));
    }

    const rated = items.filter((i) => i.rep.rating != null).sort((a, b) => b.rep.rating! - a.rep.rating!);
    if (rated.length >= 3) push('top', 'Top Rated', rated.slice(0, 20).map(card));

    if (lastWatched) {
      const title = lastWatched.rep.series_title ?? lastWatched.rep.title;
      push(`because-${lastWatched.key}`, `Because you watched ${title}`, similarItems(items, lastWatched, 20).map(card));
    }

    if (movies.length) push('movies', 'Movies', shuffleDaily(movies, daySeed).slice(0, 30).map(card));
    const uhd = items.filter((i) => qualityBadge(probeOf(i.rep)) === '4K');
    if (uhd.length >= 2) push('4k', '4K Ultra HD', uhd.map(card));

    const genreCount = new Map<string, number>();
    for (const i of items) for (const g of i.genres) genreCount.set(g, (genreCount.get(g) ?? 0) + 1);
    const genres = [...genreCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);
    for (const [g] of genres) {
      push(`genre-${g}`, g, shuffleDaily(items.filter((i) => i.genres.includes(g)), daySeed).slice(0, 24).map(card));
    }

    // without TMDB genres, decades keep the home page browsable
    if (genres.length < 3) {
      const decades: [string, (y: number) => boolean][] = [
        ['New releases', (y) => y >= new Date().getFullYear() - 1],
        ['2010s', (y) => y >= 2010 && y < 2020],
        ['2000s', (y) => y >= 2000 && y < 2010],
        ['Classics', (y) => y < 2000],
      ];
      for (const [label, test] of decades) {
        const list = movies.filter((i) => i.rep.year && test(i.rep.year));
        if (list.length >= 3) push(`decade-${label}`, label, shuffleDaily(list, daySeed).map(card));
      }
    }

    // Hero: featured first, else something with a backdrop
    const featured = items.filter((i) => i.rows.some((r) => r.featured) && i.rep.backdrop_path);
    const pool = featured.length ? featured : items.filter((i) => i.rep.backdrop_path);
    const heroItem = pool.length ? shuffleDaily(pool, daySeed + new Date().getHours())[0] : items[0];
    return { hero: heroItem ? toDetail(db, heroItem.rep, profileId) : null, rows };
  });

  app.get('/genres', async () => {
    const items = buildCatalog(publishedMovies(db));
    const count = new Map<string, number>();
    const years = new Set<number>();
    for (const i of items) {
      for (const g of i.genres) count.set(g, (count.get(g) ?? 0) + 1);
      if (i.rep.year) years.add(i.rep.year);
    }
    return {
      genres: [...count.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([name, n]) => ({ name, count: n })),
      years: [...years].sort((a, b) => b - a),
      hasShows: items.some((i) => i.kind === 'series'),
    };
  });

  app.get('/movies', async (req) => {
    const q = req.query as { genre?: string; year?: string; sort?: string; q?: string; type?: string; profileId?: string };
    const prog = loadProgress(db, Number(q.profileId) || null);
    let list = buildCatalog(publishedMovies(db));
    if (q.type === 'movie' || q.type === 'series') list = list.filter((i) => i.kind === q.type);
    if (q.genre) list = list.filter((i) => i.genres.some((g) => g.toLowerCase() === q.genre!.toLowerCase()));
    if (q.year) list = list.filter((i) => String(i.rep.year) === q.year);
    if (q.q && q.q.trim()) list = searchItems(list, q.q);
    else {
      const title = (i: CatalogItem) => i.rep.series_title ?? i.rep.title;
      const cmp: Record<string, (a: CatalogItem, b: CatalogItem) => number> = {
        added: (a, b) => b.addedAt.localeCompare(a.addedAt),
        title: (a, b) => title(a).localeCompare(title(b)),
        year: (a, b) => (b.rep.year ?? 0) - (a.rep.year ?? 0),
        rating: (a, b) => (b.rep.rating ?? 0) - (a.rep.rating ?? 0),
      };
      list.sort(cmp[q.sort ?? 'added'] ?? cmp.added);
    }
    return list.map((i) => itemCard(i, prog));
  });

  app.get('/movies/:id', async (req) => {
    const id = idParam((req.params as { id: string }).id);
    const profileId = Number((req.query as { profileId?: string }).profileId) || null;
    const m = getPublishedMovie(db, id);
    if (!m) throw notFound('Movie not found');
    return toDetail(db, m, profileId);
  });

  app.get('/movies/:id/similar', async (req) => {
    const id = idParam((req.params as { id: string }).id);
    const m = getPublishedMovie(db, id);
    if (!m) throw notFound('Movie not found');
    const items = buildCatalog(publishedMovies(db));
    const base = itemOfRow(items, m);
    return base ? similarItems(items, base).map((i) => itemCard(i)) : [];
  });

  app.get('/movies/:id/subtitles/:file', async (req, reply) => {
    const p = req.params as { id: string; file: string };
    const id = idParam(p.id);
    const sm = /^(\d+)\.vtt$/.exec(p.file);
    if (!sm) throw notFound();
    const m = getPublishedMovie(db, id);
    if (!m) throw notFound('Movie not found');
    const sub = subtitlesOf(db, id).find((s) => s.id === Number(sm[1]));
    if (!sub || sub.image) throw notFound('Subtitle not found');
    let vtt: string;
    if (sub.source === 'sidecar') {
      if (!fs.existsSync(sub.path_or_index)) throw notFound('Subtitle file missing');
      vtt = toVtt(sub.path_or_index);
    } else {
      vtt = await extractEmbedded(ctx.ffmpeg.ffmpeg, m.file_path, Number(sub.path_or_index), path.join(ctx.cache.subs, `${id}_${sub.path_or_index}.vtt`));
    }
    return reply.header('Content-Type', 'text/vtt; charset=utf-8').header('Cache-Control', 'no-cache').send(vtt);
  });

  app.get('/movies/:id/sprites.vtt', async (req, reply) => {
    const id = idParam((req.params as { id: string }).id);
    const m = getPublishedMovie(db, id);
    if (!m || !m.sprite_ready) throw notFound('No sprites');
    return sendFile(reply, path.join(spriteDir(ctx, id), 'sprites.vtt'), 'no-cache');
  });

  app.get('/movies/:id/sprites/:file', async (req, reply) => {
    const p = req.params as { id: string; file: string };
    const id = idParam(p.id);
    if (!/^sheet_\d{3}\.jpg$/.test(p.file)) throw notFound();
    const m = getPublishedMovie(db, id);
    if (!m) throw notFound();
    return sendFile(reply, path.join(spriteDir(ctx, id), p.file), 'public, max-age=86400');
  });

  app.get('/movies/:id/media', async (req) => {
    const id = idParam((req.params as { id: string }).id);
    const m = getPublishedMovie(db, id);
    if (!m) throw notFound();
    const p = probeOf(m);
    return { durationSec: p?.duration ?? 0, width: p?.video?.width ?? null, height: p?.video?.height ?? null };
  });
};

/** Map a list of rows (My List / collections) to catalog items, one per show / movie, keeping order. */
export function dedupeItems(rows: MovieRow[], items: CatalogItem[]): CatalogItem[] {
  const out: CatalogItem[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    const it = itemOfRow(items, r);
    if (it && !seen.has(it.key)) {
      seen.add(it.key);
      out.push(it);
    }
  }
  return out;
}
