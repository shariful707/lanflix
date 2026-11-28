import type { FastifyInstance } from 'fastify';
import { CollectionCreate, CollectionOrder, CollectionPatch } from '@lanflix/shared';
import type { Ctx } from '../../context.js';
import { idParam, notFound, parse } from '../../utils/http.js';

interface CollectionRow {
  id: number;
  name: string;
  sort_order: number;
  visible: number;
}

export const collectionRoutes = (ctx: Ctx) => async (app: FastifyInstance) => {
  const { db } = ctx;
  const out = (c: CollectionRow) => ({
    id: c.id,
    name: c.name,
    sortOrder: c.sort_order,
    visible: !!c.visible,
    movieIds: (db.prepare('SELECT movie_id FROM collection_items WHERE collection_id = ? ORDER BY sort_order').all(c.id) as { movie_id: number }[]).map(
      (r) => r.movie_id,
    ),
  });
  const must = (id: number) => {
    const c = db.prepare('SELECT * FROM collections WHERE id = ?').get(id) as CollectionRow | undefined;
    if (!c) throw notFound('Collection not found');
    return c;
  };

  app.get('/collections', async () => (db.prepare('SELECT * FROM collections ORDER BY sort_order, id').all() as CollectionRow[]).map(out));

  app.post('/collections', async (req, reply) => {
    const b = parse(CollectionCreate, req.body);
    const max = (db.prepare('SELECT COALESCE(MAX(sort_order), -1) m FROM collections').get() as { m: number }).m;
    const info = db.prepare('INSERT INTO collections (name, sort_order, visible) VALUES (?,?,?)').run(b.name, max + 1, b.visible ? 1 : 0);
    reply.code(201);
    return out(must(Number(info.lastInsertRowid)));
  });

  app.patch('/collections/:id', async (req) => {
    const id = idParam((req.params as { id: string }).id);
    must(id);
    const b = parse(CollectionPatch, req.body);
    db.transaction(() => {
      if (b.name !== undefined) db.prepare('UPDATE collections SET name = ? WHERE id = ?').run(b.name, id);
      if (b.visible !== undefined) db.prepare('UPDATE collections SET visible = ? WHERE id = ?').run(b.visible ? 1 : 0, id);
      if (b.movieIds) {
        db.prepare('DELETE FROM collection_items WHERE collection_id = ?').run(id);
        const ins = db.prepare('INSERT OR IGNORE INTO collection_items (collection_id, movie_id, sort_order) SELECT ?, id, ? FROM movies WHERE id = ?');
        b.movieIds.forEach((mid, i) => ins.run(id, i, mid));
      }
    })();
    return out(must(id));
  });

  app.delete('/collections/:id', async (req) => {
    const id = idParam((req.params as { id: string }).id);
    db.prepare('DELETE FROM collections WHERE id = ?').run(id);
    return { ok: true };
  });

  app.put('/collections/order', async (req) => {
    const { ids } = parse(CollectionOrder, req.body);
    const st = db.prepare('UPDATE collections SET sort_order = ? WHERE id = ?');
    db.transaction(() => ids.forEach((id, i) => st.run(i, id)))();
    return { ok: true };
  });
};
