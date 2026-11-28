import { z } from 'zod';

/* ------------------------------------------------------------------ */
/* Media / playback                                                    */
/* ------------------------------------------------------------------ */

export const QUALITIES = ['auto', 'original', '1080p', '720p', '480p'] as const;
export const Quality = z.enum(QUALITIES);
export type Quality = z.infer<typeof Quality>;

export const QUALITY_HEIGHT: Record<'1080p' | '720p' | '480p', number> = {
  '1080p': 1080,
  '720p': 720,
  '480p': 480,
};

export const ClientCaps = z.object({
  video: z
    .object({
      h264: z.boolean().default(true),
      hevc: z.boolean().default(false),
      av1: z.boolean().default(false),
      vp9: z.boolean().default(false),
      hdr: z.boolean().default(false),
    })
    .prefault({}),
  audio: z
    .object({
      aac: z.boolean().default(true),
      mp3: z.boolean().default(true),
      ac3: z.boolean().default(false),
      eac3: z.boolean().default(false),
      opus: z.boolean().default(false),
      flac: z.boolean().default(false),
      surround: z.boolean().default(false),
    })
    .prefault({}),
  containers: z
    .object({
      mp4: z.boolean().default(true),
      webm: z.boolean().default(false),
    })
    .prefault({}),
  hlsNative: z.boolean().default(false),
  mse: z.boolean().default(true),
});
export type ClientCaps = z.infer<typeof ClientCaps>;
export type ClientCapsInput = z.input<typeof ClientCaps>;

export interface ProbeVideo {
  index: number;
  codec: string;
  profile?: string;
  level?: number;
  bitDepth: number;
  width: number;
  height: number;
  pixFmt?: string;
  hdr: boolean;
  fps?: number;
}
export interface ProbeAudio {
  index: number; // absolute stream index
  codec: string;
  channels: number;
  language?: string;
  title?: string;
  default: boolean;
}
export interface ProbeSubtitle {
  index: number; // absolute stream index
  codec: string;
  language?: string;
  title?: string;
  forced: boolean;
  default: boolean;
  image: boolean;
}
export interface ProbeInfo {
  container: string;
  duration: number;
  bitrate: number;
  video: ProbeVideo | null;
  audio: ProbeAudio[];
  subtitles: ProbeSubtitle[];
}

export type PlaybackMode = 'direct' | 'remux' | 'transcode';
export interface PlaybackDecision {
  mode: PlaybackMode;
  video: 'copy' | 'transcode';
  audio: 'copy' | 'transcode' | 'none';
  audioIndex: number | null; // absolute stream index
  targetHeight: number | null;
  burnSubtitleIndex: number | null; // absolute stream index of an image subtitle to burn in
  tonemap: boolean;
  reasons: string[];
}

/* ------------------------------------------------------------------ */
/* Request bodies                                                      */
/* ------------------------------------------------------------------ */

export const AVATARS = ['red', 'blue', 'green', 'yellow', 'purple', 'teal', 'orange', 'pink'] as const;

export const ProfileCreate = z.object({
  name: z.string().trim().min(1).max(24),
  avatar: z.string().max(32).default('red'),
});
export const ProfileUpdate = z.object({
  name: z.string().trim().min(1).max(24).optional(),
  avatar: z.string().max(32).optional(),
});

export const ListAdd = z.object({ movieId: z.number().int().positive() });

export const ProgressBody = z.object({
  positionSec: z.number().min(0),
  durationSec: z.number().min(0),
});

export const StreamStart = z.object({
  movieId: z.number().int().positive(),
  profileId: z.number().int().positive().nullable().optional(),
  quality: Quality.default('auto'),
  audioTrack: z.number().int().nullable().optional(), // absolute stream index
  subtitleTrack: z.number().int().nullable().optional(), // subtitle row id; image subs get burned in
  startTime: z.number().min(0).default(0),
  caps: ClientCaps,
});
export type StreamStart = z.infer<typeof StreamStart>;

export const SetupBody = z.object({
  password: z.string().min(6).max(200),
  libraries: z.array(z.string().min(1)).default([]),
  tmdbApiKey: z.string().max(200).optional(),
  serverName: z.string().max(60).optional(),
});
export const LoginBody = z.object({ password: z.string().min(1).max(200) });

export const LibraryCreate = z.object({ path: z.string().min(1).max(1000) });
export const LibraryPatch = z.object({ enabled: z.boolean().optional() });

export const SeriesPatch = z.object({
  title: z.string().trim().min(1).max(300).optional(),
  published: z.boolean().optional(),
  featured: z.boolean().optional(),
});

