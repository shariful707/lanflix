import type { CastMember, EpisodeInfo, MovieCard, MovieDetail, ProbeInfo, SeriesInfo } from '@lanflix/shared';
import type { DB } from '../db/index.js';
import { qualityBadge } from '../media/probe.js';
import { languageName } from '../media/subtitles.js';

export interface MovieRow {
  id: number;
  library_id: number | null;
  media_type: string; // 'movie' | 'episode'
  file_path: string;
  file_size: number;
  mtime: number;
  partial_hash: string | null;
  title: string; // for episodes: the series title
  original_title: string | null;
  year: number | null;
  overview: string | null;
  tagline: string | null;
  runtime_min: number | null;
  genres: string;
  cast_list: string;
  director: string | null;
  rating: number | null;
  maturity_rating: string | null;
  tmdb_id: number | null;
  match_confidence: number | null;
  poster_path: string | null;
  backdrop_path: string | null;
  logo_path: string | null;
  trailer_url: string | null;
  published: number;
  featured: number;
  missing: number;
  probe: string | null;
  sprite_ready: number;
  optimized_path: string | null;
  added_at: string;
  updated_at: string;
  series_key: string | null;
  series_title: string | null;
  season: number | null;
  episode: number | null;
  episode_title: string | null;
  still_path: string | null;
  series_tmdb_id: number | null;
  title_source: string;
}

export interface SubtitleRow {
  id: number;
  movie_id: number;
  source: 'sidecar' | 'embedded';
  path_or_index: string;
  language: string | null;
  codec: string | null;
  title: string | null;
  forced: number;
  image: number;
}

export interface ProgressRow {
  movie_id: number;
  position_sec: number;
  duration_sec: number;
  completed: number;
  updated_at: string;
}

export function json<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}

export const imageUrl = (name: string | null) => (name ? `/api/images/${encodeURIComponent(name)}` : null);
export const isEpisode = (r: MovieRow) => r.media_type === 'episode' && !!r.series_key;
export const episodeLabel = (r: Pick<MovieRow, 'season' | 'episode'>) => `S${r.season ?? 1}:E${r.episode ?? 0}`;

export function getMovie(db: DB, id: number): MovieRow | undefined {
  return db.prepare('SELECT * FROM movies WHERE id = ?').get(id) as MovieRow | undefined;
}
export function getPublishedMovie(db: DB, id: number): MovieRow | undefined {
  return db.prepare('SELECT * FROM movies WHERE id = ? AND published = 1 AND missing = 0').get(id) as MovieRow | undefined;
}
export function publishedMovies(db: DB): MovieRow[] {
  return db.prepare('SELECT * FROM movies WHERE published = 1 AND missing = 0').all() as MovieRow[];
}
export function seriesEpisodes(db: DB, key: string, publishedOnly = true): MovieRow[] {
  return db
    .prepare(
      `SELECT * FROM movies WHERE series_key = ? ${publishedOnly ? 'AND published = 1 AND missing = 0' : ''}
       ORDER BY COALESCE(season, 1), COALESCE(episode, 0), id`,
    )
    .all(key) as MovieRow[];
}
export function probeOf(row: MovieRow): ProbeInfo | null {
  return json<ProbeInfo | null>(row.probe, null);
}

export function toCard(row: MovieRow, progress?: { position_sec: number; duration_sec: number } | null): MovieCard {
  const p = probeOf(row);
  return {
    id: row.id,
    kind: 'movie',
    title: row.title,
    year: row.year,
    runtimeMin: row.runtime_min ?? (p?.duration ? Math.round(p.duration / 60) : null),
    genres: json<string[]>(row.genres, []),
    rating: row.rating,
    maturityRating: row.maturity_rating,
    poster: imageUrl(row.poster_path),
    backdrop: imageUrl(row.backdrop_path),
    logo: imageUrl(row.logo_path),
    quality: qualityBadge(p),
    overview: row.overview,
    progress: progress ? { positionSec: progress.position_sec, durationSec: progress.duration_sec } : null,
  };
}

export function subtitlesOf(db: DB, movieId: number): SubtitleRow[] {
  return db.prepare('SELECT * FROM subtitles WHERE movie_id = ? ORDER BY source DESC, language').all(movieId) as SubtitleRow[];
}

function progressMap(db: DB, profileId: number | null | undefined, ids: number[]): Map<number, ProgressRow> {
  const m = new Map<number, ProgressRow>();
  if (!profileId || !ids.length) return m;
  const rows = db
    .prepare(`SELECT * FROM watch_progress WHERE profile_id = ? AND movie_id IN (${ids.map(() => '?').join(',')})`)
    .all(profileId, ...ids) as ProgressRow[];
  for (const r of rows) m.set(r.movie_id, r);
  return m;
}

/**
 * What "Play" on a show should start: the most recently watched unfinished episode,
 * otherwise the episode after the last finished one, otherwise the first episode.
 */
export function seriesPlayTarget(episodes: MovieRow[], prog: Map<number, ProgressRow>): MovieRow {
  let latest: { row: MovieRow; p: ProgressRow } | null = null;
  for (const e of episodes) {
    const p = prog.get(e.id);
    if (p && (!latest || p.updated_at > latest.p.updated_at)) latest = { row: e, p };
  }
  if (!latest) return episodes[0];
  if (!latest.p.completed) return latest.row;
  const idx = episodes.findIndex((e) => e.id === latest!.row.id);
  return episodes[idx + 1] ?? latest.row;
}

