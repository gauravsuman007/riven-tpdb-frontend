import { error, json } from "@sveltejs/kit";
import type { RequestHandler } from "./$types";
import { titleDetails } from "$lib/server/native-meta";
import { getTitleExtras, wideSrc } from "$lib/title-extras";
import { castOrder } from "$lib/cast-order";

/** A library title's details, for the Mux Shell to keep with its download. */
export const GET: RequestHandler = async ({ params, locals, fetch }) => {
    if (!locals.user) error(401, "Unauthorized");

    const itemId = Number(params.itemId);
    if (!Number.isInteger(itemId) || itemId <= 0) error(400, "Invalid item ID");

    const headers = { "x-api-key": locals.apiKey };
    const read = (path: string) =>
        fetch(`${locals.backendUrl}${path}`, { headers, signal: AbortSignal.timeout(20_000) })
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null);

    const item = await read(`/api/v1/items/${itemId}?media_type=item&extended=true`);
    if (!item) error(502, "The library did not answer");

    const uuid: string | null = item.tpdb_id || null;
    let tpdb = null;
    let extras = null;

    if (uuid) {
        // A uuid names a movie or a scene, and the library does not say which.
        tpdb =
            (await read(`/api/v1/tpdb/movies/${encodeURIComponent(uuid)}`)) ??
            (await read(`/api/v1/tpdb/scenes/${encodeURIComponent(uuid)}`));

        // A TPDB title the catalogue cannot give right now is worth asking for again later.
        if (!tpdb) error(502, "TPDB did not answer");

        extras = await getTitleExtras(uuid, { baseUrl: locals.backendUrl, apiKey: locals.apiKey, fetch }, 6000);
    }

    const cast = tpdb
        ? (castOrder(tpdb, extras?.cast_order ?? []) as { name?: string }[]).map((p) => String(p?.name ?? "")).filter(Boolean)
        : [];

    return json(titleDetails(item, tpdb, extras, { backdrop: wideSrc(extras?.wide), cast }));
};
