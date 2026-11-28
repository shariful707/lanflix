import type { ProbeInfo } from '@lanflix/shared';
import { run } from '../utils/proc.js';

const IMAGE_SUBS = new Set(['hdmv_pgs_subtitle', 'dvd_subtitle', 'dvb_subtitle', 'xsub', 'dvb_teletext']);
export const TEXT_SUBS = new Set(['subrip', 'ass', 'ssa', 'mov_text', 'webvtt', 'text', 'srt']);

function bitDepthOf(s: any): number {
  const raw = Number(s.bits_per_raw_sample);
  if (raw > 0) return raw;
  const pf = String(s.pix_fmt ?? '');
  if (/12(le|be)?$/.test(pf)) return 12;
  if (/10(le|be)?$/.test(pf) || pf.includes('p010')) return 10;
  if (/High 10/i.test(s.profile ?? '') || /Main 10/i.test(s.profile ?? '')) return 10;
  return 8;
}

function fps(rate?: string): number | undefined {
  if (!rate) return undefined;
  const [a, b] = rate.split('/').map(Number);
  return b ? a / b : a || undefined;
}

export function parseProbe(json: any): ProbeInfo {
  const streams: any[] = json.streams ?? [];
  const fmt = json.format ?? {};
  const vs = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const lang = (s: any) => {
    const l = s.tags?.language;
    return l && l !== 'und' ? String(l) : undefined;
  };
  const duration = Number(fmt.duration) || Number(vs?.duration) || 0;
  return {
    container: String(fmt.format_name ?? 'unknown'),
    duration,
    bitrate: Number(fmt.bit_rate) || 0,
    video: vs
      ? {
          index: vs.index,
          codec: String(vs.codec_name),
          profile: vs.profile,
          level: vs.level,
          bitDepth: bitDepthOf(vs),
          width: Number(vs.width) || 0,
          height: Number(vs.height) || 0,
          pixFmt: vs.pix_fmt,
          hdr: ['smpte2084', 'arib-std-b67'].includes(vs.color_transfer),
          fps: fps(vs.avg_frame_rate) ?? fps(vs.r_frame_rate),
        }
      : null,
    audio: streams
      .filter((s) => s.codec_type === 'audio')
      .map((s) => ({
        index: s.index,
        codec: String(s.codec_name),
        channels: Number(s.channels) || 2,
        language: lang(s),
        title: s.tags?.title,
        default: !!s.disposition?.default,
      })),
    subtitles: streams
      .filter((s) => s.codec_type === 'subtitle')
      .map((s) => ({
        index: s.index,
        codec: String(s.codec_name),
        language: lang(s),
        title: s.tags?.title,
        forced: !!s.disposition?.forced,
        default: !!s.disposition?.default,
        image: IMAGE_SUBS.has(String(s.codec_name)),
      })),
  };
}

export async function probeFile(ffprobe: string, file: string): Promise<ProbeInfo> {
  const r = await run(ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file], {
    timeoutMs: 60_000,
  });
  if (r.code !== 0) throw new Error(`ffprobe failed: ${r.stderr.trim().slice(0, 300)}`);
  return parseProbe(JSON.parse(r.stdout));
}

export function qualityBadge(p: ProbeInfo | null): '4K' | 'HD' | 'SD' | null {
  if (!p?.video) return null;
  const { width, height } = p.video;
  if (height >= 1600 || width >= 3200) return '4K';
  if (height >= 700 || width >= 1260) return 'HD';
  return 'SD';
}
