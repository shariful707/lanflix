import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import Hls from 'hls.js';
import type { PlaybackMode, StreamStartResponse } from '@lanflix/shared';
import { useMovie, useSimilar } from '../lib/queries';
import { useProfile, usePlayerPrefs } from '../store';
import { api, ApiError, post } from '../lib/api';
import { detectCaps } from '../lib/caps';
import { activeCues, cueText, parseSprites, parseVtt, type Cue, type SpriteCue } from '../lib/vtt';
import { cx, fmtTime } from '../lib/format';
import { SeekBar } from '../components/Player/SeekBar';
import { AudioSubsMenu, MenuShell, QualityMenu } from '../components/Player/Menus';
import { Spinner } from '../components/States';
import { Img } from '../components/Img';
import {
  BackIcon,
  ExitFullscreenIcon,
  Forward10Icon,
  FullscreenIcon,
  GearIcon,
  MuteIcon,
  PauseIcon,
  PipIcon,
  PlayIcon,
  Rewind10Icon,
  SubtitlesIcon,
  VolumeIcon,
  VolumeLowIcon,
} from '../components/Icons';

type Quality = 'auto' | 'original' | '1080p' | '720p' | '480p';
type Phase = 'loading' | 'prompt' | 'starting' | 'ready' | 'error' | 'busy' | 'stopped';

const SUB_SIZES = {
  small: 'text-[clamp(14px,2.2vw,22px)]',
  medium: 'text-[clamp(16px,3vw,32px)]',
  large: 'text-[clamp(20px,4vw,44px)]',
};

