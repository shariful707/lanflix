# LANFlix

**Your own Netflix-style cinema for everyone on your Wi-Fi.** LANFlix runs on your Windows PC and streams the movies stored on it to any phone, laptop, tablet or smart-TV browser on your home network. No accounts, no cloud, no subscription.

![Home screen](docs/home.jpg)

---

## Quick start (3 steps)

1. **Get the files.** Either install [Git](https://git-scm.com/download/win), or just download the ZIP. On the GitHub page, click **Code → Download ZIP** (or grab `LANFlix-…zip` from **Releases**).
2. **Put them somewhere.** Run `git clone <this repo>`, or extract the ZIP into a folder such as `C:\LANFlix`.
3. **Double-click `INSTALL.bat`** and click **Yes** when Windows asks for permission.

That's it. The installer sets up everything it needs (Node.js, FFmpeg, pnpm), builds the app, opens the firewall for your home network, asks whether LANFlix should start with Windows, creates Desktop shortcuts, and opens the **setup wizard** in your browser. In the wizard you choose:

- an admin password (only for you; guests never log in),
- your movie folders,
- an optional free [TMDB](https://www.themoviedb.org/settings/api) key for posters, cast and trailers.

When the installer finishes, it prints the guest address (like `http://192.168.1.20:8080`) and a QR code. Scan it with a phone on the same Wi-Fi.

> New movies start **hidden**. Open **Admin → Movies**, select them, and click **Publish**.

---

## Everyday use

| You want to… | Do this |
|---|---|
| Start LANFlix | It starts by itself if you said **Yes** to "start with Windows". Otherwise double-click **`START.bat`** (a tray icon appears). |
| See who's watching | The **LANFlix tray icon** (next to the clock) lists who is watching what, and Windows shows a notification when someone presses Play. Turn notifications off in the tray menu. With the service install, the tray starts when you log in. |
| Let a guest watch | Show them the **QR code** on the Admin dashboard, or tell them the address. They pick a profile (no password) and press Play. |
| Manage movies | Open **LANFlix Admin** (Desktop shortcut, or `http://localhost:8080/admin`). Admin only works **on this PC**. |
| Update | Double-click **`UPDATE.bat`**. Your library, profiles and settings are kept. |
| Remove | Double-click **`UNINSTALL.bat`**. It asks before deleting your data; movie files are never touched. |
| Close the cinema for a while | Admin → Dashboard → switch **Cinema open** off. Guests see a "Cinema is closed" screen. |

### What guests get

- A "Who's watching?" profile screen, with Continue Watching and My List per profile.
- **Movies and TV shows.** Episodes (`Show.S01E02…`, `Show - 03`, `Show/Season 2/…`) are grouped into one show with an episode list per season. "Play" resumes the right episode, and the player offers the next episode at the end.
- A big hero billboard, rows by genre/collection/recently added, hover previews, a details modal, search, and a browse-by-genre page.
- A custom full-screen player: seek thumbnails, ±10 s, subtitles (size/background), audio tracks, quality (Auto/Original/1080p/720p/480p), Picture-in-Picture, resume prompt, "Next up".
- Keyboard: **Space/K** play/pause · **←/→** ±10 s · **↑/↓** volume · **F** fullscreen · **M** mute. On phones, double-tap the left or right side to skip.
- **Add to Home Screen** works on iPhone and Android.
- Works in Chrome, Edge, Firefox, Safari (iOS 15+) and Samsung Internet, including older Android phones. If Samsung Internet shows odd colours, turn off **Settings → Labs → Use website dark theme**.

### What you (the host) get

- **Dashboard**: guest link + QR code, NVENC status, live CPU/RAM/GPU, cache usage, and **Now Watching** (who, device, movie, progress, direct/transcode, bitrate) with a **Stop** button.
- **Libraries**: add folders with a folder browser, scan now, live scan progress, auto-scan when files change, "auto-publish new movies" (off by default).
- **Movies**: search, filters (published/unmatched/missing), bulk publish, a hero star, edit details, fix the TMDB match, upload a poster or pick a video frame, technical info, and a per-browser "will it direct play?" prediction. You can also build seek thumbnails or pre-transcode a web-optimized MP4.
- **Collections**: custom rows ("Weekend Picks"…) with drag-and-drop ordering.
- **Guests**: see profiles and watch history, rename or delete them.
- **Settings**: name, accent color, port, max simultaneous transcodes, guest quality cap, GPU on/off, cache folder and size, TMDB key and language, "admin only from this PC", password.

![Admin dashboard](docs/admin-dashboard.jpg)

| | |
|---|---|
| ![Details](docs/details.jpg) | ![Player](docs/player.jpg) |

---

## How playback works

Your PC does all the work, and it always picks the cheapest option that will play:

1. **Direct play**: MP4/WebM files the browser understands are sent as-is. Zero GPU/CPU.
2. **Direct stream (remux)**: e.g. MKV with H.264. The video is copied into HLS and only the audio is converted if needed. Almost free.
3. **Transcode**: e.g. HEVC/10-bit/HDR on Chrome, DTS/TrueHD audio, or a lower quality was chosen. This uses the **NVIDIA GPU (NVENC)** and falls back to the CPU if there's no NVIDIA GPU. On an RTX 3050 a seek restarts playback in about a second.

By default at most **2** transcodes run at once (Settings). Direct play and remux don't count toward that limit.

---

## Security: what guests can and can't do

LANFlix is built for a **trusted home network**. Here is exactly what someone on your Wi-Fi can reach:

| A guest on your Wi-Fi… | |
|---|---|
| can watch movies and shows you **published** | ✅ that's the point |
| can create, rename or delete **guest profiles** (no passwords, by design) | ✅ like Netflix profiles on a shared TV |
| can see unpublished movies, file paths, other folders or drives | ❌ The server only serves published titles by **ID**. Guests never send file paths, and every file route is checked against path traversal. |
| can open the admin panel | ❌ Admin works only **on the host PC itself** (loopback address check) **and** needs the password (argon2-hashed, rate-limited to 5 tries/min). A LAN device gets *403* even with a stolen cookie. |
| can upload files or run scripts on the PC | ❌ There's no guest upload endpoint at all. FFmpeg is started without a shell, with file names passed as plain arguments, so a crafted file name can't inject commands. |
| can inject scripts into the page (XSS) | ❌ React escapes all text (titles, profile names, subtitles), and a strict Content-Security-Policy allows scripts only from LANFlix itself. |
| can attack you through a website you visit | ❌ The admin cookie is `HttpOnly` + `SameSite=Strict`, and admin requests must be addressed to this PC by name (blocks DNS rebinding). |
| can overload the PC | ⚠️ Limited: at most *N* transcodes at once (Settings), plus rate limits on stream starts and logins. |
| can see what others watch over the air | ⚠️ Traffic is plain HTTP (normal for a LAN app). Someone on the same Wi-Fi with sniffing tools could see video traffic. Use a password-protected (WPA2/WPA3) Wi-Fi. |

**Keep it that way:**
- Don't port-forward 8080 on your router. LANFlix isn't meant to be on the internet. The firewall rule only allows **Private** networks.
- Leave **"Allow admin only from this PC"** on. If you turn it off, the admin password travels over plain HTTP on your Wi-Fi.
- Don't add whole drives (like `C:\`) as libraries. Add only movie folders; guests only see what you publish anyway.
- The Windows service runs as *LocalSystem*. If you prefer, skip the service and use `START.bat`, which runs as your user.
- Run `UPDATE.bat` now and then to get security fixes. CI runs `pnpm audit` on dependencies.

Found a security problem? Please open a private security advisory on GitHub (Security → Report a vulnerability).

## Troubleshooting

**A phone or TV can't open the address.**
1. Make sure it's on the **same Wi-Fi** as the PC, not mobile data and not a "Guest" network.
2. Check that the PC's network is **Private**: *Settings → Network & internet → Wi-Fi (or Ethernet) → your network → Network profile type → Private*. The installer offers to do this for you.
3. Re-run the firewall step as administrator: `powershell -ExecutionPolicy Bypass -File scripts\setup-firewall.ps1`
4. Some routers have **AP / client isolation** (often called "Guest mode" or "Wireless isolation"), which stops devices from seeing each other. Turn it off in the router settings for your home network.
5. Open the exact address shown on the dashboard, including `:8080`.

**The address keeps changing.** Give the PC a fixed address in your router (often called a **DHCP reservation** or "static lease"). The QR code always shows the current address. `lanflix.local` is also advertised (mDNS), but Android support for `.local` names varies, so the IP/QR code is the reliable option.

**"GPU acceleration: OFF" / NVENC not found.** Update the NVIDIA driver (GeForce Experience or nvidia.com) and restart LANFlix. Everything still works on the CPU, just with more CPU load. You can check with: `ffmpeg -hide_banner -encoders | findstr nvenc`.

**winget is missing (older Windows 10).** Install **App Installer** from the Microsoft Store (the installer opens the page). Without it, the installer downloads Node.js and FFmpeg directly into the `tools\` folder.

**"Admin is only available on the host PC."** That's the default protection. Open `http://localhost:8080/admin` on the PC itself. You can switch it off in Settings (the password is still required).

**A movie doesn't appear.** Files under 50 MB and anything named "sample" are skipped (Libraries → scanning options). Check that the movie is **published**. If the drive was unplugged, the movie is marked **missing** until the drive is back.

**Port 8080 is already used.** Change the port in Settings and restart, or set the `PORT` environment variable.

**Where are the logs?** `data\logs\` (`server-*.log`, and `install-*.log` / `update-*.log`).

**Movies on a network share (NAS).** The Windows service runs as *LocalSystem*, which can't see mapped drives. Use local or USB drives, or run LANFlix with `START.bat` instead of the service.

---

## For developers

Requirements: Node 20+, pnpm (`corepack enable`), FFmpeg on PATH (gyan.dev *full* build for NVENC).

```bash
pnpm install
pnpm dev          # server on :8080 + Vite on :5173 (proxying /api)
pnpm test         # Vitest: parser, playback decision, auth/localhost guard, media args, integration (real FFmpeg)
pnpm typecheck
pnpm lint
pnpm build        # web → apps/web/dist, server → apps/server/dist
pnpm start        # production: one process, one port
```

Useful scripts:

- `pnpm --filter @lanflix/server exec tsx scripts/bench-hls.ts <file> [seek] [quality]` measures time-to-first-segment for each encoder strategy.
- `node scripts/make-icons.mjs` regenerates the PWA icons and `favicon.ico`.
- `node scripts/install-service.cjs` / `uninstall-service.cjs` installs or removes the Windows service (run as admin).
- Environment variables: `PORT`, `HOST`, `LANFLIX_DATA`, `LANFLIX_FFMPEG`, `LANFLIX_FFPROBE`, `LOG_LEVEL`.

```
apps/server   Fastify API, SQLite, scanner, FFmpeg/HLS engine, auth   (src/, test/)
apps/web      React + Vite + Tailwind + Framer Motion guest UI and admin panel
packages/shared  Zod schemas + shared types
scripts/      installer, updater, firewall, service, tray, icons
data/         created at runtime: lanflix.db, images/, logs/   (git-ignored)
cache/        transcodes, sprites, subtitles, optimized MP4s   (git-ignored)
```

Design choices and trade-offs are listed in [DECISIONS.md](DECISIONS.md). CI (`.github/workflows/ci.yml`) runs typecheck, tests and the build on `windows-latest`, and attaches a prebuilt release ZIP to `v*` tags.

LANFlix is an independent project. It is not affiliated with or endorsed by Netflix.

Licensed under the [MIT License](LICENSE).
