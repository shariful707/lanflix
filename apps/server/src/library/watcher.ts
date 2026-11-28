import chokidar, { type FSWatcher } from 'chokidar';
import type { Ctx } from '../context.js';
import { isSubtitleFile, isVideoFile } from './parser.js';
import type { LibraryRow } from './scanner.js';

/** Watches enabled library folders and triggers a debounced rescan on changes. */
export class LibraryWatcher {
  private watchers = new Map<number, FSWatcher>();
  private timers = new Map<number, NodeJS.Timeout>();

  constructor(private ctx: Ctx) {}

  refresh() {
    this.close();
    if (!this.ctx.settings.get('autoScan')) return;
    const libs = this.ctx.db.prepare('SELECT * FROM libraries WHERE enabled = 1').all() as LibraryRow[];
    for (const lib of libs) {
      try {
        const w = chokidar.watch(lib.path, {
          ignoreInitial: true,
          persistent: true,
          awaitWriteFinish: { stabilityThreshold: 8000, pollInterval: 1000 },
          ignored: (p, stats) => !!stats?.isFile() && !isVideoFile(p) && !isSubtitleFile(p),
          ignorePermissionErrors: true,
        });
        const trigger = () => this.schedule(lib.id);
        w.on('add', trigger).on('unlink', trigger).on('change', trigger).on('unlinkDir', trigger);
        w.on('error', (e) => this.ctx.log.warn({ err: String(e), path: lib.path }, 'watcher error'));
        this.watchers.set(lib.id, w);
      } catch (e) {
        this.ctx.log.warn({ err: String(e), path: lib.path }, 'could not watch library');
      }
    }
  }

  private schedule(libraryId: number) {
    clearTimeout(this.timers.get(libraryId));
    this.timers.set(
      libraryId,
      setTimeout(() => {
        this.timers.delete(libraryId);
        this.ctx.scanner.scanLibrary(libraryId).catch(() => undefined);
      }, 5000),
    );
  }

  close() {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    for (const w of this.watchers.values()) void w.close();
    this.watchers.clear();
  }
}
