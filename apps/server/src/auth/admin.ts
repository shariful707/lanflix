import crypto from 'node:crypto';
import os from 'node:os';
import { hash, verify } from '@node-rs/argon2';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Ctx } from '../context.js';
import type { DB } from '../db/index.js';
import { isLocalAddress, lanAddresses } from '../utils/net.js';

export const ADMIN_COOKIE = 'lanflix_admin';
const SESSION_DAYS = 30;

export const hashPassword = (pw: string) => hash(pw, { memoryCost: 19456, timeCost: 2, parallelism: 1 });
export const verifyPassword = async (h: string, pw: string) => {
  try {
    return await verify(h, pw);
  } catch {
    return false;
  }
};

export function createSession(db: DB) {
  const id = crypto.randomBytes(32).toString('hex');
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_DAYS * 86400_000);
  db.prepare('INSERT INTO admin_sessions (id, created_at, expires_at) VALUES (?,?,?)').run(id, now.toISOString(), expires.toISOString());
  db.prepare('DELETE FROM admin_sessions WHERE expires_at < ?').run(now.toISOString());
  return { id, expires };
}

export function isValidSession(db: DB, id: string | null | undefined): boolean {
  if (!id) return false;
  const r = db.prepare('SELECT expires_at FROM admin_sessions WHERE id = ?').get(id) as { expires_at: string } | undefined;
  return !!r && r.expires_at > new Date().toISOString();
}

export function deleteSession(db: DB, id: string) {
  db.prepare('DELETE FROM admin_sessions WHERE id = ?').run(id);
}

export function sessionIdFrom(req: FastifyRequest): string | null {
  const raw = req.cookies?.[ADMIN_COOKIE];
  if (!raw) return null;
  const u = req.unsignCookie(raw);
  return u.valid ? u.value : null;
}

/** Routes under /api/admin that do not need a session (they still need the localhost check). */
const NO_SESSION = new Set(['/api/admin/status', '/api/admin/login', '/api/admin/setup']);

/**
 * Two-layer protection for every /api/admin/* route:
 *  1. "Allow admin only from this PC" (default ON) → 403 for non-loopback addresses, even with a valid session.
 *  2. Valid signed session cookie → otherwise 401.
 */
/** Host names this PC answers to. Anything else on an admin request = DNS-rebinding attempt. */
export function isAllowedHost(hostHeader: string | undefined): boolean {
  if (!hostHeader) return false;
  const host = hostHeader.replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase();
  if (['localhost', '127.0.0.1', '::1', 'lanflix.local'].includes(host)) return true;
  if (host === os.hostname().toLowerCase() || host === `${os.hostname().toLowerCase()}.local`) return true;
  return lanAddresses().some((a) => a.address === host);
}

export function adminGuard(ctx: Ctx) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    if (!isAllowedHost(req.headers.host)) {
      return reply.code(403).send({ error: 'forbidden', message: 'Unknown host name.' });
    }
    if (ctx.settings.get('adminLocalOnly') && !isLocalAddress(req.ip)) {
      return reply.code(403).send({ error: 'forbidden', message: 'The admin panel can only be opened on the host PC.' });
    }
    const route = req.routeOptions.url ?? req.url.split('?')[0];
    if (NO_SESSION.has(route)) return;
    // the setup wizard needs the folder browser before any password exists
    if (route === '/api/admin/fs/browse' && !ctx.settings.setupDone) return;
    if (!isValidSession(ctx.db, sessionIdFrom(req))) {
      return reply.code(401).send({ error: 'unauthorized', message: 'Please log in.' });
    }
  };
}
