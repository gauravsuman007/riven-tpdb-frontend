import { error, json } from "@sveltejs/kit";
import type { RequestHandler } from "./$types";
import { libraryDirectRoute, libraryKey, libraryParts } from "$lib/server/native-shell";
import { getProgress, TICKS_PER_SECOND } from "$lib/server/playback-progress";

/**
 * A library title as a PlayRequest for the Mux Shell's built-in player.
 * See `$lib/server/native-shell.ts`; the shape is the shell's `Models.kt`.
 */
export const GET: RequestHandler = async ({ params, locals, url, fetch }) => {
    if (!locals.user) error(401, "Unauthorized");

    const itemId = Number(params.itemId);
    if (!Number.isInteger(itemId) || itemId <= 0) error(400, "Invalid item ID");

    /*
        Can it be played at all? Asked first, because handing the app a title
        the provider has deleted only buys endless buffering. A slow answer is
        not waited for: the app's player asks again if playback then fails.
    */
    const status = await fetch(`/api/native/status/${itemId}`, { signal: AbortSignal.timeout(8_000) })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
    if (status && status.playable === false) return json({ unplayable: status.message });

    const plan = await libraryParts(fetch, locals, itemId);
    if (!plan) error(409, "The Jellyfin surface is switched off, so there is no stream URL to hand over");

    const title = url.searchParams.get("title") || plan.title || "Video";
    const startParam = url.searchParams.get("startAt");

    // An explicit start (Resume / Start over / a file row) wins; otherwise
    // the shared resume store, the same one the TV and the web player use.
    let startAt: number | null = startParam !== null && startParam !== "" ? Number(startParam) : null;
    if (startAt === null) {
        const stored = getProgress(locals.user.id, itemId);
        if (stored && !stored.played) startAt = stored.positionTicks / TICKS_PER_SECOND;
    }

    // Asked every time: the shell decides whether to use it (away from home,
    // or the person's choice), so it needs to know what is possible.
    const direct = await libraryDirectRoute(fetch, locals, itemId, plan.parts);

    return json({
        app: "",
        key: libraryKey(itemId),
        title,
        poster: url.searchParams.get("poster") || null,
        parts: plan.parts.map((part) => ({
            url: part.url,
            duration: part.duration,
            title: part.title
        })),
        startAt: startAt !== null && Number.isFinite(startAt) ? startAt : null,
        progressUrl: "/api/native/progress",
        // `?part=N` is appended by the player.
        statusUrl: `/api/native/status/${itemId}`,
        routes: direct.route ? [direct.route] : [],
        directUnavailable: direct.reason
    });
};
