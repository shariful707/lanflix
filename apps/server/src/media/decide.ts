import {
  ClientCaps,
  QUALITY_HEIGHT,
  type PlaybackDecision,
  type ProbeInfo,
  type Quality,
  type Settings,
} from '@lanflix/shared';

export interface DecideOptions {
  quality: Quality;
  guestMaxQuality: Settings['guestMaxQuality'];
  audioIndex?: number | null;
  burnSubtitleIndex?: number | null;
  /** file extension (lowercase, with dot) – used to tell .webm from .mkv */
  ext?: string;
}

const AUDIO_CAP: Record<string, keyof ClientCaps['audio']> = {
  aac: 'aac',
  mp3: 'mp3',
  ac3: 'ac3',
  eac3: 'eac3',
  opus: 'opus',
  flac: 'flac',
};

/** Codecs that are safe to *copy* into MPEG-TS HLS segments. */
const TS_SAFE_AUDIO = new Set(['aac', 'mp3']);

function heightCap(q: Quality | Settings['guestMaxQuality']): number | null {
  if (q === 'auto' || q === 'original') return null;
  return QUALITY_HEIGHT[q];
}

function videoSupported(v: NonNullable<ProbeInfo['video']>, caps: ClientCaps): string | null {
  switch (v.codec) {
    case 'h264':
      if (!caps.video.h264) return 'client cannot decode H.264';
      if (v.bitDepth > 8) return '10-bit H.264 is not supported by browsers';
      return null;
    case 'hevc':
      return caps.video.hevc ? null : 'client cannot decode HEVC';
    case 'av1':
      return caps.video.av1 ? null : 'client cannot decode AV1';
    case 'vp9':
      return caps.video.vp9 ? null : 'client cannot decode VP9';
    case 'vp8':
      return caps.containers.webm ? null : 'client cannot decode VP8';
    default:
      return `video codec ${v.codec} is not browser-playable`;
  }
}

function audioSupported(codec: string, caps: ClientCaps): boolean {
  if (codec === 'vorbis') return caps.containers.webm;
  const key = AUDIO_CAP[codec];
  return key ? caps.audio[key] : false;
}

function containerKind(probe: ProbeInfo, ext?: string): 'mp4' | 'webm' | 'other' {
  const f = probe.container.toLowerCase();
  if (f.includes('mp4') || f.includes('mov')) return 'mp4';
  if (f.includes('webm') && (ext === '.webm' || !f.includes('matroska'))) return 'webm';
  return 'other';
}

/**
 * Decide how a file should be delivered to a given client.
 *  1. direct   – serve bytes with HTTP Range
 *  2. remux    – copy video into HLS (audio copied or → AAC)
 *  3. transcode – re-encode video (NVENC/libx264) into HLS
 */
