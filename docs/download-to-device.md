# Download to device — implementation writeup

Status: design only, nothing implemented. Written 2026-11-29 against
jellyfin-android `master` (28 Nov 2026) and tag `v2.7.1` (the version on the
test phone). The download code is the same in both.

## TL;DR

- **Android (the official client): yes, and it doesn't need a downloader of our own.**
  Since 2.7 the client has a real download manager: a queue, a foreground
  worker, resume via Range, a Downloads screen, and a storage folder the user picks.
  The page starts it by calling `NativeInterface.downloadFiles('[{"itemId":"<guid>"}]')`.
  Everything after that is **native code calling our Jellyfin API**. So the job
  is to make our Jellyfin surface answer the three calls that downloader makes,
  and to add a button that calls the bridge.
- **"A separate folder for this app"** can be done, with one limit: the client
  has **one** storage root for the whole app, and puts **one flat sub-folder per
  item**, named after the item's `Name`. We can't choose another root or nest
  folders (the folder is made with SAF `createDirectory`, which turns `/` into
  `_`). What we can do is put a per-app prefix on that folder name:
  `<root>/[Riven] Drive/`. The multiplexer should add the prefix, so every app
  gets it the same way.
- **Multi-app (the multiplexer) is where the real design work is.** Two problems
  only show up behind the multiplexer: **item GUIDs from different apps can be
  the same**, and the client's download DB is keyed by `serverId + itemId`. Also,
  a **queued download resumes later with whatever token the client holds by
  then**, which may belong to a different app. The fix is to give each app its
  own range of item ids and let the multiplexer route by that, not by token.
- **Desktop clients: no native download manager to hook into.** The Jellyfin
  desktop app is a web shell with no `filedownload` bridge. There the fallback is
  a normal browser download of a tokenised URL with `Content-Disposition`. It
  goes to the OS Downloads folder; a page can't pick a per-app folder.
- **Native-UI clients (Findroid, Swiftfin, Android TV)** never load our page.
  Findroid has its own downloads and will work once the same API calls are
  answered, and once `UserPolicy.EnableContentDownloading` and `CanDownload` on
  items are true. That comes for free from the Android work.

## 1. What the Android client does, from its source

Repository `jellyfin/jellyfin-android`, these files:

| Step | Where | What it does |
|---|---|---|
| JS entry | `bridge/NativeInterface.kt:143` `downloadFiles(args)` | Parses a JSON array and keeps **only `itemId`** (as a UUID). Ignores any `url`/`filename`/`title`. Fires `ActivityEvent.DownloadItems`. |
| Prerequisites | `utils/SystemUtils.kt` `requestDownload` | On first use, asks the user to choose a storage folder (SAF tree). Cancels if none is chosen. Asks for `POST_NOTIFICATIONS`. **Needs `mainViewModel.server` and `.user`**, i.e. the token import we already trigger with `sessions/capabilities/full`. |
| Metadata | `downloads/DownloadManager.kt` `enqueueItems` | `GET /Items?ids=<a,b,c>&fields=MediaSources,Path`. **Throws if the number of items returned is not the number of ids requested.** Stores the whole `BaseItemDto`. Folder = `item.Name ?: item.Id`. |
| Folder | `downloads/DownloadQueue.kt:134` | `storageLocation.findFile(path) ?: createDirectory(path)` with one level, flat. It reuses a folder that already exists with the same name. Adds a `.nomedia`. |
| Main file | `DownloadQueue.kt:157-159` | File name = **basename of `item.Path`**. Source = `libraryApi.getDownloadUrl(id)`, which is `GET /Items/{id}/Download`. |
| Poster | `DownloadQueue.kt:166` | Only if `ImageTags.Primary` is set: `GET /Items/{id}/Images/Primary?tag=...` |
| Transfer | `downloads/FileDownloader.kt` | OkHttp with an `Authorization: MediaBrowser ... Token="<accessToken>"` header. No cookies. Resumes with `Range` and checks `Content-Range` (`ContentRange.kt`). Network policy is Wi-Fi only by default (`DownloadMethod`). |
| UI | `NativeInterface.openDownloadManager()` | Opens the native Downloads screen. |

