/**
 * The Mux Shell Android app (`mux-shell-android`), seen from the page.
 *
 * `window.MuxNative` exists only inside that app, and only on the
 * multiplexer's origin. Everything here is a no-op returning false anywhere
 * else, so callers can try it first and fall through to what they did before.
 *
 * URLs handed over are app-relative; the shell prefixes `/app/<slug>` and
 * shares the WebView's cookies with its player and downloader, so nothing
 * here has to know it is behind the multiplexer.
 */

const MANIFEST = {
    app: "",
    name: "Riven TPDB",
    color: "#f59e0b",
    sections: [
        // Library titles and web links together.
        { id: "library", label: "Library", sort: "title" },
        { id: "onlyfans", label: "OnlyFans", groupBy: "meta.performer", sort: "downloadedAt" }
    ],
    actions: [
        { id: "resume", label: "Resume", builtin: "resume" },
        { id: "play", label: "Play from the start", builtin: "play" },
        { id: "external", label: "Open in another player…", builtin: "external" },
        { id: "page", label: "Open its page", builtin: "openUrl", url: "{page}", online: true },
        { id: "redownload", label: "Download again", builtin: "redownload", online: true },
        { id: "delete", label: "Delete from phone", builtin: "delete", confirm: true }
    ],
    progress: "/api/native/progress"
};

/**
 * Where the multiplexer mounts this app ("/app/riven"), or "" without one.
 *
 * THE PAGE'S OWN PATH DOES NOT SAY. Over the Internet address the
 * multiplexer serves the active app at bare paths (/details/...), so reading
 * the name from `location` gave nothing -- and then downloads, the player and
 * progress followed whichever app was in front. The server is told, in the
 * `x-mux-base` request header, and the layout passes it here.
 */
let muxBase = "";

export function setShellBase(base: string | null | undefined): void {
    muxBase = base && /^\/app\/[\w-]+$/.test(base) ? base : "";
}

/** An app path as the shell must call it: through this app's own mount. */
export function mounted(url: string | null | undefined): string | null {
    if (!url) return null;
    if (!muxBase || !url.startsWith("/") || url.startsWith("//") || url.startsWith("/app/")) return url;
    return muxBase + url;
}

/** Every URL in a play or download request, made absolute to this app. */
export function mountRequest<T>(request: T): T {
    const r = { ...(request as Record<string, any>) };
    for (const key of ["poster", "progressUrl", "statusUrl", "directResolve", "resolve"]) {
        if (r[key]) r[key] = mounted(r[key]);
    }
    const part = (p: any) => ({ ...p, url: mounted(p.url) });
    if (r.parts) r.parts = r.parts.map(part);
    if (r.subtitles) r.subtitles = r.subtitles.map(part);
    if (r.routes) r.routes = r.routes.map((route: any) => ({ ...route, parts: route.parts.map(part) }));
    if (r.download) r.download = mountRequest(r.download);
    return r as T;
}

export function muxNative() {
    if (typeof window === "undefined") return null;
    const bridge = window.MuxNative;
    try {
        return bridge && bridge.version() > 0 ? bridge : null;
    } catch {
        return null;
    }
}

/** The shell is here and its default player is not "the app's own web player". */
export function shellPlays(): boolean {
    const bridge = muxNative();
    if (!bridge) return false;
    try {
        return bridge.defaultPlayer() !== "web";
    } catch {
        return false;
    }
}

/** The app has its own bottom bar, with Downloads on it: pages need no link there. */
export function shellHasBar(): boolean {
    try {
        return muxNative()?.capabilities?.().includes("bottombar") ?? false;
    } catch {
        return false;
    }
}

export function canDownload(): boolean {
    return !!muxNative();
}

/** Called once per page load by the protected layout; the shell caches it for offline. */
export function registerWithShell(): void {
    const bridge = muxNative();
    if (!bridge) return;
    try {
        // The app's slug is filled in by the shell from the page's path.
        bridge.registerApp(JSON.stringify({ ...MANIFEST, app: slug(), progress: mounted(MANIFEST.progress) }));
    } catch {
        /* an older shell: nothing to register with */
    }
}

function showPlaybackError(title: string, message: string): void {
    const bridge = muxNative();
    try {
        if (bridge?.alert) bridge.alert(title, message);
        else bridge?.notify?.(message);
    } catch {
        /* nothing to show it with */
    }
}

