import { describe, expect, it } from 'vitest';
import { ClientCaps, type ProbeInfo } from '@lanflix/shared';
import { srtToVtt, decodeText } from '../src/media/subtitles.js';
import { buildHlsArgs, hwLadder } from '../src/media/transcoder.js';
import { decidePlayback } from '../src/media/decide.js';
import { spriteVtt } from '../src/media/sprites.js';
import { pickBestMatch, mapDetails, similarity } from '../src/library/tmdb.js';
import { safeJoin, isSafeFileName } from '../src/utils/fs.js';
import { parseProbe } from '../src/media/probe.js';

describe('srtToVtt', () => {
  it('converts timestamps and adds a header', () => {
    const srt = '﻿1\r\n00:00:01,500 --> 00:00:03,000\r\nHello\r\n\r\n2\r\n00:01:02,000 --> 00:01:04,250\r\n<i>World</i>\r\n';
    const vtt = srtToVtt(srt);
    expect(vtt.startsWith('WEBVTT\n\n')).toBe(true);
    expect(vtt).toContain('00:00:01.500 --> 00:00:03.000');
    expect(vtt).toContain('00:01:02.000 --> 00:01:04.250');
    expect(vtt).not.toContain('\r');
  });
  it('pads single-digit hours', () => {
    expect(srtToVtt('1\n0:00:01,5 --> 0:00:02,000\nx')).toContain('00:00:01.500 --> 00:00:02.000');
  });
  it('decodes UTF-16 and latin1 subtitle files', () => {
    const u16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('héllo', 'utf16le')]);
    expect(decodeText(u16)).toBe('héllo');
    expect(decodeText(Buffer.from([0x63, 0x61, 0x66, 0xe9]))).toBe('café');
    expect(decodeText(Buffer.from('বাংলা', 'utf8'))).toBe('বাংলা');
  });
});

const chrome = ClientCaps.parse({ video: { h264: true }, audio: { aac: true }, containers: { mp4: true } });
const hevc10: ProbeInfo = {
  container: 'matroska,webm',
  duration: 7200,
  bitrate: 20e6,
  video: { index: 0, codec: 'hevc', bitDepth: 10, width: 3840, height: 2160, hdr: false },
  audio: [{ index: 1, codec: 'eac3', channels: 6, default: true }],
  subtitles: [{ index: 2, codec: 'hdmv_pgs_subtitle', forced: false, default: false, image: true }],
};