What this means for us:

1. **`Path` is required, and its basename becomes the file name on disk.** If it
   is missing, the download fails ("Missing item path"). It needs a real file
   extension. Send something like `/riven/Drive/Drive.part3.mkv`. The client
   only looks at the basename and never opens the path.
2. **`Name` becomes the folder name.** All parts of a multi-file release that
   share a `Name` end up in one folder automatically, because `findFile` reuses
   it. That is what we want for "Drive".
3. **The bridge only takes ids**, which is the same lesson as the external-player
   hand-off. Scraped/direct videos already get ids from `toDirectGuid()`, so
   they can be downloaded as well.
4. **The downloader runs later, in the background, with the stored token.** See §3.

## 2. What riven-tpdb-frontend has to answer

All of this goes in the existing catch-all (`src/routes/[...jellyfin]/+server.ts`,
`src/lib/server/jellyfin/`).

### 2.1 `GET /Items?ids=...&fields=...`

Check what we answer today. The route must:

- answer **every id it is asked for**: MediaItem GUIDs, `toDirectGuid` tokens
  and per-part ids. Leaving one out makes the client throw for the whole batch.
  If an id really can't be served, return a 404 for the request instead of
  silently dropping it, so the failure shows up.
- include `Id`, `Name`, `Path`, `MediaSources` (already built for PlaybackInfo;
  reuse it), `ImageTags.Primary` when there is a poster, `CanDownload: true`,
  `Type: "Movie"`/`"Video"`, and `RunTimeTicks`.
- **multi-file:** one id per file. This is the same rule as `PlayOptions.ids`;
  reuse whatever `idList` builds. Use the same `Name` (the title) for every part,
  and give each part its own `Path` basename (`Drive - 03.mkv`).
- Run `scripts/jellyfin-required-fields.py` against it: the client deserialises
  `BaseItemDto` through jellyfin-sdk-kotlin, and a missing non-default field
  makes it fail with no visible error.

### 2.2 `GET /Items/{id}/Download`

- Thin proxy to the backend's `/api/v1/stream/file` (the same code path as
  `/Videos/{id}/stream?static=true`). **It must pass `Range` through and return
  `206` + `Content-Range`/`Content-Length`/`Accept-Ranges`.** Otherwise a
  resumed download starts again from zero (or ends up corrupt if the client
  trusts the offset).
- Add `Content-Disposition: attachment; filename*=UTF-8''<basename>`, using the
  same basename as `Path`.
- Authorise from the `Authorization`/`X-Emby-Token` header (the Jellyfin token)
  like the other native routes. **Never** depend on a cookie, because this is a
  separate HTTP stack.
- Per-part ids resolve to `?part=N` on the backend. Direct ids resolve through
  the stored grant, with the same owning-add-on rule as `/direct-play`.
- **Debrid links expire.** A queued download can start hours later. The route
  has to resolve the link when the request arrives, not when the download is
  queued. It already does this if it goes through the backend's `stream/file`.
  Don't hand out a debrid URL that was resolved earlier.
- **HLS-only sources (hornysimp masters) can't be downloaded this way.** The
  client saves the bytes it receives, so it would save a `.m3u8`. Either set
  `CanDownload: false` for them and hide the button, or (later) have the backend
  remux them to a single MP4 with `ffmpeg -c copy`. Start with the first option.

### 2.3 `GET /Items/{id}/Images/Primary`

Already exists, and it redirects to the CDN. **Check that the client's OkHttp
follows the 302.** It does by default, but keep in mind the `Response.redirect`
immutable-headers trap in AGENTS.md. The poster is optional: if `ImageTags` is
left out, the client skips it.

### 2.4 `UserPolicy.EnableContentDownloading: true`

jellyfin-web checks this before showing its own download menu entry. It isn't
needed for our page, but Findroid and the other native clients need it.

### 2.5 The button (page side)

In `$lib/player/` or the detail page's `title-playback.svelte`:

