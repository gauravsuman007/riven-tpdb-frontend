import { toGuid } from "$lib/utils/jellyfin-ids";
import { toast } from "svelte-sonner";
import { availability } from "$lib/availability";
import { directHandoffTarget, handOff } from "$lib/player/external";
import { shellPlayDirect, shellPlayLibrary, shellPlays } from "$lib/native-shell";

/**
 * Global overlay-player state.
 *
 * Play buttons live on poster cards all over the app -- home, library, search,
 * detail pages, the hero. Threading an open/close callback down to every one of
 * them would mean touching every intermediate component, so the player is
 * opened through this store and rendered once in the protected layout.
 *
 * Inside the Jellyfin WebView shell (official Android app, LG webOS), the
 * in-page overlay must never open at all: it renders a `<video>` with no
 * player behind it (ExoPlayer runs as a native overlay outside our DOM), and
 * its `touch-action:none` seek/zoom stage eats the OS edge-swipe-back
 * gesture for a player the user can't even see. Route straight to the
 * native player instead of setting `current`.
 */
function nativePlayerAvailable(): boolean {
    return typeof window !== "undefined" && !!window.RivenNative?.available();
}

/**
 * What fills the video element before the first frame arrives.
 *
 * A `<video>` with no poster is not blank: Android's WebView draws its own
 * oversized play button over the black, which is the ugly part. Any poster at
 * all displaces it, so there is always one -- the title's own where a caller
 * had it, the app icon otherwise.
 */
export const FALLBACK_POSTER = "/android-chrome-512x512.png";

/**
 * Callers pass a URL the page could already render, not a bare provider path:
 * a leading slash is genuinely ambiguous here (site-absolute for a backend
 * poster, provider-relative for a TMDB one), so resolving is the call site's
 * job -- it is the only place that knows which provider the path came from.
 */
function posterUrl(poster: string | null | undefined): string | undefined {
    return poster || undefined;
}

interface LibraryTarget {
    kind: "library";
    /** Riven media item id -- what the stream endpoints are keyed on. */
    itemId: number;
    title: string;
    /**
     * Shown while the first frame is still being fetched. Optional because
     * not every play button has one to hand; the player falls back to the
     * app icon rather than leaving the element bare -- see FALLBACK_POSTER.
     */
    poster?: string;
    /**
     * Where to start, in seconds of the WHOLE title (see `$lib/utils/parts`):
     * 0 to start over, a file's start to play that file. Absent means "where
     * the viewer left off", which is what a plain Play has always done.
     */
    startAt?: number;
}

interface DirectTarget {
    kind: "direct";
    /**
     * A video found on a streaming site rather than in the library. There is
     * no item id and never will be: nothing was downloaded, so the URL is all
     * there is to identify it by.
     */
    src: string;
    mimeType: string;
    title: string;
    poster?: string;
    /**
     * Identifies this video for bookmarking and metadata lookup -- the site
     * key and the site's own video id, same pair `/direct/sources` and the
     * bookmarks API are keyed on. Optional because a caller that only has a
     * bare URL (nothing scraped it, there is no site/id to speak of) can
     * still play one; it just cannot be bookmarked from the player.
     */
    site?: string;
    videoId?: string;
    /**
     * Which add-on owns that site key.
     *
     * Two add-ons serve scraped sites now, each answering only for its own,
     * so "site + videoId" no longer identifies a video on its own: the
     * external-player link and the on-demand resolution lookup both have to
     * know where to ask. Filled in by the add-on bridge from the mount
     * point's own key, never by the add-on.
     */
    addon?: string;
    /** Context the bookmark should be scoped to -- see schema/bookmarks.ts. */
    contextTitle?: string;
    duration?: number | null;
    resolution?: string | null;
    size?: number | null;
}

export type PlayerTarget = LibraryTarget | DirectTarget;

/**
 * A direct-site video has no library item id, so it can never go through the
 * Jellyfin bridge (NativePlayer only resolves ids via PlaybackInfo). Inside
 * the WebView shell this instead plays through a bare native `<video>` and
 * its own OS-level fullscreen player (`webkitEnterFullscreen`/
 * `requestFullscreen`), never mounting the custom overlay -- that gets a
 * real native back gesture for free, unlike the overlay's swipe-to-seek
 * stage.
 */
