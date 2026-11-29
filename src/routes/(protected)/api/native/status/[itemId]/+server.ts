import { error, json } from "@sveltejs/kit";
import type { RequestHandler } from "./$types";

/** The backend's playback status for one file; asked by both players. */
export const GET: RequestHandler = async ({ params, url, locals, fetch }) => {
    if (!locals.user) error(401, "Unauthorized");

    const itemId = Number(params.itemId);
    const part = Number(url.searchParams.get("part") ?? 0);
    if (!Number.isInteger(itemId) || itemId <= 0 || !Number.isInteger(part) || part < 0) error(400, "Invalid item");

    const response = await fetch(`${locals.backendUrl}/api/v1/stream/status/${itemId}?part=${part}`, {
        headers: { "x-api-key": locals.apiKey },
        signal: AbortSignal.timeout(45_000)
    }).catch(() => null);

    if (!response?.ok) error(502, "The server could not check this file");

    return json(await response.json());
};
