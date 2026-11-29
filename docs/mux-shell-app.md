# Mux Shell: a lean Android app for the multiplexer

Status: IMPLEMENTED 2026-11-29 in `mux-shell-android` (see its README); not yet verified on a device. Original design below. It belongs in its own repo
(`mux-shell-android`) once one exists; it's here because riven is the first
app to use it. Follow-up to `download-to-device.md`. This app replaces the
Jellyfin-client route **on the phone only**. webOS and the official clients
keep the Jellyfin surface.

## Answers to the three questions

| Question | Answer |
|---|---|
| Nested downloads (`Riven/Web links/hornysimp/Title/…`)? | **Yes.** We write through a SAF tree we hold ourselves, and `DocumentFile.createDirectory` per path segment nests fine. The flattening only happened because the Jellyfin client passes the whole name as one segment. |
| Better session handling with the *current* multiplexer? | **Yes, with no change to the multiplexer needed to start.** It already keeps every app's cookies on the server, keyed by one `mux_device` cookie (`sessions.ts`), and routes `/app/<slug>/…` by path. The shell's downloader and player copy the WebView's cookie (`CookieManager.getCookie`) onto their requests. They are then the same device as the WebView: same logins, routed by path. No Jellyfin tokens, no `claim-token`, no id prefixes. |
| Web links, not just library? | **Yes.** The page sends a *resolve URL*, not a media URL. The shell asks it for a fresh grant when the download actually starts, so expiring `/direct-play` tokens and debrid links don't matter. HLS sources are remuxed to MP4 on the server (see §5). |
| Offline browsing with per-app options? | **Yes.** A native offline screen built from a metadata sidecar written next to each download. It groups by app, and **each app declares its own sections and actions** in a small manifest the shell caches. |

## 1. Shape of the app

```
MainActivity
 ├─ WebView ──────────── http://<mux>/            (the picker and every app, unchanged)
 │    └─ JS bridge `MuxNative` (§3)
 ├─ PlayerActivity ────── Media3 ExoPlayer, SurfaceView (never a transformed view)
 ├─ DownloadWorker ────── WorkManager, foreground, resumable (§4)
 ├─ OfflineActivity ───── Compose, works with no network (§6)
 └─ Room DB: downloads, parts, apps (cached manifests), pending progress
```

- Kotlin, minSdk 26, Media3, WorkManager, Room, Compose (offline screen only).
  The online UI is still entirely each app's web pages.
- **Settings:** multiplexer URL, download root (SAF tree picker), network policy
  (Wi-Fi only / any), default player (built-in / external chooser / web).
- **Startup:** if there's no network, or the multiplexer doesn't answer
  `/System/Info/Public` within 3 s, open the offline screen instead of a
  WebView error page.

## 2. Sessions

What the multiplexer already gives us (`sessions.ts`, `proxy.ts`):

- One browser cookie, `mux_device`, holds a device id. App cookies stay on the
  server, persisted to disk with a 30-day TTL.
- `/app/<slug>/<path>` routes by path, and the multiplexer rewrites app-relative
  paths to it.

What the shell adds:

1. **Cookie persistence.** Call `CookieManager.setAcceptCookie(true)` and
   `flush()` in `onPause`. A killed process keeps its device, so it keeps every
   app's login. (The Jellyfin client's WebView did this too. The difference is
   below.)
2. **One identity for every HTTP stack.** The downloader, ExoPlayer's
   `DataSource.Factory` and metadata fetches all add
   `Cookie: <CookieManager.getCookie(muxOrigin)>`. Behind the multiplexer this
   is what every playback bug came down to: the native player was a different
   client with no cookie jar. Here the native side *is* the same device.
3. **Request by app path, not by "active app".** Every URL the bridge receives
   is turned into an absolute `/app/<slug>/…` URL in the page, before it crosses
   the bridge. Routing then never depends on which app is in front, so a
   download queued in Riven still goes to Riven after you switch to Stremio.
4. **Stable install id.** Send an `X-Mux-Client: shell/<version>;id=<installUuid>`
   header so the multiplexer can tell the shell apart (for injection, §3.3).
   That's optional; nothing depends on it for routing.
5. **Session-expired detection.** If a background request gets back an HTML
   sign-in page with a 200 (see AGENTS.md: protected routes answer that way),
   mark the download `NEEDS_LOGIN`, notify, and resume once the WebView has
   loaded that app again. Check `Content-Type` for media requests; never
   save HTML as a video.

**Optional multiplexer change (recommended):** a `/__mux/session` endpoint that
returns `{device, apps:[{slug, signedIn}]}`. The offline screen and the
downloader can then show "signed out of Riven" before a download fails.

## 3. The JS bridge: `MuxNative`

Registered with `addJavascriptInterface` **only for the multiplexer's origin**:
check `webView.url` on every call and ignore calls from other origins, because
apps can embed third-party pages.

