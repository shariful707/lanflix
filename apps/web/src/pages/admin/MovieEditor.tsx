import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ProbeInfo } from '@lanflix/shared';
import { ApiError, del, get, patch, post } from '../../lib/api';
import { Badge, Button, Field, Input, Toggle } from '../../components/admin/ui';
import { Img } from '../../components/Img';
import { XIcon } from '../../components/Icons';
import { useLive } from './hooks';
import { cx, fmtBytes, fmtTime } from '../../lib/format';
import { epLabel } from './MoviesAdmin';

interface Detail {
  id: number;
  title: string;
  year: number | null;
  overview: string | null;
  tagline: string | null;
  genres: string[];
  maturityRating: string | null;
  poster: string | null;
  backdrop: string | null;
  filePath: string;
  fileSize: number;
  fileExists: boolean;
  published: boolean;
  featured: boolean;
  missing: boolean;
  tmdbId: number | null;
  seriesTmdbId: number | null;
  mediaType: 'movie' | 'episode';
  seriesKey: string | null;
  seriesTitle: string | null;
  season: number | null;
  episode: number | null;
  episodeTitle: string | null;
  matchConfidence: number | null;
  unmatched: boolean;
  spriteReady: boolean;
  optimized: boolean;
  probe: ProbeInfo | null;
  subtitles: { id: number; source: string; language: string | null; codec: string | null; forced: boolean; image: boolean }[];
  predictions: { browser: string; mode: string; reasons: string[] }[];
}
interface TmdbResult {
  id: number;
  title: string;
  year: number | null;
  overview?: string;
  poster: string | null;
}

const TABS = ['Details', 'Images', 'Match', 'Technical'] as const;

