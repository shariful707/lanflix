import fs from 'node:fs';
import path from 'node:path';
import { run } from '../utils/proc.js';

/** Decode a subtitle file to a JS string, handling UTF-8/UTF-16 BOMs and legacy 8-bit encodings. */
export function decodeText(buf: Buffer): string {
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf.subarray(2));
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf.subarray(2));
  const utf8 = new TextDecoder('utf-8').decode(buf);
  if (!utf8.includes('\uFFFD')) return utf8.replace(/^\uFEFF/, '');
  return new TextDecoder('windows-1252').decode(buf);
}

/** Convert SRT text to WebVTT. */
export function srtToVtt(srt: string): string {
  const body = srt
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/(\d{1,2}:\d{2}:\d{2})[,.](\d{1,3})/g, (_m, t: string, ms: string) => {
      const hh = t.split(':');
      const h = hh[0].padStart(2, '0');
      return `${h}:${hh[1]}:${hh[2]}.${ms.padEnd(3, '0')}`;
    })
    .replace(/\{\\[^}]*\}/g, '') // strip ASS-style override tags sometimes found in SRT
    .trim();
  return `WEBVTT\n\n${body}\n`;
}

export function toVtt(file: string): string {
  const text = decodeText(fs.readFileSync(file));
  if (file.toLowerCase().endsWith('.vtt')) return text.startsWith('WEBVTT') ? text : `WEBVTT\n\n${text}`;
  return srtToVtt(text);
}

/** Extract an embedded text subtitle stream to a cached .vtt. */
export async function extractEmbedded(
  ffmpeg: string,
  input: string,
  streamIndex: number,
  cacheFile: string,
): Promise<string> {
  if (fs.existsSync(cacheFile)) return fs.readFileSync(cacheFile, 'utf8');
  fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
  const tmp = cacheFile + '.tmp.vtt';
  const r = await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', input, '-map', `0:${streamIndex}`, '-f', 'webvtt', tmp], {
    timeoutMs: 180_000,
  });
  if (r.code !== 0) throw new Error(`subtitle extract failed: ${r.stderr.slice(0, 300)}`);
  fs.renameSync(tmp, cacheFile);
  return fs.readFileSync(cacheFile, 'utf8');
}

const LANG_NAMES: Record<string, string> = {
  en: 'English', eng: 'English', bn: 'Bangla', ben: 'Bangla', hi: 'Hindi', hin: 'Hindi', es: 'Spanish', spa: 'Spanish',
  fr: 'French', fre: 'French', fra: 'French', de: 'German', ger: 'German', deu: 'German', it: 'Italian', ita: 'Italian',
  ja: 'Japanese', jpn: 'Japanese', ko: 'Korean', kor: 'Korean', zh: 'Chinese', chi: 'Chinese', zho: 'Chinese',
  ar: 'Arabic', ara: 'Arabic', pt: 'Portuguese', por: 'Portuguese', ru: 'Russian', rus: 'Russian', tr: 'Turkish',
  tur: 'Turkish', ur: 'Urdu', urd: 'Urdu', ta: 'Tamil', tam: 'Tamil', te: 'Telugu', tel: 'Telugu', nl: 'Dutch',
  dut: 'Dutch', nld: 'Dutch', sv: 'Swedish', swe: 'Swedish', pl: 'Polish', pol: 'Polish', id: 'Indonesian', ind: 'Indonesian',
  cs: 'Czech', cze: 'Czech', ces: 'Czech', da: 'Danish', dan: 'Danish', fil: 'Filipino', tl: 'Filipino', tgl: 'Filipino',
  fi: 'Finnish', fin: 'Finnish', el: 'Greek', gre: 'Greek', ell: 'Greek', he: 'Hebrew', heb: 'Hebrew', hr: 'Croatian',
  hrv: 'Croatian', hu: 'Hungarian', hun: 'Hungarian', ms: 'Malay', may: 'Malay', msa: 'Malay', no: 'Norwegian', nb: 'Norwegian',
  nob: 'Norwegian', nor: 'Norwegian', ro: 'Romanian', rum: 'Romanian', ron: 'Romanian', th: 'Thai', tha: 'Thai',
  uk: 'Ukrainian', ukr: 'Ukrainian', vi: 'Vietnamese', vie: 'Vietnamese', fa: 'Persian', per: 'Persian', fas: 'Persian',
  bg: 'Bulgarian', bul: 'Bulgarian', sk: 'Slovak', slo: 'Slovak', slk: 'Slovak', sl: 'Slovenian', slv: 'Slovenian',
  sr: 'Serbian', srp: 'Serbian', ca: 'Catalan', cat: 'Catalan', et: 'Estonian', est: 'Estonian', lv: 'Latvian', lav: 'Latvian',
  lt: 'Lithuanian', lit: 'Lithuanian', is: 'Icelandic', ice: 'Icelandic', isl: 'Icelandic', mr: 'Marathi', mar: 'Marathi',
  ml: 'Malayalam', mal: 'Malayalam', kn: 'Kannada', kan: 'Kannada', gu: 'Gujarati', guj: 'Gujarati', pa: 'Punjabi',
  pan: 'Punjabi', ne: 'Nepali', nep: 'Nepali', si: 'Sinhala', sin: 'Sinhala', 'pt-br': 'Portuguese (BR)', 'es-419': 'Spanish (LatAm)',
  'zh-hans': 'Chinese (Simplified)', 'zh-hant': 'Chinese (Traditional)', chs: 'Chinese (Simplified)', cht: 'Chinese (Traditional)',
};
export function languageName(code: string | null | undefined): string | null {
  if (!code) return null;
  return LANG_NAMES[code.toLowerCase()] ?? code.toUpperCase();
}
