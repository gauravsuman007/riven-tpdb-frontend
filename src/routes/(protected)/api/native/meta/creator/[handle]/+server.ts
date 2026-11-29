import { error, json } from "@sveltejs/kit";
import type { RequestHandler } from "./$types";
import { env } from "$env/dynamic/private";
import { addonApi } from "$lib/addons";
import { creatorDetails } from "$lib/server/native-meta";

/** An OnlyFans creator's profile, for the Mux Shell's per-creator downloads. */
export const GET: RequestHandler = async ({ params, locals, fetch }) => {
    if (!locals.user) error(401, "Unauthorized");

    const response = await fetch(
        `${env.BACKEND_URL}${addonApi("onlyfans")}/accounts/${encodeURIComponent(params.handle)}`,
        { headers: { "x-api-key": env.BACKEND_API_KEY ?? "" }, signal: AbortSignal.timeout(20_000) }
    ).catch(() => null);

    if (response?.status === 404) error(404, "No such creator");
    if (!response?.ok) error(502, "The add-on did not answer");

    return json(creatorDetails(await response.json()));
};
