export interface Cue {
  start: number;
  end: number;
  text: string;
}

function ts(s: string): number {
  const p = s.trim().split(':');
  const sec = parseFloat(p.pop()!.replace(',', '.'));
  const min = Number(p.pop() ?? 0);
  const hr = Number(p.pop() ?? 0);
  return hr * 3600 + min * 60 + sec;
}

export function parseVtt(text: string): Cue[] {
  const cues: Cue[] = [];
  const blocks = text.replace(/\r\n?/g, '\n').split(/\n{2,}/);
  for (const b of blocks) {
    const lines = b.split('\n');
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) continue;
    const [a, z] = lines[i].split('-->');
    const start = ts(a);
    const end = ts(z.trim().split(/\s+/)[0]);
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    cues.push({ start, end, text: lines.slice(i + 1).join('\n') });
  }
  return cues.sort((x, y) => x.start - y.start);
}

/** Binary search for cues active at time t. */
export function activeCues(cues: Cue[], t: number): Cue[] {
  let lo = 0;
  let hi = cues.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid].start <= t) lo = mid + 1;
    else hi = mid - 1;
  }
  const out: Cue[] = [];
  for (let k = hi; k >= 0 && k > hi - 6; k--) if (cues[k].end > t) out.unshift(cues[k]);
  return out;
}

/** Strip markup down to plain text (keeping line breaks). */
export const cueText = (s: string) =>
  s
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\{\\[^}]*\}/g, '');

export interface SpriteCue {
  start: number;
  end: number;
  url: string;
  x: number;
  y: number;
  w: number;
  h: number;
}
export function parseSprites(text: string, base: string): SpriteCue[] {
  return parseVtt(text).flatMap((c) => {
    const m = /^(.*)#xywh=(\d+),(\d+),(\d+),(\d+)/.exec(c.text.trim());
    if (!m) return [];
    return [{ start: c.start, end: c.end, url: `${base}/${m[1]}`, x: +m[2], y: +m[3], w: +m[4], h: +m[5] }];
  });
}
