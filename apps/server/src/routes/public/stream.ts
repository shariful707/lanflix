import type { FastifyInstance } from 'fastify';
import { StreamStart } from '@lanflix/shared';
import type { Ctx } from '../../context.js';
import { HttpError, idParam, notFound, parse } from '../../utils/http.js';
import { BusyError, StreamError } from '../../media/hls.js';
import { getPublishedMovie } from '../../library/movies.js';
import { sendRange } from '../../utils/send.js';
import fs from 'node:fs';

export const streamRoutes = (ctx: Ctx) => async (app: FastifyInstance) => {
  const sm = ctx.streams;

  app.post('/stream/start', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const body = parse(StreamStart, req.body);
    try {
      return await sm.start(body, { ip: req.ip, userAgent: String(req.headers['user-agent'] ?? '') });
    } catch (e) {
      if (e instanceof BusyError) throw new HttpError(503, e.message, 'busy');
      if (e instanceof StreamError) throw new HttpError(404, e.message, 'stream');
      throw e;
    }
  });

  app.post('/stream/:sid/ping', async (req) => {
    const { sid } = req.params as { sid: string };
    const position = Number((req.body as { position?: number } | undefined)?.position);
    const res = sm.ping(sid, Number.isFinite(position) ? position : undefined);
    if (res === 'stopped by host') throw new HttpError(410, 'The host stopped this stream.', 'stopped_by_host');
    if (res !== true) throw notFound('Session ended');
    return { ok: true };
  });

  app.post('/stream/:sid/stop', async (req) => {
    const { sid } = req.params as { sid: string };
    sm.stop(sid, 'client stop');
    return { ok: true };
  });

  app.get('/stream/direct/:movieId', async (req, reply) => {
    const movieId = idParam((req.params as { movieId: string }).movieId);
    const movie = getPublishedMovie(ctx.db, movieId);
    if (!movie) throw notFound('Movie not found');
    const sid = (req.query as { sid?: string }).sid;
    let file = movie.file_path;
    if (sid) {
      const s = sm.get(sid);
      if (s && !s.ended && s.movieId === movieId) {
        sm.ping(sid);
        if (s.directFile && fs.existsSync(s.directFile)) file = s.directFile;
      }
    }
    return sendRange(req, reply, file);
  });

  app.get('/stream/:sid/index.m3u8', async (req, reply) => {
    const { sid } = req.params as { sid: string };
    try {
      const txt = await sm.playlist(sid);
      return reply.header('Content-Type', 'application/vnd.apple.mpegurl').header('Cache-Control', 'no-cache').send(txt);
    } catch (e) {
      if (e instanceof StreamError) throw new HttpError(e.message.startsWith('Transcode failed') ? 500 : 404, e.message, 'stream');
      throw e;
    }
  });

  app.get('/stream/:sid/:segment', async (req, reply) => {
    const { sid, segment } = req.params as { sid: string; segment: string };
    const file = await sm.segment(sid, segment);
    if (!file) throw notFound('Segment not available');
    return reply
      .header('Content-Type', 'video/mp2t')
      .header('Cache-Control', 'private, max-age=3600')
      .send(fs.createReadStream(file));
  });
};
