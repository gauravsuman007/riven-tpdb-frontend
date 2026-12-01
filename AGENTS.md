# riven-tpdb-frontend — agent notes

## App PIN / lockscreen

A per-user 4-digit code that covers the UI after inactivity. Set on the General
settings tab; PIN and timeout in `app_lock` (frontend DB), verification in
`lib/server/app-lock.ts`, and everything else in
`lib/components/app-lock-guard.svelte`.

- **It is an in-page OVERLAY, not a redirect, and this is not negotiable.** It
  used to be a hook that answered 303 to a standalone `/lock` page, which is
  stricter -- a locked browser was never _sent_ the content. It also broke the
  Jellyfin clients outright: `JellyfinWebViewClient` only counts itself
  connected when it sees a request for `main.*.bundle.js`, the lock page is
  outside the layout that emits that tag, and so locking dropped the client
  back to "Connect to Server -- connection cannot be established", losing the
  session. Do not reintroduce a lock page or any navigation on lock/unlock.
- **It is a screen lock, NOT an auth factor.** The person it guards against is
  holding a browser that already has a valid session, and the overlay hides
  content that has already been sent. Four digits could never be an auth
  boundary, and the UI says so. Do not "harden" it into one.
- **The backend is not involved.** No scopes, no `/api/v1` gating, no
  server-side enforcement. The one server call left is `POST /api/lock/unlock`,
  which needs the hash.
- **The idle clock is a localStorage stamp compared against `Date.now()`** --
  never a running timer and never the server's clock. That is what makes it
  survive the WebView being frozen or the process being killed: on the way
  back the elapsed time is simply read. Key `riven.applock`, shared with the
  inline head script below.
- **The cover is painted by an inline `<head>` script** (`injectAppLockCover`
  in `hooks.server.ts`), not by the component. A page restored from a killed
  background process paints its content and _then_ hydrates, so a component
  overlay arrives a frame or two after the thing it is meant to hide. A
  synchronous head script sets `data-app-locked` on `<html>` before `<body>`
  is parsed. The component adopts that decision rather than re-deriving it.
- **The head script must never run on `/auth/*`.** The guard only mounts inside
  the protected layout, so an auth page carrying the attribute would hide its
  own body with nothing to unhide it -- a blank, unusable login screen.
- **The overlay is moved to be a direct child of `<body>` on mount**, because
  the cover stylesheet hides `body > *` and the component renders deep inside
  the layout.
- **Playback counts as activity**, captured on the document (media events do
  not bubble): a two-hour film with nobody touching the screen must not lock.
- Unlock is throttled (5 attempts, then a cooldown): four digits is 10,000
  possibilities and the premise is that the attacker already has the device.

## Jellyfin-compatible surface

Implemented here (`src/routes/[...jellyfin]/+server.ts`, `src/lib/server/jellyfin/`,
`src/lib/utils/jellyfin-ids.ts`), not in the backend. It used to live in the
Python backend as a reverse proxy in front of this app's own pages; every bug
that produced (SvelteKit's CSRF check pinning a fixed `ORIGIN`, a login
response's three `Set-Cookie` headers collapsing into one malformed value
going through a hand-rolled proxy) came from bridging two independently
configured origins by hand. Moving the whole protocol here — where the real
pages and the Jellyfin surface are naturally the same origin — removed the
bridge instead of patching it again. See `riven-tpdb`'s `AGENTS.md` for that
history if it's ever relevant again.

- **Config is env-only** (`lib/server/jellyfin/config.ts`): `JELLYFIN_ENABLED`,
  `JELLYFIN_SERVER_NAME`, `JELLYFIN_USERNAME`. No settings-form entry exists
  for this — restart to change one. Password is always `BACKEND_API_KEY`; there
  is deliberately no second credential store.
- **The client split that matters is WebView shell vs native**, not official
  vs third-party. Jellyfin for Android (mobile, official) and the LG webOS app
  are WebView shells with no UI of their own: they validate the server, then
  load one from it. Jellyfin for Android **TV**, Swiftfin, and Findroid build
  their own UI from the API and need nothing this file serves at `/`.
- **Case-insensitive routing is required.** Jellyfin's own server is ASP.NET,
  whose routing is case-insensitive, and real clients rely on it (probing
  `/system/info/public`, not `/System/Info/Public`). The catch-all's `route()`
  helper compiles every path with the `i` flag for exactly this reason. Route
  order matters within `ROUTES`: `/Users/AuthenticateByName`, `/Users/Me`, and
  `/Users/Public` are tried before the `/Users/{userId}` pattern.
- **`bundle.ts` is ONE TEMPLATE LITERAL: no backticks inside it, comments
  included.** A backtick in a comment closes the string, and what follows is
  parsed as TypeScript -- which is a wall of unrelated syntax errors a long
  way from the line that caused them.
- **The connection trigger is a URL PATH match, not a real bundle.** Reading
  `jellyfin-android` (GPL) rather than guessing:
  `JellyfinWebViewClient.shouldInterceptRequest()` calls
  `onConnectedToWebapp()` the instant it sees a request whose path matches
  "main.\<anything\>.bundle.js" (`Constants.MAIN_BUNDLE_PATH_REGEX`) — the
  response body is never inspected. `BUNDLE_PATH` in
  `lib/server/jellyfin/bundle.ts` IS that path; renaming it breaks both
  WebView clients silently (a spinner, then a 10s timeout, no error). Every
  HTML page must reference it, which is what `injectJellyfinBundle` in
  `hooks.server.ts` does via `transformPageChunk`.
