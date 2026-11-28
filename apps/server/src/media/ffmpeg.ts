import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { run } from '../utils/proc.js';

export interface FfmpegInfo {
  ffmpeg: string;
  ffprobe: string;
  source: 'env' | 'system' | 'tools' | 'bundled' | 'none';
  version: string | null;
  nvenc: boolean;
  gpuName: string | null;
}

const require = createRequire(import.meta.url);
const exe = process.platform === 'win32' ? '.exe' : '';

async function works(bin: string): Promise<string | null> {
  const r = await run(bin, ['-hide_banner', '-version'], { timeoutMs: 8000 });
  if (r.code !== 0) return null;
  return r.stdout.split('\n')[0]?.trim() ?? 'unknown';
}

function bundled(): { ffmpeg?: string; ffprobe?: string } {
  const out: { ffmpeg?: string; ffprobe?: string } = {};
  try {
    const p = require('ffmpeg-static') as string | null;
    if (p && fs.existsSync(p)) out.ffmpeg = p;
  } catch {
    /* optional */
  }
  try {
    const p = (require('ffprobe-static') as { path: string }).path;
    if (p && fs.existsSync(p)) out.ffprobe = p;
  } catch {
    /* optional */
  }
  return out;
}

export async function hasNvenc(ffmpeg: string): Promise<boolean> {
  const enc = await run(ffmpeg, ['-hide_banner', '-encoders'], { timeoutMs: 10000 });
  if (!enc.stdout.includes('h264_nvenc')) return false;
  // 1-second real test encode – the encoder being compiled in doesn't mean a GPU/driver is present
  const t = await run(
    ffmpeg,
    ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=320x240:d=1', '-c:v', 'h264_nvenc', '-f', 'null', '-'],
    { timeoutMs: 20000 },
  );
  return t.code === 0;
}

export async function gpuName(): Promise<string | null> {
  const r = await run('nvidia-smi', ['--query-gpu=name', '--format=csv,noheader'], { timeoutMs: 5000 });
  return r.code === 0 ? r.stdout.split('\n')[0].trim() || null : null;
}

export async function detectFfmpeg(root: string): Promise<FfmpegInfo> {
  const candidates: { ffmpeg: string; ffprobe: string; source: FfmpegInfo['source'] }[] = [];
  if (process.env.LANFLIX_FFMPEG)
    candidates.push({
      ffmpeg: process.env.LANFLIX_FFMPEG,
      ffprobe: process.env.LANFLIX_FFPROBE ?? path.join(path.dirname(process.env.LANFLIX_FFMPEG), 'ffprobe' + exe),
      source: 'env',
    });
  candidates.push({ ffmpeg: 'ffmpeg', ffprobe: 'ffprobe', source: 'system' });
  const toolsBin = path.join(root, 'tools', 'ffmpeg', 'bin');
  candidates.push({ ffmpeg: path.join(toolsBin, 'ffmpeg' + exe), ffprobe: path.join(toolsBin, 'ffprobe' + exe), source: 'tools' });
  const b = bundled();
  if (b.ffmpeg && b.ffprobe) candidates.push({ ffmpeg: b.ffmpeg, ffprobe: b.ffprobe, source: 'bundled' });

  let fallback: FfmpegInfo | null = null;
  for (const c of candidates) {
    const version = await works(c.ffmpeg);
    if (!version || !(await works(c.ffprobe))) continue;
    const nvenc = await hasNvenc(c.ffmpeg);
    const info: FfmpegInfo = { ...c, version, nvenc, gpuName: null };
    if (nvenc) {
      info.gpuName = await gpuName();
      return info;
    }
    fallback ??= info;
  }
  return fallback ?? { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe', source: 'none', version: null, nvenc: false, gpuName: null };
}
