# Decisions

Defaults chosen while building LANFlix from `LANFLIX_PLAN.md`, wherever the plan left room or something had to change.

## Stack & structure

| # | Decision | Why |
|---|---|---|
| 1 | **No Drizzle ORM.** I used `better-sqlite3` with versioned SQL migrations (`apps/server/src/db/migrations.ts`) and small typed helpers. | The schema is small and fixed. Raw prepared statements are faster to write, easier to read, and leave nothing extra to configure on Windows. Migrations run automatically on start and through `node dist/index.js --migrate`. |
| 2 | The `cast` column is named **`cast_list`**. | `CAST` is an SQL keyword. |
| 3 | `movies.media_type` (default `'movie'`) is already in the schema. | It leaves room for TV shows later (a non-goal for now). |
| 4 | **`@node-rs/argon2`** instead of `argon2`. | It ships prebuilt N-API binaries for every Node version, so a fresh Windows PC never needs a C++ toolchain. |
| 5 | **Tailwind v4** (`@tailwindcss/vite`), **Framer Motion 11**, **React Router 6**. | Current, stable, and no PostCSS config needed. |
| 6 | Fonts come from `@fontsource-variable/inter` and `@fontsource/bebas-neue`, bundled by Vite. | Self-hosted and offline, with no Google Fonts CDN. |
| 7 | The server is bundled with **tsup**, and the TS-only `@lanflix/shared` package is inlined. | One `dist/index.js` file and no `tsc` path juggling. Dev uses `tsx watch`. |
| 8 | **`pnpm` 12 `allowBuilds`** in `pnpm-workspace.yaml`. | pnpm ≥10 blocks install scripts by default. Native modules (`better-sqlite3`, `esbuild`, …) are allowed explicitly. |
| 9 | Plan step "load the `frontend-design` skill": that skill wasn't available. | I followed the UI spec in §9 directly. |

## Streaming

