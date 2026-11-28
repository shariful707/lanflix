import type { ClientCapsInput } from '@lanflix/shared';

let cached: ClientCapsInput | null = null;

/** Probe what this browser can decode, so the server can choose direct play / remux / transcode. */
export function detectCaps(): ClientCapsInput {
  if (cached) return cached;
  const v = document.createElement('video');
  const MS: any = (window as any).ManagedMediaSource ?? (window as any).MediaSource;
  const t = (mime: string) => {
    try {
      return !!MS?.isTypeSupported?.(mime) || v.canPlayType(mime) === 'probably';
    } catch {
      return false;
    }
  };
  const hevc = t('video/mp4; codecs="hvc1.1.6.L120.90"') || t('video/mp4; codecs="hev1.1.6.L120.90"');
  const hdrScreen = typeof matchMedia === 'function' && matchMedia('(dynamic-range: high)').matches;
  const surround = false; // most phones/laptops are stereo; the server downmixes to AAC stereo
  cached = {
    video: {
      h264: t('video/mp4; codecs="avc1.640028"') || v.canPlayType('video/mp4') !== '',
      hevc,
      av1: t('video/mp4; codecs="av01.0.08M.08"'),
      vp9: t('video/webm; codecs="vp9"'),
      hdr: hdrScreen && hevc && t('video/mp4; codecs="hvc1.2.4.L153.B0"'),
    },
    audio: {
      aac: t('audio/mp4; codecs="mp4a.40.2"') || true,
      mp3: t('audio/mpeg') || v.canPlayType('audio/mpeg') !== '',
      ac3: t('audio/mp4; codecs="ac-3"'),
      eac3: t('audio/mp4; codecs="ec-3"'),
      opus: t('audio/webm; codecs="opus"') || t('audio/mp4; codecs="opus"'),
      flac: t('audio/mp4; codecs="flac"') || v.canPlayType('audio/flac') !== '',
      surround,
    },
    containers: {
      mp4: v.canPlayType('video/mp4') !== '',
      webm: v.canPlayType('video/webm') !== '',
    },
    hlsNative: v.canPlayType('application/vnd.apple.mpegurl') !== '',
    mse: !!MS,
  };
  return cached;
}

export function onMobileData(): boolean {
  const c: any = (navigator as any).connection;
  if (!c) return false;
  return c.saveData === true || c.type === 'cellular' || ['slow-2g', '2g', '3g'].includes(c.effectiveType);
}
