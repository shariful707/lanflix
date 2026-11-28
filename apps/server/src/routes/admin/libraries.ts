import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { LibraryCreate, LibraryPatch } from '@lanflix/shared';
import type { Ctx } from '../../context.js';
import { HttpError, idParam, notFound, parse } from '../../utils/http.js';
import type { LibraryRow } from '../../library/scanner.js';
import { nowIso } from '../../db/index.js';

function listDrives(): string[] {
  if (process.platform !== 'win32') return ['/'];
  const out: string[] = [];
  for (let c = 67; c <= 90; c++) {
    // C..Z (skip floppy A/B)
    const d = `${String.fromCharCode(c)}:\\`;
    try {
      fs.accessSync(d);
      out.push(d);
    } catch {
      /* not present */
    }
  }
  return out;
}

const HIDDEN = /^(\$|System Volume Information$|Recovery$|PerfLogs$|Config\.Msi$|\.)/i;

export const libraryRoutes = (ctx: Ctx) => async (app: FastifyInstance) => {
  const { db } = ctx;

  const withCounts = (l: LibraryRow) => {
    const n = db.prepare('SELECT COUNT(*) n FROM movies WHERE library_id = ? AND missing = 0').get(l.id) as { n: number };
    return {
      id: l.id,
      path: l.path,
      enabled: !!l.enabled,
      lastScanAt: l.last_scan_at,
      movieCount: n.n,
      available: fs.existsSync(l.path),
      scanning: ctx.scanner.isRunning(l.id),
    };
  };

  app.get('/libraries', async () => (db.prepare('SELECT * FROM libraries ORDER BY id').all() as LibraryRow[]).map(withCounts));

  app.post('/libraries', async (req, reply) => {
    const { path: p } = parse(LibraryCreate, req.body);
    if (p.startsWith('\\\\') || p.startsWith('//')) throw new HttpError(400, 'Network (UNC) paths are not supported — use a local drive');
    const full = path.resolve(p);
    if (!fs.existsSync(full) || !fs.statSync(full).isDirectory()) throw new HttpError(400, 'Folder not found');
    const dupe = db.prepare('SELECT id FROM libraries WHERE path = ?').get(full);
    if (dupe) throw new HttpError(409, 'That folder is already a library');
    const info = db.prepare('INSERT INTO libraries (path, enabled) VALUES (?, 1)').run(full);
    const id = Number(info.lastInsertRowid);
    ctx.watcher.refresh();
    void ctx.scanner.scanLibrary(id).catch(() => undefined);
    reply.code(201);
    return withCounts(db.prepare('SELECT * FROM libraries WHERE id = ?').get(id) as LibraryRow);
  });

  app.patch('/libraries/:id', async (req) => {
    const id = idParam((req.params as { id: string }).id);
    const b = parse(LibraryPatch, req.body);
    if (b.enabled !== undefined) db.prepare('UPDATE libraries SET enabled = ? WHERE id = ?').run(b.enabled ? 1 : 0, id);
    ctx.watcher.refresh();
    const l = db.prepare('SELECT * FROM libraries WHERE id = ?').get(id) as LibraryRow | undefined;
    if (!l) throw notFound();
    return withCounts(l);
  });

  app.delete('/libraries/:id', async (req) => {
    const id = idParam((req.params as { id: string }).id);
    // keep movie rows (history/metadata) but flag them missing; re-adding the folder restores them
    db.prepare('UPDATE movies SET missing = 1, library_id = NULL, updated_at = ? WHERE library_id = ?').run(nowIso(), id);
    db.prepare('DELETE FROM libraries WHERE id = ?').run(id);
    ctx.watcher.refresh();
    ctx.hub.emit({ type: 'movies-changed', data: {} });
    return { ok: true };
  });

  app.post('/libraries/:id/scan', async (req) => {
    const id = idParam((req.params as { id: string }).id);
    if (!db.prepare('SELECT 1 FROM libraries WHERE id = ?').get(id)) throw notFound();
    void ctx.scanner.scanLibrary(id).catch(() => undefined);
    return { started: true };
  });

  app.post('/libraries/scan-all', async () => {
    void ctx.scanner.scanAll().catch(() => undefined);
    return { started: true };
  });

  app.get('/fs/browse', async (req) => {
    const q = (req.query as { path?: string }).path;
    if (!q) {
      return { path: null, parent: null, dirs: listDrives().map((d) => ({ name: d, path: d })), home: os.homedir() };
    }
    if (q.startsWith('\\\\') || q.startsWith('//')) throw new HttpError(400, 'Network paths are not supported');
    const full = path.resolve(q);
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(full, { withFileTypes: true });
    } catch {
      throw new HttpError(400, 'Cannot open that folder');
    }
    const dirs = entries
      .filter((e) => e.isDirectory() && !HIDDEN.test(e.name))
      .map((e) => ({ name: e.name, path: path.join(full, e.name) }))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    const parent = path.dirname(full);
    return { path: full, parent: parent === full ? null : parent, dirs, home: os.homedir() };
  });
};