```ts
interface MuxNative {
  version(): number;                        // feature-detect; bump on change
  capabilities(): string;                   // JSON: ["download","play","external","offline","pip"]

  // Downloads
  enqueue(json: string): string;            // DownloadRequest[] -> ids
  status(appSlug: string): string;          // JSON list for this app's items
  cancel(id: string): void;
  openOffline(appSlug?: string): void;

  // Playback
  play(json: string): void;                 // PlayRequest -> PlayerActivity
  openExternal(json: string): void;         // same request -> typed ACTION_VIEW chooser

  // App manifest (section 6)
  registerApp(json: string): void;          // AppManifest; cached for offline
}
```

### 3.1 `DownloadRequest`

```jsonc
{
  "app": "riven",                                   // slug; shell checks it matches /app/<slug>/ of the calling page
  "key": "media:862",                               // app-stable id; re-enqueue = same row
  "folder": ["Library", "Drive"],                   // nested under <root>/<App name>/
  "title": "Drive",
  "poster": "/app/riven/art/poster/862",            // fetched with the device cookie
  "section": "library",                             // which offline section (manifest)
  "resolve": "/app/riven/api/download/media/862",   // GET at start time -> ResolveResponse
  "meta": { "year": 2016, "studio": "Tushy", "page": "/details/media/862" }
}
```

### 3.2 `ResolveResponse`: what the app returns when the download starts

```jsonc
{
  "parts": [
    { "url": "/app/riven/direct-play/<fresh-token>/Drive - 01.mp4",
      "filename": "Drive - 01.mp4", "size": 1834221111, "duration": 1712 },
    ...
  ],
  "expires": 1764460000          // shell re-resolves when it resumes after this
}
```

- A download only stores `resolve`, never a media URL. **Every start and every
  resume after `expires` calls `resolve` again.** That solves expiring debrid
  links and direct-play grants in one place.
- Several parts go into one folder and are played as one timeline: same rule as
  `$lib/utils/parts`. Durations come from `/api/stream/[id]/parts`.

### 3.3 How the page gets at it

The multiplexer already injects shims (`inject.ts`). Extend the injected
`MuxDownloads` from `download-to-device.md` §3.5 so it prefers `MuxNative`,
falls back to the Jellyfin `NativeInterface`, then to a browser download. Every
app calls `MuxDownloads.enqueue(...)` and doesn't care which shell it's in.

## 4. Downloader

- One WorkManager unique-work chain per download. Foreground notification with
  progress and Pause/Cancel. Network constraint taken from settings.
- **Range resume:** keep `.part` files, check `Content-Range`, and start again
  from zero if the server ignores `Range` (200 instead of 206). Rename to the
  final name only when the size matches.
- **Folder layout:** `<root>/<App name>/<folder…>/<filename>` plus
  `.muxmeta.json` and `poster.webp` in the leaf folder. Default to *no*
  `.nomedia`, so gallery and players can see the files. Make it a setting.
- `.muxmeta.json` holds the whole `DownloadRequest` plus the resolved parts,
  sizes, `downloadedAt` and the app's name/colour. **The Room DB can be rebuilt
  from these files** by "Rescan folder", so the downloads survive a reinstall or
  a cleared app. The filesystem is the source of truth, not the DB.
- Content checks: no `text/html`, check the size against `Content-Length`,
  and look at the first bytes (`ftyp`, Matroska `1A45DFA3`, `#EXTM3U` = reject,
  see §5).

## 5. Web links (direct-site / scraped videos)

What riven already has: `toDirectGuid()` / direct-play grants, the owning add-on
recorded on the grant, `/direct-play/{token}/{name}`, and HLS detection
(`sourceIsHls`).

New in riven:

- **`GET /api/download/direct/{site}/{videoKey}` → ResolveResponse.** It mints a
  *fresh* grant with a download-length expiry (e.g. 6 h, instead of the
  playback one) and routes to the owning add-on as `/direct-play` does. Include
  `Content-Disposition` on the media response.
- **`GET /api/download/media/{id}` → ResolveResponse** for library items: one
  part per file, using the existing per-file grant (`mintPathToken`).
- **HLS sources (hornysimp signed masters):** the backend adds
  `/api/v1/stream/remux?src=<grant>`, which runs
  `ffmpeg -i <master> -c copy -movflags +faststart -f mp4` into a temp file and
  then serves it with Range support. The resolver returns that URL with
  `"prepare": true`. The shell polls the URL (202 while preparing, then 200/206)
  before starting the transfer. This writes to a temp file, not a pipe, because a
  streamed fragmented MP4 can't be resumed with Range. Delete it after
  download or after 24 h.
- **Folder for web links:** `["Web links", "<site name>", "<title>"]`, so the
  disk shows `Riven/Web links/hornysimp/Some Title/Some Title.mp4`.
- **Add-ons don't each need to learn this:** `hostBridge(key)` in
  `$lib/addon-host` gets a `download(videoKey, title, poster)` that builds the
  request. A page add-on and a slot add-on get it at the same moment, which is
  the lesson from the OnlyFans hand-off.

## 6. Offline screen with per-app options

### 6.1 App manifest

Each app calls `MuxNative.registerApp(manifest)` once per page load. It's
cheap, and the shell caches the latest copy in Room so it's there offline.

