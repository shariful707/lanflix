import type { MovieCard } from '@lanflix/shared';
import type { DB } from '../db/index.js';
import { normalizeTitle } from './tmdb.js';
import { episodeLabel, imageUrl, json, probeOf, seriesPlayTarget, toCard, type MovieRow, type ProgressRow } from './movies.js';

/**
 * What guests browse: one item per movie (best of duplicate versions) and one item per TV show.
 */
export interface CatalogItem {
  kind: 'movie' | 'series';
  key: string;
  /** artwork/metadata source */
  rep: MovieRow;
  rows: MovieRow[];
  addedAt: string;
  genres: string[];
}

const LOW_QUALITY = /(^|[\s._\-[(])(cam|camrip|hdcam|hdts|telesync|tc|hdtc|telecine|ts)([\s._\-\])]|$)/i;

/** Higher is better: resolution, minus a big penalty for CAM/TC rips. */
export function versionScore(r: MovieRow): number {
  const p = probeOf(r);
  const h = p?.video?.height ?? 0;
  const name = r.file_path.split(/[\\/]/).pop() ?? '';
  return h - (LOW_QUALITY.test(name) ? 10_000 : 0) + (r.optimized_path ? 1 : 0);
}

export function buildCatalog(rows: MovieRow[]): CatalogItem[] {
  const groups = new Map<string, MovieRow[]>();
  for (const r of rows) {
    const key = r.media_type === 'episode' && r.series_key ? `s:${r.series_key}` : `m:${normalizeTitle(r.title)}|${r.year ?? ''}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(r);
  }
  const items: CatalogItem[] = [];
  for (const [key, list] of groups) {
    if (key.startsWith('s:')) {
      list.sort((a, b) => (a.season ?? 1) - (b.season ?? 1) || (a.episode ?? 0) - (b.episode ?? 0) || a.id - b.id);
      const rep = list.find((r) => r.featured) ?? list.find((r) => r.series_tmdb_id && r.poster_path) ?? list[0];
      items.push({ kind: 'series', key, rep, rows: list, addedAt: maxAdded(list), genres: json<string[]>(rep.genres, []) });
    } else {
      const rep = [...list].sort((a, b) => versionScore(b) - versionScore(a) || b.added_at.localeCompare(a.added_at))[0];
      items.push({ kind: 'movie', key, rep, rows: list, addedAt: maxAdded(list), genres: json<string[]>(rep.genres, []) });
    }
  }
  return items;
}

function maxAdded(rows: MovieRow[]) {
  return rows.reduce((m, r) => (r.added_at > m ? r.added_at : m), rows[0].added_at);
}

export function loadProgress(db: DB, profileId: number | null | undefined): Map<number, ProgressRow> {
  const m = new Map<number, ProgressRow>();
  if (!profileId) return m;
  for (const r of db.prepare('SELECT * FROM watch_progress WHERE profile_id = ?').all(profileId) as ProgressRow[]) m.set(r.movie_id, r);
  return m;
}

export function itemCard(item: CatalogItem, prog: Map<number, ProgressRow> = new Map()): MovieCard {
  if (item.kind === 'movie') {
    const p = prog.get(item.rep.id);
    return toCard(item.rep, p && !p.completed ? p : null);
  }
  const rep = item.rep;
  const base = toCard(rep);
  const seasons = new Set(item.rows.map((r) => r.season ?? 1));
  const years = item.rows.map((r) => r.year).filter((y): y is number => !!y);
  const target = seriesPlayTarget(item.rows, prog);
  return {
    ...base,
    kind: 'series',
    title: rep.series_title ?? rep.title,
    year: years.length ? Math.min(...years) : null,
    runtimeMin: null,
    seasons: seasons.size,
    episodes: item.rows.length,
    seriesKey: rep.series_key ?? undefined,
    playId: target.id,
    poster: imageUrl(rep.poster_path),
  };
}

/** Continue-watching card for one progress row (an episode shows its show + "S3:E5"). */
export function continueCard(row: MovieRow, p: ProgressRow): MovieCard {
  const c = toCard(row, p);
  if (row.media_type !== 'episode') return c;
  return {
    ...c,
    kind: 'series',
    title: row.series_title ?? row.title,
    episodeLabel: episodeLabel(row),
    backdrop: imageUrl(row.still_path ?? row.backdrop_path),
    seriesKey: row.series_key ?? undefined,
    playId: row.id,
  };
}

export function itemOfRow(items: CatalogItem[], row: MovieRow): CatalogItem | undefined {
  return items.find((i) => i.rows.some((r) => r.id === row.id));
}

const castOf = (r: MovieRow) => json<{ name: string }[]>(r.cast_list, []).map((c) => c.name);

export function similarItems(items: CatalogItem[], base: CatalogItem, limit = 12): CatalogItem[] {
  const g = new Set(base.genres);
  const cast = new Set(castOf(base.rep));
  return items
    .filter((i) => i.key !== base.key)
    .map((i) => {
      let score = i.genres.filter((x) => g.has(x)).length * 2;
      score += castOf(i.rep).filter((x) => cast.has(x)).length;
      if (base.rep.director && i.rep.director === base.rep.director) score += 2;
      if (base.kind === i.kind) score += 0.6;
      if (base.rep.year && i.rep.year) score += Math.max(0, 1 - Math.abs(base.rep.year - i.rep.year) / 20);
      return { i, score: score + (i.rep.rating ?? 0) / 100 };
    })
    .filter((x) => x.score > 0.5)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.i);
}

/** Text search over titles, episode titles, cast, director, genres and years. */
export function searchItems(items: CatalogItem[], q: string): CatalogItem[] {
  const terms = q.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  return items
    .map((i) => {
      const r = i.rep;
      const hay = {
        title: `${r.series_title ?? r.title} ${r.original_title ?? ''}`.toLowerCase(),
        episodes: i.kind === 'series' ? i.rows.map((e) => e.episode_title ?? '').join(' ').toLowerCase() : '',
        cast: (castOf(r).join(' ') + ' ' + (r.director ?? '')).toLowerCase(),
        genre: i.genres.join(' ').toLowerCase(),
        year: String(r.year ?? ''),
      };
      let score = 0;
      for (const t of terms) {
        if (hay.title.startsWith(t)) score += 5;
        else if (hay.title.includes(t)) score += 3;
        else if (hay.year === t) score += 2;
        else if (hay.genre.includes(t)) score += 2;
        else if (hay.cast.includes(t)) score += 1;
        else if (hay.episodes.includes(t)) score += 1;
        else return { i, score: 0 };
      }
      return { i, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.i);
}