export default function Watch() {
  const { id } = useParams();
  const movieId = Number(id);
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const profileId = useProfile((s) => s.profileId);
  const prefs = usePlayerPrefs();
  const { data: movie, isError: movieErr } = useMovie(movieId);
  const { data: similar } = useSimilar(movieId);

  const videoRef = useRef<HTMLVideoElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const sess = useRef<{ sid: string; mode: PlaybackMode; offset: number } | null>(null);
  const token = useRef(0);
  const timeRef = useRef(0);
  /** stream was released while the page was in the background; resume when it's visible again */
  const parked = useRef(false);
  const pendingSeek = useRef<{ t: number; until: number } | null>(null);
  const hideTimer = useRef<number>();
  const startedOnce = useRef(false);

  const [phase, setPhase] = useState<Phase>('loading');
  const [errMsg, setErrMsg] = useState('');
  const [mode, setMode] = useState<PlaybackMode>();
  const [time, setTime] = useState(0);
  const [avail, setAvail] = useState<[number, number]>([0, 0]);
  const [paused, setPaused] = useState(true);
  const [waiting, setWaiting] = useState(true);
  const [needsTap, setNeedsTap] = useState(false);
  const [controls, setControls] = useState(true);
  const [menu, setMenu] = useState<null | 'subs' | 'quality'>(null);
  const [isFs, setIsFs] = useState(false);
  const [audio, setAudio] = useState<number | null>(null);
  const [subId, setSubId] = useState<number | null>(null);
  const [cues, setCues] = useState<Cue[]>([]);
  const [sprites, setSprites] = useState<SpriteCue[]>([]);
  const [ended, setEnded] = useState(false);
  const [scrubbing, setScrubbing] = useState(false);
  const [flash, setFlash] = useState<null | 'back' | 'fwd'>(null);

  const duration = movie?.durationSec ?? 0;
  const next = movie?.nextEpisode
    ? {
        id: movie.nextEpisode.id,
        title: [movie.nextEpisode.label, movie.nextEpisode.title].filter(Boolean).join(' · '),
        backdrop: movie.nextEpisode.still,
        poster: null,
      }
    : similar?.[0];

  /* ------------------------------------------------------------ session control */
  const teardown = useCallback(() => {
    hlsRef.current?.destroy();
    hlsRef.current = null;
    const s = sess.current;
    if (s)
      void api(`/stream/${s.sid}/stop`, { method: 'POST', body: {}, keepalive: true }).catch(() => undefined);
    sess.current = null;
    const v = videoRef.current;
    if (v) {
      v.pause();
      v.removeAttribute('src');
      v.load();
    }
  }, []);

  const saveProgress = useCallback(
    (completedHint = false) => {
      if (!profileId || !duration) return;
      const t = completedHint ? duration : timeRef.current;
      if (t < 5) return;
      void api(`/profiles/${profileId}/progress/${movieId}`, {
        method: 'PUT',
        body: { positionSec: t, durationSec: duration },
        keepalive: true,
      }).catch(() => undefined);
    },
    [profileId, movieId, duration],
  );

  const start = useCallback(
    async (at: number, o: { quality?: Quality; audio?: number | null; subtitle?: number | null } = {}) => {
      const v = videoRef.current;
      if (!v || !movie) return;
      const my = ++token.current;
      teardown();
      pendingSeek.current = null;
      setPhase('starting');
      setWaiting(true);
      setEnded(false);
      setNeedsTap(false);
      timeRef.current = at;
      setTime(at);
      const quality = o.quality ?? prefs.quality;
      const audioTrack = o.audio !== undefined ? o.audio : audio;
      const subChoice = o.subtitle !== undefined ? o.subtitle : subId;
      const sub = movie.subtitles.find((s) => s.id === subChoice);
      try {
        const r = await post<StreamStartResponse>('/stream/start', {
          movieId,
          profileId,
          quality,
          audioTrack,
          subtitleTrack: sub?.image ? sub.id : null,
          startTime: at,
          caps: detectCaps() as Record<string, unknown>,
        });
        if (my !== token.current) {
          void post(`/stream/${r.sessionId}/stop`).catch(() => undefined);
          return;
        }
        sess.current = { sid: r.sessionId, mode: r.mode, offset: r.offset };
        setMode(r.mode);
        v.volume = usePlayerPrefs.getState().volume;
        v.muted = usePlayerPrefs.getState().muted;
        if (r.mode === 'direct') {
          v.src = r.url;
          if (at > 0) v.addEventListener('loadedmetadata', () => (v.currentTime = at), { once: true });
        } else if (Hls.isSupported()) {
          const hls = new Hls({
            startPosition: 0,
            maxBufferLength: 40,
            maxMaxBufferLength: 120,
            backBufferLength: 90,
            manifestLoadingTimeOut: 40_000,
            manifestLoadingMaxRetry: 1,
            levelLoadingTimeOut: 40_000,
            fragLoadingTimeOut: 40_000,
            fragLoadingMaxRetry: 4,
          });
          hlsRef.current = hls;
          hls.on(Hls.Events.ERROR, (_e, data) => {
            if (!data.fatal || my !== token.current) return;
            if (data.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
            else void recover();
          });
          hls.loadSource(r.url);
          hls.attachMedia(v);
        } else {
          // Safari / iOS native HLS
          v.src = r.url;
          v.addEventListener('loadedmetadata', () => v.currentTime > 1 && (v.currentTime = 0), {
            once: true,
          });
        }
        setPhase('ready');
        try {
          await v.play();
        } catch (e) {
          if ((e as Error).name === 'NotAllowedError') setNeedsTap(true);
        }
      } catch (e) {
        if (my !== token.current) return;
        setErrMsg((e as Error).message);
        setPhase(e instanceof ApiError && e.code === 'busy' ? 'busy' : 'error');
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [movie, movieId, profileId, prefs.quality, audio, subId, teardown],
  );

  /** Session died (heartbeat timeout, network blip, host stop) — find out which, then resume. */
  const recover = useCallback(async () => {
    const s = sess.current;
    if (!s) return;
    // never start a new stream for a page nobody is looking at (phone locked / app switched)
    if (document.visibilityState === 'hidden') {
      parked.current = true;
      return;
    }
    try {
      await post(`/stream/${s.sid}/ping`, { position: timeRef.current });
      // session alive → probably a transient network error; restart at the same point
      void start(timeRef.current);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'stopped_by_host') {
        teardown();
        setErrMsg(e.message);
        setPhase('stopped');
      } else void start(timeRef.current);
    }
  }, [start, teardown]);

  // initial start / resume prompt
  useEffect(() => {
    if (!movie || startedOnce.current) return;
    startedOnce.current = true;
    const preferred = prefs.subLang
      ? movie.subtitles.find((s) => !s.image && s.language === prefs.subLang)
      : undefined;
    const forced = movie.subtitles.find((s) => s.forced && !s.image);
    const initialSub = preferred?.id ?? forced?.id ?? null;
    setSubId(initialSub);
    const t = Number(sp.get('t'));
    if (t > 0) void start(t, { subtitle: initialSub });
    else if (movie.progress && movie.progress.positionSec > 30) setPhase('prompt');
    else void start(0, { subtitle: initialSub });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [movie]);

  // cleanup on leave
  useEffect(
    () => () => {
      saveProgress();
      token.current++;
      teardown();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // heartbeat + periodic progress save
  useEffect(() => {
    const video = videoRef.current;
    const ping = setInterval(() => {
      const s = sess.current;
      if (!s) return;
      post(`/stream/${s.sid}/ping`, { position: timeRef.current }).catch((e) => {
        if (e instanceof ApiError && e.code === 'stopped_by_host') {
          teardown();
          setErrMsg(e.message);
          setPhase('stopped');
        } else if (e instanceof ApiError && e.status === 404) {
          // session timed out: restart only if someone is actually watching right now
          if (document.visibilityState === 'hidden' || videoRef.current?.paused) parked.current = true;
          else void start(timeRef.current);
        }
      });
    }, 15_000);
    const save = setInterval(() => !videoRef.current?.paused && saveProgress(), 10_000);
    let hideTimer: ReturnType<typeof setTimeout> | undefined;
    // phone locked / switched app: iOS pauses the video and freezes our timers, so the
    // server would only notice after the heartbeat timeout. Release the stream right away
    // (unless it keeps playing, e.g. Picture-in-Picture or AirPlay).
    const releaseIfIdle = () => {
      const s = sess.current;
      const v = videoRef.current;
      if (!s || !v || !v.paused || document.visibilityState !== 'hidden') return;
      parked.current = true;
      teardown();
    };
    const resumeParked = () => {
      if (!parked.current || document.visibilityState !== 'visible') return;
      parked.current = false;
      void start(timeRef.current); // pick up where we left off (shows "tap to play" if needed)
    };
    const onHide = () => {
      clearTimeout(hideTimer);
      video?.removeEventListener('pause', releaseIfIdle);
      if (document.visibilityState === 'hidden') {
        saveProgress();
        releaseIfIdle();
        video?.addEventListener('pause', releaseIfIdle, { once: true }); // iOS pauses it a moment later
        hideTimer = setTimeout(releaseIfIdle, 3000);
      } else resumeParked();
    };
    // tab closed / hard navigation: React cleanup won't run, so stop the session with a beacon
    const onPageHide = () => {
      saveProgress();
      const s = sess.current;
      if (s && navigator.sendBeacon)
        navigator.sendBeacon(`/api/stream/${s.sid}/stop`, new Blob(['{}'], { type: 'application/json' }));
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onPageHide);
    video?.addEventListener('play', resumeParked); // session timed out while paused, then Play pressed
    return () => {
      clearInterval(ping);
      clearInterval(save);
      clearTimeout(hideTimer);
      video?.removeEventListener('pause', releaseIfIdle);
      video?.removeEventListener('play', resumeParked);
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [saveProgress, start, teardown]);

  // subtitles (text → client overlay)
  useEffect(() => {
    setCues([]);
    const s = movie?.subtitles.find((x) => x.id === subId);
    if (!s || s.image) return;
    let alive = true;
    fetch(`/api/movies/${movieId}/subtitles/${s.id}.vtt`)
      .then((r) => (r.ok ? r.text() : ''))
      .then((t) => alive && setCues(parseVtt(t)))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [subId, movie, movieId]);

  // seek-preview sprites
  useEffect(() => {
    if (!movie?.hasSprites) return;
    fetch(`/api/movies/${movieId}/sprites.vtt`)
      .then((r) => (r.ok ? r.text() : ''))
      .then((t) => setSprites(parseSprites(t, `/api/movies/${movieId}`)))
      .catch(() => undefined);
  }, [movie?.hasSprites, movieId]);

  /* ------------------------------------------------------------ video events */
  const seekEnd = () => {
    const v = videoRef.current;
    if (!v) return 0;
    if (v.seekable.length) return v.seekable.end(v.seekable.length - 1);
    if (v.buffered.length) return v.buffered.end(v.buffered.length - 1);
    return 0;
  };

  const onTime = () => {
    const v = videoRef.current;
    const s = sess.current;
    if (!v || !s) return;
    const offset = s.mode === 'direct' ? 0 : s.offset;
    const t = offset + v.currentTime;
    if (!scrubbing && !pendingSeek.current) {
      timeRef.current = t;
      setTime(t);
    }
    setAvail(s.mode === 'direct' ? [0, duration] : [offset, offset + seekEnd()]);
    // pending seek just ahead of the transcoder
    const p = pendingSeek.current;
    if (p) {
      const rel = p.t - offset;
      if (seekEnd() >= rel + 1) {
        pendingSeek.current = null;
        v.currentTime = rel;
      } else if (Date.now() > p.until) {
        pendingSeek.current = null;
        void start(p.t);
      }
    }
    if (duration && t >= duration - 0.6 && !ended && s.mode !== 'direct') onEnded();
  };

  const onEnded = () => {
    setEnded(true);
    saveProgress(true);
  };

  const seek = (target: number) => {
    const v = videoRef.current;
    const s = sess.current;
    if (!v || !s) return;
    const t = Math.min(Math.max(0, target), Math.max(0, duration - 1));
    timeRef.current = t;
    setTime(t);
    setEnded(false);
    if (s.mode === 'direct') {
      v.currentTime = t;
      return;
    }
    const rel = t - s.offset;
    const end = seekEnd();
    if (rel >= 0 && rel <= end - 0.5) {
      v.currentTime = rel;
      return;
    }
    if (rel > end && rel - end <= 30) {
      pendingSeek.current = { t, until: Date.now() + 7000 };
      setWaiting(true);
      return;
    }
    void start(t);
  };

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (ended) return seek(0);
    if (v.paused) {
      void v.play().catch(() => undefined);
      setNeedsTap(false);
    } else {
      v.pause();
      saveProgress();
    }
  };

  const setVolume = (vol: number) => {
    const v = videoRef.current;
    const x = Math.min(1, Math.max(0, vol));
    if (v) {
      v.volume = x;
      v.muted = x === 0;
    }
    prefs.set({ volume: x, muted: x === 0 });
  };
  const toggleMute = () => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    if (!v.muted && v.volume === 0) v.volume = 0.5;
    prefs.set({ muted: v.muted, volume: v.volume });
  };

  const toggleFs = () => {
    const el = boxRef.current as any;
    const v = videoRef.current as any;
    if (document.fullscreenElement) void document.exitFullscreen();
    else if (el?.requestFullscreen) el.requestFullscreen().catch(() => undefined);
    else if (v?.webkitEnterFullscreen) v.webkitEnterFullscreen();
  };
  useEffect(() => {
    const f = () => setIsFs(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', f);
    return () => document.removeEventListener('fullscreenchange', f);
  }, []);

  const togglePip = async () => {
    const v = videoRef.current;
    if (!v) return;
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await v.requestPictureInPicture();
    } catch {
      /* not supported */
    }
  };

  /* ------------------------------------------------------------ controls visibility */
  const poke = useCallback(() => {
    setControls(true);
    clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused) setControls(false);
    }, 3000);
  }, []);
  useEffect(() => {
    if (menu || paused) {
      setControls(true);
      clearTimeout(hideTimer.current);
    } else poke();
  }, [menu, paused, poke]);

  // keyboard shortcuts
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT' || e.metaKey || e.ctrlKey || e.altKey) return;
      const v = videoRef.current;
      let handled = true;
      switch (e.key) {
        case ' ':
        case 'k':
        case 'K':
          togglePlay();
          break;
        case 'ArrowLeft':
          seek(timeRef.current - 10);
          setFlash('back');
          break;
        case 'ArrowRight':
          seek(timeRef.current + 10);
          setFlash('fwd');
          break;
        case 'ArrowUp':
          setVolume((v?.muted ? 0 : (v?.volume ?? 1)) + 0.1);
          break;
        case 'ArrowDown':
          setVolume((v?.volume ?? 1) - 0.1);
          break;
        case 'f':
        case 'F':
          toggleFs();
          break;
        case 'm':
        case 'M':
          toggleMute();
          break;
        case 'Escape':
          if (menu) setMenu(null);
          else handled = false;
          break;
        default:
          handled = false;
      }
      if (handled) {
        e.preventDefault();
        poke();
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 500);
    return () => clearTimeout(t);
  }, [flash]);

  /* ------------------------------------------------------------ touch: double-tap to skip */
  const lastTap = useRef(0);
  const onSurfaceClick = (e: React.MouseEvent) => {
    const touch =
      (e.nativeEvent as PointerEvent).pointerType === 'touch' || matchMedia('(pointer: coarse)').matches;
    if (!touch) {
      togglePlay();
      return;
    }
    const now = Date.now();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const side =
      e.clientX - r.left < r.width * 0.35 ? 'back' : e.clientX - r.left > r.width * 0.65 ? 'fwd' : null;
    if (now - lastTap.current < 300 && side) {
      seek(timeRef.current + (side === 'fwd' ? 10 : -10));
      setFlash(side);
      lastTap.current = 0;
      return;
    }
    lastTap.current = now;
    setTimeout(() => {
      if (lastTap.current !== now) return;
      if (controls) setControls(false);
      else poke();
    }, 280);
  };

  /* ------------------------------------------------------------ menu actions */
  const changeQuality = (q: Quality) => {
    prefs.set({ quality: q });
    setMenu(null);
    void start(timeRef.current, { quality: q });
  };
  const changeAudio = (i: number) => {
    setAudio(i);
    setMenu(null);
    void start(timeRef.current, { audio: i });
  };
  const changeSub = (id: number | null) => {
    const prev = movie?.subtitles.find((s) => s.id === subId);
    const nextSub = movie?.subtitles.find((s) => s.id === id);
    setSubId(id);
    prefs.set({ subLang: nextSub?.language ?? null });
    if (prev?.image || nextSub?.image) void start(timeRef.current, { subtitle: id }); // burn-in needs a new transcode
  };

  const subText = useMemo(() => activeCues(cues, time).map((c) => cueText(c.text)), [cues, time]);
  const showNext =
    !!next && duration > 120 && (ended || (duration - time < (movie?.nextEpisode ? 40 : 20) && time > 0));
  const vol = prefs.muted ? 0 : prefs.volume;
  const VolIcon = vol === 0 ? MuteIcon : vol < 0.5 ? VolumeLowIcon : VolumeIcon;
  const resumeAt = movie?.progress?.positionSec ?? 0;

  if (movieErr)
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-black">
        <p className="text-xl">This title isn't available.</p>
        <button onClick={() => nav('/browse')} className="rounded bg-ink px-6 py-2 font-semibold text-black">
          Back to Home
        </button>
      </div>
    );

  return (
    <div
      ref={boxRef}
      className={cx('fixed inset-0 z-[60] select-none overflow-hidden bg-black', !controls && 'cursor-none')}
      onMouseMove={poke}
      onTouchStart={() => !controls && poke()}
    >
      <video
        ref={videoRef}
        className="absolute inset-0 h-full w-full object-contain"
        playsInline
        preload="auto"
        crossOrigin="anonymous"
        onTimeUpdate={onTime}
        onProgress={onTime}
        onPlay={() => setPaused(false)}
        onPause={() => setPaused(true)}
        onWaiting={() => setWaiting(true)}
        onPlaying={() => setWaiting(false)}
        onCanPlay={() => setWaiting(false)}
        onSeeking={() => setWaiting(true)}
        onSeeked={() => setWaiting(false)}
        onEnded={onEnded}
        onError={() => sess.current && phase === 'ready' && void recover()}
      />

      {/* click surface */}
      <div
        className="absolute inset-0"
        onClick={onSurfaceClick}
        onDoubleClick={(e) => !matchMedia('(pointer: coarse)').matches && (e.preventDefault(), toggleFs())}
      />

      {/* subtitles */}
      {subText.length > 0 && (
        <div
          className={cx(
            'pointer-events-none absolute inset-x-0 flex flex-col items-center px-[6%] text-center transition-all duration-300',
            controls ? 'bottom-32 sm:bottom-36' : 'bottom-[7%]',
          )}
        >
          {subText.map((t, i) => (
            <span
              key={i}
              className={cx(
                'whitespace-pre-line font-semibold leading-snug text-white',
                SUB_SIZES[prefs.subSize],
                prefs.subBackground ? 'rounded bg-black/70 px-3 py-0.5' : '',
              )}
              style={{
                textShadow: prefs.subBackground ? undefined : '0 0 6px #000, 0 2px 3px #000, 0 0 2px #000',
              }}
            >
              {t}
            </span>
          ))}
        </div>
      )}

      {/* skip flash */}
      <AnimatePresence>
        {flash && (
          <motion.div
            key={flash + time}
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            className={cx(
              'pointer-events-none absolute top-1/2 -translate-y-1/2 rounded-full bg-black/50 p-5',
              flash === 'back' ? 'left-[15%]' : 'right-[15%]',
            )}
          >
            {flash === 'back' ? <Rewind10Icon size={44} /> : <Forward10Icon size={44} />}
          </motion.div>
        )}
      </AnimatePresence>

      {/* center states */}
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
        {(phase === 'loading' ||
          phase === 'starting' ||
          (phase === 'ready' && waiting && !paused) ||
          pendingSeek.current) &&
          !needsTap && <Spinner size={72} />}
      </div>
      {phase === 'ready' && (needsTap || (paused && !waiting && !ended)) && (
        <button
          aria-label="Play"
          onClick={togglePlay}
          className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-black/45 p-6 backdrop-blur-sm transition hover:scale-105 hover:bg-black/60"
        >
          <PlayIcon size={56} />
        </button>
      )}

      {/* resume prompt */}
      <AnimatePresence>
        {phase === 'prompt' && movie && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 z-20 flex items-center justify-center bg-black/70 p-6 backdrop-blur-md"
          >
            <div className="absolute inset-0 -z-10 opacity-30">
              <Img src={movie.backdrop} alt="" className="h-full w-full" />
            </div>
            <motion.div
              initial={{ y: 20, scale: 0.97 }}
              animate={{ y: 0, scale: 1 }}
              className="w-full max-w-md text-center"
            >
              <h2 className="mb-1 font-display text-5xl">{movie.title}</h2>
              <p className="mb-8 text-muted">You stopped at {fmtTime(resumeAt)}</p>
              <div className="flex flex-col gap-3">
                <button
                  autoFocus
                  onClick={() => start(resumeAt)}
                  className="flex items-center justify-center gap-2 rounded-md bg-ink py-3 text-lg font-bold text-black hover:bg-ink/85"
                >
                  <PlayIcon size={22} /> Resume from {fmtTime(resumeAt)}
                </button>
                <button
                  onClick={() => start(0)}
                  className="rounded-md bg-white/15 py-3 text-lg font-semibold hover:bg-white/25"
                >
                  Start over
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* error / busy */}
      {(phase === 'error' || phase === 'busy' || phase === 'stopped') && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/80 p-6 text-center">
          <div className="max-w-md">
            <h2 className="mb-3 text-2xl font-semibold">
              {phase === 'busy'
                ? 'The cinema is busy'
                : phase === 'stopped'
                  ? 'Playback stopped'
                  : "Couldn't play this movie"}
            </h2>
            <p className="mb-6 text-muted">{errMsg}</p>
            <div className="flex flex-wrap justify-center gap-3">
              {phase === 'busy' && prefs.quality !== '480p' && (
                <button
                  onClick={() => changeQuality('480p')}
                  className="rounded bg-ink px-5 py-2 font-semibold text-black"
                >
                  Try 480p
                </button>
              )}
              <button
                onClick={() => start(timeRef.current)}
                className="rounded bg-white/15 px-5 py-2 font-semibold hover:bg-white/25"
              >
                Try again
              </button>
              <button onClick={() => nav(-1)} className="rounded px-5 py-2 text-muted hover:text-ink">
                Go back
              </button>
            </div>
          </div>
        </div>
      )}

      {/* next up */}
      <AnimatePresence>
        {showNext && next && phase === 'ready' && (
          <NextUp
            key="next"
            next={next}
            ended={ended}
            onPlay={() => nav(`/watch/${next.id}`, { replace: true })}
          />
        )}
      </AnimatePresence>

      {/* chrome */}
      <motion.div
        className="pointer-events-none absolute inset-0"
        animate={{ opacity: controls || phase !== 'ready' ? 1 : 0 }}
        transition={{ duration: 0.3 }}
      >
        <div className="pointer-events-auto absolute inset-x-0 top-0 flex items-center gap-4 bg-gradient-to-b from-black/80 to-transparent px-4 pb-12 pt-4 sm:px-8">
          <button
            aria-label="Back"
            onClick={() => nav(-1)}
            className="rounded-full p-2 transition hover:bg-white/10"
          >
            <BackIcon size={30} />
          </button>
          <div className="min-w-0">
            <p className="truncate text-lg font-semibold sm:text-xl">
              {movie?.title}
              {movie?.episode && (
                <span className="ml-2 font-normal text-ink/75">
                  {movie.episode.label}
                  {movie.episode.title ? ` · ${movie.episode.title}` : ''}
                </span>
              )}
            </p>
            {mode && (
              <p className="text-xs uppercase tracking-wider text-muted">
                {mode === 'direct' ? 'Direct play' : mode === 'remux' ? 'Direct stream' : 'Transcoding'}
              </p>
            )}
          </div>
        </div>

        {phase === 'ready' && (
          <div className="pointer-events-auto absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/50 to-transparent px-4 pb-4 pt-20 sm:px-8 sm:pb-6">
            <div className="flex items-center gap-3">
              <div className="flex-1">
                <SeekBar
                  duration={duration}
                  current={time}
                  available={avail}
                  sprites={sprites}
                  onSeek={seek}
                  onScrub={setScrubbing}
                />
              </div>
              <span className="w-[4.5rem] text-right text-sm tabular-nums text-ink/90">
                -{fmtTime(Math.max(0, duration - time))}
              </span>
            </div>
            <div className="mt-2 flex items-center gap-1 sm:gap-3">
              <CtrlButton label={paused ? 'Play (k)' : 'Pause (k)'} onClick={togglePlay}>
                {paused ? <PlayIcon size={30} /> : <PauseIcon size={30} />}
              </CtrlButton>
              <CtrlButton label="Back 10 seconds" onClick={() => seek(timeRef.current - 10)}>
                <Rewind10Icon size={28} />
              </CtrlButton>
              <CtrlButton label="Forward 10 seconds" onClick={() => seek(timeRef.current + 10)}>
                <Forward10Icon size={28} />
              </CtrlButton>
              <div className="group/vol flex items-center">
                <CtrlButton label="Mute (m)" onClick={toggleMute}>
                  <VolIcon size={28} />
                </CtrlButton>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={vol}
                  aria-label="Volume"
                  onChange={(e) => setVolume(Number(e.target.value))}
                  className="lf-range hidden w-0 opacity-0 transition-all duration-300 group-hover/vol:w-24 group-hover/vol:opacity-100 sm:block"
                  style={{ ['--val' as string]: `${vol * 100}%` }}
                />
              </div>
              <span className="ml-1 hidden text-sm tabular-nums text-ink/80 sm:inline">
                {fmtTime(time)} / {fmtTime(duration)}
              </span>
              <div className="ml-auto flex items-center gap-1 sm:gap-3">
                <div className="relative">
                  <CtrlButton
                    label="Audio & subtitles"
                    onClick={() => setMenu(menu === 'subs' ? null : 'subs')}
                  >
                    <SubtitlesIcon size={28} />
                  </CtrlButton>
                  <AnimatePresence>
                    {menu === 'subs' && movie && (
                      <MenuShell onClose={() => setMenu(null)}>
                        <AudioSubsMenu
                          movie={movie}
                          audio={audio}
                          subtitle={subId}
                          subSize={prefs.subSize}
                          subBg={prefs.subBackground}
                          onAudio={changeAudio}
                          onSubtitle={changeSub}
                          onSubSize={(s) => prefs.set({ subSize: s })}
                          onSubBg={(b) => prefs.set({ subBackground: b })}
                        />
                      </MenuShell>
                    )}
                  </AnimatePresence>
                </div>
                <div className="relative">
                  <CtrlButton label="Quality" onClick={() => setMenu(menu === 'quality' ? null : 'quality')}>
                    <GearIcon size={26} />
                  </CtrlButton>
                  <AnimatePresence>
                    {menu === 'quality' && (
                      <MenuShell onClose={() => setMenu(null)}>
                        <QualityMenu value={prefs.quality} onChange={changeQuality} mode={mode} />
                      </MenuShell>
                    )}
                  </AnimatePresence>
                </div>
                {typeof document !== 'undefined' && document.pictureInPictureEnabled && (
                  <CtrlButton label="Picture in picture" onClick={togglePip}>
                    <PipIcon size={26} />
                  </CtrlButton>
                )}
                <CtrlButton label="Fullscreen (f)" onClick={toggleFs}>
                  {isFs ? <ExitFullscreenIcon size={28} /> : <FullscreenIcon size={28} />}
                </CtrlButton>
              </div>
            </div>
          </div>
        )}
      </motion.div>
    </div>
  );
}

function CtrlButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className="rounded-full p-1.5 text-ink/90 transition hover:scale-110 hover:text-ink sm:p-2"
    >
      {children}
    </button>
  );
}

function NextUp({
  next,
  ended,
  onPlay,
}: {
  next: { id: number; title: string; backdrop: string | null; poster: string | null };
  ended: boolean;
  onPlay: () => void;
}) {
  const [count, setCount] = useState(10);
  useEffect(() => {
    if (!ended) return;
    setCount(10);
    const t = setInterval(() => setCount((c) => c - 1), 1000);
    return () => clearInterval(t);
  }, [ended]);
  useEffect(() => {
    if (ended && count <= 0) onPlay();
  }, [count, ended, onPlay]);
  return (
    <motion.div
      initial={{ opacity: 0, x: 40 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 40 }}
      className="absolute bottom-32 right-4 z-30 w-[min(360px,80vw)] overflow-hidden rounded-lg border border-white/10 bg-black/85 shadow-2xl backdrop-blur-md sm:right-8"
    >
      <Img src={next.backdrop ?? next.poster} alt={next.title} className="aspect-video w-full" />
      <div className="p-4">
        <p className="text-xs uppercase tracking-wider text-muted">Next up</p>
        <p className="mb-3 truncate text-lg font-semibold">{next.title}</p>
        <button
          onClick={onPlay}
          className="flex w-full items-center justify-center gap-2 rounded bg-ink py-2 font-semibold text-black hover:bg-ink/85"
        >
          <PlayIcon size={18} /> {ended ? `Playing in ${Math.max(0, count)}s` : 'Play now'}
        </button>
      </div>
    </motion.div>
  );
}