```ts
// $lib/download.ts
export function deviceDownload(ids: string[]): 'native' | 'browser' | 'none' {
  const mux = (window as any).MuxDownloads;          // §3.3, preferred
  if (mux?.available()) { mux.enqueue(ids); return 'native'; }
  const ni = (window as any).NativeInterface;
  if (ni?.downloadFiles) {
    ni.downloadFiles(JSON.stringify(ids.map((itemId) => ({ itemId }))));
    return 'native';
  }
  return browserDownload(ids) ? 'browser' : 'none';  // §4
}
```

- Show "Download" when either bridge is there, or the platform can do a browser
  download. Show a separate "Downloads" entry that calls
  `NativeInterface.openDownloadManager()`.
- After the call, show a toast like "Queued in the Jellyfin app's downloads.
  Wi-Fi only unless changed in its settings." The client's default network policy
  will otherwise look like nothing happening.
- Ids come from the same list the external-player hand-off uses. Don't build a
  second id path; that is how the external-player bugs happened three times.
- Add a test next to `src/lib/player/__tests__/external.test.ts` that pins the
  **shape**: every file goes over as an id, on the bridge, never as a URL.

## 3. Multiplexer: the generic part

Every app behind the multiplexer will want this feature, and every one would hit
the same three problems. So they should be solved once, in
`jellyfin-client-multiplexer`.

### 3.1 Problem: item ids collide across apps

The client stores downloads keyed by `serverId + itemId`, and **the multiplexer
looks like a single server**. Riven's MediaItem 862 becomes
`00000000-0000-0000-0000-00000000035e`. Any other app that makes GUIDs from
small integers will produce the same value. Results:

- `enqueueItems` sees an "existing" download from the other app and
  overwrites/requeues it with the new app's metadata.
- The Downloads screen mixes up and merges entries.

### 3.2 Problem: a queued download resumes with someone else's token

The downloader asks `apiClientController.getApiClient(serverId, userId)` for the
token **when the worker runs**, not when the download was queued. The multiplexer
routes native requests by token (`/__mux/claim-token`). Here is the failing
sequence: queue 5 files in Riven, open Stremio, and the client's session token
becomes Stremio's. The Riven files still in the queue now go to Stremio and get
404s, or worse, a 200 for an unrelated item with the same GUID (§3.1).

### 3.3 Fix: app-owned id ranges, routed by the multiplexer

- `apps.json` gets an `idPrefix` per app: 4 hex digits, unique, assigned once and
  never reused. Example: `riven: "0000"` (the legacy value, so nothing existing
  changes), `stremio: "5354"`, and so on. The multiplexer refuses to start if two
  apps share one.
- **Each app mints GUIDs with its prefix in the first 4 hex digits.** Riven's
  existing reserved prefixes (`SYNTHETIC_PREFIX`, direct tokens) stay inside the
  `0000` range and keep their current layout. `fromGuid()` must keep rejecting
  every reserved prefix (see AGENTS.md).
- **Routing rule in `proxy.ts`, applied before token routing:** for any path
  segment or `ids=` value that is a GUID, look up its prefix and send the request
  to that app. A mixed `ids=` list should not happen (the page only sends its own
  ids); answer 400 if it does. Fall back to token/cookie routing only for
  requests with no GUID in them. That makes downloads, resumes, and the
  external-player path independent of whichever app was last active. It also
  takes care of the "last active app" fallback the claim-token work exists to
  avoid.
- The same rule also fixes playback started from the client's Downloads screen,
  which re-fetches item metadata.

### 3.4 Per-app folder: the multiplexer rewrites `Name` only for the downloader

The folder is `item.Name`. The downloader's request is unusual:
`GET /Items` with `ids=` **and** `fields` containing both `Path` and
`MediaSources`. jellyfin-web and our own pages don't make that combination of
calls. For responses to that request only, the multiplexer replaces each `Name`
with `"[<app label>] <Name>"` (label from `apps.json`, e.g.
`downloadFolderLabel: "Riven"`). Result:

```
<user-chosen root>/
  [Riven] Drive/          Drive - 01.mkv ... Drive - 05.mkv, poster
  [Riven] After Dark/
  [Stremio] Some Film/
```

