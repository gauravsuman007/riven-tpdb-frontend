import { error, json } from "@sveltejs/kit";
import type { RequestHandler } from "./$types";
import { libraryParts } from "$lib/server/native-shell";

/**
 * Fresh URLs for a queued download, asked when the transfer STARTS (and again
 * on every resume), never when it was queued -- so a token that expired while
 * the phone waited for Wi-Fi is simply minted again.
 */
export const GET: RequestHandler = async ({ params, locals, fetch }) => {
    if (!locals.user) error(401, "Unauthorized");

    const itemId = Number(params.itemId);
    if (!Number.isInteger(itemId) || itemId <= 0) error(400, "Invalid item ID");

    const plan = await libraryParts(fetch, locals, itemId);
    if (!plan) error(409, "The Jellyfin surface is switched off, so there is nothing to download from");

    // Which release these files are, so the phone can tell two copies of a
    // title apart ("PornoLab", "The Pirate Bay"). Never worth failing over.
    const active = await fetch(
        `${locals.backendUrl}/api/v1/items/library_states?item_ids=${itemId}&detailed=true`,
        { headers: { "x-api-key": locals.apiKey }, signal: AbortSignal.timeout(8000) }
    )
        .then((r) => (r.ok ? r.json() : null))
        .then((body) =>
            (body?.states?.[String(itemId)]?.streams as { is_active?: boolean; indexer?: string; raw_title?: string }[] | undefined)
                ?.find((stream) => stream.is_active)
        )
        .catch(() => undefined);

    return json({
        // "PornoLab (no-download-quota)" is the indexer's configuration, not its name.
        origin: active?.indexer?.replace(/\s*\(.*\)\s*$/, "") || null,
        release: active?.raw_title ?? null,
        parts: plan.parts.map(({ url, filename, size, duration }) => ({ url, filename, size, duration })),
        // Play-session tokens live 12 h and refresh on use; re-resolve well inside that.
        expires: Math.floor(Date.now() / 1000) + 6 * 3600
    });
};
