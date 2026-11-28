import path from 'node:path';
import type { PlaybackDecision, ProbeInfo } from '@lanflix/shared';

/**
 * nvenc-full    CUDA decode → scale_cuda → NVENC (SDR, fastest)
 * nvenc-placebo CUDA decode → libplacebo (Vulkan GPU tone-mapping, handles Dolby Vision) → NVENC
 * nvenc-hdr     CUDA decode → scale_cuda to output size → CPU zscale tone-map at 1080p → NVENC
 * nvenc         CUDA decode → CPU filters → NVENC
 * cpu           libx264
 */
export type HwProfile = 'nvenc-full' | 'nvenc-placebo' | 'nvenc-hdr' | 'nvenc' | 'cpu';

/** Tone-mapped (HDR→SDR) output never goes above this – 4K tone-mapping is far too slow to stream. */
export const TONEMAP_MAX_HEIGHT = 1080;

export const HLS_TIME = 6;

export interface HlsPlan {
  input: string;
  probe: ProbeInfo;
  decision: PlaybackDecision;
  startTime: number;
  outDir: string;
  hw: HwProfile;
  surround: boolean;
}

/** Target video bitrate (kbps) for an output height. */
export function targetKbps(height: number): number {
  if (height >= 2000) return 18000;
  if (height >= 1400) return 10000;
  if (height >= 1000) return 6000;
  if (height >= 700) return 3000;
  if (height >= 540) return 2000;
  return 1400;
}

const CUDA_DECODABLE = new Set(['h264', 'hevc', 'vp9', 'av1']);

/** Ordered list of encoder strategies to try for a transcode (first that starts wins). */
export function hwLadder(probe: ProbeInfo, d: PlaybackDecision, nvenc: boolean, hwAccel: boolean): HwProfile[] {
  if (!nvenc || !hwAccel) return ['cpu'];
  const v = probe.video;
  const cudaOk = !!v && CUDA_DECODABLE.has(v.codec) && !(v.codec === 'h264' && v.bitDepth > 8);
  if (d.burnSubtitleIndex != null) return ['nvenc', 'cpu']; // overlay needs CPU frames
  if (d.tonemap) return cudaOk ? ['nvenc-placebo', 'nvenc-hdr', 'nvenc', 'cpu'] : ['nvenc', 'cpu'];
  return cudaOk ? ['nvenc-full', 'nvenc', 'cpu'] : ['nvenc', 'cpu'];
}

const TONEMAP = [
  'zscale=t=linear:npl=100',
  'format=gbrpf32le',
  'zscale=p=bt709',
  'tonemap=tonemap=hable:desat=0',
  'zscale=t=bt709:m=bt709:r=tv',
];

export function outputHeight(probe: ProbeInfo, d: PlaybackDecision): number {
  const src = probe.video?.height ?? 720;
  const h = Math.min(d.targetHeight ?? src, 2160, src);
  return d.tonemap ? Math.min(h, TONEMAP_MAX_HEIGHT) : h;
}

