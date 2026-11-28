import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { useModal } from '../store';
import { useMovie, useSimilar, useToggleList } from '../lib/queries';
import { Img } from './Img';
import { CheckIcon, PlayIcon, PlusIcon, XIcon } from './Icons';
import { Spinner } from './States';
import { cx, fmtRuntime, fmtTime } from '../lib/format';
import type { SeriesInfo } from '@lanflix/shared';

export function DetailsModal() {
  const { movieId, layoutId, close, open } = useModal();
  const nav = useNavigate();
  const { data: m, isLoading, isError } = useMovie(movieId);
  const { data: similar } = useSimilar(movieId);
  const toggle = useToggleList();
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!movieId) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    scroller.current?.scrollTo({ top: 0 });
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [movieId, close]);

  const resume = m?.progress && m.progress.positionSec > 30;
  const play = (id?: number) => {
    if (!m) return;
    close();
    nav(`/watch/${id ?? m.series?.playId ?? m.id}`);
  };

  return (
    <AnimatePresence>
      {movieId && (
        <motion.div
          ref={scroller}
          key="overlay"
          className="thin-scroll fixed inset-0 z-50 overflow-y-auto bg-black/70 backdrop-blur-[2px]"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={(e) => e.target === e.currentTarget && close()}
        >
          <div className="flex min-h-full justify-center px-0 sm:px-4 sm:py-8" onClick={(e) => e.target === e.currentTarget && close()}>
            <motion.div
              layoutId={layoutId ?? undefined}
              initial={layoutId ? undefined : { opacity: 0, y: 40, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={layoutId ? undefined : { opacity: 0, y: 30, scale: 0.97 }}
              transition={{ type: 'spring', stiffness: 260, damping: 30 }}
              className="relative w-full max-w-[880px] overflow-hidden bg-surface sm:rounded-xl sm:shadow-[0_30px_90px_rgba(0,0,0,.8)]"
            >
              <button
                aria-label="Close"
                onClick={close}
                className="absolute right-3 top-3 z-10 rounded-full bg-surface/90 p-2 transition hover:bg-surface-3"
              >
                <XIcon size={22} />
              </button>
              {!m ? (
                <div className="flex aspect-video items-center justify-center">
                  {isLoading ? <Spinner /> : isError ? <p className="text-muted">This title isn't available.</p> : null}
                </div>
              ) : (
                <>
                  <div className="relative">
                    <Img src={m.backdrop ?? m.poster} alt={m.title} className="aspect-video w-full" eager />
                    <div className="absolute inset-0 bg-gradient-to-t from-surface via-surface/20 to-transparent" />
                    <div className="absolute inset-x-6 bottom-6 sm:inset-x-10 sm:bottom-10">
                      {m.logo ? (
                        <img src={m.logo} alt={m.title} className="mb-5 max-h-24 max-w-[60%] object-contain object-left sm:max-h-28" />
                      ) : (
                        <h2 className="text-shadow mb-4 font-display text-5xl leading-[0.9] sm:text-6xl">{m.title}</h2>
                      )}
                      <div className="flex items-center gap-2.5">
                        <button onClick={() => play()} className="flex items-center gap-2 rounded-md bg-ink px-6 py-2 text-lg font-bold text-black transition hover:bg-ink/85">
                          <PlayIcon size={24} /> {m.series ? m.series.playLabel : resume ? 'Resume' : 'Play'}
                        </button>
                        <button
                          aria-label={m.inList ? 'Remove from My List' : 'Add to My List'}
                          onClick={() => toggle.mutate({ movieId: m.id, add: !m.inList })}
                          className="rounded-full border-2 border-ink/50 bg-surface/50 p-2 transition hover:border-ink"
                        >
                          {m.inList ? <CheckIcon size={22} /> : <PlusIcon size={22} />}
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="grid gap-8 px-6 pb-10 sm:grid-cols-[1.6fr_1fr] sm:px-10">
                    <div>
                      {!m.series && resume && m.progress && (
                        <div className="mb-4">
                          <div className="mb-1 h-1 overflow-hidden rounded-full bg-white/20">
                            <div className="h-full bg-accent" style={{ width: `${(m.progress.positionSec / m.progress.durationSec) * 100}%` }} />
                          </div>
                          <p className="text-xs text-muted">{fmtTime(m.progress.durationSec - m.progress.positionSec)} left</p>
                        </div>
                      )}
                      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
                        {m.rating != null && <span className="font-semibold text-emerald-400">{Math.round(m.rating * 10)}% match</span>}
                        {m.year && <span className="text-ink/80">{m.year}</span>}
                        {m.maturityRating && <span className="rounded-sm border border-ink/40 px-1.5 text-xs">{m.maturityRating}</span>}
                        {m.series ? (
                          <span className="text-ink/80">
                            {m.series.seasons.length > 1 ? `${m.series.seasons.length} Seasons` : `${m.series.seasons[0]?.episodes.length ?? 0} Episodes`}
                          </span>
                        ) : m.runtimeMin ? (
                          <span className="text-ink/80">{fmtRuntime(m.runtimeMin)}</span>
                        ) : null}
                        {m.quality && <span className="rounded-sm border border-ink/40 px-1 text-[10px] font-bold">{m.quality}</span>}
                      </div>
                      {m.tagline && <p className="mb-2 italic text-ink/70">{m.tagline}</p>}
                      <p className="leading-relaxed text-ink/90">{m.overview ?? 'No description available.'}</p>
                    </div>
                    <div className="space-y-2.5 text-sm">
                      {m.cast.length > 0 && (
                        <p>
                          <span className="text-muted">Cast: </span>
                          {m.cast.slice(0, 6).map((c) => c.name).join(', ')}
                        </p>
                      )}
                      {m.director && (
                        <p>
                          <span className="text-muted">Director: </span>
                          {m.director}
                        </p>
                      )}
                      {m.genres.length > 0 && (
                        <p>
                          <span className="text-muted">Genres: </span>
                          {m.genres.join(', ')}
                        </p>
                      )}
                      {m.audioTracks.length > 0 && (
                        <p>
                          <span className="text-muted">Audio: </span>
                          {[...new Set(m.audioTracks.map((a) => a.language ?? 'Original'))].join(', ')}
                        </p>
                      )}
                      {m.subtitles.length > 0 && (
                        <p>
                          <span className="text-muted">Subtitles: </span>
                          {[...new Set(m.subtitles.map((s) => s.language ?? 'Unknown'))].join(', ')}
                        </p>
                      )}
                    </div>
                  </div>

                  {m.series && <Episodes series={m.series} onPlay={play} />}

                  {similar && similar.length > 0 && (
                    <div className="px-6 pb-10 sm:px-10">
                      <h3 className="mb-4 text-xl font-semibold">More Like This</h3>
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                        {similar.slice(0, 9).map((s) => (
                          <button
                            key={s.id}
                            onClick={() => open(s.id)}
                            className="group overflow-hidden rounded-md bg-surface-2 text-left transition hover:bg-surface-3"
                          >
                            <div className="relative">
                              <Img src={s.backdrop ?? s.poster} alt={s.title} className="aspect-video w-full" />
                              <span className="absolute inset-0 flex items-center justify-center opacity-0 transition group-hover:opacity-100">
                                <span className="rounded-full border-2 border-ink bg-black/50 p-2">
                                  <PlayIcon size={18} />
                                </span>
                              </span>
                            </div>
                            <div className="p-3">
                              <p className="truncate text-sm font-semibold">{s.title}</p>
                              <p className="mt-1 text-xs text-muted">
                                {[s.year, s.maturityRating, fmtRuntime(s.runtimeMin)].filter(Boolean).join(' · ')}
                              </p>
                              {s.overview && <p className="mt-2 line-clamp-3 text-xs text-ink/70">{s.overview}</p>}
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </motion.div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function Episodes({ series, onPlay }: { series: SeriesInfo; onPlay: (id: number) => void }) {
  const current = series.seasons.find((x) => x.episodes.some((e) => e.id === series.playId))?.season ?? series.seasons[0]?.season;
  const [season, setSeason] = useState(current);
  useEffect(() => setSeason(current), [series.key, current]);
  const eps = series.seasons.find((x) => x.season === season)?.episodes ?? [];
  return (
    <div className="px-6 pb-8 sm:px-10">
      <div className="mb-4 flex items-center justify-between gap-4">
        <h3 className="text-xl font-semibold">Episodes</h3>
        {series.seasons.length > 1 ? (
          <select
            aria-label="Season"
            value={season}
            onChange={(e) => setSeason(Number(e.target.value))}
            className="rounded border border-ink/30 bg-surface-2 px-3 py-1.5 text-sm outline-none hover:border-ink"
          >
            {series.seasons.map((x) => (
              <option key={x.season} value={x.season}>
                Season {x.season} ({x.episodes.length})
              </option>
            ))}
          </select>
        ) : (
          <span className="text-sm text-muted">Season {season}</span>
        )}
      </div>
      <ol className="divide-y divide-line overflow-hidden rounded-md border border-line">
        {eps.map((e) => (
          <li key={e.id}>
            <button
              onClick={() => onPlay(e.id)}
              className={cx('group flex w-full items-center gap-4 p-3 text-left transition hover:bg-surface-3 sm:p-4', e.id === series.playId && 'bg-surface-2')}
            >
              <span className="w-6 shrink-0 text-center text-xl text-muted">{e.episode}</span>
              <div className="relative w-28 shrink-0 overflow-hidden rounded sm:w-36">
                <Img src={e.still} alt="" className="aspect-video w-full" />
                <span className="absolute inset-0 flex items-center justify-center opacity-0 transition group-hover:opacity-100">
                  <span className="rounded-full border-2 border-ink bg-black/50 p-1.5">
                    <PlayIcon size={16} />
                  </span>
                </span>
                {e.progress && (
                  <span className="absolute inset-x-0 bottom-0 h-1 bg-white/30">
                    <span className="block h-full bg-accent" style={{ width: `${(e.progress.positionSec / Math.max(1, e.progress.durationSec)) * 100}%` }} />
                  </span>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-3">
                  <p className="truncate font-medium">{e.title ?? `Episode ${e.episode}`}</p>
                  <span className="shrink-0 text-xs text-muted">
                    {e.completed ? <CheckIcon size={16} className="inline text-emerald-400" /> : e.runtimeMin ? `${e.runtimeMin}m` : ''}
                  </span>
                </div>
              </div>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}