function playDirectNative(src: string, mimeType: string, onUnplayable: () => void): void {
    const video = document.createElement("video");
    video.src = src;
    if (mimeType) video.setAttribute("type", mimeType);
    video.controls = true;
    video.playsInline = false;
    video.style.position = "fixed";
    video.style.inset = "0";
    video.style.width = "100%";
    video.style.height = "100%";
    video.style.zIndex = "9999";
    video.style.background = "black";
    document.body.appendChild(video);

    const cleanup = () => video.remove();
    video.addEventListener("webkitendfullscreen", cleanup, { once: true });

    /*
        A bare <video> has nothing to escalate to, and a source it cannot
        decode leaves a black fullscreen element that never plays and says
        nothing. The overlay can escalate -- it carries hls.js, and a scraped
        source that was described as a file may well be an HLS playlist (see
        `video-player.svelte`'s `sourceIsHls`) -- so hand it over rather than
        sitting on a dead player.
    */
    video.addEventListener(
        "error",
        () => {
            const code = video.error?.code;

            if (
                code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED ||
                code === MediaError.MEDIA_ERR_DECODE
            ) {
                cleanup();
                onUnplayable();
            }
        },
        { once: true }
    );

    document.addEventListener(
        "fullscreenchange",
        () => {
            if (!document.fullscreenElement) cleanup();
        },
        { once: true }
    );

    video.play().catch(() => {});
    const enterFullscreen = video as HTMLVideoElement & { webkitEnterFullscreen?: () => void };
    if (enterFullscreen.webkitEnterFullscreen) {
        enterFullscreen.webkitEnterFullscreen();
    } else if (video.requestFullscreen) {
        video.requestFullscreen().catch(() => {});
    }
}

/**
 * Where a resume point is kept, and for how long it stays good.
 *
 * `localStorage`, not `sessionStorage`, because the case this exists for is a
 * foldable unfolding mid-playback: the screen geometry changes, Android
 * recreates the activity, and the WebView is torn down and rebuilt on the
 * start URL -- which loses the SPA route, the store, and any session storage
 * with it. A restart that fast is indistinguishable from a plain reload from
 * in here, so both are treated the same and the player comes back.
 *
 * The age window is what keeps that from becoming a nuisance: reopening the
 * app the next morning must not resurrect last night's video. Only a reload
 * that lands within the window restores, and closing the player deliberately
 * clears the record outright.
 */
const RESUME_KEY = "riven:player-resume";
const RESUME_MAX_AGE_MS = 30 * 60 * 1000;

interface ResumeRecord {
    target: PlayerTarget;
    position: number;
    savedAt: number;
}

class PlayerStore {
    current = $state<PlayerTarget | null>(null);

    /**
     * Seconds to seek to once the restored target's metadata arrives, or null
     * for a normal open. Read and cleared by the overlay -- a resume point is
     * only good for the load it was restored on.
     */
    resumeAt = $state<number | null>(null);

    open(itemId: number, title: string, poster?: string | null, startAt?: number) {
        /*
            Inside the Mux Shell app its own player takes over (hardware
            decode, gestures, every audio track). If the hand-off fails --
            the Jellyfin surface switched off, a network blip -- the overlay
            opens as it always did rather than leaving a dead tap.
        */
        if (shellPlays()) {
            void shellPlayLibrary(itemId, title, poster, startAt).then((ok) => {
                if (!ok) this.openOverlay(itemId, title, poster, startAt);
            });
            return;
        }
        if (nativePlayerAvailable()) {
            window.RivenNative!.play(toGuid(itemId));
            return;
        }
        this.openOverlay(itemId, title, poster, startAt);
    }

    private openOverlay(itemId: number, title: string, poster?: string | null, startAt?: number) {
        // The video element cannot say WHY a title will not play; the server can.
        void availability(itemId).then((status) => {
            const showing = this.current?.kind === "library" && this.current.itemId === itemId;
            if (showing && status && !status.playable) {
                toast.error(status.message, { duration: 20_000 });
            }
        });
        this.current = {
            kind: "library",
            itemId,
            title,
            poster: posterUrl(poster),
            ...(startAt !== undefined && Number.isFinite(startAt)
                ? { startAt: Math.max(0, startAt) }
                : {})
        };
    }

