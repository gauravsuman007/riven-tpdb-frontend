/**
 * What the Mux Shell Android app (`mux-shell-android`) is handed for a title:
 * a PlayRequest for its built-in player, a ResolveResponse for its
 * downloader. The contract is that repo's `Models.kt`; keep the two in step.
 *
 * Every URL here is APP-RELATIVE (`/Videos/...`, `/direct-play/...`). The
 * shell's bridge prefixes `/app/<slug>` itself, so the multiplexer routes by
 * path and never by "whichever app is in front".
 *
 * Library files go over as the Jellyfin surface's static stream with a play-
 * session token: the ORIGINAL bytes, no transcode, because the shell's
 * ExoPlayer (hardware decode + ffmpeg audio) plays what a browser cannot.
 * The token is the same narrow capability `external_url` mints, so the URL
 * also works when the shell hands it on to MX Player.
 */

import { issuePlaySession } from "$lib/server/jellyfin/play-sessions";
import { jellyfinEnabled } from "$lib/server/jellyfin/config";
import { mintDirectToken } from "$lib/server/direct-tokens";
import { toGuid } from "$lib/utils/jellyfin-ids";

type Fetch = typeof fetch;

export interface ShellPart {
    url: string;
    filename: string;
    size: number | null;
    duration: number | null;
    title: string;
}

const PROBE_BUDGET_MS = 5_000;
const EXTENSION = /\.[a-z0-9]{2,5}$/i;

type RawPart = {
    index: number;
    title?: string;
    filename?: string;
    file_size?: number;
    duration?: number | null;
};

/** The container to name the URL with; the static stream serves the original either way. */
export async function containerFor(
    fetcher: Fetch,
    backendUrl: string,
    apiKey: string,
    itemId: number
): Promise<string> {
    try {
        const response = await fetcher(`${backendUrl}/api/v1/stream/playback_info/${itemId}`, {
            headers: { "x-api-key": apiKey },
            signal: AbortSignal.timeout(PROBE_BUDGET_MS)
        });

        if (!response.ok) return "mp4";

        const first = String((await response.json())?.probe?.container ?? "")
            .split(",")[0]
            .trim()
            .toLowerCase();

        return /^[a-z0-9]{2,5}$/.test(first) ? first : "mp4";
    } catch {
        return "mp4";
    }
}

/**
 * Every file of a library title with its length, size and a tokenised URL.
 * Null when the Jellyfin surface (and so the token route) is switched off.
 */
export async function libraryParts(
    fetcher: Fetch,
    locals: App.Locals,
    itemId: number
): Promise<{ title: string; parts: ShellPart[] } | null> {
    if (!jellyfinEnabled()) return null;

    /*
        NEVER LET PROBING HOLD UP PLAY. The app's own parts route fills in each
        file's length by probing it, which is what makes a multi-file title one
        timeline -- but a provider that will not mint a link turns that into
        many seconds per file, and the person pressed Play. So it gets a few
        seconds; after that the bare backend list is used (no lengths: the
        player then goes file by file, as the web player does).
    */
    type Listing = { title?: string; parts?: RawPart[] };
    const list = async (path: string, ms: number, headers?: Record<string, string>): Promise<Listing | null> => {
        try {
            const response = await fetcher(path, { headers, signal: AbortSignal.timeout(ms) });
            return response.ok ? ((await response.json()) as Listing) : null;
        } catch {
            return null;
        }
    };

    const payload =
        (await list(`/api/stream/${itemId}/parts`, PROBE_BUDGET_MS)) ??
        (await list(`${locals.backendUrl}/api/v1/stream/parts/${itemId}`, 4_000, { "x-api-key": locals.apiKey }));

    const raw: RawPart[] = payload?.parts?.length ? payload.parts : [{ index: 0 }];

    // The container is only probed for a file whose name does not already say it.
    const named = raw.every((part) => EXTENSION.test(String(part.filename || "")));
    const container = named ? "mp4" : await containerFor(fetcher, locals.backendUrl, locals.apiKey, itemId);

    const token = issuePlaySession(itemId);
    const title = String(payload?.title || "");

    const parts = raw.map((part, i) => {
        const query = new URLSearchParams({ static: "true", playSessionId: token });
        if (part.index > 0) query.set("part", String(part.index));

        const base = String(part.filename || "").split(/[\\/]/).pop() || "";
        const ext = /\.[a-z0-9]{2,5}$/i.test(base) ? base.split(".").pop()!.toLowerCase() : container;
        const name =
            base && /\.[a-z0-9]{2,5}$/i.test(base)
                ? base
                : `${title || "Video"}${raw.length > 1 ? ` - ${String(i + 1).padStart(2, "0")}` : ""}.${ext}`;

        return {
            url: `/Videos/${toGuid(itemId)}/stream.${ext}?${query}`,
            filename: name,
            size: Number(part.file_size) || null,
            duration: part.duration && part.duration > 0 ? part.duration : null,
            title: part.title || (raw.length > 1 ? `File ${i + 1}` : title)
        };
    });

    return { title, parts };
}