- **The native player reads its token from OUR OWN localStorage**:
  `jellyfin_credentials` → `Servers[0].{UserId,AccessToken}` — but it does
  NOT read it proactively. Confirmed by reading
  `JellyfinWebViewClient.shouldInterceptRequest()`: it imports the token
  into the app's native session (`mainViewModel.setupUser(...)`) only at the
  moment it intercepts a request whose path ends in
  `sessions/capabilities/full`, which is real jellyfin-web's own post-login
  startup call. Our page has no other reason to make that request, and
  without it every native API call goes out with the pre-login
  `MediaBrowser Client="...", Version="..."` header and NO `Token=` — a
  silent 401 storm with no visible error. `bundle.ts` therefore POSTs to
  that path itself once credentials exist. Do not remove that call.
- **TRAP, and it broke BOTH native players at once: never trust an existing
  `jellyfin_credentials`.** Behind jellyfin-client-multiplexer -- which is how
  the Jellyfin clients actually reach this app -- that key is ALREADY populated
  at this origin, with the multiplexer's own random per-boot `ACCESS_TOKEN`:
  it answers `/Users/AuthenticateByName` itself and its picker page seeds the
  result (`picker.ts`, `mux-token`). `ensureCredentials` preferred it, so the
  multiplexer's token went into the native session and every native call
  carried a token this app has never heard of. On-device (Jellyfin Android
  2.7.1, adb logcat):

            E/MediaSourceResolver: Failed to load media source 0000...035e
            InvalidStatusException: Invalid HTTP status in response: 401

    ExoPlayer and the external player failed identically because both resolve
    the media source through the same `ApiClient` before they diverge. The
    `/web/session-token` exchange is therefore UNCONDITIONAL; a stored
    credential is only a fallback for when there is no session to exchange.

- **The minted token is claimed with the multiplexer** (`POST
/__mux/claim-token`). The native player is a separate HTTP stack from the
  WebView, so its requests carry no `mux_device` cookie and the token is the
  only thing left to route them by -- and the multiplexer only learns tokens
  by watching AuthenticateByName responses, which this one never produces.
  Without it, routing falls through to "whichever app was last active".
- **The LG webOS client's handshake has TWO steps, and the second is
  `/web/manifest.json`.** From jellyfin-webos `frontend/js/index.js`: the
  success handler for `/System/Info/Public` immediately calls `getManifest()`,
  and a 404 there lands in `handleFailure` -- "Got HTTP error 404 from server,
  are you connecting to a Jellyfin Server?" -- with no further request ever
  made. `start_url` is resolved as `baseurl + "/web/" + start_url`, so
  `"index.html"` sends the client to `/web/index.html`, which redirects to the
  app. The Android client never asks for either, which is why only webOS
  failed and why this went unnoticed for so long.
- **`openUrl()` can never reach a media player on modern Android.** It fires
  `ACTION_VIEW` with no MIME type, and an http URI with no type is a WEB
  intent: only verified link handlers are candidates, so a media player is
  excluded from the chooser however the path ends -- a `.mp4` extension does
  not rescue it (tried; logcat showed Android resolving straight to Firefox
  with no `typ=`). The typed intent is the only route, and it is always
  available: `WebViewFragment.kt:188-191` registers all four bridges
  unconditionally and `ExternalPlayer.initPlayer()` has NO `isEnabled()` gate
  -- only `isEnabled()` reads the player preference. So
  `RivenNative.openInExternalPlayer()` works even when the client's default is
  the web player, which is the only time that button is on screen.
    - **This applies to a playlist too, and it was re-learned the hard way.**
      A multi-file release goes over as `/Videos/{id}/playlist.m3u`, and the
      first attempt handed that URL across by dropping the item id -- which put
      it straight back on `openUrl` and opened a browser. `.m3u` does not earn
      a place in the chooser any more than `.mp4` did. A direct-play grant may
      therefore stand for a PATH on this origin (`mintPathToken`), and
      `/Videos/{id}/stream` redirects to it, so the playlist travels the typed
      bridge like everything else.
    - **TRAP, and it is why the playlist hand-off had to be abandoned
      entirely: `audio/x-mpegurl` IS the HLS media type.** Minting one id for
      `playlist.m3u` fixed the chooser and broke the playback: ffmpeg,
      ExoPlayer and MX Player all route that content type to their HLS
      demuxer, which rejects a plain `#EXTM3U`/`#EXTINF` list outright because
      it carries none of the `#EXT-X-` tags HLS requires. Reported as "Drive"
      simply failing in MX Player while single files and scraped videos
      played. There is no media type that means "plain multi-entry playlist"
      and is not also claimed by an HLS parser, so no header fixes this.
      **A multi-file release is now handed over as ONE ID PER FILE**:
      `PlayOptions.ids` has always been a list on both bridges (`bundle.ts`'s
      `idList`), so the queue is the player's own and every entry is a plain
      video URL on the single-file path that has always worked. Nothing has to
      parse a playlist. The `.m3u` survives only where a playlist is genuinely
      the mechanism -- the desktop browser's downloaded one-entry file.
    - **The lesson about VERIFICATION, which is the reason this recurred
      three times.** Each attempt was verified server-side -- the id 302s, the
      entries carry their `part` -- and server-side was never where it failed.
      The bug was always in what the other application does with what it was
      handed, which a 200 cannot show. `src/lib/player/__tests__/external.test.ts`
      now pins the SHAPE of the hand-off (every file, as ids, on the typed
      bridge, no playlist URL to a native player) because that is the thing
      that kept regressing; the rest still needs a real device.
