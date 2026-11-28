import fs from 'node:fs';
import path from 'node:path';
import type { FastifyReply, FastifyRequest } from 'fastify';

const TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.vtt': 'text/vtt; charset=utf-8',
  '.m3u8': 'application/vnd.apple.mpegurl',
  '.ts': 'video/mp2t',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/mp4',
  '.webm': 'video/webm',
};

export const contentType = (file: string) => TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';

export function sendFile(reply: FastifyReply, file: string, cache = 'public, max-age=86400') {
  let st: fs.Stats;
  try {
    st = fs.statSync(file);
  } catch {
    return reply.code(404).send({ error: 'not_found', message: 'Not found' });
  }
  if (!st.isFile()) return reply.code(404).send({ error: 'not_found', message: 'Not found' });
  return reply
    .header('Content-Type', contentType(file))
    .header('Content-Length', st.size)
    .header('Cache-Control', cache)
    .send(fs.createReadStream(file));
}

/** Serve a file honouring HTTP Range (206 Partial Content). */
export function sendRange(req: FastifyRequest, reply: FastifyReply, file: string) {
  let size: number;
  try {
    size = fs.statSync(file).size;
  } catch {
    return reply.code(404).send({ error: 'not_found', message: 'File not available' });
  }
  reply.header('Accept-Ranges', 'bytes').header('Content-Type', contentType(file)).header('Cache-Control', 'no-store');
  const range = req.headers.range;
  if (!range) return reply.header('Content-Length', size).send(fs.createReadStream(file));

  const m = /^bytes=(\d*)-(\d*)$/.exec(range.split(',')[0].trim());
  let start: number;
  let end: number;
  if (!m || (m[1] === '' && m[2] === '')) {
    return reply.code(416).header('Content-Range', `bytes */${size}`).send();
  }
  if (m[1] === '') {
    // suffix range: last N bytes
    const n = Number(m[2]);
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start >= size || start > end) return reply.code(416).header('Content-Range', `bytes */${size}`).send();
  return reply
    .code(206)
    .header('Content-Range', `bytes ${start}-${end}/${size}`)
    .header('Content-Length', end - start + 1)
    .send(fs.createReadStream(file, { start, end }));
}
