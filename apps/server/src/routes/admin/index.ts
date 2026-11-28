import type { FastifyInstance } from 'fastify';
import type { Ctx } from '../../context.js';
import { authRoutes } from './auth.js';
import { dashboardRoutes } from './dashboard.js';
import { libraryRoutes } from './libraries.js';
import { movieAdminRoutes } from './movies.js';
import { collectionRoutes } from './collections.js';
import { guestRoutes } from './guests.js';
import { settingsRoutes } from './settings.js';

export const adminRoutes = (ctx: Ctx) => async (app: FastifyInstance) => {
  await app.register(authRoutes(ctx));
  await app.register(dashboardRoutes(ctx));
  await app.register(libraryRoutes(ctx));
  await app.register(movieAdminRoutes(ctx));
  await app.register(collectionRoutes(ctx));
  await app.register(guestRoutes(ctx));
  await app.register(settingsRoutes(ctx));
};
