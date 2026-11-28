export const VIDEO_EXTENSIONS = ['.mp4', '.mkv', '.avi', '.mov', '.m4v', '.webm', '.ts', '.wmv'];
export const SUBTITLE_EXTENSIONS = ['.srt', '.vtt'];

export interface ParsedName {
  title: string;
  year: number | null;
  isSample: boolean;
}

const QUALITY_TOKEN =
  /(?:^|[\s[(-])(2160p|1440p|1080p|1080i|720p|576p|480p|4k|uhd|bluray|blu-ray|brrip|bdrip|bdrem|webrip|web-dl|webdl|hdrip|dvdrip|dvdscr|hdtv|hdcam|x264|x265|h264|h265|h\.264|h\.265|hevc|avc|10bit|8bit|hdr10?|dv|remux|proper|repack|extended|unrated|imax|aac\d?|ac3|dts|ddp?5\.1|yts|yify|rarbg|hc|cam)(?=$|[\s\])\-.])/i;
const YEAR = /(?:^|[\s([])((?:19|20)\d{2})(?=$|[\s)\]])/g;
const GENERIC_STEM = /^(movie|video|film|main|feature|sample|clip)$/i;

function extname(p: string): string {
  const i = p.lastIndexOf('.');
  return i > 0 ? p.slice(i).toLowerCase() : '';
}
function stemOf(file: string): string {
  const i = file.lastIndexOf('.');
  return i > 0 ? file.slice(0, i) : file;
}
function splitPath(p: string): string[] {
  return p.replace(/\\/g, '/').split('/').filter(Boolean);
}

export function isVideoFile(p: string): boolean {
  return VIDEO_EXTENSIONS.includes(extname(p));
}
export function isSubtitleFile(p: string): boolean {
  return SUBTITLE_EXTENSIONS.includes(extname(p));
}

function titleCase(s: string): string {
  return s.replace(/\b([a-z])/g, (m) => m.toUpperCase());
}

function firstQualityIndex(s: string): number {
  const re = new RegExp(QUALITY_TOKEN.source, 'gi');
  for (let m = re.exec(s); m; m = re.exec(s)) {
    const idx = m.index + m[0].indexOf(m[1]);
    if (idx > 0) return idx;
    re.lastIndex = m.index + 1;
  }
  return s.length;
}

/** Remove leading release-group / format tags such as "(Hi10)_", "[4K] ", "[SubsPlease] ".
 *  Purely numeric brackets are kept – they can be part of a title, e.g. "(500) Days of Summer". */
export function stripLeadingTags(s: string): string {
  let out = s.trim();
  for (let i = 0; i < 4; i++) {
    const m = /^[[(]([^\])]*)[\])][\s._-]*/.exec(out);
    if (!m || !/[a-z]/i.test(m[1]) || m[0].length >= out.length) break;
    out = out.slice(m[0].length);
  }
  return out;
}

/** Turn dots/underscores into spaces when the name uses them as word separators. */
function cleanSeparators(raw: string): string {
  let s = raw.trim();
  const sepCount = (s.match(/[._]/g) ?? []).length;
  if (!s.includes(' ') || sepCount >= 3) s = s.replace(/[._]+/g, ' ');
  return s.replace(/\s+/g, ' ').trim();
}

