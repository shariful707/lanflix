/**
 * Versioned SQL migrations. Index i upgrades user_version i -> i+1.
 * Never edit a shipped migration; append a new one.
 */
export const MIGRATIONS: string[] = [
  /* v1 */ `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

  CREATE TABLE libraries (
    id INTEGER PRIMARY KEY,
    path TEXT NOT NULL UNIQUE,
    enabled INTEGER NOT NULL DEFAULT 1,
    last_scan_at TEXT
  );

  CREATE TABLE movies (
    id INTEGER PRIMARY KEY,
    library_id INTEGER REFERENCES libraries(id) ON DELETE SET NULL,
    media_type TEXT NOT NULL DEFAULT 'movie',
    file_path TEXT NOT NULL UNIQUE,
    file_size INTEGER NOT NULL,
    mtime INTEGER NOT NULL,
    partial_hash TEXT,
    title TEXT NOT NULL,
    original_title TEXT,
    year INTEGER,
    overview TEXT,
    tagline TEXT,
    runtime_min INTEGER,
    genres TEXT NOT NULL DEFAULT '[]',
    cast_list TEXT NOT NULL DEFAULT '[]',
    director TEXT,
    rating REAL,
    maturity_rating TEXT,
    tmdb_id INTEGER,
    match_confidence REAL,
    poster_path TEXT,
    backdrop_path TEXT,
    logo_path TEXT,
    trailer_url TEXT,
    published INTEGER NOT NULL DEFAULT 0,
    featured INTEGER NOT NULL DEFAULT 0,
    missing INTEGER NOT NULL DEFAULT 0,
    probe TEXT,
    sprite_ready INTEGER NOT NULL DEFAULT 0,
    optimized_path TEXT,
    added_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX movies_hash ON movies(partial_hash, file_size);
  CREATE INDEX movies_published ON movies(published, missing);

  CREATE TABLE subtitles (
    id INTEGER PRIMARY KEY,
    movie_id INTEGER NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
    source TEXT NOT NULL CHECK (source IN ('sidecar','embedded')),
    path_or_index TEXT NOT NULL,
    language TEXT,
    codec TEXT,
    title TEXT,
    forced INTEGER NOT NULL DEFAULT 0,
    image INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX subtitles_movie ON subtitles(movie_id);

  CREATE TABLE collections (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    visible INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE collection_items (
    collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
    movie_id INTEGER NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
    sort_order INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (collection_id, movie_id)
  );

  CREATE TABLE profiles (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    avatar TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_seen_at TEXT
  );
  CREATE TABLE my_list (
    profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    movie_id INTEGER NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
    added_at TEXT NOT NULL,
    PRIMARY KEY (profile_id, movie_id)
  );
  CREATE TABLE watch_progress (
    profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    movie_id INTEGER NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
    position_sec REAL NOT NULL,
    duration_sec REAL NOT NULL,
    completed INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (profile_id, movie_id)
  );

  CREATE TABLE stream_sessions (
    id TEXT PRIMARY KEY,
    movie_id INTEGER,
    profile_id INTEGER,
    mode TEXT NOT NULL,
    quality TEXT,
    client_ip TEXT,
    user_agent TEXT,
    started_at TEXT NOT NULL,
    last_ping_at TEXT NOT NULL,
    ended_at TEXT
  );

  CREATE TABLE admin_sessions (
    id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );
  `,
  /* v2 – TV shows: episodes are grouped into series by series_key */ `
  ALTER TABLE movies ADD COLUMN series_key TEXT;
  ALTER TABLE movies ADD COLUMN series_title TEXT;
  ALTER TABLE movies ADD COLUMN season INTEGER;
  ALTER TABLE movies ADD COLUMN episode INTEGER;
  ALTER TABLE movies ADD COLUMN episode_title TEXT;
  ALTER TABLE movies ADD COLUMN still_path TEXT;
  ALTER TABLE movies ADD COLUMN series_tmdb_id INTEGER;
  -- 'file' = parsed from the file name (may be re-parsed), 'tmdb' or 'manual' = keep
  ALTER TABLE movies ADD COLUMN title_source TEXT NOT NULL DEFAULT 'file';
  CREATE INDEX movies_series ON movies(series_key, season, episode);
  UPDATE movies SET title_source = 'tmdb' WHERE tmdb_id IS NOT NULL;
  `,
];