/** A scraped video as a direct-play URL that needs no cookie. */
export function directPart(options: {
    site: string;
    videoId: string;
    title: string;
    addon: string;
    index?: string;
}): { url: string; filename: string } {
    const token = mintDirectToken(options.site, options.videoId, options.index ?? "0", options.title, options.addon);
    const label =
        (options.title || "video")
            .replace(/[^\w\s-]/g, "")
            .trim()
            .replace(/\s+/g, " ")
            .slice(0, 80) || "video";

    return { url: `/direct-play/${token}/${encodeURIComponent(label)}.mp4`, filename: `${label}.mp4` };
}

/**
 * Is this source a streaming playlist rather than a file?
 *
 * Asked of the bytes, not of whoever described it -- the same rule as
 * `sourceIsHls()` in the web player, for the same reason (an add-on that
 * forgets to declare its type gets `video/mp4` by default).
 */
export async function isPlaylist(fetcher: Fetch, path: string): Promise<boolean> {
    try {
        const response = await fetcher(path, { headers: { range: "bytes=0-1023" } });
        const type = response.headers.get("content-type") ?? "";

        if (/mpegurl/i.test(type)) return true;

        const head = new TextDecoder().decode((await response.arrayBuffer()).slice(0, 16));
        return head.trimStart().startsWith("#EXTM3U");
    } catch {
        return false;
    }
}

export const libraryKey = (itemId: number) => `media:${itemId}`;
export const directKey = (addon: string, site: string, videoId: string) => `direct:${addon}:${site}:${videoId}`;

/**
 * The same files straight from the debrid CDN, when the backend allows it
 * (`stream.direct_debrid_handoff`, and a provider whose links are not bound
 * to the fetching client). Away from home this is the whole point: the video
 * never crosses the home connection. Either every part has a direct URL or
 * the title has no direct route -- a timeline that switches route mid-way
 * would be two different failure modes in one film.
 */
export async function libraryDirectRoute(
    fetcher: Fetch,
    locals: App.Locals,
    itemId: number,
    parts: ShellPart[]
): Promise<{ route: { id: "direct"; label: string; parts: { url: string; duration: number | null; title: string }[] } | null; reason: string | null }> {
    try {
        const answers = await Promise.all(
            parts.map((_, i) =>
                fetcher(`${locals.backendUrl}/api/v1/stream/direct/${itemId}?part=${i}`, {
                    headers: { "x-api-key": locals.apiKey },
                    // A direct link is a bonus; the server route must not wait long for it.
                    signal: AbortSignal.timeout(6_000)
                }).then(async (r) => (r.ok ? ((await r.json()) as { url?: string | null; reason?: string | null }) : { reason: `backend answered ${r.status}` }))
            )
        );

        const missing = answers.find((a) => !a.url);
        if (missing) return { route: null, reason: missing.reason ?? "the provider does not allow direct playback" };

        let label = "debrid CDN";
        try {
            label = new URL(answers[0].url!).hostname.replace(/^www\./, "");
        } catch {
            /* keep the generic label */
        }

        return {
            route: {
                id: "direct",
                label,
                parts: parts.map((part, i) => ({ url: answers[i].url!, duration: part.duration, title: part.title }))
            },
            reason: null
        };
    } catch {
        return { route: null, reason: "could not ask the backend for a direct link" };
    }
}