- **TRAP, cost the longest debugging cycle in this feature's history**:
  `toGuid()` silently mis-encodes a STRING id. The backend serialises
  `MediaItem.id` as a string (`"862"`), and `String.prototype.toString()`
  takes no radix argument and _ignores_ one, so `("862").toString(16)`
  returns `"862"` rather than `"35e"`. The decimal id then zero-pads into a
  perfectly valid-looking GUID that decodes as a completely different item
  (862 -> `...000862` -> 2146), and every request for it 404s with nothing
  in the error hinting at an encoding problem — it looks exactly like a
  stale client cache, which is what it was misdiagnosed as, twice.
  `toGuid` now coerces with `Number()` and throws on anything unusable;
  keep it that way, because TypeScript cannot enforce the declared `number`
  type across an HTTP boundary.
- **The OpenAPI spec is NOT the authority on required fields.** Its
  `required` arrays are almost entirely empty, so it will call a response
  valid that a real client rejects outright. jellyfin-android deserializes
  via jellyfin-sdk-kotlin, where a field is required iff its generated data
  class declares it _without a default_; a missing key throws
  `MissingFieldException` and aborts playback with no useful client-side
  error (the server sees a clean 200). `scripts/jellyfin-required-fields.py`
  reads those generated models and diffs them against live responses —
  run it after changing any DTO shape instead of discovering fields one at
  a time from device logcat, which is how `MediaSourceInfo`,
  `UserConfiguration` and `UserPolicy` were each found the hard way.
- **Debugging the native client: `adb logcat` is the only real signal.**
  The failures above are invisible server-side (200s all round) and
  invisible in `chrome://inspect` (that shows only the WebView's JS
  console, not native Kotlin). Filter on
  `MediaSourceResolver|PlayerViewModel|ExoPlayer|riven-native`.
- **`window.NativePlayer.loadPlayer()` takes item IDs, not URLs.** ExoPlayer
  resolves the stream itself via `/Items/{id}/PlaybackInfo` and
  `/Videos/{id}/stream`. `video-player.svelte` checks
  `window.RivenNative?.available()` at the top of its `onMount` and, when
  true, hands off to the native player instead of setting up the in-page
  `<video>` element at all — ExoPlayer takes over as a native overlay outside
  this component's DOM. **The overlay must never open in the first place**:
  `player.svelte.ts`'s `open()`/`openDirect()` now check
  `window.RivenNative?.available()` themselves and hand off directly,
  without ever setting `player.current` — the popup used to still mount
  with an empty `<video>` (no src, showing a bare play button) underneath
  the native player, and its `touch-action:none` seek/zoom stage ate the OS
  edge-swipe-back gesture for a player the user couldn't see. A direct-site
  video plays through a bare native `<video>` +
  `webkitEnterFullscreen()`/`requestFullscreen()` in that same code path,
  bypassing the custom overlay entirely so the OS back gesture still works.
  (It no longer lacks an id — see the direct-video bullet below — but this
  in-page path is still what runs when no native player is selected.)
- **A direct-site video HAS an id now — that is what makes external players
  work.** Previously it had none, so "open in external player" fell back to
  `NativeInterface.openUrl()`, which reaches Android as
  `Intent(ACTION_VIEW, uri)` with **no MIME type set**. Android then resolves
  an http URL by scheme alone and a browser always wins, so the media-player
  chooser was never offered — reported as "it opens the video in the browser
  and skips the player selection dialog". Reading `ExternalPlayer.kt`, the
  bridge that builds the intent with `setDataAndType(uri, "video/*")` — the
  thing that makes the chooser appear — is `initPlayer()`, and it takes
  **item ids**; there is no entry point on it that accepts a raw URL. So the
  fix is an id, not a better URL. `toDirectGuid()` mints one from the
  direct-play token, and the Jellyfin surface answers for it at
  `/Items/{id}`, `/Items/{id}/PlaybackInfo` and `/Videos/{id}/stream`. That
  last one matters: both native players **build the stream URL themselves**
  via `videosApi.getVideoStreamUrl()` rather than using anything the
  MediaSource carried, so answering only PlaybackInfo is not enough. The same
  change is what makes the in-app ExoPlayer work for direct videos at all.
- **`fromGuid()` must reject EVERY reserved prefix, not just one.** It checked
  only `SYNTHETIC_PREFIX`, so any second namespace fell through to
  `parseInt(hex, 16)` and decoded as an enormous but perfectly finite number —
  a valid-looking MediaItem id for a row that cannot exist, which 404s with
  nothing pointing at the encoding as the cause. Direct-play tokens are 24 hex
  chars precisely because the token **is** the id: 8 for the prefix, 24 left.
- **Behind the multiplexer, the WebView and the video fetcher are different
  HTTP clients.** ExoPlayer and the external-player handoff run in Kotlin,
  outside the WebView, with their own HTTP client and **no cookie jar**. Any
  proxy that routes on a browser cookie will 404 every `PlaybackInfo` and
  every stream request while the UI itself works perfectly — which is exactly
  how it presented. They do carry the Jellyfin access token, so that is the
  only usable routing key for them. Fixed in `jellyfin-client-multiplexer`,
  not here, but worth knowing before debugging playback that works direct and
  fails proxied.
- **Video delivery is a thin proxy, not a reimplementation.** `/Videos/{id}/stream`,
  `/Videos/{id}/main.m3u8`, and the HLS segment routes call the backend's
  existing `/api/v1/stream/file|playback_info|hls/...` endpoints directly —
  the same ones the browser player already uses. Range handling, debrid link
  resolution, and HLS transcode sessions only exist in Python; reimplementing
  them in Node would be a much larger, separate project. Accepted
  simplification: `PlaybackInfo` here uses the backend's fixed
  browser-capability probe rather than negotiating against the client's own
  `DeviceProfile` (which the old backend implementation did) — a real
  regression against a genuinely capable native client, traded for not
  reimplementing that negotiation logic in TypeScript. Revisit if a native
  client turns out to need it.