/** Parse a single name fragment (a file stem or a folder name). */
export function parseName(raw: string): { title: string; year: number | null } {
  const s = cleanSeparators(stripLeadingTags(raw));

  // first release tag that isn't the very first word (titles like "Remux Movie" or "HEVC Ten Bit" exist)
  const qualityIdx = firstQualityIndex(s);

  // choose the last year before the first quality token that isn't at position 0
  let yearMatch: { idx: number; year: number } | null = null;
  YEAR.lastIndex = 0;
  for (let m = YEAR.exec(s); m; m = YEAR.exec(s)) {
    const idx = m.index + m[0].indexOf(m[1]);
    if (idx >= qualityIdx) break;
    if (idx === 0) continue;
    yearMatch = { idx, year: Number(m[1]) };
  }

  let title: string;
  if (yearMatch) title = s.slice(0, yearMatch.idx);
  else {
    const bracket = s.search(/[[(]/);
    const cut = Math.min(qualityIdx, bracket > 0 ? bracket : s.length);
    title = s.slice(0, cut);
  }
  title = title
    .replace(/[([][^)\]]*$/, '') // an unclosed "(BD 1080p" left over from the cut
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[\s\-_([{]+$/g, '')
    .replace(/^[\s\-_]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (title && title === title.toLowerCase()) title = titleCase(title);
  if (!title) title = raw.trim();
  return { title, year: yearMatch?.year ?? null };
}

function normalize(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

export function parseMovieFilename(filePath: string): ParsedName {
  const parts = splitPath(filePath);
  const file = parts[parts.length - 1] ?? filePath;
  const parent = parts.length >= 2 ? parts[parts.length - 2] : '';
  const stem = stemOf(file);

  const isSample =
    /(^|[\s._[(-])sample([\s._\-\])]|$)/i.test(stem) || /^samples?$/i.test(parent);

  const fromStem = parseName(stem);
  const fromParent = parent ? parseName(parent) : null;

  let result = fromStem;
  if (GENERIC_STEM.test(stem.trim()) && fromParent) {
    result = fromParent;
  } else if (!fromStem.year && fromParent?.year) {
    const a = normalize(fromStem.title);
    const b = normalize(fromParent.title);
    if (a && b && (a.includes(b) || b.includes(a))) result = { title: fromStem.title, year: fromParent.year };
  }
  return { ...result, isSample };
}

export interface ParsedEpisode {
  show: string;
  season: number;
  episode: number;
  episodeTitle: string | null;
}

const SXXEYY = /(?:^|[\s._\-[(])s(\d{1,2})[\s._-]?e(\d{1,3})(?:[\s._-]?e\d{1,3})?(?=$|[\s._\-)\]])/i;
const NXNN = /(?:^|[\s._\-[(])(\d{1,2})x(\d{2,3})(?=$|[\s._\-)\]])/i;
const ANIME = /^(.+?)\s+-\s+(\d{1,3})(?:v\d)?(?=$|[\s([])/; // "Show - 03", "[Group] Show - 12 (1080p)"
const SEASON_FOLDER = /^(?:season|series|staffel|saison)[\s._-]*(\d{1,2})$|^s(\d{1,2})$/i;

function tidyShow(s: string): string {
  let t = s
    .replace(/[([][^)\]]*$/, '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b(?:season|series)\s*\d{1,2}\b.*$/i, '')
    .replace(/\bS\d{1,2}\b.*$/i, '')
    .replace(/[\s\-_.,:([{]+$/g, '')
    .replace(/^[\s\-_.]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (t && t === t.toLowerCase()) t = titleCase(t);
  return t;
}

function episodeTitleFrom(rest: string): string | null {
  const s = rest.replace(/^[\s\-_.]+/, '');
  const t = tidyShow(s.slice(0, firstQualityIndex(' ' + s) - 1 < 0 ? s.length : firstQualityIndex(' ' + s) - 1));
  return t && !/^\d+$/.test(t) ? t : null;
}

/** Show name from the folders above an episode ("The Office/Season 04/S04E02.mkv" → "The Office"). */
function showFromFolders(parts: string[]): { show: string; season: number | null } {
  let season: number | null = null;
  for (let i = parts.length - 2; i >= 0 && i >= parts.length - 3; i--) {
    const name = cleanSeparators(stripLeadingTags(parts[i]));
    const sm = SEASON_FOLDER.exec(name);
    if (sm) {
      season = Number(sm[1] ?? sm[2]);
      continue;
    }
    const show = tidyShow(name.replace(/^\d+\s+/, '')); // "2 Another World" → "Another World"
    if (show) return { show, season };
  }
  return { show: '', season };
}

/** Detect TV / anime episodes. Returns null for regular movies. */
export function parseEpisode(filePath: string): ParsedEpisode | null {
  const parts = splitPath(filePath);
  const stem = stemOf(parts[parts.length - 1] ?? filePath);
  const s = cleanSeparators(stripLeadingTags(stem));
  const folders = showFromFolders(parts);

  const m = SXXEYY.exec(s) ?? NXNN.exec(s);
  if (m) {
    const lead = m[0].match(/^[\s._\-[(]/) ? 1 : 0;
    const start = m.index + lead;
    const show = tidyShow(s.slice(0, start)) || folders.show;
    if (!show) return null;
    return {
      show,
      season: Number(m[1]),
      episode: Number(m[2]),
      episodeTitle: episodeTitleFrom(s.slice(m.index + m[0].length)),
    };
  }

  const a = ANIME.exec(s);
  if (a && !YEAR_ONLY.test(a[2])) {
    const show = tidyShow(a[1]);
    if (show && !/\b(19|20)\d{2}\b/.test(show)) {
      return { show, season: folders.season ?? 1, episode: Number(a[2]), episodeTitle: null };
    }
  }
  return null;
}
const YEAR_ONLY = /^(19|20)\d{2}$/;

/** Does `subFile` belong to `videoFile`? Returns language/forced info from the name. */
export function sidecarLanguage(
  videoFile: string,
  subFile: string,
): { match: boolean; language: string | null; forced: boolean } {
  const v = stemOf(splitPath(videoFile).pop() ?? videoFile).toLowerCase();
  const subName = (splitPath(subFile).pop() ?? subFile).toLowerCase();
  const subStem = stemOf(subName);
  if (subStem === v) return { match: true, language: null, forced: false };
  if (!subStem.startsWith(v + '.')) return { match: false, language: null, forced: false };
  const tags = subStem.slice(v.length + 1).split('.');
  const forced = tags.includes('forced');
  const language = tags.find((t) => /^[a-z]{2,3}(-[a-z]{2})?$/.test(t) && !['sdh', 'cc', 'hi'].includes(t)) ?? null;
  return { match: true, language, forced };
}