describe('buildHlsArgs', () => {
  it('builds a full-GPU NVENC command with scale_cuda and AAC stereo', () => {
    const d = decidePlayback(hevc10, chrome, { quality: '1080p', guestMaxQuality: 'original' });
    const a = buildHlsArgs({ input: 'in.mkv', probe: hevc10, decision: d, startTime: 600, outDir: 'out', hw: 'nvenc-full', surround: false });
    const s = a.join(' ');
    expect(s).toContain('-hwaccel cuda -hwaccel_output_format cuda');
    expect(s).toContain('-ss 600.000 -i in.mkv');
    expect(s).toContain('scale_cuda=-2:1080:format=nv12');
    expect(s).toContain('-c:v h264_nvenc -preset p4 -tune ll -rc vbr -cq 23');
    expect(s).toMatch(/-c:a aac -ac 2 -b:a 192k/);
    expect(s).toContain('-f hls -hls_time 6');
    expect(s).toContain('-hls_playlist_type event');
    expect(s).toContain('-hls_segment_type mpegts');
    expect(a.indexOf('-ss')).toBeLessThan(a.indexOf('-i'));
  });

  it('uses CPU filters + tone-mapping when HDR, and overlay for burn-in', () => {
    const hdr = { ...hevc10, video: { ...hevc10.video!, hdr: true } };
    const d = decidePlayback(hdr, chrome, { quality: 'original', guestMaxQuality: 'original', burnSubtitleIndex: 2 });
    expect(hwLadder(hdr, d, true, true)).toEqual(['nvenc', 'cpu']);
    const s = buildHlsArgs({ input: 'x', probe: hdr, decision: d, startTime: 0, outDir: 'o', hw: 'nvenc', surround: false }).join(' ');
    expect(s).toContain('tonemap=tonemap=hable');
    expect(s).toContain('[0:0][0:2]overlay');
    expect(s).toContain('-map [vout]');
    expect(s).not.toContain('-ss');
  });

  it('tone-maps HDR on the GPU (libplacebo) first, capped at 1080p', () => {
    const hdr = { ...hevc10, video: { ...hevc10.video!, hdr: true } };
    const d = decidePlayback(hdr, chrome, { quality: 'original', guestMaxQuality: 'original' });
    expect(d.tonemap).toBe(true);
    expect(hwLadder(hdr, d, true, true)).toEqual(['nvenc-placebo', 'nvenc-hdr', 'nvenc', 'cpu']);
    const placebo = buildHlsArgs({ input: 'x', probe: hdr, decision: d, startTime: 0, outDir: 'o', hw: 'nvenc-placebo', surround: false }).join(' ');
    expect(placebo).toContain('-init_hw_device vulkan=vk -filter_hw_device vk -hwaccel cuda');
    expect(placebo).toContain('libplacebo=w=-2:h=1080:tonemapping=bt.2390');
    expect(placebo).toContain('-b:v 6000k'); // 1080p bitrate, not 4K
    const gpuScale = buildHlsArgs({ input: 'x', probe: hdr, decision: d, startTime: 0, outDir: 'o', hw: 'nvenc-hdr', surround: false }).join(' ');
    expect(gpuScale).toContain('scale_cuda=-2:1080:format=p010le,hwdownload,format=p010le,zscale=t=linear');
  });

  it('falls back to libx264 veryfast on CPU', () => {
    const d = decidePlayback(hevc10, chrome, { quality: '720p', guestMaxQuality: 'original' });
    expect(hwLadder(hevc10, d, false, true)).toEqual(['cpu']);
    const s = buildHlsArgs({ input: 'x', probe: hevc10, decision: d, startTime: 0, outDir: 'o', hw: 'cpu', surround: false }).join(' ');
    expect(s).toContain('-c:v libx264 -preset veryfast');
    expect(s).toContain('scale=-2:720');
  });

  it('remux copies video without hwaccel', () => {
    const p: ProbeInfo = { ...hevc10, video: { ...hevc10.video!, codec: 'h264', bitDepth: 8, width: 1920, height: 1080 }, audio: [{ index: 1, codec: 'aac', channels: 2, default: true }] };
    const d = decidePlayback(p, chrome, { quality: 'original', guestMaxQuality: 'original' });
    expect(d.mode).toBe('remux');
    const s = buildHlsArgs({ input: 'x', probe: p, decision: d, startTime: 0, outDir: 'o', hw: 'cpu', surround: false }).join(' ');
    expect(s).toContain('-c:v copy');
    expect(s).toContain('-c:a copy');
    expect(s).not.toContain('hwaccel');
  });
});

describe('spriteVtt', () => {
  it('maps 10s thumbnails onto 10x10 sheets', () => {
    const v = spriteVtt(1015, 90);
    const lines = v.split('\n');
    expect(lines[0]).toBe('WEBVTT');
    expect(v).toContain('00:00:00.000 --> 00:00:10.000\nsprites/sheet_001.jpg#xywh=0,0,160,90');
    expect(v).toContain('sprites/sheet_001.jpg#xywh=1440,810,160,90'); // 100th thumb
    expect(v).toContain('00:16:40.000 --> 00:16:50.000\nsprites/sheet_002.jpg#xywh=0,0,160,90');
    expect(v).toContain('00:16:50.000 --> 00:16:55.000');
  });
});