- **TRAP, cost a real debugging cycle**: `Response.redirect(url, 302)`
  returns a Response whose `Headers` object has `guard: "immutable"`.
  SvelteKit's own hook chain tries to `headers.append()` a `Set-Cookie` onto
  _every_ outgoing response (this app sets a `tvdb_cookie` on demand in
  `hooks.server.ts`), and appending to an immutable Headers object throws
  `TypeError: immutable`, turning any such redirect into a bare 500 with no
  useful message client-side. Found by an actual end-to-end test (real
  Postgres + built backend + built frontend, not just `svelte-check`) hitting
  `Items/{id}/Images/{type}`, which redirects to the poster CDN URL. Fix used
  throughout this router: `new Response(null, { status: 302, headers: {
location: url } })` — a plain object literal headers argument produces a
  normal, mutable Headers object. Never use the `Response.redirect()` /
  `Response.json()` static helpers anywhere a cookie-setting hook might also
  touch the response.
- Discovery (UDP 7359) was **not** ported here either. It never worked on the
  production deployment regardless of which process ran it — the container is
  bridge-networked, so LAN broadcast can't reach it, and `network_mode: host`
  would collide with the real Jellyfin already on 7359/8096 on that host.
  Clients must be added by address.

## Explore: one section, three tabs (and `/search` is the old `/explore`)

Recommendations, the AVN corpus and the Adult Empire brochure used to be three
separate navbar entries, which read as three unrelated features. They are three
sources of the same answer, so they now live under one entry:

- `/explore` — the ranked rails (`/api/v1/explore/rows` on the backend)
- `/explore/awards` — was `/avn`
- `/explore/brochure`, `/explore/brochure/[id]` — was `/brochure`

The tab strip is in `explore/+layout.svelte`, not in the pages, so it does not
shift by a pixel between tabs — a strip that moves makes tabbed navigation feel
like a page reload. The pages under it drop the `pt-32` they used to carry for
the fixed mobile header; the layout provides that clearance now, and leaving
both doubles it.

**The search page moved to `/search`.** The old `/explore` was the search and
discovery surface, and the header/mobile search boxes navigate to it by literal
path — `header.svelte` and `mobile-nav.svelte` both hardcode it, and both need
changing together if it moves again.

`/avn`, `/brochure` and `/brochure/[id]` survive as 308 redirects rather than
being deleted: bookmarks, the Jellyfin shell's saved links and anything the
multiplexer injected still point at them, and a 404 reads as the feature having
been removed.

`sidebar.svelte`'s active state is a **prefix** test, not equality. With exact
matching, opening any Explore tab left the entire nav unhighlighted — which
looks like having navigated out of the section you are plainly still in. `/` is
special-cased because every path starts with it.

Rail data is `lib/recommendations.ts`, hand-maintained against
`routers/secure/explore.py` for the same reason as `collections.ts`:
`providers/riven.ts` is generated from an OpenAPI spec that needs a running
backend.

### AVN award winners rail

- Explore rail key `avn-categories` (in `EXPLORE_STATIC_RAILS`; a new rail
  switches itself on for arranged layouts). Ten broad award groups from the
  backend's `/collections/avn/categories`, story first. A card opens
  `/explore/awards/category/[key]`: every winner in the group, split by year,
  newest first, each card naming the exact award it won.
- An empty list means AVN is off or unsynced; the rail then points at the
  awards tab, which is where it is switched on.

### Wide art, billing order, IMDb rating