```jsonc
{
  "app": "riven",
  "name": "Riven TPDB",
  "color": "#f59e0b",
  "sections": [
    { "id": "library",   "label": "Library",   "sort": "title" },
    { "id": "web",       "label": "Web links", "groupBy": "meta.site", "sort": "downloadedAt" },
    { "id": "onlyfans",  "label": "OnlyFans",  "groupBy": "meta.performer" }
  ],
  "actions": [
    { "id": "play",      "label": "Play",               "builtin": "play" },
    { "id": "resume",    "label": "Resume",             "builtin": "resume" },
    { "id": "external",  "label": "Open in player…",    "builtin": "external" },
    { "id": "page",      "label": "Open online page",   "builtin": "openUrl", "url": "{meta.page}", "online": true },
    { "id": "redownload","label": "Re-download",        "builtin": "redownload", "online": true },
    { "id": "delete",    "label": "Delete",             "builtin": "delete", "confirm": true }
  ],
  "progress": "/app/riven/api/progress/batch"
}
```

- **Only built-in actions, chosen by the app.** Apps decide *which* actions
  appear, what they're called, and in what order. They never ship code to run
  offline. That keeps the shell safe and the screen fast, and it is still "different
  options per app".
- Actions marked `online` are greyed out while offline, not hidden, so the
  options don't move around when the connection comes back.
- An app that never registered gets a default manifest (one section; Play,
  External, Delete) named from the folder, so downloads made by an older app
  version still show up.

### 6.2 Layout

```
Offline ─────────────────────────────────────────
[Riven TPDB]  [Stremio Lite]  [All]          tabs = apps (colour from manifest)
  Library    Web links    OnlyFans           chips = that app's sections
  ┌───────┐ ┌───────┐ ┌───────┐
  │poster │ │poster │ │poster │   title, size, length, 63% bar
  └───────┘ └───────┘ └───────┘
  long-press / ⋮  -> that app's actions
Storage: 41.2 GB used · 12.0 GB free         Rescan folder
```

### 6.3 Progress while offline

The built-in player writes positions to Room as seconds of the whole title
(same rule as riven's resume store). When the network comes back, a worker
POSTs the queued positions to the manifest's `progress` endpoint with the
device cookie. Riven needs `POST /api/progress/batch`
`[{key, position, duration, at}]`, and the newest `at` wins on the server.
That's what keeps riven-tv and the phone in agreement.

## 7. Player (the other features you asked for)

- `PlayRequest` uses the same shape as a resolved download:
  `{app, key, title, poster, parts:[{url,duration}], startAt}`. A local
  download plays from `content://` URIs, an online one from URLs with the device
  cookie. HLS online goes through Media3's HLS source directly.
- `SurfaceView` output: the colour/sharpness problem described in AGENTS.md
  (video drawn as a composited layer) can't happen here.
- Picture-in-picture, background audio (`MediaSessionService`), a playlist
  across all parts, and edge-swipe back left to the OS.
- "Open in player…" builds `Intent(ACTION_VIEW).setDataAndType(uri, "video/*")`,
  with **one intent per file plus a MX/VLC playlist extra**, never an `.m3u`.
  The `audio/x-mpegurl` trap in AGENTS.md applies to this app too.
- Local files go to external players through a `FileProvider` `content://` URI
  with `FLAG_GRANT_READ_URI_PERMISSION`.

## 8. What changes where

| Repo | Change | Size |
|---|---|---|
| **mux-shell-android** (new) | Everything above | ~2–3k lines of Kotlin |
| **jellyfin-client-multiplexer** | `MuxDownloads` prefers `MuxNative`; optional `/__mux/session`; serve the APK + `/__mux/shell.json` (version) for self-update | small |
| **riven-tpdb-frontend** | Two resolve routes, `registerApp` call in the layout, `hostBridge.download`, Download buttons, `POST /api/progress/batch` | medium |
| **riven-tpdb (backend)** | `/stream/remux` for HLS sources | small–medium |
| Other apps | Call `MuxDownloads.enqueue` + `registerApp`; nothing else | small each |

**Updates:** the shell checks `/__mux/shell.json` on launch and offers the APK
from the multiplexer (`REQUEST_INSTALL_PACKAGES`). There's no Play Store, so this
is the whole update story.

## 9. Order of work

1. Shell skeleton: WebView on the multiplexer, cookie persistence, the bridge
   with `version`/`capabilities`, an origin check. Check that every app logs in
   and stays logged in after force-stop.
2. Player: `play` and `openExternal` with cookie-carrying requests. Check a
   library title, a multi-part title and a web link on the device, with logcat clean.
3. Downloads for library items: riven `/api/download/media`, worker,
   nested folders, sidecars. Kill the process mid-download and confirm it resumes;
   switch apps mid-download and confirm it's unaffected.
4. Web links: `/api/download/direct`, then the backend remux for HLS.
5. Offline screen and manifests: `registerApp` in riven, rescan, sync
   progress when back online.
6. A second app (Stremio Lite) adopts it, to prove the contract is generic before
   calling it done.
7. AGENTS.md sections in each repo: the bridge, "resolve, never URL", "the
   filesystem is the source of truth", and the origin check.