export function decidePlayback(probe: ProbeInfo, caps: ClientCaps, o: DecideOptions): PlaybackDecision {
  const reasons: string[] = [];
  const v = probe.video;

  // ---- choose audio track
  const defaultAudio = probe.audio.find((a) => a.default) ?? probe.audio[0] ?? null;
  const chosenAudio =
    (o.audioIndex != null ? probe.audio.find((a) => a.index === o.audioIndex) : undefined) ?? defaultAudio;
  const isDefaultAudio = !chosenAudio || chosenAudio === (probe.audio[0] ?? null);

  // ---- target height
  const caps2 = [heightCap(o.quality), heightCap(o.guestMaxQuality)].filter((x): x is number => x != null);
  const cap = caps2.length ? Math.min(...caps2) : null;
  const needsDownscale = !!(v && cap && v.height > cap + 8);
  const targetHeight = needsDownscale ? cap : null;

  // ---- video checks
  let videoReason = v ? videoSupported(v, caps) : null;
  const tonemap = !!(v?.hdr && !caps.video.hdr);
  if (tonemap) videoReason = videoReason ?? 'HDR source on an SDR client (tone-mapping)';
  if (needsDownscale) videoReason = videoReason ?? `downscaling to ${cap}p`;
  const burn = o.burnSubtitleIndex != null && probe.subtitles.some((s) => s.index === o.burnSubtitleIndex && s.image);
  if (burn) videoReason = videoReason ?? 'burning in image-based subtitles';

  const audioOk = chosenAudio ? audioSupported(chosenAudio.codec, caps) : true;
  if (chosenAudio && !audioOk) reasons.push(`audio codec ${chosenAudio.codec} not supported by client`);

  const container = containerKind(probe, o.ext);
  const containerOk = (container === 'mp4' && caps.containers.mp4) || (container === 'webm' && caps.containers.webm);

  const audioIndex = chosenAudio?.index ?? null;
  const audioMode = (copyable: boolean): PlaybackDecision['audio'] =>
    !chosenAudio ? 'none' : copyable ? 'copy' : 'transcode';

  // ---- 1. Direct play
  if (!videoReason && audioOk && containerOk && isDefaultAudio) {
    return {
      mode: 'direct',
      video: 'copy',
      audio: audioMode(true),
      audioIndex,
      targetHeight: null,
      burnSubtitleIndex: null,
      tonemap: false,
      reasons: ['compatible container and codecs'],
    };
  }
  if (!containerOk) reasons.push(`container ${probe.container} not directly playable`);
  if (!isDefaultAudio) reasons.push('non-default audio track selected');

  const tsAudioCopy = !!chosenAudio && audioOk && TS_SAFE_AUDIO.has(chosenAudio.codec);

  // ---- 2. Remux (video copy) – only H.264 is safe to copy into TS segments for every player
  if (!videoReason && v && v.codec === 'h264') {
    return {
      mode: 'remux',
      video: 'copy',
      audio: audioMode(tsAudioCopy),
      audioIndex,
      targetHeight: null,
      burnSubtitleIndex: null,
      tonemap: false,
      reasons,
    };
  }
  if (videoReason) reasons.unshift(videoReason);
  else if (v) reasons.unshift(`${v.codec} cannot be copied into HLS segments`);

  // ---- 3. Transcode
  return {
    mode: 'transcode',
    video: 'transcode',
    audio: audioMode(tsAudioCopy),
    audioIndex,
    targetHeight,
    burnSubtitleIndex: burn ? o.burnSubtitleIndex! : null,
    tonemap,
    reasons,
  };
}

/** Typical capability sets for the "will direct play on" prediction in the admin panel. */
export const BROWSER_PROFILES: Record<string, ClientCaps> = {
  Chrome: ClientCaps.parse({
    video: { h264: true, vp9: true, av1: true },
    audio: { aac: true, mp3: true, opus: true, flac: true },
    containers: { mp4: true, webm: true },
  }),
  Edge: ClientCaps.parse({
    video: { h264: true, vp9: true, av1: true, hevc: true },
    audio: { aac: true, mp3: true, opus: true, flac: true, ac3: true, eac3: true },
    containers: { mp4: true, webm: true },
  }),
  Firefox: ClientCaps.parse({
    video: { h264: true, vp9: true, av1: true },
    audio: { aac: true, mp3: true, opus: true, flac: true },
    containers: { mp4: true, webm: true },
  }),
  Safari: ClientCaps.parse({
    video: { h264: true, hevc: true },
    audio: { aac: true, mp3: true, ac3: true, eac3: true, flac: true },
    containers: { mp4: true },
    hlsNative: true,
  }),
  'iPhone Safari': ClientCaps.parse({
    video: { h264: true, hevc: true },
    audio: { aac: true, mp3: true, ac3: true, eac3: true },
    containers: { mp4: true },
    hlsNative: true,
  }),
  'Android Chrome': ClientCaps.parse({
    video: { h264: true, vp9: true },
    audio: { aac: true, mp3: true, opus: true },
    containers: { mp4: true, webm: true },
  }),
};