- From the backend's title extras (`$lib/title-extras`, TMDB + IMDb's own
  dataset; see the backend AGENTS.md). Wide images are always drawn through
  `/art/wide?u=` (1280px WebP from the backend's cache), never hot-linked.
- Title page: `castOrder(record, extras.cast_order)` -- TMDB billing wins,
  the inferred order fills the rest. A real 16:9 banner when there is one;
  TPDB's movie `background` is the tall box cover and stays a 30% wash.
  IMDb badge links out. Extras are awaited with a 3s cap (`getTitleExtras`);
  library titles are pre-computed, so it is a cache read.
- Player: fetches `/art/wide/item/{id}` itself (it holds only an item id,
  whichever page opened it) and swaps it in as the `<video>` poster ONLY
  after it loads -- a 404 must never blank the cover already showing.
- Home hero: `withWideArt` uses the CACHE-ONLY batch, so the hero never waits
  on TMDB; misses are worked out in the background for the next visit. The
  hero accepts `/art/` paths in `backdrop_path` (anything else not starting
  with http is treated as a TMDB path).

## Cards: the title sits below the poster

Every grid and carousel renders through `list-item` -> `media/portrait-card`,
so the home page, library, search, the trending lists and the TPDB detail rows
all change together. The title used to be printed over the bottom of the
artwork behind a `from-black/90` gradient; it is now below it, which is what
made room for a second metadata line at all.

- **TRAP: a caller's `class` lands on the outer column, not the poster.** The
  library grid passed `aspect-[2/3]`, which used to shape the poster and now
  shapes poster-plus-text -- squashing every image to fit the title in. Pass
  width classes only.
- `showContent={false}` still gives the bare artwork; the detail pages rely on
  that and are unaffected.

### Ratings render through one component

`media/rating-badge.svelte`, everywhere -- cards, the AVN grid, collection
rows, the Explore rails, the home hero. It renders **nothing** for a missing
rating _and for zero_, because "no rating" arrives in two shapes:

- TPDB writes a literal 0 on every record; it has no ranking at all.
- Adult Empire omits the field for a title nobody reviewed.

Never test `rating != null` at a call site. The TPDB feeds genuinely have no
ratings and say so by omission rather than by drawing an empty star bar.

## Explore rails carry their own controls

`rail-controls.svelte` + `explore/rail/+server.ts`. Changing a rail's star
floor or sort re-asks the catalogue for that one rail rather than filtering
what is on screen -- see the backend notes for why those differ. It is an
endpoint and not a form action because a form action re-runs the page load,
which would re-rank every other row to change one of them.

A failed re-rank keeps the items already ranked and says so. A row that
emptied itself on a network error reads as "nothing matches", which is a claim
about the catalogue rather than about the network.

## The home hero is the Explore "for you" rail

Not a separate ranking -- the same rail, so the two surfaces cannot disagree.
The TPDB feeds remain the fallback for a deployment whose corpora have never
synced. Two things the hero had to learn, both because a ranked catalogue
entry is not a TMDB record:

- **It has cover art and no banner.** The poster fills the frame blurred and
  the cover is shown sharp beside the text; cropping 2:3 into 16:9 throws away
  most of the image.
- **It is addressed by entry id.** The hero's link assumed a TPDB uuid, which
  404s on exactly the titles that are not in the library yet -- which is every
  title the engine recommends. Items carry their own `href`.

## Handing a video to another application

One path, in `$lib/player/external`, used by both callers: the overlay's
"open in external player" button and the store, which takes over when the
client's DEFAULT player is an external app. They had separate copies and the
store's was the old one.

- **By ID, never by URL.** `openExternal(url)` fires `ACTION_VIEW` with no
  MIME type, and on modern Android an http URI with no type is a WEB intent:
  media players are not candidates at all and the default browser opens the
  video with no chooser. `ExternalPlayer.initPlayer()` sets
  `setDataAndType(uri, "video/*")` and takes a Jellyfin id -- which is why
  scraped videos and multi-file playlists get ids minted for them
  (`direct-tokens.ts`). The URL form is the last resort, for a shell with
  `openUrl` and no player bridge.
- **A site key does not identify a video on its own any more.** Two add-ons
  serve scraped sites and each answers only for its own, so the owning add-on
  is recorded on the grant at mint time and `/direct-play` asks that one.
  Getting it wrong is a 404 that looks exactly like an expired link.
- **The add-on never sends its own key.** `hostBridge(key)` in
  `$lib/addon-host` fills it in from the mount point, so an add-on cannot
  forget to. A page add-on and a slot add-on get the same bridge -- they did
  not, and OnlyFans (a page) consequently rendered a bare `<video>` of its
  own with no hand-off, no bookmarking and no resume.

### From a plain browser

Everything above needs `window.RivenNative`, which exists only inside the
Android shell. In Firefox on Android, Safari or any desktop browser it is
undefined, so the chain used to end at "No app available to open this video"
-- and the button was hidden outright, because it was gated on that bridge.

A browser cannot launch another application directly, and what it _can_ do
differs per platform, so `browserOptions()` has one strategy each. Do not try
to unify them; there is no shared mechanism.

- **Android -- `intent://`.** The only way a page can set a MIME TYPE, which
  is exactly the difference the native bridge turns on. Both Chrome and
  Firefox honour it, and it carries `S.browser_fallback_url` so an unhandled
  intent returns to the page. `;` and `#` in the URL are percent-encoded:
  they are the Intent syntax's own separators, and one of them would truncate
  the intent. No menu of ours here -- Android shows the real chooser.
- **iOS -- a specific player's scheme** (VLC, Infuse, Outplayer). No chooser
  exists and installed apps cannot be enumerated, so picking an absent one
  does nothing. "Copy link" is always in the list for that reason.
- **Desktop -- a downloaded one-entry `.m3u`.** No desktop player registers a
  scheme a page can rely on, but Windows, macOS and Linux all open a playlist
  in the default media player. Both `external_url` endpoints return `m3uUrl`,
  and `/direct-play/{token}/{name}.m3u` is served from the same grant as the
  video -- same authorisation, same expiry.

### A scraped source may be a PLAYLIST, and nothing declares it reliably

hornysimp's videos are signed HLS masters -- the scraper says so
(`mime_type="application/vnd.apple.mpegurl"`, verified against the CDN) and
the add-on proxy forwards the content type verbatim. But the type only
reaches the player if the add-on's own page passed it to
`player.openDirect`, and an add-on that does not gets the store's
`video/mp4` default. The playlist then went to a bare `<video>`, which no
Chromium decodes, and the player died with "This browser cannot play this
video" -- reported as a format error on one scraped video while others
played.

Declaring it in each add-on would fix one site and leave the next one to
rediscover this, so **the source is asked instead of whoever described it**:

- `sourceIsHls()` in `video-player.svelte` range-fetches the first kilobyte
  and checks the content type and for a leading `#EXTM3U`. It runs only on a
  decode failure, so the mp4 path pays nothing, and only once per source.
- `playDirectNative()` (the bare fullscreen `<video>` inside the WebView,
  used when the client's default is the web player) has nothing to escalate
  to, so an undecodable source there hands back to the overlay, which
  carries hls.js. A declared playlist skips that path outright.

**`navigator.clipboard` is undefined on this deployment.** It requires a
secure context and the server is reached over plain http on the LAN, so the
copy path needs the deprecated selection/`execCommand` form. Optional
chaining there is worse than nothing: it copies silently nothing and still
reports success.

## An add-on's stylesheet loses to our own CSS reset

`postcss.config.js` downlevels this app's Tailwind v4 output for LG webOS,
targeting `chrome >= 94` — below the 99 that `@layer` needs. postcss-preset-env
does not drop the layers, it emulates their ordering with **specificity**,
rewriting every rule in `@layer base` behind four `:not(#\#)` compounds.
`:not()` takes the specificity of its argument and `#\#` is an id, so the whole
of Tailwind's preflight — subject `*` — lands at **(4,0,0)**.

Add-on stylesheets are plain, class-level CSS served verbatim out of the
add-on's own folder (`/api/v1/x/<key>/ui/addon.css`, linked from
`routes/(protected)/x/[addon]/[...rest]/+page.svelte`). Every one of their
rules loses to that reset on every property the reset sets — padding, margin,
border, a button's background, a heading's font-size — while colours,
`border-radius` and anything else preflight does not touch still apply.

**So the symptom is not a blank page, it is a half-styled one**, and it reads
exactly like a stylesheet that failed to load. The OnlyFans add-on's performer
page was reported as "picture and text overlapping" while its CSS was being
served `200` and parsed into 64 rules. Before blaming delivery, check a
computed value: `getComputedStyle(document.querySelector(".ofx")).padding`
returning `0px` against a rule that sets it is this bug and nothing else.

**Do not fix it here.** Neither end of the obvious fix works:

- Raising the PostCSS target un-downlevels the layers and returns webOS 23 to a
  completely unstyled app, which is the failure `postcss.config.js` exists to
  prevent.
- Loading the add-on's stylesheet later, or in a layer, changes nothing —
  specificity beats order, and the preflight is no longer really layered.

The fix belongs in each add-on's build, which prefixes its own rules with the
same construct to reach (4,n,m). Both shipped add-ons carry it as
`ui/postcss.config.js`; copy that file into any new one. It is a build step,
not a convention to remember while authoring.

## Settings is a hub: the dashboard and the profile are tabs on it

`/dashboard` and `/auth` are not pages any more. Both are tabs on `/settings`
and both paths `308` to `/settings?tab=dashboard` / `?tab=profile`, which is
why the old routes still have a `+page.svelte`: SvelteKit will not register a
route without one, and those two files are comments and nothing else.

The pieces, and why they are where they are:

- **`$lib/server/dashboard.ts`** and **`$lib/server/profile.ts`** hold the two
  loaders, and the second also holds the profile's four form actions. They
  are modules rather than inlined into the settings loader because neither has
  anything to do with the backend settings form they now share a page with.
- **`$lib/components/settings/{dashboard,profile}-panel.svelte`** hold the
  markup. A component under `$lib` cannot read a route's generated `./$types`,
  so `$lib/dashboard.ts` states the dashboard's data shape for both sides.
- **The settings form action is NAMED (`?/settings`), not the default one, and
  that is forced.** SvelteKit refuses a route that mixes a default action with
  named ones, and the profile's four are named because its forms post with a
  relative `action="?/passwordChange"`. The name is set in the `<Form
attributes>` of `settings/+page.svelte`: the sjsf request task reads the
  action off the `<form>` element, so that is the only place it can go.
- **The two panels render OUTSIDE the settings `<Form>`, and are unmounted
  when closed.** Outside, because the profile renders `<form>` elements of its
  own and a browser drops a nested one. Unmounted, unlike the generated form's
  own panels — those must stay in the DOM because their fields are part of the
  submitted payload, and these two have nothing to submit.

## Hiding sidebar entries

A per-user frontend preference: `nav_prefs` in the frontend DB, read by
`(protected)/+layout.server.ts` and written through `/api/nav`. The control is
`$lib/components/settings/sidebar-visibility.svelte`, on the General tab
beside the app PIN, for the same reason that one is there — it is this app's
own fact, not something in the backend's settings schema.

- **The HIDDEN set is stored, never the visible one.** Otherwise every entry
  added by an update — a new page, a newly installed add-on — is invisible to
  exactly the people who have arranged their sidebar, and looks like the
  update not having landed. Same rule `$lib/rails.ts` follows for rows.
- **Home and Settings cannot be hidden, and the SERVER enforces it**
  (`setHiddenNav` strips them). Settings is the only route back to the control
  that edits this list, so one malformed POST could otherwise leave the
  sidebar with no way to repair itself.
- **It is loaded server-side, not fetched by the sidebar.** A hidden entry
  that renders and then disappears a frame later is what a client-fetched
  preference looks like on a slow first paint.
- A key nothing offers today is kept rather than pruned, so an add-on switched
  off for an afternoon does not come back with its entry silently re-shown.

## Never put a CSS transform on an element containing the `<video>`

The overlay player's zoom is a transform on a wrapper around the video. It used
to be written unconditionally -- at rest it still emitted
`translate(0px, 0px) scale(1)`, which is _not_ the same as `none`.

Any transform promotes that wrapper to its own compositing layer, and the
`<video>` inside it leaves the hardware video plane. It never came back,
because the wrapper carried a transform for the whole session whether or not
anyone ever zoomed.

`riven-tv` found the severe version of this on a television, and says so in
`src/html.ts` ("Never the video"): there the picture becomes a **black box with
sound**, so it is impossible to miss. Android fails softly instead, which is
why this survived here for so long. The picture plays, but as a composited
texture:

- the phone's own video post-processing no longer touches it, so it looks
  washed out next to a player that draws to a SurfaceView (MX Player, VLC);
- the frame is scaled through the page's backing store instead of being
  presented at its own resolution by the display controller, so a 4K stream
  also looks softer.

Reported from an Android phone, 2026-09-20: the same file looked "beautiful"
in MX Player and "washed out and lower quality" in the web player. Nothing in
the server explained it -- `playback_info` says `mode: direct` for these files,
so the browser and MX Player receive byte-identical H.264.

The fix is to emit `transform: none` whenever the picture is unzoomed. Note the
160ms delay before swapping back: a transition **to** `none` does not animate,
so easing out of a zoom would otherwise jump.

The same rule applies to `filter`, `backdrop-filter`, `opacity` below 1 and
`mix-blend-mode` on any ancestor of the video. None of them are worth a
measurably worse picture.

## Search answers with three kinds of thing, in three rows

Titles, **studios** and **OnlyFans accounts**. The box was asked for all three
and answered with only the first.

**The bug that made search look broken.** `searchHref` built
`/details/tpdb/{movie|tv}/{id}` for EVERY result, including TPDB performers
and "sites". Clicking a studio therefore opened a title page with a site's
uuid and answered **404 "Title not found on TPDB"**.

**TPDB sites and studio pages are different id spaces.** `/studios/[id]` is
keyed by Adult Empire's id; a TPDB site carries its own numeric id and a uuid,
and neither rewrites into the other. So the Studios row is sourced from the
studio DIRECTORY (`/api/v1/studios?search=`) -- the thing that actually has a
page -- and NOT from TPDB's site search. A TPDB site in the titles list now
falls back to the library's `site=` facet, and a performer to `performer=`,
because neither has a page in this app.

**The rows render above the titles and outside the results branch**, because
they must show when no title matched. Searching a studio whose films are not
in the catalogue used to say "No results found" with the studio page one click
away; that state now says "No titles matched".

`$lib/entity-search.ts` is hand-maintained for the same reason as
`studios.ts` -- `providers/riven.ts` is generated from the backend's OpenAPI
spec, and the OnlyFans half is an ADD-ON's route, so it is never in that spec
at all. It is streamed rather than awaited (the client store fetches titles
independently and must not wait behind a server round-trip) and uses
`allSettled`, because a missing add-on and an unsynced studio directory are
both normal states rather than errors.

Matching is fuzzy on the backend, so nothing here second-guesses spelling:
"brazers" finds Brazzers and "evilangel" finds Evil Angel.

## `/api/search` is public on purpose (federated search)

`GET /api/search?q=&limit=` answers the multiplexer's federated search with
`{ results: [{ title, path, kind?, year?, subtitle?, poster? }] }` — the same
contract riven-tv serves.

**It lives in `src/routes/api/`, NOT under `(protected)`, and that is the
whole point.** The caller has no viewer: the multiplexer's own process asks on
behalf of somebody who spoke at a television in front of a different app, and
holds no cookie for anyone. A protected route asked that way does **not**
answer 401 — it answers with the SIGN-IN PAGE and a **200**, which is exactly
the shape of failure that gets mistaken for an empty library. Measured; it is
why riven-tv's federated search goes to the backend directly instead.

So it uses the server's own backend key and is readable by anything that can
reach this port — the LAN here. Same bargain riven-tv's `/api/search` already
makes, and neither returns anything a viewer could not see by opening the app.

**Paths are bare and app-relative** (`/details/media/...`, `/studios/...`,
`/x/onlyfans/...`), with no session and no origin: the multiplexer rewrites
them to `/app/riven/...`. An absolute URL here sends the viewer out of its
shell.

It returns the same three kinds as the app's own search, so a voice search
from a television and a search typed into the app do not disagree about what
exists.

**The multiplexer must be told.** Search is opt-in per app via `searchPath` in
its `apps.json`; without that entry the mux answers _"No app behind this
server offers search yet"_ — and since search is scoped to the app you are
standing in, that is what searching from inside Riven TPDB showed. Adding the
route is only half the fix.

## A multi-file release is ONE timeline: positions are seconds of the whole title

A scene compilation ("Drive", item 869) is one torrent of five files, played
through `?part=N`. The player used to give each file its own clock, which
broke three things at once: the resume store holds ONE position per item, so
every file it mounted seeked to the same stored second; `decideProgress`
marks "watched" at 90% of the reported duration, so finishing FILE 1 marked
the whole title watched; and riven-tv, which reads the same store, could not
tell which file a position was in.

- **Every position is a second of the WHOLE title.** `$lib/utils/parts`
  (`locate`, `partStarts`, `totalDuration`) is the rule, with
  `__tests__/parts.test.ts`. riven-tv's player script carries the same
  `locate`; change both or neither.
- **`/api/stream/[id]/parts` fills in durations.** The backend lists files
  without probing; for a multi-file title this route probes each unknown
  length via `playback_info?part=N` in parallel (~1 s cold, cached 10 min)
  and adds `total_size` / `total_duration`. `total_duration` is null unless
  every length is known -- then the player stays file-by-file, because a
  timeline with a hole in it misplaces every later second.
- **The overlay owns the timeline** (`overlay-player.svelte`): `seekTo()` is
  the only place that knows which file a second is in; crossing a boundary
  remounts `VideoPlayer` on that file, already pointed at the right second.
  A scrub drag across files commits on release, not per pointer move. It
  waits for the file list and stored position before mounting, so a resume
  into file 4 never starts file 1. 30 s before a file ends it warms the next
  one's `playback_info` and `/direct`.
- **`VideoPlayer` reports `offset + currentTime` against `total`** and takes
  `startAt` (seconds into ITS file) from the overlay. Both read once at
  mount: the teardown report must describe the file that was playing, not
  the one replacing it. A single file passes neither and behaves as before.
- **Detail pages** use `title-playback.svelte` (`show="actions" | "summary" |
"files"`): Resume "1:23:20 · file 3" / Start over, the release's totals,
  and every file with its length and size, each row playing from its start.
  `player.open(id, title, poster, startAt)` takes a whole-title second.

## Title page: studio link and cast pictures

- The site name on `/details/tpdb/...` links to `/studios/{id}` via the
  backend's `/studios/lookup` (site, then parent, then network); with no match
  it opens `/studios?q=<name>`, which pre-fills the directory search.
- Cast pictures load from `/performers/photo?u=<TPDB url>`, a thin proxy to
  the backend's `/tpdb/performer-image`. The BACKEND downscales (ffmpeg, 200px
  wide WebP, ~5-8 KB) and stores them inside its TPDB cache, so they count
  against the one TPDB cache size limit. Do not move the cache back here: the
  frontend's volume is a different disk and could never share that budget.