/** One hand-off at a time: a second tap while the first is preparing is ignored. */
let preparing = false;

/** Play a library title in the shell's player. False if it could not be handed over. */
export async function shellPlayLibrary(
    itemId: number,
    title: string,
    poster?: string | null,
    startAt?: number
): Promise<boolean> {
    const bridge = muxNative();
    if (!bridge) return false;

    // A copy on this phone wins, and needs nothing prepared by the server.
    try {
        if (bridge.playLocal?.(slug(), `media:${itemId}`, startAt ?? -1)) return true;
    } catch {
        /* an older shell */
    }

    const query = new URLSearchParams({ title });
    if (poster) query.set("poster", poster);
    if (startAt !== undefined && Number.isFinite(startAt)) query.set("startAt", String(startAt));

    if (preparing) return true;
    preparing = true;
    // Say something at once: preparing can take seconds, and silence reads as a dead button.
    try {
        bridge.notify?.("Opening player…");
    } catch {
        /* an older shell */
    }

    try {
        const response = await fetch(`/api/native/play/media/${itemId}?${query}`, {
            signal: AbortSignal.timeout(20_000)
        });
        if (!response.ok) return false;
        const request = await response.json();
        if (request.unplayable) {
            // Handled: falling back to the web player would only fail the same way.
            showPlaybackError(title, String(request.unplayable));
            return true;
        }
        request.app = slug();
        request.download = libraryDownload(itemId, title, poster);
        return bridge.play(JSON.stringify(mountRequest(request)));
    } catch {
        return false;
    } finally {
        preparing = false;
    }
}

/**
 * Play a scraped video in the shell's player.
 *
 * The add-on's own proxied `src` is used as it is: the shell's player carries
 * the WebView's cookies, so the URL that works in the page works there too,
 * and the declared type travels with it (HLS goes to ExoPlayer's HLS source).
 */
export function shellPlayDirect(options: {
    src: string;
    title: string;
    mimeType?: string;
    poster?: string;
    site?: string;
    videoId?: string;
    addon?: string;
    duration?: number | null;
    contextTitle?: string;
    /**
     * The video at its own origin, for an add-on that knows the link is
     * PORTABLE: not bound to the IP that scraped it, and playable with the
     * headers given. The shell then offers "direct" (and uses it away from
     * home), skipping the home connection and the VPN. Leave it out when
     * unsure -- a direct link that fails just falls back to the server.
     */
    direct?: { url: string; mimeType?: string; headers?: Record<string, string>; label?: string } | null;
}): boolean {
    const bridge = muxNative();
    if (!bridge) return false;
    try {
        return bridge.play(
            JSON.stringify(mountRequest({
                app: slug(),
                key: options.site && options.videoId ? `direct:${options.addon ?? ""}:${options.site}:${options.videoId}` : "",
                title: options.title,
                subtitle: options.contextTitle ?? null,
                poster: options.poster ?? null,
                parts: [{ url: options.src, mime: options.mimeType ?? null, duration: options.duration ?? null }],
                routes: options.direct?.url
                    ? [
                          {
                              id: "direct",
                              label: options.direct.label || hostOf(options.direct.url),
                              parts: [
                                  {
                                      url: options.direct.url,
                                      mime: options.direct.mimeType ?? options.mimeType ?? null,
                                      duration: options.duration ?? null,
                                      headers: options.direct.headers ?? {}
                                  }
                              ]
                          }
                      ]
                    : [],
                // Looked up only if the shell is going to use it: resolving means
                // scraping the site again, which is not free.
                directResolve:
                    !options.direct?.url && options.site && options.videoId
                        ? `/api/native/direct-source?${new URLSearchParams({
                              site: options.site,
                              videoId: options.videoId,
                              addon: options.addon ?? ""
                          })}`
                        : null,
                directUnavailable: options.direct?.url || (options.site && options.videoId) ? null : "this video has no source the app can fetch directly",
                // Lets the shell's player offer "Download" for any add-on's video.
                download:
                    options.site && options.videoId
                        ? directDownload({
                              site: options.site,
                              videoId: options.videoId,
                              title: options.title,
                              addon: options.addon,
                              poster: options.poster,
                              siteName: options.contextTitle ?? null
                          })
                        : null
            }))
        );
    } catch {
        return false;
    }
}

function hostOf(url: string): string {
    try {
        return new URL(url).hostname.replace(/^www\./, "");
    } catch {
        return "source";
    }
}