export const MoviePatch = z.object({
  title: z.string().min(1).max(300).optional(),
  episodeTitle: z.string().max(300).nullable().optional(),
  season: z.number().int().min(0).max(200).optional(),
  episode: z.number().int().min(0).max(5000).optional(),
  year: z.number().int().min(1870).max(2100).nullable().optional(),
  overview: z.string().max(5000).nullable().optional(),
  tagline: z.string().max(500).nullable().optional(),
  genres: z.array(z.string().max(40)).max(20).optional(),
  maturityRating: z.string().max(16).nullable().optional(),
  published: z.boolean().optional(),
  featured: z.boolean().optional(),
});

export const MoviesBulk = z.object({
  ids: z.array(z.number().int().positive()).min(1),
  action: z.enum(['publish', 'unpublish', 'feature', 'unfeature', 'sprites', 'rematch', 'optimize']),
});

export const MatchBody = z.object({ tmdbId: z.number().int().positive() });

export const ImageBody = z.object({
  kind: z.enum(['poster', 'backdrop']),
  dataUrl: z.string().max(14_000_000).optional(),
  frameAt: z.number().min(0).optional(),
});

export const CollectionCreate = z.object({
  name: z.string().trim().min(1).max(60),
  visible: z.boolean().default(true),
});
export const CollectionPatch = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  visible: z.boolean().optional(),
  movieIds: z.array(z.number().int().positive()).optional(),
});
export const CollectionOrder = z.object({ ids: z.array(z.number().int().positive()) });

export const SettingsSchema = z.object({
  serverName: z.string().min(1).max(60),
  port: z.number().int().min(1).max(65535),
  maxConcurrentTranscodes: z.number().int().min(1).max(16),
  guestMaxQuality: z.enum(['original', '1080p', '720p', '480p']),
  hwAccel: z.boolean(),
  cacheDir: z.string().max(1000),
  cacheLimitGB: z.number().min(1).max(10_000),
  tmdbApiKey: z.string().max(200),
  tmdbLanguage: z.string().max(16),
  adminLocalOnly: z.boolean(),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  autoPublish: z.boolean(),
  autoScan: z.boolean(),
  cinemaOpen: z.boolean(),
  minFileSizeMB: z.number().min(0).max(100_000),
  generateSprites: z.boolean(),
});
export type Settings = z.infer<typeof SettingsSchema>;
export const SettingsPatch = SettingsSchema.partial();

/* ------------------------------------------------------------------ */
/* Response shapes                                                     */
/* ------------------------------------------------------------------ */

export interface ServerInfo {
  name: string;
  open: boolean;
  accentColor: string;
  version: string;
}

export interface Profile {
  id: number;
  name: string;
  avatar: string;
  createdAt: string;
  lastSeenAt: string | null;
}

export interface MovieCard {
  id: number;
  /** 'series' cards stand for a whole TV show; `id` is an episode of it */
  kind: 'movie' | 'series';
  title: string;
  year: number | null;
  runtimeMin: number | null;
  genres: string[];
  rating: number | null;
  maturityRating: string | null;
  poster: string | null;
  backdrop: string | null;
  logo: string | null;
  quality: '4K' | 'HD' | 'SD' | null;
  overview: string | null;
  progress?: { positionSec: number; durationSec: number } | null;
  /** series only */
  seasons?: number;
  episodes?: number;
  seriesKey?: string;
  /** episode to start when Play is pressed (resume / next unwatched) */
  playId?: number;
  /** e.g. "S3:E5" – set on Continue Watching cards for episodes */
  episodeLabel?: string | null;
}

export interface EpisodeInfo {
  id: number;
  season: number;
  episode: number;
  title: string | null;
  runtimeMin: number | null;
  still: string | null;
  progress: { positionSec: number; durationSec: number } | null;
  completed: boolean;
}

export interface SeriesInfo {
  key: string;
  title: string;
  seasons: { season: number; episodes: EpisodeInfo[] }[];
  /** what "Play" should start for this profile */
  playId: number;
  playLabel: string;
}

export interface CastMember {
  name: string;
  character?: string;
}

export interface MovieDetail extends MovieCard {
  tagline: string | null;
  cast: CastMember[];
  director: string | null;
  trailerUrl: string | null;
  durationSec: number;
  inList: boolean;
  audioTracks: { index: number; language: string | null; codec: string; channels: number; title: string | null }[];
  subtitles: { id: number; language: string | null; label: string; image: boolean; forced: boolean }[];
  hasSprites: boolean;
  /** set when this title is an episode */
  episode: { season: number; episode: number; title: string | null; label: string } | null;
  series: SeriesInfo | null;
  nextEpisode: { id: number; label: string; title: string | null; still: string | null } | null;
}

export interface HomeRow {
  id: string;
  title: string;
  kind: 'poster' | 'continue';
  items: MovieCard[];
}
export interface HomeResponse {
  hero: MovieDetail | null;
  rows: HomeRow[];
}

export interface StreamStartResponse {
  mode: PlaybackMode;
  sessionId: string;
  url: string;
  offset: number;
  durationSec: number;
  decision: PlaybackDecision;
}
