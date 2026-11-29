import { error, json } from "@sveltejs/kit";
import type { RequestHandler } from "./$types";
import { TICKS_PER_SECOND, getProgress, setProgress } from "$lib/server/playback-progress";
import { serverTime } from "$lib/utils/progress-clock";

/**
 * Positions from the Mux Shell, in a batch: what its built-in player saw,
 * including everything watched OFFLINE and queued until the network came
 * back. `[{key, position, duration, at}]`, seconds of the whole title.
 *
 * The route the video came by (direct from the debrid CDN, or through this
 * server) makes no difference here: the shell reports by title key and
 * whole-title seconds either way, and a direct stream is never seen by the
 * server otherwise -- this POST is the only record that it was watched.
 *
 * Only `media:<id>` keys have a store to land in; anything else is accepted
 * and ignored. An entry older than what the store already holds is skipped,
 * so a phone coming back online after a week cannot rewind what the
 * television has watched since.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
    const userId = locals.user?.id;
    if (!userId) error(401, "Not signed in");

    const body = await request.json().catch(() => null);
    if (!Array.isArray(body)) error(400, "Expected a JSON array");

    const clientHeader = request.headers.get("x-client-time");
    const clientNow = clientHeader ? Number(clientHeader) : null;

    let saved = 0;

    for (const entry of body.slice(0, 500)) {
        const match = /^media:(\d+)$/.exec(String(entry?.key ?? ""));
        if (!match) continue;

        const itemId = Number(match[1]);
        const position = Number(entry.position);
        const duration = Number(entry.duration);
        const at = Number(entry.at);
        if (!Number.isFinite(position) || position < 0) continue;

        // Newest wins across devices, on ONE clock: a phone back online after a
        // week must not rewind what the television watched since, and a phone
        // whose clock is a little slow must not have its live updates refused.
        const currentAt = getProgress(userId, itemId)?.updatedAt?.getTime() ?? 0;
        if (currentAt && serverTime(at, clientNow) < currentAt - 2000) continue;

        setProgress(
            userId,
            itemId,
            Math.round(position * TICKS_PER_SECOND),
            Number.isFinite(duration) && duration > 0 ? Math.round(duration * TICKS_PER_SECOND) : null
        );
        saved++;
    }

    return json({ ok: true, saved });
};