| # | Decision | Why |
|---|---|---|
| 10 | **Remux (video copy) only for 8-bit H.264.** HEVC/VP9/AV1 in MKV/AVI are transcoded. | The spec mandates MPEG-TS HLS segments, and only H.264 is reliably playable in TS across hls.js and Safari. HEVC/AV1/VP9 still **direct-play** when they're in MP4/WebM and the browser supports them. |
| 11 | Audio is **copied** only for AAC/MP3 (TS-safe). Everything else becomes AAC stereo 192k. | AC3/EAC3/DTS/TrueHD in TS are unreliable in browsers. The 5.1 AAC path exists in the code (`surround`) but is off by default, because clients rarely report it reliably. |
| 12 | **Seeking past the encoded point is handled client-side.** Every HLS mode uses FFmpeg's own EVENT playlist. When the target is within 30 s of the encoded end, the player waits for the playlist to grow. Further ahead (or behind the session start), it starts a new session with `-ss <t>` (`startTime`). | This is the same outcome as the spec's "kill and restart with `-ss`", without a fragile synthetic VOD playlist. The timeline is `offset + video.currentTime`. Measured on the RTX 3050: about 0.8 s to the first segment after a seek (full-GPU path, warm). |
| 13 | Encoder ladder: **`nvenc-full`** (CUDA decode + `scale_cuda` + `h264_nvenc`), then **`nvenc`** (CPU filters + NVENC), then **`cpu`** (`libx264 -preset veryfast`). The next step runs automatically if FFmpeg exits before producing a playlist. | The full-GPU path can't apply HDR tone-mapping or subtitle burn-in, so those go straight to `nvenc`. |
| 14 | **HDR→SDR uses `zscale` + `tonemap=hable` on the CPU**, then NVENC encodes. | Mainline FFmpeg (gyan.dev) has no `tonemap_cuda` (that's a jellyfin-ffmpeg patch). |
| 15 | Keyframes are forced every 6 s (`-force_key_frames`) and `-hls_flags temp_file+independent_segments`. | Segments appear atomically and are independently decodable. |
| 16 | The concurrency limit counts **only `transcode` sessions** that are still encoding. When full, a client that can take remux/direct gets that. Otherwise it gets a friendly 503 "busy" with a **Try 480p** button. | Remux uses almost no CPU/GPU. |
| 17 | Heartbeat: a client ping every 15 s, and **segment fetches also count as activity**. Sessions idle for 60 s are killed (`taskkill /T /F`). The client also sends `sendBeacon(stop)` on `pagehide`, so closing a tab frees FFmpeg immediately. | Verified: an orphaned session was reaped after about 58 s. |
| 18 | A **host "Stop stream"** returns `410 stopped_by_host` on the next ping, and the guest sees "The host stopped this stream". | This stops the player from silently auto-restarting a stream the host killed. |
| 19 | **Subtitles render in a custom overlay** (text cues from `.vtt`), not as native `<track>`. | HLS sessions start at an offset, so the times need shifting. A custom overlay also makes the size/background settings possible. Image subs (PGS/VobSub) are burned in by restarting the transcode. |
| 20 | Optional **"web-optimized MP4"** pre-transcode (NVENC, ≤1080p, AAC stereo, faststart) lives in `cache/optimized/`. When it exists, playback that would transcode becomes direct play from it. | |
| 21 | Sprites: one keyframe every 10 s (`-skip_frame nokey`), 160 px wide, 10×10 JPEG sheets + WebVTT `#xywh` map, built in a background queue after scans. | Keyframe-only decoding is fast. |

## Library & metadata

| # | Decision | Why |
|---|---|---|
| 22 | The filename parser ignores a quality tag in **first position**. "Remux Movie (2019)" and "HEVC Ten Bit" stay as titles. | Found during the end-to-end run; covered by tests. |
| 23 | **TMDB confidence** = title similarity (Dice on bigrams, ignoring articles/accents/punctuation, best of title/original title) × year factor (1.0 exact, 0.9 ±1, 0.45 otherwise, 0.85 if unknown). Below 0.6 counts as **Unmatched**. | |
| 24 | TMDB keys: a v3 key (32 chars) goes in `?api_key=`, and a v4 read token (long) goes in a `Bearer` header. Both work. | |
| 25 | Trailers are YouTube embeds (`youtube-nocookie.com`). They're the **only** external origin in the CSP (`frame-src`), and they auto-play only when online, not on mobile data, and on screens ≥768 px. | Everything else is cached locally. The admin's TMDB match picker gets its thumbnails through an admin-only proxy, so `img-src` stays `'self'`. |
| 26 | Removing a library **marks its movies missing** instead of deleting them. Re-adding the folder restores them with their history. | |
| 27 | The scanner leaves everything alone (and reports an error) when a library root is unreachable (drive unplugged). | That way a missing USB drive doesn't flag the whole library as missing. |

## Security & networking

| # | Decision | Why |
|---|---|---|
| 28 | The server listens on **`::` (dual-stack)**, falling back to `0.0.0.0`. | Windows resolves `localhost` to `::1` first. An IPv4-only listener made PowerShell (and so the installer's "wait for server" step) hang. IPv4-mapped LAN addresses (`::ffff:192.168…`) are still treated as non-local (tested). |
| 29 | `trustProxy` is off, so `X-Forwarded-For` can't spoof localhost (tested). | |
| 30 | The **setup wizard's folder browser** works without a session **only before setup is done**, and only from localhost (tested). | |
| 31 | `helmet` runs with HSTS, COOP, COEP and Origin-Agent-Cluster **off**, and no `upgrade-insecure-requests`. | This is a plain-HTTP LAN app, so those would break it or just spam warnings. |
| 32 | **PWA**: manifest + icons + `apple-touch-icon` + standalone display, but **no service worker**. | Service workers need a secure context. `http://192.168.x.x` isn't one, so a SW could never register on guests' phones. "Add to Home Screen" still works on iOS and Android. |
| 33 | `crypto.randomUUID` / `navigator.clipboard` aren't used on the guest side. | They're unavailable on insecure origins. |

## Windows packaging

| # | Decision | Why |
|---|---|---|
| 34 | The **service runs as LocalSystem** (node-windows / WinSW) and receives `LANFLIX_FFMPEG` / `LANFLIX_FFPROBE` as absolute paths. | LocalSystem's PATH doesn't include per-user winget installs. Mapped network drives aren't visible to services, so use local drives (the folder browser also rejects UNC paths). |
| 35 | The installer records what it detected in `data/hardware.json`. The server **re-detects NVENC on every start** and stores it in settings. | This survives driver and GPU changes. |
| 36 | The tray (`scripts/tray.cjs`, `systray2`) is an **optional dependency**. Without it, `START.bat` just runs the server in its window. The server writes `data/port.json` so the tray and shortcuts know a custom port. | |
| 37 | Shortcuts are `.lnk` files that open `explorer.exe http://localhost:8080/...` (opens the default browser), with a generated `favicon.ico` (PNG-in-ICO, from `scripts/make-icons.mjs`). | |
| 38 | PowerShell scripts are **ASCII-only and CRLF**. | Windows PowerShell 5.1 misreads BOM-less UTF-8. `.gitattributes` enforces CRLF for `*.bat` / `*.ps1`. |
| 39 | When a **release ZIP** (no `.git`, `dist/` present) is installed, the installer skips the build and runs `pnpm install --prod`. | |

## Round 2 – fixes after running on a real library

Found by running against the host's actual library (101 files, 4 drives).

| # | Decision | Why |
|---|---|---|
| 40 | **TV shows are supported** (this overrides the "no TV" non-goal). `S03E15`, `3x05`, anime `Show - 03` and `Show/Season 2/S02E01.mkv` are detected and grouped into one show per `series_key` (schema v2: `series_key/series_title/season/episode/episode_title/still_path/series_tmdb_id`). Guests see one show card, an Episodes list per season, Play/Resume for the right episode, and "Next episode" in the player. Admin groups episodes under an expandable show row, where publish, feature, rename and TMDB-match act on the whole show. TMDB uses `/search/tv` once per show. | Real libraries mix movies and series. About 40 episode files were showing up as separate "movies". |
| 41 | **`title_source`** column (`file` / `tmdb` / `manual`). On every start, rows whose titles still come from the file name are re-parsed (`reclassifyLibrary`). TMDB and manual titles are never touched. | Parser improvements fix existing libraries automatically, and the host's edits stay safe. |
| 42 | **Duplicate versions** (same title and year) show as **one** guest card, using the best version: highest resolution, with a big penalty for CAM/TC/TS rips. Admin still lists every file. | The library had 3 copies of one movie. |
| 43 | **HDR/Dolby Vision tone-mapping now runs on the GPU with libplacebo (Vulkan)**: CUDA decode → libplacebo `bt.2390` → NVENC. Fallback: `scale_cuda` to the output size, then CPU `zscale` at 1080p. Tone-mapped output is capped at **1080p**. | Measured on the real 4K HDR10 / DV profile 8 files: the old path ran at **0.4× realtime** (unwatchable). libplacebo reaches **2.5×** (first segment about 3.5–6 s), and the scale-first fallback reaches 2.0×. `tonemap_opencl` failed on this build, and zero-copy CUDA→Vulkan isn't supported by FFmpeg 8 here. |
| 44 | Without a TMDB key, **"Unmatched" is hidden** (it was flagged on everything) and the home page adds **TV Shows / Movies / 4K / decade rows**, so it isn't a single row. Auto-grabbed frame posters get the **title printed on them**. | Offline libraries were unreadable. |
| 45 | `tsup` no longer cleans `dist/`. | node-windows keeps the service wrapper in `apps/server/dist/daemon/`, and the first `UPDATE.bat` would have deleted it. |
| 46 | The installer skips the build only when a **`RELEASE`** marker file exists (CI writes it into release ZIPs). | A copied source folder with an old `dist/` was treated as a release, and `pnpm install --prod` removed the build tools. |
| 47 | `UPDATE.bat` works in non-git folders: it rebuilds the files present (after you extract a newer ZIP over the folder). | |
| 48 | `/watch/:id` is keyed by id. | "Next episode" navigates within the same route, and without a key the old video kept playing. |