export function MovieEditor({ id, onClose }: { id: number | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [tab, setTab] = useState<(typeof TABS)[number]>('Details');
  const { data: m } = useQuery({ queryKey: ['admin', 'movie', id], queryFn: () => get<Detail>(`/admin/movies/${id}`), enabled: !!id });
  const [form, setForm] = useState({ title: '', year: '', overview: '', genres: '', maturityRating: '', tagline: '', season: '', episode: '', episodeTitle: '' });
  const [msg, setMsg] = useState('');
  const jobs = useLive((s) => s.jobs);

  useEffect(() => {
    if (m)
      setForm({
        title: m.title,
        year: m.year ? String(m.year) : '',
        overview: m.overview ?? '',
        genres: m.genres.join(', '),
        maturityRating: m.maturityRating ?? '',
        tagline: m.tagline ?? '',
        season: m.season != null ? String(m.season) : '',
        episode: m.episode != null ? String(m.episode) : '',
        episodeTitle: m.episodeTitle ?? '',
      });
  }, [m]);
  useEffect(() => {
    setTab('Details');
    setMsg('');
  }, [id]);

  const refresh = () => qc.invalidateQueries({ queryKey: ['admin'] });
  const flash = (s: string) => {
    setMsg(s);
    setTimeout(() => setMsg(''), 2500);
  };
  const save = async () => {
    try {
      const isEp = m?.mediaType === 'episode';
      await patch(`/admin/movies/${id}`, {
        ...(isEp
          ? { season: Number(form.season) || 1, episode: Number(form.episode) || 0, episodeTitle: form.episodeTitle || null }
          : { title: form.title, year: form.year ? Number(form.year) : null }),
        overview: form.overview || null,
        tagline: form.tagline || null,
        genres: form.genres.split(',').map((g) => g.trim()).filter(Boolean),
        maturityRating: form.maturityRating || null,
      });
      await refresh();
      flash('Saved');
    } catch (e) {
      flash((e as Error).message);
    }
  };

  return (
    <AnimatePresence>
      {id && (
        <motion.div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-[2px]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={(e) => e.target === e.currentTarget && onClose()}>
          <motion.aside
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 300, damping: 34 }}
            className="thin-scroll flex h-full w-full max-w-2xl flex-col overflow-y-auto border-l border-line bg-surface"
          >
            <header className="sticky top-0 z-10 border-b border-line bg-surface/95 px-6 pt-5 backdrop-blur">
              <div className="mb-3 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="truncate text-xl font-semibold">
                    {m ? (m.mediaType === 'episode' ? `${m.seriesTitle ?? m.title} · ${epLabel(m)}` : m.title) : '…'}
                  </h2>
                  {m && (
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      {m.missing && <Badge tone="red">Missing file</Badge>}
                      {m.unmatched && <Badge tone="yellow">Unmatched</Badge>}
                      {(m.tmdbId || m.seriesTmdbId) && <Badge tone="green">TMDB #{m.seriesTmdbId ?? m.tmdbId}</Badge>}
                      <span className="flex items-center gap-2 text-sm text-muted">
                        Published <Toggle checked={m.published} disabled={m.missing} onChange={async (v) => (await patch(`/admin/movies/${m.id}`, { published: v }), refresh())} />
                      </span>
                      <span className="flex items-center gap-2 text-sm text-muted">
                        Hero <Toggle checked={m.featured} onChange={async (v) => (await patch(`/admin/movies/${m.id}`, { featured: v }), refresh())} />
                      </span>
                    </div>
                  )}
                </div>
                <button aria-label="Close" onClick={onClose} className="rounded p-1 text-muted hover:bg-white/5 hover:text-ink">
                  <XIcon size={22} />
                </button>
              </div>
              <nav className="flex gap-1">
                {TABS.map((t) => (
                  <button key={t} onClick={() => setTab(t)} className={cx('border-b-2 px-3 py-2 text-sm transition', tab === t ? 'border-accent text-ink' : 'border-transparent text-muted hover:text-ink')}>
                    {t}
                  </button>
                ))}
              </nav>
            </header>

            {!m ? (
              <div className="p-6">
                <div className="shimmer h-64 rounded" />
              </div>
            ) : (
              <div className="flex-1 p-6">
                {tab === 'Details' && (
                  <div className="space-y-4">
                    {m.mediaType === 'episode' ? (
                      <>
                        <p className="rounded-md bg-bg p-3 text-sm text-muted">
                          Episode of <b className="text-ink">{m.seriesTitle ?? m.title}</b>. Rename the show, publish all episodes or match it on TMDB from the
                          show row in the list.
                        </p>
                        <div className="grid grid-cols-[90px_90px_1fr] gap-3">
                          <Field label="Season">
                            <Input value={form.season} inputMode="numeric" onChange={(e) => setForm({ ...form, season: e.target.value.replace(/\D/g, '').slice(0, 3) })} />
                          </Field>
                          <Field label="Episode">
                            <Input value={form.episode} inputMode="numeric" onChange={(e) => setForm({ ...form, episode: e.target.value.replace(/\D/g, '').slice(0, 4) })} />
                          </Field>
                          <Field label="Episode title">
                            <Input value={form.episodeTitle} onChange={(e) => setForm({ ...form, episodeTitle: e.target.value })} />
                          </Field>
                        </div>
                      </>
                    ) : (
                      <div className="grid grid-cols-[1fr_120px] gap-3">
                        <Field label="Title">
                          <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
                        </Field>
                        <Field label="Year">
                          <Input value={form.year} inputMode="numeric" onChange={(e) => setForm({ ...form, year: e.target.value.replace(/\D/g, '').slice(0, 4) })} />
                        </Field>
                      </div>
                    )}
                    <Field label="Tagline">
                      <Input value={form.tagline} onChange={(e) => setForm({ ...form, tagline: e.target.value })} />
                    </Field>
                    <Field label="Overview">
                      <textarea value={form.overview} onChange={(e) => setForm({ ...form, overview: e.target.value })} rows={5} className="w-full rounded-md border border-line bg-bg px-3 py-2 text-sm outline-none focus:border-ink/50" />
                    </Field>
                    <div className="grid grid-cols-[1fr_140px] gap-3">
                      <Field label="Genres" hint="Comma separated">
                        <Input value={form.genres} onChange={(e) => setForm({ ...form, genres: e.target.value })} />
                      </Field>
                      <Field label="Maturity rating" hint="e.g. PG-13, 16+">
                        <Input value={form.maturityRating} maxLength={16} onChange={(e) => setForm({ ...form, maturityRating: e.target.value })} />
                      </Field>
                    </div>
                    <div className="flex items-center gap-3">
                      <Button variant="primary" onClick={save}>
                        Save changes
                      </Button>
                      {msg && <span className="text-sm text-muted">{msg}</span>}
                    </div>
                    <div className="mt-8 space-y-2 border-t border-line pt-5 text-sm">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-muted">Actions</h4>
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" onClick={async () => (await post(`/admin/movies/${m.id}/sprites`), flash('Thumbnail job queued'))}>
                          {jobs[`sprites:${m.id}`] === 'running' ? 'Building thumbnails…' : m.spriteReady ? 'Rebuild seek thumbnails' : 'Build seek thumbnails'}
                        </Button>
                        <Button size="sm" onClick={async () => (await post(`/admin/movies/${m.id}/optimize`), flash('Pre-transcode queued — this can take a while'))}>
                          {jobs[`optimize:${m.id}`] === 'running' ? 'Pre-transcoding…' : m.optimized ? 'Redo web-optimized MP4' : 'Pre-transcode web-optimized MP4'}
                        </Button>
                        {m.optimized && (
                          <Button size="sm" variant="ghost" onClick={async () => (await del(`/admin/movies/${m.id}/optimized`), refresh())}>
                            Delete MP4 copy
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={async () => {
                            if (!confirm('Remove this movie from LANFlix? The file on disk is NOT deleted, but watch history for it is.')) return;
                            await del(`/admin/movies/${m.id}`);
                            await refresh();
                            onClose();
                          }}
                        >
                          Remove from library
                        </Button>
                      </div>
                    </div>
                  </div>
                )}
                {tab === 'Images' && <ImagesTab m={m} onChange={refresh} />}
                {tab === 'Match' && <MatchTab m={m} onChange={refresh} />}
                {tab === 'Technical' && <TechTab m={m} />}
              </div>
            )}
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function ImagesTab({ m, onChange }: { m: Detail; onChange: () => void }) {
  const [at, setAt] = useState(Math.round((m.probe?.duration ?? 600) * 0.2));
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const run = async (kind: 'poster' | 'backdrop', body: Record<string, unknown>) => {
    setBusy(kind);
    setErr('');
    try {
      await post(`/admin/movies/${m.id}/images`, { kind, ...body });
      onChange();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy('');
    }
  };
  const upload = (kind: 'poster' | 'backdrop') => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/webp';
    input.onchange = () => {
      const f = input.files?.[0];
      if (!f) return;
      if (f.size > 10 * 1024 * 1024) return setErr('Image is larger than 10 MB');
      const r = new FileReader();
      r.onload = () => run(kind, { dataUrl: r.result });
      r.readAsDataURL(f);
    };
    input.click();
  };
  return (
    <div className="space-y-6">
      <div className="grid gap-5 sm:grid-cols-[160px_1fr]">
        <div>
          <p className="mb-2 text-sm font-medium">Poster</p>
          <Img src={m.poster} alt="poster" fallbackTitle={m.title} className="aspect-[2/3] w-full rounded-md" />
        </div>
        <div>
          <p className="mb-2 text-sm font-medium">Backdrop</p>
          <Img src={m.backdrop} alt="backdrop" fallbackTitle={m.title} className="aspect-video w-full rounded-md" />
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => upload('poster')} disabled={!!busy}>Upload poster</Button>
        <Button size="sm" onClick={() => upload('backdrop')} disabled={!!busy}>Upload backdrop</Button>
      </div>
      <div className="rounded-lg border border-line bg-bg p-4">
        <p className="mb-3 text-sm font-medium">Pick a frame from the video</p>
        <input type="range" min={0} max={Math.floor(m.probe?.duration ?? 0)} value={at} onChange={(e) => setAt(Number(e.target.value))} className="lf-range w-full" style={{ ['--val' as string]: `${(at / Math.max(1, m.probe?.duration ?? 1)) * 100}%` }} />
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="w-20 text-sm tabular-nums">{fmtTime(at)}</span>
          <Button size="sm" disabled={!!busy || !m.fileExists} onClick={() => run('poster', { frameAt: at })}>
            {busy === 'poster' ? 'Grabbing…' : 'Use as poster'}
          </Button>
          <Button size="sm" disabled={!!busy || !m.fileExists} onClick={() => run('backdrop', { frameAt: at })}>
            {busy === 'backdrop' ? 'Grabbing…' : 'Use as backdrop'}
          </Button>
        </div>
      </div>
      {err && <p className="text-sm text-red-300">{err}</p>}
    </div>
  );
}

function MatchTab({ m, onChange }: { m: Detail; onChange: () => void }) {
  const tv = m.mediaType === 'episode' && !!m.seriesKey;
  const [q, setQ] = useState(tv ? (m.seriesTitle ?? m.title) : m.title);
  const [year, setYear] = useState(m.year ? String(m.year) : '');
  const [results, setResults] = useState<TmdbResult[] | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState<number | 'search' | null>(null);
  const search = async () => {
    setBusy('search');
    setErr('');
    try {
      setResults(await get<TmdbResult[]>(`/admin/tmdb/search?q=${encodeURIComponent(q)}${year ? `&year=${year}` : ''}${tv ? '&type=tv' : ''}`));
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Search failed');
    } finally {
      setBusy(null);
    }
  };
  const pick = async (r: TmdbResult) => {
    setBusy(r.id);
    try {
      if (tv) await post(`/admin/series/${encodeURIComponent(m.seriesKey!)}/match`, { tmdbId: r.id });
      else await post(`/admin/movies/${m.id}/match`, { tmdbId: r.id });
      onChange();
      setResults(null);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">
        {tv ? 'Matching the whole show (all episodes) to a TMDB TV series. ' : ''}
        {(tv ? m.seriesTmdbId : m.tmdbId) ? `Matched to TMDB #${tv ? m.seriesTmdbId : m.tmdbId}` : 'Not matched'}
        {m.matchConfidence != null && ` · confidence ${Math.round(m.matchConfidence * 100)}%`}
      </p>
      <div className="flex gap-2">
        <Input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && search()} placeholder="Title" />
        <Input value={year} onChange={(e) => setYear(e.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="Year" className="w-24" />
        <Button variant="primary" onClick={search} disabled={busy === 'search'}>
          Search
        </Button>
      </div>
      {err && <p className="text-sm text-red-300">{err}</p>}
      <div className="space-y-2">
        {results?.map((r) => (
          <div key={r.id} className="flex gap-3 rounded-lg border border-line bg-bg p-2">
            {r.poster ? <img src={r.poster} alt="" className="h-24 w-16 shrink-0 rounded object-cover" /> : <div className="h-24 w-16 shrink-0 rounded bg-surface-3" />}
            <div className="min-w-0 flex-1">
              <p className="font-medium">
                {r.title} {r.year && <span className="text-muted">({r.year})</span>}
              </p>
              <p className="line-clamp-2 text-xs text-muted">{r.overview}</p>
            </div>
            <Button size="sm" variant="primary" className="self-center" onClick={() => pick(r)} disabled={busy !== null}>
              {busy === r.id ? 'Applying…' : 'Use this'}
            </Button>
          </div>
        ))}
        {results?.length === 0 && <p className="text-sm text-muted">No results.</p>}
      </div>
    </div>
  );
}

function TechTab({ m }: { m: Detail }) {
  const p = m.probe;
  const row = (k: string, v: React.ReactNode) => (
    <div className="flex justify-between gap-4 border-b border-line/50 py-1.5 text-sm">
      <span className="text-muted">{k}</span>
      <span className="text-right">{v}</span>
    </div>
  );
  return (
    <div className="space-y-6">
      <div>
        <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">File</h4>
        {row('Path', <span className="break-all">{m.filePath}</span>)}
        {row('Size', fmtBytes(m.fileSize))}
        {row('Exists', m.fileExists ? 'Yes' : <span className="text-red-300">No</span>)}
        {p && row('Container', p.container)}
        {p && row('Duration', fmtTime(p.duration))}
        {p && row('Bitrate', `${(p.bitrate / 1e6).toFixed(1)} Mbps`)}
      </div>
      {p?.video && (
        <div>
          <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">Video</h4>
          {row('Codec', `${p.video.codec.toUpperCase()}${p.video.profile ? ` (${p.video.profile})` : ''}`)}
          {row('Resolution', `${p.video.width}×${p.video.height}`)}
          {row('Bit depth', `${p.video.bitDepth}-bit${p.video.hdr ? ' · HDR' : ''}`)}
          {p.video.fps && row('Frame rate', `${p.video.fps.toFixed(3)} fps`)}
        </div>
      )}
      <div>
        <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">Audio</h4>
        {p?.audio.map((a) => row(`#${a.index} ${a.language ?? ''}`, `${a.codec.toUpperCase()} · ${a.channels}ch${a.default ? ' · default' : ''}${a.title ? ` · ${a.title}` : ''}`))}
        {!p?.audio.length && <p className="text-sm text-muted">No audio</p>}
      </div>
      <div>
        <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">Subtitles</h4>
        {m.subtitles.map((s) => row(`${s.source} ${s.language ?? ''}`, `${(s.codec ?? '').toUpperCase()}${s.forced ? ' · forced' : ''}${s.image ? ' · image (burn-in only)' : ''}`))}
        {!m.subtitles.length && <p className="text-sm text-muted">None</p>}
      </div>
      <div>
        <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">Will direct play on…</h4>
        <div className="grid gap-2 sm:grid-cols-2">
          {m.predictions.map((pr) => (
            <div key={pr.browser} className="rounded-lg border border-line bg-bg p-2.5" title={pr.reasons.join('\n')}>
              <div className="flex items-center justify-between">
                <span className="text-sm">{pr.browser}</span>
                <Badge tone={pr.mode === 'direct' ? 'green' : pr.mode === 'remux' ? 'blue' : 'yellow'}>{pr.mode === 'direct' ? 'Direct play' : pr.mode === 'remux' ? 'Remux' : 'Transcode'}</Badge>
              </div>
              {pr.mode !== 'direct' && <p className="mt-1 truncate text-xs text-muted">{pr.reasons[0]}</p>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