describe('TMDB matching', () => {
  const res = [
    { id: 1, title: 'The Dark Knight Rises', release_date: '2012-07-16', vote_count: 20000 },
    { id: 2, title: 'The Dark Knight', release_date: '2008-07-16', vote_count: 30000 },
  ];
  it('prefers exact title + year', () => {
    const b = pickBestMatch('The Dark Knight', 2008, res)!;
    expect(b.result.id).toBe(2);
    expect(b.confidence).toBeGreaterThan(0.9);
  });
  it('low confidence for wrong year / different title', () => {
    expect(pickBestMatch('Something Else', 1999, res)!.confidence).toBeLessThan(0.6);
  });
  it('similarity ignores punctuation, articles and accents', () => {
    expect(similarity('Amélie', 'Amelie')).toBe(1);
    expect(similarity('The Matrix', 'Matrix')).toBe(1);
  });
  it('maps details payload', () => {
    const d = mapDetails(
      {
        title: 'X', release_date: '2019-01-02', runtime: 120, genres: [{ name: 'Drama' }], vote_average: 7.84, vote_count: 10,
        credits: { cast: [{ name: 'A', character: 'B' }], crew: [{ job: 'Director', name: 'D' }] },
        videos: { results: [{ site: 'YouTube', type: 'Trailer', key: 'abc', official: true }] },
        release_dates: { results: [{ iso_3166_1: 'US', release_dates: [{ certification: 'PG-13' }] }] },
        images: { logos: [{ iso_639_1: 'en', file_path: '/l.png' }] },
      },
      'en-US',
    );
    expect(d).toMatchObject({ year: 2019, director: 'D', rating: 7.8, maturity_rating: 'PG-13', logo: '/l.png', genres: ['Drama'] });
    expect(d.trailer_url).toBe('https://www.youtube-nocookie.com/embed/abc');
  });
});

describe('path safety', () => {
  it('safeJoin refuses traversal', () => {
    expect(safeJoin('/base', '../etc/passwd')).toBeNull();
    expect(safeJoin('/base', 'a/../../x')).toBeNull();
    expect(safeJoin('/base', '..\\x')).toBeNull();
    expect(safeJoin('/base', 'a/b.jpg')).not.toBeNull();
  });
  it('isSafeFileName', () => {
    expect(isSafeFileName('tmdb_1_poster.jpg')).toBe(true);
    expect(isSafeFileName('../x')).toBe(false);
    expect(isSafeFileName('a/b')).toBe(false);
    expect(isSafeFileName('.env')).toBe(false);
  });
});

describe('parseProbe', () => {
  it('detects HDR, bit depth, image subs and skips cover art', () => {
    const p = parseProbe({
      format: { format_name: 'matroska,webm', duration: '100.5', bit_rate: '5000000' },
      streams: [
        { index: 0, codec_type: 'video', codec_name: 'mjpeg', disposition: { attached_pic: 1 } },
        { index: 1, codec_type: 'video', codec_name: 'hevc', width: 3840, height: 2160, pix_fmt: 'yuv420p10le', color_transfer: 'smpte2084', profile: 'Main 10' },
        { index: 2, codec_type: 'audio', codec_name: 'truehd', channels: 8, tags: { language: 'eng' }, disposition: { default: 1 } },
        { index: 3, codec_type: 'subtitle', codec_name: 'hdmv_pgs_subtitle', tags: { language: 'eng' } },
        { index: 4, codec_type: 'subtitle', codec_name: 'subrip', tags: { language: 'ben' }, disposition: { forced: 1 } },
      ],
    });
    expect(p.video).toMatchObject({ index: 1, codec: 'hevc', bitDepth: 10, hdr: true });
    expect(p.audio[0]).toMatchObject({ codec: 'truehd', channels: 8, language: 'eng', default: true });
    expect(p.subtitles.map((s) => s.image)).toEqual([true, false]);
    expect(p.subtitles[1].forced).toBe(true);
    expect(p.duration).toBe(100.5);
  });
});
