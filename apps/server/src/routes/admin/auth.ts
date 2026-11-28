import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { LoginBody, SetupBody } from '@lanflix/shared';
import type { Ctx } from '../../context.js';
import { HttpError, parse } from '../../utils/http.js';
import { ADMIN_COOKIE, createSession, deleteSession, hashPassword, isValidSession, sessionIdFrom, verifyPassword } from '../../auth/admin.js';

export const authRoutes = (ctx: Ctx) => async (app: FastifyInstance) => {
  const { db, settings } = ctx;

  const issue = (reply: FastifyReply) => {
    const s = createSession(db);
    reply.setCookie(ADMIN_COOKIE, s.id, {
      httpOnly: true,
      sameSite: 'strict',
      path: '/',
      signed: true,
      secure: false,
      expires: s.expires,
    });
  };

  app.get('/status', async (req) => ({
    setupDone: settings.setupDone,
    authenticated: isValidSession(db, sessionIdFrom(req)),
    serverName: settings.get('serverName'),
  }));

  app.post('/setup', async (req, reply) => {
    if (settings.setupDone) throw new HttpError(409, 'Setup has already been completed', 'setup_done');
    const b = parse(SetupBody, req.body);
    const libs: string[] = [];
    for (const p of b.libraries) {
      const full = path.resolve(p);
      if (!fs.existsSync(full) || !fs.statSync(full).isDirectory()) throw new HttpError(400, `Folder not found: ${p}`);
      libs.push(full);
    }
    settings.setInternal('adminPasswordHash', await hashPassword(b.password));
    const patch: Record<string, unknown> = {};
    if (b.serverName) patch.serverName = b.serverName;
    if (b.tmdbApiKey !== undefined) patch.tmdbApiKey = b.tmdbApiKey.trim();
    if (Object.keys(patch).length) settings.patch(patch);
    const ins = db.prepare('INSERT OR IGNORE INTO libraries (path, enabled) VALUES (?, 1)');
    for (const l of libs) ins.run(l);
    issue(reply);
    if (libs.length) {
      ctx.watcher.refresh();
      void ctx.scanner.scanAll().catch((e) => ctx.log.error({ err: e }, 'initial scan failed'));
    }
    return { ok: true };
  });

  app.post('/login', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { password } = parse(LoginBody, req.body);
    const h = settings.getInternal('adminPasswordHash');
    if (!h) throw new HttpError(409, 'Run the setup wizard first', 'setup_required');
    if (!(await verifyPassword(h, password))) throw new HttpError(401, 'Wrong password', 'bad_password');
    issue(reply);
    return { ok: true };
  });

  app.post('/logout', async (req, reply) => {
    const id = sessionIdFrom(req);
    if (id) deleteSession(db, id);
    reply.clearCookie(ADMIN_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.post('/password', async (req) => {
    const b = parse(SetupBody.pick({ password: true }), req.body);
    settings.setInternal('adminPasswordHash', await hashPassword(b.password));
    return { ok: true };
  });
};
