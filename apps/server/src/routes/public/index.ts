import type { FastifyInstance } from 'fastify';
import type { Ctx } from '../../context.js';
import { infoRoutes } from './info.js';
import { profileRoutes } from './profiles.js';
import { catalogRoutes } from './catalog.js';
import { streamRoutes } from './stream.js';

export const publicRoutes = (ctx: Ctx) => async (app: FastifyInstance) => {
  await app.register(infoRoutes(ctx));
  await app.register(profileRoutes(ctx));
  await app.register(catalogRoutes(ctx));
  await app.register(streamRoutes(ctx));
};