    openDirect(options: {
        src: string;
        title: string;
        mimeType?: string;
        poster?: string;
        site?: string;
        videoId?: string;
        addon?: string;
        contextTitle?: string;
        duration?: number | null;
        resolution?: string | null;
        size?: number | null;
        /** Portable origin URL; only the Mux Shell uses it (see `shellPlayDirect`). */
        direct?: { url: string; mimeType?: string; headers?: Record<string, string>; label?: string } | null;
    }) {
        const { src, title, mimeType = "video/mp4" } = options;

        // The Mux Shell's player, with the page's own URL (it shares the cookies).
        if (shellPlays() && shellPlayDirect(options)) return;

        /*
            The client's DEFAULT player is an external app, so this video goes
            straight there rather than into the overlay.

            Handed over BY ID, through the same path the overlay's button
            uses. Handing over the URL instead -- what this did -- fires an
            intent with no MIME type, which on modern Android is a web intent:
            media players are not candidates for it at all and the default
            browser opens the video with no chooser. Reported exactly that
            way.

            Async, so the in-page fallback cannot run first: the await is
            inside an immediately-invoked async function and this returns
            straight after scheduling it.
        */
        if (window.RivenNative?.externalPlayerSelected?.() && options.site && options.videoId) {
            void (async () => {
                const handoff = await directHandoffTarget({
                    site: options.site,
                    videoId: options.videoId,
                    title,
                    addon: options.addon
                });

                if ((await handOff({ ...handoff, title })) === "opened") return;

                // Nothing opened. Falling through to the in-page player is
                // better than a dead tap.
                this.current = this.directTarget(options);
            })();

            return;
        }

        /*
            The bare native <video> is skipped for a PLAYLIST source: no
            Chromium decodes HLS, and the WebView is a Chromium. Those go to
            the overlay, which carries hls.js. A source that turns out to be
            one without having said so is handed over the same way, from the
            error handler.
        */
        if (nativePlayerAvailable() && !mimeType.toLowerCase().includes("mpegurl")) {
            playDirectNative(src, mimeType, () => {
                this.current = this.directTarget(options);
            });
            return;
        }

        this.current = this.directTarget(options);
    }

    /** The overlay's view of one scraped video. One place, because the two
     *  callers above must not be able to disagree about which fields travel. */
    private directTarget(options: Parameters<PlayerStore["openDirect"]>[0]): DirectTarget {
        return {
            kind: "direct",
            src: options.src,
            mimeType: options.mimeType ?? "video/mp4",
            title: options.title,
            poster: posterUrl(options.poster),
            site: options.site,
            videoId: options.videoId,
            addon: options.addon,
            contextTitle: options.contextTitle,
            duration: options.duration,
            resolution: options.resolution,
            size: options.size
        };
    }

    /**
     * Record where playback has got to, so a WebView restart can pick it up.
     * Called from the player's timeupdate handler, so it runs about four
     * times a second -- cheap enough to write straight through, and writing
     * on an interval instead would risk missing the last seconds before the
     * activity dies, which is exactly the position worth keeping.
     */
    remember(position: number) {
        if (typeof localStorage === "undefined" || !this.current) return;

        const record: ResumeRecord = {
            target: this.current,
            position,
            savedAt: Date.now()
        };

        try {
            localStorage.setItem(RESUME_KEY, JSON.stringify(record));
        } catch {
            // Private mode, or the quota is full. Losing the resume point is
            // not worth breaking playback over.
        }
    }

    /** Drop the resume point. Closing the player is a deliberate stop. */
    forget() {
        this.resumeAt = null;
        if (typeof localStorage === "undefined") return;
        try {
            localStorage.removeItem(RESUME_KEY);
        } catch {
            // See remember().
        }
    }

    /**
     * Reopen whatever was playing when the page last went away, if it went
     * away recently enough. Called once from the protected layout on mount.
     */
    restore() {
        if (typeof localStorage === "undefined" || this.current) return;

        let record: ResumeRecord | null = null;

        try {
            const raw = localStorage.getItem(RESUME_KEY);
            record = raw ? (JSON.parse(raw) as ResumeRecord) : null;
        } catch {
            record = null;
        }

        if (!record?.target || typeof record.savedAt !== "number") return;

        if (Date.now() - record.savedAt > RESUME_MAX_AGE_MS) {
            this.forget();
            return;
        }

        // The shell plays library titles natively; reopening the overlay
        // behind ExoPlayer would put a second, invisible player on screen.
        if (shellPlays() || (record.target.kind === "library" && nativePlayerAvailable())) {
            this.forget();
            return;
        }

        this.resumeAt = record.position > 0 ? record.position : null;
        this.current = record.target;
    }

    close() {
        this.forget();
        this.current = null;
    }
}

export const player = new PlayerStore();

/** Convenience for card components, which usually hold a nullable id. */
export function openPlayer(
    itemId: number | null | undefined,
    title: string,
    poster?: string | null,
    /** Seconds of the whole title; omitted to resume where the viewer stopped. */
    startAt?: number
) {
    if (!itemId) return;
    player.open(itemId, title, poster, startAt);
}