/** Build the FFmpeg argument list for an HLS remux/transcode. Pure – unit tested. */
export function buildHlsArgs(p: HlsPlan): string[] {
  const { probe, decision: d } = p;
  const v = probe.video;
  const args = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y'];
  const transcoding = d.video === 'transcode';

  if (transcoding && (p.hw === 'nvenc-full' || p.hw === 'nvenc-hdr')) args.push('-hwaccel', 'cuda', '-hwaccel_output_format', 'cuda');
  else if (transcoding && p.hw === 'nvenc-placebo') args.push('-init_hw_device', 'vulkan=vk', '-filter_hw_device', 'vk', '-hwaccel', 'cuda');
  else if (transcoding && p.hw === 'nvenc') args.push('-hwaccel', 'cuda');

  if (p.startTime > 0) args.push('-ss', p.startTime.toFixed(3));
  args.push('-i', p.input);

  // ---------- video
  let videoMapped = false;
  if (v) {
    if (!transcoding) {
      args.push('-map', `0:${v.index}`, '-c:v', 'copy');
      videoMapped = true;
    } else {
      const h = outputHeight(probe, d);
      const needScale = h < v.height;
      const kbps = targetKbps(h);
      const chain: string[] = [];
      if (p.hw === 'nvenc-full') {
        if (needScale) chain.push(`scale_cuda=-2:${h}:format=nv12`);
        else if (v.bitDepth > 8) chain.push('scale_cuda=format=nv12');
      } else if (p.hw === 'nvenc-placebo') {
        chain.push(
          'hwupload',
          `libplacebo=w=-2:h=${h}:tonemapping=bt.2390:colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv:format=yuv420p`,
          'hwdownload',
          'format=yuv420p',
        );
      } else if (p.hw === 'nvenc-hdr') {
        // shrink on the GPU first so the expensive float tone-map runs on 1080p, not 4K
        chain.push(`scale_cuda=-2:${h}:format=p010le`, 'hwdownload', 'format=p010le', ...TONEMAP, 'format=yuv420p');
      } else {
        // scale before tone-mapping: the float tone-map is the expensive part
        if (needScale) chain.push(`scale=-2:${h}:flags=bicubic`);
        if (d.tonemap) chain.push(...TONEMAP);
        chain.push('format=yuv420p');
      }

      if (d.burnSubtitleIndex != null) {
        const tail = chain.length ? `,${chain.join(',')}` : '';
        args.push('-filter_complex', `[0:${v.index}][0:${d.burnSubtitleIndex}]overlay=eof_action=pass${tail}[vout]`);
        args.push('-map', '[vout]');
      } else {
        args.push('-map', `0:${v.index}`);
        if (chain.length) args.push('-vf', chain.join(','));
      }
      videoMapped = true;

      if (p.hw === 'cpu') {
        args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-profile:v', 'high');
        args.push('-maxrate', `${Math.round(kbps * 1.5)}k`, '-bufsize', `${kbps * 2}k`);
      } else {
        args.push('-c:v', 'h264_nvenc', '-preset', 'p4', '-tune', 'll', '-rc', 'vbr', '-cq', '23');
        args.push('-b:v', `${kbps}k`, '-maxrate', `${Math.round(kbps * 1.5)}k`, '-bufsize', `${kbps * 2}k`);
        args.push('-profile:v', 'high', '-forced-idr', '1');
      }
      args.push('-force_key_frames', `expr:gte(t,n_forced*${HLS_TIME})`);
    }
  }
  if (!videoMapped) args.push('-vn');

  // ---------- audio
  if (d.audio === 'none' || d.audioIndex == null) args.push('-an');
  else {
    args.push('-map', `0:${d.audioIndex}`);
    if (d.audio === 'copy') args.push('-c:a', 'copy');
    else {
      const ch = probe.audio.find((a) => a.index === d.audioIndex)?.channels ?? 2;
      const six = p.surround && ch >= 6;
      args.push('-c:a', 'aac', '-ac', six ? '6' : '2', '-b:a', six ? '384k' : '192k');
    }
  }

  args.push('-sn', '-dn', '-map_metadata', '-1', '-map_chapters', '-1', '-max_muxing_queue_size', '4096');
  args.push(
    '-f', 'hls',
    '-hls_time', String(HLS_TIME),
    '-hls_list_size', '0',
    '-hls_playlist_type', 'event',
    '-hls_segment_type', 'mpegts',
    '-hls_flags', 'temp_file+independent_segments',
    '-hls_segment_filename', path.join(p.outDir, 'seg_%05d.ts'),
    path.join(p.outDir, 'index.m3u8'),
  );
  return args;
}

/** Args for the optional "web-optimized" MP4 pre-transcode. */
export function buildOptimizeArgs(input: string, probe: ProbeInfo, out: string, nvenc: boolean): string[] {
  const v = probe.video;
  const a = probe.audio[0];
  const args = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y'];
  if (nvenc) args.push('-hwaccel', 'cuda');
  args.push('-i', input);
  if (v) {
    const chain: string[] = [];
    if (v.hdr) chain.push(...TONEMAP);
    if (v.height > 1080) chain.push('scale=-2:1080');
    chain.push('format=yuv420p');
    args.push('-map', `0:${v.index}`, '-vf', chain.join(','));
    if (nvenc) args.push('-c:v', 'h264_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', '21', '-b:v', '6000k', '-maxrate', '9000k', '-bufsize', '12000k');
    else args.push('-c:v', 'libx264', '-preset', 'medium', '-crf', '21');
    args.push('-profile:v', 'high');
  }
  if (a) args.push('-map', `0:${a.index}`, '-c:a', 'aac', '-ac', '2', '-b:a', '192k');
  args.push('-sn', '-movflags', '+faststart', '-f', 'mp4', out);
  return args;
}
