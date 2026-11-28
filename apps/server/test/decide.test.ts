import { describe, it, expect } from 'vitest';
import { ClientCaps, type ProbeInfo } from '@lanflix/shared';
import { decidePlayback, BROWSER_PROFILES } from '../src/media/decide.js';

const chrome = ClientCaps.parse({
  video: { h264: true, vp9: true, av1: true },
  audio: { aac: true, mp3: true, opus: true, flac: true },
  containers: { mp4: true, webm: true },
});
const safari = ClientCaps.parse({
  video: { h264: true, hevc: true },
  audio: { aac: true, mp3: true, ac3: true, eac3: true },
  containers: { mp4: true },
  hlsNative: true,
});

function probe(p: Partial<ProbeInfo> & { v?: Partial<NonNullable<ProbeInfo['video']>>; a?: string[] }): ProbeInfo {
  return {
    container: p.container ?? 'mov,mp4,m4a,3gp,3g2,mj2',
    duration: 6000,
    bitrate: 8_000_000,
    video:
      p.video === null
        ? null
        : { index: 0, codec: 'h264', bitDepth: 8, width: 1920, height: 1080, hdr: false, pixFmt: 'yuv420p', ...p.v },
    audio: (p.a ?? ['aac']).map((codec, i) => ({ index: i + 1, codec, channels: 2, default: i === 0 })),
    subtitles: p.subtitles ?? [],
  };
}
const MKV = 'matroska,webm';

const opts = (o: Partial<Parameters<typeof decidePlayback>[2]> = {}) => ({
  quality: 'original' as const,
  guestMaxQuality: 'original' as const,
  ...o,
});

