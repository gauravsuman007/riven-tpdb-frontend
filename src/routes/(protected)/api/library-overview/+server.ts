import { error, json } from "@sveltejs/kit";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = async ({ locals, fetch }) => {
    if (!locals.user) error(401, "Unauthorized");

    const response = await fetch(`${locals.backendUrl}/api/v1/stream/library_overview/titles`, {
        headers: { "x-api-key": locals.apiKey }
    }).catch(() => null);

    if (!response?.ok) error(502, "The server did not answer");

    return json(await response.json());
};
