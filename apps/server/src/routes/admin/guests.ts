import type { FastifyInstance } from 'fastify';
import { ProfileUpdate } from '@lanflix/shared';
import type { Ctx } from '../../context.js';
import { idParam, notFound, parse } from '../../utils/http.js';

export const guestRoutes = (ctx: Ctx) => async (app: FastifyInstance) => {
  const { db } = ctx;

  app.get('/profiles', async () =>
    db
      .prepare(
        `SELECT p.*, (SELECT COUNT(*) FROM watch_progress w WHERE w.profile_id = p.id) AS watched,
                (SELECT COUNT(*) FROM my_list l WHERE l.profile_id = p.id) AS listed
         FROM profiles p ORDER BY p.created_at`,
      )
      .all()
      .map((r: any) => ({
        id: r.id,
        name: r.name,
        avatar: r.avatar,
        createdAt: r.created_at,
        lastSeenAt: r.last_seen_at,
        watched: r.watched,
        listed: r.listed,
      })),
  );

  app.patch('/profiles/:id', async (req) => {
    const id = idParam((req.params as { id: string }).id);
    const b = parse(ProfileUpdate, req.body);
    if (!db.prepare('SELECT 1 FROM profiles WHERE id = ?').get(id)) throw notFound();
    if (b.name !== undefined) db.prepare('UPDATE profiles SET name = ? WHERE id = ?').run(b.name, id);
    if (b.avatar !== undefined) db.prepare('UPDATE profiles SET avatar = ? WHERE id = ?').run(b.avatar, id);
    return { ok: true };
  });

  app.delete('/profiles/:id', async (req) => {
    const id = idParam((req.params as { id: string }).id);
    db.prepare('DELETE FROM profiles WHERE id = ?').run(id);
    return { ok: true };
  });

  app.get('/profiles/:id/history', async (req) => {
    const id = idParam((req.params as { id: string }).id);
    return db
      .prepare(
        `SELECT w.movie_id, m.title, m.year, w.position_sec, w.duration_sec, w.completed, w.updated_at
         FROM watch_progress w JOIN movies m ON m.id = w.movie_id WHERE w.profile_id = ? ORDER BY w.updated_at DESC`,
      )
      .all(id)
      .map((r: any) => ({
        movieId: r.movie_id,
        title: r.title,
        year: r.year,
        positionSec: r.position_sec,
        durationSec: r.duration_sec,
        completed: !!r.completed,
        updatedAt: r.updated_at,
      }));
  });
};
