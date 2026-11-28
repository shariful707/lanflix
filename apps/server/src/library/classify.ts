import type { DB } from '../db/index.js';
import { parseEpisode, parseMovieFilename } from './parser.js';

/** Stable grouping key for a show name ("House.of.the.Dragon" == "House of the Dragon"). */
export function seriesKeyOf(show: string): string {
  return show
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export interface Classification {
  mediaType: 'movie' | 'episode';
  title: string;
  year: number | null;
  seriesKey: string | null;
  seriesTitle: string | null;
  season: number | null;
  episode: number | null;
  episodeTitle: string | null;
}

export function classifyFile(filePath: string): Classification {
  const ep = parseEpisode(filePath);
  if (ep) {
    return {
      mediaType: 'episode',
      title: ep.show,
      year: null,
      seriesKey: seriesKeyOf(ep.show),
      seriesTitle: ep.show,
      season: ep.season,
      episode: ep.episode,
      episodeTitle: ep.episodeTitle,
    };
  }
  const m = parseMovieFilename(filePath);
  return { mediaType: 'movie', title: m.title, year: m.year, seriesKey: null, seriesTitle: null, season: null, episode: null, episodeTitle: null };
}

/**
 * Re-run the file-name parser over rows whose titles still come from the file name
 * (title_source = 'file'). Fixes rows scanned by older parser versions and turns
 * episodes into series. Cheap: pure string work, no disk access.
 */
export function reclassifyLibrary(db: DB): number {
  const rows = db
    .prepare("SELECT id, file_path, title, year, media_type, series_key, season, episode, episode_title FROM movies WHERE title_source = 'file'")
    .all() as {
    id: number;
    file_path: string;
    title: string;
    year: number | null;
    media_type: string;
    series_key: string | null;
    season: number | null;
    episode: number | null;
    episode_title: string | null;
  }[];
  const upd = db.prepare(
    'UPDATE movies SET media_type=?, title=?, year=?, series_key=?, series_title=?, season=?, episode=?, episode_title=? WHERE id=?',
  );
  let changed = 0;
  db.transaction(() => {
    for (const r of rows) {
      const c = classifyFile(r.file_path);
      if (
        c.mediaType === r.media_type &&
        c.title === r.title &&
        c.year === r.year &&
        c.seriesKey === r.series_key &&
        c.season === r.season &&
        c.episode === r.episode &&
        c.episodeTitle === r.episode_title
      )
        continue;
      upd.run(c.mediaType, c.title, c.year, c.seriesKey, c.seriesTitle, c.season, c.episode, c.episodeTitle, r.id);
      changed++;
    }
  })();
  return changed;
}