export function seriesInfo(db: DB, key: string, profileId?: number | null): SeriesInfo | null {
  const eps = seriesEpisodes(db, key);
  if (!eps.length) return null;
  const prog = progressMap(db, profileId, eps.map((e) => e.id));
  const bySeason = new Map<number, EpisodeInfo[]>();
  for (const e of eps) {
    const p = prog.get(e.id);
    const s = e.season ?? 1;
    if (!bySeason.has(s)) bySeason.set(s, []);
    bySeason.get(s)!.push({
      id: e.id,
      season: s,
      episode: e.episode ?? 0,
      title: e.episode_title,
      runtimeMin: e.runtime_min,
      still: imageUrl(e.still_path ?? e.backdrop_path),
      progress: p && !p.completed && p.position_sec > 0 ? { positionSec: p.position_sec, durationSec: p.duration_sec } : null,
      completed: !!p?.completed,
    });
  }
  const target = seriesPlayTarget(eps, prog);
  const tp = prog.get(target.id);
  const verb = tp && !tp.completed && tp.position_sec > 30 ? 'Resume' : 'Play';
  return {
    key,
    title: eps[0].series_title ?? eps[0].title,
    seasons: [...bySeason.entries()].sort((a, b) => a[0] - b[0]).map(([season, episodes]) => ({ season, episodes })),
    playId: target.id,
    playLabel: `${verb} ${episodeLabel(target)}`,
  };
}

export function nextEpisodeOf(db: DB, row: MovieRow): MovieRow | null {
  if (!isEpisode(row)) return null;
  const eps = seriesEpisodes(db, row.series_key!);
  const i = eps.findIndex((e) => e.id === row.id);
  return i >= 0 ? (eps[i + 1] ?? null) : null;
}

export function toDetail(db: DB, row: MovieRow, profileId?: number | null): MovieDetail {
  const p = probeOf(row);
  let progress: { position_sec: number; duration_sec: number } | undefined;
  let inList = false;
  const episodeRow = isEpisode(row);
  if (profileId) {
    progress = db
      .prepare('SELECT position_sec, duration_sec FROM watch_progress WHERE profile_id = ? AND movie_id = ? AND completed = 0')
      .get(profileId, row.id) as typeof progress;
    inList = episodeRow
      ? !!db.prepare('SELECT 1 FROM my_list l JOIN movies m ON m.id = l.movie_id WHERE l.profile_id = ? AND m.series_key = ?').get(profileId, row.series_key)
      : !!db.prepare('SELECT 1 FROM my_list WHERE profile_id = ? AND movie_id = ?').get(profileId, row.id);
  }
  const subs = subtitlesOf(db, row.id);
  const series = episodeRow ? seriesInfo(db, row.series_key!, profileId) : null;
  const next = episodeRow ? nextEpisodeOf(db, row) : null;
  const card = toCard(row, progress ?? null);
  return {
    ...card,
    kind: episodeRow ? 'series' : 'movie',
    title: episodeRow ? (row.series_title ?? row.title) : row.title,
    seriesKey: row.series_key ?? undefined,
    tagline: row.tagline,
    cast: json<CastMember[]>(row.cast_list, []),
    director: row.director,
    trailerUrl: row.trailer_url,
    durationSec: p?.duration ?? (row.runtime_min ?? 0) * 60,
    inList,
    audioTracks: (p?.audio ?? []).map((a) => ({
      index: a.index,
      language: languageName(a.language),
      codec: a.codec,
      channels: a.channels,
      title: a.title ?? null,
    })),
    subtitles: subs.map((s) => ({
      id: s.id,
      language: languageName(s.language),
      label: [languageName(s.language) ?? s.title ?? 'Unknown', s.forced ? '(Forced)' : '', s.image ? '(burn-in)' : ''].filter(Boolean).join(' '),
      image: !!s.image,
      forced: !!s.forced,
    })),
    hasSprites: !!row.sprite_ready,
    episode: episodeRow
      ? { season: row.season ?? 1, episode: row.episode ?? 0, title: row.episode_title, label: episodeLabel(row) }
      : null,
    series,
    nextEpisode: next
      ? { id: next.id, label: episodeLabel(next), title: next.episode_title, still: imageUrl(next.still_path ?? next.backdrop_path) }
      : null,
  };
}

/** Fields safe for the admin UI (includes file path + technical info). */
export function toAdmin(row: MovieRow, tmdbConfigured: boolean) {
  const matched = row.media_type === 'episode' ? row.series_tmdb_id != null : row.tmdb_id != null && (row.match_confidence ?? 0) >= 0.6;
  return {
    ...toCard(row),
    filePath: row.file_path,
    fileSize: row.file_size,
    libraryId: row.library_id,
    tmdbId: row.tmdb_id,
    seriesTmdbId: row.series_tmdb_id,
    matchConfidence: row.match_confidence,
    // "unmatched" only means something when a TMDB key is configured
    unmatched: tmdbConfigured && !matched,
    published: !!row.published,
    featured: !!row.featured,
    missing: !!row.missing,
    spriteReady: !!row.sprite_ready,
    optimized: !!row.optimized_path,
    tagline: row.tagline,
    addedAt: row.added_at,
    updatedAt: row.updated_at,
    mediaType: row.media_type === 'episode' ? ('episode' as const) : ('movie' as const),
    seriesKey: row.series_key,
    seriesTitle: row.series_title,
    season: row.season,
    episode: row.episode,
    episodeTitle: row.episode_title,
  };
}
