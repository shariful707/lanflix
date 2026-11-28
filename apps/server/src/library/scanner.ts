import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { Ctx } from '../context.js';
import { nowIso } from '../db/index.js';
import type { ScanProgress } from '../ws/hub.js';
import { isSubtitleFile, isVideoFile, parseMovieFilename, sidecarLanguage } from './parser.js';
import { classifyFile } from './classify.js';
import { partialHash } from './hash.js';
import { probeFile, TEXT_SUBS } from '../media/probe.js';
import type { MovieRow } from './movies.js';
import { enrichMovie, queueSprites } from './metadata.js';
import type { ProbeInfo } from '@lanflix/shared';

const SKIP_DIRS = /^(\$recycle\.bin|system volume information|\.|@eadir|#recycle|\.trash)/i;

export interface LibraryRow {
  id: number;
  path: string;
  enabled: number;
  last_scan_at: string | null;
}

async function* walk(dir: string): AsyncGenerator<{ file: string; siblings: string[] }> {
  let entries: fs.Dirent[];
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  const names = entries.filter((e) => e.isFile()).map((e) => e.name);
  for (const e of entries) {
    if (e.isFile() && isVideoFile(e.name)) yield { file: path.join(dir, e.name), siblings: names };
  }
  for (const e of entries) {
    if (e.isDirectory() && !SKIP_DIRS.test(e.name)) yield* walk(path.join(dir, e.name));
  }
}

export class Scanner {
  private running = new Map<number, Promise<ScanProgress>>();

  constructor(private ctx: Ctx) {}

  isRunning(id?: number) {
    return id == null ? this.running.size > 0 : this.running.has(id);
  }

  scanAll() {
    const libs = this.ctx.db.prepare('SELECT * FROM libraries WHERE enabled = 1').all() as LibraryRow[];
    return Promise.all(libs.map((l) => this.scanLibrary(l.id)));
  }

  scanLibrary(id: number): Promise<ScanProgress> {
    const existing = this.running.get(id);
    if (existing) return existing;
    const lib = this.ctx.db.prepare('SELECT * FROM libraries WHERE id = ?').get(id) as LibraryRow | undefined;
    if (!lib) return Promise.reject(new Error('library not found'));
    const p = this.doScan(lib).finally(() => this.running.delete(id));
    this.running.set(id, p);
    return p;
  }

  private async doScan(lib: LibraryRow): Promise<ScanProgress> {
    const { db, settings, log, hub } = this.ctx;
    const prog: ScanProgress = { libraryId: lib.id, path: lib.path, status: 'running', found: 0, processed: 0, added: 0, updated: 0, missing: 0 };
    let lastEmit = 0;
    const emit = (force = false) => {
      if (force || Date.now() - lastEmit > 250) {
        lastEmit = Date.now();
        hub.emit({ type: 'scan', data: { ...prog } });
      }
    };
    emit(true);

    if (!fs.existsSync(lib.path)) {
      prog.status = 'error';
      prog.error = 'Folder not found or drive not connected (existing movies were left untouched)';
      emit(true);
      return prog;
    }

    const minBytes = settings.get('minFileSizeMB') * 1024 * 1024;
    const seen = new Set<string>();
    const newIds: number[] = [];

    for await (const { file, siblings } of walk(lib.path)) {
      prog.found++;
      prog.current = path.basename(file);
      emit();
      try {
        const st = await fsp.stat(file);
        const parsed = parseMovieFilename(file);
        if (st.size < minBytes || parsed.isSample) continue;
        seen.add(file);
        const res = await this.processFile(lib, file, st, siblings);
        if (res === 'added') {
          prog.added++;
        } else if (res === 'updated') prog.updated++;
        if (typeof res === 'object') {
          prog.added++;
          newIds.push(res.id);
        }
      } catch (e) {
        log.warn({ err: (e as Error).message, file }, 'scan: skipping file');
      } finally {
        prog.processed++;
      }
    }

    // mark vanished files as missing (do not delete — keeps metadata + history)
    const rows = db.prepare('SELECT id, file_path FROM movies WHERE library_id = ? AND missing = 0').all(lib.id) as Pick<MovieRow, 'id' | 'file_path'>[];
    const markMissing = db.prepare('UPDATE movies SET missing = 1, updated_at = ? WHERE id = ?');
    for (const r of rows) {
      if (!seen.has(r.file_path) && !fs.existsSync(r.file_path)) {
        markMissing.run(nowIso(), r.id);
        prog.missing++;
      }
    }
    db.prepare('UPDATE libraries SET last_scan_at = ? WHERE id = ?').run(nowIso(), lib.id);
    prog.status = 'done';
    prog.current = undefined;
    emit(true);
    hub.emit({ type: 'movies-changed', data: {} });

    for (const id of newIds) {
      this.ctx.metaJobs.add(`enrich:${id}`, () => enrichMovie(this.ctx, id));
      if (settings.get('generateSprites')) queueSprites(this.ctx, id);
    }
    log.info({ library: lib.path, ...prog }, 'scan finished');
    return prog;
  }

  /** Returns 'skip' | 'updated' | {id} for new rows. */
  private async processFile(lib: LibraryRow, file: string, st: fs.Stats, siblings: string[]): Promise<'skip' | 'updated' | 'added' | { id: number }> {
    const { db, settings } = this.ctx;
    const mtime = Math.floor(st.mtimeMs);
    const existing = db.prepare('SELECT * FROM movies WHERE file_path = ?').get(file) as MovieRow | undefined;

    if (existing && existing.file_size === st.size && existing.mtime === mtime) {
      if (existing.missing || existing.library_id !== lib.id)
        db.prepare('UPDATE movies SET missing = 0, library_id = ? WHERE id = ?').run(lib.id, existing.id);
      this.syncSidecars(existing.id, file, siblings, null);
      return 'skip';
    }

    const hash = await partialHash(file, st.size);
    if (existing) {
      const probe = await probeFile(this.ctx.ffmpeg.ffprobe, file);
      db.prepare('UPDATE movies SET file_size=?, mtime=?, partial_hash=?, probe=?, missing=0, sprite_ready=0, optimized_path=NULL, updated_at=? WHERE id=?')
        .run(st.size, mtime, hash, JSON.stringify(probe), nowIso(), existing.id);
      this.syncSidecars(existing.id, file, siblings, probe);
      return 'updated';
    }

    // renamed / moved file? match by partial hash + size against rows whose file is gone
    const candidates = db.prepare('SELECT * FROM movies WHERE partial_hash = ? AND file_size = ?').all(hash, st.size) as MovieRow[];
    const moved = candidates.find((c) => c.missing || !fs.existsSync(c.file_path));
    if (moved) {
      db.prepare('UPDATE movies SET file_path=?, library_id=?, mtime=?, missing=0, updated_at=? WHERE id=?').run(file, lib.id, mtime, nowIso(), moved.id);
      this.syncSidecars(moved.id, file, siblings, probeFromRow(moved));
      return 'updated';
    }

    const probe = await probeFile(this.ctx.ffmpeg.ffprobe, file);
    if (!probe.video) throw new Error('no video stream');
    const c = classifyFile(file);
    const now = nowIso();
    // a new episode of a show the host already published/matched inherits that
    const sibling = c.seriesKey
      ? (db.prepare('SELECT published, series_tmdb_id, series_title, title_source FROM movies WHERE series_key = ? ORDER BY published DESC LIMIT 1').get(c.seriesKey) as
          | { published: number; series_tmdb_id: number | null; series_title: string; title_source: string }
          | undefined)
      : undefined;
    const published = settings.get('autoPublish') || sibling?.published ? 1 : 0;
    const title = sibling && sibling.title_source !== 'file' ? sibling.series_title : c.title;
    const info = db
      .prepare(
        `INSERT INTO movies (library_id, file_path, file_size, mtime, partial_hash, title, year, runtime_min, probe, published, added_at, updated_at,
           media_type, series_key, series_title, season, episode, episode_title, series_tmdb_id, title_source)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(lib.id, file, st.size, mtime, hash, title, c.year, probe.duration ? Math.round(probe.duration / 60) : null,
        JSON.stringify(probe), published, now, now,
        c.mediaType, c.seriesKey, sibling && sibling.title_source !== 'file' ? sibling.series_title : c.seriesTitle, c.season, c.episode, c.episodeTitle,
        sibling?.series_tmdb_id ?? null, sibling && sibling.title_source !== 'file' ? sibling.title_source : 'file');
    const id = Number(info.lastInsertRowid);
    this.syncSidecars(id, file, siblings, probe);
    return { id };
  }

  /** Refresh subtitle rows: sidecars always, embedded only when a fresh probe is given. */
  private syncSidecars(movieId: number, file: string, siblings: string[], probe: ProbeInfo | null) {
    const { db } = this.ctx;
    const dir = path.dirname(file);
    const video = path.basename(file);
    const tx = db.transaction(() => {
      db.prepare("DELETE FROM subtitles WHERE movie_id = ? AND source = 'sidecar'").run(movieId);
      const ins = db.prepare('INSERT INTO subtitles (movie_id, source, path_or_index, language, codec, title, forced, image) VALUES (?,?,?,?,?,?,?,?)');
      for (const s of siblings) {
        if (!isSubtitleFile(s)) continue;
        const m = sidecarLanguage(video, s);
        if (!m.match) continue;
        ins.run(movieId, 'sidecar', path.join(dir, s), m.language, path.extname(s).slice(1).toLowerCase(), null, m.forced ? 1 : 0, 0);
      }
      if (probe) {
        db.prepare("DELETE FROM subtitles WHERE movie_id = ? AND source = 'embedded'").run(movieId);
        for (const s of probe.subtitles) {
          if (!s.image && !TEXT_SUBS.has(s.codec)) continue;
          ins.run(movieId, 'embedded', String(s.index), s.language ?? null, s.codec, s.title ?? null, s.forced ? 1 : 0, s.image ? 1 : 0);
        }
      }
    });
    tx();
  }
}

function probeFromRow(r: MovieRow): ProbeInfo | null {
  try {
    return r.probe ? (JSON.parse(r.probe) as ProbeInfo) : null;
  } catch {
    return null;
  }
}
