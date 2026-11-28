import type { Logger } from 'pino';
import type { Paths, CachePaths } from './config/paths.js';
import type { DB } from './db/index.js';
import type { SettingsStore } from './config/settings.js';
import type { Hub } from './ws/hub.js';
import type { FfmpegInfo } from './media/ffmpeg.js';
import type { JobQueue } from './utils/jobs.js';
import type { Scanner } from './library/scanner.js';
import type { StreamManager } from './media/hls.js';
import type { LibraryWatcher } from './library/watcher.js';

export interface Ctx {
  version: string;
  paths: Paths;
  cache: CachePaths;
  db: DB;
  settings: SettingsStore;
  log: Logger;
  hub: Hub;
  ffmpeg: FfmpegInfo;
  /** quick jobs: TMDB lookups, frame grabs */
  metaJobs: JobQueue;
  /** heavy jobs: sprites, optimized MP4s */
  heavyJobs: JobQueue;
  scanner: Scanner;
  streams: StreamManager;
  watcher: LibraryWatcher;
}
