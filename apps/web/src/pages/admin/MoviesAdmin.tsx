import { Fragment, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { get, patch, post } from '../../lib/api';
import { Badge, Button, PageHeader, Toggle } from '../../components/admin/ui';
import { Img } from '../../components/Img';
import { ChevronDown, PencilIcon, StarIcon } from '../../components/Icons';
import { MovieEditor } from './MovieEditor';
import { cx, fmtBytes } from '../../lib/format';

export interface AdminMovie {
  id: number;
  title: string;
  year: number | null;
  poster: string | null;
  backdrop: string | null;
  quality: string | null;
  genres: string[];
  filePath: string;
  fileSize: number;
  tmdbId: number | null;
  seriesTmdbId: number | null;
  matchConfidence: number | null;
  unmatched: boolean;
  published: boolean;
  featured: boolean;
  missing: boolean;
  spriteReady: boolean;
  optimized: boolean;
  runtimeMin: number | null;
  maturityRating: string | null;
  mediaType: 'movie' | 'episode';
  seriesKey: string | null;
  seriesTitle: string | null;
  season: number | null;
  episode: number | null;
  episodeTitle: string | null;
}

type Entry = { kind: 'movie'; m: AdminMovie } | { kind: 'series'; key: string; title: string; eps: AdminMovie[] };

const FILTERS = [
  ['all', 'All'],
  ['movies', 'Movies'],
  ['shows', 'TV shows'],
  ['published', 'Published'],
  ['unpublished', 'Hidden'],
  ['unmatched', 'Unmatched'],
  ['missing', 'Missing'],
  ['featured', 'Featured'],
] as const;

export const epLabel = (m: Pick<AdminMovie, 'season' | 'episode'>) =>
  `S${String(m.season ?? 1).padStart(2, '0')}E${String(m.episode ?? 0).padStart(2, '0')}`;

export default function MoviesAdmin() {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const filter = params.get('filter') ?? 'all';
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<number | null>(null);
  const { data, isLoading } = useQuery({ queryKey: ['admin', 'movies', filter], queryFn: () => get<AdminMovie[]>(`/admin/movies?filter=${filter}`) });
  const { data: settings } = useQuery({ queryKey: ['admin', 'settings'], queryFn: () => get<{ tmdbConfigured: boolean }>('/admin/settings') });

  const rows = useMemo(() => {
    const s = q.toLowerCase();
    return (data ?? []).filter(
      (m) =>
        !s ||
        m.title.toLowerCase().includes(s) ||
        (m.episodeTitle ?? '').toLowerCase().includes(s) ||
        m.filePath.toLowerCase().includes(s) ||
        String(m.year) === s,
    );
  }, [data, q]);

  // one row per movie, one expandable row per TV show (in order of the newest file)
  const entries = useMemo(() => {
    const out: Entry[] = [];
    const shows = new Map<string, Extract<Entry, { kind: 'series' }>>();
    for (const m of rows) {
      if (m.mediaType === 'episode' && m.seriesKey) {
        let e = shows.get(m.seriesKey);
        if (!e) {
          e = { kind: 'series', key: m.seriesKey, title: m.seriesTitle ?? m.title, eps: [] };
          shows.set(m.seriesKey, e);
          out.push(e);
        }
        e.eps.push(m);
      } else out.push({ kind: 'movie', m });
    }
    for (const e of shows.values()) e.eps.sort((a, b) => (a.season ?? 1) - (b.season ?? 1) || (a.episode ?? 0) - (b.episode ?? 0));
    return out;
  }, [rows]);

  const refresh = () => qc.invalidateQueries({ queryKey: ['admin'] });
  const bulk = async (action: string) => {
    await post('/admin/movies/bulk', { ids: [...sel], action });
    setSel(new Set());
    await refresh();
  };
  const toggle = async (id: number, field: 'published' | 'featured', v: boolean) => {
    qc.setQueryData<AdminMovie[]>(['admin', 'movies', filter], (old) => old?.map((m) => (m.id === id ? { ...m, [field]: v } : m)));
    await patch(`/admin/movies/${id}`, { [field]: v });
    await refresh();
  };
  const toggleSeries = async (key: string, field: 'published' | 'featured', v: boolean) => {
    qc.setQueryData<AdminMovie[]>(['admin', 'movies', filter], (old) =>
      old?.map((m) => (m.seriesKey === key ? { ...m, [field]: field === 'featured' ? false : v } : m)),
    );
    await patch(`/admin/series/${encodeURIComponent(key)}`, { [field]: v });
    await refresh();
  };
  const renameSeries = async (key: string, current: string) => {
    const t = prompt('Show name', current);
    if (t && t.trim() && t !== current) {
      await patch(`/admin/series/${encodeURIComponent(key)}`, { title: t.trim() });
      await refresh();
    }
  };
  const selectIds = (ids: number[], on: boolean) => {
    const n = new Set(sel);
    ids.forEach((id) => (on ? n.add(id) : n.delete(id)));
    setSel(n);
  };
  const allIds = rows.map((r) => r.id);
  const allSelected = allIds.length > 0 && allIds.every((id) => sel.has(id));
  const movieCount = entries.filter((e) => e.kind === 'movie').length;
  const showCount = entries.length - movieCount;

  return (
    <>
      <PageHeader
        title="Library"
        sub={`${movieCount} movie${movieCount === 1 ? '' : 's'} · ${showCount} TV show${showCount === 1 ? '' : 's'} in this view. Only published titles are visible to guests.`}
      />
      {settings && !settings.tmdbConfigured && (
        <div className="mb-4 rounded-xl border border-sky-500/30 bg-sky-500/10 p-4 text-sm">
          Posters are frames taken from the videos and there are no descriptions or genres yet. Add a free{' '}
          <b>TMDB API key</b> in <Link to="/admin/settings" className="font-semibold underline">Settings</Link> to get real posters, cast, genres and trailers
          for every movie and show.
        </div>
      )}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {FILTERS.filter(([f]) => f !== 'unmatched' || settings?.tmdbConfigured).map(([f, label]) => (
          <button
            key={f}
            onClick={() => {
              setParams(f === 'all' ? {} : { filter: f });
              setSel(new Set());
            }}
            className={cx('rounded-full px-3 py-1 text-sm transition', filter === f ? 'bg-ink font-semibold text-black' : 'bg-surface-3 text-muted hover:text-ink')}
          >
            {label}
          </button>
        ))}
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search title, episode or path…" className="ml-auto w-full rounded-md border border-line bg-bg px-3 py-1.5 text-sm outline-none focus:border-ink/50 sm:w-64" />
      </div>

      {sel.size > 0 && (
        <div className="sticky top-14 z-20 mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface-2/95 p-2 backdrop-blur md:top-2">
          <span className="px-2 text-sm">{sel.size} selected</span>
          <Button size="sm" variant="primary" onClick={() => bulk('publish')}>Publish</Button>
          <Button size="sm" onClick={() => bulk('unpublish')}>Hide</Button>
          <Button size="sm" onClick={() => bulk('feature')}>Feature</Button>
          <Button size="sm" onClick={() => bulk('unfeature')}>Unfeature</Button>
          {settings?.tmdbConfigured && <Button size="sm" onClick={() => bulk('rematch')}>Re-match TMDB</Button>}
          <Button size="sm" onClick={() => bulk('sprites')}>Build thumbnails</Button>
          <Button size="sm" onClick={() => bulk('optimize')}>Pre-transcode MP4</Button>
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setSel(new Set())}>Clear</Button>
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-line bg-surface">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="border-b border-line text-xs uppercase tracking-wider text-muted">
            <tr>
              <th className="w-10 px-3 py-3">
                <input type="checkbox" aria-label="Select all" checked={allSelected} onChange={() => selectIds(allIds, !allSelected)} />
              </th>
              <th className="px-2 py-3 font-medium">Title</th>
              <th className="px-2 py-3 font-medium">Status</th>
              <th className="px-2 py-3 text-center font-medium">Published</th>
              <th className="px-2 py-3 text-center font-medium">Hero</th>
            </tr>
          </thead>
          <tbody>
            {isLoading &&
              Array.from({ length: 5 }).map((_, i) => (
                <tr key={i}>
                  <td colSpan={5} className="p-3">
                    <div className="shimmer h-14 rounded" />
                  </td>
                </tr>
              ))}
            {entries.map((e) =>
              e.kind === 'movie' ? (
                <MovieRow key={e.m.id} m={e.m} selected={sel.has(e.m.id)} onSelect={(on) => selectIds([e.m.id], on)} onEdit={() => setEditing(e.m.id)} onToggle={toggle} />
              ) : (
                <Fragment key={e.key}>
                  <SeriesRow
                    e={e}
                    expanded={open.has(e.key)}
                    selected={e.eps.every((m) => sel.has(m.id))}
                    onSelect={(on) => selectIds(e.eps.map((m) => m.id), on)}
                    onExpand={() => {
                      const n = new Set(open);
                      if (n.has(e.key)) n.delete(e.key);
                      else n.add(e.key);
                      setOpen(n);
                    }}
                    onToggle={(f, v) => toggleSeries(e.key, f, v)}
                    onRename={() => renameSeries(e.key, e.title)}
                  />
                  {open.has(e.key) &&
                    e.eps.map((m) => (
                      <MovieRow key={m.id} m={m} episode selected={sel.has(m.id)} onSelect={(on) => selectIds([m.id], on)} onEdit={() => setEditing(m.id)} onToggle={toggle} />
                    ))}
                </Fragment>
              ),
            )}
            {!isLoading && entries.length === 0 && (
              <tr>
                <td colSpan={5} className="py-12 text-center text-muted">
                  Nothing here.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <MovieEditor id={editing} onClose={() => setEditing(null)} />
    </>
  );
}

function StatusBadges({ m }: { m: AdminMovie }) {
  return (
    <div className="flex flex-wrap gap-1">
      {m.missing && <Badge tone="red">Missing file</Badge>}
      {m.unmatched && !m.missing && <Badge tone="yellow">Unmatched</Badge>}
      {m.quality && <Badge>{m.quality}</Badge>}
      {m.spriteReady && <Badge tone="blue">Thumbs</Badge>}
      {m.optimized && <Badge tone="green">Web MP4</Badge>}
    </div>
  );
}

function MovieRow({
  m,
  episode,
  selected,
  onSelect,
  onEdit,
  onToggle,
}: {
  m: AdminMovie;
  episode?: boolean;
  selected: boolean;
  onSelect: (on: boolean) => void;
  onEdit: () => void;
  onToggle: (id: number, field: 'published' | 'featured', v: boolean) => void;
}) {
  return (
    <tr className={cx('cursor-pointer border-t border-line/60 transition hover:bg-white/[.03]', selected && 'bg-accent/5', episode && 'bg-black/20')} onClick={onEdit}>
      <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
        <input type="checkbox" aria-label={`Select ${m.title}`} checked={selected} onChange={() => onSelect(!selected)} />
      </td>
      <td className="px-2 py-2">
        <div className={cx('flex items-center gap-3', episode && 'pl-8')}>
          {episode ? (
            <span className="w-16 shrink-0 font-mono text-xs text-muted">{epLabel(m)}</span>
          ) : (
            <Img src={m.poster} alt={m.title} fallbackTitle={m.title} className="h-14 w-10 shrink-0 rounded" />
          )}
          <div className="min-w-0">
            <p className="truncate font-medium">
              {episode ? (m.episodeTitle ?? `Episode ${m.episode ?? ''}`) : m.title}{' '}
              {!episode && m.year && <span className="text-muted">({m.year})</span>}
            </p>
            <p className="max-w-[460px] truncate text-xs text-muted" title={m.filePath}>
              {m.filePath} · {fmtBytes(m.fileSize)}
            </p>
          </div>
        </div>
      </td>
      <td className="px-2 py-2">
        <StatusBadges m={m} />
      </td>
      <td className="px-2 py-2 text-center" onClick={(e) => e.stopPropagation()}>
        <div className="flex justify-center">
          <Toggle checked={m.published} disabled={m.missing} onChange={(v) => onToggle(m.id, 'published', v)} label={`Publish ${m.title}`} />
        </div>
      </td>
      <td className="px-2 py-2 text-center" onClick={(e) => e.stopPropagation()}>
        {!episode && (
          <button aria-label={m.featured ? 'Remove from hero' : 'Feature on hero'} onClick={() => onToggle(m.id, 'featured', !m.featured)} className={cx('rounded p-1 transition', m.featured ? 'text-amber-300' : 'text-muted/40 hover:text-muted')}>
            <StarIcon size={20} />
          </button>
        )}
      </td>
    </tr>
  );
}

function SeriesRow({
  e,
  expanded,
  selected,
  onSelect,
  onExpand,
  onToggle,
  onRename,
}: {
  e: Extract<Entry, { kind: 'series' }>;
  expanded: boolean;
  selected: boolean;
  onSelect: (on: boolean) => void;
  onExpand: () => void;
  onToggle: (field: 'published' | 'featured', v: boolean) => void;
  onRename: () => void;
}) {
  const published = e.eps.filter((m) => m.published).length;
  const seasons = new Set(e.eps.map((m) => m.season ?? 1)).size;
  const featured = e.eps.some((m) => m.featured);
  const rep = e.eps[0];
  return (
    <tr className="cursor-pointer border-t border-line/60 transition hover:bg-white/[.03]" onClick={onExpand}>
      <td className="px-3 py-2" onClick={(ev) => ev.stopPropagation()}>
        <input type="checkbox" aria-label={`Select all episodes of ${e.title}`} checked={selected} onChange={() => onSelect(!selected)} />
      </td>
      <td className="px-2 py-2">
        <div className="flex items-center gap-3">
          <Img src={rep.poster} alt={e.title} fallbackTitle={e.title} className="h-14 w-10 shrink-0 rounded" />
          <div className="min-w-0">
            <p className="flex items-center gap-2 truncate font-medium">
              <ChevronDown size={16} className={cx('shrink-0 text-muted transition-transform', !expanded && '-rotate-90')} />
              {e.title}
              <Badge tone="blue">TV</Badge>
              <button aria-label="Rename show" onClick={(ev) => (ev.stopPropagation(), onRename())} className="rounded p-1 text-muted hover:text-ink">
                <PencilIcon size={14} />
              </button>
            </p>
            <p className="text-xs text-muted">
              {e.eps.length} episode{e.eps.length === 1 ? '' : 's'} · {seasons} season{seasons === 1 ? '' : 's'}
              {published > 0 && published < e.eps.length && ` · ${published} published`}
            </p>
          </div>
        </div>
      </td>
      <td className="px-2 py-2">
        <div className="flex flex-wrap gap-1">
          {e.eps.some((m) => m.unmatched) && <Badge tone="yellow">Unmatched</Badge>}
          {e.eps.some((m) => m.missing) && <Badge tone="red">Missing files</Badge>}
          {rep.quality && <Badge>{rep.quality}</Badge>}
        </div>
      </td>
      <td className="px-2 py-2 text-center" onClick={(ev) => ev.stopPropagation()}>
        <div className="flex justify-center">
          <Toggle checked={published === e.eps.length} onChange={(v) => onToggle('published', v)} label={`Publish all episodes of ${e.title}`} />
        </div>
      </td>
      <td className="px-2 py-2 text-center" onClick={(ev) => ev.stopPropagation()}>
        <button aria-label={featured ? 'Remove from hero' : 'Feature on hero'} onClick={() => onToggle('featured', !featured)} className={cx('rounded p-1 transition', featured ? 'text-amber-300' : 'text-muted/40 hover:text-muted')}>
          <StarIcon size={20} />
        </button>
      </td>
    </tr>
  );
}
