# LANFlix — Netflix-style Home Movie Server for my Wi-Fi/LAN

> **Instructions for Claude Code:** Build this entire project end to end, following the phases in order. After each phase, run the app and verify the acceptance criteria before moving on. Don't stop to ask questions unless something is truly blocking. Pick the sensible default, write it down in `DECISIONS.md`, and keep going. Use TDD for the backend logic (scanner, filename parser, stream decision, auth). Finish with a working app plus a README.

---

## 1. What we're building

A self-hosted streaming app that runs on **my Windows PC** (RTX 3050, 8 GB). While the PC is on and the server is running:

- **Anyone on my Wi-Fi/LAN** opens `http://<my-pc-ip>:8080` (or scans a QR code) on a phone, laptop, or smart-TV browser and watches movies stored on my PC. **No login, no sign-up.**
- My PC does all the work: it reads the files, transcodes with the GPU (NVENC) when a device can't play a file directly, and streams it.
- **Only I (the host) have control**, through an Admin panel: which folders get scanned, which movies are visible, metadata, collections, active streams, and settings.
- The UI must look **premium, like Netflix**: dark theme, a big hero billboard, horizontal rows of posters, hover-preview cards, a details modal, and a smooth custom video player.

### Hard constraints
- **No Docker** (my PC can't run it). Plain Node.js + FFmpeg on Windows.
- **Local only.** No cloud, no Supabase, no Vercel. Everything runs on the PC. Internet is used only to fetch optional metadata.
- It must work fully **offline** (fallback metadata comes from file names and auto-generated thumbnails).
- It must run on Windows 10/11. Cross-platform is a bonus but not required.

---

## 2. Tech stack (decided)

| Layer | Choice | Why |
|---|---|---|
| Runtime | Node.js 20+ LTS, TypeScript | One language across the whole app, easy on Windows |
| Server | Fastify | Fast, good support for range requests and streams |
| DB | SQLite via `better-sqlite3` + Drizzle ORM | One file, zero setup |
| Media | FFmpeg + ffprobe (`ffmpeg-static` / `ffprobe-static` as fallback, prefer system FFmpeg if it has NVENC) | Probing, transcoding, thumbnails |
| GPU transcoding | `h264_nvenc` (RTX 3050), falling back to `libx264 -preset veryfast` | GPU encoding so the CPU stays free |
| Streaming | Direct play via HTTP Range for compatible files; **HLS** on-the-fly transcode otherwise | Works on every browser |
| Frontend | React 18 + Vite + TypeScript + Tailwind CSS + Framer Motion | Premium animations |
| Player | `hls.js` + a custom-built controls UI (no default browser controls) | Netflix-like player |
| State/data | TanStack Query + Zustand | |
| Metadata | TMDB API (optional, free key entered in Admin) | Posters, backdrops, overview, cast, genres, trailers |
| Real-time | WebSocket (`@fastify/websocket`) | Live "now watching" view in Admin, scan progress |
| Process | Monorepo with `pnpm` workspaces: `apps/server`, `apps/web`, `packages/shared` | |
| Run on boot | `node-windows` service **or** a Startup-folder shortcut to `start.bat`, plus an optional system tray icon (`systray2`) | "PC on = app on" |

The server serves the built frontend as static files, so there's **one port and one process**.

---

## 3. Users & access model

### Guests (everyone on the LAN)
- No account. On first visit they get a **"Who's watching?"** screen with Netflix-style profile tiles. They can pick an existing guest profile or create one (name + avatar from a preset set). **No password.**
- The profile is stored server-side (so it works across sessions) and the selected profile id is kept in `localStorage`.
- Profiles exist only for **Continue Watching**, **My List**, and watch history. A guest can delete their own profile.
- Guests see **only movies the host has marked Published**.
- Guests can't see file paths, the admin panel, or any settings.

### Host (me)
- Admin panel at `/admin`.
- **Protection (both layers):**
  1. An admin password, set on first run in the setup wizard and stored as an argon2 hash. Login gives an httpOnly signed session cookie.
  2. A setting **"Allow admin only from this PC"** (default **ON**): admin API routes reject any request whose remote address isn't `127.0.0.1` or `::1`, even with a correct password.
- Every `/api/admin/*` route goes through both checks. Write tests for this.

---

## 4. Features

### 4.1 Guest UI (Netflix-style)
- **Profile picker** (animated tiles, "Add profile").
- **Home / Browse**
  - **Hero billboard:** a random or featured movie with its backdrop, a gradient fade, title (logo image if TMDB has one, otherwise styled text), a 2–3 line overview, and **Play** and **More Info** buttons. If a trailer exists and the device isn't on mobile data, it auto-plays muted after 3 s.
  - **Rows**, each scrolling horizontally with arrow buttons on desktop and swipe on touch: Continue Watching (with a progress bar), My List, Recently Added, Featured (host-picked), each Collection, each Genre, Top Rated, "Because you watched X" (same genre).
  - **Hover card** (desktop): after a 400 ms hover the poster scales into a card showing the backdrop, Play, + My List, More Info, year, runtime, rating, and genres.
- **Details modal:** large backdrop, title, year, runtime, maturity/age rating, quality badge (4K/HD), audio/subtitle languages, overview, cast, genres, a "More like this" grid, and a Play/Resume button.
- **Search:** instant search with debounce over title, cast, genre, and year, shown as a results grid.
- **Browse by Genre** page with filters (genre, year, sort).
- **Video player** (full screen, custom UI):
  - Play/pause, seek bar with **thumbnail preview on hover** (sprite sheet), ±10 s skip, volume, fullscreen, PiP.
  - Audio-track and subtitle selection (sidecar `.srt/.vtt` + embedded text subs), subtitle size/style settings.
  - Quality selector: Auto / Original / 1080p / 720p / 480p. Changing quality restarts the transcode at the current timestamp.
  - "Skip Intro" isn't needed. **Resume prompt** ("Resume from 42:10 / Start over").
  - Keyboard shortcuts: Space, ←/→, ↑/↓, F, M.
  - Saves progress every 10 s and on pause/exit. A movie counts as watched at 90%.
  - Shows a "Next up" suggestion at the end.
- **Responsive:** phone, tablet, desktop, TV browser (large-focus mode with arrow-key navigation is a stretch goal).
- **PWA:** installable on the phone home screen (manifest + icons). No offline video caching.

### 4.2 Admin panel (host only)
- **First-run setup wizard:** set admin password → add movie folders → optional TMDB API key → run first scan.
- **Dashboard:** server status, LAN URL(s) with a **big QR code** for guests, GPU/NVENC detected yes/no, CPU/RAM/GPU usage, disk usage of the cache, live **Now Watching** list (profile, device, movie, progress, direct vs transcode, bitrate) with a **Stop stream** button.
- **Libraries:** add/remove folders (with a folder browser restricted to local drives), scan now, scan progress over WebSocket, auto-scan with a file watcher (`chokidar`), toggle "auto-publish new movies" (default **OFF**, so new files stay hidden until I approve them).
- **Movies manager:** table/grid with search and filters (published, unmatched, missing file). Per movie:
  - Publish / Unpublish toggle (bulk too).
  - Feature on hero toggle.
  - Fix match (search TMDB and pick the right result), or edit title, year, overview, genres, and poster/backdrop by hand (upload an image or pick a frame from the video).
  - Maturity rating field.
  - View technical info (container, codecs, resolution, bitrate, audio tracks, subs) and the "will direct play on: Chrome / Safari / …" prediction.
  - Pre-generate thumbnail sprites, or optionally pre-transcode a "web-optimized" MP4 copy.
- **Collections:** create named rows ("Marvel", "Bangla Movies", "Weekend Picks"), drag-and-drop ordering of movies and of the rows on the home page.
- **Guests:** list profiles, rename or delete them, see watch history.
- **Settings:** port; max concurrent transcodes (default 2 for a 3050 — NVENC handles several, but keep it safe); default max quality for guests; hardware acceleration on/off; transcode cache location and size limit (LRU cleanup); TMDB key and language; server name shown in the UI ("Rahim's Cinema"); allow admin only from this PC; theme accent color.
- **Pause server for guests:** one switch that shows guests a "Cinema is closed" screen.

---

## 5. Streaming engine (most important part)

### 5.1 Probing
On scan, run `ffprobe` on each file and store: container, duration, video codec/profile/level/bit depth/resolution/HDR, all audio tracks (codec, channels, language), all subtitle tracks (codec, language, forced/default), and bitrate.

### 5.2 Playback decision (`decidePlayback(file, clientCaps, requestedQuality)`)
The client sends its capabilities using `MediaSource.isTypeSupported` / `canPlayType` checks for: h264, hevc, av1, vp9, aac, ac3, eac3, opus, mp4, webm, and HLS native support.

1. **Direct Play.** The container is mp4/webm, the video codec is supported, the audio codec is supported, and the requested quality is Original. Serve the raw file with HTTP Range (`206 Partial Content`).
2. **Remux (Direct Stream).** The codecs are supported but the container isn't (e.g. MKV with H.264 + AAC). FFmpeg `-c:v copy` plus audio copy or AAC transcode, sent as HLS segments. Almost no GPU/CPU use.
3. **Transcode.** Anything else (HEVC on Chrome, 10-bit, DTS/TrueHD audio, image-based subtitle burn-in, a lower quality was requested):
   - NVENC: `-hwaccel cuda -hwaccel_output_format cuda -c:v h264_nvenc -preset p4 -tune ll -rc vbr -cq 23 -b:v <target> -maxrate <target*1.5> -bufsize <target*2>`, scaled with `scale_cuda`.
   - HDR → SDR tone mapping when needed (`tonemap_cuda` / zscale fallback on CPU).
   - Audio to AAC stereo 192k (or 5.1 if the client supports it).
   - Output HLS: `-f hls -hls_time 6 -hls_playlist_type event -hls_segment_type mpegts`.
   - Fall back to `libx264 -preset veryfast` if NVENC isn't available or fails.

Write unit tests for `decidePlayback` with a matrix of file × client combinations.

### 5.3 HLS session management
- `POST /api/stream/start {movieId, profileId, quality, audioTrack, subtitleTrack, startTime, caps}` returns `{mode, sessionId, url}`.
- The transcode runs in `cache/transcodes/<sessionId>/`. The playlist is served at `/api/stream/<sessionId>/index.m3u8` and segments at `/api/stream/<sessionId>/<n>.ts`.
- **Seeking past the transcoded point:** if the requested segment is more than ~30 s ahead of what's encoded, kill FFmpeg and restart it with `-ss <segmentStart>` and `-start_number <n>`. Segment requests block (with a timeout) until the file exists.
- **Heartbeat:** the client pings every 15 s. After 60 s with no ping, kill FFmpeg and delete the session folder.
- Enforce **max concurrent transcodes**. When the limit is reached, offer the guest a lower quality, or remux/direct play if possible, or show a friendly "Server busy, try again" message.
- Kill all FFmpeg children on server shutdown. On Windows, use `taskkill /pid <pid> /T /F` for reliability.

### 5.4 Extras
- **Subtitles:** convert sidecar `.srt` to `.vtt` on the fly. Extract embedded text subs (`subrip/ass/mov_text`) to `.vtt`. Image subs (PGS/VobSub) can only be **burned in** during transcode.
- **Thumbnail sprites** for seek preview: one frame every 10 s, tiled 10×10 JPEG sheets + a `.vtt` map, generated in the background after scan.
- **Posters offline fallback:** grab a frame at 20% of the duration as the poster/backdrop when TMDB isn't available.

---

## 6. Library scanning
- Recursively walk the configured folders for `.mp4 .mkv .avi .mov .m4v .webm .ts .wmv`.
- **Filename parser** (unit-tested): handle `Movie.Name.2019.1080p.BluRay.x264-GROUP.mkv`, `Movie Name (2019).mkv`, `Movie Name [2019] [1080p]`, and folders like `Movie Name (2019)/movie.mkv`, extracting title + year. Ignore `sample` files and files under 50 MB (configurable).
- Detect sidecar subtitles: `Movie.en.srt`, `Movie.bn.srt`, `Movie.srt`.
- Match on TMDB with title + year. Store the confidence; mark low-confidence matches as **Unmatched** for me to fix.
- Download posters/backdrops/logos into `data/images/` (cached locally, served by our server so guests don't need internet).
- Identify files by path + size + mtime, and keep a partial hash (first + last 1 MB) so a renamed or moved file keeps its metadata and watch history.
- Mark missing files instead of deleting their rows immediately.

---

## 7. Data model (SQLite)

```
settings(key PK, value JSON)
libraries(id, path, enabled, last_scan_at)
movies(id, library_id, file_path, file_size, mtime, partial_hash,
       title, original_title, year, overview, tagline, runtime_min,
       genres JSON, cast JSON, director, rating, maturity_rating,
       tmdb_id, match_confidence, poster_path, backdrop_path, logo_path,
       trailer_url, published BOOL, featured BOOL, missing BOOL,
       probe JSON, sprite_ready BOOL, added_at, updated_at)
subtitles(id, movie_id, source ['sidecar'|'embedded'], path_or_index, language, codec, forced)
collections(id, name, sort_order, visible)
collection_items(collection_id, movie_id, sort_order)
profiles(id, name, avatar, created_at, last_seen_at)
my_list(profile_id, movie_id, added_at)
watch_progress(profile_id, movie_id, position_sec, duration_sec, completed BOOL, updated_at)
stream_sessions(id, movie_id, profile_id, mode, quality, client_ip, user_agent, started_at, last_ping_at, ended_at)
admin_sessions(id, created_at, expires_at)
```

---

## 8. API (prefix `/api`)

**Public (guests)**
- `GET /server-info` returns the name, whether the cinema is open, and the accent color
- `GET/POST/PATCH/DELETE /profiles`
- `GET /home?profileId=` returns the hero and all rows in one call
- `GET /movies?genre=&year=&sort=&q=` (published only)
- `GET /movies/:id` (published only; never exposes file_path)
- `GET /movies/:id/similar`
- `GET/POST/DELETE /profiles/:id/list`
- `PUT /profiles/:id/progress/:movieId`
- `POST /stream/start`, `POST /stream/:sid/ping`, `POST /stream/:sid/stop`
- `GET /stream/direct/:movieId` (Range-enabled, only if the movie is published)
- `GET /stream/:sid/index.m3u8`, `GET /stream/:sid/:segment`
- `GET /movies/:id/subtitles/:subId.vtt`, `GET /movies/:id/sprites.vtt`
- `GET /images/:file`

**Admin (`/api/admin/*`, password + localhost check)**
- `POST /login`, `POST /logout`, `POST /setup` (first run only)
- `GET /dashboard`, `GET /system-stats`
- `CRUD /libraries`, `POST /libraries/:id/scan`, `GET /fs/browse?path=`
- `GET/PATCH /movies`, `POST /movies/bulk` (publish/unpublish/feature), `POST /movies/:id/match`, `GET /tmdb/search?q=`, `POST /movies/:id/images`
- `CRUD /collections`, `PUT /collections/order`
- `GET/PATCH/DELETE /profiles`
- `GET /streams`, `DELETE /streams/:sid`
- `GET/PATCH /settings`
- WebSocket `/api/admin/ws`: scan progress, live streams, stats

---

## 9. UI design spec (premium/Netflix feel)
- **Colors:** background `#0b0b0f`, surfaces `#141418` / `#1c1c22`, text `#f5f5f7` / muted `#a1a1aa`, accent configurable (default a deep red `#e50914`-like, but use our own brand name and logo, not Netflix branding).
- **Typography:** "Inter" or "Manrope" for UI and a bold condensed display face (e.g. "Bebas Neue") for hero titles, self-hosted (no Google Fonts CDN, so it works offline).
- **Motion (Framer Motion):** poster hover scale 1.0→1.08 with a shadow lift, row scroll easing, modal open with a shared-layout transition from the poster, page fades, skeleton shimmer while loading. Respect `prefers-reduced-motion`.
- **Navbar:** transparent over the hero, turns solid on scroll. It has the logo (server name), Home, Movies, My List, Search icon, and the profile avatar menu.
- **Poster cards:** 2:3 posters in rows, a 16:9 backdrop for Continue Watching with a thin progress bar. Lazy-load images with blur-up placeholders.
- **Empty states:** nice illustrations/messages ("The host hasn't added movies yet").
- **Branding:** app name "LANFlix", configurable. **Don't copy Netflix's logo or name.**
- Before writing UI code, load and follow the `frontend-design` skill if it's available.

---

## 10. Networking & running on the PC
- Bind to `0.0.0.0:8080`. On startup, log every LAN IPv4 address (skip virtual adapters like VirtualBox/WSL/vEthernet) and show them in Admin with a QR code.
- **Windows Firewall:** a `scripts/setup-firewall.ps1` script (run as admin) that adds an inbound rule for TCP 8080 on **Private** networks only. The README explains how to set the Wi-Fi network profile to Private.
- Optional **mDNS** with `bonjour-service`, advertising `lanflix.local` (note that Android support for `.local` varies, so the QR code/IP stays the main method).
- Suggest setting a DHCP reservation/static IP for the PC in the router (README).
- **Startup:** `start.bat` runs the built server. `scripts/install-service.js` (node-windows) installs it as a Windows service that starts on boot. An optional tray icon offers Open Admin / Copy guest link / Stop server.
- **Graceful shutdown:** close streams, kill FFmpeg processes, flush the DB.

---

## 10b. One-click install & update (for anyone, no dev knowledge needed)

The goal: someone runs `git clone` (or downloads the ZIP from GitHub), **double-clicks `INSTALL.bat`**, and everything gets installed and started with no manual steps. Make all of these files live in the repo root:

| File | What it does |
|---|---|
| `INSTALL.bat` | **The one file to click.** Double-click → asks for admin rights once (UAC) → runs `scripts/install.ps1` with `-ExecutionPolicy Bypass`. Keeps the window open at the end with a clear success/fail message. |
| `START.bat` | Starts LANFlix (if not running as a service) and opens the browser. |
| `UPDATE.bat` | `git pull` → reinstall dependencies → rebuild → run DB migrations → restart the service. Keeps `data/` (DB, images, settings) untouched. |
| `UNINSTALL.bat` | Removes the service, firewall rule, and shortcuts. Asks before deleting `data/` and `cache/`. |

### What `scripts/install.ps1` must do (idempotent: safe to run again)
1. **Self-elevate** to Administrator if it isn't already.
2. Print a friendly banner and a step counter ("Step 3/9: Installing FFmpeg…"), with colored ✓ / ✗ output.
3. **Check and install prerequisites automatically using `winget`** (skip anything already installed at a good version):
   - Git: `winget install --id Git.Git -e --silent --accept-package-agreements --accept-source-agreements`
   - Node.js LTS (≥20): `winget install --id OpenJS.NodeJS.LTS -e --silent …`
   - FFmpeg full build (has NVENC): `winget install --id Gyan.FFmpeg -e --silent …`
   - After the installs, **refresh PATH in the current session** (re-read Machine + User PATH from the registry) so the next steps work without reopening the window.
   - If `winget` is missing (old Windows 10), tell the user to install "App Installer" from the Microsoft Store and open the link. As a fallback, download the official Node MSI and the gyan.dev FFmpeg zip into `tools/` and use those paths.
4. Enable **pnpm** with `corepack enable` and `corepack prepare pnpm@latest --activate` (fall back to `npm i -g pnpm`).
5. `pnpm install --frozen-lockfile`, then `pnpm build`. Commit the lockfile to the repo so installs are reproducible.
6. **Detect the GPU:** run `nvidia-smi` and an NVENC test encode. Print "GPU acceleration: ON (RTX 3050)" or "OFF: using CPU (still works)". Save the result to settings.
7. **Firewall:** add an inbound rule for TCP 8080 on Private networks only (skip it if it already exists). Detect if the current Wi-Fi is set to **Public** and offer to switch it to Private (`Set-NetConnectionProfile -NetworkCategory Private`), asking Y/N first.
8. Ask "Start LANFlix automatically when this PC turns on? (Y/N)". If yes, install the Windows service through node-windows.
9. Create **Desktop + Start Menu shortcuts**: "LANFlix" (opens the app), "LANFlix Admin" (opens `http://localhost:8080/admin`).
10. Start the server, wait for `/api/server-info` to respond, then open `http://localhost:8080/admin` in the default browser so the **setup wizard** starts (password → folders → TMDB key → scan).
11. Print the guest LAN URL(s) at the end, plus an ASCII QR code in the terminal (`qrcode-terminal`).
12. Write a log file to `data/logs/install-<date>.log`. If any step fails, show the exact reason plus a "how to fix" hint, and don't crash silently.

### Repo & GitHub requirements
- `.gitattributes` keeps `*.bat` and `*.ps1` with **CRLF** line endings (otherwise .bat files break when cloned).
- `.gitignore`: `node_modules/`, `data/`, `cache/`, `tools/`, `dist/`.
- The README's top section is "**Quick start (3 steps)**": 1) Install Git or download the ZIP, 2) `git clone <repo>` / extract, 3) double-click `INSTALL.bat`. Add a screenshot/GIF of the app.
- Add a GitHub Actions workflow that runs the tests + build on `windows-latest` for every push, and also attaches a **release ZIP** (prebuilt, so people without Git can download, extract, and run `INSTALL.bat`, which then skips the build step if `dist/` exists).
- Test the installer on a clean Windows machine/VM. Steps must not depend on anything already installed on my PC.

---

## 11. Security & robustness
- Never accept file paths from guests. They only send movie ids, and the server resolves the path from the DB.
- Path traversal protection on all static/image/subtitle routes.
- Admin password hashed with argon2. Session cookie is httpOnly + SameSite=Strict. Rate-limit login (5/min).
- `@fastify/helmet` with a CSP that allows only self (plus the TMDB image host is NOT needed because images are cached locally).
- Rate limiting on stream start.
- Validate every request body with Zod (schemas in `packages/shared`).
- Structured logging with pino to `data/logs/`, rotated.
- Cache cleanup: on startup and hourly, delete stale transcode folders and enforce the cache size limit.

---

## 12. Project structure
```
lanflix/
  apps/
    server/
      src/
        index.ts            # fastify bootstrap, static web serving
        config/             # paths, env, settings loader
        db/                 # drizzle schema, migrations
        auth/               # admin auth + localhost guard
        library/            # scanner, filename parser, watcher, tmdb client
        media/              # ffprobe, decidePlayback, transcoder, hls sessions, sprites, subtitles
        routes/public/*.ts
        routes/admin/*.ts
        ws/
        utils/
      test/
    web/
      src/
        pages/ (ProfilePicker, Home, Movies, MyList, Search, Watch, admin/*)
        components/ (Navbar, Hero, Row, PosterCard, HoverCard, DetailsModal, Player/*, admin/*)
        hooks/ lib/ store/ styles/
  packages/shared/          # zod schemas + TS types
  scripts/ (setup-firewall.ps1, install-service.js, uninstall-service.js)
  data/                     # created at runtime: lanflix.db, images/, logs/  (gitignored)
  cache/                    # transcodes, sprites (gitignored)
  start.bat
  README.md
  DECISIONS.md
```

---

## 13. Build phases (do them in order; verify each)

**Phase 0: Setup.** pnpm monorepo, TS configs, ESLint/Prettier, Vitest. Check that FFmpeg exists and detect NVENC (`ffmpeg -hide_banner -encoders | findstr nvenc`, plus a 1-second test encode). README prerequisites: Node 20, pnpm, FFmpeg (gyan.dev full build) on PATH, NVIDIA driver.
*Accept:* `pnpm dev` runs server + web, and `/api/server-info` responds.

**Phase 1: DB + library scanning.** Schema/migrations, the filename parser (TDD), scanner, ffprobe, the watcher, offline poster frame grab.
*Accept:* pointing at a folder lists the movies in the DB with probe data. Parser tests pass.

**Phase 2: Admin auth + setup wizard + library and movie management** (publish toggles, collections, settings).
*Accept:* admin routes return 401/403 without a session and from a non-localhost IP (tested). The wizard works.

**Phase 3: Streaming engine.** Direct play with Range, `decidePlayback` (TDD), remux + NVENC transcode to HLS, seeking/restart, heartbeat, cleanup, concurrency limit, subtitles.
*Accept:* an MP4 H.264 file direct-plays in Chrome. An MKV HEVC 10-bit file transcodes with NVENC and plays in Chrome and iPhone Safari. Seeking to the middle works within ~3 s. Closing the tab kills FFmpeg within 60 s.

**Phase 4: Guest UI.** Profile picker, home with hero + rows, hover cards, details modal, search, genres, My List, Continue Watching, the custom player with all controls, resume, progress saving, PWA.
*Accept:* it looks premium on desktop and phone. There are no default browser video controls. Progress resumes across devices for the same profile.

**Phase 5: TMDB metadata.** Matching, image caching, fix-match UI, trailers, cast, similar movies.
*Accept:* with a key, posters/backdrops appear. Without internet, the app still works with frame-grab posters.

**Phase 6: Admin dashboard extras.** QR code, live Now Watching over WebSocket, stop stream, system stats (use `systeminformation`; GPU via `nvidia-smi --query-gpu=utilization.gpu,memory.used --format=csv`), thumbnail sprites, cache management, "cinema closed" switch.

**Phase 7: Windows packaging + one-click installer** (section 10b). `INSTALL.bat`, `START.bat`, `UPDATE.bat`, `UNINSTALL.bat`, `scripts/install.ps1`, firewall, node-windows service, shortcuts, optional tray, graceful shutdown, GitHub Actions release ZIP, and the README with Quick start + a troubleshooting section (firewall, Public vs Private network, phone can't connect, NVENC not found, AP/client isolation on routers, winget missing).
*Accept:* on a **fresh Windows PC** with nothing installed, cloning the repo and double-clicking `INSTALL.bat` ends with the admin setup wizard open in the browser. Running it a second time causes no errors. `UPDATE.bat` pulls and rebuilds without losing the library/settings. After a reboot the server comes up by itself, and a phone on the same Wi-Fi can open the URL from the QR code and play a movie.

**Phase 8: Final check.** Run all tests, a production build, a manual end-to-end pass (fresh DB → setup → scan → publish → watch on 2 devices simultaneously, one direct play and one transcode), fix the bugs, update the README.

---

## 14. Non-goals (for now)
- No access from outside the home network (no port forwarding/remote access).
- No TV-show/episode support (design the schema so it can be added later).
- No downloads for guests, no user uploads.
- No DRM.

## 15. Definition of done
- Anyone can install it: clone/download from GitHub → double-click `INSTALL.bat` → done. `UPDATE.bat` updates it.
- One click (`START.bat`) or the boot service runs everything.
- Guests on the Wi-Fi can browse and play published movies with no login, in a Netflix-quality UI.
- The GPU (NVENC) is used for transcoding when needed, and direct play is used whenever possible.
- Only the host can manage the library and settings, from the PC, with a password.
- Tests pass, and the README lets a non-developer set it up.