- The cast is its own section just above "Related on TPDB", one row until
  "Show all N" (the row is as many 96px cards as the width fits; 6 before the
  width is measured). Order comes from `$lib/cast-order`: NO source has a
  billing order -- TPDB is women A-Z then men A-Z, Adult Empire's "Starring"
  is alphabetical -- so importance is inferred from the record: named in the
  title, named in the description (full or unique first name; a director's
  "directed by" mention does not count), scenes appeared in, then women
  first, then TPDB rating. Gets After Dark (Tori Black) and Drive (Maitland
  Ward) right.
- Source order is `image`, `parent.image`, `face`, `parent.face`. TPDB's
  `face` is NOT a face -- it is a square "smart" crop, often a torso. And a
  scene's performer is the site's copy, 62% without a picture of its own.

## The Mux Shell Android app (`mux-shell-android`)

A lean Android WebView app around the multiplexer, with its own player and
downloader. The page side is `$lib/native-shell.ts`; the server side is
`$lib/server/native-shell.ts` plus `/api/native/{play,download}/...` and
`/api/native/progress`. The contract is that repo's `Models.kt`, and
`src/lib/__tests__/native-shell.test.ts` pins the shape this side sends.

- **Inside the shell, `player.open`/`openDirect` hand over to it first** and
  fall back to the overlay if the hand-off fails. `restore()` never reopens
  the overlay there.
