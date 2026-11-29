import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { ServerInfo } from '@lanflix/shared';
import type { Ctx } from '../../context.js';
import { isSafeFileName } from '../../utils/fs.js';
import { sendFile } from '../../utils/send.js';
import { isLocalAddress } from '../../utils/net.js';
import { isAllowedHost } from '../../auth/admin.js';

export const infoRoutes = (ctx: Ctx) => async (app: FastifyInstance) => {
  app.get('/server-info', async (): Promise<ServerInfo> => {
    const s = ctx.settings.all;
    return { name: s.serverName, open: s.cinemaOpen, accentColor: s.accentColor, version: ctx.version };
  });

  /**
   * Who is watching right now - read-only, for the tray app on the host PC.
   * Only answers requests made on this PC itself (loopback + known host name),
   * so guests on the Wi-Fi and DNS-rebinding pages can't read it.
   */
  app.get('/local/now-watching', async (req, reply) => {
    if (!isLocalAddress(req.ip) || !isAllowedHost(req.headers.host)) {
      return reply.code(403).send({ error: 'forbidden', message: 'Only available on the host PC.' });
    }
    return {
      streams: ctx.streams.list().map((s) => ({
        id: s.id,
        movieTitle: s.movieTitle,
        profileName: s.profileName,
        device: s.device,
        startedAt: s.startedAt,
      })),
    };
  });

  app.get('/images/:file', async (req, reply) => {
    const { file } = req.params as { file: string };
    if (!isSafeFileName(file))
      return reply.code(400).send({ error: 'bad_request', message: 'Invalid file name' });
    return sendFile(reply, path.join(ctx.paths.images, file), 'public, max-age=604800');
  });
};
