import { json, error } from "@sveltejs/kit";
import type { RequestHandler } from "./$types";
import { getOfflineLock } from "$lib/server/app-lock";

/**
 * The app PIN as the Mux Shell Android app needs it, to put the same lock on
 * this app's downloads with no server in reach. It answers only the app's own
 * HTTP client (marked `X-Mux-Client`), so the hash is not handed to pages.
 */
export const GET: RequestHandler = async ({ request, locals }) => {
    if (!locals.user) error(401, "Not signed in");
    if (!request.headers.get("x-mux-client")) error(404, "Not found");

    return json(
        { appLock: true, ...getOfflineLock(locals.user.id) },
        { headers: { "cache-control": "no-store" } }
    );
};