- **Library files go over as the Jellyfin surface's STATIC stream with a
  play-session token.** That means the original bytes and no transcode,
  because ExoPlayer plays what a browser can't. The Jellyfin surface switched
  off means no token route, so the endpoints answer 409 and the overlay takes
  over.
- **Scraped videos are played with the add-on's own `src`.** The shell's
  player shares the WebView's cookies, so the page's URL works there and the
  declared type travels with it.
- **Downloads are queued with a RESOLVE URL**, which the shell calls when the
  transfer starts and again on every resume. A playlist (HLS) source answers
  422 instead of being saved as a text file of expiring segment URLs.
- **Every PlayRequest carries its own download descriptor**, so the shell's
  player offers "Download" for any add-on's video without the add-on doing
  anything. `hostBridge` also exposes `download`/`canDownload` for an add-on
  that wants its own button.
- **URLs are app-relative.** The shell prefixes `/app/<slug>`. Its background
  requests carry `X-Mux-Client`, which the multiplexer uses to avoid treating
  them as an app switch.

### Direct routes for the Mux Shell (skipping the home connection)

`/api/native/play/media/[id]` asks the backend's `/stream/direct` for every
part and offers them as `routes: [{id:"direct"}]` only if ALL parts have a
direct URL. Otherwise it sends `directUnavailable` with the backend's reason,
which is usually "disabled in settings": `stream.direct_debrid_handoff` is off
by default because the URL carries the debrid account key. An add-on can offer
a portable origin URL through `hostBridge.play({..., direct})`. No add-on does
yet, so scraped videos stay on the server route (and its VPN).

