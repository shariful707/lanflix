import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { run } from '../utils/proc.js';

/** Grab a frame at `at` seconds and save poster (2:3 crop) and/or backdrop (16:9) JPEGs. Returns file names. */
export async function grabFrame(
  ffmpeg: string,
  input: string,
  at: number,
  imagesDir: string,
  movieId: number,
  kinds: ('poster' | 'backdrop')[] = ['poster', 'backdrop'],
): Promise<{ poster?: string; backdrop?: string }> {
  const out: { poster?: string; backdrop?: string } = {};
  const tag = crypto.randomBytes(3).toString('hex');
  for (const kind of kinds) {
    const name = `frame_${movieId}_${kind}_${tag}.jpg`;
    const vf =
      kind === 'poster'
        ? "crop='min(iw,ih*2/3)':'min(ih,iw*3/2)',scale=500:750"
        : "scale=1280:-2";
    const r = await run(
      ffmpeg,
      ['-hide_banner', '-loglevel', 'error', '-y', '-ss', at.toFixed(2), '-i', input, '-frames:v', '1', '-vf', vf, '-q:v', '3', path.join(imagesDir, name)],
      { timeoutMs: 60_000 },
    );
    if (r.code === 0 && fs.existsSync(path.join(imagesDir, name))) out[kind] = name;
  }
  return out;
}

/** Save an uploaded data URL image. */
export function saveDataUrl(dataUrl: string, imagesDir: string, movieId: number, kind: string): string {
  const m = /^data:image\/(png|jpe?g|webp);base64,(.+)$/s.exec(dataUrl);
  if (!m) throw new Error('Unsupported image (use PNG, JPEG or WebP)');
  const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
  const name = `upload_${movieId}_${kind}_${crypto.randomBytes(3).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(imagesDir, name), Buffer.from(m[2], 'base64'));
  return name;
}

export function removeImage(imagesDir: string, name: string | null | undefined) {
  if (!name || !/^(frame|upload)_/.test(name)) return; // keep shared TMDB images
  try {
    fs.unlinkSync(path.join(imagesDir, name));
  } catch {
    /* ignore */
  }
}
