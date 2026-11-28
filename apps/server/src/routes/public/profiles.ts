import type { FastifyInstance } from 'fastify';
import { ListAdd, ProfileCreate, ProfileUpdate, ProgressBody, type Profile } from '@lanflix/shared';
import type { Ctx } from '../../context.js';
import { nowIso } from '../../db/index.js';
import { HttpError, idParam, notFound, parse } from '../../utils/http.js';
import { getMovie, getPublishedMovie, publishedMovies, type MovieRow } from '../../library/movies.js';
import { buildCatalog, itemCard, loadProgress } from '../../library/catalog.js';
import { dedupeItems } from './catalog.js';

interface ProfileRow {
  id: number;
  name: string;
  avatar: string;
  created_at: string;
  last_seen_at: string | null;
}
export const toProfile = (r: ProfileRow): Profile => ({
  id: r.id,
  name: r.name,
  avatar: r.avatar,
  createdAt: r.created_at,
  lastSeenAt: r.last_seen_at,
});

export const MAX_PROFILES = 20;
export const WATCHED_RATIO = 0.9;

export const profileRoutes = (ctx: Ctx) => async (app: FastifyInstance) => {
  const { db } = ctx;
  const getProfile = (id: number) => {
    const p = db.prepare('SELECT * FROM profiles WHERE id = ?').get(id) as ProfileRow | undefined;
    if (!p) throw notFound('Profile not found');
    return p;
  };

  app.get('/profiles', async () =>
    (db.prepare('SELECT * FROM profiles ORDER BY created_at').all() as ProfileRow[]).map(toProfile),
  );

  app.post('/profiles', async (req, reply) => {
    const b = parse(ProfileCreate, req.body);
    const n = (db.prepare('SELECT COUNT(*) n FROM profiles').get() as { n: number }).n;
    if (n >= MAX_PROFILES) throw new HttpError(400, `Maximum of ${MAX_PROFILES} profiles reached`);
    const info = db.prepare('INSERT INTO profiles (name, avatar, created_at, last_seen_at) VALUES (?,?,?,?)').run(b.name, b.avatar, nowIso(), nowIso());
    reply.code(201);
    return toProfile(getProfile(Number(info.lastInsertRowid)));
  });

  app.patch('/profiles/:id', async (req) => {
    const id = idParam((req.params as { id: string }).id);
    const b = parse(ProfileUpdate, req.body);
    getProfile(id);
    if (b.name !== undefined) db.prepare('UPDATE profiles SET name = ? WHERE id = ?').run(b.name, id);
    if (b.avatar !== undefined) db.prepare('UPDATE profiles SET avatar = ? WHERE id = ?').run(b.avatar, id);
    return toProfile(getProfile(id));
  });

  app.delete('/profiles/:id', async (req) => {
    const id = idParam((req.params as { id: string }).id);
    getProfile(id);
    db.prepare('DELETE FROM profiles WHERE id = ?').run(id);
    return { ok: true };
  });

  // ---- My List
  app.get('/profiles/:id/list', async (req) => {
    const id = idParam((req.params as { id: string }).id);
    getProfile(id);
    const rows = db
      .prepare(
        `SELECT m.* FROM my_list l JOIN movies m ON m.id = l.movie_id
         WHERE l.profile_id = ? AND m.published = 1 AND m.missing = 0 ORDER BY l.added_at DESC`,
      )
      .all(id) as MovieRow[];
    const items = buildCatalog(publishedMovies(db));
    const prog = loadProgress(db, id);
    return dedupeItems(rows, items).map((i) => itemCard(i, prog));
  });

  app.post('/profiles/:id/list', async (req) => {
    const id = idParam((req.params as { id: string }).id);
    const { movieId } = parse(ListAdd, req.body);
    getProfile(id);
    if (!getPublishedMovie(db, movieId)) throw notFound('Movie not found');
    db.prepare('INSERT OR IGNORE INTO my_list (profile_id, movie_id, added_at) VALUES (?,?,?)').run(id, movieId, nowIso());
    return { ok: true };
  });

  const removeFromList = async (req: any) => {
    const id = idParam(req.params.id);
    const movieId = idParam(req.params.movieId ?? req.body?.movieId);
    const m = getMovie(db, movieId);
    if (m?.series_key) {
      // a show is in the list if any of its episodes is – remove them all
      db.prepare('DELETE FROM my_list WHERE profile_id = ? AND movie_id IN (SELECT id FROM movies WHERE series_key = ?)').run(id, m.series_key);
    } else db.prepare('DELETE FROM my_list WHERE profile_id = ? AND movie_id = ?').run(id, movieId);
    return { ok: true };
  };
  app.delete('/profiles/:id/list/:movieId', removeFromList);
  app.delete('/profiles/:id/list', removeFromList);

  // ---- progress
  app.put('/profiles/:id/progress/:movieId', async (req) => {
    const p = req.params as { id: string; movieId: string };
    const id = idParam(p.id);
    const movieId = idParam(p.movieId);
    const b = parse(ProgressBody, req.body);
    getProfile(id);
    if (!getPublishedMovie(db, movieId)) throw notFound('Movie not found');
    const completed = b.durationSec > 0 && b.positionSec / b.durationSec >= WATCHED_RATIO ? 1 : 0;
    db.prepare(
      `INSERT INTO watch_progress (profile_id, movie_id, position_sec, duration_sec, completed, updated_at) VALUES (?,?,?,?,?,?)
       ON CONFLICT(profile_id, movie_id) DO UPDATE SET position_sec=excluded.position_sec, duration_sec=excluded.duration_sec,
       completed=excluded.completed, updated_at=excluded.updated_at`,
    ).run(id, movieId, completed ? 0 : b.positionSec, b.durationSec, completed, nowIso());
    db.prepare('UPDATE profiles SET last_seen_at = ? WHERE id = ?').run(nowIso(), id);
    return { ok: true, completed: !!completed };
  });

  app.get('/profiles/:id/progress/:movieId', async (req) => {
    const p = req.params as { id: string; movieId: string };
    const r = db
      .prepare('SELECT position_sec, duration_sec, completed FROM watch_progress WHERE profile_id = ? AND movie_id = ?')
      .get(idParam(p.id), idParam(p.movieId)) as { position_sec: number; duration_sec: number; completed: number } | undefined;
    return r ? { positionSec: r.position_sec, durationSec: r.duration_sec, completed: !!r.completed } : { positionSec: 0, durationSec: 0, completed: false };
  });
};