describe('decidePlayback', () => {
  it('direct-plays mp4 h264/aac on Chrome', () => {
    const d = decidePlayback(probe({}), chrome, opts());
    expect(d).toMatchObject({ mode: 'direct', video: 'copy', audio: 'copy', audioIndex: 1 });
  });

  it('transcodes to 720p when a lower quality is requested', () => {
    const d = decidePlayback(probe({}), chrome, opts({ quality: '720p' }));
    expect(d).toMatchObject({ mode: 'transcode', video: 'transcode', targetHeight: 720 });
  });

  it('does not upscale: 1080p requested on a 720p source still direct-plays', () => {
    const d = decidePlayback(probe({ v: { width: 1280, height: 720 } }), chrome, opts({ quality: '1080p' }));
    expect(d.mode).toBe('direct');
  });

  it('remuxes MKV h264/aac (copy both)', () => {
    const d = decidePlayback(probe({ container: MKV }), chrome, opts());
    expect(d).toMatchObject({ mode: 'remux', video: 'copy', audio: 'copy' });
  });

  it('remuxes MKV h264 + AC3 on Chrome, transcoding only audio', () => {
    const d = decidePlayback(probe({ container: MKV, a: ['ac3'] }), chrome, opts());
    expect(d).toMatchObject({ mode: 'remux', video: 'copy', audio: 'transcode' });
  });

  it('remuxes mp4 h264 with DTS audio (container ok, audio not)', () => {
    const d = decidePlayback(probe({ a: ['dts'] }), chrome, opts());
    expect(d).toMatchObject({ mode: 'remux', video: 'copy', audio: 'transcode' });
  });

  it('transcodes MKV HEVC 10-bit on Chrome', () => {
    const d = decidePlayback(
      probe({ container: MKV, v: { codec: 'hevc', bitDepth: 10, pixFmt: 'yuv420p10le' } }),
      chrome,
      opts(),
    );
    expect(d).toMatchObject({ mode: 'transcode', video: 'transcode', targetHeight: null });
  });

  it('direct-plays mp4 HEVC on Safari', () => {
    const d = decidePlayback(probe({ v: { codec: 'hevc' } }), safari, opts());
    expect(d.mode).toBe('direct');
  });

  it('transcodes MKV HEVC on Safari (HEVC is only copied inside mp4)', () => {
    const d = decidePlayback(probe({ container: MKV, v: { codec: 'hevc' } }), safari, opts());
    expect(d.mode).toBe('transcode');
  });

  it('direct-plays mp4 with AC3 on Safari', () => {
    const d = decidePlayback(probe({ a: ['ac3'] }), safari, opts());
    expect(d.mode).toBe('direct');
  });

  it('transcodes 10-bit H.264 (High 10) everywhere', () => {
    const d = decidePlayback(probe({ v: { bitDepth: 10, profile: 'High 10' } }), chrome, opts());
    expect(d.mode).toBe('transcode');
  });

  it('tone-maps HDR when the client lacks HDR', () => {
    const d = decidePlayback(probe({ v: { codec: 'hevc', bitDepth: 10, hdr: true } }), safari, opts());
    expect(d).toMatchObject({ mode: 'transcode', tonemap: true });
  });

  it('keeps HDR when client supports it', () => {
    const hdrSafari = { ...safari, video: { ...safari.video, hdr: true } };
    const d = decidePlayback(probe({ v: { codec: 'hevc', bitDepth: 10, hdr: true } }), hdrSafari, opts());
    expect(d).toMatchObject({ mode: 'direct', tonemap: false });
  });

  it('burns in image subtitles via transcode', () => {
    const p = probe({
      subtitles: [{ index: 2, codec: 'hdmv_pgs_subtitle', forced: false, default: false, image: true }],
    });
    const d = decidePlayback(p, chrome, opts({ burnSubtitleIndex: 2 }));
    expect(d).toMatchObject({ mode: 'transcode', burnSubtitleIndex: 2 });
  });

  it('switches to remux when a non-default audio track is selected', () => {
    const p = probe({ a: ['aac', 'aac'] });
    const d = decidePlayback(p, chrome, opts({ audioIndex: 2 }));
    expect(d).toMatchObject({ mode: 'remux', audioIndex: 2, audio: 'copy' });
  });

  it('ignores an unknown audio index and falls back to the default track', () => {
    const d = decidePlayback(probe({}), chrome, opts({ audioIndex: 99 }));
    expect(d).toMatchObject({ mode: 'direct', audioIndex: 1 });
  });

  it('direct-plays webm vp9/opus on Chrome', () => {
    const d = decidePlayback(probe({ container: MKV, v: { codec: 'vp9' }, a: ['opus'] }), chrome, opts({ ext: '.webm' }));
    expect(d.mode).toBe('direct');
  });

  it('transcodes webm vp9 on Safari (no vp9)', () => {
    const d = decidePlayback(probe({ container: MKV, v: { codec: 'vp9' }, a: ['opus'] }), safari, opts({ ext: '.webm' }));
    expect(d).toMatchObject({ mode: 'transcode', audio: 'transcode' });
  });

  it('transcodes AVI xvid/mp3', () => {
    const d = decidePlayback(probe({ container: 'avi', v: { codec: 'mpeg4' }, a: ['mp3'] }), chrome, opts());
    expect(d).toMatchObject({ mode: 'transcode', audio: 'copy' });
  });

  it('handles files without audio', () => {
    const d = decidePlayback(probe({ a: [] }), chrome, opts());
    expect(d).toMatchObject({ mode: 'direct', audio: 'none', audioIndex: null });
  });

  it('auto quality respects the guest max quality cap', () => {
    expect(decidePlayback(probe({}), chrome, opts({ quality: 'auto', guestMaxQuality: '720p' }))).toMatchObject({
      mode: 'transcode',
      targetHeight: 720,
    });
    expect(decidePlayback(probe({}), chrome, opts({ quality: 'auto', guestMaxQuality: 'original' })).mode).toBe('direct');
  });

  it('guest max quality also caps an explicit "original" request', () => {
    const d = decidePlayback(probe({ v: { width: 3840, height: 2160 } }), chrome, opts({ guestMaxQuality: '1080p' }));
    expect(d).toMatchObject({ mode: 'transcode', targetHeight: 1080 });
  });

  it('BROWSER_PROFILES gives a prediction for each browser', () => {
    const p = probe({ container: MKV, v: { codec: 'hevc' } });
    const res = Object.fromEntries(
      Object.entries(BROWSER_PROFILES).map(([k, caps]) => [k, decidePlayback(p, caps, opts()).mode]),
    );
    expect(res.Chrome).toBe('transcode');
    expect(Object.keys(res).length).toBeGreaterThanOrEqual(4);
  });
});