- Keep it as a prefix, not a nested folder: SAF flattens `/`, so
  `Riven/Drive` would come out as `Riven_Drive`.
- Only add the prefix if it isn't there already, because requeues re-fetch.
- Doing this in the multiplexer means the apps don't do it themselves. An app
  running without the multiplexer gets plain names, which is fine.
- **Don't rewrite `Path`:** the file name should stay what the app said it is.

### 3.5 Shared page API: `window.MuxDownloads`

Inject it alongside the existing shims in `inject.ts`, so each app doesn't
probe the bridges itself:

```js
window.MuxDownloads = {
  available()   { return !!(window.NativeInterface && NativeInterface.downloadFiles); },
  enqueue(ids)  { /* validate every id carries THIS app's idPrefix, then */
                  NativeInterface.downloadFiles(JSON.stringify(ids.map(i => ({ itemId: i })))); },
  openManager() { NativeInterface.openDownloadManager && NativeInterface.openDownloadManager(); },
  browser(url, filename) { /* §4 fallback, shared */ },
};
```

The prefix check catches an app sending ids from outside its range during
development, before a real device does. Apps that run outside the multiplexer use
the direct `NativeInterface` path from §2.5. That is why the helper tries both.

### 3.6 Token claim still matters

The first `/Items?ids=` from the downloader carries the minted token. With §3.3
in place it routes by GUID anyway, so token routing becomes a fallback for this
traffic. Keep `/__mux/claim-token` for requests that have no id in them.

## 4. Desktop and plain browsers

- **Jellyfin desktop app (Qt web shell):** no `filedownload` bridge and no
  download manager. A plain `<a download>` depends on the WebEngine's
  `downloadRequested` handling. **Unverified: test it before promising desktop
  support.** If the shell drops it, offer "Copy link" instead.
- **Any browser:** `GET /direct-play/{token}/{basename}` with
  `Content-Disposition: attachment` on the same grant as the video. The file goes
  to the browser's Downloads folder; a page can't choose a folder, per-app or
  otherwise. For multi-file, download one file at a time with a short gap, or
  offer them per row. Don't zip on the fly: the files can be tens of GB and come
  from debrid.
- `navigator.clipboard` isn't available on this deployment (plain http), so
  "Copy link" needs the `execCommand` form. See AGENTS.md.

## 5. What it doesn't do

- **Offline browsing inside our UI.** The WebView can't read the SAF folder, and
  our pages need the server. Offline viewing goes through the client's native
  Downloads screen (or any file manager / player; `.nomedia` hides the files from
  gallery apps but not from players).
- **webOS:** no storage, no bridge. Hide the button.
- **Watched state for files played offline** isn't reported back. The resume
  store won't know about it.

## 6. Order of work, and how to check each step

1. **Riven, §2.1–2.3.** Check with curl using a Jellyfin token header: `/Items?ids=`
   returns every id with `Path`; `/Items/{id}/Download` with
   `Range: bytes=1000-` returns 206 and the right `Content-Range`. Run
   `jellyfin-required-fields.py`.
2. **Riven button, §2.5**, direct to the app (not through the multiplexer), on
   the phone with Jellyfin Android ≥ 2.7. **Check on the device, not on the
   server**: choose the folder, see the file arrive, kill the app partway through
   and confirm it resumes, and `adb logcat` filtered on
   `DownloadWorker|DownloadQueue|FileDownloader` stays clean. Every past bug in
   this area was invisible from the server side (see the external-player
   VERIFICATION note in AGENTS.md).
3. **Multiplexer §3.3**, id-range routing: queue in Riven, switch to another app,
   and confirm the queue still finishes with the right bytes.
4. **Multiplexer §3.4–3.5**, folder prefix and shared API; move Riven to
   `MuxDownloads`.
5. **Desktop/browser fallback, §4**, after testing the desktop shell's download
   handling.
6. Add an AGENTS.md section here and one in the multiplexer: ids only, `Path`
   basename = file name, `Name` = folder, ranges by id prefix.