export function slug(): string {
    const fromBase = muxBase.slice("/app/".length);
    if (fromBase) return fromBase;
    return typeof location === "undefined" ? "" : /^\/app\/([^/]+)\//.exec(location.pathname)?.[1] ?? "";
}

/** What the shell needs to download a library title (`DownloadRequest` in its Models.kt). */
function libraryDownload(itemId: number, title: string, poster?: string | null, extra: Record<string, unknown> = {}) {
    return {
        app: slug(),
        key: `media:${itemId}`,
        title,
        folder: ["Library", title],
        poster: poster ?? null,
        section: "library",
        resolve: `/api/native/download/media/${itemId}`,
        meta: { page: `/details/media/${itemId}`, ...extra }
    };
}

type DirectVideo = {
    site: string;
    videoId: string;
    title: string;
    addon?: string;
    poster?: string | null;
    siteName?: string | null;
    page?: string | null;
    performer?: string | null;
};

/** The handle in `/x/onlyfans/{handle}`, where an OnlyFans video is played from. */
function creatorHandle(): string | null {
    if (typeof location === "undefined") return null;
    const found = /\/x\/onlyfans\/([^/?#]+)/.exec(location.pathname)?.[1];
    return found ? decodeURIComponent(found) : null;
}

/** The same for a scraped video. `siteName` names its folder under "Web links". */
function directDownload(video: DirectVideo) {
    const onlyfans = video.addon === "onlyfans";
    const group = onlyfans ? video.performer || video.siteName || "OnlyFans" : video.siteName || video.site;
    const query = new URLSearchParams({ site: video.site, videoId: video.videoId, title: video.title });
    if (video.addon) query.set("addon", video.addon);

    return {
        app: slug(),
        key: `direct:${video.addon ?? ""}:${video.site}:${video.videoId}`,
        title: video.title,
        folder: [onlyfans ? "OnlyFans" : "Web links", group, video.title],
        poster: video.poster ?? null,
        section: onlyfans ? "onlyfans" : "library",
        resolve: `/api/native/download/direct?${query}`,
        meta: {
            site: group,
            performer: onlyfans ? group : (video.performer ?? null),
            // The creator's address, for their profile offline.
            creator: onlyfans ? creatorHandle() : null,
            source: video.siteName || video.site,
            page:
                video.page ??
                (typeof location !== "undefined" ? location.pathname.replace(/^\/app\/[^/]+/, "") : null)
        }
    };
}

function enqueue(request: object): boolean {
    const bridge = muxNative();
    if (!bridge) return false;
    try {
        return !!bridge.enqueue(JSON.stringify(mountRequest(request)));
    } catch {
        return false;
    }
}

/** Queue a library title for download to the phone. */
export function downloadLibrary(itemId: number, title: string, poster?: string | null, extra: Record<string, unknown> = {}): boolean {
    return enqueue(libraryDownload(itemId, title, poster, extra));
}

/** Queue a scraped video for download to the phone. */
export function downloadDirect(video: DirectVideo): boolean {
    return enqueue(directDownload(video));
}

export function openDownloads(): void {
    try {
        muxNative()?.openOffline(slug() || null);
    } catch {
        /* nothing to open */
    }
}

/**
 * The shell's back gesture asks the page first, so an overlay that is not a
 * history entry (the web player, still loading or not) closes instead of the
 * gesture navigating away underneath it or doing nothing visible.
 */
export function onShellBack(close: () => boolean): void {
    if (typeof window !== "undefined" && window.MuxNative) window.__aasmaanBack = close;
}

/** One download as the phone reports it (shell 0.2.0 and later). */
export type DeviceDownload = {
    id: string;
    key: string;
    title: string;
    state: "queued" | "preparing" | "downloading" | "paused" | "needs_login" | "error" | "done";
    done: number;
    total: number;
    playable: boolean;
    files: number;
    section: string;
    addedAt: number;
    poster?: string;
    page?: string;
    group?: string;
    position?: number;
    duration?: number;
    error?: string;
};

/** Null where there is no list to read: a browser, or an older app. */
export function listDownloads(): DeviceDownload[] | null {
    const bridge = muxNative();
    if (!bridge?.downloads) return null;
    try {
        return JSON.parse(bridge.downloads(slug()) || "[]") as DeviceDownload[];
    } catch {
        return null;
    }
}
