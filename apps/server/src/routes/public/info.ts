import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { ServerInfo } from '@lanflix/shared';
import type { Ctx } from '../../context.js';
import { isSafeFileName } from '../../utils/fs.js';
import { sendFile } from '../../utils/send.js';

export const infoRoutes = (ctx: Ctx) => async (app: FastifyInstance) => {
  app.get('/server-info', async (): Promise<ServerInfo> => {
    const s = ctx.settings.all;
    return { name: s.serverName, open: s.cinemaOpen, accentColor: s.accentColor, version: ctx.version };
  });

  app.get('/images/:file', async (req, reply) => {
    const { file } = req.params as { file: string };
    if (!isSafeFileName(file)) return reply.code(400).send({ error: 'bad_request', message: 'Invalid file name' });
    return sendFile(reply, path.join(ctx.paths.images, file), 'public, max-age=604800');
  });
};