Scraped videos (tube sites, OnlyFans) can go direct too. `shellPlayDirect`
sends `directResolve: /api/native/direct-source?...`, which the shell asks
only when it's about to play direct. That route calls the add-on's
`/app_source`, which returns the origin URL plus its headers and whether it
skips the VPN. It needs add-on builds that include `/app_source`; an older
add-on answers 404, which reads as "update the add-on".

## Device downloads (Mux Shell)

KEEP THIS IN THE ANDROID APP (owner's instruction). The app lists downloads,
draws the poster badges onto our pages, fetches direct from TorBox or a web
source using the play and direct-source endpoints, and plays local copies.
This side only: shows Download / Downloaded on the title page, asks
`playLocal` before preparing a stream, and has a stub `/downloads` that opens
the app's screen. Do not add download UI or badges here.
- **Never derive the app's mount from `location`**: over the Internet address
  the multiplexer serves bare paths. `+layout.server.ts` passes `x-mux-base`,
  and `mountRequest` prefixes every URL handed to the app.

## Deleting titles

`media/riven/item-delete.svelte` is the one delete control (title pages and
the library's selection bar), so the confirmation says the same everywhere.
The library has an explicit **Select** mode: tick boxes that show only on hover
do not exist on a phone. The backend's `/items/remove` also takes the title
out of the redownload queue and cancels its unfinished TorBox downloads.
- **Offline details:** `/api/native/meta/{media/[id],creator/[handle]}` answer
  the app's `Details` shape (`$lib/server/native-meta.ts`). Cast is NAMES
  ONLY, by the owner's instruction. OnlyFans downloads carry the creator's
  handle (from `/x/onlyfans/{handle}`); web links use the Library section.
- **The app's bottom bar and lock:** the app has its own Apps / Downloads /
  Settings bar, so the sidebar's Downloads entry shows only in older builds
  (`shellHasBar`). `/api/lock/offline` gives the app's own HTTP client the PIN
  hash and idle time, so the app locks this app's downloads with the same code
  with no server in reach. The lockscreen rule above still holds: it is not an
  auth boundary.
